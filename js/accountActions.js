// ============================================================================
// AKSI MULTI-AKUN, UPLOAD MEDIA, SAKLAR BOT, & REFRESH SESI QR [3001|WWebJS]
// ============================================================================
async function handleMediaUpload(event, targetInputId) {
  const file = event.target?.files?.[0];
  if (!file) return;

  const targetInput = document.getElementById(targetInputId);
  try {
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat.'));
      reader.readAsDataURL(file);
    });

    const res = await apiFetch('/api/upload', {
      method: 'POST',
      timeoutMs: 25000,
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        fileName: file.name,
        base64Data
      })
    });

    const uploadedUrl = res.mediaUrl || res.url || '';
    if (!uploadedUrl) {
      throw new Error('Server tidak mengembalikan URL media.');
    }

    if (targetInput) {
      targetInput.value = uploadedUrl;
    }
  } catch (err) {
    alert(`Gagal mengunggah file media: ${err.message}`);
  }
}

async function addNewAccount() {
  const rawName = window.prompt('Masukkan nama akun WhatsApp / cabang baru (contoh: Vi Printing):');
  if (!rawName || !rawName.trim()) return;

  const name = rawName.trim();
  const suggestedId =
    'bot_' +
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);

  const rawId = window.prompt('Masukkan ID unik akun (huruf kecil, angka, underscore):', suggestedId);
  if (!rawId || !rawId.trim()) return;

  const id = rawId.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');

  const rawEngineChoice = window.prompt(
    `Pilih engine koneksi WhatsApp untuk "${name}":\n1 = [3001|WWebJS] (WhatsApp Web JS - Direkomendasikan)\n2 = [3000|Baileys]`,
    '1'
  );
  if (rawEngineChoice === null) return;
  const chosenEngine = String(rawEngineChoice).trim() === '2' ? 'baileys' : 'wwebjs';

  if (typeof window.setAccountWaEngine === 'function') {
    window.setAccountWaEngine(id, chosenEngine);
  }

  try {
    await apiFetch('/api/accounts', {
      method: 'POST',
      waEngine: chosenEngine,
      botId: id,
      body: JSON.stringify({
        id,
        name,
        bot_role_name: 'Customer Service',
        store_name: name,
        engine: chosenEngine,
        auto_start: true
      })
    });

    await switchAccount(id);
    if (chosenEngine === 'wwebjs') {
      await connectAccountWithWwebjs(id);
    }
  } catch (err) {
    alert(`Gagal menambahkan akun baru: ${err.message}`);
  }
}

async function deleteActiveAccount() {
  const activeId = window.AppState.ACTIVE_BOT_ID;
  if (activeId === 'bot_utama') {
    alert('Akun utama (bot_utama) tidak dapat dihapus.');
    return;
  }

  if (
    !window.confirm(
      `Yakin ingin menghapus akun "${activeId}" beserta sesi WhatsApp-nya? Tindakan ini tidak dapat dibatalkan.`
    )
  ) {
    return;
  }

  try {
    await apiFetch(`/api/accounts/${encodeURIComponent(activeId)}`, {
      method: 'DELETE'
    });
    await switchAccount('bot_utama');
  } catch (err) {
    alert(`Gagal menghapus akun: ${err.message}`);
  }
}

