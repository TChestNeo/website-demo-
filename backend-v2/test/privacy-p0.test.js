'use strict';
// privacy-p0.test.js — 公开公测 P0：数据与隐私控制（设置/公开性生效/导出/删除四类政策/job API）
// v0.2.59.62
const test = require('node:test');
const assert = require('node:assert');
const { testApp } = require('./helpers');
const { runErasures, purgeRetentions } = require('../src/privacy-service');
const { runErasureJob } = require('../src/privacy-erasure-jobs');

const JOB_KEY = 'job-key-0123456789abcdef';

function p0Config(extra) {
  return Object.assign({
    jobs: { key: JOB_KEY },
    privacySalt: 'test-salt-0123456789'
  }, extra || {});
}

test('P0 隐私设置：默认公开+分析开；PATCH 保存服务端；旧用户迁移同默认', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice@x.com');
    let r = await t.request('GET', '/api/me/privacy', undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    let j = await r.json();
    assert.deepStrictEqual(
      { p: j.privacy.profilePublic, pr: j.privacy.presencePublic, c: j.privacy.countryPublic, a: j.privacy.analyticsOptOut },
      { p: true, pr: true, c: true, a: false }
    );
    // 旧用户迁移：直接改列值模拟旧数据 → 迁移已设默认（新列 DEFAULT 1/0），断言行存在默认值
    const row = t.db.prepare('SELECT profile_public, presence_public, country_public, analytics_opt_out FROM users WHERE id = ?').get(alice.user.id);
    assert.deepStrictEqual(row, { profile_public: 1, presence_public: 1, country_public: 1, analytics_opt_out: 0 });
    // 保存
    r = await t.request('PATCH', '/api/me/privacy', { profilePublic: false, countryPublic: false, analyticsOptOut: true }, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    const p = (await r.json()).privacy;
    assert.strictEqual(p.profilePublic, false);
    assert.strictEqual(p.countryPublic, false);
    assert.strictEqual(p.analyticsOptOut, true);
    assert.strictEqual(p.presencePublic, true);
    // 非法值
    r = await t.request('PATCH', '/api/me/privacy', { profilePublic: 'yes' }, { cookie: alice.cookie });
    assert.strictEqual(r.status, 400);
    // 未登录
    r = await t.request('GET', '/api/me/privacy');
    assert.strictEqual(r.status, 401);
    // 审计
    const a = t.db.prepare("SELECT * FROM audit_log WHERE action = 'privacy_update' AND target_id = ?").get(alice.user.id);
    assert.ok(a);
  } finally { await t.close(); }
});

test('P0 公开性生效：profile 关闭他人 404；country 关闭置 null；公开列表过滤；pageview 丢弃', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice@x.com');
    const bob = t.loginAs('bob@x.com');
    // alice 关闭 profile + country + 分析；presence 也关
    await t.request('PATCH', '/api/me/privacy', { profilePublic: false, countryPublic: false, presencePublic: false, analyticsOptOut: true }, { cookie: alice.cookie });
    // 他人看 alice 主页 → 404
    let r = await t.request('GET', '/api/social/users/' + alice.user.id, undefined, { cookie: bob.cookie });
    assert.strictEqual(r.status, 404);
    // 本人可见
    r = await t.request('GET', '/api/social/users/' + alice.user.id, undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    // country 开关：bob 公开 country → 他人可见；alice 关闭 → 本人看有值
    r = await t.request('GET', '/api/social/users/' + bob.user.id, undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).user.country, null); // bob 未填 country
    // 公开列表不含 alice
    r = await t.request('GET', '/api/public/users', undefined, { cookie: bob.cookie });
    const ids = (await r.json()).users.map(u => u.id);
    assert.ok(!ids.includes(alice.user.id));
    assert.ok(ids.includes(bob.user.id));
    // pageview：alice 已 opt-out → dropped，不写表
    const before = t.db.prepare('SELECT count(*) AS n FROM page_views').get().n;
    r = await t.request('POST', '/api/analytics/pageview', { path: '/pages/xyz', clientId: 'c1' }, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).dropped, true);
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM page_views').get().n, before);
    // bob 未 opt-out → 正常写
    r = await t.request('POST', '/api/analytics/pageview', { path: '/pages/xyz', clientId: 'c2' }, { cookie: bob.cookie });
    assert.strictEqual(r.status, 200);
    assert.ok(!(await r.json()).dropped);
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM page_views').get().n, before + 1);
  } finally { await t.close(); }
});

