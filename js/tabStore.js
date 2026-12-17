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

  setVal('storeBankNameInput', cfg.store_bank_name || cfg.bank_name || cached.store_bank_name || cached.bank_name || '');
  setVal('storeAccountNumberInput', cfg.store_account_number || cfg.account_number || cached.store_account_number || cached.account_number || '');
  setVal('storeAccountHolderInput', cfg.store_account_holder || cfg.account_holder || cached.store_account_holder || cached.account_holder || '');
  setVal('storeQrisMerchantInput', cfg.store_qris_merchant || cached.store_qris_merchant || '');
  setVal('storeQrisImageUrlInput', cfg.store_qris_image || cached.store_qris_image || '');
  updateStoreQrisPreview();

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
  if (typeof window.syncCatalogButtonWithSupabaseState === 'function') {
    window.syncCatalogButtonWithSupabaseState(cfg);
  }
  if (typeof window.loadPricingConfig === 'function' && (!window.AppState.pricingConfigCache || window.AppState.pricingConfigBotId !== window.AppState.ACTIVE_BOT_ID || force)) window.loadPricingConfig(false);
}

async function saveStoreProfile() {
  const cfg = (window.AppState && window.AppState.latestBotConfig) || window.currentBotConfig || {};
  const storePayload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    store_name: document.getElementById('storeNameInput').value.trim(),
    store_admin_name: document.getElementById('storeAdminNameInput').value.trim(),
    store_wa_number: document.getElementById('storeWhatsappInput').value.trim(),
    store_website: document.getElementById('storeWebsiteInput').value.trim(),
    store_address: document.getElementById('storeAddressInput').value.trim(),
    store_maps_url: document.getElementById('storeMapsUrlInput').value.trim(),
    store_hours: document.getElementById('storeHoursTextInput').value.trim(),
    store_bank_name: document.getElementById('storeBankNameInput').value.trim(),
    store_account_number: document.getElementById('storeAccountNumberInput').value.trim(),
    store_account_holder: document.getElementById('storeAccountHolderInput').value.trim(),
    bank_name: document.getElementById('storeBankNameInput').value.trim(),
    account_number: document.getElementById('storeAccountNumberInput').value.trim(),
    account_holder: document.getElementById('storeAccountHolderInput').value.trim(),
    store_qris_merchant: (document.getElementById('storeQrisMerchantInput')?.value || '').trim(),
    store_qris_image: (document.getElementById('storeQrisImageUrlInput')?.value || '').trim()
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
  if (typeof window.syncCatalogButtonWithSupabaseState === 'function') {
    window.syncCatalogButtonWithSupabaseState(cfg);
  }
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
  if (typeof window.syncCatalogButtonWithSupabaseState === 'function') {
    window.syncCatalogButtonWithSupabaseState(cfg);
  }
    alert('Pengaturan footer pesan bot berhasil disimpan.');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert(`Gagal menyimpan footer bot: ${err.message}`);
  }
}

function resolveStoreMediaPreviewUrl(rawUrl) { var val = String(rawUrl || '').trim(); if (!val) return ''; if (/^(?:https?:|data:|blob:)/i.test(val)) return val; var base = String((window.AppState && window.AppState.SERVER_URL) || window.SERVER_URL || localStorage.getItem('wa_server_url') || window.location.origin || '').trim().replace(/\/+$/, ''); var cleanRel = val.replace(/^\/+/, ''); return base ? (base + '/' + cleanRel) : ('/' + cleanRel); }
function updateStoreQrisPreview() { var urlInput = document.getElementById('storeQrisImageUrlInput'); var badge = document.getElementById('storeQrisStatusBadge'); var box = document.getElementById('storeQrisPreviewBox'); var img = document.getElementById('storeQrisPreviewImg'); var cap = document.getElementById('storeQrisPreviewCaption'); if (!urlInput || !box || !img) return; var rawUrl = urlInput.value.trim(); if (!rawUrl) { box.classList.add('hidden'); box.style.display = 'none'; img.removeAttribute('src'); if (badge) { badge.textContent = 'Belum Diatur'; badge.className = 'sync-pill'; } return; } img.src = resolveStoreMediaPreviewUrl(rawUrl); if (cap) cap.textContent = rawUrl; box.classList.remove('hidden'); box.style.display = 'flex'; if (badge) { badge.textContent = 'Terpasang ✅'; badge.className = 'sync-pill ok'; } }
async function handleStoreQrisUpload(event) { var file = event && event.target && event.target.files && event.target.files[0]; if (!file) return; var badge = document.getElementById('storeQrisStatusBadge'); if (badge) { badge.textContent = '⏳ Mengunggah QRIS...'; badge.className = 'sync-pill ai'; } try { if (typeof window.handleMediaUpload === 'function') { await Promise.resolve(window.handleMediaUpload(event, 'storeQrisImageUrlInput')); } else { var fd = new FormData(); fd.append('file', file); var res = await apiFetch('/api/upload', { method: 'POST', body: fd }); var uploadedUrl = (res && (res.url || res.path || res.fileUrl)) || ''; if (uploadedUrl) document.getElementById('storeQrisImageUrlInput').value = uploadedUrl; } } catch (err) { alert('Gagal mengunggah gambar QRIS: ' + err.message); } finally { updateStoreQrisPreview(); setTimeout(updateStoreQrisPreview, 400); } }
async function clearStoreQrisImage() { var urlEl = document.getElementById('storeQrisImageUrlInput'); var fileEl = document.getElementById('storeQrisFileInput'); if (urlEl) urlEl.value = ''; if (fileEl) fileEl.value = ''; updateStoreQrisPreview(); if (confirm('Gambar QRIS telah dikosongkan. Simpan perubahan ini ke server sekarang?')) { await saveStoreProfile(); } }
async function applyQrisToAllAccounts() { var qrisImg = (document.getElementById('storeQrisImageUrlInput') ? document.getElementById('storeQrisImageUrlInput').value : '').trim(); var qrisMerchant = (document.getElementById('storeQrisMerchantInput') ? document.getElementById('storeQrisMerchantInput').value : '').trim(); if (!qrisImg) { alert('Unggah atau isi URL gambar QRIS terlebih dahulu.'); return; } var selectEl = document.getElementById('accountSelect'); var botIds = selectEl ? Array.from(selectEl.options).map(function(o) { return String(o.value || '').trim(); }).filter(Boolean) : [window.AppState.ACTIVE_BOT_ID]; if (!confirm('Terapkan gambar QRIS ini ke semua (' + botIds.length + ') akun WhatsApp?')) return; try { for (var i = 0; i < botIds.length; i++) { await apiFetch('/api/config', { method: 'POST', body: JSON.stringify({ bot_id: botIds[i], store_qris_image: qrisImg, store_qris_merchant: qrisMerchant }) }); } alert('Berhasil menerapkan QRIS ke ' + botIds.length + ' akun WhatsApp.'); if (typeof window.pollState === 'function') await window.pollState(true); } catch (err) { alert('Gagal menerapkan QRIS ke semua akun: ' + err.message); } }
window.updateStoreQrisPreview = updateStoreQrisPreview; window.handleStoreQrisUpload = handleStoreQrisUpload; window.clearStoreQrisImage = clearStoreQrisImage; window.applyQrisToAllAccounts = applyQrisToAllAccounts;
window.populateStoreForm = populateStoreForm;
window.saveStoreProfile = saveStoreProfile;
window.saveOffHoursSettings = saveOffHoursSettings;
window.saveExcludedNumbers = saveExcludedNumbers;
window.saveBotFooter = saveBotFooter;

