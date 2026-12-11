// [APIHELPERS-RECEIPT-PATCH]
const { recordOutgoingMessageIdInDb: _recordDashReceiptId } = require('../services/baileysReceiptTracker');
const fs = require('fs');
const path = require('path');

const dbStore = require('../../database');
const {
  API_SECRET,
  AUTH_BASE_DIR,
  sessions,
  getHistorySyncStatus
} = require('../state');

function normalizeEngineName(rawEngine) {
  const clean = String(rawEngine || '').toLowerCase().trim();
  if (clean === 'wwebjs' || clean === '3001') return 'wwebjs';
  if (clean === 'baileys' || clean === '3000') return 'baileys';
  return '';
}

function resolveRequestedWaEngine(req) {
  if (!req) return '';
  return (
    normalizeEngineName(req.body?.engine) ||
    normalizeEngineName(req.body?.wa_engine) ||
    normalizeEngineName(req.query?.engine) ||
    normalizeEngineName(req.query?.wa_engine) ||
    normalizeEngineName(req.headers?.['x-wa-engine']) ||
    ''
  );
}

function getAccountWaEngine(botId = '', req = null) {
  const cleanId = String(botId || '').trim();
  if (cleanId) {
    const rt = sessions.get(cleanId);
    if (rt?.engine === 'wwebjs' || rt?.engine === 'baileys') return rt.engine;
    if (rt?.client) return 'wwebjs';
    if (rt?.sock && !rt?.client) return 'baileys';

    try {
      const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
      if (rawDb) {
        const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
        if (cols.includes('wa_engine')) {
          const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
          const row = rawDb.prepare(`SELECT wa_engine FROM wa_bot_config WHERE ${pkCol} = ?`).get(cleanId);
          const savedEngine = normalizeEngineName(row?.wa_engine);
          if (savedEngine) {
            return savedEngine;
          }
        }
      }
    } catch (_) {}
  }

  const fromReq = resolveRequestedWaEngine(req);
  if (fromReq) return fromReq;

  return normalizeEngineName(process.env.WA_ENGINE) || 'wwebjs';
}

async function purgeOppositeEngineSession(botId, activeEngine, options = {}) {
  const cleanId = String(botId || '').trim();
  const targetEngine = normalizeEngineName(activeEngine);
  if (!cleanId || !targetEngine) return;

  const baileysBaseDir = AUTH_BASE_DIR || path.resolve(process.cwd(), 'auth_info_baileys');
  const wwebjsBaseDir = path.resolve(process.cwd(), '.wwebjs_auth');
  const currentPort = String(process.env.PORT || '3000').trim();
  const notifyOtherPort = options.notifyOtherPort !== false;

  if (targetEngine === 'wwebjs') {
    const rt = sessions.get(cleanId);
    if (rt && rt.sock && !rt.client) {
      try {
        if (rt.reconnectTimer) clearTimeout(rt.reconnectTimer);
        rt.token = null;
        rt.sock.ev?.removeAllListeners?.();
        rt.sock.end?.(undefined);
      } catch (_) {}
      sessions.delete(cleanId);
    }

    const baileysDir = path.join(baileysBaseDir, cleanId);
    if (fs.existsSync(baileysDir)) {
      try {
        fs.rmSync(baileysDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        console.log(`[${cleanId}] 🧹 Sesi Port 3000 (Baileys) otomatis dihapus karena akun menggunakan Port 3001 (WWebJS).`);
      } catch (err) {
        console.warn(`[${cleanId}] ⚠️ Gagal menghapus folder sesi Baileys:`, err.message);
      }
    }

    if (notifyOtherPort && currentPort !== '3000' && typeof fetch === 'function') {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3000);
        await fetch('http://127.0.0.1:3000/api/internal/purge-session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(API_SECRET ? { 'x-api-secret': API_SECRET } : {})
          },
          body: JSON.stringify({ botId: cleanId, activeEngine: 'wwebjs' }),
          signal: ctrl.signal
        }).catch(() => {});
        clearTimeout(timer);
      } catch (_) {}
    }
  } else if (targetEngine === 'baileys') {
    const rt = sessions.get(cleanId);
    if (rt && rt.client) {
      try {
        if (rt._pollTimer) clearInterval(rt._pollTimer);
        await rt.client.destroy();
      } catch (_) {}
      sessions.delete(cleanId);
    }

    const wwebjsDir = path.join(wwebjsBaseDir, `session-${cleanId}`);
    if (fs.existsSync(wwebjsDir)) {
      try {
        fs.rmSync(wwebjsDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        console.log(`[${cleanId}] 🧹 Sesi Port 3001 (WWebJS) otomatis dihapus karena akun menggunakan Port 3000 (Baileys).`);
      } catch (err) {
        console.warn(`[${cleanId}] ⚠️ Gagal menghapus folder sesi WWebJS:`, err.message);
      }
    }

    if (notifyOtherPort && currentPort !== '3001' && typeof fetch === 'function') {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3000);
        await fetch('http://127.0.0.1:3001/api/internal/purge-session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(API_SECRET ? { 'x-api-secret': API_SECRET } : {})
          },
          body: JSON.stringify({ botId: cleanId, activeEngine: 'baileys' }),
          signal: ctrl.signal
        }).catch(() => {});
        clearTimeout(timer);
      } catch (_) {}
    }
  }
}

