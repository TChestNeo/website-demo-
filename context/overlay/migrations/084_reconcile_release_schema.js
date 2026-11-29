'use strict';

const fs = require('node:fs');
const path = require('node:path');
const interruptedRebuilds = require('./release-schema/published-rebuild-targets.json');

const version = 84;
const addedColumns = {
  users: {
    student_domain_hash: 'TEXT',
    preferred_language: "TEXT CHECK (preferred_language IS NULL OR preferred_language IN ('zh','zh-Hant','en','de','ru','ms','th','vi','id','fr','es','pt'))",
  },
  reports: {
    first_human_reply_due_at: 'TEXT',
    locale: "TEXT NOT NULL DEFAULT 'zh'",
    handled_by: 'TEXT',
  },
  tickets: {
    first_human_reply_due_at: 'TEXT',
    device_type: 'TEXT',
    device_name: 'TEXT',
    device_cpu: 'TEXT',
    device_gpu: 'TEXT',
    device_ram: 'TEXT',
  },
  usage_log: {
    funded_by_subscription: 'INTEGER NOT NULL DEFAULT 0 CHECK (funded_by_subscription IN (0, 1))',
  },
  page_views: {
    anonymous_public: 'INTEGER CHECK (anonymous_public IN (0, 1))',
  },
  finance_source_details: {
    billing_day: 'TEXT',
    charge_type: 'TEXT',
    resource_name: 'TEXT',
  },
};

const capabilities = [
  ['users.geo.view', 'users', '查看用户网络国家/地区参考信息（IP 推断，国家级）', 'security'],
  ['users.geo.clear', 'users', '清除用户网络国家/地区参考信息', 'security'],
  ['support.manage', 'support', '支持收件箱管理', 'customer_support'],
  ['finance.read', 'finance', '查看财务中心（Overview/Ledger/Transactions/Revenue/Costs/Payouts/Recon/Automation/Exceptions）', 'finance'],
  ['finance.manage', 'finance', '财务中心写操作（规则激活/例外处置/分录更正冲销/审批/导出创建/对账确认/运行）', 'finance'],
  ['finance.audit', 'finance', '财务审计页（audit 行/规则版本历史/导出记录）', 'finance'],
];

function identifier(name) {
  return '"' + name.replaceAll('"', '""') + '"';
}

function schemaSql(name) {
  return fs.readFileSync(path.join(__dirname, 'release-schema', name), 'utf8');
}

function tableSql(db, name) {
  return db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?").pluck().get(name);
}

function columns(db, table) {
  return db.prepare('SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid').pluck().all(table);
}

function normalizedDdl(sql) {
  return sql.replace(/\r\n/g, '\n').replace(/^CREATE TABLE "(\w+)"/, 'CREATE TABLE $1').trim().replace(/;$/, '');
}

function finishInterruptedRebuilds(db) {
  for (const [table, expected] of Object.entries(interruptedRebuilds)) {
    const staged = table + '_new';
    const definition = tableSql(db, staged);
    if (!definition) continue;
    if (normalizedDdl(definition) !== normalizedDdl(expected)) {
      throw new Error(`Migration 084: unrecognized historical staging table ${staged}`);
    }
    const name = identifier(table);
    const stagedName = identifier(staged);
    if (!tableSql(db, table)) {
      db.exec(`ALTER TABLE ${stagedName} RENAME TO ${name}`);
      continue;
    }
    const stagedCount = db.prepare(`SELECT count(*) FROM ${stagedName}`).pluck().get();
    if (stagedCount) {
      const existing = new Set(columns(db, table));
      const names = columns(db, staged);
      const stagedFields = names.map(identifier).join(', ');
      const originalFields = names.map((column) => {
        if (existing.has(column)) return identifier(column);
        // Released 063 adds a computed due date while copying the old rows.
        if (table === 'tickets' && column === 'first_human_reply_due_at') {
          return "strftime('%Y-%m-%dT%H:%M:%S.000Z', datetime(submitted_at, '+72 hours'))";
        }
        throw new Error(`Migration 084: cannot verify staged column ${staged}.${column}`);
      }).join(', ');
      const originalCount = db.prepare(`SELECT count(*) FROM ${name}`).pluck().get();
      const differences = db.prepare(`SELECT ${stagedFields} FROM ${stagedName}
        EXCEPT SELECT ${originalFields} FROM ${name}`).get();
      if (stagedCount !== originalCount || differences) {
        throw new Error(`Migration 084: historical staging table ${staged} contains distinct rows`);
      }
    }
    // Only discard staging when it is empty or a verified copy of the surviving original.
    db.exec(`DROP TABLE ${stagedName}`);
  }
}

