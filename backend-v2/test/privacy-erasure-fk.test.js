'use strict';
// privacy-erasure-fk.test.js — 账户删除执行器 P0 修复回归（task-6）
// 基线：01-email/REPORT.md §4（DELETE tickets 外键失败 + 非事务部分擦除 + 台账被删 + 僵尸态永不重试）
// 覆盖：
//   (a) 带工单（含 staff/系统回复）用户：申请删除 → 快进 30 天 → runErasures →
//       全量擦除 + account_deletions 台账行保留 status='erased' + erasure_audit 有行
//   (b) 无工单用户删除成功（现有语义回归：成功路径台账也必须保留）
//   (c) 注入中途失败 → 事务回滚：用户仍 delete_pending、无部分擦除残留、下次 runErasures 重试成功
//   (d) 政策矩阵 none/billing/risk/risk7 保留语义不回归（与工单并存场景）
const test = require('node:test');
const assert = require('node:assert');
const { testApp } = require('./helpers');
const { runErasures } = require('../src/privacy-service');

const SALT = 'test-salt-0123456789';
const T31D = () => new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString();
function advancePastRestoreWindow(context) {
  context.mock.timers.setTime(Date.now() + 31 * 24 * 3600 * 1000);
}
const NOW = () => new Date().toISOString();

function p0Config(extra) {
  return Object.assign({ jobs: { key: 'job-key-0123456789abcdef' }, privacySalt: SALT }, extra || {});
}

// 直接 SQL 播种「工单世界」：工单 + user/staff/system 消息 + 附件 + links + staff 回复
// + 用户评分 + 工单绑定支持会话（私讯化，含 support_cards/作答）
function seedTicketWorld(db, userId, ticketId) {
  const t0 = NOW();
  db.prepare(`INSERT INTO tickets (id, user_id, category, type, contact, subject, description, submitted_at, created_at, updated_at)
    VALUES (?, ?, 'account', '账号问题', 'user@x.com', '请删除我的数据', '正文', ?, ?, ?)`)
    .run(ticketId, userId, t0, t0, t0);
  // 用户消息 + staff 回复 + 系统消息（sender_id ≠ user 的行正是 P0 外键失败源）
  db.prepare(`INSERT INTO ticket_messages (id, ticket_id, sender_type, sender_id, body, created_at)
    VALUES ('TMG-U1', ?, 'user', ?, '用户求助', ?)`).run(ticketId, userId, t0);
  db.prepare(`INSERT INTO ticket_messages (id, ticket_id, sender_type, sender_id, body, created_at)
    VALUES ('TMG-S1', ?, 'staff', 'STF-000001', '客服回复', ?)`).run(ticketId, t0);
  db.prepare(`INSERT INTO ticket_messages (id, ticket_id, sender_type, sender_id, body, created_at)
    VALUES ('TMG-X1', ?, 'system', NULL, '系统消息', ?)`).run(ticketId, t0);
  // 附件：一条挂用户消息、一条挂 staff 消息（message_id/ticket_id 双外键无级联）
  db.prepare(`INSERT INTO ticket_attachments (id, message_id, ticket_id, uploader_type, uploader_id, storage_key, filename, mime, size_bytes, created_at)
    VALUES ('TAT-U1', 'TMG-U1', ?, 'user', ?, '/uploads/a.png', 'a.png', 'image/png', 10, ?)`)
    .run(ticketId, userId, t0);
  db.prepare(`INSERT INTO ticket_attachments (id, message_id, ticket_id, uploader_type, uploader_id, storage_key, filename, mime, size_bytes, created_at)
    VALUES ('TAT-S1', 'TMG-S1', ?, 'staff', 'STF-000001', '/uploads/b.png', 'b.png', 'image/png', 20, ?)`)
    .run(ticketId, t0);
  db.prepare(`INSERT INTO ticket_links (id, ticket_id, link_type, link_id, created_at)
    VALUES ('TKL-1', ?, 'post', 'PST-ANY', ?)`).run(ticketId, t0);
  db.prepare(`INSERT INTO ticket_replies (ticket_id, author_type, author_ref, body, created_at)
    VALUES (?, 'staff', 'STF-000001', '旧回复通道', ?)`).run(ticketId, t0);
  db.prepare(`INSERT INTO ticket_feedback (id, ticket_id, user_id, rating, comment, created_at)
    VALUES ('FBK-1', ?, ?, 5, '好', ?)`).run(ticketId, userId, t0);
  // 支持会话（054 私讯化）：工单唯一绑定会话 + staff 消息卡 + 用户作答
  const convId = 'CONV-S-' + ticketId;
  db.prepare(`INSERT INTO conversations (id, kind, ticket_id, created_at) VALUES (?, 'support', ?, ?)`)
    .run(convId, ticketId, t0);
  db.prepare(`INSERT INTO conversation_members (conversation_id, actor_type, actor_id, joined_at)
    VALUES (?, 'user', ?, ?)`).run(convId, userId, t0);
  db.prepare(`INSERT INTO conversation_members (conversation_id, actor_type, actor_id, joined_at)
    VALUES (?, 'staff', 'STF-000001', ?)`).run(convId, t0);
  db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, content, created_at)
    VALUES ('MSG-SU1', ?, 'user', ?, '支持会话用户消息', ?)`).run(convId, userId, t0);
  const staffMsgId = 'MSG-SS1';
  db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, content, created_at)
    VALUES (?, ?, 'staff', 'STF-000001', '支持会话客服消息', ?)`).run(staffMsgId, convId, t0);
  db.prepare(`INSERT INTO support_cards (message_id, card_type, payload, created_at)
    VALUES (?, 'result', '{}', ?)`).run(staffMsgId, t0);
  db.prepare(`INSERT INTO support_card_answers (card_message_id, user_id, answer, answered_at)
    VALUES (?, ?, '是', ?)`).run(staffMsgId, userId, t0);
}

