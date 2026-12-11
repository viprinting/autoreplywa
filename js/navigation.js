function renderAccountSelector(accounts,currentCfg){
  const state=window.AppState,safeCfg=(currentCfg&&typeof currentCfg==='object')?currentCfg:{};
  state.accountsCache=Array.isArray(accounts)&&accounts.length>0?accounts:[{id:safeCfg.id||state.ACTIVE_BOT_ID,name:safeCfg.account_name||safeCfg.name||(state.ACTIVE_BOT_ID==='bot_utama'?'Akun Utama':state.ACTIVE_BOT_ID),status:safeCfg.status||'disconnected',waiting_count:0}];
  if(!state.accountsCache.some(a=>a.id===state.ACTIVE_BOT_ID)){state.ACTIVE_BOT_ID=state.accountsCache[0].id;try{localStorage.setItem(window.ACTIVE_BOT_KEY,state.ACTIVE_BOT_ID);}catch(_){}}
  const selectEl=document.getElementById('accountSelect');
  if(selectEl){selectEl.innerHTML=state.accountsCache.map(acc=>{const st=String(acc.status||'disconnected'),icon=st==='connected'?'🟢':(st==='qr'||st==='qr_ready')?'🟡':st==='connecting'?'🟠':'⚪',waitInfo=Number(acc.waiting_count||0)>0?` [${acc.waiting_count} antre]`:'',label=acc.name||acc.account_name||acc.id;return `<option value="${escapeHtml(acc.id)}">${icon} ${escapeHtml(label)} (${escapeHtml(acc.id)})${waitInfo}</option>`;}).join('');if(selectEl.value!==state.ACTIVE_BOT_ID)selectEl.value=state.ACTIVE_BOT_ID;}
  const connectedCount=state.accountsCache.filter(a=>a.status==='connected').length,summaryEl=document.getElementById('multiAccountSummaryPill');
  if(summaryEl)summaryEl.textContent=`${connectedCount}/${state.accountsCache.length} Akun WA Aktif`;
  const activeAcc=state.accountsCache.find(a=>a.id===state.ACTIVE_BOT_ID)||state.accountsCache[0],activeName=activeAcc?.name||activeAcc?.account_name||safeCfg.account_name||state.ACTIVE_BOT_ID,statusPill=document.getElementById('accountStatusPill'),headerSubEl=document.getElementById('activeAccountHeaderSub'),currentStatus=String(safeCfg.status||activeAcc?.status||'disconnected');
  if(statusPill&&headerSubEl){if(currentStatus==='connected'){statusPill.className='sync-pill ok';statusPill.textContent='🟢 Terhubung';headerSubEl.style.color='#16a34a';headerSubEl.textContent=`● Akun ID: ${state.ACTIVE_BOT_ID} • WhatsApp Terhubung ke Server & SQLite Laptop`;}else if(currentStatus==='qr'||currentStatus==='qr_ready'){statusPill.className='sync-pill ai';statusPill.textContent='🟡 Menunggu Scan QR';headerSubEl.style.color='#d97706';headerSubEl.textContent=`● Akun ID: ${state.ACTIVE_BOT_ID} • Menunggu Scan QR (Pengaturan Dashboard Tetap Aktif)`;}else if(currentStatus==='connecting'){statusPill.className='sync-pill ai';statusPill.textContent='🟠 Menghubungkan...';headerSubEl.style.color='#d97706';headerSubEl.textContent=`● Akun ID: ${state.ACTIVE_BOT_ID} • Sedang Menghubungkan Sesi WhatsApp...`;}else{statusPill.className='sync-pill danger';statusPill.textContent='⚪ Terputus';headerSubEl.style.color='#64748b';headerSubEl.textContent=`● Akun ID: ${state.ACTIVE_BOT_ID} • WhatsApp Terputus (Pengaturan Database Tetap Aktif)`;}}
  const qrHeading=document.getElementById('qrAccountHeading');if(qrHeading)qrHeading.textContent=`Hubungkan WhatsApp — ${activeName}`;
  const headerTitle=document.getElementById('activeAccountHeaderTitle');if(headerTitle)headerTitle.textContent=`WhatsApp Bot & Broadcast — ${activeName}`;
  const storeHeading=document.getElementById('storeTabHeading');if(storeHeading)storeHeading.textContent=`🏪 Data Toko / Usaha — ${activeName}`;
  const storeBadge=document.getElementById('storeAccountBadge');if(storeBadge)storeBadge.textContent=`Akun: ${state.ACTIVE_BOT_ID}`;
  const btnDelete=document.getElementById('btnDeleteAccount');if(btnDelete)btnDelete.classList.toggle('hidden',state.ACTIVE_BOT_ID==='bot_utama');
}
function focusFeatureCard(targetId){if(!targetId)return;const el=document.getElementById(targetId);if(!el)return;el.classList.remove('hidden');el.scrollIntoView({behavior:'smooth',block:'start'});el.style.transition='box-shadow 0.25s ease';const prev=el.style.boxShadow;el.style.boxShadow='0 0 0 2px #38bdf8';setTimeout(()=>{el.style.boxShadow=prev||'';},900);}
function switchTab(tabId){const validTab=document.getElementById(tabId)?tabId:'tab-chat';document.querySelectorAll('.tab-btn').forEach(b=>{const m=b.dataset.tab===validTab;b.classList.toggle('active',m);b.setAttribute('aria-selected',m?'true':'false');});document.querySelectorAll('.tab-content').forEach(s=>{const m=s.id===validTab;s.classList.toggle('active',m);s.classList.toggle('hidden',!m);});try{localStorage.setItem(window.ACTIVE_TAB_KEY,validTab);}catch(_){}renderFeatureSidebar(validTab);refreshAllStoreLivePreviews();if(validTab==='tab-store'&&typeof window.renderPricingTab==='function')window.renderPricingTab();if(validTab==='tab-groups'){if(typeof window.ensureWaGroupsLoaded==='function')window.ensureWaGroupsLoaded();else{if(typeof window.populateWaGroupsSelect==='function')window.populateWaGroupsSelect();if(typeof window.renderGroupForwardTargets==='function')window.renderGroupForwardTargets();}}}
function countUniqueChatContacts(rawLogs) {
  const logs = Array.isArray(rawLogs) ? rawLogs : [];
  const keys = new Set();
  for (const row of logs) {
    if (!row) continue;
    if (typeof window.getContactGroupKey === 'function') {
      keys.add(window.getContactGroupKey(row));
    } else {
      const j = String(row.sender_jid || '').trim();
      const d = String(row.sender_number || j)
        .replace(/@s\.whatsapp\.net$/i, '')
        .replace(/@lid$/i, '')
        .replace(/@g\.us$/i, '')
        .replace(/\D/g, '');
      keys.add(d || j || 'unknown');
    }
  }
  return keys.size;
}

