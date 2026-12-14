// ============================================================================
// POLLING STATE UTAMA & INISIALISASI DASHBOARD
// ============================================================================
function updateQrAndConnectionUi(cfg, statePayload) {
  const safeCfg = (cfg && typeof cfg === 'object') ? cfg : {};
  const status = String(safeCfg.status || statePayload?.status || 'disconnected');
  const qrData = String(
    safeCfg.qr_code ||
    safeCfg.qr ||
    safeCfg.qrCode ||
    statePayload?.qr_code ||
    statePayload?.qr ||
    ''
  ).trim();
  const lastError = String(safeCfg.last_error || statePayload?.last_error || '').trim();

  const qrSection = document.getElementById('qrSection');
  const qrImg = document.getElementById('qrImage');
  const statusText = document.getElementById('statusText');
  const toggleEl = document.getElementById('toggleActive');
  const contactPill = document.getElementById('contactCountPill');

  if (toggleEl && !window.AppState.isTogglingBotEnabled) {
    const rawEnabled = safeCfg.enabled !== undefined ? safeCfg.enabled : (safeCfg.bot_enabled ?? 1);
    toggleEl.checked = Number(rawEnabled) === 1 || rawEnabled === true;
  }

  if (contactPill) {
    const count = Number(
      statePayload?.contactsCount ??
      statePayload?.contacts_count ??
      window.AppState.contactsCount ??
      0
    );
    window.AppState.contactsCount = count;
    contactPill.textContent = `${count} Kontak`;
  }

  if (!qrSection || !qrImg || !statusText) return;

  if (status === 'connected') {
    qrSection.classList.add('hidden');
    qrImg.style.display = 'none';
    qrImg.src = '';
    statusText.style.color = '';
  } else {
    qrSection.classList.remove('hidden');
    if (qrData) {
      qrImg.src = qrData.startsWith('data:')
        ? qrData
        : `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(qrData)}`;
      qrImg.style.display = 'block';
      statusText.style.color = '#166534';
      statusText.textContent =
        'Buka WhatsApp di HP Anda > Perangkat Tertaut > Tautkan Perangkat, lalu scan QR Code di atas.';
    } else {
      qrImg.style.display = 'none';
      qrImg.src = '';
      if (lastError) {
        statusText.style.color = '#dc2626';
        statusText.textContent = lastError;
      } else if (status === 'connecting') {
        statusText.style.color = '#334155';
        statusText.textContent = 'Meminta QR baru... Sedang menghubungkan ke Chromium WhatsApp Web, mohon tunggu...';
      } else {
        statusText.style.color = '';
        statusText.textContent =
          'Sesi WhatsApp belum terhubung. Klik "Minta QR Baru" untuk memunculkan QR Code.';
      }
    }
  }
}

function renderPerAccountLogoutBar(accounts, activeBotId) {
  const container = document.getElementById('accountQuickList');
  if (!container) return;
  const list = Array.isArray(accounts) ? accounts : [];
  if (!list.length) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = list.map((acc) => {
    const id = String(acc.id || '');
    const name = escapeHtml(acc.name || acc.account_name || id);
    const st = String(acc.status || 'disconnected');
    const isConn = st === 'connected';
    const isActive = id === activeBotId;
    const dot = isConn ? '🟢' : (st === 'connecting' || st === 'qr' || st === 'qr_ready' ? '🟡' : '⚪');
    const borderStyle = isActive ? 'border: 1.5px solid #2563eb; background: #eff6ff;' : 'border: 1px solid #cbd5e1; background: #f8fafc;';
    return `
      <div style="display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;font-size:0.78rem;${borderStyle}">
        <span style="cursor:pointer;font-weight:${isActive ? '700' : '500'};" onclick="switchAccount('${escapeHtml(id)}')" title="Beralih ke akun ${name}">
          ${dot} ${name}
        </span>
        <button type="button" class="warn sm" style="padding:1px 7px;font-size:0.72rem;line-height:1.3;" onclick="logoutAccount('${escapeHtml(id)}')" title="Logout WhatsApp untuk akun ${name}">
          🚪 Logout
        </button>
      </div>
    `;
  }).join('');
}