// === STORE_EXPORT_IMPORT_JS_START ===
function getActiveStoreBotId() {
  return String((window.AppState && window.AppState.ACTIVE_BOT_ID) || 'bot_utama').trim() || 'bot_utama';
}

function hasCompleteStoreSupabaseConfig(cfgOverride = null) {
  const botId = getActiveStoreBotId();
  const state = window.AppState || {};
  const latestCfg = (cfgOverride && typeof cfgOverride === 'object') ? cfgOverride : (state.latestBotConfig || {});
  const cachedSb = (state.activeBotSupabaseConfig && state.activeBotSupabaseConfig.bot_id === botId)
    ? state.activeBotSupabaseConfig
    : {};

  let domUrl = '';
  let domKey = '';
  const urlInput = document.getElementById('botSpecificSbUrlInput');
  const anonInput = document.getElementById('botSpecificSbAnonInput');
  const svcInput = document.getElementById('botSpecificSbServiceInput');
  const badgeEl = document.getElementById('profileActiveBotSbBadge');
  const badgeText = badgeEl ? String(badgeEl.textContent || '').trim() : '';
  if (!badgeText || badgeText === botId || badgeText === '-') {
    domUrl = urlInput ? String(urlInput.value || '').trim() : '';
    domKey = (anonInput ? String(anonInput.value || '').trim() : '') ||
             (svcInput ? String(svcInput.value || '').trim() : '');
  }

  const sbUrl = String(
    latestCfg.supabase_url ||
    cachedSb.supabase_url ||
    domUrl ||
    ''
  ).trim();

  const sbKey = String(
    latestCfg.supabase_anon_key ||
    latestCfg.supabase_service_role_key ||
    latestCfg.supabase_key ||
    cachedSb.supabase_anon_key ||
    cachedSb.supabase_service_role_key ||
    domKey ||
    ''
  ).trim();

  return Boolean(sbUrl && sbKey);
}

function applySyncCatalogButtonDisabledState(isConfigured) {
  const btn =
    document.getElementById('btnSyncPricingCatalog') ||
    document.querySelector('#storePricingCard button[onclick*="loadPricingConfig"]');
  if (!btn) return;

  btn.disabled = !isConfigured;
  btn.setAttribute('aria-disabled', isConfigured ? 'false' : 'true');
  if (!isConfigured) {
    btn.style.opacity = '0.55';
    btn.style.cursor = 'not-allowed';
    btn.title = 'Sinkron Katalog dinonaktifkan karena pengaturan Supabase belum terisi lengkap (akun ini hanya menggunakan database lokal).';
  } else {
    btn.style.opacity = '';
    btn.style.cursor = '';
    btn.title = 'Sinkronkan ulang daftar produk dari database Supabase';
  }
}

async function syncCatalogButtonWithSupabaseState(cfgOverride = null, forceFetch = false) {
  const botId = getActiveStoreBotId();
  const initialOk = hasCompleteStoreSupabaseConfig(cfgOverride);
  applySyncCatalogButtonDisabledState(initialOk);

  if (typeof apiFetch !== 'function') return initialOk;
  const state = window.AppState || (window.AppState = {});
  const cached = state.activeBotSupabaseConfig;

  if (!forceFetch && cached && cached.bot_id === botId && (Date.now() - (cached.fetchedAt || 0)) < 15000) {
    const okFromCache = hasCompleteStoreSupabaseConfig(cfgOverride);
    applySyncCatalogButtonDisabledState(okFromCache);
    return okFromCache;
  }

  try {
    const res = await apiFetch(`/api/bot-config?bot_id=${encodeURIComponent(botId)}`);
    if (res && res.ok) {
      state.activeBotSupabaseConfig = {
        bot_id: botId,
        supabase_url: String(res.supabase_url || '').trim(),
        supabase_anon_key: String(res.supabase_anon_key || '').trim(),
        supabase_service_role_key: String(res.supabase_service_role_key || '').trim(),
        fetchedAt: Date.now()
      };
    }
  } catch (_) {}

  const finalOk = hasCompleteStoreSupabaseConfig(cfgOverride);
  applySyncCatalogButtonDisabledState(finalOk);
  return finalOk;
}