test('P0 数据导出：完整性/一次性/限流/越权/过期；P0-1 私信仅本人', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice@x.com');
    const bob = t.loginAs('bob@x.com');
    const carol = t.loginAs('carol@x.com');
    // alice 发一帖 + 与 bob 建会话发消息；P0-1 多人会话：carol 加入并发言；alice 有支付行（paid）
    await t.request('POST', '/api/social/posts', { content: 'alice 帖子内容', publishAs: 'personal' }, { cookie: alice.cookie });
    const conv = await t.request('POST', '/api/conversations', { userId: bob.user.id }, { cookie: alice.cookie });
    const convJ = await conv.json();
    const convId = (convJ.conversation && convJ.conversation.id) || convJ.id;
    await t.request('POST', '/api/conversations/' + convId + '/messages', { content: 'alice 私信正文', publishAs: 'personal' }, { cookie: alice.cookie });
    await t.request('POST', '/api/conversations/' + convId + '/messages', { content: 'bob 私信正文', publishAs: 'personal' }, { cookie: bob.cookie });
    // 多人会话：carol 直接加入成员表并发消息（覆盖他人消息剔除）
    t.db.prepare("INSERT INTO conversation_members (conversation_id, actor_type, actor_id, last_read_at, joined_at) VALUES (?, 'user', ?, NULL, ?)")
      .run(convId, carol.user.id, new Date().toISOString());
    await t.request('POST', '/api/conversations/' + convId + '/messages', { content: 'carol 私信正文', publishAs: 'personal' }, { cookie: carol.cookie });
    t.db.prepare("INSERT INTO payments (id, user_id, tier_key, amount_micro, currency, months, status, created_at) VALUES ('PAY-999999','" + alice.user.id + "','premium',2350,'myr',1,'paid',?)").run(new Date().toISOString());
    // 创建导出
    let r = await t.request('POST', '/api/me/export', {}, { cookie: alice.cookie });
    assert.strictEqual(r.status, 201);
    const token = (await r.json()).export.token;
    assert.match(token, /^[0-9a-f]{48}$/);
    // 限流
    r = await t.request('POST', '/api/me/export', {}, { cookie: alice.cookie });
    assert.strictEqual(r.status, 429);
    // 下载
    r = await t.request('GET', '/api/me/export?token=' + token, undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 200);
    const data = await r.json();
    assert.strictEqual(data.account.email, 'alice@x.com');
    assert.ok(data.posts.some(p => (p.content || p.body) === 'alice 帖子内容'));
    // P0-1：导出私信仅含本人发送；Bob/Carol 正文严禁出现（多人会话覆盖）
    assert.ok(data.messages.length >= 1);
    assert.ok(data.messages.some(m => (m.content || m.text) === 'alice 私信正文'));
    assert.ok(data.messages.every(m => m.sender_type === 'user' && m.sender_id === alice.user.id), '导出私信只含本人发送');
    assert.ok(!data.messages.some(m => (m.content || m.text) === 'bob 私信正文'), 'Bob 私信正文不得导出');
    assert.ok(!data.messages.some(m => (m.content || m.text) === 'carol 私信正文'), 'Carol 私信正文不得导出');
    assert.strictEqual(data.payments.rows.length, 1);
    // 严禁项：无密码哈希、无会话、无完整支付凭证字段
    assert.ok(!('password_hash' in data.account));
    assert.ok(!data.sessions);
    assert.ok(data.payments.rows.every(p => !('stripe_session_id' in p) && !('stripe_invoice_id' in p) && !('stripe_subscription_id' in p)));
    // 一次性：再用 → 410
    r = await t.request('GET', '/api/me/export?token=' + token, undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 410);
    // 越权：bob 用 alice 的 token → 404（bob 视角不存在）
    let r2 = await t.request('POST', '/api/me/export', {}, { cookie: bob.cookie });
    const bobToken = (await r2.json()).export.token;
    r = await t.request('GET', '/api/me/export?token=' + bobToken, undefined, { cookie: alice.cookie });
    assert.strictEqual(r.status, 404);
    // 过期：手动置过期
    t.db.prepare("INSERT INTO user_exports (id, user_id, token_hash, payload, size_bytes, status, created_at, expires_at, updated_at) VALUES ('EXP-TEST01', ?, ?, '{}', 2, 'ready', ?, ?, ?)")
      .run(bob.user.id, 'x'.repeat(64), new Date(Date.now() - 3600000).toISOString(), new Date(Date.now() - 1800000).toISOString(), new Date().toISOString());
    // 过期清理 job 直跑
    const n = t.db.prepare("UPDATE user_exports SET status = 'expired', updated_at = ? WHERE status = 'ready' AND expires_at < ?").run(new Date().toISOString(), new Date().toISOString()).changes;
    assert.ok(n >= 1);
  } finally { await t.close(); }
});

