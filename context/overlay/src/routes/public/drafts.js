'use strict';
// The editor uses conditional reads and field/card deltas. Legacy full-object clients keep their response shape.

const { HttpError, sendJson, readJson } = require('../../http');
const { authenticate } = require('../../middleware/auth');
const { requireTier } = require('../../tiers');
const { requiredEdgeTier } = require('../../fc-edge-access');
const { hasChangedCardBackgroundCodes } = require('../../fc-background-code');
const { validateExtensionCards } = require('../../fc-extension-cards');
const { canManageArticle, memberAccess, requireTeamPerm } = require('../../team-perms');
const { hash, object, applyPatch } = require('../../fc-draft-patch');
const { createContentTransfers } = require('../../fc-content-transfer');

const INLINE_BYTES = 4 * 1024 * 1024;
const DOC_RE = /^[a-zA-Z0-9:_-]{1,96}$/;

// v0.2.59.x 团队草稿命名空间：docId = 'team:<teamId>'。
// 存团队草稿需 team.publish；读团队草稿需成员资格（服务端按 docId 授权，不信任客户端）。
function teamOfDoc(docId) {
  if (docId.indexOf('team:') !== 0) return null;
  const teamId = docId.slice(5);
  return /^[a-zA-Z0-9_-]{1,64}$/.test(teamId) ? teamId : null;
}

function documentAccess(db, docId, user, write) {
  if (!DOC_RE.test(docId)) throw new HttpError('VALIDATION', 'Invalid draft ID.');
  const teamId = teamOfDoc(docId);
  if (docId.startsWith('team:')) {
    if (!teamId) throw new HttpError('VALIDATION', 'Invalid team draft ID.');
    if (write) requireTeamPerm(db, teamId, user.id, 'team.publish');
    else if (!memberAccess(db, teamId, user.id).memberRow) throw new HttpError('FORBIDDEN', 'You are not a member of this team.');
  }
  if (!docId.startsWith('article:')) return { teamId };
  const id = docId.slice(8);
  if (!/^ART-\d{6,12}$/.test(id)) throw new HttpError('VALIDATION', 'Invalid article draft ID.');
  const article = db.prepare('SELECT author_id, team_id, title, content_json, updated_at FROM articles WHERE id = ?').get(id);
  if (!article) throw new HttpError('NOT_FOUND', 'Article not found.');
  if (!canManageArticle(db, article, user.id)) throw new HttpError('FORBIDDEN', 'You cannot edit this article.');
  return { teamId: article.team_id || null, article };
}

function rowToDraft(row) {
  let extensionDeps = [];
  try { extensionDeps = JSON.parse(row.extension_deps || '[]'); } catch (e) {}
  return { data: JSON.parse(row.data), version: row.version, updatedAt: row.updated_at, sizeBytes: row.size_bytes, extensionDeps };
}

function safeCards(data) {
  try {
    const d = typeof data === 'string' ? JSON.parse(data) : data;
    return (d && Array.isArray(d.cards)) ? d.cards : [];
  } catch (e) { return []; }
}


function restrictedCardStyleDiff(data, previous) {
  const edgeTier = requiredEdgeTier(data, previous);
  const backgroundChanged = hasChangedCardBackgroundCodes(data, previous);
  if (edgeTier === 'premium') return edgeTier;
  if (edgeTier || backgroundChanged) return 'basic';
  const priorCards = new Map(safeCards(previous).filter((card) => card?.id).map((card) => [card.id, card]));
  const colorChanged = safeCards(data).some((card) => {
    const old = priorCards.get(card?.id);
    return card?.cardBgColor && (card.cardBgColor !== old?.cardBgColor ||
      String(card.cardBgOpacity ?? '') !== String(old?.cardBgOpacity ?? ''));
  });
  return colorChanged ? 'basic' : null;
}

