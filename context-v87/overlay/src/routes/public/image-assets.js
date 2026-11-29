'use strict';

const { randomBytes, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { readRawBuffer, sendJson, HttpError } = require('../../http');
const { requireSession, readToken, hashToken } = require('../../middleware/auth');
const { FORMATS, MAX_BYTES, MAX_SVG_BYTES, SIZES, inspectRaster, generateRaster } = require('../../image-raster');
const { sanitizeSvg } = require('../../image-svg');
const { writeImageFile } = require('../../image-scratch');
const { assertStorageWritable } = require('../../fc-storage-pressure');
const { ASSET_ID, uploadScope, published, privateAccess } = require('../../image-asset-access');

const BASE = '/api/media/images';
const STALE_MS = 3 * 60 * 1000;
const RETRY_MS = 15 * 1000;
const STORAGE_RETRY_MS = 120_000;
const PURPOSES = new Set(['image', 'photo', 'logo', 'map', 'screenshot']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const expectedVariants = (ext, bytes) => ext === 'svg' ? MAX_SVG_BYTES * 2 : Math.max(8 * 1024 * 1024, bytes * 3);

function mediaRoot(config) {
  const staticRoot = path.resolve(config.uploadDir || '/mnt/data/uploads');
  const storage = path.resolve(config.imageAssetDir || process.env.IMAGE_ASSETS_DIR || path.join(staticRoot, '..', 'fc-image-assets'));
  const relative = path.relative(staticRoot, storage);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Private image assets require storage outside the public upload directory.');
  }
  return storage;
}

function assetPath(config, id, name) {
  if (!ASSET_ID.test(id) || !/^(?:source|[0-9a-f]{64})\.(?:jpg|jpeg|png|gif|webp|avif|svg)$/.test(name)) {
    throw new Error('Invalid stored image name.');
  }
  return path.join(mediaRoot(config), id, name);
}

function safeFilename(raw) {
  const name = String(raw || '').toWellFormed().split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!name || name === '.' || name === '..' || Buffer.byteLength(name) > 230) {
    throw new HttpError('VALIDATION', 'A valid original file name is required.');
  }
  return name;
}

function attachment(name) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\;]/g, '_');
  const escaped = encodeURIComponent(name).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + escaped;
}

function chooseVariant(variants, name, accept) {
  const bucket = variants?.[name];
  if (!bucket) return null;
  const modern = /(?:^|,)\s*image\/webp(?=\s*(?:;|,|$))/i.exec(String(accept || ''));
  const disabled = modern && /^\s*;\s*q=0(?:\.0+)?(?:,|\s|$)/i.test(accept.slice(modern.index + modern[0].length));
  return modern && !disabled ? bucket.modern || bucket.fallback : bucket.fallback;
}

async function readDisplayBytes(db, config, id, maxBytes, allowedTypes) {
  if (!ASSET_ID.test(id)) return null;
  const row = db.prepare("SELECT variants_json FROM image_assets WHERE id=? AND state='ready'").get(id);
  const variants = row && JSON.parse(row.variants_json);
  for (const size of ['optimized', 'thumbnail']) {
    const variant = variants?.[size]?.fallback;
    if (!variant || variant.bytes > maxBytes || (allowedTypes && !allowedTypes.has(variant.mime))) continue;
    const bytes = await fs.readFile(assetPath(config, id, variant.filename)).catch(() => null);
    if (bytes?.length === variant.bytes && sha256(bytes) === variant.checksum) return { bytes, mime: variant.mime };
  }
  return null;
}

function shape(asset) {
  const prefix = BASE + '/' + asset.id;
  const read = asset.variants_json && JSON.parse(asset.variants_json);
  const variants = {};
  for (const [type, encodings] of Object.entries(read || {})) {
    const { width, height, mime, bytes } = encodings.modern || encodings.fallback;
    variants[type] = { width, height, mime, bytes };
  }
  return {
    id: asset.id,
    url: prefix + '/optimized',
    thumbnailUrl: prefix + '/thumbnail',
    highUrl: prefix + '/high',
    optimizedDownloadUrl: prefix + '/optimized?download=1',
    originalUrl: asset.legacy ? null : prefix + '/original',
    statusUrl: prefix + '/status',
    retryUrl: prefix + '/retry',
    status: asset.state,
    original: asset.legacy ? null : {
      filename: asset.filename, mime: asset.source_mime, bytes: asset.source_bytes, sha256: asset.source_sha256
    },
    legacyOriginalAvailable: !asset.legacy,
    variants
  };
}