function setAccountWaEngine(botId, engine) {
  const cleanId = String(botId || '').trim();
  const cleanEngine = normalizeEngineName(engine);
  if (!cleanId || !cleanEngine) return;

  const rt = sessions.get(cleanId);
  if (rt) {
    rt.engine = cleanEngine;
  }

  try {
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (rawDb) {
      const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
      if (!cols.includes('wa_engine')) {
        rawDb.exec("ALTER TABLE wa_bot_config ADD COLUMN wa_engine TEXT DEFAULT 'wwebjs'");
      }
      const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
      const exists = rawDb.prepare(`SELECT 1 FROM wa_bot_config WHERE ${pkCol} = ?`).get(cleanId);
      if (exists) {
        rawDb.prepare(`UPDATE wa_bot_config SET wa_engine = ? WHERE ${pkCol} = ?`).run(cleanEngine, cleanId);
      } else {
        rawDb.prepare(`INSERT INTO wa_bot_config (${pkCol}, wa_engine) VALUES (?, ?)`).run(cleanId, cleanEngine);
      }
    }
  } catch (_) {}

  purgeOppositeEngineSession(cleanId, cleanEngine).catch(() => {});
}

function isMasterModeRequest(req) {
  if (!req) return false;
  const masterHeader = String(req.headers?.['x-master-mode'] || '').trim().toLowerCase();
  if (masterHeader === '1' || masterHeader === 'true') return true;
  if (masterHeader === '0' || masterHeader === 'false') return false;

  if (req.body?.master_mode === true || String(req.query?.master || '').trim() === '1') return true;
  if (req.body?.master_mode === false || String(req.query?.master || '').trim() === '0') return false;

  const originBlob = `${req.headers?.origin || ''} ${req.headers?.referer || ''}`.toLowerCase();
  return originBlob.includes('autoreplywa.vercel.app');
}

function getActiveWaService(botId = '', req = null) {
  const engine = getAccountWaEngine(botId, req);
  return engine === 'wwebjs'
    ? require('../services/wwebjsService')
    : require('../services/baileysService');
}

function requireApiAuth(req, res, next) {
  if (!API_SECRET) return next();
  const token =
    String(req.headers['x-api-secret'] || req.headers['x-api-key'] || '').trim() ||
    String(req.headers.authorization || '')
      .replace(/^Bearer\s+/i, '')
      .trim() ||
    String(req.query.secret || '').trim();

  if (token !== API_SECRET) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: API Secret tidak valid.' });
  }
  return next();
}

function getTargetBotId(req) {
  return String(
    req.params?.botId ||
      req.body?.bot_id ||
      req.body?.botId ||
      req.query?.bot_id ||
      req.query?.botId ||
      req.query?.accountId ||
      dbStore.DEFAULT_BOT_ID ||
      'bot_utama'
  ).trim();
}

