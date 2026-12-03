"use client";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import type { LocalDeployment } from "@trustlayer/contracts";
import { metadataScope } from "@/lib/metadata-client";
import type { FileRecord } from "@/lib/files";
import {
  parseManifest,
  safeLink,
  sha256Hex,
  type SubmissionManifest,
} from "@/lib/submission-manifest";
import { Button, Hash } from "./ui";

const KIND_LABEL: Record<SubmissionManifest["kind"], string> = {
  deliverable: "Milestone submission",
  opening: "Dispute reason",
  response: "Response",
  evidence: "Additional evidence",
};

/** Plain text with http(s) URLs as links; React escapes everything else. */
export function SafeText({ text }: { text: string }) {
  return (
    <div className="submission-text">
      {text.split("\n").map((line, i) => (
        <p key={i}>
          {line.split(/(https?:\/\/[^\s<>"']+)/g).map((part, j) => {
            const href = j % 2 === 1 ? safeLink(part) : undefined;
            return href ? (
              <a
                key={j}
                className="text-link break-all"
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
              >
                {part}
              </a>
            ) : (
              <span key={j}>{part}</span>
            );
          })}
          {line === "" && " "}
        </p>
      ))}
    </div>
  );
}

async function fetchVerified(
  manifest: LocalDeployment,
  file: { id: string },
  expected: string,
) {
  const response = await fetch(
    `/api/files/${file.id}?${metadataScope(manifest)}`,
    { credentials: "same-origin", cache: "no-store" },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      (data as { error?: { message?: string } }).error?.message ??
        "Couldn’t load this content.",
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await sha256Hex(bytes)) !== expected.toLowerCase())
    throw new Error(
      "Integrity check failed: the content doesn’t match its recorded fingerprint.",
    );
  return bytes;
}

/**
 * A committed submission (text plus attachments). The manifest's bytes are
 * re-hashed in the browser and compared with the fingerprint recorded
 * on-chain (or, for off-chain evidence, with the stored fingerprint).
 */
export function SubmissionView({
  manifest,
  file,
  files,
  committedHash,
  readable,
  roleLabel,
}: {
  manifest: LocalDeployment;
  file: FileRecord;
  files: FileRecord[];
  committedHash?: string;
  readable: boolean;
  roleLabel?: string;
}) {
  const content = useQuery({
    queryKey: ["submission", file.id, file.status],
    enabled: readable,
    gcTime: 0,
    retry: 1,
    queryFn: async () =>
      parseManifest(await fetchVerified(manifest, file, file.content_hash)),
  });
  const onChain =
    committedHash !== undefined &&
    committedHash.toLowerCase() === file.content_hash;
  async function download(name: string, sha: string) {
    const record = files.find(
      (f) => f.content_hash === sha && f.kind === "file",
    );
    if (!record) return;
    const bytes = await fetchVerified(manifest, record, sha);
    const url = URL.createObjectURL(
      new Blob([bytes as unknown as BlobPart], {
        type: "application/octet-stream",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const m = content.data;
  return (
    <article
      className="submission"
      aria-label={
        KIND_LABEL[m?.kind ?? (file.category as SubmissionManifest["kind"])]
      }
    >
      <header className="submission-head">
        <h4>
          {KIND_LABEL[file.category as SubmissionManifest["kind"]]}
          {roleLabel && <span className="text-faint"> · {roleLabel}</span>}
        </h4>
        <span className="small text-faint">{file.created_at}</span>
      </header>
      {!readable ? (
        <p className="small text-muted">
          {file.association === "pending"
            ? "Submitted on-chain. The content becomes readable once its link to the confirmed transaction is recorded."
            : "Not available to this wallet."}
        </p>
      ) : content.isPending ? (
        <p className="small text-muted">Loading and verifying content…</p>
      ) : content.isError ? (
        <div className="stack-sm">
          <p role="alert" className="form-error">
            {content.error.message}
          </p>
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void content.refetch()}
            >
              Retry
            </Button>
          </div>
        </div>
      ) : (
        <>
          {m!.text ? (
            <SafeText text={m!.text} />
          ) : (
            <p className="small text-muted">No written content.</p>
          )}
          {m!.attachments.length > 0 && (
            <ul className="attached" aria-label="Committed attachments">
              {m!.attachments.map((a) => {
                const available = files.some(
                  (f) =>
                    f.content_hash === a.sha256 &&
                    f.kind === "file" &&
                    (f.status === "linked" || f.status === "ready"),
                );
                return (
                  <li key={a.sha256}>
                    <span className="file-name">{a.name}</span>
                    <span className="small text-faint">
                      {(a.byteSize / 1024).toFixed(1)} KB
                    </span>
                    {available ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void download(a.name, a.sha256)}
                      >
                        Download & verify
                      </Button>
                    ) : (
                      <span className="small text-muted">
                        Available once linked
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="small text-muted integrity" data-testid="integrity">
            <ShieldCheck size={13} aria-hidden="true" />{" "}
            {onChain
              ? "Verified: this content matches the fingerprint recorded on-chain and can’t be changed."
              : file.category === "evidence"
                ? "Verified against its recorded fingerprint. Additional evidence is kept off-chain and can’t be edited."
                : file.status === "linked"
                  ? "Verified against its recorded fingerprint."
                  : "Prepared but not yet confirmed on-chain."}
          </p>
        </>
      )}
      <p className="small text-faint">
        Fingerprint <Hash value={file.content_hash} />
      </p>
    </article>
  );
}
