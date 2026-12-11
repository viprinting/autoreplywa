const dbStore = require('../../database');

const STATUS_RANK = {
  failed: -1,
  error: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  played: 3
};

// Buffer sementara untuk receipt/ACK yang tiba sebelum INSERT wa_logs selesai
// msgId -> { status, rank, botId, updatedAt }
const pendingReceipts = new Map();
const PENDING_TTL_MS = 15 * 60 * 1000;
let schemaEnsured = false;

function getDb() {
  if (!dbStore) return null;
  if (dbStore.db) return dbStore.db;
  if (typeof dbStore.getDb === 'function') return dbStore.getDb();
  return null;
}

function cleanupPendingReceipts() {
  const now = Date.now();
  for (const [k, v] of pendingReceipts.entries()) {
    if (!v || now - (v.updatedAt || 0) > PENDING_TTL_MS) {
      pendingReceipts.delete(k);
    }
  }
}

function ensureReceiptColumns(dbParam = null) {
  const db = dbParam || getDb();
  if (!db) return false;
  if (schemaEnsured) return true;
  try {
    const cols = new Set(db.prepare('PRAGMA table_info(wa_logs)').all().map((c) => c.name));
    if (!cols.has('wa_message_id')) {
      db.exec("ALTER TABLE wa_logs ADD COLUMN wa_message_id TEXT DEFAULT ''");
    }
    if (!cols.has('reply_message_id')) {
      db.exec("ALTER TABLE wa_logs ADD COLUMN reply_message_id TEXT DEFAULT ''");
    }
    if (!cols.has('delivery_status')) {
      db.exec("ALTER TABLE wa_logs ADD COLUMN delivery_status TEXT DEFAULT ''");
    }
    if (!cols.has('delivery_updated_at')) {
      db.exec("ALTER TABLE wa_logs ADD COLUMN delivery_updated_at TEXT DEFAULT ''");
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_wa_logs_wa_msg_id ON wa_logs(wa_message_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_wa_logs_reply_msg_id ON wa_logs(reply_message_id)');
    schemaEnsured = true;
    return true;
  } catch (err) {
    console.warn('[RECEIPT_TRACKER] Gagal memastikan kolom wa_logs:', err.message);
    return false;
  }
}

function normalizeReceiptStatus(rawStatus, engine = 'baileys') {
  if (rawStatus === null || rawStatus === undefined) return '';
  if (typeof rawStatus === 'string') {
    const s = rawStatus.trim().toLowerCase();
    if (!s) return '';
    if (s === 'played' || s === 'read' || s === 'blue' || s === 'seen') return 'read';
    if (s === 'delivered' || s === 'delivery_ack' || s === 'device') return 'delivered';
    if (s === 'sent' || s === 'server_ack' || s === 'server') return 'sent';
    if (s === 'pending' || s === 'clock') return 'pending';
    if (s === 'failed' || s === 'error') return 'failed';
  }

  const num = Number(rawStatus);
  if (Number.isNaN(num)) return '';

  if (String(engine).toLowerCase() === 'wwebjs') {
    // whatsapp-web.js MessageAck: -1=ERROR, 0=PENDING, 1=SERVER(sent), 2=DEVICE(delivered), 3=READ, 4=PLAYED
    if (num < 0) return 'failed';
    if (num === 0) return 'pending';
    if (num === 1) return 'sent';
    if (num === 2) return 'delivered';
    if (num >= 3) return 'read';
    return '';
  }

  // Baileys proto.WebMessageInfo.Status: 0=ERROR, 1=PENDING, 2=SERVER_ACK(sent), 3=DELIVERY_ACK(delivered), 4=READ, 5=PLAYED
  if (num === 0) return 'failed';
  if (num === 1) return 'pending';
  if (num === 2) return 'sent';
  if (num === 3) return 'delivered';
  if (num >= 4) return 'read';
  return '';
}

function toIdArray(msgIdOrIds) {
  const arr = Array.isArray(msgIdOrIds) ? msgIdOrIds : [msgIdOrIds];
  return [...new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))];
}

function getStatusRank(status) {
  return Object.prototype.hasOwnProperty.call(STATUS_RANK, status) ? STATUS_RANK[status] : -99;
}

function updateDbStatusForIds(db, botId, ids, nextStatus) {
  if (!db || !ids.length || !nextStatus) return 0;
  ensureReceiptColumns(db);
  const nextRank = getStatusRank(nextStatus);
  const placeholders = ids.map(() => '?').join(', ');
  const sql = botId
    ? `SELECT id, delivery_status FROM wa_logs WHERE bot_id = ? AND (wa_message_id IN (${placeholders}) OR reply_message_id IN (${placeholders}))`
    : `SELECT id, delivery_status FROM wa_logs WHERE (wa_message_id IN (${placeholders}) OR reply_message_id IN (${placeholders}))`;
  const params = botId ? [botId, ...ids, ...ids] : [...ids, ...ids];
  const rows = db.prepare(sql).all(...params);
  if (!rows.length) return 0;

  const nowIso = new Date().toISOString();
  const updStmt = db.prepare(
    'UPDATE wa_logs SET delivery_status = ?, delivery_updated_at = ? WHERE id = ?'
  );

  let updatedCount = 0;
  for (const row of rows) {
    const curStatus = String(row.delivery_status || '').trim().toLowerCase();
    const curRank = curStatus ? getStatusRank(curStatus) : -10;
    if (nextRank > curRank || (nextStatus === 'failed' && curRank <= 0)) {
      updStmt.run(nextStatus, nowIso, row.id);
      updatedCount += 1;
    }
  }
  return updatedCount;
}

