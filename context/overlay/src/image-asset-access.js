'use strict';

const { HttpError } = require('./http');
const { canManageArticle, memberAccess, requireTeamPerm } = require('./team-perms');

const ASSET_ID = /^IMG-[0-9a-f]{32}$/;
const DISPLAY_PATH = /^\/api\/media\/images\/(IMG-[0-9a-f]{32})\/(?:thumbnail|optimized|high)$/;
const EMBEDDED_PATH = /(?:^|[\s"'(=,])\/api\/media\/images\/(IMG-[0-9a-f]{32})\/(?:thumbnail|optimized|high)(?=$|[\s"'?&#),>])/g;

function assetIdFor(url) { return typeof url === 'string' ? DISPLAY_PATH.exec(url)?.[1] : undefined; }

function uploadScope(db, docId, userId) {
  if (!/^[a-zA-Z0-9:_-]{1,96}$/.test(docId)) throw new HttpError('VALIDATION', 'Invalid document ID.');
  if (docId.startsWith('team:')) {
    const id = docId.slice(5);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError('VALIDATION', 'Invalid team document ID.');
    requireTeamPerm(db, id, userId, 'team.publish');
    return id;
  }
  if (docId.startsWith('article:')) {
    const id = docId.slice(8);
    const article = db.prepare('SELECT author_id, team_id FROM articles WHERE id = ?').get(id);
    if (!article || !canManageArticle(db, article, userId)) {
      throw new HttpError('FORBIDDEN', 'You cannot attach media to this article.');
    }
    return article.team_id || null;
  }
  return null;
}

function published(db, assetId) {
  return !!db.prepare(`SELECT 1 FROM image_asset_articles r JOIN articles a ON a.id = r.article_id
    WHERE r.asset_id = ? AND a.status = 'published'
    UNION ALL
    SELECT 1 FROM image_asset_posts r JOIN posts p ON p.id = r.post_id
    WHERE r.asset_id = ? AND p.status = 'visible' LIMIT 1`).get(assetId, assetId);
}

function privateAccess(db, asset, userId) {
  if (!userId) return false;
  if (asset.team_id) return !!memberAccess(db, asset.team_id, userId).memberRow;
  if (asset.doc_id.startsWith('team:')) return false; // A deleted team never broadens access.
  return asset.owner_id === userId;
}

function documentImageIds(content) {
  if (typeof content === 'string') {
    try { content = JSON.parse(content); } catch { content = null; }
  }
  const ids = new Set();
  const pending = [content];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && item.includes('/api/media/images/IMG-')) {
      for (const match of item.matchAll(EMBEDDED_PATH)) {
        ids.add(match[1]);
      }
    } else if (item && typeof item === 'object') {
      for (const child of Object.values(item)) pending.push(child);
    }
  }
  return ids;
}

function attachableImage(db, id, userId, teamId) {
  return attachmentAccess(db, userId, teamId)(id);
}

function attachmentAccess(db, userId, teamId) {
  const lookup = db.prepare('SELECT * FROM image_assets WHERE id = ?');
  let member;
  return (id) => {
    const item = lookup.get(id);
    if (item && (item.team_id || null) === (teamId || null)) {
      const allowed = teamId ? (member ??= !!memberAccess(db, teamId, userId).memberRow)
        : item.owner_id === userId && !item.doc_id.startsWith('team:');
      if (allowed) return item;
    }
    throw new HttpError('FORBIDDEN', 'This image cannot be attached using this publishing identity.');
  };
}

function assertImageSources(db, sources, userId, teamId) {
  const read = attachmentAccess(db, userId, teamId);
  for (const { source } of sources) {
    const id = assetIdFor(source);
    if (id) read(id);
  }
}

function replaceArticleImages(db, articleId, content, userId, teamId) {
  const existing = new Set(db.prepare('SELECT asset_id FROM image_asset_articles WHERE article_id = ?').pluck().all(articleId));
  const incoming = documentImageIds(content);
  const insert = db.prepare('INSERT INTO image_asset_articles(asset_id,article_id) VALUES (?,?)');
  const remove = db.prepare('DELETE FROM image_asset_articles WHERE article_id = ? AND asset_id = ?');
  const read = attachmentAccess(db, userId, teamId);
  for (const id of incoming) {
    if (!existing.has(id)) {
      read(id);
      insert.run(id, articleId);
    }
  }
  for (const id of existing) if (!incoming.has(id)) remove.run(articleId, id);
}

function insertPostImages(db, postId, media) {
  const insert = db.prepare('INSERT OR IGNORE INTO image_asset_posts(asset_id,post_id) VALUES (?,?)');
  for (const url of media) {
    const id = assetIdFor(url);
    if (id) insert.run(id, postId);
  }
}

module.exports = { ASSET_ID, assetIdFor, uploadScope, published, privateAccess, attachableImage, assertImageSources, replaceArticleImages, insertPostImages };
