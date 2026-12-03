// Shared non-secret wire types. All authorization/hashing is repeated server-side.
export type FileCategory = "deliverable" | "opening" | "response" | "evidence";
export interface FileRecord {
  id: string;
  category: FileCategory;
  filename: string;
  media_type: string;
  byte_size: number;
  content_hash: string;
  status: string;
  uploader: string;
  project_id: string;
  milestone_index: number;
  dispute_id: string | null;
  transaction_hash: string | null;
  created_at: string;
  /** "manifest": canonical written-content manifest committed on-chain. */
  kind: "file" | "manifest";
  /** For an attachment committed through a linked manifest, that manifest. */
  manifest_id: string | null;
  /**
   * "pending": a staged deliverable whose hash matches the live on-chain
   * submission but whose receipt association is not recorded yet.
   */
  association?: "pending";
}
export interface PersistentProject {
  id: string;
  title: string;
  description: string;
  revision: number;
  milestones: { onchain_index: number; name: string; description: string }[];
}
export const FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/plain",
] as const;
/** Plain-language state of a private file for the people who can see it. */
export function fileStateLabel(file: FileRecord) {
  if (file.category === "evidence") return "Off-chain case attachment";
  if (file.status === "linked")
    return "Submitted · Confirmed on-chain reference";
  if (file.association === "pending")
    return "Submitted on-chain · file link pending";
  if (file.status === "ready")
    return file.category === "deliverable"
      ? "Uploaded · not submitted yet"
      : "Uploaded · not yet referenced on-chain";
  if (file.status === "uploading") return "Upload in progress";
  if (file.status === "failed") return "Upload failed";
  return file.status;
}
