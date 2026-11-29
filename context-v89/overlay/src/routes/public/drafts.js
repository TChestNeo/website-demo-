'use strict';
const { randomBytes } = require('node:crypto');
// The editor uses conditional reads and field/card deltas. Legacy full-object clients keep their response shape.

const { HttpError, sendJson, readJson } = require('../../http');
const { authenticate } = require('../../middleware/auth');
const { requireTier } = require('../../tiers');
const { requiredEdgeTier } = require('../../fc-edge-access');
const { hasChangedCardBackgroundCodes } = require('../../fc-background-code');
const { validateExtensionCards } = require('../../fc-extension-cards');
const { canManageArticle, memberAccess, requireTeamPerm } = require('../../team-perms');
const { hash, object, applyPatch } = require('../../fc-draft-patch');
const { createDraftStorage } = require('../../fc-draft-storage');
const { assertStorageWritable } = require('../../fc-storage-pressure');
const { createContentTransfers } = require('../../fc-content-transfer');

const INLINE_BYTES = 4 * 1024 * 1024;
const DOC_RE = /^[a-zA-Z0-9:_-]{1,96}$/;
const WORK_RE = /^[a-f0-9]{32}$/;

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
  const article = db.prepare('SELECT id, author_id, team_id, title, updated_at FROM articles WHERE id = ?').get(id);
  if (!article) throw new HttpError('NOT_FOUND', 'Article not found.');
  if (!canManageArticle(db, article, user.id)) throw new HttpError('FORBIDDEN', 'You cannot edit this article.');
  return { teamId: article.team_id || null, article };
}

