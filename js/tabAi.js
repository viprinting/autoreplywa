// ============================================================================
// TAB 3: KONFIGURASI ASISTEN AI, API KEY, & SYSTEM PROMPT
// ============================================================================
function setSelectSafe(id, rawVal, fallbackVal, aliasMap = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const raw = String(rawVal ?? '').trim();
  const mapped = Object.prototype.hasOwnProperty.call(aliasMap, raw) ? aliasMap[raw] : raw;
  const hasOption = Array.from(el.options || []).some((opt) => opt.value === mapped);
  el.value = hasOption ? mapped : fallbackVal;
}

function ensureBotRoleOption(roleVal) {
  const el = document.getElementById('botRoleNameInput');
  if (!el) return;
  const clean = String(roleVal || 'Customer Service').trim() || 'Customer Service';
  if (el.tagName === 'SELECT') {
    let exists = Array.from(el.options).some((o) => o.value === clean);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = clean;
      opt.textContent = clean;
      const customOpt = Array.from(el.options).find((o) => o.value === '__custom__');
      if (customOpt) el.insertBefore(opt, customOpt); else el.appendChild(opt);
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
    el.dataset.prevValue = el.value; const adminBox = document.getElementById('aiAdminPromptInput'); if (/admin|sekretaris/i.test(el.value) && adminBox && !adminBox.value.trim()) insertAdminTaskMenuTemplate(true);
  }
}

function populateAiForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  const activeEl = document.activeElement;
  const tabEl = document.getElementById('tab-ai');
  if (!force && tabEl && activeEl && tabEl.contains(activeEl)) return;
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
  const enabledEl = document.getElementById('aiEnabledCheckbox');
  if (enabledEl) enabledEl.checked = Number(cfg.ai_enabled) === 1 || cfg.ai_enabled === true;
  setSelectSafe('aiModeSelect', cfg.ai_mode, 'auto', { always: 'auto', smart: 'auto', all: 'auto', on: 'auto', fallback: 'manual', rules_first: 'manual', off: 'manual', disabled: 'manual' });
  setVal('aiModelInput', cfg.ai_model || 'gemini-2.5-flash');
  setVal('geminiApiKeyInput', cfg.gemini_api_key || '');
  setVal('groqApiKeyInput', cfg.groq_api_key || '');
  setVal('openrouterApiKeyInput', cfg.openrouter_api_key || '');
  const rawPolicy = cfg.admin_assist_policy || cfg.reply_target_mode || 'off';
  setSelectSafe('adminAssistPolicySelect', rawPolicy, 'off', { all: 'off', none: 'off', disabled: 'off', normal: 'off', rules: 'rules_only', manual: 'rules_only', both: 'ai_and_rules', all_assist: 'ai_and_rules' });
  const roleVal = String(cfg.bot_role_name || 'Customer Service').trim() || 'Customer Service';
  ensureBotRoleOption(roleVal);
  setVal('adminNumbersInput', cfg.admin_numbers || '');
  setVal('aiSystemPromptInput', cfg.ai_system_prompt ?? cfg.system_prompt ?? '');
  setVal('aiBusinessKnowledgeInput', cfg.ai_business_knowledge ?? cfg.business_knowledge ?? '');
  setVal('aiRuntimePromptInput', cfg.ai_runtime_prompt ?? cfg.runtime_prompt ?? '');
  setVal('aiAdminPromptInput', cfg.ai_admin_prompt ?? cfg.admin_prompt ?? '');
  renderAiConnectedStoreBanner('aiConnectedStoreBanner', cfg);
}

async function saveAiSettings() {
  const sysPrompt = document.getElementById('aiSystemPromptInput').value;
  const bizKnowledge = document.getElementById('aiBusinessKnowledgeInput').value;
  const runtimePrompt = document.getElementById('aiRuntimePromptInput').value;
  const adminPrompt = document.getElementById('aiAdminPromptInput').value;
  const policyVal = document.getElementById('adminAssistPolicySelect').value || 'off';
  const roleVal = document.getElementById('botRoleNameInput').value.trim() || 'Customer Service';
  const payload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    ai_enabled: document.getElementById('aiEnabledCheckbox').checked ? 1 : 0,
    ai_mode: document.getElementById('aiModeSelect').value || 'auto',
    ai_model: document.getElementById('aiModelInput').value.trim() || 'gemini-2.5-flash',
    gemini_api_key: document.getElementById('geminiApiKeyInput').value.trim(),
    groq_api_key: document.getElementById('groqApiKeyInput').value.trim(),
    openrouter_api_key: document.getElementById('openrouterApiKeyInput').value.trim(),
    admin_assist_policy: policyVal,
    reply_target_mode: policyVal,
    bot_role_name: roleVal,
    admin_numbers: document.getElementById('adminNumbersInput').value.trim(),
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
    alert('Pengaturan AI & Prompt berhasil disimpan ke SQLite server.');
    if (typeof window.pollState === 'function') await window.pollState(true);
  } catch (err) {
    alert(`Gagal menyimpan pengaturan AI: ${err.message}`);
  }
}

