'use strict';
// SQLite 连接与迁移。连接参数：WAL + busy_timeout=5000 + foreign_keys=ON。
// 迁移按编号执行，PRAGMA user_version 记录已应用版本。

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

// These published additive migrations did not own a transaction. Their two
// lineages may already have some of the same objects even at a lower version.
const resumable = new Set([
  '056_student_verifications.sql',
  '057_student_email_domain.sql',
  '058_ticket_idempotency.sql',
  '080_fc_extension_sdk.sql',
  '081_fc_personal_extensions.sql',
]);

function applyResumable(db, version, sql) {
  db.transaction(() => {
    if (db.pragma('user_version', { simple: true }) >= version) return;
    const hasColumn = db.prepare('SELECT 1 FROM pragma_table_xinfo(?) WHERE name = ?');
    const missing = sql.replace(/^ALTER TABLE (\w+) ADD COLUMN (\w+)\b[^;]+;/gm, (statement, table, column) =>
      hasColumn.get(table, column) ? '' : statement);
    db.exec(missing.replace(/^CREATE ((?:UNIQUE )?(?:TABLE|INDEX)) (?!IF NOT EXISTS )/gm, 'CREATE $1 IF NOT EXISTS '));
    db.pragma(`user_version = ${version}`);
  }).immediate();
}

function migrate(db, dir) {
  const files = fs.readdirSync(dir)
    .filter((f) => /^\d+_.*\.(?:sql|js)$/.test(f))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  // 版本号必须唯一：同号迁移在已迁移过的库上会被静默跳过（新增迁移一律取下一个号）
  const seen = new Set();
  for (const f of files) {
    const version = Number.parseInt(f, 10);
    if (seen.has(version)) throw new Error(`迁移版本号重复: ${version}（${f}）`);
    seen.add(version);
  }
  for (const f of files) {
    const version = Number.parseInt(f, 10);
    if (version <= db.pragma('user_version', { simple: true })) continue;
    const filename = path.resolve(dir, f);
    if (f.endsWith('.js')) {
      require(filename)(db);
      if (db.pragma('user_version', { simple: true }) !== version) {
        throw new Error(`Migration ${f} did not commit its version`);
      }
    } else {
      const sql = fs.readFileSync(filename, 'utf8');
      if (resumable.has(f)) applyResumable(db, version, sql);
      else {
        db.exec(sql);
        db.pragma(`user_version = ${version}`);
      }
    }
  }
}

function openDb(databasePath) {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const db = new Database(databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  try {
    migrate(db, path.join(__dirname, '..', 'migrations'));
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openDb, migrate };
