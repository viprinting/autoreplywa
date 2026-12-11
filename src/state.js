require('dotenv').config();

const fs = require('fs');
const path = require('path');

// ============================================================================
// KONSTANTA PATH & KONFIGURASI LINGKUNGAN BERSAMA
// ============================================================================
const ROOT_DIR = path.resolve(__dirname, '..');
const AUTH_BASE_DIR = path.join(ROOT_DIR, 'auth_info_baileys');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const RUNTIME_STATE_PATH = path.join(ROOT_DIR, 'bot_runtime_state.json');
const INSTANCE_LOCK_PATH = path.join(ROOT_DIR, '.muflih-server-instance.json');
const DELETED_MSG_STORE_PATH = path.join(ROOT_DIR, '.deleted_wa_messages.json');

const PORT = Number(process.env.PORT || 3000);
const API_SECRET = String(process.env.API_SECRET || 'muflihprint_rahasia_2026').trim();
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const WA_TRANSFER_GROUP_JID = String(process.env.WA_TRANSFER_GROUP_JID || '').trim();

const GROUP_META_TTL_MS = 5 * 60 * 1000; // 5 menit
const DRAFT_TTL_MS = 10 * 60 * 1000; // 10 menit
const RECENT_FORWARD_COOLDOWN_MS = 2 * 60 * 1000; // 2 menit
const MODEL_LIST_CACHE_TTL_MS = 30 * 60 * 1000; // 30 menit

// ============================================================================
// STATE IN-MEMORY MULTI-AKUN (TERPUSAT UNTUK MENCEGAH CIRCULAR DEPENDENCY)
// ============================================================================
const sessions = new Map(); // botId -> { sock, token, status, qr, reconnectTimer, reconnectAttempts }
const startingSessions = new Set(); // botId yang sedang dalam proses inisialisasi sesi
const botSentMessageIds = new Set(); // Mencegah balasan bot/broadcast terbaca sebagai admin_direct
const userConversationState = new Map(); // `${botId}:${jid}` -> { pendingFollowup, lastGreetedAt, lastOffHoursAt }
const broadcastRuntimeState = new Map(); // Number(broadcastId) -> { sentInBatch, nextAllowedAt }
const accountLidMaps = new Map(); // botId -> { lidToPhone: Map, phoneToLid: Map }
const groupMetadataCache = new Map(); // `${botId}:${groupJid}` -> { subject, participants, fetchedAt }
const sentBotMessagesHistory = new Map(); // botId -> Array<{ id, key, targetJid, targetLabel, preview, sentAt }>
const pendingForwardDrafts = new Map(); // `${botId}:${senderNumber}` -> { resolved, message, pdfAttachment, createdAt }
const recentForwardedMessages = new Map(); // `${botId}:${jid}` -> { message, sentAt }
const lastCustomerTurnState = new Map(); // `${botId}:${canonicalId}` -> { lastIncomingText, lastReplyText, repliedAtMs }
const historySyncStatusMap = new Map(); // botId -> { syncing, progress, importedCount, idleTimer }
const pendingUnreadKeysBySender = new Map(); // `${botId}:${canonicalId}` -> Map<msgId, WAMessageKey>
const sentMessageProtoCache = new Map(); // msgId -> { message, expiresAt }
const providerModelListCache = new Map(); // cacheKey -> { fetchedAt, ids }

