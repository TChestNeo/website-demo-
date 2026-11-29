'use strict';

const { attachmentRoutes } = require('../../committee-feedback-files');
const {
  PERM, PRIORITIES, STATUSES, REQUIREMENT_STATUSES, ACTIVE_QUEUE, URGENT_QUEUE, BOARD_ROLES, CLOSED,
  isCriticalPriority, now, bad, forbidden, missing, conflict, can, object, string, pick, integer, language,
  list, revision, withId, insert, update, audit, activity, getFeedback, details, searchFeedback, filters,
  pagination, catalog, notify, notices, readNotices, addMessage, history, routes
} = require('../../committee-feedback');

function settings(db) {
  const row = db.prepare('SELECT * FROM cf_settings WHERE id = 1').get();
  return { ...row, language_limits: JSON.parse(row.language_limits) };
}

function committeeRecord(db, id) {
  const row = db.prepare('SELECT * FROM cf_committees WHERE id = ?').get(id);
  if (!row) missing();
  return {
    ...row, members: db.prepare(`SELECT m.user_id, m.role, m.joined_at, u.display_name, u.status AS account_status
      FROM cf_members m JOIN users u ON u.id = m.user_id WHERE m.committee_id = ?
      ORDER BY CASE m.role WHEN 'chair' THEN 0 WHEN 'deputy' THEN 1 ELSE 2 END, m.joined_at, m.user_id`).all(id),
    feedback_count: db.prepare('SELECT count(*) AS n FROM cf_feedback WHERE committee_id = ? AND submitted_at IS NOT NULL').get(id).n
  };
}

function checkCapacity(db, code, status, id) {
  if (status === 'dissolved') return;
  const policy = settings(db);
  const limit = policy.language_limits[code] ?? policy.default_language_limit;
  const used = db.prepare("SELECT count(*) AS n FROM cf_committees WHERE language_code = ? AND status <> 'dissolved' AND id <> ?")
    .get(code, id || '').n;
  if (used >= limit) conflict('The committee limit for this language has been reached.');
}

function roster(db, body, previous, requireActiveChair) {
  const chair = string(body.chair, 32, 'Chair user ID', { required: requireActiveChair });
  const deputy = string(body.deputy, 32, 'Deputy user ID');
  const items = list(body.members, 100, 'member list').map((id) => [string(id, 32, 'Member user ID', { required: true }), 'member']);
  if (chair) items.push([chair, 'chair']);
  if (deputy) items.push([deputy, 'deputy']);
  const result = new Map(items);
  if (result.size !== items.length) bad('Committee member IDs must be unique.');
  const lookup = db.prepare('SELECT status FROM users WHERE id = ?');
  for (const [id, role] of result) {
    const user = lookup.get(id);
    if (!user || (user.status !== 'active' && previous?.get(id)?.role !== role)) bad('New members must be active MNW users.');
    if (requireActiveChair && role === 'chair' && user.status !== 'active') bad('Select an active chair.');
  }
  return result;
}

