'use strict';
// 团队权限体系（服务端权威）——身份组 + 权限并集。
// 权限键：
//   team.manage          查看并管理团队成员、身份组及团队权限
//   team.members.manage  邀请、移除成员
//   team.roles.manage    创建/编辑/删除身份组；调整成员身份组
//   team.publish         以团队身份发布作品、视频、帖子及文章
//   team.content.manage  编辑或删除团队名下内容
// 规则：
//   队长（team_members.role='owner'）固定拥有全部权限，不受组关联影响、不可被摘除；
//   普通成员默认零权限；自定义组 perms 并集；
//   内置组 id：OWNER-<teamId> / MEMBER-<teamId>；自定义组 id：TRL-xxxxxx（insertWithId）。
// 容量/扩容/订阅权益与本模块无关（teams.js capOf 独立）。

const { HttpError } = require('./http');

const ALL_PERMS = Object.freeze([
  'team.manage', 'team.members.manage', 'team.roles.manage', 'team.publish', 'team.content.manage'
]);

// 内置组 id（不可变身份判断——绝不依赖可编辑的 name 列）：
//   队长组 = 'OWNER-' + teamId；普通成员组 = 'MEMBER-' + teamId。
function ownerRoleId(teamId) { return 'OWNER-' + teamId; }
function memberRoleId(teamId) { return 'MEMBER-' + teamId; }
function isOwnerRole(teamId, role) {
  return !!role && role.id === ownerRoleId(teamId);
}
// 真实队长 = team_members.role='owner'（唯一权威，不依赖任何组/权限）
function isRealOwner(db, teamId, userId) {
  const m = db.prepare("SELECT role FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'owner'").get(teamId, userId);
  return !!m;
}

function parsePerms(raw) {
  try {
    const a = JSON.parse(raw || '[]');
    return Array.isArray(a) ? a.filter((p) => typeof p === 'string' && ALL_PERMS.includes(p)) : [];
  } catch (e) { return []; }
}

// 用户在某团队的角色行 + 有效权限集（队长恒全权）。
// 返回 { memberRow|null, isOwner, roleIds[], perms:Set, capBypass:boolean }
function memberAccess(db, teamId, userId) {
  const m = db.prepare('SELECT * FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId);
  if (!m) return { memberRow: null, isOwner: false, roleIds: [], perms: new Set() };
  if (m.role === 'owner') {
    return { memberRow: m, isOwner: true, roleIds: [], perms: new Set(ALL_PERMS) };
  }
  const rows = db.prepare(
    `SELECT r.id, r.perms FROM team_member_roles tmr JOIN team_roles r ON r.id = tmr.role_id
     WHERE tmr.team_id = ? AND tmr.user_id = ?`
  ).all(teamId, userId);
  const perms = new Set();
  for (const r of rows) parsePerms(r.perms).forEach((p) => perms.add(p));
  return { memberRow: m, isOwner: false, roleIds: rows.map((r) => r.id), perms };
}

function hasTeamPerm(db, teamId, userId, perm) {
  return memberAccess(db, teamId, userId).perms.has(perm);
}

function canManageArticle(db, article, userId) {
  if (!article.team_id) return article.author_id === userId;
  const access = memberAccess(db, article.team_id, userId);
  return !!access.memberRow && (access.perms.has('team.content.manage') ||
    (article.author_id === userId && access.perms.has('team.publish')));
}

// 校验成员 + 权限，失败抛 403；返回 memberAccess 结果（含权限集）。
function requireTeamPerm(db, teamId, userId, perm) {
  const a = memberAccess(db, teamId, userId);
  if (!a.memberRow) throw new HttpError('FORBIDDEN', '你不是该团队成员');
  if (!a.perms.has(perm)) throw new HttpError('FORBIDDEN', '你没有该团队权限：' + perm);
  return a;
}

// 建团 / 兼容兜底：确保团队有内置 owner/member 组（幂等）。
function ensureBuiltinRoles(db, teamId, iso) {
  const ins = db.prepare(
    "INSERT OR IGNORE INTO team_roles (id, team_id, name, color, perms, is_builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
  );
  ins.run(ownerRoleId(teamId), teamId, 'owner', '#4648d4',
    JSON.stringify(ALL_PERMS), iso, iso);
  ins.run(memberRoleId(teamId), teamId, 'member', '#6b7280', '[]', iso, iso);
}

// 成员加入：挂内置 member 组（幂等；owner 由调用方另行挂 owner 组）。
function ensureMemberRole(db, teamId, userId, byUserId, iso) {
  db.prepare(
    'INSERT OR IGNORE INTO team_member_roles (team_id, user_id, role_id, granted_at, granted_by) VALUES (?, ?, ?, ?, ?)'
  ).run(teamId, userId, memberRoleId(teamId), iso, byUserId || userId);
}

// 角色组公开形状（不泄露内部字段）
function roleShape(r) {
  return {
    id: r.id, name: r.name, color: r.color,
    perms: parsePerms(r.perms), builtin: !!r.is_builtin,
    createdAt: r.created_at
  };
}

module.exports = {
  ALL_PERMS, parsePerms, memberAccess, hasTeamPerm, requireTeamPerm, canManageArticle,
  ensureBuiltinRoles, ensureMemberRole, roleShape,
  ownerRoleId, memberRoleId, isOwnerRole, isRealOwner
};
