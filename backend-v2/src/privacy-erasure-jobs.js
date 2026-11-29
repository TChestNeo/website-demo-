'use strict';

const crypto = require('node:crypto');
const { classifyPolicy, eraseUser, RESTORE_WINDOW_MS } = require('./privacy-service');
const { stripeCall } = require('./stripe');
const { mediaReviewRequired, sharedContentReviewRequired } = require('./privacy-erasure-rows');

const MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60_000;
const BATCH_SIZE = 20;
const BASE_RETRY_MS = 15 * 60_000;

function iso(ms) { return new Date(ms).toISOString(); }
function paused(cfg) { return cfg?.accountErasurePaused === true || process.env.ACCOUNT_ERASURE_PAUSED === '1'; }

function dueUsers(db, now) {
  return db.prepare(`SELECT u.id FROM users u
    LEFT JOIN account_deletions d ON d.seq = (SELECT MAX(seq) FROM account_deletions WHERE user_id = u.id)
    LEFT JOIN account_erasure_jobs j ON j.deletion_seq = d.seq
    WHERE u.delete_requested_at <= ?
      AND (u.status = 'delete_pending' OR (u.status = 'deleted' AND d.status IN ('pending','erasing')))
      AND (d.seq IS NULL OR (d.restore_by <= ? AND d.status IN ('pending','erasing')))
      AND (j.state IS NULL OR (j.state = 'retry_pending' AND j.next_attempt_at <= ?)
                         OR (j.state = 'processing' AND j.lease_until <= ?))
    ORDER BY u.delete_requested_at, u.seq LIMIT ?`).all(iso(now - RESTORE_WINDOW_MS), iso(now), iso(now), iso(now), BATCH_SIZE);
}

function stripePlan(db, user) {
  const ids = db.prepare(`SELECT stripe_subscription_id AS id FROM subscriptions WHERE user_id = ? AND status <> 'canceled'
    UNION SELECT stripe_subscription_id FROM payments p WHERE p.user_id = ?
      AND p.stripe_subscription_id IS NOT NULL AND p.stripe_subscription_id <> ''
      AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.stripe_subscription_id = p.stripe_subscription_id)
    ORDER BY id`).all(user.id, user.id).map(row => row.id).filter(Boolean);
  const customer = /^[a-z]+_[A-Za-z0-9]+$/.test(user.stripe_customer_id || '') && user.stripe_customer_id.startsWith('cus_')
    ? user.stripe_customer_id : null;
  const sharedCustomer = customer && db.prepare('SELECT 1 FROM users WHERE id <> ? AND stripe_customer_id = ? LIMIT 1').get(user.id, customer);
  const sharedSubscription = db.prepare(`SELECT 1 FROM payments WHERE stripe_subscription_id = ? AND user_id <> ?
    UNION ALL SELECT 1 FROM subscriptions WHERE stripe_subscription_id = ? AND user_id <> ? LIMIT 1`);
  if (ids.some(id => !/^sub_[A-Za-z0-9]+$/.test(id) || sharedSubscription.get(id, user.id, id, user.id))) {
    return { ids, conflict: true };
  }
  return { ids, customer: sharedCustomer ? null : customer, conflict: false,
    checkpoint: crypto.createHash('sha256').update(JSON.stringify([ids, customer, !!sharedCustomer])).digest('hex') };
}

function failCode(code) {
  const failure = new Error(code);
  failure.erasureCode = code;
  return failure;
}

function checkOpenRefunds(db, user) {
  const openRefund = db.prepare(`SELECT 1 FROM refunds r JOIN payments p ON p.id = r.payment_id
    WHERE p.user_id = ? AND r.status IN ('requested','under_review','approved','processing') LIMIT 1`).get(user.id);
  if (openRefund) throw failCode('financial_refund_open');
}

