'use strict';
// jobs.js — Cloud Scheduler 调用的受保护 job API（公开公测 P0）
// POST /api/jobs/run   独立密钥验证（X-Job-Key 或 Authorization: Bearer），禁止匿名。
//   执行（全部幂等）：删号到期擦除、审核队列补偿、预算告警、导出过期清理、风控/账务留存到期清除。
// POST /api/jobs/:name 单 job 触发（jobName 白名单），供手工验证与分频调度。
// 幂等：每 job 用 kv 键防重入（cron.job.<name>:<YYYY-MM-DD>）+ 行级条件更新。

const crypto = require('crypto');
const { HttpError, sendJson, readJson } = require('../../http');
const queue = require('../../moderation/queue');
const { runDailyBudgetAlert } = require('../../budget-alert');
const { purgeRetentions } = require('../../privacy-service');
const { runErasureJob, erasurePaused } = require('../../privacy-erasure-jobs');
const { maybeRunDailyAlert, cstParts } = require('../../cron');

const JOB_NAMES = ['daily', 'erasures', 'moderation', 'budget-alert', 'export-cleanup', 'retention-purge'];

function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

// 独立密钥验证：cfg.jobs.key（部署必填 JOB_KEY env）；未配置 → 全部拒绝（禁止匿名）。
function checkJobKey(cfg, req) {
  const expected = (cfg.jobs && cfg.jobs.key) || null;
  if (!expected || String(expected).length < 16) throw new HttpError('FORBIDDEN', 'job key 未配置或过短');
  const header = String(req.headers['x-job-key'] || '');
  const bearer = String(req.headers['authorization'] || '');
  const token = bearer.startsWith('Bearer ') ? bearer.slice(7) : header;
  if (!token) throw new HttpError('UNAUTHORIZED', '缺少 job 凭据');
  const a = sha256(token);
  const b = sha256(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))) {
    throw new HttpError('FORBIDDEN', 'job 凭据无效');
  }
}

// P0-3 频率桶：每个 job 独立去重粒度（防同日不同批次被错误跳过）
//   daily    → YYYY-MM-DD（erasures/export-cleanup/retention-purge/budget-alert/daily）
//   halfhour → YYYY-MM-DD-HH-a|b（moderation：30 分钟级计划频率，一天内多批可执行）
const JOB_FREQ = {
  daily: 'daily', erasures: 'daily', 'export-cleanup': 'daily',
  'retention-purge': 'daily', 'budget-alert': 'daily', moderation: 'halfhour'
};

function kvGuard(db, name, nowIso) {
  const freq = JOB_FREQ[name] || 'daily';
  const d = new Date(nowIso);
  const bucket = freq === 'halfhour'
    ? `${nowIso.slice(0, 13)}-${d.getUTCMinutes() < 30 ? 'a' : 'b'}`
    : nowIso.slice(0, 10);
  const key = 'cron.job.' + name;
  const ran = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
  if (ran && ran.value === bucket) return false;
  db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) '
    + 'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, bucket, nowIso);
  return true;
}

async function runJob(db, cfg, name, nowIso, ctx) {
  const out = { name, ran: false, detail: {} };
  if (name === 'erasures') {
    if (erasurePaused(cfg)) { out.detail.paused = true; return out; }
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail = await runErasureJob(db, cfg, { fetchImpl: ctx.moderation?.fetchImpl });
    return out;
  }
  if (name === 'retention-purge') {
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail = purgeRetentions(db);
    return out;
  }
  if (name === 'export-cleanup') {
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail.expired = db.prepare("UPDATE user_exports SET status = 'expired', updated_at = ? WHERE status = 'ready' AND expires_at < ?")
      .run(nowIso, nowIso).changes;
    return out;
  }
  if (name === 'moderation') {
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail.batch = await queue.processTextBatch(ctx);
    return out;
  }
  if (name === 'budget-alert') {
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail = await runDailyBudgetAlert(ctx);
    return out;
  }
  if (name === 'daily') {
    if (!kvGuard(db, name, nowIso)) return out;
    out.ran = true;
    out.detail = {
      erasures: await runErasureJob(db, cfg, { fetchImpl: ctx.moderation?.fetchImpl }),
      retention: purgeRetentions(db),
      exports: db.prepare("UPDATE user_exports SET status = 'expired', updated_at = ? WHERE status = 'ready' AND expires_at < ?").run(nowIso, nowIso).changes,
      moderation: await queue.processTextBatch(ctx)
    };
    if (maybeRunDailyAlert(db, cstParts(Date.now()), nowIso)) {
      try { await runDailyBudgetAlert(ctx); } catch (e) { console.error('[job:daily:budget]', e); }
    }
    return out;
  }
  throw new HttpError('NOT_FOUND', '未知 job');
}

function register(router, ctx) {
  const db = ctx.db;
  const cfg = ctx.config;

  // P0-2：任一 job 失败 → 非 2xx + ok:false（Cloud Scheduler 据此标记失败并发告警）；
  // 每个 job 的结果保留在 jobs[] 便于排错。
  router.add('POST', '/api/jobs/run', async (req, res) => {
    checkJobKey(cfg, req);
    const nowIso = new Date().toISOString();
    const results = [];
    let failed = 0;
    for (const name of JOB_NAMES) {
      try { results.push(await runJob(db, cfg, name, nowIso, ctx)); }
      catch (err) {
        failed++;
        results.push({ name, ran: false, error: String((err && err.message) || err) });
      }
    }
    if (failed > 0) {
      sendJson(res, 500, { ok: false, failed, jobs: results });
      return;
    }
    sendJson(res, 200, { ok: true, failed: 0, jobs: results });
  });

  router.add('POST', '/api/jobs/:name', async (req, res) => {
    checkJobKey(cfg, req);
    const name = String(req.params.name || '');
    if (!JOB_NAMES.includes(name)) throw new HttpError('NOT_FOUND', '未知 job');
    const nowIso = new Date().toISOString();
    try {
      const result = await runJob(db, cfg, name, nowIso, ctx);
      sendJson(res, 200, { ok: true, job: result });
    } catch (err) {
      sendJson(res, 500, { ok: false, job: { name, ran: false, error: String((err && err.message) || err) } });
    }
  });
}

module.exports = { register, checkJobKey, runJob, kvGuard, JOB_NAMES };
