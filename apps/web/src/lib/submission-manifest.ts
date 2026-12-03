/**
 * Versioned, deterministic submission manifests.
 *
 * A manifest commits to written content plus the exact-byte SHA-256 of every
 * attached file. Its canonical UTF-8 bytes are stored as a private file, and
 * the SHA-256 of those bytes is the bytes32 committed on-chain (milestone
 * submission, dispute opening or response) by the existing contracts. Existing
 * file-only submissions are untouched: their on-chain hash is the file's own
 * hash and is never interpreted as a manifest.
 *
 * Canonical form: fixed key order, no whitespace, JSON string escaping as
 * produced by JSON.stringify, NFC text with "\n" line endings, attachments
 * sorted by hash. Parsing rejects any bytes that are not exactly canonical,
 * so one manifest has exactly one byte representation and one hash.
 *
 * Shared by browser and server (no Node-only APIs). Never place manifests or
 * their text on-chain: only the hash is public.
 */
export const MANIFEST_SCHEMA = "trustlayer.submission/1";
export const MANIFEST_FILENAME = "submission.json";
export const MANIFEST_MEDIA_TYPE = "text/plain";
export const MAX_MANIFEST_TEXT = 10_000;
export const MAX_MANIFEST_ATTACHMENTS = 5;

export type ManifestKind = "deliverable" | "opening" | "response" | "evidence";
export interface ManifestAttachment {
  sha256: string;
  byteSize: number;
  mediaType: string;
  name: string;
}
export interface SubmissionManifest {
  schema: typeof MANIFEST_SCHEMA;
  kind: ManifestKind;
  chainId: number;
  escrow: string;
  projectId: string;
  milestoneIndex: number;
  /** The case for responses/evidence; null for deliverables and openings. */
  disputeId: string | null;
  text: string;
  attachments: ManifestAttachment[];
}

const KINDS: ManifestKind[] = [
  "deliverable",
  "opening",
  "response",
  "evidence",
];
const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const UINT = /^(0|[1-9][0-9]{0,77})$/;
const MEDIA = ["application/pdf", "image/png", "image/jpeg", "text/plain"];

export class ManifestError extends Error {}
const fail = (message: string): never => {
  throw new ManifestError(message);
};

/** Normalize written content the same way on every device. */
export function normalizeText(text: string) {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").trim();
}

function checkText(text: string) {
  if (text !== normalizeText(text)) fail("Submission text is not normalized.");
  if (text.length > MAX_MANIFEST_TEXT)
    fail(`Written content is limited to ${MAX_MANIFEST_TEXT} characters.`);
  // Lone surrogates have no stable UTF-8 encoding; control characters other
  // than newline and tab have no place in written content.
  if (
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      text,
    )
  )
    fail("Written content contains invalid characters.");
  if (/[\u0000-\u0008\u000B-\u001F\u007F]/.test(text))
    fail("Written content contains control characters.");
}

function checkManifest(m: SubmissionManifest) {
  if (m.schema !== MANIFEST_SCHEMA) fail("Unsupported submission manifest.");
  if (!KINDS.includes(m.kind)) fail("Unknown submission kind.");
  if (!Number.isSafeInteger(m.chainId) || m.chainId <= 0)
    fail("Invalid chain.");
  if (!ADDRESS.test(m.escrow)) fail("Invalid escrow address.");
  if (!UINT.test(m.projectId)) fail("Invalid project ID.");
  if (
    !Number.isInteger(m.milestoneIndex) ||
    m.milestoneIndex < 0 ||
    m.milestoneIndex > 4
  )
    fail("Invalid milestone index.");
  const caseBound = m.kind === "response" || m.kind === "evidence";
  if (
    caseBound
      ? !(typeof m.disputeId === "string" && UINT.test(m.disputeId))
      : m.disputeId !== null
  )
    fail("Invalid case reference for this submission kind.");
  checkText(m.text);
  if (
    !Array.isArray(m.attachments) ||
    m.attachments.length > MAX_MANIFEST_ATTACHMENTS
  )
    fail(`At most ${MAX_MANIFEST_ATTACHMENTS} attachments are allowed.`);
  const seen = new Set<string>();
  let previous = "";
  for (const a of m.attachments) {
    if (!HASH.test(a.sha256)) fail("Invalid attachment fingerprint.");
    if (seen.has(a.sha256)) fail("The same file is attached twice.");
    if (a.sha256 < previous) fail("Attachments are not in canonical order.");
    seen.add(a.sha256);
    previous = a.sha256;
    if (!Number.isSafeInteger(a.byteSize) || a.byteSize <= 0)
      fail("Invalid attachment size.");
    if (!MEDIA.includes(a.mediaType)) fail("Unsupported attachment type.");
    if (typeof a.name !== "string" || a.name.length < 1 || a.name.length > 120)
      fail("Invalid attachment name.");
  }
  if (!m.text && m.attachments.length === 0)
    fail("Add written content, at least one file, or both.");
}

