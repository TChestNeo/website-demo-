'use strict';
// 本地国家级 IP 地理库（IPv4 CIDR → ISO 3166-1 alpha-2）。
//
// 数据来源：MaxMind GeoLite2 Country（CSV），由 scripts/geoip-import-geolite2.js 离线导入。
// 许可（核验于 2026-10-23；MaxMind GeoLite EULA updated 2026-02-12）：
//   - GeoLite Data 的受版权保护元素按 CC BY-SA 4.0 授权，同时受 GeoLite EULA 约束；
//   - 必须署名（示例）："This product includes GeoLite Data created by MaxMind, available from
//     https://www.maxmind.com"；
//   - 需要 MaxMind 账户与 license key 才能下载；不得把 license key 写入仓库/日志/截图；
//   - 必须保持更新，并在新版本发布后 30 天内删除旧数据库（EULA §6.3）。
//
// 本地文件（默认 data/geoip-country.json；可用 GEOIP_COUNTRY_DB 覆盖）：
// { source, version(YYYY-MM-DD), generatedAt, license, attribution,
//   archiveSha256, rangesSha256, ranges:[{cidr,country,confidence}] }
// 完整性/新鲜度：source/version/generatedAt/license/attribution/rangesSha256 必填；
// generatedAt 超过 GEOIP_MAX_AGE_DAYS（默认 30）视为过期 → 未知；任何校验失败/缺失/损坏 → 未知。
// 功能默认关闭（GEOIP_ENABLED=false）；未显式启用时 lookup 恒为 null（页面显示「未知」）。
// 隐私：只做国家级匹配；不缓存/不记录/不返回原始 IP；本模块不写任何日志。
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_DB = path.join(__dirname, '..', 'data', 'geoip-country.json');
const NOTE = 'IP 推断，可能不准确';
const RETENTION_DAYS = 30;
const REQUIRED_SOURCE = 'GeoLite2-Country';
const ATTRIBUTION = 'This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com';
const LICENSE_TEXT = 'GeoLite EULA (updated 2026-02-12) + CC BY-SA 4.0 for copyrightable elements; attribution required';

const _displayNames = {};
function countryName(code, lang = 'zh') {
  const cc = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return '';
  try {
    if (!_displayNames[lang]) _displayNames[lang] = new Intl.DisplayNames([lang], { type: 'region' });
    return _displayNames[lang].of(cc) || cc;
  } catch (e) {
    return cc;
  }
}

function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v < 0 || v > 255) return null;
    n = (n * 256) + v;
  }
  return n >>> 0;
}

// 私有/环回/链路本地/保留网段：不参与国家级推断（未知而非猜测）。
function isNonPublicIPv4(ip) {
  const n = ipv4ToInt(ip);
  if (n == null) return true;
  const inRange = (base, bits) => {
    const b = ipv4ToInt(base);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (b & mask);
  };
  return inRange('0.0.0.0', 8) || inRange('10.0.0.0', 8) || inRange('100.64.0.0', 10) ||
    inRange('127.0.0.0', 8) || inRange('169.254.0.0', 16) || inRange('172.16.0.0', 12) ||
    inRange('192.168.0.0', 16) || inRange('224.0.0.0', 4) || inRange('240.0.0.0', 4);
}

