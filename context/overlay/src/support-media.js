'use strict';

const EXT_MIME = Object.freeze({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv'
});
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const VIDEO_EXTS = ['mp4', 'webm', 'mov'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_OTHER_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 60;

function checkMagic(ext, buf) {
  if (ext === 'jpg' || ext === 'jpeg') return buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8;
  if (ext === 'png') return buf.length > 8 && buf.readUInt32BE(0) === 0x89504E47;
  if (ext === 'gif') return buf.length > 6 && buf.slice(0, 6).toString('ascii').startsWith('GIF');
  if (ext === 'webp') return buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if (ext === 'mp4' || ext === 'mov') return buf.length > 8 && (buf.toString('ascii', 4, 8) === 'ftyp' || buf.toString('ascii', 4, 8) === 'moov');
  if (ext === 'webm') return buf.length > 4 && buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3;
  if (ext === 'pdf') return buf.length > 5 && buf.slice(0, 5).toString('ascii') === '%PDF-';
  return true;
}

module.exports = {
  EXT_MIME, IMAGE_EXTS, VIDEO_EXTS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_OTHER_BYTES, MAX_VIDEO_SECONDS, checkMagic
};