/** Canonical serialization (fixed key order, no whitespace). */
export function encodeManifest(m: SubmissionManifest): string {
  checkManifest(m);
  const attachments = m.attachments.map(
    (a) =>
      `{"byteSize":${a.byteSize},"mediaType":${JSON.stringify(a.mediaType)},"name":${JSON.stringify(a.name)},"sha256":${JSON.stringify(a.sha256)}}`,
  );
  return (
    `{"attachments":[${attachments.join(",")}]` +
    `,"chainId":${m.chainId}` +
    `,"disputeId":${m.disputeId === null ? "null" : JSON.stringify(m.disputeId)}` +
    `,"escrow":${JSON.stringify(m.escrow)}` +
    `,"kind":${JSON.stringify(m.kind)}` +
    `,"milestoneIndex":${m.milestoneIndex}` +
    `,"projectId":${JSON.stringify(m.projectId)}` +
    `,"schema":${JSON.stringify(m.schema)}` +
    `,"text":${JSON.stringify(m.text)}}`
  );
}

/** Build canonical manifest bytes from user input (normalizes and sorts). */
export function buildManifest(input: {
  kind: ManifestKind;
  chainId: number;
  escrow: string;
  projectId: bigint | string;
  milestoneIndex: number;
  disputeId?: bigint | string | null;
  text: string;
  attachments: ManifestAttachment[];
}): Uint8Array {
  const manifest: SubmissionManifest = {
    schema: MANIFEST_SCHEMA,
    kind: input.kind,
    chainId: input.chainId,
    escrow: input.escrow.toLowerCase(),
    projectId: String(input.projectId),
    milestoneIndex: input.milestoneIndex,
    disputeId:
      input.disputeId === undefined || input.disputeId === null
        ? null
        : String(input.disputeId),
    text: normalizeText(input.text),
    attachments: input.attachments
      .map((a) => ({ ...a, sha256: a.sha256.toLowerCase() }))
      .sort((x, y) => (x.sha256 < y.sha256 ? -1 : x.sha256 > y.sha256 ? 1 : 0)),
  };
  return new TextEncoder().encode(encodeManifest(manifest));
}

/** Strictly parse canonical manifest bytes; anything non-canonical throws. */
export function parseManifest(bytes: Uint8Array): SubmissionManifest {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("The manifest is not valid UTF-8.");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail("The manifest is not valid JSON.");
  }
  const v = value as Record<string, unknown>;
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).sort().join(",") !==
      "attachments,chainId,disputeId,escrow,kind,milestoneIndex,projectId,schema,text"
  )
    fail("Unexpected manifest fields.");
  for (const a of (v.attachments as unknown[]) ?? [])
    if (
      !a ||
      typeof a !== "object" ||
      Object.keys(a).sort().join(",") !== "byteSize,mediaType,name,sha256"
    )
      fail("Unexpected attachment fields.");
  const manifest = v as unknown as SubmissionManifest;
  if (encodeManifest(manifest) !== text)
    fail("The manifest is not in canonical form.");
  return manifest;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    bytes as unknown as ArrayBuffer,
  );
  return `0x${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Verify manifest bytes against the hash committed on-chain and return the
 * parsed manifest. Throws on any mismatch or non-canonical encoding.
 */
export async function verifyManifest(
  bytes: Uint8Array,
  committedHash: string,
): Promise<SubmissionManifest> {
  if ((await sha256Hex(bytes)) !== committedHash.toLowerCase())
    fail("The submission content does not match its on-chain fingerprint.");
  return parseManifest(bytes);
}

/** Only absolute http(s) URLs become links; everything else stays text. */
export function safeLink(candidate: string): string | undefined {
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