function buildAdminQueueList(botId) {
  const queueMap = new Map();
  const normDigits = (v) =>
    String(v || '')
      .replace(/@.*$/, '')
      .replace(/\D/g, '');
  const isLidJid = (v) => String(v || '').trim().toLowerCase().endsWith('@lid');
  const isLikelyRealPhone = (digits) => {
    const d = normDigits(digits);
    return d.length >= 8 && d.length <= 14;
  };

  const profileByKey = new Map();
  const registerProfile = (key, data) => {
    const k = String(key || '').trim();
    if (!k) return;
    const prev = profileByKey.get(k) || {};
    profileByKey.set(k, {
      phone: prev.phone || data.phone || '',
      name: prev.name || data.name || '',
      last_message: prev.last_message || data.last_message || '',
      updated_at: prev.updated_at || data.updated_at || '',
      real_jid: prev.real_jid || data.real_jid || ''
    });
  };

  const recentLogs =
    typeof dbStore.getRecentLogs === 'function' ? dbStore.getRecentLogs(botId, 600) || [] : [];

  for (const row of recentLogs) {
    if (!row) continue;
    const sJid = String(row.sender_jid || '').trim();
    if (!sJid || sJid.endsWith('@g.us') || sJid === 'status@broadcast') continue;

    const jidDigits = normDigits(sJid);
    const rawSenderNum = normDigits(row.sender_number || '');
    const realPhone = isLikelyRealPhone(rawSenderNum)
      ? rawSenderNum
      : !isLidJid(sJid) && isLikelyRealPhone(jidDigits)
        ? jidDigits
        : '';

    const rawName = String(row.sender_name || '').trim();
    const cleanName =
      rawName && normDigits(rawName) !== jidDigits && normDigits(rawName) !== realPhone ? rawName : '';
    const lastMsg = String(row.incoming || '').trim();
    const updatedAt = row.created_at || row.incoming_at || '';
    const realJid = realPhone ? `${realPhone}@s.whatsapp.net` : !isLidJid(sJid) ? sJid : '';

    const info = { phone: realPhone, name: cleanName, last_message: lastMsg, updated_at: updatedAt, real_jid: realJid };
    registerProfile(sJid, info);
    if (jidDigits) registerProfile(jidDigits, info);
    if (realPhone) registerProfile(realPhone, info);
  }

  const contactRows =
    typeof dbStore.listContacts === 'function'
      ? dbStore.listContacts(botId)
      : typeof dbStore.getContacts === 'function'
        ? dbStore.getContacts(botId)
        : [];
  for (const c of Array.isArray(contactRows) ? contactRows : []) {
    if (!c) continue;
    const cJid = String(c.jid || c.id || '').trim();
    const cPhone = normDigits(c.phone || c.number || (!isLidJid(cJid) ? cJid : ''));
    const cName = String(c.name || c.notify || c.pushName || '').trim();
    const info = {
      phone: isLikelyRealPhone(cPhone) ? cPhone : '',
      name: cName && normDigits(cName) !== cPhone ? cName : '',
      last_message: '',
      updated_at: '',
      real_jid: isLikelyRealPhone(cPhone) ? `${cPhone}@s.whatsapp.net` : ''
    };
    if (cJid) registerProfile(cJid, info);
    if (normDigits(cJid)) registerProfile(normDigits(cJid), info);
    if (cPhone) registerProfile(cPhone, info);
  }

  const primaryRows =
    typeof dbStore.getAdminQueue === 'function'
      ? dbStore.getAdminQueue(botId)
      : typeof dbStore.listAdminQueue === 'function'
        ? dbStore.listAdminQueue(botId)
        : [];

  for (const item of Array.isArray(primaryRows) ? primaryRows : []) {
    if (!item) continue;
    const rawJid = String(item.jid || '').trim();
    const jidDigits = normDigits(rawJid);
    const rawItemPhone = normDigits(item.phone || '');
    const prof = profileByKey.get(rawJid) || profileByKey.get(jidDigits) || profileByKey.get(rawItemPhone) || {};

    const resolvedPhone = isLikelyRealPhone(rawItemPhone)
      ? rawItemPhone
      : prof.phone
        ? prof.phone
        : !isLidJid(rawJid) && isLikelyRealPhone(jidDigits)
          ? jidDigits
          : '';

    const rawItemName = String(item.name || '').trim();
    const isNameJustNumber =
      !rawItemName || normDigits(rawItemName) === jidDigits || normDigits(rawItemName) === resolvedPhone;
    const resolvedName = !isNameJustNumber
      ? rawItemName
      : prof.name || (resolvedPhone ? resolvedPhone : `Pelanggan (${jidDigits || rawJid})`);

    const displayNumber = resolvedPhone
      ? resolvedPhone
      : isLidJid(rawJid)
        ? `ID LID: ${jidDigits}`
        : rawJid;

    const resolvedMsg = String(item.message_text || item.last_message || '').trim() || prof.last_message || '';
    const key = resolvedPhone || jidDigits || rawJid;
    if (!key) continue;

    queueMap.set(key, {
      ...item,
      jid: rawJid || prof.real_jid || (resolvedPhone ? `${resolvedPhone}@s.whatsapp.net` : ''),
      phone: resolvedPhone,
      display_number: displayNumber,
      name: resolvedName,
      needs_reply: item.needs_reply !== undefined ? Boolean(item.needs_reply) : true,
      unread_count: Number(item.unread_count || 1),
      message_text: resolvedMsg,
      updated_at: item.updated_at || prof.updated_at || new Date().toISOString(),
      paused_until: Number(item.paused_until || 0)
    });
  }

  const latestBySender = new Map();
  for (const row of recentLogs) {
    if (!row) continue;
    const sJid = String(row.sender_jid || '').trim();
    if (!sJid || sJid.endsWith('@g.us') || sJid === 'status@broadcast') continue;
    const jidDigits = normDigits(sJid);
    const prof = profileByKey.get(sJid) || profileByKey.get(jidDigits) || {};
    const key = prof.phone || jidDigits || sJid;
    if (!latestBySender.has(key)) {
      latestBySender.set(key, row);
    }
  }

  for (const [key, row] of latestBySender.entries()) {
    if (queueMap.has(key)) continue;
    const hasReply = Boolean(String(row.reply || '').trim());
    const isHandedOver = Number(row.handed_over || 0) === 1;
    if (isHandedOver && !hasReply) {
      const sJid = String(row.sender_jid || '').trim();
      const jidDigits = normDigits(sJid);
      const prof = profileByKey.get(sJid) || profileByKey.get(jidDigits) || {};
      const resolvedPhone = prof.phone || (!isLidJid(sJid) && isLikelyRealPhone(jidDigits) ? jidDigits : '');
      const resolvedName = prof.name || String(row.sender_name || '').trim() || resolvedPhone || `Pelanggan (${jidDigits})`;

      queueMap.set(key, {
        jid: sJid,
        phone: resolvedPhone,
        display_number: resolvedPhone || `ID LID: ${jidDigits}`,
        name: resolvedName,
        needs_reply: true,
        unread_count: 1,
        message_text: String(row.incoming || '').trim(),
        updated_at: row.created_at || row.incoming_at || new Date().toISOString(),
        paused_until: Date.now() + 365 * 24 * 60 * 60 * 1000
      });
    }
  }

  return Array.from(queueMap.values());
}

