'use strict';

const { extractArticleText } = require('../ai/article-review');
const { articleSources } = require('./flash-vision');
const { assetIdFor } = require('../image-asset-access');

const MAX_TEXT = 4000;
const POST_MEDIA = /^\/uploads\/UPL-[A-Za-z0-9]+\.(jpg|jpeg|png|gif|webp|mp4|webm|mov)$/;
const TEXT_QUERIES = {
  post: 'SELECT content AS text, media FROM posts WHERE id = ?',
  article_comment: 'SELECT c.content AS text, a.title FROM article_comments c JOIN articles a ON a.id = c.article_id WHERE c.id = ?',
};
const OBJECT_QUERIES = {
  nation: 'SELECT data FROM nations WHERE id = ?',
  topic: 'SELECT data FROM topics WHERE id = ?',
};

function parseJson(value) {
  try { return JSON.parse(value); } catch { return null; }
}

function previewSource(item, index) {
  return '/api/staff/moderation/items/' + encodeURIComponent(item.id) + '/media/' + index;
}

function readPostMedia(value, item) {
  const files = parseJson(value);
  if (!Array.isArray(files)) return [];
  const media = [];
  for (const [index, source] of files.entries()) {
    if (item && assetIdFor(source)) {
      media.push({ type: 'image', source: previewSource(item, index), managedSource: source });
      if (media.length === 3) break;
      continue;
    }
    const match = typeof source === 'string' && POST_MEDIA.exec(source);
    if (!match) continue;
    const type = ['mp4', 'webm', 'mov'].includes(match[1]) ? 'video' : 'image';
    media.push({ type, source });
    if (media.length === 3) break;
  }
  return media;
}

function inlineArticleMedia(source) {
  const match = /^data:(image\/(?:jpeg|png|gif|webp)|video\/(?:mp4|webm));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(source);
  return match && match[2].length <= 4 * 1024 * 1024 ? { mime: match[1].toLowerCase(), content: match[2] } : null;
}

function readArticleMedia(db, item, index) {
  if (item.target_type === 'post') {
    const row = db.prepare('SELECT media FROM posts WHERE id = ?').get(item.target_id);
    const assetId = assetIdFor(parseJson(row?.media)?.[index]);
    return assetId ? { assetId } : null;
  }
  if (item.target_type === 'article') {
    const row = db.prepare('SELECT content_json FROM articles WHERE id = ?').get(item.target_id);
    const source = articleSources(row?.content_json)[index]?.source;
    const assetId = assetIdFor(source);
    return assetId ? { assetId } : source ? inlineArticleMedia(source) : null;
  }
  return null;
}

function articleMediaPreview(item, contentJson) {
  const media = [];
  for (const [index, itemMedia] of articleSources(contentJson).entries()) {
    const source = itemMedia.source.replace(/^https:\/\/mnationworld\.com(?=\/uploads\/)/i, '');
    const file = readPostMedia(JSON.stringify([source]))[0];
    const inline = file ? null : inlineArticleMedia(source);
    if (assetIdFor(source)) media.push({ type: 'image', source: previewSource(item, index), managedSource: source });
    else if (file) media.push(file);
    else if (inline) media.push({
      source: previewSource(item, index),
      type: inline.mime.startsWith('video/') ? 'video' : 'image',
    });
    if (media.length === 3) break;
  }
  return media;
}

function readModerationPreview(db, item) {
  const type = item.target_type;
  let row;
  if (Object.hasOwn(TEXT_QUERIES, type)) {
    row = db.prepare(TEXT_QUERIES[type]).get(item.target_id);
  } else if (Object.hasOwn(OBJECT_QUERIES, type)) {
    const stored = db.prepare(OBJECT_QUERIES[type]).get(item.target_id);
    if (!stored) return null;
    const data = parseJson(stored.data);
    row = { title: data?.name, description: data?.description, text: data?.lore || data?.description };
  } else if (type === 'article') {
    const stored = db.prepare('SELECT title, summary, content_json FROM articles WHERE id = ?').get(item.target_id);
    if (!stored) return null;
    row = { title: stored.title, description: stored.summary, text: extractArticleText(stored.content_json, MAX_TEXT + 1),
      articleMedia: articleMediaPreview(item, stored.content_json) };
  }
  if (!row) return null;

  const text = typeof row.text === 'string' ? row.text.trim() : '';
  const description = typeof row.description === 'string' ? row.description.trim() : '';
  return {
    title: typeof row.title === 'string' ? row.title.trim().slice(0, 200) : '',
    description: description.slice(0, MAX_TEXT),
    descriptionTruncated: description.length > MAX_TEXT,
    text: text.slice(0, MAX_TEXT),
    textTruncated: text.length > MAX_TEXT,
    media: type === 'post' ? readPostMedia(row.media, item) : (row.articleMedia || []),
  };
}

module.exports = { readModerationPreview, readArticleMedia };
