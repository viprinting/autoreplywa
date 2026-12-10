// ============================================================================
// KONEKSI DATA TOKO -> AUTO-REPLY, AI, LUAR JAM KERJA, FOOTER, & BROADCAST
// ============================================================================
function getMergedStoreConfig(cfg = window.AppState.latestBotConfig) {
  const safeCfg = (cfg && typeof cfg === 'object') ? cfg : {};
  const activeBotId = window.AppState.ACTIVE_BOT_ID;
  let cached = {};
  try {
    cached = JSON.parse(localStorage.getItem(`${window.STORE_CACHE_PREFIX}${activeBotId}`) || '{}') || {};
  } catch (_) {}

  const readInput = (id) => {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  };

  const defaultHours = `Senin - Sabtu, ${safeCfg.off_hours_end || '08:00'} - ${safeCfg.off_hours_start || '18:00'} WITA`;

  return {
    store_name:
      readInput('storeNameInput') ||
      safeCfg.store_name ||
      cached.store_name ||
      safeCfg.account_name ||
      'Toko Kami',
    admin_name:
      readInput('storeAdminNameInput') ||
      safeCfg.store_admin_name ||
      safeCfg.admin_name ||
      cached.store_admin_name ||
      cached.admin_name ||
      'Admin',
    store_whatsapp:
      readInput('storeWhatsappInput') ||
      safeCfg.store_wa_number ||
      safeCfg.store_whatsapp ||
      cached.store_wa_number ||
      cached.store_whatsapp ||
      '',
    store_address:
      readInput('storeAddressInput') ||
      safeCfg.store_address ||
      cached.store_address ||
      '',
    store_maps:
      readInput('storeMapsUrlInput') ||
      safeCfg.store_maps_url ||
      safeCfg.store_maps ||
      cached.store_maps_url ||
      cached.store_maps ||
      '',
    store_website:
      readInput('storeWebsiteInput') ||
      safeCfg.store_website ||
      cached.store_website ||
      '',
    store_hours:
      readInput('storeHoursTextInput') ||
      cached.store_hours ||
      defaultHours,
      store_bank:
        readInput('storeBankNameInput') ||
        safeCfg.store_bank_name ||
        safeCfg.bank_name ||
        cached.store_bank_name ||
        cached.bank_name ||
        '',
      store_norek:
        readInput('storeAccountNumberInput') ||
        safeCfg.store_account_number ||
        safeCfg.account_number ||
        cached.store_account_number ||
        cached.account_number ||
        '',
      store_account_holder:
        readInput('storeAccountHolderInput') ||
        safeCfg.store_account_holder ||
        safeCfg.account_holder ||
        cached.store_account_holder ||
        cached.account_holder ||
        ''
  };
}

function applyStoreVariables(templateText, cfg = window.AppState.latestBotConfig) {
  const raw = String(templateText || '');
  if (!raw) return '';
  const store = getMergedStoreConfig(cfg);
  return raw
    .replace(/\{\{\s*store_name\s*\}\}/gi, store.store_name)
    .replace(/\{\{\s*admin_name\s*\}\}/gi, store.admin_name)
    .replace(/\{\{\s*store_whatsapp\s*\}\}/gi, store.store_whatsapp)
    .replace(/\{\{\s*store_address\s*\}\}/gi, store.store_address)
    .replace(/\{\{\s*store_maps\s*\}\}/gi, store.store_maps)
    .replace(/\{\{\s*store_website\s*\}\}/gi, store.store_website)
    .replace(/\{\{\s*store_hours\s*\}\}/gi, store.store_hours)
      .replace(/\{\{\s*(?:store_bank|store_bank_name)\s*\}\}/gi, store.store_bank || '')
      .replace(/\{\{\s*(?:store_norek|store_account_number)\s*\}\}|\{norek\}/gi, store.store_norek || '')
      .replace(/\{\{\s*(?:store_account_holder|account_holder)\s*\}\}/gi, store.store_account_holder || '')
      .replace(/\{\{\s*(?:store_payment_info|info_rekening)\s*\}\}/gi, () => {
        const lines = [];
        if (store.store_bank) lines.push(`🏦 *${store.store_bank}*`);
        if (store.store_norek) lines.push(`No. Rekening: *${store.store_norek}*`);
        if (store.store_account_holder) lines.push(`Atas Nama: *${store.store_account_holder}*`);
        return lines.join('\n');
      });
}

function insertTokenAtCursor(textareaId, token) {
  const el = document.getElementById(textareaId);
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + token + el.value.slice(end);
  el.focus();
  el.selectionStart = el.selectionEnd = start + token.length;
  refreshAllStoreLivePreviews();
}

function mountStoreVarToolbar(textareaId, previewId = '') {
  const textarea = document.getElementById(textareaId);
  if (!textarea) return;
  const toolbarId = `${textareaId}_var_toolbar`;
  if (!document.getElementById(toolbarId)) {
    const bar = document.createElement('div');
    bar.id = toolbarId;
    bar.className = 'store-var-toolbar';
    bar.innerHTML =
      `<span class="lbl">Sisipkan Data Toko:</span>` +
      window.STORE_VARIABLES.map(
        (v) =>
          `<button type="button" class="var-chip-btn" onclick="insertTokenAtCursor('${textareaId}', '${v.token}')">+ ${escapeHtml(v.label)}</button>`
      ).join('');
    textarea.insertAdjacentElement('afterend', bar);
  }

  if (previewId && !textarea.dataset.previewBound) {
    textarea.dataset.previewBound = '1';
    textarea.dataset.previewTarget = previewId;
    textarea.addEventListener('input', refreshAllStoreLivePreviews);
  }
}

function refreshAllStoreLivePreviews() {
  const pairs = [
    ['replyInput', 'ruleReplyLivePreview'],
    ['followupReplyInput', 'followupReplyLivePreview'],
    ['offHoursReplyInput', 'offHoursReplyLivePreview'],
    ['botFooterTextInput', 'botFooterLivePreview']
  ];
  pairs.forEach(([inputId, previewId]) => {
    const inp = document.getElementById(inputId);
    const box = document.getElementById(previewId);
    if (!inp || !box) return;
    const val = inp.value.trim();
    if (!val) {
      box.classList.add('hidden');
      box.textContent = '';
      return;
    }
    box.classList.remove('hidden');
    box.textContent = `👁️ Pratinjau Terkirim:\n${applyStoreVariables(val)}`;
  });
}

function renderAiConnectedStoreBanner(containerId, cfg) {
  const box = document.getElementById(containerId);
  if (!box) return;
  const store = getMergedStoreConfig(cfg);
  box.innerHTML = `
    <strong>🔗 Data Toko Otomatis Disuntikkan ke Konteks AI:</strong>
    Toko: <b>${escapeHtml(store.store_name)}</b> •
    Admin: <b>${escapeHtml(store.admin_name)}</b> •
    WA: <b>${escapeHtml(store.store_whatsapp || '-')}</b> •
    Jam: <b>${escapeHtml(store.store_hours)}</b>
  `;
}

window.getMergedStoreConfig = getMergedStoreConfig;
window.applyStoreVariables = applyStoreVariables;
window.insertTokenAtCursor = insertTokenAtCursor;
window.mountStoreVarToolbar = mountStoreVarToolbar;
window.refreshAllStoreLivePreviews = refreshAllStoreLivePreviews;
window.renderAiConnectedStoreBanner = renderAiConnectedStoreBanner;