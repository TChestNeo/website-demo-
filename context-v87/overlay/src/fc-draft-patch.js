'use strict';

const { createHash } = require('node:crypto');
const { HttpError } = require('./http');

const ID = /^[a-zA-Z0-9_:-]{1,100}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const TOP_CONTROLLED = new Set(['cards', 'lastSaved', '_cloudSync']);
const CARD_CONTROLLED = new Set(['id']);

function hash(text) {
  return createHash('sha256').update(text).digest('hex');
}

function object(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function bad(message) {
  throw new HttpError('VALIDATION', message);
}

function keyAllowed(key, controlled) {
  return key.length > 0 && key.length <= 140 && !RESERVED.has(key) && !controlled.has(key);
}

function fields(original, delta, controlled) {
  if (!object(delta) || Object.keys(delta).some((key) => key !== 'set' && key !== 'unset')) bad('Invalid field delta.');
  const set = delta.set === undefined ? {} : delta.set;
  const unset = delta.unset === undefined ? [] : delta.unset;
  if (!object(set) || !Array.isArray(unset) || Object.keys(set).length + unset.length > 300 ||
      Object.keys(set).some((key) => !keyAllowed(key, controlled)) ||
      unset.some((key) => typeof key !== 'string' || !keyAllowed(key, controlled) || Object.hasOwn(set, key))) {
    bad('Invalid draft field.');
  }
  const next = { ...original };
  for (const key of unset) delete next[key];
  for (const [key, value] of Object.entries(set)) next[key] = value;
  return next;
}

function cardPlan(ids, delta) {
  if (!object(delta)) bad('Invalid card delta.');
  if (Object.hasOwn(delta, 'replace')) {
    if (Object.keys(delta).length !== 1 || !Array.isArray(delta.replace) ||
      delta.replace.some((card) => !object(card))) bad('Invalid card replacement.');
    return { replace: delta.replace };
  }
  if (Object.keys(delta).some((key) => !['delete', 'add', 'update', 'order'].includes(key))) bad('Invalid card delta.');
  const removed = delta.delete ?? [];
  const inserted = delta.add ?? [];
  const updated = delta.update ?? [];
  const order = delta.order;
  if (![removed, inserted, updated].every(Array.isArray) ||
    (order !== undefined && !Array.isArray(order))) bad('Invalid card operations.');
  const indexed = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || !ID.test(id) || indexed.has(id)) bad('Legacy card order requires a replacement.');
    indexed.add(id);
  }
  const touched = new Set();
  function touch(id) {
    if (typeof id !== 'string' || !ID.test(id) || touched.has(id)) bad('Invalid or duplicate card ID.');
    touched.add(id);
  }
  for (const id of removed) {
    touch(id);
    if (!indexed.delete(id)) bad('Cannot remove an unknown card.');
  }
  for (const entry of inserted) {
    if (!object(entry)) bad('Invalid card.');
    touch(entry.id);
    if (indexed.has(entry.id)) bad('Card already exists.');
    indexed.add(entry.id);
  }
  for (const entry of updated) {
    if (!object(entry)) bad('Invalid card update.');
    touch(entry.id);
    if (!indexed.has(entry.id)) bad('Cannot update an unknown card.');
  }
  if (order !== undefined) {
    const unique = new Set(order);
    if (unique.size !== order.length || unique.size !== indexed.size || order.some((id) => !indexed.has(id))) bad('Card order does not match the draft.');
  }
  return { removed, inserted, updated, order: order ?? [...indexed] };
}

function documentFields(original, patch) {
  if (!object(patch) || Object.keys(patch).some((key) => key !== 'fields' && key !== 'cards')) bad('Invalid draft patch.');
  const next = fields(original || {}, patch.fields ?? {}, TOP_CONTROLLED);
  delete next.lastSaved;
  delete next._cloudSync;
  return next;
}

function cardFields(card, delta) {
  return fields(card, delta, CARD_CONTROLLED);
}

function applyPatch(original, patch) {
  const next = documentFields(original, patch);
  if (patch.cards === undefined) return next;
  const cards = Array.isArray(original?.cards) ? original.cards : [];
  const plan = cardPlan(cards.map((card) => card?.id), patch.cards);
  if (plan.replace) {
    next.cards = plan.replace;
    return next;
  }
  const indexed = new Map(cards.map((card) => [card.id, card]));
  for (const entry of plan.inserted) indexed.set(entry.id, entry);
  for (const entry of plan.updated) indexed.set(entry.id, cardFields(indexed.get(entry.id), entry.delta));
  next.cards = plan.order.map((id) => indexed.get(id));
  return next;
}

module.exports = { hash, object, applyPatch, cardPlan, cardFields, documentFields, cardId: (value) => typeof value === 'string' && ID.test(value) };
