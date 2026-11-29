'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { HttpError, readRawBuffer } = require('./http');
const { scanBytes, freshSignatures } = require('./fc-extension-scan');
const { videoDurationSeconds } = require('./media-duration');
const { EXT_MIME, IMAGE_EXTS, VIDEO_EXTS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_OTHER_BYTES,
  MAX_VIDEO_SECONDS, checkMagic } = require('./support-media');
const { LIMITS, CLOSED, getFeedback, activity, notify, isCriticalPriority, insert, bad, missing, conflict, now } =
  require('./committee-feedback');

function directory(db) { return path.resolve(path.dirname(db.name), 'committee-feedback-files'); }

function ensureWritable(db, actor, id) {
  const { row } = getFeedback(db, id, actor, true);
  if (CLOSED.includes(row.status)) conflict('The feedback is closed.');
  const { count, total } = db.prepare('SELECT count(*) AS count, coalesce(sum(bytes), 0) AS total FROM cf_attachments WHERE feedback_id = ?').get(id);
  if (count >= LIMITS.attachments || total >= 60 * 1024 * 1024) bad('The attachment limit has been reached.');
  return { row, total };
}

async function verifyContent(config, bytes, ext) {
  if (!bytes.length || !checkMagic(ext, bytes)) bad('The file does not match its extension.');
  if (ext === 'txt' || ext === 'csv') {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { bad('Text attachments must be UTF-8.'); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) bad('Text attachments must contain plain text.');
  }
  if (VIDEO_EXTS.includes(ext)) {
    const sec = videoDurationSeconds(bytes, ext);
    if (!Number.isFinite(sec) || sec <= 0 || sec > MAX_VIDEO_SECONDS) bad('Video must have a valid duration of at most 60 seconds.');
  }
  const scanner = config.fcExtensionScanner;
  const requireScan = config.nodeEnv === 'production' || scanner?.socket || scanner?.port;
  if (requireScan) {
    if (scanner?.requireFreshSignatures && !(await freshSignatures(scanner))) {
      throw new HttpError('SERVICE_UNAVAILABLE', 'Attachment scanning is temporarily unavailable.');
    }
    const result = await scanBytes(scanner, bytes, 8000);
    if (result.state === 'blocked') bad('Attachment rejected by the malware scanner.');
    if (result.state !== 'clean') throw new HttpError('SERVICE_UNAVAILABLE', 'Attachment scanning is temporarily unavailable.');
  }
}

function attachmentRoutes(ctx) {
  const { db } = ctx;
  const base = directory(db);
  let activeUploads = 0;
  return {
    async upload({ actor, req, who }) {
      const feedbackId = req.params.id;
      ensureWritable(db, actor, feedbackId);
      const ext = (req.query.ext || '').toLowerCase();
      if (!Object.hasOwn(EXT_MIME, ext)) bad('Unsupported attachment format.');
      if (!/^application\/octet-stream(?:;|$)/i.test(req.headers['content-type'] || '')) bad('Expected a binary attachment.');
      if (activeUploads >= 4 || !ctx.limiter('cf:upload:' + actor.id, 16, 600000)) {
        throw new HttpError('RATE_LIMITED', 'Try the attachment upload again later.');
      }
      activeUploads++;
      try {
        const limit = VIDEO_EXTS.includes(ext) ? MAX_VIDEO_BYTES : IMAGE_EXTS.includes(ext) ? MAX_IMAGE_BYTES : MAX_OTHER_BYTES;
        const bytes = await readRawBuffer(req, limit);
        await verifyContent(ctx.config, bytes, ext);
        const filename = (req.query.name || '').replace(/[\\/\r\n\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 120) || 'attachment.' + ext;
        const file = {
          id: randomUUID(), feedback_id: feedbackId, uploader_id: actor.id, filename,
          mime: EXT_MIME[ext], bytes: bytes.length, created_at: now()
        };
        await fs.mkdir(base, { recursive: true, mode: 0o700 });
        const dest = path.join(base, file.id);
        const pending = await fs.open(dest, 'wx', 0o600);
        let saved = false;
        try {
          try { await pending.writeFile(bytes); await pending.sync(); } finally { await pending.close(); }
          db.transaction(() => {
            actor = who();
            const { row, total } = ensureWritable(db, actor, feedbackId);
            if (total + file.bytes > 60 * 1024 * 1024) bad('The attachment size limit has been reached.');
            insert(db, 'cf_attachments', file);
            activity(db, actor, 'attachment_added', row, { attachment_id: file.id }, !!row.submitted_at);
            if (row.submitted_at) {
              db.prepare('UPDATE cf_feedback SET updated_at = ? WHERE id = ?').run(now(), row.id);
              notify(db, row, 'attachment_added', { audience: 'staff', urgent: isCriticalPriority(row.priority) && row.status !== 'resolved' });
            }
          }).immediate();
          saved = true;
        } finally {
          if (!saved) await fs.unlink(dest).catch(() => {});
        }
        return { id: file.id, filename, mime: file.mime, bytes: file.bytes, created_at: file.created_at };
      } finally {
        activeUploads--;
      }
    },
    async removeFromDraft({ req, who }) {
      const { id, attachment } = req.params;
      db.transaction(() => {
        const actor = who();
        const { row } = getFeedback(db, id, actor, true);
        if (row.status !== 'draft' || row.author_id !== actor.id) conflict('Only the draft author can remove an attachment before submission.');
        const deleted = db.prepare('DELETE FROM cf_attachments WHERE feedback_id = ? AND id = ?').run(id, attachment);
        if (!deleted.changes) missing();
        activity(db, actor, 'attachment_removed', row, { attachment_id: attachment }, false);
      }).immediate();
      if (/^[0-9a-f-]{36}$/.test(attachment)) {
        await fs.unlink(path.join(base, attachment)).catch((err) => {
          if (err.code !== 'ENOENT') console.error({ event: 'committee_attachment_cleanup_failed', code: err.code });
        });
      }
      return { ok: true };
    },
    async download({ actor, req, res, who }) {
      const feedbackId = req.params.id;
      getFeedback(db, feedbackId, actor, true);
      const file = db.prepare('SELECT * FROM cf_attachments WHERE feedback_id = ? AND id = ?').get(feedbackId, req.params.attachment);
      if (!file || !/^[0-9a-f-]{36}$/.test(file.id)) missing();
      let handle;
      try { handle = await fs.open(path.join(base, file.id), 'r'); } catch (err) { if (err.code === 'ENOENT') missing(); throw err; }
      try {
        getFeedback(db, feedbackId, who(), true);
      } catch (err) {
        await handle.close();
        throw err;
      }
      const encoded = encodeURIComponent(file.filename.toWellFormed()).replace(/['()*]/g, (char) => '%' + char.codePointAt(0).toString(16));
      res.writeHead(200, {
        'Content-Type': file.mime, 'Content-Length': file.bytes, 'Content-Disposition': "attachment; filename*=UTF-8''" + encoded,
        'Cross-Origin-Resource-Policy': 'same-site'
      });
      const stream = handle.createReadStream();
      stream.on('error', (err) => res.destroy(err));
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    }
  };
}

module.exports = { attachmentRoutes };
