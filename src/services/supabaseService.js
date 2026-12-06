const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const dbStore = require('../../database');
const { createMemoryCacheStore } = require('../state');
const {
  getWitaDateBounds,
  extractTargetDateWita,
  formatWitaDateTime,
  getWitaDayOnly,
  formatRupiah,
  normalizePhoneNumber
} = require('../utils/helpers');

// ============================================================================
// CACHE IN-MEMORY SUPABASE (MENGURANGI LATENSI & BEBAN QUERY BERULANG)
// ============================================================================
const CATALOG_TTL_MS = Math.max(
  5000,
  Number(process.env.CATALOG_CACHE_TTL_MS) || 60 * 1000
);

const clientPool = new Map(); // `${url}::${keyPrefix}` -> SupabaseClient
const catalogCache = createMemoryCacheStore(CATALOG_TTL_MS);
const stockCache = createMemoryCacheStore(2 * 60 * 1000);
const posRecapCache = createMemoryCacheStore(60 * 1000);

// ============================================================================
// HELPER RESOLUSI AKUN, CREDENTIALS & MIRROR SQLITE
// ============================================================================
function resolveBotId(cfgOrId) {
  if (typeof cfgOrId === 'string' && cfgOrId.trim()) {
    return cfgOrId.trim();
  }
  if (cfgOrId && typeof cfgOrId === 'object') {
    const id = cfgOrId.id || cfgOrId.bot_id || cfgOrId.botId;
    if (id && String(id).trim()) return String(id).trim();
  }
  return dbStore.DEFAULT_BOT_ID || 'bot_utama';
}

function getEffectiveBotConfig(cfgOrId) {
  const botId = resolveBotId(cfgOrId);
  const storedCfg =
    typeof dbStore.getAccountConfig === 'function'
      ? dbStore.getAccountConfig(botId)
      : typeof dbStore.getBotConfig === 'function'
        ? dbStore.getBotConfig(botId)
        : {};

  if (cfgOrId && typeof cfgOrId === 'object') {
    return { ...(storedCfg || {}), ...cfgOrId, id: botId };
  }
  return { ...(storedCfg || {}), id: botId };
}

function resolveMirrorBot(cfgOrId) {
  const botId = resolveBotId(cfgOrId);
  if (typeof dbStore.resolveMirrorBotId === 'function') {
    return dbStore.resolveMirrorBotId(botId) || botId;
  }
  return botId;
}

function unwrapRows(result) {
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.rows)) return result.rows;
  if (result && Array.isArray(result.data)) return result.data;
  return [];
}

function parseJsonSafe(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function normalizePhoneSafe(raw) {
  if (typeof normalizePhoneNumber === 'function') {
    return normalizePhoneNumber(raw);
  }
  if (typeof dbStore.normalizePhone === 'function') {
    return dbStore.normalizePhone(raw);
  }
  return String(raw || '').replace(/\D/g, '');
}

function resolveSupabaseCredentials(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const botId = resolveBotId(cfg);

  const dbCreds =
    typeof dbStore.getAccountSupabaseCredentials === 'function'
      ? dbStore.getAccountSupabaseCredentials(botId) || {}
      : {};

  const url = String(
    cfg.supabase_url ||
      dbCreds.supabaseUrl ||
      dbCreds.supabase_url ||
      process.env.SUPABASE_URL ||
      ''
  )
    .trim()
    .replace(/\/+$/, '');

  const key = String(
    cfg.supabase_service_role_key ||
      cfg.supabase_key ||
      cfg.supabase_anon_key ||
      dbCreds.supabaseServiceRoleKey ||
      dbCreds.supabaseKey ||
      dbCreds.supabaseAnonKey ||
      dbCreds.supabase_key ||
      dbCreds.supabase_anon_key ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      ''
  ).trim();

  return { botId, url, key };
}

function getSupabaseClient(cfgOrId = {}) {
  const { url, key } = resolveSupabaseCredentials(cfgOrId);
  if (!url || !key) return null;

  const poolKey = `${url}::${key.slice(0, 16)}`;
  if (clientPool.has(poolKey)) {
    return clientPool.get(poolKey);
  }

  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
  clientPool.set(poolKey, client);
  return client;
}

function isSupabaseConfigured(cfgOrId = {}) {
  const { botId, url, key } = resolveSupabaseCredentials(cfgOrId);
  if (url && key) return true;

  const mirrorBotId = resolveMirrorBot(botId);
  if (typeof dbStore.isSupabaseMirrorInitialized === 'function') {
    return Boolean(dbStore.isSupabaseMirrorInitialized(mirrorBotId));
  }
  return false;
}

function invalidateSupabaseCache(prefix = '') {
  if (!prefix) {
    catalogCache.flushAll();
    stockCache.flushAll();
    posRecapCache.flushAll();
    return;
  }
  if (prefix === 'catalog' || prefix === 'products') catalogCache.flushAll();
  if (prefix === 'stock' || prefix === 'stok') stockCache.flushAll();
  if (['pos', 'transaksi', 'piutang', 'utang', 'finance'].includes(prefix)) {
    posRecapCache.flushAll();
  }
}

// ============================================================================
// IDENTIFIKASI CABANG / BRAND TOKO
// ============================================================================
function resolveStoreFilter(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const explicit = String(cfg.supabase_store_filter || '').trim();
  if (explicit) return explicit;

  const rawName = `${cfg.store_name || ''} ${cfg.account_name || ''}`.toLowerCase();
  if (rawName.includes('muflih')) return 'Muflih Print';
  if (rawName.includes('vi printing') || rawName.includes('viprinting')) return 'Vi Printing';
  if (rawName.includes('blimi')) return 'Blimi';
  return '';
}

function matchesStoreFilter(rowStoreValue, storeFilter) {
  if (!storeFilter) return true;
  const rowVal = String(rowStoreValue || '').trim().toLowerCase();
  if (!rowVal || rowVal === 'semua' || rowVal === 'all') return true;
  return rowVal.includes(storeFilter.toLowerCase());
}

function getTableNames(cfg = {}) {
  return {
    products: String(
      cfg.supabase_catalog_table || process.env.SUPABASE_CATALOG_TABLE || 'products'
    ).trim(),
    stok: String(
      cfg.supabase_stock_table || process.env.SUPABASE_STOCK_TABLE || 'stok'
    ).trim(),
    transaksi: String(
      cfg.supabase_transaction_table || process.env.SUPABASE_TRANSACTION_TABLE || 'transaksi'
    ).trim(),
    piutang: String(
      cfg.supabase_receivable_table || process.env.SUPABASE_RECEIVABLE_TABLE || 'piutang'
    ).trim(),
    utang: String(
      cfg.supabase_payable_table || process.env.SUPABASE_PAYABLE_TABLE || 'utang'
    ).trim()
  };
}

// ============================================================================
// SINKRONISASI MANUAL SUPABASE -> SQLITE MIRROR LOKAL
// ============================================================================
async function fetchRemoteTableRows(supabase, tableName, maxTotalRows = 50000, pageSize = 1000) {
  const safePageSize = Math.min(1000, Math.max(100, Number(pageSize) || 1000));
  const orderCol = ['transaksi', 'piutang', 'utang'].includes(tableName)
    ? 'waktu'
    : tableName === 'products'
      ? 'nama'
      : tableName === 'stok'
        ? 'nama_barang'
        : '';
  const ascending = !['transaksi', 'piutang', 'utang'].includes(tableName);
  const useDeterministicOrder = (useOrder) => {
    return async () => {
      const allRows = [];
      let offset = 0;
      while (allRows.length < maxTotalRows) {
        const from = offset;
        const to = Math.min(offset + safePageSize - 1, maxTotalRows - 1);
        let query = supabase.from(tableName).select('*').range(from, to);
        if (useOrder && orderCol) {
          query = query.order(orderCol, { ascending, nullsFirst: false });
          if (tableName === 'transaksi') query = query.order('id', { ascending: false });
        }
        const { data, error } = await query;
        if (error) return { ok: false, rows: allRows, error: error.message };
        const batch = Array.isArray(data) ? data : [];
        allRows.push(...batch);
        if (batch.length < safePageSize) break;
        offset += safePageSize;
      }
      return { ok: true, rows: allRows, error: null };
    };
  };
  try {
    let res = await useDeterministicOrder(true)();
    if (!res.ok && orderCol) {
      res = await useDeterministicOrder(false)();
    }
    return res;
  } catch (err) {
    return { ok: false, rows: [], error: err.message };
  }
}

const LOCAL_PRODUCT_IMG_ROOT = path.join(__dirname, '../../data/product-images');

function getProductImageCacheDir(mirrorBotId = 'bot_utama') {
  const safeBotDir = String(mirrorBotId || 'bot_utama').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(LOCAL_PRODUCT_IMG_ROOT, safeBotDir);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function guessImageExtension(rawSource = '', contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('png')) return '.png';
  if (ct.includes('webp')) return '.webp';
  if (ct.includes('gif')) return '.gif';

  const cleanUrl = String(rawSource || '').split('?')[0].toLowerCase();
  const extMatch = cleanUrl.match(/\.(jpg|jpeg|png|webp|gif)$/);
  if (extMatch) return extMatch[0] === '.jpeg' ? '.jpg' : extMatch[0];
  return '.jpg';
}

async function downloadProductImageBuffer(supabase, cfg, rawImage) {
  const source = String(rawImage || '').trim();
  if (!source) return null;

  // 1. Jika sumber berupa Data URL Base64
  if (source.startsWith('data:image/')) {
    const match = source.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return null;
    return {
      buffer: Buffer.from(match[2], 'base64'),
      ext: guessImageExtension('', match[1])
    };
  }

  // 2. Jika sumber berupa URL HTTP/HTTPS (public URL / signed URL Supabase)
  if (/^https?:\/\//i.test(source)) {
    try {
      const res = await fetch(source, { signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) {
          return {
            buffer: buf,
            ext: guessImageExtension(source, res.headers.get('content-type'))
          };
        }
      }
    } catch (_) {}

    // Fallback jika bucket Supabase Storage bersifat private
    const sbStorageMatch = source.match(
      /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/i
    );
    if (supabase && sbStorageMatch) {
      const bucket = decodeURIComponent(sbStorageMatch[1]);
      const objPath = decodeURIComponent(sbStorageMatch[2].split('?')[0]);
      const { data, error } = await supabase.storage.from(bucket).download(objPath);
      if (!error && data) {
        const buf = Buffer.from(await data.arrayBuffer());
        if (buf.length > 0) {
          return { buffer: buf, ext: guessImageExtension(objPath, data.type) };
        }
      }
    }
    return null;
  }

  // 3. Jika kolom image berisi path relatif bucket Storage (mis. "katalog/AD01.jpg")
  if (supabase) {
    const defaultBucket = String(
      cfg.supabase_storage_bucket || process.env.SUPABASE_STORAGE_BUCKET || 'products'
    ).trim();
    const cleanRel = source.replace(/^\/+/, '');
    const { data, error } = await supabase.storage.from(defaultBucket).download(cleanRel);
    if (!error && data) {
      const buf = Buffer.from(await data.arrayBuffer());
      if (buf.length > 0) {
        return { buffer: buf, ext: guessImageExtension(cleanRel, data.type) };
      }
    }
  }

  return null;
}

function extractProductImageUrls(row = {}, extraRaw = {}) {
  const candidates = [
    row.images,
    row.galeri,
    row.gallery,
    row.foto_produk,
    row.image,
    row.foto,
    row.gambar,
    extraRaw.images,
    extraRaw.galeri,
    extraRaw.gallery,
    extraRaw.image,
    extraRaw.foto
  ];

  const urls = [];
  const pushUrl = (val) => {
    const clean = String(val || '').trim();
    if (clean && !urls.includes(clean)) {
      urls.push(clean);
    }
  };

  for (const raw of candidates) {
    if (!raw) continue;
    if (Array.isArray(raw)) {
      raw.forEach(pushUrl);
      continue;
    }

    const str = String(raw).trim();
    if (!str) continue;

    if (str.startsWith('data:image/')) {
      pushUrl(str);
      continue;
    }

    // Jika berupa JSON array: ["https://...", "https://..."]
    if (str.startsWith('[') && str.endsWith(']')) {
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) {
          parsed.forEach(pushUrl);
          continue;
        }
      } catch (_) {}
    }

    // Jika berupa format array PostgreSQL: {"https://...","https://..."}
    if (str.startsWith('{') && str.endsWith('}')) {
      str
        .slice(1, -1)
        .split(',')
        .map((s) => s.replace(/^"+|"+$/g, '').trim())
        .forEach(pushUrl);
      continue;
    }

    // Jika beberapa URL dipisahkan baris baru, titik koma, atau koma sebelum http
    const splitUrls = str.split(/[\n;]+|,\s*(?=https?:\/\/)/i);
    for (const part of splitUrls) {
      pushUrl(part);
    }
  }

  return urls;
}

async function cacheSingleProductImages(supabase, cfg, mirrorBotId, row = {}) {
  const extraRaw = parseJsonSafe(row.raw_json, {});
  const remoteUrls = extractProductImageUrls(row, extraRaw);
  if (!remoteUrls.length) return [];

  const cacheDir = getProductImageCacheDir(mirrorBotId);
  const slugBase = String(row.id ?? row.nama ?? 'item')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 40);

  const existingFiles = fs.readdirSync(cacheDir);
  const keptPrefixes = new Set();
  const localPaths = [];

  for (let idx = 0; idx < remoteUrls.length; idx++) {
    const rawUrl = remoteUrls[idx];
    const urlHash = crypto.createHash('md5').update(rawUrl).digest('hex').slice(0, 10);
    const prefix = `${slugBase}_${idx}_${urlHash}`;
    keptPrefixes.add(prefix);

    const alreadyCached = existingFiles.find((f) => f.startsWith(`${prefix}.`));
    if (alreadyCached) {
      localPaths.push(path.join(cacheDir, alreadyCached));
      continue;
    }

    const downloaded = await downloadProductImageBuffer(supabase, cfg, rawUrl);
    if (downloaded && downloaded.buffer?.length) {
      const targetPath = path.join(cacheDir, `${prefix}${downloaded.ext}`);
      fs.writeFileSync(targetPath, downloaded.buffer);
      localPaths.push(targetPath);
    }
  }

  // Bersihkan file lama yang sudah tidak dipakai produk ini
  for (const oldFile of existingFiles) {
    if (oldFile.startsWith(`${slugBase}_`)) {
      const stillUsed = [...keptPrefixes].some((p) => oldFile.startsWith(`${p}.`));
      if (!stillUsed) {
        try {
          fs.unlinkSync(path.join(cacheDir, oldFile));
        } catch (_) {}
      }
    }
  }

  return localPaths;
}

async function syncAllProductImagesToLocal(supabase, cfg, mirrorBotId, rows = []) {
  const enriched = [];
  for (const row of rows) {
    const localPaths = await cacheSingleProductImages(supabase, cfg, mirrorBotId, row);
    enriched.push({
      ...row,
      local_image_path: localPaths[0] || '',
      local_image_paths: JSON.stringify(localPaths)
    });
  }
  return enriched;
}

async function syncSupabaseTableToLocal(cfgOrId = {}, logicalTable = 'products') {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, table: logicalTable, count: 0, error: 'Kredensial Supabase belum diatur.' };
  }

  const tables = getTableNames(cfg);
  const remoteTableName = tables[logicalTable] || logicalTable;
  const fetched = await fetchRemoteTableRows(supabase, remoteTableName, 50000, 1000);

  if (!fetched.ok) {
    return { ok: false, table: logicalTable, count: 0, error: fetched.error };
  }

  let rowsToSave = fetched.rows;
  if (logicalTable === 'products') {
    rowsToSave = await syncAllProductImagesToLocal(supabase, cfg, mirrorBotId, fetched.rows);
  }

  let savedCount = rowsToSave.length;
  if (typeof dbStore.replaceSupabaseMirrorTable === 'function') {
    savedCount = dbStore.replaceSupabaseMirrorTable(logicalTable, rowsToSave, mirrorBotId);
  }

  invalidateSupabaseCache(logicalTable);
  return { ok: true, table: logicalTable, count: savedCount, rows: rowsToSave };
}

