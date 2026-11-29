'use strict';

const { createHash } = require('node:crypto');
const { hash, object, cardId, cardPlan, cardFields, documentFields } = require('./fc-draft-patch');

const stores = new WeakMap();
const extensionRelated = (card) => Boolean(card?.type === 'extension' || card?.type === 'stats' && card.statsConfig?.extension);

function storedCard(value) {
  const text = JSON.stringify(value);
  return { value, text, content_hash: hash(text), content_bytes: Buffer.byteLength(text),
    extension_related: Number(extensionRelated(value)) };
}

function fingerprint(metadata, order, entries) {
  const digest = createHash('sha256').update('fc-draft-card-storage-v1\n').update(metadata).update('\n');
  let bytes = Buffer.byteLength(metadata) + Math.max(0, order.length - 1);
  for (const id of order) {
    const entry = entries.get(id);
    if (!entry) throw new Error('Draft card index is incomplete');
    bytes += entry.content_bytes;
    digest.update(id).update(':').update(entry.content_hash).update('\n');
  }
  return { hash: digest.digest('hex'), bytes };
}

function canSegment(doc) {
  if (!Array.isArray(doc.cards)) return false;
  const ids = new Set();
  for (const card of doc.cards) {
    if (!object(card) || !cardId(card.id) || ids.has(card.id)) return false;
    ids.add(card.id);
  }
  return true;
}

