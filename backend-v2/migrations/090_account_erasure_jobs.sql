-- Additive queue. Keep the established account_deletions status domain for existing readers.
BEGIN IMMEDIATE;
CREATE TABLE account_erasure_jobs (
  deletion_seq INTEGER PRIMARY KEY REFERENCES account_deletions(seq),
  state TEXT NOT NULL CHECK (state IN ('processing','retry_pending','manual_review','completed')),
  stage TEXT NOT NULL CHECK (stage IN ('stripe','local','completed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TEXT,
  lease_token TEXT,
  lease_until TEXT,
  stripe_checkpoint TEXT,
  last_error_code TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_account_erasure_jobs_ready ON account_erasure_jobs(state, next_attempt_at, lease_until);
CREATE INDEX idx_account_deletions_user_seq ON account_deletions(user_id, seq DESC);

-- The previous processor may already have committed some destructive steps for these rows.
INSERT INTO account_erasure_jobs (deletion_seq, state, stage, last_error_code, updated_at)
SELECT seq, 'manual_review', 'local', 'legacy_partial_state', updated_at
FROM account_deletions WHERE status IN ('failed','erasing');

INSERT INTO permissions (id,module,name,description)
VALUES ('privacy.erasure.retry','audit','重试账户擦除','将已核对的人工审查任务加入重试队列');

PRAGMA user_version = 90;
COMMIT;