async function toggleBotEnabled(isEnabled) {
  const state = window.AppState;
  const activeId = state.ACTIVE_BOT_ID || 'bot_utama';
  const toggleEl = document.getElementById('toggleActive');
  const nextEnabled = Boolean(isEnabled);

  state.isTogglingBotEnabled = true;
  if (toggleEl) toggleEl.disabled = true;

  try {
    const res = await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: activeId,
        enabled: nextEnabled
      })
    });

    const savedEnabled =
      res?.botConfig?.enabled !== undefined
        ? Boolean(res.botConfig.enabled)
        : nextEnabled;

    if (state.latestBotConfig && typeof state.latestBotConfig === 'object') {
      state.latestBotConfig.enabled = savedEnabled;
    }
    if (toggleEl) {
      toggleEl.checked = savedEnabled;
    }

    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal mengubah status aktif bot: ${err.message}`);
    if (toggleEl) toggleEl.checked = !nextEnabled;
  } finally {
    state.isTogglingBotEnabled = false;
    if (toggleEl) toggleEl.disabled = false;
  }
}

let __waQrFastPollTimer = null;

function startFastQrPolling(targetBotId, durationMs = 30000) {
  if (__waQrFastPollTimer) {
    clearInterval(__waQrFastPollTimer);
    __waQrFastPollTimer = null;
  }
  const startedAt = Date.now();
  __waQrFastPollTimer = setInterval(async () => {
    const currentId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
    if (currentId !== targetBotId || Date.now() - startedAt > durationMs) {
      clearInterval(__waQrFastPollTimer);
      __waQrFastPollTimer = null;
      return;
    }
    const cfg = window.AppState?.latestBotConfig || {};
    const st = String(cfg.status || '');
    const hasQr = Boolean(cfg.qr_code || cfg.qr);
    const hasErr = Boolean(String(cfg.last_error || '').trim());
    if (st === 'connected' || hasQr || hasErr) {
      clearInterval(__waQrFastPollTimer);
      __waQrFastPollTimer = null;
      return;
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  }, 1500);
}

async function restartAccountSession(preferredEngine = '') {
  const activeId = window.AppState.ACTIVE_BOT_ID || 'bot_utama';
  const resolvedEngine = 'wwebjs';

  if (typeof window.setAccountWaEngine === 'function') {
    window.setAccountWaEngine(activeId, resolvedEngine);
  }

  const qrSection = document.getElementById('qrSection');
  const qrImg = document.getElementById('qrImage');
  const statusEl = document.getElementById('statusText');
  const actionButtons = Array.from(document.querySelectorAll('#qrSection button, #waEngineQuickControlBar button'));

  actionButtons.forEach((btn) => { btn.disabled = true; });
  if (qrSection) {
    qrSection.classList.remove('hidden');
  }
  if (qrImg) {
    qrImg.style.display = 'none';
    qrImg.src = '';
  }
  if (statusEl) {
    statusEl.style.color = '#334155';
    statusEl.textContent = 'Meminta QR baru... Sedang menyiapkan Chromium [3001|WWebJS], mohon tunggu...';
  }

  startFastQrPolling(activeId, 35000);

  try {
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(activeId)}/connect`, {
      method: 'POST',
      timeoutMs: 35000,
      waEngine: resolvedEngine,
      botId: activeId,
      body: JSON.stringify({
        bot_id: activeId,
        engine: resolvedEngine,
        forceRestart: true,
        forceNewQr: true
      })
    });

    if (res && typeof window.updateQrAndConnectionUi === 'function') {
      window.updateQrAndConnectionUi(res, res);
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    if (__waQrFastPollTimer) {
      clearInterval(__waQrFastPollTimer);
      __waQrFastPollTimer = null;
    }
    if (statusEl) {
      statusEl.style.color = '#dc2626';
      statusEl.textContent = `Gagal meminta QR baru: ${err.message}`;
    }
    alert(`Gagal memuat ulang sesi WhatsApp ([3001|WWebJS]): ${err.message}`);
  } finally {
    actionButtons.forEach((btn) => { btn.disabled = false; });
  }
}

async function connectAccountWithWwebjs(targetBotId = '') {
  const activeId = String(targetBotId || window.AppState.ACTIVE_BOT_ID || 'bot_utama').trim();
  if (activeId && activeId !== window.AppState.ACTIVE_BOT_ID && typeof window.switchAccount === 'function') {
    await window.switchAccount(activeId);
  }
  if (typeof window.setAccountWaEngine === 'function') {
    window.setAccountWaEngine(activeId, 'wwebjs');
  }
  updateEngineControlBar();
  return restartAccountSession('wwebjs');
}

async function switchAccountEngine(nextEngine, targetBotId = '') {
  const activeId = String(targetBotId || window.AppState.ACTIVE_BOT_ID || 'bot_utama').trim();
  const cleanEngine = nextEngine === 'baileys' ? 'baileys' : 'wwebjs';
  if (typeof window.setAccountWaEngine === 'function') {
    window.setAccountWaEngine(activeId, cleanEngine);
  }
  updateEngineControlBar();
  return restartAccountSession(cleanEngine);
}

