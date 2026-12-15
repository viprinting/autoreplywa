// ============================================================================
// KONSTANTA & STATE GLOBAL TERPUSAT (window.AppState)
// ============================================================================
window.STORAGE_URL_KEY = 'wa_server_url';
window.STORAGE_SECRET_KEY = 'wa_local_server_secret';
window.ACTIVE_TAB_KEY = 'wa_dashboard_active_tab';
window.ACTIVE_BOT_KEY = 'wa_dashboard_active_bot_id';
window.STORE_CACHE_PREFIX = 'wa_store_profile_';
window.SUPABASE_CACHE_PREFIX = 'wa_supabase_cfg_';
window.DEFAULT_SUPABASE_URL = "https://fwedgihsvkbzijeprwxp.supabase.co";
window.DEFAULT_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3ZWRnaWhzdmtiemlqZXByd3hwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NTYxODksImV4cCI6MjExMTUzMjE4OX0.b-h4ZC6MBpFykivQNhT83bWAxiASMS5hGfhpCb5k6bs";

window.STORE_VARIABLES = [
  { token: '{{store_name}}', label: 'Nama Toko' },
  { token: '{{admin_name}}', label: 'Nama Admin' },
  { token: '{{store_whatsapp}}', label: 'WA Toko' },
  { token: '{{store_address}}', label: 'Alamat' },
  { token: '{{store_maps}}', label: 'Google Maps' },
  { token: '{{store_website}}', label: 'Website' },
  { token: '{{store_hours}}', label: 'Jam Buka' },
    { token: '{{store_bank}}', label: 'Bank' },
    { token: '{{store_norek}}', label: 'No. Rekening' },
    { token: '{{store_account_holder}}', label: 'Atas Nama' },
    { token: '{{store_payment_info}}', label: 'Info Rekening' }
];

window.AppState = {
  ACTIVE_BOT_ID: localStorage.getItem(window.ACTIVE_BOT_KEY) || 'bot_utama',
  SERVER_URL: '',
  SERVER_SECRET: '',
  secretPromptCancelled: false,
  isPolling: false,
  isTogglingBotEnabled: false,
  consecutivePollFailures: 0,
  accountsCache: [],
  latestBotConfig: null,
  rawLogsCache: [],
  adminQueueCache: [],
  pendingTransfersCache: [],
  currentRules: [],
  waGroupsCache: [],
  groupForwardTargets: [],
  bcCampaignsCache: [],
  contactsCount: 0,
  waContactsCache: {},
  contactPickerTarget: '',
  contactPickerSelected: [],
  openChatJid: '',
  openChatBotId: '',
  loadingChatJid: '',
  chatUserScrolledUp: false,
  UI_MODE: (localStorage.getItem('wa_dashboard_ui_mode_v1') === 'basic' ? 'basic' : 'pro'),
  chatFilterStatus: 'all',
  lastAutoSyncAtByBot: {},
  lastKnownWaStatusByBot: {},
  isAutoSyncingHistory: false,
  conversationCache: {},
  replyingToMessage: null,
  activeMessageMenuData: null
};
/* === FORM_EDIT_GUARD_V1 === */
(function () {
  if (window.FormEditGuard) return;

  const IGNORED_IDS = new Set([
    "chatSearchInput",
    "waManualReplyComposer",
    "chatFilterSelect",
    "rulesSearchInput",
    "prSearchInput",
    "prFilterSelect",
    "waContactPickerSearch",
    "accountSelect"
  ]);

  const dirtyMap = new Map();
  let lastTypingAt = 0;

  function getBotKey(el) {
    const botId = (window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama";
    return botId + "::" + el.id;
  }

  function isProtectedField(el) {
    if (!el || !el.id) return false;
    if (IGNORED_IDS.has(el.id)) return false;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return false;
    if (el.type === "file" || el.type === "hidden" || el.type === "button" || el.type === "submit") return false;
    return Boolean(el.closest(".tab-content") || el.closest("#qrSection"));
  }

  function recordField(el) {
    if (!isProtectedField(el)) return;
    lastTypingAt = Date.now();
    dirtyMap.set(getBotKey(el), {
      id: el.id,
      type: el.type || "",
      value: el.value,
      checked: Boolean(el.checked),
      updatedAt: lastTypingAt
    });
  }

  function restoreProtectedFields() {
    const activeBot = (window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama";
    const prefix = activeBot + "::";

    dirtyMap.forEach((snap, key) => {
      if (!key.startsWith(prefix)) return;
      const el = document.getElementById(snap.id);
      if (!el) return;
      if (snap.type === "checkbox" || snap.type === "radio") {
        if (el.checked !== snap.checked) el.checked = snap.checked;
      } else if (el.value !== snap.value) {
        const isFocused = document.activeElement === el;
        const sStart = isFocused ? el.selectionStart : null;
        const sEnd = isFocused ? el.selectionEnd : null;
        el.value = snap.value;
        if (isFocused && typeof sStart === "number" && typeof el.setSelectionRange === "function") {
          try { el.setSelectionRange(sStart, sEnd); } catch (_) {}
        }
      }
    });
  }

  function clearDirty(scopeBotId, containerSelector) {
    const targetBot = scopeBotId || (window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama";
    const prefix = targetBot + "::";
    Array.from(dirtyMap.keys()).forEach((key) => {
      if (!key.startsWith(prefix)) return;
      if (!containerSelector) {
        dirtyMap.delete(key);
        return;
      }
      const snap = dirtyMap.get(key);
      const el = snap ? document.getElementById(snap.id) : null;
      if (!el || el.closest(containerSelector)) {
        dirtyMap.delete(key);
      }
    });
  }

  function hasActiveEdit() {
    const activeEl = document.activeElement;
    if (isProtectedField(activeEl)) return true;
    const activeBot = (window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama";
    const prefix = activeBot + "::";
    for (const key of dirtyMap.keys()) {
      if (key.startsWith(prefix)) return true;
    }
    return Date.now() - lastTypingAt < 2500;
  }

  document.addEventListener("focusin", (e) => {
    if (isProtectedField(e.target) && !dirtyMap.has(getBotKey(e.target))) {
      recordField(e.target);
    }
  }, true);

  document.addEventListener("input", (e) => {
    recordField(e.target);
  }, true);

  document.addEventListener("change", (e) => {
    recordField(e.target);
  }, true);

  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form && form.closest(".container")) {
      e.preventDefault();
    }
  }, true);

  document.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest("button");
    if (!btn) return;
    if (btn.classList.contains("success") || /simpan|perbarui|tautkan|mulai kirim/i.test(btn.textContent || "")) {
      const tab = btn.closest(".tab-content");
      clearDirty(null, tab ? "#" + tab.id : null);
    }
  }, true);

  window.FormEditGuard = {
    recordField,
    restoreProtectedFields,
    clearDirty,
    hasActiveEdit,
    isProtectedField
  };
})();

/* === WA_MSG_ACTIONS_STATE_V1 === */
window.setWaReplyTarget = function (msgData) {
  if (!window.AppState) return;
  window.AppState.replyingToMessage = msgData && typeof msgData === 'object' ? { ...msgData } : null;
  if (typeof window.syncWaReplyBannerUI === 'function') {
    window.syncWaReplyBannerUI();
  }
};

window.clearWaReplyTarget = function () {
  if (!window.AppState) return;
  window.AppState.replyingToMessage = null;
  if (typeof window.syncWaReplyBannerUI === 'function') {
    window.syncWaReplyBannerUI();
  }
};