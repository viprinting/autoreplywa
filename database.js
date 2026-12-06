const core = require('./src/db/core');
require('./src/db/schema');
const accounts = require('./src/db/accounts');
const rules = require('./src/db/rules');
const logsAndQueue = require('./src/db/logsAndQueue');
const messaging = require('./src/db/messaging');
const supabaseMirror = require('./src/db/supabaseMirror');
const pendingTransfers = require('./src/db/pendingTransfers');


function listContacts(botId) {
  try {
    const db = core.db || (typeof core.getDb === 'function' ? core.getDb() : null);
    if (!db) return [];
    const cols = db.prepare('PRAGMA table_info(wa_contacts)').all().map((c) => c.name);
    if (!cols.length) return [];
    const orderCol = cols.includes('updated_at') ? 'updated_at' : (cols.includes('id') ? 'id' : cols[0]);
    if (botId && cols.includes('bot_id')) {
      return db.prepare('SELECT * FROM wa_contacts WHERE bot_id = ? ORDER BY ' + orderCol + ' DESC').all(String(botId));
    }
    return db.prepare('SELECT * FROM wa_contacts ORDER BY ' + orderCol + ' DESC').all();
  } catch (_) {
    return [];
  }
}


const crypto = require('crypto');

function getRawDb() {
  return core.db || (typeof core.getDb === 'function' ? core.getDb() : null);
}

function isValidSupabaseCreds(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const url = String(obj.supabase_url || '').trim();
  const key = String(obj.supabase_anon_key || obj.supabase_service_role_key || '').trim();
  return Boolean(url && key);
}

function resolveStoreSupabaseConfig(cfgOrBotId) {
  const rawId =
    typeof cfgOrBotId === 'string'
      ? cfgOrBotId.trim()
      : String(cfgOrBotId?.id || cfgOrBotId?.bot_id || '').trim();

  const inputObj = typeof cfgOrBotId === 'object' && cfgOrBotId ? cfgOrBotId : null;
  const ownCfg =
    rawId && typeof accounts.getBotConfig === 'function'
      ? accounts.getBotConfig(rawId, false) || inputObj
      : inputObj;

  if (!ownCfg) return null;

  if (isValidSupabaseCreds(ownCfg)) {
    const parentId = String(ownCfg.parent_main_bot_id || '').trim();
    const isInherited = Number(ownCfg.supabase_inherited || 0) === 1 && parentId && parentId !== rawId;
    return {
      sourceBotId: isInherited ? parentId : rawId || parentId,
      inherited: isInherited,
      supabase_url: String(ownCfg.supabase_url || '').trim(),
      supabase_anon_key: String(ownCfg.supabase_anon_key || '').trim(),
      supabase_service_role_key: String(ownCfg.supabase_service_role_key || '').trim()
    };
  }

  const explicitMainId = String(
    ownCfg.parent_main_bot_id || inputObj?.parent_main_bot_id || inputObj?.main_bot_id || ''
  ).trim();

  let mainCfg = null;
  if (explicitMainId && explicitMainId !== rawId && typeof accounts.getBotConfig === 'function') {
    const candidate = accounts.getBotConfig(explicitMainId, false);
    if (isValidSupabaseCreds(candidate)) {
      mainCfg = candidate;
    }
  }

  if (!mainCfg && typeof accounts.listAccounts === 'function' && typeof accounts.getBotConfig === 'function') {
    const targetStoreName = String(ownCfg.store_name || inputObj?.store_name || '')
      .trim()
      .toLowerCase();

    if (targetStoreName) {
      for (const acc of accounts.listAccounts()) {
        if (!acc?.id || acc.id === rawId) continue;
        const candidate = accounts.getBotConfig(acc.id, false);
        if (!candidate || Number(candidate.supabase_inherited || 0) === 1) continue;
        const candStore = String(candidate.store_name || '').trim().toLowerCase();
        if (candStore === targetStoreName && isValidSupabaseCreds(candidate)) {
          mainCfg = candidate;
          break;
        }
      }
    }
  }

  if (!mainCfg) return null;

  const mainBotId = String(mainCfg.id || explicitMainId).trim();
  const inheritedCreds = {
    supabase_url: String(mainCfg.supabase_url || '').trim(),
    supabase_anon_key: String(mainCfg.supabase_anon_key || '').trim(),
    supabase_service_role_key: String(mainCfg.supabase_service_role_key || '').trim()
  };

  if (rawId && mainBotId && rawId !== mainBotId && typeof accounts.updateBotConfig === 'function') {
    try {
      accounts.updateBotConfig(rawId, {
        ...inheritedCreds,
        parent_main_bot_id: mainBotId,
        supabase_inherited: 1
      });
    } catch (_) {}
  }

  return {
    sourceBotId: mainBotId,
    inherited: true,
    ...inheritedCreds
  };
}