function renderFeatureSidebar(activeTabId) {
  const container = document.getElementById('featureSidebarList');
  if (!container) return;
  const state = window.AppState;
  const currentTab = activeTabId || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
  const cfg = state.latestBotConfig && typeof state.latestBotConfig === 'object' ? state.latestBotConfig : {};
  const uniqueChatCount = countUniqueChatContacts(state.rawLogsCache);
  const nowNavMs = Date.now();
  const adminQueueCount = Array.isArray(state.adminQueueCache)
    ? state.adminQueueCache.filter(
        (q) => q && (q.needs_reply !== false || Number(q.paused_until || 0) > nowNavMs)
      ).length
    : document.querySelectorAll('#adminQueueList > .queue-item').length;
  const transferCount = Array.isArray(state.pendingTransfersCache)
    ? state.pendingTransfersCache.length
    : document.querySelectorAll('#heldTransfersList > .queue-item').length;
  const groupCount = Array.isArray(state.groupForwardTargets) ? state.groupForwardTargets.length : 0;
  const hasOffHours = Boolean(String(cfg.off_hours_reply || '').trim());

  const sidebarMap = {
    'tab-chat': [
      { label: '💬 Riwayat Chat', target: 'chatHistoryCard', badge: `${uniqueChatCount}`, badgeClass: 'ok' },
      { label: '🙋 Antrean Admin', target: 'adminQueueCard', badge: `${adminQueueCount}`, badgeClass: adminQueueCount > 0 ? 'ai' : 'ok' },
      { label: '🧾 Bukti Transfer', target: 'heldTransfersCard', badge: `${transferCount}`, badgeClass: transferCount > 0 ? 'ai' : 'ok' }
    ],
    'tab-rules': [
      { label: '⚡ Daftar Aturan', target: 'rulesListCard', badge: `${(state.currentRules || []).length}`, badgeClass: 'ok' },
      { label: '➕ Form Auto-Reply', target: 'ruleFormCard', badge: '', badgeClass: 'ok' }
    ],
    'tab-groups': [
      { label: '🤖 Balasan Bot di Grup', target: 'groupReplySettingsCard', badge: cfg.allow_group_reply ? 'AKTIF' : 'OFF', badgeClass: cfg.allow_group_reply ? 'ok' : 'danger' },
      { label: '📣 Teruskan ke Grup', target: 'groupForwardCard', badge: `${groupCount}`, badgeClass: 'ok' }
    ],
    'tab-ai': [
      { label: '🤖 Status & Model AI', target: 'aiConfigCard', badge: cfg.ai_enabled ? 'AKTIF' : 'OFF', badgeClass: cfg.ai_enabled ? 'ok' : 'danger' },
      { label: '📚 Knowledge & Prompt', target: 'aiPromptCard', badge: '', badgeClass: 'ok' }
    ],
    'tab-store': [
      { label: '🏪 Profil & Alamat Toko', target: 'storeProfileCard', badge: '', badgeClass: 'ok' },
      { label: '🏷️ Harga & Promo', target: 'storePricingCard', badge: `${((state.pricingConfigCache?.rules) || []).length + Object.keys(state.pricingConfigCache?.productOverrides || {}).length}`, badgeClass: 'ai' },
      { label: '⏰ Luar Jam Kerja', target: 'offHoursCard', badge: hasOffHours ? 'ON' : 'OFF', badgeClass: hasOffHours ? 'ok' : 'danger' },
      { label: '🚫 Nomor Dikecualikan', target: 'excludedNumbersCard', badge: '', badgeClass: 'ok' },
      { label: '✍️ Footer Pesan Bot', target: 'botFooterCard', badge: cfg.bot_footer_enabled ? 'ON' : 'OFF', badgeClass: cfg.bot_footer_enabled ? 'ok' : 'danger' }
    ],
    'tab-broadcast': [
      { label: '📢 Buat Broadcast', target: 'broadcastFormCard', badge: '', badgeClass: 'ok' },
      { label: '📋 Riwayat Kampanye', target: 'broadcastListCard', badge: `${(state.bcCampaignsCache || []).length}`, badgeClass: 'ok' }
    ],
    'tab-profile': [
      { label: '👤 Profil & Username', target: 'profileAccountCard', badge: '', badgeClass: 'ok' },
      { label: '🔑 Ubah Password', target: 'profilePasswordCard', badge: '', badgeClass: 'ok' },
      { label: '🗄️ Supabase Akun WA', target: 'profileBotSupabaseCard', badge: '', badgeClass: 'ok' },
      { label: '📱 Akun WA Terdaftar', target: 'profileBotsCard', badge: '', badgeClass: 'ok' }
    ]
  };

  const items = sidebarMap[currentTab] || sidebarMap['tab-chat'] || [];
  container.innerHTML = items
    .map(
      (item) =>
        `<button type="button" class="sidebar-feature-btn" onclick="focusFeatureCard('${item.target}')"><span>${escapeHtml(item.label)}</span>${item.badge !== '' ? `<span class="sync-pill ${item.badgeClass || 'ok'}">${escapeHtml(item.badge)}</span>` : ''}</button>`
    )
    .join('');
}

