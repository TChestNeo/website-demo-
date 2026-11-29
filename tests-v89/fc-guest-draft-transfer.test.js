'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const test = require('node:test');
const { testApp } = require('./helpers');
const { PART_BYTES } = require('../src/fc-content-transfer');

const transferPath = '/api/drafts/fluidcanvas/guest-transfer/';
const draftsPath = '/api/drafts/fluidcanvas/';
const newWork = () => randomBytes(16).toString('hex');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('concurrent confirmations make one account-scoped private draft and later attempts do not overwrite it', async t => {
  const app = await testApp();
  t.after(app.close);
  const owner = app.loginAs('transfer-owner@example.test');
  const other = app.loginAs('transfer-other@example.test');
  const work = newWork();
  const url = transferPath + work;
  const data = { title: 'Starharbor', cards: [{ id: 'constitution', type: 'content', content: 'Private notes' }] };
  const submitted = { ...data, lastSaved: 'from-local', _cloudSync: { revision: 10 } };
  const confirm = (account, draft = submitted) => app.request('POST', url, { data: draft }, account);

  assert.equal((await confirm(undefined)).status, 401);
  assert.equal((await app.request('GET', url, undefined, owner)).status, 404);
  assert.equal((await app.request('POST', url + '?owner=' + owner.user.id, { data }, other)).status, 403);
  assert.equal((await confirm(owner, { title: 'Invalid' })).status, 400);
  assert.equal((await confirm(owner, { cards: [{ ...data.cards[0], cardBgColor: '#ffaa00' }] })).status, 403);
  assert.equal(app.db.prepare('SELECT count(*) FROM fluidcanvas_drafts').pluck().get(), 0);
  assert.equal(app.db.prepare('SELECT count(*) FROM fc_guest_draft_transfers').pluck().get(), 0);

  const responses = await Promise.all(Array.from({ length: 12 }, () => confirm(owner)));
  const receipts = await Promise.all(responses.map(response => {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    return response.json();
  }));
  assert.equal(receipts.filter(receipt => receipt.created).length, 1);
  assert.equal(new Set(receipts.map(receipt => receipt.draftId)).size, 1);
  const [first] = receipts;
  const draftUrl = draftsPath + encodeURIComponent(first.draftId);
  const getOwnerDraft = async () => (await (await app.request('GET', draftUrl + '?sync=1', undefined, owner)).json());
  const original = await getOwnerDraft();
  assert.deepEqual(original.data, data);
  assert.equal(app.db.prepare('SELECT storage_v FROM fluidcanvas_drafts').pluck().get(), 1);
  assert.equal((await app.request('GET', url, undefined, other)).status, 404);
  assert.equal((await app.request('GET', draftUrl, undefined, other)).status, 404);

  const edit = await app.request('PATCH', draftUrl, { requestId: randomUUID(), baseRevision: original.revision,
    baseHash: original.hash, patch: { fields: { set: { title: 'Authorized user edit' } } } }, owner);
  assert.equal(edit.status, 200);
  const retry = await (await confirm(owner, { ...submitted, title: 'Different stale snapshot' })).json();
  assert.deepEqual(retry, { draftId: first.draftId, created: false });
  assert.equal((await getOwnerDraft()).data.title, 'Authorized user edit');

  const independent = await app.request('POST', transferPath + newWork(), { data }, owner);
  assert.equal(independent.status, 200);
  assert.notEqual((await independent.json()).draftId, first.draftId);
  const otherReceipt = await (await confirm(other, { ...data, title: 'Other account’s private canvas' })).json();
  assert.notEqual(otherReceipt.draftId, first.draftId);
  assert.equal((await app.request('GET', draftsPath + encodeURIComponent(otherReceipt.draftId), undefined, owner)).status, 404);
  assert.equal((await (await app.request('GET', url, undefined, other)).json()).draftId, otherReceipt.draftId);
  assert.equal(app.db.prepare('SELECT count(*) FROM fc_guest_draft_transfers').pluck().get(), 3);
  assert.equal(app.db.prepare('SELECT count(*) FROM articles').pluck().get(), 0);

  assert.equal((await app.request('DELETE', draftUrl, undefined, owner)).status, 200);
  assert.equal((await confirm(owner)).status, 410);
  assert.equal((await app.request('GET', url, undefined, owner)).status, 410);
  const visible = await (await app.request('GET', draftsPath, undefined, owner)).json();
  assert.equal(visible.drafts.length, 1);
});

test('chunked guest transfer is atomic, resumes interrupted uploads, and replays the receipt after staging is gone', async t => {
  const app = await testApp();
  t.after(app.close);
  const owner = app.loginAs('transfer-large@example.test');
  const other = app.loginAs('transfer-unrelated@example.test');
  const url = transferPath + newWork();
  const uploadId = randomUUID();
  const uploadPath = url + '/uploads/' + uploadId;
  const data = { title: 'Large guest timeline', cards: [{ id: 'timeline', type: 'content', content: '航'.repeat(1_500_000) }] };
  const payload = Buffer.from(JSON.stringify({ data }));
  const parts = Array.from({ length: Math.ceil(payload.length / PART_BYTES) }, (_, index) => payload.subarray(index * PART_BYTES, (index + 1) * PART_BYTES));
  const manifest = { id: uploadId, parts: parts.length, bytes: payload.length, sha256: sha256(payload) };
  const checkParts = async account => (await (await app.request('GET', uploadPath, undefined, account)).json());
  const commit = () => app.request('POST', url, { upload: manifest }, owner);

  async function upload(index) {
    const bytes = parts[index];
    const response = await fetch(app.base + uploadPath + '/' + index + '?sha256=' + sha256(bytes), {
      method: 'PUT', body: bytes, headers: { Cookie: owner.cookie, 'Content-Type': 'application/octet-stream' },
    });
    assert.equal(response.status, 200);
  }

  await upload(0);
  assert.deepEqual((await checkParts(owner)).parts.map(part => part.index), [0]);
  assert.deepEqual((await checkParts(other)).parts, []);
  assert.equal((await commit()).status, 409);
  assert.equal(app.db.prepare('SELECT count(*) FROM fluidcanvas_drafts').pluck().get(), 0);
  await Promise.all(parts.slice(1).map((_, index) => upload(index + 1)));
  const [a, b] = await Promise.all([commit(), commit()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const first = await a.json();
  const second = await b.json();
  assert.equal(first.draftId, second.draftId);
  assert.notEqual(first.created, second.created);
  assert.deepEqual(await checkParts(owner), { parts: [], committed: true });
  assert.equal((await (await commit()).json()).draftId, first.draftId);
  const saved = await (await app.request('GET', draftsPath + encodeURIComponent(first.draftId), undefined, owner)).json();
  assert.deepEqual(saved.draft.data, data);
  assert.deepEqual(app.db.pragma('foreign_key_check'), []);
});