function applyStateToUi(data, forceFormSync = false) {
  const state = window.AppState;
  const safeData = (data && typeof data === 'object') ? data : {};
  const cfg = safeData.config || safeData.botConfig || {};

  state.latestBotConfig = cfg;
  window.currentBotConfig = cfg;

  state.rawLogsCache = Array.isArray(safeData.recentLogs)
    ? safeData.recentLogs
    : Array.isArray(safeData.logs)
      ? safeData.logs
      : [];

  state.adminQueueCache = Array.isArray(safeData.adminQueue) ? safeData.adminQueue : [];
  state.pendingTransfersCache = Array.isArray(safeData.pendingTransfers)
    ? safeData.pendingTransfers
    : [];
  state.currentRules = Array.isArray(safeData.rules) ? safeData.rules : [];
  state.bcCampaignsCache = Array.isArray(safeData.broadcasts) ? safeData.broadcasts : [];

  if (Array.isArray(safeData.groups) && safeData.groups.length > 0) {
    state.waGroupsCache = safeData.groups;
  }

  try {
    const rawTargets = cfg.group_forward_targets;
    if (Array.isArray(rawTargets)) {
      state.groupForwardTargets = rawTargets;
    } else if (typeof rawTargets === 'string' && rawTargets.trim()) {
      state.groupForwardTargets = JSON.parse(rawTargets);
    } else {
      state.groupForwardTargets = [];
    }
  } catch (_) {
    state.groupForwardTargets = [];
  }

  state.accountsCache = Array.isArray(safeData.accounts) ? safeData.accounts : [];
  renderAccountSelector(safeData.accounts, cfg);
  renderPerAccountLogoutBar(state.accountsCache, state.ACTIVE_BOT_ID);
  updateQrAndConnectionUi(cfg, safeData);

  // Render semua panel tab
  renderAdminQueue();
  renderHeldTransfers();
  renderGroupedWhatsAppView();
  renderRulesList();
  if (typeof window.populateGroupSettingsForm === 'function') {
    populateGroupSettingsForm(cfg, forceFormSync);
  }
  populateWaGroupsSelect();
  renderGroupForwardTargets();
  if (typeof window.populateTelegramSettingsForm === 'function') {
    populateTelegramSettingsForm(cfg, forceFormSync);
  }
  if (typeof window.populatePollOptionsForm === 'function') {
    populatePollOptionsForm(cfg, forceFormSync);
  }
populateAiForm(cfg, forceFormSync);
  populateStoreForm(cfg, forceFormSync);
  const currentActiveTab = state.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
  if (currentActiveTab === 'tab-store' && typeof window.renderPricingTab === 'function') {
    window.renderPricingTab();
  }
  renderBroadcastList();
  renderFeatureSidebar();
}

async function pollState(forceFormSync = false) {
  const state = window.AppState;
  if (state.isPolling) return;
  if (state.secretPromptCancelled && !forceFormSync) return;

  state.isPolling = true;
  const badge = document.getElementById('serverConnBadge');

  try {
    const data = await apiFetch('/api/state');
    state.consecutivePollFailures = 0;

    if (badge) {
      badge.style.color = '#4ade80';
      badge.textContent = `Terhubung (${state.SERVER_URL})`;
    }

    applyStateToUi(data, forceFormSync);
  } catch (err) {
    state.consecutivePollFailures += 1;
    if (badge) {
      badge.style.color = '#f87171';
      badge.textContent = err.message || 'Gagal terhubung ke server';
    }
  } finally {
    state.isPolling = false;
  }
}

window.updateQrAndConnectionUi = updateQrAndConnectionUi;
window.applyStateToUi = applyStateToUi;
window.renderPerAccountLogoutBar = renderPerAccountLogoutBar;
window.pollState = pollState;

