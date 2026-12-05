// ============================================================================
// AKSI MULTI-AKUN, UPLOAD MEDIA, SAKLAR BOT, & REFRESH SESI QR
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

  try {
    await apiFetch('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        id,
        name,
        bot_role_name: 'Customer Service',
        store_name: name,
        auto_start: true
      })
    });

    await switchAccount(id);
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

async function restartAccountSession() {
  const activeId = window.AppState.ACTIVE_BOT_ID;
  const statusEl = document.getElementById('statusText');
  if (statusEl) {
    statusEl.textContent = 'Meminta sesi & QR Code baru dari server laptop...';
  }

  try {
    await apiFetch(`/api/accounts/${encodeURIComponent(activeId)}/connect`, {
      method: 'POST',
      body: JSON.stringify({
        bot_id: activeId,
        forceRestart: true
      })
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal memuat ulang sesi WhatsApp: ${err.message}`);
  }
}

window.handleMediaUpload = handleMediaUpload;
window.addNewAccount = addNewAccount;
window.deleteActiveAccount = deleteActiveAccount;
window.toggleBotEnabled = toggleBotEnabled;

async function logoutAccount(targetBotId) {
  const activeId = String(targetBotId || window.AppState.ACTIVE_BOT_ID || 'bot_utama').trim();
  const accounts = Array.isArray(window.AppState.accountsCache) ? window.AppState.accountsCache : [];
  const accObj = accounts.find((a) => a.id === activeId);
  const label = accObj ? `${accObj.name || accObj.account_name || activeId} (${activeId})` : activeId;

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
      body: JSON.stringify({
        bot_id: activeId,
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

window.restartAccountSession = restartAccountSession;
window.logoutAccount = logoutAccount;
window.logoutActiveAccount = logoutActiveAccount;