function activeUser(db, req, config) {
  const token = readToken(req, config.sessionCookie || 'mn_session');
  if (!token) return null;
  return db.prepare(`SELECT u.id FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.status NOT IN ('banned','deleted')`)
    .pluck().get(hashToken(token), new Date().toISOString()) || null;
}

function createQueue(db, config, lookup) {
  const pending = new Set();
  let busy = false;
  let stopped = false;
  let storageRetry;
  function pauseForStorage(id) {
    if (stopped) return;
    pending.add(id);
    storageRetry = setTimeout(() => {
      storageRetry = undefined;
      drain().catch(() => {});
    }, STORAGE_RETRY_MS);
    storageRetry.unref();
  }
  async function processOne(id) {
    const now = Date.now();
    const asset = lookup.get(id);
    if (!asset) return;
    try {
      assertStorageWritable({ path: mediaRoot(config), expectedBytes: expectedVariants(asset.source_ext, asset.source_bytes) });
    } catch (error) {
      if (error.code !== 'SERVICE_UNAVAILABLE') throw error;
      pauseForStorage(id);
      return;
    }
    const claim = db.prepare(`UPDATE image_assets SET state='processing',attempted_at=? WHERE id=?
      AND (state='pending' OR (state='processing' AND attempted_at < ?))`);
    if (!claim.run(now, id, now - STALE_MS).changes) return;
    try {
      const source = await fs.readFile(assetPath(config, id, 'source.' + asset.source_ext));
      if (source.length !== asset.source_bytes || sha256(source) !== asset.source_sha256) throw new Error('Stored image failed integrity check');
      let generated;
      if (asset.source_ext === 'svg') {
        const plain = { bytes: sanitizeSvg(source), ext: 'svg' };
        generated = Object.fromEntries(Object.keys(SIZES).map((name) => [name, { fallback: plain }]));
      } else {
        generated = await generateRaster(source, asset.source_ext, asset.purpose, config);
      }
      const generatedFiles = new Set(Object.values(generated).flatMap((encodings) =>
        Object.values(encodings).map((variant) => variant.bytes)));
      const variantBytes = [...generatedFiles].reduce((sum, bytes) => sum + bytes.length, 0);
      assertStorageWritable({ path: mediaRoot(config), expectedBytes: variantBytes });
      const saved = {};
      const written = new Map();
      for (const [name, encodings] of Object.entries(generated)) {
        saved[name] = {};
        for (const [format, variant] of Object.entries(encodings)) {
          if (!written.has(variant.bytes)) {
            const checksum = sha256(variant.bytes);
            const filename = checksum + '.' + variant.ext;
            const target = assetPath(config, id, filename);
            const existing = await fs.readFile(target).catch((error) => {
              if (error.code !== 'ENOENT') throw error;
              return null;
            });
            if (!existing || sha256(existing) !== checksum) {
              await writeImageFile(target, variant.bytes, { replace: true });
            }
            written.set(variant.bytes, { filename, checksum });
          }
          saved[name][format] = { ...written.get(variant.bytes), width: variant.width, height: variant.height,
            bytes: variant.bytes.length, mime: FORMATS[variant.ext] };
        }
      }
      if (!stopped) db.prepare(`UPDATE image_assets SET state='ready',variants_json=?
        WHERE id=? AND attempted_at=? AND state='processing'`).run(JSON.stringify(saved), id, now);
    } catch (error) {
      if (stopped) return;
      const storagePressure = error.code === 'SERVICE_UNAVAILABLE' || error.code === 'ENOSPC' || error.code === 'EDQUOT';
      db.prepare(`UPDATE image_assets SET state=?,variants_json=NULL
        WHERE id=? AND attempted_at=? AND state='processing'`).run(storagePressure ? 'pending' : 'failed', id, now);
      if (storagePressure) pauseForStorage(id);
    }
  }
  async function drain() {
    if (busy || stopped || storageRetry) return;
    busy = true;
    try {
      while (pending.size && !stopped && !storageRetry) {
        const id = pending.values().next().value;
        pending.delete(id);
        await processOne(id);
      }
    } finally {
      busy = false;
    }
  }
  return {
    ensure(asset) {
      const stale = asset.state === 'processing' && Date.now() - (asset.attempted_at || 0) > STALE_MS;
      if (!stopped && pending.size < 4 && (asset.state === 'pending' || stale)) {
        pending.add(asset.id);
        setImmediate(() => drain().catch(() => {}));
      }
    },
    close() {
      stopped = true;
      clearTimeout(storageRetry);
      pending.clear();
    }
  };
}