async function syncAllSupabaseTablesToLocal(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const botId = resolveBotId(cfg);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);

  if (!supabase) {
    return {
      ok: false,
      botId,
      error: 'Konfigurasi Supabase (URL & Key) belum tersedia untuk akun ini.'
    };
  }

  const targetTables = ['products', 'stok', 'transaksi', 'piutang', 'utang'];
  const summary = {};
  let totalRows = 0;
  let successTables = 0;

  for (const tbl of targetTables) {
    const res = await syncSupabaseTableToLocal(cfg, tbl);
    if (res.ok) {
      summary[tbl] = res.count;
      totalRows += res.count;
      successTables += 1;
    } else {
      summary[tbl] = 0;
    }
  }

  invalidateSupabaseCache();
  const syncedAt = new Date().toISOString();

  if (typeof dbStore.updateBotConfig === 'function') {
    try {
      dbStore.updateBotConfig(botId, { last_synced_at: syncedAt });
    } catch (_) {}
  }

  return {
    ok: successTables > 0,
    botId,
    mirrorBotId,
    syncedAt,
    totalRows,
    tables: summary,
    message:
      successTables > 0
        ? `Sinkronisasi Supabase selesai (${totalRows} baris dari ${successTables} tabel).`
        : 'Gagal menyinkronkan tabel dari Supabase. Periksa URL, Key, dan nama tabel.'
  };
}

function isViPrintingStore(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const raw = [resolveStoreFilter(cfg), cfg.store_name || '', cfg.account_name || ''].join(' ').toLowerCase();
  return raw.includes('vi printing') || raw.includes('viprinting');
}
function getLocalPriceAdjustmentsConfig(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const rawStr = typeof cfg.price_adjustments_json === 'string' ? cfg.price_adjustments_json.trim() : '';
  const parsed = parseJsonSafe(cfg.price_adjustments_json, null);
  const hasSaved = Boolean(rawStr && rawStr !== '{}' && parsed && typeof parsed === 'object');
  if (!hasSaved && isViPrintingStore(cfg)) {
    return { rules: [{ id: 'default_vi_undangan', name: 'Penyesuaian Katalog Vi Printing (Undangan -Rp500)', enabled: true, targetType: 'category', targetValue: 'undangan, premium', adjustType: 'subtract', amount: 500, applyTo: 'both' }], productOverrides: {} };
  }
  return { rules: Array.isArray(parsed?.rules) ? parsed.rules : [], productOverrides: parsed?.productOverrides && typeof parsed.productOverrides === 'object' ? parsed.productOverrides : {} };
}
function matchPricingRuleTarget(rule, rowName, rowCategory, rowId) {
  const tType = String(rule?.targetType || 'all').toLowerCase();
  if (tType === 'all') return true;
  const tokens = String(rule?.targetValue || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (!tokens.length) return false;
  if (tType === 'category') { const c = rowCategory.toLowerCase(); return tokens.some((t) => c.includes(t)); }
  if (tType === 'product') { const n = rowName.toLowerCase(), idStr = String(rowId ?? '').toLowerCase(); return tokens.some((t) => n === t || n.includes(t) || (idStr && idStr === t)); }
  return false;
}
function applyNumericAdjustment(baseVal, rule) {
  const val = Number(baseVal) || 0, amt = Number(rule?.amount) || 0, mode = String(rule?.adjustType || 'subtract').toLowerCase();
  if (mode === 'set_price') return Math.max(0, amt);
  if (val <= 0) return 0;
  if (mode === 'subtract') return Math.max(0, val - amt);
  if (mode === 'add') return Math.max(0, val + amt);
  if (mode === 'percent_discount') return Math.max(0, Math.round(val * (1 - amt / 100)));
  if (mode === 'percent_markup') return Math.max(0, Math.round(val * (1 + amt / 100)));
  return val;
}
function normalizeProductRow(row = {}, cfgOrId = {}) {
  const extraRaw = parseJsonSafe(row.raw_json, {});
  const rawCategory = String(row.kategori || row.category || 'Umum').trim();
  const rawName = String(row.nama || row.nama_produk || row.name || '').trim();
  const dbPrice = Number(row.harga ?? row.harga_satuan ?? row.harga_jual ?? row.price ?? 0) || 0;
  const dbIsPromo = Boolean(row.is_promo && Number(row.is_promo) !== 0);
  const dbPromoPrice = Number(row.harga_promo ?? 0) || 0;
  const dbPromoTerms = String(row.snk_promo || '').trim();
  const dbMinPromoOrder = Math.max(1, Number(row.min_pemesanan_promo ?? 1) || 1);
  const maxPromoRaw = row.max_pemesanan_promo;
  const dbMaxPromoOrder = maxPromoRaw !== null && maxPromoRaw !== undefined && maxPromoRaw !== '' ? Number(maxPromoRaw) : null;
  const adjCfg = getLocalPriceAdjustmentsConfig(cfgOrId);
  const ov = adjCfg.productOverrides[String(row.id ?? '')] || adjCfg.productOverrides[rawName.toLowerCase()] || null;
  const matchedRules = (adjCfg.rules || []).filter((r) => r && r.enabled !== false && matchPricingRuleTarget(r, rawName, rawCategory, row.id));
  let finalPrice = dbPrice;
  if (ov && ov.customPrice !== null && ov.customPrice !== undefined && ov.customPrice !== '' && Number(ov.customPrice) >= 0) { finalPrice = Number(ov.customPrice); }
  else { for (const r of matchedRules) { if ((r.applyTo || 'both') !== 'promo_only') finalPrice = applyNumericAdjustment(finalPrice, r); } }
  let isPromo = dbIsPromo, promoPrice = dbPromoPrice, promoTerms = dbPromoTerms, minPromoOrder = dbMinPromoOrder, maxPromoOrder = dbMaxPromoOrder;
  const pMode = String(ov?.promoMode || 'inherit').toLowerCase();
  if (pMode === 'disable') { isPromo = false; promoPrice = 0; }
  else if (pMode === 'override') { isPromo = true; promoPrice = Number(ov.promoPrice ?? dbPromoPrice) || 0; minPromoOrder = Math.max(1, Number(ov.minPromoOrder ?? dbMinPromoOrder) || 1); maxPromoOrder = ov.maxPromoOrder !== null && ov.maxPromoOrder !== undefined && ov.maxPromoOrder !== '' ? Number(ov.maxPromoOrder) : null; promoTerms = ov.promoTerms !== undefined ? String(ov.promoTerms).trim() : dbPromoTerms; }
  else if (isPromo && promoPrice > 0) { for (const r of matchedRules) { if ((r.applyTo || 'both') !== 'normal_only') promoPrice = applyNumericAdjustment(promoPrice, r); } }
  const remoteImages = extractProductImageUrls(row, extraRaw);
  const storedLocalArray = Array.isArray(row.local_image_paths)
    ? row.local_image_paths
    : Array.isArray(extraRaw.local_image_paths)
      ? extraRaw.local_image_paths
      : row.local_image_path || extraRaw.local_image_path
        ? [row.local_image_path || extraRaw.local_image_path]
        : [];

  const validLocalImages = storedLocalArray
    .map((p) => String(p || '').trim())
    .filter((p) => p && fs.existsSync(p));

  const effectiveImages = validLocalImages.length > 0 ? validLocalImages : remoteImages;

  return {
    id: row.id ?? null,
    name: String(row.nama || row.nama_produk || row.name || '').trim(),
    category: String(row.kategori || row.category || 'Umum').trim(),
    price: finalPrice,
    isPromo,
    promoPrice,
    dbPrice, dbIsPromo, dbPromoPrice, dbPromoTerms, dbMinPromoOrder, dbMaxPromoOrder,
    priceDiff: finalPrice - dbPrice, appliedRules: matchedRules.map((r) => r.name || r.id), hasProductOverride: Boolean(ov),
    promoTerms, minPromoOrder, maxPromoOrder,
    storePrice: Number(row.harga_toko ?? row.harga_reseller ?? 0) || 0,
    unit: String(row.satuan || row.unit || 'pcs').trim(),
    minOrder: Number(row.min_order ?? row.minimal_order ?? 1) || 1,
    store: String(row.toko || row.cabang || row.store || '').trim(),
    description: String(row.deskripsi || row.keterangan || row.description || '').trim(),
    image: effectiveImages[0] || '',
    images: effectiveImages,
    remoteImages,
    localImagePaths: validLocalImages,
    isActive: row.aktif !== false && row.is_active !== false && row.aktif !== 0
  };
}

async function getCatalogProducts(cfgOrId = {}, options = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const storeFilter = options.ignoreStoreFilter ? '' : resolveStoreFilter(cfg);
  const cacheKey = `${mirrorBotId}:products:${storeFilter || 'ALL'}`;

  if (!options.forceRefresh) {
    const cached = catalogCache.get(cacheKey);
    if (cached) return cached;
  }

  let rawRows = [];

  if (options.forceRefresh) {
    const synced = await syncSupabaseTableToLocal(cfg, 'products');
    if (synced.ok) rawRows = synced.rows;
  }

  if (rawRows.length === 0 && typeof dbStore.getMirrorProducts === 'function') {
    const isInit =
      typeof dbStore.isSupabaseMirrorInitialized === 'function'
        ? dbStore.isSupabaseMirrorInitialized(mirrorBotId)
        : false;
    const mirrorRows = unwrapRows(dbStore.getMirrorProducts(mirrorBotId));

    if (mirrorRows.length > 0 || isInit) {
      rawRows = mirrorRows;
    } else {
      const synced = await syncSupabaseTableToLocal(cfg, 'products');
      if (synced.ok) rawRows = synced.rows;
    }
  } else if (rawRows.length === 0) {
    const supabase = getSupabaseClient(cfg);
    if (supabase) {
      const tables = getTableNames(cfg);
      const fetched = await fetchRemoteTableRows(supabase, tables.products, 500);
      if (fetched.ok) rawRows = fetched.rows;
    }
  }

  const normalized = rawRows
    .map((row) => normalizeProductRow(row, cfg))
    .filter((item) => item.name && item.isActive && matchesStoreFilter(item.store, storeFilter));

  catalogCache.set(cacheKey, normalized);
  return normalized;
}

async function searchCatalogProducts(cfgOrId = {}, queryText = '', limit = 15) {
  const products = await getCatalogProducts(cfgOrId);
  if (!products.length) return [];

  const STOPWORDS = new Set([
    'cek', 'periksa', 'lihat', 'tampilkan', 'kirim', 'kirimkan', 'cari', 'info',
    'data', 'daftar', 'list', 'katalog', 'semua', 'seluruh', 'lengkap', 'produk',
    'barang', 'item', 'harga', 'promo', 'berapa', 'ada', 'yang', 'di', 'ke',
    'dari', 'untuk', 'tolong', 'dong', 'ya', 'kak', 'min', 'admin', 'pak', 'bu'
  ]);

  const rawTokens = String(queryText || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

  const tokens = [...rawTokens];
  for (let i = 0; i < rawTokens.length - 1; i++) {
    if (/^[a-z]+$/.test(rawTokens[i]) && /^\d+$/.test(rawTokens[i + 1])) {
      tokens.push(`${rawTokens[i]}${rawTokens[i + 1]}`);
    }
  }

  if (tokens.length === 0) {
    return products.slice(0, limit);
  }

  const scored = [];
  for (const p of products) {
    const nameLower = String(p.name || p.nama || '').toLowerCase();
    const nameCompact = nameLower.replace(/[^a-z0-9]/g, '');
    const catLower = String(p.category || p.kategori || '').toLowerCase();
    const descLower = String(p.description || p.deskripsi || '').toLowerCase();

    let score = 0;
    for (const t of tokens) {
      if (nameCompact === t || nameLower === t) score += 100;
      else if (nameCompact.startsWith(t) || nameLower.startsWith(t)) score += 60;
      else if (nameCompact.includes(t) || nameLower.includes(t)) score += 40;
      else if (catLower.includes(t)) score += 25;
      else if (descLower.includes(t)) score += 10;
    }

    if (score > 0) scored.push({ p, score });
  }

  if (scored.length === 0) {
    return products.slice(0, limit);
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.p);
}

async function formatCatalogContextForAI(cfgOrId = {}, queryText = '', limitOrOptions = 15) {
  const opts =
    typeof limitOrOptions === 'object' && limitOrOptions !== null
      ? limitOrOptions
      : { limit: Number(limitOrOptions) || 15 };

  const allProducts = await getCatalogProducts(cfgOrId);
  if (!allProducts.length) return '';

  const combinedSearchQuery = [queryText, opts.recentContextText || '']
    .filter(Boolean)
    .join(' ');

  const isAllCompact = Boolean(opts.allCompact);
  const items = isAllCompact
    ? allProducts
    : await searchCatalogProducts(cfgOrId, combinedSearchQuery, opts.limit || 15);

  if (!items.length) return '';

  const lines = items.map((p) => {
    const name = String(p.name || p.nama || '-').trim();
    const category = String(p.category || p.kategori || '').trim();
    const price = Number(p.price ?? p.harga ?? 0);
    const isPromo = Boolean(p.isPromo ?? p.is_promo);
    const promoPrice = Number(p.promoPrice ?? p.harga_promo ?? 0);
    const snkPromo = String(p.promoTerms || p.snk_promo || '').trim();
    const minPromo = Number(p.minPromoOrder ?? 1) || 1;
    const maxPromo = p.maxPromoOrder !== null && p.maxPromoOrder !== undefined ? Number(p.maxPromoOrder) : null;
    const desc = String(p.description || p.deskripsi || '')
      .replace(/\s+/g, ' ')
      .trim();

    const promoRules = [];
    if (minPromo > 1) promoRules.push(`wajib ${minPromo} pcs pertama harga normal, promo berlaku di atas ${minPromo} pcs`);
    if (maxPromo && maxPromo > 0) promoRules.push(`maks. promo ${maxPromo} pcs`);
    if (snkPromo) promoRules.push(snkPromo);

    const catTag = category ? ` [${category}]` : '';
    const priceTag = price > 0 ? `Umum: ${formatRupiah(price)}` : 'Harga: Hubungi Admin';
    const promoTag =
      isPromo && promoPrice > 0
        ? ` | Promo: ${formatRupiah(promoPrice)}${promoRules.length ? ` (${promoRules.join('; ')})` : ''}`
        : '';
    const imgCount = Array.isArray(p.images) ? p.images.length : p.image ? 1 : 0;
    const photoTag = imgCount > 0 ? ` | Foto: ${imgCount} gambar` : '';

    if (isAllCompact) {
      return `• ${name}${catTag} — ${priceTag}${promoTag}${photoTag}`;
    }

    const descTag = desc ? ` | Spek: ${desc.slice(0, 140)}` : '';
    return `• ${name}${catTag}: ${priceTag}${promoTag}${photoTag}${descTag}`;
  });

  return `DATA KATALOG & HARGA PRODUK (${items.length} dari ${allProducts.length} produk):\n${lines.join('\n')}`;
}

async function getLiveCatalogSection(cfgOrId = {}, queryText = '', maxItems = 20) {
  return formatCatalogContextForAI(cfgOrId, queryText, maxItems);
}

async function buildDirectCatalogReply(cfgOrId = {}, options = {}) {
  const products = await getCatalogProducts(cfgOrId);
  if (!products.length) {
    return 'Data produk di database lokal masih kosong. Jalankan perintah *!ai sync* terlebih dahulu untuk menarik data dari Supabase.';
  }

  const nameAndPriceOnly = Boolean(options.nameAndPriceOnly);
  const lines = products.map((p, idx) => {
    const name = String(p.name || '-').trim();
    const priceStr = p.price > 0 ? formatRupiah(p.price) : 'Hubungi Admin';
    const promoStr =
      p.isPromo && p.promoPrice > 0
        ? ` | Promo: ${formatRupiah(p.promoPrice)}${
            !nameAndPriceOnly && p.promoTerms ? ` (${p.promoTerms})` : ''
          }`
        : '';

    if (nameAndPriceOnly) {
      return `${idx + 1}. *${name}*: ${priceStr}${promoStr}`;
    }

    const catTag = p.category ? ` [${p.category}]` : '';
    return `${idx + 1}. *${name}*${catTag} – Umum: ${priceStr}${promoStr}`;
  });

  const modeLabel = nameAndPriceOnly ? 'nama & harga' : 'lengkap';
  return `Siap Bos, berikut daftar *${products.length} produk* (${modeLabel}) di katalog saat ini:\n\n${lines.join('\n')}`;
}

async function calculateCatalogOrder(cfgOrId = {}, orderItems = []) {
  const allProducts = await getCatalogProducts(cfgOrId);
  if (!allProducts.length) {
    return {
      ok: false,
      error: 'Data katalog di database lokal masih kosong. Jalankan perintah sinkronisasi terlebih dahulu.'
    };
  }

  const resolvedItems = [];
  const notFoundNames = [];

  for (const rawItem of orderItems) {
    const rawName = String(rawItem?.nama || rawItem?.name || '').trim();
    const qty = Math.max(1, parseInt(rawItem?.qty ?? rawItem?.jumlah ?? 0, 10) || 0);
    if (!rawName || qty <= 0) continue;

    const qLower = rawName.toLowerCase();
    const qCompact = qLower.replace(/[^a-z0-9]/g, '');

    let product =
      allProducts.find((p) => p.name.toLowerCase() === qLower) ||
      allProducts.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === qCompact) ||
      null;

    if (!product) {
      const partials = allProducts.filter((p) => p.name.toLowerCase().includes(qLower));
      if (partials.length >= 1) {
        product = partials[0];
      }
    }

    if (!product) {
      notFoundNames.push(rawName);
      continue;
    }

    resolvedItems.push({ product, qty });
  }

  if (resolvedItems.length === 0) {
    return {
      ok: false,
      notFoundNames,
      error:
        notFoundNames.length > 0
          ? `Produk "${notFoundNames.join(', ')}" tidak ditemukan di katalog.`
          : 'Produk dan jumlah pesanan belum disebutkan.'
    };
  }

  // Hitung rincian per item mengikuti rumus hitungDetailPromo web katalog
  const breakdown = [];
  let grandTotal = 0;

  for (let idx = 0; idx < resolvedItems.length; idx++) {
    const { product, qty } = resolvedItems[idx];
    const batasMinNormal = product.minPromoOrder && product.minPromoOrder > 1 ? product.minPromoOrder : 0;

    const totalKategoriQty = resolvedItems
      .filter((entry) => entry.product.category === product.category)
      .reduce((sum, entry) => sum + entry.qty, 0);

    let qtyKategoriSebelumnya = 0;
    for (let i = 0; i < idx; i++) {
      if (resolvedItems[i].product.category === product.category) {
        qtyKategoriSebelumnya += resolvedItems[i].qty;
      }
    }

    let qtyPromo = 0;
    let qtyNormal = 0;

    if (product.isPromo && product.promoPrice > 0 && totalKategoriQty > batasMinNormal) {
      const sisaBatasNormal = Math.max(0, batasMinNormal - qtyKategoriSebelumnya);
      qtyNormal = Math.min(qty, sisaBatasNormal);
      const potensiQtyPromo = qty - qtyNormal;

      if (product.maxPromoOrder !== null && product.maxPromoOrder > 0) {
        qtyPromo = Math.min(potensiQtyPromo, product.maxPromoOrder);
        qtyNormal += potensiQtyPromo - qtyPromo;
      } else {
        qtyPromo = potensiQtyPromo;
      }
    } else {
      qtyNormal = qty;
    }

    const subtotalPromo = qtyPromo * product.promoPrice;
    const subtotalNormal = qtyNormal * product.price;
    const subtotal = subtotalPromo + subtotalNormal;
    grandTotal += subtotal;

    breakdown.push({
      id: product.id,
      name: product.name,
      category: product.category,
      unit: product.unit || 'pcs',
      qty,
      price: product.price,
      isPromo: product.isPromo,
      promoPrice: product.promoPrice,
      minPromoOrder: product.minPromoOrder,
      maxPromoOrder: product.maxPromoOrder,
      promoTerms: product.promoTerms,
      qtyPromo,
      qtyNormal,
      subtotalPromo,
      subtotalNormal,
      subtotal
    });
  }

  return {
    ok: true,
    items: breakdown,
    grandTotal,
    notFoundNames
  };
}

function formatPriceCalculationText(calcRes, { isAdmin = false, includeGreeting = true } = {}) {
  if (!calcRes || !calcRes.ok) {
    return `⚠️ ${calcRes?.error || 'Gagal menghitung harga pesanan.'}`;
  }

  const lines = calcRes.items.map((item, idx) => {
    const header = `*${idx + 1}. ${item.name}* (${item.qty} ${item.unit})`;
    const detailLines = [];

    if (item.price <= 0 && item.promoPrice <= 0) {
      detailLines.push(`• Harga: Hubungi Admin (harga satuan belum diatur di katalog)`);
      return [header, ...detailLines].join('\n');
    }

    if (item.qtyPromo > 0 && item.qtyNormal === 0) {
      detailLines.push(
        `• Harga Satuan: ~${formatRupiah(item.price)}~ → *${formatRupiah(item.promoPrice)}* (Promo)`
      );
      detailLines.push(
        `• Perhitungan: ${item.qtyPromo} ${item.unit} × ${formatRupiah(item.promoPrice)} = *${formatRupiah(item.subtotal)}*`
      );
    } else if (item.qtyPromo > 0 && item.qtyNormal > 0) {
      detailLines.push(`• Penyesuaian Harga (Sesuai Ketentuan Promo):`);
      detailLines.push(
        `  - ${item.qtyPromo} ${item.unit} × ${formatRupiah(item.promoPrice)} (Promo) = ${formatRupiah(item.subtotalPromo)}`
      );
      detailLines.push(
        `  - ${item.qtyNormal} ${item.unit} × ${formatRupiah(item.price)} (Normal) = ${formatRupiah(item.subtotalNormal)}`
      );
      detailLines.push(`• Subtotal: *${formatRupiah(item.subtotal)}*`);
    } else {
      detailLines.push(`• Harga Satuan: *${formatRupiah(item.price)}* (Normal)`);
      if (item.isPromo && item.promoPrice > 0 && item.minPromoOrder > 1) {
        detailLines.push(
          `• Info Promo: Harga promo ${formatRupiah(item.promoPrice)} berlaku untuk pemesanan di atas ${item.minPromoOrder} ${item.unit}`
        );
      }
      detailLines.push(
        `• Perhitungan: ${item.qtyNormal} ${item.unit} × ${formatRupiah(item.price)} = *${formatRupiah(item.subtotal)}*`
      );
    }

    if (item.promoTerms && item.qtyPromo > 0) {
      detailLines.push(`• S&K Promo: ${item.promoTerms}`);
    }

    return [header, ...detailLines].join('\n');
  });

  const missingNote =
    calcRes.notFoundNames && calcRes.notFoundNames.length > 0
      ? `\n\n⚠️ *Produk tidak ditemukan di katalog:* ${calcRes.notFoundNames.join(', ')}`
      : '';

  const headerLine = isAdmin
    ? 'Siap Bos, berikut rincian perhitungan harga katalognya:'
    : includeGreeting
      ? 'Berikut estimasi rincian perhitungan harga pesanan Kakak:'
      : '*Rincian Estimasi Harga Dasar Produk:*';

  const totalSection = isAdmin
    ? `💰 *Total Keseluruhan: ${formatRupiah(calcRes.grandTotal)}*`
    : `💰 *Estimasi Total Harga Produk: ${formatRupiah(calcRes.grandTotal)}*\n\n📌 _Catatan: Total di atas merupakan estimasi harga dasar produk sesuai katalog. Penentuan total harga keseluruhan tetap akan dikonfirmasi kembali oleh Admin untuk memastikan tidak ada lagi tambahan biaya (seperti biaya desain, tambahan foto/denah, ongkir, atau penyesuaian ketentuan pesanan)._`;

  return `${headerLine}\n\n${lines.join('\n\n')}\n\n${totalSection}${missingNote}`;
}

async function buildDirectPriceCalculationReply(cfgOrId = {}, orderItems = [], options = {}) {
  const calcRes = await calculateCatalogOrder(cfgOrId, orderItems);
  return formatPriceCalculationText(calcRes, options);
}

async function resolveProductImagesForSending(cfgOrId = {}, params = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);

  // Menarik data produk langsung dari cache / SQLite mirror lokal (sb_products)
  const allProducts = await getCatalogProducts(cfg);
  if (!allProducts.length) {
    return {
      ok: false,
      items: [],
      missingNames: [],
      error: 'Data katalog di database lokal kosong.'
    };
  }

  const rawNames = Array.isArray(params.nama)
    ? params.nama.map((n) => String(n || '').trim()).filter(Boolean)
    : String(params.nama || params.name || '').trim()
      ? [String(params.nama || params.name).trim()]
      : [];
  const targetCategory = String(params.kategori || params.category || '').trim().toLowerCase();
  const hasFilterHarga =
    params.filter_harga !== undefined && params.filter_harga !== null && params.filter_harga !== '';
  const hasFilterPromo =
    params.filter_harga_promo !== undefined &&
    params.filter_harga_promo !== null &&
    params.filter_harga_promo !== '';

  let matched = [];

  if (rawNames.length > 0) {
    const nameList =
      rawNames.length === 1 && rawNames[0].includes(',')
        ? rawNames[0].split(',').map((s) => s.trim()).filter(Boolean)
        : rawNames;

    for (const singleName of nameList) {
      const qLower = singleName.toLowerCase();
      const qCompact = qLower.replace(/[^a-z0-9]/g, '');

      const exact =
        allProducts.find((p) => p.name.toLowerCase() === qLower) ||
        allProducts.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === qCompact);

      if (exact) {
        if (!matched.some((m) => m.name === exact.name)) matched.push(exact);
      } else {
        const partials = allProducts.filter((p) => p.name.toLowerCase().includes(qLower));
        for (const item of partials) {
          if (!matched.some((m) => m.name === item.name)) matched.push(item);
        }
      }
    }
  } else {
    matched = [...allProducts];
  }

  if (targetCategory) {
    matched = matched.filter((p) => p.category.toLowerCase().includes(targetCategory));
  }

  if (hasFilterHarga) {
    const expectedHarga = Number(String(params.filter_harga).replace(/[^\d.-]/g, ''));
    if (Number.isFinite(expectedHarga)) {
      matched = matched.filter((p) => Number(p.price || 0) === expectedHarga);
    }
  }

  if (hasFilterPromo) {
    const expectedPromo = Number(String(params.filter_harga_promo).replace(/[^\d.-]/g, ''));
    if (Number.isFinite(expectedPromo)) {
      matched = matched.filter((p) => p.isPromo && Number(p.promoPrice || 0) === expectedPromo);
    }
  }

  if (!matched.length) {
    return {
      ok: false,
      items: [],
      missingNames: [],
      error: 'Produk yang diminta tidak ditemukan di database lokal.'
    };
  }

  const rawWithImages = matched.filter(
    (p) => (Array.isArray(p.images) && p.images.length > 0) || Boolean(p.image)
  );
  const withoutImages = matched
    .filter((p) => (!Array.isArray(p.images) || p.images.length === 0) && !p.image)
    .map((p) => p.name);

  const maxPhotos = Math.min(Math.max(1, Number(params.limit) || 10), 15);
  const readyItems = [];

  for (const item of rawWithImages) {
    if (readyItems.length >= maxPhotos) break;

    let sources =
      Array.isArray(item.localImagePaths) && item.localImagePaths.length > 0
        ? item.localImagePaths.filter((p) => fs.existsSync(p))
        : [];

    if (sources.length === 0 && Array.isArray(item.remoteImages) && item.remoteImages.length > 0) {
      sources = await cacheSingleProductImages(supabase, cfg, mirrorBotId, {
        id: item.id,
        nama: item.name,
        images: item.remoteImages
      });
      if (sources.length === 0) {
        sources = [...item.remoteImages];
      }
    }

    for (let idx = 0; idx < sources.length; idx++) {
      if (readyItems.length >= maxPhotos) break;
      readyItems.push({
        ...item,
        image: sources[idx],
        photoIndex: idx + 1,
        photoTotal: sources.length
      });
    }
  }

  return {
    ok: true,
    items: readyItems,
    totalWithImage: rawWithImages.length,
    missingNames: withoutImages
  };
}