function hasStoreSupabaseConfig(cfgOrBotId) {
  return Boolean(resolveStoreSupabaseConfig(cfgOrBotId));
}

function getEffectiveStoreConfig(cfg = {}) {
  const resolved = resolveStoreSupabaseConfig(cfg);
  if (!resolved) return { ...cfg };
  return {
    ...cfg,
    supabase_url: resolved.supabase_url,
    supabase_anon_key: resolved.supabase_anon_key,
    supabase_service_role_key: resolved.supabase_service_role_key,
    parent_main_bot_id: resolved.inherited ? resolved.sourceBotId : (cfg.parent_main_bot_id || ''),
    supabase_inherited: resolved.inherited ? 1 : 0
  };
}

function resolveTargetMirrorBotId(cfgOrBotId) {
  const resolved = resolveStoreSupabaseConfig(cfgOrBotId);
  if (resolved?.inherited && resolved.sourceBotId) {
    return resolved.sourceBotId;
  }
  const rawId =
    typeof cfgOrBotId === 'string'
      ? cfgOrBotId
      : String(cfgOrBotId?.id || cfgOrBotId?.bot_id || core.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (typeof accounts.resolveMirrorBotId === 'function') {
    return accounts.resolveMirrorBotId(rawId) || rawId;
  }
  return rawId || 'bot_utama';
}

function localUpdateProductPrice(cfgOrBotId, payload = {}) {
  const db = getRawDb();
  if (!db) return { ok: false, error: 'Database server SQLite tidak tersedia.' };

  const botId = resolveTargetMirrorBotId(cfgOrBotId);
  const allRows = db.prepare('SELECT * FROM sb_products WHERE bot_id = ?').all(botId);
  if (!allRows.length) {
    return { ok: false, error: 'Data produk belum tersedia di database server lokal.' };
  }

  let targets = [...allRows];

  if (!payload.semua) {
    if (payload.nama) {
      const names = (Array.isArray(payload.nama) ? payload.nama : [payload.nama])
        .map((n) => String(n || '').trim().toLowerCase())
        .filter(Boolean);
      targets = targets.filter((r) => {
        const rName = String(r.nama || '').trim().toLowerCase();
        const rId = String(r.id || '').trim().toLowerCase();
        return names.some((n) => rName === n || rId === n || rName.includes(n));
      });
    }
    if (payload.kategori) {
      const cat = String(payload.kategori || '').trim().toLowerCase();
      targets = targets.filter((r) => String(r.kategori || '').trim().toLowerCase().includes(cat));
    }
    if (payload.filter_harga !== undefined) {
      const fh = Number(payload.filter_harga);
      targets = targets.filter((r) => Number(r.harga || 0) === fh);
    }
    if (payload.filter_harga_promo !== undefined) {
      const fhp = Number(payload.filter_harga_promo);
      targets = targets.filter((r) => Number(r.harga_promo || 0) === fhp);
    }
  }

  if (!targets.length) {
    return { ok: false, error: 'Produk target tidak ditemukan di database server lokal.' };
  }

  const previous = targets.length === 1 ? { ...targets[0] } : null;
  const updateStmt = db.prepare(`
    UPDATE sb_products
    SET harga = ?, harga_promo = ?, is_promo = ?, snk_promo = ?
    WHERE bot_id = ? AND id = ?
  `);

  const updatedProducts = [];
  const runTx = db.transaction(() => {
    for (const row of targets) {
      const nextHarga = payload.harga !== undefined ? Number(payload.harga) : Number(row.harga || 0);
      const nextPromo =
        payload.harga_promo !== undefined ? Number(payload.harga_promo) : Number(row.harga_promo || 0);
      const nextIsPromo =
        payload.is_promo !== undefined
          ? payload.is_promo
            ? 1
            : 0
          : payload.harga_promo !== undefined
            ? nextPromo > 0
              ? 1
              : 0
            : Number(row.is_promo || 0);
      const nextSnk = payload.snk_promo !== undefined ? String(payload.snk_promo || '') : String(row.snk_promo || '');

      updateStmt.run(nextHarga, nextPromo, nextIsPromo, nextSnk, botId, row.id);
      updatedProducts.push({
        ...row,
        harga: nextHarga,
        harga_promo: nextPromo,
        is_promo: nextIsPromo,
        snk_promo: nextSnk
      });
    }
  });
  runTx();

  return {
    ok: true,
    localOnly: true,
    previous,
    products: updatedProducts
  };
}

function localRecordPurchase(cfgOrBotId, payload = {}) {
  const db = getRawDb();
  if (!db) return { ok: false, error: 'Database server SQLite tidak tersedia.' };

  const botId = resolveTargetMirrorBotId(cfgOrBotId);
  const nowStr = new Date().toISOString();
  const trxId = String(payload.id || `BELI-LOCAL-${Date.now()}`).trim();
  const supplier = String(payload.supplier || 'Supplier').trim();
  const items = Array.isArray(payload.items) ? payload.items : [];
  const discount = Number(payload.discount || 0);
  const totalAmount = Number(payload.total_amount || payload.total || 0);
  const paymentStatus = String(payload.payment_status || 'lunas').toLowerCase();
  const dpAmount = Number(payload.dp_amount || 0);
  const isDebt = paymentStatus === 'utang' || paymentStatus === 'belum_lunas' || paymentStatus === 'tempo';
  const paidNow = isDebt ? Math.max(0, dpAmount) : totalAmount;
  const remainingDebt = isDebt ? Math.max(0, totalAmount - paidNow) : 0;
  const paymentMethod = String(payload.payment_method || 'Tunai').trim();
  const category = String(payload.category || 'Pembelian').trim();

  const itemSummary =
    items.map((it) => `${it.name || it.nama} (${it.qty || 1} ${it.unit || 'pcs'})`).join(', ') ||
    String(payload.keterangan || 'Pembelian barang');

  const runTx = db.transaction(() => {
    db.prepare(`
      INSERT OR REPLACE INTO sb_transaksi (
        bot_id, id, waktu, tipe, kategori, metode, keterangan,
        masuk, keluar, subjek, diskon, detail_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      botId,
      trxId,
      payload.receipt_date || nowStr,
      'pengeluaran',
      category,
      paymentMethod,
      itemSummary,
      paidNow,
      supplier,
      discount,
      JSON.stringify({ items, payment_status: paymentStatus, total_amount: totalAmount, dp_amount: dpAmount, local_only: true })
    );

    const findStockStmt = db.prepare(
      'SELECT * FROM sb_stok WHERE bot_id = ? AND LOWER(nama_barang) = LOWER(?) LIMIT 1'
    );
    const updateStockStmt = db.prepare(`
      UPDATE sb_stok
      SET masuk = ?, sisa_stok = ?, harga_beli_terbaru = ?, last_updated = ?
      WHERE bot_id = ? AND id = ?
    `);
    const insertStockStmt = db.prepare(`
      INSERT INTO sb_stok (
        bot_id, id, nama_barang, masuk, keluar, sisa_stok,
        harga_beli_terbaru, kategori, harga_jual_umum, harga_jual_reseller, last_updated
      ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 0, 0, ?)
    `);

    for (const it of items) {
      const itemName = String(it.name || it.nama || '').trim();
      const qty = Number(it.qty || 0);
      const unitPrice = Number(it.unit_price || 0);
      if (!itemName || qty <= 0) continue;

      const existing = findStockStmt.get(botId, itemName);
      if (existing) {
        updateStockStmt.run(
          Number(existing.masuk || 0) + qty,
          Number(existing.sisa_stok || 0) + qty,
          unitPrice > 0 ? unitPrice : Number(existing.harga_beli_terbaru || 0),
          nowStr,
          botId,
          existing.id
        );
      } else {
        const newStockId = `STK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        insertStockStmt.run(botId, newStockId, itemName, qty, qty, unitPrice, category, nowStr);
      }
    }

    if (isDebt && remainingDebt > 0) {
      db.prepare(`
        INSERT OR REPLACE INTO sb_utang (
          bot_id, id_pembelian, waktu, supplier, total_tagihan, dp, sisa_utang, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'belum_lunas')
      `).run(botId, trxId, payload.receipt_date || nowStr, supplier, totalAmount, paidNow, remainingDebt);
    }
  });
  runTx();

  return { ok: true, localOnly: true, id: trxId, remainingDebt };
}

