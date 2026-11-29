'use strict';

const { spawn } = require('node:child_process');

const FORMATS = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml'
};
const MAX_PIXELS = 40000000;
const MAX_SIDE = 12000;
const MAX_ANIMATION_PIXELS = 240000000;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_SVG_BYTES = 1024 * 1024;
const SIZES = { thumbnail: 384, optimized: 1440, high: 2560 };

function invalid() { throw new Error('Invalid or unsupported image'); }

const ascii = (bytes, start, end) => bytes.toString('ascii', start, end);

function dimensions(width, height, frames = 1) {
  if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS ||
      frames > 600 || width * height * frames > MAX_ANIMATION_PIXELS) invalid();
  return { width, height, frames };
}

function png(bytes) {
  if (bytes.length < 45 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(8) !== 13 || ascii(bytes, 12, 16) !== 'IHDR') invalid();
  const chunks = [bytes.subarray(0, 8)];
  const retained = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'acTL', 'fcTL', 'fdAT']);
  let frames = 1, hasPixels = false, end = 8;
  let transparency = [4, 6].includes(bytes[25]);
  while (end + 12 <= bytes.length) {
    const start = end;
    const len = bytes.readUInt32BE(start);
    end += len + 12;
    if (end > bytes.length) invalid();
    const kind = ascii(bytes, start + 4, start + 8);
    if (kind === 'acTL') {
      if (len !== 8 || !bytes.readUInt32BE(start + 8)) invalid();
      frames = bytes.readUInt32BE(start + 8);
    } else if (kind === 'tRNS') transparency = true;
    else if (kind === 'IDAT') hasPixels = true;
    if (retained.has(kind)) chunks.push(bytes.subarray(start, end));
    if (kind === 'IEND') {
      if (len || !hasPixels) invalid();
      return { ...dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20), frames),
        transparency, codec: frames > 1 ? 'apng' : 'png_pipe', clean: Buffer.concat(chunks) };
    }
  }
  invalid();
}

function gif(bytes) {
  if (bytes.length < 20 || !['GIF87a', 'GIF89a'].includes(ascii(bytes, 0, 6))) invalid();
  const width = bytes.readUInt16LE(6), height = bytes.readUInt16LE(8);
  const palette = (flags) => (flags & 128) ? 3 * (2 << (flags & 7)) : 0;
  let cursor = 13 + palette(bytes[10]), frames = 0;
  const chunks = [bytes.subarray(0, cursor)];
  function blocks(pos) {
    while (pos < bytes.length) {
      const length = bytes[pos++];
      if (!length) return pos;
      pos += length;
    }
    invalid();
  }
  while (cursor < bytes.length) {
    const start = cursor;
    switch (bytes[cursor++]) {
      case 0x2c:
        if (cursor + 9 > bytes.length) invalid();
        cursor = blocks(cursor + 10 + palette(bytes[cursor + 8]));
        chunks.push(bytes.subarray(start, cursor));
        if (++frames > 600) invalid();
        break;
      case 0x21: {
        const kind = bytes[cursor++];
        if (kind === 0xf9 && bytes[cursor] !== 4) invalid();
        cursor = blocks(cursor);
        if (kind === 0xf9 || (kind === 0xff && bytes[start + 2] === 11 &&
            ['NETSCAPE2.0', 'ANIMEXTS1.0'].includes(ascii(bytes, start + 3, start + 14)))) {
          chunks.push(bytes.subarray(start, cursor));
        }
        break;
      }
      case 0x3b:
        if (frames < 1) invalid();
        chunks.push(bytes.subarray(start, cursor));
        return { ...dimensions(width, height, frames), transparency: true, codec: 'gif', clean: Buffer.concat(chunks) };
      default: invalid();
    }
  }
  invalid();
}

