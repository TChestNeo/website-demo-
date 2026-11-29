'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const backendRoot = process.env.NODE_TEST_BACKEND_ROOT || path.join(__dirname, '..');
const { openDb } = require(path.join(backendRoot, 'src', 'db'));
const { runErasures, userHash, RESTORE_WINDOW_MS } =
  require(path.join(backendRoot, 'src', 'privacy-service'));
const worker = () => require(path.join(backendRoot, 'src', 'privacy-erasure-jobs'));

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const iso = time => new Date(time).toISOString();
const cfg = { privacySalt: 'isolated-test-erasure-salt-0123' };
const stripeCfg = { ...cfg, stripe: { enabled: true, secretKey: 'sk_test_erasure_fixture_do_not_use' } };
const DAY_MS = 24 * 3600 * 1000;
const noFetch = async () => assert.fail('Unexpected outbound request in the erasure fixture');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-erasure-p0-qa-'));
  const dbPath = path.join(dir, 'fixture.sqlite');
  const connections = new Set();
  const open = () => {
    const db = openDb(dbPath);
    connections.add(db);
    return db;
  };
  const close = db => {
    db.close();
    connections.delete(db);
  };
  t.after(() => {
    for (const db of connections) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db: open(), open, close };
}

function addAccount(db, id, { requested, customerId = null, policy = 'none' } = {}) {
  const time = iso(requested ?? NOW);
  const status = requested === undefined ? 'active' : 'delete_pending';
  db.prepare(`INSERT INTO users (id,email,display_name,status,delete_requested_at,stripe_customer_id,created_at,updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, `${id.toLowerCase()}@example.test`, `Private profile ${id}`, status, requested === undefined ? null : time, customerId, time, time);
  if (requested === undefined) return null;
  return Number(db.prepare(`INSERT INTO account_deletions (id,user_id,requested_at,restore_by,policy,status,created_at,updated_at)
                            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`)
    .run(`DEL-${id}`, id, time, iso(requested + RESTORE_WINDOW_MS), policy, time, time).lastInsertRowid);
}

function addPayment(db, account, id, status = 'paid', currency = 'myr', subscriptionId = null) {
  db.prepare(`INSERT INTO payments (id, user_id, tier_key, amount_micro, currency, months, status, created_at, paid_at, stripe_subscription_id)
              VALUES (?, ?, 'premium', 23500000, ?, 1, ?, ?, ?, ?)`)
    .run(id, account, currency, status, iso(NOW - 45 * DAY_MS), status === 'pending' ? null : iso(NOW - 45 * DAY_MS), subscriptionId);
}

function addSubscription(db, account, subscriptionId, status = 'active') {
  db.prepare(`INSERT INTO subscriptions (id, user_id, plan_key, tier_key, status, stripe_subscription_id, created_at, updated_at)
              VALUES (?, ?, 'premium', 'premium', ?, ?, ?, ?)`)
    .run(`ROW-${subscriptionId}`, account, status, subscriptionId, iso(NOW), iso(NOW));
}

function addRefund(db, paymentId, reason) {
  db.prepare(`INSERT INTO refunds (id,payment_id,amount_micro,currency,reason,requested_by,status,created_at,updated_at)
              VALUES (?, ?, 2000000, 'myr', ?, 'qa-only-staff', 'completed', ?, ?)`)
    .run(`REF-${paymentId}`, paymentId, reason, iso(NOW), iso(NOW));
}

function addInvoice(db, id, subscriptionId, customerId, consumed = 0) {
  db.prepare(`INSERT INTO stripe_pending_invoices (id,invoice_id,subscription_id,customer_id,amount_micro,currency,period_start,period_end,consumed,created_at)
              VALUES (?, ?, ?, ?, 23500000, 'myr', ?, ?, ?, ?)`)
    .run(`ROW-${id}`, id, subscriptionId, customerId, iso(NOW), iso(NOW + 30 * DAY_MS), consumed, iso(NOW));
}

const nowDue = NOW - RESTORE_WINDOW_MS - 1;
const user = (db, id) => db.prepare('SELECT id,status FROM users WHERE id = ?').get(id);
const deletion = (db, seq) => db.prepare('SELECT * FROM account_deletions WHERE seq = ?').get(seq);
const job = (db, seq) => db.prepare('SELECT * FROM account_erasure_jobs WHERE deletion_seq = ?').get(seq);
const foreignKeys = db => db.pragma('foreign_key_check');

function rowsByIds(db, table, ids) {
  return db.prepare(`SELECT * FROM ${table} WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids);
}

