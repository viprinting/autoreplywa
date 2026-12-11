const { applyWwebjsAckUpdate } = require('./baileysReceiptTracker');
function _ensureLidMapTable() {
  try {
    const dbMod = require('../../database');
    const _db = dbMod.db || (typeof dbMod.getDb === 'function' ? dbMod.getDb() : null);
    if (_db) {
      _db.exec('CREATE TABLE IF NOT EXISTS lid_phone_mappings (lid TEXT PRIMARY KEY, phone TEXT NOT NULL, updated_at TEXT)');
      _db.prepare('INSERT OR IGNORE INTO lid_phone_mappings (lid, phone, updated_at) VALUES (?, ?, ?)').run(
        '152587504480258@lid',
        '6285823253354',
        new Date().toISOString()
      );
    }
    return _db;
  } catch (_) {
    return null;
  }
}

function _getSavedLidPhone(lid) {
  const cleanLid = String(lid || '').trim();
  if (!cleanLid) return '';
  try {
    const _db = _ensureLidMapTable();
    if (_db) {
      const row = _db.prepare('SELECT phone FROM lid_phone_mappings WHERE lid = ?').get(cleanLid);
      if (row?.phone) return String(row.phone).replace(/\D/g, '');
    }
  } catch (_) {}
  return '';
}

function _saveLidPhoneMapping(lid, phone) {
  const cleanLid = String(lid || '').trim();
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanLid.endsWith('@lid') || cleanPhone.length < 8) return;
  try {
    const _db = _ensureLidMapTable();
    if (_db) {
      _db.prepare('INSERT OR REPLACE INTO lid_phone_mappings (lid, phone, updated_at) VALUES (?, ?, ?)').run(
        cleanLid,
        cleanPhone,
        new Date().toISOString()
      );
    }
  } catch (_) {}
}

async function resolveWwebjsLidPhone(client, msg, jid) {
  const raw = String(jid || '').trim();
  if (!raw.endsWith('@lid')) return '';

  const cached = _getSavedLidPhone(raw);
  if (cached.length >= 8) return cached;

  let resolved = '';
  try {
    if (client && client.pupPage && typeof client.pupPage.evaluate === 'function') {
      resolved = await client.pupPage.evaluate((lidJid) => {
        try {
          const wid = window.Store?.WidFactory?.createWid ? window.Store.WidFactory.createWid(lidJid) : null;
          const pnWid = wid && window.Store?.LidUtils?.getPhoneNumber ? window.Store.LidUtils.getPhoneNumber(wid) : null;
          if (pnWid && pnWid.user) return String(pnWid.user).replace(/\D/g, '');
        } catch (_) {}
        return '';
      }, raw);
    }
  } catch (_) {}

  if (!resolved && client && typeof client.getContactLidAndPhone === 'function') {
    try {
      const pairs = await client.getContactLidAndPhone([raw]);
      if (Array.isArray(pairs) && pairs[0]?.pn) {
        resolved = String(pairs[0].pn).split('@')[0].replace(/\D/g, '');
      }
    } catch (_) {}
  }

  if (!resolved && msg && typeof msg.getContact === 'function') {
    try {
      const c = await msg.getContact();
      const num = String(c?.number || c?.userid || '').replace(/\D/g, '');
      if (num.length >= 8 && !String(c?.id?._serialized || '').endsWith('@lid')) resolved = num;
    } catch (_) {}
  }

  if (!resolved && client && typeof client.getContactById === 'function') {
    try {
      const c = await client.getContactById(raw);
      const num = String(c?.number || c?.userid || '').replace(/\D/g, '');
      if (num.length >= 8 && !String(c?.id?._serialized || '').endsWith('@lid')) resolved = num;
    } catch (_) {}
  }

  if (resolved && resolved.length >= 8) {
    _saveLidPhoneMapping(raw, resolved);
    return resolved;
  }
  return '';
}
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { Client, LocalAuth } = require('whatsapp-web.js');
let WwebMessage = null;
try { WwebMessage = require('whatsapp-web.js/src/structures/Message'); } catch (_) {}

