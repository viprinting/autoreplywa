const dbStore = require('../../database');
const { sessions } = require('../state');
const { normalizePhoneNumber, unwrapMessageContent, lookupStoredPhoneForLid } = require('../utils/helpers');

const autoSyncCooldownMap = new Map();

const syncProgressMap = new Map();
const activeSyncState = new Map();
let cachedLogCols = null;

function getSqliteDb() {
  return dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
}

function getWaLogsColumns(_db) {
  if (cachedLogCols) return cachedLogCols;
  try {
    const cols = _db.prepare('PRAGMA table_info(wa_logs)').all().map((c) => c.name);
    if (cols.length > 0) {
      cachedLogCols = new Set(cols);
      return cachedLogCols;
    }
  } catch (_) {}
  return new Set([
    'bot_id',
    'message_id',
    'sender_jid',
    'sender_number',
    'sender_name',
    'incoming',
    'reply',
    'reply_source',
    'incoming_at',
    'created_at'
  ]);
}

function saveEntriesToSqlite(botId, entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { inserted: 0, duplicates: 0 };
  }
  if (typeof dbStore.importHistoryLogsBulk === 'function') {
    const res = dbStore.importHistoryLogsBulk(botId, entries);
    return {
      inserted: Number(res?.inserted || 0),
      duplicates: Number(res?.duplicates || 0)
    };
  }

  const _db = getSqliteDb();
  if (!_db) return { inserted: 0, duplicates: 0 };

  const cols = getWaLogsColumns(_db);
  const candidateCols = [
    'bot_id',
    'message_id',
    'sender_jid',
    'sender_number',
    'sender_name',
    'incoming',
    'reply',
    'reply_source',
    'log_type',
    'incoming_at',
    'created_at'
  ].filter((c) => cols.has(c));

  const placeholders = candidateCols.map(() => '?').join(', ');
  const insertStmt = _db.prepare(`INSERT INTO wa_logs (${candidateCols.join(', ')}) VALUES (${placeholders})`);

  const checkByMsgIdStmt = cols.has('message_id')
    ? _db.prepare(`SELECT 1 FROM wa_logs WHERE bot_id = ? AND message_id = ? LIMIT 1`)
    : null;

  const checkByContentStmt = _db.prepare(`
    SELECT 1 FROM wa_logs
    WHERE bot_id = ? AND sender_jid = ? AND COALESCE(incoming, '') = ? AND COALESCE(reply, '') = ?
      AND COALESCE(NULLIF(incoming_at, ''), created_at) = ?
    LIMIT 1
  `);

  let inserted = 0;
  let duplicates = 0;

  const runBulk = _db.transaction((rows) => {
    for (const item of rows) {
      const msgId = String(item.message_id || '').trim();
      if (msgId && checkByMsgIdStmt) {
        const exists = checkByMsgIdStmt.get(botId, msgId);
        if (exists) {
          duplicates += 1;
          continue;
        }
      } else {
        const tsVal = String(item.incoming_at || item.created_at || '');
        const exists = checkByContentStmt.get(
          botId,
          String(item.sender_jid || ''),
          String(item.incoming || ''),
          String(item.reply || ''),
          tsVal
        );
        if (exists) {
          duplicates += 1;
          continue;
        }
      }

      const rowObj = {
        bot_id: botId,
        message_id: msgId || null,
        sender_jid: String(item.sender_jid || ''),
        sender_number: String(item.sender_number || ''),
        sender_name: String(item.sender_name || ''),
        incoming: String(item.incoming || ''),
        reply: String(item.reply || ''),
        reply_source: String(item.reply_source || item.log_type || 'history_sync'),
        log_type: String(item.log_type || 'history_sync'),
        incoming_at: String(item.incoming_at || item.created_at || new Date().toISOString()),
        created_at: String(item.created_at || item.incoming_at || new Date().toISOString())
      };

      const values = candidateCols.map((c) => rowObj[c]);
      insertStmt.run(...values);
      inserted += 1;
    }
  });

  runBulk(entries);
  return { inserted, duplicates };
}

