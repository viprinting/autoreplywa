// Shared dependencies & runtime state untuk seluruh sub-modul messageHandler
const { applyDynamicStoreAndRoleConfig } = require('../utils/dynamicStoreRoleContext');
const autoSaveContactSvc = require('./autoSaveContactService');
const fs = require('fs');
const { downloadMediaMessage, downloadContentFromMessage } = require('@whiskeysockets/baileys');
const dbStore = require('../../database');
const {
  sessions,
  botSentMessageIds,
  userConversationState,
  getCanonicalSenderKey
} = require('../state');
const {
  applyReplyVariables,
  parsePrefixList,
  matchAndStripPrefix,
  normalizePhoneNumber,
  parsePhoneList,
  registerLidPhonePair,
  lookupStoredPhoneForLid,
  unwrapMessageContent,
  isCurrentlyOffHours
} = require('../utils/helpers');
const { generateAIReply } = require('../services/aiService');
const {
  updateProductPrice,
  addCatalogProducts,
  deleteCatalogProducts,
  buildDirectCatalogReply,
  resolveProductImagesForSending,
  syncAllSupabaseTablesToLocal,
  syncSupabaseTableToLocal,
  getCatalogProducts,
  buildDirectPriceCalculationReply,
  buildDirectDailyFinanceReport
} = require('../services/supabaseService');
const { sendBotText, sendBotMedia, listJoinedGroups, revokeBotMessageById, startTypingIndicator } = require('../services/baileysService');
const { sentBotMessagesHistory, deletedBotMessageIds } = require('../state');
const { processMediaMessage: defaultProcessMediaMessage } = require('../services/mediaService');
const qrisSvc = require('../services/qrisService');
const { handleAdminNotaReply } = require('../services/notaService');
const cashierSvc = require('../services/cashierRpcService');
const historySyncSvc = require('../services/historySyncService');
const { saveImageBufferToLocal, saveImageSourceToLocal, formatMessageWithImages } = require('../utils/chatMediaStore');
const { syncUnsavedContactToSupabase } = require('../services/contactSyncSupabase');
const { extractMessageWithReply } = require('../utils/replyReader');
const normalizePhone = normalizePhoneNumber;
// ============================================================================
// HELPER CENTANG BIRU (READ RECEIPT) UNTUK PESAN YANG SUDAH DIBALAS
// ============================================================================
const pendingUnreadMsgKeys = new Map();
const INDO_CHAT_SLANG_MAP = {
  brapa: 'berapa',
  brp: 'berapa',
  lma: 'lama',
  dikerja: 'dikerjakan pengerjaan',
  krja: 'kerja pengerjaan',
  ngerjain: 'mengerjakan pengerjaan',
  dikerjain: 'dikerjakan pengerjaan',
  slesai: 'selesai',
  slsai: 'selesai',
  sls: 'selesai',
  kelar: 'selesai',
  rampung: 'selesai',
  kpn: 'kapan',
  klo: 'kalau',
  klau: 'kalau',
  kl: 'kalau',
  klw: 'kalau',
  sy: 'saya',
  sya: 'saya',
  aq: 'saya',
  aku: 'saya',
  psn: 'pesan',
  pesen: 'pesan',
  und: 'undangan',
  undngn: 'undangan',
  hrg: 'harga',
  hrga: 'harga',
  cth: 'contoh',
  cntoh: 'contoh',
  gmbr: 'gambar',
  gbr: 'gambar',
  bnyk: 'banyak',
  byk: 'banyak',
  cpt: 'cepat',
  cepet: 'cepat',
  bs: 'bisa',
  bsa: 'bisa',
  yg: 'yang',
  utk: 'untuk',
  dgn: 'dengan',
  dg: 'dengan',
  dmn: 'dimana',
  dmna: 'dimana',
  almt: 'alamat',
  rek: 'rekening',
  norek: 'rekening',
  tf: 'transfer',
  trf: 'transfer',
  sdh: 'sudah',
  udh: 'sudah',
  dah: 'sudah',
  blm: 'belum',
  blom: 'belum',
  gk: 'tidak',
  gak: 'tidak',
  ga: 'tidak',
  tdk: 'tidak',
  enggak: 'tidak',
  jg: 'juga',
  jga: 'juga',
  hr: 'hari',
  mgg: 'minggu',
  mggu: 'minggu',
  bln: 'bulan'
};
const QUESTION_INTENT_SPECS = [
  {
    intent: 'estimasi_waktu',
    queryRegex: /\b(?:berapa\s+lama|lama\s+(?:kerja|pengerjaan|dikerjakan|proses|jadi|selesai)|kapan\s+(?:selesai|jadi|bisa\s+jadi|ambil|diambil)|estimasi\s+(?:waktu|selesai|jadi|pengerjaan|kerja)|berapa\s+hari\s+(?:jadi|selesai|pengerjaan|dikerjakan)|proses\s+berapa\s+hari)\b/i,
    ruleHints: ['lama pengerjaan', 'estimasi pengerjaan', 'waktu pengerjaan', 'reguler', 'express', 'hari kerja', 'berapa hari']
  },
  {
    intent: 'harga_katalog',
    queryRegex: /\b(?:berapa\s+harga|daftar\s+harga|list\s+harga|pricelist|price\s*list|kisaran\s+harga|mulai\s+harga|katalog)\b/i,
    ruleHints: ['daftar harga', 'katalog', 'harga', 'pricelist']
  },
  {
    intent: 'contoh_foto',
    queryRegex: /\b(?:contoh|foto|gambar|sampel|sample|model|desain)\b/i,
    ruleHints: ['contoh', 'foto', 'gambar', 'model', 'katalog']
  },
  {
    intent: 'lokasi_alamat',
    queryRegex: /\b(?:alamat|lokasi|dimana|di\s+mana|maps|google\s+maps|jam\s+(?:buka|tutup|operasional)|buka\s+jam|tutup\s+jam)\b/i,
    ruleHints: ['alamat', 'lokasi', 'maps', 'jam operasional', 'buka']
  },
  {
    intent: 'pembayaran',
    queryRegex: /\b(?:rekening|transfer|qris|bayar|pembayaran|dp|uang\s+muka|lunas|pelunasan)\b/i,
    ruleHints: ['rekening', 'transfer', 'qris', 'pembayaran', 'bca', 'bri', 'mandiri', 'bsi']
  },
  {
    intent: 'cara_pesan',
    queryRegex: /\b(?:cara\s+(?:pesan|order|pemesanan)|format\s+order|gimana\s+(?:pesan|order)|bagaimana\s+(?:pesan|order))\b/i,
    ruleHints: ['cara pesan', 'cara order', 'format order', 'pemesanan']
  }
];
const lastDiscussedProducts = new Map();
const lastForwardBatch = new Map();
const recentSentBotKeys = new Map();
const alarmSvc = require('../services/alarmService');
const adminMenuSessions = new Map();
const _origMenuSet = adminMenuSessions.set.bind(adminMenuSessions);
const _origMenuGet = adminMenuSessions.get.bind(adminMenuSessions);
const DYNAMIC_ADMIN_FILE = require('path').join(__dirname, '..', '..', 'data', 'dynamic-admin-sessions.json');
const DYNAMIC_ADMIN_TTL_MS = 24 * 60 * 60 * 1000;
let dynamicAdminSessions = null;
const pendingAdminPasswordAuth = new Map();
const ADMIN_PASSWORD_CHALLENGE_TTL_MS = 3 * 60 * 1000;
// ============================================================================
// HANDLER UTAMA PESAN MASUK BAILEYS (messages.upsert)
// ============================================================================
const pendingRuleFollowups = new Map();
const pendingCustomerDebounce = new Map();
// conversationKey -> { timer, texts, msgs, ctx }
const recentAdminEscalations = new Map();
// conversationKey -> timestampMs

