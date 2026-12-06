// ============================================================================
// TAB 4: DATA TOKO, JAM OPERASIONAL, NOMOR DIKECUALIKAN, & FOOTER BOT
// ============================================================================
function populateStoreForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  const activeEl = document.activeElement;
  const tabEl = document.getElementById('tab-store');
  if (!force && tabEl && activeEl && tabEl.contains(activeEl)) {
    return;
  }

  let cached = {};
  try {
    cached =
      JSON.parse(localStorage.getItem(`${window.STORE_CACHE_PREFIX}${window.AppState.ACTIVE_BOT_ID}`) || '{}') ||
      {};
  } catch (_) {}

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  };

  setVal('storeNameInput', cfg.store_name || cached.store_name || '');
  setVal('storeAdminNameInput', cfg.store_admin_name || cfg.admin_name || cached.store_admin_name || '');
  setVal('storeWhatsappInput', cfg.store_wa_number || cfg.store_whatsapp || cached.store_wa_number || '');
  setVal('storeWebsiteInput', cfg.store_website || cached.store_website || '');
  setVal('storeAddressInput', cfg.store_address || cached.store_address || '');
  setVal('storeMapsUrlInput', cfg.store_maps_url || cfg.store_maps || cached.store_maps_url || '');
  setVal(
    'storeHoursTextInput',
    cfg.store_hours ||
      cached.store_hours ||
      `Senin - Sabtu, ${cfg.off_hours_end || '08:00'} - ${cfg.off_hours_start || '18:00'} WITA`
  );

  setVal('storeBankNameInput', cfg.bank_name || cached.bank_name || '');
  setVal('storeAccountNumberInput', cfg.account_number || cached.account_number || '');
  setVal('storeAccountHolderInput', cfg.account_holder || cached.account_holder || '');

  // Pengaturan Luar Jam Kerja (kolom asli SQLite: off_hours_reply, off_hours_days, off_hours_start, off_hours_end, off_hours_cooldown_min)
  const offReply = String(cfg.off_hours_reply || '');
  const offDays = String(cfg.off_hours_days ?? '0');
  const offEnabledEl = document.getElementById('offHoursEnabledCheckbox');
  if (offEnabledEl) {
    offEnabledEl.checked =
      cfg.off_hours_enabled !== undefined
        ? Boolean(Number(cfg.off_hours_enabled))
        : Boolean(offReply.trim());
  }
  setVal('offHoursEndInput', cfg.off_hours_end || '08:00');
  setVal('offHoursStartInput', cfg.off_hours_start || '18:00');
  setVal('offHoursCooldownInput', cfg.off_hours_cooldown_min ?? 60);

  const closeSunEl = document.getElementById('offHoursCloseSundayCheckbox');
  if (closeSunEl) {
    closeSunEl.checked = offDays.split(',').map((s) => s.trim()).includes('0');
  }
  setVal('offHoursReplyInput', offReply);

  // Nomor Dikecualikan
  setVal('excludedNumbersInput', cfg.excluded_numbers || '');

  if (typeof window.renderExcludedNumbersPreview === 'function') {
  window.renderExcludedNumbersPreview();
}

  // Footer Pesan Bot (kolom asli SQLite: bot_footer_enabled, bot_footer_text)
  const footerEnabledEl = document.getElementById('botFooterEnabledCheckbox');
  if (footerEnabledEl) {
    footerEnabledEl.checked =
      Number(cfg.bot_footer_enabled ?? cfg.footer_enabled) === 1 ||
      cfg.bot_footer_enabled === true;
  }
  setVal('botFooterTextInput', cfg.bot_footer_text ?? cfg.footer_text ?? '');

  refreshAllStoreLivePreviews();
  if (typeof window.loadPricingConfig === 'function' && (!window.AppState.pricingConfigCache || window.AppState.pricingConfigBotId !== window.AppState.ACTIVE_BOT_ID || force)) window.loadPricingConfig(false);
}

async function saveStoreProfile() {
  const storePayload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    store_name: document.getElementById('storeNameInput').value.trim(),
    store_admin_name: document.getElementById('storeAdminNameInput').value.trim(),
    store_wa_number: document.getElementById('storeWhatsappInput').value.trim(),
    store_website: document.getElementById('storeWebsiteInput').value.trim(),
    store_address: document.getElementById('storeAddressInput').value.trim(),
    store_maps_url: document.getElementById('storeMapsUrlInput').value.trim(),
    store_hours: document.getElementById('storeHoursTextInput').value.trim(),
    bank_name: document.getElementById('storeBankNameInput').value.trim(),
    account_number: document.getElementById('storeAccountNumberInput').value.trim(),
    account_holder: document.getElementById('storeAccountHolderInput').value.trim()
  };

  try {
    localStorage.setItem(
      `${window.STORE_CACHE_PREFIX}${window.AppState.ACTIVE_BOT_ID}`,
      JSON.stringify(storePayload)
    );
  } catch (_) {}

  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify(storePayload)
    });
    refreshAllStoreLivePreviews();
    renderAiConnectedStoreBanner('aiConnectedStoreBanner', window.AppState.latestBotConfig);
    alert('Data Toko berhasil disimpan dan disinkronkan ke seluruh template.');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal menyimpan Data Toko: ${err.message}`);
  }
}

async function saveOffHoursSettings() {
  const isEnabled = document.getElementById('offHoursEnabledCheckbox').checked;
  const closeSunday = document.getElementById('offHoursCloseSundayCheckbox').checked;
  const replyText = document.getElementById('offHoursReplyInput').value.trim();

  if (isEnabled && !replyText) {
    alert('Isi teks pesan otomatis luar jam kerja terlebih dahulu.');
    return;
  }

  const payload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    off_hours_reply: isEnabled ? replyText : '',
    off_hours_days: closeSunday ? '0' : '',
    off_hours_start: document.getElementById('offHoursStartInput').value || '18:00',
    off_hours_end: document.getElementById('offHoursEndInput').value || '08:00',
    off_hours_cooldown_min: Number(document.getElementById('offHoursCooldownInput').value || 60)
  };

  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    alert('Pengaturan jam operasional berhasil disimpan.');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal menyimpan pengaturan luar jam kerja: ${err.message}`);
  }
}

async function saveExcludedNumbers() {
  const raw = document.getElementById('excludedNumbersInput').value;
  const cleaned = raw
    .split(/[\n,;]+/)
    .map((s) => s.replace(/[^\d]/g, ''))
    .filter(Boolean)
    .map((num) => (num.startsWith('0') ? `62${num.slice(1)}` : num))
    .join(', ');

  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        excluded_numbers: cleaned
      })
    });
    document.getElementById('excludedNumbersInput').value = cleaned;
    alert('Daftar nomor yang dikecualikan berhasil disimpan.');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal menyimpan nomor dikecualikan: ${err.message}`);
  }
}

async function saveBotFooter() {
  const payload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    bot_footer_enabled: document.getElementById('botFooterEnabledCheckbox').checked ? 1 : 0,
    bot_footer_text: document.getElementById('botFooterTextInput').value.trim()
  };

  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    refreshAllStoreLivePreviews();
    alert('Pengaturan footer pesan bot berhasil disimpan.');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal menyimpan footer bot: ${err.message}`);
  }
}

window.populateStoreForm = populateStoreForm;
window.saveStoreProfile = saveStoreProfile;
window.saveOffHoursSettings = saveOffHoursSettings;
window.saveExcludedNumbers = saveExcludedNumbers;
window.saveBotFooter = saveBotFooter;