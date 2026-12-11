const { db, DEFAULT_BOT_ID, nowIso, normalizeBotId, toNumber, toBoolInt } = require('./core');
const { getBotConfig, listAccounts } = require('./accounts');

function normalizeSupabaseUrl(rawUrl = '') {
  return String(rawUrl || '').trim().replace(/\/+$/, '').toLowerCase();
}

function getAccountSupabaseCredentials(botId = DEFAULT_BOT_ID) {
  const targetId = String(botId || DEFAULT_BOT_ID).trim() || DEFAULT_BOT_ID;
  const cfg = getBotConfig(targetId, false) || {};

  const defaultUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const defaultKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const defaultEndpointId = String(process.env.SUPABASE_ENDPOINT_ID || 'utama').trim() || 'utama';

  const customUrl = String(cfg.supabase_url || '').trim().replace(/\/+$/, '');
  const customKey = String(cfg.supabase_anon_key || '').trim();
  const customEndpointId = String(cfg.supabase_endpoint_id || '').trim();

  const supabaseUrl = customUrl || defaultUrl;
  const supabaseAnonKey = customKey || defaultKey;
  const endpointId = customEndpointId || defaultEndpointId;
  const isCustom = Boolean(
    customUrl && normalizeSupabaseUrl(customUrl) !== normalizeSupabaseUrl(defaultUrl)
  );

  return {
    botId: targetId,
    supabaseUrl,
    supabaseAnonKey,
    endpointId,
    isCustom
  };
}

function resolveMirrorBotId(botId = DEFAULT_BOT_ID) {
  const targetId = String(botId || DEFAULT_BOT_ID).trim() || DEFAULT_BOT_ID;
  const targetCreds = getAccountSupabaseCredentials(targetId);
  const targetUrl = normalizeSupabaseUrl(targetCreds.supabaseUrl);

  if (!targetUrl) {
    return targetId || DEFAULT_BOT_ID;
  }

  const allAccounts = listAccounts();
  const sameProjectAccounts = allAccounts.filter(
    (acc) => normalizeSupabaseUrl(getAccountSupabaseCredentials(acc.id).supabaseUrl) === targetUrl
  );

  if (sameProjectAccounts.length === 0) {
    return targetId;
  }

  // Prioritaskan bot_utama jika memakai proyek Supabase yang sama; jika tidak, pakai akun pertama proyek tersebut
  const primaryAcc = sameProjectAccounts.find((acc) => acc.id === DEFAULT_BOT_ID) || sameProjectAccounts[0];
  return primaryAcc.id;
}

function getBotIdsBySupabaseUrl(rawUrl = '') {
  const cleanUrl = normalizeSupabaseUrl(rawUrl);
  const defaultUrl = normalizeSupabaseUrl(process.env.SUPABASE_URL || '');
  const targetUrl = cleanUrl || defaultUrl;
  const allAccounts = listAccounts();
  const matched = [];

  if (targetUrl) {
    for (const acc of allAccounts) {
      const accUrl = normalizeSupabaseUrl(getAccountSupabaseCredentials(acc.id).supabaseUrl);
      if (accUrl && accUrl === targetUrl) {
        matched.push(resolveMirrorBotId(acc.id));
      }
    }
  }

  return matched.length > 0 ? Array.from(new Set(matched)) : [DEFAULT_BOT_ID];
}