function buildFormattedAccountsList() {
  return dbStore.listAccounts().map((acc) => {
    const rt = sessions.get(acc.id);
    const sync = getHistorySyncStatus(acc.id);
    const currentStatus = rt?.status || acc.status || 'disconnected';
    const dbQr = currentStatus === 'qr' && acc.qr_code ? acc.qr_code : null;
    const currentQr = rt?.qr || dbQr || null;
    const queue = buildAdminQueueList(acc.id);
    const waitingCount = queue.filter((q) => q.needs_reply).length;

    return {
      ...acc,
      wa_engine: getAccountWaEngine(acc.id),
      status: currentStatus,
      live_status: currentStatus,
      qr_code: currentQr,
      qr: currentQr,
      phone: rt?.phone || acc.phone || null,
      last_error: rt?.lastError || acc.last_error || '',
      waiting_count: waitingCount,
      history_sync: sync
    };
  });
}

function enrichLogsWithDeliveryStatus(botId, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  try {
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (!rawDb) return rows;

    const cols = rawDb.prepare('PRAGMA table_info(wa_logs)').all().map((c) => c.name);
    const extraCols = [
      'reply_message_id',
      'message_id',
      'quoted_message_id',
      'quoted_sender',
      'quoted_text',
      'is_revoked',
      'revoked_at',
      'is_forwarded'
    ].filter((c) => cols.includes(c));

    const selectFields = ['id', 'wa_message_id', 'delivery_status', ...extraCols].join(', ');
    const statusRows = rawDb
      .prepare(`SELECT ${selectFields} FROM wa_logs WHERE bot_id = ? ORDER BY id DESC LIMIT 1500`)
      .all(botId);

    const byId = new Map();
    const byMsgId = new Map();
    for (const s of statusRows) {
      if (s.id) byId.set(Number(s.id), s);
      if (s.wa_message_id) byMsgId.set(String(s.wa_message_id), s);
      if (s.reply_message_id) byMsgId.set(String(s.reply_message_id), s);
      if (s.message_id) byMsgId.set(String(s.message_id), s);
    }

    return rows.map((r) => {
      if (!r) return r;
      const lookupMsgId = String(r.wa_message_id || r.reply_message_id || r.message_id || '').trim();
      const hit = (r.id && byId.get(Number(r.id))) || (lookupMsgId && byMsgId.get(lookupMsgId));
      if (!hit) return r;
      return {
        ...r,
        wa_message_id: r.wa_message_id || hit.wa_message_id || hit.reply_message_id || '',
        reply_message_id: r.reply_message_id || hit.reply_message_id || '',
        delivery_status: hit.delivery_status || r.delivery_status || 'sent',
        quoted_message_id: r.quoted_message_id || hit.quoted_message_id || '',
        quoted_sender: r.quoted_sender || hit.quoted_sender || '',
        quoted_text: r.quoted_text || hit.quoted_text || '',
        is_revoked: Number(hit.is_revoked ?? r.is_revoked ?? 0),
        revoked_at: hit.revoked_at || r.revoked_at || '',
        is_forwarded: Number(hit.is_forwarded ?? r.is_forwarded ?? 0)
      };
    });
  } catch (_) {
    return rows;
  }
}