// Bungkus loadPricingConfig agar tidak memaksa sinkron Supabase saat konfigurasi Supabase belum lengkap
(function installPricingSyncGuard() {
  if (typeof window.loadPricingConfig === 'function' && !window.loadPricingConfig.__supabaseGuardInstalled) {
    const origLoadPricingConfig = window.loadPricingConfig;
    const guardedLoadPricingConfig = async function (forceSync = false) {
      const canSyncSupabase = await syncCatalogButtonWithSupabaseState(null, Boolean(forceSync));
      if (forceSync && !canSyncSupabase) {
        alert('Pengaturan Supabase untuk akun toko ini belum terisi lengkap. Akun ini hanya menggunakan database lokal sehingga Sinkron Katalog dinonaktifkan.');
        return origLoadPricingConfig.call(this, false);
      }
      const result = await origLoadPricingConfig.call(this, forceSync);
      applySyncCatalogButtonDisabledState(hasCompleteStoreSupabaseConfig());
      return result;
    };
    guardedLoadPricingConfig.__supabaseGuardInstalled = true;
    window.loadPricingConfig = guardedLoadPricingConfig;
  }

  if (typeof window.saveBotSpecificSupabaseConfig === 'function' && !window.saveBotSpecificSupabaseConfig.__syncBtnHooked) {
    const origSaveSb = window.saveBotSpecificSupabaseConfig;
    const wrappedSaveSb = async function (...args) {
      const res = await origSaveSb.apply(this, args);
      await syncCatalogButtonWithSupabaseState(null, true);
      return res;
    };
    wrappedSaveSb.__syncBtnHooked = true;
    window.saveBotSpecificSupabaseConfig = wrappedSaveSb;
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  syncCatalogButtonWithSupabaseState(null, true);
});

async function fetchStorePricingAndProductsSnapshot(botId) {
  const state = window.AppState || {};
  let apiSnapshot = null;

  if (typeof apiFetch === 'function') {
    try {
      const res = await apiFetch(`/api/pricing-config?bot_id=${encodeURIComponent(botId)}`);
      if (res && typeof res === 'object') {
        apiSnapshot = res;
      }
    } catch (_) {}
  }

  if (!apiSnapshot && typeof window.loadPricingConfig === 'function') {
    try {
      await window.loadPricingConfig(false);
    } catch (_) {}
  }

  const cacheAdj = state.pricingConfigCache || {};
  const latestCfg = state.latestBotConfig || {};
  let parsedCfgAdj = {};
  try {
    parsedCfgAdj = JSON.parse(latestCfg.price_adjustments_json || '{}') || {};
  } catch (_) {}

  const rules = Array.isArray(apiSnapshot?.rules)
    ? apiSnapshot.rules
    : Array.isArray(apiSnapshot?.adjustments?.rules)
      ? apiSnapshot.adjustments.rules
      : Array.isArray(cacheAdj.rules)
        ? cacheAdj.rules
        : Array.isArray(parsedCfgAdj.rules)
          ? parsedCfgAdj.rules
          : [];

  const rawOverrides =
    (apiSnapshot?.productOverrides && typeof apiSnapshot.productOverrides === 'object' && apiSnapshot.productOverrides) ||
    (apiSnapshot?.adjustments?.productOverrides && typeof apiSnapshot.adjustments.productOverrides === 'object' && apiSnapshot.adjustments.productOverrides) ||
    (apiSnapshot?.overrides && typeof apiSnapshot.overrides === 'object' && apiSnapshot.overrides) ||
    (cacheAdj.productOverrides && typeof cacheAdj.productOverrides === 'object' && cacheAdj.productOverrides) ||
    (cacheAdj.overrides && typeof cacheAdj.overrides === 'object' && cacheAdj.overrides) ||
    (parsedCfgAdj.productOverrides && typeof parsedCfgAdj.productOverrides === 'object' && parsedCfgAdj.productOverrides) ||
    (parsedCfgAdj.overrides && typeof parsedCfgAdj.overrides === 'object' && parsedCfgAdj.overrides) ||
    {};

  let rawProducts = [];
  if (Array.isArray(apiSnapshot?.products) && apiSnapshot.products.length > 0) {
    rawProducts = apiSnapshot.products;
  } else if (Array.isArray(cacheAdj.products) && cacheAdj.products.length > 0) {
    rawProducts = cacheAdj.products;
  } else if (Array.isArray(state.pricingProducts) && state.pricingProducts.length > 0) {
    rawProducts = state.pricingProducts;
  } else if (Array.isArray(state.catalogProducts) && state.catalogProducts.length > 0) {
    rawProducts = state.catalogProducts;
  } else {
    // Fallback baca dari dropdown produk lokal jika sudah terisi di DOM
    const selectEl = document.getElementById('prOvProductSelect');
    if (selectEl) {
      rawProducts = Array.from(selectEl.options)
        .filter((opt) => String(opt.value || '').trim() !== '')
        .map((opt) => ({
          id: opt.value,
          nama: String(opt.textContent || '').replace(/\s*\(Rp[\s\S]*$/i, '').trim()
        }));
    }
  }

  const normalizedProducts = rawProducts.map((p) => {
    const idStr = String(p.id ?? '').trim();
    const namaStr = String(p.nama || p.name || '').trim();
    const ov = rawOverrides[idStr] || rawOverrides[namaStr.toLowerCase()] || null;
    const baseHarga = Number(p.dbPrice ?? p.harga ?? p.price ?? 0) || 0;
    const tampilHarga = Number(p.price ?? p.harga ?? baseHarga) || 0;
    const isPromo = Boolean(p.isPromo ?? p.is_promo);
    const hargaPromo = Number(p.promoPrice ?? p.harga_promo ?? 0) || 0;
    const snkPromo = String(p.promoTerms ?? p.snk_promo ?? '').trim();
    const minPromo = Number(p.minPromoOrder ?? p.min_pemesanan_promo ?? 1) || 1;
    const maxPromo = p.maxPromoOrder ?? p.max_pemesanan_promo ?? null;

    const item = {
      id: p.id ?? null,
      nama: namaStr,
      kategori: String(p.kategori || p.category || 'Umum').trim(),
      harga: baseHarga,
      harga_tampil: tampilHarga,
      harga_toko: Number(p.storePrice ?? p.harga_toko ?? 0) || 0,
      satuan: String(p.satuan || p.unit || 'pcs').trim(),
      min_order: Number(p.minOrder ?? p.min_order ?? 1) || 1,
      is_promo: isPromo,
      harga_promo: hargaPromo,
      min_pemesanan_promo: minPromo,
      max_pemesanan_promo: maxPromo !== '' ? maxPromo : null,
      snk_promo: snkPromo,
      deskripsi: String(p.deskripsi || p.description || '').trim(),
      toko: String(p.toko || p.store || '').trim(),
      aktif: p.aktif !== false && p.isActive !== false && p.aktif !== 0,
      image: String(p.image || '').trim(),
      images: Array.isArray(p.images) ? p.images : (p.image ? [p.image] : [])
    };

    const hasSpecialTerms = Boolean(
      ov ||
      (Array.isArray(p.appliedRules) && p.appliedRules.length > 0) ||
      tampilHarga !== baseHarga ||
      isPromo ||
      snkPromo ||
      minPromo > 1 ||
      (maxPromo !== null && maxPromo !== undefined && maxPromo !== '')
    );

    if (hasSpecialTerms) {
      item.ketentuan_harga_khusus = {
        aturan_aktif: Array.isArray(p.appliedRules) ? p.appliedRules : [],
        override_produk: ov || null,
        harga_normal_database: baseHarga,
        harga_normal_tampil: tampilHarga,
        promo_aktif: isPromo,
        harga_promo: hargaPromo,
        min_pemesanan_promo: minPromo,
        max_pemesanan_promo: maxPromo !== '' ? maxPromo : null,
        snk_promo: snkPromo
      };
    }

    return item;
  });

  return {
    rules,
    productOverrides: rawOverrides,
    products: normalizedProducts
  };
}

function collectStoreTabExportData(pricingSnapshot = null) {
  const botId = getActiveStoreBotId();
  const latestCfg = (window.AppState && window.AppState.latestBotConfig) || {};

  const getVal = (id, fallback = '') => {
    const el = document.getElementById(id);
    return el ? String(el.value ?? '') : String(fallback ?? '');
  };
  const getChecked = (id, fallback = false) => {
    const el = document.getElementById(id);
    return el ? Boolean(el.checked) : Boolean(fallback);
  };

  // 1. Data Toko & QRIS
  const storeProfile = {
    store_name: getVal('storeNameInput', latestCfg.store_name).trim(),
    store_admin_name: getVal('storeAdminNameInput', latestCfg.store_admin_name || latestCfg.admin_name).trim(),
    store_wa_number: getVal('storeWhatsappInput', latestCfg.store_wa_number || latestCfg.store_whatsapp).trim(),
    store_website: getVal('storeWebsiteInput', latestCfg.store_website).trim(),
    store_address: getVal('storeAddressInput', latestCfg.store_address).trim(),
    store_maps_url: getVal('storeMapsUrlInput', latestCfg.store_maps_url || latestCfg.store_maps).trim(),
    store_hours: getVal('storeHoursTextInput', latestCfg.store_hours).trim(),
    store_bank_name: getVal('storeBankNameInput', latestCfg.store_bank_name || latestCfg.bank_name).trim(),
    store_account_number: getVal('storeAccountNumberInput', latestCfg.store_account_number || latestCfg.account_number).trim(),
    store_account_holder: getVal('storeAccountHolderInput', latestCfg.store_account_holder || latestCfg.account_holder).trim(),
    bank_name: getVal('storeBankNameInput', latestCfg.store_bank_name || latestCfg.bank_name).trim(),
    account_number: getVal('storeAccountNumberInput', latestCfg.store_account_number || latestCfg.account_number).trim(),
    account_holder: getVal('storeAccountHolderInput', latestCfg.store_account_holder || latestCfg.account_holder).trim(),
    store_qris_merchant: getVal('storeQrisMerchantInput', latestCfg.store_qris_merchant).trim(),
    store_qris_image: getVal('storeQrisImageUrlInput', latestCfg.store_qris_image).trim()
  };

  // 2. Pengaturan Luar Jam Kerja
  const closeSunday = getChecked('offHoursCloseSundayCheckbox', true);
  const offHours = {
    off_hours_enabled: getChecked('offHoursEnabledCheckbox', Boolean(String(latestCfg.off_hours_reply || '').trim())),
    off_hours_end: getVal('offHoursEndInput', latestCfg.off_hours_end || '08:00') || '08:00',
    off_hours_start: getVal('offHoursStartInput', latestCfg.off_hours_start || '18:00') || '18:00',
    off_hours_cooldown_min: Number(getVal('offHoursCooldownInput', latestCfg.off_hours_cooldown_min ?? 60) || 60),
    off_hours_close_sunday: closeSunday,
    off_hours_days: closeSunday ? '0' : '',
    off_hours_reply: getVal('offHoursReplyInput', latestCfg.off_hours_reply).trim()
  };

  // 3. Nomor WhatsApp Dikecualikan
  const rawExcluded = getVal('excludedNumbersInput', latestCfg.excluded_numbers);
  const excludedList = rawExcluded
    .split(/[\n,;]+/)
    .map((s) => s.replace(/[^\d]/g, ''))
    .filter(Boolean)
    .map((num) => (num.startsWith('0') ? `62${num.slice(1)}` : num));
  const excludedNumbersStr = excludedList.join(', ');

  // 4. Footer Otomatis Pesan Bot
  const botFooter = {
    bot_footer_enabled: getChecked('botFooterEnabledCheckbox', Number(latestCfg.bot_footer_enabled) === 1) ? 1 : 0,
    bot_footer_text: getVal('botFooterTextInput', latestCfg.bot_footer_text).trim()
  };

  // 5. Penyesuaian Harga Katalog, Ketentuan Harga Khusus & Daftar Produk
  let parsedAdj = {};
  try {
    parsedAdj = JSON.parse(latestCfg.price_adjustments_json || '{}') || {};
  } catch (_) {}
  const cacheAdj = (window.AppState && window.AppState.pricingConfigCache) || {};

  const rules = pricingSnapshot && Array.isArray(pricingSnapshot.rules)
    ? pricingSnapshot.rules
    : Array.isArray(cacheAdj.rules)
      ? cacheAdj.rules
      : Array.isArray(parsedAdj.rules)
        ? parsedAdj.rules
        : [];

  const productOverrides =
    (pricingSnapshot && pricingSnapshot.productOverrides && typeof pricingSnapshot.productOverrides === 'object' && pricingSnapshot.productOverrides) ||
    (cacheAdj.productOverrides && typeof cacheAdj.productOverrides === 'object' && cacheAdj.productOverrides) ||
    (cacheAdj.overrides && typeof cacheAdj.overrides === 'object' && cacheAdj.overrides) ||
    (parsedAdj.productOverrides && typeof parsedAdj.productOverrides === 'object' && parsedAdj.productOverrides) ||
    (parsedAdj.overrides && typeof parsedAdj.overrides === 'object' && parsedAdj.overrides) ||
    {};

  const priceAdjustments = {
    rules,
    productOverrides,
    overrides: productOverrides
  };

  const products = pricingSnapshot && Array.isArray(pricingSnapshot.products)
    ? pricingSnapshot.products
    : [];

  // 6. Simpan Nomor Otomatis
  const autoSaveContact = {
    enabled: getChecked('autoSaveContactEnabledCheckbox', false),
    target: getVal('autoSaveContactTargetSelect', 'both') || 'both',
    prefix: getVal('autoSaveContactPrefixInput', ''),
    skip_groups: getChecked('autoSaveSkipGroupsCheckbox', true)
  };

  return {
    type: 'wa_store_tab_backup',
    version: 2,
    exported_at: new Date().toISOString(),
    source_bot_id: botId,
    database_mode: hasCompleteStoreSupabaseConfig() ? 'supabase' : 'local_only',
    store_profile: storeProfile,
    off_hours: offHours,
    excluded_numbers: excludedNumbersStr,
    excluded_numbers_list: excludedList,
    bot_footer: botFooter,
    products,
    price_adjustments: priceAdjustments,
    auto_save_contact: autoSaveContact
  };
}

async function exportStoreTabJson() {
  try {
    const botId = getActiveStoreBotId();
    const pricingSnapshot = await fetchStorePricingAndProductsSnapshot(botId);
    const payload = collectStoreTabExportData(pricingSnapshot);
    const dateSlug = new Date().toISOString().slice(0, 10);
    const filename = `data-toko-${botId}-${dateSlug}.json`;

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    alert(`Gagal mengekspor data Toko & Jam Kerja: ${err.message}`);
  }
}

async function importStoreTabJson(event) {
  const file = event && event.target && event.target.files && event.target.files[0];
  if (!file) return;

  try {
    const rawText = await file.text();
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Format file JSON tidak valid.');
    }

    const sp = parsed.store_profile && typeof parsed.store_profile === 'object' ? parsed.store_profile : parsed;
    const oh = parsed.off_hours && typeof parsed.off_hours === 'object' ? parsed.off_hours : parsed;
    const bf = parsed.bot_footer && typeof parsed.bot_footer === 'object' ? parsed.bot_footer : parsed;
    const asc = parsed.auto_save_contact && typeof parsed.auto_save_contact === 'object' ? parsed.auto_save_contact : {};
    const importedProducts = Array.isArray(parsed.products) ? parsed.products : [];

    let rawAdj = parsed.price_adjustments;
    if (!rawAdj && parsed.price_adjustments_json) {
      try {
        rawAdj = typeof parsed.price_adjustments_json === 'string'
          ? JSON.parse(parsed.price_adjustments_json)
          : parsed.price_adjustments_json;
      } catch (_) {}
    }

    const importedOverrides =
      (rawAdj?.productOverrides && typeof rawAdj.productOverrides === 'object' && rawAdj.productOverrides) ||
      (rawAdj?.product_overrides && typeof rawAdj.product_overrides === 'object' && rawAdj.product_overrides) ||
      (rawAdj?.overrides && typeof rawAdj.overrides === 'object' && rawAdj.overrides) ||
      {};

    const priceAdjustments = {
      rules: Array.isArray(rawAdj?.rules) ? rawAdj.rules : [],
      productOverrides: importedOverrides
    };

    const hasRecognizedSection = Boolean(
      parsed.type === 'wa_store_tab_backup' ||
      parsed.store_profile ||
      parsed.off_hours ||
      parsed.bot_footer ||
      parsed.price_adjustments ||
      parsed.products ||
      parsed.auto_save_contact ||
      sp.store_name !== undefined ||
      oh.off_hours_start !== undefined ||
      parsed.excluded_numbers !== undefined
    );

    if (!hasRecognizedSection) {
      throw new Error('File JSON tidak berisi data Tab Toko & Jam Kerja yang dikenali.');
    }

    const botId = getActiveStoreBotId();
    const rawExcludedInput = Array.isArray(parsed.excluded_numbers_list)
      ? parsed.excluded_numbers_list.join(', ')
      : String(parsed.excluded_numbers ?? '');
    const cleanedExcluded = rawExcludedInput
      .split(/[\n,;]+/)
      .map((s) => s.replace(/[^\d]/g, ''))
      .filter(Boolean)
      .map((num) => (num.startsWith('0') ? `62${num.slice(1)}` : num))
      .join(', ');
    const excludedCount = cleanedExcluded ? cleanedExcluded.split(',').length : 0;

    const summaryMsg = [
      `Import data Tab Toko & Jam Kerja ke akun "${botId}"?`,
      '',
      `• Nama Toko: ${sp.store_name || '(kosong)'}`,
      `• Jam Operasional: ${oh.off_hours_end || '08:00'} - ${oh.off_hours_start || '18:00'}`,
      `• Nomor Dikecualikan: ${excludedCount} nomor`,
      `• Footer Bot: ${Number(bf.bot_footer_enabled) === 1 || bf.bot_footer_enabled === true ? 'Aktif' : 'Nonaktif'}`,
      `• Daftar Produk: ${importedProducts.length} produk`,
      `• Ketentuan Harga Khusus: ${priceAdjustments.rules.length} aturan, ${Object.keys(priceAdjustments.productOverrides).length} override produk`,
      `• Simpan Nomor Otomatis: ${asc.enabled ? 'Aktif' : 'Nonaktif'}`
    ].join('\n');

    if (!confirm(summaryMsg)) return;

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined) el.value = val ?? '';
    };
    const setChecked = (id, boolVal) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(boolVal);
    };

    // Terapkan ke form Data Toko
    setVal('storeNameInput', sp.store_name ?? '');
    setVal('storeAdminNameInput', sp.store_admin_name ?? sp.admin_name ?? '');
    setVal('storeWhatsappInput', sp.store_wa_number ?? sp.store_whatsapp ?? '');
    setVal('storeWebsiteInput', sp.store_website ?? '');
    setVal('storeAddressInput', sp.store_address ?? '');
    setVal('storeMapsUrlInput', sp.store_maps_url ?? sp.store_maps ?? '');
    setVal('storeHoursTextInput', sp.store_hours ?? '');
    setVal('storeBankNameInput', sp.store_bank_name ?? sp.bank_name ?? '');
    setVal('storeAccountNumberInput', sp.store_account_number ?? sp.account_number ?? '');
    setVal('storeAccountHolderInput', sp.store_account_holder ?? sp.account_holder ?? '');
    setVal('storeQrisMerchantInput', sp.store_qris_merchant ?? '');
    setVal('storeQrisImageUrlInput', sp.store_qris_image ?? '');
    if (typeof updateStoreQrisPreview === 'function') updateStoreQrisPreview();

    // Terapkan ke form Luar Jam Kerja
    const offEnabled =
      oh.off_hours_enabled !== undefined
        ? Boolean(Number(oh.off_hours_enabled)) || oh.off_hours_enabled === true
        : Boolean(String(oh.off_hours_reply || '').trim());
    const closeSunday =
      oh.off_hours_close_sunday !== undefined
        ? Boolean(oh.off_hours_close_sunday)
        : String(oh.off_hours_days ?? '0')
            .split(',')
            .map((s) => s.trim())
            .includes('0');

    setChecked('offHoursEnabledCheckbox', offEnabled);
    setVal('offHoursEndInput', oh.off_hours_end || '08:00');
    setVal('offHoursStartInput', oh.off_hours_start || '18:00');
    setVal('offHoursCooldownInput', oh.off_hours_cooldown_min ?? 60);
    setChecked('offHoursCloseSundayCheckbox', closeSunday);
    setVal('offHoursReplyInput', oh.off_hours_reply ?? '');

    // Terapkan ke Nomor Dikecualikan
    setVal('excludedNumbersInput', cleanedExcluded);
    if (typeof window.renderExcludedNumbersPreview === 'function') {
      window.renderExcludedNumbersPreview();
    }

    // Terapkan ke Footer Bot
    const footerEnabled = Number(bf.bot_footer_enabled ?? bf.footer_enabled) === 1 || bf.bot_footer_enabled === true;
    setChecked('botFooterEnabledCheckbox', footerEnabled);
    setVal('botFooterTextInput', bf.bot_footer_text ?? bf.footer_text ?? '');

    // Terapkan ke Simpan Nomor Otomatis
    if (parsed.auto_save_contact) {
      setChecked('autoSaveContactEnabledCheckbox', asc.enabled);
      setVal('autoSaveContactTargetSelect', asc.target || 'both');
      setVal('autoSaveContactPrefixInput', asc.prefix ?? '');
      setChecked('autoSaveSkipGroupsCheckbox', asc.skip_groups !== false);
      if (typeof window.toggleAutoSaveContactState === 'function') {
        window.toggleAutoSaveContactState(Boolean(asc.enabled));
      }
    }

    if (typeof refreshAllStoreLivePreviews === 'function') {
      refreshAllStoreLivePreviews();
    }

    // Susun payload lengkap untuk disimpan ke server (/api/config)
    const configPayload = {
      bot_id: botId,
      store_name: String(sp.store_name ?? '').trim(),
      store_admin_name: String(sp.store_admin_name ?? sp.admin_name ?? '').trim(),
      store_wa_number: String(sp.store_wa_number ?? sp.store_whatsapp ?? '').trim(),
      store_website: String(sp.store_website ?? '').trim(),
      store_address: String(sp.store_address ?? '').trim(),
      store_maps_url: String(sp.store_maps_url ?? sp.store_maps ?? '').trim(),
      store_hours: String(sp.store_hours ?? '').trim(),
      store_bank_name: String(sp.store_bank_name ?? sp.bank_name ?? '').trim(),
      store_account_number: String(sp.store_account_number ?? sp.account_number ?? '').trim(),
      store_account_holder: String(sp.store_account_holder ?? sp.account_holder ?? '').trim(),
      bank_name: String(sp.store_bank_name ?? sp.bank_name ?? '').trim(),
      account_number: String(sp.store_account_number ?? sp.account_number ?? '').trim(),
      account_holder: String(sp.store_account_holder ?? sp.account_holder ?? '').trim(),
      store_qris_merchant: String(sp.store_qris_merchant ?? '').trim(),
      store_qris_image: String(sp.store_qris_image ?? '').trim(),
      off_hours_reply: offEnabled ? String(oh.off_hours_reply ?? '').trim() : '',
      off_hours_days: closeSunday ? '0' : '',
      off_hours_start: oh.off_hours_start || '18:00',
      off_hours_end: oh.off_hours_end || '08:00',
      off_hours_cooldown_min: Number(oh.off_hours_cooldown_min ?? 60),
      excluded_numbers: cleanedExcluded,
      bot_footer_enabled: footerEnabled ? 1 : 0,
      bot_footer_text: String(bf.bot_footer_text ?? bf.footer_text ?? '').trim(),
      price_adjustments_json: JSON.stringify(priceAdjustments)
    };

    try {
      localStorage.setItem(`${window.STORE_CACHE_PREFIX}${botId}`, JSON.stringify(configPayload));
    } catch (_) {}

    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify(configPayload)
    });

    // Impor daftar produk lokal jika tersedia & akun menggunakan mode lokal
    if (importedProducts.length > 0 && !hasCompleteStoreSupabaseConfig() && typeof apiFetch === 'function') {
      for (const endpoint of ['/api/local-products/import', '/api/pricing-config/import-products']) {
        try {
          await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify({ bot_id: botId, products: importedProducts, replace: false })
          });
          break;
        } catch (_) {}
      }
    }

    if (parsed.auto_save_contact && typeof window.saveAutoSaveContactSettings === 'function') {
      const origAlert = window.alert;
      window.alert = () => {};
      try {
        await window.saveAutoSaveContactSettings();
      } catch (_) {
      } finally {
        window.alert = origAlert;
      }
    }

    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
    if (typeof window.loadPricingConfig === 'function') {
      await window.loadPricingConfig(false);
    }
    if (typeof renderAiConnectedStoreBanner === 'function' && window.AppState) {
      renderAiConnectedStoreBanner('aiConnectedStoreBanner', window.AppState.latestBotConfig);
    }

    alert('Seluruh data Tab Toko, Produk, & Ketentuan Harga Khusus berhasil diimpor dan disimpan ke server!');
  } catch (err) {
    alert(`Gagal mengimpor file JSON: ${err.message}`);
  } finally {
    if (event && event.target) {
      event.target.value = '';
    }
  }
}