function normalizeSyncRange(rawRange) {
  const s = String(rawRange || '').trim().toLowerCase();
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    s === '7' ||
    s === '7d' ||
    s === '7_days' ||
    s === '7hari' ||
    s.includes('7 hari') ||
    s.includes('seminggu')
  ) {
    return {
      key: '7d',
      days: 7,
      label: '7 Hari yang Lalu',
      cutoffSec: nowSec - 7 * 86400,
      maxPagesPerChat: 6
    };
  }
  if (
    s === '30' ||
    s === '30d' ||
    s === '1m' ||
    s === '1_month' ||
    s === '1bulan' ||
    s === '30hari' ||
    s.includes('1 bulan') ||
    s.includes('sebulan') ||
    s.includes('30 hari')
  ) {
    return {
      key: '30d',
      days: 30,
      label: '1 Bulan Terakhir',
      cutoffSec: nowSec - 30 * 86400,
      maxPagesPerChat: 15
    };
  }
  return {
    key: 'all',
    days: 0,
    label: 'Semua Riwayat Chat',
    cutoffSec: 0,
    maxPagesPerChat: 30
  };
}

function getDefaultProgress(botId) {
  return {
    bot_id: botId,
    status: 'idle',
    range: 'all',
    rangeLabel: 'Semua Riwayat Chat',
    percent: 0,
    phase: 'Siap melakukan sinkronisasi chat',
    totalChats: 0,
    anchoredChats: 0,
    processedChats: 0,
    totalMessages: 0,
    processedMessages: 0,
    insertedMessages: 0,
    duplicateMessages: 0,
    skippedOldMessages: 0,
    startedAt: null,
    updatedAt: null,
    finishedAt: null,
    error: ''
  };
}

function getSyncProgress(botId = 'bot_utama') {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (!syncProgressMap.has(cleanId)) {
    syncProgressMap.set(cleanId, getDefaultProgress(cleanId));
  }
  const cur = syncProgressMap.get(cleanId);
  return {
    ...cur,
    syncing: cur.status === 'running',
    stage: cur.phase,
    syncedMessages: Number(cur.insertedMessages || 0),
    syncedMedia: 0
  };
}

function updateSyncProgress(botId, patch = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const prev = syncProgressMap.get(cleanId) || getDefaultProgress(cleanId);
  const next = {
    ...prev,
    ...patch,
    percent: Math.max(0, Math.min(100, Math.round(Number(patch.percent !== undefined ? patch.percent : prev.percent) || 0))),
    updatedAt: new Date().toISOString()
  };
  syncProgressMap.set(cleanId, next);
  return next;
}