function webp(bytes) {
  if (bytes.length < 25 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WEBP' ||
      bytes.readUInt32LE(4) + 8 !== bytes.length) invalid();
  const chunks = [Buffer.from(bytes.subarray(0, 12))];
  const retained = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF']);
  let width = 0, height = 0, transparency = false, frames = 0, hasPixels = false;
  let cursor = 12;
  while (cursor + 8 <= bytes.length) {
    const start = cursor;
    const len = bytes.readUInt32LE(start + 4);
    cursor += 8 + len + (len % 2);
    if (cursor > bytes.length) invalid();
    const kind = ascii(bytes, start, start + 4);
    if (!retained.has(kind)) continue;
    let chunk = bytes.subarray(start, cursor);
    if (kind === 'VP8X') {
      if (len !== 10) invalid();
      chunk = Buffer.from(chunk);
      chunk[8] &= ~0x2c; // Remove metadata feature flags as well as their chunks.
      transparency = !!(chunk[8] & 0x10);
      width = 1 + chunk.readUIntLE(12, 3);
      height = 1 + chunk.readUIntLE(15, 3);
    } else if (kind === 'ANMF') {
      if (len < 24 || ++frames > 600) invalid();
      hasPixels = true;
    } else if (kind === 'VP8L') {
      if (len < 5 || chunk[8] !== 0x2f) invalid();
      hasPixels = true;
      if (!width) {
        const flags = chunk.readUInt32LE(9);
        width = (flags & 0x3fff) + 1;
        height = ((flags >>> 14) & 0x3fff) + 1;
        transparency = !!(flags & 0x10000000);
      }
    } else if (kind === 'VP8 ') {
      if (len < 10) invalid();
      hasPixels = true;
      if (!width) {
        if (chunk.subarray(11, 14).toString('hex') !== '9d012a') invalid();
        width = chunk.readUInt16LE(14) & 0x3fff;
        height = chunk.readUInt16LE(16) & 0x3fff;
      }
    }
    chunks.push(chunk);
  }
  if (cursor !== bytes.length || !hasPixels) invalid();
  const clean = Buffer.concat(chunks);
  clean.writeUInt32LE(clean.length - 8, 4);
  return { ...dimensions(width, height, frames || 1),
    transparency, codec: frames ? 'webp_anim' : 'webp_pipe', clean };
}

function jpeg(bytes) {
  if (bytes.length < 20 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) invalid();
  let width = 0, height = 0, cursor = 2, mayRotate = false, scans = 0;
  const chunks = [bytes.subarray(0, 2)];
  while (cursor + 2 <= bytes.length) {
    const start = cursor;
    if (bytes[cursor++] !== 0xff) invalid();
    while (bytes[cursor] === 0xff) cursor++;
    const kind = bytes[cursor++];
    if (kind === 0xd9 && scans && cursor === bytes.length) {
      chunks.push(bytes.subarray(start, cursor));
      return { ...dimensions(width, height), mayRotate, transparency: false, codec: 'mjpeg', clean: Buffer.concat(chunks) };
    }
    if (cursor + 2 > bytes.length) invalid();
    const len = bytes.readUInt16BE(cursor);
    if (len < 2 || cursor + len > bytes.length) invalid();
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      if (len < 8) invalid();
      height = bytes.readUInt16BE(cursor + 3);
      width = bytes.readUInt16BE(cursor + 5);
    }
    if (kind === 0xe1 && ascii(bytes, cursor + 2, cursor + 6) === 'Exif') mayRotate = true;
    const colorMarker = (kind === 0xe0 && len === 16 && ascii(bytes, cursor + 2, cursor + 7) === 'JFIF\0') ||
      (kind === 0xee && len === 14 && ascii(bytes, cursor + 2, cursor + 7) === 'Adobe');
    cursor += len;
    if (kind === 0xda) {
      if (++scans > 128) invalid();
      // JPEG stores escaped FF bytes and restart markers inside entropy-coded scan data.
      // Continue parsing other markers after that scan so later APP/COM data stays private too.
      let marker = bytes.indexOf(0xff, cursor);
      while (marker >= 0 && marker + 1 < bytes.length) {
        const next = bytes[marker + 1];
        if (next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) break;
        marker = bytes.indexOf(0xff, marker + 1);
      }
      if (marker < 0) invalid();
      cursor = marker;
    }
    if (colorMarker || (!(kind >= 0xe0 && kind <= 0xef) && kind !== 0xfe)) chunks.push(bytes.subarray(start, cursor));
  }
  invalid();
}

function avif(bytes) {
  if (bytes.length < 32 || ascii(bytes, 4, 8) !== 'ftyp') invalid();
  const boxLen = bytes.readUInt32BE(0);
  if (boxLen < 16 || boxLen > 4096 || boxLen > bytes.length) invalid();
  const brands = [ascii(bytes, 8, 12)];
  for (let pos = 16; pos + 4 <= boxLen; pos += 4) brands.push(ascii(bytes, pos, pos + 4));
  if (!brands.includes('avif') || brands.includes('avis')) invalid();
  // AVIF's image properties include a spatial extent. FFmpeg checks the actual stream before any resize.
  const spatial = bytes.indexOf('ispe', boxLen);
  if (spatial < 0 || spatial + 16 > bytes.length || bytes.readUInt32BE(spatial - 4) < 20) invalid();
  return { ...dimensions(bytes.readUInt32BE(spatial + 8), bytes.readUInt32BE(spatial + 12)),
    transparency: true, codec: 'mov', clean: null };
}

function inspectRaster(bytes, ext) {
  switch (ext) {
    case 'png': return png(bytes);
    case 'gif': return gif(bytes);
    case 'webp': return webp(bytes);
    case 'jpg': case 'jpeg': return jpeg(bytes);
    case 'avif': return avif(bytes);
    default: return invalid();
  }
}