async function logoutAccount(targetBotId) {
  const activeId = String(targetBotId || window.AppState.ACTIVE_BOT_ID || 'bot_utama').trim();
  const accounts = Array.isArray(window.AppState.accountsCache) ? window.AppState.accountsCache : [];
  const accObj = accounts.find((a) => a.id === activeId);
  const label = accObj ? `${accObj.name || accObj.account_name || activeId} (${activeId})` : activeId;
  const activeEngine = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(activeId) : 'wwebjs';

  if (
    !window.confirm(
      `Yakin ingin LOGOUT akun WhatsApp "${label}"?\n\nTautan perangkat WhatsApp akan diputuskan dan sesi login dihapus (perlu scan QR ulang untuk menghubungkan kembali). Data pengaturan & aturan bot tetap aman.`
    )
  ) {
    return;
  }

  const statusEl = document.getElementById('statusText');
  if (activeId === window.AppState.ACTIVE_BOT_ID && statusEl) {
    statusEl.textContent = `Sedang logout sesi WhatsApp untuk ${label}...`;
  }

  try {
    await apiFetch(`/api/accounts/${encodeURIComponent(activeId)}/logout`, {
      method: 'POST',
      timeoutMs: 20000,
      waEngine: activeEngine,
      botId: activeId,
      body: JSON.stringify({
        bot_id: activeId,
        engine: activeEngine,
        logout: true,
        clearAuth: true
      })
    });

    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
    alert(`Akun WhatsApp "${label}" berhasil logout.`);
  } catch (err) {
    alert(`Gagal logout akun WhatsApp: ${err.message}`);
  }
}

async function logoutActiveAccount() {
  return logoutAccount(window.AppState.ACTIVE_BOT_ID);
}

function updateEngineControlBar() {
  const activeId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  const engine = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(activeId) : 'wwebjs';
  const isWwebjs = engine === 'wwebjs';

  let bar = document.getElementById('waEngineQuickControlBar');
  if (!bar) {
    const anchor = document.getElementById('qrSection') || document.getElementById('statusText')?.parentElement;
    if (!anchor || !anchor.parentNode) return;

    bar = document.createElement('div');
    bar.id = 'waEngineQuickControlBar';
    bar.style.cssText =
      'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:10px 0;padding:8px 12px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;font-size:0.83rem;';
    anchor.parentNode.insertBefore(bar, anchor);
  }

  const badgeHtml = isWwebjs
    ? `<span style="background:#dcfce7;color:#166534;border:1px solid #86efac;padding:2px 8px;border-radius:999px;font-weight:700;">[3001|WWebJS]</span>`
    : `<span style="background:#e0f2fe;color:#075985;border:1px solid #7dd3fc;padding:2px 8px;border-radius:999px;font-weight:700;">[3000|Baileys]</span>`;

  bar.innerHTML =
    `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">` +
      `<span>Engine Akun <code>${activeId}</code>:</span>${badgeHtml}` +
    `</div>` +
    `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">` +
      `<button type="button" class="primary sm" onclick="connectAccountWithWwebjs()">🔗 Tautkan WA [3001|WWebJS]</button>` +
      `<button type="button" class="secondary sm" onclick="switchAccountEngine('${isWwebjs ? 'baileys' : 'wwebjs'}')">` +
        `Ganti ke ${isWwebjs ? '[3000|Baileys]' : '[3001|WWebJS]'}` +
      `</button>` +
    `</div>`;
}

window.addEventListener('wa-engine-changed', updateEngineControlBar);
document.addEventListener('DOMContentLoaded', () => {
  updateEngineControlBar();
  setInterval(updateEngineControlBar, 2000);
});

window.handleMediaUpload = handleMediaUpload;
window.addNewAccount = addNewAccount;
window.deleteActiveAccount = deleteActiveAccount;
window.toggleBotEnabled = toggleBotEnabled;
window.restartAccountSession = restartAccountSession;
window.connectAccountWithWwebjs = connectAccountWithWwebjs;
window.switchAccountEngine = switchAccountEngine;
window.logoutAccount = logoutAccount;
window.logoutActiveAccount = logoutActiveAccount;
window.updateEngineControlBar = updateEngineControlBar;


// ============================================================================
// TAHAP 4: MODAL TAMBAH AKUN (WA / TELEGRAM-ONLY) & KONFIGURASI PER AKUN
// ============================================================================
let __newAccountIdManuallyEdited = false;

function isAccountWaEnabled(cfgOrAcc) {
  if (!cfgOrAcc || typeof cfgOrAcc !== 'object') return true;
  if (cfgOrAcc.wa_enabled !== undefined && cfgOrAcc.wa_enabled !== null && cfgOrAcc.wa_enabled !== '') {
    return Number(cfgOrAcc.wa_enabled) === 1 || cfgOrAcc.wa_enabled === true;
  }
  const eng = String(cfgOrAcc.engine || cfgOrAcc.wa_engine || '').trim().toLowerCase();
  if (eng === 'telegram_only' || eng === 'none' || eng === 'off') return false;
  return true;
}