function localExecuteCashierMutation(cfgOrBotId, payload = {}) {
  const db = getRawDb();
  if (!db) return { ok: false, error: 'Database server SQLite tidak tersedia.' };

  const botId = resolveTargetMirrorBotId(cfgOrBotId);
  const nowStr = new Date().toISOString();
  const action = String(payload.action || payload.tipe || 'pemasukan').toLowerCase();

  if (action === 'hapus' || action === 'delete') {
    const targetId = String(payload.id || payload.trx_id || '').trim();
    if (!targetId) return { ok: false, error: 'ID transaksi yang akan dihapus wajib diisi.' };
    const info = db.prepare('DELETE FROM sb_transaksi WHERE bot_id = ? AND id = ?').run(botId, targetId);
    db.prepare('DELETE FROM sb_piutang WHERE bot_id = ? AND id_penjualan = ?').run(botId, targetId);
    db.prepare('DELETE FROM sb_utang WHERE bot_id = ? AND id_pembelian = ?').run(botId, targetId);
    return { ok: true, localOnly: true, deleted: info.changes > 0, id: targetId };
  }

  const trxId = String(payload.id || `TRX-LOCAL-${Date.now()}`).trim();
  const amount = Number(payload.nominal || payload.amount || payload.total || 0);
  const isIncome = ['pemasukan', 'penjualan', 'masuk', 'income'].includes(action);
  const masuk = isIncome ? amount : 0;
  const keluar = isIncome ? 0 : amount;

  db.prepare(`
    INSERT OR REPLACE INTO sb_transaksi (
      bot_id, id, waktu, tipe, kategori, metode, keterangan,
      masuk, keluar, subjek, diskon, detail_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    botId,
    trxId,
    payload.waktu || nowStr,
    isIncome ? 'pemasukan' : 'pengeluaran',
    String(payload.kategori || (isIncome ? 'Penjualan' : 'Operasional')).trim(),
    String(payload.metode || 'Tunai').trim(),
    String(payload.keterangan || '').trim(),
    masuk,
    keluar,
    String(payload.subjek || payload.pelanggan || payload.supplier || '').trim(),
    Number(payload.diskon || 0),
    JSON.stringify({ ...payload, local_only: true })
  );

  return { ok: true, localOnly: true, id: trxId };
}

module.exports = {
  resolveStoreSupabaseConfig,
  hasStoreSupabaseConfig,
  getEffectiveStoreConfig,
  resolveTargetMirrorBotId,
  localUpdateProductPrice,
  localRecordPurchase,
  localExecuteCashierMutation,
  copyAutoReplyToBots: rules.copyAutoReplyToBots,
  listContacts,
  ...core,
  ...accounts,
  ...rules,
  ...logsAndQueue,
  ...messaging,
  ...supabaseMirror,
  ...pendingTransfers
};
