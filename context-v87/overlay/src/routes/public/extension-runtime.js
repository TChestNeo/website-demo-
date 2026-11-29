'use strict';

const { open } = require('node:fs/promises');
const { join } = require('node:path');
const { HttpError, readJson, sendJson } = require('../../http');
const { requireSession, tryAuthenticate } = require('../../middleware/auth');
const { memberAccess } = require('../../team-perms');
const { validateBundle, VERSION, SCOPES, safeData, record } = require('../../fc-extension-contract');
const { hostCompatible, publishedVersion, parseManifest } = require('../../extensions');
const { isPublished, isPersonalOwner, checkAccess } = require('../../fc-extension-catalog');
const { readPublicSource } = require('../../fc-extension-network');
const { packageHash } = require('../../fc-extension-scan');
const { createDraftStorage } = require('../../fc-draft-storage');

const DOC = /^[a-zA-Z0-9:_-]{1,96}$/;
const KEY = /^[a-zA-Z0-9_.-]{1,64}$/;
const CARD_ID = /^[a-zA-Z0-9:_-]{1,100}$/;
const ACTIONS = {
  'storage.get': 'storage', 'storage.set': 'storage', 'storage.remove': 'storage',
  'draft.cards': 'draft.read', 'draft.media': 'draft.media', 'wiki.search': 'wiki.read', 'network.get': 'network.read',
  'extension.send': 'extensions.peer'
};

function draftCards(db, user, docId) {
  if (typeof docId !== 'string' || !DOC.test(docId)) throw new HttpError('VALIDATION', 'Invalid draft ID');
  if (docId.startsWith('team:') && !memberAccess(db, docId.slice(5), user).memberRow) {
    throw new HttpError('FORBIDDEN', 'Team draft access is no longer available');
  }
  const store = createDraftStorage(db);
  const saved = store.recordFor.get(user, docId);
  const cards = (saved?.storage_v === 1 ? store.read(saved) : parseManifest(saved?.data))?.cards;
  return Array.isArray(cards) ? cards : [];
}

function projectCard(card) {
  const pureText = (value) => typeof value === 'string' ? value.slice(0, 4096).replace(/<[^>]*>/g, '').slice(0, 2000) : '';
  const summary = { id: card.id, type: card.type, label: pureText(card.label), text: pureText(card.html || card.text || card.content) };
  if (record(card.data)) {
    summary.fields = Object.fromEntries(Object.entries(card.data).slice(0, 10).filter(([key, value]) =>
      key.length <= 60 && !['__proto__', 'constructor', 'prototype'].includes(key) && /^(string|number|boolean)$/.test(typeof value)
    ).map(([key, value]) => [key, typeof value === 'string' ? pureText(value).slice(0, 128) : value]));
  }
  return summary;
}

const IMAGE_FIELDS = new Set(['imgSrc', 'cardBgImg', 'captionBgImg', 'charAvatar']);
const IMAGE_MAX = 256 * 1024;

async function readDraftImage(db, config, user, docId, card, field) {
  if (!card || !IMAGE_FIELDS.has(field)) throw new HttpError('NOT_FOUND', 'This card image is unavailable');
  const source = card[field];
  const inline = typeof source === 'string' && /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
    source.length <= 350000 ? source : '');
  if (inline && Buffer.byteLength(inline[2], 'base64') <= IMAGE_MAX) return { mime: inline[1], base64: inline[2] };
  const upload = typeof source === 'string' && /^\/uploads\/(UPL-[0-9]{6,12})\.(png|jpe?g|webp|gif)$/.exec(source);
  if (!upload) throw new HttpError('NOT_FOUND', 'This card image is unavailable');
  const row = db.prepare('SELECT owner_id, team_id, mime, bytes FROM uploads WHERE id = ? AND ext = ?').get(upload[1], upload[2]);
  if (!row || row.bytes > IMAGE_MAX || !/^image\/(?:png|jpeg|webp|gif)$/.test(row.mime) ||
      (row.owner_id !== user && (!row.team_id || docId !== 'team:' + row.team_id))) {
    throw new HttpError('NOT_FOUND', 'This card image is unavailable');
  }
  let file;
  try {
    file = await open(join(config.uploadDir || '/mnt/data/uploads', upload[1] + '.' + upload[2]), 'r');
    const stat = await file.stat();
    if (!stat.isFile() || stat.size !== row.bytes || stat.size <= 0 || stat.size > IMAGE_MAX) throw new Error('Invalid upload size');
    const data = Buffer.alloc(stat.size);
    const bytes = await file.read(data, 0, stat.size, 0);
    if (bytes.bytesRead !== stat.size) throw new Error('Incomplete upload');
    return { mime: row.mime, base64: data.toString('base64') };
  } catch {
    throw new HttpError('NOT_FOUND', 'This card image is unavailable');
  } finally { await file?.close().catch(() => {}); }
}

