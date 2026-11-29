(function (root) {
  'use strict';

  const imagePath = /^(?:\/api)?\/media\/images\/(IMG-[a-f0-9]{32})\/(thumbnail|optimized|high|original)$/;
  const embeddedImage = /^data:image\/(?:jpe?g|png|gif|webp|avif|svg\+xml)(?:[;,])/i;
  const mediaFields = new Set(['img', 'image', 'imageUrl', 'src', 'dataURL', 'mapImg', 'charAvatar',
    'imgSrc', 'media', 'captionBgImg', 'cardBgImg', 'thumbnail', 'thumbnailUrl', 'coverImage']);
  const htmlFields = new Set(['content', 'html', 'charBio', 'charTitle', 'label', 'sheetData']);
  const htmlImage = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(data:image\/[^"'<>]+)\2/gi;
  const observed = new WeakSet();
  const measureImages = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    for (const { target } of entries) applyResponsiveSources(target);
  }) : null;

  function variant(value, kind) {
    let parsed;
    try { parsed = new URL(value, root.location.origin); } catch { return null; }
    if (parsed.origin !== root.location.origin || !imagePath.test(parsed.pathname)) return null;
    return parsed.pathname.replace(/\/(thumbnail|optimized|high|original)$/, '/' + kind);
  }

  async function upload(blob, { name, docId = 'main', legacy = false, signal, purpose = 'image' } = {}) {
    const extension = (name || blob.name || '').match(/\.(avif|gif|jpe?g|png|svg|webp)$/i)?.[1].toLowerCase();
    const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
      'image/svg+xml': 'svg', 'image/avif': 'avif' })[blob.type.toLowerCase()] || extension;
    if (!ext || !blob.size) throw new Error('Unsupported image format');
    const params = new URLSearchParams({ name: name || blob.name || ('image.' + ext), ext, docId, purpose });
    if (legacy) params.set('legacy', '1');
    const base = root.MN_API?.BASE || '/api';
    const response = await fetch(base + '/media/images?' + params, {
      method: 'POST', credentials: 'include', body: blob, signal,
      headers: { 'Content-Type': 'application/octet-stream' }
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || typeof data?.url !== 'string' || !variant(data.url, 'optimized')) {
      const error = new Error(data?.error?.code || 'Image upload unavailable');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function waitForReady(asset, signal) {
    if (asset.status === 'ready') return asset;
    const status = variant(asset.url, 'status');
    for (const delay of [650, 1400, 2800, 5600, 9500]) {
      if (signal?.aborted) throw signal.reason;
      await new Promise((resolve) => setTimeout(resolve, delay));
      const response = await fetch(status, { credentials: 'include', signal, cache: 'no-store' });
      const current = await response.json().catch(() => null);
      if (current?.status === 'ready') return current;
      if (current?.status === 'failed' || (!response.ok && ![429,503].includes(response.status))) {
        throw new Error('Image optimization did not complete');
      }
    }
    throw new Error('Image optimization is still in progress');
  }

  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error('Unable to read image'));
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
  }

  async function readForEditor(file, { docId, canUpload, notify, remember, purpose } = {}) {
    if (canUpload && root.navigator.onLine !== false) {
      notify?.('uploading');
      try {
        const signal = AbortSignal.timeout(45000);
        const media = await upload(file, { docId, signal, purpose });
        if (media.status !== 'ready') {
          notify?.('optimizing');
          await waitForReady(media, signal);
        }
        notify?.('ready');
        return media.url;
      } catch {
        // Keep the original browser bytes in the draft when the upload cannot be confirmed.
        notify?.('retrying');
      }
    }
    const source = await readDataUrl(file);
    remember?.(source, file.name, purpose);
    return source;
  }

  // Return the original references when no field changes. This avoids a second deep clone
  // of large articles on the normal non-media-edit path.
  function mapDocument(document, substitute) {
    function walk(value, key) {
      if (typeof value === 'string') {
        if (mediaFields.has(key) && embeddedImage.test(value)) return substitute(value);
        if (key === 'sheetData' && value.includes('data:image/')) {
          try {
            const data = JSON.parse(value);
            const cells = data.cells.map((row) => row.map((cell) => walk(cell,'content')));
            return cells.some((row,i) => row.some((cell,j) => cell !== data.cells[i][j]))
              ? JSON.stringify({ ...data,cells }) : value;
          } catch { return value; }
        }
        if (htmlFields.has(key) && value.includes('data:image/')) {
          return value.replace(htmlImage, (_match, prefix, quote, source) => prefix + quote + substitute(source) + quote);
        }
        return value;
      }
      if (!value || typeof value !== 'object') return value;
      let output = value;
      for (const field of Object.keys(value)) {
        const next = walk(value[field], field);
        if (next === value[field]) continue;
        if (output === value) output = Array.isArray(value) ? value.slice() : { ...value };
        Object.defineProperty(output, field, { value: next, writable: true, enumerable: true, configurable: true });
      }
      return output;
    }
    return walk(document, '');
  }

  function createEditor(getScope, onChange, notify) {
    const mappings = new Map();
    const queue = new Set();
    const failures = new Map();
    const originals = new Map();
    let processing = false;
    let scope;
    let wake;

    function ensureScope() {
      const current = getScope();
      if (scope?.key !== current?.key) {
        scope = current;
        mappings.clear();
        queue.clear();
        failures.clear();
        originals.clear();
        clearTimeout(wake);
        wake = undefined;
      }
      return scope;
    }

    function resume() {
      if (processing || root.navigator.onLine === false || !scope?.docId) return;
      processing = true;
      const runScope = scope;
      (async () => {
        while (scope === runScope && queue.size && root.navigator.onLine !== false) {
          const source = queue.values().next().value;
          queue.delete(source);
          try {
            const blob = await (await fetch(source)).blob();
            const original = originals.get(source);
            const signal = AbortSignal.timeout(45000);
            const media = await upload(blob, { docId: runScope.docId, name: original?.name, legacy: !original,
              purpose: original?.purpose, signal });
            await waitForReady(media, signal);
            if (ensureScope() !== runScope) break;
            mappings.set(source, media.url);
            failures.delete(source);
            originals.delete(source);
            onChange();
          } catch (error) {
            if (scope !== runScope) break;
            // Size, format and authorization failures leave that existing draft field intact.
            // Chunks still allow the complete draft to be saved and exported.
            if (error.status && ![429, 500, 502, 503, 504].includes(error.status)) {
              failures.set(source, Infinity);
              continue;
            }
            const attempt = (failures.get(source) || 0) + 1;
            failures.set(source, attempt);
            queue.add(source);
            notify?.('retrying');
            wake = setTimeout(() => { wake = undefined; resume(); }, Math.min(60000, 3000 * 2 ** Math.min(attempt - 1, 5)));
            break;
          }
        }
      })().finally(() => { processing = false; });
    }

    root.addEventListener('online', () => { ensureScope(); resume(); });
    return {
      remember(source, name, purpose) {
        if (ensureScope()?.docId) originals.set(source, { name,purpose });
      },
      rewrite(document) {
        if (!ensureScope()?.docId) return document;
        const mapped = mapDocument(document, (source) => {
          const known = mappings.get(source);
          if (!known && failures.get(source) !== Infinity && queue.size < 12) queue.add(source);
          return known || source;
        });
        if (!wake) queueMicrotask(resume);
        return mapped;
      }
    };
  }

  function enhance(img) {
    if (!(img instanceof root.HTMLImageElement) || img.closest('picture')) return;
    const src = img.getAttribute('src');
    const optimized = src && variant(src, 'optimized');
    if (!optimized || img.hasAttribute('data-mn-fixed-variant')) return;
    const previous = img.dataset.mnOptimized;
    if (previous === optimized) { measureImages?.observe(img); return; }
    img.dataset.mnOptimized = optimized;
    if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy');
    if (!img.hasAttribute('decoding')) img.setAttribute('decoding', 'async');
    if (previous || !img.hasAttribute('srcset')) applyResponsiveSources(img);
    measureImages?.observe(img);
  }

  function applyResponsiveSources(img) {
    const optimized = img.dataset.mnOptimized;
    if (!optimized) return;
    const width = Math.ceil(img.getBoundingClientRect().width);
    const candidates = [variant(optimized, 'thumbnail') + ' 384w', optimized + ' 1440w'];
    if (width > 0 && width * root.devicePixelRatio > 1440) {
      candidates.push(variant(optimized, 'high') + ' 2560w');
    }
    const sources = candidates.join(', ');
    const sizes = width > 0 ? width + 'px' : '(max-width: 600px) 85vw, 800px';
    if (img.getAttribute('srcset') !== sources) img.setAttribute('srcset', sources);
    if (img.getAttribute('sizes') !== sizes) img.setAttribute('sizes', sizes);
  }

  function start(rootElement) {
    if (!rootElement || observed.has(rootElement)) return;
    rootElement.querySelectorAll('img[src]').forEach(enhance);
    const observer = new MutationObserver((entries) => {
      for (const entry of entries) {
        if (entry.type === 'attributes') enhance(entry.target);
        for (const removed of entry.removedNodes) {
          if (removed.nodeType !== 1) continue;
          if (removed.matches('img[data-mn-optimized]')) measureImages?.unobserve(removed);
          removed.querySelectorAll('img[data-mn-optimized]').forEach((img) => measureImages?.unobserve(img));
        }
        for (const added of entry.addedNodes) {
          if (added.nodeType !== 1) continue;
          if (added.matches('img[src]')) enhance(added);
          else added.querySelectorAll('img[src]').forEach(enhance);
        }
      }
    });
    observer.observe(rootElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    observed.add(rootElement);
  }

  function imageActions(source, { zoom = false } = {}) {
    const optimized = variant(source, 'optimized');
    if (!optimized) return;
    const language = root.MN_I18N?.getLang?.() || document.documentElement.lang;
    const labels = (/^zh/i.test(language) ? (/Hant|TW|HK/i.test(language)
      ? ['原始圖像', '下載原始檔案', '下載最佳化版本', '原始檔案不可用', '關閉']
      : ['原始图像', '下载原始文件', '下载优化版本', '原始文件不可用', '关闭'])
      : ['Image', 'Download original', 'Download optimized', 'Original is unavailable', 'Close']);
    const dialog = document.createElement('dialog');
    dialog.className = 'mn-image-actions card';
    dialog.setAttribute('aria-label', labels[0]);
    dialog.style.maxWidth = zoom ? 'min(1120px, 92vw)' : 'min(380px, 92vw)';
    dialog.style.maxHeight = '90vh';
    if (zoom) {
      const preview = document.createElement('img');
      preview.setAttribute('data-mn-fixed-variant', '');
      preview.src = variant(source, 'high');
      preview.alt = labels[0];
      preview.style.cssText = 'display:block;max-width:100%;max-height:72vh;object-fit:contain;margin:auto auto 12px';
      dialog.append(preview);
    }
    const original = document.createElement('a');
    original.className = 'btn btn-primary btn-sm';
    original.textContent = labels[1];
    const optimizedLink = document.createElement('a');
    optimizedLink.className = 'btn btn-outline btn-sm';
    optimizedLink.href = optimized + '?download=1';
    optimizedLink.download = '';
    optimizedLink.textContent = labels[2];
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn-ghost btn-sm';
    close.textContent = labels[4];
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append(original, optimizedLink, close);
    document.body.append(dialog);
    dialog.showModal();
    fetch(optimized.replace(/optimized$/, 'status'), { credentials: 'include' })
      .then((response) => response.ok ? response.json() : null)
      .then((media) => {
        if (!dialog.isConnected) return;
        if (!media?.originalUrl || media.legacyOriginalAvailable === false) original.textContent = labels[3];
        else {
          original.href = variant(media.originalUrl, 'original');
          original.download = '';
        }
      }).catch(() => { original.textContent = labels[3]; });
  }

  function install({ reader = false } = {}) {
    start(document.body);
    document.body.addEventListener('contextmenu', (event) => {
      const img = event.target.closest?.('img[data-mn-optimized]');
      if (!img) return;
      event.preventDefault();
      event.stopPropagation();
      imageActions(img.dataset.mnOptimized);
    });
    if (reader) document.body.addEventListener('dblclick', (event) => {
      const img = event.target.closest?.('img[data-mn-optimized]');
      if (!img) return;
      imageActions(img.dataset.mnOptimized, { zoom: true });
    });
  }

  root.MNImageMedia = { upload, waitForReady, readForEditor, readDataUrl, createEditor, variant, start, install, imageActions };
})(window);