function toUnixSec(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
  if (typeof ts === 'object') {
    if (typeof ts.toNumber === 'function') return toUnixSec(ts.toNumber());
    if (typeof ts.low === 'number') return toUnixSec(ts.low);
  }
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

function extractHistText(rawMessage) {
  const content = unwrapMessageContent(rawMessage) || {};
  const text = String(
    content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      content.documentMessage?.caption ||
      content.buttonsResponseMessage?.selectedDisplayText ||
      content.listResponseMessage?.title ||
      ''
  ).trim();
  if (text) return text;
  if (content.imageMessage) return '[Foto]';
  if (content.videoMessage) return '[Video]';
  if (content.documentMessage) return '[Dokumen: ' + (content.documentMessage.fileName || 'file') + ']';
  if (content.audioMessage) return '[Pesan Suara]';
  if (content.stickerMessage) return '[Stiker]';
  return '';
}

function isDirectChatJid(jid) {
  const s = String(jid || '').trim();
  if (!s || s === 'status@broadcast' || s.endsWith('@newsletter') || s.endsWith('@g.us') || s.endsWith('@broadcast')) {
    return false;
  }
  return s.endsWith('@s.whatsapp.net') || s.endsWith('@lid');
}

function scheduleSettleCompletion(botId, delayMs = 6000) {
  const st = activeSyncState.get(botId);
  if (!st) return;
  if (st.settleTimer) clearTimeout(st.settleTimer);
  st.settleTimer = setTimeout(() => {
    const cur = getSyncProgress(botId);
    if (cur.status === 'running') {
      let finalPhase = 'Sinkronisasi selesai (' + cur.rangeLabel + ') — ' + cur.insertedMessages + ' pesan baru tersimpan.';
      if (cur.insertedMessages === 0 && cur.anchoredChats === 0) {
        finalPhase = 'Selesai (0 pesan baru: belum ada anchor chat di DB; scan ulang QR jika ingin tarik chat lama dari HP).';
      } else if (cur.insertedMessages === 0) {
        finalPhase = 'Selesai (0 pesan baru: pastikan HP utama online atau semua chat pada rentang ini sudah tersinkron).';
      }
      updateSyncProgress(botId, {
        status: 'completed',
        percent: 100,
        phase: finalPhase,
        finishedAt: new Date().toISOString()
      });
    }
    activeSyncState.delete(botId);
  }, delayMs);
}

function convertRawMsgToLogEntry(botId, msg) {
  if (!msg || !msg.message || !msg.key) return null;
  const remoteJid = String(msg.key.remoteJid || '').trim();
  if (!isDirectChatJid(remoteJid)) return null;

  const text = extractHistText(msg.message);
  if (!text) return null;

  const isFromMe = Boolean(msg.key.fromMe);
  const msgId = String(msg.key.id || '').trim();
  const tsSec = toUnixSec(msg.messageTimestamp) || Math.floor(Date.now() / 1000);
  const tsIso = new Date(tsSec * 1000).toISOString();
  const rawUser = remoteJid.split('@')[0];
  let mappedLidPhone = '';
  if (remoteJid.endsWith('@lid')) {
    try {
      const _db = getSqliteDb();
      if (_db) {
        const row = _db.prepare('SELECT phone FROM lid_phone_mappings WHERE lid = ?').get(remoteJid);
        if (row?.phone) mappedLidPhone = String(row.phone).replace(/\D/g, '');
      }
    } catch (_) {}
    if (!mappedLidPhone && typeof lookupStoredPhoneForLid === 'function') {
      mappedLidPhone = String(lookupStoredPhoneForLid(botId, rawUser) || '').replace(/\D/g, '');
    }
  }
  const normalizedJid = mappedLidPhone ? `${mappedLidPhone}@s.whatsapp.net` : remoteJid;
  const phone = mappedLidPhone || normalizePhoneNumber(rawUser) || rawUser;
  const pushName = !isFromMe ? String(msg.pushName || '').trim() : '';

  return {
    tsSec,
    entry: {
      message_id: msgId || null,
      sender_jid: normalizedJid,
      sender_number: phone,
      sender_name: pushName || (phone ? '+' + phone : remoteJid),
      incoming: isFromMe ? '' : text,
      reply: isFromMe ? text : '',
      reply_source: isFromMe ? 'admin_history' : 'history_sync',
      log_type: isFromMe ? 'admin_history' : 'customer_msg',
      incoming_at: tsIso,
      created_at: tsIso
    }
  };
}

async function syncSingleHistoricalMessage(botId, sock, msg) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const parsed = convertRawMsgToLogEntry(cleanId, msg);
  if (!parsed) return false;

  const st = activeSyncState.get(cleanId);
  const curProg = getSyncProgress(cleanId);

  if (st && st.cutoffSec > 0 && parsed.tsSec > 0 && parsed.tsSec < st.cutoffSec) {
    updateSyncProgress(cleanId, {
      skippedOldMessages: (curProg.skippedOldMessages || 0) + 1
    });
    if (curProg.status === 'running') scheduleSettleCompletion(cleanId, 5000);
    return false;
  }

  const res = saveEntriesToSqlite(cleanId, [parsed.entry]);
  const inserted = res.inserted;

  if (curProg.status === 'running') {
    const nextProcessed = (curProg.processedMessages || 0) + 1;
    const nextInserted = (curProg.insertedMessages || 0) + inserted;
    const nextDup = (curProg.duplicateMessages || 0) + res.duplicates;
    const bumpedPercent = Math.min(96, Math.max(curProg.percent || 15, (curProg.percent || 15) + 1));
    updateSyncProgress(cleanId, {
      totalMessages: Math.max(curProg.totalMessages || 0, nextProcessed),
      processedMessages: nextProcessed,
      insertedMessages: nextInserted,
      duplicateMessages: nextDup,
      percent: bumpedPercent,
      phase: 'Menyimpan riwayat chat (' + nextInserted + ' baru, ' + nextDup + ' sudah ada)...'
    });
    scheduleSettleCompletion(cleanId, 5000);
  }

  return inserted > 0;
}

