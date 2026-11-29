-- Keep submitted and published versions independent and retain approved snapshots.
ALTER TABLE fc_extension_versions ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending_review'
  CHECK (review_status IN ('pending_review','approved','rejected'));
ALTER TABLE fc_extension_versions ADD COLUMN bundle TEXT;

-- A suspended extension still has a last published version. Its parent status
-- continues to prevent that version from serving any executable files.
UPDATE fc_extension_versions SET review_status = 'approved'
WHERE EXISTS (
  SELECT 1 FROM fc_extensions e
  WHERE e.id = fc_extension_versions.extension_id
    AND e.status IN ('approved','official','suspended')
    AND CASE WHEN json_valid(e.manifest) THEN json_extract(e.manifest, '$.version') END = fc_extension_versions.version
)
OR EXISTS (
  SELECT 1 FROM fc_extension_installs i WHERE i.extension_id = fc_extension_versions.extension_id
    AND i.version = fc_extension_versions.version
);

-- Older stores overwrote the listing when a revision was submitted. Restore
-- the latest version with evidence of prior installation and retain the pending revision.
WITH previous_listing AS (
  SELECT v.extension_id, v.manifest,
    row_number() OVER (PARTITION BY v.extension_id ORDER BY v.seq DESC) AS position
  FROM fc_extension_versions v JOIN fc_extensions e ON e.id = v.extension_id
  WHERE e.status = 'pending_review' AND v.review_status = 'approved' AND json_valid(v.manifest)
)
UPDATE fc_extensions AS e
SET status = CASE WHEN e.official_at IS NULL THEN 'approved' ELSE 'official' END,
    name = coalesce(json_extract(p.manifest, '$.name'), e.name),
    description = coalesce(json_extract(p.manifest, '$.description'), ''),
    icon = json_extract(p.manifest, '$.icon'),
    preview = json_extract(p.manifest, '$.preview'),
    min_tier = coalesce(json_extract(p.manifest, '$.minTier'), 'free'),
    manifest = p.manifest
FROM previous_listing p
WHERE e.id = p.extension_id AND p.position = 1;

CREATE TABLE fc_extension_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL,
  version TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('storage','draft.read','draft.media','wiki.read','network.read','extensions.peer')),
  constraint_json TEXT NOT NULL,
  PRIMARY KEY (user_id, extension_id, version, scope),
  FOREIGN KEY (extension_id, version) REFERENCES fc_extension_versions(extension_id, version) ON DELETE CASCADE
);

CREATE TABLE fc_extension_storage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL REFERENCES fc_extensions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value_json TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  PRIMARY KEY (user_id, extension_id, name)
);
