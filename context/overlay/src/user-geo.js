'use strict';
// 用户网络国家/地区参考记录（仅国家级、最小数据、30 天保留）。
// 字段：ISO 国家代码、来源(ip_inferred)、置信度、首次/最近观察时间、过期时间。
// 绝不存原始 IP / 城市 / 邮编 / 坐标 / ISP；查询失败或无匹配 → 不写记录（未知）。
const { RETENTION_DAYS } = require('./geoip');

const REFRESH_MS = 6 * 3600 * 1000; // 同日同国 6 小时内不重复写
const EXPIRES_MS = RETENTION_DAYS * 24 * 3600 * 1000;

function get(db, userId) {
  return db.prepare('SELECT * FROM user_geo_observations WHERE user_id = ?').get(userId) || null;
}

function record(db, userId, ip, geoip, now = new Date()) {
  if (!db || !userId || !ip || !geoip) return null;
  let hit = null;
  try { hit = geoip.lookup(ip); } catch (e) { hit = null; } // 查询失败安全降级为未知
  if (!hit || !/^[A-Z]{2}$/.test(String(hit.countryCode || ''))) return null;
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + EXPIRES_MS).toISOString();
  const existing = get(db, userId);
  if (existing && existing.country_code === hit.countryCode &&
      Date.parse(existing.last_seen_at) > now.getTime() - REFRESH_MS) {
    return existing; // 节流：避免每请求写库
  }
  const firstSeen = existing && existing.country_code === hit.countryCode ? existing.first_seen_at : nowIso;
  db.prepare(`INSERT INTO user_geo_observations
      (user_id, country_code, source, confidence, first_seen_at, last_seen_at, expires_at, updated_at)
    VALUES (?, ?, 'ip_inferred', ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      country_code = excluded.country_code,
      source = excluded.source,
      confidence = excluded.confidence,
      first_seen_at = excluded.first_seen_at,
      last_seen_at = excluded.last_seen_at,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at`)
    .run(userId, hit.countryCode, hit.confidence || 'medium', firstSeen, nowIso, expiresAt, nowIso);
  return get(db, userId);
}

function read(db, userId, now = new Date()) {
  if (!db || !userId) return null;
  // 惰性清除过期记录（保留期策略；不保留历史）
  db.prepare('DELETE FROM user_geo_observations WHERE expires_at <= ?').run(now.toISOString());
  const row = get(db, userId);
  if (!row) return null;
  if (Date.parse(row.expires_at) <= now.getTime()) {
    db.prepare('DELETE FROM user_geo_observations WHERE user_id = ?').run(userId);
    return null;
  }
  return row;
}

function clear(db, userId) {
  const row = get(db, userId);
  if (row) db.prepare('DELETE FROM user_geo_observations WHERE user_id = ?').run(userId);
  return row;
}

module.exports = { record, read, clear, REFRESH_MS, EXPIRES_MS };