function run(binary, args, input, limit, timeout = 9000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), timeout);
    const chunks = [];
    let bytes = 0;
    child.stdin.on('error', () => {});
    child.stdout.on('data', (data) => {
      bytes += data.length;
      if (bytes > limit) child.kill();
      else chunks.push(data);
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || bytes > limit) reject(new Error('Image processing failed'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input);
  });
}

function hasSharpEdges(ext, purpose) {
  return ['logo', 'map', 'screenshot'].includes(purpose) || (purpose === 'image' && ext === 'png');
}

function stored(bytes, ext, dims, role) {
  return { bytes, ext, width: dims.width, height: dims.height, role };
}

async function validateAnimation(bytes, info, config) {
  await run(config.imageFfmpeg || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
    '-threads', '1', '-protocol_whitelist', 'pipe', '-f', info.codec, '-i', 'pipe:0',
    '-map', '0:v:0', '-frames:v', String(Math.min(info.frames, 2)), '-f', 'null', '-'], bytes, 32);
}

async function generateRaster(bytes, ext, purpose, config) {
  const info = inspectRaster(bytes, ext);
  if (info.frames > 1) {
    // Retain timing, frame payloads, looping and alpha. All variants share these sanitized bytes.
    await validateAnimation(info.clean, info, config);
    const format = ext === 'jpeg' ? 'jpg' : ext;
    const picture = stored(info.clean, format, info, 'native');
    return Object.fromEntries(Object.keys(SIZES).map((name) => [name, { fallback: picture }]));
  }
  const ffmpeg = config.imageFfmpeg || 'ffmpeg';
  const preserve = info.transparency || hasSharpEdges(ext, purpose);
  const fallbackExt = preserve ? 'png' : 'jpg';
  const bySize = new Map();
  const input = (info.mayRotate || !info.clean) ? bytes : info.clean;
  const variants = {};
  for (const [name, maximum] of Object.entries(SIZES)) {
    const size = Math.min(maximum, Math.max(info.width, info.height));
    if (bySize.has(size)) {
      variants[name] = bySize.get(size);
      continue;
    }
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
      '-threads', '1', '-filter_threads', '1', '-max_alloc', '200000000', '-protocol_whitelist', 'pipe',
      '-f', info.codec, '-i', 'pipe:0', '-map', '0:v:0', '-map_metadata', '-1', '-frames:v', '1',
      '-vf', `scale=w='min(iw,${size})':h='min(ih,${size})':force_original_aspect_ratio=decrease`,
      '-threads', '1', '-f', 'image2pipe'];
    const params = preserve
      ? ['-c:v', 'png', '-pix_fmt', info.transparency ? 'rgba' : 'rgb24', '-compression_level', '5']
      : ['-c:v', 'mjpeg', '-q:v', name === 'thumbnail' ? '6' : name === 'optimized' ? '4' : '2'];
    const out = await run(ffmpeg, [...args, ...params, 'pipe:1'], input, MAX_BYTES);
    const decoded = inspectRaster(out, fallbackExt);
    let fallback = stored(out, fallbackExt, decoded, 'fallback');
    if (info.clean && !info.mayRotate && info.clean.length < out.length &&
        Math.max(info.width, info.height) <= size && FORMATS[ext] !== 'image/webp') {
      fallback = stored(info.clean, ext === 'jpeg' ? 'jpg' : ext, info, 'fallback');
    }
    let modern = null;
    try {
      const quality = name === 'high' ? '87' : '80';
      const rawEncoder = config.imageWebpEncoder || process.env.IMAGE_WEBP_ENCODER;
      const rawBytes = decoded.width * decoded.height * 4;
      const optimized = rawEncoder
        ? await run(rawEncoder, [String(decoded.width), String(decoded.height), preserve ? '0' : quality],
          await run(ffmpeg, [...args.slice(0, -2), '-c:v', 'rawvideo', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'],
            input, rawBytes), MAX_BYTES)
        : await run(ffmpeg, [...args, '-c:v', 'libwebp', '-lossless', preserve ? '1' : '0',
          '-quality', quality, '-compression_level', '3', 'pipe:1'], input, MAX_BYTES);
      if (optimized.length && optimized.length < fallback.bytes.length) {
        modern = stored(optimized, 'webp', inspectRaster(optimized, 'webp'), 'modern');
      }
    } catch {
      // A usable safe fallback is already ready if no modern encoder is installed or wins on bytes.
    }
    if (ext === 'webp' && info.clean?.length < (modern || fallback).bytes.length &&
        Math.max(info.width, info.height) <= size) {
      modern = stored(info.clean, 'webp', info, 'modern');
    }
    const result = modern ? { fallback, modern } : { fallback };
    bySize.set(size, result);
    variants[name] = result;
  }
  return variants;
}

module.exports = { FORMATS, MAX_BYTES, MAX_SVG_BYTES, SIZES, inspectRaster, generateRaster };