function preflight(db, user) {
  checkOpenRefunds(db, user);
  if (mediaReviewRequired(db, user)) throw failCode('media_inventory_required');
  if (sharedContentReviewRequired(db, user)) throw failCode('shared_content_required');
  const dueInvoice = db.prepare(`SELECT 1 FROM stripe_pending_invoices i WHERE i.consumed = 0 AND i.amount_micro > 0
    AND ((i.subscription_id IS NOT NULL AND (EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = @id AND s.stripe_subscription_id = i.subscription_id)
      OR EXISTS (SELECT 1 FROM payments owner WHERE owner.user_id = @id AND owner.stripe_subscription_id = i.subscription_id)))
      OR (NULLIF(TRIM(i.customer_id), '') IS NOT NULL AND i.customer_id = @customer))
    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id = @id AND p.stripe_invoice_id = i.invoice_id
      AND p.status IN ('paid','refunded','partial_refunded')) LIMIT 1`).get({ id: user.id, customer: user.stripe_customer_id });
  if (dueInvoice) throw failCode('unreconciled_invoice');
}

function claim(db, userId, now, allowStripe) {
  return db.transaction(() => {
    const timestamp = iso(now);
    const user = db.prepare(`SELECT * FROM users WHERE id = ? AND status IN ('delete_pending','deleted')
      AND delete_requested_at <= ?`).get(userId, iso(now - RESTORE_WINDOW_MS));
    if (!user) return null;
    const plan = stripePlan(db, user);
    if (!allowStripe && plan.ids.length) return null;
    let deletion = db.prepare('SELECT * FROM account_deletions WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(user.id);
    if (!deletion && user.status === 'delete_pending') {
      const next = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM account_deletions').get().n;
      db.prepare(`INSERT INTO account_deletions (id,user_id,requested_at,restore_by,policy,policy_reason,status,created_at,updated_at)
        VALUES (?,?,?,?,?,'backfilled','pending',?,?)`).run('DEL-' + String(next).padStart(6, '0'), user.id,
        user.delete_requested_at, iso(Date.parse(user.delete_requested_at) + RESTORE_WINDOW_MS), classifyPolicy(db, user.id), timestamp, timestamp);
      deletion = db.prepare('SELECT * FROM account_deletions WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(user.id);
    }
    if (!deletion || !['pending', 'erasing'].includes(deletion.status) || deletion.restore_by > timestamp) return null;
    const job = db.prepare('SELECT * FROM account_erasure_jobs WHERE deletion_seq = ?').get(deletion.seq);
    if (job && !(job.state === 'processing' && job.lease_until <= timestamp) &&
        !(job.state === 'retry_pending' && job.next_attempt_at <= timestamp)) return null;
    if (job && job.attempts >= MAX_ATTEMPTS) {
      db.prepare(`UPDATE account_erasure_jobs SET state = 'manual_review', next_attempt_at = NULL, lease_token = NULL,
        lease_until = NULL, last_error_code = COALESCE(last_error_code, 'lease_expired'), updated_at = ? WHERE deletion_seq = ?`)
        .run(timestamp, deletion.seq);
      db.prepare("UPDATE account_deletions SET status = 'failed', updated_at = ? WHERE seq = ?").run(timestamp, deletion.seq);
      return { manual: true };
    }
    const token = crypto.randomUUID();
    const attempts = (job?.attempts || 0) + 1;
    const checkpoint = plan.checkpoint && job?.stripe_checkpoint === plan.checkpoint ? job.stripe_checkpoint : null;
    const stage = plan.ids.length && !checkpoint ? 'stripe' : 'local';
    db.prepare(`INSERT INTO account_erasure_jobs (deletion_seq,state,stage,attempts,lease_token,lease_until,stripe_checkpoint,updated_at)
      VALUES (?,'processing',?,?,?,?,?,?) ON CONFLICT(deletion_seq) DO UPDATE SET state='processing', stage=excluded.stage,
      attempts=excluded.attempts, lease_token=excluded.lease_token, lease_until=excluded.lease_until,
      stripe_checkpoint=excluded.stripe_checkpoint, next_attempt_at=NULL, updated_at=excluded.updated_at`)
      .run(deletion.seq, stage, attempts, token, iso(now + LEASE_MS), checkpoint, timestamp);
    db.prepare("UPDATE account_deletions SET status = 'erasing', updated_at = ? WHERE seq = ?").run(timestamp, deletion.seq);
    return { user, deletion, plan, token, attempts, stage };
  }).immediate();
}

function finish(db, cfg, claim, now, checkMedia = true) {
  return db.transaction(() => {
    const { deletion, token } = claim;
    const timestamp = iso(now);
    const job = db.prepare(`SELECT stage,stripe_checkpoint FROM account_erasure_jobs
      WHERE deletion_seq = ? AND state = 'processing' AND lease_token = ?`).get(deletion.seq, token);
    if (!job) return false;
    const user = db.prepare("SELECT * FROM users WHERE id = ? AND status IN ('delete_pending','deleted')").get(claim.user.id);
    if (!user) throw failCode('account_state_changed');
    if (checkMedia) preflight(db, user);
    else checkOpenRefunds(db, user);
    const available = stripePlan(db, user);
    if (available.ids.length && (available.conflict || job.stripe_checkpoint !== available.checkpoint)) {
      throw failCode(available.conflict ? 'ambiguous_stripe_owner' : 'stripe_plan_changed');
    }
    const result = eraseUser(db, cfg, user, { deletion, now });
    db.prepare("UPDATE account_deletions SET status = 'erased', policy = ?, completed_at = ?, updated_at = ? WHERE seq = ?")
      .run(result.policy, timestamp, timestamp, deletion.seq);
    db.prepare(`UPDATE account_erasure_jobs SET state = 'completed', stage = 'completed', lease_token = NULL,
      lease_until = NULL, stripe_checkpoint = NULL, last_error_code = NULL, updated_at = ? WHERE deletion_seq = ?`)
      .run(timestamp, deletion.seq);
    return true;
  }).immediate();
}

function recordFailure(db, claim, error, now) {
  const code = error.erasureCode || 'local_transaction_failed';
  const reviewCodes = ['ambiguous_stripe_owner', 'account_state_changed', 'media_inventory_required', 'shared_content_required', 'unreconciled_invoice'];
  const manual = claim.attempts >= MAX_ATTEMPTS || reviewCodes.includes(code);
  const delay = claim.attempts < 2 ? 0 : BASE_RETRY_MS * 2 ** (claim.attempts - 2);
  return db.transaction(() => {
    const written = db.prepare(`UPDATE account_erasure_jobs SET state = ?, next_attempt_at = ?, last_error_code = ?,
      lease_token = NULL, lease_until = NULL, updated_at = ? WHERE deletion_seq = ? AND lease_token = ?`)
      .run(manual ? 'manual_review' : 'retry_pending', manual ? null : iso(now + delay), code, iso(now), claim.deletion.seq, claim.token);
    if (!written.changes) return false;
    db.prepare('UPDATE account_deletions SET status = ?, updated_at = ? WHERE seq = ? AND status = ?')
      .run(manual ? 'failed' : 'pending', iso(now), claim.deletion.seq, 'erasing');
    return manual;
  }).immediate();
}

async function confirmStripe(db, cfg, claim, fetchImpl, now) {
  const { plan, user, deletion, token } = claim;
  if (plan.conflict) throw failCode('ambiguous_stripe_owner');
  if (!cfg.stripe?.secretKey) throw failCode('stripe_not_configured');
  const signal = AbortSignal.timeout(35_000);
  const boundedFetch = (url, init) => fetchImpl(url, { ...init, signal });
  for (const subscription of plan.ids) {
    const path = '/subscriptions/' + encodeURIComponent(subscription);
    try {
      const current = await stripeCall(boundedFetch, cfg, 'GET', path, null, { quiet: true });
      const declaredUser = current.metadata?.user_id;
      const ownerVerified = (declaredUser === user.id || (!!plan.customer && current.customer === plan.customer)) &&
        (!declaredUser || declaredUser === user.id) && (!plan.customer || current.customer === plan.customer);
      if (current.id !== subscription || !ownerVerified) throw failCode('ambiguous_stripe_owner');
      if (['canceled', 'incomplete_expired'].includes(current.status)) continue;
      const result = await stripeCall(boundedFetch, cfg, 'DELETE', path, { invoice_now: false, prorate: false }, { quiet: true });
      if (result.id !== subscription || result.status !== 'canceled' || result.customer !== current.customer) {
        throw failCode('stripe_confirmation_missing');
      }
    } catch (error) {
      throw error.erasureCode ? error : failCode('stripe_unavailable');
    }
  }
  const updated = db.prepare(`UPDATE account_erasure_jobs SET stage = 'local', stripe_checkpoint = ?, updated_at = ?
    WHERE deletion_seq = ? AND lease_token = ?`).run(plan.checkpoint, iso(now), deletion.seq, token);
  if (!updated.changes) throw failCode('account_state_changed');
}

function runErasures(db, cfg, { now = Date.now(), continueOnError = false } = {}) {
  if (paused(cfg)) return { erased: 0, skipped: 0, paused: true };
  const candidates = dueUsers(db, now);
  let erased = 0;
  for (const row of candidates) {
    const claimed = claim(db, row.id, now, false);
    if (!claimed || claimed.manual) continue;
    try {
      if (finish(db, cfg, claimed, now, !!cfg?.uploadDir)) erased++;
    } catch (error) {
      recordFailure(db, claimed, error, now);
      if (!continueOnError) throw error;
    }
  }
  return { erased, skipped: candidates.length - erased };
}

async function runErasureJob(db, cfg, { now, fetchImpl = globalThis.fetch } = {}) {
  const outcome = { erased: 0, skipped: 0, retryPending: 0, manualReview: 0 };
  if (paused(cfg)) return { ...outcome, paused: true };
  const clock = () => now ?? Date.now();
  for (const row of dueUsers(db, clock())) {
    if (paused(cfg)) break;
    const claimed = claim(db, row.id, clock(), true);
    if (!claimed) { outcome.skipped++; continue; }
    if (claimed.manual) { outcome.manualReview++; continue; }
    try {
      preflight(db, claimed.user);
      if (claimed.stage === 'stripe') await confirmStripe(db, cfg, claimed, fetchImpl, clock());
      if (finish(db, cfg, claimed, clock())) outcome.erased++;
      else outcome.skipped++;
    } catch (error) {
      if (recordFailure(db, claimed, error, clock())) outcome.manualReview++;
      else outcome.retryPending++;
    }
  }
  return outcome;
}

function retryErasure(db, sequence, now = Date.now()) {
  return db.transaction(() => {
    const row = db.prepare(`SELECT d.seq FROM account_deletions d JOIN account_erasure_jobs j ON j.deletion_seq = d.seq
      JOIN users u ON u.id = d.user_id WHERE d.seq = ? AND j.state = 'manual_review'
      AND (j.last_error_code IS NULL OR j.last_error_code <> 'legacy_partial_state')
      AND u.status IN ('delete_pending','deleted') AND d.seq = (SELECT MAX(seq) FROM account_deletions WHERE user_id = u.id)`).get(sequence);
    if (!row) return false;
    db.prepare(`UPDATE account_erasure_jobs SET state = 'retry_pending', attempts = 0, next_attempt_at = ?, updated_at = ?
      WHERE deletion_seq = ?`).run(iso(now), iso(now), sequence);
    db.prepare("UPDATE account_deletions SET status = 'pending', updated_at = ? WHERE seq = ?").run(iso(now), sequence);
    return true;
  }).immediate();
}

module.exports = { runErasures, runErasureJob, retryErasure, erasurePaused: paused };