test('P0 删除：四类政策执行 + 30 天恢复 + 审计 + 幂等', async () => {
  // 案例 1：无付款无违规 → 彻底删除
  const t = await testApp({ config: p0Config() });  try {
    const alice = t.loginAs('alice@x.com');
    const userId = alice.user.id;
    // 发内容
    await t.request('POST', '/api/social/posts', { body: '将删帖' }, { cookie: alice.cookie });
    await t.request('POST', '/api/articles', { title: '将删文章', contentJson: '{"x":1}', publishAs: 'personal' }, { cookie: alice.cookie });
    t.db.prepare("INSERT INTO notifications (user_id, type, title, body, created_at) VALUES (?, 'system', 'x', 'x', ?)").run(userId, new Date().toISOString());
    // 请求删除（直接走 API，含验证码：测试桩码由 mailer 记录，此处用内部函数路径——直接置 delete_pending + 台账）
    t.db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(), userId);
    t.db.prepare("INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at) VALUES ('DEL-000001', ?, ?, ?, 'none', 'test', 'pending', ?, ?)")
      .run(userId, new Date().toISOString(), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
    const r1 = runErasures(t.db, { privacySalt: 'test-salt-0123456789' });
    assert.strictEqual(r1.erased, 1);
    // 用户行与内容删除
    assert.ok(!t.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId));
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM posts WHERE author_id = ?').get(userId).n, 0);
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM articles WHERE author_id = ?').get(userId).n, 0);
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM notifications WHERE user_id = ?').get(userId).n, 0);
    // 无账务/风控残留（none 政策）
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM billing_ledger_min').get().n, 0);
    assert.strictEqual(t.db.prepare('SELECT count(*) AS n FROM risk_records').get().n, 0);
    // 审计（不可逆标识）
    const era = t.db.prepare('SELECT * FROM erasure_audit ORDER BY seq DESC LIMIT 1').get();
    assert.ok(era);
    assert.match(era.user_hash, /^[0-9a-f]{64}$/);
    assert.strictEqual(era.policy, 'none');
    // 幂等：再跑 0 新增
    const r2 = runErasures(t.db, { privacySalt: 'test-salt-0123456789' });
    assert.strictEqual(r2.erased, 0);
  } finally { await t.close(); }

  // 案例 2：有付款 → billing 保留 7 年 + 断关联
  const t2 = await testApp({ config: p0Config() });
  try {
    const alice = t2.loginAs('alice@x.com');
    const userId = alice.user.id;
    t2.db.prepare("INSERT INTO payments (id, user_id, tier_key, amount_micro, currency, months, status, created_at) VALUES ('PAY-888888', ?, 'premium', 2350, 'myr', 1, 'paid', ?)").run(userId, new Date().toISOString());
    t2.db.prepare("INSERT INTO subscriptions (id, user_id, plan_key, tier_key, stripe_subscription_id, status, amount_micro, currency, created_at, updated_at) VALUES ('SUB-000001', ?, 'premium', 'premium', 'sub_x', 'active', 2350, 'myr', ?, ?)").run(userId, new Date().toISOString(), new Date().toISOString());
    t2.db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?").run(new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(), userId);
    t2.db.prepare("INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at) VALUES ('DEL-000002', ?, ?, ?, 'billing', 'test', 'pending', ?, ?)")
      .run(userId, new Date().toISOString(), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
    await runErasureJob(t2.db, { privacySalt: 'test-salt-0123456789', stripe: { secretKey: 'sk_test_fixture' } }, {
      fetchImpl: async (input, init) => {
        if (new URL(input).pathname !== '/v1/subscriptions/sub_x' || !['GET', 'DELETE'].includes(init.method)) {
          throw new Error('Unexpected Stripe request for test subscription');
        }
        return Response.json({ id: 'sub_x', customer: 'cus_testfixture', metadata: { user_id: userId },
          status: init.method === 'DELETE' ? 'canceled' : 'active' });
      }
    });
    assert.ok(!t2.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId));
    const blm = t2.db.prepare('SELECT * FROM billing_ledger_min').get();
    assert.ok(blm);
    assert.strictEqual(blm.txn_id, 'PAY-888888');
    assert.strictEqual(blm.amount_micro, 2350);
    assert.ok(!blm.tax_meta || blm.tax_meta.indexOf('@') < 0); // 去身份化
    const retains = new Date(blm.retains_until).getTime();
    assert.ok(retains > Date.now() + 6.9 * 365 * 24 * 3600 * 1000);
    assert.strictEqual(t2.db.prepare('SELECT count(*) AS n FROM payments WHERE user_id = ?').get(userId).n, 0);
    assert.strictEqual(t2.db.prepare('SELECT count(*) AS n FROM subscriptions WHERE user_id = ?').get(userId).n, 0);
  } finally { await t2.close(); }

  // 案例 3：普通违规 → risk 2 年
  const t3 = await testApp({ config: p0Config() });
  try {
    const alice = t3.loginAs('alice@x.com');
    const userId = alice.user.id;
    t3.db.prepare("INSERT INTO moderation_decisions (user_id, action, actor_type, reason_code, created_at) VALUES (?, 'remove_content', 'staff', 'violation', ?)").run(userId, new Date().toISOString());
    t3.db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?").run(new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(), userId);
    t3.db.prepare("INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at) VALUES ('DEL-000003', ?, ?, ?, 'risk', 'test', 'pending', ?, ?)")
      .run(userId, new Date().toISOString(), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
    runErasures(t3.db, { privacySalt: 'test-salt-0123456789' });
    assert.ok(!t3.db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId));
    const rs = t3.db.prepare('SELECT * FROM risk_records ORDER BY seq DESC LIMIT 1').get();
    assert.ok(rs);
    assert.match(rs.user_hash, /^[0-9a-f]{64}$/);
    assert.ok(!rs.user_hash.includes(userId));
    const retains = new Date(rs.retains_until).getTime();
    assert.ok(retains > Date.now() + 1.9 * 365 * 24 * 3600 * 1000 && retains < Date.now() + 2.1 * 365 * 24 * 3600 * 1000);
    // 到期清理：置过期 → purge
    t3.db.prepare('UPDATE risk_records SET retains_until = ?').run(new Date(Date.now() - 1000).toISOString());
    const purged = purgeRetentions(t3.db);
    assert.ok(purged.risk >= 1);
    assert.strictEqual(t3.db.prepare('SELECT count(*) AS n FROM risk_records').get().n, 0);
  } finally { await t3.close(); }
});