test('scheduled deletion begins at the exact 30-day UTC boundary and is idempotent', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW - 1 });
  const { db } = fixture(t);
  const audited = addAccount(db, 'WINDOW-END', { requested: NOW - RESTORE_WINDOW_MS });
  const pending = addAccount(db, 'WINDOW-NEXT', { requested: NOW - RESTORE_WINDOW_MS + 1 });
  assert.equal(runErasures(db, cfg, { now: NOW - 1 }).erased, 0);
  assert.equal(user(db, 'WINDOW-END').status, 'delete_pending');
  assert.equal(deletion(db, audited).status, 'pending');
  t.mock.timers.setTime(NOW);
  assert.equal(runErasures(db, cfg, { now: NOW }).erased, 1);
  assert.equal(user(db, 'WINDOW-END'), undefined);
  assert.equal(user(db, 'WINDOW-NEXT').status, 'delete_pending');
  assert.equal(deletion(db, pending).status, 'pending');
  assert.equal(deletion(db, audited).status, 'erased');
  assert.ok(deletion(db, audited).completed_at);
  const audit = db.prepare('SELECT * FROM erasure_audit WHERE user_hash = ? ORDER BY seq').all(userHash('WINDOW-END', cfg));
  assert.ok(audit.length > 0 && audit.every(row => row.completed_at));
  assert.equal(runErasures(db, cfg, { now: NOW }).erased, 0);
  assert.deepEqual(db.prepare('SELECT * FROM erasure_audit WHERE user_hash = ? ORDER BY seq').all(userHash('WINDOW-END', cfg)), audit);
  assert.deepEqual(foreignKeys(db), []);
});

test('a failure at the last SQL deletion rolls back private data, finance, and completion together', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { db } = fixture(t);
  const seq = addAccount(db, 'TX-ALICE', { requested: nowDue, customerId: 'cus_fixture_tx_a', policy: 'billing' });
  addPayment(db, 'TX-ALICE', 'TX-PAY', 'partial_refunded');
  addSubscription(db, 'TX-ALICE', 'sub_fixture_tx_a', 'canceled');
  addInvoice(db, 'in_fixture_tx_a', 'sub_fixture_tx_a', 'cus_fixture_tx_a');
  db.prepare(`INSERT INTO posts (id,author_id,content,status,created_at,updated_at)
              VALUES ('PRIVATE-POST', 'TX-ALICE', 'private text sentinel', 'visible', ?, ?)`)
    .run(iso(NOW), iso(NOW));
  db.prepare(`INSERT INTO notifications (user_id,type,title,body,created_at)
              VALUES ('TX-ALICE', 'system', 'private title sentinel', 'private body sentinel', ?)`)
    .run(iso(NOW));

  const snapshot = () => ({
    user: db.prepare('SELECT * FROM users WHERE id = ?').get('TX-ALICE'),
    payment: rowsByIds(db, 'payments', ['TX-PAY']),
    subscription: rowsByIds(db, 'subscriptions', ['ROW-sub_fixture_tx_a']),
    pendingInvoice: rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_fixture_tx_a']),
    post: rowsByIds(db, 'posts', ['PRIVATE-POST']),
    notifications: db.prepare('SELECT * FROM notifications WHERE user_id = ?').all('TX-ALICE'),
    billing: db.prepare('SELECT * FROM billing_ledger_min WHERE txn_id = ?').all('TX-PAY'),
    completed: deletion(db, seq)?.completed_at ?? null,
    completionAudit: db.prepare("SELECT * FROM erasure_audit WHERE user_hash = ? AND result = 'ok'").all(userHash('TX-ALICE', cfg))
  });
  const before = snapshot();
  db.exec(`CREATE TRIGGER qa_fail_final_delete BEFORE DELETE ON users WHEN OLD.id = 'TX-ALICE'
           BEGIN SELECT RAISE(ABORT, 'qa private SQL sentinel'); END;`);
  assert.throws(() => runErasures(db, cfg, { now: NOW }), /qa private SQL sentinel/);
  assert.deepEqual(snapshot(), before);
  assert.equal(deletion(db, seq).status, 'pending');
  assert.deepEqual(foreignKeys(db), []);
  db.exec('DROP TRIGGER qa_fail_final_delete');
  t.mock.timers.setTime(NOW + 1);
  assert.equal(runErasures(db, cfg, { now: NOW + 1 }).erased, 1);
  assert.deepEqual(snapshot().post, []);
  assert.equal(snapshot().billing.length, 1);
  assert.equal(snapshot().billing[0].refund_status, 'partial_refunded');
  assert.equal(deletion(db, seq).status, 'erased');
  assert.deepEqual(foreignKeys(db), []);
});

