const __activePort = String(process.env.PORT || '3000').trim();
const __waEngine = String(process.env.WA_ENGINE || '').trim().toLowerCase();
if (__waEngine === 'wwebjs' && __activePort !== '3000') {
  module.exports = require('./wwebjsService');
  return;
}

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pino = require('pino');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers
} = require('@whiskeysockets/baileys');

const dbStore = require('../../database');
const {
  AUTH_BASE_DIR,
  sessions,
  startingSessions,
  getRememberedSentProto
} = require('../state');
const {
  writeRuntimeSummaryFile,
  normalizePhoneNumber,
  registerLidPhonePair
} = require('../utils/helpers');
const { updateMessageDeliveryStatusInDb } = require('./baileysReceiptTracker');
const {
  MAX_UNSCANNED_QR_ATTEMPTS,
  MAX_405_RETRIES,
  QR_SCAN_TIMEOUT_MS,
  isBotAllowedInProcess,
  getBotRetryState,
  resetBotRetryState,
  syncBotStatusToDb,
  expireQrSession,
  getExponentialBackoffMs,
  invalidateWaVersionCache,
  getWaVersionSafe,
  resolveTargetJid,
  getAlternativeLidJid,
  getGroupMetadataCached,
  listJoinedGroups,
  extractPlainTextFromWaMessage,
  importHistorySyncChats
} = require('./baileysHelpers');
const {
  sendBotText,
  sendBotMedia,
  markCustomerMessagesRead,
  sendTypingIndicator,
  startTypingIndicator,
  revokeBotMessageById
} = require('./baileysMessaging');
const {
  processBroadcastTick,
  processScheduledMessagesTick,
  syncDeviceContactsForAccount,
  startBaileysWatchdog
} = require('./baileysWorkers');

const logger = pino({ level: process.env.BAILEYS_LOG_LEVEL || 'silent' });
let incomingMessageHandler = null;

function isWwebjsAccount(botId) {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return false;
  const rt = sessions.get(cleanId);
  if (rt?.engine === 'wwebjs') return true;
  if (rt?.engine === 'baileys') return false;
  if (rt?.client) return true;
  if (rt?.sock && !rt?.client) return false;
  try {
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (rawDb) {
      const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
      if (cols.includes('wa_engine')) {
        const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
        const row = rawDb.prepare(`SELECT wa_engine FROM wa_bot_config WHERE ${pkCol} = ?`).get(cleanId);
        return String(row?.wa_engine || '').toLowerCase().trim() === 'wwebjs';
      }
    }
  } catch (_) {}
  return false;
}

