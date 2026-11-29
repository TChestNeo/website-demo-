'use strict';

const { HttpError, readJson, sendJson } = require('./http');
const { authenticate } = require('./middleware/auth');
const { requirePerm, authenticateStaff, staffPermissions } = require('./middleware/staff-auth');
const { insertWithId, pad6 } = require('./ids');
const { PRIORITY_LEVELS, isCriticalPriority } = require('./support-priority');

const PERM = Object.freeze({
  read: 'committee_feedback.read',
  triage: 'committee_feedback.triage',
  manage: 'committee_feedback.manage',
  urgent: 'committee_feedback.urgent',
  audit: 'committee_feedback.audit'
});
const PRIORITIES = Object.keys(PRIORITY_LEVELS);
const STATUSES = ['submitted', 'pending_confirmation', 'confirmed', 'researching', 'planned',
  'in_progress', 'testing', 'resolved', 'closed', 'deferred', 'rejected'];
const REQUIREMENT_STATUSES = STATUSES.slice(2);
const CLOSED = ['closed', 'rejected'];
const ACTIVE_QUEUE = "f.status NOT IN ('resolved','closed','rejected')";
const URGENT_QUEUE = "f.priority IN ('P0','P1') AND " + ACTIVE_QUEUE;
const BOARD_ROLES = ['committee_feedback_manager', 'committee_feedback_technical'];
const LIMITS = { feedback: 30, attachments: 10 };

function now() { return new Date().toISOString(); }
function bad(message) { throw new HttpError('VALIDATION', message); }
function forbidden(message = 'Committee feedback access is required.') { throw new HttpError('FORBIDDEN', message); }
function missing() { throw new HttpError('NOT_FOUND', 'The requested committee feedback record was not found.'); }
function conflict(message = 'This record changed. Reload it and try again.') { throw new HttpError('CONFLICT', message); }
function can(perms, permission) { return perms.includes('*') || perms.includes(permission); }

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('Expected a JSON object.');
  return value;
}

function string(value, max, label, options = {}) {
  if (value == null && !options.required) return '';
  if (typeof value !== 'string' || value.length > max || (options.required && !value.trim())) {
    bad(label + ' must be ' + (options.required ? '1–' : 'at most ') + max + ' characters.');
  }
  return options.raw ? value : value.trim();
}

function pick(value, values, label) {
  if (!values.includes(value)) bad('Invalid ' + label + '.');
  return value;
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) bad('Invalid ' + label + '.');
  return value;
}

function language(value) {
  const code = string(value, 35, 'Language code', { required: true });
  if (code.length > 35 || !/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(code)) bad('Invalid language code.');
  try { return Intl.getCanonicalLocales(code)[0]; } catch { bad('Invalid language code.'); }
}

function date(value) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) && Date.parse(value);
  if (parsed === false || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) bad('Invalid date.');
  return value;
}

function list(value, max, label) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) bad('Invalid ' + label + '.');
  return value;
}

function revision(row, current) {
  if (row.revision !== current) conflict();
}

function withId(db, table, prefix, fields) {
  return insertWithId(db, table, Object.keys(fields), Object.values(fields), (seq) => prefix + pad6(seq)).id;
}

function insert(db, table, fields) {
  const names = Object.keys(fields);
  return db.prepare('INSERT INTO ' + table + ' (' + names.join(', ') + ') VALUES (' +
    names.map(() => '?').join(', ') + ')').run(...Object.values(fields));
}

function update(db, table, id, fields) {
  return db.prepare('UPDATE ' + table + ' SET ' + Object.keys(fields).map((name) => name + ' = ?').join(', ') +
    ', revision = revision + 1 WHERE id = ?').run(...Object.values(fields), id);
}

function audit(db, actor, event, entityType, entityId, options = {}) {
  insert(db, 'cf_audit', {
    actor_kind: actor.kind, actor_id: actor.id, event, entity_type: entityType, entity_id: entityId,
    committee_id: options.committee_id || null, feedback_id: options.feedback_id || null,
    details: JSON.stringify(options.details || {}), member_visible: options.visible ? 1 : 0, created_at: now()
  });
}

function activity(db, actor, event, feedback, details = {}, visible = true) {
  audit(db, actor, event, 'feedback', feedback.id, {
    feedback_id: feedback.id, committee_id: feedback.committee_id, details, visible
  });
}