async function switchAccount(newBotId) {
  const cleanId = String(newBotId || '').trim();
  const state = window.AppState;
  if (!cleanId || cleanId === state.ACTIVE_BOT_ID) return;

  if (window.FormEditGuard && typeof window.FormEditGuard.clearDirty === 'function') {
    window.FormEditGuard.clearDirty();
  }

  state.ACTIVE_BOT_ID = cleanId;
  try {
    localStorage.setItem(window.ACTIVE_BOT_KEY, state.ACTIVE_BOT_ID);
  } catch (_) {}

  state.SERVER_URL = getAccountServerUrl(state.ACTIVE_BOT_ID);
  state.SERVER_SECRET = getAccountServerSecret(state.ACTIVE_BOT_ID);
  state.secretPromptCancelled = false;
  state.consecutivePollFailures = 0;
  state.isPolling = false;
  state.latestBotConfig = null;
  window.currentBotConfig = null;
  state.openChatJid = '';
  state.openChatBotId = cleanId;
  state.chatUserScrolledUp = false;
  state.rawLogsCache = [];
  state.adminQueueCache = [];
  state.pendingTransfersCache = [];
  state.currentRules = [];
  state.waGroupsCache = [];
  state.groupForwardTargets = [];
  state.bcCampaignsCache = [];
  state.pricingProductsCache = [];
  state.pricingConfigCache = null;

  const badge = document.getElementById('serverConnBadge');
  if (badge) {
    badge.style.color = '#fbbf24';
    badge.textContent = `Memuat akun "${state.ACTIVE_BOT_ID}"...`;
  }

  if (typeof window.pollState === 'function') {
    await window.pollState(true);
  }
  if (typeof window.renderMasterSelectedUserProfile === 'function') {
    await window.renderMasterSelectedUserProfile(true);
  }
  const activeTab = state.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
  if (activeTab === 'tab-store' && typeof window.loadPricingConfig === 'function') {
    await window.loadPricingConfig(true);
  }
}
Object.assign(window,{renderAccountSelector,focusFeatureCard,switchTab,renderFeatureSidebar,switchAccount});
(function(){const q=String.fromCharCode(39),Q=String.fromCharCode(34),defMap={'tab-chat':'chatHistoryCard','tab-rules':'rulesListCard','tab-groups':'groupReplySettingsCard','tab-ai':'aiConfigCard','tab-store':'storeProfileCard','tab-broadcast':'broadcastFormCard',
      'tab-profile': 'profileAccountCard'};function syncTabFeatureCards(targetId, explicitTab) {
  const a = (window.AppState = window.AppState || {});
  if (!a.activeFeatureByTab) a.activeFeatureByTab = {};
  const tEl = targetId ? document.getElementById(targetId) : null;
  const tabId =
    explicitTab ||
    (tEl && tEl.closest('.tab-content') ? tEl.closest('.tab-content').id : '') ||
    a.ACTIVE_TAB ||
    localStorage.getItem(window.ACTIVE_TAB_KEY) ||
    'tab-chat';
  a.ACTIVE_TAB = tabId;
  const tabEl = document.getElementById(tabId);
  if (!tabEl) return;
  const cards = Array.from(tabEl.querySelectorAll(':scope > .card'));
  if (!cards.length) return;

  let id = targetId || a.activeFeatureByTab[tabId] || defMap[tabId] || cards[0].id;
  const el = document.getElementById(id);
  if (el) {
    if (el.getAttribute('data-feature-group')) {
      id = el.getAttribute('data-feature-group');
    } else {
      const parentTopCard = cards.find((c) => c !== el && c.contains(el));
      if (parentTopCard && parentTopCard.id) {
        id = parentTopCard.id;
      }
    }
  }
  if (!document.getElementById(id)) id = defMap[tabId] || cards[0].id;
  a.activeFeatureByTab[tabId] = id;

  cards.forEach((c) => c.classList.toggle('hidden', c.id !== id && c.getAttribute('data-feature-group') !== id));
  document.querySelectorAll('#featureSidebarList .sidebar-feature-btn').forEach((b) => {
    const oc = b.getAttribute('onclick') || '';
    b.classList.toggle('active', oc.includes(q + id + q) || oc.includes(Q + id + Q));
  });
  if (tabId === 'tab-chat') {
    if (typeof window.refreshBasicChatSubnavBar === 'function') {
      window.refreshBasicChatSubnavBar();
    }
    if (typeof window.syncWaShellViewportHeight === 'function') {
      requestAnimationFrame(window.syncWaShellViewportHeight);
    }
  }
}const pRender=window.renderFeatureSidebar,pSwitch=window.switchTab;window.focusFeatureCard=function(t,tab){const tEl=document.getElementById(t),rTab=tab||(tEl&&tEl.closest('.tab-content')?tEl.closest('.tab-content').id:'')||window.AppState?.ACTIVE_TAB||localStorage.getItem(window.ACTIVE_TAB_KEY);if(rTab&&window.AppState?.ACTIVE_TAB!==rTab&&pSwitch)pSwitch(rTab);syncTabFeatureCards(t,rTab);if(t==='groupForwardCard'&&typeof window.ensureWaGroupsLoaded==='function')window.ensureWaGroupsLoaded();const tabEl=document.getElementById(rTab);if(tEl&&tEl.getAttribute('data-feature-group'))tEl.scrollIntoView({behavior:'smooth',block:'start'});else if(tabEl){const y=Math.max(0,tabEl.getBoundingClientRect().top+window.scrollY-72);if(window.scrollY>y+10)window.scrollTo({top:y,behavior:'smooth'});}};window.renderFeatureSidebar=function(tab){if(pRender)pRender.apply(this,arguments);syncTabFeatureCards(null,tab||window.AppState?.ACTIVE_TAB||localStorage.getItem(window.ACTIVE_TAB_KEY));};window.switchTab=function(tab){if(pSwitch)pSwitch.apply(this,arguments);syncTabFeatureCards(null,tab);};window.syncTabFeatureCards=syncTabFeatureCards;window.syncStoreFeatureCards=t=>syncTabFeatureCards(t,'tab-store');document.addEventListener('DOMContentLoaded',()=>syncTabFeatureCards(null,localStorage.getItem(window.ACTIVE_TAB_KEY)||'tab-chat'));})();

