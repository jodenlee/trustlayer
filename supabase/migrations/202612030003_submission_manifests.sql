-- Additive and backward-compatible: versioned submission manifests.
-- A manifest is a private canonical-JSON file whose SHA-256 is the bytes32
-- committed on-chain; it commits to written content plus the exact-byte
-- SHA-256 of each attached file. Existing rows default to kind='file' with no
-- manifest, so every existing file-only submission keeps its meaning.
ALTER TABLE trustlayer.files
  ADD COLUMN kind text NOT NULL DEFAULT 'file' CHECK (kind IN ('file','manifest'));
ALTER TABLE trustlayer.files
  ADD COLUMN manifest_id uuid REFERENCES trustlayer.files(id);
ALTER TABLE trustlayer.files
  ADD CONSTRAINT files_manifest_text CHECK (kind <> 'manifest' OR media_type = 'text/plain');
ALTER TABLE trustlayer.files
  ADD CONSTRAINT files_attachment_is_file CHECK (manifest_id IS NULL OR kind = 'file');
CREATE INDEX files_manifest ON trustlayer.files(manifest_id);

-- One linked PRIMARY on-chain reference per milestone/category/case, as before.
-- Attachments bound to a linked manifest (manifest_id set) are committed through
-- that manifest and are exempt. For all existing rows manifest_id is NULL, so the
-- replacement index enforces exactly the same uniqueness on existing data.
CREATE UNIQUE INDEX files_one_chain_reference_v2 ON trustlayer.files
  (deployment_id,project_id,milestone_index,category,COALESCE(dispute_id,-1))
  WHERE status='linked' AND category<>'evidence' AND manifest_id IS NULL;
DROP INDEX trustlayer.files_one_chain_reference;

-- Extend immutability to the new columns: kind never changes, and a manifest
-- binding can only be set once, together with the transition to linked.
CREATE OR REPLACE FUNCTION trustlayer.protect_file() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'File audit records are retained'; END IF;
  IF OLD.status='linked' OR ROW(NEW.id,NEW.deployment_id,NEW.project_id,NEW.milestone_index,NEW.category,NEW.uploader,NEW.idempotency_key,NEW.filename,NEW.media_type,NEW.byte_size,NEW.content_hash,NEW.bucket,NEW.object_path,NEW.created_at,NEW.kind)
    IS DISTINCT FROM ROW(OLD.id,OLD.deployment_id,OLD.project_id,OLD.milestone_index,OLD.category,OLD.uploader,OLD.idempotency_key,OLD.filename,OLD.media_type,OLD.byte_size,OLD.content_hash,OLD.bucket,OLD.object_path,OLD.created_at,OLD.kind) THEN
    RAISE EXCEPTION 'Immutable file record';
  END IF;
  IF NEW.dispute_id IS DISTINCT FROM OLD.dispute_id AND NOT (OLD.category='opening' AND OLD.dispute_id IS NULL AND NEW.status='linked') THEN RAISE EXCEPTION 'Invalid case binding'; END IF;
  IF NEW.manifest_id IS DISTINCT FROM OLD.manifest_id AND NOT (OLD.manifest_id IS NULL AND NEW.status='linked') THEN RAISE EXCEPTION 'Invalid manifest binding'; END IF;
  NEW.updated_at=now(); RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION trustlayer.protect_file() FROM PUBLIC;