function memberships(db, userId) {
  return db.prepare(`
    SELECT c.id, c.name, c.language_code, c.scope_description, c.maintenance_policy, m.role
    FROM cf_members m JOIN cf_committees c ON c.id = m.committee_id
    WHERE m.user_id = ? AND c.status = 'active' ORDER BY c.language_code, c.seq
  `).all(userId);
}

function memberActor(db, req, res, ctx, allowEmpty = false) {
  const user = authenticate(db, req, res, { config: ctx.config });
  const active = user.status === 'active' ? memberships(db, user.id) : [];
  if (!allowEmpty && !active.length) forbidden();
  return { kind: 'member', id: user.id, active };
}

function staffActor(db, req, res, ctx, permission) {
  const staff = authenticateStaff(db, req, res, ctx);
  const perms = staffPermissions(db, staff.id);
  if (!can(perms, permission)) forbidden();
  return { kind: 'official', id: staff.id, perms };
}

function ownsCommittee(actor, committeeId) {
  return actor.active.find((entry) => entry.id === committeeId);
}

// Same-language committee members outside the submitting committee may follow progress.
// The submitter's original text, communications, references and files stay in the submitting committee.
function accessLevel(actor, feedback) {
  if (!feedback) return null;
  if (actor.kind === 'official') return feedback.submitted_at ? 'full' : null;
  if (ownsCommittee(actor, feedback.committee_id)) {
    if (feedback.submitted_at || feedback.author_id === actor.id) return 'full';
  }
  if (feedback.submitted_at && actor.active.some((entry) => entry.language_code === feedback.target_language)) {
    return 'progress';
  }
  return null;
}

function feedbackById(db, id) {
  return db.prepare(`
    SELECT f.*, c.name AS committee_name, u.display_name AS author_name
    FROM cf_feedback f JOIN cf_committees c ON c.id = f.committee_id
    LEFT JOIN users u ON u.id = f.author_id AND u.status <> 'deleted' WHERE f.id = ?
  `).get(id);
}

function getFeedback(db, id, actor, full = false) {
  const row = feedbackById(db, id);
  const access = accessLevel(actor, row);
  if (!access || (full && access !== 'full')) missing();
  return { row, access };
}

function summary(row, actor, access) {
  const result = {
    id: row.id, access, target_language: row.target_language, category_id: row.category_id,
    priority: row.priority, status: row.status, submitted_at: row.submitted_at, updated_at: row.updated_at
  };
  if (access !== 'full') return result;
  Object.assign(result, {
    title: row.title, committee_id: row.committee_id, committee_name: row.committee_name,
    source_language: row.source_language, original_locale: row.original_locale, module: row.module,
    is_author: actor.id === row.author_id && actor.kind === 'member'
  });
  if (actor.kind === 'official') Object.assign(result, { author_id: row.author_id, author_name: row.author_name });
  return result;
}

function timeline(db, actor, id, query = {}) {
  const { row, access } = getFeedback(db, id, actor, true);
  if (!row.submitted_at) return { items: [], next_before: null };
  const before = query.before === undefined ? Number.MAX_SAFE_INTEGER :
    integer(Number(query.before), 1, Number.MAX_SAFE_INTEGER, 'history cursor');
  const visible = actor.kind === 'member' ? ' AND member_visible = 1' : '';
  const items = db.prepare('SELECT seq, actor_kind, actor_id, event, details, created_at FROM cf_audit ' +
    'WHERE feedback_id = ? AND seq < ?' + visible + ' ORDER BY seq DESC LIMIT 101').all(id, before);
  const page = items.slice(0, 100).map((entry) => ({
    seq: entry.seq, actor_kind: entry.actor_kind, event: entry.event, created_at: entry.created_at,
    details: JSON.parse(entry.details), ...(actor.kind === 'official' ? { actor_id: entry.actor_id } : {})
  }));
  return { items: page, next_before: items.length > 100 ? page.at(-1).seq : null, access };
}

