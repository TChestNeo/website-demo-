'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { HttpError, readRawBuffer, sendJson } = require('./http');
const { assertStorageWritable } = require('./fc-storage-pressure');

const PART_BYTES = 2 * 1024 * 1024;
const RETENTION_MS = 48 * 60 * 60 * 1000;
const MAX_PENDING_UPLOADS = 8;
const CANCELLED = 'cancelled';
const REAP_PART_LIMIT = 16;
const ID = /^[a-zA-Z0-9_-]{16,96}$/;
const SHA = /^[a-f0-9]{64}$/;

function validateId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new HttpError('VALIDATION', 'Invalid content upload ID.');
  return id;
}

function readManifest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Number.isSafeInteger(value.parts) || value.parts <= 0 ||
      !Number.isSafeInteger(value.bytes) || value.bytes < value.parts ||
      Math.ceil(value.bytes / PART_BYTES) > value.parts ||
      typeof value.sha256 !== 'string' || !SHA.test(value.sha256)) {
    throw new HttpError('VALIDATION', 'Invalid content upload manifest.');
  }
  return { id: validateId(value.id), parts: value.parts, bytes: value.bytes, sha256: value.sha256 };
}

function checksum(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function missing() {
  return new HttpError('UPLOAD_INCOMPLETE', 'The content upload is incomplete or expired. Resume sending its parts.');
}

function mismatch() {
  return new HttpError('IDEMPOTENCY_CONFLICT', 'The content upload ID was already used for different bytes or an operation.');
}

function createContentTransfers(db) {
  const get = db.prepare('SELECT * FROM fc_content_transfers WHERE user_id = ? AND scope = ? AND transfer_id = ?');
  const manifestHash = (manifest) => `${manifest.parts}:${manifest.bytes}:${manifest.sha256}`;
  const findPart = db.prepare(`SELECT sha256, length(bytes) AS size FROM fc_content_transfer_parts
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND part_index = ?`);
  const listParts = db.prepare(`SELECT part_index AS "index", sha256, length(bytes) AS bytes
    FROM fc_content_transfer_parts WHERE user_id = ? AND scope = ? AND transfer_id = ? ORDER BY part_index`);
  const scanParts = db.prepare(`SELECT part_index, bytes FROM fc_content_transfer_parts
    WHERE user_id = ? AND scope = ? AND transfer_id = ? ORDER BY part_index`);
  const countParts = db.prepare(`SELECT count(*) FROM fc_content_transfer_parts
    WHERE user_id = ? AND scope = ? AND transfer_id = ?`).pluck();
  const removeParts = db.prepare('DELETE FROM fc_content_transfer_parts WHERE user_id = ? AND scope = ? AND transfer_id = ?');
  const discardExpired = db.prepare(`DELETE FROM fc_content_transfers
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND expires_at <= ?`);
  const cancel = db.prepare(`UPDATE fc_content_transfers SET operation = ?, manifest_hash = '', result_json = '{}', expires_at = ?
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND operation IS NULL`);
  const countPending = db.prepare(`SELECT count(*) FROM fc_content_transfers
    WHERE user_id = ? AND operation IS NULL AND expires_at > ?`).pluck();
  const insertUpload = db.prepare(`INSERT INTO fc_content_transfers (user_id, scope, transfer_id, generation, expires_at)
    VALUES (?, ?, ?, ?, ?)`);
  const updateExpiry = db.prepare('UPDATE fc_content_transfers SET expires_at = ? WHERE user_id = ? AND scope = ? AND transfer_id = ?');
  const insertPart = db.prepare(`INSERT INTO fc_content_transfer_parts
    (user_id, scope, transfer_id, part_index, sha256, bytes) VALUES (?, ?, ?, ?, ?, ?)`);
  const commit = db.prepare(`UPDATE fc_content_transfers SET operation = ?, manifest_hash = ?, result_json = ?, expires_at = ?
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND operation IS NULL`);
  const inFlight = new Map();

  const add = db.transaction((key, index, bytes, sha, response) => {
    const now = Date.now();
    let existing = get.get(...key);
    const expired = existing && existing.expires_at !== null && existing.expires_at <= now;
    if (existing && !expired) {
      if (existing.operation) throw mismatch();
      const prior = findPart.get(...key, index);
      if (prior) {
        if (prior.sha256 !== sha || prior.size !== bytes.length) throw mismatch();
        return;
      }
    }
    assertStorageWritable({ path: db.name, expectedBytes: bytes.length * 3, response });
    if (expired) {
      if (countParts.get(...key) > REAP_PART_LIMIT) {
        response.setHeader('Retry-After', '120');
        throw new HttpError('SERVICE_UNAVAILABLE', 'An expired upload is being cleared. Keep the current draft and retry shortly.');
      }
      discardExpired.run(...key, now);
      existing = null;
    }
    if (!existing) {
      if (countPending.get(key[0], now) >= MAX_PENDING_UPLOADS) {
        throw new HttpError('RATE_LIMITED', 'Too many unfinished content uploads. Resume or discard an earlier upload.');
      }
      insertUpload.run(...key, randomUUID(), now + RETENTION_MS);
    }
    insertPart.run(...key, index, sha, bytes);
    if (existing && existing.expires_at < now + RETENTION_MS - 5 * 60000) {
      updateExpiry.run(now + RETENTION_MS, ...key);
    }
  }).immediate;

  function replay(row, manifest, operation) {
    if (!row || row.operation === CANCELLED || (row.expires_at !== null && row.expires_at <= Date.now())) throw missing();
    if (!row.operation) return null;
    if (row.operation !== operation || row.manifest_hash !== manifestHash(manifest)) throw mismatch();
    return JSON.parse(row.result_json);
  }

  function decode(key, manifest) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const hash = createHash('sha256');
    let count = 0, length = 0;
    const strings = [];
    try {
      for (const chunk of scanParts.iterate(...key)) {
        if (chunk.part_index !== count || count >= manifest.parts) throw missing();
        count++;
        length += chunk.bytes.length;
        if (length > manifest.bytes) throw mismatch();
        hash.update(chunk.bytes);
        strings.push(decoder.decode(chunk.bytes, { stream: true }));
      }
      if (count !== manifest.parts) throw missing();
      if (length !== manifest.bytes || hash.digest('hex') !== manifest.sha256) throw mismatch();
      strings.push(decoder.decode());
      return JSON.parse(strings.join(''));
    } catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError) {
        throw new HttpError('VALIDATION', 'The content upload is not valid UTF-8 JSON.');
      }
      throw error;
    }
  }

  function read(body, userId, scope, operation) {
    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'upload')) return { body };
    const manifest = readManifest(body.upload);
    const key = [userId, scope, manifest.id];
    const row = get.get(...key);
    const prior = replay(row, manifest, operation);
    return { key, manifest, operation, generation: row.generation, prior, body: prior ? null : decode(key, manifest) };
  }

  // Call both methods from the same transaction that changes the document.
  function check(transfer) {
    if (!transfer.key) return null;
    const row = get.get(...transfer.key);
    const prior = replay(row, transfer.manifest, transfer.operation);
    if (!prior && (row.generation !== transfer.generation || countParts.get(...transfer.key) !== transfer.manifest.parts)) {
      throw missing();
    }
    return prior;
  }

  function complete(transfer, result) {
    if (!transfer.key) return;
    // Published content IDs must remain idempotent even after the upload's
    // pending-data retention window expires. Only the small receipt remains.
    const expiresAt = transfer.operation.startsWith('publish:') ? null : Date.now() + RETENTION_MS;
    if (commit.run(transfer.operation, manifestHash(transfer.manifest), JSON.stringify(result),
      expiresAt, ...transfer.key).changes !== 1) throw missing();
    removeParts.run(...transfer.key);
  }

  function routes(router, path, authorize, limiter) {
    router.add('GET', path + '/:uploadId', (req, res) => {
      const key = [...authorize(req, res), validateId(req.params.uploadId)];
      const row = get.get(...key);
      res.setHeader('Cache-Control', 'private, no-store');
      if (!row || row.operation === CANCELLED || (row.expires_at !== null && row.expires_at <= Date.now())) {
        return sendJson(res, 200, { parts: [] });
      }
      if (row.operation) return sendJson(res, 200, { parts: [], committed: true });
      sendJson(res, 200, { parts: listParts.all(...key) });
    });
    router.add('PUT', path + '/:uploadId/:index', async (req, res) => {
      const key = [...authorize(req, res), validateId(req.params.uploadId)];
      const index = Number(req.params.index);
      const sha = req.query.sha256;
      if (!/^(0|[1-9][0-9]*)$/.test(req.params.index) || !Number.isSafeInteger(index) ||
          typeof sha !== 'string' || !SHA.test(sha) ||
          req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/octet-stream') {
        throw new HttpError('VALIDATION', 'Invalid content upload part.');
      }
      if (!limiter('fc-content-transfer:' + key[0], 300, 60000)) {
        throw new HttpError('RATE_LIMITED', 'Content upload is temporarily rate limited.');
      }
      const pendingKey = JSON.stringify(key);
      const active = inFlight.get(pendingKey) || new Set();
      const request = { cancelled: false };
      active.add(request);
      inFlight.set(pendingKey, active);
      try {
        const bytes = await readRawBuffer(req, PART_BYTES);
        if (!bytes.length || checksum(bytes) !== sha) throw new HttpError('VALIDATION', 'Content upload part checksum did not match.');
        // Authorization and cancellation may change while a part is in flight.
        authorize(req, res);
        if (request.cancelled) throw missing();
        add(key, index, bytes, sha, res);
        sendJson(res, 200, { index, bytes: bytes.length, sha256: sha });
      } finally {
        active.delete(request);
        if (!active.size) inFlight.delete(pendingKey);
      }
    });
    router.add('DELETE', path + '/:uploadId', (req, res) => {
      const key = [...authorize(req, res), validateId(req.params.uploadId)];
      cancel.run(CANCELLED, Date.now() + RETENTION_MS, ...key);
      for (const request of inFlight.get(JSON.stringify(key)) || []) request.cancelled = true;
      sendJson(res, 200, { ok: true });
    });
  }

  return { routes, read, check, complete };
}

module.exports = { createContentTransfers, PART_BYTES, RETENTION_MS, CANCELLED, REAP_PART_LIMIT };
