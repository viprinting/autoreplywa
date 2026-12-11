// Auto-generated: menyelaraskan prompt AI dengan pengaturan Data Toko & Peran Bot
function pickFirst(obj, keys) {
  for (const k of keys) {
    const val = obj && obj[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function applyDynamicStoreAndRoleConfig(rawCfg = {}) {
  const cfg = { ...rawCfg };
  const peranBot = pickFirst(cfg, ['bot_role_name', 'role_name']) || 'Customer Service';
  const isSekretaris = /\b(?:sekretaris|secretary)\b/i.test(peranBot);

  const namaToko = pickFirst(cfg, ['store_name', 'nama_toko', 'bot_name', 'name']);
  const namaAdmin = pickFirst(cfg, ['admin_name', 'nama_admin', 'owner_name']);
  const waToko = pickFirst(cfg, ['store_wa', 'store_whatsapp', 'wa_number', 'whatsapp_number', 'phone']);
  const alamatToko = pickFirst(cfg, ['store_address', 'alamat_toko', 'address']);
  const mapsToko = pickFirst(cfg, ['store_maps', 'store_maps_url', 'maps_url', 'google_maps']);
  const webToko = pickFirst(cfg, ['store_website', 'website', 'catalog_url']);
  const jamOperasional = pickFirst(cfg, ['operating_hours', 'jam_operasional', 'store_hours']);
  const catatanToko = pickFirst(cfg, ['store_description', 'deskripsi_toko', 'store_notes', 'catatan_toko']);

  const storeLines = [];
  if (namaToko) storeLines.push(`- Nama Usaha / Toko: ${namaToko}`);
  if (namaAdmin) storeLines.push(`- Admin / Penanggung Jawab: ${namaAdmin}`);
  if (waToko) storeLines.push(`- Kontak WhatsApp Toko: ${waToko}`);
  if (alamatToko) storeLines.push(`- Alamat Toko: ${alamatToko}`);
  if (mapsToko) storeLines.push(`- Lokasi Google Maps: ${mapsToko}`);
  if (webToko) storeLines.push(`- Website / Katalog: ${webToko}`);
  if (jamOperasional) storeLines.push(`- Jam Operasional: ${jamOperasional}`);
  if (catatanToko) storeLines.push(`- Keterangan Tambahan Toko: ${catatanToko}`);

  const dynamicStoreBlock = storeLines.length
    ? `INFORMASI DATA TOKO AKTIF:\n${storeLines.join('\n')}`
    : 'INFORMASI DATA TOKO AKTIF:\n- (Data toko belum dilengkapi pada tab Data Toko)';

  const existingKnowledge = String(cfg.ai_business_knowledge || '').trim();
  cfg.ai_business_knowledge = existingKnowledge
    ? `${dynamicStoreBlock}\n\nPENGETAHUAN TAMBAHAN:\n${existingKnowledge}`
    : dynamicStoreBlock;

  const autoRoleInstruction = isSekretaris
    ? [
        `Kamu berperan sebagai ${peranBot}${namaToko ? ` untuk ${namaToko}` : ''}${namaAdmin ? ` (mendampingi ${namaAdmin})` : ''}.`,
        'Kamu hanya melayani Admin/Owner internal (bukan pelanggan umum).',
        'Tugas utamamu: merapikan catatan/rekap operasional, menyusun draf pesan WhatsApp siap kirim sesuai profil Data Toko di atas, mencatat jadwal/pengingat (zona waktu WITA), dan membantu koordinasi administrasi.',
        'Gunakan bahasa Indonesia yang ringkas, rapi, sopan, dan berbasis poin jika diperlukan. Dilarang mengarang nominal uang, status pembayaran, stok, atau jadwal yang tidak disebutkan admin.'
      ].join('\n')
    : [
        `Kamu berperan sebagai ${peranBot}${namaToko ? ` untuk ${namaToko}` : ''}.`,
        'Selalu gunakan informasi dari Data Toko aktif (alamat, jam operasional, kontak WA, dan website/katalog) saat menjawab pertanyaan.',
        'Jika ada detail harga tambahan, stok khusus, atau jadwal pengerjaan yang belum tercantum di data, arahkan untuk konfirmasi ke admin.'
      ].join('\n');

  const existingAdminPrompt = String(cfg.ai_admin_prompt || '').trim();
  cfg.ai_admin_prompt = existingAdminPrompt
    ? `${autoRoleInstruction}\n\nINSTRUKSI ADMIN TAMBAHAN:\n${existingAdminPrompt}`
    : autoRoleInstruction;

  const existingSystemPrompt = String(cfg.ai_system_prompt || '').trim();
  if (!existingSystemPrompt) {
    cfg.ai_system_prompt = autoRoleInstruction;
  }

  return cfg;
}

module.exports = { applyDynamicStoreAndRoleConfig };