test('erasing A preserves B payment, refund, active entitlement and shuffled Stripe invoices byte for byte', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { db } = fixture(t);
  const seq = addAccount(db, 'FIN-A', { requested: nowDue, customerId: 'cus_fixture_a', policy: 'billing' });
  addAccount(db, 'FIN-B', { customerId: 'cus_fixture_b' });
  addAccount(db, 'FIN-C', { requested: nowDue });
  addSubscription(db, 'FIN-A', 'sub_fixture_a', 'canceled');
  addSubscription(db, 'FIN-B', 'sub_fixture_b');
  addPayment(db, 'FIN-A', 'PAY-A-REFUNDED', 'refunded', 'myr', 'sub_fixture_a');
  addPayment(db, 'FIN-A', 'PAY-A-PENDING', 'pending', 'myr', 'sub_fixture_a');
  addRefund(db, 'PAY-A-REFUNDED', 'a-private-refund-note@example.test');
  addPayment(db, 'FIN-B', 'PAY-B', 'partial_refunded', 'usd', 'sub_fixture_b');
  addRefund(db, 'PAY-B', 'b retained refund');
  addInvoice(db, 'in_a_by_sub', 'sub_fixture_a', null);
  addInvoice(db, 'in_a_by_customer', null, 'cus_fixture_a', 1);
  addInvoice(db, 'in_b_by_sub', 'sub_fixture_b', null);
  addInvoice(db, 'in_b_by_customer', null, 'cus_fixture_b', 1);
  addInvoice(db, 'in_unattributed', null, null);
  addInvoice(db, 'in_unattributed_empty', null, '');
  const untouchedInvoices = ['in_b_by_sub', 'in_b_by_customer', 'in_unattributed', 'in_unattributed_empty'].map(id => `ROW-${id}`);
  const snapshot = () => ({
    userB: db.prepare("SELECT * FROM users WHERE id = 'FIN-B'").get(),
    paymentB: rowsByIds(db, 'payments', ['PAY-B']),
    refundB: rowsByIds(db, 'refunds', ['REF-PAY-B']),
    subscriptionB: rowsByIds(db, 'subscriptions', ['ROW-sub_fixture_b']),
    invoices: rowsByIds(db, 'stripe_pending_invoices', untouchedInvoices)
  });
  const before = snapshot();
  assert.equal(runErasures(db, cfg, { now: NOW }).erased, 2);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_a_by_sub', 'ROW-in_a_by_customer']), []);
  assert.deepEqual(rowsByIds(db, 'payments', ['PAY-A-REFUNDED', 'PAY-A-PENDING']), []);
  assert.deepEqual(rowsByIds(db, 'refunds', ['REF-PAY-A-REFUNDED']), []);
  assert.deepEqual(rowsByIds(db, 'subscriptions', ['ROW-sub_fixture_a']), []);
  assert.deepEqual(db.prepare('SELECT txn_id, amount_micro, currency, refund_status FROM billing_ledger_min ORDER BY seq').all(),
    [{ txn_id: 'PAY-A-REFUNDED', amount_micro: 23500000, currency: 'myr', refund_status: 'refunded' }]);
  assert.equal(deletion(db, seq).status, 'erased');
  assert.equal(user(db, 'FIN-A'), undefined);
  assert.equal(user(db, 'FIN-C'), undefined);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(foreignKeys(db), []);
});