function recordOutgoingMessageIdInDb(botId, remoteJid, msgIdOrIds, initialStatus = 'sent') {
  const ids = toIdArray(msgIdOrIds);
  if (!ids.length) return;
  cleanupPendingReceipts();

  let bestStatus = normalizeReceiptStatus(initialStatus, 'baileys') || 'sent';
  let bestRank = getStatusRank(bestStatus);

  for (const id of ids) {
    const buffered = pendingReceipts.get(id);
    if (buffered && buffered.rank > bestRank) {
      bestStatus = buffered.status;
      bestRank = buffered.rank;
    }
  }

  const db = getDb();
  if (!db) return;
  ensureReceiptColumns(db);

  const primaryId = ids[0];
  const placeholders = ids.map(() => '?').join(', ');

  try {
    // Sinkronkan kolom wa_message_id jika baru terisi reply_message_id
    const syncSql = botId
      ? `UPDATE wa_logs SET wa_message_id = COALESCE(NULLIF(wa_message_id, ''), ?) WHERE bot_id = ? AND (wa_message_id IN (${placeholders}) OR reply_message_id IN (${placeholders}))`
      : `UPDATE wa_logs SET wa_message_id = COALESCE(NULLIF(wa_message_id, ''), ?) WHERE (wa_message_id IN (${placeholders}) OR reply_message_id IN (${placeholders}))`;
    const syncParams = botId ? [primaryId, botId, ...ids, ...ids] : [primaryId, ...ids, ...ids];
    db.prepare(syncSql).run(...syncParams);

    const updated = updateDbStatusForIds(db, botId, ids, bestStatus);
    if (updated > 0) {
      for (const id of ids) pendingReceipts.delete(id);
    } else {
      // Baris wa_logs belum di-INSERT; simpan di buffer agar langsung diterapkan saat ACK / INSERT berikutnya
      for (const id of ids) {
        pendingReceipts.set(id, {
          status: bestStatus,
          rank: bestRank,
          botId: botId || '',
          updatedAt: Date.now()
        });
      }
    }
  } catch (err) {
    console.warn('[RECEIPT_TRACKER] recordOutgoingMessageIdInDb warning:', err.message);
  }
}

function applyMessageReceiptUpdate(botId, msgIdOrIds, rawStatus, options = {}) {
  const ids = toIdArray(msgIdOrIds);
  if (!ids.length) return false;
  const nextStatus = normalizeReceiptStatus(rawStatus, options.engine || 'baileys');
  if (!nextStatus) return false;

  cleanupPendingReceipts();
  const nextRank = getStatusRank(nextStatus);
  const db = getDb();

  let updated = 0;
  if (db) {
    try {
      updated = updateDbStatusForIds(db, botId, ids, nextStatus);
    } catch (err) {
      console.warn('[RECEIPT_TRACKER] applyMessageReceiptUpdate warning:', err.message);
    }
  }

  if (updated > 0) {
    for (const id of ids) pendingReceipts.delete(id);
    return true;
  }

  // Simpan ke pendingReceipts jika baris wa_logs belum selesai di-INSERT
  for (const id of ids) {
    const prev = pendingReceipts.get(id);
    if (!prev || nextRank > prev.rank) {
      pendingReceipts.set(id, {
        status: nextStatus,
        rank: nextRank,
        botId: botId || '',
        updatedAt: Date.now()
      });
    }
  }
  return false;
}

function applyBaileysMessagesUpdate(botId, updates = []) {
  if (!Array.isArray(updates) || !updates.length) return;
  for (const item of updates) {
    const msgId = item?.key?.id;
    const rawStatus = item?.update?.status;
    if (!msgId || rawStatus === undefined || rawStatus === null) continue;
    applyMessageReceiptUpdate(botId, msgId, rawStatus, { engine: 'baileys' });
  }
}

function applyWwebjsAckUpdate(botId, msg, ack) {
  const ids = [];
  if (typeof msg === 'string') {
    ids.push(msg);
  } else if (msg && typeof msg === 'object') {
    if (msg.id?._serialized) ids.push(msg.id._serialized);
    if (msg.id?.id) ids.push(msg.id.id);
    if (typeof msg.id === 'string') ids.push(msg.id);
  }
  if (!ids.length) return false;
  return applyMessageReceiptUpdate(botId, ids, ack, { engine: 'wwebjs' });
}

module.exports = {
  ensureReceiptColumns,
  normalizeReceiptStatus,
  recordOutgoingMessageIdInDb,
  applyMessageReceiptUpdate,
  applyBaileysMessagesUpdate,
  applyWwebjsAckUpdate
};