// ============================================================================
// STOK BARANG & INVENTARIS (`public.stok` / `sb_stok`)
// ============================================================================
function normalizeStockRow(row = {}) {
  const qty = Number(row.sisa_stok ?? row.jumlah ?? row.stok ?? row.qty ?? 0) || 0;
  const minQty = Number(row.min_stok ?? row.minimal_stok ?? row.min_qty ?? 0) || 0;
  const storePrices = parseJsonSafe(row.harga_toko, {});

  return {
    id: row.id ?? null,
    name: String(row.nama_barang || row.nama_item || row.nama || row.name || '').trim(),
    category: String(row.kategori || row.category || 'Bahan/Stok').trim(),
    qty,
    inQty: Number(row.masuk ?? 0) || 0,
    outQty: Number(row.keluar ?? 0) || 0,
    buyPrice: Number(row.harga_beli_terbaru ?? 0) || 0,
    generalPrice: Number(row.harga_jual_umum ?? 0) || 0,
    resellerPrice: Number(row.harga_jual_reseller ?? 0) || 0,
    storePrices,
    unit: String(row.satuan || row.unit || 'pcs').trim(),
    minQty,
    isLow: minQty > 0 ? qty <= minQty : qty <= 3,
    store: String(row.toko || row.cabang || row.store || '').trim(),
    updatedAt: row.last_updated || row.updated_at || row.waktu || ''
  };
}

async function getStockItems(cfgOrId = {}, options = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const storeFilter = options.ignoreStoreFilter ? '' : resolveStoreFilter(cfg);
  const cacheKey = `${mirrorBotId}:stok:${storeFilter || 'ALL'}`;

  if (!options.forceRefresh) {
    const cached = stockCache.get(cacheKey);
    if (cached) return cached;
  }

  let rawRows = [];

  if (options.forceRefresh) {
    const synced = await syncSupabaseTableToLocal(cfg, 'stok');
    if (synced.ok) rawRows = synced.rows;
  }

  if (rawRows.length === 0 && typeof dbStore.getMirrorStock === 'function') {
    const isInit =
      typeof dbStore.isSupabaseMirrorInitialized === 'function'
        ? dbStore.isSupabaseMirrorInitialized(mirrorBotId)
        : false;
    const mirrorRows = unwrapRows(dbStore.getMirrorStock(mirrorBotId));

    if (mirrorRows.length > 0 || isInit) {
      rawRows = mirrorRows;
    } else {
      const synced = await syncSupabaseTableToLocal(cfg, 'stok');
      if (synced.ok) rawRows = synced.rows;
    }
  } else if (rawRows.length === 0) {
    const supabase = getSupabaseClient(cfg);
    if (supabase) {
      const tables = getTableNames(cfg);
      const fetched = await fetchRemoteTableRows(supabase, tables.stok, 500);
      if (fetched.ok) rawRows = fetched.rows;
    }
  }

  const normalized = rawRows
    .map(normalizeStockRow)
    .filter((item) => item.name && matchesStoreFilter(item.store, storeFilter));

  stockCache.set(cacheKey, normalized);
  return normalized;
}

