'use strict';

const { HttpError } = require('../../http');
const { attachmentRoutes } = require('../../committee-feedback-files');
const {
  PRIORITIES, CLOSED, isCriticalPriority, now, bad, forbidden, missing, conflict, string, pick, integer,
  language, list, revision, withId, insert, update, audit, activity, ownsCommittee, getFeedback, details,
  searchFeedback, catalog, notify, notices, readNotices, addMessage, history, routes
} = require('../../committee-feedback');

function link(value) {
  const raw = string(value, 2048, 'Page or article link', { required: true });
  let url;
  try { url = new URL(raw); } catch { bad('Enter a complete HTTP or HTTPS link.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) bad('Enter a complete HTTP or HTTPS link.');
  return raw;
}

function checkPriority(committee, target, priority) {
  if (isCriticalPriority(priority) && target !== committee.language_code) {
    forbidden('P0 and P1 are only available for the submitting committee’s authorized language.');
  }
}

function draftFields(db, actor, committee, body) {
  const target = language(body.target_language ?? committee.language_code);
  const priority = pick(body.priority ?? 'P2', PRIORITIES, 'priority');
  checkPriority(committee, target, priority);
  const category = string(body.category_id ?? 'other', 48, 'Category', { required: true });
  if (!db.prepare('SELECT 1 FROM cf_categories WHERE id = ? AND enabled = 1').get(category)) bad('Select an active category.');
  const related = [...new Set(list(body.related_ids, 12, 'related feedback').map((id) => string(id, 32, 'Feedback code', { required: true })))];
  for (const id of related) {
    const { row } = getFeedback(db, id, actor);
    if (!row.submitted_at) bad('Only submitted feedback can be referenced.');
  }
  return {
    related,
    fields: {
      target_language: target, priority, category_id: category,
      original_locale: language(body.original_locale ?? committee.language_code),
      module: string(body.module, 120, 'Feature module'),
      title: string(body.title, 200, 'Title'),
      description: string(body.description, 16000, 'Description', { raw: true }),
      affected_users: body.affected_users == null ? null : integer(body.affected_users, 0, 1_000_000_000, 'affected user estimate'),
      reproduction: string(body.reproduction, 10000, 'Reproduction steps', { raw: true }),
      source_feedback: string(body.source_feedback, 12000, 'Original community feedback', { raw: true }),
      recommendation: string(body.recommendation, 10000, 'Recommendation', { raw: true }),
      links: JSON.stringify([...new Set(list(body.links, 12, 'links').map(link))])
    }
  };
}

function replaceRelated(db, feedbackId, related) {
  db.prepare('DELETE FROM cf_related WHERE feedback_id = ?').run(feedbackId);
  for (const id of related) insert(db, 'cf_related', { feedback_id: feedbackId, related_id: id });
}

function ownedDraft(db, actor, id) {
  const { row } = getFeedback(db, id, actor, true);
  if (row.author_id !== actor.id) missing();
  if (row.status !== 'draft') conflict('Only drafts can be edited.');
  return row;
}

function canMaintain(committee) {
  return committee.maintenance_policy === 'members' ||
    (committee.maintenance_policy === 'leaders' && committee.role !== 'member');
}

function register(router, ctx) {
  const { db } = ctx;
  const add = routes(router, ctx);
  const files = attachmentRoutes(ctx);
  add('GET', '/access', ({ actor }) => ({
    eligible: actor.active.length > 0,
    committees: actor.active.map((entry) => ({ ...entry, can_maintain: canMaintain(entry) })),
    unread: actor.active.length ? notices(db, actor, true).unread : 0
  }), { allowEmpty: true });
  add('GET', '/catalog', () => catalog(db));
  add('GET', '/feedback', ({ actor, req }) => searchFeedback(db, actor, req.query));
  add('GET', '/feedback/:id', ({ actor, req }) => details(db, actor, req.params.id));
  add('GET', '/feedback/:id/history', ({ actor, req }) => history(db, actor, req.params.id, req.query));
  add('GET', '/notifications', ({ actor, req }) => notices(db, actor, req.query.count === '1'));
  add('POST', '/notifications/read', ({ actor, body }) => readNotices(db, actor, body), { json: true });

  add('POST', '/feedback', ({ actor, body }) => {
    const committee = ownsCommittee(actor, body.committee_id);
    if (!committee) forbidden();
    const drafts = db.prepare("SELECT count(*) AS count FROM cf_feedback WHERE author_id = ? AND status = 'draft'").get(actor.id).count;
    if (drafts >= 30) conflict('Finish or discard an existing draft before creating another one.');
    const { fields, related } = draftFields(db, actor, committee, body);
    const timestamp = now();
    const id = withId(db, 'cf_feedback', 'CCF-', {
      ...fields, status: 'draft', committee_id: committee.id, author_id: actor.id,
      source_language: committee.language_code, created_at: timestamp, updated_at: timestamp
    });
    replaceRelated(db, id, related);
    activity(db, actor, 'draft_created', { id, committee_id: committee.id }, {}, false);
    return details(db, actor, id);
  }, { json: true, status: 201 });

  add('PATCH', '/feedback/:id', ({ actor, req, body }) => {
    const draft = ownedDraft(db, actor, req.params.id);
    revision(draft, body.revision);
    const { fields, related } = draftFields(db, actor, ownsCommittee(actor, draft.committee_id), body);
    update(db, 'cf_feedback', draft.id, { ...fields, updated_at: now() });
    replaceRelated(db, draft.id, related);
    activity(db, actor, 'draft_saved', draft, {}, false);
    return details(db, actor, draft.id);
  }, { json: true });

  add('POST', '/feedback/:id/submit', ({ actor, req, body }) => {
    const { row } = getFeedback(db, req.params.id, actor, true);
    if (row.author_id !== actor.id) missing();
    if (row.submitted_at) return details(db, actor, row.id);
    revision(row, body.revision);
    const committee = ownsCommittee(actor, row.committee_id);
    checkPriority(committee, row.target_language, row.priority);
    string(row.title, 200, 'Title', { required: true });
    string(row.description, 16000, 'Description', { required: true });
    if (!db.prepare('SELECT 1 FROM cf_categories WHERE id = ? AND enabled = 1').get(row.category_id)) bad('Select an active category.');
    if (!ctx.limiter('cf:submit:' + actor.id, 20, 3600000)) throw new HttpError('RATE_LIMITED', 'Feedback submission limit reached.');
    const timestamp = now();
    update(db, 'cf_feedback', row.id, { status: 'submitted', submitted_at: timestamp, updated_at: timestamp });
    const urgent = isCriticalPriority(row.priority);
    activity(db, actor, urgent ? 'urgent_submitted' : 'submitted', row, { priority: row.priority, target_language: row.target_language });
    notify(db, row, urgent ? 'urgent_submitted' : 'submitted', { audience: 'staff', urgent });
    notify(db, row, 'submitted', { audience: 'member', excludeUser: actor.id });
    return details(db, actor, row.id);
  }, { json: true });

  add('POST', '/feedback/:id/discard', ({ actor, req, body }) => {
    const row = ownedDraft(db, actor, req.params.id);
    revision(row, body.revision);
    if (db.prepare('SELECT 1 FROM cf_attachments WHERE feedback_id = ?').get(row.id)) {
      conflict('Remove draft attachments before discarding the draft.');
    }
    activity(db, actor, 'draft_discarded', row, {}, false);
    db.prepare('DELETE FROM cf_feedback WHERE id = ?').run(row.id);
    return { ok: true };
  }, { json: true });

  add('POST', '/feedback/:id/messages', ({ actor, req, body }) => {
    const { row } = getFeedback(db, req.params.id, actor, true);
    if (!row.submitted_at || CLOSED.includes(row.status)) conflict('This feedback cannot receive follow-up messages.');
    if (!ctx.limiter('cf:message:' + actor.id, 30, 600000)) throw new HttpError('RATE_LIMITED', 'Try the message again later.');
    addMessage(db, actor, row, body.body);
    return details(db, actor, row.id);
  }, { json: true, status: 201 });

  add('POST', '/feedback/:id/attachments', files.upload, { status: 201 });
  add('GET', '/feedback/:id/attachments/:attachment', files.download);
  add('DELETE', '/feedback/:id/attachments/:attachment', files.removeFromDraft);

  add('GET', '/community', ({ actor, req }) => {
    const code = language(req.query.language);
    const committee = actor.active.find((entry) => entry.language_code === code);
    if (!committee) forbidden();
    const items = db.prepare(`SELECT p.id, substr(p.content, 1, 1400) AS content, p.created_at
      FROM cf_community_posts l JOIN posts p ON p.id = l.post_id
      WHERE l.language_code = ? AND p.status = 'visible' AND p.team_id IS NULL ORDER BY p.seq DESC LIMIT 100`).all(code);
    return { items, can_maintain: actor.active.some((entry) => entry.language_code === code && canMaintain(entry)) };
  });

  add('POST', '/community/:id/hide', ({ actor, req, body }) => {
    const committee = ownsCommittee(actor, body.committee_id);
    if (!committee || !canMaintain(committee)) forbidden();
    const post = db.prepare(`SELECT p.id, l.language_code FROM posts p JOIN cf_community_posts l ON l.post_id = p.id
      WHERE p.id = ? AND l.language_code = ? AND p.status = 'visible' AND p.team_id IS NULL`)
      .get(req.params.id, committee.language_code);
    if (!post) missing();
    const reason = string(body.reason, 1200, 'Maintenance reason', { required: true });
    db.prepare("UPDATE posts SET status = 'hidden', updated_at = ? WHERE id = ?").run(now(), post.id);
    audit(db, actor, 'community_hidden', 'community_post', post.id, {
      committee_id: committee.id, details: { language_code: post.language_code, reason }
    });
    return { ok: true };
  }, { json: true });
}

module.exports = { register };