test('an unrelated active subscription invoice survives account erasure even when the deleted user has no payments', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { db } = fixture(t);
  const erased = addAccount(db, 'ONLY-NO-PAYMENT', { requested: nowDue });
  addAccount(db, 'ONLY-ACTIVE', { customerId: 'cus_fixture_active' });
  addSubscription(db, 'ONLY-ACTIVE', 'sub_fixture_active');
  addInvoice(db, 'in_b_active', 'sub_fixture_active', 'cus_fixture_active');
  const initial = rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_b_active']);
  assert.equal(initial.length, 1);
  assert.equal(runErasures(db, cfg, { now: NOW }).erased, 1);
  assert.deepEqual(rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_b_active']), initial);
  assert.equal(deletion(db, erased).status, 'erased');
  assert.deepEqual(foreignKeys(db), []);
});

function mockStripe({ customerId, subscriptionId, onCancel }) {
  const calls = [];
  const stripeResponse = status => Response.json({
    id: subscriptionId, status, customer: customerId, object: 'subscription'
  });
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const method = init?.method || 'GET';
    assert.equal(url.origin, 'https://api.stripe.com');
    calls.push({ method, path: url.pathname });
    if (url.pathname === `/v1/subscriptions/${subscriptionId}`) {
      if (method === 'GET') return stripeResponse('active');
      if (method === 'DELETE') return onCancel(stripeResponse);
    }
    if (url.pathname === '/v1/subscriptions' && method === 'GET') {
      assert.equal(url.searchParams.get('customer'), customerId);
      return Response.json({ data: [{ id: subscriptionId, status: 'active', customer: customerId }], has_more: false });
    }
    return assert.fail(`Unexpected Stripe fixture request ${method} ${url.pathname}`);
  };
  return { calls, fetchImpl };
}

test('a transient Stripe error remains pending after reopening the database and retries when due', async (t) => {
  const { runErasureJob } = worker();
  const { db, open, close } = fixture(t);
  const customerId = 'cus_qarestart';
  const subscriptionId = 'sub_qarestart';
  const seq = addAccount(db, 'TRANSIENT', { requested: nowDue, customerId, policy: 'billing' });
  addSubscription(db, 'TRANSIENT', subscriptionId);
  addPayment(db, 'TRANSIENT', 'PAY-TRANSIENT');
  const beforeWindow = addAccount(db, 'ALSO-DUE', { requested: nowDue });
  let cancellations = 0;
  const stripe = mockStripe({ customerId, subscriptionId, onCancel: done => {
    cancellations++;
    return cancellations === 1 ? Response.json({ error: { message: 'qa@example.test private raw provider value' } }, { status: 503 }) : done('canceled');
  } });
  await runErasureJob(db, stripeCfg, { now: NOW, fetchImpl: stripe.fetchImpl });
  assert.equal(cancellations, 1);
  assert.equal(user(db, 'TRANSIENT').status, 'delete_pending');
  assert.equal(user(db, 'ALSO-DUE'), undefined, 'A transient failure must not stop the rest of the batch');
  assert.equal(deletion(db, beforeWindow).status, 'erased');
  const previous = job(db, seq);
  assert.equal(previous.state, 'retry_pending');
  assert.equal(previous.attempts, 1);
  assert.ok(Date.parse(previous.next_attempt_at) >= NOW);
  assert.doesNotMatch(JSON.stringify(previous), /qa@example\.test|private raw provider value/i);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM billing_ledger_min WHERE txn_id = 'PAY-TRANSIENT'").get().n, 0);

  close(db);
  const afterRestart = open();
  assert.deepEqual(job(afterRestart, seq), previous);
  const retryAt = Date.parse(previous.next_attempt_at);
  await runErasureJob(afterRestart, stripeCfg, { now: retryAt - 1, fetchImpl: noFetch });
  assert.equal(cancellations, 1);
  await runErasureJob(afterRestart, stripeCfg, { now: retryAt, fetchImpl: stripe.fetchImpl });
  assert.equal(cancellations, 2);
  assert.equal(user(afterRestart, 'TRANSIENT'), undefined);
  assert.equal(deletion(afterRestart, seq).status, 'erased');
  assert.equal(job(afterRestart, seq).state, 'completed');
  assert.equal(afterRestart.prepare("SELECT COUNT(*) AS n FROM billing_ledger_min WHERE txn_id = 'PAY-TRANSIENT'").get().n, 1);
  await runErasureJob(afterRestart, stripeCfg, { now: retryAt + DAY_MS, fetchImpl: noFetch });
  assert.deepEqual(foreignKeys(afterRestart), []);
});