async function searchStockItems(cfgOrId = {}, queryText = '', limit = 20) {
  const items = await getStockItems(cfgOrId);
  if (!items.length) return [];

  const STOPWORDS = new Set([
    'cek', 'periksa', 'lihat', 'tampilkan', 'cari', 'info', 'data', 'daftar',
    'semua', 'seluruh', 'sisa', 'stok', 'stock', 'barang', 'produk', 'item',
    'inventaris', 'gudang', 'ready', 'tersedia', 'habis', 'kosong', 'menipis',
    'aman', 'ada', 'berapa', 'yang', 'di', 'ke', 'dari', 'untuk', 'tolong',
    'dong', 'ya', 'kak', 'min', 'admin', 'pak', 'bu'
  ]);

  const rawTokens = String(queryText || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

  // Gabungkan pasangan huruf + angka yang terpisah spasi (mis. "cg 04" -> "cg04")
  const tokens = [...rawTokens];
  for (let i = 0; i < rawTokens.length - 1; i++) {
    if (/^[a-z]+$/.test(rawTokens[i]) && /^\d+$/.test(rawTokens[i + 1])) {
      tokens.push(`${rawTokens[i]}${rawTokens[i + 1]}`);
    }
  }

  if (tokens.length === 0) {
    return items.slice(0, limit);
  }

  const scored = [];
  for (const item of items) {
    const nameLower = String(item.name || '').toLowerCase();
    const nameCompact = nameLower.replace(/[^a-z0-9]/g, '');
    const extraLower = `${item.category || ''} ${item.store || ''}`.toLowerCase();

    let score = 0;
    for (const t of tokens) {
      if (nameCompact === t || nameLower === t) {
        score += 100;
      } else if (nameCompact.startsWith(t) || nameLower.startsWith(t)) {
        score += 60;
      } else if (nameCompact.includes(t) || nameLower.includes(t)) {
        score += 40;
      } else if (extraLower.includes(t)) {
        score += 10;
      }
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  if (scored.length === 0) {
    return items.slice(0, limit);
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.item);
}

async function formatStockContextForAI(cfgOrId = {}, queryText = '', options = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const storeFilter = resolveStoreFilter(cfg);
  const items = options.onlyLowStock
    ? (await getStockItems(cfgOrId, options)).filter((i) => i.isLow)
    : await searchStockItems(cfgOrId, queryText, 25);

  if (!items.length) return '';

  const lines = items.map((s) => {
    const storeTag = s.store ? ` [${s.store}]` : '';
    const warnTag = s.isLow ? ' ⚠️ MENIPIS' : '';
    const priceParts = [];
    if (s.generalPrice > 0) priceParts.push(`Umum: ${formatRupiah(s.generalPrice)}`);
    if (s.resellerPrice > 0) priceParts.push(`Reseller: ${formatRupiah(s.resellerPrice)}`);
    if (s.storePrices && typeof s.storePrices === 'object') {
      const storeEntries = Object.entries(s.storePrices).filter(
        ([k, v]) =>
          Number(v) > 0 && (!storeFilter || k.toLowerCase().includes(storeFilter.toLowerCase()))
      );
      for (const [k, v] of storeEntries) {
        priceParts.push(`Harga ${k}: ${formatRupiah(Number(v))}`);
      }
    }
    const priceStr = priceParts.length > 0 ? ` (${priceParts.join(' | ')})` : '';
    return `• ${s.name}${storeTag}: sisa ${s.qty} ${s.unit}${priceStr}${warnTag}`;
  });

  return `DATA STOK INVENTARIS TERKINI:\n${lines.join('\n')}`;
}

async function getLiveStockSection(cfgOrId = {}, queryText = '', options = {}) {
  return formatStockContextForAI(cfgOrId, queryText, options);
}

async function adjustStockFromItems(cfgOrId = {}, adjustments = []) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase || !Array.isArray(adjustments) || adjustments.length === 0) {
    return { ok: false, updated: 0, error: 'Supabase tidak terkonfigurasi atau daftar stok kosong.' };
  }

  const tables = getTableNames(cfg);
  const currentStocks = await getStockItems(cfg, { ignoreStoreFilter: true });
  const results = [];

  for (const adj of adjustments) {
    const targetId = adj.id ?? null;
    const targetName = String(adj.name || adj.nama || adj.nama_barang || '').trim().toLowerCase();
    const delta = Number(adj.delta ?? adj.change ?? 0);
    const exactQty = adj.qty !== undefined && adj.qty !== null ? Number(adj.qty) : null;

    const matched = currentStocks.find(
      (s) =>
        (targetId !== null && String(s.id) === String(targetId)) ||
        (targetName && s.name.toLowerCase() === targetName) ||
        (targetName && s.name.toLowerCase().includes(targetName))
    );

    if (!matched || matched.id === null) continue;

    const nextQty = exactQty !== null && !Number.isNaN(exactQty) ? exactQty : matched.qty + delta;
    const safeNextQty = Math.max(0, nextQty);
    const diff = safeNextQty - matched.qty;

    const updatePayload = {
      sisa_stok: safeNextQty,
      masuk: diff > 0 ? matched.inQty + diff : matched.inQty,
      keluar: diff < 0 ? matched.outQty + Math.abs(diff) : matched.outQty,
      last_updated: new Date().toISOString()
    };

    const { data, error } = await supabase
      .from(tables.stok)
      .update(updatePayload)
      .eq('id', matched.id)
      .select()
      .single();

    if (!error && data) {
      if (typeof dbStore.applySupabaseWebhookEvent === 'function') {
        dbStore.applySupabaseWebhookEvent(
          { type: 'UPDATE', table: 'stok', record: data, old_record: matched },
          mirrorBotId
        );
      }
      results.push({ id: matched.id, name: matched.name, prevQty: matched.qty, newQty: safeNextQty });
    }
  }

  invalidateSupabaseCache('stok');
  return { ok: results.length > 0, updated: results.length, items: results };
}

// ============================================================================
// TRANSAKSI, KEUANGAN & PELACAKAN PESANAN (`transaksi`, `piutang`, `utang`)
// ============================================================================
function normalizeKasirWallet(metodeRaw, tokoRaw = '') {
  if (!metodeRaw) return '';
  const m = String(metodeRaw).trim().toLowerCase();
  if (!m || m === '-' || m === 'belum bayar' || m === 'utang' || m === 'bayar nanti') return '';
  const shopUpper = String(tokoRaw || '').toUpperCase();

  if (m.includes('vi')) return 'Cash Vi Printing';
  if (m.includes('muflih')) return 'Cash Muflih Print';
  if (m === 'cash' || m === 'tunai' || m === 'kas') {
    return shopUpper.includes('VI') ? 'Cash Vi Printing' : 'Cash Muflih Print';
  }
  if (
    m.includes('rek') ||
    m.includes('transfer') ||
    m.includes('tf') ||
    m.includes('bank') ||
    m.includes('bca') ||
    m.includes('bri') ||
    m.includes('bni') ||
    m.includes('mandiri') ||
    m.includes('qris')
  ) {
    return 'Rekening';
  }
  if (m.includes('bendahara')) return 'Kas Bendahara';
  return String(metodeRaw).trim();
}

function extractDetailItemsInfo(detail) {
  if (!detail) return { summary: '', itemLines: [], computedTotal: 0 };

  const itemsArray = Array.isArray(detail)
    ? detail
    : Array.isArray(detail.items)
      ? detail.items
      : Array.isArray(detail.keranjang)
        ? detail.keranjang
        : null;

  if (itemsArray) {
    let computedTotal = 0;
    const parts = [];
    const itemLines = [];

    for (const item of itemsArray) {
      if (!item || typeof item !== 'object') {
        const rawStr = String(item || '').trim();
        if (rawStr) {
          parts.push(rawStr);
          itemLines.push(rawStr);
        }
        continue;
      }

      const nama = String(
        item.nama || item.nama_barang || item.nama_produk || item.keterangan || item.item || ''
      ).trim();
      const qty = Number(item.qty ?? item.jumlah ?? 0) || 0;
      const harga = Number(item.harga ?? item.harga_satuan ?? 0) || 0;
      const sub =
        Number(
          item.subtotal ??
            item.total ??
            item.nominal ??
            (qty > 0 && harga > 0 ? qty * harga : 0)
        ) || 0;
      computedTotal += sub;
      const satuan = String(item.satuan || '').trim();
      const kat =
        item.kategori && String(item.kategori).trim() !== '-'
          ? ` [${String(item.kategori).trim()}]`
          : '';

      if (!nama) continue;

      if (qty > 0 && harga > 0) {
        parts.push(`${nama} (${qty}${satuan ? ' ' + satuan : ''} x ${formatRupiah(harga)})`);
        itemLines.push(
          `${nama}${kat}: ${qty}${satuan ? ' ' + satuan : ''} × ${formatRupiah(harga)} = ${formatRupiah(sub)}`
        );
      } else if (qty > 0 && sub > 0) {
        parts.push(`${nama} (${qty}${satuan ? ' ' + satuan : ''} = ${formatRupiah(sub)})`);
        itemLines.push(
          `${nama}${kat}: ${qty}${satuan ? ' ' + satuan : ''} = ${formatRupiah(sub)}`
        );
      } else if (qty > 0) {
        parts.push(`${nama} (${qty}${satuan ? ' ' + satuan : ''})`);
        itemLines.push(`${nama}${kat}: ${qty}${satuan ? ' ' + satuan : ''}`);
      } else if (sub > 0) {
        parts.push(`${nama} (${formatRupiah(sub)})`);
        itemLines.push(`${nama}${kat}: ${formatRupiah(sub)}`);
      } else {
        parts.push(nama);
        itemLines.push(`${nama}${kat}`);
      }
    }

    return { summary: parts.join(', '), itemLines, computedTotal };
  }

  if (typeof detail === 'object' && detail.keterangan) {
    const ket = String(detail.keterangan).trim();
    return { summary: ket, itemLines: ket ? [ket] : [], computedTotal: 0 };
  }

  return { summary: '', itemLines: [], computedTotal: 0 };
}

function extractKasirWallClock(raw) {
  if (!raw) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const iso = raw.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  const str = String(raw).trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString();
      return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
    }
  }
  const m = str.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s]+(\d{2}:\d{2}))?/);
  return m ? { date: m[1], time: m[2] || '' } : null;
}

function formatKasirDateTime(raw) {
  const wc = extractKasirWallClock(raw);
  return wc ? (wc.time ? wc.date + ' ' + wc.time + ' WITA' : wc.date) : formatWitaDateTime(raw);
}

function getKasirDayOnly(raw) {
  const wc = extractKasirWallClock(raw);
  return wc ? wc.date : getWitaDayOnly(raw);
}

function parseIndonesianDateToken(token, todayYmd) {
  const t = String(token || '').toLowerCase().trim();
  if (!t) return '';
  const base = new Date(todayYmd + 'T12:00:00Z');
  const shiftDays = (delta) => new Date(base.getTime() + delta * 86400000).toISOString().slice(0, 10);
  if (/\bhari\s*ini\b|\bsekarang\b/.test(t)) return todayYmd;
  if (/\bkemarin\b/.test(t)) return shiftDays(-1);
  if (/\blusa\b/.test(t)) return shiftDays(-2);
  const isoM = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoM) return isoM[1] + '-' + isoM[2] + '-' + isoM[3];
  const dmyM = t.match(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/);
  if (dmyM) {
    const dd = dmyM[1].padStart(2, '0');
    const mm = dmyM[2].padStart(2, '0');
    const yyyy = dmyM[3] ? (dmyM[3].length === 2 ? '20' + dmyM[3] : dmyM[3]) : todayYmd.slice(0, 4);
    return yyyy + '-' + mm + '-' + dd;
  }
  const months = {
    jan: '01', januari: '01', feb: '02', februari: '02', mar: '03', maret: '03',
    apr: '04', april: '04', mei: '05', jun: '06', juni: '06', jul: '07', juli: '07',
    agu: '08', agustus: '08', sep: '09', september: '09', okt: '10', oktober: '10',
    nov: '11', november: '11', des: '12', desember: '12'
  };
  const tm = t.match(/\b(\d{1,2})\s+(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|september|sep|oktober|okt|november|nov|desember|des)(?:\s+(\d{4}))?\b/);
  if (tm) return (tm[3] || todayYmd.slice(0, 4)) + '-' + (months[tm[2]] || '01') + '-' + tm[1].padStart(2, '0');
  const days = { minggu: 0, ahad: 0, senin: 1, selasa: 2, rabu: 3, kamis: 4, jumat: 5, sabtu: 6 };
  const cleanDay = t.replace(/'/g, '');
  for (const [name, targetDow] of Object.entries(days)) {
    if (new RegExp('\\b' + name + '\\b').test(cleanDay)) {
      const curDow = base.getUTCDay();
      let diff = curDow - targetDow;
      if (diff <= 0) diff += 7;
      return shiftDays(-diff);
    }
  }
  return '';
}

function extractKasirDateRangeWita(userMsg, todayYmd) {
  const lower = String(userMsg || '').toLowerCase();
  const rm = lower.match(/\b(?:dari|mulai|sejak)\s+(.+?)\s+(?:sampai|hingga|s\/d|sd|-)\s+(.+?)(?:$|[,.?!])/);
  if (rm) {
    const d1 = parseIndonesianDateToken(rm[1], todayYmd);
    const d2 = parseIndonesianDateToken(rm[2], todayYmd);
    if (d1 && d2) return d1 <= d2 ? { start: d1, end: d2 } : { start: d2, end: d1 };
  }
  const lm = lower.match(/\b(\d{1,2})\s+hari\s+terakhir\b/);
  if (lm) {
    const n = Math.max(1, Math.min(60, Number(lm[1]) || 7));
    const base = new Date(todayYmd + 'T12:00:00Z');
    return { start: new Date(base.getTime() - (n - 1) * 86400000).toISOString().slice(0, 10), end: todayYmd };
  }
  if (/\bminggu\s+ini\b/.test(lower)) {
    const base = new Date(todayYmd + 'T12:00:00Z');
    const dow = base.getUTCDay();
    const diff = dow === 0 ? 6 : dow - 1;
    return { start: new Date(base.getTime() - diff * 86400000).toISOString().slice(0, 10), end: todayYmd };
  }
  return null;
}

function extractTargetMonthWita(userMsg, recentMsgs = []) {
  const text = [userMsg, ...(recentMsgs || []).slice(-2)].join(' ').toLowerCase();
  const todayYmd = getWitaDateBounds().todayStr;
  const curY = Number(todayYmd.slice(0, 4));
  const curM = Number(todayYmd.slice(5, 7));
  const shiftMonth = (delta) => {
    const d = new Date(Date.UTC(curY, curM - 1 + delta, 15));
    return d.toISOString().slice(0, 7);
  };
  if (/\bbulan\s+ini\b|\bbulanan\b|\brekap\s+bulan\b/.test(text)) return shiftMonth(0);
  if (/\bbulan\s+(?:lalu|kemarin|sebelumnya)\b/.test(text)) return shiftMonth(-1);
  const agoM = text.match(/\b(\d{1,2})\s+bulan\s+(?:lalu|yang\s+lalu)\b/);
  if (agoM) return shiftMonth(-(Number(agoM[1]) || 1));
  const ymM = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (ymM) return ymM[1] + '-' + ymM[2];
  const months = {
    januari: 1, jan: 1, februari: 2, feb: 2, maret: 3, mar: 3, april: 4, apr: 4,
    mei: 5, juni: 6, jun: 6, juli: 7, jul: 7, agustus: 8, agu: 8, september: 9, sep: 9,
    oktober: 10, okt: 10, november: 11, nov: 11, desember: 12, des: 12
  };
  const nmM = text.match(/\b(?:bulan\s+)?(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|september|sep|oktober|okt|november|nov|desember|des)(?:\s+(20\d{2}))?\b/);
  if (nmM) {
    const mNum = months[nmM[1]];
    const yNum = nmM[2] ? Number(nmM[2]) : (mNum > curM ? curY - 1 : curY);
    return yNum + '-' + String(mNum).padStart(2, '0');
  }
  return '';
}

