'use strict';
// privacy-service.js — 公开公测 P0：数据删除/匿名化执行器 + 数据导出构建
// 政策矩阵（产品方最终确定）：
//   none      无违规、无付款 → 删除账户与全部内容（彻底清除）
//   billing   无违规、有付款 → 删账户与内容；去身份化最小账务凭证保留 7 年（billing_ledger_min）
//   risk      有普通违规 → 删账户与内容；最小风控档案保留 2 年（risk_records）
//   risk7     欺诈/拒付/严重安全事件 → 删账户与内容；最小风控档案保留 7 年
// 任何路径都不保留：帖子正文、私信正文、图片、草稿、头像、邮箱、昵称、密码、会话、完整 IP/设备。
// 风控记录只含不可逆标识 + 事件类型 + 处理结果 + 时间 + 申诉/拒付状态。

const crypto = require('crypto');
const { createDraftStorage } = require('./fc-draft-storage');

const RETENTION_RISK_MS = 2 * 365 * 24 * 3600 * 1000;
const RETENTION_RISK7_MS = 7 * 365 * 24 * 3600 * 1000;
const RETENTION_BILLING_MS = 7 * 365 * 24 * 3600 * 1000;
const RESTORE_WINDOW_MS = 30 * 24 * 3600 * 1000;

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

// 不可逆账号标识：sha256(user_id + PRIVACY_SALT)。P1-1：无固定盐回退——盐缺失即抛错
// （生产启动在 server.js 强制校验 PRIVACY_SALT，避免删除匿名化悄悄降级为可逆口径）。
function userHash(userId, cfg) {
  const salt = cfg && cfg.privacySalt;
  if (!salt || String(salt).length < 16) {
    throw new Error('PRIVACY_SALT 未配置或过短（需 ≥16 字符）：删除匿名化拒绝执行');
  }
  return sha256(String(userId) + '::' + salt);
}

