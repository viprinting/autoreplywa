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