function rowToDraft(row, store) {
  let extensionDeps = [];
  try { extensionDeps = JSON.parse(row.extension_deps || '[]'); } catch (e) {}
  return { data: store.read(row), version: row.version, updatedAt: row.updated_at, sizeBytes: row.size_bytes, extensionDeps };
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

function validatePolicy(ctx, user, data, previous) {
  if (!object(data)) throw new HttpError('VALIDATION', 'data 需为 JSON 对象');
  const pageBg = data.pageBg;
  const hasPageBg = Array.isArray(pageBg?.imgs) && pageBg.imgs.length > 0;
  if (hasPageBg) {
    const priorPageBg = previous?.pageBg;
    if (!priorPageBg || JSON.stringify(priorPageBg) !== JSON.stringify(pageBg)) {
      requireTier(ctx.db, ctx.config || {}, user, 'basic', '页面背景为订阅用户专属功能');
    }
  }
  const styleTier = restrictedCardStyleDiff(data, previous);
  if (styleTier) {
    requireTier(ctx.db, ctx.config || {}, user, styleTier,
      styleTier === 'premium' ? '自定义边缘需要 Premium 或 Ultra 订阅' : '卡片自定义需要 Plus 或更高套餐');
  }
}

function register(router, ctx) {
  const db = ctx.db;
  const transfers = createContentTransfers(db);
  const store = createDraftStorage(db);
  const checkSpace = (response, bytes) => assertStorageWritable({ path: db.name || ctx.config.databasePath,
    expectedBytes: Math.min(Number.MAX_SAFE_INTEGER, 32768 + 2 * bytes), response });
  const publishedContent = db.prepare('SELECT content_json FROM articles WHERE id=?').pluck();
  function snapshot(row, article) {
    if (row && !row.sync_deleted) return {
      revision: row.version, hash: row.sync_hash || hash(row.data), updatedAt: row.updated_at, data: store.read(row)
    };
    if (row?.sync_deleted) return { revision: row.version, hash: null, updatedAt: row.updated_at, data: null, deleted: true };
    if (!article) return { revision: 0, hash: null, updatedAt: null, data: null };
    const saved = JSON.parse(publishedContent.get(article.id));
    const data = object(saved) ? { ...saved, title: saved.title || article.title } : { title: article.title, cards: [] };
    delete data.lastSaved;
    delete data._cloudSync;
    return { revision: 0, hash: hash(JSON.stringify(data)), updatedAt: article.updated_at, data };
  }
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

  const guestPath = '/api/drafts/fluidcanvas/guest-transfer/:workId';
  const guestScope = (workId) => 'guest-transfer:' + workId;
  const receiptFor = db.prepare(`SELECT g.doc_id, d.sync_deleted FROM fc_guest_draft_transfers g
    JOIN fluidcanvas_drafts d ON d.user_id=g.user_id AND d.doc_id=g.doc_id
    WHERE g.user_id=? AND g.work_id=?`);
  const rememberGuest = db.prepare('INSERT INTO fc_guest_draft_transfers (user_id, work_id, doc_id) VALUES (?, ?, ?)');
  const guestWorkId = (req) => {
    const id = req.params.workId;
    if (!WORK_RE.test(id)) throw new HttpError('VALIDATION', 'Invalid guest work ID.');
    return id;
  };
  const existingGuest = (row) => {
    if (row.sync_deleted) throw new HttpError('GONE', 'The transferred draft was deleted.');
    return { draftId: row.doc_id, created: false };
  };
  transfers.routes(router, guestPath + '/uploads', (req, res) => [who(req, res).id, guestScope(guestWorkId(req))], ctx.limiter);

  router.add('GET', guestPath, (req, res) => {
    const user = who(req, res);
    const row = receiptFor.get(user.id, guestWorkId(req));
    res.setHeader('Cache-Control', 'private, no-store');
    if (!row) throw new HttpError('NOT_FOUND', 'No draft has been transferred for this work.');
    sendJson(res, 200, existingGuest(row));
  });

  router.add('POST', guestPath, async (req, res) => {
    const initial = who(req, res);
    const workId = guestWorkId(req);
    const payload = await readJson(req, INLINE_BYTES + 128 * 1024);
    const user = who(req, res);
    if (user.id !== initial.id) throw new HttpError('FORBIDDEN', 'The draft belongs to a different session.');
    res.setHeader('Cache-Control', 'private, no-store');
    const prior = receiptFor.get(user.id, workId);
    if (prior) return sendJson(res, 200, existingGuest(prior));
    if (!ctx.limiter('fc-draft:' + user.id, 90, 60000)) throw new HttpError('RATE_LIMITED', 'Draft sync is temporarily rate limited.');
    const transfer = transfers.read(payload, user.id, guestScope(workId), 'draft-guest-transfer');
    const result = db.transaction(() => {
      const seen = receiptFor.get(user.id, workId);
      if (seen) return existingGuest(seen);
      transfers.check(transfer);
      const draft = transfer.body?.data;
      if (!object(draft) || !Array.isArray(draft.cards)) throw new HttpError('VALIDATION', 'Invalid guest draft.');
      const { lastSaved, _cloudSync, ...data } = draft;
      validatePolicy(ctx, user, data, null);
      const deps = validateExtensionCards(db, user.id, data, null);
      const model = store.whole(null, data);
      checkSpace(res, model.bytes);
      const docId = 'draft:' + randomBytes(16).toString('hex');
      store.write(user.id, docId, model, 1, new Date().toISOString(), deps, model.hash, null);
      rememberGuest.run(user.id, workId, docId);
      const receipt = { draftId: docId, created: true };
      transfers.complete(transfer, receipt);
      return receipt;
    }).immediate();
    sendJson(res, 200, result);
  });

  router.add('GET', '/api/drafts/fluidcanvas', (req, res) => {
    const user = who(req, res);
    res.setHeader('Cache-Control', 'private, no-store');
    const rows = db.prepare(`SELECT d.doc_id, d.version, d.updated_at,
        CASE WHEN json_valid(coalesce(p.metadata,d.data)) THEN json_extract(coalesce(p.metadata,d.data), '$.title') END AS title
      FROM fluidcanvas_drafts d LEFT JOIN fc_draft_payloads p ON p.user_id=d.user_id AND p.doc_id=d.doc_id AND d.storage_v=1
      WHERE d.user_id = ? AND d.sync_deleted = 0
        AND (d.doc_id = 'main' OR d.doc_id LIKE 'draft:%') ORDER BY d.updated_at DESC LIMIT 100`).all(user.id);
    sendJson(res, 200, { drafts: rows.map((row) => ({ id: row.doc_id, title: typeof row.title === 'string' ? row.title : '',
      revision: row.version, updatedAt: row.updated_at })) });
  });

  router.add('GET', path, (req, res) => {
    const docId = req.params.docId;
    const user = who(req, res);
    const { teamId, article } = documentAccess(db, docId, user, false);
    const row = store.recordFor.get(user.id, docId);
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.query.sync === '1') {
      const revision = row?.version ?? 0;
      if (row?.sync_hash && req.query.revision === String(revision) && req.query.hash === row.sync_hash) {
        return sendJson(res, 200, { revision, hash: row.sync_hash, updatedAt: row.updated_at, unchanged: true });
      }
      return sendJson(res, 200, snapshot(row, article));
    }
    if (!row || row.sync_deleted) throw new HttpError('NOT_FOUND', '草稿不存在');
    sendJson(res, 200, { draft: rowToDraft(row, store), teamId });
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
      const row = store.recordFor.get(user.id, docId);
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
      const fallback = row ? null : snapshot(null, article);
      const revision = row?.version ?? 0;
      const knownHash = row ? (row.sync_deleted ? null : row.sync_hash || hash(row.data)) : fallback.hash;
      if (receipt && receipt.revision === revision && receipt.content_hash === knownHash && row && !row.sync_deleted) {
        const reply = { revision, hash: knownHash, updatedAt: row.updated_at, requestId: body.requestId };
        transfers.complete(transfer, reply);
        return { status: 200, body: { ...reply, replayed: true } };
      }
      if (revision !== body.baseRevision || knownHash !== body.baseHash) {
        const current = fallback || snapshot(row, article);
        const applied = receipt ? { revision: receipt.revision, hash: receipt.content_hash, updatedAt: receipt.updated_at } : undefined;
        return { status: 409, body: { error: { code: 'CONFLICT', message: 'The draft has a newer revision.' }, current, applied } };
      }
      const active = row && !row.sync_deleted ? row : null;
      let model = active?.storage_v === 1 ? store.incremental(active, body.patch) : null;
      let deps;
      let unchanged;
      if (model) {
        validatePolicy(ctx, user, model.policyAfter, model.policyBefore);
        deps = model.extensions
          ? validateExtensionCards(db, user.id, { cards: model.extensions.after }, { cards: model.extensions.before })
          : JSON.parse(active.extension_deps || '[]');
        unchanged = knownHash === model.hash;
      } else {
        const previous = active ? store.read(active) : fallback?.data;
        const data = applyPatch(previous, body.patch);
        validatePolicy(ctx, user, data, previous);
        deps = validateExtensionCards(db, user.id, data, previous);
        const text = active?.storage_v === 0 ? JSON.stringify(data) : undefined;
        model = store.whole(active, data, text);
        unchanged = !!active && (active.storage_v === 1 ? knownHash === model.hash : active.data === text);
      }
      const contentHash = unchanged ? knownHash : model.hash;
      const nextRevision = unchanged ? revision : revision + 1;
      const timestamp = unchanged ? row.updated_at : new Date().toISOString();
      if (!unchanged) {
        checkSpace(res, model.changeBytes ?? model.bytes + (active?.size_bytes || 0));
        store.write(user.id, docId, model, nextRevision, timestamp, deps, contentHash, active);
      }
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
      const row = store.recordFor.get(user.id, docId);
      const baseVersion = body.baseVersion == null ? null : Number(body.baseVersion);
      if ((baseVersion !== null && baseVersion !== (row?.version ?? 0)) ||
          (baseVersion === null && (row?.sync_hash || row?.sync_deleted))) {
        return { status: 409, body: { error: { code: 'CONFLICT', message: '云端草稿较新' },
          draft: row && !row.sync_deleted ? rowToDraft(row, store) : null } };
      }
      const active = row?.sync_deleted ? null : row;
      const prior = active && store.read(active);
      validatePolicy(ctx, user, body.data, prior);
      const deps = validateExtensionCards(db, user.id, body.data, prior, body.extensionDeps);
      const text = JSON.stringify(body.data);
      const inline = { storage: 0, text, bytes: Buffer.byteLength(text), hash: hash(text) };
      const model = active?.storage_v === 1 ? store.whole(active, body.data, text) : inline;
      const iso = new Date().toISOString();
      const version = (row?.version ?? 0) + 1;
      checkSpace(res, model.bytes + (active?.size_bytes || 0));
      store.write(user.id, docId, model, version, iso, deps, row?.sync_hash || row?.sync_deleted ? model.hash : null, active);
      return { status: 200, body: { draft: { data: body.data, version, updatedAt: iso, sizeBytes: model.bytes, extensionDeps: deps } } };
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
        updated_at = excluded.updated_at, extension_deps = '[]', sync_hash = NULL, sync_deleted = 1, storage_v = 0
        WHERE fluidcanvas_drafts.sync_deleted = 0`)
        .run(user.id, docId, new Date().toISOString());
      store.removePayload.run(user.id, docId);
    }).immediate();
    sendJson(res, 200, { ok: true });
  });
}

module.exports = { register };
