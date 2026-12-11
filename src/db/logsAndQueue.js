// [LOGS-RECEIPT-PATCH]
function _syncLogReceiptMeta(botId, senderJid, replyMsgId) {
  if (!replyMsgId) return;
  try {
    const tracker = require('../services/baileysReceiptTracker.js');
    if (typeof tracker.recordOutgoingMessageIdInDb === 'function') {
      tracker.recordOutgoingMessageIdInDb(botId, senderJid || '', replyMsgId, 'sent');
    }
  } catch (_) {}
}

const { db, DEFAULT_BOT_ID, nowIso, getWitaStartOfDayCutoffIso, normalizeBotId, normalizePhone } = require('./core');
const { upsertContact } = require('./messaging');

try {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_id_desc ON wa_logs(bot_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_sender_jid ON wa_logs(bot_id, sender_jid, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_sender_num ON wa_logs(bot_id, sender_number, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_created ON wa_logs(bot_id, created_at DESC, id DESC);
  `);
} catch (_) {}

for (const colDef of [
  "wa_message_id TEXT DEFAULT ''",
  "delivery_status TEXT DEFAULT 'sent'",
  "quoted_message_id TEXT DEFAULT ''",
  "quoted_sender TEXT DEFAULT ''",
  "quoted_text TEXT DEFAULT ''",
  "is_revoked INTEGER DEFAULT 0",
  "revoked_at TEXT DEFAULT ''",
  "is_forwarded INTEGER DEFAULT 0"
]) {
  try {
    db.exec(`ALTER TABLE wa_logs ADD COLUMN ${colDef};`);
  } catch (_) {}
}

function insertLog(botId = DEFAULT_BOT_ID, entry = {}) {
  const ts = entry.created_at || nowIso();
  db.prepare(`
    INSERT OR IGNORE INTO wa_logs (
      bot_id, sender_jid, sender_number, sender_name, incoming, reply,
      log_type, handed_over, media_url, media_type, media_filename,
      media_mimetype, message_id, reply_message_id, quoted_message_id,
      quoted_sender, quoted_text, is_forwarded, incoming_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    botId,
    String(entry.sender_jid || ''),
    String(entry.sender_number || ''),
    String(entry.sender_name || ''),
    String(entry.incoming || ''),
    String(entry.reply || ''),
    String(entry.log_type || 'bot_reply'),
    entry.handed_over ? 1 : 0,
    String(entry.media_url || ''),
    String(entry.media_type || ''),
    String(entry.media_filename || ''),
    String(entry.media_mimetype || ''),
    entry.message_id ? String(entry.message_id) : null,
    entry.reply_message_id ? String(entry.reply_message_id) : null,
    String(entry.quoted_message_id || ''),
    String(entry.quoted_sender || ''),
    String(entry.quoted_text || ''),
    entry.is_forwarded ? 1 : 0,
    String(entry.incoming_at || ts),
    ts
  );

  db.prepare(`
    DELETE FROM wa_logs
    WHERE bot_id = ?
      AND id NOT IN (
        SELECT id FROM wa_logs WHERE bot_id = ? ORDER BY id DESC LIMIT 50000
      )
  `).run(botId, botId);
}

function hasLogMessage(botId = DEFAULT_BOT_ID, messageId = '') {
  const id = String(messageId || '').trim();
  if (!id) return false;
  try {
    const _rMsgId = payload?.reply_message_id || payload?.wa_message_id || '';
    if (_rMsgId) _syncLogReceiptMeta(botId, payload?.sender_jid || '', _rMsgId);
  } catch (_) {}

  return Boolean(
    db.prepare('SELECT 1 FROM wa_logs WHERE bot_id = ? AND message_id = ? LIMIT 1').get(botId, id)
  );
}

function hasProcessedMessage(botId = DEFAULT_BOT_ID, messageId = '') {
  const id = String(messageId || '').trim();
  if (!id) return false;
  const inProcessed = db
    .prepare('SELECT 1 FROM wa_processed_messages WHERE bot_id = ? AND message_id = ? LIMIT 1')
    .get(botId, id);
  if (inProcessed) return true;
  return hasLogMessage(botId, id);
}

function markMessagesProcessed(botId = DEFAULT_BOT_ID, messageIds = []) {
  const ids = Array.from(
    new Set((Array.isArray(messageIds) ? messageIds : [messageIds]).map((v) => String(v || '').trim()).filter(Boolean))
  );
  if (ids.length === 0) return;

  const ts = nowIso();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO wa_processed_messages (bot_id, message_id, created_at)
    VALUES (?, ?, ?)
  `);
  const tx = db.transaction((list) => {
    for (const id of list) {
      stmt.run(botId, id, ts);
    }
    db.prepare(`
      DELETE FROM wa_processed_messages
      WHERE bot_id = ?
        AND rowid NOT IN (
          SELECT rowid FROM wa_processed_messages WHERE bot_id = ? ORDER BY rowid DESC LIMIT 5000
        )
    `).run(botId, botId);
  });
  tx(ids);
}

function getRecentLogs(botId = DEFAULT_BOT_ID, limit = 300) {
  const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 300));
  return db
    .prepare(`
      SELECT * FROM wa_logs
      WHERE bot_id = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(botId, safeLimit);
}

function getSenderRecentLogs(botId = DEFAULT_BOT_ID, senderNumber = '', cutoffIso = '', limit = 30) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const cleanNumber = String(senderNumber || '').trim();
  if (!cleanNumber) return [];

  if (cutoffIso) {
    return db
      .prepare(`
        SELECT * FROM wa_logs
        WHERE bot_id = ?
          AND sender_number = ?
          AND COALESCE(NULLIF(created_at, ''), incoming_at) >= ?
        ORDER BY id DESC
        LIMIT ?
      `)
      .all(botId, cleanNumber, cutoffIso, safeLimit);
  }

  return db
    .prepare(`
      SELECT * FROM wa_logs
      WHERE bot_id = ?
        AND sender_number = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(botId, cleanNumber, safeLimit);
}

function searchCustomerLogs(botId = DEFAULT_BOT_ID, { phones = [], nameQuery = '', limit = 25 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const cleanPhones = Array.from(
    new Set((Array.isArray(phones) ? phones : [phones]).map(normalizePhone).filter(Boolean))
  );
  const cleanName = String(nameQuery || '').trim().toLowerCase();

  if (cleanPhones.length > 0) {
    const placeholders = cleanPhones.map(() => '?').join(', ');
    return db
      .prepare(`
        SELECT * FROM wa_logs
        WHERE bot_id = ?
          AND sender_number IN (${placeholders})
          AND NOT (incoming = '' AND reply LIKE '[Diteruskan AI]%')
        ORDER BY COALESCE(NULLIF(created_at, ''), incoming_at) DESC, id DESC
        LIMIT ?
      `)
      .all(botId, ...cleanPhones, safeLimit);
  }

  if (cleanName) {
    return db
      .prepare(`
        SELECT * FROM wa_logs
        WHERE bot_id = ?
          AND LOWER(sender_name) LIKE ?
        ORDER BY COALESCE(NULLIF(created_at, ''), incoming_at) DESC, id DESC
        LIMIT ?
      `)
      .all(botId, `%${cleanName}%`, safeLimit);
  }

  return db
    .prepare(`
      SELECT * FROM wa_logs
      WHERE bot_id = ?
        AND incoming != ''
      ORDER BY COALESCE(NULLIF(created_at, ''), incoming_at) DESC, id DESC
      LIMIT ?
    `)
    .all(botId, safeLimit);
}

function importHistoryLogsBulk(botId = DEFAULT_BOT_ID, entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return { inserted: 0 };

  const insertLogStmt = db.prepare(`
    INSERT OR IGNORE INTO wa_logs (
      bot_id, sender_jid, sender_number, sender_name, incoming, reply,
      log_type, handed_over, media_url, media_type, media_filename,
      media_mimetype, message_id, incoming_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertProcStmt = db.prepare(`
    INSERT OR IGNORE INTO wa_processed_messages (bot_id, message_id, created_at)
    VALUES (?, ?, ?)
  `);

  const upsertContactStmt = db.prepare(`
    INSERT INTO wa_contacts (bot_id, phone, name, source, created_at, updated_at)
    VALUES (?, ?, ?, 'history_sync', ?, ?)
    ON CONFLICT(bot_id, phone) DO UPDATE SET
      name = CASE
        WHEN wa_contacts.name = '' AND excluded.name != '' THEN excluded.name
        ELSE wa_contacts.name
      END,
      updated_at = CASE
        WHEN excluded.updated_at > wa_contacts.updated_at THEN excluded.updated_at
        ELSE wa_contacts.updated_at
      END
  `);

  let inserted = 0;
  const runTx = db.transaction((items) => {
    for (const entry of items) {
      const msgId = entry.message_id ? String(entry.message_id).trim() : null;
      const ts = String(entry.created_at || entry.incoming_at || nowIso());
      const incomingAt = String(entry.incoming_at || ts);
      const phone = normalizePhone(entry.sender_number || '');
      const cleanName = String(entry.sender_name || '').trim();
      const validContactName = cleanName && !cleanName.startsWith('+') ? cleanName : '';

      const info = insertLogStmt.run(
        botId,
        String(entry.sender_jid || ''),
        phone || String(entry.sender_number || ''),
        cleanName || (phone ? `+${phone}` : ''),
        String(entry.incoming || ''),
        String(entry.reply || ''),
        String(entry.log_type || 'customer_msg'),
        entry.handed_over ? 1 : 0,
        String(entry.media_url || ''),
        String(entry.media_type || ''),
        String(entry.media_filename || ''),
        String(entry.media_mimetype || ''),
        msgId,
        incomingAt,
        ts
      );

      if (info.changes > 0) {
        inserted += 1;
      }

      if (msgId) {
        insertProcStmt.run(botId, msgId, ts);
      }

      if (phone && phone.length >= 8) {
        upsertContactStmt.run(botId, phone, validContactName, ts, ts);
      }
    }

    // Pertahankan maksimal 3.000 log terbaru berdasarkan waktu chat
    db.prepare(`
      DELETE FROM wa_logs
      WHERE bot_id = ?
        AND id NOT IN (
          SELECT id FROM wa_logs
          WHERE bot_id = ?
          ORDER BY COALESCE(NULLIF(created_at, ''), incoming_at) DESC, id DESC
          LIMIT 50000
        )
    `).run(botId, botId);

    db.prepare(`
      DELETE FROM wa_processed_messages
      WHERE bot_id = ?
        AND rowid NOT IN (
          SELECT rowid FROM wa_processed_messages WHERE bot_id = ? ORDER BY rowid DESC LIMIT 8000
        )
    `).run(botId, botId);
  });

  runTx(list);
  return { inserted };
}

function getAdminQueue(botId = DEFAULT_BOT_ID) {
  const nowMs = Date.now();
  db.prepare(`
    DELETE FROM wa_admin_queue
    WHERE bot_id = ? AND paused_until > 0 AND paused_until < ? AND needs_reply = 0
  `).run(botId, nowMs);

  return db
    .prepare(`
      SELECT * FROM wa_admin_queue
      WHERE bot_id = ?
      ORDER BY needs_reply DESC, updated_at DESC
    `)
    .all(botId)
    .map((r) => {
      const needsReply = Boolean(r.needs_reply);
      let timeLabel = '';
      if (r.updated_at) {
        const d = new Date(r.updated_at);
        if (!Number.isNaN(d.getTime())) {
          timeLabel = d.toLocaleTimeString('id-ID', {
            timeZone: 'Asia/Makassar',
            hour: '2-digit',
            minute: '2-digit'
          });
        }
      }
      const lines = String(r.message_text || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(-5);

      return {
        ...r,
        needs_reply: needsReply,
        unread_count: needsReply ? Math.max(1, Number(r.unread_count || 1)) : 0,
        recent_messages: lines.map((txt) => ({ time: timeLabel, text: txt }))
      };
    });
}

const INDEFINITE_PAUSE_MS = 365 * 24 * 60 * 60 * 1000; // Aktif terus sampai Admin membalas langsung

function upsertAdminQueue(botId = DEFAULT_BOT_ID, data = {}) {
  const jid = String(data.jid || '').trim();
  if (!jid) return;

  const ts = nowIso();
  const phone = normalizePhone(data.phone || jid.split('@')[0]);
  const displayNumber = String(data.display_number || (phone ? `+${phone}` : jid));
  const pausedUntil = Number(data.paused_until || Date.now() + INDEFINITE_PAUSE_MS);
  const needsReply = data.needs_reply === false ? 0 : 1;
  const incomingSnippet = String(data.message_text || '').trim();

  db.prepare(`
    INSERT INTO wa_admin_queue (
      bot_id, jid, phone, display_number, name, paused_until, needs_reply, unread_count, message_text, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(bot_id, jid) DO UPDATE SET
      phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE wa_admin_queue.phone END,
      display_number = CASE WHEN excluded.display_number != '' THEN excluded.display_number ELSE wa_admin_queue.display_number END,
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE wa_admin_queue.name END,
      paused_until = MAX(wa_admin_queue.paused_until, excluded.paused_until),
      needs_reply = excluded.needs_reply,
      unread_count = CASE
        WHEN excluded.needs_reply = 1 AND wa_admin_queue.needs_reply = 1 THEN wa_admin_queue.unread_count + 1
        WHEN excluded.needs_reply = 1 THEN 1
        ELSE 0
      END,
      message_text = CASE
        WHEN excluded.message_text = '' THEN wa_admin_queue.message_text
        WHEN wa_admin_queue.needs_reply = 1 AND wa_admin_queue.message_text != '' THEN wa_admin_queue.message_text || char(10) || excluded.message_text
        ELSE excluded.message_text
      END,
      updated_at = excluded.updated_at
  `).run(
    botId,
    jid,
    phone,
    displayNumber,
    String(data.name || ''),
    pausedUntil,
    needsReply,
    needsReply ? 1 : 0,
    incomingSnippet,
    ts
  );
}

const adminQueueResolvedHooks=[];function onAdminQueueResolved(fn){if(typeof fn==='function')adminQueueResolvedHooks.push(fn);}function notifyAdminQueueResolved(b,j,p){for(const fn of adminQueueResolvedHooks){try{Promise.resolve(fn(b,j,p)).catch(()=>{});}catch(_){}}}
function deleteLinkedAdminQueueRows(botId, targetJid, phone) {
  db.prepare(`DELETE FROM wa_admin_queue WHERE bot_id = ? AND ((? != '' AND jid = ?) OR (? != '' AND phone = ?))`).run(botId, targetJid, targetJid, phone, phone);
  try {
    if (targetJid) {
      const linkedNums = db.prepare(`SELECT DISTINCT sender_number FROM wa_logs WHERE bot_id = ? AND sender_jid = ? AND sender_number != '' LIMIT 5`).all(botId, targetJid);
      for (const r of linkedNums) {
        const p = normalizePhone(r.sender_number);
        if (p) db.prepare(`DELETE FROM wa_admin_queue WHERE bot_id = ? AND (phone = ? OR jid = ?)`).run(botId, p, p + '@s.whatsapp.net');
      }
    }
    if (phone) {
      const linkedJids = db.prepare(`SELECT DISTINCT sender_jid FROM wa_logs WHERE bot_id = ? AND sender_number = ? AND sender_jid != '' LIMIT 5`).all(botId, phone);
      for (const r of linkedJids) {
        if (r.sender_jid) db.prepare(`DELETE FROM wa_admin_queue WHERE bot_id = ? AND jid = ?`).run(botId, r.sender_jid);
      }
    }
  } catch (_) {}
}

function markAdminQueueReplied(botId = DEFAULT_BOT_ID, jid, resolvedPhone = '') {
  const targetJid = String(jid || '').trim();
  const phone = normalizePhone(resolvedPhone || targetJid.split('@')[0]);
  if (!targetJid && !phone) return;
  deleteLinkedAdminQueueRows(botId, targetJid, phone);
  notifyAdminQueueResolved(botId, targetJid, phone);
}

function resumeAdminQueue(botId = DEFAULT_BOT_ID, { jid, all, silent = false } = {}) {
  if (all) {
    db.prepare('DELETE FROM wa_admin_queue WHERE bot_id = ?').run(botId);
    return;
  }
  const target = String(jid || '').trim();
  if (!target) return;
  const phone = normalizePhone(target.split('@')[0]);
  deleteLinkedAdminQueueRows(botId, target, phone);
  if (!silent) notifyAdminQueueResolved(botId, target, phone);
}

function isHumanTakeoverActive(botId = DEFAULT_BOT_ID, jid = '') {
  const targetJid = String(jid || '').trim();
  const phone = normalizePhone(targetJid.split('@')[0]);
  if (!targetJid && !phone) return false;

  const row = db
    .prepare(`
      SELECT paused_until, needs_reply FROM wa_admin_queue
      WHERE bot_id = ?
        AND ((? != '' AND jid = ?) OR (? != '' AND phone = ?))
        AND (needs_reply = 1 OR paused_until > ?)
      LIMIT 1
    `)
    .get(botId, targetJid, targetJid, phone, phone, Date.now());

  return Boolean(row);
}

function setHumanTakeover(botId = DEFAULT_BOT_ID, jid = '', active = true, minutes = 525600, silent = false) {
  const targetJid = String(jid || '').trim();
  if (!targetJid) return;

  if (active) {
    const pauseMs = Math.max(1, Number(minutes) || 525600) * 60 * 1000;
    upsertAdminQueue(botId, {
      jid: targetJid,
      paused_until: Date.now() + pauseMs,
      needs_reply: true
    });
  } else {
    resumeAdminQueue(botId, { jid: targetJid, silent });
  }
}

function saveConversationMessage(botId = DEFAULT_BOT_ID, remoteJid = '', role = 'user', content = '') {
  const jid = String(remoteJid || '').trim();
  const text = String(content || '').trim();
  if (!jid || !text) return;

  const phone = normalizePhone(jid.split('@')[0]);
  if (role === 'user') {
    insertLog(botId, {
      sender_jid: jid,
      sender_number: phone,
      sender_name: phone ? `+${phone}` : jid,
      incoming: text,
      reply: '',
      log_type: 'customer_msg'
    });
    if (phone) {
      upsertContact(botId, { phone, source: 'chat_history' });
    }
  } else {
    insertLog(botId, {
      sender_jid: jid,
      sender_number: phone,
      sender_name: phone ? `+${phone}` : jid,
      incoming: '',
      reply: text,
      log_type: 'bot_reply'
    });
  }
}

function saveImportedHistoryMessage(botId = DEFAULT_BOT_ID, item = {}) {
  const jid = String(item.remoteJid || '').trim();
  const text = String(item.content || '').trim();
  if (!jid || !text) return false;

  const phone = normalizePhone(jid.split('@')[0]);
  const isAssistant = item.role === 'assistant';
  const tsIso = item.timestampMs ? new Date(item.timestampMs).toISOString() : nowIso();

  const res = importHistoryLogsBulk(botId, [
    {
      message_id: item.msgId || '',
      sender_jid: jid,
      sender_number: phone,
      sender_name: String(item.senderName || (phone ? `+${phone}` : jid)),
      incoming: isAssistant ? '' : text,
      reply: isAssistant ? text : '',
      log_type: isAssistant ? 'bot_reply' : 'customer_msg',
      incoming_at: tsIso,
      created_at: tsIso
    }
  ]);

  return res.inserted > 0;
}

function getRecentConversationHistory(botId = DEFAULT_BOT_ID, senderJid = '', limit = 10) {
  const jid = String(senderJid || '').trim();
  if (!jid) return [];
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 10));

  const rows = db
    .prepare(`
      SELECT incoming, reply FROM wa_logs
      WHERE bot_id = ? AND sender_jid = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(botId, jid, safeLimit)
    .reverse();

  const history = [];
  for (const r of rows) {
    if (String(r.incoming || '').trim()) {
      history.push({ role: 'user', content: String(r.incoming).trim() });
    }
    if (String(r.reply || '').trim()) {
      history.push({ role: 'assistant', content: String(r.reply).trim() });
    }
  }
  return history.slice(-safeLimit);
}

function listConversations(botId = DEFAULT_BOT_ID) {
  return db
    .prepare(`
      SELECT
        sender_jid AS jid,
        MAX(sender_number) AS phone,
        MAX(sender_name) AS name,
        MAX(COALESCE(NULLIF(created_at, ''), incoming_at)) AS last_at,
        COUNT(*) AS message_count
      FROM wa_logs
      WHERE bot_id = ? AND sender_jid != ''
      GROUP BY sender_jid
      ORDER BY last_at DESC
      LIMIT 200
    `)
    .all(botId);
}

function getConversationMessages(botId = DEFAULT_BOT_ID, jid = '', limit = 120) {
  const targetJid = String(jid || '').trim();
  if (!targetJid) return [];
  const safeLimit = Math.min(300, Math.max(1, Number(limit) || 120));
  const cleanPhone = normalizePhone(targetJid.split('@')[0]);

  const byId = new Map();
  const jidRows = db
    .prepare(`
      SELECT * FROM wa_logs
      WHERE bot_id = ? AND sender_jid = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(botId, targetJid, safeLimit);
  for (const r of jidRows) {
    if (r && r.id != null) byId.set(Number(r.id), r);
  }

  if (cleanPhone) {
    const phoneRows = db
      .prepare(`
        SELECT * FROM wa_logs
        WHERE bot_id = ? AND sender_number = ?
        ORDER BY id DESC
        LIMIT ?
      `)
      .all(botId, cleanPhone, safeLimit);
    for (const r of phoneRows) {
      if (r && r.id != null) byId.set(Number(r.id), r);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => Number(a.id || 0) - Number(b.id || 0))
    .slice(-safeLimit);
}

function getReportLogs(botIdOrOptions = DEFAULT_BOT_ID, maybeOptions = {}) {
  const isObjFirst = botIdOrOptions && typeof botIdOrOptions === 'object' && !Array.isArray(botIdOrOptions);
  const isDaysNumber = typeof maybeOptions === 'number';
  const options = isObjFirst
    ? botIdOrOptions
    : (isDaysNumber ? { startDate: getWitaStartOfDayCutoffIso(maybeOptions) } : (maybeOptions || {}));
  const cleanBotId = normalizeBotId(isObjFirst ? botIdOrOptions.botId : botIdOrOptions);

  const {
    startDate = '',
    endDate = '',
    sender = '',
    logType = '',
    replySource = '',
    limit = 3000
  } = options;

  const effectiveTimeExpr = "COALESCE(NULLIF(created_at, ''), NULLIF(incoming_at, ''), '')";
  const conditions = ['bot_id = ?'];
  const params = [cleanBotId];

  const cleanStart = String(startDate || '').trim();
  if (cleanStart) {
    const normalizedStart = /^\d{4}-\d{2}-\d{2}$/.test(cleanStart)
      ? `${cleanStart}T00:00:00+08:00`
      : cleanStart;
    conditions.push(`${effectiveTimeExpr} >= ?`);
    params.push(normalizedStart);
  }

  const cleanEnd = String(endDate || '').trim();
  if (cleanEnd) {
    const normalizedEnd = /^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)
      ? `${cleanEnd}T23:59:59.999+08:00`
      : cleanEnd;
    conditions.push(`${effectiveTimeExpr} <= ?`);
    params.push(normalizedEnd);
  }

  const cleanSender = String(sender || '').trim();
  if (cleanSender) {
    conditions.push("(COALESCE(sender_number, '') LIKE ? OR COALESCE(sender_name, '') LIKE ?)");
    params.push(`%${cleanSender}%`, `%${cleanSender}%`);
  }

  const cleanType = String(logType || replySource || '').trim();
  if (cleanType) {
    conditions.push("COALESCE(log_type, '') = ?");
    params.push(cleanType);
  }

  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 3000, 1), 5000);
  params.push(safeLimit);

  const rows = db.prepare(`
    SELECT
      *,
      ${effectiveTimeExpr} AS effective_timestamp
    FROM wa_logs
    WHERE ${conditions.join(' AND ')}
    ORDER BY ${effectiveTimeExpr} DESC, id DESC
    LIMIT ?
  `).all(...params);

  return rows.map((row) => ({
    ...row,
    created_at: row.effective_timestamp || row.created_at || row.incoming_at || ''
  }));
}

function upsertGroup(botId = DEFAULT_BOT_ID, groupJid = '', subject = '') {
  const jid = String(groupJid || '').trim();
  if (!jid.endsWith('@g.us')) return;
  db.prepare(`
    INSERT INTO wa_groups (bot_id, group_jid, subject, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(bot_id, group_jid) DO UPDATE SET
      subject = CASE WHEN excluded.subject != '' THEN excluded.subject ELSE wa_groups.subject END,
      updated_at = excluded.updated_at
  `).run(botId, jid, String(subject || '').trim(), nowIso());
}

function getGroups(botId = DEFAULT_BOT_ID) {
  return db
    .prepare('SELECT * FROM wa_groups WHERE bot_id = ? ORDER BY updated_at DESC LIMIT 100')
    .all(botId);
}

function findLogMessageForAction(botId = DEFAULT_BOT_ID, { logId = 0, waMessageId = '' } = {}) {
  const numId = Number(logId || 0);
  const msgId = String(waMessageId || '').trim();
  if (numId > 0) {
    const byRowId = db.prepare('SELECT * FROM wa_logs WHERE bot_id = ? AND id = ? LIMIT 1').get(botId, numId);
    if (byRowId) return byRowId;
  }
  if (msgId) {
    const byMsg = db.prepare(`
      SELECT * FROM wa_logs
      WHERE bot_id = ?
        AND (wa_message_id = ? OR reply_message_id = ? OR message_id = ?)
      ORDER BY id DESC
      LIMIT 1
    `).get(botId, msgId, msgId, msgId);
    if (byMsg) return byMsg;
  }
  return null;
}

function markLogMessageRevoked(botId = DEFAULT_BOT_ID, { logId = 0, waMessageId = '', senderJid = '' } = {}) {
  const ts = nowIso();
  const numId = Number(logId || 0);
  const msgId = String(waMessageId || '').trim();
  const cleanJid = String(senderJid || '').trim();
  let updated = 0;

  if (numId > 0) {
    const info = db.prepare(`
      UPDATE wa_logs
      SET is_revoked = 1, revoked_at = ?
      WHERE bot_id = ? AND id = ?
    `).run(ts, botId, numId);
    updated += Number(info?.changes || 0);
  }
  if (msgId) {
    const info = db.prepare(`
      UPDATE wa_logs
      SET is_revoked = 1, revoked_at = ?
      WHERE bot_id = ?
        AND (wa_message_id = ? OR reply_message_id = ? OR message_id = ?)
    `).run(ts, botId, msgId, msgId, msgId);
    updated += Number(info?.changes || 0);
  }
  if (updated === 0 && cleanJid) {
    const lastOut = db.prepare(`
      SELECT id FROM wa_logs
      WHERE bot_id = ? AND sender_jid = ? AND reply != '' AND COALESCE(is_revoked, 0) = 0
      ORDER BY id DESC
      LIMIT 1
    `).get(botId, cleanJid);
    if (lastOut?.id) {
      const info = db.prepare(`
        UPDATE wa_logs
        SET is_revoked = 1, revoked_at = ?
        WHERE bot_id = ? AND id = ?
      `).run(ts, botId, lastOut.id);
      updated += Number(info?.changes || 0);
    }
  }
  return updated > 0;
}

module.exports = { onAdminQueueResolved, insertLog, hasLogMessage, hasProcessedMessage, markMessagesProcessed, getRecentLogs, getSenderRecentLogs, searchCustomerLogs, importHistoryLogsBulk, getAdminQueue, upsertAdminQueue, markAdminQueueReplied, resumeAdminQueue, isHumanTakeoverActive, setHumanTakeover, saveConversationMessage, saveImportedHistoryMessage, getRecentConversationHistory, listConversations, getConversationMessages, getReportLogs, upsertGroup, getGroups, findLogMessageForAction, markLogMessageRevoked };