window.hasCompleteStoreSupabaseConfig = hasCompleteStoreSupabaseConfig;
window.syncCatalogButtonWithSupabaseState = syncCatalogButtonWithSupabaseState;
window.collectStoreTabExportData = collectStoreTabExportData;
window.exportStoreTabJson = exportStoreTabJson;
window.importStoreTabJson = importStoreTabJson;
// === STORE_EXPORT_IMPORT_JS_END ===


/* === SUPABASE_SHORTCUT_BTN_START === */
(function addSupabaseSettingsShortcutInStore() {
  function injectButton() {
    const syncBtn = document.getElementById('btnSyncPricingCatalog');
    if (!syncBtn || !syncBtn.parentElement) return;
    if (document.getElementById('btnOpenSupabaseFromStore')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btnOpenSupabaseFromStore';
    btn.className = 'secondary sm';
    btn.textContent = '🗄️ Pengaturan Supabase';
    btn.title = 'Buka konfigurasi URL & Key Supabase untuk akun WA aktif';
    btn.onclick = function () {
      if (typeof window.focusFeatureCard === 'function') {
        window.focusFeatureCard('profileBotSupabaseCard', 'tab-profile');
      } else if (typeof window.switchTab === 'function') {
        window.switchTab('tab-profile');
      }
    };
    syncBtn.parentElement.insertBefore(btn, syncBtn);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectButton);
  } else {
    injectButton();
  }
})();
/* === SUPABASE_SHORTCUT_BTN_END === */