function enrichLogsWithContactNames(botId, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  try {
    const contactRows =
      typeof dbStore.listContacts === 'function'
        ? dbStore.listContacts(botId)
        : typeof dbStore.getContacts === 'function'
          ? dbStore.getContacts(botId)
          : [];
    if (!Array.isArray(contactRows) || contactRows.length === 0) return rows;

    const nameByPhone = new Map();
    for (const c of contactRows) {
      if (!c) continue;
      const p = String(c.phone || '').replace(/\D/g, '');
      const n = String(c.name || '').trim();
      if (p && n && !n.startsWith('+') && n !== p) {
        nameByPhone.set(p, n);
      }
    }
    if (nameByPhone.size === 0) return rows;

    return rows.map((r) => {
      if (!r) return r;
      const num = String(r.sender_number || r.sender_jid || '').replace(/@.*$/, '').replace(/\D/g, '');
      const curName = String(r.sender_name || '').trim();
      const isGeneric = !curName || curName.startsWith('+') || curName.replace(/\D/g, '') === num;
      const savedName = num ? nameByPhone.get(num) : '';
      if (savedName && isGeneric) {
        return { ...r, sender_name: savedName };
      }
      return r;
    });
  } catch (_) {
    return rows;
  }
}

function buildRecentLogsList(botId, { sinceMs = 0, maxThreads = 50, perThreadLimit = 15 } = {}) {
  if (typeof dbStore.getRecentLogs === 'function') {
    const rows = enrichLogsWithContactNames(botId, dbStore.getRecentLogs(botId, maxThreads * perThreadLimit) || []);
    if (sinceMs > 0) {
      return rows.filter((r) => {
        const tsMs = Date.parse(r.created_at || r.incoming_at || '') || 0;
        return tsMs === 0 || tsMs >= sinceMs;
      });
    }
    return rows;
  }
  if (typeof dbStore.listRecentLogs === 'function') {
    return dbStore.listRecentLogs(botId, { sinceMs, limit: maxThreads * perThreadLimit });
  }
  if (
    typeof dbStore.listConversations !== 'function' ||
    typeof dbStore.getConversationMessages !== 'function'
  ) {
    return [];
  }

  const conversations = dbStore
    .listConversations(botId)
    .filter((c) => c.jid && !String(c.jid).endsWith('@g.us') && !String(c.jid).includes('broadcast'))
    .slice(0, maxThreads);

  const logs = [];
  for (const conv of conversations) {
    const senderNumber = String(conv.phone || conv.jid || '')
      .replace(/@.*$/, '')
      .replace(/\D/g, '');
    const senderName = conv.push_name || conv.name || senderNumber || conv.jid;
    const msgs = dbStore.getConversationMessages(botId, conv.jid, perThreadLimit) || [];

    for (const m of msgs) {
      const rawTs = m.created_at || m.timestamp || new Date().toISOString();
      const tsMs = Date.parse(rawTs) || 0;
      if (sinceMs > 0 && tsMs > 0 && tsMs < sinceMs) continue;

      const role = String(m.sender_role || m.role || '').toLowerCase();
      const isFromMe = Boolean(
        m.from_me || m.is_from_me || m.direction === 'out' || role === 'bot' || role === 'ai' || role === 'admin'
      );
      const isBot = Boolean(m.is_bot || role === 'bot' || role === 'ai');
      const text = String(m.text || m.body || m.message || '');

      logs.push({
        id: m.id,
        sender_number: senderNumber || conv.jid,
        sender_name: senderName,
        incoming: isFromMe ? '' : text,
        reply: isFromMe ? text : '',
        log_type: !isFromMe ? 'customer_msg' : isBot ? 'bot_reply' : 'admin_direct',
        handed_over: Boolean(m.handed_over || conv.human_takeover),
        created_at: rawTs,
        incoming_at: isFromMe ? null : rawTs,
        replied_at: isFromMe ? rawTs : null,
        media_url: m.media_url || null,
        media_filename: m.media_filename || null,
        media_mimetype: m.media_mimetype || null,
        media_type: m.media_type || null
      });
    }
  }

  return logs.sort((a, b) => (Date.parse(b.created_at || 0) || 0) - (Date.parse(a.created_at || 0) || 0));
}