const dbStore = require('../../database');
const { AUTH_BASE_DIR, sessions, startingSessions } = require('../state');
const { writeRuntimeSummaryFile, normalizePhoneNumber } = require('../utils/helpers');
const bridge = require('./wwebjsBridge');
const messaging = require('./wwebjsMessaging');
const workers = require('./wwebjsWorkers');
const historySyncService = require('./historySyncService');

const MAX_UNSCANNED_QR_ATTEMPTS = 5;
let incomingMessageHandler = null;
const retryStateByBot = new Map();
const qrAttemptTracker = new Map();

function getDbAccountEngine(botId) {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return '';
  try {
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (rawDb) {
      const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
      if (cols.includes('wa_engine')) {
        const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
        const row = rawDb.prepare(`SELECT wa_engine FROM wa_bot_config WHERE ${pkCol} = ?`).get(cleanId);
        return String(row?.wa_engine || '').toLowerCase().trim();
      }
    }
  } catch (_) {}
  return '';
}

function removeWwebjsAuthFolder(botId, reasonLog = '') {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return;
  const authDataPath = path.resolve(process.cwd(), '.wwebjs_auth', `session-${cleanId}`);
  if (fs.existsSync(authDataPath)) {
    try {
      fs.rmSync(authDataPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      if (reasonLog) console.log(`[WWEBJS][${cleanId}] ${reasonLog}`);
    } catch (_) {}
  }
}

function removeBaileysAuthFolder(botId, reasonLog = '') {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return;
  const baileysBaseDir = AUTH_BASE_DIR || path.resolve(process.cwd(), 'auth_info_baileys');
  const baileysDir = path.join(baileysBaseDir, cleanId);
  if (fs.existsSync(baileysDir)) {
    try {
      fs.rmSync(baileysDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      if (reasonLog) console.log(`[WWEBJS][${cleanId}] ${reasonLog}`);
    } catch (_) {}
  }
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {}
  }
  return undefined;
}

function getBotRetryState(botId) {
  if (!retryStateByBot.has(botId)) {
    retryStateByBot.set(botId, {
      retryCount: 0,
      lastError: '',
      stoppedDueToMaxRetry: false,
      stoppedDueToQrTimeout: false
    });
  }
  return retryStateByBot.get(botId);
}

function resetBotRetryState(botId) {
  const s = getBotRetryState(botId);
  s.retryCount = 0;
  s.lastError = '';
  s.stoppedDueToMaxRetry = false;
  s.stoppedDueToQrTimeout = false;
  qrAttemptTracker.delete(botId);
  return s;
}

function syncBotStatusToDb(botId, { status, qrCode = null, phone = null, lastError = '' } = {}) {
  try {
    if (typeof dbStore.updateBotConfig === 'function') {
      dbStore.updateBotConfig(botId, {
        wa_engine: 'wwebjs',
        status,
        qr_code: qrCode || '',
        ...(phone !== undefined && phone !== null ? { phone } : {}),
        last_error: lastError || ''
      });
    } else if (typeof dbStore.updateAccountStatus === 'function') {
      dbStore.updateAccountStatus(botId, status, phone);
    }
  } catch (err) {
    console.warn(`[WWEBJS][${botId}] Gagal menyimpan status ke DB:`, err.message);
  }
}

function setIncomingMessageHandler(handlerFn) {
  incomingMessageHandler = typeof handlerFn === 'function' ? handlerFn : null;
}

async function startAccountSession(botId, options = {}) {
  const account = dbStore.getAccountById(botId);
  if (!account) {
    removeWwebjsAuthFolder(botId, '🧹 Sesi yatim Port 3001 (WWebJS) dihapus karena akun tidak ditemukan di DB.');
    throw new Error(`Akun bot "${botId}" tidak ditemukan.`);
  }

  const dbEngine = getDbAccountEngine(botId) || String(account.wa_engine || '').toLowerCase().trim();
  if (dbEngine === 'baileys') {
    removeWwebjsAuthFolder(botId, '🧹 Sesi Port 3001 (WWebJS) otomatis dihapus karena akun menggunakan Port 3000 (Baileys).');
    return null;
  }

  if (!workers.isBotAllowedInProcess(botId)) {
    return null;
  }

  // Akun aktif di Port 3001 (WWebJS) -> pastikan sesi Port 3000 (Baileys) untuk akun ini dihapus
  removeBaileysAuthFolder(botId, '🧹 Sesi Port 3000 (Baileys) otomatis dihapus karena akun aktif di Port 3001 (WWebJS).');

  const isManualTrigger = Boolean(options.forceRestart || options.resetRetry || options.clearAuth);
  const retryState = getBotRetryState(botId);

  if (isManualTrigger) {
    resetBotRetryState(botId);
  } else if (retryState.stoppedDueToMaxRetry || retryState.stoppedDueToQrTimeout) {
    return sessions.get(botId) || null;
  }

  if (startingSessions.has(botId)) {
    return sessions.get(botId) || null;
  }

  const existing = sessions.get(botId);
  if (existing?.client && existing.status === 'connected' && !isManualTrigger) {
    return existing;
  }

  if (existing?._pollTimer) {
    clearInterval(existing._pollTimer);
  }
  if (existing?.client) {
    try {
      await existing.client.destroy();
    } catch (_) {}
  }

  startingSessions.add(botId);
  const authDataPath = path.resolve(process.cwd(), '.wwebjs_auth');
  if (options.clearAuth) {
    try {
      fs.rmSync(path.join(authDataPath, `session-${botId}`), { recursive: true, force: true });
    } catch (_) {}
  }

  const sessionObj = {
    sock: null,
    client: null,
    engine: 'wwebjs',
    status: 'connecting',
    qr: null,
    phone: existing?.phone || account.phone || null,
    lastError: '',
    _pollTimer: null
  };
  sessions.set(botId, sessionObj);
  syncBotStatusToDb(botId, { status: 'connecting', qrCode: null, lastError: '' });
  writeRuntimeSummaryFile();

  try {
    const executablePath = findChromeExecutable();
    const client = new Client({
      authStrategy: new LocalAuth({
        clientId: botId,
        dataPath: authDataPath
      }),
      puppeteer: {
        headless: true,
        timeout: 90000,
        protocolTimeout: 120000,
        ...(executablePath ? { executablePath } : {}),
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run'
        ]
      }
    });

    sessionObj.client = client;
    sessionObj.sock = bridge.createBaileysCompatSock(
      botId,
      client,
      sessionObj,
      messaging.resolveLocalFilePath
    );
    sessionObj.sock.pullWwebjsHistory = async ({ cutoffSec = 0, maxPerChat = 60 } = {}) => {
      if (sessionObj.status !== 'connected' || !client.pupPage) return [];
      try {
        const rawItems = await client.pupPage.evaluate(
          ({ cutoff, limitPerChat }) => {
            if (!window.Store?.Chat?.getModelsArray) return [];
            const out = [];
            const chats = window.Store.Chat.getModelsArray();
            for (const chat of chats) {
              const cid = String(chat?.id?._serialized || '').trim();
              if (!cid || cid === 'status@broadcast' || cid.endsWith('@g.us') || cid.endsWith('@newsletter') || cid.endsWith('@broadcast')) {
                continue;
              }
              let remoteJid = cid;
              if (cid.endsWith('@lid')) {
                try {
                  const wid = window.Store?.WidFactory?.createWid ? window.Store.WidFactory.createWid(cid) : null;
                  const pnWid = wid && window.Store?.LidUtils?.getPhoneNumber ? window.Store.LidUtils.getPhoneNumber(wid) : null;
                  if (pnWid && pnWid.user) {
                    const digits = String(pnWid.user).replace(/\D/g, '');
                    if (digits.length >= 8) remoteJid = digits + '@s.whatsapp.net';
                  }
                } catch (_) {}
              } else if (cid.endsWith('@c.us')) {
                remoteJid = cid.replace(/@c\.us$/i, '@s.whatsapp.net');
              }

              const msgs = chat.msgs?.getModelsArray ? chat.msgs.getModelsArray() : [];
              const slice = msgs.slice(-Math.max(10, Number(limitPerChat || 60)));
              const contactName = String(chat.name || chat.formattedTitle || '').trim();

              for (const m of slice) {
                if (!m) continue;
                const ts = Number(m.t || 0);
                if (cutoff > 0 && ts > 0 && ts < cutoff) continue;
                const fromMe = Boolean(m.id?.fromMe);
                const msgId = String(m.id?.id || m.id?._serialized || '').trim();
                const text = String(m.body || m.caption || '').trim();
                const mediaPlaceholder = !text
                  ? (m.type === 'image' ? '[Foto]' : m.type === 'video' ? '[Video]' : m.type === 'document' ? '[Dokumen]' : (m.type === 'ptt' || m.type === 'audio') ? '[Pesan Suara]' : '')
                  : '';
                const finalText = text || mediaPlaceholder;
                if (!finalText) continue;

                out.push({
                  key: {
                    id: msgId,
                    remoteJid,
                    fromMe
                  },
                  pushName: !fromMe ? (String(m.notifyName || '').trim() || contactName) : '',
                  messageTimestamp: ts || Math.floor(Date.now() / 1000),
                  message: {
                    conversation: finalText
                  }
                });
              }
            }
            return out;
          },
          { cutoff: Number(cutoffSec || 0), limitPerChat: Number(maxPerChat || 60) }
        );
        return Array.isArray(rawItems) ? rawItems : [];
      } catch (err) {
        console.warn(`[WWEBJS][${botId}] Gagal membaca riwayat chat dari Store:`, err.message);
        return [];
      }
    };

    client.on('qr', async (qr) => {
      try {
        const attempts = (qrAttemptTracker.get(botId) || 0) + 1;
        qrAttemptTracker.set(botId, attempts);

        if (attempts > MAX_UNSCANNED_QR_ATTEMPTS) {
          const stopMsg = `Loop QR dihentikan otomatis setelah ${MAX_UNSCANNED_QR_ATTEMPTS}x percobaan. Klik "Tautkan WA [3001|WWebJS]" atau "Refresh QR" di dashboard untuk scan ulang.`;
          console.log(`[WWEBJS][${botId}] ⏱️ ${stopMsg}`);
          qrAttemptTracker.delete(botId);
          retryState.stoppedDueToQrTimeout = true;
          retryState.lastError = stopMsg;

          sessionObj.status = 'qr_expired';
          sessionObj.qr = null;
          sessionObj.lastError = stopMsg;
          syncBotStatusToDb(botId, { status: 'qr_expired', qrCode: null, lastError: stopMsg });
          writeRuntimeSummaryFile();

          try {
            await client.destroy();
          } catch (_) {}
          sessionObj.client = null;
          return;
        }

        const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 280 });
        sessionObj.status = 'qr';
        sessionObj.qr = qrDataUrl;
        sessionObj.lastError = '';
        syncBotStatusToDb(botId, { status: 'qr', qrCode: qrDataUrl, lastError: '' });
        writeRuntimeSummaryFile();
        console.log(`[WWEBJS][${botId}] 📲 QR Code (${attempts}/${MAX_UNSCANNED_QR_ATTEMPTS}) siap di-scan pada dashboard.`);
      } catch (err) {
        console.error(`[WWEBJS][${botId}] Gagal render QR:`, err.message);
      }
    });

    const bootCutoffSec = Math.floor(Date.now() / 1000) - 180;

    async function handleWwebjsIncoming(msg, sourceTag = 'event') {
      if (!msg || msg.fromMe) return;
      if (!msg.from || msg.from === 'status@broadcast') return;
      if (bridge.markWwebjsIncomingSeen(msg)) return;
      if (!incomingMessageHandler) return;

      try {
        const preview = String(msg.body || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        console.log(`[WWEBJS][${botId}] 📩 Pesan masuk (${sourceTag}) dari ${msg.from}: ${preview || '[media]'}`);
        const stub = await bridge.toBaileysMessageStub(msg, client, botId);
        const rawFromLid = String(msg.from || '').endsWith('@lid')
          ? String(msg.from).trim()
          : (String(stub?.key?.remoteJid || '').endsWith('@lid') ? String(stub.key.remoteJid).trim() : '');
        if (rawFromLid) {
          const mappedPhone = await resolveWwebjsLidPhone(client, msg, rawFromLid);
          if (mappedPhone && mappedPhone.length >= 8) {
            stub.key.remoteJidAlt = rawFromLid;
            stub.key.remoteJid = `${mappedPhone}@s.whatsapp.net`;
            console.log(`[WWEBJS][${botId}] 🔗 LID ${rawFromLid} dipetakan ke ${mappedPhone}`);
          }
        }
        const rawAuthorLid = String(msg.author || '').endsWith('@lid')
          ? String(msg.author).trim()
          : (String(stub?.key?.participant || '').endsWith('@lid') ? String(stub.key.participant).trim() : '');
        if (rawAuthorLid) {
          const mappedPartPhone = await resolveWwebjsLidPhone(client, msg, rawAuthorLid);
          if (mappedPartPhone && mappedPartPhone.length >= 8) {
            stub.key.participantAlt = rawAuthorLid;
            stub.key.participant = `${mappedPartPhone}@s.whatsapp.net`;
          }
        }
        await incomingMessageHandler(botId, {
          type: 'notify',
          messages: [stub]
        });
      } catch (err) {
        console.error(`[WWEBJS][${botId}] Error handler pesan masuk (${sourceTag}):`, err.message);
      }
    }

    // [RECEIPT-ACK-PATCH]
  client.on('message_ack', (msg, ack) => {
    try {
      applyWwebjsAckUpdate(botId, msg, ack);
    } catch (ackErr) {
      console.warn(`[WWEBJS][${botId}] Gagal memproses message_ack:`, ackErr.message);
    }
  });

  client.on('ready', async () => {
      const ownPhone = normalizePhoneNumber(client.info?.wid?.user || '');
      resetBotRetryState(botId);
      sessionObj.status = 'connected';
      sessionObj.qr = null;
      sessionObj.phone = ownPhone || null;
      sessionObj.lastError = '';
      syncBotStatusToDb(botId, {
        status: 'connected',
        qrCode: null,
        phone: ownPhone || null,
        lastError: ''
      });
      writeRuntimeSummaryFile();
      console.log(`[WWEBJS][${botId}] ✅ WhatsApp Web terhubung (${ownPhone || 'Nomor terdeteksi'}).`);
      const runAutoContactSync = (tag) => {
        if (sessionObj.status !== 'connected') return;
        messaging.syncDeviceContactsForAccount(botId).then((res) => {
          if (res?.ok && res.syncedCount > 0) {
            console.log(`[WWEBJS][${botId}] 📇 Auto-sync kontak (${tag}): ${res.syncedCount} kontak tersinkron.`);
          }
        }).catch(() => {});
      };
      setTimeout(() => runAutoContactSync('ready_init'), 2000);
      setTimeout(() => runAutoContactSync('ready_followup'), 12000);
      if (sessionObj._contactSyncTimer) clearInterval(sessionObj._contactSyncTimer);
      sessionObj._contactSyncTimer = setInterval(() => runAutoContactSync('periodic'), 10 * 60 * 1000);
      setTimeout(() => {
        if (sessionObj.status === 'connected') {
          historySyncService.triggerAutoReconnectHistorySync(botId, sessionObj.sock, {
            range: '7d',
            source: 'wwebjs_ready'
          }).catch(() => {});
        }
      }, 3500);
      try {
        const cfgAcc = typeof dbStore.getBotConfig === 'function' ? (dbStore.getBotConfig(botId, false) || {}) : {};
        const adminNums = String(cfgAcc.admin_numbers || '')
          .split(/[,;\n\s]+/)
          .map((x) => normalizePhoneNumber(x))
          .filter((x) => x.length >= 8);
        if (adminNums.length && client.pupPage) {
          const pairs = await client.pupPage.evaluate((phones) => {
            const out = [];
            for (const p of phones) {
              try {
                const wid = window.Store?.WidFactory?.createWid ? window.Store.WidFactory.createWid(`${p}@c.us`) : null;
                const lidWid = wid && window.Store?.LidUtils?.getCurrentLid ? window.Store.LidUtils.getCurrentLid(wid) : null;
                if (lidWid && lidWid._serialized && lidWid._serialized.endsWith('@lid')) {
                  out.push({ phone: p, lid: lidWid._serialized });
                }
              } catch (_) {}
            }
            return out;
          }, adminNums);
          for (const pair of pairs || []) {
            _saveLidPhoneMapping(pair.lid, pair.phone);
          }
        }
      } catch (_) {}

      try {
        if (client.pupPage) {
          await client.pupPage.evaluate(() => {
            if (window.WWebJS && typeof window.WWebJS.sendSeen === 'function' && !window.WWebJS._patchedSendSeen) {
              const origSendSeen = window.WWebJS.sendSeen.bind(window.WWebJS);
              window.WWebJS.sendSeen = async (chatId) => {
                try {
                  return await origSendSeen(chatId);
                } catch (_) {
                  try {
                    const chat = await window.WWebJS.getChat(chatId, { getAsModel: false });
                    if (chat && window.Store?.SendSeen?.markSeen) {
                      await window.Store.SendSeen.markSeen(chat);
                      return true;
                    }
                    if (chat && window.Store?.Cmd?.markChatUnread) {
                      await window.Store.Cmd.markChatUnread(chat, false);
                      return true;
                    }
                  } catch (__) {}
                  return false;
                }
              };
              window.WWebJS._patchedSendSeen = true;
            }
          });
        }
      } catch (_) {}

      if (sessionObj._pollTimer) clearInterval(sessionObj._pollTimer);
      let isPolling = false;
      sessionObj._pollTimer = setInterval(async () => {
        if (isPolling || sessionObj.status !== 'connected' || !client.pupPage) return;
        isPolling = true;
        try {
          const rawIncomingList = await client.pupPage.evaluate((cutoffSec) => {
            if (!window.Store?.Chat?.getModelsArray) return [];
            const results = [];
            const chats = window.Store.Chat.getModelsArray();
            for (const chat of chats) {
              const cid = chat?.id?._serialized || '';
              if (!cid || cid === 'status@broadcast') continue;
              if (!chat.unreadCount || chat.unreadCount <= 0) continue;
              const msgs = chat.msgs?.getModelsArray ? chat.msgs.getModelsArray() : [];
              const recent = msgs.slice(-Math.min(10, Math.max(3, chat.unreadCount + 2)));
              for (const m of recent) {
                if (!m || m.id?.fromMe) continue;
                const ts = Number(m.t || 0);
                if (ts && ts < cutoffSec) continue;
                try {
                  if (window.WWebJS?.getMessageModel) {
                    results.push(window.WWebJS.getMessageModel(m));
                    continue;
                  }
                } catch (_) {}
                results.push({
                  id: {
                    _serialized: m.id?._serialized || '',
                    id: m.id?.id || '',
                    fromMe: false,
                    remote: cid
                  },
                  from: cid,
                  to: m.to?._serialized || '',
                  author: m.author?._serialized || '',
                  body: m.body || m.caption || '',
                  type: m.type || 'chat',
                  hasMedia: Boolean(m.mimetype || m.mediaKey),
                  fromMe: false,
                  timestamp: ts || Math.floor(Date.now() / 1000),
                  notifyName: m.notifyName || chat.name || ''
                });
              }
            }
            return results;
          }, bootCutoffSec);

          for (const rawModel of rawIncomingList || []) {
            const msgObj = WwebMessage
              ? new WwebMessage(client, rawModel)
              : {
                  ...rawModel,
                  _data: rawModel,
                  getContact: async () => client.getContactById(rawModel.author || rawModel.from).catch(() => null),
                  downloadMedia: async () => null
                };
            await handleWwebjsIncoming(msgObj, 'poller');
          }
        } catch (_) {
        } finally {
          isPolling = false;
        }
      }, 2000);
    });

    client.on('auth_failure', (msg) => {
      if (sessionObj._pollTimer) clearInterval(sessionObj._pollTimer);
      const errText = `Autentikasi WhatsApp Web gagal: ${msg || 'auth_failure'}`;
      sessionObj.status = 'error';
      sessionObj.qr = null;
      sessionObj.lastError = errText;
      syncBotStatusToDb(botId, { status: 'error', qrCode: null, lastError: errText });
      writeRuntimeSummaryFile();
    });

    client.on('disconnected', async (reason) => {
      if (sessionObj._pollTimer) clearInterval(sessionObj._pollTimer);
      const reasonStr = String(reason || 'unknown');
      console.warn(`[WWEBJS][${botId}] ⚠️ Terputus: ${reasonStr}`);
      const isLoggedOut = /LOGOUT|NAVIGATION/i.test(reasonStr);
      const nextStatus = isLoggedOut ? 'logged_out' : 'disconnected';
      sessionObj.status = nextStatus;
      sessionObj.qr = null;
      sessionObj.lastError = `Terputus (${reasonStr})`;
      syncBotStatusToDb(botId, {
        status: nextStatus,
        qrCode: null,
        ...(isLoggedOut ? { phone: '' } : {}),
        lastError: sessionObj.lastError
      });
      writeRuntimeSummaryFile();

      if (isLoggedOut && sessionObj.client) {
        try {
          await sessionObj.client.destroy();
        } catch (_) {}
        sessionObj.client = null;
      }
    });

    client.on('message', async (msg) => {
      await handleWwebjsIncoming(msg, 'message');
    });

    client.on('message_create', async (msg) => {
      if (!msg) return;
      if (msg.fromMe) {
        try {
          const targetRaw = String(msg.to || msg.from || '').trim();
          if (!targetRaw || targetRaw === 'status@broadcast' || targetRaw.endsWith('@g.us')) return;
          const mappedPhone = targetRaw.endsWith('@lid') ? await resolveWwebjsLidPhone(client, msg, targetRaw) : '';
          const remoteJid = mappedPhone
            ? `${mappedPhone}@s.whatsapp.net`
            : bridge.toBaileysJid(targetRaw);
          const bodyText = String(msg.body || '').trim() || (msg.hasMedia ? '[Media]' : '');
          if (!bodyText) return;
          await historySyncService.syncSingleHistoricalMessage(botId, sessionObj.sock, {
            key: {
              id: msg.id?.id || msg.id?._serialized || '',
              remoteJid,
              fromMe: true
            },
            message: { conversation: bodyText },
            messageTimestamp: Number(msg.timestamp || Math.floor(Date.now() / 1000))
          });
        } catch (_) {}
        return;
      }
      await handleWwebjsIncoming(msg, 'message_create');
    });

    client.initialize().catch(async (err) => {
      sessionObj.status = 'error';
      sessionObj.lastError = err.message;
      syncBotStatusToDb(botId, { status: 'error', qrCode: null, lastError: err.message });
      console.error(`[WWEBJS][${botId}] Gagal inisialisasi browser:`, err.message);
      try {
        await client.destroy();
      } catch (_) {}
      sessionObj.client = null;
    });

    return sessionObj;
  } finally {
    startingSessions.delete(botId);
  }
}

