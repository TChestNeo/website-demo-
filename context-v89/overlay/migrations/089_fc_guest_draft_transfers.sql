CREATE TABLE fc_guest_draft_transfers (
  user_id TEXT NOT NULL,
  work_id TEXT NOT NULL CHECK (length(work_id) = 32 AND work_id NOT GLOB '*[^0-9a-f]*'),
  doc_id TEXT NOT NULL,
  PRIMARY KEY (user_id, work_id),
  UNIQUE (user_id, doc_id),
  FOREIGN KEY (user_id, doc_id) REFERENCES fluidcanvas_drafts (user_id, doc_id) ON DELETE CASCADE
) WITHOUT ROWID;
