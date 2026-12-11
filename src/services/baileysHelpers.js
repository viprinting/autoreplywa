const {
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  jidNormalizedUser
} = require('@whiskeysockets/baileys');

const dbStore = require('../../database');
const historySyncService = require('./historySyncService');
const {
  GROUP_META_TTL_MS,
  sessions,
  startingSessions,
  groupMetadataCache
} = require('../state');
const {
  writeRuntimeSummaryFile,
  normalizePhoneNumber,
  registerLidPhonePair,
  lookupStoredPhoneForLid,
  lookupStoredLidForPhone,
  unwrapMessageContent
} = require('../utils/helpers');

const MAX_UNSCANNED_QR_ATTEMPTS = 3;
const MAX_405_RETRIES = 3;
const QR_SCAN_TIMEOUT_MS = 5 * 60 * 1000;
const RETRY_405_DELAYS_MS = [5000, 15000, 30000, 60000];
const WA_VERSION_CACHE_TTL_MS = 30 * 60 * 1000;
const FALLBACK_WA_VERSION = [2, 3000, 1035194821];

let cachedWaVersion = null;
let cachedWaVersionAt = 0;
let fetchingWaVersionPromise = null;

const retryStateByBot = new Map();

function isBotAllowedInProcess(botId) {
  const id = String(botId || '').trim();
  if (!id) return false;

  const onlyList = String(process.env.ONLY_BOT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (onlyList.length > 0 && !onlyList.includes(id)) {
    return false;
  }

  const excludeList = String(process.env.EXCLUDE_BOT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (excludeList.length > 0 && excludeList.includes(id)) {
    return false;
  }

  return true;
}

function getBotRetryState(botId) {
  if (!retryStateByBot.has(botId)) {
    retryStateByBot.set(botId, {
      retryCount: 0,
      consecutive405Count: 0,
      lastError: '',
      stoppedDueToMaxRetry: false,
      qrWaitStartedAt: 0,
      qrAttempts: 0,
      qrTimeoutTimer: null,
      stoppedDueToQrTimeout: false
    });
  }
  return retryStateByBot.get(botId);
}

function resetBotRetryState(botId, preserveQrWindow = false) {
  const state = getBotRetryState(botId);
  state.retryCount = 0;
  state.consecutive405Count = 0;
  state.lastError = '';
  state.stoppedDueToMaxRetry = false;
  if (!preserveQrWindow) {
    if (state.qrTimeoutTimer) {
      clearTimeout(state.qrTimeoutTimer);
      state.qrTimeoutTimer = null;
    }
    state.qrWaitStartedAt = 0;
    state.qrAttempts = 0;
    state.stoppedDueToQrTimeout = false;
  }
  return state;
}

function syncBotStatusToDb(botId, { status, qrCode = null, phone = null, lastError = '' } = {}) {
  try {
    if (typeof dbStore.updateBotConfig === 'function') {
      dbStore.updateBotConfig(botId, {
        status,
        qr_code: qrCode,
        ...(phone !== undefined ? { phone } : {}),
        last_error: lastError || ''
      });
    } else if (typeof dbStore.updateAccountStatus === 'function') {
      dbStore.updateAccountStatus(botId, status, phone);
    }

    if (typeof dbStore.saveAccountConfig === 'function') {
      dbStore.saveAccountConfig(botId, {
        status,
        qr_code: qrCode,
        last_error: lastError || ''
      });
    }

    if (status === 'connected') {
      setTimeout(() => {
        const activeSess = sessions.get(botId);
        if (activeSess && activeSess.status === 'connected') {
          historySyncService.triggerAutoReconnectHistorySync(botId, activeSess.sock, {
            range: '7d',
            source: 'baileys_connected'
          }).catch(() => {});
        }
      }, 3500);
    }
  } catch (err) {
    console.warn(`[${botId}] Gagal menyimpan status sesi ke database:`, err.message);
  }
}

function expireQrSession(botId, customMessage = '') {
  const retryState = getBotRetryState(botId);
  if (retryState.qrTimeoutTimer) {
    clearTimeout(retryState.qrTimeoutTimer);
    retryState.qrTimeoutTimer = null;
  }
  retryState.qrWaitStartedAt = 0;
  retryState.qrAttempts = 0;
  retryState.stoppedDueToQrTimeout = true;

  const timeoutMsg =
    customMessage ||
    'Waktu tautkan perangkat habis (lewat 5 menit). Permintaan kode QR dihentikan otomatis. Klik "Refresh / Minta QR Baru" untuk membuat QR lagi.';
  retryState.lastError = timeoutMsg;

  startingSessions.delete(botId);
  const current = sessions.get(botId);
  if (current) {
    if (current.reconnectTimer) {
      clearTimeout(current.reconnectTimer);
      current.reconnectTimer = null;
    }
    if (current.sock) {
      try {
        current.token = null;
        current.sock.ev.removeAllListeners();
        current.sock.end(undefined);
      } catch (_) {}
      current.sock = null;
    }
    current.status = 'qr_expired';
    current.qr = null;
    current.lastError = timeoutMsg;
  }

  syncBotStatusToDb(botId, {
    status: 'qr_expired',
    qrCode: null,
    phone: null,
    lastError: timeoutMsg
  });
  writeRuntimeSummaryFile();
  console.log(`[${botId}] ⏱️ ${timeoutMsg}`);
}

function getExponentialBackoffMs(attemptNumber, isRestartRequired = false) {
  if (isRestartRequired) return 1500;
  const idx = Math.min(Math.max(Number(attemptNumber || 1) - 1, 0), RETRY_405_DELAYS_MS.length - 1);
  return RETRY_405_DELAYS_MS[idx];
}

function parseEnvWaVersion() {
  const raw = String(process.env.WA_WEB_VERSION || '').trim();
  if (!raw) return null;
  const parts = raw
    .split(/[.,]/)
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0);
  return parts.length === 3 ? parts : null;
}

function invalidateWaVersionCache() {
  cachedWaVersion = null;
  cachedWaVersionAt = 0;
}

async function getWaVersionSafe(forceRefresh = false) {
  const envVersion = parseEnvWaVersion();
  if (envVersion) {
    cachedWaVersion = envVersion;
    cachedWaVersionAt = Date.now();
    return cachedWaVersion;
  }

  if (forceRefresh) {
    invalidateWaVersionCache();
  }

  if (cachedWaVersion && Date.now() - cachedWaVersionAt < WA_VERSION_CACHE_TTL_MS) {
    return cachedWaVersion;
  }
  if (fetchingWaVersionPromise) return fetchingWaVersionPromise;

  fetchingWaVersionPromise = (async () => {
    try {
      if (typeof fetchLatestWaWebVersion === 'function') {
        const waWeb = await fetchLatestWaWebVersion({});
        if (Array.isArray(waWeb?.version) && waWeb.version.length === 3) {
          cachedWaVersion = waWeb.version;
          cachedWaVersionAt = Date.now();
          console.log(`[Baileys] Menggunakan versi WA Web terbaru: ${cachedWaVersion.join('.')}`);
          return cachedWaVersion;
        }
      }
    } catch (err) {
      console.warn('[Baileys] fetchLatestWaWebVersion gagal, mencoba fetchLatestBaileysVersion:', err.message);
    }

    try {
      if (typeof fetchLatestBaileysVersion === 'function') {
        const fetched = await fetchLatestBaileysVersion();
        if (Array.isArray(fetched?.version) && fetched.version.length === 3) {
          cachedWaVersion = fetched.version;
          cachedWaVersionAt = Date.now();
          console.log(`[Baileys] Menggunakan versi Baileys: ${cachedWaVersion.join('.')}`);
          return cachedWaVersion;
        }
      }
    } catch (err) {
      console.warn('[Baileys] fetchLatestBaileysVersion gagal:', err.message);
    }

    cachedWaVersion = FALLBACK_WA_VERSION;
    cachedWaVersionAt = Date.now();
    console.log(`[Baileys] Menggunakan versi WA Web fallback: ${cachedWaVersion.join('.')}`);
    return cachedWaVersion;
  })().finally(() => {
    fetchingWaVersionPromise = null;
  });

  return fetchingWaVersionPromise;
}

function resolveTargetJid(botId, rawTarget) {
  const target = String(rawTarget || '').trim();
  if (!target) return '';

  if (target.endsWith('@g.us') || target.endsWith('@newsletter') || target === 'status@broadcast') {
    return target;
  }

  if (target.endsWith('@lid')) {
    const lidDigits = target.split('@')[0].split(':')[0].replace(/\D/g, '');
    const mappedPhone = lookupStoredPhoneForLid(botId, lidDigits);
    if (mappedPhone) return `${mappedPhone}@s.whatsapp.net`;
    return `${lidDigits}@lid`;
  }

  if (target.endsWith('@s.whatsapp.net')) {
    const norm = normalizePhoneNumber(target);
    return norm ? `${norm}@s.whatsapp.net` : jidNormalizedUser(target);
  }

  const normPhone = normalizePhoneNumber(target);
  if (normPhone) {
    return `${normPhone}@s.whatsapp.net`;
  }

  return target;
}

function getAlternativeLidJid(botId, targetJid) {
  if (!String(targetJid || '').endsWith('@s.whatsapp.net')) return '';
  const phone = normalizePhoneNumber(targetJid);
  const lidDigits = lookupStoredLidForPhone(botId, phone);
  return lidDigits ? `${lidDigits}@lid` : '';
}

async function getGroupMetadataCached(botId, groupJid) {
  const sock = sessions.get(botId)?.sock;
  if (!sock || !String(groupJid || '').endsWith('@g.us')) return null;

  const cacheKey = `${botId}:${groupJid}`;
  const cached = groupMetadataCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < GROUP_META_TTL_MS) {
    return cached;
  }

  try {
    const meta = await sock.groupMetadata(groupJid);
    const entry = {
      subject: String(meta?.subject || groupJid).trim(),
      participants: Array.isArray(meta?.participants) ? meta.participants : [],
      fetchedAt: Date.now()
    };

    for (const p of entry.participants) {
      if (p?.id && p?.phoneNumber) {
        registerLidPhonePair(botId, p.id, p.phoneNumber);
      }
    }

    groupMetadataCache.set(cacheKey, entry);
    return entry;
  } catch (_) {
    return cached || null;
  }
}