function syncNewAccountIdSuggestion(rawName) {
  if (__newAccountIdManuallyEdited) return;
  const idInput = document.getElementById('newAccIdInput');
  if (!idInput) return;
  const clean = String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  idInput.value = clean ? `bot_${clean}` : '';
}

function onNewAccountWaModeToggle() {
  const cb = document.getElementById('newAccWaEnabledCheckbox');
  const hint = document.getElementById('newAccModeHint');
  const engWrap = document.getElementById('newAccEngineSelectWrap');
  const waEnabled = cb ? cb.checked : true;

  if (engWrap) {
    engWrap.classList.toggle('hidden', !waEnabled);
  }
  if (hint) {
    if (waEnabled) {
      hint.innerHTML = '✅ <strong>Mode WhatsApp + Telegram:</strong> Setelah akun dibuat, Anda akan diarahkan untuk memindai QR WhatsApp [3001|WWebJS].';
    } else {
      hint.innerHTML = '✈️ <strong>Mode Khusus Bot Telegram (Tanpa WhatsApp):</strong> Akun tidak menjalankan sesi WhatsApp/QR. Anda akan langsung diarahkan ke pengaturan <strong>Bot Token Telegram &amp; Supabase</strong> akun ini.';
    }
  }
}

function openAddAccountModal() {
  const modal = document.getElementById('addAccountModal');
  if (!modal) return;
  __newAccountIdManuallyEdited = false;

  const nameInput = document.getElementById('newAccNameInput');
  const idInput = document.getElementById('newAccIdInput');
  const waCb = document.getElementById('newAccWaEnabledCheckbox');
  const engSel = document.getElementById('newAccEngineSelect');

  if (nameInput) nameInput.value = '';
  if (idInput) {
    idInput.value = '';
    idInput.oninput = () => {
      __newAccountIdManuallyEdited = true;
    };
  }
  if (waCb) waCb.checked = true;
  if (engSel) engSel.value = 'wwebjs';
  onNewAccountWaModeToggle();

  modal.classList.remove('hidden');
  setTimeout(() => {
    if (nameInput) nameInput.focus();
  }, 50);
}

function closeAddAccountModal() {
  const modal = document.getElementById('addAccountModal');
  if (modal) modal.classList.add('hidden');
}

async function submitAddAccountModal(event) {
  if (event) event.preventDefault();

  const nameInput = document.getElementById('newAccNameInput');
  const idInput = document.getElementById('newAccIdInput');
  const waCb = document.getElementById('newAccWaEnabledCheckbox');
  const engSel = document.getElementById('newAccEngineSelect');
  const submitBtn = document.getElementById('btnSubmitNewAccount');

  const name = String(nameInput?.value || '').trim();
  const id = String(idInput?.value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_');
  const waEnabled = waCb ? (waCb.checked ? 1 : 0) : 1;
  const chosenEngine = waEnabled === 1
    ? (engSel?.value === 'baileys' ? 'baileys' : 'wwebjs')
    : 'telegram_only';

  if (!name || !id) {
    alert('Nama toko dan ID unik akun wajib diisi.');
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = '⏳ Membuat Akun...';
  }

  try {
    if (typeof window.setAccountWaEngine === 'function' && waEnabled === 1) {
      window.setAccountWaEngine(id, chosenEngine);
    }

    await apiFetch('/api/accounts', {
      method: 'POST',
      waEngine: waEnabled === 1 ? chosenEngine : 'wwebjs',
      botId: id,
      body: JSON.stringify({
        id,
        name,
        bot_role_name: 'Customer Service',
        store_name: name,
        wa_enabled: waEnabled,
        telegram_enabled: waEnabled === 0 ? 1 : 0,
        engine: chosenEngine,
        auto_start: waEnabled === 1
      })
    });

    closeAddAccountModal();

    if (typeof window.switchAccount === 'function') {
      await window.switchAccount(id);
    }

    if (waEnabled === 1) {
      if (chosenEngine === 'wwebjs' && typeof window.connectAccountWithWwebjs === 'function') {
        await window.connectAccountWithWwebjs(id);
      }
    } else {
      // Mode Khusus Bot Telegram: langsung arahkan ke pengaturan Telegram & Supabase akun tersebut
      if (typeof window.focusFeatureCard === 'function') {
        window.focusFeatureCard('accountHeaderCard', 'tab-account');
      } else if (typeof window.switchTab === 'function') {
        window.switchTab('tab-account');
      }
      if (typeof window.pollState === 'function') {
        await window.pollState(true);
      }
      setTimeout(() => {
        const card = document.getElementById('accountIntegrationSettingsCard');
        const tokenEl = document.getElementById('accTgBotTokenInput');
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (tokenEl) tokenEl.focus();
      }, 150);
    }
  } catch (err) {
    alert(`Gagal menambahkan akun baru: ${err.message}`);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = '🚀 Buat Akun Toko';
    }
  }
}