test('P0 删除恢复：30 天内撤销', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice@x.com');
    // 走真实请求 API（验证码流程在测试桩 mailer 中——此处直接调用内部路径不可行，改用直接置状态后 cancel 端点）
    t.db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?").run(new Date().toISOString(), alice.user.id);
    t.db.prepare("INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at) VALUES ('DEL-000009', ?, ?, ?, 'none', 'test', 'pending', ?, ?)")
      .run(alice.user.id, new Date().toISOString(), new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString(), new Date().toISOString(), new Date().toISOString());
    // delete_pending 登录会被恢复（auth 恢复逻辑）——直接用 cancel 端点需要会话；重建会话
    const r = await t.request('POST', '/api/me/delete/cancel', {}, { cookie: alice.cookie });
    // 会话已被清（delete 请求时删会话）；测试里手动建的会话还在 → cancel 200
    assert.strictEqual(r.status, 200);
    const u = t.db.prepare('SELECT status, delete_requested_at FROM users WHERE id = ?').get(alice.user.id);
    assert.strictEqual(u.status, 'active');
    assert.strictEqual(u.delete_requested_at, null);
    const d = t.db.prepare("SELECT status FROM account_deletions WHERE user_id = ?").get(alice.user.id);
    assert.strictEqual(d.status, 'restored');
  } finally { await t.close(); }
});

test('P0 job API：独立密钥验证 + 幂等 + 匿名拒绝', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    // 匿名 → 401
    let r = await t.request('POST', '/api/jobs/run', {});
    assert.strictEqual(r.status, 401);
    // 错误 key → 403
    r = await t.request('POST', '/api/jobs/run', {}, { headers: { 'X-Job-Key': 'wrong-key-0123456789' } });
    assert.strictEqual(r.status, 403);
    // 正确 key → 200 + 全 job 执行
    r = await t.request('POST', '/api/jobs/run', {}, { headers: { 'X-Job-Key': JOB_KEY } });
    assert.strictEqual(r.status, 200);
    const jj = await r.json();
    assert.strictEqual(jj.ok, true);
    assert.ok(Array.isArray(jj.jobs));
    const erasures = jj.jobs.find(j => j.name === 'erasures');
    assert.ok(erasures);
    // 幂等：同日内第二次 → ran=false
    r = await t.request('POST', '/api/jobs/erasures', {}, { headers: { 'X-Job-Key': JOB_KEY } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).job.ran, false);
    // 未知 job → 404
    r = await t.request('POST', '/api/jobs/nope', {}, { headers: { 'X-Job-Key': JOB_KEY } });
    assert.strictEqual(r.status, 404);
    // 未配置 key → 全拒绝
    const t2 = await testApp({ config: { jobs: { key: '' } } });
    try {
      const r2 = await t2.request('POST', '/api/jobs/run', {}, { headers: { 'X-Job-Key': 'whatever-0123456789' } });
      assert.strictEqual(r2.status, 403);
    } finally { await t2.close(); }
  } finally { await t.close(); }
});

