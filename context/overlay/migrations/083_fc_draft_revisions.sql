BEGIN IMMEDIATE;

ALTER TABLE fluidcanvas_drafts ADD COLUMN sync_hash TEXT;
ALTER TABLE fluidcanvas_drafts ADD COLUMN sync_deleted INTEGER NOT NULL DEFAULT 0 CHECK (sync_deleted IN (0,1));

CREATE TABLE fc_draft_receipts (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  revision INTEGER NOT NULL,
  content_hash TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, doc_id, request_id),
  FOREIGN KEY (user_id, doc_id) REFERENCES fluidcanvas_drafts(user_id, doc_id) ON DELETE CASCADE
);
CREATE INDEX idx_fc_draft_receipts_recent ON fc_draft_receipts(user_id, doc_id, seq DESC);
CREATE INDEX idx_fc_draft_recent ON fluidcanvas_drafts(user_id, sync_deleted, updated_at DESC);

-- A previous binary may still save a draft using only the original columns during rollback.
CREATE TRIGGER trg_fc_draft_legacy_update
AFTER UPDATE OF data ON fluidcanvas_drafts
WHEN NEW.sync_hash IS OLD.sync_hash AND NEW.sync_deleted = OLD.sync_deleted
  AND (NEW.data IS NOT OLD.data OR (NEW.sync_deleted = 1 AND NEW.version <> OLD.version))
BEGIN
  UPDATE fluidcanvas_drafts SET sync_hash = NULL, sync_deleted = 0 WHERE user_id = NEW.user_id AND doc_id = NEW.doc_id;
END;

PRAGMA user_version = 83;
COMMIT;