function parseCidr(cidr) {
  const [base, bitsRaw] = String(cidr).split('/');
  const bits = Number(bitsRaw);
  if (!net.isIPv4(base) || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const start = ipv4ToInt(base);
  const size = Math.pow(2, 32 - bits);
  return { start, end: start + size - 1, country: null, confidence: null };
}

function canonicalRanges(ranges) {
  return JSON.stringify(ranges.map((r) => ({
    cidr: r.cidr,
    country: r.country,
    confidence: r.confidence
  })));
}

function rangesSha256(ranges) {
  return crypto.createHash('sha256').update(canonicalRanges(ranges)).digest('hex');
}

function validateDb(raw, nowMs, maxAgeDays) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not-object' };
  if (String(raw.source) !== REQUIRED_SOURCE) return { ok: false, reason: 'source' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw.version || ''))) return { ok: false, reason: 'version' };
  const generated = Date.parse(raw.generatedAt);
  if (!Number.isFinite(generated)) return { ok: false, reason: 'generatedAt' };
  const ageDays = (nowMs - generated) / 86400000;
  if (ageDays > maxAgeDays) return { ok: false, reason: 'stale', ageDays };
  if (!String(raw.license || '').includes('GeoLite EULA')) return { ok: false, reason: 'license' };
  if (!String(raw.attribution || '').includes('GeoLite Data created by MaxMind')) return { ok: false, reason: 'attribution' };
  if (!Array.isArray(raw.ranges)) return { ok: false, reason: 'ranges' };

  const ranges = [];
  for (const r of raw.ranges) {
    if (!r || typeof r.cidr !== 'string') continue;
    const cc = String(r.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) continue;
    const parsed = parseCidr(r.cidr);
    if (!parsed) continue;
    parsed.cidr = r.cidr;
    parsed.country = cc;
    parsed.confidence = ['low', 'medium', 'high'].includes(r.confidence) ? r.confidence : 'medium';
    ranges.push(parsed);
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);

  const expectedHash = String(raw.rangesSha256 || '');
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || expectedHash !== rangesSha256(ranges)) {
    return { ok: false, reason: 'integrity' };
  }
  if (raw.archiveSha256 != null && !/^[a-f0-9]{64}$/.test(String(raw.archiveSha256))) {
    return { ok: false, reason: 'archiveSha256' };
  }
  return { ok: true, ranges, ageDays, source: raw.source, version: raw.version, generatedAt: raw.generatedAt, license: raw.license, attribution: raw.attribution, archiveSha256: raw.archiveSha256 || null, rangesSha256: expectedHash };
}

function createResolver(config = {}) {
  const enabled = config.geoipEnabled === true;
  const file = config.geoipDbPath || process.env.GEOIP_COUNTRY_DB || DEFAULT_DB;
  const maxAgeDays = Number.isFinite(Number(config.geoipMaxAgeDays)) && Number(config.geoipMaxAgeDays) > 0
    ? Number(config.geoipMaxAgeDays)
    : 30;
  let cache = null;
  let cacheMtime = 0;
  let loaded = false;

  function ensure() {
    if (!enabled) { cache = null; loaded = true; return null; }
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch (e) { cache = null; loaded = true; return null; }
    if (!loaded || !cache || mtime !== cacheMtime) {
      let raw = null;
      try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { raw = null; }
      const v = raw ? validateDb(raw, Date.now(), maxAgeDays) : { ok: false, reason: 'read' };
      cache = v.ok ? v : null;
      cacheMtime = mtime;
      loaded = true;
    }
    return cache;
  }

  function lookup(ip) {
    if (!enabled) return null;
    const clean = String(ip || '').trim();
    if (!net.isIPv4(clean) || isNonPublicIPv4(clean)) return null;
    const db = ensure();
    if (!db || !db.ranges.length) return null;
    const n = ipv4ToInt(clean);
    let lo = 0;
    let hi = db.ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = db.ranges[mid];
      if (n < r.start) hi = mid - 1;
      else if (n > r.end) lo = mid + 1;
      else return { countryCode: r.country, countryName: countryName(r.country, 'zh'), countryNameEn: countryName(r.country, 'en'), confidence: r.confidence, source: 'ip_inferred' };
    }
    return null;
  }

  return {
    file,
    enabled,
    lookup,
    available: () => !!ensure(),
    meta: () => {
      const db = ensure();
      if (!db) return { enabled, available: false, maxAgeDays };
      return {
        enabled,
        available: true,
        source: db.source,
        version: db.version,
        generatedAt: db.generatedAt,
        ageDays: Math.round(db.ageDays * 10) / 10,
        maxAgeDays,
        license: db.license,
        attribution: db.attribution,
        archiveSha256: db.archiveSha256,
        rangesSha256: db.rangesSha256,
        ranges: db.ranges.length
      };
    }
  };
}

module.exports = {
  createResolver,
  countryName,
  isNonPublicIPv4,
  validateDb,
  rangesSha256,
  NOTE,
  RETENTION_DAYS,
  ATTRIBUTION,
  LICENSE_TEXT,
  DEFAULT_DB
};
