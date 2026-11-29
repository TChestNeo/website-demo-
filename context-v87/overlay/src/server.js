'use strict';
// 入口：node:http 服务器 + 路由装配 + /api/health。
// 依赖注入 createServer(deps)：deps = { db, router, config }（测试注入临时 SQLite）。
// W0 注册：health + 公网 auth + staff auth；W1 注册 routes/public/* 全部 + moderation 共享件 + cron。
// W2+ 按波追加 routes/staff/*。

const http = require('node:http');
const config = require('./config');
const { openDb } = require('./db');
const Router = require('./router');
const { sendJson, sendError } = require('./http');
const { createRateLimiter } = require('./middleware/ratelimit');
const { createMailer } = require('./email');
const { createOutbox } = require('./support-outbox');
const { createResolver: createGeoResolver } = require('./geoip');
const { maintenanceGuard } = require('./middleware/maintenance');
const { createOnlineCapacity } = require('./middleware/online-capacity');
const { isolateRequestUser } = require('./middleware/request-user');
const { createProviderBalance } = require('./ai/provider-balance');
const { register: registerGuestSupport } = require('./routes/public/guest-ai-support');
const { register: registerAuth } = require('./routes/public/auth');
const { register: registerSocialAuth } = require('./routes/public/social-auth');
const { register: registerStaffAuth } = require('./routes/staff/auth');
const { register: registerSocial } = require('./routes/public/social');
const { register: registerVideo } = require('./routes/public/video');
const { register: registerMessages } = require('./routes/public/messages');
const { register: registerFriendRequests } = require('./routes/public/friend-requests');
const { register: registerNotifications } = require('./routes/public/notifications');
const { register: registerAnnouncements } = require('./routes/public/announcements');
const { register: registerStaffAnnouncements } = require('./routes/staff/announcements');
const { register: registerTickets } = require('./routes/public/tickets');
const { register: registerSubscriptions } = require('./routes/public/subscriptions');
const { register: registerStudentVerify } = require('./routes/public/student-verify');
const { register: registerStudentVerification } = require('./routes/public/student-verification');
const { register: registerStaffStudentVerifications } = require('./routes/staff/student-verifications');
const { register: registerBadge } = require('./routes/public/badge');
const { register: registerDrafts } = require('./routes/public/drafts');
const { register: registerArticles } = require('./routes/public/articles');
const { register: registerImageAssets, mediaRoot } = require('./routes/public/image-assets');
const { startStorageMaintenance } = require('./fc-storage-maintenance');
const { register: registerReports } = require('./routes/public/reports');
const { register: registerChat } = require('./routes/public/chat');
const { register: registerTags } = require('./routes/public/tags');
const { register: registerAnalyticsEvents } = require('./routes/public/analytics-events');
const { register: registerActivityStats } = require('./routes/public/activity-stats');
const { register: registerFcOverview } = require('./routes/public/fc-overview');
const { register: registerFcEdges } = require('./routes/public/fc-edges');
const { register: registerEdgeGen } = require('./routes/public/fc-edgegen');
const { register: registerFcFont } = require('./routes/public/fc-font');
const { register: registerEdgeGenTest } = require('./routes/public/fc-edgegen-test');
const { register: registerFcCompose } = require('./routes/public/fc-compose');
const { register: registerTeams } = require('./routes/public/teams');
const { register: registerRewards } = require('./routes/public/rewards');
const { register: registerPlugins } = require('./routes/public/plugins');
const { register: registerStaffDashboard } = require('./routes/staff/dashboard');
const { register: registerStaffAnalytics } = require('./routes/staff/analytics');
const { register: registerStaffUsers } = require('./routes/staff/users');
const { register: registerStaffSecurity } = require('./routes/staff/security');
const { register: registerStaffSubscriptions } = require('./routes/staff/subscriptions');
const { register: registerStaffTickets } = require('./routes/staff/tickets');
const { register: registerSupportInbox } = require('./routes/staff/support-inbox');
const { register: registerStaffSupportFeedback } = require('./routes/staff/support-feedback');
const { register: registerCommitteeFeedback } = require('./routes/public/committee-feedback');
const { register: registerStaffCommitteeFeedback } = require('./routes/staff/committee-feedback');
const { register: registerExtensions } = require('./routes/public/extensions');
const { register: registerStaffExtensions } = require('./routes/staff/extensions');
const { register: registerPrivacy } = require('./routes/public/privacy');
const { register: registerJobs } = require('./routes/public/jobs');
const { register: registerStaffModeration } = require('./routes/staff/moderation');
const { register: registerStaffDirectory } = require('./routes/staff/directory');
const { register: registerStaffAudit } = require('./routes/staff/audit-logs');
const { register: registerStaffPlatform } = require('./routes/staff/platform');
const { register: registerStaffKb } = require('./routes/staff/kb');
const { register: registerStaffFinanceTeams } = require('./routes/staff/finance-teams');
const { register: registerFinanceCenter } = require('./routes/staff/finance-center');
const { createFinancePipeline } = require('./finance/pipeline');
const { createBudget } = require('./moderation/budget');
const blocklist = require('../data/blocklist.json');
// v0.2.59.35 AI 请求排队层：共享并发槽位（高峰排队等位，超时降级/429）
const { createAiLimiter } = require('./ai/limiter');

