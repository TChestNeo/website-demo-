/**
 * M.NationWorld i18n — lightweight dictionary-based localization.
 *
 * Language resolution (single source of truth):
 *   1. explicit local choice localStorage 'slati_lang'
 *   2. explicit server preference (user.preferredLanguage, applied after login)
 *   3. English (`en`) default
 *
 * The browser's navigator.language is intentionally not a default. An unknown,
 * malformed or unsupported stored value resolves to English.
 *
 * Missing keys fall back to English only; they never fall back to Chinese.
 *
 * Supported attributes:
 *   data-i18n              → element textContent
 *   data-i18n-html         → element innerHTML
 *   data-i18n-placeholder  → input placeholder
 *   data-i18n-title        → element title
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'slati_lang';
  var SETTINGS_KEY = 'slati_settings';
  var DEFAULT_LANG = 'en';
  var FALLBACK_LANG = 'en';

  var dicts = {};       // lang → { 'key.path': 'text' }
  var lang = DEFAULT_LANG;
  var preferredFromServer = null;
  var source = 'default';
  var listeners = [];   // fn(lang) called after every apply()
  var applying = false;
  var originals = new WeakMap();

  var LANGS = [
    { code: 'zh', name: '中文', englishName: 'Chinese (Simplified)' },
    { code: 'zh-Hant', name: '繁體中文', englishName: 'Chinese (Traditional)' },
    { code: 'en', name: 'English', englishName: 'English' },
    { code: 'de', name: 'Deutsch', englishName: 'German' },
    { code: 'ru', name: 'Русский', englishName: 'Russian' },
    { code: 'ms', name: 'Bahasa Melayu', englishName: 'Malay' },
    { code: 'th', name: 'ไทย', englishName: 'Thai' },
    { code: 'vi', name: 'Tiếng Việt', englishName: 'Vietnamese' },
    { code: 'id', name: 'Bahasa Indonesia', englishName: 'Indonesian' },
    { code: 'fr', name: 'Français', englishName: 'French' },
    { code: 'es', name: 'Español', englishName: 'Spanish' },
    { code: 'pt', name: 'Português', englishName: 'Portuguese' }
  ];
  var SUPPORTED = {};
  LANGS.forEach(function (x) { SUPPORTED[x.code] = true; });

  function lookup(dict, key) {
    if (!dict) return undefined;
    if (key in dict) return dict[key];
    return key.split('.').reduce(function (o, k) {
      return (o == null) ? undefined : o[k];
    }, dict);
  }

  function normalizeLocale(value) {
    if (value == null) return null;
    var raw = String(value).trim();
    if (!raw) return null;
    var aliases = {
      'zh-cn': 'zh', 'zh-hans': 'zh', 'zh-sg': 'zh', 'zh-my': 'zh',
      'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant',
      'en-us': 'en', 'en-gb': 'en', 'en-my': 'en', 'en-sg': 'en', 'en-au': 'en',
      'de-de': 'de', 'ru-ru': 'ru', 'ms-my': 'ms', 'th-th': 'th',
      'vi-vn': 'vi', 'id-id': 'id', 'fr-fr': 'fr', 'es-es': 'es', 'pt-pt': 'pt', 'pt-br': 'pt'
    };
    var exact = LANGS.find(function (x) { return x.code.toLowerCase() === raw.toLowerCase(); });
    if (exact) return exact.code;
    var mapped = aliases[raw.toLowerCase()];
    return mapped && SUPPORTED[mapped] ? mapped : null;
  }

  function readSaved() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var normalized = normalizeLocale(raw);
      if (!normalized) {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
        return null;
      }
      return normalized;
    } catch (e) { return null; }
  }

  function tIn(l, key) {
    return lookup(dicts[l], key);
  }

  var missing = {};
  function noteMissing(l, key) {
    if (!key) return;
    if (!missing[l]) missing[l] = {};
    missing[l][key] = true;
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && window.console) {
      if (!noteMissing['__warned_' + l + '_' + key]) {
        noteMissing['__warned_' + l + '_' + key] = true;
        try { console.warn('[i18n] missing key', l, key, '→ en fallback/original'); } catch (e) {}
      }
    }
  }

  function t(l, key) {
    var value = tIn(l, key);
    if (value != null) return value;
    if (l !== FALLBACK_LANG) {
      var en = tIn(FALLBACK_LANG, key);
      if (en != null) { noteMissing(l, key); return en; }
    }
    noteMissing(l, key);
    return undefined;
  }

  function localeTag() { return lang === 'zh-Hant' ? 'zh-Hant' : lang; }
  function intlDate(value, opts) {
    try { return new Intl.DateTimeFormat(localeTag(), opts || {}).format(value instanceof Date ? value : new Date(value)); }
    catch (e) { return String(value); }
  }
  function intlNumber(value, opts) {
    try { return new Intl.NumberFormat(localeTag(), opts || {}).format(value); }
    catch (e) { return String(value); }
  }
  function intlRelative(value, unit) {
    try { return new Intl.RelativeTimeFormat(localeTag(), { numeric: 'auto' }).format(value, unit || 'day'); }
    catch (e) { return String(value); }
  }
  function intlPercent(value, opts) {
    try { return new Intl.NumberFormat(localeTag(), Object.assign({ style: 'percent' }, opts || {})).format(value); }
    catch (e) { return String(value); }
  }
  function intlFileSize(bytes) {
    var n = Number(bytes) || 0, abs = Math.abs(n), unit = 'byte', v = n;
    if (abs >= 1099511627776) { unit = 'terabyte'; v = n / 1099511627776; }
    else if (abs >= 1073741824) { unit = 'gigabyte'; v = n / 1073741824; }
    else if (abs >= 1048576) { unit = 'megabyte'; v = n / 1048576; }
    else if (abs >= 1024) { unit = 'kilobyte'; v = n / 1024; }
    try { return new Intl.NumberFormat(localeTag(), { style: 'unit', unit: unit, unitDisplay: 'short', maximumFractionDigits: v >= 10 ? 0 : 1 }).format(v); }
    catch (e) { return String(n) + ' B'; }
  }
  function intlDateTime(value, opts) {
    return intlDate(value, Object.assign({ dateStyle: 'medium', timeStyle: 'short' }, opts || {}));
  }
  function intlCurrency(value, currency, opts) {
    try { return new Intl.NumberFormat(localeTag(), Object.assign({ style: 'currency', currency: currency || 'USD' }, opts || {})).format(value); }
    catch (e) { return String(value); }
  }

  function resolveLang() {
    var saved = readSaved();
    if (saved) { source = 'local'; return saved; }
    var server = normalizeLocale(preferredFromServer);
    if (server) { source = 'server'; return server; }
    source = 'default';
    return DEFAULT_LANG;
  }

  function preserveOriginal(el, attr) {
    var values = originals.get(el);
    if (!values) {
      values = Object.create(null);
      originals.set(el, values);
    }
    if (!(attr in values)) {
      values[attr] = attr === 'text' ? el.textContent : attr === 'html' ? el.innerHTML : (el.getAttribute(attr) || '');
    }
    return values[attr];
  }

  function translateDocument() {
    if (document.documentElement.lang !== lang) document.documentElement.lang = lang;
    if (document.documentElement.dir !== 'ltr') document.documentElement.dir = 'ltr'; // all 12 promised locales are LTR; reserved for future RTL

    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var original = preserveOriginal(el, 'text');
      var value = t(lang, el.getAttribute('data-i18n'));
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, el.getAttribute('data-i18n'));
      var next = value != null ? value : original;
      if (el.textContent !== next) el.textContent = next;
    });

    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      var original = preserveOriginal(el, 'html');
      var value = t(lang, el.getAttribute('data-i18n-html'));
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, el.getAttribute('data-i18n-html'));
      var next = value != null ? value : original;
      if (el.innerHTML !== next) el.innerHTML = next;
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      var original = preserveOriginal(el, 'placeholder');
      var key = el.getAttribute('data-i18n-placeholder');
      var value = t(lang, key);
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, key);
      var next = value != null ? value : original;
      if (el.getAttribute('placeholder') !== next) el.setAttribute('placeholder', next);
    });

    document.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      var original = preserveOriginal(el, 'title');
      var key = el.getAttribute('data-i18n-title');
      var value = t(lang, key);
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, key);
      var next = value != null ? value : original;
      if ((value != null || original) && el.getAttribute('title') !== next) el.setAttribute('title', next);
    });

    document.querySelectorAll('[data-i18n-alt]').forEach(function (el) {
      var original = preserveOriginal(el, 'alt');
      var key = el.getAttribute('data-i18n-alt');
      var value = t(lang, key);
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, key);
      var next = value != null ? value : original;
      if ((value != null || original) && el.getAttribute('alt') !== next) el.setAttribute('alt', next);
    });

    document.querySelectorAll('[data-i18n-aria-label]').forEach(function (el) {
      var original = preserveOriginal(el, 'aria-label');
      var key = el.getAttribute('data-i18n-aria-label');
      var value = t(lang, key);
      if (value == null && lang !== FALLBACK_LANG) value = tIn(FALLBACK_LANG, key);
      var next = value != null ? value : original;
      if ((value != null || original) && el.getAttribute('aria-label') !== next) el.setAttribute('aria-label', next);
    });

  }

  function apply() {
    // A subscriber can translate newly inserted markup without re-notifying listeners.
    if (applying) { translateDocument(); return; }
    applying = true;
    try {
      lang = resolveLang();
      translateDocument();
      listeners.forEach(function (fn) { try { fn(lang); } catch (e) {} });
    } finally {
      applying = false;
    }
  }

  function persistChoice(l) {
    try { localStorage.setItem(STORAGE_KEY, l); } catch (e) {}
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
      s.language = l;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch (e) {}
  }

  window.MN_I18N = {
    LANGS: LANGS,
    DEFAULT_LANG: DEFAULT_LANG,
    FALLBACK_LANG: FALLBACK_LANG,
    add: function (l, dict) {
      var normalized = normalizeLocale(l) || l;
      var cur = dicts[normalized] || {};
      Object.keys(dict).forEach(function (k) { cur[k] = dict[k]; });
      dicts[normalized] = cur;
      return window.MN_I18N;
    },
    normalizeLocale: normalizeLocale,
    resolveLocale: function (value) { return normalizeLocale(value) || DEFAULT_LANG; },
    setLang: function (l) {
      var normalized = normalizeLocale(l) || DEFAULT_LANG;
      persistChoice(normalized);
      apply();
    },
    /** Server preference is used only while no explicit local choice exists. */
    setPreferredLanguage: function (l) {
      preferredFromServer = normalizeLocale(l) || null;
      if (!readSaved()) apply();
      return lang;
    },
    clearPreferredLanguage: function () {
      preferredFromServer = null;
      if (!readSaved()) apply();
    },
    /** Called after login/restore: local explicit choice still wins. */
    syncUserLanguage: function (user) {
      var preferred = user && (user.preferredLanguage || user.preferred_language || user.language);
      return window.MN_I18N.setPreferredLanguage(preferred);
    },
    getLang: function () { return lang; },
    getLangSource: function () { return source; },
    hasLang: function (l) { return !!dicts[normalizeLocale(l) || l]; },
    hasKey: function (l, key) { return tIn(normalizeLocale(l) || l, key) != null; },
    t: function (key) { return t(lang, key); },
    errorText: function (code, fallback) {
      var key = 'api.err.' + String(code || 'generic');
      var v = tIn(lang, key);
      if (v == null) v = tIn(FALLBACK_LANG, key);
      if (v == null) v = tIn(lang, 'api.err.generic') || tIn(FALLBACK_LANG, 'api.err.generic');
      return v != null ? v : (fallback || '');
    },
    formatDate: intlDate,
    formatNumber: intlNumber,
    formatCurrency: intlCurrency,
    formatDateTime: intlDateTime,
    formatRelative: intlRelative,
    formatPercent: intlPercent,
    formatFileSize: intlFileSize,
    getMissingKeys: function () { return Object.keys(missing[lang] || {}); },
    getDiagnostics: function () { return { lang: lang, source: source, missing: Object.keys(missing[lang] || {}) }; },
    apply: apply,
    onChange: function (fn) { listeners.push(fn); }
  };
})();
