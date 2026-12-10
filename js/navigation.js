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
