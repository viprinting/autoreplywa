function renderAccountSelector(accounts,currentCfg){
  const state=window.AppState,safeCfg=(currentCfg&&typeof currentCfg==='object')?currentCfg:{};
  state.accountsCache=Array.isArray(accounts)&&accounts.length>0?accounts:[{id:safeCfg.id||state.ACTIVE_BOT_ID,name:safeCfg.account_name||safeCfg.name||(state.ACTIVE_BOT_ID==='bot_utama'?'Akun Utama':state.ACTIVE_BOT_ID),status:safeCfg.status||'disconnected',waiting_count:0}];
  if(!state.accountsCache.some(a=>a.id===state.ACTIVE_BOT_ID)){state.ACTIVE_BOT_ID=state.accountsCache[0].id;try{localStorage.setItem(window.ACTIVE_BOT_KEY,state.ACTIVE_BOT_ID);}catch(_){}}
  const selectEl=document.getElementById('accountSelect');
  if(selectEl){selectEl.innerHTML=state.accountsCache.map(acc=>{const waitInfo=Number(acc.waiting_count||0)>0?` (${acc.waiting_count} antre)`:'',label=acc.name||acc.account_name||acc.id;return `<option value="${escapeHtml(acc.id)}">${escapeHtml(label)} (${escapeHtml(acc.id)})${waitInfo}</option>`;}).join('');if(selectEl.value!==state.ACTIVE_BOT_ID)selectEl.value=state.ACTIVE_BOT_ID;}
  const connectedCount=state.accountsCache.filter(a=>a.status==='connected').length,summaryEl=document.getElementById('multiAccountSummaryPill');
  if(summaryEl)summaryEl.textContent=`${connectedCount}/${state.accountsCache.length} Akun WA Aktif`;
  const activeAcc=state.accountsCache.find(a=>a.id===state.ACTIVE_BOT_ID)||state.accountsCache[0],activeName=activeAcc?.name||activeAcc?.account_name||safeCfg.account_name||state.ACTIVE_BOT_ID,statusPill=document.getElementById('accountStatusPill'),headerSubEl=document.getElementById('activeAccountHeaderSub'),tabStatusBadge=document.getElementById('accountTabStatusBadge'),currentStatus=String(safeCfg.status||activeAcc?.status||'disconnected');
  if(statusPill&&headerSubEl){if(currentStatus==='connected'){statusPill.className='sync-pill ok';statusPill.innerHTML='<span class="wa-status-dot"></span> Terhubung';headerSubEl.style.color='#16a34a';headerSubEl.textContent=`Akun ID: ${state.ACTIVE_BOT_ID} \u2022 WhatsApp Terhubung ke Server & SQLite Laptop`;}else if(currentStatus==='qr'||currentStatus==='qr_ready'){statusPill.className='sync-pill ai';statusPill.innerHTML='<span class="wa-status-dot"></span> Menunggu Scan QR';headerSubEl.style.color='#d97706';headerSubEl.textContent=`Akun ID: ${state.ACTIVE_BOT_ID} \u2022 Menunggu Scan QR (Pengaturan Dashboard Tetap Aktif)`;}else if(currentStatus==='connecting'){statusPill.className='sync-pill ai';statusPill.innerHTML='<span class="wa-status-dot"></span> Menghubungkan...';headerSubEl.style.color='#d97706';headerSubEl.textContent=`Akun ID: ${state.ACTIVE_BOT_ID} \u2022 Sedang Menghubungkan Sesi WhatsApp...`;}else{statusPill.className='sync-pill danger';statusPill.innerHTML='<span class="wa-status-dot"></span> Terputus';headerSubEl.style.color='#64748b';headerSubEl.textContent=`Akun ID: ${state.ACTIVE_BOT_ID} \u2022 WhatsApp Terputus (Pengaturan Database Tetap Aktif)`;}}
  if(tabStatusBadge){if(currentStatus==='connected'){tabStatusBadge.className='sync-pill ok';tabStatusBadge.textContent='\u{1F7E2}';}else if(currentStatus==='qr'||currentStatus==='qr_ready'){tabStatusBadge.className='sync-pill ai';tabStatusBadge.textContent='\u{1F7E1} QR';}else if(currentStatus==='connecting'){tabStatusBadge.className='sync-pill ai';tabStatusBadge.textContent='\u{1F7E0}';}else{tabStatusBadge.className='sync-pill danger';tabStatusBadge.textContent='\u{26AA}';}}
  const qrHeading=document.getElementById('qrAccountHeading');if(qrHeading)qrHeading.textContent=`Hubungkan WhatsApp \u2014 ${activeName}`;
  const headerTitle=document.getElementById('activeAccountHeaderTitle');if(headerTitle)headerTitle.textContent=`WhatsApp Bot & Broadcast \u2014 ${activeName}`;
  const storeHeading=document.getElementById('storeTabHeading');if(storeHeading)storeHeading.textContent=`\u{1F3EA} Data Toko / Usaha \u2014 ${activeName}`;
  const storeBadge=document.getElementById('storeAccountBadge');if(storeBadge)storeBadge.textContent=`Akun: ${state.ACTIVE_BOT_ID}`;
  const btnDelete=document.getElementById('btnDeleteAccount');if(btnDelete)btnDelete.classList.toggle('hidden',state.ACTIVE_BOT_ID==='bot_utama');
}
function focusFeatureCard(targetId){if(!targetId)return;const el=document.getElementById(targetId);if(!el)return;el.classList.remove('hidden');el.scrollIntoView({behavior:'smooth',block:'start'});el.style.transition='box-shadow 0.25s ease';const prev=el.style.boxShadow;el.style.boxShadow='0 0 0 2px #38bdf8';setTimeout(()=>{el.style.boxShadow=prev||'';},900);}
function switchTab(tabId){const validTab=document.getElementById(tabId)?tabId:'tab-chat';document.querySelectorAll('.tab-btn').forEach(b=>{const m=b.dataset.tab===validTab;b.classList.toggle('active',m);b.setAttribute('aria-selected',m?'true':'false');});document.querySelectorAll('.tab-content').forEach(s=>{const m=s.id===validTab;s.classList.toggle('active',m);s.classList.toggle('hidden',!m);});try{localStorage.setItem(window.ACTIVE_TAB_KEY,validTab);}catch(_){}renderFeatureSidebar(validTab);refreshAllStoreLivePreviews();if(validTab==='tab-store'&&typeof window.renderPricingTab==='function')window.renderPricingTab();if(validTab==='tab-groups'){if(typeof window.ensureWaGroupsLoaded==='function')window.ensureWaGroupsLoaded();else{if(typeof window.populateWaGroupsSelect==='function')window.populateWaGroupsSelect();}}}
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
  const hasOffHours = Boolean(String(cfg.off_hours_reply || '').trim());

  const sidebarMap = {
    'tab-account': [
      { label: '\u{1F4F1} Akun & Status WA', target: 'accountHeaderCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F4F7} Tautkan & QR Code', target: 'qrSection', badge: '', badgeClass: 'ok' }
    ],
    'tab-chat': [
      { label: '\u{1F4AC} Riwayat Chat', target: 'chatHistoryCard', badge: `${uniqueChatCount}`, badgeClass: 'ok' },
      { label: '\u{1F64B} Antrean Admin', target: 'adminQueueCard', badge: `${adminQueueCount}`, badgeClass: adminQueueCount > 0 ? 'ai' : 'ok' },
      { label: '\u{1F9FE} Bukti Transfer', target: 'heldTransfersCard', badge: `${transferCount}`, badgeClass: transferCount > 0 ? 'ai' : 'ok' }
    ],
    'tab-rules': [
      { label: '\u26A1 Daftar Aturan', target: 'rulesListCard', badge: `${(state.currentRules || []).length}`, badgeClass: 'ok' },
      { label: '\u2795 Form Auto-Reply', target: 'ruleFormCard', badge: '', badgeClass: 'ok' }
    ],
    'tab-groups': [
      /* UNIFIED_GROUP_SIDEBAR_V1 */
      { label: '\u{1F465} Pengaturan Grup WA', target: 'unifiedGroupSettingsCard', badge: String(Object.values(cfg.group_policies || state.groupPolicies || {}).filter(p=>p&&(p.reply_mode==='reply'||p.download_media||p.forward_telegram)).length), badgeClass: 'ok' }
    ],
    'tab-ai': [
      { label: '\u{1F916} Status & Model AI', target: 'aiConfigCard', badge: cfg.ai_enabled ? 'AKTIF' : 'OFF', badgeClass: cfg.ai_enabled ? 'ok' : 'danger' },
      { label: '\u{1F4DA} Knowledge & Prompt', target: 'aiPromptCard', badge: '', badgeClass: 'ok' }
    ],
    'tab-store': [
      { label: '\u{1F3EA} Profil & Alamat Toko', target: 'storeProfileCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F3F7}\uFE0F Harga & Promo', target: 'storePricingCard', badge: `${((state.pricingConfigCache?.rules) || []).length + Object.keys(state.pricingConfigCache?.productOverrides || {}).length}`, badgeClass: 'ai' },
      { label: '\u23F0 Luar Jam Kerja', target: 'offHoursCard', badge: hasOffHours ? 'ON' : 'OFF', badgeClass: hasOffHours ? 'ok' : 'danger' },
      { label: '\u{1F6AB} Nomor Dikecualikan', target: 'excludedNumbersCard', badge: '', badgeClass: 'ok' },
      { label: '\u270D\uFE0F Footer Pesan Bot', target: 'botFooterCard', badge: cfg.bot_footer_enabled ? 'ON' : 'OFF', badgeClass: cfg.bot_footer_enabled ? 'ok' : 'danger' }
    ],
    'tab-broadcast': [
      { label: '\u{1F4E2} Buat Broadcast', target: 'broadcastFormCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F4CB} Riwayat Kampanye', target: 'broadcastListCard', badge: `${(state.bcCampaignsCache || []).length}`, badgeClass: 'ok' }
    ],
    'tab-profile': [
      { label: '\u{1F464} Profil & Username', target: 'profileAccountCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F511} Ubah Password', target: 'profilePasswordCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F5C4}\uFE0F Supabase Akun WA', target: 'profileBotSupabaseCard', badge: '', badgeClass: 'ok' },
      { label: '\u{1F4F1} Akun WA Terdaftar', target: 'profileBotsCard', badge: '', badgeClass: 'ok' }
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
  state.allowedGroupsSelected = [];
  state.allowedGroupsDirty = false;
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
(function(){const q=String.fromCharCode(39),Q=String.fromCharCode(34),defMap={'tab-account':'accountHeaderHost','tab-chat':'chatHistoryCard','tab-rules':'rulesListCard','tab-groups':'unifiedGroupSettingsCard','tab-ai':'aiConfigCard','tab-store':'storeProfileCard','tab-broadcast':'broadcastFormCard',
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

  if (tabId === 'tab-groups') {
    cards.forEach((c) => {
      const show = c.id === id || c.getAttribute('data-feature-group') === id;
      c.classList.toggle('hidden', !show);
      c.classList.toggle('gf-hidden-by-tab', !show);
      if (show) {
        c.removeAttribute('hidden');
        c.style.removeProperty('display');
      } else {
        c.style.setProperty('display', 'none', 'important');
      }
    });
  } else {
    cards.forEach((c) => c.classList.toggle('hidden', c.id !== id && c.getAttribute('data-feature-group') !== id));
  }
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
}const pRender=window.renderFeatureSidebar,pSwitch=window.switchTab;window.focusFeatureCard=function(t,tab){const tEl=document.getElementById(t),rTab=tab||(tEl&&tEl.closest('.tab-content')?tEl.closest('.tab-content').id:'')||window.AppState?.ACTIVE_TAB||localStorage.getItem(window.ACTIVE_TAB_KEY);if(rTab&&rTab!=='tab-supplier'&&typeof window.deactivateSupplierTab==='function')window.deactivateSupplierTab();if(rTab&&(window.AppState?.ACTIVE_TAB!==rTab||document.getElementById(rTab)?.classList.contains('hidden'))){if(typeof window.switchTab==='function')window.switchTab(rTab);else if(pSwitch)pSwitch(rTab);}syncTabFeatureCards(t,rTab);const tabEl=document.getElementById(rTab);if(tEl&&(tEl.getAttribute('data-feature-group')||rTab==='tab-account'))tEl.scrollIntoView({behavior:'smooth',block:'start'});else if(tabEl){const y=Math.max(0,tabEl.getBoundingClientRect().top+window.scrollY-72);if(window.scrollY>y+10)window.scrollTo({top:y,behavior:'smooth'});}};window.renderFeatureSidebar=function(tab){if(pRender)pRender.apply(this,arguments);syncTabFeatureCards(null,tab||window.AppState?.ACTIVE_TAB||localStorage.getItem(window.ACTIVE_TAB_KEY));};window.switchTab=function(tab){if(pSwitch)pSwitch.apply(this,arguments);syncTabFeatureCards(null,tab);};window.syncTabFeatureCards=syncTabFeatureCards;window.syncStoreFeatureCards=t=>syncTabFeatureCards(t,'tab-store');document.addEventListener('DOMContentLoaded',()=>syncTabFeatureCards(null,localStorage.getItem(window.ACTIVE_TAB_KEY)||'tab-chat'));})();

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

  function stripLeadingEmojis(str) {
    return String(str || '')
      .replace(/^[\s\uD83C-\uDBFF\uDC00-\uDFFF\u2600-\u27BF\uFE0F\u25CF]+/g, '')
      .replace(/[\uD83C-\uDBFF\uDC00-\uDFFF\u2600-\u27BF\uFE0F]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function polishExclusiveBasicSettings(host) {
    if (!host) return;
    const buttons = host.querySelectorAll('button');
    buttons.forEach((btn) => {
      const rawTxt = btn.textContent || '';
      const cleanTxt = stripLeadingEmojis(rawTxt);
      if (cleanTxt && cleanTxt !== rawTxt.trim()) {
        const svgEl = btn.querySelector('svg');
        if (svgEl) {
          const spanEl = btn.querySelector('span');
          if (spanEl) spanEl.textContent = cleanTxt;
        } else {
          btn.textContent = cleanTxt;
        }
      }
    });
    const badges = host.querySelectorAll('.sync-pill');
    badges.forEach((b) => {
      if (b.querySelector('.wa-status-dot')) return;
      const rawTxt = b.textContent || '';
      const cleanTxt = stripLeadingEmojis(rawTxt);
      if (cleanTxt && cleanTxt !== rawTxt.trim()) {
        b.textContent = cleanTxt;
      }
    });
  }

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
      card.innerHTML = '<div class="card-header basic-settings-top-header"><div class="basic-settings-title-wrap"><h3>Pengaturan Akun &amp; Koneksi</h3><p class="basic-settings-subtitle">Kelola perangkat WhatsApp aktif, koneksi server, dan sinkronisasi riwayat pesan.</p></div><span class="sync-pill ok basic-mode-badge"><span class="wa-status-dot"></span> Mode Basic</span></div><div id="basicSettingsHost"></div>';
      tabChat.appendChild(card);
    }
    host = document.getElementById('basicSettingsHost');
    return host;
  }

  function moveElementToBasicHost(el, host) {
    if (!el || !host || el.parentNode === host) return;
    if (el.id === 'fonnteKpiRow') return;
    if (!el.__basicPlaceholder && el.parentNode) {
      const ph = document.createComment('basic-mode-placeholder');
      el.parentNode.insertBefore(ph, el);
      el.__basicPlaceholder = ph;
      movedElements.push(el);
    }
    host.appendChild(el);
  }

  function routePreDashboardNodes() {
    const isBasic = getDashboardUiMode() === 'basic';
    const basicHost = isBasic ? ensureBasicSettingsHost() : null;
    const accountHost = document.getElementById('accountHeaderHost');

    if (isBasic && basicHost) {
      const serverBar = document.querySelector('body > .server-bar');
      if (serverBar) {
        moveElementToBasicHost(serverBar, basicHost);
      }
      if (accountHost) {
        const accChildren = Array.from(accountHost.children);
        for (const child of accChildren) {
          moveElementToBasicHost(child, basicHost);
        }
      }
    }

    const container = document.querySelector('.container');
    const dash = document.getElementById('dashboardSection');
    if (container && dash) {
      const children = Array.from(container.children);
      for (const child of children) {
        if (child === dash) break;
        if (child.id === 'fonnteKpiRow') continue;
        if (isBasic && basicHost) {
          moveElementToBasicHost(child, basicHost);
        } else if (accountHost) {
          const qrEl = document.getElementById('qrSection');
          if (qrEl && qrEl.parentNode === accountHost) {
            accountHost.insertBefore(child, qrEl);
          } else {
            accountHost.appendChild(child);
          }
        }
      }
    }

    if (isBasic && basicHost) {
      polishExclusiveBasicSettings(basicHost);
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
      routePreDashboardNodes();
    });
    containerObserver.observe(container, { childList: true });
  }

  function syncBasicModeLayout(isBasic) {
    startContainerObserver();
    if (isBasic) {
      routePreDashboardNodes();
    } else {
      restoreMovedElements();
      routePreDashboardNodes();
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

/* === FONNTE_PRO_SIDEBAR_SYNC_START === */
(function initFonnteProDashboardSync() {
  if (window.__FONNTE_PRO_SYNC_INSTALLED__) return;
  window.__FONNTE_PRO_SYNC_INSTALLED__ = true;

  const MENU_TITLES = {
    'tab-account:accountHeaderCard': 'Device & Scan QR WhatsApp',
    'tab-account:qrSection': 'Tautkan Perangkat (QR Code)',
    'tab-chat:chatHistoryCard': 'Inbox & Riwayat Chat',
    'tab-chat:adminQueueCard': 'Antrean Bantuan Admin',
    'tab-chat:heldTransfersCard': 'Verifikasi Bukti Transfer',
    'tab-broadcast:broadcastFormCard': 'Kirim Kampanye Broadcast',
    'tab-broadcast:broadcastListCard': 'Riwayat & Status Broadcast',
    'tab-rules:rulesListCard': 'Daftar Aturan Auto-Reply',
    'tab-rules:ruleFormCard': 'Tambah / Edit Auto-Reply',
    'tab-ai:aiConfigCard': 'Konfigurasi Asisten AI',
    'tab-ai:aiPromptCard': 'System Prompt & Knowledge Base',
    'tab-groups:groupReplySettingsCard': 'Pengaturan Balasan Grup WA',
    'tab-groups:telegramGroupCard': 'Integrasi Grup Telegram',
    'tab-groups:waExcludedGroupsCard': 'Grup WhatsApp yang Dikecualikan',
    'tab-groups:waResiGroupsCard': 'Grup WA Resi (Mode Diam Total)',
    'tab-store:storeProfileCard': 'Profil Toko & Pembayaran QRIS',
    'tab-store:storePricingCard': 'Penyesuaian Harga & Promo Katalog',
    'tab-store:offHoursCard': 'Jam Operasional & Luar Jam Kerja',
    'tab-store:excludedNumbersCard': 'Nomor WhatsApp Dikecualikan',
    'tab-store:botFooterCard': 'Footer Pesan & Simpan Kontak',
    'tab-profile:profileAccountCard': 'User Profile & Pengaturan Akun',
    'tab-supplier': 'Kontak Supplier & Toko',
    'tab-supplier:supplierContactsCard': 'Kontak Supplier & Toko'
  };

  function cleanLeadingSymbols(str) {
    return String(str || '')
      .replace(/^[\s\uD83C-\uDBFF\uDC00-\uDFFF\u2600-\u27BF\uFE0F\u25CF]+/g, '')
      .replace(/[\uD83C-\uDBFF\uDC00-\uDFFF\u2600-\u27BF\uFE0F]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function polishExclusiveProChrome() {
    if (document.documentElement.classList.contains('ui-mode-basic')) return;
    const mainEl = document.querySelector('.dashboard-grid > main');
    if (!mainEl) return;

    mainEl.querySelectorAll('.card-header h2, .card-header h3, #storeExportImportBar strong').forEach((h) => {
      const raw = h.textContent || '';
      const cleaned = cleanLeadingSymbols(raw);
      if (cleaned && cleaned !== raw.trim()) {
        h.textContent = cleaned;
      }
    });

    mainEl.querySelectorAll('.card-header button, #storeExportImportBar button').forEach((btn) => {
      if (btn.querySelector('svg')) return;
      const raw = btn.textContent || '';
      const cleaned = cleanLeadingSymbols(raw);
      if (cleaned && cleaned !== raw.trim()) {
        btn.textContent = cleaned;
      }
    });
  }

  function toggleFonnteSidebar(forceOpen) {
    const root = document.documentElement;
    const next = typeof forceOpen === 'boolean'
      ? forceOpen
      : !root.classList.contains('fonnte-sidebar-open');
    root.classList.toggle('fonnte-sidebar-open', next);
  }
  window.toggleFonnteSidebar = toggleFonnteSidebar;

  function syncDynamicExtraTabsToFonnte() {
    const host = document.getElementById('fonnteDynamicExtraNav');
    if (!host) return;
    const knownTabs = new Set([
      'tab-account', 'tab-chat', 'tab-rules', 'tab-groups',
      'tab-ai', 'tab-store', 'tab-broadcast', 'tab-profile'
    ]);
    const extraBtns = Array.from(document.querySelectorAll('.tab-nav .tab-btn')).filter((b) => {
      const t = b.getAttribute('data-tab') || '';
      return t && !knownTabs.has(t);
    });
    if (!extraBtns.length) {
      if (host.innerHTML !== '') host.innerHTML = '';
      return;
    }
    const extraSvg = '<svg class="pro-nav-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>';
    const html =
      '<div class="fonnte-nav-group">FITUR TAMBAHAN</div>' +
      extraBtns
        .map((b) => {
          const t = b.getAttribute('data-tab') || '';
          const label = cleanLeadingSymbols(b.textContent || t) || t;
          return `<button type="button" class="fonnte-nav-item" data-fn-tab="${escapeHtml(t)}" data-fn-card="" onclick="switchTab('${escapeHtml(t)}'); toggleFonnteSidebar(false);"><span class="fonnte-nav-left">${extraSvg}<span>${escapeHtml(label)}</span></span></button>`;
        })
        .join('');
    if (host.innerHTML !== html) host.innerHTML = html;
  }

  function updateFonnteProUi() {
    syncDynamicExtraTabsToFonnte();
    polishExclusiveProChrome();

    const state = window.AppState || {};
    const cfg = state.latestBotConfig && typeof state.latestBotConfig === 'object' ? state.latestBotConfig : {};
    const activeTab = state.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
    const activeCard = (state.activeFeatureByTab && state.activeFeatureByTab[activeTab]) || '';

    // 1. Sorot menu aktif di Sidebar Pro
    document.querySelectorAll('#fonnteSidebar .fonnte-nav-item').forEach((btn) => {
      const bTab = btn.getAttribute('data-fn-tab') || '';
      const bCard = btn.getAttribute('data-fn-card') || '';
      const isMatch = bTab === activeTab && (!bCard || !activeCard || bCard === activeCard);
      btn.classList.toggle('active', isMatch);
    });

    // 2. Perbarui Judul Halaman di Top Header Bar
    const titleEl = document.getElementById('fonntePageTitle');
    if (titleEl) {
      const key = `${activeTab}:${activeCard}`;
      const activeBtnLabel = document.querySelector('#fonnteSidebar .fonnte-nav-item.active .fonnte-nav-left span');
      const fallbackText = activeBtnLabel ? activeBtnLabel.textContent.trim() : 'Dashboard Pro';
      titleEl.textContent = MENU_TITLES[key] || fallbackText || 'Dashboard Pro';
    }

    // 3. Sinkronkan Status Device & KPI (tanpa emoji mentah)
    const accounts = Array.isArray(state.accountsCache) ? state.accountsCache : [];
    const activeAcc = accounts.find((a) => a.id === state.ACTIVE_BOT_ID) || accounts[0] || {};
    const accName = activeAcc.name || activeAcc.account_name || cfg.account_name || state.ACTIVE_BOT_ID || 'Akun Utama';
    const status = String(cfg.status || activeAcc.status || 'disconnected');

    const devNameEl = document.getElementById('fnSidebarDeviceName');
    const devIdEl = document.getElementById('fnSidebarDeviceId');
    const devPillEl = document.getElementById('fnSidebarDevicePill');
    const badgeDevEl = document.getElementById('fnBadgeDevice');
    const kpiDevName = document.getElementById('fnKpiDeviceName');
    const kpiDevStatus = document.getElementById('fnKpiDeviceStatus');

    if (devNameEl) devNameEl.textContent = accName;
    if (devIdEl) devIdEl.textContent = `ID: ${state.ACTIVE_BOT_ID || 'bot_utama'}`;
    if (kpiDevName) kpiDevName.textContent = accName;

    if (status === 'connected') {
      if (devPillEl) { devPillEl.className = 'sync-pill ok'; devPillEl.innerHTML = '<span class="wa-status-dot"></span> Terhubung'; }
      if (badgeDevEl) { badgeDevEl.className = 'fonnte-nav-badge ok'; badgeDevEl.textContent = 'ON'; }
      if (kpiDevStatus) { kpiDevStatus.innerHTML = '<span class="wa-status-dot"></span> WhatsApp Terhubung'; kpiDevStatus.style.color = '#059669'; }
    } else if (status === 'qr' || status === 'qr_ready') {
      if (devPillEl) { devPillEl.className = 'sync-pill ai'; devPillEl.innerHTML = '<span class="wa-status-dot"></span> Scan QR'; }
      if (badgeDevEl) { badgeDevEl.className = 'fonnte-nav-badge warn'; badgeDevEl.textContent = 'QR'; }
      if (kpiDevStatus) { kpiDevStatus.innerHTML = '<span class="wa-status-dot"></span> Menunggu Scan QR'; kpiDevStatus.style.color = '#d97706'; }
    } else if (status === 'connecting') {
      if (devPillEl) { devPillEl.className = 'sync-pill ai'; devPillEl.innerHTML = '<span class="wa-status-dot"></span> Menghubungkan'; }
      if (badgeDevEl) { badgeDevEl.className = 'fonnte-nav-badge warn'; badgeDevEl.textContent = '...'; }
      if (kpiDevStatus) { kpiDevStatus.innerHTML = '<span class="wa-status-dot"></span> Menghubungkan sesi...'; kpiDevStatus.style.color = '#d97706'; }
    } else {
      if (devPillEl) { devPillEl.className = 'sync-pill danger'; devPillEl.innerHTML = '<span class="wa-status-dot"></span> Terputus'; }
      if (badgeDevEl) { badgeDevEl.className = 'fonnte-nav-badge neutral'; badgeDevEl.textContent = 'OFF'; }
      if (kpiDevStatus) { kpiDevStatus.innerHTML = '<span class="wa-status-dot"></span> Belum terhubung'; kpiDevStatus.style.color = '#64748b'; }
    }

    // 4. Sinkronkan Badge Angka & Kartu KPI
    const chatCount = typeof countUniqueChatContacts === 'function' ? countUniqueChatContacts(state.rawLogsCache) : 0;
    const nowMs = Date.now();
    const queueCount = Array.isArray(state.adminQueueCache)
      ? state.adminQueueCache.filter((q) => q && (q.needs_reply !== false || Number(q.paused_until || 0) > nowMs)).length
      : 0;
    const transferCount = Array.isArray(state.pendingTransfersCache) ? state.pendingTransfersCache.length : 0;
    const rulesCount = Array.isArray(state.currentRules) ? state.currentRules.length : 0;
    const bcCount = Array.isArray(state.bcCampaignsCache) ? state.bcCampaignsCache.length : 0;
    const aiOn = Boolean(cfg.ai_enabled);

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    setTxt('fnBadgeChat', chatCount);
    setTxt('fnBadgeQueue', queueCount);
    setTxt('fnBadgeTransfer', transferCount);
    setTxt('fnBadgeRules', rulesCount);
    setTxt('fnBadgeGroups', (() => {
      const norm = (x) => String(x || '').trim().toLowerCase();
      const active = new Set();
      const disabled = new Set();
      const hasCfgGp = cfg && (cfg.group_policies !== undefined || cfg.group_policies_json !== undefined);
      let gp = hasCfgGp ? (cfg.group_policies ?? cfg.group_policies_json) : (window.currentGroupPolicies || {});
      if (typeof gp === 'string') {
        try { gp = JSON.parse(gp || '{}'); } catch (_) { gp = {}; }
      }
      if (gp && typeof gp === 'object') {
        Object.entries(gp).forEach(([k, v]) => {
          const jid = norm(k);
          if (!jid || !v || typeof v !== 'object') return;
          const reply = v.reply_mode === 'reply' || v.mode === 'reply';
          const media = Boolean(v.download_media);
          const tg = Boolean(v.forward_telegram ?? v.telegram_forward);
          if (v.enabled === false) {
            disabled.add(jid);
          } else if (v.enabled === true || v.active === true || reply || media || tg) {
            active.add(jid);
          }
        });
      }
      const allowed = Array.isArray(cfg?.allowed_groups)
        ? cfg.allowed_groups
        : (Array.isArray(state?.allowedGroupsSelected) ? state.allowedGroupsSelected : []);
      const resi = Array.isArray(cfg?.wa_resi_groups)
        ? cfg.wa_resi_groups
        : (Array.isArray(state?.waResiGroupsSelected) ? state.waResiGroupsSelected : []);
      allowed.forEach(k => { const jid = norm(k); if (jid && !disabled.has(jid)) active.add(jid); });
      resi.forEach(k => { const jid = norm(k); if (jid && !disabled.has(jid)) active.add(jid); });
      return active.size;
    })());
    if (typeof window.ugOnConfigAvailable === 'function') { try { window.ugOnConfigAvailable(cfg, state); } catch (_) {} }
    setTxt('fnBadgeBroadcast', bcCount);

    const badgeAi = document.getElementById('fnBadgeAi');
    const wlCount = Array.isArray(state.allowedGroupsSelected)
      ? state.allowedGroupsSelected.length
      : (Array.isArray(cfg.allowed_groups) ? cfg.allowed_groups.length : 0);
    document.querySelectorAll('#fnBadgeWaWhitelist, .fn-badge-wa-whitelist').forEach((badgeWl) => {
      badgeWl.textContent = String(wlCount);
      badgeWl.className = wlCount > 0 ? 'fonnte-nav-badge ok fn-badge-wa-whitelist' : 'fonnte-nav-badge neutral fn-badge-wa-whitelist';
    });
    if (badgeAi) {
      badgeAi.textContent = aiOn ? 'ON' : 'OFF';
      badgeAi.className = aiOn ? 'fonnte-nav-badge ok' : 'fonnte-nav-badge neutral';
    }

    setTxt('fnKpiChatCount', `${chatCount} Kontak`);
    setTxt('fnKpiQueueCount', `${queueCount} Antrean`);
    setTxt('fnKpiTransferSub', `${transferCount} bukti transfer pending`);
    setTxt('fnKpiRulesCount', `${rulesCount} Aturan`);
    setTxt('fnKpiAiSub', aiOn ? `AI Aktif (${cfg.ai_model || 'Default'})` : 'AI Assistant: Nonaktif');
  }

  window.updateFonnteProUi = updateFonnteProUi;

  const origFocus = window.focusFeatureCard;
  if (typeof origFocus === 'function') {
    window.focusFeatureCard = function wrappedFonnteFocus(targetId, tabId, ...rest) {
      const res = origFocus.apply(this, [targetId, tabId, ...rest]);
      toggleFonnteSidebar(false);
      updateFonnteProUi();
      return res;
    };
  }

  const origRenderSidebar = window.renderFeatureSidebar;
  if (typeof origRenderSidebar === 'function') {
    window.renderFeatureSidebar = function wrappedFonnteRenderSidebar(...args) {
      const res = origRenderSidebar.apply(this, args);
      updateFonnteProUi();
      return res;
    };
  }

  const origRenderAcc = window.renderAccountSelector;
  if (typeof origRenderAcc === 'function') {
    window.renderAccountSelector = function wrappedFonnteRenderAcc(...args) {
      const res = origRenderAcc.apply(this, args);
      updateFonnteProUi();
      return res;
    };
  }

  window.addEventListener('wa:ui-mode-changed', () => {
    setTimeout(updateFonnteProUi, 40);
  });

  document.addEventListener('DOMContentLoaded', () => {
    setTimeout(updateFonnteProUi, 80);
  });
})();
/* === FONNTE_PRO_SIDEBAR_SYNC_END === */

/* === RESTORE_SUPABASE_SETTINGS_NAV_START === */
(function restoreSupabaseSettingsNavigation() {
  if (window.__RESTORE_SB_NAV_INSTALLED__) return;
  window.__RESTORE_SB_NAV_INSTALLED__ = true;

  const EXTRA_TITLES = {
    'tab-profile:profileBotSupabaseCard': 'Konfigurasi Supabase Akun WA',
    'tab-profile:profileBotsCard': 'Akun WhatsApp Terdaftar',
    'tab-profile:googleAccountCard': 'Pengaturan Akun Google Contacts'
  };

  function isSupabaseConfiguredForActiveBot() {
    const state = window.AppState || {};
    const cfg = state.latestBotConfig || {};
    const cached = state.activeBotSupabaseConfig || {};
    const urlInp = document.getElementById('botSpecificSbUrlInput');
    const keyInp = document.getElementById('botSpecificSbAnonInput');
    const svcInp = document.getElementById('botSpecificSbServiceInput');

    const url = String(
      cfg.supabase_url ||
      cached.supabase_url ||
      (urlInp ? urlInp.value : '') ||
      ''
    ).trim();

    const key = String(
      cfg.supabase_anon_key ||
      cfg.supabase_service_role_key ||
      cfg.supabase_key ||
      cached.supabase_anon_key ||
      cached.supabase_service_role_key ||
      (keyInp ? keyInp.value : '') ||
      (svcInp ? svcInp.value : '') ||
      ''
    ).trim();

    return Boolean(url && key);
  }

  function syncSupabaseSidebarBadge() {
    const badge = document.getElementById('fnBadgeSupabase');
    if (!badge) return;
    const configured = isSupabaseConfiguredForActiveBot();
    badge.textContent = configured ? 'ON' : 'OFF';
    badge.className = configured ? 'fonnte-nav-badge ok' : 'fonnte-nav-badge neutral';
  }

  const prevSyncCards = window.syncTabFeatureCards;
  window.syncTabFeatureCards = function wrappedSyncTabFeatureCards(targetId, explicitTab) {
    if (typeof prevSyncCards === 'function') {
      prevSyncCards.apply(this, arguments);
    }
    const state = window.AppState || {};
    const activeTab = explicitTab || state.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
    if (activeTab === 'tab-profile') {
      const activeCard = (state.activeFeatureByTab && state.activeFeatureByTab['tab-profile']) || targetId || 'profileAccountCard';
      const sbCard = document.getElementById('profileBotSupabaseCard');
      if (sbCard && (activeCard === 'profileAccountCard' || activeCard === 'profileBotSupabaseCard')) {
        sbCard.classList.remove('hidden');
        sbCard.style.display = 'block';
      }
      if (typeof window.renderUserProfileTab === 'function') {
        try { window.renderUserProfileTab(false); } catch (_) {}
      }
    }
    syncSupabaseSidebarBadge();
  };

  const prevUpdateProUi = window.updateFonnteProUi;
  if (typeof prevUpdateProUi === 'function') {
    window.updateFonnteProUi = function wrappedUpdateFonnteProUi() {
      const res = prevUpdateProUi.apply(this, arguments);
      syncSupabaseSidebarBadge();
      const state = window.AppState || {};
      const activeTab = state.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || '';
      const activeCard = (state.activeFeatureByTab && state.activeFeatureByTab[activeTab]) || '';
      const titleEl = document.getElementById('fonntePageTitle');
      const customTitle = EXTRA_TITLES[`${activeTab}:${activeCard}`];
      if (titleEl && customTitle) {
        titleEl.textContent = customTitle;
      }
      return res;
    };
  }

  document.addEventListener('DOMContentLoaded', () => {
    setTimeout(syncSupabaseSidebarBadge, 250);
  });
})();
/* === RESTORE_SUPABASE_SETTINGS_NAV_END === */
/* === STRICT_PRO_BASIC_CARD_VISIBILITY_V1 === */
(function initStrictProBasicCardVisibility() {
  if (window.__STRICT_CARD_VISIBILITY_V1__) return;
  window.__STRICT_CARD_VISIBILITY_V1__ = true;

  const DEFAULT_CARD_BY_TAB = {
    'tab-account': 'accountHeaderHost',
    'tab-chat': 'chatHistoryCard',
    'tab-rules': 'rulesListCard',
    'tab-groups': 'unifiedGroupSettingsCard',
    'tab-ai': 'aiConfigCard',
    'tab-store': 'storeProfileCard',
    'tab-broadcast': 'broadcastFormCard',
    'tab-profile': 'profileAccountCard',
    'tab-supplier': 'supplierContactsCard'
  };

  function isBasicModeActive() {
    if (typeof window.getDashboardUiMode === 'function') {
      return window.getDashboardUiMode() === 'basic';
    }
    return document.documentElement.classList.contains('ui-mode-basic');
  }

  function applyStrictTabSectionVisibility(validTabId) {
    const targetTab = document.getElementById(validTabId) ? validTabId : 'tab-chat';
    window.AppState = window.AppState || {};
    window.AppState.ACTIVE_TAB = targetTab;

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const match = btn.dataset.tab === targetTab;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-selected', match ? 'true' : 'false');
    });

    document.querySelectorAll('.tab-content').forEach((sec) => {
      const isMatch = sec.id === targetTab;
      sec.classList.remove('gf-active-tab');
      sec.classList.toggle('active', isMatch);
      sec.classList.toggle('hidden', !isMatch);
      if (isMatch) {
        sec.removeAttribute('hidden');
        sec.style.removeProperty('display');
      } else {
        sec.style.setProperty('display', 'none', 'important');
      }
    });

    if (typeof window.syncGroupTabVisibility === 'function') {
      window.syncGroupTabVisibility();
    }
    return targetTab;
  }

  function strictSyncTabFeatureCards(targetId, explicitTab) {
    const state = (window.AppState = window.AppState || {});
    if (!state.activeFeatureByTab) state.activeFeatureByTab = {};

    const tEl = targetId ? document.getElementById(targetId) : null;
    let tabId =
      explicitTab ||
      (tEl && tEl.closest('.tab-content') ? tEl.closest('.tab-content').id : '') ||
      state.ACTIVE_TAB ||
      localStorage.getItem(window.ACTIVE_TAB_KEY) ||
      'tab-chat';

    if (isBasicModeActive()) {
      tabId = 'tab-chat';
    }
    if (!document.getElementById(tabId)) {
      tabId = 'tab-chat';
    }

    applyStrictTabSectionVisibility(tabId);

    const tabEl = document.getElementById(tabId);
    if (!tabEl) return;

    if (tabId === 'tab-account') {
      const host = document.getElementById('accountHeaderHost');
      if (host) {
        host.classList.remove('hidden');
        host.style.removeProperty('display');
      }
      const accCard = document.getElementById('accountHeaderCard');
      if (accCard) {
        accCard.classList.remove('hidden');
        accCard.style.removeProperty('display');
      }
      return;
    }

    const cards = Array.from(tabEl.querySelectorAll(':scope > .card'));
    if (!cards.length) return;

    if (tabId === 'tab-groups') {
      const groupCardIds = ['unifiedGroupSettingsCard'];
      const candidateId = (targetId && tabEl.contains(document.getElementById(targetId)))
        ? targetId
        : (state.activeFeatureByTab['tab-groups'] || 'groupReplySettingsCard');
      const focusCardId = 'unifiedGroupSettingsCard';
      state.activeFeatureByTab['tab-groups'] = focusCardId;
      cards.forEach((c) => {
        const show = c.id === focusCardId || c.getAttribute('data-feature-group') === focusCardId;
        c.classList.toggle('hidden', !show);
        c.classList.toggle('gf-hidden-by-tab', !show);
        if (show) {
          c.removeAttribute('hidden');
          c.style.removeProperty('display');
          c.style.removeProperty('pointer-events');
          c.style.removeProperty('opacity');
        } else {
          c.style.setProperty('display', 'none', 'important');
        }
      });
      document.querySelectorAll('#featureSidebarList .sidebar-feature-btn').forEach((b) => {
        const oc = b.getAttribute('onclick') || '';
        b.classList.toggle('active', oc.includes("'" + focusCardId + "'") || oc.includes('"' + focusCardId + '"'));
      });
      return;
    }

    let resolvedId = targetId || state.activeFeatureByTab[tabId] || DEFAULT_CARD_BY_TAB[tabId] || cards[0].id;
    const candidateEl = resolvedId ? document.getElementById(resolvedId) : null;

    if (candidateEl && tabEl.contains(candidateEl)) {
      if (candidateEl.getAttribute('data-feature-group')) {
        resolvedId = candidateEl.getAttribute('data-feature-group');
      } else {
        const parentCard = cards.find((c) => c !== candidateEl && c.contains(candidateEl));
        if (parentCard && parentCard.id) {
          resolvedId = parentCard.id;
        }
      }
    } else {
      const fallbackDef = DEFAULT_CARD_BY_TAB[tabId];
      const fallbackEl = fallbackDef ? document.getElementById(fallbackDef) : null;
      resolvedId = (fallbackEl && tabEl.contains(fallbackEl)) ? fallbackDef : cards[0].id;
    }

    state.activeFeatureByTab[tabId] = resolvedId;

    cards.forEach((c) => {
      const isSelected = c.id === resolvedId || c.getAttribute('data-feature-group') === resolvedId;
      if (isSelected) {
        c.classList.remove('hidden', 'gf-hidden-by-tab');
        c.removeAttribute('hidden');
        c.style.removeProperty('display');
      } else {
        c.classList.add('hidden');
        c.style.removeProperty('display');
      }
    });

    document.querySelectorAll('#featureSidebarList .sidebar-feature-btn').forEach((b) => {
      const oc = b.getAttribute('onclick') || '';
      b.classList.toggle('active', oc.includes("'" + resolvedId + "'") || oc.includes('"' + resolvedId + '"'));
    });

    if (tabId === 'tab-chat') {
      if (typeof window.refreshBasicChatSubnavBar === 'function') {
        window.refreshBasicChatSubnavBar();
      }
      if (typeof window.syncWaShellViewportHeight === 'function') {
        requestAnimationFrame(window.syncWaShellViewportHeight);
      }
    }
  }

  function installStrictNavWrappers() {
    if (typeof window.switchTab === 'function' && !window.switchTab.__strictNavWrapped) {
      const prevSwitch = window.switchTab;
      const wrappedSwitch = function (tabId) {
        const effectiveTab = isBasicModeActive() ? 'tab-chat' : (document.getElementById(tabId) ? tabId : 'tab-chat');
        applyStrictTabSectionVisibility(effectiveTab);
        const res = prevSwitch.call(this, effectiveTab);
        strictSyncTabFeatureCards(null, effectiveTab);
        if (typeof window.updateFonnteProUi === 'function') {
          window.updateFonnteProUi();
        }
        return res;
      };
      wrappedSwitch.__strictNavWrapped = true;
      window.switchTab = wrappedSwitch;
    }

    if (typeof window.focusFeatureCard === 'function' && !window.focusFeatureCard.__strictNavWrapped) {
      const prevFocus = window.focusFeatureCard;
      const wrappedFocus = function (targetId, explicitTab, ...rest) {
        const tEl = targetId ? document.getElementById(targetId) : null;
        let rTab =
          explicitTab ||
          (tEl && tEl.closest('.tab-content') ? tEl.closest('.tab-content').id : '') ||
          window.AppState?.ACTIVE_TAB ||
          localStorage.getItem(window.ACTIVE_TAB_KEY) ||
          'tab-chat';
        if (isBasicModeActive()) {
          rTab = 'tab-chat';
        }
        applyStrictTabSectionVisibility(rTab);
        const res = prevFocus.call(this, targetId, rTab, ...rest);
        strictSyncTabFeatureCards(targetId, rTab);
        if (rTab === 'tab-groups' && targetId) {
          const targetCard = document.getElementById(targetId);
          if (targetCard) {
            targetCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
        if (typeof window.updateFonnteProUi === 'function') {
          window.updateFonnteProUi();
        }
        return res;
      };
      wrappedFocus.__strictNavWrapped = true;
      window.focusFeatureCard = wrappedFocus;
    }

    window.syncTabFeatureCards = strictSyncTabFeatureCards;
  }

  installStrictNavWrappers();
  document.addEventListener('DOMContentLoaded', () => {
    installStrictNavWrappers();
    const initialTab = isBasicModeActive()
      ? 'tab-chat'
      : (window.AppState?.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat');
    strictSyncTabFeatureCards(null, initialTab);
  });
  window.addEventListener('load', () => {
    installStrictNavWrappers();
    const curTab = isBasicModeActive()
      ? 'tab-chat'
      : (window.AppState?.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat');
    strictSyncTabFeatureCards(null, curTab);
  });
})();
