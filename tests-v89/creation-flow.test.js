'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { testApp } = require('./helpers');
const { overview } = require('../src/analytics/traffic');

test('creation journey deduplicates anonymous stages and excludes private input from storage', async () => {
  const app = await testApp();
  const endpoint = '/api/analytics/creation-flow';
  const flowId = 'f405034b-fd41-4364-8fec-283cb19ced35';
  try {
    const send = body => app.request('POST', endpoint, { flowId, ...body });
    assert.equal((await send({ events:['home_view','editor_open'], extra:'private fixture text' })).status, 200);
    assert.equal((await send({ events:['editor_open','first_card_add'] })).status, 200);
    assert.equal((await send({ events:['private fixture text'] })).status, 400);
    assert.equal((await send({ flowId:'account-id', events:['first_save'] })).status, 400);
    const rows = app.db.prepare('SELECT * FROM creation_flow_events ORDER BY rowid').all();
    assert.deepEqual(rows.map(row => row.event), ['home_view','editor_open','first_card_add']);
    assert.deepEqual(Object.keys(rows[0]), ['flow_id','event','seen_at']);
    const old = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    app.db.prepare('UPDATE creation_flow_events SET seen_at=?').run(old);
    const window = { fromIso: new Date(Date.now() - 86400000).toISOString(), toIso: new Date(Date.now()+60000).toISOString() };
    const result = overview(app.db, window);
    assert.equal(result.views, 0);
    assert.deepEqual(result.creationFlow.find(row=>row.event==='first_card_add'), {event:'first_card_add',n:1,inactive:1});
  } finally { await app.close(); }
});

test('creation journey honors authenticated analytics opt-out', async () => {
  const app = await testApp();
  try {
    const visitor = app.loginAs('creation-opt-out@example.test');
    app.db.prepare('UPDATE users SET analytics_opt_out=1 WHERE id=?').run(visitor.user.id);
    const response = await app.request('POST','/api/analytics/creation-flow', {
      flowId:'e3902d6c-b99c-4e7c-a9a4-529fff22b197', events:['first_save']
    }, { cookie:visitor.cookie });
    assert.equal(response.status,200);
    assert.equal((await response.json()).dropped,true);
    assert.equal(app.db.prepare('SELECT count(*) AS n FROM creation_flow_events').get().n,0);
  } finally { await app.close(); }
});
