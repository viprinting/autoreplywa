const fs = require('fs');
const path = require('path');
const { db, DEFAULT_BOT_ID, nowIso, normalizeBotId, normalizePhone } = require('./core');

function findExistingUploadWebPath(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\\/g, '/');
  if (!clean) return '';
  if (/^(https?:\/\/|data:|blob:)/i.test(clean)) return clean;

  const uploadsIdx = clean.toLowerCase().lastIndexOf('/uploads/');
  if (uploadsIdx !== -1) {
    return clean.slice(uploadsIdx);
  }
  const chatMediaIdx = clean.toLowerCase().lastIndexOf('/chat-media/');
  if (chatMediaIdx !== -1) {
    return clean.slice(chatMediaIdx);
  }

  const stripped = clean.replace(/^\/+/, '');
  if (stripped.toLowerCase().startsWith('uploads/') || stripped.toLowerCase().startsWith('chat-media/')) {
    return `/${stripped}`;
  }

  const fileName = path.basename(stripped);
  if (!fileName) return '';

  const rootDir = process.cwd();
  const candidates = [
    { disk: path.join(rootDir, 'uploads', fileName), web: `/uploads/${fileName}` },
    { disk: path.join(rootDir, 'uploads', 'chat-media', fileName), web: `/chat-media/${fileName}` },
    { disk: path.join(rootDir, 'public', 'uploads', fileName), web: `/uploads/${fileName}` }
  ];

  const groupTfRoot = path.join(rootDir, 'uploads', 'group-tf');
  if (fs.existsSync(groupTfRoot)) {
    try {
      for (const sub of fs.readdirSync(groupTfRoot)) {
        candidates.push({
          disk: path.join(groupTfRoot, sub, fileName),
          web: `/uploads/group-tf/${sub}/${fileName}`
        });
      }
    } catch (_) {}
  }

  for (const c of candidates) {
    try {
      if (fs.existsSync(c.disk)) return c.web;
    } catch (_) {}
  }

  return `/uploads/${fileName}`;
}

function resolveFallbackMediaFromLogs(row) {
  if (!row) return '';
  try {
    const botId = normalizeBotId(row.bot_id);
    const msgId = String(row.message_id || '').trim();
    if (msgId) {
      const byMsg = db
        .prepare(`SELECT media_url FROM wa_logs WHERE bot_id = ? AND message_id = ? AND media_url IS NOT NULL AND TRIM(media_url) != '' ORDER BY id DESC LIMIT 1`)
        .get(botId, msgId);
      if (byMsg?.media_url) return findExistingUploadWebPath(byMsg.media_url);
    }

    const sJid = String(row.sender_jid || '').trim();
    const sNum = normalizePhone(row.sender_number || sJid.split('@')[0]);
    if (sJid || sNum) {
      const bySender = db
        .prepare(`SELECT media_url FROM wa_logs WHERE bot_id = ? AND (sender_jid = ? OR sender_number = ?) AND media_url IS NOT NULL AND TRIM(media_url) != '' ORDER BY id DESC LIMIT 1`)
        .get(botId, sJid, sNum);
      if (bySender?.media_url) return findExistingUploadWebPath(bySender.media_url);
    }
  } catch (_) {}
  return '';
}

function hydrateTransferMediaRow(row) {
  if (!row || typeof row !== 'object') return row;
  let normalizedUrl = findExistingUploadWebPath(row.media_url);
  if (!normalizedUrl) {
    normalizedUrl = resolveFallbackMediaFromLogs(row);
    if (normalizedUrl && row.id) {
      try {
        db.prepare(`UPDATE wa_pending_transfers SET media_url = ? WHERE id = ?`).run(normalizedUrl, Number(row.id));
      } catch (_) {}
    }
  } else if (normalizedUrl !== String(row.media_url || '').trim() && row.id) {
    try {
      db.prepare(`UPDATE wa_pending_transfers SET media_url = ? WHERE id = ?`).run(normalizedUrl, Number(row.id));
    } catch (_) {}
  }
  return {
    ...row,
    media_url: normalizedUrl
  };
}

function insertPendingTransfer(botId = DEFAULT_BOT_ID, data = {}) {
  const cleanBotId = normalizeBotId(botId);
  const ts = nowIso();
  const proofTimeMs = Number(data.proof_time_ms || Date.now());
  const expiresAtMs = Number(data.expires_at_ms || proofTimeMs + 30 * 60 * 1000);
  const senderJid = String(data.sender_jid || '').trim();
  const senderNumber = normalizePhone(data.sender_number || senderJid.split('@')[0]);
  const cleanMediaUrl = findExistingUploadWebPath(data.media_url);
  const info = db.prepare(`INSERT OR IGNORE INTO wa_pending_transfers (bot_id, message_id, sender_jid, sender_number, sender_name, incoming_text, media_url, media_type, media_filename, media_mimetype, detected_nominal, bank_or_method, sender_bank_name, recipient_name, recipient_account, matched_account_label, proof_time_ms, expires_at_ms, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(cleanBotId, data.message_id ? String(data.message_id).trim() : null, senderJid, senderNumber, String(data.sender_name || '').trim(), String(data.incoming_text || '').trim(), cleanMediaUrl, String(data.media_type || '').trim(), String(data.media_filename || '').trim(), String(data.media_mimetype || '').trim(), Number(data.detected_nominal || 0), String(data.bank_or_method || '').trim(), String(data.sender_bank_name || '').trim(), String(data.recipient_name || '').trim(), String(data.recipient_account || '').trim(), String(data.matched_account_label || '').trim(), proofTimeMs, expiresAtMs, ts);
  return Number(info.lastInsertRowid || 0);
}

function listPendingTransfers(botId = DEFAULT_BOT_ID, limit = 100) {
  const rows = db.prepare(`SELECT * FROM wa_pending_transfers WHERE bot_id = ? AND status = 'pending' ORDER BY id DESC LIMIT ?`).all(normalizeBotId(botId), Math.min(300, Math.max(1, Number(limit) || 100)));
  return rows.map(hydrateTransferMediaRow);
}

function getDuePendingTransfers(limit = 50) {
  const rows = db.prepare(`SELECT * FROM wa_pending_transfers WHERE status = 'pending' ORDER BY id ASC LIMIT ?`).all(Math.min(200, Math.max(1, Number(limit) || 50)));
  return rows.map(hydrateTransferMediaRow);
}

function markPendingTransferSent(id, matchedTrxId = '') {
  const ts = nowIso();
  db.prepare(`UPDATE wa_pending_transfers SET status = 'sent', matched_trx_id = ?, last_checked_at = ?, sent_at = ?, error_msg = '' WHERE id = ?`).run(String(matchedTrxId || ''), ts, ts, Number(id));
}

function markPendingTransferChecked(id, errMsg = '') {
  db.prepare(`UPDATE wa_pending_transfers SET last_checked_at = ?, error_msg = ? WHERE id = ?`).run(nowIso(), String(errMsg || ''), Number(id));
}

function deletePendingTransfer(botId = DEFAULT_BOT_ID, id) {
  db.prepare(`DELETE FROM wa_pending_transfers WHERE bot_id = ? AND id = ?`).run(normalizeBotId(botId), Number(id));
}

module.exports = { insertPendingTransfer, listPendingTransfers, getDuePendingTransfers, markPendingTransferSent, markPendingTransferChecked, deletePendingTransfer, findExistingUploadWebPath };