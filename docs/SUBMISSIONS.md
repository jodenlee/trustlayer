# Written submissions and committed content

Milestone deliveries, dispute openings, dispute responses and additional case evidence now carry written content as well as private files. All of it stays private (server-mediated, SIWE-authenticated, live on-chain role checks); only a fingerprint goes on-chain. **No contract, ABI, manifest or economics change.**

## Architecture

The contracts already commit an arbitrary non-zero `bytes32` for `submitMilestone`, `openDispute` and `respondToDispute`. That `bytes32` is now the SHA-256 of a **submission manifest**:

```json
{"attachments":[{"byteSize":16047,"mediaType":"application/pdf","name":"report.pdf","sha256":"0x…"}],
 "chainId":11155111,"disputeId":null,"escrow":"0x…","kind":"deliverable","milestoneIndex":0,
 "projectId":"0","schema":"trustlayer.submission/1","text":"Work complete. Review at https://…"}
```

(Shown wrapped; the real bytes have no whitespace.)

**Deterministic encoding** (`src/lib/submission-manifest.ts`, shared by browser and server):

- Fixed key order, no whitespace, and `JSON.stringify` string escaping.
- Text is NFC-normalized, with `\n` line endings and outer whitespace trimmed.
- Attachments are sorted by hash. Duplicates, lone surrogates and control characters are rejected.
- Limits: at most 10,000 characters and at most 5 attachments. At least one of text or attachments is required.
- `parseManifest` rejects any bytes that are not exactly canonical, so a manifest has exactly one byte form and one hash.

**Scope binding.** The manifest names the chain, escrow, project, milestone, kind and (for responses and evidence) the case. It can't be replayed elsewhere: the server rejects a mis-scoped manifest at upload (`manifest_scope`).

**Attachments** keep their own exact-byte SHA-256. Each is uploaded first as a normal private file. The manifest lists each attachment's hash, size, type and name, and the server requires every listed attachment to be an existing upload by the same wallet in the same milestone and category (`manifest_attachment`).

**Commitment and linking.**

1. The manifest is stored as a private `text/plain` file (`kind='manifest'`, `submission.json`).
2. After the transaction confirms, the existing receipt-verified association runs: the server checks the canonical, successful receipt from the uploader and that the on-chain hash equals the manifest's SHA-256.
3. In the same database transaction, the server links exactly the attachments the verified manifest commits to (`manifest_id`).
4. If association was missed, either participant can recover it without a new transaction. This now covers openings and responses as well as deliverables.

**Reading.**

- The browser downloads the manifest, recomputes its SHA-256 and compares it with the on-chain fingerprint ("Verified: this content matches the fingerprint recorded on-chain"). Each attachment download is checked against its own hash.
- Text is rendered as React text nodes. Only absolute `http(s)` URLs become links, with `rel="noopener noreferrer nofollow ugc"` and `target="_blank"`. Markup is shown literally.

**Immutability.**

- Manifest bytes, hash and record are immutable (database trigger), and the hash is on-chain.
- Changing text before submission means preparing a new manifest.
- Additional evidence is off-chain, linked on upload and append-only until the response deadline, as before.

## Compatibility with existing submissions

- **Existing file-only submissions are unchanged.** Their on-chain hash is the file's own hash, and they keep `kind='file'` with no manifest. They are verified exactly as before, and a file's bytes are never parsed as a manifest. A PDF is not canonical JSON and is rejected by `parseManifest`.
- New file-only submissions use a manifest with empty text and one attachment.
- Projects 0 and 1 on Sepolia, and their PDFs, are untouched.

## Database migration (additive)

`supabase/migrations/202612030003_submission_manifests.sql`:

- `files.kind` (`'file'` by default) and `files.manifest_id` (nullable self-reference), plus two consistency checks and an index.
- The unique "one linked on-chain reference" index is replaced by an equivalent one that exempts attachments bound to a manifest (`manifest_id IS NOT NULL`). For all existing rows `manifest_id` is NULL, so uniqueness on existing data is identical.
- `protect_file()` is extended: `kind` is immutable, and `manifest_id` can be set only once, together with the transition to `linked`.

Old application code keeps working against the migrated schema: it inserts without `kind`, which defaults to `'file'`. The new code **requires** the migration.

**Procedure (owner connection; do not run against production without approval):**

```powershell
# 1. Back up / snapshot the hosted database (Supabase dashboard → Database → Backups).
# 2. Apply with the OWNER connection from a trusted workstation (never from Vercel):
npm.cmd --prefix apps/web run db:migrate        # uses DATABASE_MIGRATION_URL from apps/web/.env.local
# 3. Confirm the restricted runtime role still passes (read-only):
npm.cmd --prefix apps/web run db:runtime:check
# 4. Deploy the application only after the migration succeeded.
```

`db:migrate` applies checksummed migrations in order and never edits an applied one. Local tests and PGlite apply all migrations automatically.

## User-facing numbering

- Projects and disputes display as on-chain ID + 1: Project #1 is ID 0, and Dispute #1 is dispute 0.
- Use `projectLabel`, `disputeLabel` and `rawIdLabel` (`src/lib/display-ids.ts`).
- Routes, API parameters, contract calls, events and database keys keep the raw IDs (`/projects/0`). Raw IDs appear in transaction review dialogs and project lists.

## Not included

- **Client approval feedback.** Optional feedback needs its own off-chain storage and authorization model. It must not be confused with committed content, and approval itself is an irreversible on-chain action. It is deferred rather than squeezed into the file model.
- **Edits after preparation.** Prepared-but-unsubmitted manifests are retained like other drafts (uploaded bytes are never deleted automatically).