function createDraftStorage(db) {
  if (stores.has(db)) return stores.get(db);
  const recordFor = db.prepare('SELECT * FROM fluidcanvas_drafts WHERE user_id=? AND doc_id=?');
  const payloadFor = db.prepare('SELECT metadata,card_order FROM fc_draft_payloads WHERE user_id=? AND doc_id=?');
  const fullCards = db.prepare('SELECT card_id,content FROM fc_draft_cards WHERE user_id=? AND doc_id=?');
  const oneCard = db.prepare('SELECT content FROM fc_draft_cards WHERE user_id=? AND doc_id=? AND card_id=?').pluck();
  const extensionCards = db.prepare('SELECT card_id,content FROM fc_draft_cards WHERE user_id=? AND doc_id=? AND extension_related=1');
  const cardIndex = db.prepare(`SELECT card_id,content_hash,content_bytes,extension_related
    FROM fc_draft_cards INDEXED BY idx_fc_draft_card_digests WHERE user_id=? AND doc_id=?`);
  const saveRow = db.prepare(`INSERT INTO fluidcanvas_drafts
    (user_id,doc_id,data,version,size_bytes,updated_at,extension_deps,sync_hash,sync_deleted,storage_v)
    VALUES(?,?,?,?,?,?,?,?,0,?)
    ON CONFLICT(user_id,doc_id) DO UPDATE SET data=excluded.data,version=excluded.version,
      size_bytes=excluded.size_bytes,updated_at=excluded.updated_at,extension_deps=excluded.extension_deps,
      sync_hash=excluded.sync_hash,sync_deleted=0,storage_v=excluded.storage_v`);
  const payloadWrite = db.prepare(`INSERT INTO fc_draft_payloads VALUES (?,?,?,?)
    ON CONFLICT(user_id,doc_id) DO UPDATE SET metadata=excluded.metadata,card_order=excluded.card_order
    WHERE metadata<>excluded.metadata OR card_order<>excluded.card_order`);
  const cardWrite = db.prepare(`INSERT INTO fc_draft_cards
    (user_id,doc_id,card_id,content_hash,content_bytes,extension_related,content) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id,doc_id,card_id) DO UPDATE SET content=excluded.content,
      content_hash=excluded.content_hash,content_bytes=excluded.content_bytes,extension_related=excluded.extension_related`);
  const removeCard = db.prepare('DELETE FROM fc_draft_cards WHERE user_id=? AND doc_id=? AND card_id=?');
  const removePayload = db.prepare('DELETE FROM fc_draft_payloads WHERE user_id=? AND doc_id=?');
  const keys = (row) => [row.user_id, row.doc_id];

  function payload(row) {
    const value = payloadFor.get(...keys(row));
    if (!value) throw new Error('Draft card payload is missing');
    return value;
  }

  function read(row) {
    if (!row) return null;
    if (row.storage_v !== 1) return JSON.parse(row.data);
    const { metadata, card_order: order } = payload(row);
    const document = JSON.parse(metadata);
    const entries = new Map(fullCards.all(...keys(row)).map((entry) => [entry.card_id, entry.content]));
    document.cards = JSON.parse(order).map((id) => {
      if (!entries.has(id)) throw new Error('Draft card payload is incomplete');
      return JSON.parse(entries.get(id));
    });
    return document;
  }

  function getCard(row, id) {
    if (!row || row.sync_deleted) return undefined;
    if (row.storage_v !== 1) return read(row)?.cards?.find?.((card) => card?.id === id);
    const text = oneCard.get(...keys(row), id);
    return text ? JSON.parse(text) : undefined;
  }

  function whole(row, doc, text) {
    if (!canSegment(doc)) {
      text ??= JSON.stringify(doc);
      return { storage: 0, text, hash: hash(text), bytes: Buffer.byteLength(text) };
    }
    const meta = JSON.stringify({ ...doc, cards: [] });
    const old = new Map(row?.storage_v === 1 ? cardIndex.all(...keys(row)).map((entry) => [entry.card_id, entry]) : []);
    const entries = new Map();
    const changed = new Map();
    for (const value of doc.cards) {
      const entry = storedCard(value);
      if (old.get(value.id)?.content_hash !== entry.content_hash) changed.set(value.id, entry);
      entries.set(value.id, entry);
      old.delete(value.id);
    }
    const order = [...entries.keys()];
    return { storage: 1, meta, orderText: JSON.stringify(order), changed, removed: [...old.keys()],
      ...fingerprint(meta, order, entries) };
  }

  function incremental(row, patch) {
    const old = payload(row);
    const previous = JSON.parse(old.metadata);
    const document = documentFields(previous, patch);
    const order = JSON.parse(old.card_order);
    const plan = patch.cards === undefined ? { order, removed: [], inserted: [], updated: [] } : cardPlan(order, patch.cards);
    if (plan.replace) return null;
    const entries = new Map(cardIndex.all(...keys(row)).map((entry) => [entry.card_id, entry]));
    const changed = new Map();
    const afterCards = [];
    const beforeCards = [];
    let extensionChanged = false;
    let cardWriteBytes = 0;
    for (const id of plan.removed) {
      if (entries.get(id)?.extension_related) extensionChanged = true;
      cardWriteBytes += entries.get(id)?.content_bytes || 0;
      entries.delete(id);
    }
    for (const value of plan.inserted) {
      const entry = storedCard(value);
      if (entry.extension_related) extensionChanged = true;
      entries.set(value.id, entry);
      changed.set(value.id, entry);
      cardWriteBytes += entry.content_bytes;
      afterCards.push(value);
    }
    for (const { id, delta } of plan.updated) {
      const prior = getCard(row, id);
      if (!prior || !entries.has(id)) throw new Error('Draft card payload is incomplete');
      const entry = storedCard(cardFields(prior, delta));
      if (entries.get(id).content_hash === entry.content_hash) continue;
      if (entry.extension_related || entries.get(id).extension_related) extensionChanged = true;
      cardWriteBytes += entry.content_bytes + entries.get(id).content_bytes;
      entries.set(id, entry);
      changed.set(id, entry);
      beforeCards.push(prior);
      afterCards.push(entry.value);
    }
    const meta = JSON.stringify(document);
    const orderText = JSON.stringify(plan.order);
    if (old.metadata !== meta) cardWriteBytes += Buffer.byteLength(meta) + Buffer.byteLength(old.metadata);
    if (old.card_order !== orderText) {
      cardWriteBytes += Buffer.byteLength(orderText) + Buffer.byteLength(old.card_order);
      extensionChanged ||= [...entries.values()].some((entry) => entry.extension_related);
    }
    let extensions;
    if (extensionChanged) {
      const before = extensionCards.all(...keys(row)).map((card) => JSON.parse(card.content));
      const prior = new Map(before.map((card) => [card.id, card]));
      extensions = { before, after: plan.order.filter((id) => entries.get(id)?.extension_related)
        .map((id) => changed.get(id)?.value || prior.get(id)) };
    }
    return { storage: 1, meta, orderText, changed, removed: plan.removed, changeBytes: cardWriteBytes,
      policyBefore: { ...previous, cards: beforeCards }, policyAfter: { ...document, cards: afterCards }, extensions,
      ...fingerprint(meta, plan.order, entries) };
  }

  function write(userId, docId, model, version, updatedAt, deps, syncHash, oldRow) {
    saveRow.run(userId, docId, model.storage ? '{}' : model.text, version, model.bytes, updatedAt,
      JSON.stringify(deps), syncHash, model.storage);
    if (!model.storage) {
      if (oldRow?.storage_v === 1) removePayload.run(userId, docId);
      return;
    }
    payloadWrite.run(userId, docId, model.meta, model.orderText);
    for (const id of model.removed) removeCard.run(userId, docId, id);
    for (const [id, card] of model.changed) {
      cardWrite.run(userId, docId, id, card.content_hash, card.content_bytes, card.extension_related, card.text);
    }
  }

  const store = { recordFor, read, getCard, whole, incremental, write, removePayload };
  stores.set(db, store);
  return store;
}

module.exports = { createDraftStorage };