function isDeletedTransactionRow(row = {}) {
  if (!row || typeof row !== 'object') return false;
  if (row.is_deleted === true || row.deleted === true || row.is_deleted === 1 || row.deleted === 1 || row.deleted_at) return true;
  const det = typeof row.detail_json === 'string'
    ? row.detail_json
    : (row.detail_json && typeof row.detail_json === 'object' ? JSON.stringify(row.detail_json) : '');
  const fields = [
    row.tipe, row.jenis, row.type, row.status, row.status_order, row.status_bayar,
    row.kategori, row.category, row.keterangan, row.deskripsi, row.catatan, det
  ].filter(Boolean).join(' ');
  return /\[\s*dihapus\b|\b(?:status\s*:\s*)?(?:dihapus|deleted|void)\b/i.test(fields);
}

function normalizeTransactionRow(row = {}, linkedPiutang = null, linkedUtang = null) {
  const detail = parseJsonSafe(row.detail_json, {});
  const {
    summary: detailItemsStr,
    itemLines: detailItemLines,
    computedTotal: detailItemsTotal
  } = extractDetailItemsInfo(detail);

  const rawType = String(row.tipe || row.jenis || row.type || '').trim();
  const lowerType = rawType.toLowerCase();

  const masuk = Math.abs(Number(row.masuk ?? 0) || 0);
  const keluar = Math.abs(Number(row.keluar ?? 0) || 0);
  const diskon = Math.abs(Number(row.diskon ?? detail.diskon ?? 0) || 0);

  const isExpense =
    keluar > 0 && masuk === 0
      ? true
      : masuk > 0 && keluar === 0
        ? false
        : /^(pengeluaran|keluar|expense|biaya|beban|pembelian|operasional|pengembalian_dana)$/.test(lowerType);

  let total = 0;
  let paid = 0;
  let remaining = 0;

  if (isExpense) {
    if (linkedUtang) {
      const uTotal = Math.abs(Number(linkedUtang.total_tagihan ?? 0) || 0);
      const uDp = Math.abs(Number(linkedUtang.dp ?? 0) || 0);
      const uSisa = Math.max(0, Number(linkedUtang.sisa_utang ?? 0) || 0);
      paid = keluar > 0 ? keluar : uDp;
      total = uTotal > 0 ? uTotal : paid + uSisa;
      remaining = uSisa;
    } else {
      paid = keluar;
      const explicitExpenseTotal = Math.abs(
        Number(
          row.total ??
            row.total_harga ??
            row.nominal ??
            row.jumlah ??
            detail.total ??
            detailItemsTotal ??
            0
        ) || 0
      );
      total = explicitExpenseTotal > 0 ? explicitExpenseTotal : keluar;
      remaining = Math.max(0, total - paid);
    }
  } else if (linkedPiutang) {
    const pTotal = Math.abs(Number(linkedPiutang.total_tagihan ?? 0) || 0);
    const pDp = Math.abs(Number(linkedPiutang.dp ?? 0) || 0);
    const pSisa = Math.max(0, Number(linkedPiutang.sisa_piutang ?? 0) || 0);

    paid = masuk > 0 ? masuk : pDp;
    total = pTotal > 0 ? pTotal : paid + pSisa;
    remaining = pSisa;
  } else {
    paid =
      masuk > 0
        ? masuk
        : Math.abs(
            Number(row.bayar ?? row.dibayar ?? row.dp ?? detail.dp ?? detail.bayar ?? 0) || 0
          );

    const explicitTotal = Number(
      row.total ??
        row.total_harga ??
        row.grand_total ??
        row.total_tagihan ??
        row.nominal ??
        detail.total ??
        detail.total_tagihan ??
        detail.total_harga ??
        (detailItemsTotal > 0 ? Math.max(0, detailItemsTotal - diskon) : 0)
    );
    total = explicitTotal > 0 ? Math.abs(explicitTotal) : paid;

    const explicitRemaining =
      row.sisa_piutang ??
      row.sisa_bayar ??
      row.sisa ??
      detail.sisa_piutang ??
      detail.sisa_bayar ??
      detail.sisa;

    if (explicitRemaining !== undefined && explicitRemaining !== null && explicitRemaining !== '') {
      remaining = Math.max(0, Number(explicitRemaining) || 0);
    } else {
      remaining = Math.max(0, total - paid);
    }

    if (total === 0 && (paid > 0 || remaining > 0)) {
      total = paid + remaining;
    }
  }

  const baseKet = String(row.keterangan || row.deskripsi || row.item || row.produk || detail.ket || '').trim();
  const itemsSummary =
    baseKet && detailItemsStr && !baseKet.includes(detailItemsStr)
      ? `${baseKet} [${detailItemsStr}]`
      : baseKet || detailItemsStr || '-';

  const statusParts = [];
  if (row.keterangan_selesai) statusParts.push(`Selesai (${row.keterangan_selesai})`);
  if (row.catatan_revisi) statusParts.push(`Revisi: ${row.catatan_revisi}`);
  const orderStatus =
    statusParts.length > 0
      ? statusParts.join(' | ')
      : String(row.status_order || row.status || detail.status_order || detail.status || 'Diproses').trim();

  const paymentStatus = linkedPiutang?.status
    ? String(linkedPiutang.status).trim()
    : linkedUtang?.status
      ? String(linkedUtang.status).trim()
      : String(
          row.status_bayar ||
            detail.status_bayar ||
            (remaining > 0 ? (isExpense ? 'Belum Lunas / Utang' : 'Belum Lunas / DP') : 'Lunas')
        ).trim();

  const storeName = String(row.toko || row.cabang || row.store || detail.toko || detail.cabang || '').trim();
  const rawMethod = String(
    row.metode || row.metode_bayar || row.pembayaran || row.payment_method || detail.metode || ''
  ).trim();
  const normalizedWallet = normalizeKasirWallet(rawMethod, storeName);
  const paymentMethod = normalizedWallet || (remaining > 0 ? (isExpense ? 'Utang / Bayar Nanti' : 'Belum Bayar') : '-');

  return {
    id: row.id ?? null,
    direction: isExpense ? 'out' : 'in',
    masuk,
    keluar,
    isTransfer: /\b(?:transfer|mutasi|pindah\s+saldo|setor\s+bendahara|tarik\s+tunai)\b/i.test(
      rawType + ' ' + (row.kategori || row.category || '') + ' ' + baseKet
    ),
    isRefund: /\b(?:refund|batal|retur)\b/i.test(
      rawType + ' ' + (row.kategori || row.category || '') + ' ' + baseKet
    ),
    typeLabel: rawType || (row.kategori ? String(row.kategori).trim() : (isExpense ? 'Pengeluaran' : 'Pemasukan')),
    code: String(row.id || row.no_nota || row.kode_transaksi || row.invoice || '').trim(),
    customerName: String(
      row.subjek ||
        linkedPiutang?.nama_pelanggan ||
        linkedUtang?.supplier ||
        row.nama_pelanggan ||
        row.pelanggan ||
        row.customer_name ||
        row.nama ||
        detail.nama_pelanggan ||
        detail.pelanggan ||
        detail.supplier ||
        'Pelanggan'
    ).trim(),
    customerPhone: normalizePhoneSafe(
      row.no_hp || row.telepon || row.wa_pelanggan || detail.no_hp || detail.telepon || detail.wa || ''
    ),
    category: String(row.kategori || row.category || '').trim(),
    keterangan: baseKet,
    itemsSummary,
    itemLines: detailItemLines,
    total,
    paid,
    remaining,
    diskon,
    paymentMethod,
    paymentStatus,
    orderStatus,
    store: storeName,
    createdAt: row.waktu || row.tanggal || row.created_at || ''
  };
}

function getPiutangLookupMap(mirrorBotId) {
  const map = new Map();
  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const bundle = dbStore.getMirrorFinanceBundle('1970-01-01', mirrorBotId) || {};
    const rows = unwrapRows(bundle.piutangRows || bundle.piutang);
    for (const p of rows) {
      const key = String(p.id_penjualan || '').trim();
      if (key) map.set(key, p);
    }
  }
  return map;
}

function getUtangLookupMap(mirrorBotId) {
  const map = new Map();
  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const bundle = dbStore.getMirrorFinanceBundle('1970-01-01', mirrorBotId) || {};
    const rows = unwrapRows(bundle.utangRows || bundle.utang || bundle.payables);
    for (const u of rows) {
      const key = String(u.id_pembelian || '').trim();
      if (key) map.set(key, u);
    }
  }
  return map;
}

async function fetchRecentTransactions(cfgOrId = {}, limit = 10000, options = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  let rawRows = [];

  if (options.forceRefresh) {
    const synced = await syncSupabaseTableToLocal(cfg, 'transaksi');
    if (synced.ok) rawRows = synced.rows;
    await syncSupabaseTableToLocal(cfg, 'piutang');
  }

  if (rawRows.length === 0 && typeof dbStore.getMirrorTransaksiByDateRange === 'function') {
    const isInit =
      typeof dbStore.isSupabaseMirrorInitialized === 'function'
        ? dbStore.isSupabaseMirrorInitialized(mirrorBotId)
        : false;
    const mirrorTx = unwrapRows(
      dbStore.getMirrorTransaksiByDateRange('1970-01-01', '2999-12-31', mirrorBotId)
    ).reverse();

    if (mirrorTx.length > 0 || isInit) {
      rawRows = mirrorTx;
    } else {
      const synced = await syncSupabaseTableToLocal(cfg, 'transaksi');
      if (synced.ok) rawRows = synced.rows;
    }
  } else if (rawRows.length === 0) {
    const supabase = getSupabaseClient(cfg);
    if (supabase) {
      const tables = getTableNames(cfg);
      const fetched = await fetchRemoteTableRows(supabase, tables.transaksi, limit);
      if (fetched.ok) rawRows = fetched.rows;
    }
  }

  const piutangMap = getPiutangLookupMap(mirrorBotId);
  const utangMap = getUtangLookupMap(mirrorBotId);

  return rawRows.filter((row) => !isDeletedTransactionRow(row)).slice(0, limit).map((row) => {
    const idKey = String(row.id || '').trim();
    const linkedPiutang = idKey ? piutangMap.get(idKey) || null : null;
    const linkedUtang = idKey ? utangMap.get(idKey) || null : null;
    return normalizeTransactionRow(row, linkedPiutang, linkedUtang);
  });
}

async function findCustomerTransactions(cfgOrId = {}, { phone = '', code = '', customerName = '' } = {}) {
  await ensureFinanceMirrorFresh(cfgOrId);
  const storeFilter = resolveStoreFilter(cfgOrId);
  const allTx = await fetchRecentTransactions(cfgOrId, 500);
  if (!allTx.length) return [];

  const normPhone = normalizePhoneSafe(phone);
  const cleanCode = String(code || '').trim().toLowerCase();
  const cleanName = String(customerName || '').trim().toLowerCase();

  return allTx
    .filter((tx) => tx.direction === 'in' && matchesStoreFilter(tx.store, storeFilter))
    .filter((tx) => {
      if (cleanCode && tx.code.toLowerCase().includes(cleanCode)) return true;
      if (normPhone && tx.customerPhone && tx.customerPhone === normPhone) return true;
      if (cleanName && cleanName.length >= 3 && tx.customerName.toLowerCase().includes(cleanName)) {
        return true;
      }
      return false;
    })
    .slice(0, 5);
}

function formatTransactionStatusReply(transactions = []) {
  if (!transactions.length) return '';

  const blocks = transactions.map((tx, idx) => {
    const dateLabel = formatKasirDateTime(tx.createdAt);
    const diskonLine = tx.diskon > 0 ? `• Diskon: ${formatRupiah(tx.diskon)}\n` : '';
    const sisaLine =
      tx.remaining > 0
        ? `• Terbayar (DP): ${formatRupiah(tx.paid)}\n• Sisa Pembayaran: *${formatRupiah(tx.remaining)}* (${tx.paymentStatus})`
        : `• Pembayaran: *Lunas* (${tx.paymentMethod})`;

    return [
      `*${idx + 1}. Nota: ${tx.code || '-'}*${tx.store ? ` (${tx.store})` : ''}`,
      `• Atas Nama: ${tx.customerName}`,
      `• Waktu: ${dateLabel}`,
      `• Pesanan: ${tx.itemsSummary}`,
      `• Status Pengerjaan: *${tx.orderStatus}*`,
      `• Total Tagihan: ${formatRupiah(tx.total)}`,
      `${diskonLine}${sisaLine}`
    ].join('\n');
  });

  return `Berikut data pesanan/transaksi yang ditemukan:\n\n${blocks.join('\n\n')}`;
}

async function findMatchingIncomingTransaction(
  cfgOrId = {},
  { nominal = 0, proofTimeMs = Date.now(), windowHours = 12 } = {}
) {
  const targetNominal = Math.round(Number(nominal) || 0);
  if (targetNominal <= 0) {
    return { matched: false, transaction: null };
  }

  const cfg = getEffectiveBotConfig(cfgOrId);
  if (typeof ensureFinanceMirrorFresh === 'function') {
    await ensureFinanceMirrorFresh(cfg).catch(() => {});
  }

  const mirrorBotId = resolveMirrorBot(cfg);
  const storeFilter = resolveStoreFilter(cfg);
  const refMs = Number(proofTimeMs) || Date.now();
  const hours = Math.max(1, Number(windowHours) || 12);
  const windowMs = hours * 3600 * 1000;
  const startIso = new Date(refMs - windowMs).toISOString();
  const endIso = new Date(refMs + 60 * 60 * 1000).toISOString();
  const proofDayYmd = getWitaDayOnly(refMs);

  let candidateRows = [];
  if (typeof dbStore.getMirrorIncomingTransaksiRange === 'function') {
    candidateRows = unwrapRows(
      dbStore.getMirrorIncomingTransaksiRange(startIso, endIso, mirrorBotId)
    );
  }

  const piutangMap = getPiutangLookupMap(mirrorBotId);
  const normalizedList =
    candidateRows.length > 0
      ? candidateRows
          .filter((r) => !isDeletedTransactionRow(r))
          .map((r) => normalizeTransactionRow(r, piutangMap.get(String(r.id || '').trim()) || null))
      : await fetchRecentTransactions(cfg, 300);

  const matchedTx = normalizedList.find((tx) => {
    if (tx.direction !== 'in') return false;
    if (!matchesStoreFilter(tx.store, storeFilter)) return false;

    const amountMatch =
      Math.round(tx.paid) === targetNominal || Math.round(tx.total) === targetNominal;
    if (!amountMatch) return false;

    if (!tx.createdAt) return true;
    const txMs = Date.parse(tx.createdAt);
    if (!Number.isNaN(txMs)) {
      return Math.abs(refMs - txMs) <= windowMs;
    }

    if (hours <= 24) {
      const txDayYmd = getKasirDayOnly(tx.createdAt);
      if (txDayYmd && proofDayYmd && txDayYmd !== proofDayYmd) return false;
    }
    return true;
  });

  return {
    matched: Boolean(matchedTx),
    transaction: matchedTx || null
  };
}