// 完整删除申请链路（真实 API）：会话内发码 → 删号请求
async function requestDeletion(t, cookie, email) {
  await t.request('POST', '/api/auth/email-code', { email, purpose: 'delete_confirm' }, { cookie });
  const mails = t.mails.filter((m) => m.opts && m.opts.purpose === 'delete_confirm');
  const code = mails.at(-1).code;
  const r = await t.request('POST', '/api/auth/delete', { code }, { cookie });
  assert.strictEqual(r.status, 200);
  return (await r.json()).restoreBy;
}

const cnt = (db, table, col, val) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`).get(val).n;
const cntAll = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('P0 擦除回归 (a)：带工单（staff/系统回复）用户 30 天到期 → 全量擦除 + 台账保留 + 审计行', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice-erase@x.com');
    const bob = t.loginAs('bob-erase@x.com');
    const uid = alice.user.id;
    // 账号资料：密码/头像/昵称（断言随 users 行删除）
    t.db.prepare("UPDATE users SET password_hash = 'salt:hash', avatar_url = 'https://cdn/a.png', display_name = 'AliceNick' WHERE id = ?").run(uid);
    // 内容：帖子/文章/评论（bob 回复 alice 的评论）/主题（alice 创建，bob 在其中发帖）/草稿/上传/通知
    t.db.prepare(`INSERT INTO topics (id, creator_id, data, status, created_at, updated_at) VALUES ('TOP-A1', ?, '{}', 'visible', ?, ?)`).run(uid, NOW(), NOW());
    t.db.prepare(`INSERT INTO posts (id, author_id, content, status, created_at, updated_at) VALUES ('PST-A1', ?, '将删帖', 'visible', ?, ?)`).run(uid, NOW(), NOW());
    t.db.prepare(`INSERT INTO posts (id, author_id, topic_id, content, status, created_at, updated_at) VALUES ('PST-B1', ?, 'TOP-A1', 'bob 在 alice 主题发帖', 'visible', ?, ?)`).run(bob.user.id, NOW(), NOW());
    t.db.prepare(`INSERT INTO comments (id, post_id, author_id, parent_id, content, status, created_at) VALUES ('CMT-A1', 'PST-A1', ?, NULL, 'alice 评论', 'visible', ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO comments (id, post_id, author_id, parent_id, content, status, created_at) VALUES ('CMT-B1', 'PST-A1', ?, 'CMT-A1', 'bob 回复 alice（同帖）', 'visible', ?)`).run(bob.user.id, NOW());
    // 解绑场景：bob 的帖子存续，alice 在其中评论，bob 回复 alice 的评论 → alice 评论删除、bob 回复保留并解绑
    t.db.prepare(`INSERT INTO posts (id, author_id, content, status, created_at, updated_at) VALUES ('PST-B2', ?, 'bob 帖子', 'visible', ?, ?)`).run(bob.user.id, NOW(), NOW());
    t.db.prepare(`INSERT INTO comments (id, post_id, author_id, parent_id, content, status, created_at) VALUES ('CMT-A2', 'PST-B2', ?, NULL, 'alice 在 bob 帖下评论', 'visible', ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO comments (id, post_id, author_id, parent_id, content, status, created_at) VALUES ('CMT-B2', 'PST-B2', ?, 'CMT-A2', 'bob 回复 alice（异帖）', 'visible', ?)`).run(bob.user.id, NOW());
    t.db.prepare(`INSERT INTO articles (id, author_id, title, content_json, status, created_at, updated_at) VALUES ('ART-A1', ?, '将删文章', '{}', 'published', ?, ?)`).run(uid, NOW(), NOW());
    t.db.prepare(`INSERT INTO fluidcanvas_drafts (user_id, doc_id, data, version, size_bytes, updated_at) VALUES (?, 'main', '{}', 1, 2, ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO uploads (id, owner_id, ext, mime, bytes, created_at) VALUES ('UPL-A1', ?, 'png', 'image/png', 30, ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO notifications (user_id, type, title, body, created_at) VALUES (?, 'system', 'x', 'x', ?)`).run(uid, NOW());
    // 登录史/安全事件/验证码（政策：邮箱/完整 IP/设备不保留）
    t.db.prepare(`INSERT INTO login_history (id, actor_type, actor_id, email, ip, device, result, created_at) VALUES ('LGH-A1', 'user', ?, ?, '1.2.3.4', 'win', 'success', ?)`).run(uid, alice.user.email, NOW());
    t.db.prepare(`INSERT INTO security_events (id, actor_type, actor_id, event_type, ip, risk_level, created_at) VALUES ('SEC-A1', 'user', ?, 'new_session', '1.2.3.4', 'low', ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO email_codes (code_hash, email, purpose, actor_type, created_at, expires_at) VALUES ('hash-a1', ?, 'login', 'user', ?, ?)`).run(alice.user.email, NOW(), new Date(Date.now() + 3600000).toISOString());
    // 私信：alice↔bob 会话（alice 消息应删、bob 消息与会话保留）
    t.db.prepare(`INSERT INTO conversations (id, kind, created_at) VALUES ('CONV-D1', 'dm', ?)`).run(NOW());
    t.db.prepare(`INSERT INTO conversation_members (conversation_id, actor_type, actor_id, joined_at) VALUES ('CONV-D1', 'user', ?, ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO conversation_members (conversation_id, actor_type, actor_id, joined_at) VALUES ('CONV-D1', 'user', ?, ?)`).run(bob.user.id, NOW());
    t.db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, content, created_at) VALUES ('MSG-D1', 'CONV-D1', 'user', ?, 'alice 私信', ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, content, created_at) VALUES ('MSG-D2', 'CONV-D1', 'user', ?, 'bob 私信', ?)`).run(bob.user.id, NOW());
    // 工单世界（P0 根因：staff/系统消息引用工单行，无级联）
    seedTicketWorld(t.db, uid, 'MN-2026-000001');

    // 申请删除（真实 API）→ 快进 30 天 → 执行
    await requestDeletion(t, alice.cookie, alice.user.email);
    advancePastRestoreWindow(context);

    const r1 = runErasures(t.db, { privacySalt: SALT });
    assert.strictEqual(r1.erased, 1);

    // 账号与内容全清
    assert.ok(!t.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid), 'users 行已删（含密码/头像/昵称/邮箱）');
    for (const [table, col] of [['posts', 'author_id'], ['articles', 'author_id'], ['comments', 'author_id'],
      ['fluidcanvas_drafts', 'user_id'], ['uploads', 'owner_id'], ['notifications', 'user_id'],
      ['user_sessions', 'user_id']]) {
      assert.strictEqual(cnt(t.db, table, col, uid), 0, `${table}.${col} 残留 0`);
    }
    assert.strictEqual(cnt(t.db, 'topics', 'creator_id', uid), 0, 'alice 主题已删');
    assert.strictEqual(cnt(t.db, 'login_history', 'actor_id', uid), 0, '登录史已清');
    assert.strictEqual(cnt(t.db, 'security_events', 'actor_id', uid), 0, '安全事件已清');
    assert.strictEqual(cnt(t.db, 'email_codes', 'email', alice.user.email), 0, '邮箱验证码已清');
    // 工单子树全清（含 staff/系统消息）
    assert.strictEqual(cntAll(t.db, 'tickets'), 0, '工单已删');
    assert.strictEqual(cntAll(t.db, 'ticket_messages'), 0, '工单消息（user/staff/system）已删');
    assert.strictEqual(cntAll(t.db, 'ticket_attachments'), 0, '工单附件已删');
    assert.strictEqual(cntAll(t.db, 'ticket_links'), 0, '工单链接已删');
    assert.strictEqual(cntAll(t.db, 'ticket_replies'), 0, '旧回复已删');
    assert.strictEqual(cntAll(t.db, 'ticket_feedback'), 0, '工单评分已删');
    assert.strictEqual(cntAll(t.db, 'support_card_answers'), 0, '消息卡作答已删');
    assert.strictEqual(cnt(t.db, 'conversations', 'kind', 'support'), 0, '支持会话已删');
    // 他人数据保留：bob 的回复/帖子/私信与会话不受影响（alice 帖子上的评论线程随帖级联删除——schema 既有语义）
    assert.strictEqual(cnt(t.db, 'comments', 'id', 'CMT-B1'), 0, 'alice 帖子上的评论线程随帖级联删除');
    const bobReply = t.db.prepare('SELECT * FROM comments WHERE id = ?').get('CMT-B2');
    assert.ok(bobReply, 'bob 回复保留（在 bob 自己的帖子下）');
    assert.strictEqual(bobReply.parent_id, null, 'bob 回复与已删评论解绑');
    assert.strictEqual(cnt(t.db, 'comments', 'id', 'CMT-A2'), 0, 'alice 评论已删');
    assert.strictEqual(cnt(t.db, 'posts', 'id', 'PST-B2'), 1, 'bob 帖子保留');
    const bobPost = t.db.prepare('SELECT * FROM posts WHERE id = ?').get('PST-B1');
    assert.ok(bobPost, 'bob 帖子保留');
    assert.strictEqual(bobPost.topic_id, null, 'bob 帖子与已删主题解绑');
    assert.strictEqual(cnt(t.db, 'messages', 'id', 'MSG-D2'), 1, 'bob 私信保留');
    assert.strictEqual(cnt(t.db, 'conversations', 'id', 'CONV-D1'), 1, 'dm 会话保留');
    assert.strictEqual(cnt(t.db, 'conversation_members', 'conversation_id', 'CONV-D1'), 1, '仅 bob 成员保留');
    // 台账保留 + 审计
    const del = t.db.prepare('SELECT * FROM account_deletions WHERE user_id = ? ORDER BY seq DESC LIMIT 1').get(uid);
    assert.ok(del, 'account_deletions 台账行保留');
    assert.strictEqual(del.status, 'erased');
    assert.ok(del.completed_at, 'completed_at 已写');
    const era = t.db.prepare('SELECT * FROM erasure_audit ORDER BY seq DESC LIMIT 1').get();
    assert.ok(era, 'erasure_audit 有行');
    assert.match(era.user_hash, /^[0-9a-f]{64}$/);
    assert.strictEqual(era.policy, 'none');
    assert.ok(era.completed_at, '审计完成时间已写');
    // 幂等
    assert.strictEqual(runErasures(t.db, { privacySalt: SALT }).erased, 0);
  } finally { await t.close(); }
});

test('P0 擦除回归 (b)：无工单用户删除成功（语义回归：台账也必须保留）', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice-noticket@x.com');
    const uid = alice.user.id;
    t.db.prepare(`INSERT INTO posts (id, author_id, content, status, created_at, updated_at) VALUES ('PST-N1', ?, '将删', 'visible', ?, ?)`).run(uid, NOW(), NOW());
    t.db.prepare(`INSERT INTO fluidcanvas_drafts (user_id, doc_id, data, version, size_bytes, updated_at) VALUES (?, 'main', '{}', 1, 2, ?)`).run(uid, NOW());
    await requestDeletion(t, alice.cookie, alice.user.email);
    advancePastRestoreWindow(context);
    const r = runErasures(t.db, { privacySalt: SALT });
    assert.strictEqual(r.erased, 1);
    assert.ok(!t.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid));
    assert.strictEqual(cnt(t.db, 'posts', 'author_id', uid), 0);
    const del = t.db.prepare('SELECT * FROM account_deletions WHERE user_id = ?').get(uid);
    assert.ok(del, '台账行保留');
    assert.strictEqual(del.status, 'erased');
    assert.ok(t.db.prepare('SELECT 1 FROM erasure_audit WHERE policy = ?').get('none'), '审计行存在');
  } finally { await t.close(); }
});

