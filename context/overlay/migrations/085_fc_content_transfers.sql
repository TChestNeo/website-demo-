BEGIN IMMEDIATE;

CREATE TABLE fc_content_transfers (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  generation TEXT NOT NULL,
  expires_at INTEGER,
  operation TEXT,
  manifest_hash TEXT,
  result_json TEXT,
  PRIMARY KEY (user_id, scope, transfer_id),
  CHECK ((operation IS NULL AND manifest_hash IS NULL AND result_json IS NULL) OR
         (operation IS NOT NULL AND manifest_hash IS NOT NULL AND result_json IS NOT NULL))
) WITHOUT ROWID;
CREATE INDEX idx_fc_content_transfers_expiry ON fc_content_transfers(expires_at);

CREATE TABLE fc_content_transfer_parts (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  part_index INTEGER NOT NULL CHECK (part_index >= 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  bytes BLOB NOT NULL CHECK (length(bytes) > 0 AND length(bytes) <= 2097152),
  PRIMARY KEY (user_id, scope, transfer_id, part_index),
  FOREIGN KEY (user_id, scope, transfer_id) REFERENCES fc_content_transfers(user_id, scope, transfer_id) ON DELETE CASCADE
) WITHOUT ROWID;

PRAGMA user_version = 85;
COMMIT;