async function stopAccountSession(botId, options = {}) {
  startingSessions.delete(botId);
  qrAttemptTracker.delete(botId);
  const session = sessions.get(botId);
  if (session?._pollTimer) {
    clearInterval(session._pollTimer);
    session._pollTimer = null;
  }
  if (session?._contactSyncTimer) {
    clearInterval(session._contactSyncTimer);
    session._contactSyncTimer = null;
  }
  if (session?.client) {
    try {
      if (options.logout) {
        await session.client.logout();
      }
      await session.client.destroy();
    } catch (_) {}
  }
  sessions.delete(botId);

  if (options.clearAuth) {
    try {
      const authDataPath = path.resolve(process.cwd(), '.wwebjs_auth', `session-${botId}`);
      fs.rmSync(authDataPath, { recursive: true, force: true });
    } catch (_) {}
  }

  if (!options.skipDbUpdate) {
    const nextStatus = options.logout ? 'logged_out' : 'disconnected';
    syncBotStatusToDb(botId, { status: nextStatus, qrCode: null, phone: '', lastError: '' });
    writeRuntimeSummaryFile();
  }
}

async function stopAllSessions() {
  for (const botId of Array.from(sessions.keys())) {
    await stopAccountSession(botId, { skipDbUpdate: true });
  }
}

