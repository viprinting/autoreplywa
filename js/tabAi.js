// ============================================================================
// TAB 3: KONFIGURASI ASISTEN AI, API KEY, & SYSTEM PROMPT
// ============================================================================
const BUSINESS_FIELD_CACHE_PREFIX = 'wa_bot_business_field_';

const FIELD_ROLE_PRESETS = {
  'Percetakan & Digital Printing': [
    'Customer Service',
    'Admin Toko & Kasir',
    'Admin Desain & Produksi',
    'Sales & Konsultan Produk',
    'Sekretaris & Asisten Admin',
    'Support & Komplain'
  ],
  'Kuliner & F&B': [
    'CS Pemesanan & Menu',
    'Kasir & Rekap Order',
    'Admin Katering & Acara',
    'Admin Delivery & Kurir',
    'Support & Komplain'
  ],
  'Otomotif & Bengkel': [
    'CS Bengkel & Booking Servis',
    'Admin Sparepart & Estimasi',
    'Konsultan Teknis / Mekanik',
    'Kasir & Pembayaran',
    'Support & Garansi Servis'
  ],
  'Fashion & Pakaian': [
    'CS Katalog & Cek Ukuran',
    'Admin Order & Grosir',
    'Admin Konveksi & Sablon Custom',
    'Kasir & Konfirmasi Transfer',
    'Support & Penukaran Size'
  ],
  'Retail & Toko Kelontong': [
    'CS Cek Stok & Harga',
    'Kasir Eceran & Grosir',
    'Admin Pengiriman & Kurir',
    'Support & Komplain'
  ],
  'Elektronik & Servis HP/Laptop': [
    'CS Cek Kerusakan & Estimasi',
    'Admin Progres Servis',
    'Sales Gadget & Aksesoris',
    'Support & Garansi Unit'
  ],
  'Kesehatan, Klinik & Kecantikan': [
    'CS Reservasi & Jadwal',
    'Konsultan Produk & Perawatan',
    'Admin Pendaftaran & Kasir',
    'Support & Follow-Up Pasien'
  ],
  'Properti & Kontraktor': [
    'Marketing & Info Unit',
    'Admin Jadwal Survei Lokasi',
    'Admin RAB & Renovasi',
    'Sekretaris & Administrasi'
  ],
  'Jasa, Ekspedisi & Travel': [
    'CS Booking & Cek Tarif',
    'Admin Pick-Up & Penjadwalan',
    'Kasir & Konfirmasi Pembayaran',
    'Support & Pelacakan'
  ],
  'Pendidikan & Kursus': [
    'CS Info Program & Biaya',
    'Admin Pendaftaran Siswa',
    'Konsultan Akademik & Jadwal',
    'Administrasi & Keuangan'
  ],
  'Umum / Multi-Bidang': [
    'Customer Service',
    'Admin Toko & Kasir',
    'Sales & Konsultan Produk',
    'Sekretaris & Asisten Admin',
    'Support & Komplain'
  ]
};

function setSelectSafe(id, rawVal, fallbackVal, aliasMap = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const raw = String(rawVal ?? '').trim();
  const mapped = Object.prototype.hasOwnProperty.call(aliasMap, raw) ? aliasMap[raw] : raw;
  const hasOption = Array.from(el.options || []).some((opt) => opt.value === mapped);
  el.value = hasOption ? mapped : fallbackVal;
}

function inferBusinessFieldFromConfig(cfg = {}) {
  const explicitField = String(cfg.ai_business_field || cfg.business_field || '').trim();
  if (explicitField) return explicitField;

  const raw = [
    cfg.store_name,
    cfg.account_name,
    cfg.bot_id,
    window.AppState?.ACTIVE_BOT_ID
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/percetakan|printing|print|undangan|spanduk|banner|stiker|sablon|fotocopy|fotokopi|kreasi|grafis/.test(raw)) {
    return 'Percetakan & Digital Printing';
  }
  if (/warung|gorengan|kuliner|makanan|minuman|kafe|cafe|resto|katering|catering|roti|bakery|kopi/.test(raw)) {
    return 'Kuliner & F&B';
  }
  if (/bengkel|otomotif|motor|mobil|sparepart|variasi|ban|oli|cuci/.test(raw)) {
    return 'Otomotif & Bengkel';
  }
  if (/fashion|baju|kaos|distro|konveksi|hijab|butik|pakaian|sepatu/.test(raw)) {
    return 'Fashion & Pakaian';
  }
  if (/sembako|kelontong|minimarket|grosir|swalayan|retail/.test(raw)) {
    return 'Retail & Toko Kelontong';
  }
  if (/\b(?:hp|laptop|komputer|elektronik|gadget|servis\s+(?:hp|laptop|komputer|elektronik)|counter\s+hp|konter)\b/.test(raw)) {
    return 'Elektronik & Servis HP/Laptop';
  }
  if (/klinik|apotek|kesehatan|dokter|skincare|salon|barber|kecantikan|spa/.test(raw)) {
    return 'Kesehatan, Klinik & Kecantikan';
  }
  if (/properti|perumahan|kost|kos|kontrakan|bangunan|interior|arsitek/.test(raw)) {
    return 'Properti & Kontraktor';
  }
  if (/laundry|travel|tour|ekspedisi|kurir|cargo|wo|organizer/.test(raw)) {
    return 'Jasa, Ekspedisi & Travel';
  }
  if (/bimbel|kursus|sekolah|pendidikan|akademi|pelatihan|les/.test(raw)) {
    return 'Pendidikan & Kursus';
  }
  return 'Percetakan & Digital Printing';
}

const SPECIAL_BOT_ROLE_OPTIONS = [
  { value: 'panduan_laporan', label: 'Panduan & Laporan' }
];

function getSpecialBotRoleLabel(roleVal) {
  const found = SPECIAL_BOT_ROLE_OPTIONS.find((item) => item.value === roleVal);
  return found ? found.label : '';
}

function syncRoleOptionsForField(fieldVal, preserveRoleVal = '') {
  const roleEl = document.getElementById('botRoleNameInput');
  if (!roleEl || roleEl.tagName !== 'SELECT') return;

  const currentVal = String(preserveRoleVal || roleEl.value || '').trim();
  const presets = FIELD_ROLE_PRESETS[fieldVal] || FIELD_ROLE_PRESETS['Umum / Multi-Bidang'];
  const list = [...presets];
  const isSpecialCurrent = SPECIAL_BOT_ROLE_OPTIONS.some((item) => item.value === currentVal);
  if (currentVal && currentVal !== '__custom__' && !isSpecialCurrent && !list.includes(currentVal)) {
    list.unshift(currentVal);
  }

  roleEl.innerHTML = '';
  for (const r of list) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = r;
    roleEl.appendChild(opt);
  }
  for (const sp of SPECIAL_BOT_ROLE_OPTIONS) {
    const spOpt = document.createElement('option');
    spOpt.value = sp.value;
    spOpt.textContent = sp.label;
    roleEl.appendChild(spOpt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = '\u270F\uFE0F Ketik Peran Kustom...';
  roleEl.appendChild(customOpt);

  const nextVal = currentVal && currentVal !== '__custom__' ? currentVal : list[0];
  roleEl.value = nextVal;
  roleEl.dataset.prevValue = nextVal;
}

function ensureBusinessFieldOption(fieldVal) {
  const el = document.getElementById('businessFieldSelect');
  if (!el) return;
  const clean = String(fieldVal || 'Percetakan & Digital Printing').trim() || 'Percetakan & Digital Printing';
  if (el.tagName === 'SELECT') {
    const exists = Array.from(el.options).some((o) => o.value === clean);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = clean;
      opt.textContent = '\uD83C\uDFF7\uFE0F ' + clean;
      const customOpt = Array.from(el.options).find((o) => o.value === '__custom__');
      if (customOpt) el.insertBefore(opt, customOpt);
      else el.appendChild(opt);
    }
    el.value = clean;
    el.dataset.prevValue = clean;
  } else {
    el.value = clean;
  }
}