test('overlapping drains on two SQLite connections claim a paid account once while making progress on other accounts', async (t) => {
  const { runErasureJob } = worker();
  const { db, open } = fixture(t);
  const db2 = open();
  const customerId = 'cus_qaconcurrent';
  const subscriptionId = 'sub_qaconcurrent';
  const seq = addAccount(db, 'CONCURRENT-FIRST', { requested: nowDue, customerId, policy: 'billing' });
  addSubscription(db, 'CONCURRENT-FIRST', subscriptionId);
  addPayment(db, 'CONCURRENT-FIRST', 'PAY-CONCURRENT');
  const { promise: entered, resolve: signalEntered } = Promise.withResolvers();
  const { promise: release, resolve: unblock } = Promise.withResolvers();
  const stripe = mockStripe({ customerId, subscriptionId, onCancel: async done => {
    signalEntered();
    await release;
    return done('canceled');
  } });
  const leader = runErasureJob(db, stripeCfg, { now: NOW, fetchImpl: stripe.fetchImpl });
  try {
    await Promise.race([entered, leader.then(() => assert.fail('A drain completed before claiming its Stripe subscription'))]);
    assert.equal(job(db2, seq).state, 'processing');
    const other = addAccount(db2, 'CONCURRENT-SECOND', { requested: nowDue });
    await runErasureJob(db2, stripeCfg, { now: NOW, fetchImpl: noFetch });
    assert.equal(deletion(db2, other).status, 'erased');
    assert.equal(user(db2, 'CONCURRENT-FIRST').status, 'delete_pending');
  } finally {
    unblock();
    await leader;
  }
  assert.equal(stripe.calls.filter(call => call.method === 'DELETE').length, 1);
  assert.equal(deletion(db2, seq).status, 'erased');
  assert.equal(job(db2, seq).state, 'completed');
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM billing_ledger_min WHERE txn_id = 'PAY-CONCURRENT'").get().n, 1);
  assert.deepEqual(foreignKeys(db2), []);
});

test('repeated transient errors stop at a finite retry count until an explicit operator retry', async (t) => {
  const { runErasureJob, retryErasure } = worker();
  const { db } = fixture(t);
  const customerId = 'cus_qabounded';
  const subscriptionId = 'sub_qabounded';
  const seq = addAccount(db, 'BOUNDED', { requested: nowDue, customerId, policy: 'billing' });
  addSubscription(db, 'BOUNDED', subscriptionId);
  addPayment(db, 'BOUNDED', 'PAY-BOUNDED');
  let shouldSucceed = false;
  const stripe = mockStripe({ customerId, subscriptionId, onCancel: done => shouldSucceed
    ? done('canceled')
    : Response.json({ error: { message: 'do not expose me@example.test' } }, { status: 503 }) });
  let time = NOW;
  let exhausted;
  for (let count = 1; count <= 12; count++) {
    await runErasureJob(db, stripeCfg, { now: time, fetchImpl: stripe.fetchImpl });
    const current = job(db, seq);
    assert.equal(current.attempts, count);
    if (current.state === 'manual_review') {
      exhausted = current;
      break;
    }
    assert.equal(current.state, 'retry_pending');
    const next = Date.parse(current.next_attempt_at);
    if (count === 1) assert.ok(next >= time);
    else assert.ok(next > time);
    time = next;
  }
  assert.ok(exhausted && exhausted.attempts >= 2, 'Repeated transient errors must eventually require an operator');
  assert.doesNotMatch(JSON.stringify(exhausted), /do not expose|me@example\.test/i);
  assert.equal(user(db, 'BOUNDED').status, 'delete_pending');
  time += 8 * DAY_MS;
  await runErasureJob(db, stripeCfg, { now: time, fetchImpl: noFetch });
  assert.deepEqual(job(db, seq), exhausted);
  assert.equal(retryErasure(db, seq, time), true);
  assert.equal(job(db, seq).state, 'retry_pending');
  assert.equal(retryErasure(db, seq, time), false);
  shouldSucceed = true;
  await runErasureJob(db, stripeCfg, { now: time, fetchImpl: stripe.fetchImpl });
  assert.equal(deletion(db, seq).status, 'erased');
  assert.equal(job(db, seq).state, 'completed');
  assert.equal(user(db, 'BOUNDED'), undefined);
});