function snapshot(row, article) {
  if (row && !row.sync_deleted) return {
    revision: row.version, hash: row.sync_hash || hash(row.data), updatedAt: row.updated_at, data: JSON.parse(row.data)
  };
  if (row?.sync_deleted) return { revision: row.version, hash: null, updatedAt: row.updated_at, data: null, deleted: true };
  if (!article) return { revision: 0, hash: null, updatedAt: null, data: null };
  const saved = JSON.parse(article.content_json);
  const data = object(saved) ? { ...saved, title: saved.title || article.title } : { title: article.title, cards: [] };
  delete data.lastSaved;
  delete data._cloudSync;
  return { revision: 0, hash: hash(JSON.stringify(data)), updatedAt: article.updated_at, data };
}

function validateContent(ctx, user, data, existing, extensionDeps) {
  const db = ctx.db;
  if (!object(data)) throw new HttpError('VALIDATION', 'data 需为 JSON 对象');
  const text = JSON.stringify(data);
  const bytes = Buffer.byteLength(text, 'utf8');
  const previous = existing ? JSON.parse(existing.data) : null;
  const pageBg = data.pageBg;
  const hasPageBg = Array.isArray(pageBg?.imgs) && pageBg.imgs.length > 0;
  if (hasPageBg) {
    const priorPageBg = previous?.pageBg;
    if (!priorPageBg || JSON.stringify(priorPageBg) !== JSON.stringify(pageBg)) {
      requireTier(db, ctx.config || {}, user, 'basic', '页面背景为订阅用户专属功能');
    }
  }
  const styleTier = restrictedCardStyleDiff(data, previous);
  if (styleTier) {
    requireTier(db, ctx.config || {}, user, styleTier,
      styleTier === 'premium' ? '自定义边缘需要 Premium 或 Ultra 订阅' : '卡片自定义需要 Plus 或更高套餐');
  }
  const deps = validateExtensionCards(db, user.id, data, existing?.data, extensionDeps);
  return { text, bytes, deps };
}

