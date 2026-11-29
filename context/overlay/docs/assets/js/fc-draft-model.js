(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FCDraftModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const idPattern = /^[a-zA-Z0-9_:-]{1,100}$/;
  const object = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;

  function same(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, index) => same(value, b[index]));
    if (!object(a) || !object(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }

  function clean(data) {
    if (!object(data)) return null;
    const { lastSaved, _cloudSync, ...draft } = data;
    return draft;
  }

  function fieldDelta(before, after, omit = []) {
    const set = Object.create(null);
    const unset = [];
    for (const key of Object.keys(after)) {
      if (!omit.includes(key) && !same(own(before, key), after[key])) set[key] = after[key];
    }
    for (const key of Object.keys(before)) {
      if (!omit.includes(key) && !Object.hasOwn(after, key)) unset.push(key);
    }
    const result = {};
    if (Object.keys(set).length) result.set = set;
    if (unset.length) result.unset = unset;
    return result;
  }

  function index(rows) {
    if (!Array.isArray(rows)) return null;
    const entries = new Map();
    for (const row of rows) {
      if (!object(row) || typeof row.id !== 'string' || !idPattern.test(row.id) || entries.has(row.id)) return null;
      entries.set(row.id, row);
    }
    return entries;
  }

  function createPatch(before, after) {
    before = clean(before) || {};
    after = clean(after) || {};
    const patch = {};
    const fields = fieldDelta(before, after, ['cards']);
    if (Object.keys(fields).length) patch.fields = fields;
    if (same(before.cards, after.cards)) return patch;
    const previousCards = Array.isArray(before.cards) ? before.cards : [];
    const nextCards = Array.isArray(after.cards) ? after.cards : [];
    const previous = index(previousCards);
    const next = index(nextCards);
    if (!previous || !next || !Array.isArray(before.cards)) {
      patch.cards = { replace: nextCards };
      return patch;
    }
    const removed = [...previous.keys()].filter((id) => !next.has(id));
    const inserted = [...next.values()].filter((card) => !previous.has(card.id));
    const updated = [];
    for (const card of next.values()) {
      if (!previous.has(card.id)) continue;
      const delta = fieldDelta(previous.get(card.id), card, ['id']);
      if (Object.keys(delta).length) updated.push({ id: card.id, delta });
    }
    const naturalOrder = [...previous.keys()].filter((id) => next.has(id)).concat(inserted.map((card) => card.id));
    const nextOrder = [...next.keys()];
    patch.cards = {};
    if (removed.length) patch.cards.delete = removed;
    if (inserted.length) patch.cards.add = inserted;
    if (updated.length) patch.cards.update = updated;
    if (!same(naturalOrder, nextOrder)) patch.cards.order = nextOrder;
    return patch;
  }

  function applyLocalPatch(before, patch) {
    function patchedFields(original, delta) {
      const next = { ...original, ...delta?.set };
      for (const key of delta?.unset || []) delete next[key];
      return next;
    }
    const next = patchedFields(clean(before), patch.fields);
    const cards = patch.cards;
    if (!cards) return next;
    if (Array.isArray(cards.replace)) return { ...next, cards: cards.replace };
    const indexed = index(next.cards || []);
    if (!indexed) throw new Error('Invalid cached draft base');
    for (const id of cards.delete || []) indexed.delete(id);
    for (const card of cards.add || []) indexed.set(card.id, card);
    for (const update of cards.update || []) {
      if (!indexed.has(update.id)) throw new Error('Missing cached draft card');
      indexed.set(update.id, patchedFields(indexed.get(update.id), update.delta));
    }
    return { ...next, cards: (cards.order || [...indexed.keys()]).map((id) => indexed.get(id)) };
  }

  function merge(base, local, remote, options = {}) {
    const conflicts = [];
    const preferred = (path, left, right) => {
      conflicts.push(path.join('/') || '/');
      return options.preferLocal ? left : right;
    };

    function keyed(path, first, left, right) {
      const values = new Map();
      for (const id of new Set([...first.keys(), ...left.keys(), ...right.keys()])) {
        const value = combine([...path, id], first.get(id), left.get(id), right.get(id));
        if (value !== undefined) values.set(id, value);
      }
      const common = new Set([...first.keys()].filter((id) => left.has(id) && right.has(id) && values.has(id)));
      const orderOf = (entries) => [...entries.keys()].filter((id) => common.has(id));
      const originalOrder = orderOf(first);
      const localOrder = orderOf(left);
      const remoteOrder = orderOf(right);
      let order = !same(originalOrder, localOrder) ? left : right;
      if (!same(originalOrder, localOrder) && !same(originalOrder, remoteOrder) && !same(localOrder, remoteOrder)) {
        order = preferred([...path, 'order'], left, right);
      }
      const other = order === left ? right : left;
      // Keep the selected ordering and insert independent additions after their nearest predecessor.
      const result = [...order.keys()].filter((id) => values.has(id));
      const included = new Set(result);
      let anchor = null;
      for (const id of other.keys()) {
        if (!values.has(id)) continue;
        if (!included.has(id)) {
          const position = anchor === null ? 0 : result.indexOf(anchor) + 1;
          result.splice(position, 0, id);
          included.add(id);
        }
        anchor = id;
      }
      for (const id of values.keys()) if (!included.has(id)) result.push(id);
      return result.map((id) => values.get(id));
    }

    function combine(path, prior, left, right) {
      if (same(prior, left)) return right;
      if (same(prior, right) || same(left, right)) return left;
      if (object(prior) && object(left) && object(right)) {
        const result = [];
        for (const key of new Set([...Object.keys(prior), ...Object.keys(left), ...Object.keys(right)])) {
          const value = combine([...path, key], own(prior, key), own(left, key), own(right, key));
          if (value !== undefined) result.push([key, value]);
        }
        return Object.fromEntries(result);
      }
      if (Array.isArray(prior) && Array.isArray(left) && Array.isArray(right)) {
        const first = index(prior), l = index(left), r = index(right);
        if (first && l && r) return keyed(path, first, l, r);
      }
      return preferred(path, left, right);
    }

    return { data: combine([], base, local, remote), conflicts };
  }

  function legacyFingerprint(data) {
    if (!data) return '';
    const serialized = JSON.stringify(clean(data));
    let value = 5381;
    for (let i = 0; i < serialized.length; i++) value = ((value << 5) + value + serialized.charCodeAt(i)) | 0;
    return (value >>> 0).toString(16);
  }

  return { same, clean, createPatch, applyLocalPatch, merge, legacyFingerprint };
});