const CUSTOMER_MESSAGE_DEBOUNCE_MS = 3500;
const INDEFINITE_TAKEOVER_MINUTES = 525600;
const DEFAULT_OFF_HOURS_GREETING_TEMPLATE = "Halo Kak *{nama}*, {salam}! Terima kasih telah menghubungi *{nama_toko}* 😊\n\nSaat ini kami sedang di luar jam operasional, namun Kakak tetap bisa menanyakan informasi produk, daftar harga, atau detail pemesanan langsung di chat ini ya Kak.\nUntuk melihat katalog lengkap kami, silakan kunjungi: {web_toko}\n\nKami siap membantu! 🙏";
const OFF_HOURS_ADMIN_HANDOFF_NOTICE = "Saat ini kami sedang di luar jam operasional (Jam buka: {jam_operasional} WITA). Pesan yang diteruskan ke Admin akan segera direspon saat Admin online atau pada jam buka nanti, namun Kakak tetap bisa berkonsultasi maupun menanyakan detail produk & harga di chat ini ya. 🙏";
const offHoursLastSentMap = new Map();
const groupSubjectCache = new Map();
const ESCALATED_GROUP_FORWARDS_FILE=require('path').join(__dirname,'..','..','data','escalated-group-forwards.json');
let escalatedGroupForwardsCache=null;
const pathModOffline = require('path');
const OFFLINE_ADMIN_REPLY_FILE = pathModOffline.join(__dirname, '..', '..', 'data', 'offline-admin-replies.json');
const OFFLINE_MAX_AGE_SEC = 24 * 3600;
const OFFLINE_SETTLE_DELAY_MS = 5000;
let directAdminReplyCache = null;
const ADMIN_STOCK_READY_REGEX =
  /\b(?:tersedia\s+semua|ready\s+semua|semua\s+(?:tersedia|ready|ada|aman)|pesanan\s+(?:tersedia|ready)|stok\s+(?:tersedia|ready|aman))\b/i;