const VERSION = '2.0.0';

function createServer(deps = {}) {
  const cfg = deps.config || config;
  // P1-1：生产环境强制 PRIVACY_SALT（删除匿名化不得降级为可逆口径；缺失即拒绝启动）
  if (cfg.nodeEnv === 'production' && (!cfg.privacySalt || String(cfg.privacySalt).length < 16)) {
    throw new Error('生产环境必须配置 PRIVACY_SALT（≥16 字符）；拒绝启动');
  }
  const db = deps.db || openDb(cfg.databasePath);
  const router = deps.router || new Router();
  const limiter = deps.limiter || createRateLimiter(db);
  const mailer = deps.mailer || createMailer(cfg);
  const guard = maintenanceGuard(db);

  // 健康检查：进程存活 + 数据库可查询 + 表数量（部署清单第一项）
  router.add('GET', '/api/health', (req, res) => {
    const tables = db
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .get().n;
    sendJson(res, 200, {
      status: 'ok',
      db: 'ok',
      tables,
      version: VERSION,
      time: new Date().toISOString()
    });
  });

  // 依赖上下文（各 routes/* 共享）
  // moderation：审核管线共享件——budget（月度硬上限）、fetchImpl（测试注入桩）、L0 词表
  // 顶层 budget = moderation.budget 同一实例——budget-alert 依赖 ctx.budget（v1 缺此键，
  // 每日 10:30 告警会 TypeError 被 cron 静默吞掉；v2 显式补齐）
  const budget = createBudget(db, cfg);
  // v0.2.59.35：AI 并发槽（env AI_MAX_CONCURRENT / AI_WAIT_MS 可调；v0.2.59.36 默认 32）
  const aiLimiter = createAiLimiter({
    max: parseInt(cfg.aiMaxConcurrent || process.env.AI_MAX_CONCURRENT || '32', 10),
    waitMs: parseInt(cfg.aiWaitMs || process.env.AI_WAIT_MS || '30000', 10)
  });
  const providerBalance = createProviderBalance({ db, config:cfg, mailer, fetchImpl:deps.fetchImpl || global.fetch });
  const ctx = {
    db, config: cfg, limiter, mailer,
    geoip: deps.geoip || createGeoResolver(cfg),
    providerBalance,
    fetchImpl: deps.fetchImpl || global.fetch,
    budget, aiLimiter,
    financePipeline: createFinancePipeline(db, cfg),
    outbox: createOutbox(db, mailer),
    moderation: {
      budget,
      fetchImpl: providerBalance.fetch,
      blocklist
    }
  };
  const capacity = createOnlineCapacity(db, cfg, Number(process.env.MN_ACTIVE_USER_LIMIT || 0));
  capacity.register(router);
  registerGuestSupport(router, ctx);
  registerAuth(router, ctx);
  registerSocialAuth(router, ctx);
  registerStaffAuth(router, ctx);
  registerSocial(router, ctx);
  registerVideo(router, ctx);
  registerMessages(router, ctx);
  registerFriendRequests(router, ctx);
  registerNotifications(router, ctx);
  registerAnnouncements(router, ctx);
  registerStaffAnnouncements(router, ctx);
  registerTickets(router, ctx);
  registerSubscriptions(router, ctx);
  registerStudentVerify(router, ctx);
  registerStudentVerification(router, ctx);
  registerBadge(router, ctx);
  registerDrafts(router, ctx);
  registerArticles(router, ctx);
  const closeImageAssets = registerImageAssets(router, ctx);
  registerReports(router, ctx);
  registerChat(router, ctx);
  registerTags(router, ctx);
  registerAnalyticsEvents(router, ctx);
  registerActivityStats(router, ctx);
  registerFcOverview(router, ctx);
  registerFcEdges(router, ctx);
  registerEdgeGen(router, ctx);
  registerFcFont(router, ctx);
  registerEdgeGenTest(router, ctx);
  registerFcCompose(router, ctx);
  registerTeams(router, ctx);
  registerRewards(router, ctx);
  registerPlugins(router, ctx);
  registerStaffDashboard(router, ctx);
  registerStaffAnalytics(router, ctx);
  registerStaffUsers(router, ctx);
  registerStaffSecurity(router, ctx);
  registerStaffSubscriptions(router, ctx);
  registerStaffStudentVerifications(router, ctx);
  registerStaffTickets(router, ctx);
  registerSupportInbox(router, ctx);
  registerStaffSupportFeedback(router, ctx);
  registerCommitteeFeedback(router, ctx);
  registerStaffCommitteeFeedback(router, ctx);
  registerExtensions(router, ctx);
  registerStaffExtensions(router, ctx);
  registerPrivacy(router, ctx);
  registerJobs(router, ctx);
  registerStaffModeration(router, ctx);
  registerStaffDirectory(router, ctx);
  registerStaffAudit(router, ctx);
  registerStaffPlatform(router, ctx);
  registerStaffKb(router, ctx);
  registerStaffFinanceTeams(router, ctx);
  registerFinanceCenter(router, ctx);

  const server = http.createServer(isolateRequestUser(ctx)((req, res) => {
    (async () => {
      try {
        // v0.2.59.62 安全头（API）：nosniff / 引用策略 / 点击劫持防护；CSP 对 JSON API 收紧
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'same-origin');
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
        // 维护模式：公网拒绝 503（/api/staff/*、/api/health 放行——后台必须能关掉它）
        guard(req, res, () => {});
        // CORS（前端独立托管、API 独立子域）：仅白名单 Origin 反射头；带 Origin 的预检 204 直回。
        // 无 Origin 的请求（同域/curl/服务器间）不加任何 CORS 头，行为与 v1 完全一致。
        const origin = req.headers.origin || '';
        if (origin && cfg.frontendOrigins.includes(origin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Vary', 'Origin');
          if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
            res.setHeader('Access-Control-Max-Age', '86400');
            res.writeHead(204);
            res.end();
            return;
          }
        }
        const route = router.match(req);
        if (!route) {
          return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
        }
        if (!capacity.allow(req, res)) return;
        req.params = route.params;
        req.query = {}; // ?a=1&b=2 → {a:'1',b:'2'}（管理端列表过滤用）
        for (const [k, v] of new URLSearchParams((req.url || '').split('?')[1] || '')) req.query[k] = v;
        await route.handler(req, res, ctx);
      } catch (err) {
        sendError(res, err);
      }
    })();
  }));
  server.db = db;
  server.once('close', closeImageAssets);
  // The Compute Engine container starts the app via scripts/entrypoint.js and
  // does not start cron.js. Tie storage-only cleanup to the listening VM API.
  if (!process.env.K_SERVICE && deps.storageMaintenance !== false) {
    server.once('listening', () => {
      const stopMaintenance = startStorageMaintenance(db, () => mediaRoot(cfg), deps.storageMaintenance);
      server.once('close', stopMaintenance);
    });
  }
  const { startAnnouncementTranslations } = require('./announcement-translation-worker');
  server.once('listening', () => {
    const stopTranslations = startAnnouncementTranslations(ctx);
    server.once('close', stopTranslations);
  });
  server.ctx = ctx;
  // DDoS P0：慢请求保护（超时 socket 由 Node 自动销毁，释放连接）
  const ht = cfg.http || {};
  server.headersTimeout = ht.headersTimeout;
  server.requestTimeout = ht.requestTimeout;
  server.keepAliveTimeout = ht.keepAliveTimeout;
  server.maxHeadersCount = ht.maxHeadersCount;
  // socket inactivity：无 I/O 活动（含响应等待）超时销毁；流式响应每个 chunk 会重置。
  // 非流式长响应（如 AI 非流式生成）需 < socketIdleTimeout 内完成，否则调 HTTP_SOCKET_IDLE_TIMEOUT_MS。
  if (ht.socketIdleTimeout) server.setTimeout(ht.socketIdleTimeout, (socket) => {
    try { console.error(JSON.stringify({ event: 'socket_timeout', reason: 'inactivity' })); } catch {}
    try { socket.destroy(); } catch {}
  });
  return server;
}

if (require.main === module) {
  const server = createServer();
  server.listen(config.port, config.host, () => {
    console.log(`MN backend v2 (${VERSION}) listening on http://${config.host}:${config.port}`);
  });
  // 审核三班 + 图像滞留兜底 + 预算日结告警 cron（仅 main 进程；测试进程不启动）
  const { startCron } = require('./cron');
  startCron(server.ctx);
  // Outbound ticket notifications are durable and retryable. Failure here never
  // changes a submitted ticket; the next interval or a staff retry handles it.
  server.ctx.outbox.flushOutbox().catch(() => {});
  setInterval(() => { server.ctx.outbox.flushOutbox().catch(() => {}); }, 60 * 1000).unref();
}

module.exports = { createServer, VERSION };
