(function (root) {
  'use strict';

  const STORE = 'documents';
  const PREFIX = 'mn-fc-sync-v1:';
  let connection;

  function open() {
    if (!root.indexedDB) return Promise.reject(new Error('IndexedDB is unavailable'));
    if (!connection) connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('mn-fluidcanvas-drafts', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('scope', 'scope');
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); connection = null; };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB is blocked'));
    }).catch((err) => { connection = null; throw err; });
    return connection;
  }

  async function transact(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error || request?.error || new Error('Cache write failed'));
    });
  }

  function fallbackRecords(scope) {
    const results = [];
    try {
      const prefix = PREFIX + scope + '|';
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        try {
          const record = JSON.parse(localStorage.getItem(key));
          if (record?.scope === scope && key === PREFIX + record.id) results.push(record);
        } catch {}
      }
    } catch {}
    return results;
  }

  function newer(record, stored) {
    if (!stored) return true;
    if (record.kind === 'confirmed') return record.snapshot.revision >= stored.snapshot.revision;
    return record.sequence > stored.sequence ||
      (record.sequence === stored.sequence && (!stored.transfer || Boolean(record.transfer)));
  }

  function fitsFallback(value, limit) {
    const remaining = [value];
    while (remaining.length && limit > 0) {
      const item = remaining.pop();
      if (typeof item === 'string') limit -= item.length;
      else if (Array.isArray(item)) remaining.push(...item);
      else if (item && typeof item === 'object') remaining.push(...Object.values(item));
      limit--;
    }
    return limit > 0;
  }

  function smallBackup(record, limit = 700_000) {
    try {
      if (!fitsFallback(record, limit)) return false;
      const json = JSON.stringify(record);
      if (json.length > limit) return false;
      const before = localStorage.getItem(PREFIX + record.id);
      if (!before || newer(record, JSON.parse(before))) localStorage.setItem(PREFIX + record.id, json);
      return true;
    } catch { return false; }
  }

  async function list(scope) {
    let records = [];
    try { records = await transact('readonly', (store) => store.index('scope').getAll(scope)); } catch {}
    const merged = new Map(records.map((record) => [record.id, record]));
    for (const record of fallbackRecords(scope)) {
      if (newer(record, merged.get(record.id))) merged.set(record.id, record);
    }
    const full = [];
    for (const entry of merged.values()) {
      if (entry.kind === 'pending-base') continue;
      if (entry.kind !== 'pending' || !entry.patch) {
        full.push(entry);
        continue;
      }
      const base = entry.baseId ? merged.get(entry.baseId)?.snapshot : entry.base;
      if (!base || base.revision !== entry.base.revision || base.hash !== entry.base.hash) continue;
      try {
        full.push({ ...entry, base, draft: root.FCDraftModel.applyLocalPatch(base.data, entry.patch) });
      } catch {
        // Keep the original record for inspection if a browser storage failure damaged the pair.
      }
    }
    return full;
  }

  async function putPending(record, patch) {
    const { base, draft, ...metadata } = record;
    const baseId = base.data ? record.id + '|base' : null;
    const stored = { ...metadata, baseId, base: { ...base, data: null }, patch };
    try {
      await transact('readwrite', (store) => {
        const existing = store.get(record.id);
        existing.onsuccess = () => {
          const prior = existing.result;
          if (!newer(stored, prior)) return;
          if (baseId && (prior?.baseId !== baseId || prior.base.hash !== base.hash || prior.base.revision !== base.revision)) {
            store.put({ id: baseId, scope: record.scope, kind: 'pending-base', snapshot: base });
          } else if (!baseId && prior?.baseId) store.delete(prior.baseId);
          store.put(stored);
        };
        return existing;
      });
      removeSmall(record.id, record.sequence);
      return true;
    } catch {
      return smallBackup(record, 1_650_000);
    }
  }

  async function put(record) {
    try {
      await transact('readwrite', (store) => {
        const existing = store.get(record.id);
        existing.onsuccess = () => {
          if (newer(record, existing.result)) store.put(record);
        };
        return existing;
      });
      removeSmall(record.id, record.kind === 'confirmed' ? undefined : record.sequence);
      return true;
    } catch {
      return smallBackup(record, 1_650_000);
    }
  }

  async function workIdentity(scope, createId) {
    const id = scope + '|identity';
    let identity;
    // Transactions in different tabs serialize on this store. Every tab that
    // opens the same local canvas therefore gets the same work identity.
    await transact('readwrite', (store) => {
      const found = store.get(id);
      found.onsuccess = () => {
        identity = found.result?.workId;
        if (!identity) {
          identity = createId();
          store.add({ id, scope, kind: 'identity', workId: identity });
        }
      };
      return found;
    });
    return identity;
  }

  function removeSmall(id, sequence) {
    try {
      const raw = localStorage.getItem(PREFIX + id);
      if (raw && (sequence === undefined || JSON.parse(raw).sequence <= sequence)) localStorage.removeItem(PREFIX + id);
    } catch {}
  }

  async function remove(id, sequence) {
    try {
      await transact('readwrite', (store) => {
        const found = store.get(id);
        found.onsuccess = () => {
          if (found.result && (sequence === undefined || found.result.sequence <= sequence)) {
            if (found.result.baseId) store.delete(found.result.baseId);
            store.delete(id);
          }
        };
        return found;
      });
    } catch {}
    removeSmall(id, sequence);
  }

  root.FCDraftCache = Object.freeze({ list, put, putPending, remove, smallBackup, workIdentity });
})(window);