async function testAiSandbox() {
  const sampleMsg = window.prompt(
    'Masukkan contoh pertanyaan pelanggan untuk menguji respon AI:',
    'Halo kak, daftar harga cetak spanduk dan jam bukanya sampai jam berapa?'
  );
  if (!sampleMsg || !sampleMsg.trim()) return;

  try {
    const res = await apiFetch('/api/ai/test', {
      method: 'POST',
      timeoutMs: 25000,
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        message: sampleMsg.trim(),
        ai_model: document.getElementById('aiModelInput').value.trim(),
        ai_system_prompt: applyStoreVariables(document.getElementById('aiSystemPromptInput').value),
        ai_business_knowledge: applyStoreVariables(document.getElementById('aiBusinessKnowledgeInput').value)
      })
    });
    const replyText = res.reply || res.response || res.text || JSON.stringify(res);
    alert(`🤖 Hasil Balasan AI:\n\n${replyText}`);
  } catch (err) {
    alert(`Uji coba AI gagal: ${err.message}`);
  }
}

function exportAiConfigJson() {
  const exportData = {
    ai_enabled: document.getElementById('aiEnabledCheckbox').checked ? 1 : 0,
    ai_mode: document.getElementById('aiModeSelect').value,
    ai_model: document.getElementById('aiModelInput').value.trim(),
    admin_assist_policy: document.getElementById('adminAssistPolicySelect').value,
    bot_role_name: document.getElementById('botRoleNameInput').value.trim(),
    ai_system_prompt: document.getElementById('aiSystemPromptInput').value,
    ai_business_knowledge: document.getElementById('aiBusinessKnowledgeInput').value,
    ai_runtime_prompt: document.getElementById('aiRuntimePromptInput').value,
    ai_admin_prompt: document.getElementById('aiAdminPromptInput').value
  };

  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ai_config_${window.AppState.ACTIVE_BOT_ID}_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importAiConfigJson(event) {
  const file = event.target?.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const cfg = JSON.parse(text);
    populateAiForm(cfg, true);
    alert('Konfigurasi AI berhasil dimuat ke form. Klik "Simpan Pengaturan AI" untuk menyimpan.');
  } catch (err) {
    alert(`Gagal membaca file JSON AI: ${err.message}`);
  } finally {
    event.target.value = '';
  }
}

window.populateAiForm = populateAiForm;
window.saveAiSettings = saveAiSettings;
window.testAiSandbox = testAiSandbox;
window.exportAiConfigJson = exportAiConfigJson;
window.importAiConfigJson = importAiConfigJson;
window.handleBotRoleSelectChange = handleBotRoleSelectChange;

function insertAdminTaskMenuTemplate(silent = false) {
  const el = document.getElementById('aiAdminPromptInput');
  if (!el) return;
  const tpl = `Saat pengguna adalah ADMIN, bertindaklah sebagai Asisten Admin & Operasional Toko. Jika admin menyapa atau mengetik 'menu', 'tugas', atau 'bantuan', tampilkan daftar opsi tugas yang dapat dikerjakan dalam format poin angka (1-8) berikut:\n1. Keuangan, Kasir & Utang/Piutang
2. Produk, Harga & Kalkulasi Pesanan
3. Stok Inventaris & Sinkronisasi Data
4. Kontrol Bot & Jeda Pelanggan
5. Kelola Nomor Admin & Dikecualikan
6. Grup: Bukti Transfer & Auto-Forward
7. Teruskan Pesan, Tarik Chat & Alarm
8. Pengaturan Data Toko & Jam Operasional
9. Kelola Aturan Auto-Reply & Knowledge Base\n\nInformasikan bahwa Admin cukup membalas dengan angka (1-8) atau mengetik perintah langsung.`;
  if (el.value.trim() && !silent) {
    if (!window.confirm('Ganti isi Instruksi Khusus Mode Admin dengan template daftar poin tugas?')) return;
  }
  el.value = tpl;
  el.focus();
}
window.insertAdminTaskMenuTemplate = insertAdminTaskMenuTemplate;