// ============================================================================
// REKAP PENJUALAN & KEUANGAN POS UNTUK ADMIN
// ============================================================================
const financeSyncCheckState = new Map();
function buildFinanceRowSignature(tableName, row = {}) {
  if (tableName === 'piutang') return [String(row.id_penjualan || '').trim(), String(row.waktu || '').trim(), Number(row.total_tagihan ?? 0) || 0, Number(row.dp ?? 0) || 0, Number(row.sisa_piutang ?? 0) || 0, String(row.status || '').trim()].join('|');
  if (tableName === 'utang') return [String(row.id_pembelian || '').trim(), String(row.waktu || '').trim(), Number(row.total_tagihan ?? 0) || 0, Number(row.dp ?? 0) || 0, Number(row.sisa_utang ?? 0) || 0, String(row.status || '').trim()].join('|');
  return [String(row.id || '').trim(), String(row.waktu || '').trim(), Number(row.masuk ?? 0) || 0, Number(row.keluar ?? 0) || 0, Number(row.total ?? 0) || 0, String(row.status || row.status_bayar || '').trim(), String(row.keterangan || '').trim().slice(0, 60), String(row.toko || '').trim()].join('|');
}
function getLatestSignatureList(tableName, rows = [], limit = 25) {
  const pkField = tableName === 'piutang' ? 'id_penjualan' : tableName === 'utang' ? 'id_pembelian' : 'id';
  return [...rows].sort((a, b) => { const wa = String(a?.waktu || ''), wb = String(b?.waktu || ''); return wb !== wa ? wb.localeCompare(wa) : String(b?.[pkField] || '').localeCompare(String(a?.[pkField] || '')); }).slice(0, limit).map((r) => buildFinanceRowSignature(tableName, r));
}
async function ensureFinanceMirrorFresh(cfgOrId = {}, options = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId), mirrorBotId = resolveMirrorBot(cfg), now = Date.now(), prev = financeSyncCheckState.get(mirrorBotId);
  if (prev?.inFlight) return prev.inFlight;
  if (!options.forceCheck && prev && now - prev.checkedAt < 3000) return prev.result;
  const runCheck = (async () => {
    const supabase = getSupabaseClient(cfg);
    if (!supabase) return { ok: false, synced: false, syncedTables: [], reason: 'no_supabase' };
    const isInit = typeof dbStore.isSupabaseMirrorInitialized === 'function' ? Boolean(dbStore.isSupabaseMirrorInitialized(mirrorBotId)) : false;
    const tables = getTableNames(cfg);
    const localTx = typeof dbStore.getMirrorTransaksiByDateRange === 'function' ? unwrapRows(dbStore.getMirrorTransaksiByDateRange('1970-01-01', '2999-12-31', mirrorBotId)) : [];
    const bundle = typeof dbStore.getMirrorFinanceBundle === 'function' ? (dbStore.getMirrorFinanceBundle('1970-01-01', mirrorBotId) || {}) : {};
    const localMap = { transaksi: localTx, piutang: unwrapRows(bundle.piutangRows || bundle.piutang || bundle.receivables), utang: unwrapRows(bundle.utangRows || bundle.utang || bundle.payables) };
    const checks = await Promise.all(['transaksi', 'piutang', 'utang'].map(async (logicalTbl) => {
      if (!isInit) return { table: logicalTbl, diff: true };
      const remoteTbl = tables[logicalTbl] || logicalTbl;
      try {
        const countRes = await supabase.from(remoteTbl).select('*', { count: 'exact', head: true });
        if (countRes.error) return { table: logicalTbl, diff: false };
        const remoteCount = Number(countRes.count ?? 0), localRows = localMap[logicalTbl] || [];
        if (remoteCount !== localRows.length) return { table: logicalTbl, diff: true };
        if (remoteCount === 0) return { table: logicalTbl, diff: false };
        let q = supabase.from(remoteTbl).select('*').order('waktu', { ascending: false, nullsFirst: false }).limit(25);
        if (logicalTbl === 'transaksi') q = q.order('id', { ascending: false });
        const latestRes = await q;
        if (latestRes.error) return { table: logicalTbl, diff: false };
        const rSigs = getLatestSignatureList(logicalTbl, latestRes.data || [], 25), lSigs = getLatestSignatureList(logicalTbl, localRows, 25);
        const same = rSigs.length === lSigs.length && rSigs.every((sig, idx) => sig === lSigs[idx]);
        return { table: logicalTbl, diff: !same };
      } catch (_) { return { table: logicalTbl, diff: false }; }
    }));
    const syncedTables = [];
    for (const c of checks.filter((x) => x.diff)) { const res = await syncSupabaseTableToLocal(cfg, c.table); if (res.ok) syncedTables.push(c.table); }
    if (syncedTables.length > 0) { invalidateSupabaseCache('finance'); console.log('[AUTO_SYNC_FINANCE][' + mirrorBotId + '] Data berbeda, sinkronisasi otomatis selesai: ' + syncedTables.join(', ')); }
    return { ok: true, synced: syncedTables.length > 0, syncedTables };
  })();
  financeSyncCheckState.set(mirrorBotId, { checkedAt: now, inFlight: runCheck, result: null });
  try { const result = await runCheck; financeSyncCheckState.set(mirrorBotId, { checkedAt: Date.now(), inFlight: null, result }); return result; } catch (err) { financeSyncCheckState.delete(mirrorBotId); return { ok: false, synced: false, syncedTables: [], error: err.message }; }
}
async function getSalesRecapByDate(cfgOrId = {}, targetYmd = '', options = {}) {
  await ensureFinanceMirrorFresh(cfgOrId, { forceCheck: Boolean(options.forceRefresh) });
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const { todayStr } = getWitaDateBounds();
  const dateStr = targetYmd || todayStr;
  const storeFilter = options.allStores ? '' : resolveStoreFilter(cfg);
  const cacheKey = `${mirrorBotId}:daily:${dateStr}:${storeFilter || 'ALL'}`;

  if (!options.forceRefresh) {
    const cached = posRecapCache.get(cacheKey);
    if (cached) return cached;
  }

  const allTx = await fetchRecentTransactions(cfg, 1000, options);
  const matched = allTx.filter((tx) => {
    if (!matchesStoreFilter(tx.store, storeFilter)) return false;
    return getKasirDayOnly(tx.createdAt) === dateStr;
  });

  let totalOmzet = 0;
  let totalPaid = 0;
  let totalUnpaid = 0;
  let totalExpense = 0;
  let incomeCount = 0;
  const byMethod = {};
  const byStore = {};

  for (const tx of matched) {
    if (tx.direction === 'out') {
      totalExpense += tx.total;
      continue;
    }

    incomeCount += 1;
    totalOmzet += tx.total;
    totalPaid += tx.paid;
    totalUnpaid += tx.remaining;

    const methodKey = tx.paymentMethod || 'Lainnya';
    byMethod[methodKey] = (byMethod[methodKey] || 0) + tx.paid;

    const storeKey = tx.store || 'Utama';
    if (!byStore[storeKey]) byStore[storeKey] = { count: 0, omzet: 0 };
    byStore[storeKey].count += 1;
    byStore[storeKey].omzet += tx.total;
  }

  const summary = {
    dateStr,
    storeFilter: storeFilter || 'Semua Cabang',
    transactionCount: incomeCount,
    totalOmzet,
    totalPaid,
    totalUnpaid,
    totalExpense,
    byMethod,
    byStore,
    recentItems: matched.slice(0, 8)
  };

  posRecapCache.set(cacheKey, summary);
  return summary;
}

async function getMonthlySalesRecap(cfgOrId = {}, monthPrefix = '', options = {}) {
  await ensureFinanceMirrorFresh(cfgOrId, { forceCheck: Boolean(options.forceRefresh) });
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const targetMonth = monthPrefix || getWitaDateBounds().monthPrefix;
  const storeFilter = options.allStores ? '' : resolveStoreFilter(cfg);
  const cacheKey = mirrorBotId + ':local_monthly:' + targetMonth + ':' + (storeFilter || 'ALL');
  if (!options.forceRefresh) { const cached = posRecapCache.get(cacheKey); if (cached) return cached; }
  const rawRows = typeof dbStore.getMirrorTransaksiByDateRange === 'function'
    ? unwrapRows(dbStore.getMirrorTransaksiByDateRange(targetMonth + '-01', targetMonth + '-31 23:59:59', mirrorBotId))
    : [];
  const calcLocalBucket = (rows) => {
    let grossIn = 0, transferIn = 0, refundIn = 0, grossOut = 0, transferOut = 0, refundOut = 0, incomeCount = 0;
    const byStore = {};
    for (const row of rows) {
      if (isDeletedTransactionRow(row)) continue;
      const masuk = Math.abs(Number(row.masuk ?? 0) || 0);
      const keluar = Math.abs(Number(row.keluar ?? 0) || 0);
      const meta = [row.tipe, row.jenis, row.type, row.kategori, row.category, row.keterangan].filter(Boolean).join(' ');
      const isTrf = /\b(?:transfer|mutasi|pindah\s+saldo|pindah\s+kas)\b/i.test(meta);
      const isRef = /\b(?:refund|batal|retur)\b/i.test(meta);
      if (masuk > 0) {
        grossIn += masuk;
        if (isTrf) transferIn += masuk;
        else if (isRef) refundIn += masuk;
        else {
          incomeCount += 1;
          const sk = String(row.toko || row.cabang || 'Umum').trim();
          if (!byStore[sk]) byStore[sk] = { count: 0, realIn: 0, omzet: 0 };
          byStore[sk].count += 1; byStore[sk].realIn += masuk; byStore[sk].omzet += masuk;
        }
      }
      if (keluar > 0) {
        grossOut += keluar;
        if (isTrf) transferOut += keluar;
        else if (isRef) refundOut += keluar;
      }
    }
    return { transactionCount: incomeCount, grossIn, transferIn, refundIn, realIn: Math.max(0, grossIn - transferIn - refundIn), grossOut, transferOut, refundOut, realOut: Math.max(0, grossOut - transferOut - refundOut), totalOmzet: Math.max(0, grossIn - transferIn - refundIn), totalUnpaid: 0, byStore };
  };
  const allBucket = calcLocalBucket(rawRows);
  const filteredBucket = storeFilter ? calcLocalBucket(rawRows.filter((r) => matchesStoreFilter(r.toko || r.cabang || r.store, storeFilter))) : allBucket;
  const summary = { monthPrefix: targetMonth, storeFilter: storeFilter || 'Semua Cabang', ...filteredBucket, allStoresSummary: allBucket };
  posRecapCache.set(cacheKey, summary);
  return summary;
}

async function getReceivablesSummary(cfgOrId = {}, options = {}) {
  await ensureFinanceMirrorFresh(cfgOrId, { forceCheck: Boolean(options.forceRefresh) });
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const storeFilter = options.allStores ? '' : resolveStoreFilter(cfg);

  const items = [];
  const seenCodes = new Set();

  // 1. Ambil dari tabel `public.piutang` (`sb_piutang`)
  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const monthStart = `${getWitaDateBounds().monthPrefix}-01T00:00:00+08:00`;
    const bundle = dbStore.getMirrorFinanceBundle(monthStart, mirrorBotId) || {};
    const piutangRows = unwrapRows(bundle.piutangRows || bundle.piutang || bundle.receivables);

    for (const p of piutangRows) { if (isDeletedTransactionRow(p)) continue;
      const total = Number(p.total_tagihan ?? 0) || 0;
      const paid = Number(p.dp ?? 0) || 0;
      const remaining = Math.max(0, Number(p.sisa_piutang ?? 0) || 0);
      const status = String(p.status || '').toLowerCase();
      const code = String(p.id_penjualan || '').trim();

      if (remaining > 0 && status !== 'lunas') {
        if (code) seenCodes.add(code.toLowerCase());
        items.push({
          id: code || '-',
          source: 'piutang',
          code: code || '-',
          customerName: String(p.nama_pelanggan || 'Pelanggan').trim(),
          store: '',
          total,
          paid,
          remaining,
          status: p.status || 'Belum Lunas',
          createdAt: p.waktu || '',
          itemsSummary: `Tagihan ${formatRupiah(total)}, DP ${formatRupiah(paid)}`
        });
      }
    }
  }

  // 2. Tambahkan sisa DP belum lunas dari `transaksi` jika belum tercatat di `piutang`
  const allTx = await fetchRecentTransactions(cfg, 500, options);
  for (const tx of allTx) {
    const txCodeLower = String(tx.code || '').toLowerCase();
    if (
      tx.direction === 'in' &&
      matchesStoreFilter(tx.store, storeFilter) &&
      tx.remaining > 0 &&
      (!txCodeLower || !seenCodes.has(txCodeLower))
    ) {
      items.push({
        id: tx.id,
        source: 'transaksi',
        code: tx.code || '-',
        customerName: tx.customerName,
        store: tx.store,
        total: tx.total,
        paid: tx.paid,
        remaining: tx.remaining,
        status: tx.paymentStatus,
        createdAt: tx.createdAt,
        itemsSummary: tx.itemsSummary
      });
    }
  }

  const trimmed = items.slice(0, 30);
  const totalReceivable = trimmed.reduce((acc, item) => acc + item.remaining, 0);

  return {
    count: trimmed.length,
    totalReceivable,
    items: trimmed
  };
}

async function getPayablesSummary(cfgOrId = {}) {
  await ensureFinanceMirrorFresh(cfgOrId);
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const items = [];

  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const monthStart = `${getWitaDateBounds().monthPrefix}-01T00:00:00+08:00`;
    const bundle = dbStore.getMirrorFinanceBundle(monthStart, mirrorBotId) || {};
    const utangRows = unwrapRows(bundle.utangRows || bundle.utang || bundle.payables);

    for (const u of utangRows) { if (isDeletedTransactionRow(u)) continue;
      const total = Number(u.total_tagihan ?? 0) || 0;
      const paid = Number(u.dp ?? 0) || 0;
      const remaining = Math.max(0, Number(u.sisa_utang ?? 0) || 0);
      const status = String(u.status || '').toLowerCase();
      const code = String(u.id_pembelian || '-').trim();

      if (remaining > 0 && status !== 'lunas') {
        items.push({
          id: code,
          code,
          supplier: String(u.supplier || 'Supplier').trim(),
          total,
          paid,
          remaining,
          status: u.status || 'Belum Lunas',
          createdAt: u.waktu || ''
        });
      }
    }
  }

  const trimmed = items.slice(0, 30);
  const totalPayable = trimmed.reduce((acc, item) => acc + item.remaining, 0);

  return {
    count: trimmed.length,
    totalPayable,
    items: trimmed
  };
}

async function getWalletBalancesSummary(cfgOrId = {}, options = {}) {
  await ensureFinanceMirrorFresh(cfgOrId, { forceCheck: Boolean(options.forceRefresh) });
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const cacheKey = `${mirrorBotId}:wallet_balances_all`;

  if (!options.forceRefresh) {
    const cached = posRecapCache.get(cacheKey);
    if (cached) return cached;
  }

  let rawRows = [];
  if (typeof dbStore.getMirrorTransaksiByDateRange === 'function') {
    const isInit =
      typeof dbStore.isSupabaseMirrorInitialized === 'function'
        ? dbStore.isSupabaseMirrorInitialized(mirrorBotId)
        : false;
    const mirrorTx = unwrapRows(
      dbStore.getMirrorTransaksiByDateRange('1970-01-01', '2999-12-31', mirrorBotId)
    );
    if (mirrorTx.length > 0 || isInit) {
      rawRows = mirrorTx;
    }
  }

  if (rawRows.length === 0) {
    const supabase = getSupabaseClient(cfg);
    if (supabase) {
      const tables = getTableNames(cfg);
      const fetched = await fetchRemoteTableRows(supabase, tables.transaksi, 50000, 1000);
      if (fetched.ok) rawRows = fetched.rows;
    }
  }

  const wallets = {
    'Cash Muflih Print': { masuk: 0, keluar: 0, saldo: 0 },
    'Cash Vi Printing': { masuk: 0, keluar: 0, saldo: 0 },
    'Rekening': { masuk: 0, keluar: 0, saldo: 0 },
    'Kas Bendahara': { masuk: 0, keluar: 0, saldo: 0 }
  };

  let activeRowCount = 0;
  for (const row of rawRows) {
    if (isDeletedTransactionRow(row)) continue;
    activeRowCount += 1;
    const masuk = Math.abs(Number(row.masuk ?? 0) || 0);
    const keluar = Math.abs(Number(row.keluar ?? 0) || 0);
    if (masuk === 0 && keluar === 0) continue;

    const wallet = normalizeKasirWallet(
      row.metode || row.metode_bayar || row.pembayaran || row.payment_method || '',
      row.toko || row.cabang || row.store || ''
    );
    if (!wallet) continue;

    if (!wallets[wallet]) {
      wallets[wallet] = { masuk: 0, keluar: 0, saldo: 0 };
    }
    wallets[wallet].masuk += masuk;
    wallets[wallet].keluar += keluar;
    wallets[wallet].saldo = wallets[wallet].masuk - wallets[wallet].keluar;
  }

  const totalCash =
    (wallets['Cash Muflih Print']?.saldo || 0) + (wallets['Cash Vi Printing']?.saldo || 0);
  const totalAllWallets = Object.values(wallets).reduce(
    (sum, w) => sum + (Number(w?.saldo) || 0),
    0
  );

  const result = {
    activeRowCount,
    wallets,
    totalCash,
    totalAllWallets
  };

  posRecapCache.set(cacheKey, result);
  return result;
}

function formatDetailedTransactionEntry(tx, idx, { detailed = false } = {}) {
  const storeTag = tx.store ? ` [${tx.store}]` : '';
  const header = `  ${idx + 1}. *[${tx.code || '-'}]* (${formatKasirDateTime(tx.createdAt)})${storeTag} — *${tx.typeLabel}*`;

  const who =
    tx.customerName && tx.customerName !== 'Pelanggan' && tx.customerName !== '-'
      ? tx.customerName
      : '';
  const ketText = String(tx.keterangan || '').trim();
  const descMain =
    who && ketText && !ketText.toLowerCase().startsWith(who.toLowerCase())
      ? `${who} — ${ketText}`
      : ketText || who || tx.itemsSummary || '-';

  const lines = [header, `     ✅ Ket/Subjek: ${descMain}`];

  if (Array.isArray(tx.itemLines) && tx.itemLines.length > 0) {
    const maxItems = detailed ? tx.itemLines.length : 8;
    const shownItems = tx.itemLines.slice(0, maxItems);
    lines.push(`     ✅ Rincian Item: ${shownItems.join(' ; ')}${tx.itemLines.length > maxItems ? ` (+${tx.itemLines.length - maxItems} item lainnya)` : ''}`);
  }

  const moneyParts = [];
  if (tx.direction === 'in') {
    if (tx.remaining > 0) {
      moneyParts.push(`Masuk/DP: *${formatRupiah(tx.paid)}*`);
      moneyParts.push(`Total: ${formatRupiah(tx.total)}`);
      moneyParts.push(`Sisa Piutang: *${formatRupiah(tx.remaining)}*`);
    } else {
      moneyParts.push(`Masuk: *${formatRupiah(tx.paid || tx.total)}*`);
    }
  } else {
    if (tx.remaining > 0) {
      moneyParts.push(`Keluar/DP: *${formatRupiah(tx.paid)}*`);
      moneyParts.push(`Total: ${formatRupiah(tx.total)}`);
      moneyParts.push(`Sisa Utang: *${formatRupiah(tx.remaining)}*`);
    } else {
      moneyParts.push(`Keluar: *${formatRupiah(tx.paid || tx.total)}*`);
    }
  }

  if (tx.diskon > 0) {
    moneyParts.push(`Diskon: ${formatRupiah(tx.diskon)}`);
  }
  moneyParts.push(`Dompet: *${tx.paymentMethod}*`);
  if (tx.paymentStatus && !/^lunas$/i.test(tx.paymentStatus)) {
    moneyParts.push(`Status: ${tx.paymentStatus}`);
  }

  lines.push(`     ✅ ${moneyParts.join(' | ')}`);
  return lines.join(String.fromCharCode(10));
}