function normalizeMirrorRow(tableName, row = {}, botId = 'bot_utama') {
  const cleanBotId = normalizeBotId(botId);
  switch (tableName) {
    case 'products': {
      const parsedMaxPromo = (
        row.max_pemesanan_promo === null ||
        row.max_pemesanan_promo === undefined ||
        row.max_pemesanan_promo === ''
      )
        ? null
        : parseInt(row.max_pemesanan_promo, 10);

      return {
        bot_id: cleanBotId,
        id: String(row.id ?? '').trim(),
        nama: String(row.nama ?? '').trim(),
        harga: toNumber(row.harga, 0),
        is_promo: toBoolInt(row.is_promo),
        harga_promo: (row.harga_promo === null || row.harga_promo === undefined || row.harga_promo === '')
          ? 0
          : toNumber(row.harga_promo, 0),
        deskripsi: String(row.deskripsi ?? '').trim(),
        image: String(row.image ?? '').trim(),
        created_at: String(row.created_at ?? '').trim(),
        kategori: String(row.kategori ?? '').trim(),
        snk_promo: String(row.snk_promo ?? '').trim(),
        min_pemesanan_promo: Math.max(1, parseInt(row.min_pemesanan_promo, 10) || 1),
        max_pemesanan_promo: Number.isFinite(parsedMaxPromo) ? parsedMaxPromo : null
      };
    }
    case 'stok':
      return {
        bot_id: cleanBotId,
        id: String(row.id ?? row.nama_barang ?? '').trim(),
        nama_barang: String(row.nama_barang ?? '').trim(),
        masuk: toNumber(row.masuk, 0),
        keluar: toNumber(row.keluar, 0),
        sisa_stok: toNumber(row.sisa_stok, 0),
        harga_beli_terbaru: toNumber(row.harga_beli_terbaru, 0),
        kategori: String(row.kategori ?? '').trim(),
        harga_jual_umum: toNumber(row.harga_jual_umum, 0),
        harga_jual_reseller: toNumber(row.harga_jual_reseller, 0),
        last_updated: String(row.last_updated ?? '').trim(),
        harga_toko: typeof row.harga_toko === 'string'
          ? (row.harga_toko.trim() || '{}')
          : JSON.stringify(row.harga_toko && typeof row.harga_toko === 'object' ? row.harga_toko : {})
      };
    case 'transaksi':
      return {
        bot_id: cleanBotId,
        id: String(row.id ?? '').trim(),
        waktu: String(row.waktu ?? '').trim(),
        tipe: String(row.tipe ?? '').trim(),
        kategori: String(row.kategori ?? '').trim(),
        metode: String(row.metode ?? '').trim(),
        keterangan: String(row.keterangan ?? '').trim(),
        masuk: toNumber(row.masuk, 0),
        keluar: toNumber(row.keluar, 0),
        subjek: String(row.subjek ?? '').trim(),
        diskon: toNumber(row.diskon, 0),
        detail_json: typeof row.detail_json === 'string'
          ? (row.detail_json.trim() || '{}')
          : JSON.stringify(row.detail_json !== null && row.detail_json !== undefined ? row.detail_json : {}),
        catatan_revisi: String(row.catatan_revisi ?? '').trim(),
        keterangan_selesai: String(row.keterangan_selesai ?? '').trim()
      };
    case 'piutang':
      return {
        bot_id: cleanBotId,
        id_penjualan: String(row.id_penjualan ?? '').trim(),
        waktu: String(row.waktu ?? '').trim(),
        nama_pelanggan: String(row.nama_pelanggan ?? '').trim(),
        total_tagihan: toNumber(row.total_tagihan, 0),
        dp: toNumber(row.dp, 0),
        sisa_piutang: toNumber(row.sisa_piutang, 0),
        status: String(row.status ?? '').trim()
      };
    case 'utang':
      return {
        bot_id: cleanBotId,
        id_pembelian: String(row.id_pembelian ?? '').trim(),
        waktu: String(row.waktu ?? '').trim(),
        supplier: String(row.supplier ?? '').trim(),
        total_tagihan: toNumber(row.total_tagihan, 0),
        dp: toNumber(row.dp, 0),
        sisa_utang: toNumber(row.sisa_utang, 0),
        status: String(row.status ?? '').trim()
      };
    default:
      throw new Error(`Tabel mirror tidak dikenal: ${tableName}`);
  }
}