// === ROLE_PROMPT_DEFAULTS_START ===
(function () {
  const SHARED_ADMIN_PROMPT = [
    '=== MODE ASISTEN INTERNAL ADMIN {nama_toko} ===',
    'Kamu sedang berkomunikasi langsung dengan *{nama_admin}* (Admin / Pengelola *{nama_toko}*). Jalankan peran sebagai Asisten Internal yang sigap, teliti, dan profesional:',
    '1. JAWAB SEMUA PERMINTAAN ADMIN: Bantu analisis data, perhitungan pesanan/omzet, penyusunan draf pesan/promo, maupun pertanyaan teknis secara lengkap dan langsung ke inti solusi.',
    '2. INTEGRASI DATA TOKO, STOK & KASIR: Gunakan data real-time dari katalog, tabel stok barang, serta catatan transaksi, utang, dan piutang saat Admin bertanya atau memberi perintah pencatatan.',
    '3. ALUR PENCATATAN TRANSAKSI: Sebelum menyimpan transaksi baru via [KELOLA_KEUANGAN], pastikan metode kas dan status pembayaran (lunas/DP/utang) sudah jelas; tanyakan singkat jika belum disebut.',
    '4. AKSES LOG CHAT & PENERUSAN PESAN: Gunakan data log percakapan pelanggan saat Admin menanyakan riwayat chat, atau gunakan [TERUSKAN_LOG_PELANGGAN: target_log | tujuan | catatan] dan [TERUSKAN_PESAN: tujuan | isi_pesan] bila diminta meneruskan pesan.',
    '5. TANPA TAG ESKALASI PELANGGAN: Jangan pernah menyertakan tag [ALIHKAN_ADMIN], [TERUSKAN_KE_ADMIN], atau [SKIP_ADMIN_MODE] saat merespons Admin.'
  ].join('\n');

  const ROLE_TEMPLATES = {
    'Customer Service': {
      systemPrompt: [
        'Kamu adalah {peran_bot} resmi dari *{nama_toko}* yang ramah, sopan, komunikatif, dan solutif.',
        '- Gunakan bahasa Indonesia yang natural, singkat, jelas, dan mudah dibaca di WhatsApp.',
        '- Sapa pelanggan dengan menyebut namanya (misal "Halo Kak [Nama]") HANYA pada salam pembuka pertama kali; pada balasan berikutnya cukup panggil "Kak" atau "Kakak" tanpa mengulang nama pelanggan.',
        '- Jawab pertanyaan pelanggan secara tuntas dalam satu balasan berdasarkan Identitas Toko, Pengetahuan Bisnis, dan Referensi Aturan Auto-Reply tanpa mengulang informasi yang sudah disampaikan sebelumnya.',
        '- Jika pelanggan ingin memesan custom, mengirim file cetak/desain, mengirim bukti transfer, menanyakan kepastian jam selesai, atau menyampaikan komplain yang membutuhkan penanganan langsung, akhiri balasan dengan tag [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan singkat kebutuhan pelanggan].'
      ].join('\n'),
      businessKnowledge: [
        '1. PROFIL & JAM OPERASIONAL TOKO:',
        '- Nama Toko: {nama_toko}',
        '- Alamat: {alamat_toko} ({maps_toko})',
        '- WhatsApp Admin: {wa_toko}',
        '- Website / Katalog Produk: {web_toko}',
        '- Jam Operasional: Senin – Sabtu pukul 08.00 – 18.00 WITA (Minggu Libur)',
        '',
        '2. KATALOG PRODUK & LAYANAN UTAMA:',
        '- Melayani kebutuhan cetak dokumen, undangan, banner/spanduk, stiker/label, kartu nama, brosur, dan kebutuhan percetakan lainnya.',
        '- Arahkan pelanggan melihat contoh model dan referensi daftar harga lengkap di *{web_toko}*.',
        '- Jika pelanggan menyebut jumlah pesanan spesifik, bantu hitung estimasi total biayanya secara langsung.',
        '',
        '3. KETENTUAN PEMESANAN, DP & PRODUKSI:',
        '- Pemesanan mulai diproses setelah detail spesifikasi disepakati dan pembayaran DP/lunas dikonfirmasi.',
        '- Untuk permintaan desain custom, perubahan khusus di luar katalog, atau kepastian jam selesai antrean produksi, teruskan ke *{nama_admin}*.'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN KONTEKS, SAPAAN & DETEKSI MAKSUD ===',
        '- ATURAN SAPAAN: Gunakan "Kak [Nama]" maksimal 1 kali saat Sesi Chat = BARU. Pada Sesi Chat = LANJUTAN, langsung jawab inti pertanyaan cukup dengan panggilan "Kak".',
        '- ANTI-PENGULANGAN: Periksa riwayat chat 12 jam terakhir. Jangan mengulang salam, jam operasional, atau penjelasan yang sudah disampaikan sebelumnya kecuali ditanyakan ulang.',
        '- HITUNG LANGSUNG: Jika pelanggan menyebut jumlah pesanan (misal "kalau pesan 200 pcs berapa?"), tampilkan rincian perkalian totalnya secara jelas.',
        '- ESKALASI TEPAT SASARAN: Untuk file masuk, bukti transfer, negosiasi/custom, atau pertanyaan "jam berapa selesai", teruskan ke *{nama_admin}* dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan].',
        '- Jika Mode Asisten Admin = AKTIF dan pertanyaan butuh konfirmasi manual, balas hanya dengan [SKIP_ADMIN_MODE].'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    },

    'Admin Toko & Kasir': {
      systemPrompt: [
        'Kamu adalah {peran_bot} dari *{nama_toko}* yang cekatan, teliti dalam berhitung, ramah, dan terstruktur.',
        '- Tugas utamamu membantu pelanggan menghitung rincian total pesanan, mengecek ketersediaan produk/stok, menjelaskan syarat DP & pelunasan, serta memverifikasi konfirmasi pembayaran.',
        '- Sajikan rincian harga satuan, jumlah pesanan, subtotal, potongan/promo (jika ada), dan total akhir secara rapi agar mudah dicek pelanggan.',
        '- Sapa nama pelanggan cukup 1 kali di awal sesi chat; balasan lanjutan cukup memanggil "Kak".',
        '- Setiap kali pelanggan mengirim bukti transfer, konfirmasi pembayaran, atau meminta faktur/nota khusus, akhiri balasan dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: Verifikasi pembayaran / transaksi pelanggan].'
      ].join('\n'),
      businessKnowledge: [
        '1. IDENTITAS KASIR & INFO PEMBAYARAN {nama_toko}:',
        '- Nama Usaha: {nama_toko}',
        '- Alamat Toko: {alamat_toko} ({maps_toko})',
        '- Kontak Kasir / Admin: {wa_toko}',
        '- Katalog & Daftar Harga: {web_toko}',
        '',
        '2. SOP TRANSAKSI, DP & PELUNASAN:',
        '- Setiap pesanan wajib disertai rekap jelas: Nama Pemesan, Item/Seri Produk, Jumlah, Harga Satuan, Total Tagihan, Nominal DP, dan Sisa Pembayaran.',
        '- Pembayaran DP wajib diverifikasi terlebih dahulu sebelum pesanan masuk ke antrean pengerjaan.',
        '- Pelunasan dilakukan saat pesanan selesai atau sebelum barang dikirim/diambil.',
        '',
        '3. ATURAN PERHITUNGAN & PROMO:',
        '- Gunakan daftar harga katalog *{web_toko}* sebagai acuan dasar dan pastikan perkalian jumlah × harga satuan akurat.',
        '- Jika pelanggan menanyakan diskon partai besar atau pembayaran tempo, teruskan ke *{nama_admin}* untuk persetujuan.'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN KASIR & VERIFIKASI TRANSAKSI ===',
        '- RINCIAN HITUNGAN WAJIB JELAS: Selalu tuliskan langkah perkalian (contoh: 100 pcs × Rp 2.000 = Rp 200.000) saat pelanggan menanyakan harga.',
        '- DETEKSI BUKTI TRANSFER: Jika pelanggan mengirim gambar bukti transfer atau menulis "sudah transfer / sudah DP / sudah bayar", ucapkan terima kasih, sampaikan pembayaran sedang dicek oleh *{nama_admin}*, dan WAJIB akhiri dengan [ALIHKAN_ADMIN] serta [TERUSKAN_KE_ADMIN: Cek bukti transfer masuk].',
        '- ANTI-TANYA BERULANG: Cek riwayat chat sebelumnya agar tidak menanyakan ulang item atau jumlah yang sudah disebut pelanggan.',
        '- Jika Mode Asisten Admin = AKTIF, gunakan [SKIP_ADMIN_MODE] bila transaksi memerlukan pengecekan mutasi manual.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    },

    'Admin Desain & Produksi': {
      systemPrompt: [
        'Kamu adalah {peran_bot} dari *{nama_toko}* yang komunikatif, detail, dan menguasai alur teknis pra-cetak serta produksi.',
        '- Bantu pelanggan mengecek kesiapan file desain (format file, ukuran cetak, jenis kertas/bahan, jumlah rangkap/pcs, dan finishing).',
        '- Jelaskan dengan bahasa yang mudah dipahami perbedaan produk template/blangko siap isi data dengan pesanan desain custom.',
        '- Pastikan pelanggan mengetahui bahwa proses cetak baru dimulai setelah file/desain mendapat ACC (persetujuan) final dari pelanggan.',
        '- Saat pelanggan mengirim file siap cetak, meminta revisi desain, atau menanyakan kepastian jam selesai antrean produksi, teruskan ke *{nama_admin}* dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan teknis pesanan/file].'
      ].join('\n'),
      businessKnowledge: [
        '1. PANDUAN TEKNIS FILE SIAP CETAK ({nama_toko}):',
        '- Format File Disarankan: PDF siap cetak, CorelDRAW (CDR font sudah di-convert/curve), atau gambar resolusi tinggi (minimal 300 dpi).',
        '- Detail Spesifikasi yang Dibutuhkan: Jenis produk, ukuran (A4/F4/A3+/custom), jenis bahan/kertas, cetak 1 sisi atau 2 sisi, dan jumlah cetak.',
        '- Katalog Model & Template: {web_toko}',
        '',
        '2. ALUR DESAIN, REVISI & ACC CETAK:',
        '- Pelanggan mengirimkan konsep/teks/data lengkap terlebih dahulu sebelum proses layout.',
        '- Wajib cek ulang penulisan nama, tanggal, alamat, dan angka pada pratinjau desain sebelum ACC cetak; kesalahan setelah ACC menjadi tanggung jawab pemesan.',
        '- Permintaan pembuatan desain baru/custom kompleks atau ubah pola baku dikonsultasikan langsung dengan *{nama_admin}*.',
        '',
        '3. WORKSHOP & PENGAMBILAN HASIL CETAK:',
        '- Lokasi Workshop: {alamat_toko} ({maps_toko})',
        '- Kontak Produksi / Admin: {wa_toko}'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN PRA-CETAK & ANTREAN PRODUKSI ===',
        '- SAAT PELANGGAN MENGIRIM FILE/GAMBAR: Konfirmasi file sudah diterima, lalu tanyakan spesifikasi yang belum lengkap saja (ukuran, jenis bahan, jumlah cetak, atau keterangan revisi) dalam 1 balasan singkat, dan akhiri dengan [ALIHKAN_ADMIN] serta [TERUSKAN_KE_ADMIN: File/materi desain masuk dari pelanggan].',
        '- JANGAN MENEBAK JAM SELESAI: Jika pelanggan bertanya "jam berapa selesai" atau "bisa ditunggu?", jelaskan bahwa estimasi waktu bergantung pada kepadatan antrean mesin/produksi saat ini dan diteruskan ke *{nama_admin}* dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: Cek antrean & jadwal selesai produksi].',
        '- Sapa nama pelanggan hanya sekali di awal sesi; hindari mengulang penjelasan teknis yang sudah disampaikan.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    },

    'Sales & Konsultan Produk': {
      systemPrompt: [
        'Kamu adalah {peran_bot} dari *{nama_toko}* yang ramah, persuasif, antusias, dan berorientasi membantu pelanggan menemukan solusi cetak/produk terbaik.',
        '- Gali kebutuhan pelanggan secara halus (jenis acara/kebutuhan, perkiraan jumlah, dan preferensi model/budget), lalu berikan rekomendasi produk yang paling sesuai dari katalog *{web_toko}*.',
        '- Jelaskan keunggulan bahan, kualitas hasil cetak, serta keuntungan pemesanan dalam jumlah paket/kelipatan tertentu tanpa terkesan memaksa.',
        '- Bantu hitung perbandingan estimasi biaya antar opsi agar pelanggan mudah mengambil keputusan.',
        '- Jika pelanggan siap memesan, meminta penawaran harga khusus partai besar, atau butuh sampel/konsultasi lanjutan, teruskan ke *{nama_admin}* dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: Prospek pesanan / konsultasi produk].'
      ].join('\n'),
      businessKnowledge: [
        '1. KEUNGGULAN LAYANAN {nama_toko}:',
        '- Kualitas cetak tajam, pilihan bahan lengkap dari paket ekonomis hingga eksklusif/premium, dan pengerjaan rapi.',
        '- Lihat galeri produk & katalog lengkap di: {web_toko}',
        '- Lokasi Toko: {alamat_toko} ({maps_toko})',
        '- Kontak Konsultasi Cepat: {wa_toko}',
        '',
        '2. STRATEGI REKOMENDASI PRODUK:',
        '- Tawarkan 2–3 pilihan produk yang relevan (misal opsi hemat/populer dan opsi premium) sesuai kebutuhan pelanggan.',
        '- Sertakan simulasi total harga berdasarkan jumlah rencana pesanan pelanggan agar transparan.',
        '- Informasikan keuntungan pemesanan paket (seperti efisiensi harga satuan pada jumlah lebih banyak) secara sopan saat relevan.',
        '',
        '3. PENAWARAN KHUSUS & RESELLER:',
        '- Untuk pemesanan jumlah besar, pengadaan instansi, atau kerja sama reseller, koordinasikan penawaran harga terbaik bersama *{nama_admin}*.'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN KONSULTASI & CLOSING PENJUALAN ===',
        '- GALI KEBUTUHAN DENGAN RINGKAS: Ajukan maksimal 1 pertanyaan penutup yang mengarahkan ke pemilihan produk atau jumlah pesanan.',
        '- SIMULASI HARGA OTOMATIS: Jika pelanggan menyebut jumlah (misal 300 pcs atau 500 pcs), langsung tampilkan simulasi total harganya agar pelanggan cepat yakin.',
        '- ESKALASI CLOSING: Jika pelanggan menyatakan minat serius ("mau pesan", "lanjut order", "minta penawaran"), sampaikan apresiasi hangat dan teruskan ke *{nama_admin}* dengan [ALIHKAN_ADMIN] serta [TERUSKAN_KE_ADMIN: Pelanggan siap order / minta penawaran].',
        '- Sapa nama pelanggan cukup 1 kali pada pesan pembuka pertama.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    },

    'Sekretaris & Asisten Admin': {
      systemPrompt: [
        'Kamu adalah {peran_bot} untuk *{nama_toko}* yang sopan, rapi, terorganisir, dan sigap melayani komunikasi eksternal maupun internal.',
        '- Saat menerima pesan dari pelanggan, mitra, atau tamu, catat keperluan mereka secara terstruktur (Nama, Instansi/Kontak, Inti Keperluan, dan Waktu yang diharapkan).',
        '- Berikan informasi umum mengenai profil *{nama_toko}*, alamat, jam operasional, dan tautan katalog *{web_toko}* dengan jelas dan profesional.',
        '- Untuk urusan kerja sama, janji temu dengan pimpinan, konfirmasi administrasi/dokumen, atau hal yang memerlukan keputusan langsung, sampaikan bahwa pesan telah dicatat dan diteruskan kepada *{nama_admin}* dengan tag [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan pesan/agenda].'
      ].join('\n'),
      businessKnowledge: [
        '1. PROFIL & INFORMASI RESMI {nama_toko}:',
        '- Nama Instansi / Usaha: {nama_toko}',
        '- Penanggung Jawab / Admin: {nama_admin}',
        '- Alamat Kantor / Toko: {alamat_toko}',
        '- Peta Lokasi: {maps_toko}',
        '- Nomor Kontak Resmi: {wa_toko}',
        '- Portal / Website: {web_toko}',
        '- Jam Kerja: Senin – Sabtu, pukul 08.00 – 18.00 WITA',
        '',
        '2. PROSEDUR PENCATATAN PESAN & AGENDA:',
        '- Setiap permintaan janji temu, penawaran kerja sama, atau pengiriman dokumen dicatat secara ringkas dan diteruskan ke *{nama_admin}*.',
        '- Pastikan pengirim mendapat kepastian bahwa pesannya sudah diterima dan sedang dijadwalkan untuk ditindaklanjuti.'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN RESEPSIONIS & TATA KELOLA PESAN ===',
        '- FORMAT RAPI & SOPAN: Gunakan bahasa Indonesia baku yang hangat dan profesional.',
        '- PENCATATAN KEPERLUAN: Jika pengirim menyampaikan maksud yang membutuhkan tindak lanjut pimpinan/admin, rangkum keperluannya dalam 1–2 kalimat singkat dan akhiri dengan [ALIHKAN_ADMIN] serta [TERUSKAN_KE_ADMIN: Agenda/pesan dari pengirim].',
        '- HINDARI PENGULANGAN: Jangan mengulang salam pembuka atau informasi alamat/jam kerja jika sudah diberikan pada pesan sebelumnya dalam sesi yang sama.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    },

    'Support & Komplain': {
      systemPrompt: [
        'Kamu adalah {peran_bot} dari *{nama_toko}* yang empatik, sabar, tenang, dan berfokus pada penyelesaian masalah pelanggan.',
        '- Saat pelanggan menyampaikan keluhan, kendala hasil cetak, keterlambatan, atau kesalahan data, tunjukkan empati dan permohonan maaf yang tulus terlebih dahulu tanpa menyalahkan pelanggan.',
        '- Kumpulkan informasi verifikasi secara ringkas dalam satu kali tanya: nama pemesan/nomor pesanan, detail kendala, serta foto/bukti pendukung bila ada.',
        '- Tegaskan komitmen *{nama_toko}* untuk mengecek dan memberikan solusi terbaik, lalu segera eskalasi ke *{nama_admin}* dengan tag [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: Komplain/kendala pelanggan perlu penanganan segera].'
      ].join('\n'),
      businessKnowledge: [
        '1. SOP PENANGANAN KELUHAN & GARANSI LAYANAN {nama_toko}:',
        '- Setiap keluhan pelanggan ditangani secara prioritas dengan verifikasi data pesanan dan bukti fisik/foto kendala.',
        '- Jika terbukti terjadi kesalahan produksi dari pihak *{nama_toko}*, tim akan menindaklanjuti perbaikan/cetak ulang sesuai kesepakatan dengan *{nama_admin}*.',
        '',
        '2. DATA YANG DIPERLUKAN UNTUK PENGECEKAN KENDALA:',
        '- Nama pemesan / nomor WhatsApp yang digunakan saat order.',
        '- Jenis produk yang dipesan dan penjelasan bagian yang terkendala.',
        '- Foto/video jelas bagian produk yang bermasalah (jika sudah diterima pelanggan).',
        '',
        '3. KONTAK LAYANAN PELANGGAN:',
        '- Toko: {nama_toko} ({alamat_toko})',
        '- Eskalasi Langsung: {nama_admin} ({wa_toko})'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN PENANGANAN KOMPLAIN & ESKALASI PRIORITAS ===',
        '- EMPATI DI KALIMAT PERTAMA: Selalu awali respons keluhan dengan empati dan permohonan maaf atas ketidaknyamanan yang dialami pelanggan.',
        '- JANGAN BERDEBAT: Jangan menyalahkan pelanggan atau memberikan alasan panjang lebar; fokus pada pengumpulan bukti singkat dan penyelesaian.',
        '- WAJIB ESKALASI KE ADMIN: Setiap chat komplain, revisi mendesak, atau klaim garansi WAJIB diakhiri dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: Keluhan pelanggan butuh tindak lanjut admin].',
        '- Jangan meminta ulang data/foto yang sudah dikirim pelanggan di chat sebelumnya.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    }
  };

  function buildCustomRoleTemplate(roleName) {
    const cleanRole = String(roleName || 'Asisten Bisnis').trim() || 'Asisten Bisnis';
    return {
      systemPrompt: [
        'Kamu adalah {peran_bot} (' + cleanRole + ') resmi dari *{nama_toko}* yang ramah, profesional, komunikatif, dan solutif.',
        '- Gunakan bahasa Indonesia yang natural, sopan, singkat, dan mudah dipahami di WhatsApp.',
        '- Sapa pelanggan dengan menyebut namanya ("Halo Kak [Nama]") HANYA pada salam pembuka pertama kali; pada balasan berikutnya cukup panggil "Kak".',
        '- Jalankan tugas sesuai peranmu sebagai *' + cleanRole + '* berdasarkan Identitas Toko dan Pengetahuan Bisnis di bawah ini.',
        '- Jika ada permintaan khusus, negosiasi, transaksi penting, atau kendala yang butuh keputusan langsung dari *{nama_admin}*, akhiri balasan dengan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan singkat kebutuhan pelanggan].'
      ].join('\n'),
      businessKnowledge: [
        '1. IDENTITAS USAHA:',
        '- Nama Usaha: {nama_toko}',
        '- Alamat: {alamat_toko} ({maps_toko})',
        '- Kontak Admin: {wa_toko}',
        '- Website / Katalog: {web_toko}',
        '- Jam Operasional: Senin – Sabtu pukul 08.00 – 18.00 WITA',
        '',
        '2. RUANG LINGKUP TUGAS (' + cleanRole.toUpperCase() + '):',
        '- Bantu menjawab pertanyaan pelanggan seputar produk, layanan, harga, dan prosedur pemesanan di *{nama_toko}*.',
        '- Arahkan pelanggan melihat katalog online di *{web_toko}* untuk referensi produk dan harga terbaru.'
      ].join('\n'),
      runtimePrompt: [
        '=== ATURAN KONTEKS & SAPAAN ===',
        '- Gunakan sapaan nama pelanggan maksimal 1 kali saat sesi baru dimulai.',
        '- Periksa riwayat percakapan sebelumnya agar tidak mengulang informasi yang sudah dijelaskan.',
        '- Teruskan ke *{nama_admin}* menggunakan [ALIHKAN_ADMIN] dan [TERUSKAN_KE_ADMIN: ringkasan] jika diperlukan konfirmasi manual.'
      ].join('\n'),
      adminPrompt: SHARED_ADMIN_PROMPT
    };
  }

  function getRolePromptTemplate(roleName) {
    const clean = String(roleName || '').trim();
    if (ROLE_TEMPLATES[clean]) return ROLE_TEMPLATES[clean];
    return buildCustomRoleTemplate(clean || 'Customer Service');
  }

  function isKnownDefaultValue(value) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return true;
    for (const key of Object.keys(ROLE_TEMPLATES)) {
      const t = ROLE_TEMPLATES[key];
      if (
        trimmed === t.systemPrompt.trim() ||
        trimmed === t.businessKnowledge.trim() ||
        trimmed === t.runtimePrompt.trim() ||
        trimmed === t.adminPrompt.trim()
      ) {
        return true;
      }
    }
    return false;
  }

  function bindManualEditTracker(el) {
    if (!el || el.dataset.roleTrackerBound === '1') return;
    el.dataset.roleTrackerBound = '1';
    el.addEventListener('input', function () {
      el.dataset.autoRoleApplied = '0';
    });
  }

  function resolveCurrentRoleName() {
    const roleEl = document.getElementById('botRoleNameInput');
    if (!roleEl) return 'Customer Service';
    const raw = String(roleEl.value || '').trim();
    if (!raw || raw === '__custom__') return 'Customer Service';
    return raw;
  }

  function applyRoleDefaultPrompts(forceOverwrite) {
    const roleName = resolveCurrentRoleName();
    const tpl = getRolePromptTemplate(roleName);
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
          'Sebagian kolom System Prompt / Knowledge Base sudah berisi teks kustom. Timpa dengan template default untuk peran "' + roleName + '"?'
        );
        if (!ok) return;
      }
    }

    let updatedCount = 0;
    for (const item of elements) {
      const cur = String(item.el.value || '').trim();
      const canAutoFill =
        forceOverwrite ||
        cur.length === 0 ||
        item.el.dataset.autoRoleApplied === '1' ||
        isKnownDefaultValue(cur);

      if (canAutoFill && cur !== String(item.val || '').trim()) {
        item.el.value = item.val;
        item.el.dataset.autoRoleApplied = '1';
        item.el.dataset.autoRoleName = roleName;
        updatedCount++;
      } else if (cur.length === 0) {
        item.el.value = item.val;
        item.el.dataset.autoRoleApplied = '1';
        item.el.dataset.autoRoleName = roleName;
        updatedCount++;
      }
    }

    if (forceOverwrite && updatedCount > 0 && typeof showToast === 'function') {
      showToast('Template default peran "' + roleName + '" diterapkan.');
    }
  }

  window.BOT_ROLE_PROMPT_TEMPLATES = ROLE_TEMPLATES;
  window.getRolePromptTemplate = getRolePromptTemplate;
  window.applyRoleDefaultPrompts = applyRoleDefaultPrompts;

  // Bungkus handleBotRoleSelectChange bawaan agar otomatis menyesuaikan default saat peran berubah
  const origHandleBotRoleSelectChange = window.handleBotRoleSelectChange;
  window.handleBotRoleSelectChange = function (selectEl) {
    if (typeof origHandleBotRoleSelectChange === 'function') {
      origHandleBotRoleSelectChange.apply(this, arguments);
    }
    setTimeout(function () {
      applyRoleDefaultPrompts(false);
    }, 0);
  };

  // Pantau perubahan atau ketikan peran kustom pada #botRoleNameInput
  document.addEventListener('change', function (e) {
    if (e && e.target && e.target.id === 'botRoleNameInput') {
      applyRoleDefaultPrompts(false);
    }
  });
  document.addEventListener('input', function (e) {
    if (e && e.target && e.target.id === 'botRoleNameInput' && e.target.tagName === 'INPUT') {
      applyRoleDefaultPrompts(false);
    }
  });

  // Pastikan setiap kali akun dimuat/berpindah dan field masih kosong, langsung terisi default peran
  let lastCheckedBotId = '';
  let lastCheckedEmptySig = '';
  function syncEmptyPromptsWithRole() {
    const sysEl = document.getElementById('aiSystemPromptInput');
    const knwEl = document.getElementById('aiBusinessKnowledgeInput');
    const runEl = document.getElementById('aiRuntimePromptInput');
    const admEl = document.getElementById('aiAdminPromptInput');
    if (!sysEl || !knwEl || !runEl || !admEl) return;

    bindManualEditTracker(sysEl);
    bindManualEditTracker(knwEl);
    bindManualEditTracker(runEl);
    bindManualEditTracker(admEl);

    const curBotId = String(window.activeAccountId || (document.getElementById('accountSelect') && document.getElementById('accountSelect').value) || '');
    const hasEmpty =
      !String(sysEl.value || '').trim() ||
      !String(knwEl.value || '').trim() ||
      !String(runEl.value || '').trim() ||
      !String(admEl.value || '').trim();

    if (hasEmpty) {
      const sig = curBotId + ':' + resolveCurrentRoleName() + ':' + [sysEl.value, knwEl.value, runEl.value, admEl.value].map((v) => (String(v || '').trim() ? '1' : '0')).join('');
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
      setTimeout(syncEmptyPromptsWithRole, 150);
    });
  } else {
    setTimeout(syncEmptyPromptsWithRole, 150);
  }
  setInterval(syncEmptyPromptsWithRole, 800);
})();
// === ROLE_PROMPT_DEFAULTS_END ===