// Override addNewAccount agar membuka modal baru
addNewAccount = async function addNewAccountModalWrapper() {
  openAddAccountModal();
};

function syncAccountTelegramOnlyUi(cfg, accountsList) {
  const state = window.AppState || {};
  const activeId = String(state.ACTIVE_BOT_ID || 'bot_utama').trim();
  const list = Array.isArray(accountsList) ? accountsList : (state.accountsCache || []);
  const activeAcc = list.find((a) => String(a?.id || '') === activeId) || {};
  const merged = Object.assign({}, activeAcc, cfg || {});
  const waEnabled = isAccountWaEnabled(merged);

  // 1. Lencana [Telegram Only] pada Header Akun & Sidebar
  const headerTgBadge = document.getElementById('accountTelegramOnlyBadge');
  if (headerTgBadge) {
    headerTgBadge.classList.toggle('hidden', waEnabled);
  }
  const sidebarTgBadge = document.getElementById('fnSidebarTelegramOnlyBadge');
  if (sidebarTgBadge) {
    sidebarTgBadge.classList.toggle('hidden', waEnabled);
  }
  const modeBadge = document.getElementById('accIntegrationModeBadge');
  if (modeBadge) {
    if (waEnabled) {
      modeBadge.className = 'sync-pill ok';
      modeBadge.textContent = 'WhatsApp + Telegram';
    } else {
      modeBadge.className = 'sync-pill ai';
      modeBadge.textContent = '[Telegram Only]';
    }
  }

  // 2. Pastikan opsi dropdown #accountSelect menampilkan [Telegram Only] untuk akun wa_enabled = 0
  const selectEl = document.getElementById('accountSelect');
  if (selectEl && list.length > 0) {
    Array.from(selectEl.options).forEach((opt) => {
      const acc = list.find((a) => String(a?.id || '') === String(opt.value || ''));
      if (acc && !isAccountWaEnabled(acc)) {
        if (!opt.textContent.includes('[Telegram Only]')) {
          opt.textContent = `${opt.textContent} [Telegram Only]`;
        }
      }
    });
  }

  // 3. Sembunyikan panel Scan QR WhatsApp, Logout WA, & Quick Engine Bar jika wa_enabled = 0
  const qrSection = document.getElementById('qrSection');
  const btnLogoutWa = document.getElementById('btnLogoutAccount');
  const engineBar = document.getElementById('waEngineQuickControlBar');

  if (!waEnabled) {
    if (qrSection) qrSection.classList.add('hidden');
    if (btnLogoutWa) btnLogoutWa.classList.add('hidden');
    if (engineBar) engineBar.style.display = 'none';
  } else {
    if (btnLogoutWa) btnLogoutWa.classList.remove('hidden');
    if (engineBar) engineBar.style.display = 'flex';
  }
}

