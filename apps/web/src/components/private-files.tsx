"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalDeployment } from "@trustlayer/contracts";
import { useBackendAuth } from "./auth-provider";
import { backendRequest } from "@/lib/auth-client";
import { metadataScope } from "@/lib/metadata-client";
import {
  FILE_TYPES,
  fileStateLabel,
  type FileCategory,
  type FileRecord,
} from "@/lib/files";
import { Button, Disclosure, Field, Hash, Input } from "./ui";
import { useFileDraft } from "./file-draft-provider";
import { localClient } from "@/lib/blockchain/config";
import {
  findReferenceTransaction,
  type ReferenceTarget,
} from "@/lib/blockchain/file-recovery";
import { SubmissionView } from "./submission-view";

export async function browserFileHash(bytes: ArrayBuffer) {
  return `0x${Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
export function fileAssociationUrl(manifest: LocalDeployment, id: string) {
  return `/api/files/${id}/associate?${metadataScope(manifest)}`;
}
export function PrivateFiles({
  manifest,
  projectId,
  index,
  disputeId,
  category,
  canUpload,
  onSelected,
  submittedHash,
  committed,
  compact = false,
  attachedIds = [],
}: {
  manifest: LocalDeployment;
  projectId: bigint;
  index: number;
  disputeId?: bigint;
  category: FileCategory;
  canUpload: boolean;
  onSelected?: (file: FileRecord) => void;
  /** The deliverable hash committed on-chain, once the milestone is submitted. */
  submittedHash?: string;
  /** On a case page: the opening and response hashes recorded on-chain. */
  committed?: { opening?: string; response?: string };
  /** Inside a submission composer: only the uploader's attachable drafts. */
  compact?: boolean;
  attachedIds?: string[];
}) {
  const auth = useBackendAuth();
  const query = metadataScope(manifest);
  query.set("projectId", String(projectId));
  query.set("milestoneIndex", String(index));
  if (disputeId !== undefined) query.set("disputeId", String(disputeId));
  const target = query.toString();
  const files = useQuery({
    // The on-chain submission changes what participants can see: refetch.
    queryKey: ["private-files", auth.session?.address, target, submittedHash],
    enabled: !!auth.session,
    gcTime: 0,
    queryFn: () =>
      backendRequest<{ files: FileRecord[]; maxBytes?: number }>(
        `/api/files?${target}`,
      ),
  });
  const draftScope = `${auth.session?.address ?? "signed-out"}:${target}:${category}`;
  const { store, draft, authorized } = useFileDraft(draftScope);
  const queries = useQueryClient();
  const selection = draft?.file;
  const progress = draft?.phase === "uploading" ? draft.progress : undefined;
  const [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState("");
  const live = useRef(true);
  const identity = auth.session
    ? `${auth.session.address}:${auth.session.expiresAt}`
    : undefined;
  const currentIdentity = useRef(identity);
  useLayoutEffect(() => {
    currentIdentity.current = identity;
    return () => {
      currentIdentity.current = undefined;
    };
  }, [identity]);
  const active = () =>
    live.current && !!identity && currentIdentity.current === identity;
  const visibleFiles = files.data?.files.filter(
    (file) => disputeId !== undefined || file.category === category,
  );
  const [recovering, setRecovering] = useState(false);
  const attempted = useRef(new Set<string>());
  /**
   * Link a deliverable whose on-chain submission is confirmed but whose
   * association was never recorded. Finds the original confirmed submission
   * transaction (read-only) and asks the server to verify and record it.
   * Never sends a blockchain transaction.
   */
  function referenceTarget(file: FileRecord): ReferenceTarget | undefined {
    if (file.category === "deliverable")
      return { category: "deliverable", projectId, index };
    if (disputeId === undefined) return undefined;
    return file.category === "opening"
      ? { category: "opening", projectId, index, disputeId }
      : file.category === "response"
        ? { category: "response", disputeId }
        : undefined;
  }
  async function recover(file: FileRecord) {
    const reference = referenceTarget(file);
    if (recovering || !reference) return;
    setRecovering(true);
    setMessage("Linking the submitted content to its confirmed transaction…");
    try {
      const transactionHash = await findReferenceTransaction(
        localClient,
        manifest,
        reference,
        file.content_hash as `0x${string}`,
      );
      if (!transactionHash)
        throw new Error(
          "The confirmed submission transaction wasn’t found yet. Retry in a moment.",
        );
      await backendRequest(fileAssociationUrl(manifest, file.id), "POST", {
        transactionHash,
        ...(file.category !== "deliverable" && disputeId !== undefined
          ? { disputeId: String(disputeId) }
          : {}),
      });
      if (!active()) return;
      setMessage(
        "Submitted content linked to its confirmed transaction. No new blockchain transaction was sent.",
      );
      await files.refetch();
    } catch (e) {
      if (active())
        setMessage(
          `File link not completed: ${e instanceof Error ? e.message : "the backend is unavailable."} Nothing was sent on-chain; you can retry safely.`,
        );
    } finally {
      setRecovering(false);
    }
  }
  const pending = compact
    ? undefined
    : visibleFiles?.find(
        (file) => file.association === "pending" && referenceTarget(file),
      );
  const me = auth.session?.address;
  // Committed submissions render as one unit; their attachments are nested.
  const manifests = (visibleFiles ?? [])
    .filter((f) => f.kind === "manifest")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const bound = new Set(
    (visibleFiles ?? [])
      .filter(
        (f) => f.manifest_id && manifests.some((m) => m.id === f.manifest_id),
      )
      .map((f) => f.id),
  );
  const rows = (visibleFiles ?? [])
    .filter((f) => f.kind !== "manifest" && !bound.has(f.id))
    .filter(
      (f) =>
        !compact ||
        (f.uploader === me && f.status === "ready" && f.category === category),
    );
  const committedFor = (f: FileRecord) =>
    f.category === "deliverable"
      ? submittedHash
      : f.category === "opening"
        ? committed?.opening
        : f.category === "response"
          ? committed?.response
          : undefined;
  const roleOf = (f: FileRecord) => (f.uploader === me ? "You" : undefined);
  useEffect(() => {
    // Recover automatically once per file per mount; a manual retry remains.
    if (!pending || !auth.session || attempted.current.has(pending.id)) return;
    attempted.current.add(pending.id);
    void recover(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.id, auth.session?.address]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function upload() {
    if (!identity || !auth.session) return;
    const attempt = store.start(draftScope);
    if (!attempt) return;
    const { file: selected, key, request } = attempt;
    const actor = auth.session.address;
    const permitted = () =>
      store.get(draftScope)?.request === request && authorized(identity, actor);
    const expired =
      "Authentication expired or changed. Sign in and retry the same selected file; do not resend a blockchain transaction.";
    setMessage("");
    try {
      if (
        !selected.size ||
        selected.size > (files.data?.maxBytes ?? 10 * 1024 * 1024)
      )
        throw new Error(
          `Select a non-empty file of at most ${Math.floor((files.data?.maxBytes ?? 10 * 1024 * 1024) / 1024 / 1024)} MiB.`,
        );
      const bytes = await selected.arrayBuffer(),
        hash = await browserFileHash(bytes);
      if (!permitted()) return;
      const result = await new Promise<{ file: FileRecord }>(
        (resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", `/api/files?${target}&category=${category}`);
          xhr.withCredentials = true;
          xhr.timeout = 120_000;
          xhr.ontimeout = () =>
            reject(
              new Error(
                "Upload confirmation timed out. Retry the same file/key; do not resend a blockchain transaction.",
              ),
            );
          xhr.onabort = () =>
            reject(
              new Error(
                "Upload interrupted. Reuse the same file/key to recover its status.",
              ),
            );
          xhr.setRequestHeader("Content-Type", selected.type || "text/plain");
          xhr.setRequestHeader(
            "X-File-Name",
            encodeURIComponent(selected.name),
          );
          xhr.setRequestHeader("X-Content-SHA256", hash);
          xhr.setRequestHeader("Idempotency-Key", key);
          xhr.upload.onprogress = (e) => {
            if (permitted() && e.lengthComputable)
              store.update(draftScope, request, {
                progress: Math.round((e.loaded / e.total) * 100),
              });
          };
          xhr.onload = () => {
            try {
              const data = JSON.parse(xhr.responseText);
              if (xhr.status >= 200 && xhr.status < 300) resolve(data);
              else
                reject(
                  new Error(
                    xhr.status === 401
                      ? "Authentication expired. Sign in and retry the same selected file."
                      : (data.error?.message ?? "Upload failed."),
                  ),
                );
            } catch {
              reject(
                new Error(
                  xhr.status === 413
                    ? "The file is larger than the hosting upload limit. Choose a smaller file."
                    : "Upload response was unreadable. Retry the same file.",
                ),
              );
            }
          };
          xhr.onerror = () =>
            reject(
              new Error(
                "Upload status is uncertain. Retry the same file/key; do not resend a blockchain transaction.",
              ),
            );
          xhr.send(bytes);
        },
      );
      if (!permitted()) return;
      store.update(draftScope, request, {
        phase: "success",
        progress: undefined,
        result: result.file,
        message: `Uploaded privately. SHA-256 ${result.file.content_hash}. ${category === "evidence" ? "Off-chain evidence only." : "Not yet submitted on-chain."}`,
      });
      if (active()) onSelected?.(result.file);
    } catch (e) {
      store.update(draftScope, request, {
        phase: "failed",
        progress: undefined,
        result: undefined,
        message: permitted()
          ? e instanceof Error
            ? e.message
            : "Retry the same selected file."
          : expired,
      });
    } finally {
      if (
        store.get(draftScope)?.request === request &&
        store.get(draftScope)?.phase === "uploading"
      )
        store.update(draftScope, request, {
          phase: "failed",
          progress: undefined,
          result: undefined,
          message: expired,
        });
      if (authorized(identity, actor))
        await queries.invalidateQueries({
          queryKey: ["private-files", actor, target],
        });
    }
  }
  async function download(file: FileRecord) {
    setMessage("Verifying private file…");
    try {
      const response = await fetch(
        `/api/files/${file.id}?${metadataScope(manifest)}`,
        { credentials: "same-origin", cache: "no-store" },
      );
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error?.message ?? "Download failed.");
      }
      const bytes = await response.arrayBuffer();
      if ((await browserFileHash(bytes)) !== file.content_hash)
        throw new Error("Downloaded file failed SHA-256 verification.");
      if (!active()) return;
      const url = URL.createObjectURL(
          new Blob([bytes], { type: "application/octet-stream" }),
        ),
        a = document.createElement("a");
      a.href = url;
      a.download = file.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(
        "SHA-256 verified against the recorded file bytes. This does not prove authorship or quality.",
      );
    } catch (e) {
      if (active())
        setMessage(e instanceof Error ? e.message : "Private download failed.");
    }
  }
  async function link(file: FileRecord) {
    setMessage("");
    try {
      await backendRequest(fileAssociationUrl(manifest, file.id), "POST", {
        transactionHash: receipt,
        ...(disputeId !== undefined ? { disputeId: String(disputeId) } : {}),
      });
      if (!active()) return;
      setMessage(
        "Confirmed reference synchronized. No new blockchain transaction was sent.",
      );
      await files.refetch();
    } catch (e) {
      if (active())
        setMessage(e instanceof Error ? e.message : "Association failed.");
    }
  }
  if (!auth.session)
    return (
      <p className="small text-muted">
        Authentication required or expired. Sign in as a relevant participant or
        assigned juror to access private files.
      </p>
    );
  const heading =
    disputeId !== undefined
      ? "Case submissions"
      : category === "deliverable"
        ? "Delivered work"
        : category === "opening"
          ? "Evidence for the dispute"
          : category === "response"
            ? "Response evidence"
            : "Case files";
  return (
    <div className="files" aria-label="Private files">
      <div>
        {!compact && <h3 className="small">{heading}</h3>}
        <p className="field-hint">
          Private to the parties{disputeId !== undefined ? " and jurors" : ""}.
          PDF, PNG, JPEG or text, up to{" "}
          {Math.round((files.data?.maxBytes ?? 10 * 1024 * 1024) / 1024 / 1024)}{" "}
          MiB. Downloads are checked against their SHA-256 fingerprint.
        </p>
      </div>
      {canUpload && (
        <div className="stack-sm">
          <Field
            id={`private-file-${category}-${index}`}
            label={`Select ${category} file`}
          >
            <Input
              type="file"
              id={`private-file-${category}-${index}`}
              accept={FILE_TYPES.join(",")}
              disabled={draft?.phase === "uploading"}
              onChange={(e) => {
                store.select(draftScope, e.target.files?.[0]);
                setMessage("");
              }}
            />
          </Field>
          {selection && (
            <p className="small text-muted">
              File selected: {selection.name} · {selection.size} bytes ·{" "}
              {selection.type || "text/plain"}
            </p>
          )}
          <div className="button-row">
            <Button
              variant="secondary"
              size="sm"
              disabled={!selection || progress !== undefined}
              onClick={() => void upload()}
            >
              {progress === undefined
                ? "Upload privately"
                : `Uploading ${progress}%`}
            </Button>
          </div>
          {progress !== undefined && (
            <progress
              aria-label="Private upload progress"
              max={100}
              value={progress}
            />
          )}
        </div>
      )}
      {files.error && (
        <div className="stack-sm">
          <p role="alert" className="form-error">
            File listing unavailable. {files.error.message}
          </p>
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void files.refetch()}
            >
              Retry file listing
            </Button>
          </div>
        </div>
      )}
      {files.isPending && (
        <p className="small text-muted">Loading private files…</p>
      )}
      {!compact &&
        manifests.map((m) => (
          <SubmissionView
            key={m.id}
            manifest={manifest}
            file={m}
            files={visibleFiles ?? []}
            committedHash={committedFor(m)}
            readable={
              m.status === "linked" ||
              (m.status === "ready" && m.uploader === me)
            }
            roleLabel={roleOf(m)}
          />
        ))}
      {!compact &&
        manifests
          .filter((m) => m.association === "pending")
          .map((m) => (
            <div className="button-row" key={`link-${m.id}`}>
              <Button
                variant="secondary"
                size="sm"
                disabled={recovering || !referenceTarget(m)}
                onClick={() => void recover(m)}
              >
                {recovering ? "Linking…" : "Link submitted content"}
              </Button>
            </div>
          ))}
      {!compact &&
        files.isSuccess &&
        !files.isFetching &&
        visibleFiles?.length === 0 && (
          <p className="small text-muted" data-testid="files-empty">
            {category === "deliverable" && submittedHash
              ? "A deliverable was submitted on-chain, but no private file is linked to it yet. The freelancer can link the uploaded file without a new transaction."
              : category === "deliverable"
                ? "No deliverable submitted yet."
                : "No files recorded yet."}
          </p>
        )}
      {rows.map((file) => (
        <div key={file.id} className="file-row">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="file-name">{file.filename}</span>
            <span className="small text-faint">
              {(file.byte_size / 1024).toFixed(1)} KB
            </span>
          </div>
          <p className="small text-muted" data-testid="file-state">
            {fileStateLabel(file)}
            {" · "}
            {file.created_at}
          </p>
          <p className="small text-muted">
            SHA-256 <Hash value={file.content_hash} />
          </p>
          <div className="button-row">
            {(file.status === "linked" ||
              (file.status === "ready" &&
                file.uploader === auth.session!.address)) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void download(file)}
              >
                Download & verify
              </Button>
            )}
            {file.association === "pending" && (
              <Button
                variant="secondary"
                size="sm"
                disabled={recovering}
                onClick={() => void recover(file)}
              >
                {recovering ? "Linking…" : "Link submitted file"}
              </Button>
            )}
            {file.uploader === auth.session!.address &&
              file.status === "ready" &&
              file.kind === "file" &&
              file.association !== "pending" &&
              file.category === category &&
              onSelected &&
              (attachedIds.includes(file.id) ? (
                <span className="small text-muted">Attached</span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onSelected(file)}
                >
                  Attach to submission
                </Button>
              ))}
            {file.uploader === auth.session!.address &&
              file.status === "failed" && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await backendRequest(
                        `/api/files/${file.id}?${metadataScope(manifest)}`,
                        "DELETE",
                      );
                      await files.refetch();
                    } catch (e) {
                      setMessage(
                        e instanceof Error
                          ? e.message
                          : "Draft removal failed.",
                      );
                    }
                  }}
                >
                  Remove empty failed reservation
                </Button>
              )}
          </div>
          {file.uploader === auth.session!.address &&
            file.status !== "linked" &&
            file.category !== "evidence" && (
              <Disclosure plain summary="Link to a confirmed transaction">
                <div className="stack-sm">
                  <Field
                    id={`receipt-${file.id}`}
                    label="Confirmed transaction hash for association"
                    hint="Only needed if linking failed after a confirmed submission. This never sends a new transaction."
                  >
                    <Input
                      id={`receipt-${file.id}`}
                      spellCheck={false}
                      value={receipt}
                      onChange={(e) => setReceipt(e.target.value.trim())}
                    />
                  </Field>
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!/^0x[0-9a-fA-F]{64}$/.test(receipt)}
                      onClick={() => void link(file)}
                    >
                      Retry confirmed association
                    </Button>
                  </div>
                </div>
              </Disclosure>
            )}
        </div>
      ))}
      {canUpload && draft?.message && (
        <p aria-live="polite" className="small break-words">
          {draft.phase === "failed" && <span>Upload failed. </span>}
          <span>{draft.message}</span>
        </p>
      )}
      {message && (
        <p aria-live="polite" className="small break-words">
          {message}
        </p>
      )}
    </div>
  );
}