// 到期时按事实重判政策（与请求时快照取更严）
function classifyPolicy(db, userId) {
  const hasPaid = !!db.prepare("SELECT 1 FROM payments WHERE user_id = ? AND status IN ('paid','refunded','partial_refunded') LIMIT 1").get(userId);
  const decision = db.prepare('SELECT action FROM moderation_decisions WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(userId);
  const userRow = db.prepare('SELECT status FROM users WHERE id = ?').get(userId);
  const hasFraud = (decision && decision.action === 'ban') || (userRow && userRow.status === 'banned');
  const hasViolation = !!decision;
  if (hasFraud) return 'risk7';
  if (hasViolation) return 'risk';
  if (hasPaid) return 'billing';
  return 'none';
}

// 事务式擦除单用户。返回 { policy, steps }。幂等：调用方以 account_deletions.status 先行认领。
function eraseUser(db, cfg, user) {
  const nowIso = new Date().toISOString();
  const policy = classifyPolicy(db, user.id);
  const hash = userHash(user.id, cfg);
  const steps = [];
  const log = (step, detail) => {
    db.prepare('INSERT INTO erasure_audit (id, user_hash, policy, started_at, step, result, detail, operator, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('ERA-' + String(db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM erasure_audit').get().n).padStart(6, '0'),
        hash, policy, nowIso, step, 'ok', detail || null, 'cron', nowIso);
    steps.push(step);
  };

  // 1) 风控/账务保留行（先写，避免擦除后无法追溯）
  if (policy === 'risk' || policy === 'risk7') {
    const retainsMs = policy === 'risk7' ? RETENTION_RISK7_MS : RETENTION_RISK_MS;
    const decisions = db.prepare('SELECT * FROM moderation_decisions WHERE user_id = ? ORDER BY seq ASC LIMIT 5').all(user.id);
    let inserted = 0;
    for (const d of decisions) {
      db.prepare(`INSERT INTO risk_records (id, user_hash, event_type, outcome, occurred_at, appeal_status, chargeback_status, retains_until, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run('RSK-' + String(db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM risk_records').get().n).padStart(6, '0'),
          hash, d.action === 'ban' ? 'security_incident' : 'violation',
          String(d.action || 'violation'), d.created_at || nowIso,
          null, null, new Date(Date.now() + retainsMs).toISOString(), nowIso);
      inserted++;
    }
    // 严重事件（banned/欺诈/拒付）单独一行
    const severe = policy === 'risk7';
    if (severe) {
      db.prepare(`INSERT INTO risk_records (id, user_hash, event_type, outcome, occurred_at, appeal_status, chargeback_status, retains_until, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run('RSK-' + String(db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM risk_records').get().n).padStart(6, '0'),
          hash, 'security_incident', 'account_erasure_severe', nowIso, null, null,
          new Date(Date.now() + retainsMs).toISOString(), nowIso);
      inserted++;
    }
    log('risk_retained', 'rows=' + inserted + ';retains_until=' + new Date(Date.now() + retainsMs).toISOString());
  }
  if (policy === 'billing' || policy === 'risk' || policy === 'risk7') {
    const payRows = db.prepare("SELECT * FROM payments WHERE user_id = ? AND status IN ('paid','refunded','partial_refunded') ORDER BY seq ASC").all(user.id);
    let kept = 0;
    for (const p of payRows) {
      const blmId = 'BLM-' + String(db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM billing_ledger_min').get().n).padStart(6, '0');
      const taxMeta = p.tax_meta && String(p.tax_meta).indexOf('@') < 0 && String(p.tax_meta).indexOf('http') < 0 ? String(p.tax_meta) : null;
      db.prepare(`INSERT INTO billing_ledger_min (id, txn_id, amount_micro, currency, occurred_at, plan_key, months, refund_status, dispute_status, tax_meta, retains_until, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(blmId, p.id, p.amount_micro || 0, p.currency || 'myr', p.created_at || nowIso,
          p.tier_key || null, p.months || null,
          p.status === 'refunded' ? 'refunded' : (p.status === 'partial_refunded' ? 'partial_refunded' : 'none'),
          'none', taxMeta, new Date(Date.now() + RETENTION_BILLING_MS).toISOString(), nowIso);
      kept++;
    }
    log('billing_retained', 'rows=' + kept);
  }

  // 2) 内容表擦除：凡带 user_id 列的表按行删；作者内容（author/owner 列）同删
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  const colCache = {};
  const colsOf = (table) => {
    if (colCache[table]) return colCache[table];
    colCache[table] = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    return colCache[table];
  };
  let deletedRows = 0;
  for (const table of tables) {
    const cols = colsOf(table);
    const idCols = cols.filter(c => ['user_id', 'author_id', 'owner_id', 'sender_id', 'recipient_id', 'reporter_id', 'from_id', 'to_id'].includes(c));
    if (!idCols.length) continue;
    for (const col of idCols) {
      const n = db.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).run(user.id).changes;
      if (n > 0) deletedRows += n;
    }
  }
  // 订阅账本 + 待关联发票（customer 关联，避免续费关联复活）
  db.prepare('DELETE FROM subscriptions WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM stripe_pending_invoices WHERE subscription_id IN (SELECT stripe_subscription_id FROM subscriptions) ').run();
  db.prepare("DELETE FROM stripe_pending_invoices WHERE customer_id = ?").run((user.stripe_customer_id || ''));
  // 支付行（身份关联部分必须移除；摘要已入 billing_ledger_min）
  db.prepare('DELETE FROM refunds WHERE payment_id IN (SELECT id FROM payments WHERE user_id = ?)').run(user.id);
  db.prepare('DELETE FROM payments WHERE user_id = ?').run(user.id);
  // 会话/验证码/偏好随用户行删除
  db.prepare("DELETE FROM conversation_members WHERE actor_type = 'user' AND actor_id = ?").run(user.id);
  db.prepare('DELETE FROM user_exports WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  log('content_erased', 'rows=' + deletedRows);

  // 3) 台账/审计落库
  db.prepare("UPDATE account_deletions SET status = 'erased', completed_at = ?, updated_at = ? WHERE user_id = ? AND status IN ('erasing','pending')")
    .run(nowIso, nowIso, user.id);
  db.prepare("UPDATE erasure_audit SET completed_at = ? WHERE user_hash = ? AND completed_at IS NULL").run(nowIso, hash);
  return { policy, steps };
}

// 到期清理：风控档案（2/7 年）+ 账务凭证（7 年）幂等清除
function purgeRetentions(db) {
  const nowIso = new Date().toISOString();
  const r1 = db.prepare('DELETE FROM risk_records WHERE retains_until < ?').run(nowIso).changes;
  const r2 = db.prepare('DELETE FROM billing_ledger_min WHERE retains_until < ?').run(nowIso).changes;
  return { risk: r1, billing: r2 };
}

// 删除执行入口：领取到期账户 → 擦除。返回 { erased, skipped }（幂等、可重复调用）
function runErasures(db, cfg, opts) {
  const nowIso = new Date().toISOString();
  const cutoff = new Date(Date.now() - RESTORE_WINDOW_MS).toISOString();
  const due = db.prepare("SELECT * FROM users WHERE status = 'delete_pending' AND delete_requested_at IS NOT NULL AND delete_requested_at < ? LIMIT 20")
    .all(cutoff);
  let erased = 0;
  for (const user of due) {
    // 认领（防并发/重复执行）
    const claimed = db.prepare("UPDATE account_deletions SET status = 'erasing', updated_at = ? WHERE user_id = ? AND status = 'pending'")
      .run(nowIso, user.id).changes;
    if (!claimed && !db.prepare("SELECT 1 FROM account_deletions WHERE user_id = ?").get(user.id)) {
      // 旧流程删除请求无台账行：补建并认领（政策按当前事实重判）
      db.prepare(`INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'erasing', ?, ?)`)
        .run('DEL-' + String(db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM account_deletions').get().n).padStart(6, '0'),
          user.id, user.delete_requested_at, new Date(new Date(user.delete_requested_at).getTime() + RESTORE_WINDOW_MS).toISOString(),
          classifyPolicy(db, user.id), 'backfilled', nowIso, nowIso);
    }
    try {
      eraseUser(db, cfg, user);
      erased++;
    } catch (err) {
      db.prepare("UPDATE account_deletions SET status = 'failed', updated_at = ? WHERE user_id = ?").run(nowIso, user.id);
      db.prepare("UPDATE users SET status = 'active', updated_at = ? WHERE id = ? AND status = 'delete_pending'").run(nowIso, user.id);
      console.error('[privacy:erase]', user.id, err);
      throw err; // job 层捕获并告警
    }
  }
  return { erased, skipped: due.length - erased };
}

// ── 数据导出构建 ──
// 只导本人数据：资料、偏好、世界、文章、帖子、评论、草稿、私信（本人参与）、通知、
// 订阅与去敏支付摘要。严禁：其他用户私信、后台审计、密码哈希、会话、完整支付凭证、API 密钥。
function buildExportPayload(db, userId) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  // 通用按归属列取行（排序列按表探测：seq → created_at → updated_at）
  const own = (table, col, limit = 10000) => {
    let rows = [];
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
      const order = cols.includes('seq') ? 'seq' : (cols.includes('created_at') ? 'created_at' : 'updated_at');
      rows = db.prepare(`SELECT * FROM ${table} WHERE ${col} = ? ORDER BY ${order} DESC LIMIT ?`).all(userId, limit);
    } catch (e) {
      try { rows = db.prepare(`SELECT * FROM ${table} WHERE ${col} = ? LIMIT ?`).all(userId, limit); } catch (e2) { rows = []; }
    }
    return rows;
  };
  const payments = db.prepare("SELECT id, tier_key, amount_micro, currency, months, status, created_at FROM payments WHERE user_id = ? ORDER BY seq DESC LIMIT 200").all(userId);
  const subscriptions = db.prepare('SELECT plan_key, tier_key, status, amount_micro, currency, current_period_start, current_period_end, created_at, updated_at FROM subscriptions WHERE user_id = ?').all(userId);
  const convIds = db.prepare("SELECT conversation_id FROM conversation_members WHERE actor_type = 'user' AND actor_id = ?").all(userId).map(r => r.conversation_id);
  // P0-1：只导出本人发送的消息（严禁导出其他参与者的私信正文；默认方案=只含本人消息）
  let messages = [];
  if (convIds.length) {
    messages = db.prepare(`SELECT * FROM messages WHERE conversation_id IN (${convIds.map(() => '?').join(',')})
      AND sender_type = 'user' AND sender_id = ?
      ORDER BY seq ASC LIMIT 20000`).all(...convIds, userId);
  }
  return {
    exportedAt: new Date().toISOString(),
    account: {
      id: u.id, displayName: u.display_name, email: u.email, username: u.username || null,
      bio: u.bio || null, country: u.country || null, language: u.language || null,
      dob: u.dob || null, gender: u.gender || null, tier: u.tier || null,
      createdAt: u.created_at, updatedAt: u.updated_at,
      preferences: u.preferences || null,
      profilePublic: !!u.profile_public, presencePublic: !!u.presence_public,
      countryPublic: !!u.country_public, analyticsOptOut: !!u.analytics_opt_out
    },
    worlds: own('worlds', 'owner_id', 200),
    articles: own('articles', 'author_id', 200),
    posts: own('posts', 'author_id', 500),
    comments: own('comments', 'author_id', 1000),
    articleComments: own('article_comments', 'author_id', 1000),
    drafts: own('fluidcanvas_drafts', 'user_id', 20).map(({ storage_v, ...row }) => storage_v === 1
      ? { ...row, data: JSON.stringify(createDraftStorage(db).read({ ...row, storage_v })) }
      : row),
    messages,
    notifications: own('notifications', 'user_id', 500),
    tickets: db.prepare('SELECT id, category, subject, status, created_at, updated_at FROM tickets WHERE user_id = ? ORDER BY seq DESC LIMIT 200').all(userId),
    payments: { note: '去敏支付摘要（不含完整支付凭证）', rows: payments },
    subscriptions
  };
}

module.exports = { userHash, classifyPolicy, eraseUser, purgeRetentions, runErasures, buildExportPayload, RESTORE_WINDOW_MS, sha256 };
