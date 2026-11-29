'use strict';

const CACHE = 'mn-fc-editor-static-v4';
const editor = new URL('fluidcanvas-editor.html', self.registration.scope);
const assets = new URL('../assets/', editor);
const documentAssets = [
  'js/fc-draft-model.js?v=1', 'js/fc-draft-cache.js?v=2', 'js/fc-document-transport.js?v=1',
  'js/fc-autosave.js?v=1', 'js/fc-autosave-ui.js?v=1', 'js/fc-image-media.js?v=1', 'css/fc-autosave.css?v=1',
  'js/fc-table-card.js?v=1', 'css/fc-table-card.css?v=1', 'js/fc-editor-ux.js?v=2', 'js/fc-starter-templates.js',
  'css/fc-editor-ux.css', 'i18n/fc-editor-ux.i18n.js?v=2', 'i18n/fc-studio-creation.i18n.js'
].map((path) => new URL(path, assets).href);

function staticAsset(url) {
  return url.origin === assets.origin && url.pathname.startsWith(assets.pathname) &&
    /\.(?:css|js|woff2?|ttf|otf)$/i.test(url.pathname);
}

function isEditor(raw) {
  const url = new URL(raw);
  return url.origin === editor.origin && url.pathname === editor.pathname;
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('mn-fc-editor-static-') && key !== CACHE)
      .map((key) => caches.delete(key))))
  ]));
});

async function warm(urls) {
  const cache = await caches.open(CACHE);
  const optional = urls.slice(0, 100).filter((value) => {
    try { return staticAsset(new URL(value)); } catch { return false; }
  });
  const set = [...new Set([...documentAssets, ...optional])];
  await Promise.allSettled([editor.href, ...set].map(async (url) => {
    if (await cache.match(url)) return;
    const response = await fetch(url, { credentials: 'omit' });
    if (response.ok) await cache.put(url, response);
  }));
}

self.addEventListener('message', (event) => {
  if (!event.source?.url || !isEditor(event.source.url) || event.data?.type !== 'warm-editor' ||
      !Array.isArray(event.data.urls)) return;
  event.waitUntil(warm(event.data.urls));
});

async function serve(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      try { await cache.put(key, response.clone()); } catch {}
      return response;
    }
    return response.status >= 500 ? (await cache.match(key)) || response : response;
  } catch {
    return (await cache.match(key)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && isEditor(request.url)) {
    event.respondWith(serve(request, editor.href));
  } else if (event.clientId && staticAsset(new URL(request.url))) {
    event.respondWith(self.clients.get(event.clientId).then((client) => client?.url && isEditor(client.url)
      ? serve(request, request.url) : fetch(request)));
  }
});
