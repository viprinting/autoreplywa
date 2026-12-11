const path = require('path');
const Database = require('better-sqlite3');
const DB_PATH = path.join(__dirname, '..', '..', 'muflih_wa.db');
const DEFAULT_BOT_ID = 'bot_utama';
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function nowIso() {
  return new Date().toISOString();
}

function getWitaDateStr(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function getWitaStartOfDayCutoffIso(daysBack = 1) {
  const safeDays = Math.min(90, Math.max(1, Number(daysBack) || 1));
  const todayWitaStr = getWitaDateStr(new Date());
  const todayStartWitaMs = Date.parse(`${todayWitaStr}T00:00:00+08:00`);
  if (Number.isNaN(todayStartWitaMs)) {
    return new Date(Date.now() - safeDays * 24 * 3600 * 1000).toISOString();
  }
  const cutoffMs = todayStartWitaMs - (safeDays - 1) * 24 * 3600 * 1000;
  return new Date(cutoffMs).toISOString();
}

function normalizeBotId(botId) {
  const clean = String(botId || DEFAULT_BOT_ID).trim();
  return clean || DEFAULT_BOT_ID;
}

function toNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function toBoolInt(val) {
  if (val === true || val === 1) return 1;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return 1;
  }
  return 0;
}

function getTableColumns(tableName) {
  try {
    return db
      .prepare(`PRAGMA table_info(${tableName})`)
      .all()
      .map((col) => col.name);
  } catch (_) {
    return [];
  }
}

function ensureColumns(tableName, columnDefs) {
  const existing = getTableColumns(tableName);
  if (existing.length === 0) return;
  for (const [colName, sqlDef] of Object.entries(columnDefs)) {
    if (!existing.includes(colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${sqlDef}`);
    }
  }
}

function normalizePhone(raw) {
  if (!raw) return '';
  const base = String(raw)
    .trim()
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');

  if (!base) return '';
  if (base.startsWith('0')) {
    return '62' + base.slice(1);
  }
  if (base.startsWith('8') && base.length >= 9 && base.length <= 13) {
    return '62' + base;
  }
  return base;
}

module.exports = { db, DEFAULT_BOT_ID, nowIso, getWitaDateStr, getWitaStartOfDayCutoffIso, normalizeBotId, toNumber, toBoolInt, getTableColumns, ensureColumns, normalizePhone };

// === SQLITE_BIND_SANITIZER_START ===
(function attachSqliteBindSanitizer() {
  function isPlainObject(v) {
    if (!v || typeof v !== 'object') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  }

  function sanitizeParam(val) {
    if (val === undefined || val === null) return null;
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'string' || typeof val === 'bigint') return val;
    if (Buffer.isBuffer(val) || ArrayBuffer.isView(val)) return val;
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }

  function sanitizeBindArgs(args) {
    if (!args || args.length === 0) return args;
    // Jika menggunakan named parameters (1 argumen berupa plain object, mis. { bot_id, is_active })
    if (args.length === 1 && isPlainObject(args[0])) {
      const cleanedObj = {};
      for (const [k, v] of Object.entries(args[0])) {
        cleanedObj[k] = sanitizeParam(v);
      }
      return [cleanedObj];
    }
    return args.map(sanitizeParam);
  }

  function wrapDbInstance(dbInstance) {
    if (!dbInstance || typeof dbInstance.prepare !== 'function' || dbInstance.__bindSanitizerWrapped) {
      return dbInstance;
    }
    const origPrepare = dbInstance.prepare.bind(dbInstance);
    dbInstance.prepare = function (sql) {
      const stmt = origPrepare(sql);
      if (!stmt || stmt.__stmtSanitizerWrapped) return stmt;
      stmt.__stmtSanitizerWrapped = true;

      for (const method of ['run', 'get', 'all', 'iterate']) {
        if (typeof stmt[method] === 'function') {
          const origMethod = stmt[method].bind(stmt);
          stmt[method] = function (...args) {
            return origMethod(...sanitizeBindArgs(args));
          };
        }
      }
      return stmt;
    };
    dbInstance.__bindSanitizerWrapped = true;
    return dbInstance;
  }

  const exported = module.exports;
  if (exported && exported.db) {
    wrapDbInstance(exported.db);
  }
  if (exported && typeof exported.getDb === 'function' && !exported.getDb.__wrappedSanitizer) {
    const origGetDb = exported.getDb;
    exported.getDb = function (...args) {
      return wrapDbInstance(origGetDb.apply(this, args));
    };
    exported.getDb.__wrappedSanitizer = true;
  }
})();
// === SQLITE_BIND_SANITIZER_END ===
