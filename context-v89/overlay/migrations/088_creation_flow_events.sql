CREATE TABLE IF NOT EXISTS creation_flow_events (
  flow_id TEXT NOT NULL,
  event TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (flow_id, event)
);

CREATE INDEX IF NOT EXISTS idx_creation_flow_seen_at ON creation_flow_events(seen_at);
