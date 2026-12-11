const dbStore = require('../../database');

const pendingUnreadByChat = new Map();
const phoneToJids = new Map();
const alreadyMarkedIds = new Map();
const MARKED_TTL_MS = 24 * 60 * 60 * 1000;

function cleanupExpiredMarked() {
  const now = Date.now();
  for (const [id, exp] of alreadyMarkedIds.entries()) {
    if (exp <= now) alreadyMarkedIds.delete(id);
  }
}

function buildCleanKey(remoteJid, msgId, participant = '') {
  const jid = String(remoteJid || '').trim();
  const id = String(msgId || '').trim();
  if (!jid || !id || jid === 'status@broadcast') return null;
  const key = { remoteJid: jid, id, fromMe: false };
  if (jid.endsWith('@g.us') && participant) {
    key.participant = String(participant).trim();
  }
  return key;
}

function linkPhoneAndJid(botId, senderPhone, remoteJid) {
  const digits = String(senderPhone || '').replace(/\D/g, '');
  const jid = String(remoteJid || '').trim();
  if (!digits || !jid || jid.endsWith('@g.us')) return;
  const pKey = `${botId}:${digits}`;
  let set = phoneToJids.get(pKey);
  if (!set) {
    set = new Set();
    phoneToJids.set(pKey, set);
  }
  set.add(jid);
}

function recordIncomingMessage(botId, msg, senderPhone = '') {
  try {
    if (!msg || !msg.key || msg.key.fromMe) return;
    const remoteJid = String(msg.key.remoteJid || '').trim();
    const id = String(msg.key.id || '').trim();
    if (!remoteJid || !id || remoteJid === 'status@broadcast') return;

    const cleanKey = buildCleanKey(remoteJid, id, msg.key.participant || '');
    if (!cleanKey) return;

    const chatKey = `${botId}:${remoteJid}`;
    let list = pendingUnreadByChat.get(chatKey);
    if (!list) {
      list = [];
      pendingUnreadByChat.set(chatKey, list);
    }
    if (!list.some((item) => item.id === id)) {
      list.push(cleanKey);
      if (list.length > 50) list.splice(0, list.length - 50);
    }

    linkPhoneAndJid(botId, senderPhone, remoteJid);
    if (remoteJid.endsWith('@s.whatsapp.net')) {
      linkPhoneAndJid(botId, remoteJid.split('@')[0], remoteJid);
    }
  } catch (_) {}
}

function getRelatedJids(botId, remoteJid, senderPhone = '') {
  const jids = new Set();
  const cleanJid = String(remoteJid || '').trim();
  if (cleanJid) jids.add(cleanJid);

  const digits = String(senderPhone || (cleanJid.endsWith('@s.whatsapp.net') ? cleanJid.split('@')[0] : '')).replace(/\D/g, '');
  if (digits) {
    const linked = phoneToJids.get(`${botId}:${digits}`);
    if (linked) {
      for (const j of linked) jids.add(j);
    }
    jids.add(`${digits}@s.whatsapp.net`);
  }

  try {
    const db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (db && digits) {
      const rows = db
        .prepare('SELECT jid FROM wa_contacts WHERE bot_id = ? AND (phone LIKE ? OR number LIKE ?) LIMIT 5')
        .all(botId, `%${digits.slice(-9)}%`, `%${digits.slice(-9)}%`);
      for (const r of rows) {
        if (r && r.jid) jids.add(String(r.jid).trim());
      }
    }
  } catch (_) {}

  return Array.from(jids);
}

function getRecentDbMessageKeys(botId, jids) {
  const extraKeys = [];
  try {
    const db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (!db || !Array.isArray(jids) || jids.length === 0) return extraKeys;

    const tables = ['wa_logs', 'wa_processed_messages'];
    for (const tbl of tables) {
      let cols = [];
      try {
        cols = db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name);
      } catch (_) {}
      if (!cols.length) continue;

      const botCol = cols.includes('bot_id') ? 'bot_id' : cols.includes('account_id') ? 'account_id' : '';
      const idCol = cols.includes('message_id') ? 'message_id' : cols.includes('msg_id') ? 'msg_id' : '';
      const jidCol = cols.includes('sender_jid') ? 'sender_jid' : cols.includes('remote_jid') ? 'remote_jid' : '';
      if (!botCol || !idCol || !jidCol) continue;

      const placeholders = jids.map(() => '?').join(', ');
      const orderCol = cols.includes('id') ? 'id' : 'rowid';
      const rows = db
        .prepare(`SELECT ${jidCol} AS jid, ${idCol} AS mid FROM ${tbl} WHERE ${botCol} = ? AND ${jidCol} IN (${placeholders}) AND ${idCol} IS NOT NULL AND ${idCol} != '' ORDER BY ${orderCol} DESC LIMIT 15`)
        .all(botId, ...jids);

      for (const r of rows) {
        const k = buildCleanKey(r.jid, r.mid);
        if (k) extraKeys.push(k);
      }
    }
  } catch (_) {}
  return extraKeys;
}

async function markChatReadOnBotReply(sock, botId, remoteJid, currentMsg = null, senderPhone = '') {
  try {
    if (!sock || typeof sock.readMessages !== 'function') return;
    const cleanJid = String(remoteJid || '').trim();
    if (!cleanJid || cleanJid === 'status@broadcast') return;

    cleanupExpiredMarked();

    const relatedJids = getRelatedJids(botId, cleanJid, senderPhone);
    const keyMap = new Map();

    // 1. Pesan terbaru yang sedang dibalas
    if (currentMsg && currentMsg.key && !currentMsg.key.fromMe && currentMsg.key.id) {
      const k = buildCleanKey(
        currentMsg.key.remoteJid || cleanJid,
        currentMsg.key.id,
        currentMsg.key.participant || ''
      );
      if (k) keyMap.set(`${k.remoteJid}:${k.id}`, k);
    }

    // 2. Seluruh pesan masuk sebelumnya yang belum dibaca di memori
    for (const jid of relatedJids) {
      const chatKey = `${botId}:${jid}`;
      const queued = pendingUnreadByChat.get(chatKey) || [];
      for (const k of queued) {
        keyMap.set(`${k.remoteJid}:${k.id}`, k);
      }
      pendingUnreadByChat.delete(chatKey);
    }

    // 3. Fallback dari riwayat SQLite agar pesan sebelum restart server juga ikut centang biru
    if (!cleanJid.endsWith('@g.us')) {
      for (const k of getRecentDbMessageKeys(botId, relatedJids)) {
        const mapKey = `${k.remoteJid}:${k.id}`;
        if (!alreadyMarkedIds.has(mapKey) && !keyMap.has(mapKey)) {
          keyMap.set(mapKey, k);
        }
      }
    }

    const keysToMark = Array.from(keyMap.values()).filter(
      (k) => !alreadyMarkedIds.has(`${k.remoteJid}:${k.id}`)
    );
    if (keysToMark.length === 0) return;

    const exp = Date.now() + MARKED_TTL_MS;
    for (const k of keysToMark) {
      alreadyMarkedIds.set(`${k.remoteJid}:${k.id}`, exp);
    }

    for (let i = 0; i < keysToMark.length; i += 20) {
      await sock.readMessages(keysToMark.slice(i, i + 20));
    }
  } catch (_) {}
}

module.exports = {
  recordIncomingMessage,
  markChatReadOnBotReply
};