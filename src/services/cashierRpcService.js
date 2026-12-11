const dbStore = require('../../database');
const {
  getSupabaseClient,
  invalidateSupabaseCache,
  resolveStoreFilter,
  syncSupabaseTableToLocal
} = require('./supabaseService');

const WALLETS = [
  'Cash Muflih Print',
  'Cash Vi Printing',
  'Rekening',
  'Kas Bendahara'
];

const pendingCashierDrafts = new Map();
const DRAFT_TTL_MS = 10 * 60 * 1000;

function getWaktuKlienWITA() {
  return new Date()
    .toLocaleString('en-CA', { timeZone: 'Asia/Makassar', hour12: false })
    .replace(',', '');
}

function fmtRp(n) {
  return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

function getDraftKey(botId, remoteJid) {
  return `${String(botId || 'bot_utama').trim()}:${String(remoteJid || '').trim()}`;
}

function setCashierDraft(botId, remoteJid, draft) {
  pendingCashierDrafts.set(getDraftKey(botId, remoteJid), {
    ...draft,
    createdAt: Date.now()
  });
}

function getCashierDraft(botId, remoteJid) {
  const key = getDraftKey(botId, remoteJid);
  const item = pendingCashierDrafts.get(key);
  if (!item) return null;
  if (Date.now() - item.createdAt > DRAFT_TTL_MS) {
    pendingCashierDrafts.delete(key);
    return null;
  }
  return item;
}

function clearCashierDraft(botId, remoteJid) {
  pendingCashierDrafts.delete(getDraftKey(botId, remoteJid));
}

function normalizeWalletName(raw, fallback = '') {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return fallback;
  if (/(?:muflih|\bmp\b)/.test(s)) return 'Cash Muflih Print';
  if (/(?:\bvi\b|vip|printing)/.test(s)) return 'Cash Vi Printing';
  if (/(?:bendahara|nanda)/.test(s)) return 'Kas Bendahara';
  if (/(?:rek|rekening|transfer|\btf\b|bank|bca|bri|bni|mandiri|qris)/.test(s)) return 'Rekening';
  if (/^(?:cash|kas|tunai)$/.test(s)) return fallback || 'Cash Muflih Print';
  return fallback;
}

function normalizeMetodeKasir(metodeRaw, shopName = 'MUFLIH PRINT') {
  if (!metodeRaw) return '';
  const m = String(metodeRaw).trim().toLowerCase();
  const shopUpper = String(shopName || 'MUFLIH PRINT').toUpperCase();

  if (m.includes('vi')) return 'Cash Vi Printing';
  if (m.includes('muflih')) return 'Cash Muflih Print';
  if (m === 'cash' || m === 'tunai' || m === 'kas') {
    return shopUpper.includes('VI') ? 'Cash Vi Printing' : 'Cash Muflih Print';
  }
  if (m.includes('rek') || m.includes('transfer') || m.includes('tf') || m.includes('bank') || m.includes('qris')) {
    return 'Rekening';
  }
  if (m.includes('bendahara')) return 'Kas Bendahara';
  return metodeRaw;
}

function getDefaultStoreWallet(cfg = {}) {
  const sf = String(resolveStoreFilter(cfg) || '').toLowerCase();
  if (sf.includes('vi')) return 'Cash Vi Printing';
  return 'Cash Muflih Print';
}

function parseNominal(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  const str = String(raw || '').toLowerCase().replace(/rp\.?/g, '').trim();
  if (!str) return 0;
  const m = str.match(/(\d+(?:[.,]\d+)?)\s*(jt|juta|rb|ribu|k)?\b/);
  if (!m) return 0;
  let numStr = m[1];
  const unit = m[2] || '';
  if (unit) {
    numStr = numStr.replace(',', '.');
    const val = parseFloat(numStr) || 0;
    if (unit === 'jt' || unit === 'juta') return Math.round(val * 1000000);
    return Math.round(val * 1000);
  }
  const digits = numStr.replace(/[.,]/g, '');
  return Math.max(0, parseInt(digits, 10) || 0);
}

/**
 * Menyusun payload transaksi standar RPC Supabase 'process_transaction'
 * Mendukung: PEMBELIAN, OPERASIONAL, OPERASIONAL_MULTI, PENGEMBALIAN_DANA, PENJUALAN, TRANSFER, BAYAR_UTANG, BAYAR_PIUTANG
 */
function buildProcessTransactionPayload(txData = {}, shopName = 'MUFLIH PRINT') {
  const type = String(txData.type || 'PEMBELIAN').toUpperCase();
  const waktuKlien = txData.waktu_klien || getWaktuKlienWITA();

  if (type === 'PEMBELIAN') {
    const supplier = String(txData.supplier || '-').trim().toUpperCase();
    const items = (txData.items || []).map((it) => ({
      nama: String(it.nama || it.keterangan || 'BARANG').replace(/,/g, '').toUpperCase(),
      qty: parseFloat(it.qty) || 1,
      harga: parseFloat(it.harga || it.nominal) || 0,
      kategori: String(it.kategori || '-').replace(/,/g, '').toUpperCase()
    }));

    const total =
      txData.total !== undefined
        ? Number(txData.total)
        : items.reduce((sum, it) => sum + it.qty * it.harga, 0);

    const isUtang = Boolean(txData.isUtang || txData.isBayarNanti);
    const dpVal = txData.dp !== undefined ? Number(txData.dp) : (isUtang ? 0 : total);
    const metode = dpVal > 0 ? normalizeMetodeKasir(txData.metode || 'Cash', shopName) : '';

    return {
      action: 'processTransaction',
      type: 'PEMBELIAN',
      supplier,
      ket: txData.ket ? String(txData.ket).toUpperCase() : `PEMBELIAN DARI ${supplier}`,
      items,
      total,
      dp: dpVal,
      metode,
      waktu_klien: waktuKlien
    };
  }

  if (type === 'OPERASIONAL' || type === 'OPERASIONAL_MULTI' || type === 'PENGEMBALIAN_DANA') {
    const isRefund = type === 'PENGEMBALIAN_DANA' || Boolean(txData.isRefund);
    const isBayarNanti = Boolean(txData.isBayarNanti || txData.isUtang);
    const supplier = String(txData.supplier || '').trim().toUpperCase();
    const metode = isBayarNanti ? '' : normalizeMetodeKasir(txData.metode || 'Cash', shopName);

    if (type === 'OPERASIONAL_MULTI' || isBayarNanti || (Array.isArray(txData.items) && txData.items.length > 1)) {
      const items = (txData.items && txData.items.length > 0
        ? txData.items
        : [{ keterangan: txData.ket || txData.keterangan || 'BIAYA OPERASIONAL', nominal: txData.nominal || txData.total || 0 }]
      ).map((it) => {
        const rawKet = String(it.keterangan || it.nama || 'BIAYA').trim().toUpperCase();
        const finalKet = supplier && !rawKet.startsWith(supplier) ? `${supplier} - ${rawKet}` : rawKet;
        return {
          keterangan: finalKet,
          nominal: parseFloat(it.nominal || (Number(it.qty || 1) * Number(it.harga || 0))) || 0
        };
      });

      return {
        action: 'processTransaction',
        type: 'OPERASIONAL_MULTI',
        isRefund,
        isBayarNanti,
        supplier: supplier || 'Operasional',
        items,
        metode,
        waktu_klien: waktuKlien
      };
    }

    const rawKet = String(
      txData.ket || txData.keterangan || txData.items?.[0]?.keterangan || txData.items?.[0]?.nama || 'BIAYA OPERASIONAL'
    ).trim().toUpperCase();
    const ket = isRefund && !rawKet.startsWith('[REFUND]') ? `[REFUND] ${rawKet}` : rawKet;
    const nominal = Number(txData.nominal || txData.total || txData.items?.[0]?.nominal || 0);

    return {
      action: 'processTransaction',
      type: isRefund ? 'PENGEMBALIAN_DANA' : 'OPERASIONAL',
      nominal,
      ket,
      keterangan: ket,
      metode,
      waktu_klien: waktuKlien
    };
  }

  if (type === 'PENJUALAN') {
    const shopUpper = String(shopName || 'MUFLIH PRINT').toUpperCase();
    const shopInitial = shopUpper.charAt(0) || 'M';
    const rawPelanggan = String(txData.pelanggan || 'UMUM').trim().toUpperCase();
    const pelangganFormatted =
      shopUpper === 'BLIMI' || rawPelanggan.endsWith(`(${shopInitial})`) || rawPelanggan === '-'
        ? rawPelanggan
        : `${rawPelanggan} (${shopInitial})`;

    const items = (txData.items || []).map((it) => ({
      nama: String(it.nama || 'ITEM').replace(/,/g, '').toUpperCase(),
      qty: parseFloat(it.qty) || 1,
      harga: parseFloat(it.harga) || 0,
      kategori: String(it.kategori || '-').replace(/,/g, '').toUpperCase()
    }));

    const subtotal =
      txData.total !== undefined
        ? Number(txData.total)
        : items.reduce((sum, it) => sum + it.qty * it.harga, 0);
    const diskon = Number(txData.diskon || 0);
    const totalAkhir = Math.max(0, subtotal - diskon);
    const dpVal = txData.dp !== undefined ? Number(txData.dp) : totalAkhir;
    const metode = dpVal > 0 ? normalizeMetodeKasir(txData.metode || 'Cash', shopName) : '';

    const jenisOrder = String(txData.jenisOrder || 'LAIN-LAIN').toUpperCase();
    const itemPertama = items[0]?.nama || '';
    const ketDefault = itemPertama ? `${jenisOrder} - ${itemPertama}` : jenisOrder;

    return {
      action: 'processTransaction',
      type: 'PENJUALAN',
      pelanggan: pelangganFormatted,
      ket: txData.ket ? String(txData.ket).toUpperCase() : ketDefault,
      items,
      diskon,
      dp: dpVal,
      metode,
      total: subtotal,
      waktu_klien: waktuKlien
    };
  }

  return {
    action: 'processTransaction',
    ...txData,
    type,
    waktu_klien: waktuKlien
  };
}

async function callProcessTransactionRpc(supabase, payload) {
  let res = await supabase.rpc('process_transaction', { payload });
  if (res.error && /Could not find the function|PGRST202/i.test(res.error.message || '')) {
    res = await supabase.rpc('process_transaction', payload);
  }
  return res;
}

async function submitTransactionToSupabase(supabaseClient, txData, shopName = 'MUFLIH PRINT') {
  const payload = buildProcessTransactionPayload(txData, shopName);
  const { data: result, error } = await callProcessTransactionRpc(supabaseClient, payload);

  if (error) {
    throw new Error(`Supabase RPC process_transaction error: ${error.message}`);
  }
  if (!result || (!result.success && result.status !== 'success')) {
    throw new Error(result?.error || result?.message || 'Gagal memproses transaksi di Supabase.');
  }

  return {
    success: true,
    result,
    payload
  };
}

async function fetchActivePayablesList(cfg = {}) {
  const supabase = getSupabaseClient(cfg);
  if (!supabase) throw new Error('Supabase belum dikonfigurasi pada akun bot ini.');
  const res = await supabase.rpc('get_active_payables');
  if (!res.error && Array.isArray(res.data)) {
    return res.data.filter((r) => Number(r.sisa_utang || 0) > 0);
  }
  const fb = await supabase.from('utang').select('*').gt('sisa_utang', 0).order('waktu', { ascending: false });
  if (fb.error) throw new Error(fb.error.message);
  return Array.isArray(fb.data) ? fb.data : [];
}

async function fetchActiveReceivablesList(cfg = {}) {
  const supabase = getSupabaseClient(cfg);
  if (!supabase) throw new Error('Supabase belum dikonfigurasi pada akun bot ini.');
  const res = await supabase.rpc('get_active_receivables');
  if (!res.error && Array.isArray(res.data)) {
    return res.data.filter((r) => Number(r.sisa_piutang || 0) > 0);
  }
  const fb = await supabase.from('piutang').select('*').gt('sisa_piutang', 0).order('waktu', { ascending: false });
  if (fb.error) throw new Error(fb.error.message);
  return Array.isArray(fb.data) ? fb.data : [];
}

async function refreshFinanceMirror(cfg) {
  for (const tbl of ['transaksi', 'piutang', 'utang']) {
    try {
      await syncSupabaseTableToLocal(cfg, tbl);
    } catch (_) {}
  }
  invalidateSupabaseCache('finance');
}

async function executeCashierDraft(cfg, draft) {
  const supabase = getSupabaseClient(cfg);
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.');

  if (draft.kind === 'HAPUS_TRANSAKSI') {
    const pId = String(draft.p_id || '').trim();
    const pCatatan = String(draft.p_catatan || '').trim();
    if (!pId || !pCatatan) throw new Error('ID transaksi dan alasan wajib diisi.');

    const res1 = await supabase.rpc('hapus_transaksi', { p_id: pId, p_catatan: pCatatan });
    if (res1.error) throw new Error(res1.error.message);

    let pairDeleted = '';
    if (/-(?:OUT|IN)$/i.test(pId)) {
      const pairId = /-OUT$/i.test(pId)
        ? pId.replace(/-OUT$/i, '-IN')
        : pId.replace(/-IN$/i, '-OUT');
      const res2 = await supabase.rpc('hapus_transaksi', {
        p_id: pairId,
        p_catatan: `Mengikuti ID ${pId}`
      });
      if (!res2.error) pairDeleted = pairId;
    }

    await refreshFinanceMirror(cfg);
    return [
      `✅ *Transaksi Berhasil Dihapus*`,
      `• ID Utama: *${pId}*`,
      pairDeleted ? `• ID Pasangan Otomatis Dihapus: *${pairDeleted}*` : '',
      `• Alasan: ${pCatatan}`,
      `• Status: Nominal dikosongkan, saldo kas & status utang/piutang terkait telah dipulihkan.`
    ].filter(Boolean).join('\n');
  }

  const shopName = resolveStoreFilter(cfg) || cfg?.store_name || 'MUFLIH PRINT';
  const normalizedPayload = buildProcessTransactionPayload(draft.payload || {}, shopName);
  const rpcRes = await callProcessTransactionRpc(supabase, normalizedPayload);
  if (rpcRes.error) throw new Error(rpcRes.error.message);
  await refreshFinanceMirror(cfg);

  const p = draft.payload || {};
  if (p.type === 'OPERASIONAL' || p.type === 'OPERASIONAL_MULTI' || p.type === 'PENGEMBALIAN_DANA') {
    const total = p.type === 'OPERASIONAL_MULTI'
      ? (p.items || []).reduce((s, it) => s + Number(it.nominal || 0), 0)
      : Number(p.nominal || 0);
    const metodeLabel = p.isBayarNanti ? 'Bayar Nanti (Dicatat sebagai Utang)' : (p.metode || '-');
    return [
      `✅ *Transaksi Operasional Tersimpan*`,
      `• Tipe: *${normalizedPayload.type}*`,
      p.type === 'OPERASIONAL_MULTI'
        ? `• Rincian:\n${p.items.map((it, i) => `  ${i + 1}. ${it.keterangan}: ${fmtRp(it.nominal)}`).join('\n')}`
        : `• Keterangan: ${p.keterangan}`,
      `• Total: *${fmtRp(total)}*`,
      `• Dompet / Status: *${metodeLabel}*`
    ].join('\n');
  }

  if (p.type === 'TRANSFER') {
    return [
      `✅ *Pengalihan Saldo Kas Berhasil*`,
      `• Dari Dompet (-OUT): *${p.dari}*`,
      `• Ke Dompet (-IN): *${p.ke}*`,
      `• Nominal: *${fmtRp(p.nominal)}*`,
      `• Kategori: TRANSFER SALDO`
    ].join('\n');
  }

  if (p.type === 'BAYAR_UTANG' || p.type === 'BAYAR_UTANG_MULTI') {
    const total = p.type === 'BAYAR_UTANG_MULTI'
      ? (p.items || []).reduce((s, it) => s + Number(it.nominal || 0), 0)
      : Number(p.nominal || 0);
    return [
      `✅ *Pembayaran Utang Berhasil*`,
      p.type === 'BAYAR_UTANG_MULTI'
        ? `• Nota Dibayar (${p.items.length}):\n${p.items.map((it, i) => `  ${i + 1}. [${it.idUtang}] ${it.namaSupplier}: ${fmtRp(it.nominal)}`).join('\n')}`
        : `• Nota Utang: *[${p.idUtang}]* (${p.namaSupplier || '-'})`,
      `• Total Dibayar: *${fmtRp(total)}*`,
      `• Sumber Dana: *${p.metode}*`
    ].join('\n');
  }

  if (p.type === 'BAYAR_PIUTANG' || p.type === 'BAYAR_PIUTANG_MULTI') {
    const total = p.type === 'BAYAR_PIUTANG_MULTI'
      ? (p.items || []).reduce((s, it) => s + Number(it.nominal || 0), 0)
      : Number(p.nominal || 0);
    return [
      `✅ *Pembayaran Piutang Berhasil*`,
      p.type === 'BAYAR_PIUTANG_MULTI'
        ? `• Piutang Dilunasi (${p.items.length}):\n${p.items.map((it, i) => `  ${i + 1}. [${it.idPiutang}] ${it.pelanggan}: ${fmtRp(it.nominal)}`).join('\n')}`
        : `• Nota Piutang: *[${p.idPiutang}]* (${p.pelanggan || '-'}${p.noPesanan ? ` | Order: ${p.noPesanan}` : ''})`,
      `• Total Diterima: *${fmtRp(total)}*`,
      `• Masuk ke Dompet: *${p.metode}*`
    ].join('\n');
  }

  return '✅ Transaksi kasir berhasil diproses ke Supabase.';
}

function buildDraftConfirmationText(draft) {
  const lines = ['🧾 *Konfirmasi Transaksi Kasir*', ''];
  if (draft.kind === 'HAPUS_TRANSAKSI') {
    const hasPair = /-(?:OUT|IN)$/i.test(draft.p_id || '');
    const pairId = /-OUT$/i.test(draft.p_id || '')
      ? draft.p_id.replace(/-OUT$/i, '-IN')
      : draft.p_id.replace(/-IN$/i, '-OUT');
    lines.push(`• Aksi: *HAPUS TRANSAKSI*`);
    lines.push(`• ID Transaksi: *${draft.p_id}*`);
    if (hasPair) lines.push(`• Pasangan Otomatis Dihapus: *${pairId}*`);
    lines.push(`• Alasan: ${draft.p_catatan}`);
    lines.push(`• Dampak: Nominal dikosongkan & status utang/piutang otomatis dipulihkan.`);
  } else {
    const p = draft.payload || {};
    lines.push(`• Jenis: *${p.type}*`);
    if (p.type === 'OPERASIONAL_MULTI') {
      const tot = p.items.reduce((s, it) => s + Number(it.nominal || 0), 0);
      p.items.forEach((it, i) => lines.push(`  ${i + 1}. ${it.keterangan}: *${fmtRp(it.nominal)}*`));
      lines.push(`• Total: *${fmtRp(tot)}*`);
      lines.push(`• Dompet: *${p.isBayarNanti ? 'Bayar Nanti (Masuk Utang)' : p.metode}*`);
    } else if (p.type === 'OPERASIONAL' || p.type === 'PENGEMBALIAN_DANA') {
      lines.push(`• Keterangan: ${p.keterangan}`);
      lines.push(`• Nominal: *${fmtRp(p.nominal)}*`);
      lines.push(`• Dompet: *${p.isBayarNanti ? 'Bayar Nanti (Masuk Utang)' : p.metode}*`);
      if (p.supplier) lines.push(`• Supplier: ${p.supplier}`);
    } else if (p.type === 'TRANSFER') {
      lines.push(`• Dari Dompet: *${p.dari}*`);
      lines.push(`• Ke Dompet: *${p.ke}*`);
      lines.push(`• Nominal: *${fmtRp(p.nominal)}*`);
    } else if (p.type === 'BAYAR_UTANG' || p.type === 'BAYAR_UTANG_MULTI') {
      const items = p.type === 'BAYAR_UTANG_MULTI' ? p.items : [p];
      items.forEach((it, i) => lines.push(`  ${i + 1}. [${it.idUtang}] ${it.namaSupplier || ''}: *${fmtRp(it.nominal)}*`));
      lines.push(`• Sumber Dana: *${p.metode}*`);
    } else if (p.type === 'BAYAR_PIUTANG' || p.type === 'BAYAR_PIUTANG_MULTI') {
      const items = p.type === 'BAYAR_PIUTANG_MULTI' ? p.items : [p];
      items.forEach((it, i) => lines.push(`  ${i + 1}. [${it.idPiutang}] ${it.pelanggan || ''}${it.noPesanan ? ` (${it.noPesanan})` : ''}: *${fmtRp(it.nominal)}*`));
      lines.push(`• Masuk ke Dompet: *${p.metode}*`);
    }
  }
  lines.push('');
  lines.push('Balas *YA* untuk memproses ke Supabase, atau *BATAL* untuk membatalkan.');
  return lines.join('\n');
}

function buildCashierGuideText() {
  return [
    '*Panduan Fitur Kasir Bot WhatsApp*',
    'Gunakan menu angka (*10*) atau ketik langsung format berikut:',
    '',
    '1️⃣ *Transaksi Operasional / Bayar Nanti / Refund:*',
    '• _operasional beli lakban 25rb & kertas 50rb cash muflih_',
    '• _operasional bayar nanti tinta epson 180rb supplier toko maju_',
    '• _refund ke budi 35rb dari cash vi alasan batal cetak_',
    '',
    '2️⃣ *Pengalihan Saldo Kas (Antar Dompet):*',
    '• _pindah saldo 500rb dari cash muflih ke rekening_',
    '_(Dompet: Cash Muflih Print, Cash Vi Printing, Rekening, Kas Bendahara)_',
    '',
    '3️⃣ *Pembayaran Utang Supplier:*',
    '• _cek utang aktif_',
    '• _bayar utang [nama supplier / ID] [nominal] dari [dompet]_',
    '',
    '4️⃣ *Pembayaran Piutang / Cair Shopee:*',
    '• _cek piutang aktif_',
    '• _bayar piutang [nama pelanggan / ID] [nominal] ke [dompet]_',
    '• _cair shopee [no pesanan] [nominal] ke rekening_',
    '',
    '5️⃣ *Penghapusan Transaksi:*',
    '• _hapus transaksi [ID] alasan [keterangan]_',
    '_(Otomatis menghapus pasangan -OUT/-IN & memulihkan status utang/piutang)_'
  ].join('\n');
}

function getCashierAiInstructionNote() {
  return [
    '[INSTRUKSI KHUSUS FITUR KASIR ADMIN - GANTI ATURAN LAMA]:',
    '1. Penghapusan transaksi TIDAK LAGI memakai password konfirmasi apa pun. Jangan pernah meminta password.',
    '2. Jika Admin meminta mencatat operasional, refund, pengalihan saldo kas, pembayaran utang/piutang, atau menghapus transaksi, keluarkan tag JSON di akhir balasan:',
    '- Operasional/Transfer/Utang/Piutang: [KASIR_TRX: {"type":"OPERASIONAL|OPERASIONAL_MULTI|PENGEMBALIAN_DANA|TRANSFER|BAYAR_UTANG|BAYAR_PIUTANG","keterangan":"...","nominal":0,"metode":"Cash Muflih Print|Cash Vi Printing|Rekening|Kas Bendahara","isBayarNanti":false,"dari":"...","ke":"...","idUtang":"...","namaSupplier":"...","idPiutang":"...","pelanggan":"...","noPesanan":"...","items":[]}]',
    '- Hapus Transaksi (tanpa password): [KASIR_HAPUS: {"p_id":"ID_TRANSAKSI","p_catatan":"alasan penghapusan"}]'
  ].join('\n');
}

function startCashierNumericMenu(botId, remoteJid, cfg) {
  return {
    nextSession: { step: 'cashier_menu', items: [] },
    replyText: [
      '*10. Fitur Kasir (Supabase RPC)*',
      'Balas *huruf* pilihan:',
      '',
      'A. Input Transaksi Operasional / Bayar Nanti / Refund',
      'B. Pengalihan Saldo Kas (Transfer Antar Dompet)',
      'C. Pembayaran Utang Supplier (Aktif)',
      'D. Pembayaran Piutang Pelanggan / Shopee (Aktif)',
      'E. Penghapusan Transaksi (Otomatis Pasangan & Pulihkan Status)',
      'F. Lihat Panduan Contoh Perintah Cepat Kasir',
      '0. Kembali ke Menu Utama'
    ].join('\n')
  };
}

function walletPickerText(title) {
  return [
    title,
    'A. Cash Muflih Print',
    'B. Cash Vi Printing',
    'C. Rekening',
    'D. Kas Bendahara',
    '0. Kembali ke Menu Utama'
  ].join('\n');
}

function pickWalletByLetter(raw) {
  const idx = String(raw || '').trim().toUpperCase().charCodeAt(0) - 65;
  return WALLETS[idx] || '';
}

async function handleCashierMenuStep({ botId, remoteJid, text, cfg, session }) {
  const clean = String(text || '').trim();
  const upper = clean.toUpperCase();
  const step = session?.step || '';

  if (step === 'cashier_menu') {
    if (upper === 'A') {
      return {
        nextSession: { step: 'cashier_op_input', items: [] },
        replyText: 'Ketik rincian *Operasional* (contoh: _beli lakban 25rb & kertas 50rb_, atau _bayar nanti tinta 150rb supplier maju_, atau _refund budi 30rb_):\n\nKetik *0* untuk batal.'
      };
    }
    if (upper === 'B') {
      return {
        nextSession: { step: 'cashier_trf_from', items: [] },
        replyText: walletPickerText('*Pilih Dompet Asal (-OUT):*')
      };
    }
    if (upper === 'C') {
      const list = await fetchActivePayablesList(cfg);
      if (!list.length) {
        return { nextSession: { step: 'main', items: [] }, replyText: '✅ Tidak ada tagihan utang aktif saat ini.\n\nBalas *0* untuk Menu Utama.' };
      }
      const sliced = list.slice(0, 26);
      return {
        nextSession: { step: 'cashier_utang_pick', items: sliced },
        replyText: [
          '*Pilih Tagihan Utang Aktif (Balas Huruf):*',
          '',
          ...sliced.map((u, i) => `${String.fromCharCode(65 + i)}. [${u.id_pembelian}] ${u.supplier || '-'} — Sisa: *${fmtRp(u.sisa_utang)}*`),
          '0. Kembali ke Menu Utama'
        ].join('\n')
      };
    }
    if (upper === 'D') {
      const list = await fetchActiveReceivablesList(cfg);
      if (!list.length) {
        return { nextSession: { step: 'main', items: [] }, replyText: '✅ Tidak ada piutang aktif saat ini.\n\nBalas *0* untuk Menu Utama.' };
      }
      const sliced = list.slice(0, 26);
      return {
        nextSession: { step: 'cashier_piutang_pick', items: sliced },
        replyText: [
          '*Pilih Piutang Aktif (Balas Huruf):*',
          '',
          ...sliced.map((p, i) => `${String.fromCharCode(65 + i)}. [${p.id_penjualan}] ${p.nama_pelanggan || '-'} — Sisa: *${fmtRp(p.sisa_piutang)}*`),
          '0. Kembali ke Menu Utama'
        ].join('\n')
      };
    }
    if (upper === 'E') {
      return {
        nextSession: { step: 'cashier_del_id', items: [] },
        replyText: 'Masukkan *ID Transaksi* yang akan dihapus (contoh: _TRX-20261204-001_ atau _TRF-xxx-OUT_):\n\nKetik *0* untuk batal.'
      };
    }
    if (upper === 'F') {
      return {
        nextSession: { step: 'main', items: [] },
        replyText: buildCashierGuideText() + '\n\nBalas *0* untuk Menu Utama.'
      };
    }
    return null;
  }

  if (step === 'cashier_op_input') {
    const draft = parseOperasionalCommand(clean, cfg, true);
    if (!draft) {
      return { nextSession: session, replyText: '⚠️ Nominal tidak terbaca. Contoh: _beli lakban 25rb_ atau _bayar nanti tinta 150rb_.' };
    }
    if (draft.payload.isBayarNanti) {
      setCashierDraft(botId, remoteJid, draft);
      return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
    }
    return {
      nextSession: { step: 'cashier_op_wallet', items: [draft] },
      replyText: walletPickerText('*Pilih Dompet Pembayaran Operasional:*')
    };
  }

  if (step === 'cashier_op_wallet') {
    const w = pickWalletByLetter(upper) || normalizeWalletName(clean);
    if (!w) return { nextSession: session, replyText: 'Balas huruf *A-D* atau *0* untuk batal.' };
    const draft = session.items[0];
    draft.payload.metode = w;
    setCashierDraft(botId, remoteJid, draft);
    return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
  }

  if (step === 'cashier_trf_from') {
    const w = pickWalletByLetter(upper) || normalizeWalletName(clean);
    if (!w) return { nextSession: session, replyText: 'Balas huruf *A-D* atau *0* untuk batal.' };
    return {
      nextSession: { step: 'cashier_trf_to', items: [w] },
      replyText: walletPickerText(`Asal: *${w}*\n*Pilih Dompet Tujuan (-IN):*`)
    };
  }

  if (step === 'cashier_trf_to') {
    const w = pickWalletByLetter(upper) || normalizeWalletName(clean);
    if (!w) return { nextSession: session, replyText: 'Balas huruf *A-D* atau *0* untuk batal.' };
    const dari = session.items[0];
    if (w === dari) return { nextSession: session, replyText: '⚠️ Dompet tujuan tidak boleh sama dengan dompet asal. Pilih dompet lain:' };
    return {
      nextSession: { step: 'cashier_trf_nom', items: [dari, w] },
      replyText: `Dari: *${dari}* → Ke: *${w}*\nMasukkan *nominal* pengalihan saldo (contoh: _500rb_ atau _1.5jt_):`
    };
  }

  if (step === 'cashier_trf_nom') {
    const nom = parseNominal(clean);
    if (nom <= 0) return { nextSession: session, replyText: '⚠️ Nominal tidak valid. Contoh: _500rb_ atau _1000000_.' };
    const [dari, ke] = session.items;
    const draft = {
      kind: 'TRANSFER',
      payload: {
        type: 'TRANSFER',
        dari,
        ke,
        metodeAsal: dari,
        metodeTujuan: ke,
        nominal: nom,
        keterangan: `Pengalihan saldo ${dari} ke ${ke}`
      }
    };
    setCashierDraft(botId, remoteJid, draft);
    return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
  }

  if (step === 'cashier_utang_pick') {
    const idx = upper.charCodeAt(0) - 65;
    const picked = (session.items || [])[idx];
    if (!picked) return { nextSession: session, replyText: 'Huruf tidak valid. Balas sesuai daftar huruf di atas atau *0*.' };
    return {
      nextSession: { step: 'cashier_utang_nom', items: [picked] },
      replyText: `Utang: *[${picked.id_pembelian}] ${picked.supplier || '-'}*\nSisa Tagihan: *${fmtRp(picked.sisa_utang)}*\n\nKetik *LUNAS* atau masukkan *nominal* yang dibayar:`
    };
  }

  if (step === 'cashier_utang_nom') {
    const picked = session.items[0];
    const sisa = Number(picked.sisa_utang || 0);
    const nom = /^lunas$/i.test(clean) ? sisa : parseNominal(clean);
    if (nom <= 0) return { nextSession: session, replyText: '⚠️ Nominal tidak valid. Ketik *LUNAS* atau angka nominal:' };
    return {
      nextSession: { step: 'cashier_utang_wallet', items: [picked, nom] },
      replyText: walletPickerText('*Pilih Sumber Dana Pembayaran Utang:*')
    };
  }

  if (step === 'cashier_utang_wallet') {
    const w = pickWalletByLetter(upper) || normalizeWalletName(clean);
    if (!w) return { nextSession: session, replyText: 'Balas huruf *A-D* atau *0* untuk batal.' };
    const [picked, nom] = session.items;
    const draft = {
      kind: 'BAYAR_UTANG',
      payload: {
        type: 'BAYAR_UTANG',
        idUtang: picked.id_pembelian,
        nominal: nom,
        metode: w,
        namaSupplier: picked.supplier || 'Supplier'
      }
    };
    setCashierDraft(botId, remoteJid, draft);
    return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
  }

  if (step === 'cashier_piutang_pick') {
    const idx = upper.charCodeAt(0) - 65;
    const picked = (session.items || [])[idx];
    if (!picked) return { nextSession: session, replyText: 'Huruf tidak valid. Balas sesuai daftar huruf di atas atau *0*.' };
    return {
      nextSession: { step: 'cashier_piutang_nom', items: [picked] },
      replyText: `Piutang: *[${picked.id_penjualan}] ${picked.nama_pelanggan || '-'}*\nSisa Tagihan: *${fmtRp(picked.sisa_piutang)}*\n\nKetik *LUNAS* atau masukkan *nominal* yang diterima:`
    };
  }

  if (step === 'cashier_piutang_nom') {
    const picked = session.items[0];
    const sisa = Number(picked.sisa_piutang || 0);
    const nom = /^lunas$/i.test(clean) ? sisa : parseNominal(clean);
    if (nom <= 0) return { nextSession: session, replyText: '⚠️ Nominal tidak valid. Ketik *LUNAS* atau angka nominal:' };
    return {
      nextSession: { step: 'cashier_piutang_wallet', items: [picked, nom] },
      replyText: walletPickerText('*Pilih Dompet Penerimaan Piutang:*')
    };
  }

  if (step === 'cashier_piutang_wallet') {
    const w = pickWalletByLetter(upper) || normalizeWalletName(clean);
    if (!w) return { nextSession: session, replyText: 'Balas huruf *A-D* atau *0* untuk batal.' };
    const [picked, nom] = session.items;
    const draft = {
      kind: 'BAYAR_PIUTANG',
      payload: {
        type: 'BAYAR_PIUTANG',
        idPiutang: picked.id_penjualan,
        nominal: nom,
        metode: w,
        pelanggan: picked.nama_pelanggan || 'Pelanggan'
      }
    };
    setCashierDraft(botId, remoteJid, draft);
    return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
  }

  if (step === 'cashier_del_id') {
    const pId = clean
      .replace(/^(?:hapus|batalkan|void)\s+/i, '')
      .replace(/^(?:data|nota|transaksi|trx|id)\s*:?\s*/i, '')
      .trim();
    if (!pId || pId.length < 3) return { nextSession: session, replyText: '⚠️ ID transaksi tidak valid.' };
    return {
      nextSession: { step: 'cashier_del_reason', items: [pId] },
      replyText: `ID Transaksi: *${pId}*\nMasukkan *alasan penghapusan* (wajib diisi):`
    };
  }

  if (step === 'cashier_del_reason') {
    const pCatatan = clean.trim();
    if (pCatatan.length < 3) return { nextSession: session, replyText: '⚠️ Alasan penghapusan wajib diisi minimal 3 karakter.' };
    const draft = { kind: 'HAPUS_TRANSAKSI', p_id: session.items[0], p_catatan: pCatatan };
    setCashierDraft(botId, remoteJid, draft);
    return { nextSession: { step: 'main', items: [] }, replyText: buildDraftConfirmationText(draft) };
  }

  return null;
}

function parseOperasionalCommand(rawText, cfg = {}, allowWithoutPrefix = false) {
  let text = String(rawText || '').trim();
  const isRefund = /^(?:catat\s+|input\s+)?(?:refund|pengembalian\s+dana)\b/i.test(text);
  const isOp = /^(?:catat\s+|input\s+)?(?:operasional|biaya|pengeluaran\s+operasional)\b/i.test(text);
  if (!allowWithoutPrefix && !isRefund && !isOp) return null;

  text = text.replace(/^(?:catat\s+|input\s+)?(?:operasional|biaya|pengeluaran\s+operasional|refund|pengembalian\s+dana)\s*/i, '').trim();
  const isBayarNanti = /\b(?:bayar\s+nanti|tempo|belum\s+bayar|masuk\s+utang|utang)\b/i.test(text);
  text = text.replace(/\b(?:bayar\s+nanti|tempo|belum\s+bayar|masuk\s+utang)\b/gi, ' ').trim();

  let supplier = '';
  const supM = text.match(/\b(?:supplier|toko|ke|dari)\s+([a-z0-9\s._-]{2,30}?)(?=\s+(?:\d|cash|kas|rekening|bendahara|via|$))/i);
  if (supM) supplier = supM[1].trim();

  let metode = isBayarNanti ? '' : getDefaultStoreWallet(cfg);
  const walletRegex = /(?:via\s+|dari\s+|pakai\s+|ke\s+)?(cash\s+muflih(?:\s+print)?|kas\s+muflih|cash\s+vi(?:\s+printing)?|kas\s+vi|kas\s+bendahara|bendahara|rekening|transfer|\btf\b|qris)\b/i;
  const wM = text.match(walletRegex);
  if (wM && !isBayarNanti) {
    metode = normalizeWalletName(wM[1], metode);
    text = text.replace(wM[0], ' ').trim();
  }

  const parts = text.split(/\s*(?:&|,|\+|\bdan\b)\s*/i).map((s) => s.trim()).filter(Boolean);
  const items = [];
  for (const part of parts) {
    const nomM = part.match(/(\d+(?:[.,]\d+)?\s*(?:jt|juta|rb|ribu|k)?)\b/i);
    if (!nomM) continue;
    const nom = parseNominal(nomM[1]);
    if (nom <= 0) continue;
    const ket = part.replace(nomM[0], '').replace(/\s+/g, ' ').trim() || (isRefund ? 'Pengembalian dana' : 'Biaya operasional');
    items.push({ keterangan: ket, nominal: nom });
  }

  if (!items.length) return null;

  if (isRefund) {
    const totalNom = items.reduce((s, it) => s + it.nominal, 0);
    const rawKet = items.map((it) => it.keterangan).join(', ');
    const ketRefund = /^\[REFUND\]/i.test(rawKet) ? rawKet : `[REFUND] ${rawKet}`;
    return {
      kind: 'PENGEMBALIAN_DANA',
      payload: {
        type: 'PENGEMBALIAN_DANA',
        isRefund: true,
        keterangan: ketRefund,
        nominal: totalNom,
        metode: metode || getDefaultStoreWallet(cfg),
        toko: resolveStoreFilter(cfg) || ''
      }
    };
  }

  if (items.length > 1) {
    return {
      kind: 'OPERASIONAL_MULTI',
      payload: {
        type: 'OPERASIONAL_MULTI',
        items,
        total: items.reduce((s, it) => s + it.nominal, 0),
        metode,
        isBayarNanti,
        supplier,
        toko: resolveStoreFilter(cfg) || ''
      }
    };
  }

  return {
    kind: 'OPERASIONAL',
    payload: {
      type: 'OPERASIONAL',
      keterangan: items[0].keterangan,
      nominal: items[0].nominal,
      metode,
      isBayarNanti,
      supplier,
      toko: resolveStoreFilter(cfg) || ''
    }
  };
}

function parseTransferCommand(rawText) {
  const text = String(rawText || '').trim();
  if (!/^(?:pindah\s+saldo|transfer\s+kas|transfer\s+saldo|alihkan\s+saldo|mutasi\s+kas)\b/i.test(text)) return null;
  const nomM = text.match(/(\d+(?:[.,]\d+)?\s*(?:jt|juta|rb|ribu|k)?)\b/i);
  const fromM = text.match(/\bdari\s+([a-z\s]+?)(?=\s+ke\b)/i);
  const toM = text.match(/\bke\s+([a-z\s]+?)(?=\s+(?:\d|alasan|ket|$)|$)/i);
  if (!nomM || !fromM || !toM) return null;
  const nom = parseNominal(nomM[1]);
  const dari = normalizeWalletName(fromM[1]);
  const ke = normalizeWalletName(toM[1]);
  if (nom <= 0 || !dari || !ke || dari === ke) return null;
  return {
    kind: 'TRANSFER',
    payload: {
      type: 'TRANSFER',
      dari,
      ke,
      metodeAsal: dari,
      metodeTujuan: ke,
      nominal: nom,
      keterangan: `Pengalihan saldo ${dari} ke ${ke}`
    }
  };
}

function parseHapusTransaksiCommand(rawText) {
  const text = String(rawText || '').trim();
  const m = text.match(/^(?:hapus|batalkan|void)(?:\s+(data|nota|transaksi|trx))?\s+([a-z0-9._-]+)(?:\s+(?:(?:alasan|karena|ket|keterangan)\s*:?\s*)?(.+))?$/i);
  if (!m) return null;
  const explicitTrxWord = Boolean(m[1]);
  const pId = m[2].trim();
  if (/^(?:transaksi|trx|data|nota|utang|piutang|saldo|kas|harga|promo|snk|produk|katalog|undangan|stok|min|minimal|max|maksimal)$/i.test(pId) || /\b(?:harga|promo|snk|s&k|produk|katalog|undangan|min(?:imal)?\s*pemesanan|max(?:imal)?\s*pemesanan|stok)\b/i.test(text)) return null;
  if (!explicitTrxWord && /^[a-z]{1,4}-?\d{1,4}$/i.test(pId)) return null;
  const pCatatan = String(m[3] || '').trim();
  if (!pCatatan) {
    return {
      kind: 'HAPUS_TRANSAKSI_NEED_REASON',
      p_id: pId
    };
  }
  return {
    kind: 'HAPUS_TRANSAKSI',
    p_id: pId,
    p_catatan: pCatatan
  };
}

function isDirectCashierCommand(text) {
  const t = String(text || '').trim();
  if (parseHapusTransaksiCommand(t)) return true;
  return /^(?:(?:fitur|menu|bantuan|panduan|cara)\s+kasir|(?:cek|daftar|list)\s+(?:utang|piutang)(?:\s+aktif)?|(?:catat\s+|input\s+)?(?:operasional|refund|pengembalian\s+dana)|(?:pindah|transfer|alihkan)\s+(?:saldo|kas)|(?:bayar|pelunasan|lunas)\s+(?:utang|piutang)|cair\s+shopee)\b/i.test(t);
}

function createCashierDraftFromAiTag(botId, remoteJid, payload, cfg = {}) {
  const targetId = String(payload.p_id || payload.id || payload.id_transaksi || '').trim();
  const reason = String(payload.p_catatan || payload.catatan || payload.alasan || '').trim();
  if (targetId) {
    if (!reason) {
      setCashierDraft(botId, remoteJid, { kind: 'HAPUS_TRANSAKSI_NEED_REASON', p_id: targetId });
      return { previewText: `ID Transaksi: *${targetId}*\nMasukkan *alasan penghapusan* (wajib diisi, atau balas *BATAL*):` };
    }
    const draft = { kind: 'HAPUS_TRANSAKSI', p_id: targetId, p_catatan: reason };
    setCashierDraft(botId, remoteJid, draft);
    return { previewText: buildDraftConfirmationText(draft) };
  }
  const draft = { kind: String(payload.type || 'OPERASIONAL').toUpperCase(), payload };
  setCashierDraft(botId, remoteJid, draft);
  return { previewText: buildDraftConfirmationText(draft) };
}

async function handleAdminCashierChat({ botId, remoteJid, text, cfg = {} }) {
  const clean = String(text || '').trim();
  if (!clean) return { handled: false };

  const activeDraft = getCashierDraft(botId, remoteJid);
  if (activeDraft) {
    if (/^(?:batal|cancel|tidak|gak|ga|stop|0)$/i.test(clean)) {
      clearCashierDraft(botId, remoteJid);
      return { handled: true, source: 'cashier_cancel', replyText: '❌ Transaksi kasir dibatalkan.' };
    }
    if (activeDraft.kind === 'HAPUS_TRANSAKSI_NEED_REASON') {
      if (/^(?:hapus\s+(?:produk|katalog|promo|snk)|ubah|ganti|edit|update|tetapkan|atur|tambah|tambahkan|cek|daftar|list|catat|input|pindah|transfer|bayar|pelunasan|cair|sinkron)\b/i.test(clean)) {
        clearCashierDraft(botId, remoteJid);
      } else {
        if (clean.length < 2) {
          return { handled: true, source: 'cashier_need_reason', replyText: '⚠️ Alasan penghapusan minimal 2 karakter (atau balas *BATAL*):' };
        }
        const readyDraft = { kind: 'HAPUS_TRANSAKSI', p_id: activeDraft.p_id, p_catatan: clean };
        setCashierDraft(botId, remoteJid, readyDraft);
        return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(readyDraft) };
      }
    }
    if (/^(?:ya+|iya+|ok|oke|lanjut|proses|setuju|gas)$/i.test(clean)) {
      clearCashierDraft(botId, remoteJid);
      try {
        const resultMsg = await executeCashierDraft(cfg, activeDraft);
        return { handled: true, source: 'cashier_executed', replyText: resultMsg };
      } catch (err) {
        return { handled: true, source: 'cashier_error', replyText: `⚠️ *Gagal Memproses Transaksi Kasir:* ${err.message}` };
      }
    }
  }

  if (/^(?:fitur|menu|bantuan|panduan|cara(?:\s+pakai)?)\s+kasir[.!?]*$/i.test(clean)) {
    return { handled: true, source: 'cashier_guide', replyText: buildCashierGuideText() };
  }

  if (/^(?:cek|daftar|list)\s+utang(?:\s+aktif)?[.!?]*$/i.test(clean)) {
    try {
      const list = await fetchActivePayablesList(cfg);
      if (!list.length) return { handled: true, source: 'cashier_utang_list', replyText: '✅ Tidak ada tagihan utang aktif saat ini.' };
      const lines = list.slice(0, 20).map((u, i) => `${i + 1}. *[${u.id_pembelian}]* ${u.supplier || '-'} — Sisa: *${fmtRp(u.sisa_utang)}*`);
      return {
        handled: true,
        source: 'cashier_utang_list',
        replyText: `*Daftar Utang Aktif (${list.length}):*\n${lines.join('\n')}\n\nKetik: _bayar utang [ID/Supplier] [nominal] dari [dompet]_`
      };
    } catch (err) {
      return { handled: true, source: 'cashier_error', replyText: `⚠️ Gagal memuat utang aktif: ${err.message}` };
    }
  }

  if (/^(?:cek|daftar|list)\s+piutang(?:\s+aktif)?[.!?]*$/i.test(clean)) {
    try {
      const list = await fetchActiveReceivablesList(cfg);
      if (!list.length) return { handled: true, source: 'cashier_piutang_list', replyText: '✅ Tidak ada piutang aktif saat ini.' };
      const lines = list.slice(0, 20).map((p, i) => `${i + 1}. *[${p.id_penjualan}]* ${p.nama_pelanggan || '-'} — Sisa: *${fmtRp(p.sisa_piutang)}*`);
      return {
        handled: true,
        source: 'cashier_piutang_list',
        replyText: `*Daftar Piutang Aktif (${list.length}):*\n${lines.join('\n')}\n\nKetik: _bayar piutang [ID/Pelanggan] [nominal] ke [dompet]_`
      };
    } catch (err) {
      return { handled: true, source: 'cashier_error', replyText: `⚠️ Gagal memuat piutang aktif: ${err.message}` };
    }
  }

  const delDraft = parseHapusTransaksiCommand(clean);
  if (delDraft) {
    setCashierDraft(botId, remoteJid, delDraft);
    if (delDraft.kind === 'HAPUS_TRANSAKSI_NEED_REASON') {
      return {
        handled: true,
        source: 'cashier_need_reason',
        replyText: `ID Transaksi: *${delDraft.p_id}*\nMasukkan *alasan penghapusan* (wajib diisi, atau balas *BATAL*):`
      };
    }
    return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(delDraft) };
  }

  const opDraft = parseOperasionalCommand(clean, cfg, false);
  if (opDraft) {
    setCashierDraft(botId, remoteJid, opDraft);
    return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(opDraft) };
  }

  const trfDraft = parseTransferCommand(clean);
  if (trfDraft) {
    setCashierDraft(botId, remoteJid, trfDraft);
    return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(trfDraft) };
  }

  const utangM = clean.match(/^(?:bayar|pelunasan)\s+utang\s+(.+)$/i);
  if (utangM) {
    try {
      let body = utangM[1].trim();
      let metode = getDefaultStoreWallet(cfg);
      const wM = body.match(/\b(?:dari|via|pakai)\s+(cash\s+muflih(?:\s+print)?|kas\s+muflih|cash\s+vi(?:\s+printing)?|kas\s+vi|kas\s+bendahara|bendahara|rekening|transfer|\btf\b)\b/i);
      if (wM) {
        metode = normalizeWalletName(wM[1], metode);
        body = body.replace(wM[0], ' ').trim();
      }
      const list = await fetchActivePayablesList(cfg);
      const segments = body.split(/\s*,\s*/).filter(Boolean);
      const payItems = [];
      for (const seg of segments) {
        const isLunas = /\blunas\b/i.test(seg);
        const nomM = seg.match(/(\d+(?:[.,]\d+)?\s*(?:jt|juta|rb|ribu|k)?)\b/i);
        const query = seg.replace(/\blunas\b/gi, '').replace(nomM ? nomM[0] : '', '').trim().toLowerCase();
        const found = list.find((u) =>
          String(u.id_pembelian || '').toLowerCase() === query ||
          String(u.supplier || '').toLowerCase().includes(query)
        );
        if (!found) continue;
        const nom = isLunas ? Number(found.sisa_utang || 0) : (nomM ? parseNominal(nomM[1]) : Number(found.sisa_utang || 0));
        if (nom > 0) {
          payItems.push({ idUtang: found.id_pembelian, nominal: nom, namaSupplier: found.supplier || 'Supplier' });
        }
      }
      if (!payItems.length) {
        return { handled: true, source: 'cashier_not_found', replyText: '⚠️ Tagihan utang aktif tidak ditemukan. Ketik *cek utang aktif* untuk melihat daftar ID/Supplier.' };
      }
      const draft = payItems.length > 1
        ? { kind: 'BAYAR_UTANG_MULTI', payload: { type: 'BAYAR_UTANG_MULTI', items: payItems, total: payItems.reduce((s, x) => s + x.nominal, 0), metode } }
        : { kind: 'BAYAR_UTANG', payload: { type: 'BAYAR_UTANG', ...payItems[0], metode } };
      setCashierDraft(botId, remoteJid, draft);
      return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(draft) };
    } catch (err) {
      return { handled: true, source: 'cashier_error', replyText: `⚠️ Gagal memproses perintah utang: ${err.message}` };
    }
  }

  const piutangM = clean.match(/^(?:(?:bayar|pelunasan)\s+piutang|cair\s+shopee)\s+(.+)$/i);
  if (piutangM) {
    try {
      const isShopeePrefix = /^cair\s+shopee\b/i.test(clean);
      let body = piutangM[1].trim();
      let metode = isShopeePrefix ? 'Rekening' : getDefaultStoreWallet(cfg);
      const wM = body.match(/\b(?:ke|via|masuk)\s+(cash\s+muflih(?:\s+print)?|kas\s+muflih|cash\s+vi(?:\s+printing)?|kas\s+vi|kas\s+bendahara|bendahara|rekening|transfer|\btf\b)\b/i);
      if (wM) {
        metode = normalizeWalletName(wM[1], metode);
        body = body.replace(wM[0], ' ').trim();
      }
      const list = await fetchActiveReceivablesList(cfg);
      const segments = body.split(/\s*,\s*/).filter(Boolean);
      const recvItems = [];
      for (const seg of segments) {
        const isLunas = /\blunas\b/i.test(seg);
        const orderM = seg.match(/\b([0-9]{2}[a-z0-9]{8,16})\b/i);
        const noPesanan = orderM ? orderM[1] : '';
        const segNoOrder = noPesanan ? seg.replace(noPesanan, ' ') : seg;
        const nomM = segNoOrder.match(/(\d+(?:[.,]\d+)?\s*(?:jt|juta|rb|ribu|k)?)\b/i);
        const query = (isShopeePrefix ? 'shopee ' : '') + segNoOrder.replace(/\blunas\b/gi, '').replace(nomM ? nomM[0] : '', '').trim().toLowerCase();
        const qClean = query.trim();
        const found = list.find((p) =>
          String(p.id_penjualan || '').toLowerCase() === qClean ||
          (noPesanan && String(p.id_penjualan || '').toLowerCase().includes(noPesanan.toLowerCase())) ||
          String(p.nama_pelanggan || '').toLowerCase().includes(qClean)
        );
        if (!found) continue;
        const nom = isLunas ? Number(found.sisa_piutang || 0) : (nomM ? parseNominal(nomM[1]) : Number(found.sisa_piutang || 0));
        if (nom > 0) {
          recvItems.push({
            idPiutang: found.id_penjualan,
            nominal: nom,
            pelanggan: found.nama_pelanggan || (isShopeePrefix ? 'Shopee' : 'Pelanggan'),
            noPesanan
          });
        }
      }
      if (!recvItems.length) {
        return { handled: true, source: 'cashier_not_found', replyText: '⚠️ Piutang aktif tidak ditemukan. Ketik *cek piutang aktif* untuk melihat daftar ID/Pelanggan.' };
      }
      const draft = recvItems.length > 1
        ? { kind: 'BAYAR_PIUTANG_MULTI', payload: { type: 'BAYAR_PIUTANG_MULTI', items: recvItems, total: recvItems.reduce((s, x) => s + x.nominal, 0), metode, pelanggan: recvItems[0].pelanggan } }
        : { kind: 'BAYAR_PIUTANG', payload: { type: 'BAYAR_PIUTANG', ...recvItems[0], metode } };
      setCashierDraft(botId, remoteJid, draft);
      return { handled: true, source: 'cashier_preview', replyText: buildDraftConfirmationText(draft) };
    } catch (err) {
      return { handled: true, source: 'cashier_error', replyText: `⚠️ Gagal memproses perintah piutang: ${err.message}` };
    }
  }

  return { handled: false };
}

module.exports = {
  WALLETS,
  getWaktuKlienWITA,
  normalizeMetodeKasir,
  buildProcessTransactionPayload,
  submitTransactionToSupabase,
  clearCashierDraft,
  isDirectCashierCommand,
  getCashierAiInstructionNote,
  createCashierDraftFromAiTag,
  startCashierNumericMenu,
  handleCashierMenuStep,
  handleAdminCashierChat
};
