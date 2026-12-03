"use client";
import { useState } from "react";
import { X } from "lucide-react";
import type { LocalDeployment } from "@trustlayer/contracts";
import { metadataScope } from "@/lib/metadata-client";
import type { FileRecord } from "@/lib/files";
import {
  MANIFEST_FILENAME,
  MANIFEST_MEDIA_TYPE,
  MAX_MANIFEST_ATTACHMENTS,
  MAX_MANIFEST_TEXT,
  ManifestError,
  buildManifest,
  normalizeText,
  sha256Hex,
  type ManifestKind,
} from "@/lib/submission-manifest";
import { Button, Field, Hash, Textarea } from "./ui";
import { PrivateFiles } from "./private-files";

/** Deterministic idempotency key: re-preparing identical content is a no-op. */
function contentKey(hash: string) {
  const h = hash.slice(2, 34);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Upload canonical manifest bytes as a private, server-validated file. */
export async function uploadManifest(
  manifest: LocalDeployment,
  target: { projectId: bigint; index: number; disputeId?: bigint },
  category: ManifestKind,
  bytes: Uint8Array,
): Promise<FileRecord> {
  const hash = await sha256Hex(bytes);
  const query = metadataScope(manifest);
  query.set("projectId", String(target.projectId));
  query.set("milestoneIndex", String(target.index));
  if (target.disputeId !== undefined)
    query.set("disputeId", String(target.disputeId));
  query.set("category", category);
  query.set("kind", "manifest");
  const response = await fetch(`/api/files?${query}`, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": MANIFEST_MEDIA_TYPE,
      "X-File-Name": encodeURIComponent(MANIFEST_FILENAME),
      "X-Content-SHA256": hash,
      "Idempotency-Key": contentKey(hash),
    },
    body: bytes as unknown as BodyInit,
  });
  const data = (await response.json().catch(() => ({}))) as {
    file?: FileRecord;
    error?: { message?: string };
  };
  if (!response.ok || !data.file)
    throw new Error(
      data.error?.message ?? "The submission couldn’t be saved. Retry.",
    );
  return data.file;
}

export interface Prepared {
  file: FileRecord;
  attachments: number;
  hasText: boolean;
}

/**
 * Written content plus optional private attachments, committed together by
 * one deterministic manifest whose fingerprint is what goes on-chain.
 */
export function SubmissionComposer({
  manifest,
  projectId,
  index,
  disputeId,
  category,
  textLabel,
  textHint,
  requireText = false,
  prepareLabel = "Prepare submission",
  canUpload,
  onPrepared,
  onCleared,
  final = false,
}: {
  manifest: LocalDeployment;
  projectId: bigint;
  index: number;
  disputeId?: bigint;
  category: ManifestKind;
  textLabel: string;
  textHint: string;
  requireText?: boolean;
  prepareLabel?: string;
  canUpload: boolean;
  onPrepared: (prepared: Prepared) => void;
  onCleared?: () => void;
  /** Off-chain evidence is final on save: clear the form and confirm. */
  final?: boolean;
}) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<FileRecord[]>([]);
  const [prepared, setPrepared] = useState<Prepared>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const idBase = `${category}-${index}${disputeId !== undefined ? `-${disputeId}` : ""}`;
  const normalized = normalizeText(text);
  const reset = () => {
    if (prepared) {
      setPrepared(undefined);
      onCleared?.();
    }
    setError("");
  };
  async function prepare() {
    setError("");
    setSaved("");
    if (requireText && !normalized) {
      setError("Write an explanation first. It’s required for this step.");
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = buildManifest({
        kind: category,
        chainId: manifest.chainId,
        escrow: manifest.contracts.TrustEscrow.address,
        projectId,
        milestoneIndex: index,
        disputeId:
          category === "response" || category === "evidence"
            ? (disputeId ?? null)
            : null,
        text,
        attachments: attachments.map((f) => ({
          sha256: f.content_hash,
          byteSize: f.byte_size,
          mediaType: f.media_type,
          name: f.filename,
        })),
      });
    } catch (e) {
      setError(e instanceof ManifestError ? e.message : "Invalid submission.");
      return;
    }
    setBusy(true);
    try {
      const file = await uploadManifest(
        manifest,
        { projectId, index, disputeId },
        category,
        bytes,
      );
      const result = {
        file,
        attachments: attachments.length,
        hasText: !!normalized,
      };
      onPrepared(result);
      if (final) {
        setText("");
        setAttachments([]);
        setSaved(
          "Added to the case. It’s visible to the parties and assigned jurors and can’t be edited.",
        );
      } else setPrepared(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The submission failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="composer stack-sm" aria-label="Submission content">
      <section className="composer-part" aria-label="Written content">
        <Field id={`${idBase}-text`} label={textLabel} hint={textHint}>
          <Textarea
            id={`${idBase}-text`}
            rows={5}
            value={text}
            maxLength={MAX_MANIFEST_TEXT + 200}
            onChange={(e) => {
              setText(e.target.value);
              reset();
            }}
          />
        </Field>
        <p className="field-hint text-right">
          {normalized.length.toLocaleString("en-US")} /{" "}
          {MAX_MANIFEST_TEXT.toLocaleString("en-US")}
        </p>
      </section>
      <section className="composer-part" aria-label="Attachments">
        <h4 className="small font-semibold">
          Attachments{" "}
          <span className="text-faint">
            (optional, up to {MAX_MANIFEST_ATTACHMENTS})
          </span>
        </h4>
        {attachments.length > 0 && (
          <ul className="attached" aria-label="Attached files">
            {attachments.map((f) => (
              <li key={f.id}>
                <span className="file-name">{f.filename}</span>
                <span className="small text-faint">
                  {(f.byte_size / 1024).toFixed(1)} KB
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="icon-button"
                  aria-label={`Remove ${f.filename}`}
                  onClick={() => {
                    setAttachments((all) => all.filter((x) => x.id !== f.id));
                    reset();
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <PrivateFiles
          manifest={manifest}
          projectId={projectId}
          index={index}
          disputeId={disputeId}
          category={category}
          canUpload={canUpload}
          compact
          attachedIds={attachments.map((f) => f.id)}
          onSelected={(file) => {
            if (attachments.some((f) => f.content_hash === file.content_hash))
              return;
            if (attachments.length >= MAX_MANIFEST_ATTACHMENTS) {
              setError(
                `At most ${MAX_MANIFEST_ATTACHMENTS} attachments are allowed.`,
              );
              return;
            }
            setAttachments((all) => [...all, file]);
            reset();
          }}
        />
      </section>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {saved && (
        <p className="small text-muted" role="status">
          {saved}
        </p>
      )}
      {prepared ? (
        <p className="small text-muted" data-testid="submission-prepared">
          Ready: {prepared.hasText ? "written content" : "no written content"}
          {" and "}
          {prepared.attachments === 1
            ? "1 attachment"
            : `${prepared.attachments} attachments`}{" "}
          are committed by fingerprint{" "}
          <Hash value={prepared.file.content_hash} />. Editing anything above
          requires preparing again.
        </p>
      ) : (
        <div className="button-row">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void prepare()}
          >
            {busy ? "Saving…" : prepareLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