function removeBaileysAuthFolder(botId, reasonLog = '') {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return;
  const authDir = path.join(AUTH_BASE_DIR, cleanId);
  if (fs.existsSync(authDir)) {
    try {
      fs.rmSync(authDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      if (reasonLog) console.log(`[${cleanId}] ${reasonLog}`);
    } catch (_) {}
  }
}

function removeWwebjsAuthFolder(botId, reasonLog = '') {
  const cleanId = String(botId || '').trim();
  if (!cleanId) return;
  const wwebjsDir = path.resolve(process.cwd(), '.wwebjs_auth', `session-${cleanId}`);
  if (fs.existsSync(wwebjsDir)) {
    try {
      fs.rmSync(wwebjsDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      if (reasonLog) console.log(`[${cleanId}] ${reasonLog}`);
    } catch (_) {}
  }
}

function setIncomingMessageHandler(handlerFn) {
  incomingMessageHandler = typeof handlerFn === 'function' ? handlerFn : null;
  try {
    const wwebjsSvc = require('./wwebjsService');
    if (typeof wwebjsSvc.setIncomingMessageHandler === 'function') {
      wwebjsSvc.setIncomingMessageHandler(handlerFn);
    }
  } catch (_) {}
}

function createSimpleTtlCache(ttlMs = 3 * 60 * 1000) {
  const store = new Map();
  return {
    get(key) {
      const item = store.get(key);
      if (!item) return undefined;
      if (Date.now() > item.exp) {
        store.delete(key);
        return undefined;
      }
      return item.val;
    },
    set(key, val) {
      if (store.size > 5000) {
        const now = Date.now();
        for (const [k, v] of store.entries()) {
          if (now > v.exp) store.delete(k);
        }
      }
      store.set(key, { val, exp: Date.now() + ttlMs });
    },
    del(key) {
      store.delete(key);
    },
    flushAll() {
      store.clear();
    }
  };
}

const msgRetryCounterCache = createSimpleTtlCache(3 * 60 * 1000);

async function startAccountSession(botId, options = {}) {
  const account = dbStore.getAccountById(botId);
  if (!account) {
    removeBaileysAuthFolder(botId, '🧹 Sesi yatim Port 3000 (Baileys) dihapus karena akun tidak ditemukan di DB.');
    throw new Error(`Akun bot "${botId}" tidak ditemukan.`);
  }

  if (isWwebjsAccount(botId)) {
    removeBaileysAuthFolder(botId, '🧹 Sesi Port 3000 (Baileys) otomatis dihapus karena akun menggunakan Port 3001 (WWebJS).');
    return null;
  }

  if (!isBotAllowedInProcess(botId)) {
    return null;
  }

  // Akun aktif di Port 3000 (Baileys) -> pastikan sesi Port 3001 (WWebJS) untuk akun ini dihapus
  removeWwebjsAuthFolder(botId, '🧹 Sesi Port 3001 (WWebJS) otomatis dihapus karena akun aktif di Port 3000 (Baileys).');

  const isManualTrigger = Boolean(options.forceRestart || options.resetRetry || options.clearAuth);
  const retryState = getBotRetryState(botId);

  if (isManualTrigger) {
    resetBotRetryState(botId, false);
  } else if (retryState.stoppedDueToMaxRetry || retryState.stoppedDueToQrTimeout) {
    return sessions.get(botId) || null;
  }

  if (startingSessions.has(botId)) {
    return sessions.get(botId) || null;
  }

  const existing = sessions.get(botId);
  if (existing?.sock && existing.status === 'connected' && !isManualTrigger) {
    return existing;
  }

  if (existing?.reconnectTimer) {
    clearTimeout(existing.reconnectTimer);
    existing.reconnectTimer = null;
  }
  if (existing?.sock) {
    try {
      existing.token = null;
      existing.sock.ev.removeAllListeners();
      existing.sock.end(undefined);
    } catch (_) {}
  }

  startingSessions.add(botId);
  const sessionToken = crypto.randomUUID();
  const authDir = path.join(AUTH_BASE_DIR, botId);

  if (options.clearAuth) {
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
      console.log(`[${botId}] 🧹 Folder sesi lama dibersihkan secara manual sebelum membuat QR baru.`);
    } catch (_) {}
  }
  fs.mkdirSync(authDir, { recursive: true });

  const sessionObj = {
    sock: null,
    engine: 'baileys',
    token: sessionToken,
    status: 'connecting',
    qr: null,
    phone: existing?.phone || account.phone || null,
    lastError: '',
    reconnectTimer: null,
    reconnectAttempts: retryState.retryCount,
    consecutive405Count: retryState.consecutive405Count
  };
  sessions.set(botId, sessionObj);
  syncBotStatusToDb(botId, { status: 'connecting', qrCode: null, phone: null, lastError: '' });
  writeRuntimeSummaryFile();

  try {
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const waVersion = await getWaVersionSafe(isManualTrigger);

    let decryptFailCount = 0;
    let decryptWindowStart = Date.now();
    let lastDecryptRecoveryAt = 0;

    const botLogger = logger.child({ botId });
    const origErrorLog = botLogger.error.bind(botLogger);
    const origWarnLog = botLogger.warn.bind(botLogger);

    const inspectDecryptLog = (args) => {
      const msgText = args.map((x) => (typeof x === 'string' ? x : x?.message || '')).join(' ');
      if (!/bad mac|failed to decrypt|no matching sessions|sessionerror/i.test(msgText)) return;

      const now = Date.now();
      if (now - decryptWindowStart > 2 * 60 * 1000) {
        decryptWindowStart = now;
        decryptFailCount = 0;
      }
      decryptFailCount += 1;
      console.warn(`[${botId}] ⚠️ Gagal dekripsi pesan terdeteksi (${decryptFailCount}x): ${msgText.slice(0, 120)}`);

      if (decryptFailCount >= 3 && now - lastDecryptRecoveryAt > 60 * 1000) {
        decryptFailCount = 0;
        lastDecryptRecoveryAt = now;
        console.warn(`[${botId}] 🔄 Memulihkan sesi akibat error dekripsi berulang...`);
        startAccountSession(botId, { resetRetry: true }).catch(() => {});
      }
    };

    botLogger.warn = (...args) => {
      origWarnLog(...args);
      inspectDecryptLog(args);
    };
    botLogger.error = (...args) => {
      origErrorLog(...args);
      inspectDecryptLog(args);
    };

    const sock = makeWASocket({
      version: waVersion || undefined,
      auth: state,
      logger: botLogger,
      printQRInTerminal: false,
      browser: Browsers?.ubuntu ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '20.0.04'],
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      msgRetryCounterCache,
      shouldIgnoreJid: (jid) => !jid || jid === 'status@broadcast' || String(jid).endsWith('@newsletter'),
      connectTimeoutMs: 30000,
      keepAliveIntervalMs: 20000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 300,
      maxMsgRetryCount: 5,
      getMessage: async (key) => getRememberedSentProto(key) || { conversation: '' }
    });

    sessionObj.sock = sock;
    sessionObj.connectingSince = Date.now();
    sessionObj.lastEventAt = Date.now();
    sessionObj.lastPingAt = Date.now();

    if (sock.ws && typeof sock.ws.on === 'function') {
      const onWsDrop = (reason) => {
        const cur = sessions.get(botId);
        if (!cur || cur.token !== sessionToken || cur.status !== 'connected') return;
        const rState = getBotRetryState(botId);
        const acc = dbStore.getAccountById(botId);
        if (
          rState.stoppedDueToMaxRetry ||
          rState.stoppedDueToQrTimeout ||
          !acc ||
          acc.enabled === 0 ||
          acc.status === 'logged_out' ||
          acc.status === 'qr_expired'
        ) {
          return;
        }
        console.warn(`[${botId}] ⚠️ WebSocket terputus diam-diam (${reason}), memulihkan sesi...`);
        cur.status = 'disconnected';
        if (cur.reconnectTimer) clearTimeout(cur.reconnectTimer);
        cur.reconnectTimer = setTimeout(() => {
          startAccountSession(botId).catch(() => {});
        }, 3500);
      };
      sock.ws.on('close', () => onWsDrop('ws_close'));
      sock.ws.on('error', (e) => onWsDrop(e?.message || 'ws_error'));
    }

    sock.ev.on('messages.update', (updates) => {
      const cur = sessions.get(botId);
      if (cur && cur.token === sessionToken) cur.lastEventAt = Date.now();
      if (!Array.isArray(updates)) return;
      for (const item of updates) {
        const msgId = item?.key?.id;
        const rawStatus = item?.update?.status;
        if (msgId && rawStatus !== undefined && rawStatus !== null) {
          updateMessageDeliveryStatusInDb(botId, msgId, rawStatus);
        }
      }
    });

    sock.ev.on('message-receipt.update', (receipts) => {
      const cur = sessions.get(botId);
      if (cur && cur.token === sessionToken) cur.lastEventAt = Date.now();
      if (!Array.isArray(receipts)) return;
      for (const item of receipts) {
        const msgId = item?.key?.id;
        const rcpt = item?.receipt || {};
        if (!msgId) continue;
        if (rcpt.readTimestamp || rcpt.playedTimestamp) {
          updateMessageDeliveryStatusInDb(botId, msgId, 'read');
        } else if (rcpt.receiptTimestamp) {
          updateMessageDeliveryStatusInDb(botId, msgId, 'delivered');
        }
      }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('lid-mapping.update', (mappings) => {
      if (!mappings) return;
      if (Array.isArray(mappings)) {
        for (const item of mappings) {
          if (item?.lid && item?.pn) {
            registerLidPhonePair(botId, item.lid, item.pn);
          }
        }
      } else if (typeof mappings === 'object') {
        const entries = mappings instanceof Map ? Array.from(mappings.entries()) : Object.entries(mappings);
        for (const [lidKey, pnVal] of entries) {
          if (lidKey && pnVal) {
            registerLidPhonePair(botId, lidKey, pnVal);
          }
        }
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      if (Array.isArray(contacts) && contacts.length > 0 && typeof dbStore.upsertSyncedContacts === 'function') {
        dbStore.upsertSyncedContacts(botId, contacts);
      }
    });

    sock.ev.on('contacts.update', (updates) => {
      if (Array.isArray(updates) && updates.length > 0 && typeof dbStore.upsertSyncedContacts === 'function') {
        dbStore.upsertSyncedContacts(botId, updates);
      }
    });

    sock.ev.on('messaging-history.set', ({ contacts }) => {
      if (Array.isArray(contacts) && contacts.length > 0 && typeof dbStore.upsertSyncedContacts === 'function') {
        dbStore.upsertSyncedContacts(botId, contacts);
      }
    });

    sock.ev.on('connection.update', async (update) => {
      const current = sessions.get(botId);
      if (!current || current.token !== sessionToken) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          if (retryState.stoppedDueToQrTimeout) {
            expireQrSession(botId);
            return;
          }
          if (!retryState.qrWaitStartedAt) {
            retryState.qrWaitStartedAt = Date.now();
            if (retryState.qrTimeoutTimer) clearTimeout(retryState.qrTimeoutTimer);
            retryState.qrTimeoutTimer = setTimeout(() => {
              expireQrSession(botId);
            }, QR_SCAN_TIMEOUT_MS);
          } else if (Date.now() - retryState.qrWaitStartedAt >= QR_SCAN_TIMEOUT_MS) {
            expireQrSession(botId);
            return;
          }

          retryState.qrAttempts = (retryState.qrAttempts || 0) + 1;
          if (retryState.qrAttempts > MAX_UNSCANNED_QR_ATTEMPTS) {
            const stopMsg = `Loop QR dihentikan otomatis setelah ${MAX_UNSCANNED_QR_ATTEMPTS}x percobaan. Klik Hubungkan di dashboard untuk scan ulang.`;
            expireQrSession(botId, stopMsg);
            return;
          }

          const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 280 });
          const cleanRetry = resetBotRetryState(botId, true);

          current.status = 'qr';
          current.qr = qrDataUrl;
          current.lastError = '';
          current.reconnectAttempts = cleanRetry.retryCount;
          current.consecutive405Count = cleanRetry.consecutive405Count;

          syncBotStatusToDb(botId, {
            status: 'qr',
            qrCode: qrDataUrl,
            phone: null,
            lastError: ''
          });
          writeRuntimeSummaryFile();
          console.log(`[${botId}] 📲 QR Code baru (${retryState.qrAttempts}/${MAX_UNSCANNED_QR_ATTEMPTS}) siap di-scan pada dashboard.`);
        } catch (err) {
          console.error(`[${botId}] Gagal membuat gambar QR:`, err.message);
        }
      }

      if (connection === 'open') {
        const ownPhone = normalizePhoneNumber(sock.user?.id || '');
        if (sock.user?.lid && ownPhone) {
          registerLidPhonePair(botId, sock.user.lid, ownPhone);
        }

        const cleanRetry = resetBotRetryState(botId, false);
        current.status = 'connected';
        current.qr = null;
        current.phone = ownPhone || null;
        current.lastError = '';
        current.reconnectAttempts = cleanRetry.retryCount;
        current.consecutive405Count = cleanRetry.consecutive405Count;

        syncBotStatusToDb(botId, {
          status: 'connected',
          qrCode: null,
          phone: ownPhone || null,
          lastError: ''
        });
        writeRuntimeSummaryFile();
        console.log(`[${botId}] ✅ WhatsApp terhubung (${ownPhone || 'Nomor terdeteksi'}).`);
        setTimeout(() => {
          const cur = sessions.get(botId);
          if (cur && cur.token === sessionToken && cur.status === 'connected') {
            syncDeviceContactsForAccount(botId).catch(() => {});
          }
        }, 2500);
        if (current._contactSyncTimer) clearInterval(current._contactSyncTimer);
        current._contactSyncTimer = setInterval(() => {
          const cur = sessions.get(botId);
          if (!cur || cur.token !== sessionToken) {
            clearInterval(current._contactSyncTimer);
            return;
          }
          if (cur.status === 'connected') {
            syncDeviceContactsForAccount(botId).catch(() => {});
          }
        }, 10 * 60 * 1000);
      }

      if (connection === 'close') {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ||
          lastDisconnect?.error?.statusCode ||
          0;
        const reasonMsg = lastDisconnect?.error?.message || 'Unknown disconnect reason';
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isRestartRequired = statusCode === DisconnectReason.restartRequired;

        console.warn(`[${botId}] ⚠️ Koneksi terputus (code: ${statusCode}) - ${reasonMsg}`);

        if (current.reconnectTimer) {
          clearTimeout(current.reconnectTimer);
          current.reconnectTimer = null;
        }

        const freshAcc = dbStore.getAccountById(botId);

        if (isLoggedOut) {
          resetBotRetryState(botId, false);
          current.status = 'logged_out';
          current.qr = null;
          current.lastError = 'Sesi WhatsApp telah keluar (Logged Out) dari HP.';
          syncBotStatusToDb(botId, {
            status: 'logged_out',
            qrCode: null,
            phone: null,
            lastError: current.lastError
          });
          writeRuntimeSummaryFile();

          try {
            fs.rmSync(authDir, { recursive: true, force: true });
            console.log(`[${botId}] 🧹 Folder sesi lama dihapus karena perangkat logout dari HP.`);
          } catch (_) {}
          sessions.delete(botId);
          return;
        }

        if (
          retryState.stoppedDueToQrTimeout ||
          (retryState.qrWaitStartedAt > 0 && Date.now() - retryState.qrWaitStartedAt >= QR_SCAN_TIMEOUT_MS)
        ) {
          expireQrSession(botId);
          return;
        }

        if (statusCode === 405) {
          retryState.consecutive405Count += 1;
          retryState.retryCount += 1;
          invalidateWaVersionCache();

          current.consecutive405Count = retryState.consecutive405Count;
          current.reconnectAttempts = retryState.retryCount;
          current.qr = null;

          if (retryState.consecutive405Count > MAX_405_RETRIES) {
            retryState.stoppedDueToMaxRetry = true;
            const maxRetryMsg = `Koneksi ditolak server WhatsApp (Error 405) setelah ${MAX_405_RETRIES}x percobaan ulang. Auto-reconnect dihentikan agar IP tidak terkena rate-limit. Klik tombol "Segarkan Koneksi" untuk mereset sesi.`;
            retryState.lastError = maxRetryMsg;

            current.status = 'error';
            current.lastError = maxRetryMsg;
            syncBotStatusToDb(botId, {
              status: 'error',
              qrCode: null,
              phone: null,
              lastError: maxRetryMsg
            });
            writeRuntimeSummaryFile();
            console.error(`[${botId}] 🛑 ${maxRetryMsg}`);
            return;
          }

          const delayMs = getExponentialBackoffMs(retryState.consecutive405Count, false);
          const retryMsg = `Koneksi terputus (Error 405). Mencoba menyambung ulang (${retryState.consecutive405Count}/${MAX_405_RETRIES}) dalam ${Math.round(delayMs / 1000)} detik...`;
          retryState.lastError = retryMsg;

          current.status = 'disconnected';
          current.lastError = retryMsg;
          syncBotStatusToDb(botId, {
            status: 'disconnected',
            qrCode: null,
            phone: null,
            lastError: retryMsg
          });
          writeRuntimeSummaryFile();

          if (freshAcc && freshAcc.enabled !== 0) {
            console.log(`[${botId}] ⏳ Menunggu ${Math.round(delayMs / 1000)} detik sebelum percobaan ulang 405 ke-${retryState.consecutive405Count}...`);
            current.reconnectTimer = setTimeout(() => {
              startAccountSession(botId).catch((err) => {
                console.error(`[${botId}] Gagal reconnect 405:`, err.message);
              });
            }, delayMs);
          }
          return;
        }

        retryState.consecutive405Count = 0;
        retryState.retryCount += 1;
        const generalDelayMs = getExponentialBackoffMs(retryState.retryCount, isRestartRequired);
        const generalMsg = `Koneksi terputus (code: ${statusCode}). Menyambung ulang dalam ${Math.round(generalDelayMs / 1000)} detik...`;
        retryState.lastError = generalMsg;

        current.status = 'disconnected';
        current.qr = null;
        current.lastError = generalMsg;
        current.consecutive405Count = 0;
        current.reconnectAttempts = retryState.retryCount;

        syncBotStatusToDb(botId, {
          status: 'disconnected',
          qrCode: null,
          phone: null,
          lastError: generalMsg
        });
        writeRuntimeSummaryFile();

        if (freshAcc && freshAcc.enabled !== 0) {
          current.reconnectTimer = setTimeout(() => {
            startAccountSession(botId).catch(() => {});
          }, generalDelayMs);
        }
      }
    });

    sock.ev.on('messages.upsert', async (event) => {
      const current = sessions.get(botId);
      if (!current || current.token !== sessionToken) return;
      current.lastEventAt = Date.now();
      if (botId) {
        console.log(
          '[WA_RAW][' +
            botId +
            '] type=' +
            event.type +
            ' count=' +
            (event.messages?.length || 0) +
            ' jids=' +
            (event.messages || []).map((m) => m?.key?.remoteJid).join(',')
        );
      }
      if (event.type !== 'notify' && event.type !== 'append') return;

      if (incomingMessageHandler) {
        try {
          await incomingMessageHandler(botId, event);
        } catch (err) {
          console.error(`[${botId}] Error handler pesan masuk:`, err.message);
        }
      }
    });

    return sessionObj;
  } finally {
    startingSessions.delete(botId);
  }
}