test('P0 擦除回归 (c)：中途失败 → 事务回滚（无部分擦除残留）+ 可重试成功', async () => {
  const t = await testApp({ config: p0Config() });
  try {
    const alice = t.loginAs('alice-failretry@x.com');
    const uid = alice.user.id;
    t.db.prepare(`INSERT INTO posts (id, author_id, content, status, created_at, updated_at) VALUES ('PST-F1', ?, '勿删', 'visible', ?, ?)`).run(uid, NOW(), NOW());
    t.db.prepare(`INSERT INTO notifications (user_id, type, title, body, created_at) VALUES (?, 'system', 'x', 'x', ?)`).run(uid, NOW());
    t.db.prepare(`INSERT INTO email_codes (code_hash, email, purpose, actor_type, created_at, expires_at) VALUES ('hash-f1', ?, 'login', 'user', ?, ?)`).run(alice.user.email, NOW(), new Date(Date.now() + 3600000).toISOString());
    seedTicketWorld(t.db, uid, 'MN-2026-000002');
    t.db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?").run(T31D(), uid);
    t.db.prepare(`INSERT INTO account_deletions (id, user_id, requested_at, restore_by, policy, policy_reason, status, created_at, updated_at) VALUES ('DEL-F001', ?, ?, ?, 'none', 'test', 'pending', ?, ?)`)
      .run(uid, NOW(), NOW(), NOW(), NOW());

    // 注入中途失败：notifications 行删除时 RAISE(ABORT)（其前 user_sessions 等已执行 DELETE）
    t.db.exec(`CREATE TRIGGER trg_inject_erasure_fail BEFORE DELETE ON notifications
      BEGIN SELECT RAISE(ABORT, 'injected-failure'); END;`);
    assert.throws(() => runErasures(t.db, { privacySalt: SALT }), /injected-failure/);

    // 回滚断言：用户状态/内容/工单/会话/验证码/台账/审计全部保持原样
    const u = t.db.prepare('SELECT status, delete_requested_at FROM users WHERE id = ?').get(uid);
    assert.strictEqual(u.status, 'delete_pending', '用户仍 delete_pending（可重试）');
    assert.ok(u.delete_requested_at, 'delete_requested_at 保留');
    assert.strictEqual(cnt(t.db, 'posts', 'id', 'PST-F1'), 1, '帖子无残留删除');
    assert.strictEqual(cnt(t.db, 'notifications', 'user_id', uid), 1, '通知无残留删除');
    assert.strictEqual(cnt(t.db, 'user_sessions', 'user_id', uid), 1, '会话未被部分删除');
    assert.strictEqual(cntAll(t.db, 'tickets'), 1, '工单未被部分删除');
    assert.strictEqual(cnt(t.db, 'email_codes', 'email', alice.user.email), 1, '验证码未被部分删除');
    assert.strictEqual(cntAll(t.db, 'erasure_audit'), 0, '失败不留审计半成品');
    const del = t.db.prepare('SELECT status FROM account_deletions WHERE user_id = ?').get(uid);
    assert.strictEqual(del.status, 'pending', '台账仍 pending（可再认领）');

    // 解除注入 → 下次 runErasures 重试成功
    t.db.exec('DROP TRIGGER trg_inject_erasure_fail');
    const r2 = runErasures(t.db, { privacySalt: SALT });
    assert.strictEqual(r2.erased, 1);
    assert.ok(!t.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid), '重试后彻底删除');
    assert.strictEqual(cntAll(t.db, 'tickets'), 0, '重试后工单子树清除');
    const del2 = t.db.prepare('SELECT status FROM account_deletions WHERE user_id = ?').get(uid);
    assert.strictEqual(del2.status, 'erased', '重试后台账 erased');
    assert.ok(t.db.prepare('SELECT 1 FROM erasure_audit').get(), '重试后审计行存在');
  } finally { await t.close(); }
});

