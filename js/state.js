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
  { token: '{{store_hours}}', label: 'Jam Buka' }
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
  conversationCache: {}
};