async function buildAdminBusinessContext(cfgOrId = {}, userMessage = '', recentUserMessages = []) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  if (!isSupabaseConfigured(cfg)) return '';
  const syncCheck = await ensureFinanceMirrorFresh(cfg);

  const mirrorBotId = resolveMirrorBot(cfg);
  const lower = String(userMessage || '').toLowerCase();
  const wantsAllStores = /\b(?:semua\s+(?:toko|cabang)|gabungan|keseluruhan)\b/.test(lower);
  const targetDate = extractTargetDateWita(userMessage, recentUserMessages);
  const sections = [];

  // 0. Saldo Kas Terkini per Akun / Dompet (Akumulasi Seluruh Transaksi Aktif seperti Aplikasi Kasir)
  if (
    /\b(?:saldo|kas|dompet|rekening|cash|bendahara|keuangan|laporan|rekap|omzet|omset|transaksi|rincian|uang\s+masuk|uang\s+keluar)\b/.test(
      lower
    )
  ) {
    const bal = await getWalletBalancesSummary(cfg);
    const walletLines = Object.entries(bal.wallets).map(
      ([wName, info]) => `- ${wName}: *${formatRupiah(info.saldo)}*`
    );
    sections.push(
      [
        'SALDO KAS TERKINI PER AKUN (AKUMULASI SELURUH TRANSAKSI AKTIF SESUAI APLIKASI KASIR):',
        ...walletLines,
        `- Total Saldo Tunai (Cash): *${formatRupiah(bal.totalCash)}*`,
        `- Total Seluruh Saldo Kas: *${formatRupiah(bal.totalAllWallets)}*`
      ].join(String.fromCharCode(10))
    );
  }

  // 1. Rekap Penjualan Harian / Tanggal Tertentu
  if (
    /\b(?:omzet|omset|penjualan|pemasukan|pengeluaran|rekap|laporan|kasir|transaksi|pendapatan|hari\s+ini|kemarin)\b/.test(
      lower
    ) ||
    Boolean(targetDate)
  ) {
    const daily = await getSalesRecapByDate(cfg, targetDate, { allStores: wantsAllStores });
    const methodLines = Object.entries(daily.byMethod)
      .map(([k, v]) => `${normalizeKasirWallet(k, daily.storeFilter) || k}: ${formatRupiah(v)}`)
      .join(', ');
    const storeLines = Object.entries(daily.byStore)
      .map(([k, v]) => `${k} (${v.count} nota: ${formatRupiah(v.omzet)})`)
      .join('; ');

    sections.push(
      [
        `REKAP PENJUALAN & KAS POS (${daily.dateStr} | ${daily.storeFilter}):`,
        `- Jumlah Nota Masuk: ${daily.transactionCount} transaksi`,
        `- Total Omzet: ${formatRupiah(daily.totalOmzet)}`,
        `- Uang Masuk (Terbayar): ${formatRupiah(daily.totalPaid)}`,
        `- Piutang / Sisa Belum Lunas: ${formatRupiah(daily.totalUnpaid)}`,
        daily.totalExpense > 0 ? `- Pengeluaran Tercatat: ${formatRupiah(daily.totalExpense)}` : '',
        methodLines ? `- Rincian Dompet Masuk Hari Itu: ${methodLines}` : '',
        storeLines ? `- Rincian Cabang: ${storeLines}` : ''
      ]
        .filter(Boolean)
        .join(String.fromCharCode(10))
    );
  }

  // 1B. Lookup Detail Transaksi Spesifik berdasarkan Kode ID (PJ-..., PB-..., OP-..., TRF-..., TRX-...)
  const idMatches = [...String(userMessage || '').matchAll(/\b((?:PJ|PB|OP|TRF|TRX|PIU|UTG)-[A-Z0-9-]+)\b/gi)].map((m) =>
    m[1].toUpperCase()
  );
  if (idMatches.length > 0) {
    const allForId = await fetchRecentTransactions(cfg, 10000);
    const exactHits = allForId.filter((tx) =>
      idMatches.some((code) => String(tx.code || '').toUpperCase().includes(code))
    );
    if (exactHits.length > 0) {
      const detailBlocks = exactHits
        .slice(0, 10)
        .map((tx, idx) => formatDetailedTransactionEntry(tx, idx, { detailed: true }));
      sections.push(
        'DETAIL LENGKAP TRANSAKSI YANG DICARI:' + String.fromCharCode(10) + detailBlocks.join(String.fromCharCode(10))
      );
    }
  }

  // 1C. Daftar Rincian Transaksi Aktif
  if (
    /\b(?:transaksi|rincian|detail|uang\s+keluar|uang\s+masuk|pengeluaran|pemasukan|penjualan|pembelian|operasional|riwayat|mutasi)\b/.test(
      lower
    )
  ) {
    const sf = wantsAllStores ? '' : resolveStoreFilter(cfg);
    const wantOut =
      /\b(?:uang\s+keluar|pengeluaran|biaya|belanja|pembelian|operasional)\b/.test(lower) &&
      !/\b(?:uang\s+masuk|pemasukan|penjualan)\b/.test(lower);
    const wantIn =
      /\b(?:uang\s+masuk|pemasukan|penjualan)\b/.test(lower) && !wantOut;
    const dateRange = extractKasirDateRangeWita(userMessage, getWitaDateBounds().todayStr);
    const singleDayFilter = !dateRange && targetDate ? targetDate : '';
    const mCount = lower.match(/\b(\d{1,2})\s+transaksi\b/);
    const reqLimit =
      dateRange || singleDayFilter
        ? 60
        : Math.min(50, Math.max(1, Number(mCount && mCount[1]) || 25));

    const activeTx = (await fetchRecentTransactions(cfg, 1000))
      .filter((tx) => {
        if (!matchesStoreFilter(tx.store, sf)) return false;
        if (wantOut && tx.direction !== 'out') return false;
        if (wantIn && tx.direction !== 'in') return false;
        if (dateRange) {
          const d = getKasirDayOnly(tx.createdAt);
          if (!d || d < dateRange.start || d > dateRange.end) return false;
        } else if (singleDayFilter) {
          const d = getKasirDayOnly(tx.createdAt);
          if (d !== singleDayFilter) return false;
        }
        return true;
      })
      .slice(0, reqLimit);

    if (activeTx.length > 0) {
      const txLines = activeTx
        .map((tx, i) => formatDetailedTransactionEntry(tx, i, { detailed: activeTx.length <= 15 }))
        .join(String.fromCharCode(10));
      const rangeLabel = dateRange
        ? ' PERIODE ' + dateRange.start + ' s/d ' + dateRange.end
        : singleDayFilter
          ? ' TANGGAL ' + singleDayFilter
          : '';
      sections.push(
        'DAFTAR RINCIAN TRANSAKSI AKTIF' +
          rangeLabel +
          ' (TOTAL ' +
          activeTx.length +
          ' ITEM, DATA DIHAPUS SUDAH DISARING):' +
          String.fromCharCode(10) +
          txLines
      );
    }
  }

  // 2. Rekap Bulanan
  const targetMonth = extractTargetMonthWita(userMessage, recentUserMessages);
  if (targetMonth) {
    const monthly = await getMonthlySalesRecap(cfg, targetMonth, { allStores: wantsAllStores });
    const all = monthly.allStoresSummary || monthly;
    const lines = [
      'REKAP KEUANGAN BULANAN (' + monthly.monthPrefix + ' | SESUAI APLIKASI KASIR):',
      '- Real Pemasukan (Semua Akun Kasir): ' + formatRupiah(all.realIn) + ' (Kotor: ' + formatRupiah(all.grossIn) + ', Transfer/Mutasi: ' + formatRupiah(all.transferIn) + ', Refund/Batal: ' + formatRupiah(all.refundIn) + ')',
      '- Real Pengeluaran (Semua Akun Kasir): ' + formatRupiah(all.realOut) + ' (Kotor: ' + formatRupiah(all.grossOut) + ', Transfer/Mutasi: ' + formatRupiah(all.transferOut) + ', Refund/Batal: ' + formatRupiah(all.refundOut) + ')',
      '- Selisih Arus Kas Bersih Bulan Ini: ' + formatRupiah(all.realIn - all.realOut)
    ];
    if (monthly.storeFilter !== 'Semua Cabang') {
      lines.push('- Khusus Cabang ' + monthly.storeFilter + ': Real Pemasukan ' + formatRupiah(monthly.realIn) + ' | Real Pengeluaran ' + formatRupiah(monthly.realOut));
    }
    sections.push(lines.join(String.fromCharCode(10)));
  }

  // 3. Cek Piutang / Belum Lunas
  if (/\b(?:piutang|belum\s+lunas|tagihan|dp|sisa\s+bayar|bon)\b/.test(lower)) {
    const rec = await getReceivablesSummary(cfg, { allStores: wantsAllStores });
    const topLines = rec.items
      .slice(0, 15)
      .map(
        (tx) =>
          `  ✅ [${tx.code || '-'}] ${tx.customerName}: sisa ${formatRupiah(tx.remaining)} (total ${formatRupiah(tx.total)})`
      )
      .join(String.fromCharCode(10));
    sections.push(
      [
        `DAFTAR PIUTANG / BELUM LUNAS (${rec.count} item, total ${formatRupiah(rec.totalReceivable)}):`,
        topLines || '  - Tidak ada piutang aktif.'
      ].join(String.fromCharCode(10))
    );
  }

  // 4. Cek Utang Supplier
  if (/\b(?:utang|hutang|supplier|pembelian)\b/.test(lower)) {
    const pay = await getPayablesSummary(cfg);
    const payLines = pay.items
      .slice(0, 15)
      .map(
        (u) =>
          `  ✅ [${u.code || '-'}] ${u.supplier}: sisa ${formatRupiah(u.remaining)} (total ${formatRupiah(u.total)})`
      )
      .join(String.fromCharCode(10));
    sections.push(
      [
        `DAFTAR UTANG SUPPLIER (${pay.count} item, total ${formatRupiah(pay.totalPayable)}):`,
        payLines || '  - Tidak ada utang supplier aktif.'
      ].join(String.fromCharCode(10))
    );
  }

  // 5. Cek Stok / Bahan Menipis
  if (/\b(?:stok|stock|bahan|kertas|tinta|inventaris|habis|menipis)\b/.test(lower)) {
    const onlyLow = /\b(?:menipis|habis|kurang|restock|belanja)\b/.test(lower);
    const stockCtx = await formatStockContextForAI(cfg, userMessage, {
      onlyLowStock: onlyLow,
      ignoreStoreFilter: wantsAllStores
    });
    if (stockCtx) sections.push(stockCtx);
  }

  // 6. Pencarian Spesifik Nama Pelanggan / Nota / Supplier pada Mirror Keuangan
  if (typeof dbStore.searchMirrorFinanceByTerms === 'function') {
    const searchTokens = String(userMessage || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 3 &&
          ![
            'cek', 'lihat', 'tampilkan', 'data', 'info', 'berapa', 'hari', 'ini',
            'kemarin', 'bulan', 'omzet', 'omset', 'rekap', 'laporan', 'stok',
            'piutang', 'utang', 'hutang', 'transaksi', 'nota', 'saldo', 'kas',
            'rincian', 'detail', 'dompet', 'rekening', 'cash', 'bendahara'
          ].includes(w)
      );

    if (searchTokens.length > 0) {
      const piutangMap = getPiutangLookupMap(mirrorBotId);
      const utangMap = getUtangLookupMap(mirrorBotId);
      const searchRes = dbStore.searchMirrorFinanceByTerms(searchTokens, mirrorBotId) || {};
      const trxHits = unwrapRows(searchRes.trxList).filter((h) => !isDeletedTransactionRow(h)).slice(0, 8);
      const piutangHits = unwrapRows(searchRes.piutangList).slice(0, 5);
      const utangHits = unwrapRows(searchRes.utangList).slice(0, 5);

      const hitLines = [];
      for (const h of trxHits) {
        const idStr = String(h.id || '').trim();
        const norm = normalizeTransactionRow(
          h,
          piutangMap.get(idStr) || null,
          utangMap.get(idStr) || null
        );
        hitLines.push(formatDetailedTransactionEntry(norm, hitLines.length, { detailed: true }));
      }
      for (const p of piutangHits) {
        hitLines.push(
          `  ✅ [PIUTANG:${p.id_penjualan || '-'}] ${p.nama_pelanggan || '-'} — sisa ${formatRupiah(
            Number(p.sisa_piutang || 0)
          )} (total ${formatRupiah(Number(p.total_tagihan || 0))}, status: ${p.status || '-'})`
        );
      }
      for (const u of utangHits) {
        hitLines.push(
          `  ✅ [UTANG:${u.id_pembelian || '-'}] ${u.supplier || '-'} — sisa ${formatRupiah(
            Number(u.sisa_utang || 0)
          )} (total ${formatRupiah(Number(u.total_tagihan || 0))}, status: ${u.status || '-'})`
        );
      }

      if (hitLines.length > 0) {
        sections.push(`HASIL PENCARIAN TRANSAKSI / PIUTANG / UTANG TERKAIT:\n${hitLines.join(String.fromCharCode(10))}`);
      }
    }
  }

  if (syncCheck && syncCheck.synced && sections.length > 0) {
    sections.unshift(
      'INFO SINKRONISASI OTOMATIS: Terdeteksi perbedaan data terbaru antara database server lokal dan Supabase, tabel (' +
        syncCheck.syncedTables.join(', ') +
        ') telah disinkronkan secara otomatis sebelum menyusun laporan ini.'
    );
  }
  return sections.join(String.fromCharCode(10) + String.fromCharCode(10));
}

async function getLiveFinanceSection(cfgOrId = {}, userMessage = '', recentUserMessages = []) {
  return buildAdminBusinessContext(cfgOrId, userMessage, recentUserMessages);
}

