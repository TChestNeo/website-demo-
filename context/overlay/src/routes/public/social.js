'use strict';
// SlatiDB 云同步（P3）：响应形状与 localStorage 数据结构逐字段一致，前端零适配。
// nations/topics 存 verbatim JSON（服务端只覆盖 id/createdAt/status/memberCount）；
// teams 一期只读 + 服务端种子（与 storage.js 种子同数据，本地种子保留为离线兜底）；
// following 整对象 PUT 替换（与 saveFollowing 的全量覆盖语义一致）。
// following.users 自 v0.2.21.0 起为 users.id 引用（017 迁移显示名 → id，用户主页上线兑现 005 承诺）；
// PUT 只收 /^USR-\d{6}$/，遗留显示名静默丢弃（storage.js mergeFollowing 会把 localStorage 旧演示名并回 PUT，防回流）。

const fs = require('node:fs');
const path = require('node:path');
const { HttpError, sendJson, readJson, readRawBuffer } = require('../../http');
const { requireSession, hashToken, readToken } = require('../../middleware/auth');
const { insertWithId, pad6 } = require('../../ids');
const {
  createModerationItem, l0Screen, screenTextTarget, newAccountOverLimit, isDuplicate, applyDecision
} = require('../../moderation/pipeline');
const { hashOf } = require('../../moderation/rules');
const queue = require('../../moderation/queue');
const { ipOf } = require('../../middleware/ratelimit');
// v10.28.52.0 团队 XP 双向记账（五事件数值表；钩子：发帖 teamId/赞/收藏/转发）
const { gainTeamXp, loseTeamXp } = require('./team-xp');
const { assetIdFor, attachableImage, insertPostImages } = require('../../image-asset-access');

const MAX_POST_LEN = 2000;
const MAX_COMMENT_LEN = 2000; // comments.content ≤2000（写入层校验，同 005 注释）
const MAX_MEDIA = 3;
const WORLD_TYPE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const WORLD_CLIENT_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const WORLD_METADATA_MAX = 32 * 1024;
const WORLD_RESERVED_KEYS = new Set([
  'id', 'ownerId', 'type', 'name', 'description', 'lore', 'metadata', 'clientKey',
  'status', 'createdAt', 'updatedAt', 'cloudSync', 'cloudSyncError'
]);
// v0.2.23.0 卡片背景预设白名单（迁移 018 users.card_bg；auth.js PATCH /auth/me 同名单校验，两处须同步）
// v0.2.58.22 追加 6 单色/黑白系预设（免费层横幅颜色：solid-* 单色 + mono-* 黑白渐变）
const CARD_BG_KEYS = ['glass-frost', 'glass-ocean', 'glass-violet', 'glass-rose', 'glass-mint', 'glass-sunset', 'glass-clear', 'solid-black', 'solid-white', 'solid-gray', 'mono-bw', 'mono-silver', 'mono-charcoal'];
// v0.2.53.0 卡片边缘主题（迁移 027 users.card_edge；FC 14 键；auth.js 必须同步）
const CARD_EDGE_KEYS = ['paper', 'treasure', 'tech1', 'tech2', 'tech3', 'tech4', 'tech5', 'tech6', 'paint1', 'paint2', 'paint3', 'paint4', 'paint5', 'paint6'];

// v10.28.52.0 等级奖励装饰品白名单（与 auth.js 同款两份——各文件自持口径是既有惯例）
const FRAME_KEYS = ['rookie-frame', 'champion-frame'];
const TITLE_KEYS = ['veteran-title'];
// v0.2.25.0 页面背景图片（020 列）校验口径：仅本站直传路径或 http(s) 外链（与 auth.js 同）
const PAGE_BG_IMAGE_RE = /^(\/uploads\/UPL-[A-Za-z0-9]+\.(jpg|jpeg|png|gif|webp)|https?:\/\/.)/i;
// v0.2.58.25 裁切矩形校验（030 列，与 auth.js 同款复制——58.22 CARD_BG_KEYS 双处先例）：归一化 {x,y,w,h} 0..1；
// GET 只读侧用 parseCropSafe（坏值宽容回 null）；写侧严格版在 auth.js PATCH
function parseCrop(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError('VALIDATION', '裁切参数无效');
  const { x, y, w, h } = v;
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) throw new HttpError('VALIDATION', '裁切参数无效');
  if (x < 0 || y < 0 || x > 1 || y > 1 || w <= 0 || h <= 0 || w > 1 || h > 1) throw new HttpError('VALIDATION', '裁切参数无效');
  if (x + w > 1 + 1e-6 || y + h > 1 + 1e-6) throw new HttpError('VALIDATION', '裁切参数无效');
  return { x, y, w, h };
}
function parseCropSafe(raw) {
  if (raw === null || raw === undefined) return null;
  let v = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch (e) { return null; } }
  try { return parseCrop(v); } catch (e) { return null; }
}

// ── v0.2.16.0 帖子媒体上传（社区多图/视频）──
// 大小上限：图片 10MB（腾讯 IMS base64 上限）；视频 30MB（Cloud Run 请求 32MiB 硬顶留边距）。
// v0.2.59.20 制图数据（国家三步创建）：不设小上限，走 Cloud Run 请求硬顶 30MB；其余格式上限不变。
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_MAP_BYTES = 30 * 1024 * 1024;
// posts.media 只收本站上传路径（历史任意字符串 URL 是洞，且无客户端在用，收紧无回归）
const MEDIA_URL_RE = /^\/uploads\/UPL-[A-Za-z0-9]+\.(jpg|jpeg|png|gif|webp|mp4|webm|mov)$/;
const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  svg: 'image/svg+xml', geojson: 'application/geo+json', json: 'application/json',
  shp: 'application/octet-stream', zip: 'application/zip'
};
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const MAP_EXTS = ['svg', 'geojson', 'json', 'shp', 'zip', 'jpg', 'jpeg', 'png', 'gif', 'webp'];

// 魔数嗅探防伪装（扩展名白名单之外再验真实内容头）
function checkMagic(ext, buf) {
  switch (ext) {
    case 'jpg': case 'jpeg': return buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
    case 'png': return buf.length >= 4 && buf.readUInt32BE(0) === 0x89504E47;
    case 'gif': return buf.length >= 4 && buf.toString('ascii', 0, 4) === 'GIF8';
    case 'webp': return buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    case 'mp4': case 'mov': return buf.length >= 8 && (buf.toString('ascii', 4, 8) === 'ftyp' || buf.toString('ascii', 4, 8) === 'moov');
    case 'webm': return buf.length >= 4 && buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3;
    case 'zip': return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B;
    case 'svg': { const s = buf.toString('utf8', 0, 512).trim(); return /^(<svg|<\?xml)/i.test(s); }
    case 'geojson': case 'json': { const s = buf.toString('utf8', 0, 512).trim(); return s.startsWith('{') || s.startsWith('['); }
    case 'shp': return true; // 二进制 shapefile（无跨版本可靠魔数，非空即收）
    default: return false;
  }
}

const TEAM_SEED = [
  { id: 'team-1', name: 'Etheria Editorial Board', avatar: 'EE', color: '#4648d4', role: 'Admin', members: 8, nations: ['Republic of Etheria'] },
  { id: 'team-2', name: 'Cartography Guild', avatar: 'CG', color: '#8127cf', role: 'Editor', members: 15, nations: ['Kingdom of Aethelgard'] },
  { id: 'team-3', name: 'Lore Keepers', avatar: 'LK', color: '#16a34a', role: 'Contributor', members: 6, nations: ['Neo-Venice Collective'] }
];

function parseJson(v) {
  try { return JSON.parse(v); } catch { return null; }
}

// 表空则种子（幂等）
function seedTeams(db) {
  if (db.prepare('SELECT count(*) AS n FROM teams').get().n > 0) return;
  const iso = new Date().toISOString();
  const ins = db.prepare('INSERT INTO teams (id, data, created_at) VALUES (?, ?, ?)');
  for (const t of TEAM_SEED) ins.run(t.id, JSON.stringify(t), iso);
}

// 写操作限流（默认 30/min/用户，测试可覆盖 config.rateLimits.socialWrite）
function writeLimit(ctx) {
  const w = (ctx.config.rateLimits || {}).socialWrite || { max: 30, windowMs: 60000 };
  return ctx.limiter('sw:user:' + ctx.user.id, w.max, w.windowMs);
}