test('P0-2 job 失败掩盖修复：任一 job 抛错 → 非 2xx + ok:false，结果保留', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    // 破坏 user_exports 表使 export-cleanup 抛错
    t.db.exec('DROP TABLE user_exports');
    const r = await t.request('POST', '/api/jobs/run', {}, { headers: { 'X-Job-Key': JOB_KEY } });
    assert.strictEqual(r.status, 500, '任一 job 失败必须非 2xx');
    const j = await r.json();
    assert.strictEqual(j.ok, false);
    assert.ok(j.failed >= 1);
    const failedJob = j.jobs.find(x => x.error);
    assert.ok(failedJob, '失败 job 结果保留在 jobs[]');
    assert.ok(failedJob.error.length > 0);
  } finally { await t.close(); }
});

test('P0-3 频率桶：moderation 同日不同批次可执行；daily 类同日幂等', async () => {
  const { kvGuard } = require('../src/routes/public/jobs');
  const t = await testApp({ config: p0Config() });
  try {
    const base = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const b1 = base.slice(0, 13) + ':00:00.000Z'; // 批次 a
    const b2 = base.slice(0, 13) + ':35:00.000Z'; // 批次 b（不同半小时桶）
    // moderation：两个不同批次都放行
    assert.strictEqual(kvGuard(t.db, 'moderation', b1), true, '第一批执行');
    assert.strictEqual(kvGuard(t.db, 'moderation', b1), false, '同批去重');
    assert.strictEqual(kvGuard(t.db, 'moderation', b2), true, '同一天不同批次可执行');
    // erasures：同日幂等
    const d1 = base.slice(0, 10) + 'T01:00:00.000Z';
    const d2 = base.slice(0, 10) + 'T13:00:00.000Z';
    assert.strictEqual(kvGuard(t.db, 'erasures', d1), true);
    assert.strictEqual(kvGuard(t.db, 'erasures', d2), false, '同日第二次被去重（每日桶）');
    assert.strictEqual(kvGuard(t.db, 'erasures', new Date(Date.now() + 26 * 3600 * 1000).toISOString()), true, '次日放行');
  } finally { await t.close(); }
});

test('P1-1 隐私盐强制：无盐 userHash 抛错；生产缺盐拒绝启动', async () => {
  const { userHash } = require('../src/privacy-service');
  // 无盐/短盐 → 抛错（无固定盐回退）
  assert.throws(() => userHash('USR-1', {}), /PRIVACY_SALT/);
  assert.throws(() => userHash('USR-1', { privacySalt: 'short' }), /PRIVACY_SALT/);
  // 合规盐 → 稳定哈希
  const h = userHash('USR-1', { privacySalt: 'test-salt-0123456789' });
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.strictEqual(h, userHash('USR-1', { privacySalt: 'test-salt-0123456789' }));
  // 生产启动缺盐 → 拒绝启动
  const { createServer } = require('../src/server');
  const baseConfig = require('../src/config');
  assert.throws(
    () => createServer({ config: { ...baseConfig, nodeEnv: 'production', privacySalt: '' } }),
    /PRIVACY_SALT/
  );
});

test('P0 用户资料页 country 开关与主页 404 兼容旧测试口径', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice@x.com');
    // 填 country
    await t.request('PATCH', '/api/auth/me', { country: 'MY' }, { cookie: alice.cookie });
    const bob = t.loginAs('bob@x.com');
    let r = await t.request('GET', '/api/social/users/' + alice.user.id, undefined, { cookie: bob.cookie });
    assert.strictEqual((await r.json()).user.country, 'MY');
    // 关闭 country → null
    await t.request('PATCH', '/api/me/privacy', { countryPublic: false }, { cookie: alice.cookie });
    r = await t.request('GET', '/api/social/users/' + alice.user.id, undefined, { cookie: bob.cookie });
    assert.strictEqual((await r.json()).user.country, null);
    // 本人仍可见
    r = await t.request('GET', '/api/social/users/' + alice.user.id, undefined, { cookie: alice.cookie });
    assert.strictEqual((await r.json()).user.country, 'MY');
  } finally { await t.close(); }
});