function mergeColumns(db) {
  for (const [table, additions] of Object.entries(addedColumns)) {
    const existing = new Set(columns(db, table));
    for (const [column, definition] of Object.entries(additions)) {
      if (existing.has(column)) continue;
      db.exec(`ALTER TABLE ${identifier(table)} ADD COLUMN ${identifier(column)} ${definition}`);
      if (column === 'first_human_reply_due_at') {
        const startDate = table === 'tickets' ? 'submitted_at' : 'created_at';
        db.exec(`UPDATE ${identifier(table)} SET first_human_reply_due_at =
          strftime('%Y-%m-%dT%H:%M:%S.000Z', datetime(${startDate}, '+72 hours'))
          WHERE first_human_reply_due_at IS NULL`);
      }
    }
  }
}

function extendCheck(db, { table, column, previous, addition }) {
  const source = tableSql(db, table);
  const check = new RegExp(`\\bCHECK\\s*\\(\\s*${column}\\s+IN\\s*\\(([^)]+)\\)\\s*\\)`, 'i');
  const match = source?.match(check);
  const allowed = match?.[1].split(',').map((value) => value.trim());
  const before = previous.map((value) => `'${value}'`);
  const after = [...before, `'${addition}'`];
  const hasValues = (expected) => allowed?.length === expected.length && expected.every((value) => allowed.includes(value));
  if (hasValues(after)) return;
  if (!hasValues(before)) throw new Error(`Migration 084: unexpected ${table}.${column} constraint`);

  const tmp = identifier(`mnw_084_${table}`);
  const current = identifier(table);
  const definition = source.slice(source.indexOf('(')).replace(check, `CHECK (${column} IN (${after.join(',')}))`);
  const fields = columns(db, table).map(identifier).join(', ');
  const objects = db.prepare(`SELECT sql FROM sqlite_schema WHERE tbl_name = ?
    AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name`).pluck().all(table);
  const sequence = db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').pluck().get(table);
  db.exec(`CREATE TABLE ${tmp} ${definition};
    INSERT INTO ${tmp} (${fields}) SELECT ${fields} FROM ${current};
    DROP TABLE ${current};
    ALTER TABLE ${tmp} RENAME TO ${current};`);
  for (const sql of objects) db.exec(sql);
  if (sequence !== undefined) {
    const currentSequence = db.prepare('UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?');
    if (!currentSequence.run(sequence, table).changes) {
      db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(table, sequence);
    }
  }
}

function mergePermissions(db) {
  const permission = db.prepare('INSERT INTO permissions (id, module, name) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING');
  const grant = db.prepare('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
  for (const [id, module, name, role] of capabilities) {
    // A present permission may have been configured differently by an administrator.
    if (permission.run(id, module, name).changes) grant.run(role, id);
  }
}

module.exports = function reconcileReleaseSchema(db) {
  if (db.inTransaction) throw new Error('Migration 084 must own its transaction');
  const foreignKeys = db.pragma('foreign_keys', { simple: true });
  const legacyAlter = db.pragma('legacy_alter_table', { simple: true });
  db.pragma('foreign_keys = OFF');
  db.pragma('legacy_alter_table = ON');
  try {
    db.transaction(() => {
      if (db.pragma('user_version', { simple: true }) >= version) return;
      finishInterruptedRebuilds(db);
      const initializeLedger = !tableSql(db, 'finance_sync_state') ||
        !db.prepare('SELECT 1 FROM finance_sync_state WHERE id = 1').get();
      db.exec(schemaSql('published-and-regional.sql'));
      mergeColumns(db);
      extendCheck(db, { table: 'tickets', column: 'source', previous: ['public_form', 'ai_chat'], addition: 'ai_handoff' });
      extendCheck(db, { table: 'audit_log', column: 'actor_type', previous: ['staff', 'system', 'stripe', 'cron'], addition: 'automation' });
      db.exec(schemaSql('published-indexes-and-triggers.sql'));
      if (initializeLedger) db.exec(schemaSql('finance-seed-v81.sql'));
      mergePermissions(db);
      const violations = db.pragma('foreign_key_check');
      if (violations.length) throw new Error(`Migration 084: foreign key check failed for ${violations[0].table}`);
      db.pragma(`user_version = ${version}`);
    }).immediate();
  } finally {
    db.pragma(`legacy_alter_table = ${legacyAlter}`);
    db.pragma(`foreign_keys = ${foreignKeys}`);
  }
};
