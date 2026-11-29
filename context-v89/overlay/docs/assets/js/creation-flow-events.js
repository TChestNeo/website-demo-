(function () {
  'use strict';
  const stages = new Set(('home_view creation_click example_open template_select guest_start signup_start signup_complete ' +
    'editor_open first_card_add first_card_edit first_card_settings first_save first_publish guide_complete guide_skip').split(' '));
  const storageKey = 'mn_creation_journey_v1';
  const maxAge = 24 * 60 * 60 * 1000;
  let journey;
  try {
    journey = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  } catch (_) {}
  if (!journey || !/^[a-f0-9-]{36}$/.test(journey.id) || !Number.isFinite(journey.at) || Date.now() - journey.at > maxAge) {
    if (!window.crypto?.randomUUID) return;
    journey = { id: crypto.randomUUID(), at: Date.now(), seen: [], pending: [] };
  }
  if (!Array.isArray(journey.seen) || !Array.isArray(journey.pending)) return;
  let timer;
  let sending = false;
  function synchronize() {
    try {
      const current = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (current?.id === journey.id && Array.isArray(current.seen) && Array.isArray(current.pending)) journey = current;
    } catch (_) {}
  }
  function persist() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(journey)); } catch (_) {}
  }
  function flush() {
    clearTimeout(timer);
    synchronize();
    if (sending || !journey.pending.length || !navigator.onLine) return;
    const events = journey.pending.slice(0, 15);
    const api = ((window.MN_SITE && MN_SITE.apiBase) || '/api').replace(/\/$/, '');
    sending = true;
    fetch(api + '/analytics/creation-flow', { method:'POST', credentials:'include', keepalive:true,
      headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ flowId: journey.id, events }) })
      .then(response => {
        if (response.ok) {
          synchronize();
          journey.pending = journey.pending.filter(event => !events.includes(event));
          persist();
        }
      }).catch(() => {}).finally(() => { sending = false; });
  }
  function track(event, options) {
    synchronize();
    if (!stages.has(event) || journey.seen.includes(event)) return;
    journey.seen.push(event);
    journey.pending.push(event);
    persist();
    clearTimeout(timer);
    if (options?.immediate) flush(); else timer = setTimeout(flush, 1500);
  }
  window.MN_FLOW = Object.freeze({ track });
  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-creation-event]');
    if (target) track(target.dataset.creationEvent);
  }, true);
  window.addEventListener('pagehide', flush);
  window.addEventListener('online', flush);
  if (location.pathname === '/' || location.pathname === '/index.html') track('home_view');
  else if (journey.pending.length) timer = setTimeout(flush, 1500);
})();