function saveCommittee(db, actor, body, id) {
  const old = id ? committeeRecord(db, id) : null;
  if (old) revision(old, body.revision);
  if (old?.status === 'dissolved') conflict('This committee was dissolved.');
  const status = pick(body.status ?? 'active', old ? ['active', 'paused', 'dissolved'] : ['active', 'paused'], 'committee status');
  const code = language(body.language_code);
  const reason = string(body.reason, 1200, 'Change reason', { required: !!old && old.status !== status });
  if (old && old.language_code !== code && db.prepare('SELECT 1 FROM cf_feedback WHERE committee_id = ? LIMIT 1').get(id)) {
    conflict('A committee with feedback keeps its original language. Create another committee for the new language.');
  }
  checkCapacity(db, code, status, id);
  const previous = new Map((old?.members || []).map((entry) => [entry.user_id, entry]));
  const next = status === 'dissolved' ?
    new Map([...previous].map(([userId, row]) => [userId, row.role])) : roster(db, body, previous, !old || status === 'active');
  const fields = {
    name: string(body.name, 160, 'Committee name', { required: true }),
    language_code: code, status, updated_at: now(),
    scope_description: string(body.scope_description, 4000, 'Authorized scope'),
    maintenance_policy: pick(body.maintenance_policy ?? 'off', ['off', 'leaders', 'members'], 'maintenance policy')
  };
  if (id) update(db, 'cf_committees', id, fields);
  else id = withId(db, 'cf_committees', 'LCO-', { ...fields, created_at: fields.updated_at });
  for (const [userId, oldEntry] of previous) {
    if (next.get(userId) !== oldEntry.role) db.prepare('DELETE FROM cf_members WHERE committee_id = ? AND user_id = ?').run(id, userId);
  }
  for (const [userId, role] of next) {
    if (previous.get(userId)?.role !== role) {
      insert(db, 'cf_members', { committee_id: id, user_id: userId, role, joined_at: previous.get(userId)?.joined_at || fields.updated_at });
    }
  }
  const event = !old ? 'committee_created' : old.status === status ? 'committee_updated' : 'committee_' + status;
  audit(db, actor, event, 'committee', id, { committee_id: id, details: {
    language_code: code, ...(old?.status !== status && reason ? { from: old?.status, to: status, reason } : {})
  } });
  if (old?.maintenance_policy !== fields.maintenance_policy || old?.language_code !== code || old?.scope_description !== fields.scope_description) {
    audit(db, actor, 'committee_scope_changed', 'committee', id, { committee_id: id,
      details: { from: old?.maintenance_policy, to: fields.maintenance_policy, from_language: old?.language_code, to_language: code }
    });
  }
  for (const userId of new Set([...previous.keys(), ...next.keys()])) {
    const from = previous.get(userId)?.role || null;
    const to = next.get(userId) || null;
    if (from !== to) audit(db, actor, from && to ? 'member_role_changed' : to ? 'member_added' : 'member_removed',
      'committee', id, { committee_id: id, details: { user_id: userId, from, to } });
  }
  return committeeRecord(db, id);
}

function setSettings(db, actor, body) {
  const current = settings(db);
  revision(current, body.revision);
  const fallback = integer(body.default_language_limit, 1, 25, 'default committee limit');
  const limits = Object.create(null);
  const overrides = Object.entries(object(body.language_limits ?? {}));
  if (overrides.length > 100) bad('Too many language overrides.');
  for (const [code, limit] of overrides) {
    const key = language(code);
    if (Object.hasOwn(limits, key)) bad('Duplicate language override.');
    limits[key] = integer(limit, 1, 25, 'language committee limit');
  }
  const counts = db.prepare("SELECT language_code, count(*) AS n FROM cf_committees WHERE status <> 'dissolved' GROUP BY language_code").all();
  if (counts.some(({ language_code: code, n }) => (limits[code] ?? fallback) < n)) {
    conflict('A configured limit is smaller than the number of active or paused committees.');
  }
  update(db, 'cf_settings', 1, { default_language_limit: fallback, language_limits: JSON.stringify(limits) });
  audit(db, actor, 'settings_changed', 'settings', 'committee-feedback', { details: {
    from: { default_language_limit: current.default_language_limit, language_limits: current.language_limits },
    to: { default_language_limit: fallback, language_limits: limits }
  } });
  return settings(db);
}

