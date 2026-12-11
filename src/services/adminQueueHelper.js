const { DatabaseSync } = require('node:sqlite');
const path = require('path');

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/@.*$/, '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  return digits;
}

function getActiveAdminQueueFromDb(dbPath = path.join(process.cwd(), 'muflih_wa.db')) {
  try {
    const db = new DatabaseSync(dbPath);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    if (!tables.includes('wa_logs')) {
      db.close();
      return [];
    }

    const cols = db.prepare("PRAGMA table_info(wa_logs)").all().map(c => c.name);
    const hasHandedOver = cols.includes('handed_over');
    const hasReplySource = cols.includes('reply_source');
    const hasSenderJid = cols.includes('sender_jid');
    const hasSenderNumber = cols.includes('sender_number');
    const hasSenderName = cols.includes('sender_name');
    const hasCreatedAt = cols.includes('created_at');
    const hasIncomingAt = cols.includes('incoming_at');

    const timeCol = hasCreatedAt ? 'created_at' : (hasIncomingAt ? 'incoming_at' : 'id');
    const rows = db.prepare(`
      SELECT * FROM wa_logs
      ORDER BY id DESC
      LIMIT 600
    `).all();
    db.close();

    const latestByCustomer = new Map();
    for (const row of rows) {
      const botId = String(row.bot_id || 'bot_utama').trim();
      const jid = hasSenderJid ? String(row.sender_jid || '').trim() : '';
      const phone = normalizePhoneDigits(hasSenderNumber ? row.sender_number : jid);
      const customerKey = `${botId}::${phone || jid}`;
      if (!phone && !jid) continue;

      if (!latestByCustomer.has(customerKey)) {
        latestByCustomer.set(customerKey, row);
      }
    }

    const activeQueue = [];
    for (const [, row] of latestByCustomer.entries()) {
      const replySource = hasReplySource ? String(row.reply_source || '').trim().toLowerCase() : '';
      const handedOver = hasHandedOver ? Number(row.handed_over || 0) === 1 : false;

      const isAdminReply = ['admin_manual', 'admin_reply', 'owner_manual', 'manual', 'resumed'].includes(replySource);
      const isHandoverState =
        !isAdminReply &&
        (handedOver || ['paused_logged', 'forwarded_followup', 'admin_handover', 'escalated', 'handover'].includes(replySource));

      if (isHandoverState) {
        const jid = hasSenderJid ? String(row.sender_jid || '').trim() : '';
        const phone = normalizePhoneDigits(hasSenderNumber ? row.sender_number : jid);
        activeQueue.push({
          bot_id: String(row.bot_id || 'bot_utama').trim(),
          botId: String(row.bot_id || 'bot_utama').trim(),
          jid: jid || (phone ? `${phone}@s.whatsapp.net` : ''),
          sender_jid: jid || (phone ? `${phone}@s.whatsapp.net` : ''),
          phone,
          sender_number: phone,
          name: (hasSenderName && row.sender_name) ? String(row.sender_name).trim() : (phone || jid),
          sender_name: (hasSenderName && row.sender_name) ? String(row.sender_name).trim() : (phone || jid),
          last_message: String(row.incoming || '').trim(),
          reason: String(row.reply || 'Dialihkan ke Admin').replace(/^\[|\]$/g, ''),
          paused_at: row[timeCol] || new Date().toISOString(),
          source: 'db_handover'
        });
      }
    }

    return activeQueue;
  } catch (err) {
    return [];
  }
}

function mergePausedChatsWithDb(memoryPausedList = [], dbPath) {
  const dbQueue = getActiveAdminQueueFromDb(dbPath);
  const merged = new Map();

  const makeKey = (item) => {
    const bId = String(item.bot_id || item.botId || 'bot_utama').trim();
    const p = normalizePhoneDigits(item.phone || item.sender_number || item.jid || item.sender_jid);
    const j = String(item.jid || item.sender_jid || '').trim();
    return `${bId}::${p || j}`;
  };

  for (const item of (Array.isArray(memoryPausedList) ? memoryPausedList : [])) {
    if (!item) continue;
    const key = makeKey(item);
    const bId = String(item.bot_id || item.botId || 'bot_utama').trim();
    const p = normalizePhoneDigits(item.phone || item.sender_number || item.jid || item.sender_jid);
    const j = String(item.jid || item.sender_jid || (p ? `${p}@s.whatsapp.net` : '')).trim();
    merged.set(key, {
      ...item,
      bot_id: bId,
      botId: bId,
      jid: j,
      sender_jid: j,
      phone: p,
      sender_number: p,
      name: item.name || item.sender_name || p || j
    });
  }

  for (const dbItem of dbQueue) {
    const key = makeKey(dbItem);
    if (!merged.has(key)) {
      merged.set(key, dbItem);
    } else {
      const existing = merged.get(key);
      merged.set(key, {
        ...dbItem,
        ...existing,
        name: existing.name && existing.name !== existing.phone ? existing.name : dbItem.name,
        last_message: existing.last_message || dbItem.last_message
      });
    }
  }

  return Array.from(merged.values());
}

function clearHandoverInDb(botId, targetJidOrPhone, dbPath = path.join(process.cwd(), 'muflih_wa.db')) {
  try {
    const db = new DatabaseSync(dbPath);
    const digits = normalizePhoneDigits(targetJidOrPhone);
    const rawTarget = String(targetJidOrPhone || '').trim();
    const cols = db.prepare("PRAGMA table_info(wa_logs)").all().map(c => c.name);
    if (cols.includes('handed_over')) {
      if (digits) {
        db.prepare(`
          UPDATE wa_logs
          SET handed_over = 0
          WHERE bot_id = ? AND (sender_number LIKE ? OR sender_jid LIKE ? OR sender_jid = ?)
        `).run(botId, `%${digits}%`, `%${digits}%`, rawTarget);
      } else if (rawTarget) {
        db.prepare(`
          UPDATE wa_logs
          SET handed_over = 0
          WHERE bot_id = ? AND sender_jid = ?
        `).run(botId, rawTarget);
      }
    }
    db.close();
  } catch (e) {}
}

module.exports = {
  getActiveAdminQueueFromDb,
  mergePausedChatsWithDb,
  clearHandoverInDb
};