document.addEventListener('DOMContentLoaded', async () => {
  // Pasang toolbar variabel data toko pada seluruh textarea template
  mountStoreVarToolbar('replyInput', 'ruleReplyLivePreview');
  mountStoreVarToolbar('followupReplyInput', 'followupReplyLivePreview');
  mountStoreVarToolbar('offHoursReplyInput', 'offHoursReplyLivePreview');
  mountStoreVarToolbar('botFooterTextInput', 'botFooterLivePreview');

  // Pulihkan tab aktif terakhir
  if (typeof window.initDashboardUiMode === 'function') {
    window.initDashboardUiMode();
  }
  const isBasicUiMode = typeof window.getDashboardUiMode === 'function' && window.getDashboardUiMode() === 'basic';
  const savedTab = isBasicUiMode ? 'tab-chat' : (localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat');
  switchTab(savedTab);

  // Pada domain hosted, authProfile.js menangani inisialisasi sesi & poll pertama
  const isHosted = typeof window.isHostedDomain === 'function' && window.isHostedDomain();
  if (!isHosted) {
    await syncServerUrlFromSupabase();
    if (typeof window.autoFetchServerSecret === 'function') {
      await window.autoFetchServerSecret();
    }
    await pollState(true);
  }

  // Polling berkala setiap 5 detik untuk pembaruan chat, antrean, QR, dan broadcast
  setInterval(() => {
    if (document.hidden) return;
    if (window.AppState.consecutivePollFailures >= 5) return;
    pollState(false);
  }, 5000);
});
/* === APP_POLL_GUARD_V1 === */
(function () {
  if (window.__APP_POLL_GUARD_INSTALLED__) return;
  window.__APP_POLL_GUARD_INSTALLED__ = true;

  const origPollState = window.pollState;
  if (typeof origPollState === "function") {
    window.pollState = async function guardedPollState(forcePopulate) {
      const guard = window.FormEditGuard;
      if (forcePopulate === true && guard) {
        guard.clearDirty();
      } else if (guard && document.activeElement && guard.isProtectedField(document.activeElement)) {
        guard.recordField(document.activeElement);
      }

      const result = await origPollState.apply(this, arguments);

      if (guard && forcePopulate !== true) {
        guard.restoreProtectedFields();
        setTimeout(() => guard.restoreProtectedFields(), 40);
      }
      return result;
    };
  }

  const origSwitchAccount = window.switchAccount;
  if (typeof origSwitchAccount === "function") {
    window.switchAccount = async function guardedSwitchAccount(botId) {
      if (window.FormEditGuard) {
        window.FormEditGuard.clearDirty();
      }
      const res = await origSwitchAccount.apply(this, arguments);
      if (typeof window.renderMasterSelectedUserProfile === "function") {
        await window.renderMasterSelectedUserProfile(true);
      }
      return res;
    };
  }
})();
/* === APP_STATE_VISIBILITY_SYNC_V1 === */
(function () {
  if (window.__APP_STATE_VISIBILITY_SYNC_V1__) return;
  window.__APP_STATE_VISIBILITY_SYNC_V1__ = true;

  const origApplyStateToUi = window.applyStateToUi;
  if (typeof origApplyStateToUi === 'function') {
    window.applyStateToUi = function wrappedApplyStateToUi(data, forceFormSync) {
      const res = origApplyStateToUi.apply(this, arguments);
      const isBasic = typeof window.getDashboardUiMode === 'function' && window.getDashboardUiMode() === 'basic';
      const activeTab = isBasic
        ? 'tab-chat'
        : (window.AppState?.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat');
      if (typeof window.syncTabFeatureCards === 'function') {
        window.syncTabFeatureCards(null, activeTab);
      }
      if (typeof window.syncGroupTabVisibility === 'function') {
        window.syncGroupTabVisibility();
      }
      if (typeof window.syncTelegramCardVisibility === 'function') {
        window.syncTelegramCardVisibility();
      }
      return res;
    };
  }
})();