function register(router, ctx) {
  const { db, config } = ctx;
  const lookup = db.prepare('SELECT * FROM image_assets WHERE id=?');
  const duplicate = db.prepare(`SELECT * FROM image_assets WHERE owner_id=? AND doc_id=?
    AND filename=? AND source_sha256=? AND legacy=? AND purpose=?`);
  const queue = createQueue(db, config, lookup);
  let incoming = 0;

  function accessible(req, id) {
    const asset = ASSET_ID.test(id) ? lookup.get(id) : null;
    const isPublic = asset && published(db, asset.id);
    if (!asset || (!isPublic && !privateAccess(db, asset, activeUser(db, req, config)))) {
      throw new HttpError('NOT_FOUND', 'Image does not exist.');
    }
    return { asset, isPublic };
  }

  router.add('POST', BASE, requireSession(async (req, res, c) => {
    if (config.imageUploadsDisabled || process.env.IMAGE_UPLOADS_DISABLED === '1') {
      throw new HttpError('SERVICE_UNAVAILABLE', 'Image processing is temporarily unavailable.');
    }
    const owner = c.user.id;
    const docId = req.query.docId || 'main';
    const teamId = uploadScope(db, docId, owner);
    const ext = String(req.query.ext || '').toLowerCase().replace(/^\./, '');
    const mime = Object.hasOwn(FORMATS, ext) ? FORMATS[ext] : null;
    const purpose = req.query.purpose || 'image';
    const legacy = req.query.legacy === '1' ? 1 : 0;
    if (!mime || !PURPOSES.has(purpose)) throw new HttpError('VALIDATION', 'Unsupported image format or purpose.');
    const name = safeFilename(req.query.name);
    if (!ctx.limiter('image-upload:' + owner, 36, 600000) || incoming >= 3) {
      res.setHeader('Retry-After', '5');
      throw new HttpError('RATE_LIMITED', 'Image upload is busy. Retry shortly.');
    }
    incoming++;
    try {
      const bytes = await readRawBuffer(req, ext === 'svg' ? MAX_SVG_BYTES : MAX_BYTES);
      try {
        if (ext === 'svg') sanitizeSvg(bytes);
        else inspectRaster(bytes, ext);
      } catch {
        throw new HttpError('VALIDATION', 'The image does not match a supported file format or exceeds its image limits.');
      }
      if (uploadScope(db, docId, owner) !== teamId) throw new HttpError('FORBIDDEN', 'Image publishing identity changed.');
      const digest = sha256(bytes);
      const matching = duplicate.get(owner, docId, name, digest, legacy, purpose);
      if (matching) {
        queue.ensure(matching);
        res.setHeader('Cache-Control', 'no-store');
        return sendJson(res, 200, shape(matching));
      }
      assertStorageWritable({ path: mediaRoot(config), expectedBytes: bytes.length + expectedVariants(ext, bytes.length), response: res });
      const id = 'IMG-' + randomBytes(16).toString('hex');
      const source = assetPath(config, id, 'source.' + ext);
      let sourceWritten = false;
      try {
        await fs.mkdir(path.dirname(source), { recursive: true, mode: 0o700 });
        await writeImageFile(source, bytes);
        sourceWritten = true;
        if (uploadScope(db, docId, owner) !== teamId) throw new HttpError('FORBIDDEN', 'Image publishing identity changed.');
        db.prepare(`INSERT INTO image_assets(id,owner_id,team_id,doc_id,filename,source_ext,source_mime,source_bytes,
          source_sha256,legacy,purpose,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, owner, teamId, docId, name, ext, mime, bytes.length, digest, legacy, purpose, new Date().toISOString());
      } catch (error) {
        if (sourceWritten) await fs.unlink(source).catch(() => {});
        await fs.rmdir(path.dirname(source)).catch(() => {});
        if (error.code === 'ENOSPC' || error.code === 'EDQUOT') {
          res.setHeader('Retry-After', String(STORAGE_RETRY_MS / 1000));
          throw new HttpError('SERVICE_UNAVAILABLE', 'Image storage is temporarily constrained. Keep the original file and retry shortly.');
        }
        const winner = duplicate.get(owner, docId, name, digest, legacy, purpose);
        if (!winner) throw error;
        queue.ensure(winner);
        return sendJson(res, 200, shape(winner));
      }
      const asset = lookup.get(id);
      queue.ensure(asset);
      res.setHeader('Cache-Control', 'no-store');
      return sendJson(res, 202, shape(asset));
    } finally {
      incoming--;
    }
  }));

  router.add('GET', BASE + '/:id/status', (req, res) => {
    const { asset } = accessible(req, req.params.id);
    queue.ensure(asset);
    res.setHeader('Cache-Control', 'private, no-store');
    sendJson(res, 200, shape(asset));
  });

  router.add('POST', BASE + '/:id/retry', requireSession((req, res, c) => {
    const { asset } = accessible(req, req.params.id);
    if (!privateAccess(db, asset, c.user.id)) throw new HttpError('NOT_FOUND', 'Image does not exist.');
    if (!ctx.limiter('image-retry:' + c.user.id, 18, 600000) ||
        (asset.state === 'failed' && Date.now() - asset.attempted_at < RETRY_MS)) {
      res.setHeader('Retry-After', '15');
      throw new HttpError('RATE_LIMITED', 'Retry shortly.');
    }
    if (asset.state === 'failed') db.prepare("UPDATE image_assets SET state='pending' WHERE id=? AND state='failed'").run(asset.id);
    const current = lookup.get(asset.id);
    queue.ensure(current);
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, current.state === 'ready' ? 200 : 202, shape(current));
  }));

  const serve = async (req, res) => {
    const { asset, isPublic } = accessible(req, req.params.id);
    const variant = req.params.variant;
    const original = variant === 'original';
    let media, downloadName;
    if (original) {
      if (asset.legacy) throw new HttpError('NOT_FOUND', 'Original provenance is unavailable for this image.');
      media = { filename: 'source.' + asset.source_ext, bytes: asset.source_bytes, mime: asset.source_mime, checksum: asset.source_sha256 };
      downloadName = asset.filename;
    } else {
      if (!Object.hasOwn(SIZES, variant)) throw new HttpError('NOT_FOUND', 'Image variant does not exist.');
      media = chooseVariant(asset.variants_json && JSON.parse(asset.variants_json), variant, req.headers.accept);
      if (!media) {
        queue.ensure(asset);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Retry-After', '2');
        throw new HttpError('SERVICE_UNAVAILABLE', asset.state === 'failed' ? 'Image processing failed.' : 'Image processing is pending.');
      }
      if (req.query.download === '1') {
        const ext = path.extname(media.filename);
        downloadName = path.parse(asset.filename).name + '-' + variant + ext;
      }
    }
    const pathname = assetPath(config, asset.id, media.filename);
    let handle;
    try { handle = await fs.open(pathname, 'r'); } catch { throw new HttpError('NOT_FOUND', 'Image file is unavailable.'); }
    const info = await handle.stat().catch(() => null);
    if (!info?.isFile() || info.size !== media.bytes) {
      await handle.close();
      throw new HttpError('SERVICE_UNAVAILABLE', 'Image file failed its integrity check.');
    }
    if (original) {
      const digest = createHash('sha256');
      try {
        for await (const chunk of handle.createReadStream({ start: 0, autoClose: false })) digest.update(chunk);
        if (digest.digest('hex') !== media.checksum) throw new Error('Original hash mismatch');
      } catch {
        await handle.close();
        throw new HttpError('SERVICE_UNAVAILABLE', 'Image file failed its integrity check.');
      }
    }
    const etag = '"' + media.checksum + '"';
    const headers = {
      'Content-Type': original && asset.source_ext === 'svg' ? 'application/octet-stream' : media.mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': media.bytes,
      'Cache-Control': original ? 'private, no-store' : isPublic ? 'public, max-age=0, must-revalidate' : 'private, no-cache',
      ETag: etag, Vary: 'Accept, Cookie',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox"
    };
    if (downloadName) headers['Content-Disposition'] = attachment(downloadName);
    if (original) {
      headers['X-Original-SHA256'] = media.checksum;
      headers['Content-Digest'] = 'sha-256=:' + Buffer.from(media.checksum, 'hex').toString('base64') + ':';
    }
    if (!original && req.headers['if-none-match'] === etag) {
      delete headers['Content-Length'];
      await handle.close();
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      await handle.close();
      return res.end();
    }
    const stream = handle.createReadStream({ start: 0 });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  };
  router.add('GET', BASE + '/:id/:variant', serve);
  router.add('HEAD', BASE + '/:id/:variant', serve);
  return queue.close;
}

module.exports = { register, mediaRoot, assetPath, assetFilename: safeFilename, chooseVariant, shape, readDisplayBytes };