// v0.2.49.0 获得类经验（后端实时记录）：别人对你做（粉丝/赞/评论/收藏）→ users.xp_gained 累加。
// 只进不出（取消不扣回，防刷循环）；自操作由调用方排除；amount 未配置 = 不记（防 config 缺块崩路由）。
function gainXp(c, userId, key) {
  const n = (((c.config || {}).xp || {}).gained || {})[key];
  if (!userId || !n) return;
  c.db.prepare('UPDATE users SET xp_gained = xp_gained + ? WHERE id = ?').run(n, userId);
}

function requireName(body, max, label) {
  const name = String(body && body.name || '').trim();
  if (!name || name.length > max) throw new HttpError('VALIDATION', `${label}需 1-${max} 字符`);
  return name;
}

function worldMetadata(body) {
  let source;
  if (Object.prototype.hasOwnProperty.call(body, 'metadata')) {
    if (!body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
      throw new HttpError('VALIDATION', '世界 metadata 需为对象');
    }
    source = body.metadata;
  } else {
    source = {};
    for (const key of Object.keys(body)) {
      if (!WORLD_RESERVED_KEYS.has(key)) source[key] = body[key];
    }
  }

  const clean = {};
  for (const key of Object.keys(source)) {
    if (WORLD_RESERVED_KEYS.has(key) || key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(key)) throw new HttpError('VALIDATION', '世界 metadata 字段名无效');
    clean[key] = source[key];
  }
  let json;
  try { json = JSON.stringify(clean); } catch { throw new HttpError('VALIDATION', '世界 metadata 无法序列化'); }
  if (Buffer.byteLength(json, 'utf8') > WORLD_METADATA_MAX) throw new HttpError('VALIDATION', '世界 metadata 不能超过 32KB');
  return { clean, json };
}