function register(router, ctx) {
  const db = ctx.db;
  const transfers = createContentTransfers(db);
  const rowFor = db.prepare('SELECT * FROM fluidcanvas_drafts WHERE user_id = ? AND doc_id = ?');
  const save = db.prepare(`INSERT INTO fluidcanvas_drafts (user_id, doc_id, data, version, size_bytes, updated_at,
      extension_deps, sync_hash, sync_deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(user_id, doc_id) DO UPDATE SET data = excluded.data, version = excluded.version,
        size_bytes = excluded.size_bytes, updated_at = excluded.updated_at, extension_deps = excluded.extension_deps,
        sync_hash = excluded.sync_hash, sync_deleted = 0`);
  const who = (req, res) => {
    const user = authenticate(db, req, res, { config: ctx.config });
    if (req.query.owner && req.query.owner !== user.id) throw new HttpError('FORBIDDEN', 'The draft belongs to a different session.');
    return user;
  };
  const respond = (res, result) => sendJson(res, result.status, result.body);
  const path = '/api/drafts/fluidcanvas/:docId';
  const scope = (docId) => 'draft:' + docId;
  transfers.routes(router, path + '/uploads', (req, res) => {
    const user = who(req, res);
    documentAccess(db, req.params.docId, user, true);
    return [user.id, scope(req.params.docId)];
  }, ctx.limiter);

  router.add('GET', '/api/drafts/fluidcanvas', (req, res) => {
    const user = who(req, res);
    res.setHeader('Cache-Control', 'private, no-store');
    const rows = db.prepare(`SELECT doc_id, version, updated_at,
        CASE WHEN json_valid(data) THEN json_extract(data, '$.title') END AS title
      FROM fluidcanvas_drafts WHERE user_id = ? AND sync_deleted = 0
        AND (doc_id = 'main' OR doc_id LIKE 'draft:%') ORDER BY updated_at DESC LIMIT 100`).all(user.id);
    sendJson(res, 200, { drafts: rows.map((row) => ({ id: row.doc_id, title: typeof row.title === 'string' ? row.title : '',
      revision: row.version, updatedAt: row.updated_at })) });
  });

  router.add('GET', path, (req, res) => {
    const docId = req.params.docId;
    const user = who(req, res);
    const { teamId, article } = documentAccess(db, docId, user, false);
    const row = rowFor.get(user.id, docId);
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.query.sync === '1') {
      const revision = row?.version ?? 0;
      if (row?.sync_hash && req.query.revision === String(revision) && req.query.hash === row.sync_hash) {
        return sendJson(res, 200, { revision, hash: row.sync_hash, updatedAt: row.updated_at, unchanged: true });
      }
      return sendJson(res, 200, snapshot(row, article));
    }
    if (!row || row.sync_deleted) throw new HttpError('NOT_FOUND', '草稿不存在');
    sendJson(res, 200, { draft: rowToDraft(row), teamId });
  });

  router.add('PATCH', path, async (req, res) => {
    const docId = req.params.docId;
    const initial = who(req, res);
    documentAccess(db, docId, initial, true);
    if (!ctx.limiter('fc-draft:' + initial.id, 90, 60000)) throw new HttpError('RATE_LIMITED', 'Draft sync is temporarily rate limited.');
    const transfer = transfers.read(await readJson(req, INLINE_BYTES + 128 * 1024),
      initial.id, scope(docId), 'draft-patch');
    const { body } = transfer;
    if (!transfer.prior && (!object(body) || !Number.isSafeInteger(body.baseRevision) || body.baseRevision < 0 ||
        (body.baseHash !== null && (typeof body.baseHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.baseHash))) ||
        typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(body.requestId) || !object(body.patch) ||
        (transfer.manifest && transfer.manifest.id !== body.requestId))) {
      throw new HttpError('VALIDATION', 'Invalid draft revision or request ID.');
    }
    const signature = body ? hash(JSON.stringify([body.baseRevision, body.baseHash, body.patch])) : null;
    const result = db.transaction(() => {
      const user = who(req, res);
      const { article } = documentAccess(db, docId, user, true);
      const row = rowFor.get(user.id, docId);
      const delta = transfers.check(transfer);
      if (delta) {
        if (row && !row.sync_deleted && row.version === delta.revision && row.sync_hash === delta.hash) {
          return { status: 200, body: { ...delta, replayed: true } };
        }
        const applied = { revision: delta.revision, hash: delta.hash, updatedAt: delta.updatedAt };
        return { status: 409, body: { error: { code: 'CONFLICT', message: 'The draft has a newer revision.' },
          current: snapshot(row, article), applied } };
      }
      const receipt = db.prepare('SELECT * FROM fc_draft_receipts WHERE user_id = ? AND doc_id = ? AND request_id = ?')
        .get(user.id, docId, body.requestId);
      if (receipt && receipt.request_hash !== signature) {
        return { status: 409, body: { error: { code: 'IDEMPOTENCY_CONFLICT', message: 'A draft request ID was reused.' } } };
      }
      const revision = row?.version ?? 0;
      const knownHash = row?.sync_hash;
      if (receipt && receipt.revision === revision && receipt.content_hash === knownHash && !row.sync_deleted) {
        const reply = { revision, hash: knownHash, updatedAt: row.updated_at, requestId: body.requestId };
        transfers.complete(transfer, reply);
        return { status: 200, body: { ...reply, replayed: true } };
      }
      const current = knownHash && !row.sync_deleted && body.baseRevision === revision && body.baseHash === knownHash ?
        { revision, hash: knownHash, updatedAt: row.updated_at, data: JSON.parse(row.data) } : snapshot(row, article);
      if (current.revision !== body.baseRevision || current.hash !== body.baseHash) {
        const applied = receipt ? { revision: receipt.revision, hash: receipt.content_hash, updatedAt: receipt.updated_at } : undefined;
        return { status: 409, body: { error: { code: 'CONFLICT', message: 'The draft has a newer revision.' }, current, applied } };
      }
      const data = applyPatch(current.data, body.patch);
      const prior = row && !row.sync_deleted ? row : current.data ? { data: JSON.stringify(current.data) } : null;
      const content = validateContent(ctx, user, data, prior);
      const contentHash = hash(content.text);
      const unchanged = !!row && !row.sync_deleted && row.data === content.text;
      const nextRevision = unchanged ? revision : revision + 1;
      const timestamp = unchanged ? row.updated_at : new Date().toISOString();
      if (!unchanged || !knownHash) save.run(user.id, docId, content.text, nextRevision, content.bytes,
        timestamp, JSON.stringify(content.deps), contentHash);
      db.prepare(`INSERT INTO fc_draft_receipts (user_id, doc_id, request_id, request_hash, revision, content_hash, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(user.id, docId, body.requestId, signature, nextRevision, contentHash, timestamp);
      db.prepare(`DELETE FROM fc_draft_receipts WHERE user_id = ? AND doc_id = ? AND seq NOT IN (
        SELECT seq FROM fc_draft_receipts WHERE user_id = ? AND doc_id = ? ORDER BY seq DESC LIMIT 48)`)
        .run(user.id, docId, user.id, docId);
      const reply = { revision: nextRevision, hash: contentHash, updatedAt: timestamp, requestId: body.requestId };
      transfers.complete(transfer, reply);
      return { status: 200, body: reply };
    }).immediate();
    respond(res, result);
  });

  router.add('PUT', path, async (req, res) => {
    const docId = req.params.docId;
    documentAccess(db, docId, who(req, res), true);
    const body = await readJson(req, INLINE_BYTES + 1024);
    if (!object(body) || !object(body.data)) throw new HttpError('VALIDATION', 'data 需为 JSON 对象');
    const result = db.transaction(() => {
      const user = who(req, res);
      documentAccess(db, docId, user, true);
      const row = rowFor.get(user.id, docId);
      const baseVersion = body.baseVersion == null ? null : Number(body.baseVersion);
      if ((baseVersion !== null && baseVersion !== (row?.version ?? 0)) ||
          (baseVersion === null && (row?.sync_hash || row?.sync_deleted))) {
        return { status: 409, body: { error: { code: 'CONFLICT', message: '云端草稿较新' },
          draft: row && !row.sync_deleted ? rowToDraft(row) : null } };
      }
      const { text, bytes, deps } = validateContent(ctx, user, body.data, row?.sync_deleted ? null : row, body.extensionDeps);
      const iso = new Date().toISOString();
      const version = (row?.version ?? 0) + 1;
      save.run(user.id, docId, text, version, bytes, iso, JSON.stringify(deps), row?.sync_hash || row?.sync_deleted ? hash(text) : null);
      return { status: 200, body: { draft: { data: body.data, version, updatedAt: iso, sizeBytes: bytes, extensionDeps: deps } } };
    }).immediate();
    respond(res, result);
  });

  router.add('DELETE', path, (req, res) => {
    const docId = req.params.docId;
    const user = who(req, res);
    db.transaction(() => {
      documentAccess(db, docId, user, true);
      if (!ctx.limiter('fc-draft-delete:' + user.id, 90, 60000)) throw new HttpError('RATE_LIMITED', 'Draft deletion is temporarily rate limited.');
      db.prepare(`INSERT INTO fluidcanvas_drafts (user_id, doc_id, data, version, size_bytes, updated_at,
        extension_deps, sync_hash, sync_deleted) VALUES (?, ?, '{}', 1, 2, ?, '[]', NULL, 1)
        ON CONFLICT(user_id, doc_id) DO UPDATE SET data = '{}', version = fluidcanvas_drafts.version + 1, size_bytes = 2,
        updated_at = excluded.updated_at, extension_deps = '[]', sync_hash = NULL, sync_deleted = 1
        WHERE fluidcanvas_drafts.sync_deleted = 0`)
        .run(user.id, docId, new Date().toISOString());
    }).immediate();
    sendJson(res, 200, { ok: true });
  });
}

module.exports = { register };