test('a worker restart honors an outstanding lease and confirms an already canceled Stripe subscription without canceling twice', async (t) => {
  const { runErasureJob } = worker();
  const { db, open, close } = fixture(t);
  const customerId = 'cus_qalease';
  const subscriptionId = 'sub_qalease';
  const leaseEnds = NOW + 5 * 60 * 1000;
  const seq = addAccount(db, 'LEASE-RESTART', { requested: nowDue, customerId, policy: 'billing' });
  addSubscription(db, 'LEASE-RESTART', subscriptionId);
  addPayment(db, 'LEASE-RESTART', 'PAY-LEASE');
  db.prepare("UPDATE account_deletions SET status = 'erasing' WHERE seq = ?").run(seq);
  db.prepare(`INSERT INTO account_erasure_jobs (deletion_seq,state,stage,attempts,lease_token,lease_until,updated_at)
              VALUES (?, 'processing', 'stripe', 1, 'interrupted-worker-lease', ?, ?)`)
    .run(seq, iso(leaseEnds), iso(NOW));
  close(db);

  const restarted = open();
  await runErasureJob(restarted, stripeCfg, { now: leaseEnds - 1, fetchImpl: noFetch });
  assert.equal(job(restarted, seq).attempts, 1);
  assert.equal(job(restarted, seq).state, 'processing');
  let read = 0;
  await runErasureJob(restarted, stripeCfg, { now: leaseEnds, fetchImpl: async (input, init) => {
    assert.equal(new URL(input).pathname, `/v1/subscriptions/${subscriptionId}`);
    assert.equal(init?.method || 'GET', 'GET', 'The already canceled subscription must only be read');
    read++;
    return Response.json({ id: subscriptionId, customer: customerId, status: 'canceled' });
  } });
  assert.equal(read, 1);
  assert.equal(deletion(restarted, seq).status, 'erased');
  assert.equal(job(restarted, seq).attempts, 2);
  assert.equal(job(restarted, seq).state, 'completed');
  assert.equal(user(restarted, 'LEASE-RESTART'), undefined);
  assert.deepEqual(foreignKeys(restarted), []);
});

test('a confirmed Stripe cancellation is checkpointed when the subsequent local SQL transaction fails', async (t) => {
  const { runErasureJob } = worker();
  const { db, open, close } = fixture(t);
  const customerId = 'cus_qacheckpoint';
  const subscriptionId = 'sub_qacheckpoint';
  const seq = addAccount(db, 'CHECKPOINT', { requested: nowDue, customerId, policy: 'billing' });
  addSubscription(db, 'CHECKPOINT', subscriptionId);
  addPayment(db, 'CHECKPOINT', 'PAY-CHECKPOINT');
  const stripe = mockStripe({ customerId, subscriptionId, onCancel: done => done('canceled') });
  db.exec(`CREATE TRIGGER qa_checkpoint_fail BEFORE DELETE ON users WHEN OLD.id = 'CHECKPOINT'
           BEGIN SELECT RAISE(ABORT, 'discarded local transaction'); END;`);
  await runErasureJob(db, stripeCfg, { now: NOW, fetchImpl: stripe.fetchImpl });
  assert.equal(stripe.calls.filter(call => call.method === 'DELETE').length, 1);
  assert.equal(job(db, seq).state, 'retry_pending');
  assert.equal(job(db, seq).stage, 'local');
  assert.equal(job(db, seq).last_error_code, 'local_transaction_failed');
  assert.equal(user(db, 'CHECKPOINT').status, 'delete_pending');
  assert.deepEqual(db.prepare('SELECT * FROM billing_ledger_min').all(), []);
  close(db);

  const restarted = open();
  restarted.exec('DROP TRIGGER qa_checkpoint_fail');
  const retryAt = Date.parse(job(restarted, seq).next_attempt_at);
  await runErasureJob(restarted, stripeCfg, { now: retryAt, fetchImpl: noFetch });
  assert.equal(job(restarted, seq).state, 'completed');
  assert.equal(deletion(restarted, seq).status, 'erased');
  assert.equal(restarted.prepare("SELECT COUNT(*) AS n FROM billing_ledger_min WHERE txn_id = 'PAY-CHECKPOINT'").get().n, 1);
  assert.deepEqual(foreignKeys(restarted), []);
});