/* === TAHAP4_TABSTORE_INTEGRATION_HOOK === */
(function () {
  if (window.__TAHAP4_TABSTORE_HOOK_INSTALLED__) return;
  window.__TAHAP4_TABSTORE_HOOK_INSTALLED__ = true;

  const origPopulateStore = window.populateStoreForm;
  if (typeof origPopulateStore === 'function') {
    window.populateStoreForm = function wrappedPopulateStoreForm(cfg, force) {
      const res = origPopulateStore.apply(this, arguments);
      const badge = document.getElementById('storeAccountBadge');
      const activeId = String(window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim();
      if (badge) {
        const isTgOnly = typeof window.isAccountWaEnabled === 'function' && !window.isAccountWaEnabled(cfg);
        badge.textContent = isTgOnly ? `Akun: ${activeId} [Telegram Only]` : `Akun: ${activeId}`;
      }
      const sbShortcutBtn = document.getElementById('btnOpenSupabaseFromStore');
      if (sbShortcutBtn) {
        sbShortcutBtn.onclick = function () {
          if (typeof window.focusFeatureCard === 'function') {
            window.focusFeatureCard('accountHeaderCard', 'tab-account');
          } else if (typeof window.switchTab === 'function') {
            window.switchTab('tab-account');
          }
          setTimeout(() => {
            const target = document.getElementById('botSpecificSbUrlInput') || document.getElementById('accountHeaderCard');
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 120);
        };
      }
      return res;
    };
  }
})();

/* === HRIS_TABSTORE_UI_PATCH === */
(function () {
  function normSbUrl(val) {
    return String(val || "").trim().replace(/\/+$/, "");
  }

  function getActiveHrisBotId(cfg) {
    var c = cfg || {};
    return String(
      (window.AppState && window.AppState.ACTIVE_BOT_ID) ||
      c.id ||
      c.bot_id ||
      window.activeBotId ||
      "bot_utama"
    ).trim() || "bot_utama";
  }

  function readLocalHrisFallback(botId) {
    try {
      var raw = localStorage.getItem("wa_bot_hris_sb_" + botId);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function mergeResolvedHrisConfig(cfg) {
    var base = Object.assign(
      {},
      (window.AppState && window.AppState.latestBotConfig) || {},
      window.currentBotConfig || {},
      cfg || {}
    );
    var activeId = getActiveHrisBotId(base);
    base.id = activeId;
    base.bot_id = activeId;

    var lists = [];
    if (window.AppState && Array.isArray(window.AppState.accountsCache)) lists.push(window.AppState.accountsCache);
    if (window.AppState && Array.isArray(window.AppState.accounts)) lists.push(window.AppState.accounts);

    for (var l = 0; l < lists.length; l++) {
      var arr = lists[l];
      for (var i = 0; i < arr.length; i++) {
        var acc = arr[i];
        if (acc && (acc.id === activeId || acc.bot_id === activeId)) {
          if (!base.supabase_url && acc.supabase_url) base.supabase_url = acc.supabase_url;
          if (!base.supabase_anon_key && acc.supabase_anon_key) base.supabase_anon_key = acc.supabase_anon_key;
          if (!base.hris_supabase_url && acc.hris_supabase_url) base.hris_supabase_url = acc.hris_supabase_url;
          if (!base.hris_supabase_anon_key && acc.hris_supabase_anon_key) base.hris_supabase_anon_key = acc.hris_supabase_anon_key;
          if (base.hris_same_as_main === undefined && acc.hris_same_as_main !== undefined) {
            base.hris_same_as_main = acc.hris_same_as_main;
          }
          break;
        }
      }
    }

    var localFallback = readLocalHrisFallback(activeId);
    if (localFallback && localFallback.bot_id === activeId) {
      var section = document.getElementById("botHrisSupabaseSection");
      var savedAt = Number((section && section.dataset.savedAt) || localFallback.saved_at || 0);
      var isFreshLocal = savedAt > 0 && (Date.now() - savedAt) < 30000;
      if (!base.hris_supabase_url && localFallback.hris_supabase_url) {
        base.hris_supabase_url = localFallback.hris_supabase_url;
      }
      if (!base.hris_supabase_anon_key && localFallback.hris_supabase_anon_key) {
        base.hris_supabase_anon_key = localFallback.hris_supabase_anon_key;
      }
      if (isFreshLocal && localFallback.hris_same_as_main !== undefined) {
        base.hris_same_as_main = localFallback.hris_same_as_main;
      } else if (base.hris_same_as_main === undefined && localFallback.hris_same_as_main !== undefined) {
        base.hris_same_as_main = localFallback.hris_same_as_main;
      }
    }

    return base;
  }

  function getMainSupabaseDomOrCfg(cfg) {
    var c = cfg || {};
    var mainUrlEl = document.getElementById("botSpecificSbUrlInput");
    var mainKeyEl = document.getElementById("botSpecificSbAnonInput");
    var domUrl = mainUrlEl ? normSbUrl(mainUrlEl.value) : "";
    var domKey = mainKeyEl ? String(mainKeyEl.value || "").trim() : "";
    var mainUrl = domUrl || normSbUrl(c.supabase_url);
    var mainKey = domKey || String(c.supabase_anon_key || "").trim();
    return { mainUrl: mainUrl, mainKey: mainKey };
  }

  function setHrisInputsLocked(locked) {
    var urlInput = document.getElementById("botHrisSupabaseUrlInput");
    var keyInput = document.getElementById("botHrisSupabaseAnonKeyInput");
    var list = [urlInput, keyInput];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!el) continue;
      el.disabled = Boolean(locked);
      el.readOnly = Boolean(locked);
      if (locked) {
        el.style.backgroundColor = "#f1f5f9";
        el.style.cursor = "not-allowed";
        el.style.opacity = "0.85";
        el.title = "Otomatis mengikuti pengaturan Supabase di atasnya";
      } else {
        el.style.backgroundColor = "";
        el.style.cursor = "";
        el.style.opacity = "";
        el.title = "";
      }
    }
  }

  function updateHrisStatusPillAndBadge(cfg) {
    var c = mergeResolvedHrisConfig(cfg);
    var urlInput = document.getElementById("botHrisSupabaseUrlInput");
    var keyInput = document.getElementById("botHrisSupabaseAnonKeyInput");
    var sameCb = document.getElementById("botHrisSameAsMainSbCheckbox");
    var statusPill = document.getElementById("botHrisSupabaseStatusPill");
    var navBadge = document.getElementById("fnBadgeSupabase");

    var domUrl = urlInput ? normSbUrl(urlInput.value) : normSbUrl(c.hris_supabase_url);
    var domKey = keyInput ? String(keyInput.value || "").trim() : String(c.hris_supabase_anon_key || "").trim();
    var effUrl = normSbUrl(c.effective_hris_supabase_url || domUrl);
    var effKey = String(c.effective_hris_supabase_anon_key || domKey || "").trim();
    var isInherited = Number(c.hris_supabase_inherited || 0) === 1;
    var inheritedFrom = String(c.hris_inherited_from || "").trim();

    if (statusPill) {
      if (sameCb && sameCb.checked) {
        if (domUrl && domKey) {
          statusPill.className = "sync-pill ok";
          statusPill.textContent = "Sama dengan Utama";
        } else {
          statusPill.className = "sync-pill ai";
          statusPill.textContent = "Ikuti Utama (Kosong)";
        }
      } else if (domUrl && domKey) {
        statusPill.className = "sync-pill ok";
        statusPill.textContent = "Kustom Akun Ini";
      } else if (isInherited && effUrl && effKey) {
        statusPill.className = "sync-pill ai";
        statusPill.textContent = inheritedFrom ? "Warisan (" + inheritedFrom + ")" : "Warisan Bot Utama";
      } else if (effUrl && effKey) {
        statusPill.className = "sync-pill neutral";
        statusPill.textContent = "Fallback .env";
      } else {
        statusPill.className = "sync-pill neutral";
        statusPill.textContent = "Belum Diatur";
      }
    }

    if (navBadge) {
      var hasPos = Boolean(normSbUrl(c.supabase_url) && String(c.supabase_anon_key || "").trim());
      var hasOwnHris = Boolean(domUrl && domKey);
      var hasEffHris = Boolean(effUrl && effKey);

      if (hasPos && hasOwnHris) {
        navBadge.className = "fonnte-nav-badge";
        navBadge.textContent = "POS+HRD";
      } else if (hasPos) {
        navBadge.className = "fonnte-nav-badge";
        navBadge.textContent = "ON";
      } else if (hasOwnHris) {
        navBadge.className = "fonnte-nav-badge";
        navBadge.textContent = "HRD";
      } else if (hasEffHris) {
        navBadge.className = "fonnte-nav-badge";
        navBadge.textContent = "HRD*";
      } else {
        navBadge.className = "fonnte-nav-badge neutral";
        navBadge.textContent = "OFF";
      }
    }
  }

  function applyHrisSameAsMainState(isChecked, cfg) {
    var sameCb = document.getElementById("botHrisSameAsMainSbCheckbox");
    var urlInput = document.getElementById("botHrisSupabaseUrlInput");
    var keyInput = document.getElementById("botHrisSupabaseAnonKeyInput");
    var checked = Boolean(isChecked);

    if (sameCb) sameCb.checked = checked;

    if (checked) {
      var main = getMainSupabaseDomOrCfg(cfg);
      if (urlInput && main.mainUrl) urlInput.value = main.mainUrl;
      if (keyInput && main.mainKey) keyInput.value = main.mainKey;
      setHrisInputsLocked(true);
    } else {
      setHrisInputsLocked(false);
    }
    updateHrisStatusPillAndBadge(cfg);
  }

  function handleHrisSameAsMainCheckboxChange(isChecked) {
    var section = document.getElementById("botHrisSupabaseSection");
    if (section) section.dataset.dirty = "1";
    applyHrisSameAsMainState(Boolean(isChecked));
  }

  function bindMainSupabaseSyncListeners() {
    var mainUrlEl = document.getElementById("botSpecificSbUrlInput");
    var mainKeyEl = document.getElementById("botSpecificSbAnonInput");
    var hrisUrlEl = document.getElementById("botHrisSupabaseUrlInput");
    var hrisKeyEl = document.getElementById("botHrisSupabaseAnonKeyInput");
    var sameCb = document.getElementById("botHrisSameAsMainSbCheckbox");

    var onMainChanged = function () {
      var cb = document.getElementById("botHrisSameAsMainSbCheckbox");
      if (cb && cb.checked) {
        var uEl = document.getElementById("botHrisSupabaseUrlInput");
        var kEl = document.getElementById("botHrisSupabaseAnonKeyInput");
        var mU = document.getElementById("botSpecificSbUrlInput");
        var mK = document.getElementById("botSpecificSbAnonInput");
        if (uEl && mU) uEl.value = normSbUrl(mU.value);
        if (kEl && mK) kEl.value = String(mK.value || "").trim();
        updateHrisStatusPillAndBadge();
      }
    };

    if (mainUrlEl && mainUrlEl.dataset.hrisSyncBound !== "1") {
      mainUrlEl.dataset.hrisSyncBound = "1";
      mainUrlEl.addEventListener("input", onMainChanged);
      mainUrlEl.addEventListener("change", onMainChanged);
    }
    if (mainKeyEl && mainKeyEl.dataset.hrisSyncBound !== "1") {
      mainKeyEl.dataset.hrisSyncBound = "1";
      mainKeyEl.addEventListener("input", onMainChanged);
      mainKeyEl.addEventListener("change", onMainChanged);
    }

    var onHrisManualEdit = function () {
      var section = document.getElementById("botHrisSupabaseSection");
      if (section) section.dataset.dirty = "1";
      updateHrisStatusPillAndBadge();
    };

    if (hrisUrlEl && hrisUrlEl.dataset.hrisEditBound !== "1") {
      hrisUrlEl.dataset.hrisEditBound = "1";
      hrisUrlEl.addEventListener("input", onHrisManualEdit);
      hrisUrlEl.addEventListener("change", onHrisManualEdit);
    }
    if (hrisKeyEl && hrisKeyEl.dataset.hrisEditBound !== "1") {
      hrisKeyEl.dataset.hrisEditBound = "1";
      hrisKeyEl.addEventListener("input", onHrisManualEdit);
      hrisKeyEl.addEventListener("change", onHrisManualEdit);
    }
    if (sameCb && sameCb.dataset.hrisCbBound !== "1") {
      sameCb.dataset.hrisCbBound = "1";
      sameCb.addEventListener("change", function () {
        handleHrisSameAsMainCheckboxChange(this.checked);
      });
    }
  }

  function syncHrisSupabaseUi(cfg, options) {
    bindMainSupabaseSyncListeners();
    var opts = options || {};
    var c = mergeResolvedHrisConfig(cfg);
    var botId = getActiveHrisBotId(c);

    var section = document.getElementById("botHrisSupabaseSection");
    var card = document.getElementById("profileBotSupabaseCard");
    var urlInput = document.getElementById("botHrisSupabaseUrlInput");
    var keyInput = document.getElementById("botHrisSupabaseAnonKeyInput");

    var prevLoadedId = section ? String(section.dataset.loadedBotId || "") : "";
    var accountChanged = prevLoadedId !== botId;
    var isDirty = section ? section.dataset.dirty === "1" : false;
    var isFocusedInside = Boolean(card && document.activeElement && card.contains(document.activeElement));

    if (opts.force || accountChanged || (!isDirty && !isFocusedInside)) {
      if (section) {
        section.dataset.loadedBotId = botId;
        if (opts.force || accountChanged) {
          section.dataset.dirty = "0";
        }
      }

      var ownUrl = normSbUrl(c.hris_supabase_url);
      var ownKey = String(c.hris_supabase_anon_key || "").trim();
      var main = getMainSupabaseDomOrCfg(c);
      var flagSame = Number(c.hris_same_as_main || 0) === 1 || c.hris_same_as_main === true;
      var isExactMatch = Boolean(
        flagSame ||
        (main.mainUrl && main.mainKey && ownUrl === main.mainUrl && ownKey === main.mainKey)
      );

      var finalUrl = isExactMatch ? (main.mainUrl || ownUrl) : ownUrl;
      var finalKey = isExactMatch ? (main.mainKey || ownKey) : ownKey;

      if (urlInput) {
        urlInput.value = finalUrl;
        urlInput.dataset.loadedBotId = botId;
      }
      if (keyInput) {
        keyInput.value = finalKey;
        keyInput.dataset.loadedBotId = botId;
      }

      applyHrisSameAsMainState(isExactMatch, c);
    } else {
      updateHrisStatusPillAndBadge(c);
    }
  }

  function installHrisLifecycleHooks() {
    bindMainSupabaseSyncListeners();

    if (typeof window.populateStoreForm === "function" && !window.populateStoreForm.__hrisHooked) {
      var origPopStore = window.populateStoreForm;
      var wrappedPopStore = function (cfg, force) {
        var r = origPopStore.apply(this, arguments);
        syncHrisSupabaseUi(cfg, { force: Boolean(force) });
        return r;
      };
      wrappedPopStore.__hrisHooked = true;
      window.populateStoreForm = wrappedPopStore;
    }

    if (typeof window.pollState === "function" && !window.pollState.__hrisHooked) {
      var origPoll = window.pollState;
      var wrappedPoll = async function () {
        var r = await origPoll.apply(this, arguments);
        var latest = (window.AppState && window.AppState.latestBotConfig) || window.currentBotConfig || null;
        syncHrisSupabaseUi(latest, { force: false });
        return r;
      };
      wrappedPoll.__hrisHooked = true;
      window.pollState = wrappedPoll;
    }

    if (typeof window.switchAccount === "function" && !window.switchAccount.__hrisHooked) {
      var origSwitch = window.switchAccount;
      var wrappedSwitch = async function () {
        var section = document.getElementById("botHrisSupabaseSection");
        if (section) {
          section.dataset.dirty = "0";
          section.dataset.loadedBotId = "";
        }
        var r = await origSwitch.apply(this, arguments);
        var latest = (window.AppState && window.AppState.latestBotConfig) || window.currentBotConfig || null;
        syncHrisSupabaseUi(latest, { force: true });
        return r;
      };
      wrappedSwitch.__hrisHooked = true;
      window.switchAccount = wrappedSwitch;
    }

    var badgeEl = document.getElementById("profileActiveBotSbBadge");
    if (badgeEl && badgeEl.dataset.hrisObsBound !== "1" && typeof MutationObserver !== "undefined") {
      badgeEl.dataset.hrisObsBound = "1";
      var obs = new MutationObserver(function () {
        var section = document.getElementById("botHrisSupabaseSection");
        if (section) section.dataset.dirty = "0";
        setTimeout(function () {
          var latest = (window.AppState && window.AppState.latestBotConfig) || window.currentBotConfig || null;
          syncHrisSupabaseUi(latest, { force: true });
        }, 60);
      });
      obs.observe(badgeEl, { childList: true, characterData: true, subtree: true });
    }
  }

  window.syncHrisSupabaseUi = syncHrisSupabaseUi;
  window.applyHrisSameAsMainState = applyHrisSameAsMainState;
  window.handleHrisSameAsMainCheckboxChange = handleHrisSameAsMainCheckboxChange;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      installHrisLifecycleHooks();
      syncHrisSupabaseUi(null, { force: true });
    });
  } else {
    installHrisLifecycleHooks();
    syncHrisSupabaseUi(null, { force: true });
  }
  window.addEventListener("load", function () {
    installHrisLifecycleHooks();
    syncHrisSupabaseUi(null, { force: false });
  });
})();
/* === END_HRIS_TABSTORE_UI_PATCH === */