test('P0 擦除回归 (d)：政策矩阵 none/billing/risk/risk7 保留语义不回归（带工单并存）', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  // billing：有付款无违规 → 7 年去身份化账务保留
  const t1 = await testApp({ config: p0Config() });
  try {
    const alice = t1.loginAs('alice-billing@x.com');
    const uid = alice.user.id;
    t1.db.prepare(`INSERT INTO payments (id, user_id, tier_key, amount_micro, currency, months, status, created_at) VALUES ('PAY-B001', ?, 'premium', 2350, 'myr', 1, 'paid', ?)`).run(uid, NOW());
    seedTicketWorld(t1.db, uid, 'MN-2026-000011');
    await requestDeletion(t1, alice.cookie, alice.user.email);
    advancePastRestoreWindow(context);
    assert.strictEqual(runErasures(t1.db, { privacySalt: SALT }).erased, 1);
    assert.ok(!t1.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid));
    assert.strictEqual(cntAll(t1.db, 'tickets'), 0, 'billing：工单仍全删');
    const blm = t1.db.prepare('SELECT * FROM billing_ledger_min').get();
    assert.ok(blm, 'billing_ledger_min 保留');
    assert.strictEqual(blm.txn_id, 'PAY-B001');
    assert.strictEqual(cntAll(t1.db, 'risk_records'), 0, 'billing 无风控档案');
    assert.strictEqual(t1.db.prepare('SELECT policy FROM erasure_audit ORDER BY seq DESC LIMIT 1').get().policy, 'billing');
    assert.strictEqual(t1.db.prepare('SELECT status FROM account_deletions WHERE user_id = ?').get(uid).status, 'erased');
  } finally { await t1.close(); }

  // risk：普通违规无付款 → 2 年风控档案
  const t2 = await testApp({ config: p0Config() });
  try {
    const bob = t2.loginAs('bob-risk@x.com');
    const uid = bob.user.id;
    t2.db.prepare(`INSERT INTO moderation_decisions (user_id, action, actor_type, reason_code, created_at) VALUES (?, 'remove_content', 'staff', 'violation', ?)`).run(uid, NOW());
    seedTicketWorld(t2.db, uid, 'MN-2026-000012');
    await requestDeletion(t2, bob.cookie, bob.user.email);
    advancePastRestoreWindow(context);
    assert.strictEqual(runErasures(t2.db, { privacySalt: SALT }).erased, 1);
    assert.ok(!t2.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid));
    assert.strictEqual(cntAll(t2.db, 'tickets'), 0, 'risk：工单仍全删');
    const rs = t2.db.prepare('SELECT * FROM risk_records').get();
    assert.ok(rs, 'risk_records 保留');
    assert.match(rs.user_hash, /^[0-9a-f]{64}$/);
    const retains = new Date(rs.retains_until).getTime();
    assert.ok(retains > Date.now() + 1.9 * 365 * 24 * 3600 * 1000 && retains < Date.now() + 2.1 * 365 * 24 * 3600 * 1000, '2 年窗口');
    assert.strictEqual(cntAll(t2.db, 'billing_ledger_min'), 0, 'risk 无账务保留');
  } finally { await t2.close(); }

  // risk7：欺诈/封禁 → 7 年风控 + 账务
  const t3 = await testApp({ config: p0Config() });
  try {
    const carol = t3.loginAs('carol-risk7@x.com');
    const uid = carol.user.id;
    t3.db.prepare(`INSERT INTO moderation_decisions (user_id, action, actor_type, reason_code, created_at) VALUES (?, 'ban', 'staff', 'fraud', ?)`).run(uid, NOW());
    t3.db.prepare(`INSERT INTO payments (id, user_id, tier_key, amount_micro, currency, months, status, created_at) VALUES ('PAY-C001', ?, 'ultra', 9900, 'myr', 3, 'paid', ?)`).run(uid, NOW());
    seedTicketWorld(t3.db, uid, 'MN-2026-000013');
    await requestDeletion(t3, carol.cookie, carol.user.email);
    advancePastRestoreWindow(context);
    assert.strictEqual(runErasures(t3.db, { privacySalt: SALT }).erased, 1);
    assert.ok(!t3.db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid));
    assert.strictEqual(cntAll(t3.db, 'tickets'), 0, 'risk7：工单仍全删');
    assert.ok(cntAll(t3.db, 'risk_records') >= 2, 'risk7：处罚记录 + 严重事件行');
    const severe = t3.db.prepare("SELECT * FROM risk_records WHERE event_type = 'security_incident'").get();
    assert.ok(severe, '严重事件行存在');
    const retains = new Date(severe.retains_until).getTime();
    assert.ok(retains > Date.now() + 6.9 * 365 * 24 * 3600 * 1000, '7 年窗口');
    assert.strictEqual(t3.db.prepare('SELECT txn_id FROM billing_ledger_min').get().txn_id, 'PAY-C001', 'risk7 账务保留');
    assert.strictEqual(t3.db.prepare('SELECT policy FROM erasure_audit ORDER BY seq DESC LIMIT 1').get().policy, 'risk7');
  } finally { await t3.close(); }
});
