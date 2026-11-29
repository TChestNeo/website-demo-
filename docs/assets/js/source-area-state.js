'use strict';
(function () {
  if (window.MN_SourceArea) return;
  const areas = new Map();
  const actions = new Set();
  const copy = {
    en: ['Retry', 'Loading…', 'Content could not load.'],
    zh: ['重试', '加载中…', '内容加载失败。'],
    'zh-Hant': ['重試', '載入中…', '內容載入失敗。'],
    ms: ['Cuba lagi', 'Sedang memuatkan…', 'Kandungan gagal dimuatkan.'],
    id: ['Coba lagi', 'Memuat…', 'Konten gagal dimuat.'],
    de: ['Erneut versuchen', 'Wird geladen…', 'Der Inhalt konnte nicht geladen werden.'],
    fr: ['Réessayer', 'Chargement…', 'Le contenu n’a pas pu être chargé.'],
    es: ['Reintentar', 'Cargando…', 'No se pudo cargar el contenido.'],
    pt: ['Tentar novamente', 'Carregando…', 'Não foi possível carregar o conteúdo.'],
    ru: ['Повторить', 'Загрузка…', 'Не удалось загрузить содержимое.'],
    th: ['ลองอีกครั้ง', 'กำลังโหลด…', 'โหลดเนื้อหาไม่สำเร็จ'],
    vi: ['Thử lại', 'Đang tải…', 'Không thể tải nội dung.']
  };

  function labels() {
    const lang = document.documentElement.lang;
    return copy[lang] || copy[lang.split('-')[0]] || copy.en;
  }

  function action(id, { onRetry, iconOnly = false }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mn-source-action';
    if (iconOnly) button.classList.add('mn-source-action-icon-only');
    button.setAttribute('aria-controls', id);
    button.innerHTML = '<svg class="mn-source-retry-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      '<path d="M20 4v6h-6M19.4 9a8 8 0 1 0 .3 5"/></svg>' +
      '<span class="mn-source-spinner" aria-hidden="true"></span><span class="mn-source-caption"></span>';
    button.addEventListener('click', event => {
      event.stopPropagation();
      onRetry();
    });
    function translate() {
      const [retry, loading] = labels();
      const label = button.disabled ? loading : retry;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.lastElementChild.textContent = label;
    }
    const control = {
      button,
      translate,
      update(phase, retryInProgress = false) {
        button.disabled = phase === 'loading';
        button.hidden = phase !== 'error' && !(button.disabled && retryInProgress);
        translate();
      }
    };
    actions.add(control);
    control.update('idle');
    return control;
  }

  function translateStatus(area) {
    const [, loading, error] = labels();
    area.message.textContent = area.phase === 'loading' ? loading : error;
  }

  function setPhase(area, phase, retryInProgress = false) {
    area.phase = phase;
    const busy = phase === 'loading';
    const failed = phase === 'error';
    if (busy) area.host.setAttribute('aria-busy', 'true');
    else area.host.removeAttribute('aria-busy');
    area.control.update(phase, retryInProgress);
    const status = area.status;
    if (busy || failed) {
      status.dataset.mnSourceState = phase;
      if (!status.isConnected) area.host.prepend(status);
    } else status.remove();
    translateStatus(area);
  }

  function register(id, request) {
    const host = document.getElementById(id);
    const toolbar = document.querySelector(`[data-mn-source-actions="${CSS.escape(id)}"]`);
    if (!host || !toolbar || areas.has(id)) return;
    const control = action(id, { onRetry: () => load(id, area.key) });
    const status = document.createElement('div');
    status.className = 'mn-source-state';
    status.setAttribute('role', 'status');
    status.innerHTML = '<span class="mn-source-spinner" aria-hidden="true"></span><span></span>';
    const area = { host, request, control, status, message: status.lastElementChild,
      key: '', phase: 'idle', run: null };
    host.querySelector(':scope > [data-mn-source-state]')?.remove();
    areas.set(id, area);
    toolbar.append(control.button);
    setPhase(area, 'idle');
  }

  function load(id, key = '') {
    const area = areas.get(id);
    if (!area) return Promise.resolve(false);
    if (area.run && area.key === key) return area.run;
    const retryInProgress = area.phase === 'error' && area.key === key;
    area.key = key;
    setPhase(area, 'loading', retryInProgress);
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(resolve, 10000); });
    const run = Promise.race([timeout, Promise.resolve().then(() => area.request(key))]).then(render => {
      if (area.run !== run) return false;
      if (typeof render !== 'function') throw new Error('Content was unavailable');
      setPhase(area, 'ready');
      render();
      return true;
    }).catch(() => {
      if (area.run === run) setPhase(area, 'error');
      return false;
    }).finally(() => {
      clearTimeout(timer);
      if (area.run === run) area.run = null;
    });
    area.run = run;
    return run;
  }

  function reset(id) {
    const area = areas.get(id);
    if (area) {
      area.run = null;
      setPhase(area, 'idle');
    }
  }

  function fail(id, key = '') {
    const area = areas.get(id);
    if (area) {
      area.key = key;
      area.run = null;
      setPhase(area, 'error');
    }
  }

  function read(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    return Promise.resolve().then(() => MN_API.request(path, { signal: controller.signal }))
      .catch(() => ({ ok: false, networkError: true }))
      .finally(() => clearTimeout(timer));
  }

  new MutationObserver(() => {
    actions.forEach(control => { if (control.button.isConnected) control.translate(); });
    areas.forEach(translateStatus);
  }).observe(document.documentElement, {
    attributes: true, attributeFilter: ['lang']
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    document.body.classList.remove('pre-stagger');
    for (const [id, area] of areas) if (area.phase === 'loading' && !area.run) load(id, area.key);
  });
  window.MN_SourceArea = { action, register, load, reset, fail, read, phase: id => areas.get(id)?.phase };
})();