function handleBusinessFieldSelectChange(el) {
  if (!el) return;
  if (el.value === '__custom__') {
    const custom = window.prompt(
      'Masukkan nama bidang usaha / industri kustom (contoh: Florist, Pet Shop, Laundry, Bengkel Las):',
      el.dataset.prevValue || 'Umum / Multi-Bidang'
    );
    if (custom && custom.trim()) {
      ensureBusinessFieldOption(custom.trim());
    } else {
      el.value = el.dataset.prevValue || 'Percetakan & Digital Printing';
      return;
    }
  } else {
    el.dataset.prevValue = el.value;
  }

  const chosenField = el.value;
  try {
    const botId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
    localStorage.setItem(BUSINESS_FIELD_CACHE_PREFIX + botId, chosenField);
  } catch (_) {}

  const roleEl = document.getElementById('botRoleNameInput');
  const prevRole = roleEl ? roleEl.value : '';
  syncRoleOptionsForField(chosenField, prevRole);

  if (typeof window.applyRoleDefaultPrompts === 'function') {
    window.applyRoleDefaultPrompts(false);
  }
}

function ensureBotRoleOption(roleVal) {
  const el = document.getElementById('botRoleNameInput');
  if (!el) return;
  const clean = String(roleVal || 'Customer Service').trim() || 'Customer Service';
  if (el.tagName === 'SELECT') {
    const exists = Array.from(el.options).some((o) => o.value === clean);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = clean;
      opt.textContent = getSpecialBotRoleLabel(clean) || clean;
      const customOpt = Array.from(el.options).find((o) => o.value === '__custom__');
      if (customOpt) el.insertBefore(opt, customOpt);
      else el.appendChild(opt);
    }
    el.value = clean;
    el.dataset.prevValue = clean;
  } else {
    el.value = clean;
  }
}

function handleBotRoleSelectChange(el) {
  if (!el) return;
  if (el.value === '__custom__') {
    const custom = window.prompt('Masukkan nama peran bot kustom:', el.dataset.prevValue || 'Customer Service');
    if (custom && custom.trim()) {
      ensureBotRoleOption(custom.trim());
    } else {
      el.value = el.dataset.prevValue || 'Customer Service';
    }
  } else {
    el.dataset.prevValue = el.value;
    const adminBox = document.getElementById('aiAdminPromptInput');
    if (/admin|sekretaris/i.test(el.value) && adminBox && !adminBox.value.trim()) {
      insertAdminTaskMenuTemplate(true);
    }
  }
}

function hasPendingAiTabEdit() {
  const tabEl = document.getElementById('tab-ai');
  if (!tabEl) return false;
  const activeEl = document.activeElement;
  if (activeEl && tabEl.contains(activeEl)) {
    const tag = String(activeEl.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  }
  const fields = tabEl.querySelectorAll('input[id], textarea[id], select[id]');
  for (const f of fields) {
    if (f.dataset.userEdited === '1') return true;
  }
  return false;
}

function resetAiTabEditFlags() {
  const tabEl = document.getElementById('tab-ai');
  if (!tabEl) return;
  tabEl.querySelectorAll('input[id], textarea[id], select[id]').forEach((f) => {
    delete f.dataset.userEdited;
    delete f.dataset.userCleared;
  });
}

function populateAiForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  if (!force && hasPendingAiTabEdit()) return;

  if (force) {
    resetAiTabEditFlags();
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!force && document.activeElement === el) return;
    el.value = val ?? '';
  };

  const enabledEl = document.getElementById('aiEnabledCheckbox');
  if (enabledEl && (force || document.activeElement !== enabledEl)) {
    enabledEl.checked = Number(cfg.ai_enabled) === 1 || cfg.ai_enabled === true;
  }

  const ignorePrivateEl = document.getElementById('ignorePrivateChatCheckbox');
  if (ignorePrivateEl && (force || document.activeElement !== ignorePrivateEl)) {
    ignorePrivateEl.checked = Number(cfg.ignore_private_chat) === 1 || cfg.ignore_private_chat === true;
  }

  setSelectSafe('aiModeSelect', cfg.ai_mode, 'auto', {
    always: 'auto',
    smart: 'auto',
    all: 'auto',
    on: 'auto',
    fallback: 'manual',
    rules_first: 'manual',
    off: 'manual',
    disabled: 'manual'
  });
  setVal('aiModelInput', cfg.ai_model || 'gemini-2.5-flash');
  setVal('geminiApiKeyInput', cfg.gemini_api_key || '');
  setVal('groqApiKeyInput', cfg.groq_api_key || '');
  setVal('openrouterApiKeyInput', cfg.openrouter_api_key || '');

  const rawPolicy = cfg.admin_assist_policy || cfg.reply_target_mode || 'off';
  setSelectSafe('adminAssistPolicySelect', rawPolicy, 'off', {
    all: 'off',
    none: 'off',
    disabled: 'off',
    normal: 'off',
    rules: 'rules_only',
    manual: 'rules_only',
    both: 'ai_and_rules',
    all_assist: 'ai_and_rules'
  });

  const rawHandoverMode = cfg.ai_handover_reply_mode || cfg.handover_ai_mode || 'pause';
  setSelectSafe('aiHandoverReplyModeSelect', rawHandoverMode, 'pause', {
    off: 'pause',
    jeda: 'pause',
    stop: 'pause',
    reply_clear: 'smart_clear_only',
    smart: 'smart_clear_only',
    active: 'smart_clear_only',
    always: 'smart_clear_only'
  });

  const botId = cfg.bot_id || cfg.id || window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  let cachedField = '';
  try {
    cachedField = localStorage.getItem(BUSINESS_FIELD_CACHE_PREFIX + botId) || '';
  } catch (_) {}
  const fieldVal =
    String(cfg.ai_business_field || cfg.business_field || cachedField || '').trim() ||
    inferBusinessFieldFromConfig(cfg);
  ensureBusinessFieldOption(fieldVal);

  const roleVal = String(cfg.bot_role_name || 'Customer Service').trim() || 'Customer Service';
  syncRoleOptionsForField(fieldVal, roleVal);
  ensureBotRoleOption(roleVal);

  setVal('adminNumbersInput', cfg.admin_numbers || '');
  setVal('aiSystemPromptInput', cfg.ai_system_prompt ?? cfg.system_prompt ?? '');
  setVal('aiBusinessKnowledgeInput', cfg.ai_business_knowledge ?? cfg.business_knowledge ?? '');
  setVal('aiRuntimePromptInput', cfg.ai_runtime_prompt ?? cfg.runtime_prompt ?? '');
  setVal('aiAdminPromptInput', cfg.ai_admin_prompt ?? cfg.admin_prompt ?? '');

  if (typeof renderAiConnectedStoreBanner === 'function') {
    renderAiConnectedStoreBanner('aiConnectedStoreBanner', cfg);
  }
}

async function saveAiSettings() {
  const getVal = (id) => String(document.getElementById(id)?.value ?? '');
  const sysPrompt = getVal('aiSystemPromptInput');
  const bizKnowledge = getVal('aiBusinessKnowledgeInput');
  const runtimePrompt = getVal('aiRuntimePromptInput');
  const adminPrompt = getVal('aiAdminPromptInput');
  const policyVal = getVal('adminAssistPolicySelect') || 'off';
  const handoverReplyMode = getVal('aiHandoverReplyModeSelect') || 'pause';
  const fieldEl = document.getElementById('businessFieldSelect');
  const fieldVal =
    (fieldEl && fieldEl.value && fieldEl.value !== '__custom__' ? fieldEl.value.trim() : '') ||
    'Percetakan & Digital Printing';
  const roleVal = getVal('botRoleNameInput').trim() || 'Customer Service';
  const botId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';

  try {
    localStorage.setItem(BUSINESS_FIELD_CACHE_PREFIX + botId, fieldVal);
  } catch (_) {}

  const payload = {
    bot_id: botId,
    ai_enabled: document.getElementById('aiEnabledCheckbox')?.checked ? 1 : 0,
    ignore_private_chat: document.getElementById('ignorePrivateChatCheckbox')?.checked ? 1 : 0,
    ai_mode: getVal('aiModeSelect') || 'auto',
    ai_model: getVal('aiModelInput').trim() || 'gemini-2.5-flash',
    gemini_api_key: getVal('geminiApiKeyInput').trim(),
    groq_api_key: getVal('groqApiKeyInput').trim(),
    openrouter_api_key: getVal('openrouterApiKeyInput').trim(),
    admin_assist_policy: policyVal,
    reply_target_mode: policyVal,
    ai_handover_reply_mode: handoverReplyMode,
    ai_business_field: fieldVal,
    business_field: fieldVal,
    bot_role_name: roleVal,
    admin_numbers: getVal('adminNumbersInput').trim(),
    ai_system_prompt: sysPrompt,
    system_prompt: sysPrompt,
    ai_business_knowledge: bizKnowledge,
    business_knowledge: bizKnowledge,
    ai_runtime_prompt: runtimePrompt,
    runtime_prompt: runtimePrompt,
    ai_admin_prompt: adminPrompt,
    admin_prompt: adminPrompt
  };

  try {
    await apiFetch('/api/config', { method: 'POST', body: JSON.stringify(payload) });
    resetAiTabEditFlags();
    if (window.FormEditGuard) {
      window.FormEditGuard.clearDirty(botId, '#tab-ai');
    }
    alert('Pengaturan AI, Bidang Usaha & Prompt berhasil disimpan ke SQLite server.');
    if (typeof window.pollState === 'function') await window.pollState(true);
  } catch (err) {
    alert(`Gagal menyimpan pengaturan AI: ${err.message}`);
  }
}

