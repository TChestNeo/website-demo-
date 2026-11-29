'use strict';

// This containment build has no runtime switch that can resume final erasure.
function erasurePaused() { return true; }

function readTimestamp(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value || '')) return null;
  const valueMs = Date.parse(value);
  return Number.isFinite(valueMs) ? new Date(valueMs).toISOString() : null;
}

function erasureHoldStatus(db, now = Date.now()) {
  const asOf = new Date(now).toISOString();
  const summary = db.prepare(`WITH latest_open AS (
    SELECT d.seq, strftime('%Y-%m-%dT%H:%M:%fZ', d.restore_by) AS request_deadline,
      strftime('%Y-%m-%dT%H:%M:%fZ', u.delete_requested_at, '+30 days') AS account_deadline
    FROM account_deletions d LEFT JOIN users u ON u.id = d.user_id
    WHERE d.status IN ('pending','erasing','failed')
      AND d.seq = (SELECT MAX(seq) FROM account_deletions WHERE user_id = d.user_id)
  ), pending AS (
    SELECT CASE WHEN request_deadline IS NULL THEN NULL
      ELSE MAX(request_deadline, COALESCE(account_deadline, request_deadline)) END AS deadline
    FROM latest_open
    UNION ALL
    SELECT strftime('%Y-%m-%dT%H:%M:%fZ', u.delete_requested_at, '+30 days')
    FROM users u WHERE u.status = 'delete_pending'
      AND NOT EXISTS (SELECT 1 FROM account_deletions WHERE user_id = u.id)
  )
  SELECT COUNT(*) AS pendingCount,
    COUNT(CASE WHEN deadline <= ? THEN 1 END) AS dueCount,
    COUNT(CASE WHEN deadline IS NULL THEN 1 END) AS unverifiedDeadlineCount,
    MIN(CASE WHEN deadline <= ? THEN deadline END) AS oldestDueAt
  FROM pending`).get(asOf, asOf);
  const startedAt = readTimestamp(process.env.ACCOUNT_ERASURE_HOLD_STARTED_AT);
  const review = readTimestamp(process.env.ACCOUNT_ERASURE_HOLD_REVIEW_BY);
  return { ...summary, active: true, asOf, startedAt, reviewBy: startedAt && review > startedAt ? review : null };
}

module.exports = { erasurePaused, erasureHoldStatus };
