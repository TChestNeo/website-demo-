BEGIN IMMEDIATE;

CREATE TABLE image_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  source_ext TEXT NOT NULL,
  source_mime TEXT NOT NULL,
  source_bytes INTEGER NOT NULL CHECK (source_bytes > 0 AND source_bytes <= 31457280),
  source_sha256 TEXT NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0 CHECK (legacy IN (0, 1)),
  purpose TEXT NOT NULL CHECK (purpose IN ('image', 'photo', 'logo', 'map', 'screenshot')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'processing', 'ready', 'failed')),
  attempted_at INTEGER,
  variants_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(owner_id, doc_id, filename, source_sha256, legacy, purpose)
);

CREATE TABLE image_asset_articles (
  asset_id TEXT NOT NULL REFERENCES image_assets(id) ON DELETE CASCADE,
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  PRIMARY KEY(asset_id, article_id)
);
CREATE INDEX idx_image_asset_articles_article ON image_asset_articles(article_id);

CREATE TABLE image_asset_posts (
  asset_id TEXT NOT NULL REFERENCES image_assets(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  PRIMARY KEY(asset_id, post_id)
);
CREATE INDEX idx_image_asset_posts_post ON image_asset_posts(post_id);

PRAGMA user_version = 86;
COMMIT;