test('a remote ownership mismatch enters manual review and never cancels or changes either account', async (t) => {
  const { runErasureJob } = worker();
  const { db } = fixture(t);
  const seq = addAccount(db, 'STRIPE-A', { requested: nowDue, customerId: 'cus_qasafea', policy: 'billing' });
  addAccount(db, 'STRIPE-B', { customerId: 'cus_qasafeb' });
  const subscriptionId = 'sub_qaremoteowner';
  addSubscription(db, 'STRIPE-A', subscriptionId);
  addSubscription(db, 'STRIPE-B', 'sub_qasafeb');
  addInvoice(db, 'in_qasafeb', 'sub_qasafeb', 'cus_qasafeb');
  const bInvoices = rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_qasafeb']);
  const bSubscriptions = rowsByIds(db, 'subscriptions', ['ROW-sub_qasafeb']);
  let cancelRequests = 0;
  const stripe = mockStripe({ customerId: 'cus_qasafeb', subscriptionId, onCancel: () => {
    cancelRequests++;
    throw new Error('The wrong customer must never be canceled');
  } });
  await runErasureJob(db, stripeCfg, { now: NOW, fetchImpl: stripe.fetchImpl });
  assert.equal(cancelRequests, 0);
  assert.equal(job(db, seq).state, 'manual_review');
  assert.equal(job(db, seq).last_error_code, 'ambiguous_stripe_owner');
  assert.equal(user(db, 'STRIPE-A').status, 'delete_pending');
  assert.equal(user(db, 'STRIPE-B').status, 'active');
  assert.deepEqual(rowsByIds(db, 'stripe_pending_invoices', ['ROW-in_qasafeb']), bInvoices);
  assert.deepEqual(rowsByIds(db, 'subscriptions', ['ROW-sub_qasafeb']), bSubscriptions);
  assert.deepEqual(foreignKeys(db), []);
});

function seedExistingDeletion(db, id, requested) {
  const time = iso(requested);
  const next = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM account_deletions').get().next;
  db.prepare("UPDATE users SET status = 'delete_pending', delete_requested_at = ? WHERE id = ?").run(time, id);
  return Number(db.prepare(`INSERT INTO account_deletions (id,user_id,requested_at,restore_by,policy,status,created_at,updated_at)
                            VALUES (?, ?, ?, ?, 'none', 'pending', ?, ?)`)
    .run(`DEL-${String(next).padStart(6, '0')}`, id, time, iso(requested + RESTORE_WINDOW_MS), time, time).lastInsertRowid);
}

const apiFixture = () => require(path.join(backendRoot, 'test', 'helpers')).testApp;