const MIRROR_UPSERT_STMTS = {
  products: db.prepare(`
    INSERT INTO sb_products (
      bot_id, id, nama, harga, is_promo, harga_promo, deskripsi, image, created_at,
      kategori, snk_promo, min_pemesanan_promo, max_pemesanan_promo
    ) VALUES (
      @bot_id, @id, @nama, @harga, @is_promo, @harga_promo, @deskripsi, @image, @created_at,
      @kategori, @snk_promo, @min_pemesanan_promo, @max_pemesanan_promo
    )
    ON CONFLICT(bot_id, id) DO UPDATE SET
      nama = excluded.nama,
      harga = excluded.harga,
      is_promo = excluded.is_promo,
      harga_promo = excluded.harga_promo,
      deskripsi = excluded.deskripsi,
      image = excluded.image,
      created_at = excluded.created_at,
      kategori = excluded.kategori,
      snk_promo = excluded.snk_promo,
      min_pemesanan_promo = excluded.min_pemesanan_promo,
      max_pemesanan_promo = excluded.max_pemesanan_promo
  `),
  stok: db.prepare(`
    INSERT INTO sb_stok (
      bot_id, id, nama_barang, masuk, keluar, sisa_stok, harga_beli_terbaru,
      kategori, harga_jual_umum, harga_jual_reseller, last_updated, harga_toko
    ) VALUES (
      @bot_id, @id, @nama_barang, @masuk, @keluar, @sisa_stok, @harga_beli_terbaru,
      @kategori, @harga_jual_umum, @harga_jual_reseller, @last_updated, @harga_toko
    )
    ON CONFLICT(bot_id, id) DO UPDATE SET
      nama_barang = excluded.nama_barang,
      masuk = excluded.masuk,
      keluar = excluded.keluar,
      sisa_stok = excluded.sisa_stok,
      harga_beli_terbaru = excluded.harga_beli_terbaru,
      kategori = excluded.kategori,
      harga_jual_umum = excluded.harga_jual_umum,
      harga_jual_reseller = excluded.harga_jual_reseller,
      last_updated = excluded.last_updated,
      harga_toko = excluded.harga_toko
  `),
  transaksi: db.prepare(`
    INSERT INTO sb_transaksi (
      bot_id, id, waktu, tipe, kategori, metode, keterangan, masuk, keluar,
      subjek, diskon, detail_json, catatan_revisi, keterangan_selesai
    ) VALUES (
      @bot_id, @id, @waktu, @tipe, @kategori, @metode, @keterangan, @masuk, @keluar,
      @subjek, @diskon, @detail_json, @catatan_revisi, @keterangan_selesai
    )
    ON CONFLICT(bot_id, id) DO UPDATE SET
      waktu = excluded.waktu,
      tipe = excluded.tipe,
      kategori = excluded.kategori,
      metode = excluded.metode,
      keterangan = excluded.keterangan,
      masuk = excluded.masuk,
      keluar = excluded.keluar,
      subjek = excluded.subjek,
      diskon = excluded.diskon,
      detail_json = excluded.detail_json,
      catatan_revisi = excluded.catatan_revisi,
      keterangan_selesai = excluded.keterangan_selesai
  `),
  piutang: db.prepare(`
    INSERT INTO sb_piutang (
      bot_id, id_penjualan, waktu, nama_pelanggan, total_tagihan, dp, sisa_piutang, status
    ) VALUES (
      @bot_id, @id_penjualan, @waktu, @nama_pelanggan, @total_tagihan, @dp, @sisa_piutang, @status
    )
    ON CONFLICT(bot_id, id_penjualan) DO UPDATE SET
      waktu = excluded.waktu,
      nama_pelanggan = excluded.nama_pelanggan,
      total_tagihan = excluded.total_tagihan,
      dp = excluded.dp,
      sisa_piutang = excluded.sisa_piutang,
      status = excluded.status
  `),
  utang: db.prepare(`
    INSERT INTO sb_utang (
      bot_id, id_pembelian, waktu, supplier, total_tagihan, dp, sisa_utang, status
    ) VALUES (
      @bot_id, @id_pembelian, @waktu, @supplier, @total_tagihan, @dp, @sisa_utang, @status
    )
    ON CONFLICT(bot_id, id_pembelian) DO UPDATE SET
      waktu = excluded.waktu,
      supplier = excluded.supplier,
      total_tagihan = excluded.total_tagihan,
      dp = excluded.dp,
      sisa_utang = excluded.sisa_utang,
      status = excluded.status
  `)
};

const MIRROR_PK_MAP = {
  products: { sqlTable: 'sb_products', pk: 'id' },
  stok: { sqlTable: 'sb_stok', pk: 'id' },
  transaksi: { sqlTable: 'sb_transaksi', pk: 'id' },
  piutang: { sqlTable: 'sb_piutang', pk: 'id_penjualan' },
  utang: { sqlTable: 'sb_utang', pk: 'id_pembelian' }
};