function details(db, actor, id) {
  const { row, access } = getFeedback(db, id, actor);
  const record = summary(row, actor, access);
  const linked = db.prepare(`SELECT r.id, r.title, r.status FROM cf_requirements r
    JOIN cf_requirement_feedback l ON l.requirement_id = r.id WHERE l.feedback_id = ?`).get(id);
  if (linked) record.requirement = actor.kind === 'official' ? linked : { id: linked.id, status: linked.status };
  if (access !== 'full') return record;
  const related = db.prepare('SELECT related_id FROM cf_related WHERE feedback_id = ?').all(id);
  const attachments = db.prepare(`SELECT id, filename, mime, bytes, created_at FROM cf_attachments
    WHERE feedback_id = ? ORDER BY created_at, id`).all(id);
  return Object.assign(record, {
    description: row.description, affected_users: row.affected_users, links: JSON.parse(row.links),
    reproduction: row.reproduction, source_feedback: row.source_feedback, recommendation: row.recommendation,
    revision: row.revision, first_response_at: row.first_response_at, resolved_at: row.resolved_at,
    related_ids: related.map((rel) => rel.related_id).filter((relatedId) => accessLevel(actor, feedbackById(db, relatedId))),
    attachments, history: history(db, actor, id)
  });
}

function filters(query) {
  const where = [];
  const args = [];
  const add = (condition, value) => { where.push(condition); if (value !== undefined) args.push(value); };
  if (query.language) add('f.target_language = ?', language(query.language));
  if (query.committee) add('f.committee_id = ?', string(query.committee, 32, 'Committee'));
  if (query.category) add('f.category_id = ?', string(query.category, 48, 'Category'));
  if (query.priority) add('f.priority = ?', pick(query.priority, PRIORITIES, 'priority'));
  if (query.status) add('f.status = ?', pick(query.status, [...STATUSES, 'draft'], 'status'));
  if (query.from) add('f.submitted_at >= ?', date(query.from));
  if (query.to) add('substr(f.submitted_at, 1, 10) <= ?', date(query.to));
  if (query.from && query.to && query.from > query.to) bad('The end date is before the start date.');
  if (query.queue === 'urgent') add(URGENT_QUEUE);
  else if (query.queue) bad('Invalid queue.');
  return { where, args };
}

function pagination(query) {
  return {
    page: query.page ? integer(Number(query.page), 1, 100000, 'page') : 1,
    size: query.size ? integer(Number(query.size), 1, 100, 'page size') : LIMITS.feedback
  };
}

function searchFeedback(db, actor, query) {
  if (actor.kind === 'member' && query.committee && !ownsCommittee(actor, query.committee)) missing();
  const { where, args } = filters(query);
  if (actor.kind === 'official') {
    where.push('f.submitted_at IS NOT NULL');
  } else {
    where.push(`(
      (m.user_id IS NOT NULL AND c.status = 'active' AND (f.submitted_at IS NOT NULL OR f.author_id = ?))
      OR (f.submitted_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM cf_members scoped JOIN cf_committees scope ON scope.id = scoped.committee_id
        WHERE scoped.user_id = ? AND scope.status = 'active' AND scope.language_code = f.target_language
      ))
    )`);
    args.push(actor.id, actor.id);
  }
  if (query.q) {
    const q = string(query.q, 200, 'Search');
    if (actor.kind === 'official') {
      where.push('(instr(lower(f.id), lower(?)) > 0 OR instr(lower(f.title), lower(?)) > 0)');
    } else {
      where.push("(instr(lower(f.id), lower(?)) > 0 OR (m.user_id IS NOT NULL AND c.status = 'active' AND instr(lower(f.title), lower(?)) > 0))");
    }
    args.push(q, q);
  }
  const joins = actor.kind === 'member' ? 'LEFT JOIN cf_members m ON m.committee_id = f.committee_id AND m.user_id = ?' : '';
  const bindings = actor.kind === 'member' ? [actor.id, ...args] : args;
  const from = ' FROM cf_feedback f JOIN cf_committees c ON c.id = f.committee_id ' + joins +
    ' LEFT JOIN users u ON u.id = f.author_id AND u.status <> \'deleted\' WHERE ' + where.join(' AND ');
  const { page, size } = pagination(query);
  const total = db.prepare('SELECT count(*) AS total' + from).get(...bindings).total;
  const rows = db.prepare('SELECT f.*, c.name AS committee_name, u.display_name AS author_name' + from +
    ' ORDER BY f.priority, f.updated_at DESC, f.seq DESC LIMIT ? OFFSET ?').all(...bindings, size, (page - 1) * size);
  return { total, page, size, items: rows.map((row) => summary(row, actor, accessLevel(actor, row))) };
}

