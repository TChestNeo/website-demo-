ALTER TABLE fc_extensions ADD COLUMN distribution TEXT NOT NULL DEFAULT 'marketplace'
  CHECK (distribution IN ('marketplace','personal'));
ALTER TABLE fc_extensions ADD COLUMN source_extension_id TEXT;
ALTER TABLE fc_extension_installs ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1));
ALTER TABLE fc_extension_versions ADD COLUMN bundle_sha256 TEXT;
ALTER TABLE fc_extension_versions ADD COLUMN scan_report TEXT;
ALTER TABLE fc_extension_versions ADD COLUMN revoked_at TEXT;
ALTER TABLE fc_extension_versions ADD COLUMN revocation_reason TEXT;
CREATE INDEX idx_fc_extension_distribution_owner ON fc_extensions(distribution, author_id);