function publicWorld(row) {
  const metadata = parseJson(row.metadata_json) || {};
  return {
    ...metadata,
    id: row.id,
    type: row.type_key,
    name: row.name,
    description: row.description,
    lore: row.description,
    metadata,
    clientKey: row.client_key,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function register(router, ctx) {
  // ── 非 Nation worlds（登录用户私有归档；clientKey 保证断网重试幂等）──
  router.add('GET', '/api/social/worlds', requireSession((req, res, c) => {
    const rows = c.db.prepare(
      "SELECT * FROM worlds WHERE owner_id = ? AND status != 'deleted' ORDER BY created_at DESC, seq DESC"
    ).all(c.user.id);
    sendJson(res, 200, { worlds: rows.map(publicWorld) });
  }));

  router.add('POST', '/api/social/worlds', requireSession(async (req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req, 64 * 1024);
    const type = String(body.type || '').trim().toLowerCase();
    if (!WORLD_TYPE_RE.test(type) || type === 'nation') throw new HttpError('VALIDATION', '世界类型无效');
    const name = requireName(body, 120, '世界名称');
    const description = String(body.description !== undefined ? body.description : (body.lore || '')).trim();
    if (description.length > 5000) throw new HttpError('VALIDATION', '世界简介最长 5000 字符');
    const clientKey = String(body.clientKey || '').trim();
    if (!WORLD_CLIENT_KEY_RE.test(clientKey)) throw new HttpError('VALIDATION', '世界 clientKey 无效');
    const meta = worldMetadata(body);

    const previous = c.db.prepare('SELECT * FROM worlds WHERE owner_id = ? AND client_key = ?')
      .get(c.user.id, clientKey);
    if (previous) {
      sendJson(res, 200, { world: publicWorld(previous), idempotent: true });
      return;
    }

    const iso = new Date().toISOString();
    const { id } = insertWithId(c.db, 'worlds',
      ['owner_id', 'type_key', 'name', 'description', 'metadata_json', 'client_key', 'status', 'created_at', 'updated_at'],
      [c.user.id, type, name, description, meta.json, clientKey, 'active', iso, iso],
      (s) => 'WLD-' + pad6(s));
    const row = c.db.prepare('SELECT * FROM worlds WHERE id = ?').get(id);
    sendJson(res, 200, { world: publicWorld(row), idempotent: false });
  }));

  // ── nations ──
  router.add('GET', '/api/social/nations', (req, res, c) => {
    const rows = c.db.prepare("SELECT data FROM nations WHERE status = 'visible' ORDER BY seq").all();
    sendJson(res, 200, { nations: rows.map(r => parseJson(r.data)) });
  });

  // 我的国家（v0.2.59.12 首页「我的世界」真实数据接入；无会话 401）
  router.add('GET', '/api/social/nations/mine', requireSession((req, res, c) => {
    const rows = c.db.prepare("SELECT data FROM nations WHERE owner_id = ? AND status = 'visible' ORDER BY created_at DESC").all(c.user.id);
    sendJson(res, 200, { nations: rows.map(r => parseJson(r.data)) });
  }));

  router.add('POST', '/api/social/nations', requireSession(async (req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req, 64 * 1024);
    const name = requireName(body, 60, '国名');
    const lore = String(body.lore || '');
    if (lore.length > 2000) throw new HttpError('VALIDATION', '介绍最长 2000 字符');
    const iso = new Date().toISOString();
    const nation = { ...body, name, lore, id: '', createdAt: iso, status: 'active' };
    const { id } = insertWithId(c.db, 'nations', ['owner_id', 'data', 'status', 'created_at', 'updated_at'],
      [c.user.id, JSON.stringify(nation), 'visible', iso, iso], (s) => 'NAT-' + pad6(s));
    nation.id = id;
    c.db.prepare('UPDATE nations SET data = ? WHERE id = ?').run(JSON.stringify(nation), id);
    // L0 门禁（0 元）：零容忍 → 下架+封号；warning/spam → l0_hold 人工；pass → 夜间批处理
    screenTextTarget(c.db, ctx.config, ctx.moderation.blocklist, {
      targetType: 'nation', targetId: id, text: name + ' ' + lore,
      hash: hashOf(name + ' ' + lore), userId: c.user.id, table: 'nations'
    });
    sendJson(res, 200, { nation });
  }));

  // ── topics ──
  router.add('GET', '/api/social/topics', (req, res, c) => {
    const rows = c.db.prepare("SELECT data FROM topics WHERE status = 'visible' ORDER BY seq").all();
    sendJson(res, 200, { topics: rows.map(r => parseJson(r.data)) });
  });

  router.add('POST', '/api/social/topics', requireSession(async (req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req, 64 * 1024);
    const name = requireName(body, 60, '话题名');
    const description = String(body.description || '');
    if (description.length > 500) throw new HttpError('VALIDATION', '简介最长 500 字符');
    const iso = new Date().toISOString();
    const topic = { ...body, name, description, id: '', createdAt: iso, memberCount: 1 };
    const { id } = insertWithId(c.db, 'topics', ['creator_id', 'data', 'status', 'created_at', 'updated_at'],
      [c.user.id, JSON.stringify(topic), 'visible', iso, iso], (s) => 'TOP-' + pad6(s));
    topic.id = id;
    c.db.prepare('UPDATE topics SET data = ? WHERE id = ?').run(JSON.stringify(topic), id);
    screenTextTarget(c.db, ctx.config, ctx.moderation.blocklist, {
      targetType: 'topic', targetId: id, text: name + ' ' + description,
      hash: hashOf(name + ' ' + description), userId: c.user.id, table: 'topics'
    });
    sendJson(res, 200, { topic });
  }));

  // ── teams（只读 + 种子）──
  router.add('GET', '/api/social/teams', (req, res, c) => {
    seedTeams(c.db);
    const rows = c.db.prepare('SELECT data FROM teams ORDER BY seq').all();
    sendJson(res, 200, { teams: rows.map(r => parseJson(r.data)) });
  });

  // ── posts（P7：先发后审）──
  // L0 门禁同步：零容忍 → status removed + 直接封号（跳过阶梯）；warning/spam → visible + l0_hold 人工；
  // pass 纯文字 → visible + queued（夜间批处理）。
  // pass 带媒体（v0.2.16.0 收紧为本站 /uploads/ 上传）：IMS 已配置且首图为图片 → pending + IMS 即时（过审才 visible）；
  //   其余（IMS 未配置 / 首图为视频——视频 base64 必超 IMS 10MB）→ visible + queued 先发后审
  //   （queued 滞留无害：cron 生产不跑，仅当 IMS+cron 启用后才被处理）。
  // 处罚生效：禁言/发布受限用户 POST 直接 403。
  function postRow(db, row, viewerId) {
    const author = db.prepare('SELECT id, display_name, avatar_url FROM users WHERE id = ?').get(row.author_id);
    // v0.2.17.0：计数随行（索引 idx_likes_target / idx_comments_post 命中，微秒级）
    const likeCount = db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'post' AND target_id = ?").get(row.id).n;
    const commentCount = db.prepare("SELECT count(*) AS n FROM comments WHERE post_id = ? AND status = 'visible'").get(row.id).n;
    const likedByMe = viewerId
      ? !!db.prepare("SELECT 1 FROM content_likes WHERE user_id = ? AND target_type = 'post' AND target_id = ?").get(viewerId, row.id)
      : false;
    // v0.2.18.0 转发随行（索引 idx_posts_repost_of 命中，微秒级）：
    // repostedByMe 任意状态都算已转发——removed 行点按 = 撤销（与点赞开关同感）；
    // repostOf 浅嵌一层不递归：原帖存在且 visible 才嵌，否则 null（前端渲染「原帖已删除或不可见」占位）。
    // 查询预算：每行 +2 索引查询、转发行再 +3（原帖/原帖作者/双计数）——LIMIT 100 微秒级可接受；
    // feed 变大时首候选优化 = GROUP BY repost_of 批量计数。
    const repostCount = db.prepare('SELECT count(*) AS n FROM posts WHERE repost_of = ?').get(row.id).n;
    const repostedByMe = viewerId
      ? !!db.prepare('SELECT 1 FROM posts WHERE repost_of = ? AND author_id = ?').get(row.id, viewerId)
      : false;
    const repostOfId = row.repost_of || null;
    let repostOf = null;
    if (repostOfId) {
      const orig = db.prepare("SELECT * FROM posts WHERE id = ? AND status = 'visible'").get(repostOfId);
      if (orig) {
        const oa = db.prepare('SELECT id, display_name, avatar_url FROM users WHERE id = ?').get(orig.author_id);
        repostOf = {
          id: orig.id,
          authorId: orig.author_id,
          authorName: oa ? oa.display_name : 'Anonymous',
          avatarUrl: oa ? oa.avatar_url : null,
          content: orig.content,
          media: parseJson(orig.media) || [],
          createdAt: orig.created_at,
          likeCount: db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'post' AND target_id = ?").get(orig.id).n,
          commentCount: db.prepare("SELECT count(*) AS n FROM comments WHERE post_id = ? AND status = 'visible'").get(orig.id).n
        };
      }
    }
    return {
      id: row.id,
      authorId: row.author_id,
      authorName: author ? author.display_name : 'Anonymous',
      avatarUrl: author ? author.avatar_url : null,
      content: row.content,
      media: parseJson(row.media) || [],
      topicId: row.topic_id,
      teamId: row.team_id || null, // v0.2.59.x 团队归属随行（个人帖 null）
      status: row.status,
      createdAt: row.created_at,
      likeCount, commentCount, likedByMe,
      repostOfId, repostOf, repostCount, repostedByMe,
      // v0.2.20.0 浏览/收藏随行（favorites 表 005 已有；view_count 列 016 加）
      viewCount: row.view_count || 0,
      favoritedByMe: viewerId
        ? !!db.prepare("SELECT 1 FROM favorites WHERE user_id = ? AND target_type = 'post' AND target_id = ?").get(viewerId, row.id)
        : false
    };
  }

  // 评论行映射（头像随行，前端零适配）
  function commentRow(db, row) {
    const author = db.prepare('SELECT id, display_name, avatar_url FROM users WHERE id = ?').get(row.author_id);
    return {
      id: row.id,
      postId: row.post_id,
      parentId: row.parent_id || null,
      authorId: row.author_id, // v0.2.21.0：评论作者 id（个人主页链铺路；additive）
      authorName: author ? author.display_name : 'Anonymous',
      avatarUrl: author ? author.avatar_url : null,
      content: row.content,
      status: row.status, // 前端据此提示「内容违反社区规则，已被拦截」
      createdAt: row.created_at
    };
  }

  // v0.2.17.0 可选鉴权：公共 GET 只读识别登录态（不调 authenticate——那会抛 401 且 recordActivity 污染 DAU）。
  // cookie 缺失/坏/过期、账号 banned/deleted → 一律匿名；只返回 user id 供 likedByMe 用。
  function optionalViewer(req, c) {
    const token = readToken(req, c.config.sessionCookie);
    if (!token) return null;
    try {
      const row = c.db.prepare(`
        SELECT u.id FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.status NOT IN ('banned','deleted')
      `).get(hashToken(token), new Date().toISOString());
      return row ? row.id : null;
    } catch { return null; }
  }

  router.add('GET', '/api/social/posts', (req, res, c) => {
    const viewerId = optionalViewer(req, c);
    // v0.2.59.x 团队频道过滤：?teamId= 服务端按 team_id 过滤（成员资格校验，非仅前端隐藏）
    const teamId = req.query.teamId ? String(req.query.teamId).slice(0, 64) : null;
    if (teamId) {
      if (!viewerId) throw new HttpError('FORBIDDEN', '请先登录');
      const { memberAccess } = require('../../team-perms');
      if (!memberAccess(c.db, teamId, viewerId).memberRow) throw new HttpError('FORBIDDEN', '你不是该团队成员');
      const rows = c.db.prepare("SELECT * FROM posts WHERE status = 'visible' AND team_id = ? ORDER BY seq DESC LIMIT 100").all(teamId);
      sendJson(res, 200, { posts: rows.map(r => postRow(c.db, r, viewerId)), teamId });
      return;
    }
    const rows = c.db.prepare("SELECT * FROM posts WHERE status = 'visible' ORDER BY seq DESC LIMIT 100").all();
    sendJson(res, 200, { posts: rows.map(r => postRow(c.db, r, viewerId)) });
  });

  router.add('POST', '/api/social/posts', requireSession(async (req, res, c) => {
    const w = (ctx.config.rateLimits || {}).postsWrite || { max: 10, windowMs: 600000 };
    if (!ctx.limiter('pw:user:' + c.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '发帖过于频繁');
    const body = await readJson(req, 64 * 1024);
    const content = String(body.content || '').trim();
    if (!content || content.length > MAX_POST_LEN) throw new HttpError('VALIDATION', `内容需 1-${MAX_POST_LEN} 字符`);
    const media = Array.isArray(body.media)
      ? body.media.filter(m => typeof m === 'string' && m.length > 0).slice(0, MAX_MEDIA) : [];
    // v0.2.16.0：media 只收本站 /uploads/ 白名单路径（防任意 URL/穿越注入卡片 HTML）
    if (media.some(m => !assetIdFor(m) && !MEDIA_URL_RE.test(m))) throw new HttpError('VALIDATION', '媒体地址无效');
    const topicId = body.topicId ? String(body.topicId).slice(0, 64) : null;
    // v10.28.52.0 团队频道上传 + v0.2.59.x 发布身份：显式 publishAs 字段（personal|team）——
    // 缺省一律 400（不把缺少身份悄悄当作个人发布）；team 需 teamId + team.publish 权限；
    // 附件归属一致（团队帖引团队附件、个人帖拒团队附件、附件行不存在放行兼容旧数据）。
    const publishAs = String(body.publishAs || '');
    if (publishAs !== 'personal' && publishAs !== 'team') throw new HttpError('VALIDATION', '请选择发布身份');
    const teamId = publishAs === 'team' ? String(body.teamId || '').slice(0, 64) : null;
    if (publishAs === 'team' && !teamId) throw new HttpError('VALIDATION', '请选择发布团队');
    if (teamId) {
      const { requireTeamPerm } = require('../../team-perms');
      requireTeamPerm(c.db, teamId, c.user.id, 'team.publish');
      // 附件归属一致性：团队帖引用的媒体必须也是团队归属（防「附件属个人、帖属团队」）
      for (const m of media) {
        if (assetIdFor(m)) continue;
        const fid = String(m).split('/').pop().split('.')[0];
        const up = c.db.prepare('SELECT team_id FROM uploads WHERE id = ?').get(fid);
        if (!up) throw new HttpError('VALIDATION', '媒体附件不存在：' + m);
        if ((up.team_id || null) !== teamId) throw new HttpError('FORBIDDEN', '媒体附件与发布身份不一致，请以团队身份重新上传');
      }
    } else {
      // 个人发布：存在且属团队的附件拒绝（防「附件属团队、帖属个人」跨归属复用）；
      // 附件行不存在则放行（旧口径兼容——附件可能被删，历史帖照常可发）。
      for (const m of media) {
        if (assetIdFor(m)) continue;
        const fid = String(m).split('/').pop().split('.')[0];
        const up = c.db.prepare('SELECT team_id FROM uploads WHERE id = ?').get(fid);
        if (up && up.team_id) throw new HttpError('FORBIDDEN', '该附件属于团队，不能用于个人发布');
      }
    }

    const iso = new Date().toISOString();
    // 处罚生效：禁言 / 发布受限
    if (c.user.muted_until && c.user.muted_until > iso) throw new HttpError('RESTRICTED', '你已被禁言，暂时无法发帖');
    if (c.user.rate_limited_until && c.user.rate_limited_until > iso) throw new HttpError('RESTRICTED', '发布频率受限，请稍后再试');
    // 新号频控：注册 N 天内 24h ≤maxPosts（L0，0 元）
    const mc = (ctx.config.moderation || {});
    const newSince = new Date(new Date(iso).getTime() - (mc.newAccountDays || 7) * 86400 * 1000).toISOString();
    if (c.user.created_at > newSince && newAccountOverLimit(c.db, c.user.id, mc.newAccountDailyPosts || 5, iso)) {
      throw new HttpError('RESTRICTED', '新账号每日最多发 5 帖，请明天再来');
    }
    // sha1 精确去重（24h 内同内容）
    const hash = hashOf(content);
    if (isDuplicate(c.db, c.user.id, hash, iso)) throw new HttpError('RESTRICTED', '请勿重复发布相同内容');

    const l0 = l0Screen(content, ctx.moderation.blocklist);
    // v0.2.16.0：只有「IMS 已配置且首图为图片」才 pending 先审后发；其余先发后审（见上方注释）
    const mediaNeedsReview = media.length > 0;
    const hasVideo = media.some(m => /\.(mp4|webm|mov)$/i.test(m));
    const postStatus = l0.verdict === 'reject' ? 'removed' : (mediaNeedsReview ? 'pending' : 'visible');
    const { id } = c.db.transaction(() => {
      for (const url of media) {
        const assetId = assetIdFor(url);
        if (assetId && attachableImage(c.db, assetId, c.user.id, teamId).state !== 'ready') {
          throw new HttpError('CONFLICT', '图片尚未处理完成，请等待后重试');
        }
      }
      const post = insertWithId(c.db, 'posts', ['author_id', 'topic_id', 'content', 'media', 'team_id', 'status', 'created_at', 'updated_at'],
        [c.user.id, topicId, content, JSON.stringify(media), teamId, postStatus, iso, iso], (s) => 'PST-' + pad6(s));
      insertPostImages(c.db, post.id, media);
      return post;
    })();
    if (teamId) gainTeamXp(c, teamId, 'upload');

    if (l0.verdict === 'reject') {
      const itemId = createModerationItem(c.db, {
        kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'high', ruleHits: l0.hits
      });
      applyDecision(c.db, ctx.config, { itemId, action: 'ban', actor: 'system', reasonCode: 'zero_tolerance', userId: c.user.id });
    } else if (l0.verdict === 'hold' && !hasVideo) {
      createModerationItem(c.db, {
        kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'normal', ruleHits: l0.hits
      });
    } else if (media.length) {
      const itemId = createModerationItem(c.db, {
        kind: 'image', targetType: 'post', targetId: id, contentHash: hash,
        status: 'queued', priority: 'normal', ruleHits: null
      });
      const item = c.db.prepare('SELECT * FROM moderation_items WHERE id = ?').get(itemId);
      // The existing image queue worker can recover unfinished reviews after a restart.
      queue.processImageItem(c, item).catch(() => {});
    } else {
      createModerationItem(c.db, {
        kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
        status: 'queued', priority: 'normal', ruleHits: null
      });
    }
    const row = c.db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    sendJson(res, 200, { post: postRow(c.db, row), moderation: { verdict: l0.verdict, reasonCode: l0.reasonCode } });
  }));

  // ── 单帖详情（v0.2.17.0：Twitter 式点帖看评论，独立帖页数据源）──
  // v0.2.20.0：每打开一次浏览量 +1（简单累计口径；正式发布再考虑 viewer 去重）
  router.add('GET', '/api/social/posts/:id', (req, res, c) => {
    let row = c.db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
    if (!row || row.status !== 'visible') throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    c.db.prepare('UPDATE posts SET view_count = view_count + 1 WHERE id = ?').run(row.id);
    row = c.db.prepare('SELECT * FROM posts WHERE id = ?').get(row.id);
    sendJson(res, 200, { post: postRow(c.db, row, optionalViewer(req, c)) });
  });

  // ── 点赞（v0.2.17.0：幂等开关；content_likes 自然主键去重）──
  // v0.2.49.0：新赞（changes>0）且非自赞 → 给作者 +15 获得类经验（后端实时记，重复赞不二次记）
  router.add('POST', '/api/social/posts/:id/like', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const post = c.db.prepare('SELECT id, status, author_id, team_id FROM posts WHERE id = ?').get(req.params.id);
    if (!post || post.status !== 'visible') throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    const info = c.db.prepare("INSERT OR IGNORE INTO content_likes (user_id, target_type, target_id, created_at) VALUES (?, 'post', ?, ?)")
      .run(c.user.id, post.id, new Date().toISOString());
    if (info.changes > 0 && post.author_id !== c.user.id) gainXp(c, post.author_id, 'like');
    if (info.changes > 0 && post.team_id) gainTeamXp(c, post.team_id, 'like'); // 团队帖获赞 +16
    const likeCount = c.db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'post' AND target_id = ?").get(post.id).n;
    sendJson(res, 200, { liked: true, likeCount });
  }));

  router.add('DELETE', '/api/social/posts/:id/like', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验帖子存在：对已下架帖取消点赞 = 无害 no-op（幂等）
    const post = c.db.prepare('SELECT id, team_id FROM posts WHERE id = ?').get(req.params.id);
    const info = c.db.prepare("DELETE FROM content_likes WHERE user_id = ? AND target_type = 'post' AND target_id = ?")
      .run(c.user.id, req.params.id);
    if (info.changes > 0 && post && post.team_id) loseTeamXp(c, post.team_id, 'like'); // 团队帖取消赞 -16（少一个就收走）
    const likeCount = c.db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'post' AND target_id = ?").get(req.params.id).n;
    sendJson(res, 200, { liked: false, likeCount });
  }));

  // ── 收藏（v0.2.20.0：星标开关；favorites 表 005 已有 target_type='post'，零迁移）──
  // v0.2.49.0：新收藏（changes>0）且非自藏 → 给作者 +12（「保存」= 星标收藏按钮，站点用词「收藏」）
  router.add('POST', '/api/social/posts/:id/favorite', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const post = c.db.prepare('SELECT id, status, author_id, team_id FROM posts WHERE id = ?').get(req.params.id);
    if (!post || post.status !== 'visible') throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    const info = c.db.prepare("INSERT OR IGNORE INTO favorites (user_id, target_type, target_id, created_at) VALUES (?, 'post', ?, ?)")
      .run(c.user.id, post.id, new Date().toISOString());
    if (info.changes > 0 && post.author_id !== c.user.id) gainXp(c, post.author_id, 'favorite');
    if (info.changes > 0 && post.team_id) gainTeamXp(c, post.team_id, 'favorite'); // 团队帖被收藏 +36
    sendJson(res, 200, { favorited: true });
  }));

  router.add('DELETE', '/api/social/posts/:id/favorite', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验帖子存在：对已下架帖取消收藏 = 无害 no-op（幂等，与取消点赞同口径）
    const post = c.db.prepare('SELECT id, team_id FROM posts WHERE id = ?').get(req.params.id);
    const info = c.db.prepare("DELETE FROM favorites WHERE user_id = ? AND target_type = 'post' AND target_id = ?")
      .run(c.user.id, req.params.id);
    if (info.changes > 0 && post && post.team_id) loseTeamXp(c, post.team_id, 'favorite'); // 团队帖取消收藏 -36
    sendJson(res, 200, { favorited: false });
  }));

  // ── 文章点赞/收藏（v0.2.52.0 铃铛聚合通知 + 文章点赞收藏：content_likes/favorites 复用
  //    target_type='article'，005 已预留且无 CHECK → 零迁移）──
  // 口径镜像帖子：POST 校验 published（否则 404）、INSERT OR IGNORE 幂等、新互动（changes>0）
  // 且非自操作 → 给作者 +15/+12 获得类经验；DELETE 不校验存在（无害 no-op 幂等）。
  router.add('POST', '/api/social/articles/:id/like', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const art = c.db.prepare('SELECT id, status, author_id, team_id FROM articles WHERE id = ?').get(req.params.id);
    if (!art || art.status !== 'published') throw new HttpError('NOT_FOUND', '文章不存在或未公开');
    const info = c.db.prepare("INSERT OR IGNORE INTO content_likes (user_id, target_type, target_id, created_at) VALUES (?, 'article', ?, ?)")
      .run(c.user.id, art.id, new Date().toISOString());
    if (info.changes > 0 && art.author_id !== c.user.id) gainXp(c, art.author_id, 'like');
    if (info.changes > 0 && art.team_id) gainTeamXp(c, art.team_id, 'like'); // 团队作品获赞 +16
    const likeCount = c.db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'article' AND target_id = ?").get(art.id).n;
    sendJson(res, 200, { liked: true, likeCount });
  }));

  router.add('DELETE', '/api/social/articles/:id/like', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验文章存在：对已删除文章取消点赞 = 无害 no-op（幂等，与帖子同口径）
    const art = c.db.prepare('SELECT id, team_id FROM articles WHERE id = ?').get(req.params.id);
    const info = c.db.prepare("DELETE FROM content_likes WHERE user_id = ? AND target_type = 'article' AND target_id = ?")
      .run(c.user.id, req.params.id);
    if (info.changes > 0 && art && art.team_id) loseTeamXp(c, art.team_id, 'like'); // 团队作品取消赞 -16
    const likeCount = c.db.prepare("SELECT count(*) AS n FROM content_likes WHERE target_type = 'article' AND target_id = ?").get(req.params.id).n;
    sendJson(res, 200, { liked: false, likeCount });
  }));

  router.add('POST', '/api/social/articles/:id/favorite', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const art = c.db.prepare('SELECT id, status, author_id, team_id FROM articles WHERE id = ?').get(req.params.id);
    if (!art || art.status !== 'published') throw new HttpError('NOT_FOUND', '文章不存在或未公开');
    const info = c.db.prepare("INSERT OR IGNORE INTO favorites (user_id, target_type, target_id, created_at) VALUES (?, 'article', ?, ?)")
      .run(c.user.id, art.id, new Date().toISOString());
    if (info.changes > 0 && art.author_id !== c.user.id) gainXp(c, art.author_id, 'favorite');
    if (info.changes > 0 && art.team_id) gainTeamXp(c, art.team_id, 'favorite'); // 团队作品被收藏 +36
    const favoriteCount = c.db.prepare("SELECT count(*) AS n FROM favorites WHERE target_type = 'article' AND target_id = ?").get(art.id).n;
    sendJson(res, 200, { favorited: true, favoriteCount });
  }));

  router.add('DELETE', '/api/social/articles/:id/favorite', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验文章存在：对已删除文章取消收藏 = 无害 no-op（幂等，与取消点赞同口径）
    const art = c.db.prepare('SELECT id, team_id FROM articles WHERE id = ?').get(req.params.id);
    const info = c.db.prepare("DELETE FROM favorites WHERE user_id = ? AND target_type = 'article' AND target_id = ?")
      .run(c.user.id, req.params.id);
    if (info.changes > 0 && art && art.team_id) loseTeamXp(c, art.team_id, 'favorite'); // 团队作品取消收藏 -36
    const favoriteCount = c.db.prepare("SELECT count(*) AS n FROM favorites WHERE target_type = 'article' AND target_id = ?").get(req.params.id).n;
    sendJson(res, 200, { favorited: false, favoriteCount });
  }));

  // ── 用户主页（v0.2.21.0：Twitter 式个人主页——头部+统计+4 tab；关注系统一起做）──
  // 公共 GET 走 optionalViewer（不刷 DAU）；只认 active 用户，banned/deleted 一律 404 同口径。
  // v0.2.59.62 公开资料开关：profile_public=0 且非本人 → 404（与不存在同口径）；country_public=0 → country 置 null。
  router.add('GET', '/api/social/users/:id', (req, res, c) => {
    const viewerId = optionalViewer(req, c);
    const row = c.db.prepare("SELECT * FROM users WHERE id = ? AND status = 'active' AND (profile_public = 1 OR id = ?)").get(req.params.id, viewerId || '');
    if (!row) throw new HttpError('NOT_FOUND', '用户不存在或已注销');
    const followedByMe = viewerId
      ? !!c.db.prepare("SELECT 1 FROM following WHERE user_id = ? AND target_type = 'user' AND target_id = ?").get(viewerId, row.id)
      : false;
    // 粉丝数反查走 017 新索引 idx_following_target；关注数走 PK 前缀 user_id
    const followerCount = c.db.prepare("SELECT count(*) AS n FROM following WHERE target_type = 'user' AND target_id = ?").get(row.id).n;
    const followingCount = c.db.prepare("SELECT count(*) AS n FROM following WHERE user_id = ? AND target_type = 'user'").get(row.id).n;
    const isSelf = viewerId === row.id;
    const stats = {
      postCount: c.db.prepare("SELECT count(*) AS n FROM posts WHERE author_id = ? AND status = 'visible' AND repost_of IS NULL").get(row.id).n,
      repostCount: c.db.prepare("SELECT count(*) AS n FROM posts WHERE author_id = ? AND status = 'visible' AND repost_of IS NOT NULL").get(row.id).n,
      // v0.2.22.3 获赞量（用户「再添加一个获赞量」）：本人可见帖收到的点赞总数（含转发帖收到的赞）
      likeReceivedCount: c.db.prepare("SELECT count(*) AS n FROM content_likes l JOIN posts p ON p.id = l.target_id WHERE p.author_id = ? AND l.target_type = 'post' AND p.status = 'visible'").get(row.id).n,
      // v0.2.22.6 点赞/收藏默认私人（用户「把点赞和收藏变成默认私人的就是只有你可以看见」）：非本人返回 null
      likeCount: isSelf ? c.db.prepare("SELECT count(*) AS n FROM content_likes WHERE user_id = ? AND target_type = 'post'").get(row.id).n : null,
      favoriteCount: isSelf ? c.db.prepare("SELECT count(*) AS n FROM favorites WHERE user_id = ? AND target_type = 'post'").get(row.id).n : null
    };
    sendJson(res, 200, {
      user: {
        id: row.id,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        bio: row.bio || null,
        // v0.2.59.62 所属国家开关：country_public=0 且非本人 → null
        country: (row.country_public || isSelf) ? (row.country || null) : null,
        preferredLanguage: isSelf ? (row.preferred_language || null) : null,
        gender: row.gender || null, // 013：Male/Female/Other，NULL = 未填写（前端隐藏）
        citizenId: row.citizen_id,
        createdAt: row.created_at,
        // v0.2.23.0 卡片背景（018 列；NULL=默认品牌横幅，公开——他人主页也渲染你的自定义背景）
        cardBg: CARD_BG_KEYS.includes(row.card_bg) ? row.card_bg : null,
        // v0.2.24.0 独立卡片背景（019 列；NULL=无背景层，公开——卡身纯透明透出背景层+四周阔 6px）
        cardPlate: CARD_BG_KEYS.includes(row.card_plate) ? row.card_plate : null,
        // v0.2.25.0 页面背景图片（020 列；NULL=无背景，公开——他人主页也渲染你的整页背景图；口径与 PATCH 校验同）
        pageBgImage: (typeof row.page_bg_image === 'string' && PAGE_BG_IMAGE_RE.test(row.page_bg_image)) ? row.page_bg_image : null,
        // v0.2.58.18 横幅（029 列；NULL=默认预设渐变，公开——他人主页也渲染你的横幅；口径与 PATCH 校验同）
        bannerUrl: (typeof row.banner_url === 'string' && PAGE_BG_IMAGE_RE.test(row.banner_url)) ? row.banner_url : null,
        // v0.2.58.25 裁切元数据（030 列；NULL=默认 {0,0,1,1} 整图 cover，公开——他人主页/FC 频道卡也渲染你的裁切效果；坏值宽容回 null）
        bannerCrop: parseCropSafe(row.banner_crop),
        avatarCrop: parseCropSafe(row.avatar_crop),
        // v0.2.53.0 卡片边缘主题（027 列；NULL=默认圆角卡，公开——他人主页也渲染你的边缘剪影）
        cardEdge: CARD_EDGE_KEYS.includes(row.card_edge) ? row.card_edge : null,
        // v10.28.52.0 等级奖励装饰品激活态（033 列；公开——他人主页也渲染你的相框/称号）
        avatarFrame: FRAME_KEYS.includes(row.avatar_frame) ? row.avatar_frame : null,
        title: TITLE_KEYS.includes(row.title) ? row.title : null,
        isSelf,
        followedByMe,
        followerCount,
        followingCount,
        stats
      }
    });
  });

  // 主页动态 tab（复用 postRow，N+1 预算与 feed 同口径 LIMIT 100；likes/favorites 按互动时间倒序）
  router.add('GET', '/api/social/users/:id/posts', (req, res, c) => {
    const profile = c.db.prepare("SELECT id FROM users WHERE id = ? AND status = 'active'").get(req.params.id);
    if (!profile) throw new HttpError('NOT_FOUND', '用户不存在或已注销');
    const tab = String(req.query.tab || 'posts');
    const viewerId = optionalViewer(req, c);
    let rows;
    if (tab === 'posts' || tab === 'reposts') {
      const repostClause = tab === 'reposts' ? 'AND repost_of IS NOT NULL' : 'AND repost_of IS NULL';
      rows = c.db.prepare("SELECT * FROM posts WHERE author_id = ? AND status = 'visible' " + repostClause + ' ORDER BY seq DESC LIMIT 100')
        .all(profile.id);
    } else if (tab === 'likes' || tab === 'favorites') {
      // v0.2.22.6 点赞/收藏默认私人：仅本人可见（匿名/他人一律 403）
      if (viewerId !== profile.id) throw new HttpError('FORBIDDEN', '点赞/收藏仅本人可见');
      const t = tab === 'likes' ? 'content_likes' : 'favorites'; // 表名白名单常量，无注入面
      rows = c.db.prepare('SELECT p.* FROM ' + t + ' l JOIN posts p ON p.id = l.target_id '
        + "WHERE l.user_id = ? AND l.target_type = 'post' AND p.status = 'visible' "
        + 'ORDER BY l.created_at DESC LIMIT 100').all(profile.id);
    } else {
      throw new HttpError('VALIDATION', '参数无效');
    }
    sendJson(res, 200, { posts: rows.map(r => postRow(c.db, r, viewerId)) });
  });

  // ── 关注（v0.2.21.0：幂等开关，同点赞口径；自关 400；目标必须 active）──
  // v0.2.49.0：新关注（changes>0）→ 给目标 +25（自关已 400 挡；重复关注不二次记）
  router.add('POST', '/api/social/users/:id/follow', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const target = c.db.prepare('SELECT id, status FROM users WHERE id = ?').get(req.params.id);
    if (!target || target.status !== 'active') throw new HttpError('NOT_FOUND', '用户不存在或已注销');
    if (target.id === c.user.id) throw new HttpError('VALIDATION', '不能关注自己');
    const info = c.db.prepare("INSERT OR IGNORE INTO following (user_id, target_type, target_id, created_at) VALUES (?, 'user', ?, ?)")
      .run(c.user.id, target.id, new Date().toISOString());
    if (info.changes > 0) gainXp(c, target.id, 'fan');
    const followerCount = c.db.prepare("SELECT count(*) AS n FROM following WHERE target_type = 'user' AND target_id = ?").get(target.id).n;
    sendJson(res, 200, { following: true, followerCount });
  }));

  router.add('DELETE', '/api/social/users/:id/follow', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验目标存在：对不存在用户取消关注 = 无害 no-op（幂等，与取消点赞同口径）
    c.db.prepare("DELETE FROM following WHERE user_id = ? AND target_type = 'user' AND target_id = ?")
      .run(c.user.id, req.params.id);
    const followerCount = c.db.prepare("SELECT count(*) AS n FROM following WHERE target_type = 'user' AND target_id = ?").get(req.params.id).n;
    sendJson(res, 200, { following: false, followerCount });
  }));

  // ── 屏蔽（v0.2.59.x 手机「屏蔽账号」：单向屏蔽，屏蔽即双向解除关注）──
  router.add('POST', '/api/social/users/:id/block', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const target = c.db.prepare('SELECT id, status FROM users WHERE id = ?').get(req.params.id);
    if (!target || target.status !== 'active') throw new HttpError('NOT_FOUND', '用户不存在或已注销');
    if (target.id === c.user.id) throw new HttpError('VALIDATION', '不能屏蔽自己');
    c.db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .run(c.user.id, target.id, new Date().toISOString());
    c.db.prepare("DELETE FROM following WHERE (user_id = ? AND target_id = ?) OR (user_id = ? AND target_id = ?)")
      .run(c.user.id, target.id, target.id, c.user.id);
    sendJson(res, 200, { blocked: true });
  }));

  router.add('DELETE', '/api/social/users/:id/block', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    c.db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?')
      .run(c.user.id, req.params.id);
    sendJson(res, 200, { blocked: false });
  }));

  router.add('GET', '/api/social/blocked', requireSession((req, res, c) => {
    const rows = c.db.prepare(
      'SELECT b.blocked_id AS id, u.display_name, u.avatar_url, u.citizen_id FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.seq DESC'
    ).all(c.user.id);
    sendJson(res, 200, { users: rows.map((r) => ({ id: r.id, displayName: r.display_name, avatarUrl: r.avatar_url, citizenId: r.citizen_id })) });
  }));

  // ── 转发（v0.2.18.0：真转发——转发即发帖，同帖一次，转发语可选 0-2000；先发后审同帖口径）──
  router.add('POST', '/api/social/posts/:id/repost', requireSession(async (req, res, c) => {
    // 转发即发帖：共享发帖配额（pw:user: 同预算同 key）——转发也是内容发布，堵刷屏
    const w = (ctx.config.rateLimits || {}).postsWrite || { max: 10, windowMs: 600000 };
    if (!ctx.limiter('pw:user:' + c.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '转发过于频繁');
    const body = await readJson(req, 64 * 1024);
    const content = String(body.content || '').trim();
    if (content.length > MAX_POST_LEN) throw new HttpError('VALIDATION', `转发语需 0-${MAX_POST_LEN} 字符`);

    const iso = new Date().toISOString();
    // 处罚生效：禁言 / 发布受限
    if (c.user.muted_until && c.user.muted_until > iso) throw new HttpError('RESTRICTED', '你已被禁言，暂时无法转发');
    if (c.user.rate_limited_until && c.user.rate_limited_until > iso) throw new HttpError('RESTRICTED', '发布频率受限，请稍后再试');
    // 新号频控同发帖（转发即发帖，堵 <7 天号裸转发刷屏向量）
    const mc = (ctx.config.moderation || {});
    const newSince = new Date(new Date(iso).getTime() - (mc.newAccountDays || 7) * 86400 * 1000).toISOString();
    if (c.user.created_at > newSince && newAccountOverLimit(c.db, c.user.id, mc.newAccountDailyPosts || 5, iso)) {
      throw new HttpError('RESTRICTED', '新账号每日最多发 5 帖，请明天再来');
    }
    // 原帖必须可见
    const original = c.db.prepare("SELECT * FROM posts WHERE id = ? AND status = 'visible'").get(req.params.id);
    if (!original) throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    // 同帖一次守卫：(repost_of, author_id) 唯一——重复转发 409 而不是静默吞掉
    if (c.db.prepare('SELECT 1 FROM posts WHERE repost_of = ? AND author_id = ?').get(original.id, c.user.id)) {
      throw new HttpError('CONFLICT', '你已经转发过这条帖子');
    }

    // 刻意跳过 sha1 去重：裸转发 content=''（全空串哈希撞车）+ 短转发语（「+1」「好」类高频短句）
    // 会把正常转发误伤为「重复发布」；同帖一次已由上方 (repost_of, author_id) 守卫兜底。
    // 转发语 L0（仅非空时）——reject 插 removed 并封号；hold 先发后审；pass 排队；
    // 裸转发（content=''）= 无审核项直接 visible。
    let l0 = null;
    if (content) {
      l0 = l0Screen(content, ctx.moderation.blocklist);
    }
    const postStatus = l0 && l0.verdict === 'reject' ? 'removed' : 'visible';
    const { id } = insertWithId(c.db, 'posts', ['author_id', 'topic_id', 'content', 'media', 'repost_of', 'status', 'created_at', 'updated_at'],
      [c.user.id, original.topic_id || null, content, '[]', original.id, postStatus, iso, iso], (s) => 'PST-' + pad6(s));
    if (original.team_id) gainTeamXp(c, original.team_id, 'share'); // 团队帖被转发 +20（撤销转发同额扣回）

    if (l0) {
      const hash = hashOf(content);
      if (l0.verdict === 'reject') {
        const itemId = createModerationItem(c.db, {
          kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
          status: 'l0_hold', priority: 'high', ruleHits: l0.hits
        });
        applyDecision(c.db, ctx.config, { itemId, action: 'ban', actor: 'system', reasonCode: 'zero_tolerance', userId: c.user.id });
      } else if (l0.verdict === 'hold') {
        createModerationItem(c.db, {
          kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
          status: 'l0_hold', priority: 'normal', ruleHits: l0.hits
        });
      } else {
        createModerationItem(c.db, {
          kind: 'text', targetType: 'post', targetId: id, contentHash: hash,
          status: 'queued', priority: 'normal', ruleHits: null
        });
      }
    }
    const row = c.db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    const repostCount = c.db.prepare('SELECT count(*) AS n FROM posts WHERE repost_of = ?').get(original.id).n;
    sendJson(res, 200, {
      post: postRow(c.db, row, c.user.id),
      moderation: { verdict: l0 ? l0.verdict : 'pass', reasonCode: l0 ? l0.reasonCode : null },
      repostCount
    });
  }));

  router.add('DELETE', '/api/social/posts/:id/repost', requireSession((req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    // 不校验帖子存在：对已下架帖撤销转发 = 无害 no-op（幂等，与取消点赞同口径）
    const original = c.db.prepare('SELECT id, team_id FROM posts WHERE id = ?').get(req.params.id);
    const info = c.db.prepare('DELETE FROM posts WHERE repost_of = ? AND author_id = ?')
      .run(req.params.id, c.user.id);
    if (info.changes > 0 && original && original.team_id) loseTeamXp(c, original.team_id, 'share'); // 撤销转发 -20（少一个就收走）
    const repostCount = c.db.prepare('SELECT count(*) AS n FROM posts WHERE repost_of = ?').get(req.params.id).n;
    sendJson(res, 200, { reposted: false, repostCount });
  }));

  // ── 评论（v0.2.17.0：一层回复，先发后审同帖口径）──
  router.add('GET', '/api/social/posts/:id/comments', (req, res, c) => {
    const post = c.db.prepare('SELECT id, status FROM posts WHERE id = ?').get(req.params.id);
    if (!post || post.status !== 'visible') throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    // 分页本轮不做（LIMIT 200 兜底）
    const rows = c.db.prepare("SELECT * FROM comments WHERE post_id = ? AND status = 'visible' ORDER BY created_at ASC, seq ASC LIMIT 200").all(post.id);
    sendJson(res, 200, { comments: rows.map(r => commentRow(c.db, r)) });
  });

  router.add('POST', '/api/social/posts/:id/comments', requireSession(async (req, res, c) => {
    const w = (ctx.config.rateLimits || {}).commentWrite || { max: 20, windowMs: 60000 };
    if (!ctx.limiter('cw:user:' + c.user.id, w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '评论过于频繁');
    const body = await readJson(req, 64 * 1024);
    const content = String(body.content || '').trim();
    if (!content || content.length > MAX_COMMENT_LEN) throw new HttpError('VALIDATION', `内容需 1-${MAX_COMMENT_LEN} 字符`);
    const post = c.db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
    if (!post || post.status !== 'visible') throw new HttpError('NOT_FOUND', '帖子不存在或已下架');
    // 账号偏好跨设备生效：作者关闭评论后，其他用户不可评论；作者仍可在自己的帖子下补充说明。
    if (post.author_id !== c.user.id) {
      const author = c.db.prepare('SELECT preferences FROM users WHERE id = ?').get(post.author_id);
      const preferences = author ? (parseJson(author.preferences) || {}) : {};
      if (preferences.allow_comments === false) throw new HttpError('FORBIDDEN', '作者已关闭评论');
    }
    // 一层回复：parentId 必须属于本帖且自身无 parent（杜绝深链）
    let parentId = null;
    if (body.parentId) {
      const parent = c.db.prepare('SELECT id, post_id, parent_id FROM comments WHERE id = ?').get(String(body.parentId));
      if (!parent || parent.post_id !== post.id) throw new HttpError('VALIDATION', '回复的评论不存在');
      if (parent.parent_id) throw new HttpError('VALIDATION', '仅支持一级回复');
      parentId = parent.id;
    }
    const iso = new Date().toISOString();
    // 处罚生效：禁言 / 发布受限（与发帖同口径）
    if (c.user.muted_until && c.user.muted_until > iso) throw new HttpError('RESTRICTED', '你已被禁言，暂时无法评论');
    if (c.user.rate_limited_until && c.user.rate_limited_until > iso) throw new HttpError('RESTRICTED', '发布频率受限，请稍后再试');
    // sha1 精确去重（24h 同作者同内容）——pipeline.isDuplicate 硬编码 posts 子查询，
    // 评论必须换表自写（复用会静默错查为帖重复）
    const hash = hashOf(content);
    const since = new Date(new Date(iso).getTime() - 24 * 3600 * 1000).toISOString();
    const dupN = c.db.prepare("SELECT count(*) AS n FROM moderation_items WHERE kind = 'text' AND content_hash = ? AND created_at > ? "
      + "AND target_id IN (SELECT id FROM comments WHERE author_id = ?)").get(hash, since, c.user.id).n;
    if (dupN > 0) throw new HttpError('RESTRICTED', '请勿重复发布相同内容');
    // L0 门禁同帖纯文字口径：reject → removed+封号；hold → visible+l0_hold；pass → visible+queued 先发后审
    const l0 = l0Screen(content, ctx.moderation.blocklist);
    const commentStatus = l0.verdict === 'reject' ? 'removed' : 'visible';
    const { id } = insertWithId(c.db, 'comments', ['post_id', 'author_id', 'parent_id', 'content', 'status', 'created_at'],
      [post.id, c.user.id, parentId, content, commentStatus, iso], (s) => 'CMT-' + pad6(s));
    // v0.2.49.0：获得评论 +10（removed 不记；hold 的 status='visible' → 记；自评不记）
    if (commentStatus !== 'removed' && post.author_id !== c.user.id) gainXp(c, post.author_id, 'comment');
    if (l0.verdict === 'reject') {
      const itemId = createModerationItem(c.db, {
        kind: 'text', targetType: 'comment', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'high', ruleHits: l0.hits
      });
      applyDecision(c.db, ctx.config, { itemId, action: 'ban', actor: 'system', reasonCode: 'zero_tolerance', userId: c.user.id });
    } else if (l0.verdict === 'hold') {
      createModerationItem(c.db, {
        kind: 'text', targetType: 'comment', targetId: id, contentHash: hash,
        status: 'l0_hold', priority: 'normal', ruleHits: l0.hits
      });
    } else {
      createModerationItem(c.db, {
        kind: 'text', targetType: 'comment', targetId: id, contentHash: hash,
        status: 'queued', priority: 'normal', ruleHits: null
      });
    }
    const row = c.db.prepare('SELECT * FROM comments WHERE id = ?').get(id);
    sendJson(res, 200, { comment: commentRow(c.db, row), moderation: { verdict: l0.verdict, reasonCode: l0.reasonCode } });
  }));

  // ── 平台活跃日（v0.2.49.0：话题 +25「30 天连续活跃」门禁的数据源）──
  // 活跃日 = 当天 ≥ minPosters（默认 10）个不同用户发过可见帖（用户钦定「至少一天内不同的10个用户
  // 发布一个帖子」）。公开无鉴权：纯平台热度统计，无用户维度数据。
  // SQLite date() 输出 UTC 日期；前端用 toISOString().slice(0,10) 同域比对（时区一致）。
  // 窗口 windowDays 天（默认 60 ≥ 30 话题判定够用），缺失天补 0，升序返回。
  router.add('GET', '/api/social/activity', (req, res, c) => {
    const act = (((c.config || {}).xp || {}).activity || {});
    const minPosters = act.minPosters || 10;
    const windowDays = act.windowDays || 60;
    // 以「今天 UTC 零点」为基准回退 (windowDays-1) 天——整天边界，加 i 天恒落在 UTC 午夜（无 DST 漂移）
    const startMs = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').getTime() - (windowDays - 1) * 86400 * 1000;
    const sinceIso = new Date(startMs).toISOString();
    const rows = c.db.prepare("SELECT date(created_at) AS d, count(DISTINCT author_id) AS n FROM posts "
      + "WHERE status = 'visible' AND created_at >= ? GROUP BY d").all(sinceIso);
    const byDate = new Map(rows.map((r) => [r.d, r.n]));
    const days = [];
    for (let i = 0; i < windowDays; i++) {
      const date = new Date(startMs + i * 86400 * 1000).toISOString().slice(0, 10);
      const posters = byDate.get(date) || 0;
      days.push({ date, posters, active: posters >= minPosters });
    }
    sendJson(res, 200, { days });
  });

  // ── 媒体上传（v0.2.16.0：社区帖子多图/视频）──
  // 二进制 body（fetch/XMLHttpRequest 直传文件字节），?ext= 指定扩展名（白名单 + 魔数双校验）；
  // 文件写 UPLOADS_DIR（生产 = GCS FUSE 挂载盘，跨实例持久），posts.media 只存 '/uploads/UPL-xxxxxx.<ext>' 字符串。
  router.add('POST', '/api/social/uploads', requireSession(async (req, res, c) => {
    const u = (ctx.config.rateLimits || {}).uploads || { max: 20, windowMs: 600000 };
    if (!ctx.limiter('up:user:' + c.user.id, u.max, u.windowMs)) throw new HttpError('RATE_LIMITED', '上传过于频繁');
    const ext = String(req.query.ext || '').toLowerCase().replace(/^\./, '');
    const mime = EXT_MIME[ext];
    if (!mime) throw new HttpError('VALIDATION', '不支持的媒体格式');
    // v0.2.59.x 发布身份：显式 publishAs=personal|team（缺省 400）；team 需 teamId + team.publish
    const publishAs = String(req.query.publishAs || '');
    if (publishAs !== 'personal' && publishAs !== 'team') throw new HttpError('VALIDATION', '请选择发布身份');
    const teamId = publishAs === 'team' ? String(req.query.teamId || '').slice(0, 64) : null;
    if (publishAs === 'team' && !teamId) throw new HttpError('VALIDATION', '请选择发布团队');
    if (teamId) {
      const { requireTeamPerm } = require('../../team-perms');
      requireTeamPerm(c.db, teamId, c.user.id, 'team.publish');
    }
    const isMap = MAP_EXTS.includes(ext);
    const cap = isMap ? MAX_MAP_BYTES : (IMAGE_EXTS.includes(ext) ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES);
    const buf = await readRawBuffer(req, cap);
    if (!buf.length) throw new HttpError('VALIDATION', '文件为空');
    if (!checkMagic(ext, buf)) throw new HttpError('VALIDATION', '文件内容与扩展名不符');
    const iso = new Date().toISOString();
    const { id } = insertWithId(c.db, 'uploads', ['owner_id', 'ext', 'mime', 'bytes', 'team_id', 'created_at'],
      [c.user.id, ext, mime, buf.length, teamId, iso], (s) => 'UPL-' + pad6(s));
    const dir = c.config.uploadDir || '/mnt/data/uploads';
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, id + '.' + ext), buf);
    } catch (err) {
      c.db.prepare('DELETE FROM uploads WHERE id = ?').run(id); // 落盘失败回滚记录，不悬空
      console.error('[uploads] 文件保存失败:', err.message);
      throw new HttpError('INTERNAL', '文件保存失败');
    }
    sendJson(res, 200, { url: '/uploads/' + id + '.' + ext });
  }));

  // ── following（整对象替换，与 saveFollowing 语义一致）──
  router.add('GET', '/api/social/following', requireSession((req, res, c) => {
    const rows = c.db.prepare('SELECT target_type, target_id FROM following WHERE user_id = ?').all(c.user.id);
    const out = { nations: [], topics: [], users: [] };
    for (const r of rows) {
      const key = r.target_type + 's'; // nation→nations / topic→topics / user→users
      if (out[key]) out[key].push(r.target_id);
    }
    sendJson(res, 200, out);
  }));

  router.add('PUT', '/api/social/following', requireSession(async (req, res, c) => {
    if (!writeLimit(c)) throw new HttpError('RATE_LIMITED', '操作过于频繁');
    const body = await readJson(req, 16 * 1024);
    const clean = { nations: [], topics: [], users: [] };
    ['nations', 'topics', 'users'].forEach((k) => {
      if (!Array.isArray(body[k])) return;
      const arr = body[k].map(String).filter(Boolean);
      // v0.2.21.0：users 迁为 id 引用后只收 /^USR-\d{6}$/——遗留显示名静默丢弃（见文件头注释）
      clean[k] = (k === 'users' ? arr.filter((v) => /^USR-\d{6}$/.test(v)) : arr).slice(0, 200);
    });
    const iso = new Date().toISOString();
    c.db.transaction(() => {
      c.db.prepare('DELETE FROM following WHERE user_id = ?').run(c.user.id);
      const ins = c.db.prepare('INSERT INTO following (user_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)');
      ['nations', 'topics', 'users'].forEach((k) =>
        clean[k].forEach((t) => ins.run(c.user.id, k.slice(0, -1), t, iso)));
    })();
    sendJson(res, 200, clean);
  }));

  // ── 关注页动态流（v0.2.58.17 关注页真实数据接入）：followed users 的帖 + followed topics 的帖 ──
  // topic_id 为 NULL 的行自然不入话题子句（NULL IN (...) = NULL 假值），只走作者子句判定。
  router.add('GET', '/api/social/feed', requireSession((req, res, c) => {
    const rows = c.db.prepare(
      "SELECT * FROM posts WHERE status = 'visible' AND (" +
      "author_id IN (SELECT target_id FROM following WHERE user_id = ? AND target_type = 'user') OR " +
      "topic_id IN (SELECT target_id FROM following WHERE user_id = ? AND target_type = 'topic')) " +
      'ORDER BY seq DESC LIMIT 100'
    ).all(c.user.id, c.user.id);
    sendJson(res, 200, { posts: rows.map(r => postRow(c.db, r, c.user.id)) });
  }));

  // ── 关注页关注列表详情（v0.2.58.17）：三类目标解析成可渲染行 ──
  // created_at DESC + rowid DESC 破平局（PUT 全量替换同时间戳）；已删目标静默丢弃；
  // teams 与 GET /following 契约一致：忽略不发。nations 数据 JSON 无 emoji/粉丝数——followerCount 现算。
  router.add('GET', '/api/social/following/detail', requireSession((req, res, c) => {
    const rows = c.db.prepare('SELECT target_type, target_id, created_at, rowid AS rid FROM following WHERE user_id = ? ORDER BY created_at DESC, rid DESC').all(c.user.id);
    const out = { nations: [], topics: [], users: [] };
    const stNation = c.db.prepare("SELECT data FROM nations WHERE id = ? AND status = 'visible'");
    const stTopic = c.db.prepare("SELECT data FROM topics WHERE id = ? AND status = 'visible'");
    const stUser = c.db.prepare("SELECT id, display_name, avatar_url, citizen_id FROM users WHERE id = ? AND status = 'active'");
    for (const r of rows) {
      if (r.target_type === 'nation') {
        const row = stNation.get(r.target_id);
        if (!row) continue;
        const d = parseJson(row.data) || {};
        const followerCount = c.db.prepare("SELECT count(*) AS n FROM following WHERE target_type = 'nation' AND target_id = ?").get(r.target_id).n;
        out.nations.push({
          id: r.target_id, name: d.name || r.target_id, moniker: d.moniker || '',
          classification: d.classification || '', capital: d.capital || '',
          followerCount, followedAt: r.created_at
        });
      } else if (r.target_type === 'topic') {
        const row = stTopic.get(r.target_id);
        if (!row) continue;
        const d = parseJson(row.data) || {};
        out.topics.push({
          id: r.target_id, name: d.name || r.target_id, description: d.description || '',
          memberCount: d.memberCount || 0, followedAt: r.created_at
        });
      } else if (r.target_type === 'user') {
        const row = stUser.get(r.target_id);
        if (!row) continue;
        out.users.push({
          id: row.id, displayName: row.display_name, avatarUrl: row.avatar_url,
          citizenId: row.citizen_id, followedAt: r.created_at
        });
      }
    }
    sendJson(res, 200, out);
  }));

  // ── 公网用户发现（v0.2.58.17 关注页 Discover「发现·用户」+ 推荐关注数据源）──
  // PII 口径与 GET /api/social/users/:id 公共曝光对齐：只发 id/displayName/avatarUrl/citizenId；
  // 绝不带 email/bio/gender。followedByMe 仅 viewer 随行（匿名省略键）。限流 pu:ip: 30/min。
  // v0.2.59.62 公开性生效：profile_public=0 或 presence_public=0 的用户不进入公开/活跃列表。
  router.add('GET', '/api/public/users', (req, res, c) => {
    const w = (ctx.config.rateLimits || {}).publicUsers || { max: 30, windowMs: 60000 };
    if (!ctx.limiter('pu:ip:' + ipOf(req), w.max, w.windowMs)) throw new HttpError('RATE_LIMITED', '请求过于频繁');
    const viewerId = optionalViewer(req, c);
    const rows = c.db.prepare(
      'SELECT u.id, u.display_name, u.avatar_url, u.citizen_id, u.seq, ' +
      "(SELECT count(*) FROM following f WHERE f.target_type = 'user' AND f.target_id = u.id) AS followerCount " +
      "FROM users u WHERE u.status = 'active' AND u.profile_public = 1 AND u.presence_public = 1 ORDER BY followerCount DESC, u.seq ASC LIMIT 20"
    ).all();
    sendJson(res, 200, {
      users: rows.map((u) => ({
        id: u.id,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        citizenId: u.citizen_id,
        followerCount: u.followerCount,
        ...(viewerId ? {
          followedByMe: !!c.db.prepare("SELECT 1 FROM following WHERE user_id = ? AND target_type = 'user' AND target_id = ?").get(viewerId, u.id)
        } : {})
      }))
    });
  });
}

module.exports = { register, TEAM_SEED };