function notify(db, feedback, event, { audience, urgent = false, excludeUser } = {}) {
  const timestamp = now();
  if (audience === 'member') {
    db.prepare(`INSERT INTO cf_notifications
      (recipient_user_id, feedback_id, event, priority, urgent, created_at)
      SELECT m.user_id, ?, ?, ?, 0, ?
      FROM cf_members m JOIN cf_committees c ON c.id = m.committee_id
      JOIN users u ON u.id = m.user_id
      WHERE m.committee_id = ? AND c.status = 'active' AND u.status = 'active' AND m.user_id <> ?`)
      .run(feedback.id, event, feedback.priority, timestamp, feedback.committee_id, excludeUser || '');
    return;
  }
  db.prepare(`INSERT INTO cf_notifications
    (recipient_staff_id, feedback_id, event, priority, urgent, created_at)
    SELECT s.id, ?, ?, ?, ?, ? FROM staff s WHERE s.is_active = 1
    AND EXISTS (SELECT 1 FROM staff_roles sr LEFT JOIN role_permissions p ON p.role_id = sr.role_id
      WHERE sr.staff_id = s.id AND (sr.role_id = 'project_director' OR p.permission_id = ?))
    AND EXISTS (SELECT 1 FROM staff_roles sr LEFT JOIN role_permissions p ON p.role_id = sr.role_id
      WHERE sr.staff_id = s.id AND (sr.role_id = 'project_director' OR p.permission_id = ?))`)
    .run(feedback.id, event, feedback.priority, urgent ? 1 : 0, timestamp, PERM.read, urgent ? PERM.urgent : PERM.triage);
}

function noticeScope(actor) {
  if (actor.kind === 'official') return {
    where: 'n.recipient_staff_id = ? AND (? = 1 OR n.urgent = 0)',
    args: [actor.id, can(actor.perms, PERM.urgent) ? 1 : 0]
  };
  return {
    where: `n.recipient_user_id = ? AND EXISTS (
      SELECT 1 FROM cf_members m JOIN cf_committees c ON c.id = m.committee_id JOIN cf_feedback f ON f.committee_id = c.id
      WHERE m.user_id = n.recipient_user_id AND f.id = n.feedback_id AND c.status = 'active'
    )`,
    args: [actor.id]
  };
}

function notices(db, actor, countsOnly) {
  const { where, args } = noticeScope(actor);
  const counts = db.prepare('SELECT count(*) AS unread, coalesce(sum(n.urgent), 0) AS urgent_unread ' +
    'FROM cf_notifications n WHERE ' + where + ' AND n.read_at IS NULL').get(...args);
  if (countsOnly) return counts;
  const items = db.prepare(`SELECT n.seq AS id, n.feedback_id, n.event, n.priority, n.urgent, n.created_at, n.read_at,
    f.title FROM cf_notifications n JOIN cf_feedback f ON f.id = n.feedback_id WHERE ${where}
    ORDER BY n.seq DESC LIMIT 50`).all(...args);
  return { ...counts, items };
}

function readNotices(db, actor, body) {
  const { where, args } = noticeScope(actor);
  const id = body.id === undefined ? null : integer(body.id, 1, Number.MAX_SAFE_INTEGER, 'notification id');
  db.prepare('UPDATE cf_notifications AS n SET read_at = ? WHERE ' + where + ' AND n.read_at IS NULL' +
    (id ? ' AND n.seq = ?' : '')).run(now(), ...args, ...(id ? [id] : []));
  return notices(db, actor, true);
}