function populateAccountIntegrationSettingsForm(cfg, force = false) {
  const safeCfg = (cfg && typeof cfg === 'object') ? cfg : {};
  const state = window.AppState || {};
  const activeId = String(state.ACTIVE_BOT_ID || safeCfg.id || 'bot_utama').trim();

  const labelEl = document.getElementById('accIntegrationBotLabel');
  if (labelEl) labelEl.textContent = activeId;

  const card = document.getElementById('accountIntegrationSettingsCard');
  const activeEl = document.activeElement;
  if (!force && card && activeEl && card.contains(activeEl)) {
    return;
  }

  const tgEnabledEl = document.getElementById('accTgEnabledCheckbox');
  const tgTokenEl = document.getElementById('accTgBotTokenInput');
  const tgAdminEl = document.getElementById('accTgAdminChatIdInput');
  const tgEscEl = document.getElementById('accTgEscalationChatIdInput');

  const sbTransUrlEl = document.getElementById('accSbTransUrlInput');
  const sbTransKeyEl = document.getElementById('accSbTransKeyInput');
  const sbHrdUrlEl = document.getElementById('accSbHrdUrlInput');
  const sbHrdKeyEl = document.getElementById('accSbHrdKeyInput');

  if (tgEnabledEl) {
    tgEnabledEl.checked =
      Number(safeCfg.telegram_enabled ?? safeCfg.tg_enabled ?? 0) === 1 ||
      safeCfg.telegram_enabled === true;
  }
  if (tgTokenEl) {
    tgTokenEl.value = String(safeCfg.telegram_bot_token ?? safeCfg.tg_bot_token ?? '');
  }
  if (tgAdminEl) {
    tgAdminEl.value = String(safeCfg.telegram_chat_id ?? safeCfg.telegram_admin_chat_id ?? safeCfg.tg_chat_id ?? '');
  }
  if (tgEscEl) {
    tgEscEl.value = String(safeCfg.telegram_escalation_chat_id ?? safeCfg.tg_escalation_chat_id ?? safeCfg.telegram_admin_ids ?? '');
  }

  if (sbTransUrlEl) {
    sbTransUrlEl.value = String(safeCfg.supabase_url ?? safeCfg.sb_transaksi_url ?? '');
  }
  if (sbTransKeyEl) {
    sbTransKeyEl.value = String(
      safeCfg.supabase_service_role_key ||
      safeCfg.supabase_anon_key ||
      safeCfg.supabase_key ||
      safeCfg.sb_transaksi_key ||
      ''
    );
  }

  if (sbHrdUrlEl) {
    sbHrdUrlEl.value = String(safeCfg.hris_supabase_url ?? safeCfg.hrd_supabase_url ?? safeCfg.supabase_hrd_url ?? safeCfg.sb_hrd_url ?? '');
  }
  if (sbHrdKeyEl) {
    sbHrdKeyEl.value = String(
      safeCfg.hris_supabase_anon_key ||
      safeCfg.hrd_supabase_service_role_key ||
      safeCfg.hrd_supabase_anon_key ||
      safeCfg.supabase_hrd_key ||
      safeCfg.sb_hrd_key ||
      ''
    );
  }
}