function normalizeGrant(db, user, manifest, scope, value) {
  if (scope === 'draft.read' || scope === 'draft.media') {
    if (!record(value) || !Array.isArray(value.cardIds) || value.cardIds.length < 1 || value.cardIds.length > 20 ||
        value.cardIds.some((id) => typeof id !== 'string' || !CARD_ID.test(id))) {
      throw new HttpError('VALIDATION', 'Select up to 20 cards from one saved draft');
    }
    const cards = draftCards(db, user, value.docId);
    const ids = [...new Set(value.cardIds)];
    if (ids.some((id) => !cards.some((card) => card?.id === id))) throw new HttpError('FORBIDDEN', 'One or more selected cards are unavailable');
    return { docId: value.docId, cardIds: ids };
  }
  if (scope === 'network.read') {
    if (!record(value) || !Array.isArray(value.sourceIds) || !value.sourceIds.length || value.sourceIds.length > 8 ||
        value.sourceIds.some((id) => !manifest.sources?.some((source) => source.id === id))) {
      throw new HttpError('VALIDATION', 'Select approved public sources');
    }
    return { sourceIds: [...new Set(value.sourceIds)] };
  }
  if (scope === 'extensions.peer') {
    if (!record(value) || !Array.isArray(value.peerIds) || !value.peerIds.length || value.peerIds.length > 8 ||
        value.peerIds.some((id) => typeof id !== 'string' || id === manifest.id ||
          !checkAccess(db, { id }, user).active?.manifest.scopes?.includes('extensions.peer'))) {
      throw new HttpError('VALIDATION', 'Select approved installed peer extensions');
    }
    return { peerIds: [...new Set(value.peerIds)] };
  }
  if (value !== true) throw new HttpError('VALIDATION', 'Confirm the extension permission');
  return true;
}

