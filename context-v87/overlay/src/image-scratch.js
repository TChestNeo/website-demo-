'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const STAGE_DIRECTORY = '.fc-image-stage';
const STAGE_FILE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;
const leased = new Set();

// Temporary outputs and final files reside on the same private media volume.
// Source files are write-once. A complete derived variant may replace an old,
// truncated file at the same content hash after a crash.
async function writeImageFile(filename, bytes, { replace = false } = {}) {
  const root = path.dirname(path.dirname(filename));
  const stage = path.join(root, STAGE_DIRECTORY);
  const temporary = path.join(stage, randomUUID() + '.tmp');
  leased.add(temporary);
  try {
    await fs.mkdir(stage, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(stage)).isDirectory()) throw new Error('Private image staging path is not a directory.');
    await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    if (replace) await fs.rename(temporary, filename);
    else await fs.link(temporary, filename);
  } finally {
    await fs.unlink(temporary).catch(() => {});
    leased.delete(temporary);
  }
}

async function sweepImageScratch(root, cutoff, fileLimit) {
  const result = { removedFiles: 0, logicalBytes: 0, errors: 0, batchFull: false };
  const stage = path.join(root, STAGE_DIRECTORY);
  let contents;
  try {
    if (!(await fs.lstat(stage)).isDirectory()) return result;
    contents = await fs.readdir(stage, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return result;
  }
  for (const entry of contents) {
    if (!entry.isFile() || !STAGE_FILE.test(entry.name)) continue;
    const filename = path.join(stage, entry.name);
    if (leased.has(filename)) continue;
    try {
      const stat = await fs.lstat(filename);
      if (!stat.isFile() || stat.mtimeMs >= cutoff || leased.has(filename)) continue;
      await fs.unlink(filename);
      result.removedFiles++;
      result.logicalBytes += stat.size;
      if (result.removedFiles === fileLimit) {
        result.batchFull = true;
        break;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') result.errors++;
    }
  }
  return result;
}

module.exports = { writeImageFile, sweepImageScratch, STAGE_DIRECTORY };
