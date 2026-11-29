'use strict';
const os = require('node:os');
const crypto = require('node:crypto');
// 环境变量集中读取 + 校验。所有值带默认；非法整数启动即报错（fail fast）。
// 由 node --env-file 注入 process.env，无 dotenv 依赖。
// v2 相对 v1 的新增：staffCookie / geoIpUrl / seedDemoStaff / budgets.copilot。

function int(name, fallback) {
  const v = process.env[name];
  if (v == null || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`env ${name}=${v} 不是整数`);
  return n;
}

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  fcExtensionStorefrontEnabled: process.env.FC_EXTENSION_STOREFRONT_ENABLED !== 'false',
  fcExtensionSubmissionsEnabled: process.env.FC_EXTENSION_SUBMISSIONS_ENABLED === 'true',
  fcExtensionScanner: {
    socket: process.env.FC_EXTENSION_CLAMD_SOCKET || '',
    port: Number(process.env.FC_EXTENSION_CLAMD_LOCAL_PORT || 0),
    requireFreshSignatures: process.env.NODE_ENV === 'production'
  },
  // Global default for external AI. Feature-specific opt-ins are checked by their routes.
  externalAiEnabled: process.env.EXTERNAL_AI_ENABLED === 'true',
  moderationDeepSeekEnabled: process.env.MODERATION_DEEPSEEK_ENABLED === 'true',
  announcementTranslationEnabled: process.env.ANNOUNCEMENT_TRANSLATION_ENABLED === 'true',
  fcDeepSeekComposeEnabled: process.env.FC_DEEPSEEK_COMPOSE_ENABLED === 'true',
  fcGptClaudeMigrationEnabled: process.env.FC_GPT_CLAUDE_MIGRATION_ENABLED === 'true',
  fcSuperPlus200AiEnabled: process.env.FC_SUPER_PLUS_200_AI_ENABLED === 'true',
  fcDeepSeekProMigrationEnabled: process.env.FC_DEEPSEEK_PRO_MIGRATION_ENABLED === 'true',
  port: int('PORT', 3000),
  host: process.env.HOST || '127.0.0.1',
  databasePath: process.env.DATABASE_PATH || './data/mn-v2.sqlite',
  adminEmail: (process.env.ADMIN_EMAIL || '').toLowerCase(),
  // v0.2.16.0 帖子媒体文件目录（GCS FUSE 挂载盘，整文件写安全；测试覆盖为临时目录）
  uploadDir: process.env.UPLOADS_DIR || '/mnt/data/uploads',
  tmpDir: process.env.FINANCE_TMP_DIR || os.tmpdir(),
  financeExportSecret: process.env.FINANCE_EXPORT_SECRET || crypto.randomBytes(32).toString('hex'),
  financeExportTtlMs: int('FINANCE_EXPORT_TTL_MS', 60000),
  financeCloudBillingExportTable: process.env.FINANCE_CLOUD_BILLING_EXPORT_TABLE || '',
  financeCloudBillingQueryProject: process.env.FINANCE_CLOUD_BILLING_QUERY_PROJECT || '',
  financeCloudBillingLookbackDays: int('FINANCE_CLOUD_BILLING_LOOKBACK_DAYS', 70),
  financeDeepseekUsageExport: process.env.FINANCE_DEEPSEEK_USAGE_EXPORT || '',
  financeStripeReportingExport: process.env.FINANCE_STRIPE_REPORTING_EXPORT || '',

  mail: {
    from: process.env.MAIL_FROM || 'M.NationWorld <no-reply@example.com>',
    replyTo: process.env.MAIL_REPLY_TO || 'service@mnationworld.com',
    siteUrl: process.env.MAIL_SITE_URL || 'https://mnationworld.com',
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: int('SMTP_PORT', 465),
      secure: process.env.SMTP_SECURE !== 'false',
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || ''
    }
  },

  deepseek: {
    apiKey: process.env.DEEPSEEK_API_KEY || '',
    baseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
    // 留空 = 端点各自默认（客服 chat=deepseek-v4-flash；图库标签查重=deepseek-v4-flash）；配了则共用
    model: process.env.DEEPSEEK_MODEL || ''
  },

  // FC article tools: paid visual-writing providers. Keys remain server-side.
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com',
    model: process.env.OPENAI_FC_MODEL || 'gpt-6.1-terra',
    models: {
      gpt: process.env.OPENAI_FC_MODEL_TERRA || '',
      luna: process.env.OPENAI_FC_MODEL_LUNA || '',
      sol: process.env.OPENAI_FC_MODEL_SOL || '',
      astra: process.env.OPENAI_FC_MODEL_ASTRA || ''
    }
  },

  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    baseUrl: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    model: process.env.ANTHROPIC_FC_MODEL || 'claude-sonnet-5-5',
    models: {
      claude: process.env.ANTHROPIC_FC_MODEL_SONNET || '',
      haiku: process.env.ANTHROPIC_FC_MODEL_HAIKU || '',
      opus: process.env.ANTHROPIC_FC_MODEL_OPUS || '',
      fable: process.env.ANTHROPIC_FC_MODEL_FABLE || ''
    }
  },

  // Gemini（FC v10.28.50.0 边缘/边框 AI 生成；用户钦定「Gemini Flash 只负责生成、DeepSeek 只负责客服」）：
  // key 只活 Cloud Run env，绝不 commit（AQ. 前缀非 AIza——当不透明 key 走 x-goog-api-key 头 Google 端点）。
  // model 留空 = fc-edgegen.js MODEL_DEFAULT（gemini-3.8-flash——线上探测 404 后 2.5-flash 退役新用户）；无 key 端点回 503 unavailable（前端 toast 引导）。
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    baseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com',
    model: process.env.GEMINI_MODEL || ''
  },

  // v0.2.62.31 — isolated FC EdgeGen test channel. This never consults
  // EXTERNAL_AI_ENABLED or the legacy DeepSeek/Gemini env keys.
  edgeGenTest: {
    enabled: process.env.FC_EDGEGEN_TEST_ENABLED === 'true',
    expiresAt: process.env.FC_EDGEGEN_TEST_EXPIRES_AT || '',
    userHash: process.env.FC_EDGEGEN_TEST_USER_HASH || '',
    apiKey: process.env.FC_EDGEGEN_TEST_API_KEY || '',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-chat',
    timeoutMs: 10000,
    dailyMax: 10,
    minuteMax: 2
  },

  tencent: {
    secretId: process.env.TENCENT_SECRET_ID || '',
    secretKey: process.env.TENCENT_SECRET_KEY || '',
    imsRegion: process.env.TENCENT_IMS_REGION || 'ap-singapore'
  },

  // 月度预算默认值（元）——platform_settings budget.* 为运行时真值，此处为建库种子/兜底
  budgets: {
    moderation_text: int('BUDGET_MODERATION_TEXT', 30),
    chat: int('BUDGET_CHAT', 20),
    moderation_image: int('BUDGET_MODERATION_IMAGE', 10),
    copilot: int('BUDGET_COPILOT', 10),
    edgeGen: int('BUDGET_EDGEGEN', 10),
    total: int('BUDGET_TOTAL', 60)
  },

  // 认证参数（D2 双会话：公网 mn_session / staff sc_session，同域共享）
  sessionTtlMs: 30 * 24 * 3600 * 1000,   // 会话 30 天
  emailCodeTtlMs: 10 * 60 * 1000,        // 验证码 10 分钟
  // Cloudflare Turnstile: the public site key and server-only validation key.
  turnstile: {
    enabled: process.env.TURNSTILE_ENABLED === 'true' || (process.env.NODE_ENV === 'production' && !!process.env.TURNSTILE_SECRET_KEY),
    siteKey: (process.env.TURNSTILE_SITE_KEY || '').trim(),
    secretKey: process.env.TURNSTILE_SECRET_KEY || '',
    verifyUrl: process.env.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    hostnames: (process.env.TURNSTILE_ALLOWED_HOSTNAMES || 'mnationworld.com,www.mnationworld.com').split(',').map((s) => s.trim()).filter(Boolean),
    timeoutMs: int('TURNSTILE_TIMEOUT_MS', 5000)
  },
  sessionCookie: 'mn_session',
  staffCookie: 'sc_session',

  // 登录 / 注册反自动化验证。默认关闭，避免开发、测试和尚未配置站点密钥的
  // 环境被意外锁住；一旦 AUTH_CAPTCHA_ENABLED=true，发登录/注册邮箱码必须
  // 携带由 Turnstile 签发且服务端核验成功的 token。
  authCaptcha: {
    enabled: process.env.AUTH_CAPTCHA_ENABLED === 'true',
    provider: 'turnstile',
    siteKey: process.env.AUTH_TURNSTILE_SITE_KEY || '',
    secret: process.env.AUTH_TURNSTILE_SECRET || ''
  },

  // 学生认证（v0.2.44.0 学生价 RM5.50）：认证有效期 365 天（过期读取路径惰性清除，同 tier 惰性降级）；
  // domains = 学校邮箱域名白名单（可选 env 逗号分隔，整表替换；空 → students.js DEFAULT_DOMAINS）
  student: {
    ttlMs: 365 * 24 * 3600 * 1000,
    domains: (process.env.STUDENT_EMAIL_DOMAINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    // 企业/工作域黑名单（env 逗号分隔；students.js 内置平台自有域恒并入）
    blockedDomains: (process.env.STUDENT_EMAIL_BLOCKED_DOMAINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  },

  // 学生订阅生产闸门（教育邮箱资格验证公测）：production 且 STUDENT_VERIFY_PROD_READY!=='true' 时
  // 学生价 checkout 403 STUDENT_UNAVAILABLE、status 报 gate:'soon'（前端「学生订阅即将开放」）。
  // 默认关闭；本地开发不受闸门限制。
  studentVerify: {
    provider: process.env.STUDENT_VERIFY_PROVIDER || '',
    baseUrl: process.env.STUDENT_VERIFY_BASE_URL || '',
    apiKey: process.env.STUDENT_VERIFY_API_KEY || '',
    webhookSecret: process.env.STUDENT_VERIFY_WEBHOOK_SECRET || '',
    redirectOrigin: process.env.STUDENT_VERIFY_REDIRECT_ORIGIN || '',
    ttlMs: int('STUDENT_VERIFY_TTL_MS', 365 * 24 * 3600 * 1000),
    productionReady: process.env.STUDENT_VERIFY_PROD_READY === 'true'
  },

  // 社交经验值（v0.2.49.0 用户数值表：粉丝+25/赞+15/获评论+10/收藏+12）：
  // gained = 「别人对你做」时后端实时累加（users.xp_gained 迁移 023）；动作类 XP 仍在前端 localStorage。
  // activity = 平台活跃日判定（话题 +25 的 30 天连续门禁）：当天 ≥ minPosters 个不同用户发帖算活跃日
  //（用户钦定「至少一天内不同的10个用户发布一个帖子」）；windowDays = 活动窗口（≥30 供话题判定）。
  xp: {
    gained: { fan: 25, like: 15, comment: 10, favorite: 12 },
    // v10.28.52.0 团队 XP 五事件（用户数值表 2026-10-04）：上传作品 24/获赞 16/粉丝 32/收藏 36/分享转发 20。
    // 双向对称记账（「少一个就收走」）：反向操作同额扣回（team-xp.js loseTeamXp；MAX(0) 不穿负）。
    teamGained: { upload: 24, like: 16, fan: 32, favorite: 36, share: 20 },
    activity: { minPosters: 10, windowDays: 60 }
  },

  // 开发模式固定登录码（DEV_LOGIN_CODE，仅本地测试用）：
  // 用户/Staff 验证码环节直接放行、只允许登录已有账号/staff 行；生产环境强制忽略（误配也不生效）。
  devLoginCode: process.env.NODE_ENV === 'production' ? '' : (process.env.DEV_LOGIN_CODE || ''),

  // 前后端分离（前端独立托管，API 独立子域）：
  // COOKIE_DOMAIN 例 'mn.world'（不含端口；配了才会加 Domain=，本地同域开发不配）
  // FRONTEND_ORIGIN 例 'https://mn.world,https://www.mn.world,https://admin.mn.world'（CORS 白名单）
  cookieDomain: process.env.COOKIE_DOMAIN || '',
  frontendOrigins: (process.env.FRONTEND_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),

  // IP 地理位置（可选，D10）：GEOIP_URL 为可查询模板（如 https://ipinfo.io/{ip}/json）。
  // 未配置/查询失败 → login_history.country 为空，IP 只作风险信号（§5），不单独判盗号。
  geoipEnabled: process.env.GEOIP_ENABLED === 'true',
  geoipDbPath: process.env.GEOIP_COUNTRY_DB || '',
  geoipMaxAgeDays: int('GEOIP_MAX_AGE_DAYS', 30),
  geoIpUrl: process.env.GEOIP_URL || '',

  // seed 脚本：是否创建演示 staff（Alex/Daniel）；生产部署留空/设 false。
  seedDemoStaff: process.env.SEED_DEMO_STAFF !== 'false',

  // Stripe 在线支付（真实扣款；零前端密钥——前端只拿后端返回的跳转 URL）。混合模式：
  //   subscription = 自动续费订阅（仅卡类支撑反复扣款；Apple Pay/Google Pay 随卡自动出现）
  //   once         = 每年支付 1 年（v0.2.13.0：月价×10 送 2 个月，一次付清；GrabPay 等一次性支付方式，
  //                  到期不自动续，webhook 顺延 12 个月；Apple/Google Pay 随卡自动出现在结账页）
  // STRIPE_ENABLED 未开 / 密钥未配 → 付费页回退「申请开通」工单流程（降级路径）。
  // prices：5 个主 SKU（basic/premium/ultra/pkg-premium/pkg-ultra）的 recurring Price ID；
  // pricesOnce：同 SKU 的年付（one_time）Price ID。Basic = 学生价方案 RM12/月（付费层，新用户默认 free 普通用户；
  // 学校邮箱认证后学生价 RM5.50/月走 studentPrices 独立 Price）。
  // 缺哪个，哪个 SKU 的对应通道就不走支付、回退申请流。
  // paymentMethods（订阅）：只放卡类——FPX/支付宝等一次性方式不支撑订阅，放进订阅清单 Checkout 建会话会失败。
  // oncePaymentMethods（每年支付）：默认 card,grabpay——v0.2.13.1 实证轮（09-04 探活 PaymentMethodConfigurations
  // 逐方式 available 字段）：本账户（MY）fpx/alipay available:false（Stripe 账户级不可用，display_preference 开了
  // 也建不了会话，曾致 MYR 每年支付 checkout 400 全死）；可用 = card/grabpay/apple_pay/google_pay/link（钱包随卡
  // 自动出现，无需列入）；哪天 Stripe 给开通可加回（wechat_pay 同理需账户真可用才列）。
  // 多币种（v0.2.12.0）：myr（马来西亚本地价，默认）走上方 legacy env Price；usd + 14 币走 STRIPE_CATALOG_B64
  // （base64url JSON {currency:{tierKey:{sub,once}}}；v0.2.13.0 起 once = 年付 Price ID，月付金额×10 后重吸
  // .99/.00 尾）；单 env 单值避免 gcloud 逗号拆参）。
  //   单位价值低于 MYR 的币种 → 按 MYR 价档换算；单位价值高于 MYR 的币种 → 按 USD 价档换算；
  //   有小数月价向上收敛到 X.50/X.99，零小数币按整百/整千进位。
  // 非 myr 会话支付方式只允许 card（FPX/支付宝/GrabPay 为马区方式）。缺失/解析失败 → catalog={}（纯 legacy 兼容）。
  stripe: {
    enabled: process.env.STRIPE_ENABLED === 'true',
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    superPlus200Product: process.env.STRIPE_PRODUCT_PKG_ULTRA_200 || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    paymentMethods: (process.env.STRIPE_PAYMENT_METHODS || 'card').split(',').map((s) => s.trim()).filter(Boolean),
    oncePaymentMethods: (process.env.STRIPE_ONCE_PAYMENT_METHODS || 'card,grabpay').split(',').map((s) => s.trim()).filter(Boolean),
    returnOrigin: process.env.STRIPE_RETURN_ORIGIN || '',
    prices: {
      basic: process.env.STRIPE_PRICE_BASIC || '',
      premium: process.env.STRIPE_PRICE_PREMIUM || '',
      ultra: process.env.STRIPE_PRICE_ULTRA || '',
      'pkg-premium': process.env.STRIPE_PRICE_PKG_PREMIUM || '',
      'pkg-ultra': process.env.STRIPE_PRICE_PKG_ULTRA || '',
      'pkg-ultra-200': process.env.STRIPE_PRICE_PKG_ULTRA_200 || ''
    },
    pricesOnce: {
      basic: process.env.STRIPE_PRICE_BASIC_ONCE || '',
      premium: process.env.STRIPE_PRICE_PREMIUM_ONCE || '',
      ultra: process.env.STRIPE_PRICE_ULTRA_ONCE || '',
      'pkg-premium': process.env.STRIPE_PRICE_PKG_PREMIUM_ONCE || '',
      'pkg-ultra': process.env.STRIPE_PRICE_PKG_ULTRA_ONCE || '',
      'pkg-ultra-200': process.env.STRIPE_PRICE_PKG_ULTRA_200_ONCE || '',
      // FC v10.28.51.0 团队扩容订阅（slots-*，一次付清 1 个月；缺则点击如实回退）
      'slots-basic': process.env.STRIPE_PRICE_SLOTS_BASIC || '',
      'slots-plus': process.env.STRIPE_PRICE_SLOTS_PLUS || '',
      'slots-premium': process.env.STRIPE_PRICE_SLOTS_PREMIUM || '',
      'slots-ultra': process.env.STRIPE_PRICE_SLOTS_ULTRA || ''
    },
    // v0.2.44.0 学生价（仅 Basic SKU × 仅 myr）：月付 RM5.50 + 年付 RM55（用户 Stripe 后台创建）
    studentPrices: {
      basic: process.env.STRIPE_PRICE_BASIC_STUDENT || ''
    },
    studentPricesOnce: {
      basic: process.env.STRIPE_PRICE_BASIC_STUDENT_ONCE || ''
    },
    catalog: (() => {
      try {
        const b = process.env.STRIPE_CATALOG_B64;
        if (!b) return {};
        const j = JSON.parse(Buffer.from(b.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        return j && typeof j === 'object' ? j : {};
      } catch (e) {
        console.error('[config] STRIPE_CATALOG_B64 解析失败：' + e.message);
        return {};
      }
    })()
  },
  // v0.2.59.62 job API（Cloud Scheduler 调用）：独立密钥 JOB_KEY（≥16 字符），
  // 与用户会话/员工会话完全分离；未配置时 /api/jobs/* 全部拒绝（禁止匿名）。
  jobs: {
    key: process.env.JOB_KEY || ''
  },
  // 数据删除匿名化盐（用户 id → 不可逆标识）。P1-1：无固定盐回退——生产环境必须配置
  // PRIVACY_SALT（≥16 字符），缺失时 createServer 拒绝启动（见 src/server.js）。
  privacySalt: process.env.PRIVACY_SALT || '',

  // DDoS P0：HTTP 慢请求保护（两 server 共用）。命名环境变量覆盖，非法值 fail-fast；
  // 生产默认值生效：headers 15s / 请求体 90s / keep-alive 5s / socket 空闲 30s / 最大请求头 100。
  http: {
    headersTimeout: int('HTTP_HEADERS_TIMEOUT_MS', 15000),
    requestTimeout: int('HTTP_REQUEST_TIMEOUT_MS', 90000),
    keepAliveTimeout: int('HTTP_KEEPALIVE_TIMEOUT_MS', 5000),
    socketIdleTimeout: int('HTTP_SOCKET_IDLE_TIMEOUT_MS', 30000),
    maxHeadersCount: int('HTTP_MAX_HEADERS_COUNT', 100)
  },

  // DDoS 检测面板：GCP 监控/日志只读汇总。Cloud Run 上 GOOGLE_CLOUD_PROJECT 自动注入；
  // 后端用 service account 经 metadata server 取 token 调 Monitoring API，绝不落盘/下发 token。
  gcp: {
    project: process.env.GOOGLE_CLOUD_PROJECT || process.env.MN_GCP_PROJECT || 'project-02d050ab-8105-448e-bac'
  }
};

// 慢请求超时必须为正整数（0/负 = 关闭保护，生产不允许；fail-fast）
for (const [k, v] of Object.entries(config.http)) {
  if (!Number.isInteger(v) || v <= 0) throw new Error(`env HTTP_${k} 必须为正整数，当前 ${v}`);
}

module.exports = config;