const deletedBotMessageIds = new Set(
  (() => {
    try {
      const raw = JSON.parse(fs.readFileSync(DELETED_MSG_STORE_PATH, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch (_) {
      return [];
    }
  })()
);

// ============================================================================
// HELPER MANAJEMEN STATE IN-MEMORY
// ============================================================================
function trackBotSentId(msgId) {
  if (!msgId) return;
  botSentMessageIds.add(msgId);
  setTimeout(() => botSentMessageIds.delete(msgId), 10 * 60 * 1000);
}

function recordBotSentMessage(botId, sentMsg, targetJid, targetLabel = '', preview = '') {
  const msgId = String(sentMsg?.key?.id || '').trim();
  if (!botId || !msgId || !sentMsg?.key) return;

  const list = sentBotMessagesHistory.get(botId) || [];
  list.unshift({
    id: msgId,
    key: sentMsg.key,
    targetJid: String(targetJid || sentMsg.key.remoteJid || '').trim(),
    targetLabel: String(targetLabel || targetJid || '').trim(),
    preview: String(preview || '').replace(/\s+/g, ' ').trim().slice(0, 140),
    sentAt: Date.now()
  });

  if (list.length > 100) list.length = 100;
  sentBotMessagesHistory.set(botId, list);
}

function markBotMessageDeleted(msgId) {
  const id = String(msgId || '').trim();
  if (!id) return;
  deletedBotMessageIds.add(id);
  try {
    const recentIds = Array.from(deletedBotMessageIds).slice(-1000);
    fs.writeFileSync(DELETED_MSG_STORE_PATH, JSON.stringify(recentIds));
  } catch (_) {}
}

function setHistorySyncStatus(botId, patch = {}) {
  const prev = historySyncStatusMap.get(botId) || {
    syncing: false,
    progress: null,
    importedCount: 0,
    idleTimer: null
  };
  if (prev.idleTimer) {
    clearTimeout(prev.idleTimer);
    prev.idleTimer = null;
  }

  const next = { ...prev, ...patch };
  if (next.syncing) {
    // Otomatis tandai selesai jika tidak ada paket riwayat baru dalam 10 detik
    next.idleTimer = setTimeout(() => {
      const cur = historySyncStatusMap.get(botId);
      if (cur) {
        historySyncStatusMap.set(botId, {
          ...cur,
          syncing: false,
          progress: 100,
          idleTimer: null
        });
      }
    }, 10000);
  }
  historySyncStatusMap.set(botId, next);
}

function getHistorySyncStatus(botId) {
  const st = historySyncStatusMap.get(botId);
  if (!st) return { syncing: false, progress: null, importedCount: 0 };
  return {
    syncing: Boolean(st.syncing),
    progress: st.progress ?? null,
    importedCount: Number(st.importedCount || 0)
  };
}

function rememberSentProto(sentMsg) {
  const id = String(sentMsg?.key?.id || '').trim();
  if (!id || !sentMsg?.message) return;
  sentMessageProtoCache.set(id, {
    message: sentMsg.message,
    expiresAt: Date.now() + 30 * 60 * 1000
  });
  if (sentMessageProtoCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of sentMessageProtoCache.entries()) {
      if (v.expiresAt <= now) sentMessageProtoCache.delete(k);
    }
  }
}

function getRememberedSentProto(key) {
  const id = String(key?.id || '').trim();
  if (!id) return undefined;
  const entry = sentMessageProtoCache.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    sentMessageProtoCache.delete(id);
    return undefined;
  }
  return entry.message;
}

function createMemoryCacheStore(ttlMs = 15 * 60 * 1000) {
  const store = new Map();
  return {
    get(key) {
      const item = store.get(key);
      if (!item) return undefined;
      if (item.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return item.value;
    },
    set(key, value) {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    del(key) {
      store.delete(key);
    },
    flushAll() {
      store.clear();
    }
  };
}

function getCanonicalSenderKey(senderNumber, remoteJid) {
  return /^62\d{8,13}$/.test(String(senderNumber || ''))
    ? String(senderNumber)
    : String(remoteJid || '');
}

function recordUnreadCustomerKeys(botId, canonicalId, keys = []) {
  if (!canonicalId) return;
  const mapKey = `${botId}:${canonicalId}`;
  let keyMap = pendingUnreadKeysBySender.get(mapKey);
  if (!keyMap) {
    keyMap = new Map();
    pendingUnreadKeysBySender.set(mapKey, keyMap);
  }
  for (const k of keys) {
    if (k?.id && !k.fromMe) {
      keyMap.set(k.id, k);
    }
  }
  while (keyMap.size > 25) {
    const oldestId = keyMap.keys().next().value;
    keyMap.delete(oldestId);
  }
}

function consumeUnreadCustomerKeys(botId, canonicalId, extraKeys = []) {
  const combined = new Map();
  if (canonicalId) {
    const mapKey = `${botId}:${canonicalId}`;
    const stored = pendingUnreadKeysBySender.get(mapKey);
    if (stored) {
      for (const [id, k] of stored.entries()) combined.set(id, k);
      pendingUnreadKeysBySender.delete(mapKey);
    }
  }
  for (const k of extraKeys) {
    if (k?.id && !k.fromMe) combined.set(k.id, k);
  }
  return Array.from(combined.values());
}

function getBotLidMap(botId) {
  let entry = accountLidMaps.get(botId);
  if (!entry) {
    entry = { lidToPhone: new Map(), phoneToLid: new Map() };
    accountLidMaps.set(botId, entry);
  }
  return entry;
}

module.exports = {
  ROOT_DIR,
  AUTH_BASE_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  RUNTIME_STATE_PATH,
  INSTANCE_LOCK_PATH,
  DELETED_MSG_STORE_PATH,
  PORT,
  API_SECRET,
  ALLOWED_ORIGINS,
  WA_TRANSFER_GROUP_JID,
  GROUP_META_TTL_MS,
  DRAFT_TTL_MS,
  RECENT_FORWARD_COOLDOWN_MS,
  MODEL_LIST_CACHE_TTL_MS,
  sessions,
  startingSessions,
  botSentMessageIds,
  userConversationState,
  broadcastRuntimeState,
  accountLidMaps,
  groupMetadataCache,
  sentBotMessagesHistory,
  deletedBotMessageIds,
  pendingForwardDrafts,
  recentForwardedMessages,
  lastCustomerTurnState,
  historySyncStatusMap,
  pendingUnreadKeysBySender,
  sentMessageProtoCache,
  providerModelListCache,
  trackBotSentId,
  recordBotSentMessage,
  markBotMessageDeleted,
  setHistorySyncStatus,
  getHistorySyncStatus,
  rememberSentProto,
  getRememberedSentProto,
  createMemoryCacheStore,
  getCanonicalSenderKey,
  recordUnreadCustomerKeys,
  consumeUnreadCustomerKeys,
  getBotLidMap
};