/* === MASTER_NAV_PROFILE_HOOK_V1 === */
(function () {
  const origSwitchTab = window.switchTab;
  if (typeof origSwitchTab === "function" && !window.__MASTER_NAV_HOOKED__) {
    window.__MASTER_NAV_HOOKED__ = true;
    window.switchTab = function wrappedSwitchTab(tabId) {
      const res = origSwitchTab.apply(this, arguments);
      if (tabId === "tab-profile" && typeof window.renderUserProfileTab === "function") {
        window.renderUserProfileTab(false);
      }
      return res;
    };
  }
})();

/* === DASHBOARD_UI_MODE_BASIC_PRO_V1 === */
(function () {
  if (window.__DASHBOARD_UI_MODE_INSTALLED__) return;
  window.__DASHBOARD_UI_MODE_INSTALLED__ = true;

  const MODE_KEY = 'wa_dashboard_ui_mode_v1';
  window.DASHBOARD_UI_MODE_KEY = MODE_KEY;

  const movedElements = [];
  let containerObserver = null;

  function ensureBasicSettingsHost() {
    let host = document.getElementById('basicSettingsHost');
    if (host) return host;
    const tabChat = document.getElementById('tab-chat');
    if (!tabChat) return null;
    let card = document.getElementById('basicSettingsCard');
    if (!card) {
      card = document.createElement('div');
      card.id = 'basicSettingsCard';
      card.className = 'card hidden';
      card.innerHTML = '<div class="card-header"><h3>⚙️ Pengaturan Akun, Engine &amp; Koneksi</h3><span class="sync-pill ok">Mode Basic</span></div><div id="basicSettingsHost"></div>';
      tabChat.appendChild(card);
    }
    host = document.getElementById('basicSettingsHost');
    return host;
  }

  function moveElementToBasicHost(el, host) {
    if (!el || !host || el.parentNode === host) return;
    if (!el.__basicPlaceholder && el.parentNode) {
      const ph = document.createComment('basic-mode-placeholder');
      el.parentNode.insertBefore(ph, el);
      el.__basicPlaceholder = ph;
      movedElements.push(el);
    }
    host.appendChild(el);
  }

  function collectAndMovePreDashboardNodes() {
    const host = ensureBasicSettingsHost();
    if (!host) return;

    const serverBar = document.querySelector('body > .server-bar');
    if (serverBar) {
      moveElementToBasicHost(serverBar, host);
    }

    const container = document.querySelector('.container');
    const dash = document.getElementById('dashboardSection');
    if (container && dash) {
      const children = Array.from(container.children);
      for (const child of children) {
        if (child === dash) break;
        moveElementToBasicHost(child, host);
      }
    }
  }

  function restoreMovedElements() {
    while (movedElements.length > 0) {
      const el = movedElements.pop();
      const ph = el && el.__basicPlaceholder;
      if (el && ph && ph.parentNode) {
        ph.parentNode.insertBefore(el, ph);
        ph.parentNode.removeChild(ph);
      }
      if (el) {
        delete el.__basicPlaceholder;
      }
    }
  }

  function startContainerObserver() {
    if (containerObserver) return;
    const container = document.querySelector('.container');
    if (!container || typeof MutationObserver === 'undefined') return;
    containerObserver = new MutationObserver(() => {
      if (getDashboardUiMode() === 'basic') {
        collectAndMovePreDashboardNodes();
      }
    });
    containerObserver.observe(container, { childList: true });
  }

  function stopContainerObserver() {
    if (containerObserver) {
      containerObserver.disconnect();
      containerObserver = null;
    }
  }

  function syncBasicModeLayout(isBasic) {
    if (isBasic) {
      collectAndMovePreDashboardNodes();
      startContainerObserver();
    } else {
      stopContainerObserver();
      restoreMovedElements();
    }
  }

  function getDashboardUiMode() {
    try {
      const saved = localStorage.getItem(MODE_KEY);
      return saved === 'basic' ? 'basic' : 'pro';
    } catch (_) {
      return window.AppState?.UI_MODE === 'basic' ? 'basic' : 'pro';
    }
  }

  function syncUiModeButtons(mode) {
    const isBasic = mode === 'basic';
    document.documentElement.classList.toggle('ui-mode-basic', isBasic);
    if (document.body) {
      document.body.classList.toggle('ui-mode-basic', isBasic);
    }
    const btnBasic = document.getElementById('btnUiModeBasic');
    const btnPro = document.getElementById('btnUiModePro');
    if (btnBasic) {
      btnBasic.classList.toggle('active', isBasic);
      btnBasic.setAttribute('aria-pressed', isBasic ? 'true' : 'false');
    }
    if (btnPro) {
      btnPro.classList.toggle('active', !isBasic);
      btnPro.setAttribute('aria-pressed', !isBasic ? 'true' : 'false');
    }
  }

  function setDashboardUiMode(mode, options = {}) {
    const nextMode = mode === 'basic' ? 'basic' : 'pro';
    window.AppState = window.AppState || {};
    window.AppState.UI_MODE = nextMode;

    try {
      localStorage.setItem(MODE_KEY, nextMode);
    } catch (_) {}

    syncUiModeButtons(nextMode);
    syncBasicModeLayout(nextMode === 'basic');

    if (nextMode === 'basic') {
      if (typeof window.switchTab === 'function') {
        window.switchTab('tab-chat');
      }
      if (typeof window.syncTabFeatureCards === 'function') {
        const activeChatCard = window.AppState?.activeFeatureByTab?.['tab-chat'] || 'chatHistoryCard';
        window.syncTabFeatureCards(activeChatCard, 'tab-chat');
      }
    } else {
      if (window.AppState?.activeFeatureByTab?.['tab-chat'] === 'basicSettingsCard') {
        window.AppState.activeFeatureByTab['tab-chat'] = 'chatHistoryCard';
      }
      if (!options.silent) {
        const savedTab = localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
        if (typeof window.switchTab === 'function') {
          window.switchTab(savedTab);
        }
      }
    }

    if (typeof window.refreshBasicChatSubnavBar === 'function') {
      window.refreshBasicChatSubnavBar();
    }

    try {
      window.dispatchEvent(new CustomEvent('wa:ui-mode-changed', { detail: { mode: nextMode } }));
    } catch (_) {}
  }

  function initDashboardUiMode() {
    const current = getDashboardUiMode();
    setDashboardUiMode(current, { silent: true });
  }

  const prevSwitchTab = window.switchTab;
  if (typeof prevSwitchTab === 'function') {
    window.switchTab = function modeGuardedSwitchTab(tabId) {
      const mode = getDashboardUiMode();
      const effectiveTab = mode === 'basic' ? 'tab-chat' : tabId;
      return prevSwitchTab.call(this, effectiveTab);
    };
  }

  window.getDashboardUiMode = getDashboardUiMode;
  window.setDashboardUiMode = setDashboardUiMode;
  window.initDashboardUiMode = initDashboardUiMode;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDashboardUiMode);
  } else {
    initDashboardUiMode();
  }
})();