module.exports = {
  applyDynamicStoreAndRoleConfig,
  autoSaveContactSvc,
  fs,
  downloadMediaMessage,
  downloadContentFromMessage,
  dbStore,
  sessions,
  botSentMessageIds,
  userConversationState,
  getCanonicalSenderKey,
  applyReplyVariables,
  parsePrefixList,
  matchAndStripPrefix,
  normalizePhoneNumber,
  parsePhoneList,
  registerLidPhonePair,
  lookupStoredPhoneForLid,
  unwrapMessageContent,
  isCurrentlyOffHours,
  generateAIReply,
  updateProductPrice,
  addCatalogProducts,
  deleteCatalogProducts,
  buildDirectCatalogReply,
  resolveProductImagesForSending,
  syncAllSupabaseTablesToLocal,
  syncSupabaseTableToLocal,
  getCatalogProducts,
  buildDirectPriceCalculationReply,
  buildDirectDailyFinanceReport,
  sendBotText,
  sendBotMedia,
  listJoinedGroups,
  revokeBotMessageById,
  startTypingIndicator,
  sentBotMessagesHistory,
  deletedBotMessageIds,
  defaultProcessMediaMessage,
  qrisSvc,
  handleAdminNotaReply,
  cashierSvc,
  historySyncSvc,
  saveImageBufferToLocal,
  saveImageSourceToLocal,
  formatMessageWithImages,
  syncUnsavedContactToSupabase,
  extractMessageWithReply,
  normalizePhone,
  pendingUnreadMsgKeys,
  INDO_CHAT_SLANG_MAP,
  QUESTION_INTENT_SPECS,
  lastDiscussedProducts,
  lastForwardBatch,
  recentSentBotKeys,
  alarmSvc,
  adminMenuSessions,
  _origMenuSet,
  _origMenuGet,
  DYNAMIC_ADMIN_FILE,
  DYNAMIC_ADMIN_TTL_MS,
  pendingAdminPasswordAuth,
  ADMIN_PASSWORD_CHALLENGE_TTL_MS,
  pendingRuleFollowups,
  pendingCustomerDebounce,
  recentAdminEscalations,
  CUSTOMER_MESSAGE_DEBOUNCE_MS,
  INDEFINITE_TAKEOVER_MINUTES,
  DEFAULT_OFF_HOURS_GREETING_TEMPLATE,
  OFF_HOURS_ADMIN_HANDOFF_NOTICE,
  offHoursLastSentMap,
  groupSubjectCache,
  ESCALATED_GROUP_FORWARDS_FILE,
  pathModOffline,
  OFFLINE_ADMIN_REPLY_FILE,
  OFFLINE_MAX_AGE_SEC,
  OFFLINE_SETTLE_DELAY_MS,
  ADMIN_STOCK_READY_REGEX,
  get dynamicAdminSessions() { return dynamicAdminSessions; },
  set dynamicAdminSessions(v) { dynamicAdminSessions = v; },
  get escalatedGroupForwardsCache() { return escalatedGroupForwardsCache; },
  set escalatedGroupForwardsCache(v) { escalatedGroupForwardsCache = v; },
  get directAdminReplyCache() { return directAdminReplyCache; },
  set directAdminReplyCache(v) { directAdminReplyCache = v; },
};