// ============================================================================
// MUTASI LANGSUNG KEUANGAN KE SUPABASE + UPDATE SQLITE MIRROR
// ============================================================================
async function mutateSupabaseFinance(cfgOrId = {}, mutation = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, error: 'Supabase belum dikonfigurasi untuk akun ini.' };
  }

  const tables = getTableNames(cfg);
  const targetLogical = String(mutation.table || 'transaksi').trim().toLowerCase();
  const remoteTable = tables[targetLogical] || targetLogical;
  const action = String(mutation.action || 'insert').trim().toLowerCase();
  const payload = mutation.data && typeof mutation.data === 'object' ? { ...mutation.data } : {};

  const pkColumn =
    targetLogical === 'piutang'
      ? 'id_penjualan'
      : targetLogical === 'utang'
        ? 'id_pembelian'
        : 'id';

  // Pastikan kolom jsonb dikirim sebagai objek/array valid
  if (typeof payload.detail_json === 'string') {
    payload.detail_json = parseJsonSafe(payload.detail_json, {});
  }
  if (typeof payload.harga_toko === 'string') {
    payload.harga_toko = parseJsonSafe(payload.harga_toko, {});
  }

  try {
    if (action === 'insert') {
      // Pastikan Primary Key NOT NULL terisi untuk tabel ber-PK text
      if (targetLogical === 'transaksi' && !payload.id) {
        payload.id = `TRX-${Date.now()}`;
      } else if (targetLogical === 'piutang' && !payload.id_penjualan) {
        payload.id_penjualan = `PIU-${Date.now()}`;
      } else if (targetLogical === 'utang' && !payload.id_pembelian) {
        payload.id_pembelian = `UTG-${Date.now()}`;
      }

      const { data, error } = await supabase.from(remoteTable).insert(payload).select().single();
      if (error) throw new Error(error.message);

      if (data && typeof dbStore.applySupabaseWebhookEvent === 'function') {
        dbStore.applySupabaseWebhookEvent(
          { type: 'INSERT', table: targetLogical, record: data, old_record: null },
          mirrorBotId
        );
      }
      invalidateSupabaseCache('finance');
      return { ok: true, action: 'insert', table: targetLogical, record: data };
    }

    if (action === 'update') {
      const id = mutation.id ?? payload[pkColumn] ?? payload.id;
      if (id === undefined || id === null) throw new Error(`${pkColumn} wajib diisi untuk update.`);
      delete payload[pkColumn];
      delete payload.id;

      const { data, error } = await supabase
        .from(remoteTable)
        .update(payload)
        .eq(pkColumn, id)
        .select()
        .single();
      if (error) throw new Error(error.message);

      if (data && typeof dbStore.applySupabaseWebhookEvent === 'function') {
        dbStore.applySupabaseWebhookEvent(
          { type: 'UPDATE', table: targetLogical, record: data, old_record: { [pkColumn]: id } },
          mirrorBotId
        );
      }
      invalidateSupabaseCache('finance');
      return { ok: true, action: 'update', table: targetLogical, record: data };
    }

    if (action === 'delete') {
      const id = mutation.id ?? payload[pkColumn] ?? payload.id;
      if (id === undefined || id === null) throw new Error(`${pkColumn} wajib diisi untuk delete.`);

      const { error } = await supabase.from(remoteTable).delete().eq(pkColumn, id);
      if (error) throw new Error(error.message);

      if (typeof dbStore.applySupabaseWebhookEvent === 'function') {
        dbStore.applySupabaseWebhookEvent(
          { type: 'DELETE', table: targetLogical, record: null, old_record: { [pkColumn]: id } },
          mirrorBotId
        );
      }
      invalidateSupabaseCache('finance');
      return { ok: true, action: 'delete', table: targetLogical, id };
    }

    throw new Error(`Aksi mutasi tidak dikenal: ${action}`);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ============================================================================
// MUTASI HARGA & S&K PRODUK (`public.products` + SINKRON MIRROR SQLITE LOKAL)
// ============================================================================
async function updateProductPrice(cfgOrId = {}, params = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, error: 'Supabase belum dikonfigurasi untuk akun ini.' };
  }

  const tables = getTableNames(cfg);
  const rawNames = Array.isArray(params.nama)
    ? params.nama.map((n) => String(n || '').trim()).filter(Boolean)
    : String(params.nama || params.name || '').trim()
      ? [String(params.nama || params.name).trim()]
      : [];
  const targetId = String(params.id || '').trim();
  const targetCategory = String(params.kategori || params.category || '').trim();
  const applyAll =
    params.semua === true || /^(true|1|ya|semua|all)$/i.test(String(params.semua || '').trim());

  const hasFilterHarga =
    params.filter_harga !== undefined && params.filter_harga !== null && params.filter_harga !== '';
  const hasFilterPromo =
    params.filter_harga_promo !== undefined &&
    params.filter_harga_promo !== null &&
    params.filter_harga_promo !== '';

  if (!rawNames.length && !targetId && !targetCategory && !applyAll && !hasFilterHarga && !hasFilterPromo) {
    return { ok: false, error: 'Target produk (nama, kategori, filter harga, atau semua) wajib diisi.' };
  }

  let allProducts = [];
  if (typeof dbStore.getMirrorProducts === 'function') {
    allProducts = unwrapRows(dbStore.getMirrorProducts(mirrorBotId));
  }
  if (!allProducts.length) {
    const { data: remoteRows, error: fetchErr } = await supabase
      .from(tables.products)
      .select('*')
      .limit(500);
    if (fetchErr) {
      return { ok: false, error: `Gagal memuat daftar produk: ${fetchErr.message}` };
    }
    allProducts = Array.isArray(remoteRows) ? remoteRows : [];
  }

  let matchedProducts = [];

  if (targetId) {
    const found = allProducts.find((p) => String(p.id) === targetId);
    if (found) matchedProducts.push(found);
  } else if (rawNames.length > 0) {
    const nameList =
      rawNames.length === 1 &&
      rawNames[0].includes(',') &&
      !allProducts.some((p) => String(p.nama || '').trim().toLowerCase() === rawNames[0].toLowerCase())
        ? rawNames[0].split(',').map((s) => s.trim()).filter(Boolean)
        : rawNames;

    for (const singleName of nameList) {
      const qLower = singleName.toLowerCase();
      const qCompact = qLower.replace(/[^a-z0-9]/g, '');

      let found =
        allProducts.find((p) => String(p.nama || '').trim().toLowerCase() === qLower) ||
        allProducts.find(
          (p) => String(p.nama || '').toLowerCase().replace(/[^a-z0-9]/g, '') === qCompact
        ) ||
        null;

      if (!found) {
        const partials = allProducts.filter((p) =>
          String(p.nama || '').toLowerCase().includes(qLower)
        );
        if (partials.length === 1) {
          found = partials[0];
        } else if (partials.length > 1) {
          const sample = partials.slice(0, 5).map((p) => p.nama).join(', ');
          return {
            ok: false,
            error: `Nama "${singleName}" cocok dengan beberapa produk (${sample}). Sebutkan nama persis atau gunakan filter kategori.`
          };
        }
      }

      if (!found) {
        return { ok: false, error: `Produk "${singleName}" tidak ditemukan di katalog.` };
      }
      if (!matchedProducts.some((m) => m.id === found.id)) {
        matchedProducts.push(found);
      }
    }
  } else if (targetCategory) {
    const catLower = targetCategory.toLowerCase();
    const exactCat = allProducts.filter(
      (p) => String(p.kategori || '').trim().toLowerCase() === catLower
    );
    matchedProducts =
      exactCat.length > 0
        ? exactCat
        : allProducts.filter((p) => String(p.kategori || '').toLowerCase().includes(catLower));
  } else if (applyAll || hasFilterHarga || hasFilterPromo) {
    matchedProducts = [...allProducts];
  }

  // Terapkan filter tambahan berdasarkan harga jual lama atau harga promo lama jika diminta
  if (hasFilterHarga) {
    const expectedHarga = Number(String(params.filter_harga).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(expectedHarga)) {
      return { ok: false, error: 'Nominal filter_harga tidak valid.' };
    }
    matchedProducts = matchedProducts.filter((p) => Number(p.harga || 0) === expectedHarga);
  }

  if (hasFilterPromo) {
    const expectedPromo = Number(String(params.filter_harga_promo).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(expectedPromo)) {
      return { ok: false, error: 'Nominal filter_harga_promo tidak valid.' };
    }
    matchedProducts = matchedProducts.filter(
      (p) => Boolean(p.is_promo) && Number(p.harga_promo || 0) === expectedPromo
    );
  }

  if (matchedProducts.length === 0) {
    return {
      ok: false,
      error: `Tidak ditemukan produk yang cocok dengan kriteria tersebut.`
    };
  }

  const updatePayload = {};
  if (params.harga !== undefined && params.harga !== null && params.harga !== '') {
    const numHarga = Number(String(params.harga).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(numHarga) || numHarga < 0) {
      return { ok: false, error: 'Nominal harga jual tidak valid.' };
    }
    updatePayload.harga = numHarga;
  }

  if (
    params.harga_promo !== undefined &&
    params.harga_promo !== null &&
    params.harga_promo !== ''
  ) {
    const numPromo = Number(String(params.harga_promo).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(numPromo) || numPromo < 0) {
      return { ok: false, error: 'Nominal harga promo tidak valid.' };
    }
    updatePayload.harga_promo = numPromo;
    if (params.is_promo === undefined) {
      updatePayload.is_promo = numPromo > 0;
    }
  }

  if (typeof params.is_promo === 'boolean') {
    updatePayload.is_promo = params.is_promo;
  } else if (typeof params.is_promo === 'string' && params.is_promo.trim() !== '') {
    updatePayload.is_promo = /^(true|1|ya|aktif)$/i.test(params.is_promo.trim());
  }

  if (params.snk_promo !== undefined) {
    updatePayload.snk_promo = String(params.snk_promo || '').trim();
  }

  if (Object.keys(updatePayload).length === 0) {
    return { ok: false, error: 'Tidak ada kolom harga atau S&K yang diubah.' };
  }

  const targetIds = matchedProducts.map((p) => p.id);
  const previousMap = new Map(
    matchedProducts.map((p) => [
      p.id,
      {
        nama: p.nama,
        harga: p.harga,
        harga_promo: p.harga_promo,
        is_promo: p.is_promo,
        snk_promo: p.snk_promo
      }
    ])
  );

  try {
    const { data, error } = await supabase
      .from(tables.products)
      .update(updatePayload)
      .in('id', targetIds)
      .select();

    if (error) {
      throw new Error(error.message);
    }

    const updatedRows = Array.isArray(data) ? data : [];
    if (typeof dbStore.applySupabaseWebhookEvent === 'function') {
      for (const row of updatedRows) {
        dbStore.applySupabaseWebhookEvent(
          {
            type: 'UPDATE',
            table: 'products',
            record: row,
            old_record: { id: row.id }
          },
          mirrorBotId
        );
      }
    }

    invalidateSupabaseCache('products');

    return {
      ok: true,
      updatedCount: updatedRows.length,
      products: updatedRows,
      product: updatedRows[0] || null,
      previous: updatedRows[0] ? previousMap.get(updatedRows[0].id) : null
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ============================================================================
// PENCATATAN PELANGGAN / LEAD NON-BLOCKING KE SUPABASE
// ============================================================================
async function upsertCustomerLead(cfgOrId = {}, { phone, name, lastMessage = '' } = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const supabase = getSupabaseClient(cfg);
  const normPhone = normalizePhoneSafe(phone);
  if (!supabase || !normPhone || !/^62\d{8,13}$/.test(normPhone)) return false;

  const tableName = String(
    cfg.supabase_customers_table || process.env.SUPABASE_CUSTOMERS_TABLE || ''
  ).trim();
  if (!tableName) return false;

  try {
    const payload = {
      no_hp: normPhone,
      nama: String(name || 'Pelanggan WA').trim(),
      toko: resolveStoreFilter(cfg) || cfg.store_name || '',
      pesan_terakhir: String(lastMessage || '').slice(0, 300),
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase.from(tableName).upsert(payload, { onConflict: 'no_hp' });
    return !error;
  } catch (_) {
    return false;
  }
}


// ============================================================================
// KONTEKS PENCOCOKAN MUTASI BANK (PDF) DENGAN TRANSAKSI TRANSFER KASIR
// ============================================================================
async function buildTransferMutationContextForAI(cfgOrId = {}, userMessage = '', recentUserMessages = []) {
  const _fs = require('fs');
  const _path = require('path');
  const cfg = getEffectiveBotConfig(cfgOrId);
  if (!isSupabaseConfigured(cfg)) return '';

  await ensureFinanceMirrorFresh(cfg).catch(() => {});

  const combinedText = [userMessage, ...(recentUserMessages || []).slice(-2)].join(' ');
  const todayYmd = getWitaDateBounds().todayStr;
  const dateRange = extractKasirDateRangeWita(combinedText, todayYmd);
  const singleDate = !dateRange ? extractTargetDateWita(userMessage, recentUserMessages) : '';

  const allTx = await fetchRecentTransactions(cfg, 800);

  const isBankOrTransferTx = (tx) => {
    const pm = String(tx.paymentMethod || '').toLowerCase();
    return (
      pm === 'rekening' ||
      tx.isTransfer ||
      /\b(?:rek|transfer|tf|bank|bca|bri|bni|mandiri|bsi|seabank|jago|qris)\b/i.test(pm)
    );
  };

  const withinDateWindow = (tx) => {
    const d = getKasirDayOnly(tx.createdAt);
    if (!d) return true;
    if (dateRange) return d >= dateRange.start && d <= dateRange.end;
    if (singleDate) {
      const base = new Date(singleDate + 'T12:00:00Z').getTime();
      const cur = new Date(d + 'T12:00:00Z').getTime();
      return Math.abs(cur - base) <= 2 * 86400000;
    }
    const cutoff = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    return d >= cutoff;
  };

  const bankTxList = allTx.filter((tx) => isBankOrTransferTx(tx) && withinDateWindow(tx)).slice(0, 250);
  const nonBankCompareList = allTx
    .filter((tx) => !isBankOrTransferTx(tx) && withinDateWindow(tx))
    .slice(0, 120);

  let waProofLines = [];
  try {
    const proofLogPath = _path.join(__dirname, '..', '..', 'data', 'transfer-proof-logs.json');
    if (_fs.existsSync(proofLogPath)) {
      const rawLogs = JSON.parse(_fs.readFileSync(proofLogPath, 'utf8') || '[]');
      if (Array.isArray(rawLogs)) {
        waProofLines = rawLogs.slice(-80).map((p) => {
          const dt = p.createdAt ? formatWitaDateTime(new Date(Number(p.createdAt))) : '-';
          return `• [${dt}] Pengirim: ${p.senderPhone || '-'} | Nominal: ${formatRupiah(p.nominal || 0)} | Bank/Metode: ${p.method || '-'} | Tujuan: ${p.matchedAccount || '-'} | Ref: ${p.refId || '-'} | ID Kasir: ${p.trxId || 'BELUM_COCOK'} (${p.status || '-'})`;
        });
      }
    }
  } catch (_) {}

  const formatCompactTx = (tx) => {
    const dirLabel = tx.direction === 'out' ? 'KELUAR' : 'MASUK';
    const paidNominal = tx.direction === 'out' ? (tx.keluar || tx.paid || tx.total) : (tx.masuk || tx.paid || tx.total);
    const sisaTag = tx.remaining > 0 ? ` | Sisa Piutang/Utang: ${formatRupiah(tx.remaining)}` : '';
    const trfTag = tx.isTransfer ? ' [MUTASI/INTERNAL]' : '';
    const who = tx.customerName && tx.customerName !== 'Pelanggan' ? tx.customerName : '-';
    return `• [${tx.code || '-'}] ${formatKasirDateTime(tx.createdAt)} | ${tx.store || '-'} | ${dirLabel}${trfTag} | Nominal: ${formatRupiah(paidNominal)} (Total: ${formatRupiah(tx.total)}${sisaTag}) | Dompet: ${tx.paymentMethod} | Subjek: ${who} | Ket: ${tx.itemsSummary}`;
  };

  const sections = [];
  sections.push(
    bankTxList.length > 0
      ? `DATA TRANSAKSI REKENING / TRANSFER KASIR (${bankTxList.length} transaksi lintas cabang):\n${bankTxList.map(formatCompactTx).join('\n')}`
      : 'DATA TRANSAKSI REKENING / TRANSFER KASIR: Tidak ditemukan transaksi rekening pada rentang tanggal tersebut.'
  );

  if (nonBankCompareList.length > 0) {
    sections.push(
      `DATA TRANSAKSI TUNAI / PIUTANG PEMBANDING (Cek jika transfer tercatat sebagai Cash atau belum dilunasi):\n${nonBankCompareList.map(formatCompactTx).join('\n')}`
    );
  }

  if (waProofLines.length > 0) {
    sections.push(
      `LOG BUKTI TRANSFER YANG MASUK VIA WHATSAPP (${waProofLines.length} terbaru):\n${waProofLines.join('\n')}`
    );
  }

  return sections.join('\n\n');
}

module.exports = {
  buildTransferMutationContextForAI,
  resolveSupabaseCredentials,
  getSupabaseClient,
  isSupabaseConfigured,
  invalidateSupabaseCache,
  resolveStoreFilter,
  matchesStoreFilter,
  syncSupabaseTableToLocal,
  syncAllSupabaseTablesToLocal,
  getLocalPriceAdjustmentsConfig,
  normalizeProductRow,
  getCatalogProducts,
  searchCatalogProducts,
  formatCatalogContextForAI,
  getLiveCatalogSection,
  buildDirectCatalogReply,
  resolveProductImagesForSending,
  normalizeStockRow,
  getStockItems,
  searchStockItems,
  formatStockContextForAI,
  getLiveStockSection,
  adjustStockFromItems,
  normalizeTransactionRow,
  fetchRecentTransactions,
  findCustomerTransactions,
  formatTransactionStatusReply,
  findMatchingIncomingTransaction,
  getSalesRecapByDate,
  getMonthlySalesRecap,
  getReceivablesSummary,
  getPayablesSummary,
  calculateCatalogOrder,
  formatPriceCalculationText,
  buildDirectPriceCalculationReply,
  normalizeKasirWallet,
  getWalletBalancesSummary,
  formatDetailedTransactionEntry,
  ensureFinanceMirrorFresh,
  buildAdminBusinessContext,
  getLiveFinanceSection,
  mutateSupabaseFinance,
  updateProductPrice,
  upsertCustomerLead
};