async function saveAccountIntegrationSettings() {
  const activeId = String(window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim();
  const btn = document.getElementById('btnSaveAccountIntegrations');

  const tgEnabled = document.getElementById('accTgEnabledCheckbox')?.checked ? 1 : 0;
  const tgToken = String(document.getElementById('accTgBotTokenInput')?.value || '').trim();
  const tgAdminChatId = String(document.getElementById('accTgAdminChatIdInput')?.value || '').trim();
  const tgEscalationChatId = String(document.getElementById('accTgEscalationChatIdInput')?.value || '').trim();

  const sbTransUrl = String(document.getElementById('accSbTransUrlInput')?.value || '').trim();
  const sbTransKey = String(document.getElementById('accSbTransKeyInput')?.value || '').trim();
  const sbHrdUrl = String(document.getElementById('accSbHrdUrlInput')?.value || '').trim();
  const sbHrdKey = String(document.getElementById('accSbHrdKeyInput')?.value || '').trim();

  const payload = {
    bot_id: activeId,
    telegram_enabled: tgEnabled,
    telegram_bot_token: tgToken,
    telegram_chat_id: tgAdminChatId,
    telegram_admin_chat_id: tgAdminChatId,
    telegram_escalation_chat_id: tgEscalationChatId,
    supabase_url: sbTransUrl,
    supabase_anon_key: sbTransKey,
    supabase_service_role_key: sbTransKey,
    hris_supabase_url: sbHrdUrl,
    hris_supabase_anon_key: sbHrdKey,
    hrd_supabase_url: sbHrdUrl,
    supabase_hrd_url: sbHrdUrl,
    hrd_supabase_anon_key: sbHrdKey,
    hrd_supabase_service_role_key: sbHrdKey,
    supabase_hrd_key: sbHrdKey
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Menyimpan...';
  }

  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    // Sinkronkan juga ke endpoint /api/bot-config jika tersedia di backend
    try {
      await apiFetch('/api/bot-config', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    } catch (_) {}

    if (window.AppState) {
      window.AppState.activeBotSupabaseConfig = {
        bot_id: activeId,
        supabase_url: sbTransUrl,
        supabase_anon_key: sbTransKey,
        supabase_service_role_key: sbTransKey,
        fetchedAt: Date.now()
      };
    }

    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
    alert(`Konfigurasi Telegram & Supabase untuk akun "${activeId}" berhasil disimpan!`);
  } catch (err) {
    alert(`Gagal menyimpan konfigurasi akun: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '💾 Simpan Pengaturan Telegram & Supabase';
    }
  }
}

async function testAccountTelegramConnection() {
  const activeId = String(window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim();
  const token = String(document.getElementById('accTgBotTokenInput')?.value || '').trim();
  const chatId = String(document.getElementById('accTgAdminChatIdInput')?.value || '').trim();
  const escalationChatId = String(document.getElementById('accTgEscalationChatIdInput')?.value || '').trim();
  const feedbackBox = document.getElementById('accTgTestFeedback');
  const btn = document.getElementById('btnAccTestTelegram');

  if (!token) {
    alert('Masukkan Bot Token Telegram terlebih dahulu sebelum mengetes koneksi.');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Menguji Koneksi...';
  }
  if (feedbackBox) {
    feedbackBox.classList.remove('hidden');
    feedbackBox.style.background = '#eff6ff';
    feedbackBox.style.color = '#1e40af';
    feedbackBox.textContent = '⏳ Menghubungi server & API Telegram...';
  }

  try {
    let resultMsg = '';
    try {
      const res = await apiFetch('/api/telegram/test', {
        method: 'POST',
        body: JSON.stringify({
          bot_id: activeId,
          telegram_bot_token: token,
          telegram_chat_id: chatId,
          telegram_escalation_chat_id: escalationChatId
        })
      });
      resultMsg = res?.message || 'Koneksi Bot Telegram berhasil & pesan uji terkirim!';
    } catch (backendErr) {
      // Fallback langsung ke Telegram Bot API getMe / sendMessage jika endpoint lokal belum tersedia
      const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`);
      const meJson = await meRes.json();
      if (!meJson.ok) {
        throw new Error(meJson.description || backendErr.message || 'Token Telegram tidak valid.');
      }
      const botUser = meJson.result?.username ? `@${meJson.result.username}` : meJson.result?.first_name || 'Bot';
      if (chatId) {
        const sendRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: `✅ Tes Koneksi Berhasil!\nAkun Toko: ${activeId}\nBot: ${botUser}`
          })
        });
        const sendJson = await sendRes.json();
        if (!sendJson.ok) {
          throw new Error(`Bot ${botUser} aktif, namun gagal kirim ke Chat ID ${chatId}: ${sendJson.description}`);
        }
        resultMsg = `Terhubung ke ${botUser} dan pesan tes berhasil dikirim ke Chat ID ${chatId}!`;
      } else {
        resultMsg = `Token valid! Terhubung dengan bot ${botUser} (isi Chat ID Admin untuk mengirim pesan tes).`;
      }
    }

    if (feedbackBox) {
      feedbackBox.style.background = '#dcfce7';
      feedbackBox.style.color = '#166534';
      feedbackBox.textContent = `✅ ${resultMsg}`;
    }
  } catch (err) {
    if (feedbackBox) {
      feedbackBox.style.background = '#fef2f2';
      feedbackBox.style.color = '#b91c1c';
      feedbackBox.textContent = `❌ Gagal: ${err.message}`;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📨 Tes Koneksi Telegram';
    }
  }
}

const __origUpdateEngineControlBar = window.updateEngineControlBar;
window.updateEngineControlBar = function wrappedUpdateEngineControlBar() {
  if (typeof __origUpdateEngineControlBar === 'function') {
    __origUpdateEngineControlBar.apply(this, arguments);
  }
  const cfg = window.AppState?.latestBotConfig || {};
  const list = window.AppState?.accountsCache || [];
  syncAccountTelegramOnlyUi(cfg, list);
};

window.isAccountWaEnabled = isAccountWaEnabled;
window.syncNewAccountIdSuggestion = syncNewAccountIdSuggestion;
window.onNewAccountWaModeToggle = onNewAccountWaModeToggle;
window.openAddAccountModal = openAddAccountModal;
window.closeAddAccountModal = closeAddAccountModal;
window.submitAddAccountModal = submitAddAccountModal;
window.syncAccountTelegramOnlyUi = syncAccountTelegramOnlyUi;
window.populateAccountIntegrationSettingsForm = populateAccountIntegrationSettingsForm;
window.saveAccountIntegrationSettings = saveAccountIntegrationSettings;
window.testAccountTelegramConnection = testAccountTelegramConnection;