function handleMessagingHistorySetSync(botId, sock, payload = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const rawMsgs = Array.isArray(payload.messages) ? payload.messages : Array.isArray(payload) ? payload : [];
  if (rawMsgs.length === 0) return { inserted: 0, duplicates: 0 };

  const st = activeSyncState.get(cleanId);
  const cutoffSec = st ? Number(st.cutoffSec || 0) : 0;
  const validEntries = [];
  let skippedOld = 0;

  for (const m of rawMsgs) {
    const parsed = convertRawMsgToLogEntry(cleanId, m);
    if (!parsed) continue;
    if (cutoffSec > 0 && parsed.tsSec > 0 && parsed.tsSec < cutoffSec) {
      skippedOld += 1;
      continue;
    }
    validEntries.push(parsed.entry);
  }

  let inserted = 0;
  let duplicates = 0;
  if (validEntries.length > 0) {
    const res = saveEntriesToSqlite(cleanId, validEntries);
    inserted = res.inserted;
    duplicates = res.duplicates;
  }

  const curProg = getSyncProgress(cleanId);
  const nextProcessed = (curProg.processedMessages || 0) + validEntries.length;
  const nextInserted = (curProg.insertedMessages || 0) + inserted;
  const nextDup = (curProg.duplicateMessages || 0) + duplicates;
  const nextSkipped = (curProg.skippedOldMessages || 0) + skippedOld;
  const bumpedPercent = Math.min(96, Math.max(curProg.percent || 20, (curProg.percent || 20) + 6));

  updateSyncProgress(cleanId, {
    status: 'running',
    totalMessages: Math.max(curProg.totalMessages || 0, nextProcessed),
    processedMessages: nextProcessed,
    insertedMessages: nextInserted,
    duplicateMessages: nextDup,
    skippedOldMessages: nextSkipped,
    percent: bumpedPercent,
    phase: 'Menerima riwayat dari HP: ' + nextInserted + ' pesan baru tersimpan...'
  });
  scheduleSettleCompletion(cleanId, 6000);

  return { inserted, duplicates, skippedOld };
}

async function handleMessagingHistorySet(botId, sock, payload = {}) {
  return handleMessagingHistorySetSync(botId, sock, payload);
}

function collectChatAnchors(botId, sock) {
  const anchorMap = new Map();
  const _db = getSqliteDb();

  if (_db) {
    try {
      const rows = _db
        .prepare(`
          SELECT sender_jid, message_id, COALESCE(NULLIF(incoming_at, ''), created_at) AS ts, reply_source, incoming
          FROM wa_logs
          WHERE bot_id = ? AND message_id IS NOT NULL AND message_id != ''
          ORDER BY COALESCE(NULLIF(incoming_at, ''), created_at) ASC, id ASC
        `)
        .all(botId);

      for (const r of rows) {
        if (!isDirectChatJid(r.sender_jid)) continue;
        if (!anchorMap.has(r.sender_jid)) {
          const tsMs = Date.parse(r.ts || '') || Date.now();
          const isFromMe = !String(r.incoming || '').trim() || String(r.reply_source || '').includes('admin');
          anchorMap.set(r.sender_jid, {
            jid: r.sender_jid,
            oldestMsgId: r.message_id,
            oldestTsMs: tsMs,
            fromMe: isFromMe
          });
        }
      }
    } catch (_) {}

    try {
      const allLogJids = _db
        .prepare(`SELECT DISTINCT sender_jid FROM wa_logs WHERE bot_id = ? LIMIT 1000`)
        .all(botId);
      for (const r of allLogJids) {
        if (isDirectChatJid(r.sender_jid) && !anchorMap.has(r.sender_jid)) {
          anchorMap.set(r.sender_jid, { jid: r.sender_jid, oldestMsgId: '', oldestTsMs: Date.now(), fromMe: false });
        }
      }
    } catch (_) {}

    try {
      const contactRows = _db.prepare(`SELECT * FROM wa_contacts LIMIT 1000`).all();
      for (const c of contactRows) {
        if (c.bot_id && String(c.bot_id) !== String(botId)) continue;
        const rawJid = String(c.jid || c.sender_jid || '').trim();
        const num = normalizePhoneNumber(c.phone || c.number || rawJid.split('@')[0]);
        const jid = isDirectChatJid(rawJid) ? rawJid : (num ? num + '@s.whatsapp.net' : '');
        if (jid && !anchorMap.has(jid)) {
          anchorMap.set(jid, { jid, oldestMsgId: '', oldestTsMs: Date.now(), fromMe: false });
        }
      }
    } catch (_) {}
  }

  if (sock && sock.store && sock.store.chats) {
    try {
      const chatList = typeof sock.store.chats.all === 'function' ? sock.store.chats.all() : Array.from(sock.store.chats.values());
      for (const c of chatList) {
        const jid = String(c?.id || '').trim();
        if (isDirectChatJid(jid) && !anchorMap.has(jid)) {
          anchorMap.set(jid, { jid, oldestMsgId: '', oldestTsMs: Date.now(), fromMe: false });
        }
      }
    } catch (_) {}
  }

  return Array.from(anchorMap.values());
}