test('public cancellation and sign-in honor the exact 30-day deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const app = await apiFixture()({ config: { ...cfg, nodeEnv: 'test', devLoginCode: '150204' } });
  t.after(() => app.close());

  const before = app.loginAs('before-deletion-deadline@example.test');
  const previous = seedExistingDeletion(app.db, before.user.id, NOW - RESTORE_WINDOW_MS + 1);
  const restored = await app.request('POST', '/api/me/delete/cancel', {}, { cookie: before.cookie });
  assert.equal(restored.status, 200);
  assert.equal(deletion(app.db, previous).status, 'restored');
  assert.equal(user(app.db, before.user.id).status, 'active');

  const loginBefore = app.loginAs('sign-in-before-deletion-deadline@example.test');
  const loginPrevious = seedExistingDeletion(app.db, loginBefore.user.id, NOW - RESTORE_WINDOW_MS + 1);
  const signInBefore = await app.request('POST', '/api/auth/verify', { email: loginBefore.user.email, code: '150204' });
  assert.equal(signInBefore.status, 200);
  assert.equal((await signInBefore.json()).restored, true);
  assert.equal(deletion(app.db, loginPrevious).status, 'restored');

  const at = app.loginAs('at-deletion-deadline@example.test');
  const due = seedExistingDeletion(app.db, at.user.id, NOW - RESTORE_WINDOW_MS);
  const cancel = await app.request('POST', '/api/me/delete/cancel', {}, { cookie: at.cookie });
  assert.equal(cancel.ok, false);
  assert.equal(user(app.db, at.user.id).status, 'delete_pending');
  assert.equal(deletion(app.db, due).status, 'pending');

  const end = app.loginAs('after-deletion-deadline@example.test');
  const expired = seedExistingDeletion(app.db, end.user.id, NOW - RESTORE_WINDOW_MS - 1);
  const signIn = await app.request('POST', '/api/auth/verify', { email: end.user.email, code: '150204' });
  assert.equal(signIn.ok, false);
  assert.equal(signIn.headers.has('set-cookie'), false);
  assert.equal(user(app.db, end.user.id).status, 'delete_pending');
  assert.equal(deletion(app.db, expired).status, 'pending');
});

test('erasure review visibility is redacted and only a permitted operator can requeue a manual hold', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const app = await apiFixture()({ config: cfg });
  t.after(() => app.close());
  const email = 'erasure-private-customer@example.test';
  const held = app.loginAs(email);
  const seq = seedExistingDeletion(app.db, held.user.id, nowDue);
  app.db.prepare("UPDATE account_deletions SET status = 'failed' WHERE seq = ?").run(seq);
  app.db.prepare(`INSERT INTO account_erasure_jobs (deletion_seq,state,stage,attempts,last_error_code,updated_at)
                  VALUES (?, 'manual_review', 'stripe', 5, 'stripe_unavailable', ?)`)
    .run(seq, iso(NOW));
  const support = app.loginStaffAs('erasure-support@example.test', {}, ['customer_support']);
  const reader = app.loginStaffAs('erasure-audit-reader@example.test', {}, ['technical']);
  const director = app.loginStaffAs('erasure-operator@example.test', {}, ['project_director']);
  const url = '/api/staff/audit/erasures';
  assert.ok([401, 403].includes((await app.request('GET', url)).status));
  assert.equal((await app.request('GET', url, undefined, { cookie: support.cookie })).status, 403);
  const listing = await app.request('GET', url, undefined, { cookie: reader.cookie });
  assert.equal(listing.status, 200);
  assert.match(listing.headers.get('cache-control'), /no-store/);
  const payload = await listing.text();
  assert.match(payload, /manual_review/);
  assert.match(payload, /stripe_unavailable/);
  assert.ok(!payload.includes(email));
  assert.ok(!payload.includes(held.user.id));
  assert.ok(!payload.includes(held.cookie));
  const retryUrl = `${url}/${seq}/retry`;
  const denied = await app.request('POST', retryUrl, {}, { cookie: reader.cookie });
  assert.equal(denied.status, 403);
  assert.equal(job(app.db, seq).state, 'manual_review');
  const accepted = await app.request('POST', retryUrl, {}, { cookie: director.cookie });
  assert.equal(accepted.ok, true);
  assert.equal(job(app.db, seq).state, 'retry_pending');
  assert.equal(user(app.db, held.user.id).status, 'delete_pending');
  const audit = app.db.prepare("SELECT actor_id,target_id FROM audit_log WHERE action = 'account_erasure_requeue'").all();
  assert.deepEqual(audit, [{ actor_id: director.staff.id, target_id: String(seq) }]);

  const { runErasureJob } = worker();
  await runErasureJob(app.db, cfg, { now: NOW, fetchImpl: noFetch });
  assert.equal(job(app.db, seq).state, 'completed');
  const second = await app.request('POST', retryUrl, {}, { cookie: director.cookie });
  assert.equal(second.ok, false);
});