function register(router, ctx) {
  const { db } = ctx;
  const grant = db.prepare('SELECT constraint_json FROM fc_extension_grants WHERE user_id = ? AND extension_id = ? AND version = ? AND scope = ?');
  function installed(c, id, version) {
    if (typeof version !== 'string' || !VERSION.test(version)) throw new HttpError('VALIDATION', 'Choose an exact extension version');
    const access = checkAccess(db, { id, version }, c.user.id);
    if (!access.ok || access.active?.manifest.capabilityMode !== 'sandbox') {
      throw new HttpError('FORBIDDEN', 'An approved compatible extension installation is required');
    }
    return access.active;
  }
  function limit(key, max, windowMs = 60000) {
    if (!ctx.limiter(key, max, windowMs)) throw new HttpError('RATE_LIMITED', 'Extension request limit reached');
  }

  function runtimeRelease(req) {
    const id = req.params.id;
    const version = req.query.version;
    if (typeof version !== 'string' || !VERSION.test(version)) throw new HttpError('VALIDATION', 'Choose an exact extension version');
    const ext = db.prepare('SELECT status, distribution, author_id, source_extension_id FROM fc_extensions WHERE id = ?').get(id);
    const articleRequest = Object.hasOwn(req.query, 'article');
    const user = articleRequest ? null : tryAuthenticate(db, req, ctx);
    const active = (isPublished(ext) || isPersonalOwner(ext, user?.id) && ext.status === 'draft') && publishedVersion(db, id, version);
    if (!active || active.manifest.capabilityMode !== 'sandbox' || !hostCompatible(active.manifest)) {
      throw new HttpError('NOT_FOUND', 'Extension runtime is unavailable');
    }
    if (articleRequest) {
      const articleId = req.query.article;
      const cardId = req.query.card;
      if (typeof articleId !== 'string' || !/^ART-[0-9]{6,12}$/.test(articleId) ||
          typeof cardId !== 'string' || !CARD_ID.test(cardId)) throw new HttpError('VALIDATION', 'Invalid article extension card');
      const article = db.prepare("SELECT content_json FROM articles WHERE id = ? AND status = 'published'").get(articleId);
      const cards = parseManifest(article?.content_json)?.cards;
      const card = Array.isArray(cards) && cards.find((item) => item?.id === cardId && item.type === 'extension' &&
        item.extensionId === id && item.extensionVersion === version);
      const definition = card && active.manifest.cardTypes?.find((item) => item.type === card.cardType);
      if (!definition || definition.mode === 'interactive-required') throw new HttpError('NOT_FOUND', 'Public interaction is unavailable');
    } else {
      if (!user || !checkAccess(db, { id, version }, user.id).ok) throw new HttpError('FORBIDDEN', 'Install the approved extension first');
    }
    return { id, version, active, sourceId: ext.distribution === 'personal' ? ext.source_extension_id : id };
  }
  router.add('GET', '/api/extensions/:id/runtime-status', (req, res) => {
    runtimeRelease(req);
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, { available: true });
  });
  router.add('GET', '/api/extensions/:id/runtime', (req, res) => {
    const { id, version, active, sourceId } = runtimeRelease(req);
    const files = parseManifest(active.row.bundle);
    if (!validateBundle(active.manifest, files) || active.row.bundle_sha256 &&
        packageHash({ ...active.manifest, id: sourceId }, files) !== active.row.bundle_sha256) {
      throw new HttpError('NOT_FOUND', 'Extension files are unavailable');
    }
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, { id, version, entry: active.manifest.entry, files });
  });

  router.add('GET', '/api/extensions/:id/grants', requireSession((req, res, c) => {
    installed(c, req.params.id, req.query.version);
    const rows = db.prepare('SELECT scope, constraint_json FROM fc_extension_grants WHERE user_id = ? AND extension_id = ? AND version = ?')
      .all(c.user.id, req.params.id, req.query.version);
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, { grants: Object.fromEntries(rows.map((row) => [row.scope, JSON.parse(row.constraint_json)])) });
  }));

  router.add('PUT', '/api/extensions/:id/grants', requireSession(async (req, res, c) => {
    const body = await readJson(req, 8 * 1024);
    if (!record(body)) throw new HttpError('VALIDATION', 'Invalid extension grant');
    const id = req.params.id;
    const { version, scope, grant: value } = body;
    if (!SCOPES.includes(scope) || typeof version !== 'string' || !VERSION.test(version)) throw new HttpError('VALIDATION', 'Invalid extension grant');
    if (value === null) {
      db.prepare('DELETE FROM fc_extension_grants WHERE user_id = ? AND extension_id = ? AND version = ? AND scope = ?')
        .run(c.user.id, id, version, scope);
    } else {
      const { manifest } = installed(c, id, version);
      if (!manifest.scopes?.includes(scope)) throw new HttpError('FORBIDDEN', 'The approved manifest does not request this permission');
      const constraint = normalizeGrant(db, c.user.id, manifest, scope, value);
      db.prepare(`INSERT INTO fc_extension_grants (user_id, extension_id, version, scope, constraint_json) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, extension_id, version, scope) DO UPDATE SET constraint_json = excluded.constraint_json`)
        .run(c.user.id, id, version, scope, JSON.stringify(constraint));
    }
    sendJson(res, 200, { ok: true });
  }));

  function assetLayoutKey(req, c) {
    const { manifest } = installed(c, req.params.id, req.query.version);
    const profile = manifest.editorContributions?.workspaces?.find((item) => item.id === req.query.profile && item.assetPanel);
    if (!manifest.capabilities.includes('fc.assets') || !profile) throw new HttpError('FORBIDDEN', 'This workspace has no custom asset panel');
    return [c.user.id, manifest.id, 'asset-layout:' + profile.id];
  }

  router.add('GET', '/api/extensions/:id/asset-layout', requireSession((req, res, c) => {
    const row = db.prepare('SELECT value_json FROM fc_extension_storage WHERE user_id = ? AND extension_id = ? AND name = ?').get(...assetLayoutKey(req, c));
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, { layout: parseManifest(row?.value_json) });
  }));

  router.add('PUT', '/api/extensions/:id/asset-layout', requireSession(async (req, res, c) => {
    limit('fc-extension:asset-layout:' + c.user.id, 90);
    const { layout } = await readJson(req, 33 * 1024) || {};
    const key = assetLayoutKey(req, c);
    if (!record(layout) || !safeData(layout, 25 * 1024)) throw new HttpError('VALIDATION', 'Invalid asset layout');
    const value = JSON.stringify(layout);
    const size = Buffer.byteLength(value);
    db.transaction(() => {
      const usage = db.prepare('SELECT count(*) AS entries, coalesce(sum(size_bytes),0) AS size FROM fc_extension_storage WHERE user_id = ? AND extension_id = ? AND name <> ?').get(...key);
      if (usage.entries >= 40 || usage.size + size > 128 * 1024) throw new HttpError('VALIDATION', 'Extension storage quota reached');
      db.prepare(`INSERT INTO fc_extension_storage (user_id, extension_id, name, value_json, size_bytes) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, extension_id, name) DO UPDATE SET value_json = excluded.value_json, size_bytes = excluded.size_bytes`).run(...key, value, size);
    })();
    sendJson(res, 200, { ok: true });
  }));

  router.add('POST', '/api/extensions/:id/bridge', requireSession(async (req, res, c) => {
    limit('fc-extension:user:' + c.user.id, 100);
    const body = await readJson(req, 20 * 1024);
    if (!record(body)) throw new HttpError('VALIDATION', 'Invalid extension request');
    const id = req.params.id;
    const { version, action, args } = body;
    const user = c.user.id;
    if (typeof action !== 'string' || !Object.hasOwn(ACTIONS, action) || !record(args)) {
      throw new HttpError('VALIDATION', 'Unknown extension operation');
    }
    const { manifest } = installed(c, id, version);
    const scope = ACTIONS[action];
    const approved = manifest.scopes?.includes(scope) && grant.get(user, id, version, scope);
    if (!approved) throw new HttpError('FORBIDDEN', 'The user has not granted this extension permission');
    const constraint = JSON.parse(approved.constraint_json);
    let value;
    if (scope === 'storage') {
      const name = args.key;
      if (typeof name !== 'string' || !KEY.test(name)) throw new HttpError('VALIDATION', 'Invalid storage key');
      const key = [user, id, name];
      if (action === 'storage.set') {
        if (!safeData(args.value, 16 * 1024)) throw new HttpError('VALIDATION', 'Extension value exceeds its data limits');
        const json = JSON.stringify(args.value);
        db.transaction(() => {
          const usage = db.prepare('SELECT count(*) AS entries, coalesce(sum(size_bytes), 0) AS size FROM fc_extension_storage WHERE user_id = ? AND extension_id = ? AND name <> ?').get(...key);
          if (usage.entries >= 40 || usage.size + Buffer.byteLength(json) > 128 * 1024) throw new HttpError('VALIDATION', 'Extension storage quota reached');
          db.prepare(`INSERT INTO fc_extension_storage (user_id, extension_id, name, value_json, size_bytes) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(user_id, extension_id, name) DO UPDATE SET value_json = excluded.value_json, size_bytes = excluded.size_bytes`)
            .run(...key, json, Buffer.byteLength(json));
        })();
        value = true;
      } else if (action === 'storage.remove') {
        value = db.prepare('DELETE FROM fc_extension_storage WHERE user_id = ? AND extension_id = ? AND name = ?').run(...key).changes > 0;
      } else value = parseManifest(db.prepare('SELECT value_json FROM fc_extension_storage WHERE user_id = ? AND extension_id = ? AND name = ?').get(...key)?.value_json);
    } else if (scope === 'draft.read') {
      if (args.docId !== constraint.docId) throw new HttpError('FORBIDDEN', 'This document has not been granted');
      value = draftCards(db, user, constraint.docId).filter((card) => card && constraint.cardIds.includes(card.id)).map(projectCard);
    } else if (scope === 'draft.media') {
      if (args.docId !== constraint.docId || !constraint.cardIds.includes(args.cardId)) {
        throw new HttpError('FORBIDDEN', 'This card image has not been granted');
      }
      limit('fc-extension:media:' + user, 24);
      const card = draftCards(db, user, constraint.docId).find((item) => item?.id === args.cardId);
      value = await readDraftImage(db, ctx.config, user, constraint.docId, card, args.field);
    } else if (scope === 'wiki.read') {
      const q = typeof args.query === 'string' ? args.query.trim().slice(0, 80) : '';
      const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%';
      value = db.prepare("SELECT id, title, summary FROM articles WHERE status = 'published' AND title LIKE ? ESCAPE '\\' ORDER BY seq DESC LIMIT 12")
        .all(like).map((row) => ({ id: row.id, title: row.title, summary: (row.summary || '').slice(0, 250) }));
    } else if (scope === 'extensions.peer') {
      if (typeof args.peerId !== 'string' || !constraint.peerIds.includes(args.peerId) ||
          typeof args.name !== 'string' || !/^[a-z][a-z0-9.-]{0,39}$/.test(args.name) || !safeData(args.detail, 8192)) {
        throw new HttpError('FORBIDDEN', 'This extension message has not been granted');
      }
      const { manifest: peer } = installed(c, args.peerId, args.peerVersion);
      const peerGrant = grant.get(user, peer.id, peer.version, scope);
      if (!peer.scopes?.includes(scope) || !peerGrant || !JSON.parse(peerGrant.constraint_json).peerIds.includes(id)) {
        throw new HttpError('FORBIDDEN', 'Both extensions must have permission to communicate');
      }
      value = true;
    } else {
      limit('fc-extension:network:' + user, 12);
      const source = manifest.sources?.find((item) => item.id === args.sourceId && constraint.sourceIds.includes(item.id));
      if (!source) throw new HttpError('FORBIDDEN', 'This public source has not been granted');
      const disconnected = new AbortController();
      const abort = () => { if (!res.writableEnded) disconnected.abort(); };
      res.once('close', abort);
      try { value = await readPublicSource(source.url, disconnected.signal); }
      catch (error) { if (!disconnected.signal.aborted) throw error; }
      finally { res.off('close', abort); }
      if (disconnected.signal.aborted) return;
    }
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, { value });
  }));
}

module.exports = { register };
