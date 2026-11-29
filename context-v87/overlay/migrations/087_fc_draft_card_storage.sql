BEGIN IMMEDIATE;

ALTER TABLE fluidcanvas_drafts ADD COLUMN storage_v INTEGER NOT NULL DEFAULT 0 CHECK (storage_v IN (0, 1));

CREATE TABLE fc_draft_payloads (
  user_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  metadata TEXT NOT NULL,
  card_order TEXT NOT NULL,
  PRIMARY KEY (user_id, doc_id),
  FOREIGN KEY (user_id, doc_id) REFERENCES fluidcanvas_drafts(user_id, doc_id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE TABLE fc_draft_cards (
  user_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  content_bytes INTEGER NOT NULL CHECK (content_bytes > 0),
  extension_related INTEGER NOT NULL CHECK (extension_related IN (0, 1)),
  content TEXT NOT NULL,
  PRIMARY KEY (user_id, doc_id, card_id),
  FOREIGN KEY (user_id, doc_id) REFERENCES fc_draft_payloads(user_id, doc_id) ON DELETE CASCADE
);
CREATE INDEX idx_fc_draft_card_digests
  ON fc_draft_cards(user_id, doc_id, card_id, content_hash, content_bytes, extension_related);

-- An unaware application must not overwrite the placeholder of a segmented draft.
CREATE TRIGGER fc_draft_prevent_unaware_write
BEFORE UPDATE OF data ON fluidcanvas_drafts
WHEN NEW.storage_v = 1 AND NEW.data <> '{}'
BEGIN
  SELECT RAISE(ABORT, 'Segmented FluidCanvas drafts require a compatible application');
END;

PRAGMA user_version = 87;
COMMIT;