async function stopAccountSession(botId, options = {}) {
  if (isWwebjsAccount(botId)) {
    removeBaileysAuthFolder(botId);
    return require('./wwebjsService').stopAccountSession(botId, options);
  }
  startingSessions.delete(botId);
  const session = sessions.get(botId);

  if (session?.reconnectTimer) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }

  if (session?.sock) {
    try {
      session.token = null;
      session.sock.ev.removeAllListeners();
      if (options.logout) {
        await session.sock.logout();
      } else {
        session.sock.end(undefined);
      }
    } catch (_) {}
  }

  sessions.delete(botId);

  if (options.resetRetry || options.clearAuth || options.logout) {
    resetBotRetryState(botId, false);
  }

  if (options.clearAuth) {
    const authDir = path.join(AUTH_BASE_DIR, botId);
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
    } catch (_) {}
  }

  if (!options.skipDbUpdate) {
    const nextStatus = options.logout ? 'logged_out' : 'disconnected';
    syncBotStatusToDb(botId, {
      status: nextStatus,
      qrCode: null,
      phone: null,
      lastError: ''
    });
    writeRuntimeSummaryFile();
  }
}

async function stopAllSessions() {
  const activeIds = Array.from(new Set([...sessions.keys(), ...startingSessions.keys()]));
  for (const botId of activeIds) {
    await stopAccountSession(botId, {
      logout: false,
      clearAuth: false,
      skipDbUpdate: true
    });
  }
  writeRuntimeSummaryFile();
}