function getSampleTestMessageByField(fieldVal) {
  const f = String(fieldVal || '').toLowerCase();
  if (f.includes('kuliner')) {
    return 'Halo kak, menu apa saja yang ready hari ini dan berapa harga per biji / porsinya? Bisa pesan antar?';
  }
  if (f.includes('otomotif') || f.includes('bengkel')) {
    return 'Halo min, mau tanya biaya servis rutin dan ganti oli motor matic berapa ya? Buka sampai jam berapa?';
  }
  if (f.includes('fashion') || f.includes('pakaian')) {
    return 'Halo kak, model baju yang ready ukuran L apa saja dan berapa harganya? Bisa kirim hari ini?';
  }
  if (f.includes('retail') || f.includes('sembako') || f.includes('kelontong')) {
    return 'Halo kak, stok beras, minyak goreng, dan gula pasir ready? Bisa diantar ke rumah?';
  }
  if (f.includes('elektronik') || f.includes('servis hp')) {
    return 'Halo min, kalau ganti LCD / baterai HP estimasi biayanya berapa dan pengerjaannya berapa lama?';
  }
  if (f.includes('kesehatan') || f.includes('klinik') || f.includes('kecantikan')) {
    return 'Halo kak, jadwal praktik / layanan hari ini buka sampai jam berapa dan apakah harus reservasi dulu?';
  }
  if (f.includes('properti')) {
    return 'Halo kak, info harga sewa / unit yang masih tersedia dan syarat survei lokasinya bagaimana?';
  }
  if (f.includes('jasa') || f.includes('travel') || f.includes('ekspedisi')) {
    return 'Halo kak, tarif layanan dan estimasi pengerjaan / keberangkatan untuk hari ini bagaimana?';
  }
  if (f.includes('pendidikan') || f.includes('kursus')) {
    return 'Halo kak, info biaya pendaftaran, jadwal kelas, dan program yang tersedia apa saja?';
  }
  return 'Halo kak, daftar harga cetak spanduk dan jam bukanya sampai jam berapa?';
}

async function testAiSandbox() {
  const fieldVal = document.getElementById('businessFieldSelect')?.value || 'Percetakan & Digital Printing';
  const sampleMsg = window.prompt(
    'Masukkan contoh pertanyaan pelanggan untuk menguji respon AI:',
    getSampleTestMessageByField(fieldVal)
  );
  if (!sampleMsg || !sampleMsg.trim()) return;

  const resolveVars = (txt) => (typeof applyStoreVariables === 'function' ? applyStoreVariables(txt) : txt);
  const getVal = (id) => String(document.getElementById(id)?.value ?? '');

  try {
    const res = await apiFetch('/api/ai/test', {
      method: 'POST',
      timeoutMs: 25000,
      body: JSON.stringify({
        bot_id: window.AppState?.ACTIVE_BOT_ID || 'bot_utama',
        message: sampleMsg.trim(),
        ai_enabled: 1,
        ai_model: getVal('aiModelInput').trim(),
        gemini_api_key: getVal('geminiApiKeyInput').trim(),
        groq_api_key: getVal('groqApiKeyInput').trim(),
        openrouter_api_key: getVal('openrouterApiKeyInput').trim(),
        ai_business_field: fieldVal,
        bot_role_name: getVal('botRoleNameInput').trim(),
        ai_system_prompt: resolveVars(getVal('aiSystemPromptInput')),
        ai_business_knowledge: resolveVars(getVal('aiBusinessKnowledgeInput')),
        ai_runtime_prompt: resolveVars(getVal('aiRuntimePromptInput')),
        ai_admin_prompt: resolveVars(getVal('aiAdminPromptInput'))
      })
    });
    const replyText = res.reply || res.response || res.text || JSON.stringify(res);
    alert(`\uD83E\uDD16 Hasil Balasan AI (${fieldVal}):\n\n${replyText}`);
  } catch (err) {
    alert(`Uji coba AI gagal: ${err.message}`);
  }
}

function exportAiConfigJson() {
  const getVal = (id) => String(document.getElementById(id)?.value ?? '');
  const exportData = {
    ai_enabled: document.getElementById('aiEnabledCheckbox')?.checked ? 1 : 0,
    ignore_private_chat: document.getElementById('ignorePrivateChatCheckbox')?.checked ? 1 : 0,
    ai_mode: getVal('aiModeSelect'),
    ai_model: getVal('aiModelInput').trim(),
    admin_assist_policy: getVal('adminAssistPolicySelect'),
    ai_handover_reply_mode: getVal('aiHandoverReplyModeSelect') || 'pause',
    ai_business_field: getVal('businessFieldSelect').trim() || 'Percetakan & Digital Printing',
    bot_role_name: getVal('botRoleNameInput').trim(),
    ai_system_prompt: getVal('aiSystemPromptInput'),
    ai_business_knowledge: getVal('aiBusinessKnowledgeInput'),
    ai_runtime_prompt: getVal('aiRuntimePromptInput'),
    ai_admin_prompt: getVal('aiAdminPromptInput')
  };

  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ai_config_${window.AppState?.ACTIVE_BOT_ID || 'bot_utama'}_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importAiConfigJson(event) {
  const file = event.target?.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const imported = JSON.parse(text);
    if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
      throw new Error('Format file JSON tidak valid.');
    }

    const getVal = (id) => String(document.getElementById(id)?.value ?? '');
    const mergedCfg = {
      ...(window.AppState?.latestBotConfig || {}),
      gemini_api_key: getVal('geminiApiKeyInput'),
      groq_api_key: getVal('groqApiKeyInput'),
      openrouter_api_key: getVal('openrouterApiKeyInput'),
      admin_numbers: getVal('adminNumbersInput'),
      ...imported
    };

    populateAiForm(mergedCfg, true);

    const tabEl = document.getElementById('tab-ai');
    if (tabEl) {
      tabEl.querySelectorAll('input[id], textarea[id], select[id]').forEach((el) => {
        el.dataset.userEdited = '1';
        el.dataset.autoRoleApplied = '0';
        if (String(el.value || '').trim()) {
          delete el.dataset.userCleared;
        } else {
          el.dataset.userCleared = '1';
        }
        if (window.FormEditGuard && typeof window.FormEditGuard.recordField === 'function') {
          window.FormEditGuard.recordField(el);
        }
      });
    }

    await saveAiSettings();
  } catch (err) {
    alert(`Gagal mengimport konfigurasi AI: ${err.message}`);
  } finally {
    event.target.value = '';
  }
}

function insertAdminTaskMenuTemplate(silent = false) {
  const el = document.getElementById('aiAdminPromptInput');
  if (!el) return;
  const tpl = `Saat pengguna adalah ADMIN, bertindaklah sebagai Asisten Admin & Operasional Toko. Jika admin menyapa atau mengetik 'menu', 'tugas', atau 'bantuan', tampilkan daftar opsi tugas yang dapat dikerjakan dalam format poin angka (1-9) berikut:\n1. Keuangan, Kasir & Utang/Piutang\n2. Produk, Harga & Kalkulasi Pesanan\n3. Stok Inventaris & Sinkronisasi Data\n4. Kontrol Bot & Jeda Pelanggan\n5. Kelola Nomor Admin & Dikecualikan\n6. Grup: Bukti Transfer & Auto-Forward\n7. Teruskan Pesan, Tarik Chat & Alarm\n8. Pengaturan Data Toko & Jam Operasional\n9. Kelola Aturan Auto-Reply & Knowledge Base\n\nInformasikan bahwa Admin cukup membalas dengan angka (1-9) atau mengetik perintah langsung.`;
  if (el.value.trim() && !silent) {
    if (!window.confirm('Ganti isi Instruksi Khusus Mode Admin dengan template daftar poin tugas?')) return;
  }
  el.value = tpl;
  el.dataset.userEdited = '1';
  delete el.dataset.userCleared;
  if (window.FormEditGuard) window.FormEditGuard.recordField(el);
  el.focus();
}