function buildContactsList(botId) {
  const contactMap = new Map();

  const normalizeDigits = (rawVal) => {
    let digits = String(rawVal || '')
      .replace(/@.*$/, '')
      .replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) {
      digits = `62${digits.slice(1)}`;
    }
    return digits;
  };

  const upsertContact = (rawPhone, rawJid, rawName, source = 'chat_history', lastBroadcastAt = null) => {
    const jidStr = String(rawJid || '').trim();
    if (
      jidStr.endsWith('@g.us') ||
      jidStr === 'status@broadcast' ||
      jidStr.endsWith('@newsletter')
    ) {
      return;
    }

    const phone = normalizeDigits(rawPhone || jidStr);
    if (!phone || phone.length < 8) return;

    const cleanName = String(rawName || '').trim();
    const isGeneric = !cleanName || cleanName.startsWith('+') || cleanName === phone;
    const existing = contactMap.get(phone);

    if (!existing) {
      contactMap.set(phone, {
        phone,
        jid: jidStr.endsWith('@s.whatsapp.net') ? jidStr : `${phone}@s.whatsapp.net`,
        name: cleanName || `+${phone}`,
        source,
        last_broadcast_at: lastBroadcastAt || null
      });
      return;
    }

    const isDeviceSource = source === 'device_contact' || source === 'contacts';
    if (!isGeneric && (existing.name.startsWith('+') || existing.name === phone || (isDeviceSource && existing.source !== 'device_contact'))) {
      existing.name = cleanName;
    }
    if (isDeviceSource && existing.source !== 'device_contact') {
      existing.source = source;
    }
    if (lastBroadcastAt && !existing.last_broadcast_at) {
      existing.last_broadcast_at = lastBroadcastAt;
    }
  };

  const savedContacts =
    typeof dbStore.listContacts === 'function'
      ? dbStore.listContacts(botId)
      : typeof dbStore.getContacts === 'function'
        ? dbStore.getContacts(botId)
        : [];
  for (const c of Array.isArray(savedContacts) ? savedContacts : []) {
    upsertContact(
      c.phone || c.number,
      c.jid || c.wa_jid,
      c.name || c.push_name || c.notify,
      c.source || 'device_contact',
      c.last_broadcast_at || null
    );
  }

  if (typeof dbStore.getRecentLogs === 'function') {
    for (const row of dbStore.getRecentLogs(botId, 2000) || []) {
      upsertContact(row.sender_number, row.sender_jid, row.sender_name, 'chat_history');
    }
  }

  for (const q of buildAdminQueueList(botId)) {
    upsertContact(q.phone, q.jid, q.name, 'admin_queue');
  }
  if (typeof dbStore.listConversations === 'function') {
    for (const conv of dbStore.listConversations(botId) || []) {
      upsertContact(conv.phone, conv.jid, conv.push_name || conv.name, 'chat_history');
    }
  }

  return Array.from(contactMap.values()).sort((a, b) => {
    const aNamed = !a.name.startsWith('+');
    const bNamed = !b.name.startsWith('+');
    if (aNamed !== bNamed) return aNamed ? -1 : 1;
    return a.name.localeCompare(b.name, 'id-ID', { sensitivity: 'base' });
  });
}

function normalizeRuleForUi(rule) {
  if (!rule) return rule;
  return {
    ...rule,
    reply: rule.reply ?? rule.reply_text ?? '',
    followup_reply: rule.followup_reply ?? ''
  };
}