function extractMirrorPrimaryKeyValue(obj, pkField) {
  if (!obj || typeof obj !== 'object') return '';
  const raw = obj[pkField];
  if (raw === undefined || raw === null) return '';
  return String(raw).trim();
}

function applySupabaseWebhookEvent(payload = {}, botId = DEFAULT_BOT_ID) {
  const { type, table, record, old_record } = payload || {};
  const cleanTable = String(table || '').trim().toLowerCase().replace(/^public\./, '');
  const meta = MIRROR_PK_MAP[cleanTable];
  const upsertStmt = MIRROR_UPSERT_STMTS[cleanTable];
  if (!meta || !upsertStmt) return false;

  const targetBotId = resolveMirrorBotId(botId);
  const eventType = String(type || '').trim().toUpperCase();
  const ts = nowIso();

  const runEventTx = db.transaction(() => {
    if (eventType === 'DELETE') {
      const pkVal =
        extractMirrorPrimaryKeyValue(old_record, meta.pk) ||
        extractMirrorPrimaryKeyValue(record, meta.pk) ||
        extractMirrorPrimaryKeyValue(payload, meta.pk);

      if (pkVal) {
        db.prepare(`DELETE FROM ${meta.sqlTable} WHERE bot_id = ? AND ${meta.pk} = ?`).run(
          targetBotId,
          pkVal
        );
      } else if (cleanTable === 'stok') {
        const fallbackNama = String(
          (old_record && (old_record.nama_barang ?? old_record.nama)) ||
            (record && (record.nama_barang ?? record.nama)) ||
            ''
        ).trim();
        if (!fallbackNama) return false;
        db.prepare(
          'DELETE FROM sb_stok WHERE bot_id = ? AND (nama_barang = ? OR LOWER(TRIM(nama_barang)) = LOWER(?))'
        ).run(targetBotId, fallbackNama, fallbackNama);
      } else {
        return false;
      }
    } else if (eventType === 'INSERT' || eventType === 'UPDATE' || eventType === 'UPSERT') {
      const pkVal = extractMirrorPrimaryKeyValue(record, meta.pk);
      if (!pkVal) return false;

      let sourceRow = record;
      if (eventType === 'UPDATE') {
        const existingRow = db
          .prepare(`SELECT * FROM ${meta.sqlTable} WHERE bot_id = ? AND ${meta.pk} = ? LIMIT 1`)
          .get(targetBotId, pkVal);
        if (existingRow) {
          sourceRow = { ...existingRow, ...record };
        }
      }

      const normalized = normalizeMirrorRow(cleanTable, sourceRow);
      if (!normalized) return false;

      if (cleanTable === 'stok') {
        if (normalized.nama_barang) {
          db.prepare(
            'DELETE FROM sb_stok WHERE bot_id = ? AND (nama_barang = ? OR LOWER(TRIM(nama_barang)) = LOWER(?)) AND id != ?'
          ).run(targetBotId, normalized.nama_barang, normalized.nama_barang, normalized.id);
        } else {
          db.prepare("DELETE FROM sb_stok WHERE bot_id = ? AND nama_barang = '' AND id != ?").run(
            targetBotId,
            normalized.id
          );
        }
      }

      upsertStmt.run({ bot_id: targetBotId, ...normalized });
    } else {
      return false;
    }

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${meta.sqlTable} WHERE bot_id = ?`)
      .get(targetBotId);

    db.prepare(`
      INSERT INTO sb_sync_meta (bot_id, table_name, last_synced_at, row_count)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(bot_id, table_name) DO UPDATE SET
        last_synced_at = excluded.last_synced_at,
        row_count = excluded.row_count
    `).run(targetBotId, cleanTable, ts, Number(countRow?.cnt || 0));

    return true;
  });

  const eventOk = runEventTx();
  if (eventOk && cleanTable === 'transaksi') {
    setImmediate(() => {
      try {
        require('../services/secretaryTransferService')
          .processPendingSecretaryTransfers(targetBotId)
          .catch(() => {});
      } catch (_) {}
    });
  }
  return eventOk;
}

function replaceSupabaseMirrorTable(tableName, rows = [], botId = DEFAULT_BOT_ID) {
  const cleanTable = String(tableName || '').trim().toLowerCase().replace(/^public\./, '');
  const meta = MIRROR_PK_MAP[cleanTable];
  const upsertStmt = MIRROR_UPSERT_STMTS[cleanTable];
  if (!meta || !upsertStmt) return 0;

  const targetBotId = resolveMirrorBotId(botId);

  const tx = db.transaction((items) => {
    db.prepare(`DELETE FROM ${meta.sqlTable} WHERE bot_id = ?`).run(targetBotId);

    let normalizedRows = [];
    for (const raw of items) {
      const pkVal = extractMirrorPrimaryKeyValue(raw, meta.pk);
      if (!pkVal) continue;
      const normalized = normalizeMirrorRow(cleanTable, raw);
      if (!normalized) continue;
      normalizedRows.push(normalized);
    }

    // Khusus tabel stok: cegah bentrok UNIQUE INDEX idx_sb_stok_bot_nama jika ada nama_barang kembar di Supabase
    if (cleanTable === 'stok') {
      const dedupByNama = new Map();
      for (const row of normalizedRows) {
        const namaKey = row.nama_barang ? row.nama_barang.toLowerCase() : `__empty_id_${row.id}`;
        const prev = dedupByNama.get(namaKey);
        if (!prev) {
          dedupByNama.set(namaKey, row);
          continue;
        }

        const prevTs = Date.parse(prev.last_updated || '');
        const currTs = Date.parse(row.last_updated || '');
        const hasPrevTs = !Number.isNaN(prevTs);
        const hasCurrTs = !Number.isNaN(currTs);

        if (hasCurrTs && (!hasPrevTs || currTs >= prevTs)) {
          dedupByNama.set(namaKey, row);
        } else if (!hasPrevTs && !hasCurrTs) {
          // Jika keduanya tidak memiliki timestamp valid, ambil baris terakhir
          dedupByNama.set(namaKey, row);
        }
      }
      normalizedRows = Array.from(dedupByNama.values());
    }

    for (const normalized of normalizedRows) {
      upsertStmt.run({ bot_id: targetBotId, ...normalized });
    }

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${meta.sqlTable} WHERE bot_id = ?`)
      .get(targetBotId);
    const finalCount = Number(countRow?.cnt || 0);

    db.prepare(`
      INSERT INTO sb_sync_meta (bot_id, table_name, last_synced_at, row_count)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(bot_id, table_name) DO UPDATE SET
        last_synced_at = excluded.last_synced_at,
        row_count = excluded.row_count
    `).run(targetBotId, cleanTable, nowIso(), finalCount);

    return finalCount;
  });

  return tx(Array.isArray(rows) ? rows : []);
}

