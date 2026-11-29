'use strict';
// 可信客户端 IP（用于国家级地理参考；绝不用于安全身份判定）。
//
// 审计结论（沿用 middleware/ratelimit.js 的既有口径）：
// - Cloud Run 直连入口（ingress=all）下，X-Forwarded-For 的第一个值可被客户端伪造；
//   本模块**绝不读取 X-Forwarded-For**，任何调用方都不得以它作为可信来源。
// - 仅当 TRUSTED_CLIENT_IP_HEADER 明确配置（外部 LB 覆盖注入专用头、且 Cloud Run
//   ingress 已锁定到 LB）时，才读取该专用头的值；生产环境无该配置 → 无可用 IP（未知）。
// - 开发/测试直连 API 时回退 socket.remoteAddress（既有 ipOf 语义）；环回/私网地址返回 null，
//   不参与国家级推断。
// - 返回的 IP 只用于内存中的地理匹配，不得写库、写审计、写日志或下发给前端。
const net = require('node:net');
const { ipOf } = require('./middleware/ratelimit');
const { isNonPublicIPv4 } = require('./geoip');

function normalizeIp(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (s.startsWith('[') && s.includes(']')) s = s.slice(1, s.indexOf(']'));
  if (net.isIPv4(s)) return s;
  return ''; // IPv6 暂不支持本地库 → 未知（不猜测）
}

function trustedClientIp(req) {
  if (!req) return null;
  let raw;
  try { raw = ipOf(req); } catch (e) { return null; }
  const ip = normalizeIp(raw);
  if (!ip) return null;
  if (isNonPublicIPv4(ip)) return null;
  return ip;
}

module.exports = { trustedClientIp, normalizeIp };