function saveDashboardAdminReplyLog(botId, targetRecipient, replyText, extra = {}) {
  const cleanText = String(replyText || '').trim();
  if (!cleanText) return null;

  const normDigits = (v) => String(v || '').replace(/@.*$/, '').replace(/\D/g, '');
  const rawTarget = String(targetRecipient || '').trim();
  const targetDigits = normDigits(rawTarget);

  let resolvedJid = rawTarget.includes('@')
    ? rawTarget
    : targetDigits
      ? `${targetDigits}@s.whatsapp.net`
      : '';
  let resolvedPhone = !rawTarget.toLowerCase().endsWith('@lid') ? targetDigits : '';
  let resolvedName = String(extra.sender_name || extra.name || '').trim();

  if (typeof dbStore.getRecentLogs === 'function') {
    const recent = dbStore.getRecentLogs(botId, 600) || [];
    const matched = recent.find((r) => {
      if (!r) return false;
      const rJid = String(r.sender_jid || '').trim();
      const rNum = normDigits(r.sender_number || '');
      return (
        (rawTarget && rJid === rawTarget) ||
        (targetDigits && (normDigits(rJid) === targetDigits || rNum === targetDigits))
      );
    });
    if (matched) {
      if (matched.sender_jid) resolvedJid = String(matched.sender_jid).trim();
      if (matched.sender_number) resolvedPhone = normDigits(matched.sender_number);
      if (!resolvedName && matched.sender_name) resolvedName = String(matched.sender_name).trim();
    }
  }

  if (!resolvedPhone && resolvedJid && !resolvedJid.toLowerCase().endsWith('@lid')) {
    resolvedPhone = normDigits(resolvedJid);
  }
  if (!resolvedName) {
    resolvedName = resolvedPhone || targetDigits || resolvedJid;
  }

  const nowIso = new Date().toISOString();
  const waMsgId = String(extra.wa_message_id || '').trim();
  const logEntry = {
    id: Date.now(),
    bot_id: botId,
    sender_jid: resolvedJid,
    sender_number: resolvedPhone,
    sender_name: resolvedName,
    incoming: '',
    reply: cleanText,
    provider: 'admin',
    model: 'dashboard',
    log_type: String(extra.log_type || 'admin_reply').trim(),
    handed_over: 0,
    media_url: String(extra.media_url || '').trim(),
    media_type: String(extra.media_type || '').trim(),
    media_filename: String(extra.media_filename || '').trim(),
    wa_message_id: waMsgId,
    reply_message_id: waMsgId,
    delivery_status: String(extra.delivery_status || 'sent').trim(),
    quoted_message_id: String(extra.quoted_message_id || '').trim(),
    quoted_sender: String(extra.quoted_sender || '').trim(),
    quoted_text: String(extra.quoted_text || '').trim(),
    is_forwarded: extra.is_forwarded ? 1 : 0,
    is_revoked: 0,
    incoming_at: nowIso,
    created_at: nowIso
  };

  try {
    const activeDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    let tempDb = null;
    let db = activeDb;

    if (!db) {
      const Database = require('better-sqlite3');
      const candidateDbs = [
        path.join(process.cwd(), 'muflih_wa.db'),
        path.join(process.cwd(), 'data', 'muflih_wa.db'),
        path.join(process.cwd(), 'data', 'wa_bot.db'),
        path.join(process.cwd(), 'data', 'database.sqlite'),
        path.join(process.cwd(), 'wa_bot.db')
      ];
      let dbFile = candidateDbs.find((p) => fs.existsSync(p));
      if (!dbFile && fs.existsSync(path.join(process.cwd(), 'data'))) {
        const found = fs.readdirSync(path.join(process.cwd(), 'data')).find((f) => /\.(db|sqlite|sqlite3)$/i.test(f));
        if (found) dbFile = path.join(process.cwd(), 'data', found);
      }
      if (dbFile) {
        tempDb = new Database(dbFile);
        db = tempDb;
      }
    }

    if (db) {
      try {
        const cols = db.prepare('PRAGMA table_info(wa_logs)').all().map((c) => c.name);
        if (cols.length > 0) {
          const recentDup = waMsgId
            ? db.prepare('SELECT id FROM wa_logs WHERE bot_id = ? AND wa_message_id = ? ORDER BY id DESC LIMIT 1').get(botId, waMsgId)
            : null;

          if (recentDup && recentDup.id) {
            const setClauses = [];
            const params = [];
            if (cols.includes('provider')) setClauses.push("provider = 'admin'");
            if (cols.includes('model')) setClauses.push("model = 'dashboard'");
            if (cols.includes('log_type')) {
              setClauses.push('log_type = ?');
              params.push(logEntry.log_type);
            }
            if (cols.includes('sender_number') && resolvedPhone) {
              setClauses.push('sender_number = ?');
              params.push(resolvedPhone);
            }
            if (cols.includes('wa_message_id') && logEntry.wa_message_id) {
              setClauses.push('wa_message_id = ?');
              params.push(logEntry.wa_message_id);
            }
            if (cols.includes('reply_message_id') && logEntry.reply_message_id) {
              setClauses.push('reply_message_id = ?');
              params.push(logEntry.reply_message_id);
            }
            if (cols.includes('quoted_message_id') && logEntry.quoted_message_id) {
              setClauses.push('quoted_message_id = ?');
              params.push(logEntry.quoted_message_id);
            }
            if (cols.includes('quoted_sender') && logEntry.quoted_sender) {
              setClauses.push('quoted_sender = ?');
              params.push(logEntry.quoted_sender);
            }
            if (cols.includes('quoted_text') && logEntry.quoted_text) {
              setClauses.push('quoted_text = ?');
              params.push(logEntry.quoted_text);
            }
            if (cols.includes('is_forwarded')) {
              setClauses.push('is_forwarded = ?');
              params.push(logEntry.is_forwarded);
            }
            if (setClauses.length > 0) {
              params.push(recentDup.id);
              db.prepare(`UPDATE wa_logs SET ${setClauses.join(', ')} WHERE id = ?`).run(...params);
            }
            logEntry.id = Number(recentDup.id);
          } else {
            const payload = {
              bot_id: botId,
              sender_jid: resolvedJid,
              sender_number: resolvedPhone,
              sender_name: resolvedName,
              incoming: '',
              reply: cleanText,
              provider: 'admin',
              model: 'dashboard',
              log_type: logEntry.log_type,
              handed_over: 0,
              media_url: logEntry.media_url,
              media_type: logEntry.media_type,
              media_filename: logEntry.media_filename,
              wa_message_id: logEntry.wa_message_id,
              reply_message_id: logEntry.reply_message_id,
              delivery_status: logEntry.delivery_status,
              quoted_message_id: logEntry.quoted_message_id,
              quoted_sender: logEntry.quoted_sender,
              quoted_text: logEntry.quoted_text,
              is_forwarded: logEntry.is_forwarded,
              is_revoked: 0,
              incoming_at: nowIso,
              created_at: nowIso
            };
            const insertCols = Object.keys(payload).filter((k) => cols.includes(k));
            const placeholders = insertCols.map((k) => `@${k}`).join(', ');
            const info = db
              .prepare(`INSERT INTO wa_logs (${insertCols.join(', ')}) VALUES (${placeholders})`)
              .run(payload);
            if (info && info.lastInsertRowid) {
              logEntry.id = Number(info.lastInsertRowid);
            }
          }
        }
      } finally {
        if (tempDb) tempDb.close();
      }
    }
  } catch (e) {
    console.error('[saveDashboardAdminReplyLog] Gagal menyimpan log admin:', e.message);
  }

  try {
    if (waMsgId) _recordDashReceiptId(botId, resolvedJid, waMsgId, 'sent');
  } catch (_) {}

  return logEntry;
}