async function restoreAllEnabledSessions() {
  const accounts = dbStore.listAccounts();
  for (const acc of accounts) {
    if (isWwebjsAccount(acc.id)) {
      removeBaileysAuthFolder(acc.id, '🧹 Sesi lama Port 3000 (Baileys) dibersihkan karena akun terdaftar di Port 3001 (WWebJS).');
      continue;
    }
    if (!isBotAllowedInProcess(acc.id)) continue;
    if (acc.enabled !== 0 && acc.status !== 'qr_expired' && acc.status !== 'logged_out') {
      startAccountSession(acc.id).catch((err) => {
        console.error(`[${acc.id}] Gagal memulihkan sesi:`, err.message);
      });
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
  }
}

startBaileysWatchdog(startAccountSession);

module.exports = {
  setIncomingMessageHandler,
  getBotRetryState,
  resetBotRetryState,
  resolveTargetJid,
  getAlternativeLidJid,
  getGroupMetadataCached,
  listJoinedGroups,
  sendBotText,
  sendBotMedia,
  markCustomerMessagesRead,
  sendTypingIndicator,
  startTypingIndicator,
  revokeBotMessageById,
  extractPlainTextFromWaMessage,
  importHistorySyncChats,
  startAccountSession,
  stopAccountSession,
  stopAllSessions,
  restoreAllEnabledSessions,
  processBroadcastTick,
  syncDeviceContactsForAccount,
  processScheduledMessagesTick
};