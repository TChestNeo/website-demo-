(function (root) {
  'use strict';

  const M = root.FCDraftModel;
  const store = root.FCDraftCache;
  const unknown = () => ({ revision: null, hash: null, updatedAt: null, data: null });
  const asSnapshot = (value) => ({ ...value, data: M.clean(value?.data) });
  const sameBase = (a, b) => a?.revision === b?.revision && a?.hash === b?.hash;
  const uuid = () => root.crypto.randomUUID?.() || root.FCPluginDocument.newDraftToken();
  const between = (value, min, max, fallback) => Number.isFinite(value) && value >= min && value <= max ? value : fallback;

  function create(options) {
    const { scope, account, path, capture, display, notify, recoveries } = options;
    const authenticated = /^USR-\d{6,12}$/.test(account);
    const localOnly = options.localOnly === true && !authenticated;
    const timing = options.timing || {};
    const debounce = between(timing.debounce, 500, 5000, 1500);
    const maxWait = between(timing.maxWait, debounce, 30000, 10000);
    const journalId = scope + '|pending:' + (localOnly ? 'local' : uuid());
    const ackId = scope + '|confirmed';
    const channel = authenticated && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mn-fc:' + scope) : null;
    let snapshot = unknown();
    let view = null;
    let wanted = null;
    let sequence = 0;
    let needsCapture = false;
    let editing = false;
    let authorized = true;
    let savedSequence = 0;
    let firstEdit = 0;
    let lastFetch = 0;
    let timer, maximum, checkpoint, retry;
    let failures = 0;
    let retryAt = 0;
    let retryPhase = 'retrying';
    let fetching;
    let inFlight;
    let job;
    let resumedTransfer;
    let progress = null;
    let fault = null;
    let readFailure;
    let phase = 'reconnecting';
    let needsRefresh = true;
    let legacyProcessed = false;
    let recoveryList = [];
    const volatileRecovery = new Set();
    const imported = new Map();

    const online = () => root.navigator.onLine !== false;
    const dirty = () => needsCapture || (localOnly ? savedSequence < sequence : !M.same(snapshot.data, wanted));
    const owned = (record) => record?.scope === scope && typeof record.id === 'string' && record.id.startsWith(scope + '|');
    const report = (state) => {
      phase = state;
      notify(state, { dirty: dirty(), failures, progress, updatedAt: snapshot.updatedAt, conflict: recoveryList.length,
        localRisk: dirty() && savedSequence < sequence && fault === 'storage' });
    };

    function updateStatus() {
      if (!localOnly && !online()) report('offline');
      else if (!authorized) report('blocked');
      else if (inFlight) report(progress?.phase || 'saving');
      else if (fault === 'storage' || volatileRecovery.size) report('risk');
      else if (fault === 'blocked') report('blocked');
      else if (retryAt) report(retryPhase);
      else if (authenticated && snapshot.revision === null) report('reconnecting');
      else if (dirty()) report('pending');
      else report(authenticated ? 'saved' : 'local');
    }

    function receive(data) {
      wanted = M.clean(data);
      display(wanted);
      view = M.clean(capture());
      needsCapture = false;
    }

    function collect() {
      if (!editing || !needsCapture) return false;
      const current = M.clean(capture());
      needsCapture = false;
      if (M.same(view, current)) return false;
      // Preserve fields from legacy/MNationary formats that the editor does not expose.
      wanted = M.merge(view, current, wanted || view, { preferLocal: true }).data;
      view = current;
      sequence++;
      return true;
    }

    function record() {
      const transfer = job?.transport?.large && job.sequence === sequence
        ? { requestId: job.body.requestId, localSequence: job.body.localSequence }
        : undefined;
      return { id: journalId, scope, kind: 'pending', sequence, base: snapshot, draft: wanted, savedAt: Date.now(), transfer };
    }

    async function persist(force = false) {
      if (M.same(snapshot.data, wanted) || (!force && savedSequence === sequence)) return true;
      const entry = record();
      const patch = job?.sequence === entry.sequence ? job.body.patch : M.createPatch(entry.base.data, entry.draft);
      const ok = store.putPending && Object.keys(patch).length
        ? await store.putPending(entry, patch)
        : await store.put(entry);
      if (ok) {
        savedSequence = Math.max(savedSequence, entry.sequence);
        if (fault === 'storage') fault = null;
      } else if (entry.sequence >= savedSequence) {
        fault = 'storage';
      }
      updateStatus();
      return ok;
    }

    function cacheBase() {
      if (snapshot.revision === null) return;
      return store.put({ id: ackId, scope, kind: 'confirmed', snapshot });
    }

    async function retain(base, local, remote, conflicts) {
      const entry = { id: scope + '|recovery:' + uuid(), scope, kind: 'recovery', sequence: 1, savedAt: Date.now(),
        baseRevision: base?.revision ?? null, remoteRevision: remote?.revision ?? null, conflicts, draft: local };
      recoveryList.unshift(entry);
      recoveries(recoveryList.slice());
      volatileRecovery.add(entry.id);
      const ok = await store.put(entry);
      if (ok) volatileRecovery.delete(entry.id);
      else fault = 'storage';
      return ok;
    }

    async function rebase(current, earlier = snapshot) {
      collect();
      if (sameBase(current, earlier) && M.same(current.data, earlier.data)) return;
      const previous = wanted;
      let target = current.data;
      let preserving;
      if (!M.same(earlier.data, previous) && !M.same(current.data, previous)) {
        if (current.deleted || (earlier.revision === null && current.data)) {
          preserving = retain(earlier, previous, current, [current.deleted ? 'deleted' : 'unknownBase']);
        } else {
          const baseData = earlier.data === null && previous && current.data ? { cards: [] } : earlier.data;
          const merged = M.merge(baseData, previous, current.data);
          if (merged.conflicts.length) preserving = retain(earlier, previous, current, merged.conflicts);
          target = merged.data;
        }
      }
      snapshot = current;
      sequence++;
      if (!M.same(wanted, target)) receive(target);
      else wanted = target;
      if (preserving) await preserving;
      await cacheBase();
      if (!M.same(snapshot.data, wanted)) await persist(true);
      else await store.remove(journalId, sequence);
    }

    async function request(method, data, query) {
      const params = new URLSearchParams({ owner: account, ...query });
      const controller = new AbortController();
      const deadline = setTimeout(() => controller.abort(), method === 'GET' ? 7000 : 14000);
      try {
        return await root.MN_API.request(path + '?' + params, { method, body: data, signal: controller.signal });
      } catch {
        return { ok: false, status: 0 };
      } finally {
        clearTimeout(deadline);
      }
    }

    async function read() {
      const query = { sync: '1' };
      if (snapshot.revision !== null && snapshot.hash) Object.assign(query, { revision: snapshot.revision, hash: snapshot.hash });
      const result = await request('GET', undefined, query);
      if (result.ok && Number.isSafeInteger(result.data?.revision)) {
        readFailure = null;
        needsRefresh = false;
        lastFetch = Date.now();
        return result.data.unchanged ? snapshot : asSnapshot(result.data);
      }
      if ([401, 403, 404, 410].includes(result.status)) {
        authorized = false;
        options.permissionLost?.();
      }
      readFailure = result;
      needsRefresh = true;
      return null;
    }

    async function finishImported() {
      if (volatileRecovery.size) return;
      for (const [id, seq] of imported) await store.remove(id, seq);
      imported.clear();
      if (legacyProcessed) {
        options.legacySynced?.();
        legacyProcessed = false;
      }
    }

    function waitAgain(res) {
      if (!online() || !authorized) return updateStatus();
      failures++;
      const seconds = Number(res?.retryAfter);
      const retryDelay = seconds > 0 ? seconds * 1000 : (Date.parse(res?.retryAfter) - Date.now() || 0);
      const wait = Math.max(Math.min(2_147_483_647, retryDelay), Math.min(60000, 1800 * 2 ** Math.min(6, failures - 1)));
      retryPhase = res?.status === 503 ? 'queued' : 'retrying';
      retryAt = Date.now() + wait;
      clearTimeout(retry);
      retry = setTimeout(() => { retryAt = 0; flush(); }, wait);
      updateStatus();
    }

    function clearSchedule() {
      clearTimeout(timer); clearTimeout(maximum); clearTimeout(checkpoint);
      timer = maximum = checkpoint = undefined;
      firstEdit = 0;
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(flush, debounce);
      if (!maximum) maximum = setTimeout(flush, Math.max(0, maxWait - (Date.now() - firstEdit)));
      if (!checkpoint) checkpoint = setTimeout(() => {
        checkpoint = undefined;
        try { collect(); persist(); } catch { fault = 'storage'; updateStatus(); }
      }, 220);
    }

    function changed() {
      if (!editing) return;
      needsCapture = true;
      firstEdit ||= Date.now();
      if (fault === 'blocked') {
        fault = null;
        job = null;
      }
      schedule();
      updateStatus();
    }

    async function refresh() {
      if (!editing || !authenticated || !online() || !authorized) return false;
      if (inFlight) return true;
      if (fetching) return fetching;
      fetching = (async () => {
        report('reconnecting');
        const current = await read();
        if (current) await rebase(current);
        updateStatus();
        return !!current;
      })().finally(() => { fetching = null; });
      return fetching;
    }

    async function flush(immediate = false) {
      if (!editing) return false;
      if (inFlight) return inFlight;
      clearSchedule();
      collect();
      if (!authorized) {
        await persist();
        updateStatus();
        return false;
      }
      if (!authenticated) {
        if (dirty()) await persist();
        updateStatus();
        return !fault;
      }
      if (!online()) {
        await persist();
        updateStatus();
        return false;
      }
      if (immediate) { clearTimeout(retry); retryAt = 0; }
      if (retryAt || fault === 'blocked') { await persist(); updateStatus(); return false; }
      if (fetching) await fetching;
      if (inFlight) return inFlight;
      if ((snapshot.revision === null || needsRefresh && !job) && !(await refresh())) { await persist(); waitAgain(readFailure); return false; }
      if (inFlight) return inFlight;
      if (!authorized) return false;
      if (!job && !dirty()) { await finishImported(); updateStatus(); return true; }
      if (!job) {
        const patch = M.createPatch(snapshot.data, wanted);
        if (!Object.keys(patch).length) return true;
        const resumed = sameBase(snapshot, resumedTransfer?.base) && M.same(wanted, resumedTransfer?.draft)
          ? resumedTransfer : null;
        resumedTransfer = null;
        const body = {
          requestId: resumed?.requestId || uuid(), baseRevision: snapshot.revision, baseHash: snapshot.hash,
          localSequence: resumed?.localSequence ?? sequence, patch: resumed?.patch || patch
        };
        try {
          const transport = root.FCDocumentTransport?.create({ path, method: 'PATCH', owner: account, requestId: body.requestId, body });
          job = { target: wanted, sequence, base: snapshot, body, transport };
        } catch {
          await persist();
          if (fault !== 'storage') fault = 'blocked';
          updateStatus();
          return false;
        }
      }
      const attempt = job;
      inFlight = (async () => {
        report('saving');
        if (attempt.transport?.large && !attempt.checkpointed) attempt.checkpointed = await persist(true);
        const result = attempt.transport ? await attempt.transport.send((value) => {
          progress = value;
          updateStatus();
        }) : await request('PATCH', attempt.body);
        if (result.ok && result.data?.requestId === attempt.body.requestId && Number.isSafeInteger(result.data.revision) &&
            result.data.revision >= attempt.base.revision && typeof result.data.hash === 'string' && result.data.hash) {
          collect();
          snapshot = asSnapshot({ ...result.data, data: attempt.target });
          job = null;
          failures = 0; retryAt = 0; fault = null;
          await cacheBase();
          await finishImported();
          if (!dirty()) await store.remove(journalId, sequence);
          else await persist(true);
          channel?.postMessage({ revision: snapshot.revision, hash: snapshot.hash });
          return true;
        }
        if (result.status === 409 && result.data?.current) {
          job = null;
          const earlier = result.data.applied ? asSnapshot({ ...result.data.applied, data: attempt.target }) : attempt.base;
          await rebase(asSnapshot(result.data.current), earlier);
          await finishImported();
          return true;
        }
        await persist();
        if ([401, 403, 404, 410].includes(result.status)) {
          authorized = false;
          options.permissionLost?.();
        } else if ([400, 409, 413].includes(result.status) && result.data?.error?.code !== 'UPLOAD_INCOMPLETE') {
          fault = 'blocked';
          job = null;
        } else {
          waitAgain(result);
        }
        return false;
      })().catch(async () => { await persist(); waitAgain(); return false; }).finally(() => {
        inFlight = null;
        progress = null;
        if (!retryAt && !fault && authorized && dirty() && online()) {
          firstEdit ||= Date.now();
          schedule();
        }
        updateStatus();
      });
      return inFlight;
    }

    async function start() {
      const entries = (await store.list(scope)).filter(owned);
      if (localOnly) {
        const cached = entries.find((entry) => entry.id === journalId && entry.kind === 'pending');
        receive(cached?.draft);
        sequence = savedSequence = cached?.sequence || 0;
        editing = true;
        updateStatus();
        return;
      }
      recoveryList = entries.filter((entry) => entry.kind === 'recovery' && entry.draft)
        .sort((a, b) => b.savedAt - a.savedAt);
      if (recoveryList.length) recoveries(recoveryList.slice());
      const cached = entries.find((entry) => entry.kind === 'confirmed' && Number.isSafeInteger(entry.snapshot?.revision));
      if (cached) snapshot = asSnapshot(cached.snapshot);
      let remote;
      if (authenticated && online()) remote = await read();
      if (!authorized) { updateStatus(); return; }
      if (remote) snapshot = remote;
      wanted = snapshot.data;
      const pending = entries.filter((entry) => entry.kind === 'pending' && entry.draft && entry.base)
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!pending.length) {
        const legacy = options.legacy?.();
        const data = M.clean(legacy?.data);
        if (data) {
          legacyProcessed = true;
          const meta = legacy.meta;
          const matched = meta && meta.fingerprint === M.legacyFingerprint(legacy.data);
          const superseded = matched && remote && meta.state === 'synced' &&
            Number.isSafeInteger(meta.version) && meta.version < snapshot.revision;
          if (!M.same(data, snapshot.data) && !superseded) {
            if (snapshot.deleted) await retain(null, data, snapshot, ['deleted']);
            else if (!snapshot.data || (matched && ['pending', 'failed'].includes(meta.state) && meta.version === snapshot.revision)) {
              wanted = data;
            } else await retain(null, data, snapshot, ['legacy']);
          }
        }
      }
      for (const entry of pending) {
        const base = asSnapshot(entry.base);
        const local = M.clean(entry.draft);
        if (!M.same(wanted, local)) {
          if (snapshot.deleted && !sameBase(snapshot, base)) {
            await retain(base, local, snapshot, ['deleted']);
          } else if (M.same(wanted, base.data) || !remote && !wanted) {
            wanted = local;
          } else {
            const common = base.data === null && local && wanted && base.revision === 0 ? { cards: [] } : base.data;
            const merged = M.merge(common, local, wanted);
            if (merged.conflicts.length) await retain(base, local, snapshot, merged.conflicts);
            wanted = merged.data;
          }
        }
        imported.set(entry.id, entry.sequence);
      }
      const continued = pending.find((entry) => entry.transfer?.requestId && entry.patch &&
        sameBase(snapshot, entry.base) && M.same(entry.draft, wanted));
      if (continued) resumedTransfer = { ...continued.transfer, patch: continued.patch, base: continued.base, draft: continued.draft };
      receive(wanted);
      editing = true;
      if (snapshot.revision !== null) await cacheBase();
      if (dirty()) { sequence++; clearSchedule(); await persist(); flush(); }
      else if (remote) await finishImported();
      else if (authenticated && online()) waitAgain(readFailure);
      updateStatus();
    }

    async function reconnect() {
      if (!editing || !authorized || !authenticated || !online()) return;
      clearTimeout(retry); retryAt = 0;
      if (job || inFlight) { await flush(true); return; }
      if (await refresh()) await flush(true);
      else waitAgain(readFailure);
    }

    function closeCheckpoint() {
      if (!editing) return;
      try {
        collect();
        if (!M.same(snapshot.data, wanted)) {
          if (savedSequence < sequence) store.smallBackup(record());
          persist();
        }
      } catch { fault = 'storage'; updateStatus(); }
    }

    if (channel) channel.onmessage = (event) => {
      if ((event.data?.revision || 0) > (snapshot.revision || 0) && !job) reconnect();
    };
    root.addEventListener('online', reconnect);
    root.addEventListener('offline', () => { closeCheckpoint(); updateStatus(); });
    root.addEventListener('focus', () => { if (Date.now() - lastFetch > 2000 && !retryAt) reconnect(); });
    root.addEventListener('pagehide', closeCheckpoint);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') closeCheckpoint();
    });

    return Object.freeze({ start, changed, flush, refresh: reconnect,
      closeCheckpoint, isEditing: () => editing, status: () => ({ phase, revision: snapshot.revision, dirty: dirty(), pending: !!inFlight, progress }),
      currentData: () => { collect(); return wanted; },
      confirmedData: () => phase === 'saved' && !dirty() ? snapshot.data : null,
      recoveryRecords: () => recoveryList.slice() });
  }

  root.FCAutoSave = Object.freeze({ create });
})(window);