function addMessage(db, actor, row, body, internal = false) {
  const timestamp = now();
  const text = string(body, 10000, 'Message', { required: true, raw: true });
  const { lastInsertRowid: messageSeq } = insert(db, 'cf_messages', {
    feedback_id: row.id, author_kind: actor.kind, user_id: actor.kind === 'member' ? actor.id : null,
    staff_id: actor.kind === 'official' ? actor.id : null, body: text, internal: internal ? 1 : 0, created_at: timestamp
  });
  // History pagination uses the audit sequence. Message bodies remain in the message table.
  activity(db, actor, internal ? 'internal_note' : actor.kind === 'official' ? 'official_reply' : 'member_note',
    row, { message_id: messageSeq }, !internal);
  if (internal) return;
  const first = actor.kind === 'official' ? timestamp : null;
  db.prepare('UPDATE cf_feedback SET first_response_at = coalesce(first_response_at, ?), updated_at = ? WHERE id = ?')
    .run(first, timestamp, row.id);
  notify(db, row, actor.kind === 'official' ? 'official_reply' : 'member_note', {
    audience: actor.kind === 'official' ? 'member' : 'staff',
    urgent: isCriticalPriority(row.priority) && !['resolved', ...CLOSED].includes(row.status)
  });
}

function history(db, actor, id, query) {
  const result = timeline(db, actor, id, query);
  const messageIds = result.items.map((entry) => entry.details.message_id).filter(Number.isSafeInteger);
  if (!messageIds.length) return result;
  const bodyById = new Map(db.prepare('SELECT seq, body FROM cf_messages WHERE feedback_id = ? AND seq IN (' +
    messageIds.map(() => '?').join(', ') + ')' + (actor.kind === 'member' ? ' AND internal = 0' : ''))
    .all(id, ...messageIds).map((entry) => [entry.seq, entry.body]));
  for (const item of result.items) {
    if (bodyById.has(item.details.message_id)) item.body = bodyById.get(item.details.message_id);
  }
  return result;
}

function catalog(db, includeDisabled = false) {
  const categories = db.prepare('SELECT * FROM cf_categories' + (includeDisabled ? '' : ' WHERE enabled = 1') + ' ORDER BY rowid').all();
  const locales = db.prepare('SELECT DISTINCT language_code FROM cf_committees' +
    (includeDisabled ? '' : " WHERE status = 'active'") + ' ORDER BY language_code').all();
  return {
    priorities: PRIORITIES, statuses: STATUSES, requirement_statuses: REQUIREMENT_STATUSES, categories,
    languages: [...new Set(['zh', 'zh-Hant', 'en', 'de', 'ru', 'ms', 'th', 'vi', 'id', 'fr', 'es', 'pt', ...locales.map((row) => row.language_code)])]
  };
}

function guardWrite(req, config, json) {
  const origin = req.headers.origin;
  if (origin && req.headers['sec-fetch-site'] !== 'same-origin' && !config.frontendOrigins?.includes(origin)) {
    let host;
    try { host = new URL(origin).host; } catch { forbidden('Invalid request origin.'); }
    if (host !== req.headers.host) forbidden('Invalid request origin.');
  }
  if (json && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) bad('Expected a JSON request.');
}

function routes(router, ctx, isStaff = false) {
  const prefix = isStaff ? '/api/staff/community-feedback' : '/api/community-feedback';
  return (method, path, handler, options = {}) => {
    const permission = options.permission || PERM.read;
    const handle = async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const who = () => isStaff ? staffActor(ctx.db, req, res, ctx, permission) :
        memberActor(ctx.db, req, res, ctx, options.allowEmpty);
      let actor = isStaff ? { kind: 'official', id: req.staff.id, perms: staffPermissions(ctx.db, req.staff.id) } : who();
      let body;
      if (method !== 'GET') guardWrite(req, ctx.config, options.json);
      if (options.json) {
        body = object(await readJson(req, 256 * 1024));
      }
      const run = () => handler({ actor, req, res, body, who });
      const result = options.json ? ctx.db.transaction(() => {
        actor = who();
        return run();
      }).immediate() : await run();
      if (!res.headersSent) sendJson(res, options.status || 200, result);
    };
    router.add(method, prefix + path, isStaff ? requirePerm(permission)(handle) : handle);
  };
}

module.exports = {
  PERM, PRIORITIES, STATUSES, REQUIREMENT_STATUSES, CLOSED, ACTIVE_QUEUE, URGENT_QUEUE, BOARD_ROLES, LIMITS,
  isCriticalPriority, now, bad, forbidden, missing, conflict, can, object, string, pick, integer, language,
  date, list, revision, withId, insert, update, audit, activity, memberships, ownsCommittee,
  feedbackById, accessLevel, getFeedback, details, searchFeedback, filters, pagination, catalog, notify,
  notices, readNotices, addMessage, history, routes
};