/* === HRIS_ACCOUNT_ACTIONS_SAVE_PATCH === */
(function () {
  function readCurrentHrisValuesFromDom() {
    var sameCb = document.getElementById("botHrisSameAsMainSbCheckbox");
    var mainUrlEl = document.getElementById("botSpecificSbUrlInput");
    var mainKeyEl = document.getElementById("botSpecificSbAnonInput");
    var hrisUrlEl = document.getElementById("botHrisSupabaseUrlInput");
    var hrisKeyEl = document.getElementById("botHrisSupabaseAnonKeyInput");

    if (sameCb && sameCb.checked) {
      return {
        hris_supabase_url: String((mainUrlEl && mainUrlEl.value) || "").trim().replace(/\/+$/, ""),
        hris_supabase_anon_key: String((mainKeyEl && mainKeyEl.value) || "").trim()
      };
    }
    return {
      hris_supabase_url: String((hrisUrlEl && hrisUrlEl.value) || "").trim().replace(/\/+$/, ""),
      hris_supabase_anon_key: String((hrisKeyEl && hrisKeyEl.value) || "").trim()
    };
  }

  function applySavedHrisState(updatedCfg, fallbackValues) {
    var section = document.getElementById("botHrisSupabaseSection");
    if (section) section.dataset.dirty = "0";
    var merged = Object.assign(
      {},
      (window.AppState && window.AppState.latestBotConfig) || {},
      window.currentBotConfig || {},
      fallbackValues || {},
      updatedCfg || {}
    );
    if (window.AppState) {
      window.AppState.latestBotConfig = merged;
    }
    window.currentBotConfig = merged;
    if (typeof window.syncHrisSupabaseUi === "function") {
      window.syncHrisSupabaseUi(merged, { force: true });
    }
  }

  if (typeof window.fetch === "function" && !window.__hrisFetchWrapped) {
    window.__hrisFetchWrapped = true;
    var origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      try {
        var isReqObj = (typeof Request !== "undefined") && (input instanceof Request);
        var urlStr = typeof input === "string" ? input : (input && input.url ? String(input.url) : "");
        var method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
        var isConfigSaveEndpoint =
          (method === "POST" || method === "PUT") &&
          (/\/api\/(?:config|bot-config)(?:\?|$)/i.test(urlStr) || /\/api\/accounts\/[^/]+\/config(?:\?|$)/i.test(urlStr));

        if (isConfigSaveEndpoint) {
          var rawBody = (init && typeof init.body === "string") ? init.body : null;
          if (rawBody !== null) {
            var parsedBody = JSON.parse(rawBody);
            if (parsedBody && typeof parsedBody === "object" && ("supabase_url" in parsedBody || "supabase_anon_key" in parsedBody || "supabase_service_role_key" in parsedBody)) {
              var domHris = readCurrentHrisValuesFromDom();
              if (parsedBody.hris_supabase_url === undefined) {
                parsedBody.hris_supabase_url = domHris.hris_supabase_url;
              }
              if (parsedBody.hris_supabase_anon_key === undefined) {
                parsedBody.hris_supabase_anon_key = domHris.hris_supabase_anon_key;
              }
              var nextInit = Object.assign({}, init, { body: JSON.stringify(parsedBody) });
              return origFetch(isReqObj ? urlStr : input, nextInit).then(function (resp) {
                try {
                  resp.clone().json().then(function (data) {
                    var updatedCfg = (data && (data.botConfig || data.config)) || null;
                    applySavedHrisState(updatedCfg, {
                      supabase_url: parsedBody.supabase_url,
                      supabase_anon_key: parsedBody.supabase_anon_key,
                      hris_supabase_url: parsedBody.hris_supabase_url,
                      hris_supabase_anon_key: parsedBody.hris_supabase_anon_key
                    });
                  }).catch(function () {});
                } catch (_) {}
                return resp;
              });
            }
          }
        }
      } catch (_) {}
      return origFetch(input, init);
    };
  }

  function wrapSaveBotSpecificSupabase() {
    if (typeof window.saveBotSpecificSupabaseConfig === "function" && !window.saveBotSpecificSupabaseConfig.__hrisWrapped) {
      var origSave = window.saveBotSpecificSupabaseConfig;
      var wrappedSave = async function () {
        var domHris = readCurrentHrisValuesFromDom();
        var res = await origSave.apply(this, arguments);
        applySavedHrisState(null, domHris);
        return res;
      };
      wrappedSave.__hrisWrapped = true;
      window.saveBotSpecificSupabaseConfig = wrappedSave;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wrapSaveBotSpecificSupabase);
  } else {
    wrapSaveBotSpecificSupabase();
  }
  window.addEventListener("load", wrapSaveBotSpecificSupabase);
})();
/* === END_HRIS_ACCOUNT_ACTIONS_SAVE_PATCH === */