async function restoreAllEnabledSessions() {
  const accounts = dbStore.listAccounts() || [];
  for (const acc of accounts) {
    const accEngine = getDbAccountEngine(acc.id) || String(acc.wa_engine || '').toLowerCase().trim();
    if (accEngine === 'baileys') {
      removeWwebjsAuthFolder(acc.id, '🧹 Sesi lama Port 3001 (WWebJS) dibersihkan karena akun terdaftar di Port 3000 (Baileys).');
      continue;
    }
    if (!workers.isBotAllowedInProcess(acc.id)) continue;
    if (acc.enabled !== 0 && acc.status !== 'qr_expired' && acc.status !== 'logged_out') {
      await startAccountSession(acc.id).catch((err) => {
        console.error(`[WWEBJS][${acc.id}] Gagal memulihkan sesi:`, err.message);
      });
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
}

module.exports = {
  setIncomingMessageHandler,
  getBotRetryState,
  resetBotRetryState,
  resolveTargetJid: (_, t) => bridge.toBaileysJid(bridge.toWaWebChatId(t)),
  getAlternativeLidJid: bridge.getAlternativeLidJid,
  getGroupMetadataCached: messaging.getGroupMetadataCached,
  listJoinedGroups: messaging.listJoinedGroups,
  sendBotText: messaging.sendBotText,
  sendBotMedia: messaging.sendBotMedia,
  downloadIncomingMediaBuffer: bridge.downloadIncomingMediaBuffer,
  markCustomerMessagesRead: messaging.markCustomerMessagesRead,
  sendTypingIndicator: messaging.sendTypingIndicator,
  startTypingIndicator: messaging.startTypingIndicator,
  revokeBotMessageById: messaging.revokeBotMessageById,
  extractPlainTextFromWaMessage: bridge.extractPlainTextFromWaMessage,
  importHistorySyncChats: () => 0,
  startAccountSession,
  stopAccountSession,
  stopAllSessions,
  restoreAllEnabledSessions,
  processBroadcastTick: workers.processBroadcastTick,
  syncDeviceContactsForAccount: messaging.syncDeviceContactsForAccount,
  processScheduledMessagesTick: workers.processScheduledMessagesTick
};