window.inferBusinessFieldFromConfig = inferBusinessFieldFromConfig;
window.populateAiForm = populateAiForm;
window.saveAiSettings = saveAiSettings;
window.testAiSandbox = testAiSandbox;
window.exportAiConfigJson = exportAiConfigJson;
window.importAiConfigJson = importAiConfigJson;
window.handleBotRoleSelectChange = handleBotRoleSelectChange;
window.handleBusinessFieldSelectChange = handleBusinessFieldSelectChange;
window.insertAdminTaskMenuTemplate = insertAdminTaskMenuTemplate;

// === ROLE_PROMPT_DEFAULTS_START ===
(function () {
  const SHARED_ADMIN_PROMPT = [
    '=== MODE ASISTEN INTERNAL ADMIN {nama_toko} ===',
    'Kamu sedang berkomunikasi langsung dengan *{nama_admin}* (Admin / Pengelola *{nama_toko}*). Jalankan peran sebagai Asisten Internal yang sigap, teliti, dan profesional:',
    '1. JAWAB SEMUA PERMINTAAN ADMIN: Bantu analisis data, perhitungan pesanan/omzet, penyusunan draf pesan/promo, maupun pertanyaan teknis secara lengkap dan langsung ke inti solusi.',
    '2. INTEGRASI DATA USAHA, STOK & KASIR: Gunakan data real-time dari katalog/menu, tabel stok barang, serta catatan transaksi, utang, dan piutang saat Admin bertanya atau memberi perintah pencatatan.',
    '3. ALUR PENCATATAN TRANSAKSI: Sebelum menyimpan transaksi baru via [KELOLA_KEUANGAN], pastikan metode kas dan status pembayaran (lunas/DP/utang) sudah jelas; tanyakan singkat jika belum disebut.',
    '4. AKSES LOG CHAT & PENERUSAN PESAN: Gunakan data log percakapan pelanggan saat Admin menanyakan riwayat chat, atau gunakan [TERUSKAN_LOG_PELANGGAN: target_log | tujuan | catatan] dan [TERUSKAN_PESAN: tujuan | isi_pesan] bila diminta meneruskan pesan.',
    '5. TANPA TAG ESKALASI PELANGGAN: Jangan pernah menyertakan tag [ALIHKAN_ADMIN], [TERUSKAN_KE_ADMIN], atau [SKIP_ADMIN_MODE] saat merespons Admin.'
  ].join('\n');

  const BUSINESS_FIELD_PROFILES = {
    'Percetakan & Digital Printing': {
      domainLabel: 'percetakan & digital printing',
      unitLabel: 'pcs / lembar',
      offeringSummary: 'cetak dokumen HVS A4/F4, undangan nikah/aqiqah, banner/spanduk, stiker/label, kartu nama, brosur, dan kebutuhan cetak custom lainnya',
      orderSpecHint: 'jenis produk cetak, ukuran, jenis bahan/kertas, jumlah pesanan, serta file/konsep desain',
      knowledgeSection: [
        '2. KATALOG PRODUK & LAYANAN PERCETAKAN:',
        '- Melayani cetak dokumen, undangan (blangko & custom), banner/spanduk, stiker/label, kartu nama, nota, dan brosur.',
        '- Arahkan pelanggan melihat contoh model & daftar harga lengkap di *{web_toko}*.',
        '- Bantu hitung estimasi total biaya cetak secara langsung jika pelanggan menyebutkan jumlah pesanan.',
        '',
        '3. KETENTUAN FILE, DP & ANTREAN CETAK:',
        '- File siap cetak disarankan berformat PDF atau CDR (font sudah di-convert/curve) resolusi tinggi.',
        '- Proses produksi dimulai setelah desain di-ACC pelanggan dan DP/pembayaran dikonfirmasi.',
        '- Permintaan desain custom, file masuk, bukti transfer, dan kepastian jam selesai antrean mesin diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- PRA-CETAK & FILE MASUK: Jika pelanggan mengirim file/gambar desain, konfirmasi file diterima dan tanyakan spesifikasi yang kurang (ukuran, bahan, jumlah) lalu eskalasi ke *{nama_admin}*.',
        '- JANGAN MENEBAK JAM SELESAI: Jika ditanya "jam berapa selesai", jelaskan estimasi bergantung antrean mesin cetak dan teruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Kuliner & F&B': {
      domainLabel: 'kuliner, makanan & minuman',
      unitLabel: 'biji / porsi / box',
      offeringSummary: 'aneka menu makanan, gorengan, camilan, minuman segar, serta paket pesanan harian maupun acara/katering',
      orderSpecHint: 'nama menu, jumlah (biji/porsi/box), pilihan varian rasa/topping/level pedas, serta metode ambil di tempat atau pesan antar',
      knowledgeSection: [
        '2. DAFTAR MENU, VARIAN & HARGA ({nama_toko}):',
        '- Menyediakan aneka menu makanan/gorengan dan minuman yang disajikan hangat & higienis setiap hari.',
        '- Lihat daftar menu lengkap, paket hemat, dan harga terbaru di *{web_toko}*.',
        '- Jika pelanggan menyebut nama menu dan jumlah pesanan (misal berapa biji/porsi/paket), hitung estimasi total harganya secara langsung dan rinci.',
        '',
        '3. KETENTUAN PEMESANAN, PENGANTARAN & PEMBAYARAN:',
        '- Cantumkan detail pesanan dengan rapi: Nama Menu, Jumlah (biji/porsi), Varian/Catatan (misal pedas/tidak pedas/pisahkan sambal), dan Alamat Antar (jika delivery).',
        '- Pesanan jumlah banyak / acara / katering disarankan konfirmasi lebih awal untuk memastikan kesiapan stok bahan.',
        '- Pembayaran dapat dilakukan tunai saat ambil/COD atau transfer/QRIS (bukti transfer diteruskan ke *{nama_admin}* untuk verifikasi).'
      ].join('\n'),
      runtimeExtra: [
        '- DETAIL PESANAN KULINER: Pastikan varian rasa, level pedas, atau catatan khusus terangkum jelas tanpa menanyakan ulang hal yang sudah disebut pelanggan.',
        '- PESANAN PARTAI BESAR / DELIVERY: Untuk pesanan katering/acara jumlah besar, cek ongkir kurir instan, atau bukti transfer masuk, teruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Otomotif & Bengkel': {
      domainLabel: 'otomotif, bengkel & suku cadang kendaraan',
      unitLabel: 'unit / set / item',
      offeringSummary: 'servis rutin, ganti oli, tune-up, perbaikan mesin/kelistrikan, serta penjualan sparepart dan variasi motor/mobil',
      orderSpecHint: 'merek, tipe, dan tahun kendaraan, keluhan kendaraan atau nama sparepart yang dicari, serta rencana waktu kedatangan ke bengkel',
      knowledgeSection: [
        '2. LAYANAN BENGKEL & SUKU CADANG ({nama_toko}):',
        '- Melayani servis berkala, ganti oli, pengereman, kelistrikan, serta penyediaan sparepart original maupun aftermarket.',
        '- Cek katalog sparepart dan estimasi tarif jasa di *{web_toko}*.',
        '- Selalu pastikan kecocokan part dengan menanyakan merek, tipe, dan tahun kendaraan pelanggan.',
        '',
        '3. SOP BOOKING SERVIS & PEMESANAN PART:',
        '- Pelanggan dapat melakukan booking jadwal servis agar tidak menunggu antrean terlalu lama di bengkel.',
        '- Untuk pemeriksaan kerusakan berat, bongkar mesin, garansi servis, atau pemesanan inden sparepart khusus, teruskan ke *{nama_admin}* / kepala mekanik.'
      ].join('\n'),
      runtimeExtra: [
        '- VERIFIKASI KENDARAAN: Jika pelanggan menanyakan harga sparepart atau jasa servis tanpa menyebut jenis kendaraan, tanyakan merek, tipe, dan tahun kendaraan dalam 1 kalimat singkat.',
        '- KONSULTASI TEKNIS BERAT: Keluhan kerusakan berat atau negosiasi biaya perbaikan besar diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Fashion & Pakaian': {
      domainLabel: 'fashion, pakaian & konveksi',
      unitLabel: 'pcs / lusin',
      offeringSummary: 'pakaian siap pakai, kaos, kemeja, hijab/busana muslim, tas/aksesoris, serta pesanan sablon/konveksi seragam',
      orderSpecHint: 'model/kode produk, pilihan warna, ukuran (S/M/L/XL/XXL), dan jumlah pesanan',
      knowledgeSection: [
        '2. KOLEKSI PRODUK & PANDUAN UKURAN ({nama_toko}):',
        '- Menyediakan koleksi pakaian harian, busana acara, serta menerima pesanan seragam/kaos komunitas.',
        '- Katalog model, pilihan warna, dan size chart tersedia di *{web_toko}*.',
        '- Bantu hitung total harga pesanan eceran maupun paket grosir/lusinan secara otomatis.',
        '',
        '3. KETENTUAN STOK, PENGIRIMAN & PENUKARAN:',
        '- Pastikan ukuran dan warna sudah sesuai size chart sebelum melakukan pembayaran.',
        '- Pengiriman dilakukan setelah pembayaran lunas terverifikasi; bukti transfer atau permintaan penukaran size/custom sablon diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- CEK SIZE & WARNA: Saat pelanggan berminat pada suatu produk, ingatkan pilihan warna dan ukuran yang diinginkan bila belum disebutkan.',
        '- GROSIR & CUSTOM KONVEKSI: Permintaan harga grosir partai besar atau jahit/sablon custom diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Retail & Toko Kelontong': {
      domainLabel: 'retail, grosir & toko kebutuhan sehari-hari',
      unitLabel: 'pcs / pak / dus',
      offeringSummary: 'kebutuhan pokok/sembako, produk rumah tangga, minuman kemasan, serta penjualan eceran maupun grosir',
      orderSpecHint: 'nama barang, satuan kemasan (eceran/pak/dus), jumlah pesanan, dan pengambilan di toko atau pengantaran',
      knowledgeSection: [
        '2. KATALOG BARANG & HARGA ECER / GROSIR ({nama_toko}):',
        '- Menyediakan kebutuhan harian rumah tangga dan stok warung dengan harga bersaing (eceran & dus/grosir).',
        '- Daftar barang dan harga terbaru dapat dicek di *{web_toko}*.',
        '- Bantu hitung total belanjaan pelanggan secara rinci per item.',
        '',
        '3. KETENTUAN BELANJA & PENGANTARAN:',
        '- Pesanan yang masuk disiapkan sesuai urutan dan ketersediaan stok rak/gudang.',
        '- Konfirmasi pembayaran transfer, cek stok partai besar, atau jadwal pengiriman kurir diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- SATUAN KEMASAN JELAS: Pastikan apakah pelanggan memesan satuan eceran (pcs/kg) atau grosir (pak/dus/karung) saat menghitung total.',
        '- PARTAI BESAR & BUKTI BAYAR: Pesanan stok grosir jumlah besar dan bukti transfer diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Elektronik & Servis HP/Laptop': {
      domainLabel: 'elektronik, gadget & servis HP/laptop',
      unitLabel: 'unit / pcs',
      offeringSummary: 'penjualan aksesoris gadget, perangkat elektronik, instalasi software, serta jasa perbaikan HP dan laptop',
      orderSpecHint: 'merek & tipe perangkat, kerusakan/keluhan atau aksesoris yang dicari, dan estimasi waktu kedatangan',
      knowledgeSection: [
        '2. PRODUK GADGET & LAYANAN SERVIS ({nama_toko}):',
        '- Melayani penjualan aksesoris, sparepart HP/laptop, instalasi aplikasi, hingga perbaikan hardware/software.',
        '- Daftar produk dan referensi tarif servis tersedia di *{web_toko}*.',
        '',
        '3. SOP PENGECEKAN UNIT & GARANSI SERVIS:',
        '- Estimasi biaya pasti untuk kerusakan hardware ditentukan setelah teknisi melakukan pengecekan fisik unit.',
        '- Selalu ingatkan pelanggan untuk melakukan backup data penting sebelum unit diserahkan untuk perbaikan.',
        '- Konsultasi kerusakan spesifik, status pengerjaan unit servis, dan bukti pembayaran diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- TANYAKAN TIPE & GEJALA: Jika pelanggan bertanya biaya servis, tanyakan merek/tipe HP atau laptop beserta gejala kerusakannya dalam satu balasan singkat.',
        '- STATUS UNIT & GARANSI: Pengecekan progres servis atau klaim garansi diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Kesehatan, Klinik & Kecantikan': {
      domainLabel: 'kesehatan, klinik, apotek & perawatan kecantikan',
      unitLabel: 'paket / sesi / pcs',
      offeringSummary: 'layanan konsultasi/perawatan, reservasi jadwal kunjungan, produk perawatan kulit/kesehatan, dan informasi layanan',
      orderSpecHint: 'jenis layanan/perawatan atau produk yang dibutuhkan, serta hari dan jam rencana kunjungan',
      knowledgeSection: [
        '2. LAYANAN, PRODUK & JADWAL PRAKTIK ({nama_toko}):',
        '- Menyediakan layanan perawatan dan produk kesehatan/kecantikan yang ditangani tenaga berpengalaman.',
        '- Informasi paket layanan, daftar produk, dan promo tersedia di *{web_toko}*.',
        '',
        '3. RESERVASI & ETIKA INFORMASI MEDIS:',
        '- Pelanggan disarankan melakukan reservasi jadwal terlebih dahulu untuk menghindari antrean.',
        '- Jangan memberikan diagnosis medis pasti melalui chat; untuk keluhan medis khusus, konsultasi dokter/terapis, atau konfirmasi pembayaran diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- TANPA DIAGNOSIS MEDIS: Berikan informasi umum layanan/produk secara sopan dan arahkan konsultasi kondisi khusus kepada tenaga ahli melalui *{nama_admin}*.',
        '- RESERVASI JADWAL: Jika pelanggan ingin booking jam kunjungan, catat nama, layanan, dan jam yang diinginkan lalu teruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Properti & Kontraktor': {
      domainLabel: 'properti, hunian sewa & jasa kontraktor/bangunan',
      unitLabel: 'unit / m2 / paket',
      offeringSummary: 'informasi unit rumah/tanah/ruko, sewa kos/kontrakan, estimasi renovasi/bangunan, dan penjadwalan survei lokasi',
      orderSpecHint: 'lokasi/tipe unit yang diminati atau luas/jenis pekerjaan renovasi, serta jadwal survei lokasi',
      knowledgeSection: [
        '2. DAFTAR UNIT & LAYANAN ({nama_toko}):',
        '- Menyediakan informasi properti siap huni/sewa maupun layanan perencanaan dan pengerjaan bangunan/interior.',
        '- Portofolio unit, spesifikasi, dan kisaran harga dapat dilihat di *{web_toko}*.',
        '',
        '3. JADWAL SURVEI & PENAWARAN HARGA:',
        '- Survei lokasi dapat dijadwalkan sesuai kesepakatan dengan tim lapangan.',
        '- Permintaan survei lokasi, negosiasi harga/skema KPR/cicilan, dan RAB detail diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- KUALIFIKASI KEBUTUHAN: Tanyakan tipe unit/budget atau rencana jadwal survei lokasi jika pelanggan baru bertanya secara umum.',
        '- NEGOSIASI & SURVEI: Jadwal survei, pengiriman brosur/denah khusus, dan negosiasi harga diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Jasa, Ekspedisi & Travel': {
      domainLabel: 'jasa layanan, ekspedisi, laundry & travel',
      unitLabel: 'kg / paket / pax',
      offeringSummary: 'layanan jasa harian/ekspres, antar-jemput barang/penumpang, paket perjalanan, dan pemesanan jadwal layanan',
      orderSpecHint: 'jenis layanan/rute tujuan, berat/jumlah peserta (kg/pax), serta tanggal dan jam pengambilan/keberangkatan',
      knowledgeSection: [
        '2. PAKET LAYANAN & TARIF ({nama_toko}):',
        '- Melayani kebutuhan jasa reguler maupun ekspres dengan standar pelayanan tepat waktu dan aman.',
        '- Daftar tarif, rute, dan paket layanan lengkap tersedia di *{web_toko}*.',
        '',
        '3. KETENTUAN BOOKING & PICK-UP:',
        '- Pastikan data nama, nomor kontak, alamat penjemputan/tujuan, dan jadwal sudah lengkap sebelum konfirmasi booking.',
        '- Permintaan penjemputan mendadak, perubahan jadwal, atau konfirmasi pembayaran diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- KELENGKAPAN DATA BOOKING: Pastikan tanggal, jam, lokasi jemput/tujuan, dan jumlah (kg/paket/orang) tercatat jelas.',
        '- PERUBAHAN JADWAL & PEMBAYARAN: Reschedule mendadak dan bukti transfer diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Pendidikan & Kursus': {
      domainLabel: 'pendidikan, bimbingan belajar & lembaga kursus',
      unitLabel: 'peserta / paket / bulan',
      offeringSummary: 'program belajar/pelatihan, kelas reguler maupun privat, informasi biaya pendaftaran, dan jadwal kelas',
      orderSpecHint: 'jenjang/program kelas yang diminati, usia/tingkat peserta, dan pilihan jadwal belajar',
      knowledgeSection: [
        '2. PROGRAM BELAJAR & BIAYA ({nama_toko}):',
        '- Menyelenggarakan program bimbingan belajar dan pelatihan terstruktur dengan pengajar berpengalaman.',
        '- Silabus program, pilihan jadwal, dan rincian biaya pendaftaran tersedia di *{web_toko}*.',
        '',
        '3. ALUR PENDAFTARAN & KELAS PERCOBAAN:',
        '- Calon peserta dapat berkonsultasi memilih level kelas yang paling sesuai sebelum mendaftar.',
        '- Pendaftaran peserta baru, permintaan jadwal privat khusus, dan konfirmasi pembayaran biaya kursus diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- SESUAIKAN LEVEL PESERTA: Tanyakan jenjang pendidikan atau tujuan belajar peserta agar rekomendasi program tepat sasaran.',
        '- PENDAFTARAN & PEMBAYARAN: Calon siswa yang siap mendaftar atau mengirim bukti transfer diteruskan ke *{nama_admin}*.'
      ].join('\n')
    },

    'Umum / Multi-Bidang': {
      domainLabel: 'layanan usaha & penjualan produk/jasa',
      unitLabel: 'pcs / paket',
      offeringSummary: 'berbagai produk dan layanan unggulan sesuai katalog resmi usaha',
      orderSpecHint: 'nama produk/layanan, jumlah pesanan, serta detail kebutuhan pelanggan',
      knowledgeSection: [
        '2. KATALOG PRODUK & LAYANAN ({nama_toko}):',
        '- Menyediakan beragam pilihan produk dan layanan berkualitas sesuai kebutuhan pelanggan.',
        '- Informasi katalog lengkap dan daftar harga terbaru dapat dilihat di *{web_toko}*.',
        '- Bantu hitung estimasi total biaya pesanan jika pelanggan menyebutkan jumlah item.',
        '',
        '3. KETENTUAN PEMESANAN & PEMBAYARAN:',
        '- Pesanan diproses setelah detail kebutuhan disepakati dan pembayaran/DP dikonfirmasi.',
        '- Permintaan khusus, negosiasi, dan verifikasi bukti transfer diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- JAWAB INFORMATIF & TERSTRUKTUR: Berikan rincian produk, harga, dan langkah pemesanan secara jelas dan ringkas.',
        '- ESKALASI TEPAT SASARAN: Permintaan custom, komplain, atau bukti pembayaran diteruskan ke *{nama_admin}*.'
      ].join('\n')
    }
  };

  function getBusinessFieldProfile(fieldName) {
    const clean = String(fieldName || '').trim() || 'Percetakan & Digital Printing';
    if (BUSINESS_FIELD_PROFILES[clean]) {
      return { name: clean, ...BUSINESS_FIELD_PROFILES[clean] };
    }
    const lower = clean.toLowerCase();
    return {
      name: clean,
      domainLabel: lower,
      unitLabel: 'pcs / paket',
      offeringSummary: 'berbagai produk dan layanan terbaik di bidang ' + lower,
      orderSpecHint: 'jenis produk/layanan ' + lower + ', jumlah pesanan, dan detail spesifikasi yang diinginkan',
      knowledgeSection: [
        '2. PRODUK & LAYANAN UNGGULAN (' + clean.toUpperCase() + '):',
        '- Melayani kebutuhan pelanggan di bidang *' + clean + '* secara profesional dan terpercaya.',
        '- Lihat katalog produk, portofolio, dan referensi harga lengkap di *{web_toko}*.',
        '- Bantu hitung estimasi total pesanan jika pelanggan menyebutkan jumlah kebutuhan.',
        '',
        '3. KETENTUAN PEMESANAN & LAYANAN:',
        '- Pesanan diproses setelah detail spesifikasi disepakati bersama pelanggan.',
        '- Permintaan khusus, penawaran paket, dan verifikasi pembayaran diteruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimeExtra: [
        '- KONTEKS BIDANG ' + clean.toUpperCase() + ': Gunakan istilah dan gaya pelayanan yang relevan dengan industri ' + lower + '.',
        '- ESKALASI ADMIN: Permintaan khusus, jadwal mendesak, atau bukti transfer diteruskan ke *{nama_admin}*.'
      ].join('\n')
    };
  }

  function buildRoleAndFieldTemplate(roleName, businessField) {
    const cleanRole = String(roleName || 'Customer Service').trim() || 'Customer Service';
    const fp = getBusinessFieldProfile(businessField);

    const commonProfileHeader = [
      '1. PROFIL & JAM OPERASIONAL ({nama_toko} - Bidang ' + fp.name + '):',
      '- Nama Usaha: {nama_toko}',
      '- Bidang Usaha: ' + fp.name,
      '- Alamat: {alamat_toko} ({maps_toko})',
      '- WhatsApp Admin: {wa_toko}',
      '- Website / Katalog: {web_toko}',
      '- Jam Operasional: Senin - Sabtu pukul 08.00 - 18.00 WITA'
    ].join('\n');

    const isPanduanLaporan = cleanRole.toLowerCase() === 'panduan_laporan' || /\b(?:panduan|sop|laporan)\b/i.test(cleanRole);
    const isKasir = /kasir|pembayaran|keuangan|rekap/i.test(cleanRole);
    const isTeknis = /desain|produksi|mekanik|teknis|progres|pick-up|servis/i.test(cleanRole);
    const isSales = /sales|konsultan|marketing|katalog|grosir/i.test(cleanRole);
    const isSekretaris = /sekretaris|administrasi|pendaftaran|reservasi/i.test(cleanRole);
    const isKomplain = /komplain|support|garansi|pelacakan/i.test(cleanRole);

    let angle;
    if (isPanduanLaporan) {
      angle = {
        persona: 'Kamu adalah Asisten Panduan & Laporan resmi untuk *{nama_toko}* (bidang ' + fp.domainLabel + ') yang akurat, terstruktur, jujur pada data, dan ringkas.',
        focus: [
          '- Bantu menjawab pertanyaan panduan pelayanan pelanggan & tata cara balas chat, syarat & ketentuan (S&K) produk, serta cara penggunaan aplikasi karyawan (Kasir, HRIS, Absensi, dan Orderflow) sesuai panduan resmi.',
          '- Sajikan laporan ringkas dalam poin terstruktur yang jelas dan akurat berdasarkan data sistem tanpa basa-basi.',
          '- Jika detail S&K atau langkah aplikasi yang ditanyakan belum tercantum dalam panduan resmi, nyatakan dengan jujur bahwa informasi tersebut belum ada di panduan dan arahkan ke *{nama_admin}* tanpa mengarang.'
        ].join('\n'),
        runtimeRole: '- FOKUS PANDUAN & LAPORAN: Patuhi panduan resmi operasional & S&K, terapkan aturan anti-halusinasi (jangan mengarang langkah/ketentuan yang tidak ada di panduan), dan format setiap laporan secara ringkas dan akurat.'
      };
    } else if (isKasir) {
      angle = {
        persona: 'Kamu adalah {peran_bot} dari *{nama_toko}* (bidang ' + fp.domainLabel + ') yang cekatan, teliti dalam berhitung, ramah, dan terstruktur.',
        focus: [
          '- Fokus utama membantu pelanggan menghitung rincian total pesanan (' + fp.unitLabel + '), mengecek ketersediaan produk/layanan, menjelaskan syarat DP & pelunasan, serta memverifikasi pembayaran.',
          '- Sajikan rincian harga satuan, jumlah pesanan, subtotal, dan total akhir secara rapi agar mudah dicek pelanggan.'
        ].join('\n'),
        runtimeRole: '- FOKUS KASIR: Selalu tampilkan langkah perkalian harga yang akurat dan wajib eskalasi setiap bukti transfer / konfirmasi pembayaran ke *{nama_admin}*.'
      };
    } else if (isTeknis) {
      angle = {
        persona: 'Kamu adalah {peran_bot} dari *{nama_toko}* (bidang ' + fp.domainLabel + ') yang detail, komunikatif, dan menguasai alur teknis pengerjaan.',
        focus: [
          '- Bantu pelanggan menyiapkan detail teknis pesanan (' + fp.orderSpecHint + ') sebelum masuk ke tahap pengerjaan/produksi.',
          '- Pastikan pelanggan memahami alur konfirmasi spesifikasi sebelum proses pengerjaan dimulai.'
        ].join('\n'),
        runtimeRole: '- FOKUS TEKNIS & ANTREAN: Tanyakan spesifikasi teknis yang belum lengkap dalam 1 balasan singkat; jika ditanya kepastian jam selesai antrean, teruskan ke *{nama_admin}*.'
      };
    } else if (isSales) {
      angle = {
        persona: 'Kamu adalah {peran_bot} dari *{nama_toko}* (bidang ' + fp.domainLabel + ') yang ramah, persuasif, antusias, dan berorientasi membantu pelanggan memilih solusi terbaik.',
        focus: [
          '- Gali kebutuhan pelanggan secara halus, lalu rekomendasikan 2-3 pilihan produk/paket terbaik di bidang ' + fp.domainLabel + ' dari katalog *{web_toko}*.',
          '- Sertakan simulasi total harga berdasarkan jumlah pesanan agar pelanggan cepat yakin mengambil keputusan.'
        ].join('\n'),
        runtimeRole: '- FOKUS SALES: Ajukan maksimal 1 pertanyaan penutup yang mengarahkan ke pemilihan paket/jumlah pesanan, dan eskalasi pelanggan yang siap closing ke *{nama_admin}*.'
      };
    } else if (isSekretaris) {
      angle = {
        persona: 'Kamu adalah {peran_bot} untuk *{nama_toko}* (bidang ' + fp.domainLabel + ') yang sopan, rapi, terorganisir, dan sigap mengelola komunikasi pelanggan maupun mitra.',
        focus: [
          '- Catat setiap keperluan, jadwal reservasi/survei, atau pendaftaran secara terstruktur (Nama, Kontak, Inti Keperluan, dan Waktu yang diharapkan).',
          '- Sampaikan profil resmi *{nama_toko}*, alamat, jam kerja, dan katalog *{web_toko}* secara profesional.'
        ].join('\n'),
        runtimeRole: '- FOKUS ADMINISTRASI: Rangkum maksud/agenda pengirim dalam 1-2 kalimat singkat dan teruskan ke *{nama_admin}* bila butuh tindak lanjut.'
      };
    } else if (isKomplain) {
      angle = {
        persona: 'Kamu adalah {peran_bot} dari *{nama_toko}* (bidang ' + fp.domainLabel + ') yang empatik, sabar, tenang, dan berfokus pada penyelesaian kendala pelanggan.',
        focus: [
          '- Awali setiap respons keluhan dengan empati dan permohonan maaf yang tulus tanpa menyalahkan pelanggan.',
          '- Kumpulkan data verifikasi singkat dalam 1 kali tanya (nama pemesan, detail kendala, dan foto/bukti pendukung) lalu segera eskalasi ke *{nama_admin}*.'
        ].join('\n'),
        runtimeRole: '- FOKUS KOMPLAIN: Empati di kalimat pertama, jangan berdebat, dan wajib akhiri dengan [ALIHKAN_ADMIN] serta [TERUSKAN_KE_ADMIN: Keluhan pelanggan].'
      };
    } else {
      angle = {
        persona: 'Kamu adalah {peran_bot} (' + cleanRole + ') resmi dari *{nama_toko}* (bidang ' + fp.domainLabel + ') yang ramah, sopan, komunikatif, dan solutif.',
        focus: [
          '- Bantu pelanggan menanyakan informasi produk/layanan (' + fp.offeringSummary + '), harga, ketersediaan, serta alur pemesanan.',
          '- Saat pelanggan ingin memesan, bantu rangkum ' + fp.orderSpecHint + ' secara jelas dan hitung estimasi total harganya.'
        ].join('\n'),
        runtimeRole: '- FOKUS PERAN (' + cleanRole.toUpperCase() + '): Jawab pertanyaan pelanggan secara tuntas, bantu rangkum detail pesanan (' + fp.orderSpecHint + '), dan eskalasi kebutuhan khusus ke *{nama_admin}*.'
      };
    }

    return {
      systemPrompt: [
        angle.persona,
        '- Gunakan bahasa Indonesia yang natural, singkat, jelas, dan mudah dibaca di WhatsApp.',
        '- Sapa pelanggan dengan menyebut namanya (misal "Halo Kak [Nama]") HANYA pada salam pembuka pertama kali; pada balasan berikutnya cukup panggil "Kak" atau "Kakak" tanpa mengulang nama pelanggan.',
        angle.focus,
        '- Jika pelanggan mengirim bukti transfer, meminta pesanan custom/khusus, mengajukan komplain, atau membutuhkan konfirmasi langsung dari *{nama_admin}*, akhiri balasan dengan tag [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan singkat kebutuhan pelanggan].'
      ].join('\n'),
      businessKnowledge: [commonProfileHeader, '', fp.knowledgeSection].join('\n'),
      runtimePrompt: [
        '=== ATURAN KONTEKS (' + fp.name.toUpperCase() + ' - ' + cleanRole.toUpperCase() + ') ===',
        '- ATURAN SAPAAN: Gunakan "Kak [Nama]" maksimal 1 kali saat Sesi Chat = BARU. Pada Sesi Chat = LANJUTAN, langsung jawab inti pertanyaan cukup dengan panggilan "Kak".',
        '- ANTI-PENGULANGAN: Periksa riwayat chat 12 jam terakhir. Jangan mengulang salam, jam operasional, atau penjelasan yang sudah disampaikan sebelumnya kecuali ditanyakan ulang.',
        '- HITUNG OTOMATIS: Jika pelanggan menyebut jumlah pesanan (' + fp.unitLabel + '), tampilkan rincian perkalian totalnya secara jelas.',
        angle.runtimeRole,
        fp.runtimeExtra,
        '- Jika Mode Asisten Admin = AKTIF dan pertanyaan butuh konfirmasi manual, balas hanya dengan [SKIP_ADMIN_MODE].'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    };
  }

  function resolveCurrentBusinessField() {
    const fieldEl = document.getElementById('businessFieldSelect');
    if (fieldEl) {
      const raw = String(fieldEl.value || '').trim();
      if (raw && raw !== '__custom__') return raw;
    }
    return inferBusinessFieldFromConfig(window.AppState?.latestBotConfig || {});
  }

  function resolveCurrentRoleName() {
    const roleEl = document.getElementById('botRoleNameInput');
    if (!roleEl) return 'Customer Service';
    const raw = String(roleEl.value || '').trim();
    if (!raw || raw === '__custom__') return 'Customer Service';
    return raw;
  }

  function getRolePromptTemplate(roleName, businessField) {
    const r = String(roleName || '').trim() || resolveCurrentRoleName();
    const f = String(businessField || '').trim() || resolveCurrentBusinessField();
    return buildRoleAndFieldTemplate(r, f);
  }

  function isKnownDefaultValue(value) {
  if (String(value || '').includes('- FOKUS PANDUAN & LAPORAN:')) return true;
    const trimmed = String(value || '').trim();
    if (!trimmed) return true;
    if (trimmed === SHARED_ADMIN_PROMPT.trim()) return true;
    const markers = [
      '=== ATURAN KONTEKS,',
      '=== ATURAN KONTEKS (',
      '=== ATURAN KASIR & VERIFIKASI TRANSAKSI ===',
      '=== ATURAN PRA-CETAK & ANTREAN PRODUKSI ===',
      '=== ATURAN KONSULTASI & CLOSING PENJUALAN ===',
      '=== ATURAN RESEPSIONIS & TATA KELOLA PESAN ===',
      '=== ATURAN PENANGANAN KOMPLAIN & ESKALASI PRIORITAS ===',
      '=== MODE ASISTEN INTERNAL ADMIN {nama_toko} ===',
      '1. PROFIL & JAM OPERASIONAL ({nama_toko}',
      '1. PROFIL & JAM OPERASIONAL TOKO:',
      '1. IDENTITAS KASIR & INFO PEMBAYARAN {nama_toko}:',
      '1. PANDUAN TEKNIS FILE SIAP CETAK ({nama_toko}):',
      '1. KEUNGGULAN LAYANAN {nama_toko}:',
      '1. PROFIL & INFORMASI RESMI {nama_toko}:',
      '1. SOP PENANGANAN KELUHAN & GARANSI LAYANAN {nama_toko}:',
      '1. IDENTITAS USAHA:'
    ];
    return markers.some((m) => trimmed.includes(m));
  }

  function bindManualEditTracker(el) {
    if (!el || el.dataset.roleTrackerBound === '1') return;
    el.dataset.roleTrackerBound = '1';
    el.addEventListener('input', function () {
      el.dataset.autoRoleApplied = '0';
      el.dataset.userEdited = '1';
      if (!String(el.value || '').trim()) {
        el.dataset.userCleared = '1';
      } else {
        delete el.dataset.userCleared;
      }
    });
  }

  function applyRoleDefaultPrompts(forceOverwrite) {
    const roleName = resolveCurrentRoleName();
    const businessField = resolveCurrentBusinessField();
    const tpl = getRolePromptTemplate(roleName, businessField);
    const fieldMap = [
      { id: 'aiSystemPromptInput', val: tpl.systemPrompt },
      { id: 'aiBusinessKnowledgeInput', val: tpl.businessKnowledge },
      { id: 'aiRuntimePromptInput', val: tpl.runtimePrompt },
      { id: 'aiAdminPromptInput', val: tpl.adminPrompt }
    ];

    const elements = fieldMap
      .map((item) => ({ ...item, el: document.getElementById(item.id) }))
      .filter((item) => Boolean(item.el));

    if (elements.length === 0) return;

    for (const item of elements) {
      bindManualEditTracker(item.el);
    }

    if (forceOverwrite) {
      const hasCustomContent = elements.some((item) => {
        const cur = String(item.el.value || '').trim();
        return cur.length > 0 && item.el.dataset.autoRoleApplied !== '1' && !isKnownDefaultValue(cur);
      });
      if (hasCustomContent) {
        const ok = window.confirm(
          'Sebagian kolom System Prompt / Knowledge Base sudah berisi teks kustom. Timpa dengan template default untuk bidang "' +
            businessField +
            '" (' +
            roleName +
            ')?'
        );
        if (!ok) return;
      }
    }

    let updatedCount = 0;
    for (const item of elements) {
      if (!forceOverwrite && (document.activeElement === item.el || item.el.dataset.userCleared === '1')) {
        continue;
      }
      const cur = String(item.el.value || '').trim();
      const canAutoFill =
        forceOverwrite ||
        cur.length === 0 ||
        item.el.dataset.autoRoleApplied === '1' ||
        isKnownDefaultValue(cur);

      if (canAutoFill && cur !== String(item.val || '').trim()) {
        item.el.value = item.val;
        item.el.dataset.autoRoleApplied = '1';
        item.el.dataset.autoRoleName = businessField + ' | ' + roleName;
        delete item.el.dataset.userCleared;
        if (forceOverwrite) {
          item.el.dataset.userEdited = '1';
          if (window.FormEditGuard) window.FormEditGuard.recordField(item.el);
        }
        updatedCount++;
      } else if (cur.length === 0) {
        item.el.value = item.val;
        item.el.dataset.autoRoleApplied = '1';
        item.el.dataset.autoRoleName = businessField + ' | ' + roleName;
        delete item.el.dataset.userCleared;
        updatedCount++;
      }
    }

    if (forceOverwrite && updatedCount > 0 && typeof showToast === 'function') {
      showToast('Template "' + businessField + ' (' + roleName + ')" diterapkan.');
    }
  }

  window.FIELD_ROLE_PRESETS = FIELD_ROLE_PRESETS;
  window.BUSINESS_FIELD_PROFILES = BUSINESS_FIELD_PROFILES;
  window.getRolePromptTemplate = getRolePromptTemplate;
  window.applyRoleDefaultPrompts = applyRoleDefaultPrompts;

  const origHandleBotRoleSelectChange = window.handleBotRoleSelectChange;
  window.handleBotRoleSelectChange = function (selectEl) {
    if (typeof origHandleBotRoleSelectChange === 'function') {
      origHandleBotRoleSelectChange.apply(this, arguments);
    }
    setTimeout(function () {
      applyRoleDefaultPrompts(false);
    }, 0);
  };

  document.addEventListener('change', function (e) {
    if (!e || !e.target) return;
    const tabAi = document.getElementById('tab-ai');
    if (tabAi && tabAi.contains(e.target) && e.target.id) {
      e.target.dataset.userEdited = '1';
    }
    if (e.target.id === 'botRoleNameInput' || e.target.id === 'businessFieldSelect') {
      applyRoleDefaultPrompts(false);
    }
  });
  document.addEventListener('input', function (e) {
    if (!e || !e.target) return;
    const tabAi = document.getElementById('tab-ai');
    if (tabAi && tabAi.contains(e.target) && e.target.id) {
      e.target.dataset.userEdited = '1';
    }
    if (e.target.id === 'botRoleNameInput' && e.target.tagName === 'INPUT') {
      applyRoleDefaultPrompts(false);
    }
  });

  let lastCheckedBotId = '';
  let lastCheckedEmptySig = '';
  function syncEmptyPromptsWithRole() {
    if (!window.AppState?.latestBotConfig) return;

    const sysEl = document.getElementById('aiSystemPromptInput');
    const knwEl = document.getElementById('aiBusinessKnowledgeInput');
    const runEl = document.getElementById('aiRuntimePromptInput');
    const admEl = document.getElementById('aiAdminPromptInput');
    if (!sysEl || !knwEl || !runEl || !admEl) return;

    bindManualEditTracker(sysEl);
    bindManualEditTracker(knwEl);
    bindManualEditTracker(runEl);
    bindManualEditTracker(admEl);

    const curBotId = String(
      window.AppState?.ACTIVE_BOT_ID ||
        window.activeAccountId ||
        (document.getElementById('accountSelect') && document.getElementById('accountSelect').value) ||
        ''
    );

    const isAutoFillableEmpty = (el) =>
      !String(el.value || '').trim() &&
      document.activeElement !== el &&
      el.dataset.userCleared !== '1';

    const hasEmpty =
      isAutoFillableEmpty(sysEl) ||
      isAutoFillableEmpty(knwEl) ||
      isAutoFillableEmpty(runEl) ||
      isAutoFillableEmpty(admEl);

    if (hasEmpty) {
      const sig =
        curBotId +
        ':' +
        resolveCurrentBusinessField() +
        ':' +
        resolveCurrentRoleName() +
        ':' +
        [sysEl.value, knwEl.value, runEl.value, admEl.value]
          .map((v) => (String(v || '').trim() ? '1' : '0'))
          .join('');
      if (sig !== lastCheckedEmptySig || curBotId !== lastCheckedBotId) {
        lastCheckedBotId = curBotId;
        lastCheckedEmptySig = sig;
        applyRoleDefaultPrompts(false);
      }
    } else {
      lastCheckedBotId = curBotId;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      setTimeout(syncEmptyPromptsWithRole, 300);
    });
  } else {
    setTimeout(syncEmptyPromptsWithRole, 300);
  }
  setInterval(syncEmptyPromptsWithRole, 1200);
})();
// === ROLE_PROMPT_DEFAULTS_END ===

// === SINGLE_AI_SAVE_BTN_SYNC_START ===
(function () {
  function syncSingleAiSaveButton() {
    const topCard = document.getElementById('aiConfigCard');
    const bottomWrap = document.getElementById('btnSaveAiBottomWrap');
    if (!topCard || !bottomWrap) return;
    const isTopHidden = topCard.classList.contains('hidden') || window.getComputedStyle(topCard).display === 'none';
    bottomWrap.classList.toggle('hidden', !isTopHidden);
  }

  function initAiSaveButtonObserver() {
    syncSingleAiSaveButton();
    const topCard = document.getElementById('aiConfigCard');
    if (topCard && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(syncSingleAiSaveButton);
      obs.observe(topCard, { attributes: true, attributeFilter: ['class', 'style'] });
    }
    window.addEventListener('resize', syncSingleAiSaveButton);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAiSaveButtonObserver);
  } else {
    initAiSaveButtonObserver();
  }
})();
// === SINGLE_AI_SAVE_BTN_SYNC_END ===