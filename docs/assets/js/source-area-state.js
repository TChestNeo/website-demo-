'use strict';
/* v0.2.62.14 — source-page live-area state guard.
 * Prevents silent blank right/content regions while a page is reloaded after
 * browser history return, on slow networks or when restored from BFCache.
 * No location.reload, no referrer URL trust. */
(function () {
  'use strict';
  if (window.MN_SourceArea) return;
  var AREA_SEL = '[data-mn-source-area]';
  var LOADING = '<div class="mn-source-state" data-mn-source-state="loading" role="status" aria-live="polite">' +
    '<span class="mn-source-spinner" aria-hidden="true"></span><span>Loading…</span></div>';
  var ERROR = '<div class="mn-source-state" data-mn-source-state="error" role="alert">' +
    '<span>Content could not load.</span><button type="button" data-mn-source-retry>Retry</button></div>';
  var areas = [];
  var retrying = false;

  function injectCss() {
    if (document.getElementById('mn-source-state-css')) return;
    var s = document.createElement('style');
    s.id = 'mn-source-state-css';
    s.textContent = '.mn-source-state{display:flex;align-items:center;justify-content:center;gap:8px;' +
      'min-height:44px;padding:12px;border-radius:12px;background:rgba(70,72,212,.06);' +
      'color:var(--color-on-surface-variant,#5b616b);font-size:12px;line-height:1.4}' +
      '.mn-source-state[data-mn-source-state="error"]{flex-wrap:wrap;background:rgba(186,26,26,.07);color:var(--color-error,#ba1a1a)}' +
      '.mn-source-spinner{width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:mn-source-spin .7s linear infinite}' +
      '[data-mn-source-retry]{border:1px solid currentColor;border-radius:999px;background:transparent;color:inherit;' +
      'font:inherit;padding:4px 10px;cursor:pointer}' +
      '@keyframes mn-source-spin{to{transform:rotate(360deg)}}' +
      '@media (prefers-reduced-motion:reduce){.mn-source-spinner{animation:none}}' +
      'body.pre-stagger .mn-source-state,body.pre-stagger .card:has(.mn-source-state){opacity:1!important;visibility:visible!important}';
    (document.head || document.documentElement).appendChild(s);
  }
  function areaOf(el) { for (var i = 0; i < areas.length; i++) if (areas[i].el === el) return areas[i]; return null; }
  function setLoading(a) {
    if (!a || !a.el) return;
    a.el.innerHTML = LOADING;
    a.el.setAttribute('aria-busy', 'true');
    if (a.timer) clearTimeout(a.timer);
    a.timer = setTimeout(function () {
      if (a.el && a.el.getAttribute('aria-busy') === 'true') setError(a);
    }, 7000);
  }
  function setError(a) {
    if (!a || !a.el) return;
    if (a.timer) { clearTimeout(a.timer); a.timer = null; }
    a.el.removeAttribute('aria-busy');
    a.el.innerHTML = ERROR;
  }
  function clearTimer(a) {
    if (a.timer) { clearTimeout(a.timer); a.timer = null; }
    if (a.el) a.el.removeAttribute('aria-busy');
    ensureEmptyRetry(a);
  }
  function ensureEmptyRetry(a) {
    if (!a || !a.el) return;
    if (a.el.querySelector('[data-mn-source-state]') || a.el.querySelector('[data-mn-source-retry]')) return;
    var txt = (a.el.innerText || '').replace(/\s+/g, ' ').trim();
    var emptyish = a.el.querySelector('.dy-empty') || /暂无|还没有|没有|no .*yet|empty/i.test(txt);
    if (!emptyish) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-mn-source-retry', '');
    b.textContent = 'Retry';
    a.el.appendChild(b);
  }
  function retry(a) {
    if (retrying || !a || !a.el) return;
    retrying = true;
    setLoading(a);
    try {
      var fn = window.MN_SOURCE_RETRY;
      var p = typeof fn === 'function' ? fn() : null;
      if (p && typeof p.then === 'function') p.finally(function () { retrying = false; });
      else setTimeout(function () { retrying = false; }, 0);
    } catch (e) { retrying = false; setError(a); }
  }
  function observe(a) {
    if (!a.el || !window.MutationObserver) return;
    a.observer = new MutationObserver(function () {
      if (!a.el) return;
      if (a.el.querySelector('[data-mn-source-state="loading"]')) return;
      if (a.el.children.length > 0) clearTimer(a);    });
    a.observer.observe(a.el, { childList: true });
  }
  function init() {
    injectCss();
    var els = document.querySelectorAll(AREA_SEL);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var a = { el: el, timer: null, observer: null };
      areas.push(a);
      if (!el.children.length || el.querySelector('[data-mn-source-state="loading"]')) setLoading(a);
      else ensureEmptyRetry(a);
      observe(a);
    }
  }
  function onPageShow(e) {
    if (!e || !e.persisted) return;
    // A BFCache restore does not rerun page boot; un-hide the shell and recover
    // only areas that are still empty/loading. Existing content is cache-first.
    document.body.classList.remove('pre-stagger');
    for (var i = 0; i < areas.length; i++) {
      var a = areas[i];
      if (!a.el || a.el.children.length === 0 || a.el.querySelector('[data-mn-source-state="loading"]')) {
        retry(a);
        break;
      }
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-mn-source-retry]') : null;
    if (!b) return;
    var host = b.closest(AREA_SEL);
    var a = areaOf(host);
    if (a) retry(a);
  });
  window.addEventListener('pageshow', onPageShow);
  // Fail fast on network/API errors: an empty fallback is not enough when the
  // right/content area has no real data; expose a retry affordance instead.
  function failAreas() {
    setTimeout(function () {
      for (var i = 0; i < areas.length; i++) {
        var a = areas[i];
        if (!a.el) continue;
        var txt = (a.el.innerText || '').replace(/\s+/g, ' ').trim();
        if (a.el.getAttribute('aria-busy') === 'true' || txt.length < 80) setError(a);
      }
    }, 500);
  }
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function () {
      var p = origFetch.apply(this, arguments);
      return p.then(function (res) {
        if (res && res.status >= 400) failAreas();
        return res;
      }, function (err) {
        failAreas();
        throw err;
      });
    };
  }
  window.MN_SourceArea = { init: init, retry: retry, setError: setError, debug: function () { return areas.map(function (a) { return { id: a.el && a.el.id, children: a.el && a.el.children.length, observer: !!a.observer, timer: !!a.timer, text: (a.el && a.el.innerText || '').slice(0, 40) }; }); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