async function triggerActiveHistoryPull(botId, sock, options = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const activeSock = sock || sessions.get(cleanId)?.sock || null;
  const rangeInfo = normalizeSyncRange(options.range || options.days || 'all');

  const prevSt = activeSyncState.get(cleanId);
  if (prevSt && prevSt.settleTimer) clearTimeout(prevSt.settleTimer);

  activeSyncState.set(cleanId, {
    range: rangeInfo.key,
    cutoffSec: rangeInfo.cutoffSec,
    settleTimer: null
  });

  updateSyncProgress(cleanId, {
    status: 'running',
    range: rangeInfo.key,
    rangeLabel: rangeInfo.label,
    percent: 5,
    phase: 'Memindai daftar ruang chat (' + rangeInfo.label + ')...',
    totalChats: 0,
    anchoredChats: 0,
    processedChats: 0,
    totalMessages: 0,
    processedMessages: 0,
    insertedMessages: 0,
    duplicateMessages: 0,
    skippedOldMessages: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: ''
  });

  try {
    // Jalur khusus WWebJS (Port 3001) jika pullWwebjsHistory tersedia pada compat sock
    if (activeSock && typeof activeSock.pullWwebjsHistory === 'function') {
      updateSyncProgress(cleanId, {
        percent: 25,
        phase: 'Membaca riwayat chat langsung dari WhatsApp Web (' + rangeInfo.label + ')...'
      });
      const maxPerChat = rangeInfo.key === '7d' ? 60 : rangeInfo.key === '30d' ? 150 : 300;
      const wwebItems = await activeSock.pullWwebjsHistory({
        cutoffSec: rangeInfo.cutoffSec,
        maxPerChat
      });

      const validEntries = [];
      let skippedOld = 0;
      const chatSet = new Set();

      for (const item of Array.isArray(wwebItems) ? wwebItems : []) {
        const parsed = convertRawMsgToLogEntry(cleanId, item);
        if (!parsed) continue;
        chatSet.add(parsed.entry.sender_jid);
        if (rangeInfo.cutoffSec > 0 && parsed.tsSec > 0 && parsed.tsSec < rangeInfo.cutoffSec) {
          skippedOld += 1;
          continue;
        }
        validEntries.push(parsed.entry);
      }

      const res = validEntries.length > 0 ? saveEntriesToSqlite(cleanId, validEntries) : { inserted: 0, duplicates: 0 };
      activeSyncState.delete(cleanId);
      return updateSyncProgress(cleanId, {
        status: 'completed',
        percent: 100,
        totalChats: chatSet.size,
        anchoredChats: chatSet.size,
        processedChats: chatSet.size,
        totalMessages: validEntries.length,
        processedMessages: validEntries.length,
        insertedMessages: res.inserted,
        duplicateMessages: res.duplicates,
        skippedOldMessages: skippedOld,
        phase: 'Sinkronisasi WhatsApp Web selesai (' + rangeInfo.label + ') — ' + res.inserted + ' pesan baru tersimpan.',
        finishedAt: new Date().toISOString()
      });
    }

    const anchors = collectChatAnchors(cleanId, activeSock);
    const anchoredList = anchors.filter((a) => Boolean(a.oldestMsgId));
    const totalChats = anchors.length;

    updateSyncProgress(cleanId, {
      totalChats,
      anchoredChats: anchoredList.length,
      percent: 12,
      phase: anchoredList.length > 0
        ? 'Menarik riwayat dari ' + anchoredList.length + ' chat aktif (total ' + totalChats + ' kontak)...'
        : 'Meminta sinkronisasi riwayat dari HP utama...'
    });

    if (activeSock && typeof activeSock.fetchMessageHistory === 'function' && anchoredList.length > 0) {
      for (let i = 0; i < anchoredList.length; i++) {
        const item = anchoredList[i];
        const ratio = (i + 1) / anchoredList.length;
        const pct = Math.min(85, Math.round(12 + ratio * 73));

        updateSyncProgress(cleanId, {
          processedChats: i + 1,
          percent: pct,
          phase: 'Menarik chat ' + (i + 1) + '/' + anchoredList.length + ' (' + rangeInfo.label + ')...'
        });

        let cursorId = item.oldestMsgId;
        let cursorTsMs = item.oldestTsMs || Date.now();
        let cursorFromMe = Boolean(item.fromMe);

        for (let page = 0; page < rangeInfo.maxPagesPerChat; page++) {
          const cursorSec = Math.floor(cursorTsMs / 1000);
          if (rangeInfo.cutoffSec > 0 && cursorSec < rangeInfo.cutoffSec) {
            break;
          }
          try {
            await activeSock.fetchMessageHistory(
              50,
              { remoteJid: item.jid, id: cursorId, fromMe: cursorFromMe },
              cursorTsMs
            );
          } catch (_) {
            break;
          }

          await new Promise((r) => setTimeout(r, 700));

          const _db = getSqliteDb();
          if (!_db) break;
          try {
            const older = _db
              .prepare(`
                SELECT message_id, COALESCE(NULLIF(incoming_at, ''), created_at) AS ts, reply_source, incoming
                FROM wa_logs
                WHERE bot_id = ? AND sender_jid = ? AND message_id IS NOT NULL AND message_id != ''
                ORDER BY COALESCE(NULLIF(incoming_at, ''), created_at) ASC, id ASC
                LIMIT 1
              `)
              .get(cleanId, item.jid);
            if (!older || older.message_id === cursorId) break;
            cursorId = older.message_id;
            cursorTsMs = Date.parse(older.ts || '') || cursorTsMs;
            cursorFromMe = !String(older.incoming || '').trim() || String(older.reply_source || '').includes('admin');
          } catch (_) {
            break;
          }
        }
      }
    }

    updateSyncProgress(cleanId, {
      percent: 90,
      phase: 'Menunggu sisa paket riwayat dari HP utama...'
    });
    scheduleSettleCompletion(cleanId, 6000);
    return getSyncProgress(cleanId);
  } catch (err) {
    activeSyncState.delete(cleanId);
    return updateSyncProgress(cleanId, {
      status: 'error',
      phase: 'Gagal sinkronisasi: ' + err.message,
      error: err.message
    });
  }
}

async function triggerAutoReconnectHistorySync(botId, sock, options = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (!cleanId) return null;

  const cur = getSyncProgress(cleanId);
  if (cur.status === 'running') {
    return cur;
  }

  const now = Date.now();
  const lastAt = Number(autoSyncCooldownMap.get(cleanId) || 0);
  if (!options.force && now - lastAt < 45000) {
    return cur;
  }
  autoSyncCooldownMap.set(cleanId, now);

  const range = options.range || '7d';
  const sourceLabel = options.source ? ` (${options.source})` : '';
  console.log(`[HistorySync][${cleanId}] 🔄 Memulai sinkronisasi otomatis pasca-koneksi${sourceLabel} [rentang: ${range}]...`);
  return triggerActiveHistoryPull(cleanId, sock, { range, auto: true });
}

module.exports = {
  normalizeSyncRange,
  getSyncProgress,
  triggerActiveHistoryPull,
  triggerAutoReconnectHistorySync,
  syncSingleHistoricalMessage,
  handleMessagingHistorySetSync,
  handleMessagingHistorySet,
  syncMessagingHistorySet: handleMessagingHistorySet,
  handleHistorySync: handleMessagingHistorySet
};