function isSupabaseMirrorInitialized(botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM sb_sync_meta WHERE bot_id = ?').get(targetBotId);
  return Number(row?.cnt || 0) >= 5;
}

function getMirrorProducts(botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  return db
    .prepare('SELECT * FROM sb_products WHERE bot_id = ? ORDER BY nama ASC')
    .all(targetBotId)
    .map((r) => ({
      ...r,
      is_promo: Boolean(r.is_promo)
    }));
}

function getMirrorStock(botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  return db
    .prepare('SELECT * FROM sb_stok WHERE bot_id = ? ORDER BY nama_barang ASC')
    .all(targetBotId)
    .map((r) => ({
      ...r,
      harga_toko: parseDetailJsonSafe(r.harga_toko || '{}')
    }));
}

function parseDetailJsonSafe(raw) {
  if (!raw) return [];
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return [];
  }
}

function getMirrorFinanceBundle(monthStartIso, botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  const monthTrx = db
    .prepare('SELECT id, waktu, tipe, kategori, metode, masuk, keluar, diskon FROM sb_transaksi WHERE bot_id = ? AND waktu >= ? ORDER BY waktu DESC')
    .all(targetBotId, monthStartIso);

  const recentTrx = db
    .prepare('SELECT * FROM sb_transaksi WHERE bot_id = ? ORDER BY waktu DESC LIMIT 50')
    .all(targetBotId)
    .map((r) => ({ ...r, detail_json: parseDetailJsonSafe(r.detail_json) }));

  const piutangRows = db.prepare('SELECT * FROM sb_piutang WHERE bot_id = ? ORDER BY waktu DESC').all(targetBotId);
  const utangRows = db.prepare('SELECT * FROM sb_utang WHERE bot_id = ? ORDER BY waktu DESC').all(targetBotId);

  return { monthTrx, recentTrx, piutangRows, utangRows };
}

