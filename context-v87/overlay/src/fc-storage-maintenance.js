'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { RETENTION_MS, CANCELLED, REAP_PART_LIMIT } = require('./fc-content-transfer');
const { sweepImageScratch } = require('./image-scratch');

const INITIAL_DELAY_MS = 60_000;
const PERIOD_MS = 15 * 60_000;
const BACKLOG_DELAY_MS = 60_000;
const SESSION_LIMIT = 24;
const FILE_LIMIT = 16;

function createTransferSweep(db) {
  const expired = db.prepare(`SELECT user_id, scope, transfer_id FROM fc_content_transfers
    WHERE expires_at <= ? ORDER BY expires_at LIMIT ?`);
  const expiredParts = db.prepare(`SELECT part_index, length(bytes) AS logical_bytes FROM fc_content_transfer_parts
    WHERE user_id = ? AND scope = ? AND transfer_id = ? ORDER BY part_index LIMIT ?`);
  const residualParts = db.prepare(`SELECT p.user_id, p.scope, p.transfer_id, p.part_index, length(p.bytes) AS logical_bytes,
    t.operation FROM fc_content_transfer_parts AS p CROSS JOIN fc_content_transfers AS t
    WHERE t.user_id = p.user_id AND t.scope = p.scope AND t.transfer_id = p.transfer_id
      AND t.operation IS NOT NULL AND (t.expires_at IS NULL OR t.expires_at > ?) LIMIT ?`);
  const deletePart = db.prepare(`DELETE FROM fc_content_transfer_parts
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND part_index = ?`);
  const deleteEmptySession = db.prepare(`DELETE FROM fc_content_transfers AS t
    WHERE user_id = ? AND scope = ? AND transfer_id = ? AND expires_at <= ? AND NOT EXISTS (
      SELECT 1 FROM fc_content_transfer_parts AS p
      WHERE p.user_id = t.user_id AND p.scope = t.scope AND p.transfer_id = t.transfer_id
    )`);

  return db.transaction((now) => {
    const result = { expiredSessions: 0, expiredParts: 0, cancelledParts: 0, committedParts: 0, logicalBytes: 0, batchFull: false };
    const sessions = expired.all(now, SESSION_LIMIT);
    let remaining = REAP_PART_LIMIT;
    function remove(key, part, category) {
      if (!deletePart.run(...key, part.part_index).changes) return;
      result[category]++;
      result.logicalBytes += part.logical_bytes;
      remaining--;
    }
    for (const { user_id, scope, transfer_id } of sessions) {
      const key = [user_id, scope, transfer_id];
      if (remaining) {
        for (const part of expiredParts.all(...key, remaining)) remove(key, part, 'expiredParts');
      }
      result.expiredSessions += deleteEmptySession.run(...key, now).changes;
    }
    if (remaining) {
      for (const part of residualParts.all(now, remaining)) {
        remove([part.user_id, part.scope, part.transfer_id], part, part.operation === CANCELLED ? 'cancelledParts' : 'committedParts');
      }
    }
    result.batchFull = remaining === 0 || sessions.length === SESSION_LIMIT;
    return result;
  }).immediate;
}

function fileSize(filename) {
  try { return fs.statSync(filename).size; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
}

function storageUsage(db) {
  const reusableBytes = db.pragma('freelist_count', { simple: true }) * db.pragma('page_size', { simple: true });
  if (!db.name || db.name === ':memory:') return { reusableBytes };
  let volumeFreeBytes = null;
  try {
    const stat = fs.statfsSync(path.dirname(db.name));
    volumeFreeBytes = stat.bavail * stat.bsize;
  } catch {}
  return {
    reusableBytes,
    databaseBytes: fileSize(db.name),
    walBytes: fileSize(db.name + '-wal'),
    shmBytes: fileSize(db.name + '-shm'),
    volumeFreeBytes
  };
}

function startStorageMaintenance(db, resolveMediaRoot, options = {}) {
  const {
    clock = Date.now,
    initialDelayMs = INITIAL_DELAY_MS,
    periodMs = PERIOD_MS,
    backlogDelayMs = BACKLOG_DELAY_MS,
    report = (event) => console.log(JSON.stringify(event))
  } = options;
  const cleanTransfers = createTransferSweep(db);
  let timer;
  let stopped = false;
  function schedule(delay) {
    timer = setTimeout(run, delay);
    timer.unref();
  }
  async function run() {
    let wait = periodMs;
    try {
      const now = clock();
      const transfers = cleanTransfers(now);
      const changed = transfers.expiredSessions || transfers.logicalBytes;
      const media = await sweepImageScratch(resolveMediaRoot(), now - RETENTION_MS, FILE_LIMIT);
      if (transfers.batchFull || media.batchFull) wait = backlogDelayMs;
      if (!stopped && (changed || media.removedFiles || media.errors)) {
        report({ event: 'fc_storage_maintenance', transfers, media, disk: storageUsage(db) });
      }
    } catch (error) {
      if (!stopped) report({ event: 'fc_storage_maintenance_error', code: error.code || 'ERROR' });
    } finally {
      if (!stopped) schedule(wait);
    }
  }
  schedule(initialDelayMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = { startStorageMaintenance, createTransferSweep };