async function syncOrGetAccountGroups(botId) {
  const waService = getActiveWaService(botId);
  const rawGroups = typeof waService.listJoinedGroups === 'function'
    ? await waService.listJoinedGroups(botId)
    : [];

  let groups = (Array.isArray(rawGroups) ? rawGroups : [])
    .map((g) => {
      const gjid = String(g.id || g.jid || g.group_jid || '').trim();
      const subj = String(g.subject || g.name || gjid).trim();
      return gjid ? { id: gjid, jid: gjid, group_jid: gjid, subject: subj } : null;
    })
    .filter(Boolean);

  if (groups.length > 0 && typeof dbStore.upsertGroup === 'function') {
    for (const g of groups) {
      dbStore.upsertGroup(botId, g.group_jid, g.subject);
    }
  } else if (groups.length === 0 && typeof dbStore.getGroups === 'function') {
    groups = (dbStore.getGroups(botId) || []).map((g) => ({
      id: g.group_jid,
      jid: g.group_jid,
      group_jid: g.group_jid,
      subject: g.subject || g.group_jid
    }));
  }

  return groups;
}

module.exports = {
  resolveRequestedWaEngine,
  getAccountWaEngine,
  setAccountWaEngine,
  purgeOppositeEngineSession,
  isMasterModeRequest,
  getActiveWaService,
  requireApiAuth,
  getTargetBotId,
  buildAdminQueueList,
  buildFormattedAccountsList,
  enrichLogsWithDeliveryStatus,
  buildRecentLogsList,
  buildContactsList,
  normalizeRuleForUi,
  saveDashboardAdminReplyLog,
  syncOrGetAccountGroups
};