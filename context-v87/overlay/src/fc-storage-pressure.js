'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { HttpError } = require('./http');

const policy = require('./fc-storage-policy.json');
const RETRY_AFTER_SECONDS = '120';

function reserveBytes(raw = process.env.FC_DISK_MIN_FREE_BYTES) {
  if (raw === undefined || raw === '') return policy.minimumFreeBytes;
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0) {
    throw new Error('FC_DISK_MIN_FREE_BYTES must be a positive integer.');
  }
  return Number(raw);
}

function capacityAt(filename, statfs = fs.statfsSync) {
  if (typeof filename !== 'string' || !filename.trim()) throw new Error('A storage path is required.');
  if (filename === ':memory:') return null;
  let current = path.resolve(filename);
  while (true) {
    try {
      const stats = statfs(current);
      const usedBytes = (stats.blocks - stats.bfree) * stats.bsize;
      const availableBytes = stats.bavail * stats.bsize;
      const totalBytes = stats.blocks * stats.bsize;
      if (![totalBytes, usedBytes, availableBytes].every(Number.isSafeInteger) || usedBytes < 0 ||
          availableBytes < 0 || usedBytes + availableBytes === 0 || totalBytes < usedBytes + availableBytes) {
        throw new Error('The filesystem reported invalid capacity.');
      }
      // Like df, the utilization denominator excludes filesystem-reserved blocks.
      return { usedBytes, availableBytes, totalBytes, usedPercent: 100 * usedBytes / (usedBytes + availableBytes) };
    } catch (error) {
      const parent = path.dirname(current);
      if (error.code !== 'ENOENT' || current === parent) throw error;
      current = parent;
    }
  }
}

function storageSeverity(reading, minimumFreeBytes = reserveBytes()) {
  if (reading.availableBytes <= minimumFreeBytes) return 'write-protected';
  if (reading.usedPercent >= policy.criticalPercent) return 'critical';
  if (reading.usedPercent >= policy.planningPercent) return 'planning';
  if (reading.usedPercent >= policy.warningPercent) return 'warning';
  return 'normal';
}

function assertStorageWritable({ path: filename, expectedBytes = 0, response, readCapacity = capacityAt }) {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 0) throw new Error('Invalid expected write size.');
  const minimumFreeBytes = reserveBytes();
  let reading;
  try { reading = readCapacity(filename); }
  catch { throw pausedWrite(response); }
  if (reading && reading.availableBytes - minimumFreeBytes <= expectedBytes) throw pausedWrite(response);
  return reading;
}

function pausedWrite(response) {
  response?.setHeader('Retry-After', RETRY_AFTER_SECONDS);
  return new HttpError('SERVICE_UNAVAILABLE',
    'Server storage is temporarily constrained. Keep your local draft and retry when storage becomes available.');
}

module.exports = { capacityAt, storageSeverity, reserveBytes, assertStorageWritable };