function overview(db, query) {
  const { where, args } = filters(query);
  where.unshift('f.submitted_at IS NOT NULL');
  const from = ' FROM cf_feedback f WHERE ' + where.join(' AND ');
  const counts = db.prepare(`SELECT count(*) AS total,
    count(*) FILTER (WHERE f.status IN ('submitted','pending_confirmation')) AS pending,
    count(*) FILTER (WHERE ${URGENT_QUEUE}) AS urgent,
    count(*) FILTER (WHERE f.resolved_at IS NOT NULL) AS resolved,
    count(*) FILTER (WHERE ${ACTIVE_QUEUE}) AS unresolved,
    avg((julianday(f.first_response_at) - julianday(f.submitted_at)) * 24) AS first_response_hours,
    avg((julianday(f.resolved_at) - julianday(f.submitted_at)) * 24) AS processing_hours` + from).get(...args);
  const countsBy = (field) => db.prepare('SELECT ' + field + ' AS key, count(*) AS count' + from +
    ' GROUP BY ' + field + ' ORDER BY count DESC, key').all(...args);
  const crossLanguage = db.prepare(`WITH selected AS (SELECT f.id${from})
    SELECT r.id, r.title, r.status, count(*) AS feedback_count,
      group_concat(DISTINCT f.target_language) AS affected_languages,
      group_concat(DISTINCT f.source_language) AS committee_languages
    FROM cf_requirements r JOIN cf_requirement_feedback l ON l.requirement_id = r.id
    JOIN cf_feedback f ON f.id = l.feedback_id
    GROUP BY r.id HAVING count(*) > 1
      AND (count(DISTINCT f.target_language) > 1 OR count(DISTINCT f.source_language) > 1)
      AND max(f.id IN (SELECT id FROM selected)) = 1
    ORDER BY r.updated_at DESC LIMIT 30`).all(...args);
  const cutoff = query.from || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const trend = db.prepare("SELECT f.committee_id, substr(f.submitted_at, 1, 10) AS day, count(*) AS count" +
    from + ' AND f.submitted_at >= ? GROUP BY f.committee_id, day ORDER BY day DESC, f.committee_id')
    .all(...args, cutoff);
  return {
    ...counts, by_language: countsBy('f.target_language'), by_category: countsBy('f.category_id'),
    by_status: countsBy('f.status'), cross_language: crossLanguage, trend
  };
}

function requirement(db, actor, id) {
  const row = db.prepare('SELECT * FROM cf_requirements WHERE id = ?').get(id);
  if (!row) missing();
  const feedback = db.prepare(`SELECT f.id, f.title, f.original_locale, f.source_language, f.target_language,
      f.author_id, f.status, c.name AS committee_name
    FROM cf_requirement_feedback l JOIN cf_feedback f ON f.id = l.feedback_id
    JOIN cf_committees c ON c.id = f.committee_id WHERE l.requirement_id = ? ORDER BY f.seq`).all(id);
  const support = can(actor.perms, 'cs.tickets.view') ?
    db.prepare(`SELECT l.ticket_id, (t.id IS NOT NULL) AS available FROM cf_requirement_support l
      LEFT JOIN tickets t ON t.id = l.ticket_id WHERE l.requirement_id = ? ORDER BY l.linked_at`).all(id) : undefined;
  return { ...row, feedback, support };
}

function saveRequirement(db, actor, body, id) {
  const before = id ? requirement(db, actor, id) : null;
  if (before) revision(before, body.revision);
  const status = pick(body.status ?? 'confirmed', REQUIREMENT_STATUSES, 'requirement status');
  const reason = string(body.reason, 2000, 'Resolution reason', { required: !!before && before.status !== status && CLOSED.includes(status) });
  const fields = {
    title: string(body.title, 200, 'Requirement title', { required: true }),
    summary: string(body.summary, 16000, 'Requirement summary', { raw: true }),
    status, updated_at: now()
  };
  if (id) update(db, 'cf_requirements', id, fields);
  else id = withId(db, 'cf_requirements', 'CRQ-', { ...fields, created_at: fields.updated_at });
  audit(db, actor, before ? 'requirement_updated' : 'requirement_created', 'requirement', id,
    { details: { from: before?.status, to: status, ...(reason ? { reason } : {}) } });
  if (before && before.status !== status) {
    for (const { id: feedbackId } of before.feedback) {
      const { row } = getFeedback(db, feedbackId, actor);
      activity(db, actor, 'requirement_status', row, { requirement_id: id, from: before.status, to: status });
      notify(db, row, 'requirement_status', { audience: 'member' });
    }
  }
  return requirement(db, actor, id);
}