async function listJoinedGroups(botId) {
  const sock = sessions.get(botId)?.sock;
  if (!sock || typeof sock.groupFetchAllParticipating !== 'function') return [];

  try {
    const groupsObj = await sock.groupFetchAllParticipating();
    return Object.values(groupsObj || {}).map((g) => ({
      jid: g.id,
      subject: String(g.subject || g.id).trim(),
      participantsCount: Array.isArray(g.participants) ? g.participants.length : 0
    }));
  } catch (_) {
    return [];
  }
}

function extractPlainTextFromWaMessage(rawMsg) {
  const content = unwrapMessageContent(rawMsg);
  if (!content) return '';

  return String(
    content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      content.documentMessage?.caption ||
      content.buttonsResponseMessage?.selectedDisplayText ||
      content.listResponseMessage?.title ||
      content.templateButtonReplyMessage?.selectedDisplayText ||
      ''
  ).trim();
}

function importHistorySyncChats(botId, chats = [], messages = []) {
  if (!Array.isArray(messages) || messages.length === 0) return 0;

  if (typeof historySyncService.handleMessagingHistorySetSync === 'function') {
    const res = historySyncService.handleMessagingHistorySetSync(
      botId,
      sessions.get(botId)?.sock || null,
      { chats, messages }
    );
    return Number(res?.inserted || 0);
  }

  const sevenDaysAgoSec = Math.floor((Date.now() - 7 * 24 * 3600 * 1000) / 1000);
  const nameByJid = new Map();
  for (const c of chats || []) {
    if (c?.id && (c?.name || c?.verifiedName)) {
      nameByJid.set(c.id, String(c.name || c.verifiedName).trim());
    }
  }

  let imported = 0;
  for (const m of messages) {
    const jid = String(m?.key?.remoteJid || '').trim();
    if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) continue;

    const tsSec = Number(m?.messageTimestamp || 0);
    if (tsSec > 0 && tsSec < sevenDaysAgoSec) continue;

    const text = extractPlainTextFromWaMessage(m?.message);
    if (!text) continue;

    const fromMe = Boolean(m?.key?.fromMe);
    const senderName = fromMe ? 'Admin' : nameByJid.get(jid) || jid.split('@')[0];

    if (typeof dbStore.saveImportedHistoryMessage === 'function') {
      const saved = dbStore.saveImportedHistoryMessage(botId, {
        msgId: m?.key?.id || '',
        remoteJid: jid,
        senderName,
        role: fromMe ? 'assistant' : 'user',
        content: text,
        timestampMs: tsSec > 0 ? tsSec * 1000 : Date.now()
      });
      if (saved) imported += 1;
    }
  }

  return imported;
}

module.exports = {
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
};