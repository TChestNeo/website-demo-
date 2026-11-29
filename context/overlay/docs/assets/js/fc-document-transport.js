(function (root) {
  'use strict';

  const PART_BYTES = 1024 * 1024;
  const INLINE_BYTES = 3 * PART_BYTES;

  async function request(path, method, body, binary = false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), method === 'GET' ? 7000 : binary ? 30000 : 60000);
    try {
      if (!binary) return await root.MN_API.request(path, { method, body, signal: controller.signal });
      const response = await root.fetch(root.MN_API.BASE + path, {
        method, body, signal: controller.signal, credentials: 'include',
        headers: { 'Content-Type': 'application/octet-stream' }
      });
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => null),
        retryAfter: response.headers.get('Retry-After') };
    } catch {
      return { ok: false, status: 0, data: null, networkError: true };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function hash(blob) {
    const bytes = await root.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function query(path, params) {
    const value = new URLSearchParams(params).toString();
    return value ? path + (path.includes('?') ? '&' : '?') + value : path;
  }

  function create({ path, method, body, requestId, owner, kind = 'draft' }) {
    const json = JSON.stringify(body);
    const blob = new Blob([json], { type: 'application/json' });
    const id = requestId || root.crypto.randomUUID();
    const params = owner ? { owner } : {};
    const target = query(path, params);
    const large = blob.size > INLINE_BYTES;
    if (!large) return Object.freeze({ id, large, send: () => request(target, method, json) });

    const uploadPath = (kind === 'article' ? '/articles' : path) + '/uploads/' + encodeURIComponent(id);
    const total = blob.size;
    const parts = Math.ceil(total / PART_BYTES);
    const partHashes = [];
    let manifest;
    let readyToCommit = false;

    async function send(progress = () => {}) {
      if (!root.crypto?.subtle) return { ok: false, status: 400, data: { error: { code: 'UPLOAD_UNAVAILABLE' } } };
      if (!manifest) manifest = { id, parts, bytes: total, sha256: await hash(blob) };
      if (!readyToCommit) {
        progress({ phase: 'uploading', sent: 0, total });
        const status = await request(query(uploadPath, params), 'GET');
        if (!status.ok) return status;
        if (status.data?.committed !== true) {
          if (!Array.isArray(status.data?.parts)) return { ok: false, status: 502, data: null };
          const remotelyStored = new Map(status.data.parts.map((part) => [part.index, part]));
          let sent = 0;
          for (let index = 0; index < parts; index++) {
            const chunk = blob.slice(index * PART_BYTES, (index + 1) * PART_BYTES);
            const sha256 = partHashes[index] ||= await hash(chunk);
            const receipt = remotelyStored.get(index);
            if (receipt?.sha256 !== sha256 || receipt.bytes !== chunk.size) {
              const stored = await request(query(uploadPath + '/' + index, { ...params, sha256 }), 'PUT', chunk, true);
              if (!stored.ok) return stored;
              if (stored.data?.sha256 !== sha256 || stored.data.bytes !== chunk.size || stored.data.index !== index) {
                return { ok: false, status: 502, data: null };
              }
            }
            sent += chunk.size;
            progress({ phase: 'uploading', sent, total });
          }
        }
        readyToCommit = true;
      }
      progress({ phase: 'committing', sent: total, total });
      const result = await request(target, method, { upload: manifest });
      if (result.data?.error?.code === 'UPLOAD_INCOMPLETE') readyToCommit = false;
      return result;
    }

    return Object.freeze({ id, large, send });
  }

  root.FCDocumentTransport = Object.freeze({ create });
})(window);