function setRequirementLink(db, actor, id, body) {
  requirement(db, actor, id);
  const enabled = body.enabled;
  if (typeof enabled !== 'boolean') bad('Choose whether to link or unlink this record.');
  const type = pick(body.type, ['feedback', 'support'], 'link type');
  const recordId = string(body.id, 40, 'Record ID', { required: true });
  if (type === 'support') {
    if (!can(actor.perms, 'cs.tickets.view')) forbidden('Support ticket access is required to link an existing ticket.');
    if (enabled && !db.prepare('SELECT 1 FROM tickets WHERE id = ?').get(recordId)) missing();
    const result = enabled ?
      db.prepare('INSERT INTO cf_requirement_support (requirement_id, ticket_id, linked_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
        .run(id, recordId, now()) :
      db.prepare('DELETE FROM cf_requirement_support WHERE requirement_id = ? AND ticket_id = ?').run(id, recordId);
    if (result.changes) audit(db, actor, enabled ? 'support_linked' : 'support_unlinked', 'requirement', id, { details: { ticket_id: recordId } });
    return requirement(db, actor, id);
  }
  const { row } = getFeedback(db, recordId, actor);
  const current = db.prepare('SELECT requirement_id FROM cf_requirement_feedback WHERE feedback_id = ?').get(recordId);
  if (enabled && current && current.requirement_id !== id) conflict('Unlink the feedback from its current requirement first.');
  if (enabled && !current) {
    insert(db, 'cf_requirement_feedback', { requirement_id: id, feedback_id: recordId, linked_at: now() });
  } else if (!enabled && current?.requirement_id === id) {
    db.prepare('DELETE FROM cf_requirement_feedback WHERE feedback_id = ?').run(recordId);
  } else {
    return requirement(db, actor, id);
  }
  const event = enabled ? 'requirement_linked' : 'requirement_unlinked';
  activity(db, actor, event, row, { requirement_id: id });
  notify(db, row, event, { audience: 'member' });
  return requirement(db, actor, id);
}

function triage(db, actor, id, body) {
  const { row } = getFeedback(db, id, actor);
  revision(row, body.revision);
  const priority = pick(body.priority ?? row.priority, PRIORITIES, 'priority');
  const status = pick(body.status ?? row.status, STATUSES, 'feedback status');
  const category = string(body.category_id ?? row.category_id, 48, 'Category', { required: true });
  if (category !== row.category_id && !db.prepare('SELECT 1 FROM cf_categories WHERE id = ? AND enabled = 1').get(category)) {
    bad('Select an active category.');
  }
  const priorityChanged = priority !== row.priority;
  const statusChanged = status !== row.status;
  const reason = string(body.reason, 2000, 'Change reason', { required: priorityChanged || (statusChanged && CLOSED.includes(status)) });
  if (!priorityChanged && !statusChanged && category === row.category_id) return details(db, actor, id);
  const timestamp = now();
  const resolved = status === 'resolved' ? row.resolved_at || timestamp : CLOSED.includes(status) ? row.resolved_at : null;
  update(db, 'cf_feedback', id, { priority, status, category_id: category, resolved_at: resolved,
    first_response_at: row.first_response_at || timestamp, updated_at: timestamp });
  const next = { ...row, priority, status, category_id: category };
  const delta = { from: { priority: row.priority, status: row.status, category_id: row.category_id },
    to: { priority, status, category_id: category }, ...(reason ? { reason } : {}) };
  const event = priorityChanged ? 'priority_changed' : statusChanged ? 'status_changed' : 'category_changed';
  activity(db, actor, event, row, delta);
  notify(db, next, event, { audience: 'member' });
  const inUrgentQueue = isCriticalPriority(priority) && !['resolved', ...CLOSED].includes(status);
  const wasInUrgentQueue = isCriticalPriority(row.priority) && !['resolved', ...CLOSED].includes(row.status);
  if (inUrgentQueue && (priorityChanged || !wasInUrgentQueue)) notify(db, next, event, { audience: 'staff', urgent: true });
  return details(db, actor, id);
}

function auditPage(db, actor, query) {
  const { page, size } = pagination(query);
  const where = [];
  const args = [];
  if (query.committee) {
    where.push('a.committee_id = ?');
    args.push(string(query.committee, 32, 'Committee'));
  }
  if (query.event) {
    where.push('a.event = ?');
    args.push(string(query.event, 64, 'Event'));
  }
  // A board audit grant does not disclose links to ordinary support business records.
  if (!can(actor.perms, 'cs.tickets.view')) where.push("a.event NOT IN ('support_linked','support_unlinked')");
  const from = ' FROM cf_audit a' + (where.length ? ' WHERE ' + where.join(' AND ') : '');
  const total = db.prepare('SELECT count(*) AS n' + from).get(...args).n;
  const items = db.prepare('SELECT a.*' + from + ' ORDER BY a.seq DESC LIMIT ? OFFSET ?')
    .all(...args, size, (page - 1) * size).map((row) => ({ ...row, details: JSON.parse(row.details) }));
  return { items, total, page, size };
}

function register(router, ctx) {
  const { db } = ctx;
  const add = routes(router, ctx, true);
  const files = attachmentRoutes(ctx);
  const writeTriage = { json: true, permission: PERM.triage };
  const writeManage = { json: true, permission: PERM.manage };

  add('GET', '/catalog', () => ({ ...catalog(db, true), committees: db.prepare('SELECT id, name, language_code, status FROM cf_committees ORDER BY seq DESC').all() }));
  add('GET', '/overview', ({ req }) => overview(db, req.query));
  add('GET', '/feedback', ({ actor, req }) => searchFeedback(db, actor, req.query));
  add('GET', '/feedback/:id', ({ actor, req }) => details(db, actor, req.params.id));
  add('GET', '/feedback/:id/history', ({ actor, req }) => history(db, actor, req.params.id, req.query));
  add('GET', '/feedback/:id/attachments/:attachment', files.download);
  add('PATCH', '/feedback/:id', ({ actor, req, body }) => triage(db, actor, req.params.id, body), writeTriage);
  add('POST', '/feedback/:id/messages', ({ actor, req, body }) => {
    const { row } = getFeedback(db, req.params.id, actor);
    if (body.internal !== undefined && typeof body.internal !== 'boolean') bad('Invalid message visibility.');
    addMessage(db, actor, row, body.body, body.internal);
    return details(db, actor, row.id);
  }, { ...writeTriage, status: 201 });

  add('GET', '/notifications', ({ actor, req }) => notices(db, actor, req.query.count === '1'));
  add('POST', '/notifications/read', ({ actor, body }) => readNotices(db, actor, body), { json: true });
  add('GET', '/committees', () => ({ items: db.prepare(`SELECT c.*, (SELECT count(*) FROM cf_members WHERE committee_id = c.id) AS member_count,
    (SELECT count(*) FROM cf_feedback WHERE committee_id = c.id AND submitted_at IS NOT NULL) AS feedback_count
    FROM cf_committees c ORDER BY c.seq DESC`).all() }));
  add('GET', '/committees/:id', ({ req }) => committeeRecord(db, req.params.id), { permission: PERM.manage });
  add('POST', '/committees', ({ actor, body }) => saveCommittee(db, actor, body), { ...writeManage, status: 201 });
  add('PATCH', '/committees/:id', ({ actor, req, body }) => saveCommittee(db, actor, body, req.params.id), writeManage);
  add('GET', '/settings', () => settings(db), { permission: PERM.manage });
  add('PATCH', '/settings', ({ actor, body }) => setSettings(db, actor, body), writeManage);
  add('PUT', '/categories/:id', ({ actor, req, body }) => {
    const id = req.params.id;
    if (!/^[a-z][a-z0-9_-]{1,47}$/.test(id) || typeof body.enabled !== 'boolean') bad('Invalid category code or availability.');
    const category = { id, label_zh: string(body.label_zh, 100, 'Chinese label', { required: true }),
      label_en: string(body.label_en, 100, 'English label', { required: true }), enabled: body.enabled ? 1 : 0 };
    db.prepare(`INSERT INTO cf_categories (id, label_zh, label_en, enabled) VALUES (@id, @label_zh, @label_en, @enabled)
      ON CONFLICT(id) DO UPDATE SET label_zh = excluded.label_zh, label_en = excluded.label_en, enabled = excluded.enabled`).run(category);
    audit(db, actor, 'category_saved', 'category', id, { details: { enabled: body.enabled } });
    return category;
  }, writeManage);
  add('GET', '/staff-access', ({ actor }) => {
    if (!can(actor.perms, 'staff.rbac')) forbidden();
    const staff = db.prepare(`SELECT id, display_name, is_active FROM staff WHERE is_active = 1
      OR EXISTS (SELECT 1 FROM staff_roles r WHERE r.staff_id = staff.id AND r.role_id IN (?, ?)) ORDER BY display_name`).all(...BOARD_ROLES);
    const assignments = db.prepare('SELECT staff_id, role_id FROM staff_roles WHERE role_id IN (?, ?)').all(...BOARD_ROLES);
    return { staff, assignments, roles: BOARD_ROLES };
  }, { permission: PERM.manage });
  add('PUT', '/staff-access/:id', ({ actor, req, body }) => {
    if (!can(actor.perms, 'staff.rbac')) forbidden();
    const staffId = req.params.id;
    const staff = db.prepare('SELECT is_active FROM staff WHERE id = ?').get(staffId);
    if (!staff) missing();
    const role = pick(body.role, BOARD_ROLES, 'committee role');
    const reason = string(body.reason, 1200, 'Authorization reason', { required: true });
    if (typeof body.enabled !== 'boolean') bad('Choose whether to grant or revoke the role.');
    if (body.enabled && !staff.is_active) conflict('Only active officials can receive this role.');
    const result = body.enabled ?
      db.prepare('INSERT INTO staff_roles (staff_id, role_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(staffId, role) :
      db.prepare('DELETE FROM staff_roles WHERE staff_id = ? AND role_id = ?').run(staffId, role);
    if (result.changes) audit(db, actor, body.enabled ? 'official_role_granted' : 'official_role_revoked', 'staff', staffId,
      { details: { role, reason } });
    return { ok: true };
  }, writeManage);

  add('GET', '/requirements', ({ req }) => {
    const { page, size } = pagination(req.query);
    const total = db.prepare('SELECT count(*) AS n FROM cf_requirements').get().n;
    const items = db.prepare(`SELECT r.*, (SELECT count(*) FROM cf_requirement_feedback WHERE requirement_id = r.id) AS feedback_count
      FROM cf_requirements r ORDER BY r.updated_at DESC, r.seq DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
    return { items, total, page, size };
  });
  add('GET', '/requirements/:id', ({ actor, req }) => requirement(db, actor, req.params.id));
  add('POST', '/requirements', ({ actor, body }) => saveRequirement(db, actor, body), { ...writeTriage, status: 201 });
  add('PATCH', '/requirements/:id', ({ actor, req, body }) => saveRequirement(db, actor, body, req.params.id), writeTriage);
  add('PUT', '/requirements/:id/links', ({ actor, req, body }) => setRequirementLink(db, actor, req.params.id, body), writeTriage);

  add('GET', '/audit', ({ actor, req }) => auditPage(db, actor, req.query), { permission: PERM.audit });
  add('GET', '/community', ({ req }) => {
    const code = req.query.language ? language(req.query.language) : null;
    return { items: db.prepare(`SELECT l.post_id, l.language_code, l.added_at, p.status FROM cf_community_posts l
      JOIN posts p ON p.id = l.post_id WHERE p.team_id IS NULL AND (? IS NULL OR l.language_code = ?) ORDER BY l.added_at DESC LIMIT 200`)
      .all(code, code) };
  }, { permission: PERM.manage });
  add('PUT', '/community/:id', ({ actor, req, body }) => {
    const post = db.prepare("SELECT id, status FROM posts WHERE id = ? AND team_id IS NULL").get(req.params.id);
    if (!post || (body.language_code && post.status !== 'visible')) missing();
    const code = body.language_code == null || body.language_code === '' ? null : language(body.language_code);
    const reason = string(body.reason, 1200, 'Classification reason', { required: true });
    const old = db.prepare('SELECT language_code FROM cf_community_posts WHERE post_id = ?').get(post.id);
    if (code) db.prepare(`INSERT INTO cf_community_posts (post_id, language_code, added_at) VALUES (?, ?, ?)
      ON CONFLICT(post_id) DO UPDATE SET language_code = excluded.language_code, added_at = excluded.added_at`).run(post.id, code, now());
    else db.prepare('DELETE FROM cf_community_posts WHERE post_id = ?').run(post.id);
    audit(db, actor, 'community_language_changed', 'community_post', post.id, { details: {
      from: old?.language_code || null, to: code, reason
    } });
    return { ok: true };
  }, writeManage);
}

module.exports = { register };