function getMirrorTransaksiById(id, botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  const row = db
    .prepare('SELECT * FROM sb_transaksi WHERE bot_id = ? AND id = ? LIMIT 1')
    .get(targetBotId, String(id || ''));
  return row ? { ...row, detail_json: parseDetailJsonSafe(row.detail_json) } : null;
}

function getMirrorPiutangById(idPenjualan, botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  return (
    db
      .prepare('SELECT * FROM sb_piutang WHERE bot_id = ? AND id_penjualan = ? LIMIT 1')
      .get(targetBotId, String(idPenjualan || '')) || null
  );
}

function getMirrorTransaksiByDateRange(startIso, endIso, botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  return db
    .prepare('SELECT * FROM sb_transaksi WHERE bot_id = ? AND waktu >= ? AND waktu <= ? ORDER BY waktu ASC')
    .all(targetBotId, startIso, endIso)
    .map((r) => ({ ...r, detail_json: parseDetailJsonSafe(r.detail_json) }));
}

function getMirrorIncomingTransaksiRange(minIso, maxIso, botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  return db
    .prepare('SELECT id, waktu, tipe, kategori, metode, keterangan, masuk, subjek FROM sb_transaksi WHERE bot_id = ? AND masuk > 0 AND waktu >= ? AND waktu <= ? ORDER BY waktu DESC LIMIT 100')
    .all(targetBotId, minIso, maxIso);
}

function searchMirrorFinanceByTerms(terms = [], botId = DEFAULT_BOT_ID) {
  const targetBotId = resolveMirrorBotId(botId);
  const trxMap = new Map();
  const piutangMap = new Map();
  const utangMap = new Map();

  const stmtTrx = db.prepare(`
    SELECT * FROM sb_transaksi
    WHERE bot_id = ?
      AND (LOWER(id) LIKE ? OR LOWER(subjek) LIKE ? OR LOWER(keterangan) LIKE ?
       OR LOWER(kategori) LIKE ? OR LOWER(catatan_revisi) LIKE ? OR LOWER(keterangan_selesai) LIKE ?)
    ORDER BY waktu DESC
  `);
  const stmtPiutang = db.prepare(`
    SELECT * FROM sb_piutang
    WHERE bot_id = ?
      AND (LOWER(id_penjualan) LIKE ? OR LOWER(nama_pelanggan) LIKE ?)
    ORDER BY waktu DESC
  `);
  const stmtUtang = db.prepare(`
    SELECT * FROM sb_utang
    WHERE bot_id = ?
      AND (LOWER(id_pembelian) LIKE ? OR LOWER(supplier) LIKE ?)
    ORDER BY waktu DESC
  `);

  for (const term of terms) {
    const pat = `%${String(term || '').toLowerCase()}%`;
    for (const r of stmtTrx.all(targetBotId, pat, pat, pat, pat, pat, pat)) {
      trxMap.set(r.id, { ...r, detail_json: parseDetailJsonSafe(r.detail_json) });
    }
    for (const r of stmtPiutang.all(targetBotId, pat, pat)) {
      piutangMap.set(r.id_penjualan, r);
    }
    for (const r of stmtUtang.all(targetBotId, pat, pat)) {
      utangMap.set(r.id_pembelian, r);
    }
  }

  return {
    trxList: Array.from(trxMap.values()).sort((a, b) => String(b.waktu || '').localeCompare(String(a.waktu || ''))),
    piutangList: Array.from(piutangMap.values()),
    utangList: Array.from(utangMap.values())
  };
}

module.exports = { normalizeSupabaseUrl, getAccountSupabaseCredentials, resolveMirrorBotId, getBotIdsBySupabaseUrl, normalizeMirrorRow, extractMirrorPrimaryKeyValue, applySupabaseWebhookEvent, replaceSupabaseMirrorTable, isSupabaseMirrorInitialized, getMirrorProducts, getMirrorStock, parseDetailJsonSafe, getMirrorFinanceBundle, getMirrorTransaksiById, getMirrorPiutangById, getMirrorTransaksiByDateRange, getMirrorIncomingTransaksiRange, searchMirrorFinanceByTerms };