/* === WA_MOBILE_HARDWARE_BACK_HANDLER_START === */
(function initWaMobileBackNavigation() {
  if (window.__waMobileBackNavInitialized) return;
  window.__waMobileBackNavInitialized = true;

  let isHandlingPopState = false;
  let ignoreNextPopState = false;

  function isMobileViewport() {
    return window.innerWidth <= 768;
  }

  function hasOpenChatThread() {
    const state = window.AppState || {};
    return Boolean(
      state.openChatJid ||
      document.documentElement.classList.contains('wa-mobile-thread-open') ||
      document.querySelector('.wa-shell.has-open-chat')
    );
  }

  function getActiveChatSubCard() {
    const state = window.AppState || {};
    return state.activeFeatureByTab?.['tab-chat'] || 'chatHistoryCard';
  }

  function pushOrReplaceViewState(viewName, extra) {
    if (isHandlingPopState || !isMobileViewport()) return;
    try {
      const nextState = Object.assign({ waView: viewName }, extra || {});
      if (window.history.state && window.history.state.waView === viewName) {
        window.history.replaceState(nextState, '');
      } else {
        window.history.pushState(nextState, '');
      }
    } catch (_) {}
  }

  function wrapNavigationFunctions() {
    if (typeof window.openWhatsAppChat === 'function' && !window.openWhatsAppChat.__waBackWrapped) {
      const origOpen = window.openWhatsAppChat;
      const wrappedOpen = function (...args) {
        const res = origOpen.apply(this, args);
        pushOrReplaceViewState('thread', { jid: args[0] || '' });
        return res;
      };
      wrappedOpen.__waBackWrapped = true;
      window.openWhatsAppChat = wrappedOpen;
    }

    if (typeof window.closeWhatsAppChat === 'function' && !window.closeWhatsAppChat.__waBackWrapped) {
      const origClose = window.closeWhatsAppChat;
      const wrappedClose = function (...args) {
        const res = origClose.apply(this, args);
        if (!isHandlingPopState && window.history.state?.waView === 'thread') {
          try {
            ignoreNextPopState = true;
            window.history.back();
          } catch (_) {
            ignoreNextPopState = false;
          }
        }
        return res;
      };
      wrappedClose.__waBackWrapped = true;
      window.closeWhatsAppChat = wrappedClose;
    }

    if (typeof window.focusFeatureCard === 'function' && !window.focusFeatureCard.__waBackWrapped) {
      const origFocus = window.focusFeatureCard;
      const wrappedFocus = function (cardId, tabId, ...rest) {
        const res = origFocus.apply(this, [cardId, tabId, ...rest]);
        const targetTab = tabId || 'tab-chat';
        if (targetTab === 'tab-chat') {
          if (cardId && cardId !== 'chatHistoryCard') {
            pushOrReplaceViewState('subtab', { cardId });
          } else if (!isHandlingPopState && window.history.state?.waView === 'subtab') {
            try {
              ignoreNextPopState = true;
              window.history.back();
            } catch (_) {
              ignoreNextPopState = false;
            }
          }
        }
        return res;
      };
      wrappedFocus.__waBackWrapped = true;
      window.focusFeatureCard = wrappedFocus;
    }

    if (typeof window.setWaChatFilter === 'function' && !window.setWaChatFilter.__waBackWrapped) {
      const origFilter = window.setWaChatFilter;
      const wrappedFilter = function (filterVal, ...rest) {
        const res = origFilter.apply(this, [filterVal, ...rest]);
        if (filterVal && filterVal !== 'all') {
          pushOrReplaceViewState('filter', { filterVal });
        } else if (!isHandlingPopState && window.history.state?.waView === 'filter') {
          try {
            ignoreNextPopState = true;
            window.history.back();
          } catch (_) {
            ignoreNextPopState = false;
          }
        }
        return res;
      };
      wrappedFilter.__waBackWrapped = true;
      window.setWaChatFilter = wrappedFilter;
    }
  }

  window.addEventListener('popstate', function () {
    if (ignoreNextPopState) {
      ignoreNextPopState = false;
      return;
    }

    isHandlingPopState = true;
    try {
      // 1. Jika sedang membuka ruang obrolan, tutup dan kembali ke daftar chat
      if (hasOpenChatThread() && typeof window.closeWhatsAppChat === 'function') {
        window.closeWhatsAppChat();
        return;
      }

      // 2. Jika berada di menu Antrean, Transfer, atau Setting, kembali ke menu Chat
      const activeCard = getActiveChatSubCard();
      if (activeCard !== 'chatHistoryCard' && typeof window.focusFeatureCard === 'function') {
        window.focusFeatureCard('chatHistoryCard', 'tab-chat');
        return;
      }

      // 3. Jika sedang mengaktifkan filter selain "Semua", reset ke "Semua"
      const currentFilter = window.AppState?.chatFilterStatus || 'all';
      if (currentFilter !== 'all' && typeof window.setWaChatFilter === 'function') {
        window.setWaChatFilter('all');
        return;
      }
    } finally {
      isHandlingPopState = false;
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wrapNavigationFunctions);
  } else {
    wrapNavigationFunctions();
  }
  window.addEventListener('load', wrapNavigationFunctions);
})();
/* === WA_MOBILE_HARDWARE_BACK_HANDLER_END === */