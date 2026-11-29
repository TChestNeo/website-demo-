'use strict';
// 公网分析事件（加法端点，站点不调也安全）：POST /api/analytics/pageview → page_views（PGV-）。
// D10：country 由 GEOIP_URL 模板（如 https://ipinfo.io/{ip}/json）可选解析——2s 超时、失败跳过（IP 只作信号）。
// 轻限流（防刷流水表）；按服务端会话区分未登录的公网浏览。

const { sendJson, HttpError, readJson } = require('../../http');
const { insertWithId, pad6 } = require('../../ids');
const { ipOf } = require('../../middleware/ratelimit');
const { tryAuthenticate } = require('../../middleware/auth');
const { STAGES } = require('../../analytics/creation-flow');
const flowStages = new Set(STAGES);

async function geoCountry(fetchImpl, urlTemplate, ip) {
  if (!urlTemplate) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    const res = await fetchImpl(urlTemplate.replace('{ip}', ip), { signal: ctrl.signal });
    if (!res.ok) return null;
    const j = await res.json();
    return String(j.country || j.country_name || '').slice(0, 64) || null;
  } catch {
    return null; // GEO 失败跳过（D10 可选）
  } finally {
    clearTimeout(timer);
  }
}

function register(router, ctx) {
  const cfg = ctx.config;
  let nextFlowCleanup = 0;

  router.add('POST', '/api/analytics/creation-flow', async (req, res) => {
    if (!ctx.limiter('creation-flow:ip:' + ipOf(req), 30, 60000)) throw new HttpError('RATE_LIMITED', 'Too many requests');
    const body = await readJson(req, 2048);
    if (!body || typeof body.flowId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(body.flowId)
      || !Array.isArray(body.events) || body.events.length < 1 || body.events.length > STAGES.length
      || !body.events.every(event => flowStages.has(event))) {
      throw new HttpError('VALIDATION', 'Invalid creation stages');
    }
    const viewer = tryAuthenticate(ctx.db, req, ctx);
    if (viewer?.analytics_opt_out) return sendJson(res, 200, { ok: true, dropped: true });
    const now = Date.now();
    const at = new Date(now).toISOString();
    const put = ctx.db.prepare('INSERT OR IGNORE INTO creation_flow_events (flow_id,event,seen_at) VALUES (?,?,?)');
    ctx.db.transaction(() => { for (const event of new Set(body.events)) put.run(body.flowId, event, at); })();
    if (now >= nextFlowCleanup) {
      const cutoff = new Date(now - 90 * 86400000).toISOString();
      const expired = ctx.db.prepare('DELETE FROM creation_flow_events WHERE rowid IN (SELECT rowid FROM creation_flow_events WHERE seen_at < ? LIMIT 2500)').run(cutoff);
      nextFlowCleanup = now + (expired.changes === 2500 ? 60 * 1000 : 24 * 60 * 60 * 1000);
    }
    sendJson(res, 200, { ok: true });
  });


  router.add('POST', '/api/analytics/pageview', async (req, res) => {
    const w = (cfg.rateLimits || {}).pageview || { max: 60, windowMs: 60000 };
    if (!ctx.limiter('pv:ip:' + ipOf(req), w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '请求过于频繁');
    const body = await readJson(req, 4096);
    const path = String(body.path || '/').slice(0, 256);
    if (!path.startsWith('/')) throw new HttpError('VALIDATION', 'path 非法');
    // v0.2.59.62 分析开关：登录用户 analytics_opt_out=1 → 服务端丢弃（不写表，仍回 ok）
    const viewer = tryAuthenticate(ctx.db, req, ctx);
    if (viewer && viewer.analytics_opt_out) {
      sendJson(res, 200, { ok: true, dropped: true });
      return;
    }
    const host = (req.headers['x-mn-request-host'] || req.headers.host || '').split(':')[0].toLowerCase();
    const isAdminPage = host === 'admin.mnationworld.com' || /^\/admin(?:\/|$)/.test(path);
    const country = await geoCountry(ctx.moderation.fetchImpl, cfg.geoIpUrl, ipOf(req));
    const { id } = insertWithId(ctx.db, 'page_views',
      ['client_id', 'path', 'referer', 'country', 'language', 'device', 'browser', 'os', 'created_at', 'anonymous_public'],
      [String(body.clientId || '').slice(0, 64) || null, path,
        String(body.referer || '').slice(0, 512) || null, country,
        String(body.language || '').slice(0, 16) || null, String(body.device || '').slice(0, 32) || null,
        String(body.browser || '').slice(0, 32) || null, String(body.os || '').slice(0, 32) || null,
        new Date().toISOString(), viewer || isAdminPage ? 0 : 1],
      (s) => 'PGV-' + pad6(s));
    sendJson(res, 200, { ok: true, id });
  });
}

module.exports = { register };
