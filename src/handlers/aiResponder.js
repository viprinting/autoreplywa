const ctx = require('./handlerContext');
const { dbStore, userConversationState, applyReplyVariables, isCurrentlyOffHours, updateProductPrice, addCatalogProducts, deleteCatalogProducts, resolveProductImagesForSending, syncAllSupabaseTablesToLocal, syncSupabaseTableToLocal, getCatalogProducts, buildDirectPriceCalculationReply, buildDirectDailyFinanceReport, sendBotText, startTypingIndicator, qrisSvc, cashierSvc, pendingUnreadMsgKeys, QUESTION_INTENT_SPECS, adminMenuSessions, pendingRuleFollowups, recentAdminEscalations, INDEFINITE_TAKEOVER_MINUTES, DEFAULT_OFF_HOURS_GREETING_TEMPLATE, offHoursLastSentMap } = ctx;
// Lazy cross-module wrappers (bebas circular dependency)
const extractActionTagPayloads = (...args) => ctx.extractActionTagPayloads(...args);
const executePhoneListAction = (...args) => ctx.executePhoneListAction(...args);
const sendProductImagesToChat = (...args) => ctx.sendProductImagesToChat(...args);
const flushUnreadMessageKeys = (...args) => ctx.flushUnreadMessageKeys(...args);
const extractIncomingImageAttachment = (...args) => ctx.extractIncomingImageAttachment(...args);
const extractIncomingPdfAttachment = (...args) => ctx.extractIncomingPdfAttachment(...args);
const normalizeKeywordText = (...args) => ctx.normalizeKeywordText(...args);
const isRuleRoleMatched = (...args) => ctx.isRuleRoleMatched(...args);
const normalizeMatchedRule = (...args) => ctx.normalizeMatchedRule(...args);
const normalizeIndonesianChatText = (...args) => ctx.normalizeIndonesianChatText(...args);
const isGreetingOrGeneralCatalogQuery = (...args) => ctx.isGreetingOrGeneralCatalogQuery(...args);
const rememberDiscussedProducts = (...args) => ctx.rememberDiscussedProducts(...args);
const getRecentDiscussedProducts = (...args) => ctx.getRecentDiscussedProducts(...args);
const detectProductMentionsInText = (...args) => ctx.detectProductMentionsInText(...args);
const isConfigFlagEnabled = (...args) => ctx.isConfigFlagEnabled(...args);
const persistBotConfigPatch = (...args) => ctx.persistBotConfigPatch(...args);
const formatPausedListReport = (...args) => ctx.formatPausedListReport(...args);
const trackSentBotMessage = (...args) => ctx.trackSentBotMessage(...args);
const extractQuotedSummary = (...args) => ctx.extractQuotedSummary(...args);
const buildAdminTaskMenuText = (...args) => ctx.buildAdminTaskMenuText(...args);
const handleAdminNumericFlow = (...args) => ctx.handleAdminNumericFlow(...args);
const clearAdminMenuSessionsForSender = (...args) => ctx.clearAdminMenuSessionsForSender(...args);
const revokeDynamicAdminSession = (...args) => ctx.revokeDynamicAdminSession(...args);
const handleAdminWhatsAppCommand = (...args) => ctx.handleAdminWhatsAppCommand(...args);
const appendOffHoursAdminHandoffNotice = (...args) => ctx.appendOffHoursAdminHandoffNotice(...args);
const saveChatLogSafe = (...args) => ctx.saveChatLogSafe(...args);
const isCustomerAwaitingAdmin = (...args) => ctx.isCustomerAwaitingAdmin(...args);
const forwardToConfiguredGroups = (...args) => ctx.forwardToConfiguredGroups(...args);


// [PATCH: PROMO-BULK-EDIT-V1]
function normalizeUbahHargaPayload(raw = {}) {
  if (!raw || typeof raw !== 'object') return raw;
  const out = { ...raw };

  if (out.filter_harga_promo === undefined) {
    if (out.harga_promo_lama !== undefined) out.filter_harga_promo = out.harga_promo_lama;
    else if (out.promo_lama !== undefined) out.filter_harga_promo = out.promo_lama;
    else if (out.old_harga_promo !== undefined) out.filter_harga_promo = out.old_harga_promo;
  }
  if (out.filter_harga === undefined && out.harga_lama !== undefined) {
    out.filter_harga = out.harga_lama;
  }
  if (out.min_pemesanan_promo === undefined) {
    if (out.min_promo !== undefined) out.min_pemesanan_promo = out.min_promo;
    else if (out.minimal_promo !== undefined) out.min_pemesanan_promo = out.minimal_promo;
    else if (out.min_order_promo !== undefined) out.min_pemesanan_promo = out.min_order_promo;
  }
  if (out.max_pemesanan_promo === undefined) {
    if (out.max_promo !== undefined) out.max_pemesanan_promo = out.max_promo;
    else if (out.maksimal_promo !== undefined) out.max_pemesanan_promo = out.maksimal_promo;
    else if (out.maks_promo !== undefined) out.max_pemesanan_promo = out.maks_promo;
    else if (out.max_order_promo !== undefined) out.max_pemesanan_promo = out.max_order_promo;
  }
  if (out.snk_promo === undefined) {
    if (out.snk !== undefined) out.snk_promo = out.snk;
    else if (out.syarat_promo !== undefined) out.snk_promo = out.syarat_promo;
  }

  const toCleanInt = (v) => {
    if (v === null || v === undefined || v === '') return v;
    if (typeof v === 'number') return Math.round(v);
    const digits = String(v).replace(/[^\d-]/g, '');
    return digits ? parseInt(digits, 10) : v;
  };

  if (out.filter_harga_promo !== undefined) out.filter_harga_promo = toCleanInt(out.filter_harga_promo);
  if (out.filter_harga !== undefined) out.filter_harga = toCleanInt(out.filter_harga);
  if (out.harga !== undefined) out.harga = toCleanInt(out.harga);
  if (out.harga_promo !== undefined) {
    out.harga_promo = toCleanInt(out.harga_promo);
    if (out.is_promo === undefined) {
      out.is_promo = Number(out.harga_promo) > 0;
    }
  }
  if (out.min_pemesanan_promo !== undefined && out.min_pemesanan_promo !== null) {
    out.min_pemesanan_promo = Math.max(1, Number(toCleanInt(out.min_pemesanan_promo)) || 1);
  }
  if (out.max_pemesanan_promo !== undefined) {
    if (
      out.max_pemesanan_promo === null ||
      /^(?:null|tanpa\s+batas|unlimited|none|-)$/i.test(String(out.max_pemesanan_promo).trim())
    ) {
      out.max_pemesanan_promo = null;
    } else {
      const parsedMax = Number(toCleanInt(out.max_pemesanan_promo));
      out.max_pemesanan_promo = parsedMax > 0 ? parsedMax : null;
    }
  }
  if (out.snk_promo !== undefined && out.snk_promo !== null) {
    out.snk_promo = String(out.snk_promo).trim();
  }

  return out;
}

function parseDirectAdminPromoCommand(rawText = '') {
  const original = String(rawText || '').trim();
  if (!original) return null;

  if (/^(?:apa|apakah|bagaimana|gimana|kenapa|mengapa|maksudnya|berarti)\b/i.test(original) || /\?\s*$/.test(original)) {
    return null;
  }

  if (!/^(?:tolong\s+|coba\s+|mohon\s+|silakan\s+)?(?:ubah|ganti|update|set|atur|tetapkan|edit)\b/i.test(original)) {
    return null;
  }
  if (!/\b(?:harga\s+promo|minimal\s+promo|min\.?\s*promo|maksimal\s+promo|maks\.?\s*promo|max\.?\s*promo)\b/i.test(original)) {
    return null;
  }

  let working = original;
  const payload = {};

  // 1. Ekstrak S&K terlebih dahulu agar angka di dalam S&K tidak bentrok dengan min/max promo
  const snkMatch = working.match(
    /(?:,\s*|\s+)(?:s\s*&\s*k|snk|syarat\s*(?:&|dan)\s*ketentuan)(?:\s+promo)?\s*(?:[:=]\s*|\s+)(?:"([^"]+)"|'([^']+)'|\u201c([^\u201d]+)\u201d|(.+))$/i
  );
  if (snkMatch) {
    const snkVal = (snkMatch[1] ?? snkMatch[2] ?? snkMatch[3] ?? snkMatch[4] ?? '').trim();
    payload.snk_promo = /^(?:-|kosong|hapus)$/i.test(snkVal) ? '' : snkVal;
    working = working.slice(0, snkMatch.index).trim();
  }

  const parseNumToken = (s) => {
    const cleaned = String(s || '').replace(/[^\d]/g, '');
    return cleaned ? parseInt(cleaned, 10) : NaN;
  };

  // 2. Ekstrak minimal pemesanan promo
  const minMatch = working.match(
    /\b(?:minimal|min\.?)\s*(?:pemesanan\s+|order\s+)?promo\s*(?:menjadi\s+|jadi\s+|ke\s+|=\s*|\s+)(?:rp\.?\s*)?(\d[\d.]*)/i
  );
  if (minMatch) {
    const minVal = parseNumToken(minMatch[1]);
    if (!Number.isNaN(minVal) && minVal >= 1) {
      payload.min_pemesanan_promo = minVal;
    }
    working = (working.slice(0, minMatch.index) + ' ' + working.slice(minMatch.index + minMatch[0].length)).trim();
  }

  // 3. Ekstrak maksimal pemesanan promo
  const maxMatch = working.match(
    /\b(?:maksimal|maks\.?|max\.?)\s*(?:pemesanan\s+|order\s+)?promo\s*(?:menjadi\s+|jadi\s+|ke\s+|=\s*|\s+)(?:rp\.?\s*)?(\d[\d.]*|tanpa\s+batas|unlimited|null)/i
  );
  if (maxMatch) {
    if (/^(?:tanpa\s+batas|unlimited|null)$/i.test(maxMatch[1])) {
      payload.max_pemesanan_promo = null;
    } else {
      const maxVal = parseNumToken(maxMatch[1]);
      if (!Number.isNaN(maxVal)) {
        payload.max_pemesanan_promo = maxVal > 0 ? maxVal : null;
      }
    }
    working = (working.slice(0, maxMatch.index) + ' ' + working.slice(maxMatch.index + maxMatch[0].length)).trim();
  }

  // 4. Ekstrak kategori jika disebutkan eksplisit
  const catMatch = working.match(
    /\bkategori\s+(Undangan\s+(?:Basic|Premium|Exclusive)|[a-zA-Z0-9\s_-]+?)(?=\s+(?:harga|promo|dari|menjadi|jadi|ke|dengan|$))/i
  );
  if (catMatch && catMatch[1]) {
    payload.kategori = catMatch[1].trim();
  }

  // 5. Ekstrak harga promo lama & baru
  const rangePromoMatch = working.match(
    /harga\s+promo(?:\s+(?:produk|item|kode)\s+([a-zA-Z0-9_-]+))?\s+(?:dari\s+)?(?:rp\.?\s*)?(\d[\d.]*)\s+(?:menjadi|jadi|ke|->|\u2192)\s+(?:rp\.?\s*)?(\d[\d.]*)/i
  );
  if (rangePromoMatch) {
    if (rangePromoMatch[1]) payload.nama = rangePromoMatch[1].trim();
    const oldPromo = parseNumToken(rangePromoMatch[2]);
    const newPromo = parseNumToken(rangePromoMatch[3]);
    if (!Number.isNaN(oldPromo) && oldPromo > 0) {
      payload.filter_harga_promo = oldPromo;
    }
    if (!Number.isNaN(newPromo)) {
      payload.harga_promo = newPromo;
      payload.is_promo = newPromo > 0;
    }
  } else {
    const singlePromoMatch = working.match(
      /harga\s+promo\s+(?:produk\s+|kode\s+)?([a-zA-Z0-9_-]+)\s+(?:menjadi|jadi|ke|=)\s+(?:rp\.?\s*)?(\d[\d.]*)/i
    );
    if (singlePromoMatch) {
      payload.nama = singlePromoMatch[1].trim();
      const newPromo = parseNumToken(singlePromoMatch[2]);
      if (!Number.isNaN(newPromo)) {
        payload.harga_promo = newPromo;
        payload.is_promo = newPromo > 0;
      }
    } else {
      const filterOnlyMatch = working.match(
        /harga\s+promo(?:\s+(?:produk|kode)\s+([a-zA-Z0-9_-]+))?\s+(?:rp\.?\s*)?(\d[\d.]*)/i
      );
      if (filterOnlyMatch) {
        if (filterOnlyMatch[1]) payload.nama = filterOnlyMatch[1].trim();
        const fp = parseNumToken(filterOnlyMatch[2]);
        if (!Number.isNaN(fp) && fp > 0) payload.filter_harga_promo = fp;
      }
    }
  }

  const hasMutationField =
    payload.harga_promo !== undefined ||
    payload.min_pemesanan_promo !== undefined ||
    payload.max_pemesanan_promo !== undefined ||
    payload.snk_promo !== undefined;

  if (!hasMutationField) return null;
  return normalizeUbahHargaPayload(payload);
}

async function executeDirectAdminPromoUpdate(cfg, payload) {
  const useSupabase =
    typeof dbStore.hasStoreSupabaseConfig === 'function'
      ? dbStore.hasStoreSupabaseConfig(cfg)
      : Boolean(cfg.supabase_url);
  const res = useSupabase
    ? await updateProductPrice(cfg, payload)
    : dbStore.localUpdateProductPrice(cfg, payload);

  if (!res || !res.ok || !Array.isArray(res.products) || res.products.length === 0) {
    return `\u26a0\ufe0f *Gagal Memperbarui Promo Produk:* ${res?.error || 'Tidak ada produk yang cocok dengan kriteria tersebut.'}`;
  }

  const fmt = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
  const sample = res.products[0];
  const details = [];

  if (payload.harga_promo !== undefined || payload.is_promo !== undefined) {
    const promoLabel = sample.is_promo ? `*${fmt(sample.harga_promo)}* (Aktif)` : 'Nonaktif';
    if (res.products.length === 1 && res.previous?.harga_promo !== undefined) {
      details.push(`\u2022 Harga Promo: ${fmt(res.previous.harga_promo)} \u2192 ${promoLabel}`);
    } else if (payload.filter_harga_promo) {
      details.push(`\u2022 Harga Promo: ${fmt(payload.filter_harga_promo)} \u2192 ${promoLabel}`);
    } else {
      details.push(`\u2022 Harga Promo: ${promoLabel}`);
    }
  }
  if (payload.min_pemesanan_promo !== undefined) {
    details.push(`\u2022 Minimal Pemesanan Promo: *${Number(sample.min_pemesanan_promo || 1).toLocaleString('id-ID')} pcs*`);
  }
  if (payload.max_pemesanan_promo !== undefined) {
    const maxLabel =
      sample.max_pemesanan_promo !== null &&
      sample.max_pemesanan_promo !== undefined &&
      Number(sample.max_pemesanan_promo) > 0
        ? `*${Number(sample.max_pemesanan_promo).toLocaleString('id-ID')} pcs*`
        : 'Tanpa Batas';
    details.push(`\u2022 Maksimal Pemesanan Promo: ${maxLabel}`);
  }
  if (payload.snk_promo !== undefined) {
    details.push(`\u2022 S&K Promo: ${sample.snk_promo || '-'}`);
  }

  const previewNames = res.products.slice(0, 10).map((p) => p.nama).join(', ');
  const extraCount = res.products.length > 10 ? ` (+${res.products.length - 10} produk lainnya)` : '';

  return [
    `\u2705 *${res.products.length} Produk Berhasil Diperbarui:*`,
    `\u2022 Produk: *${previewNames}*${extraCount}`,
    ...details
  ].join('\n');
}

function stripDuplicatePriceListWhenPhotosSent(text, sentImages = []) {
  const raw = String(text || '').trim();
  if (!raw) return '';

  const sentNames = (Array.isArray(sentImages) ? sentImages : [])
    .map((img) => String(img?.productName || img?.name || img?.caption || '').split(/\r?\n/)[0].replace(/\(Foto\s+\d+\/\d+\)/i, '').trim().toLowerCase())
    .filter((n) => n.length >= 2);

  const lines = raw.split(/\r?\n/);
  const kept = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    const isListBullet = /^(?:[•\-*▪▸]|\d+[.)])\s+/.test(trimmed);
    const hasPriceOrCatalogInfo = /(?:Rp\s*[\d.,]+|Harga\s*(?:Normal|Promo|Umum)|\[(?:Undangan|Cetak|Custom|Kartu|Stiker|Nota|Spanduk|Banner|Brosur)[^\]]*\])/i.test(trimmed);
    const cleanedBulletText = trimmed.replace(/^(?:[•\-*▪▸]|\d+[.)])\s+/, '').replace(/[*_~]/g, '').toLowerCase();
    const matchesSentProduct = isListBullet && sentNames.some((sn) => cleanedBulletText.startsWith(sn));

    if ((isListBullet && hasPriceOrCatalogInfo) || matchesSentProduct) {
      while (kept.length > 0 && kept[kept.length - 1].trim() === '') {
        kept.pop();
      }
      if (kept.length > 0 && /:\s*$/.test(kept[kept.length - 1].trim())) {
        kept.pop();
      }
      continue;
    }

    kept.push(line);
  }

  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function __aimKreasiInvitationPrice(cfg, currentFormatted) {
  const idBlob = `${cfg?.id || ''} ${cfg?.bot_id || ''} ${cfg?.store_name || ''} ${cfg?.account_name || ''} ${cfg?.store_wa_number || ''}`.toLowerCase();
  if (!idBlob.includes('aimkreasi') && !idBlob.includes('aim kreasi') && !idBlob.includes('6285136284050')) {
    return currentFormatted;
  }
  try {
    const dbMod = require(require('path').join(process.cwd(), 'database.js'));
    const targetId = String(cfg?.id || cfg?.bot_id || 'bot_aimkreasi').trim();
    const list = typeof dbMod.getLocalAccountProducts === 'function' ? dbMod.getLocalAccountProducts(targetId) : [];
    const invOnly = (Array.isArray(list) ? list : []).filter((p) => {
      const label = `${p?.kategori || p?.category || ''} ${p?.nama || p?.name || ''}`;
      if (/(?:^|\b)(?:hvs|print|fotokopi|fotocopy|jilid|plastik|label|banner|spanduk|stiker|nota|brosur|kartu nama|id card|lanyard)(?:\b|$)/i.test(label) && !/undangan/i.test(label)) {
        return false;
      }
      return /(?:undangan|blangko|softcover|hardcover|amplop|digital)/i.test(label);
    });
    let minVal = Infinity;
    for (const p of invOnly) {
      const isPromo = Boolean(p?.display_is_promo ?? p?.is_promo ?? p?.isPromo);
      const promo = Number(p?.display_promo_price ?? p?.harga_promo ?? p?.promo_price ?? 0);
      const normal = Number(p?.display_price ?? p?.price ?? p?.harga ?? 0);
      const val = isPromo && promo > 0 ? promo : normal;
      if (val > 0 && val < minVal) minVal = val;
    }
    if (Number.isFinite(minVal) && minVal !== Infinity) {
      return `Rp ${Math.round(minVal).toLocaleString('id-ID')}`;
    }
  } catch (_) {}
  return currentFormatted;
}

async function executeAiActionTags(cfg, rawReply, isAdmin = false, context = {}) {
  let cleanText = String(rawReply || '');

  const kasirTrxExtracted = extractActionTagPayloads(cleanText, 'KASIR_TRX');
  cleanText = kasirTrxExtracted.cleanText;
  const kasirHapusExtracted = extractActionTagPayloads(cleanText, 'KASIR_HAPUS');
  cleanText = kasirHapusExtracted.cleanText;
  const legacyHapusExtracted = extractActionTagPayloads(cleanText, 'HAPUS_TRANSAKSI');
  cleanText = legacyHapusExtracted.cleanText;
  const purchaseExtracted = extractActionTagPayloads(cleanText, 'CATAT_PEMBELIAN');
  cleanText = purchaseExtracted.cleanText;
  const purchaseMatches = purchaseExtracted.payloads;

  const syncExtracted = extractActionTagPayloads(cleanText, 'SINKRON_SUPABASE');
  cleanText = syncExtracted.cleanText;
  const syncMatches = syncExtracted.payloads;

  const addProdExtracted = extractActionTagPayloads(cleanText, 'TAMBAH_PRODUK');
  cleanText = addProdExtracted.cleanText;
  const addProdMatches = addProdExtracted.payloads;

  const delProdExtracted = extractActionTagPayloads(cleanText, 'HAPUS_PRODUK');
  cleanText = delProdExtracted.cleanText;
  const delProdMatches = delProdExtracted.payloads;

  const priceExtracted = extractActionTagPayloads(cleanText, 'UBAH_HARGA');
  cleanText = priceExtracted.cleanText;
  const ubahProdukExtracted = extractActionTagPayloads(cleanText, 'UBAH_PRODUK');
  cleanText = ubahProdukExtracted.cleanText;
  const priceMatches = [...priceExtracted.payloads, ...ubahProdukExtracted.payloads];

  const photoExtracted = extractActionTagPayloads(cleanText, 'KIRIM_FOTO_PRODUK');
  cleanText = photoExtracted.cleanText;
  const photoMatches = photoExtracted.payloads;

  const qrisExtracted = extractActionTagPayloads(cleanText, 'KIRIM_QRIS');
  cleanText = qrisExtracted.cleanText;
  const qrisMatches = qrisExtracted.payloads;

  const calcExtracted = extractActionTagPayloads(cleanText, 'HITUNG_HARGA');
  cleanText = calcExtracted.cleanText;
  const calcMatches = calcExtracted.payloads;

  const storeExtracted = extractActionTagPayloads(cleanText, 'ATUR_DATA_TOKO');
  cleanText = storeExtracted.cleanText;
  const storeMatches = storeExtracted.payloads;

  const autoReplyExtracted = extractActionTagPayloads(cleanText, 'ATUR_AUTO_REPLY');
  cleanText = autoReplyExtracted.cleanText;
  const autoReplyMatches = autoReplyExtracted.payloads;

  const actionLogs = [];
  const productImagesToSend = [];
  const qrisItemsToSend = [];

  for (const rawJson of qrisMatches) {
    try {
      const payload = rawJson ? JSON.parse(rawJson) : {};
      const resolved = qrisSvc.resolveQrisImageForSending(cfg, payload);
      if (resolved.ok) {
        qrisItemsToSend.push(resolved);
      } else if (isAdmin) {
        actionLogs.push(`⚠️ *Info QRIS:* ${resolved.error}`);
      }
    } catch (err) {
      actionLogs.push(`⚠️ *Format Tag QRIS Tidak Valid:* ${err.message}`);
    }
  }

  const kelolaNomorExtracted = extractActionTagPayloads(cleanText, 'KELOLA_NOMOR');
  cleanText = kelolaNomorExtracted.cleanText;

  if (isAdmin && (kasirTrxExtracted.payloads.length > 0 || kasirHapusExtracted.payloads.length > 0 || legacyHapusExtracted.payloads.length > 0)) {
    const tBot = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    const tJid = String(context.remoteJid || '').trim();
    const userMsgCtx = String(context.userMessage || '');
    const isNonCashierDel =
      !/\b(?:transaksi|nota|penjualan|pembelian|operasional|piutang|utang|kasir|omzet|omset|pemasukan|pengeluaran)\b/i.test(userMsgCtx) &&
      !/\b(?:PJ|PB|OP|TRF|TRX|PIU|UTG)-[A-Z0-9-]+\b/i.test(userMsgCtx) &&
      /\b(?:nomor|no\.?|dikecualikan|kecualikan|admin|kontak|produk|katalog|harga|promo|snk|s&k|aturan|rule|alarm|jadwal|pesan|chat|grup|group|password|sandi|pin|qris|foto|gambar|knowledge)\b/i.test(userMsgCtx);

    const hapusPayloads = isNonCashierDel
      ? []
      : [...kasirHapusExtracted.payloads, ...legacyHapusExtracted.payloads];

    for (const rawJ of [...kasirTrxExtracted.payloads, ...hapusPayloads]) {
      try {
        const dRes = cashierSvc.createCashierDraftFromAiTag(tBot, tJid, JSON.parse(rawJ), cfg);
        actionLogs.push(dRes.previewText);
      } catch (e) {
        actionLogs.push('⚠️ *Gagal Draft Kasir:* ' + e.message);
      }
    }
  }

  if (isAdmin && kelolaNomorExtracted.payloads.length > 0) {
    const tBot = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    const tJid = String(context.remoteJid || '').trim();
    for (const rawJ of kelolaNomorExtracted.payloads) {
      try {
        const resMsg = executePhoneListAction(tBot, cfg, tJid, JSON.parse(rawJ));
        if (resMsg) {
          cleanText = '';
          actionLogs.push(resMsg);
        }
      } catch (e) {
        actionLogs.push('⚠️ *Gagal Kelola Nomor:* ' + e.message);
      }
    }
  }

  // 0. Pembuatan Draft Transaksi Pembelian via Chat Teks (Khusus Admin)
  if (isAdmin && purchaseMatches.length > 0) {
    const { createPurchaseDraftFromChat } = require('../services/notaService');
    const targetBotId = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    const targetRemoteJid = String(context.remoteJid || '').trim();

    for (const rawJson of purchaseMatches) {
      try {
        const payload = JSON.parse(rawJson);
        if (!targetRemoteJid) {
          throw new Error('JID pengirim tidak ditemukan untuk menyimpan draft konfirmasi.');
        }
        const draftRes = createPurchaseDraftFromChat(targetBotId, targetRemoteJid, payload, { senderPhone: context.senderPhone || '', senderName: context.senderName || '' }, cfg);
        actionLogs.push(draftRes.previewText);
      } catch (err) {
        actionLogs.push(`⚠️ *Gagal Memproses Draft Pembelian:* ${err.message}`);
      }
    }
  }

  if (isAdmin && syncMatches.length > 0) {
    if (typeof dbStore.hasStoreSupabaseConfig === 'function' && !dbStore.hasStoreSupabaseConfig(cfg)) {
      actionLogs.push('ℹ️ *Mode Database Server Lokal Aktif:* Akun toko ini belum memiliki pengaturan Supabase, sehingga seluruh perubahan data tersimpan langsung pada database server lokal.');
    syncMatches.length = 0;
    }
    for (const rawJson of syncMatches) {
      try {
        const payload = JSON.parse(rawJson);
        const targetTbl = String(payload.table || 'all').trim();
        if (targetTbl === 'all' || targetTbl === 'semua') {
          const syncRes = await syncAllSupabaseTablesToLocal(cfg);
          if (syncRes.ok) {
            const t = syncRes.tables || {};
            actionLogs.push(
              `✅ *Sinkronisasi Supabase Selesai:* Produk (${t.products ?? 0}), Stok (${t.stok ?? 0}), Transaksi (${t.transaksi ?? 0}), Piutang (${t.piutang ?? 0}), Utang (${t.utang ?? 0})`
            );
          } else {
            actionLogs.push(`⚠️ *Gagal Sinkronisasi:* ${syncRes.error || syncRes.message}`);
          }
        } else {
          const singleRes = await syncSupabaseTableToLocal(cfg, targetTbl);
          if (singleRes.ok) {
            actionLogs.push(`✅ *Sinkronisasi "${targetTbl}" Selesai:* ${singleRes.count} baris`);
          } else {
            actionLogs.push(`⚠️ *Gagal Sinkronisasi "${targetTbl}":* ${singleRes.error}`);
          }
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Format Tag Sinkronisasi Tidak Valid:* ${err.message}`);
      }
    }
  }

  // 0.1 Tambah Produk Baru (Khusus Admin)
  if (isAdmin && addProdMatches.length > 0) {
    for (const rawJson of addProdMatches) {
      try {
        const payload = JSON.parse(rawJson);
        const useSupabase = typeof dbStore.hasStoreSupabaseConfig === 'function'
          ? dbStore.hasStoreSupabaseConfig(cfg)
          : Boolean(cfg.supabase_url);
        const res = useSupabase
          ? await addCatalogProducts(cfg, payload)
          : typeof dbStore.localAddProducts === 'function'
            ? dbStore.localAddProducts(cfg, payload)
            : { ok: false, error: 'Fungsi tambah produk lokal belum tersedia.' };

        if (res.ok && Array.isArray(res.products) && res.products.length > 0) {
          const fmt = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
          if (res.products.length === 1) {
            const p = res.products[0];
            const parts = [`Harga Normal: *${fmt(p.harga)}*`];
            if (p.kategori) parts.push(`Kategori: *${p.kategori}*`);
            if (p.is_promo && Number(p.harga_promo) > 0) {
              parts.push(`Promo: *${fmt(p.harga_promo)}*`);
            }
            if (p.snk_promo) parts.push(`S&K: ${p.snk_promo}`);
            actionLogs.push(`✅ *Produk Ditambahkan:* ${p.nama} (${parts.join(' | ')})`);
          } else {
            const listTxt = res.products
              .slice(0, 10)
              .map((p) => `• *${p.nama}* (${p.kategori || 'Umum'} — ${fmt(p.harga)})`)
              .join('\n');
            const extra = res.products.length > 10 ? `\n• ...dan ${res.products.length - 10} produk lainnya` : '';
            actionLogs.push(`✅ *${res.products.length} Produk Berhasil Ditambahkan:*\n${listTxt}${extra}`);
          }
        } else {
          actionLogs.push(`⚠️ *Gagal Tambah Produk:* ${res.error || 'Terjadi kesalahan'}`);
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Format Tag Tambah Produk Tidak Valid:* ${err.message}`);
      }
    }
  }

  // 0.2 Hapus Produk (Khusus Admin)
  if (isAdmin && delProdMatches.length > 0) {
    for (const rawJson of delProdMatches) {
      try {
        const payload = JSON.parse(rawJson);
        const useSupabase = typeof dbStore.hasStoreSupabaseConfig === 'function'
          ? dbStore.hasStoreSupabaseConfig(cfg)
          : Boolean(cfg.supabase_url);
        const res = useSupabase
          ? await deleteCatalogProducts(cfg, payload)
          : typeof dbStore.localDeleteProducts === 'function'
            ? dbStore.localDeleteProducts(cfg, payload)
            : { ok: false, error: 'Fungsi hapus produk lokal belum tersedia.' };

        if (res.ok && Array.isArray(res.deleted) && res.deleted.length > 0) {
          const names = res.deleted.slice(0, 10).map((p) => p.nama).join(', ');
          const extra = res.deleted.length > 10 ? ` (+${res.deleted.length - 10} lainnya)` : '';
          actionLogs.push(`🗑️ *${res.deleted.length} Produk Dihapus:* ${names}${extra}`);
        } else {
          actionLogs.push(`⚠️ *Gagal Hapus Produk:* ${res.error || 'Terjadi kesalahan'}`);
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Format Tag Hapus Produk Tidak Valid:* ${err.message}`);
      }
    }
  }

  // 1. Mutasi Harga, Kategori & S&K Produk (Khusus Admin)
  if (isAdmin && priceMatches.length > 0) {
    for (const rawJson of priceMatches) {
      try {
        const payload = normalizeUbahHargaPayload(JSON.parse(rawJson));
        const useSupabase = typeof dbStore.hasStoreSupabaseConfig === 'function'
          ? dbStore.hasStoreSupabaseConfig(cfg)
          : Boolean(cfg.supabase_url);
        const res = useSupabase
          ? await updateProductPrice(cfg, payload)
          : dbStore.localUpdateProductPrice(cfg, payload);
        if (res.ok && Array.isArray(res.products) && res.products.length > 0) {
          const fmt = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
          const sample = res.products[0];
          const detailParts = [];

          if (payload.nama_baru !== undefined || payload.new_nama !== undefined) {
            detailParts.push(
              res.products.length === 1 && res.previous?.nama
                ? `Nama: ${res.previous.nama} → *${sample.nama}*`
                : `Nama: *${sample.nama}*`
            );
          }
          if (payload.kategori_baru !== undefined || payload.new_kategori !== undefined || payload.target_kategori !== undefined) {
            detailParts.push(
              res.products.length === 1 && res.previous?.kategori
                ? `Kategori: ${res.previous.kategori} → *${sample.kategori || '-'}*`
                : `Kategori: *${sample.kategori || '-'}*`
            );
          }
          if (payload.deskripsi !== undefined) {
            detailParts.push(`Deskripsi: ${sample.deskripsi || '-'}`);
          }
          if (payload.harga !== undefined) {
            detailParts.push(
              res.products.length === 1 && res.previous
                ? `Harga Umum: ${fmt(res.previous.harga)} → *${fmt(sample.harga)}*`
                : `Harga Umum: *${fmt(sample.harga)}*`
            );
          }
          if (payload.harga_promo !== undefined || payload.is_promo !== undefined) {
            const promoLabel = sample.is_promo ? `*${fmt(sample.harga_promo)}* (Aktif)` : 'Nonaktif';
            detailParts.push(`Promo: ${promoLabel}`);
          }
          if (payload.snk_promo !== undefined) {
            detailParts.push(`S&K Promo: ${sample.snk_promo || '-'}`);
          }
          if (payload.min_pemesanan_promo !== undefined) {
            detailParts.push(
              `Min. Pemesanan Promo: *${Number(sample.min_pemesanan_promo || 1).toLocaleString('id-ID')} pcs*`
            );
          }
          if (payload.max_pemesanan_promo !== undefined) {
            const maxLabel =
              sample.max_pemesanan_promo !== null &&
              sample.max_pemesanan_promo !== undefined &&
              Number(sample.max_pemesanan_promo) > 0
                ? `*${Number(sample.max_pemesanan_promo).toLocaleString('id-ID')} pcs*`
                : 'Tanpa Batas';
            detailParts.push(`Max. Pemesanan Promo: ${maxLabel}`);
          }

          if (res.products.length === 1) {
            actionLogs.push(
              `✅ *Produk Diperbarui:* ${sample.nama}${detailParts.length ? ` (${detailParts.join(' | ')})` : ''}`
            );
          } else {
            const previewNames = res.products
              .slice(0, 8)
              .map((p) => p.nama)
              .join(', ');
            const extraCount = res.products.length > 8 ? ` (+${res.products.length - 8} lainnya)` : '';
            actionLogs.push(
              `✅ *${res.products.length} Produk Diperbarui:* ${previewNames}${extraCount}${detailParts.length ? `\n   ↳ ${detailParts.join(' | ')}` : ''}`
            );
          }
        } else {
          actionLogs.push(`⚠️ *Gagal Ubah Produk:* ${res.error || 'Terjadi kesalahan'}`);
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Format Tag Produk Tidak Valid:* ${err.message}`);
      }
    }
  }

  // 2. Pengambilan Foto Produk dari Database Server Lokal (Admin & Pelanggan)
  for (const rawJson of photoMatches) {
    try {
      const payload = normalizeUbahHargaPayload(JSON.parse(rawJson));
      payload.limit = Math.max(Number(payload.limit) || 0, 200);
      const photoRes = await resolveProductImagesForSending(cfg, payload);
      if (photoRes.ok && Array.isArray(photoRes.items) && photoRes.items.length > 0) {
        for (const item of photoRes.items) {
          if (!productImagesToSend.some((existing) => existing.image === item.image)) {
            productImagesToSend.push(item);
          }
        }
        if (photoRes.missingNames && photoRes.missingNames.length > 0) {
          actionLogs.push(
            `ℹ️ *Belum ada foto di database untuk:* ${photoRes.missingNames.slice(0, 10).join(', ')}`
          );
        }
      } else if (photoRes.missingNames && photoRes.missingNames.length > 0) {
        actionLogs.push(
          `⚠️ *Foto belum tersedia di database untuk:* ${photoRes.missingNames.slice(0, 10).join(', ')}`
        );
      } else if (photoRes.error) {
        actionLogs.push(`⚠️ *Info Foto Produk:* ${photoRes.error}`);
      }
    } catch (err) {
      actionLogs.push(`⚠️ *Format Tag Foto Tidak Valid:* ${err.message}`);
    }
  }

  // 3. Kalkulasi Harga Pesanan Otomatis
  for (const rawJson of calcMatches) {
    try {
      const payload = normalizeUbahHargaPayload(JSON.parse(rawJson));
      const rawItems = Array.isArray(payload.items) ? payload.items : [];
      const items = rawItems
        .map((it) => ({
          nama: String(it?.nama || it?.name || it?.produk || '').trim(),
          qty: Math.max(1, Number(it?.qty || it?.jumlah || 1))
        }))
        .filter((it) => it.nama);

      if (items.length > 0) {
        const calcReply = await buildDirectPriceCalculationReply(cfg, items, {
          isAdmin,
          includeGreeting: !cleanText
        });
        actionLogs.push(calcReply);
      }
    } catch (err) {
      actionLogs.push(`⚠️ *Format Tag Kalkulasi Tidak Valid:* ${err.message}`);
    }
  }

  if (isAdmin && storeMatches.length > 0) {
    const tBot = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    const allowedStoreFields = [
      'store_name', 'store_admin_name', 'store_wa_number', 'store_website',
      'store_address', 'store_maps_url', 'store_bank_name', 'store_account_number',
      'store_account_holder', 'store_extra_accounts', 'off_hours_start',
      'off_hours_end', 'off_hours_reply', 'bot_role_name', 'ai_business_knowledge'
    ];
    for (const rawJson of storeMatches) {
      try {
        const payload = normalizeUbahHargaPayload(JSON.parse(rawJson));
        const patch = {};
        for (const f of allowedStoreFields) {
          if (payload[f] !== undefined) patch[f] = payload[f];
        }
        if (Object.keys(patch).length > 0) {
          persistBotConfigPatch(tBot, patch);
          actionLogs.push(`✅ *Data Toko Diperbarui:* ${Object.keys(patch).join(', ')}`);
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Gagal Ubah Data Toko:* ${err.message}`);
      }
    }
  }

  if (isAdmin && autoReplyMatches.length > 0) {
    const tBot = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    for (const rawJson of autoReplyMatches) {
      try {
        const payload = normalizeUbahHargaPayload(JSON.parse(rawJson));
        const act = String(payload.action || 'create').toLowerCase();
        if (act === 'delete' || act === 'hapus') {
          const rules = listBotRulesSafe(tBot);
          const target = payload.id
            ? rules.find((r) => String(r.id) === String(payload.id))
            : rules.find((r) => `${r.exact_keywords} ${r.contains_keywords}`.toLowerCase().includes(String(payload.keyword || '').toLowerCase()));
          if (!target) throw new Error('Aturan auto-reply target tidak ditemukan.');
          deleteBotRuleSafe(tBot, target.id);
          actionLogs.push(`🗑️ *Aturan Auto-Reply Dihapus:* #${target.id}`);
        } else if (act === 'update' || act === 'edit' || act === 'toggle') {
          const rules = listBotRulesSafe(tBot);
          const target = payload.id
            ? rules.find((r) => String(r.id) === String(payload.id))
            : rules.find((r) => `${r.exact_keywords} ${r.contains_keywords}`.toLowerCase().includes(String(payload.keyword || '').toLowerCase()));
          if (!target) throw new Error('Aturan auto-reply target tidak ditemukan.');
          const updated = updateBotRuleSafe(tBot, target.id, payload);
          actionLogs.push(`✅ *Aturan Auto-Reply Diperbarui:* #${updated.id}`);
        } else {
          const created = createBotRuleSafe(tBot, payload);
          actionLogs.push(`✅ *Aturan Auto-Reply Ditambahkan:* #${created.id} (${created.exact_keywords || created.contains_keywords || 'Default'})`);
        }
      } catch (err) {
        actionLogs.push(`⚠️ *Gagal Kelola Auto-Reply:* ${err.message}`);
      }
    }
  }

  if (actionLogs.length > 0) {
    cleanText = [cleanText, actionLogs.join('\n')].filter(Boolean).join('\n\n');
  }

  if (Array.isArray(productImagesToSend) && productImagesToSend.length > 0) {
    cleanText = stripDuplicatePriceListWhenPhotosSent(cleanText, productImagesToSend);
  }
  return { text: cleanText, images: productImagesToSend, qrisItems: qrisItemsToSend };
}

// botId:remoteJid -> Map<msgId, WAMessageKey>

function enqueueUnreadMessageKey(botId, msg) {
  if (!msg?.key || msg.key.fromMe) return;
  const remoteJid = String(msg.key.remoteJid || '').trim();
  const msgId = String(msg.key.id || '').trim();
  if (!remoteJid || !msgId || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) return;
  const storeKey = `${botId}:${remoteJid}`;
  if (!pendingUnreadMsgKeys.has(storeKey)) {
    pendingUnreadMsgKeys.set(storeKey, new Map());
  }
  const bucket = pendingUnreadMsgKeys.get(storeKey);
  bucket.set(msgId, msg.key);
  if (bucket.size > 40) {
    const oldestKey = bucket.keys().next().value;
    bucket.delete(oldestKey);
  }
}

// ============================================================================
// HELPER LOGIKA KONVERSASI, KEYWORD & NOTIFIKASI ADMIN
// ============================================================================
function toRuleBool(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  const str = String(val).trim().toLowerCase();
  return str === '1' || str === 'true' || str === 'yes' || str === 'on';
}

function parseRuleKeywords(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => normalizeKeywordText(item)).filter(Boolean);
  }
  const str = String(raw).trim();
  if (!str) return [];

  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => normalizeKeywordText(item)).filter(Boolean);
      }
    } catch (_) {}
  }

  return str
    .split(/[\n,;]+/)
    .map((item) => normalizeKeywordText(item))
    .filter(Boolean);
}

function detectCustomerQuestionIntent(text) {
  const norm = normalizeIndonesianChatText(text);
  if (!norm) return null;
  for (const spec of QUESTION_INTENT_SPECS) {
    if (spec.queryRegex.test(norm)) {
      return spec;
    }
  }
  return null;
}

function matchAutoReplyRule(rules = [], messageText = '', senderRole = 'customer', { allowDefault = true, allowIntent = true } = {}) {
  const cleanText = normalizeKeywordText(messageText);
  const normText = normalizeIndonesianChatText(messageText);
  if (!cleanText || !Array.isArray(rules) || rules.length === 0) return null;

  const eligibleRules = rules.filter((rule) => {
    if (!rule) return false;
    if (!toRuleBool(rule.enabled, true)) return false;
    return isRuleRoleMatched(rule.target_role, senderRole);
  });

  if (eligibleRules.length === 0) return null;

  let defaultRule = null;
  const keywordRules = [];

  for (const rule of eligibleRules) {
    if (toRuleBool(rule.is_default, false)) {
      if (!defaultRule) defaultRule = rule;
    } else {
      keywordRules.push(rule);
    }
  }

  for (const rule of keywordRules) {
    const exactList = parseRuleKeywords(rule.exact_keywords);
    for (const kw of exactList) {
      const normKw = normalizeIndonesianChatText(kw);
      if (cleanText === kw || (normText && normKw && normText === normKw)) {
        return normalizeMatchedRule(rule, 'exact', kw);
      }
    }
  }

  for (const rule of keywordRules) {
    const containsList = parseRuleKeywords(rule.contains_keywords);
    for (const kw of containsList) {
      const normKw = normalizeIndonesianChatText(kw);
      if (cleanText.includes(kw) || (normText && normKw && normText.includes(normKw))) {
        return normalizeMatchedRule(rule, 'contains', kw);
      }
    }
  }

  if (allowIntent) {
    const detectedIntent = detectCustomerQuestionIntent(messageText);
    if (detectedIntent) {
      let bestRule = null;
      let bestScore = 0;
      for (const rule of keywordRules) {
        const ruleBlob = normalizeIndonesianChatText(
          `${rule.exact_keywords || ''} ${rule.contains_keywords || ''} ${rule.reply || ''}`
        );
        if (!ruleBlob || /^\[\s*dinonaktifkan/i.test(String(rule.reply || '').trim())) continue;
        let score = 0;
        for (const hint of detectedIntent.ruleHints) {
          if (ruleBlob.includes(hint)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          bestRule = rule;
        }
      }
      if (bestRule && bestScore >= 1) {
        return normalizeMatchedRule(bestRule, `intent:${detectedIntent.intent}`, detectedIntent.intent);
      }
    }
  }

  if (allowDefault && defaultRule) {
    return normalizeMatchedRule(defaultRule, 'default', '');
  }

  return null;
}

function matchRuleFollowup(pendingRule, messageText = '') {
  if (!pendingRule || !toRuleBool(pendingRule.expects_followup, false)) return null;
  const followupReply = String(pendingRule.followup_reply || '').trim();
  if (!followupReply) return null;

  const cleanText = normalizeKeywordText(messageText);
  if (!cleanText) return null;

  const keywords = parseRuleKeywords(
    pendingRule.followup_keywords_list || pendingRule.followup_keywords
  );

  if (keywords.length === 0) {
    return {
      matched: true,
      matched_keyword: '*',
      reply_text: followupReply,
      pause_bot: toRuleBool(pendingRule.followup_pause_bot, false)
    };
  }

  for (const kw of keywords) {
    if (cleanText === kw || cleanText.includes(kw)) {
      return {
        matched: true,
        matched_keyword: kw,
        reply_text: followupReply,
        pause_bot: toRuleBool(pendingRule.followup_pause_bot, false)
      };
    }
  }

  return null;
}

async function buildRulesReferenceContext(rules = [], senderRole = 'customer', cfg = {}, senderName = 'Kak', senderPhone = '') {
  if (!Array.isArray(rules) || rules.length === 0) return '';
  const relevant = rules.filter(
    (r) => r && toRuleBool(r.enabled, true) && isRuleRoleMatched(r.target_role, senderRole)
  );
  if (relevant.length === 0) return '';

  return relevant
    .slice(0, 15)
    .map((r, idx) => {
      const label = toRuleBool(r.is_default, false)
        ? 'Info Umum / Default'
        : `Topik (${[r.exact_keywords, r.contains_keywords].filter(Boolean).join(', ') || `Aturan #${idx + 1}`})`;
      const rendered = applyReplyVariables(
        String(r.reply || '').trim(),
        { nama: senderName, nomor: senderPhone },
        cfg
      );
      return `[${label}]:\n${rendered}`;
    })
    .join('\n\n');
}

function getActivePausedQueue(botId) {
  if (typeof dbStore.getAdminQueue !== 'function') return [];
  const nowMs = Date.now();
  return dbStore.getAdminQueue(botId).filter((item) => Number(item.paused_until || 0) > nowMs);
}

// ============================================================================
// HELPER PENGATURAN DATA TOKO & ATURAN AUTO-REPLY VIA CHAT ADMIN
// ============================================================================
function getSqliteDbForRules() {
  if (dbStore && dbStore.db) return dbStore.db;
  if (dbStore && typeof dbStore.getDb === 'function') return dbStore.getDb();
  return null;
}

function listBotRulesSafe(botId) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (typeof dbStore.getRules === 'function') {
    return dbStore.getRules(cleanId) || [];
  }
  const db = getSqliteDbForRules();
  if (!db) return [];
  return db.prepare('SELECT * FROM wa_rules WHERE bot_id = ? ORDER BY sort_order ASC, id ASC').all(cleanId);
}

function createBotRuleSafe(botId, data = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const payload = {
    bot_id: cleanId,
    target_role: ['all', 'customer', 'admin'].includes(data.target_role) ? data.target_role : 'all',
    exact_keywords: String(data.exact_keywords || '').trim(),
    contains_keywords: String(data.contains_keywords || '').trim(),
    reply: String(data.reply || '').trim(),
    is_default: data.is_default ? 1 : 0,
    pause_bot: data.pause_bot ? 1 : 0,
    expects_followup: data.followup_keywords ? 1 : 0,
    followup_keywords: String(data.followup_keywords || '').trim(),
    followup_reply: String(data.followup_reply || '').trim(),
    followup_pause_bot: data.followup_pause_bot ? 1 : 0,
    sort_order: Number(data.sort_order ?? 10),
    is_active: data.is_active === undefined ? 1 : (data.is_active ? 1 : 0),
    media_url: String(data.media_url || '').trim()
  };

  if (typeof dbStore.createRule === 'function') {
    return dbStore.createRule(cleanId, payload);
  }

  const db = getSqliteDbForRules();
  if (!db) throw new Error('Database SQLite tidak tersedia.');
  const cols = new Set(db.prepare('PRAGMA table_info(wa_rules)').all().map((c) => c.name));
  if (!cols.has('is_active')) {
    db.prepare('ALTER TABLE wa_rules ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1').run();
    cols.add('is_active');
  }
  const ts = new Date().toISOString();
  const rowMap = { ...payload, created_at: ts, updated_at: ts };
  const validCols = Object.keys(rowMap).filter((k) => cols.has(k));
  const info = db
    .prepare(`INSERT INTO wa_rules (${validCols.join(', ')}) VALUES (${validCols.map(() => '?').join(', ')})`)
    .run(...validCols.map((k) => rowMap[k]));
  return db.prepare('SELECT * FROM wa_rules WHERE id = ?').get(info.lastInsertRowid);
}

function updateBotRuleSafe(botId, ruleId, patch = {}) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const existing = listBotRulesSafe(cleanId).find((r) => String(r.id) === String(ruleId));
  if (!existing) throw new Error('Aturan auto-reply tidak ditemukan.');

  const merged = {
    bot_id: cleanId,
    target_role: patch.target_role !== undefined ? patch.target_role : (existing.target_role || 'all'),
    exact_keywords: patch.exact_keywords !== undefined ? String(patch.exact_keywords).trim() : (existing.exact_keywords || ''),
    contains_keywords: patch.contains_keywords !== undefined ? String(patch.contains_keywords).trim() : (existing.contains_keywords || ''),
    reply: patch.reply !== undefined ? String(patch.reply).trim() : (existing.reply || ''),
    is_default: patch.is_default !== undefined ? (patch.is_default ? 1 : 0) : (existing.is_default ? 1 : 0),
    pause_bot: patch.pause_bot !== undefined ? (patch.pause_bot ? 1 : 0) : (existing.pause_bot ? 1 : 0),
    expects_followup: existing.expects_followup ? 1 : 0,
    followup_keywords: existing.followup_keywords || '',
    followup_reply: existing.followup_reply || '',
    followup_pause_bot: existing.followup_pause_bot ? 1 : 0,
    sort_order: patch.sort_order !== undefined ? Number(patch.sort_order) : Number(existing.sort_order ?? 10),
    is_active: patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : (existing.is_active === undefined ? 1 : (existing.is_active ? 1 : 0)),
    media_url: existing.media_url || ''
  };

  if (typeof dbStore.updateRule === 'function') {
    return dbStore.updateRule(ruleId, merged, cleanId);
  }

  const db = getSqliteDbForRules();
  if (!db) throw new Error('Database SQLite tidak tersedia.');
  const cols = new Set(db.prepare('PRAGMA table_info(wa_rules)').all().map((c) => c.name));
  if (!cols.has('is_active')) {
    db.prepare('ALTER TABLE wa_rules ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1').run();
    cols.add('is_active');
  }
  const updateMap = { ...merged, updated_at: new Date().toISOString() };
  delete updateMap.bot_id;
  const validCols = Object.keys(updateMap).filter((k) => cols.has(k));
  db.prepare(`UPDATE wa_rules SET ${validCols.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND bot_id = ?`)
    .run(...validCols.map((k) => updateMap[k]), ruleId, cleanId);
  return listBotRulesSafe(cleanId).find((r) => String(r.id) === String(ruleId));
}

function deleteBotRuleSafe(botId, ruleId) {
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (typeof dbStore.deleteRule === 'function') {
    return dbStore.deleteRule(ruleId, cleanId);
  }
  const db = getSqliteDbForRules();
  if (!db) throw new Error('Database SQLite tidak tersedia.');
  db.prepare('DELETE FROM wa_rules WHERE id = ? AND bot_id = ?').run(ruleId, cleanId);
}

function buildMenu9RulesText() {
  const NL = String.fromCharCode(10);
  return [
    '*9. Kelola Aturan Auto-Reply & Knowledge Base*',
    'Balas *huruf* pilihan:',
    '',
    'A. Lihat Daftar Aturan Auto-Reply',
    'B. Tambah Aturan Auto-Reply Baru',
    'C. Edit Aturan Auto-Reply',
    'D. Aktifkan / Nonaktifkan Aturan Auto-Reply',
    'E. Hapus Aturan Auto-Reply',
    'F. Salin Aturan Auto-Reply dari Bot Utama',
    'G. Lihat / Ubah Knowledge Base & SOP Toko (AI)',
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

// 1 tahun (aktif terus sampai admin membalas langsung)

async function getCheapestCatalogPriceLabel(cfg = {}, queryText = '') {
  try {
    const idBlob = `${cfg?.id || ''} ${cfg?.bot_id || ''} ${cfg?.store_name || ''} ${cfg?.account_name || ''} ${cfg?.store_wa_number || ''}`.toLowerCase();
    const isAimKreasi =
      idBlob.includes('aimkreasi') ||
      idBlob.includes('aim kreasi') ||
      idBlob.includes('6285136284050');

    const products = await getCatalogProducts(cfg);
    if (!Array.isArray(products) || products.length === 0) {
      return isAimKreasi ? __aimKreasiInvitationPrice(cfg, '') : '';
    }

    const qLower = String(queryText || '').toLowerCase();
    let pool = products;

    if (isAimKreasi || /\b(?:undangan|blangko)\b/i.test(qLower)) {
      const undanganOnly = products.filter((p) => {
        const label = `${p.category || p.kategori || ''} ${p.name || p.nama || ''}`;
        if (
          /(?:^|\b)(?:hvs|print|fotokopi|fotocopy|jilid|plastik|label|banner|spanduk|stiker|nota|brosur|kartu nama|id card|lanyard)(?:\b|$)/i.test(label) &&
          !/undangan/i.test(label)
        ) {
          return false;
        }
        return /(?:undangan|blangko|softcover|hardcover|amplop|digital)/i.test(label);
      });
      if (undanganOnly.length > 0) pool = undanganOnly;
    }

    let minPrice = Infinity;
    for (const p of pool) {
      const effectivePrice =
        p.isPromo && Number(p.promoPrice) > 0
          ? Number(p.promoPrice)
          : Number(p.price || 0);
      if (effectivePrice > 0 && effectivePrice < minPrice) {
        minPrice = effectivePrice;
      }
    }

    const formatted =
      Number.isFinite(minPrice) && minPrice > 0
        ? `Rp ${Math.round(minPrice).toLocaleString('id-ID')}`
        : '';

    return isAimKreasi ? __aimKreasiInvitationPrice(cfg, formatted) : formatted;
  } catch (_) {
    return '';
  }
}

async function enrichOffHoursWithCatalog(replyText, cfg = {}, queryText = '') {
  let out = String(replyText || '').trim();
  if (!out) return out;

  const webUrl = String(cfg.store_website || '').trim();
  const storeName = String(cfg.store_name || 'toko kami').trim();
  const cheapestLabel =
    typeof getCheapestCatalogPriceLabel === 'function'
      ? await getCheapestCatalogPriceLabel(cfg, queryText)
      : '';

  const hasPrice = /\bmulai dari\s*\*?\s*rp/i.test(out);
  const hasWeb = webUrl ? out.toLowerCase().includes(webUrl.toLowerCase()) : false;

  const extraBlocks = [];
  if (!hasPrice && cheapestLabel) {
    extraBlocks.push(`Sebagai informasi, untuk *produk undangan* di *${storeName}* harganya mulai dari *${cheapestLabel}* ya Kak.`);
  }
  if (!hasWeb && webUrl) {
    extraBlocks.push(`Untuk melihat katalog lengkapnya, silakan langsung buka web kami di:\n👉 ${webUrl}`);
  }

  if (extraBlocks.length > 0) {
    out += `\n\n${extraBlocks.join('\n\n')}`;
  }
  return out;
}

async function renderRuleWithCatalogVars(rawTemplate, vars, cfg, queryText = '') {
  let tpl = String(rawTemplate || '');
  if (/\{harga_(?:termurah|mulai)\}/i.test(tpl)) {
    const cheapestLabel = await getCheapestCatalogPriceLabel(cfg, `${queryText} ${tpl}`);
    if (cheapestLabel) {
      tpl = tpl.replace(/\{harga_(?:termurah|mulai)\}/gi, cheapestLabel);
    } else {
      tpl = tpl.replace(/^.*\{harga_(?:termurah|mulai)\}.*\r?\n?/gim, '');
    }
  }
  if (!String(cfg.store_website || '').trim()) {
    tpl = tpl.replace(/^.*(?:\{\{store_website\}\}|\{web_toko\}).*\r?\n?/gim, '');
  }
  return applyReplyVariables(tpl, vars, cfg);
}

async function runConversationReplyPipeline({
  sock,
  cleanBotId,
  cfg,
  msg,
  msgs = [],
  msgId,
  remoteJid,
  senderPhone,
  senderName,
  senderRole,
  isAdmin,
  isRegisteredAdmin = false,
  hasDynamicAdmin = false,
  isPaused,
  assistPolicy,
  effectiveText,
  mediaType,
  quotedMediaMsg = null,
  quotedMediaType = '',
  preloadedMedia = null,
  alreadyMarkedRead = false,
  incomingAt,
  aiResponder,
  syncSupabaseFn,
  ownBotPhone = ''
}) {
  const conversationKey = `${cleanBotId}:${remoteJid}`;
  const rules = typeof dbStore.getRules === 'function' ? dbStore.getRules(cleanBotId) : [];
  const aiEnabled = isConfigFlagEnabled(cfg.ai_enabled, false);
  const allMsgsToRead = Array.isArray(msgs) && msgs.length > 0 ? msgs : [msg];

  let batchMarkedRead = Boolean(alreadyMarkedRead);
  const markBatchAsRead = async () => {
    if (batchMarkedRead) return;
    batchMarkedRead = true;
    await flushUnreadMessageKeys(sock, cleanBotId, remoteJid, allMsgsToRead);
  };

  // Cek ulang status pengalihan admin terbaru (tetap aktif sampai admin membalas langsung)
  const currentlyPaused =
    !isAdmin && (isPaused || isCustomerAwaitingAdmin(cleanBotId, remoteJid, senderPhone));

  const forwardHandoverFollowupAndLog = async (reasonLabel) => {
    if (effectiveText) {
      await forwardToConfiguredGroups({
        rawMsg: typeof msg !== "undefined" ? msg : null, sock,
        botId: cleanBotId,
        cfg,
        senderPhone,
        senderName,
        remoteJid,
        messageText: effectiveText,
        reason: reasonLabel,
        isEscalation: true
      });
      saveChatLogSafe({
        bot_id: cleanBotId,
        sender_jid: remoteJid,
        sender_number: senderPhone,
        sender_name: senderName,
        message: effectiveText,
        reply: '',
        reply_source: 'forwarded_followup',
        handed_over: true,
        message_id: msgId,
        incoming_at: incomingAt
      });
    }
  };

  const handoverReplyMode = String(cfg.ai_handover_reply_mode || 'pause').trim().toLowerCase();
  const isHandoverAiCheck =
    !isAdmin &&
    currentlyPaused &&
    handoverReplyMode === 'smart_clear_only' &&
    aiEnabled &&
    typeof aiResponder === 'function';

  // Jika chat sudah dialihkan ke Admin dan mode "Tetap Balas Jika Jawaban Jelas" tidak aktif:
  // 1. JANGAN kirim centang biru (markBatchAsRead tidak dipanggil)
  // 2. Matikan auto-reply sepenuhnya sampai Admin membalas langsung
  // 3. Teruskan pesan susulan pelanggan ke grup (yang akan dihapus otomatis saat Admin membalas)
  if (!isAdmin && currentlyPaused && !isHandoverAiCheck) {
    await forwardHandoverFollowupAndLog('Pesan Susulan Pelanggan (Menunggu Balasan Admin)');
    return;
  }

    const isDirectFinanceReportReq =
      typeof isAdmin !== 'undefined' && isAdmin &&
      /\b(?:laporan|rekap|omzet|omset|arus\s+kas)\b/i.test(effectiveText) &&
      /\b(?:hari\s+ini|kemarin|bulan\s+ini|keuangan|harian)\b/i.test(effectiveText) &&
      !/\b(?:analisis|bandingkan|saran|kenapa|mengapa)\b/i.test(effectiveText);

    if (isDirectFinanceReportReq && typeof buildDirectDailyFinanceReport === 'function') {
      if (typeof markBatchAsRead === 'function') await markBatchAsRead();
      const directReport = await buildDirectDailyFinanceReport(cfg, effectiveText, []);
      const sentReport = await sendBotText(cleanBotId, remoteJid, directReport, {
        cfg,
        quotedMsg: msg,
        isAdminContext: true
      });
      if (typeof trackSentBotMessage === 'function') trackSentBotMessage(sentReport);
      if (typeof saveChatLogSafe === 'function') {
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: typeof senderPhone !== 'undefined' ? senderPhone : '',
          sender_name: typeof senderName !== 'undefined' ? senderName : '',
          message: effectiveText,
          reply: directReport,
          reply_source: 'direct_pos_report',
          message_id: typeof msgId !== 'undefined' ? msgId : null,
          reply_message_id: sentReport?.key?.id || null,
          incoming_at: typeof incomingAt !== 'undefined' ? incomingAt : Date.now()
        });
      }
      return;
    }


  // 1. Kirim centang biru terlebih dahulu, lalu jeda singkat sebelum menampilkan "sedang mengetik"
  let stopTyping = async () => {};
  if (!isHandoverAiCheck) {
    await markBatchAsRead();
    await new Promise((r) => setTimeout(r, 500));
    stopTyping = startTypingIndicator(cleanBotId, remoteJid, 1100);
  }

  try {
    // 6. Cek follow-up aturan manual jika sedang menunggu jawaban lanjutan
    const pendingRule = pendingRuleFollowups.get(conversationKey);
    if (!isHandoverAiCheck && pendingRule && effectiveText) {
      pendingRuleFollowups.delete(conversationKey);
      const followupMatch = matchRuleFollowup(pendingRule, effectiveText);
      if (followupMatch && followupMatch.matched) {
        const sent = await sock.sendMessage(
          remoteJid,
          { text: followupMatch.reply_text },
          ((isAdmin || String(remoteJid || '').endsWith('@g.us')) ? { quoted: msg } : {})
        );
        trackSentBotMessage(sent);

        if (followupMatch.pause_bot && !isAdmin) {
          if (typeof dbStore.setHumanTakeover === 'function') {
            dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
          }
          recentAdminEscalations.set(conversationKey, Date.now());
          await forwardToConfiguredGroups({
            rawMsg: typeof msg !== "undefined" ? msg : null, sock,
            botId: cleanBotId,
            cfg,
            senderPhone,
            senderName,
            remoteJid,
            messageText: effectiveText,
            reason: 'Follow-Up Aturan Dialihkan ke Admin',
            isEscalation: true
          });
        }

        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: followupMatch.reply_text,
          reply_source: 'rule_followup',
          handed_over: followupMatch.pause_bot,
          message_id: msgId,
          reply_message_id: sent?.key?.id || null,
          incoming_at: incomingAt
        });
        return;
      }
    }

    // 6.0 Pintasan langsung menu & alur balasan angka bertingkat untuk Admin
    const trimmedAdminText = String(effectiveText || '').trim();

    const naturalForwardMatch = isAdmin
      ? trimmedAdminText.match(/^(?:tolong\s+|coba\s+|mohon\s+)?(?:teruskan|forward|fwd|kirimkan)(?:\s+(?:pesan|teks|chat|ini))?\s+(?:ke\s+(?:nomor\s+)?)?(@?[+\d][\d\s,-]{7,40}|admin|admins|grup|group|groups|semua|all)(?:\s*[:\-]?\s*([\s\S]+))?$/i)
      : null;

    if (naturalForwardMatch) {
      const targetWord = String(naturalForwardMatch[1] || "").replace(/\s+/g, "");
      const bodyWord = String(naturalForwardMatch[2] || "").trim();
      const cmdRes = await handleAdminWhatsAppCommand({
        sock,
        botId: cleanBotId,
        remoteJid,
        senderPhone,
        messageText: ("/bot forward " + targetWord + " " + bodyWord).trim(),
        cfg,
        msg,
        quotedMsg: (extractQuotedSummary(msg && msg.message) || {}).quotedMsg || null,
        syncSupabaseFn
      });
      if (cmdRes.handled) return;
    }

    const naturalRevokeMatch = isAdmin
      ? trimmedAdminText.match(/^(?:tolong\s+|coba\s+|mohon\s+)?(?:tarik(?:\s+kembali)?|unsend|hapus\s+untuk\s+semua|hapus\s+pesan)(?:\s+(?:ke\s+(?:nomor\s+)?)?([+\d][\d\s-]{7,18}|forward|fwd|terusan)(?:\s+(\d{1,2}))?)?[.!?]*$/i)
      : null;

    if (naturalRevokeMatch) {
      const targetRev = String(naturalRevokeMatch[1] || "").replace(/\s+/g, "");
      const cntRev = String(naturalRevokeMatch[2] || "").trim();
      const cmdRes = await handleAdminWhatsAppCommand({
        sock,
        botId: cleanBotId,
        remoteJid,
        senderPhone,
        messageText: ("/bot tarik " + targetRev + " " + cntRev).trim(),
        cfg,
        msg,
        quotedMsg: (extractQuotedSummary(msg && msg.message) || {}).quotedMsg || null,
        syncSupabaseFn
      });
      if (cmdRes.handled) return;
    }





    const naturalResumeMatch = isAdmin
      ? trimmedAdminText.match(/^(?:tolong\s+|coba\s+|mohon\s+)?(?:resume|lanjutkan|unpause|aktifkan\s+kembali)(?:\s+(?:antrean|antrian|chat|bot|pelanggan))?(?:\s+(.+))?[.!?]*$/i)
      : null;

    if (naturalResumeMatch) {
      const targetArg = String(naturalResumeMatch[1] || '').trim();
      const cmdRes = await handleAdminWhatsAppCommand({
        sock,
        botId: cleanBotId,
        remoteJid,
        senderPhone,
        messageText: `/bot resume ${targetArg}`.trim(),
        cfg,
        msg,
        quotedMsg: extractQuotedSummary(msg?.message)?.quotedMsg || null,
        syncSupabaseFn
      });
      if (cmdRes.handled) return;
    }
    if (hasDynamicAdmin && !isRegisteredAdmin && /^(?:keluar\s+(?:dari\s+)?(?:mode\s+)?admin|logout\s+admin|nonaktifkan\s+admin)[.!?]*$/i.test(trimmedAdminText)) {
      revokeDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
      clearAdminMenuSessionsForSender(cleanBotId, senderPhone, remoteJid);
      const sentOut = await sock.sendMessage(remoteJid, {
        text: '🔒 Sesi Admin sementara pada nomor ini telah diakhiri.'
      });
      trackSentBotMessage(sentOut);
      return;
    }

    if (
      isAdmin &&
      /^(?:tolong\s+|coba\s+|mohon\s+|lihat\s+|cek\s+|tampilkan\s+)?(?:daftar|list|cek|lihat)?\s*(?:nomor|chat|pelanggan)\s+(?:yang\s+)?(?:sedang\s+)?dijeda[.!?]*$/i.test(trimmedAdminText)
    ) {
      const pausedText = formatPausedListReport(cleanBotId, '/bot');
      const sentPaused = await sendBotText(cleanBotId, remoteJid, pausedText, {
        cfg,
        quotedMsg: msg,
        isAdminContext: true
      });
      trackSentBotMessage(sentPaused);
      return;
    }

    const isDirectAdminMenuReq =
      isAdmin &&
      (
        /^(?:tolong\s+|coba\s+|mohon\s+|silakan\s+)?(?:tampilkan\s+|lihat\s+|cek\s+|kirim\s+|daftar\s+|list\s+)?(?:menu|menu\s+admin|opsi\s+tugas|daftar\s+tugas|list\s+tugas|tugas\s+admin|fitur\s+admin|bantuan\s+admin)[.!?]*$/i.test(trimmedAdminText) ||
        /^(?:halo+|hallo+|hai+|hi|p|ping|tes+|test|assalamu'?alaikum(?:\s+warahmatullahi\s+wabarakatuh)?|selamat\s+(?:pagi|siang|sore|malam)|pagi|siang|sore|malam)(?:\s+(?:min|bot|bos|pak|kak))?[.!?]*$/i.test(trimmedAdminText)
      );

    if (isDirectAdminMenuReq) {
      adminMenuSessions.set(conversationKey, { step: 'main', items: [] });
      const menuText = buildAdminTaskMenuText(cfg, cleanBotId);
      const sent = await sendBotText(cleanBotId, remoteJid, menuText, {
        cfg,
        quotedMsg: msg,
        isAdminContext: true
      });
      trackSentBotMessage(sent);
      saveChatLogSafe({
        bot_id: cleanBotId,
        sender_jid: remoteJid,
        sender_number: senderPhone,
        sender_name: senderName,
        message: effectiveText,
        reply: menuText,
        reply_source: 'admin_menu',
        message_id: msgId,
        reply_message_id: sent?.key?.id || null,
        incoming_at: incomingAt
      });
      return;
    }

    if (isAdmin && trimmedAdminText) {
      const numFlow = await handleAdminNumericFlow({
        sock,
        cleanBotId,
        cfg,
        remoteJid,
        rawText: trimmedAdminText,
        syncSupabaseFn
      });
      if (numFlow?.type === 'reply' && numFlow.text) {
        const sent = await sendBotText(cleanBotId, remoteJid, numFlow.text, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sent);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: numFlow.text,
          reply_source: 'admin_menu_step',
          message_id: msgId,
          reply_message_id: sent?.key?.id || null,
          incoming_at: incomingAt
        });
        return;
      }
      if (numFlow?.type === 'ai' && numFlow.prompt) {
        effectiveText = numFlow.prompt;
      }
    }

    if (isAdmin && effectiveText) {
      const directPromoPayload = parseDirectAdminPromoCommand(effectiveText);
      if (directPromoPayload) {
        await markBatchAsRead();
        const promoReply = await executeDirectAdminPromoUpdate(cfg, directPromoPayload);
        const sent = await sendBotText(cleanBotId, remoteJid, promoReply, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sent);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: promoReply,
          reply_source: 'direct_admin_promo_update',
          message_id: msgId,
          reply_message_id: sent?.key?.id || null,
          incoming_at: incomingAt
        });
        return;
      }
    }

    const isPurchaseInputIntent =
      isAdmin &&
      /\b(?:input|catat|tambah|simpan|buat|masukkan|rekap)\b/i.test(effectiveText || '') &&
      /\b(?:pembelian|kulakan|belanja\s+(?:bahan|stok|barang)|nota\s+beli|transaksi\s+beli)\b/i.test(
        effectiveText || ''
      );

    const mentionedProductsNow =
      effectiveText && !isPurchaseInputIntent
        ? await detectProductMentionsInText(cfg, effectiveText)
        : [];
    if (mentionedProductsNow.length > 0) {
      rememberDiscussedProducts(conversationKey, mentionedProductsNow);
    }

    const qtyMatches = [
      ...String(effectiveText || '').matchAll(
        /(\d[\d.]*)\s*(?:pcs|pc|lembar|lbr|buah|unit|kotak|box|rim|set|biji)\b/gi
      )
    ];
    const hasCalcKeyword =
      /\b(?:hitung|hitungkan|total|totalnya|berapa|biaya|harga|kalkulasi|klo\s+pesan|kalau\s+pesan|misal\s+pesan)\b/i.test(
        effectiveText || ''
      );
    const hasSopOrAddonKeyword =
      /\b(?:foto|desain|design|denah|bonus|plastik|label|ongkir|kirim|ekspedisi|custom|ukuran|kertas|laminasi|revisi)\b/i.test(
        effectiveText || ''
      );

    const isAdminCatalogEditIntent =
      isAdmin &&
      /\b(?:tetapkan|atur|ubah|ganti|edit|update|hapus|nonaktifkan|aktifkan|tambah|tambahkan|s&k|snk|min\.?\s*promo|max\.?\s*promo|kategori|promo\s+undangan)\b/i.test(
        effectiveText || ''
      );

    const isClarificationQuestionIntent =
      /\b(?:maksudnya|maksud\s+dari|apa\s+maksud|gimana\s+maksud|bagaimana\s+maksud|berarti\s+kalau|berarti\s+klo|artinya|apakah\s+benar|mau\s+memastikan|memastikan\s+saja|klarifikasi|penjelasan|kenapa|mengapa|bedanya|jatuhnya|kena\s+harga|hitungannya\s+gimana|hitungannya\s+bagaimana|gimana\s+hitungannya|bagaimana\s+hitungannya|syarat|ketentuan|s\s*&\s*k|snk)\b/i.test(
        effectiveText || ''
      );

    if (
      !isPurchaseInputIntent &&
      !isAdminCatalogEditIntent &&
      !isClarificationQuestionIntent &&
      qtyMatches.length > 0 &&
      hasCalcKeyword &&
      (!hasSopOrAddonKeyword || isAdmin)
    ) {
      let targetProducts =
        mentionedProductsNow.length > 0
          ? mentionedProductsNow
          : getRecentDiscussedProducts(conversationKey);

      if (targetProducts.length === 0 && typeof dbStore.getRecentConversationHistory === 'function') {
        const pastMsgs = dbStore.getRecentConversationHistory(cleanBotId, remoteJid, 16) || [];
        const pastCombined = pastMsgs.map((m) => m.content || '').join(' ');
        const fromHistory = await detectProductMentionsInText(cfg, pastCombined);
        if (fromHistory.length > 0) {
          targetProducts = fromHistory;
          rememberDiscussedProducts(conversationKey, fromHistory);
        }
      }

      if (targetProducts.length > 0) {
        const orderItems = [];
        if (targetProducts.length === 1) {
          const qtyVal = parseInt(qtyMatches[0][1].replace(/\./g, ''), 10) || 0;
          if (qtyVal > 0) orderItems.push({ nama: targetProducts[0], qty: qtyVal });
        } else {
          targetProducts.forEach((prodName, idx) => {
            const rawQty = qtyMatches[idx]?.[1] || qtyMatches[0]?.[1] || '0';
            const qtyVal = parseInt(rawQty.replace(/\./g, ''), 10) || 0;
            if (qtyVal > 0) orderItems.push({ nama: prodName, qty: qtyVal });
          });
        }

        if (orderItems.length > 0) {
          const calcReply = await buildDirectPriceCalculationReply(cfg, orderItems, { isAdmin });
          await markBatchAsRead();
          const sent = await sendBotText(cleanBotId, remoteJid, calcReply, {
            cfg,
            quotedMsg: (isAdmin || String(remoteJid || '').endsWith('@g.us')) ? msg : null,
            isAdminContext: isAdmin
          });
          trackSentBotMessage(sent);

          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: effectiveText,
            reply: calcReply,
            reply_source: 'direct_price_calc',
            message_id: msgId,
            reply_message_id: sent?.key?.id || null,
            incoming_at: incomingAt
          });
          return;
        }
      }
    }

    const targetReplyMsg = (Array.isArray(msgs) ? msgs.find((m) => extractQuotedSummary(m?.message)?.quotedMsg) : null) || msg;
    const qCtxObj = extractQuotedSummary(targetReplyMsg?.message);
    const activeMediaMsg = mediaType ? msg : quotedMediaMsg;
    const activeMediaType = mediaType || quotedMediaType;
    const alreadyHasReplyPrefix = effectiveText.includes('[Pesan yang di-reply]:') || effectiveText.includes('[Membalas pesan:');
    if (!alreadyHasReplyPrefix) {
      if (effectiveText) {
        if (qCtxObj.text) effectiveText = '[Membalas pesan: (' + qCtxObj.text.slice(0, 1200) + ')]\n' + effectiveText;
        else if (qCtxObj.mediaType) effectiveText = '[Membalas lampiran ' + qCtxObj.mediaType + (qCtxObj.fileName ? ' (' + qCtxObj.fileName + ')' : '') + ']\n' + effectiveText;
      } else if (qCtxObj.text) {
        effectiveText = '[Membalas pesan: (' + qCtxObj.text.slice(0, 1200) + ')]';
      }
    }

    // 6.4 Balasan otomatis luar jam operasional / hari libur (WITA)
    const isOffHoursToggleOn =
      cfg.off_hours_enabled !== undefined && cfg.off_hours_enabled !== null
        ? isConfigFlagEnabled(cfg.off_hours_enabled, false)
        : Boolean(String(cfg.off_hours_reply || '').trim());
    const rawOffHoursTpl =
      String(cfg.off_hours_reply || '').trim() ||
      (isOffHoursToggleOn ? DEFAULT_OFF_HOURS_GREETING_TEMPLATE : '');
    const isAdminSender = (typeof isAdmin !== 'undefined' && isAdmin) || senderRole === 'admin';
    const isGroupSender = String(remoteJid || '').endsWith('@g.us');
    if (
      rawOffHoursTpl &&
      !isAdminSender &&
      !isGroupSender &&
      !isHandoverAiCheck &&
      isGreetingOrGeneralCatalogQuery(effectiveText) &&
      typeof isCurrentlyOffHours === 'function' &&
      isCurrentlyOffHours(cfg)
    ) {
      const cooldownMin = Math.max(0, Number(cfg.off_hours_cooldown_min ?? 60) || 0);
      const cooldownKey = `${cleanBotId}:${remoteJid}`;
      const lastSentMs = offHoursLastSentMap.get(cooldownKey) || 0;
      const isCooldownActive =
        cooldownMin > 0 && lastSentMs > 0 && (Date.now() - lastSentMs) < cooldownMin * 60 * 1000;

      if (!isCooldownActive) {
        const renderedOffHours = await renderRuleWithCatalogVars(
          rawOffHoursTpl,
          { nama: senderName, nomor: senderPhone },
          cfg,
          effectiveText
        );
        const finalOffHoursReply = await enrichOffHoursWithCatalog(
          renderedOffHours,
          cfg,
          effectiveText
        );

        if (finalOffHoursReply) {
          await markBatchAsRead();
          const sent = await sendBotText(cleanBotId, remoteJid, finalOffHoursReply, {
            cfg,
            quotedMsg: null,
            isAdminContext: false
          });
          trackSentBotMessage(sent);
          offHoursLastSentMap.set(cooldownKey, Date.now());

          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: effectiveText || `[Media: ${mediaType}]`,
            reply: finalOffHoursReply,
            reply_source: 'off_hours',
            message_id: msgId,
            reply_message_id: sent?.key?.id || null,
            incoming_at: incomingAt
          });
          return;
        }
      }
    }
    // 6.5 Evaluasi aturan Auto-Reply keyword spesifik (exact / contains) SEBELUM AI
    // Catatan: aturan default (is_default) tetap menjadi fallback setelah AI,
    // dan aturan bertanda "[Dinonaktifkan..." (mis. menu #404) diteruskan ke AI.
    /* AI_FIRST_PRIORITY_PATCH */
    const _isAiFirstPolicy = assistPolicy === 'ai_first' || assistPolicy === 'ai_and_rules';
    const _isStrictPreAiShortcut = /^(?:[1-4]\.?|norek|no\s*rek|rekening|bca|bri|mandiri|bsi|qris|bukti\s*(?:tf|transfer|bayar)|sudah\s*(?:tf|transfer|bayar)|diskon|nego)$/i.test(String(effectiveText || '').trim());
    if (!isHandoverAiCheck && effectiveText && assistPolicy !== 'ai_only' && (!_isAiFirstPolicy || _isStrictPreAiShortcut)) {
      const rulesForSender = (isAdmin && assistPolicy !== 'rules_only') ? rules.filter((r) => String(r?.target_role || '').trim().toLowerCase() === 'admin') : rules;
      const preAiRule = matchAutoReplyRule(rulesForSender, effectiveText, senderRole, {
        allowDefault: false
      });
      const rawPreAiReply = preAiRule
        ? String(preAiRule.reply || preAiRule.reply_text || '').trim()
        : '';

      if (preAiRule && rawPreAiReply && !/^\[\s*dinonaktifkan/i.test(rawPreAiReply)) {
        const ruleReply = await renderRuleWithCatalogVars(
          rawPreAiReply,
          { nama: senderName, nomor: senderPhone },
          cfg,
          effectiveText
        );
        await markBatchAsRead();
        const sent = await sendBotText(cleanBotId, remoteJid, ruleReply, {
          cfg,
          quotedMsg: (isAdmin || String(remoteJid || '').endsWith('@g.us')) ? msg : null,
          isAdminContext: isAdmin
        });
        trackSentBotMessage(sent);

        // Jika keyword meminta QRIS dan gambar QRIS toko tersedia, kirimkan juga gambarnya
        if (!isAdmin && cfg.store_qris_image && qrisSvc.isExplicitQrisPaymentRequest(effectiveText)) {
          await qrisSvc.sendQrisImageToChat(
            sock,
            cleanBotId,
            remoteJid,
            cfg,
            { nominal: qrisSvc.extractNominalFromText(effectiveText) }
          ).catch(() => {});
        }

        if (preAiRule.expects_followup && preAiRule.followup_reply) {
          pendingRuleFollowups.set(conversationKey, preAiRule);
        }

        if (preAiRule.pause_bot && !isAdmin) {
          if (typeof dbStore.setHumanTakeover === 'function') {
            dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
            if (senderPhone) dbStore.setHumanTakeover(cleanBotId, `${senderPhone}@s.whatsapp.net`, true, INDEFINITE_TAKEOVER_MINUTES);
          }
          recentAdminEscalations.set(conversationKey, Date.now());
          await forwardToConfiguredGroups({
            rawMsg: typeof msg !== "undefined" ? msg : null, sock,
            botId: cleanBotId,
            cfg,
            senderPhone,
            senderName,
            remoteJid,
            messageText: effectiveText,
            reason: `Aturan "${preAiRule.matched_keyword || 'Auto-Reply'}" dialihkan ke Admin`,
            isEscalation: true
          });
        }

        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: ruleReply,
          reply_source: `rule:${preAiRule.matched_type || 'match'}`,
          handed_over: preAiRule.pause_bot && !isAdmin,
          message_id: msgId,
          reply_message_id: sent?.key?.id || null,
          incoming_at: incomingAt
        });
        return;
      }
    }
    
    if (aiEnabled && typeof aiResponder === 'function') {
      const promptText = effectiveText || (activeMediaType ? `[Pengirim mengirim ${activeMediaType} tanpa teks]` : '');
      if (promptText) {
        const imageAttachment = activeMediaType === 'image'
          ? (preloadedMedia?.mediaType === 'image' && preloadedMedia?.buffer
              ? { base64: preloadedMedia.buffer.toString('base64'), mimeType: preloadedMedia.mimetype || 'image/jpeg' }
              : (activeMediaMsg ? await extractIncomingImageAttachment(cleanBotId, activeMediaMsg) : null))
          : null;
        const pdfAttachment = activeMediaType === 'document'
          ? (preloadedMedia?.mediaType === 'document' && preloadedMedia?.buffer
              ? { buffer: preloadedMedia.buffer, mimeType: preloadedMedia.mimetype || 'application/pdf', fileName: preloadedMedia.fileName || 'dokumen.pdf' }
              : (activeMediaMsg ? await extractIncomingPdfAttachment(cleanBotId, activeMediaMsg) : null))
          : null;

        const convState = userConversationState.get(conversationKey);
        const isFirstGreeting = !convState || Date.now() - (convState.lastAt || 0) > 12 * 3600 * 1000;
        userConversationState.set(conversationKey, { lastAt: Date.now() });

        const rulesForRef = isAdmin ? rules.filter((r) => String(r?.target_role || '').trim().toLowerCase() === 'admin') : rules;
        const baseRefRules = await buildRulesReferenceContext(rulesForRef, senderRole, cfg, senderName, senderPhone);
        const handoverEvalDirective = isHandoverAiCheck
          ? [
              '=== INSTRUKSI KHUSUS SAAT PENGALIHAN ADMIN AKTIF ===',
              'Status percakapan pelanggan ini sedang DIALIHKAN KE ADMIN (menunggu balasan Admin).',
              '1. Jika pesan terbaru pelanggan memiliki JAWABAN YANG JELAS, PASTI, dan LENGKAP berdasarkan Knowledge Base, katalog produk, harga, alamat, jam operasional, atau aturan toko yang ada — DAN BUKAN merupakan hal yang memerlukan penanganan/konfirmasi Admin (seperti bukti transfer, konfirmasi pembayaran, komplain/revisi, negosiasi harga, desain custom, cek progres antrean produksi, atau permintaan bicara dengan admin):',
              '   -> Jawab pertanyaan pelanggan secara jelas, ramah, dan langsung membantu TANPA menyertakan tag [ALIHKAN_ADMIN], [TERUSKAN_KE_ADMIN], atau [SKIP_ADMIN_MODE].',
              '2. Jika pesan pelanggan masih berkaitan dengan pengalihan ke admin, membutuhkan tindakan/konfirmasi manual Admin, berupa lampiran/bukti transfer untuk Admin, atau tidak memiliki jawaban pasti di Knowledge Base:',
              '   -> Balas HANYA dengan [SKIP_ADMIN_MODE] tanpa teks tambahan apa pun.'
            ].join('\n')
          : '';
        const referenceRulesText = isAdmin
          ? [baseRefRules, cashierSvc.getCashierAiInstructionNote()].filter(Boolean).join('\n\n')
          : [baseRefRules, handoverEvalDirective].filter(Boolean).join('\n\n');

        const aiResult = await aiResponder(cleanBotId, cfg, {
          senderJid: remoteJid,
          senderName,
          senderNumber: senderPhone,
          userMessage: promptText,
          imageAttachment,
          pdfAttachment,
          isAdmin,
          isFirstGreeting,
          referenceRulesText
        });

        if (aiResult && aiResult.ok && aiResult.reply) {
          let replyText = String(aiResult.reply).trim();

          const escalateTagRegex = /\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi;
          const hasSkipTag = replyText.includes('[SKIP_ADMIN_MODE]');
          const shouldPause = escalateTagRegex.test(replyText);
          replyText = replyText.replace(/\[SKIP_ADMIN_MODE\]/gi, '').replace(/\[?\s*Dialihkan ke Admin[^\]]*\]?/gi, '').replace(escalateTagRegex, '').trim();

          if (isHandoverAiCheck && (hasSkipTag || shouldPause || !replyText)) {
            await forwardHandoverFollowupAndLog('Pesan Susulan Pelanggan (Tetap Menunggu Balasan Admin)');
            return;
          }

          if (hasSkipTag) {
            return;
          }

          if (isHandoverAiCheck) {
            await markBatchAsRead();
            await new Promise((r) => setTimeout(r, 500));
            stopTyping = startTypingIndicator(cleanBotId, remoteJid, 1000);
          }
          const actionOutcome = await executeAiActionTags(cfg, replyText, isAdmin, {
            botId: cleanBotId,
            remoteJid,
            senderPhone,
            senderName,
            userMessage: promptText
          });
          if (
            cfg.store_qris_image &&
            (!actionOutcome.qrisItems || actionOutcome.qrisItems.length === 0) &&
            qrisSvc.isExplicitQrisPaymentRequest(promptText)
          ) {
            const autoQris = qrisSvc.resolveQrisImageForSending(cfg, {
              nominal: qrisSvc.extractNominalFromText(promptText)
            });
            if (autoQris.ok) {
              actionOutcome.qrisItems = [autoQris];
            }
          }
          replyText = actionOutcome.text;

          if (replyText || actionOutcome.images.length > 0 || (actionOutcome.qrisItems && actionOutcome.qrisItems.length > 0)) {
            await markBatchAsRead();
            let sent = null;
            const hasProductImages = actionOutcome.images.length > 0;

            if (replyText && !hasProductImages) {
              sent = await sendBotText(cleanBotId, remoteJid, replyText, {
                cfg,
                quotedMsg: (isAdmin || String(remoteJid || '').endsWith('@g.us')) ? msg : null,
                isAdminContext: isAdmin
              });
              trackSentBotMessage(sent);
            }

            const mentionedInAiReply = replyText
              ? await detectProductMentionsInText(cfg, replyText)
              : [];
            const discussedFromAi = [
              ...actionOutcome.images.map((img) => img.name),
              ...mentionedInAiReply
            ];
            if (discussedFromAi.length > 0) {
              rememberDiscussedProducts(conversationKey, discussedFromAi);
            }

            if (actionOutcome.qrisItems && actionOutcome.qrisItems.length > 0) {
              await qrisSvc.sendQrisImageToChat(
                sock,
                cleanBotId,
                remoteJid,
                cfg,
                actionOutcome.qrisItems[0]
              );
            }

            if (hasProductImages) {
              const imgSendRes = await sendProductImagesToChat(
                sock,
                remoteJid,
                actionOutcome.images
              );
              if (imgSendRes.failedNames.length > 0) {
                const warnSent = await sendBotText(
                  cleanBotId,
                  remoteJid,
                  `⚠️ File foto untuk *${imgSendRes.failedNames.join(', ')}* tidak dapat dimuat (URL sumber tidak valid atau gagal diunduh saat sinkronisasi).`,
                  { cfg, isAdminContext: isAdmin }
                );
                trackSentBotMessage(warnSent);
              }

              const webUrl = String(cfg.store_website || '').trim();
              const webHost = webUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
              let closingReplyText = String(replyText || '')
                .replace(/^(?:halo\s+kak[^.!?\n]*[.!?]\s*)?(?:tentu|baik|siap|ini|berikut)[^.!?\n]*?(?:contoh|model|foto|gambar|undangan)[^.!?\n]*[:!.]?\s*/i, '')
                .trim();
              if (!isAdmin && webUrl) {
                const webCta = `Untuk lebih lengkapnya, bisa langsung di website kami ya kak : ${webUrl}, lalu infokan kode seri yang Kakak minati.`;
                if (!closingReplyText || !closingReplyText.toLowerCase().includes(webHost.toLowerCase()) || /pilihan model lengkapnya|kunjungi website katalog/i.test(closingReplyText)) {
                  closingReplyText = webCta;
                }
              }
              if (closingReplyText) {
                replyText = closingReplyText;
                sent = await sendBotText(cleanBotId, remoteJid, closingReplyText, {
                  cfg,
                  isAdminContext: isAdmin
                });
                trackSentBotMessage(sent);
              }
            }

            // Jika dialihkan ke Admin: matikan auto-reply berikutnya sampai Admin membalas langsung,
            // tetapi pesan ini tetap centang biru karena masih mendapat balasan dari bot
            if (shouldPause && !isAdmin) {
              const offNoticeReply = appendOffHoursAdminHandoffNotice(replyText, cfg, true);
              if (offNoticeReply && offNoticeReply !== replyText && !replyText.includes('di luar jam operasional')) {
                const extraOffMsg = await sendBotText(cleanBotId, remoteJid, offNoticeReply.slice(replyText.length).trim(), {
                  cfg,
                  isAdminContext: false
                });
                trackSentBotMessage(extraOffMsg);
                replyText = offNoticeReply;
              }
              if (typeof dbStore.setHumanTakeover === 'function') {
                dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
              }
              recentAdminEscalations.set(conversationKey, Date.now());
              await forwardToConfiguredGroups({
                rawMsg: typeof msg !== "undefined" ? msg : null, sock,
                botId: cleanBotId,
                cfg,
                senderPhone,
                senderName,
                remoteJid,
                messageText: promptText,
                reason: 'Eskalasi AI ke Admin',
                isEscalation: true
              });
            }

            saveChatLogSafe({
              bot_id: cleanBotId,
              sender_jid: remoteJid,
              sender_number: senderPhone,
              sender_name: senderName,
              message: promptText,
              reply: replyText || `[Mengirim ${actionOutcome.images.length} Foto Produk]`,
              reply_source: `ai:${aiResult.provider || 'auto'}`,
              handed_over: shouldPause && !isAdmin,
              message_id: msgId,
              reply_message_id: sent?.key?.id || null,
              incoming_at: incomingAt
            });
            return;
          }
        } else if (isHandoverAiCheck) {
          await forwardHandoverFollowupAndLog('Pesan Susulan Pelanggan (Menunggu Balasan Admin)');
          return;
        } else if (isAdmin && assistPolicy !== 'rules_only') {
          const errNote = `⚠️ *AI gagal merespons perintah Admin:* ${aiResult?.error || 'Server AI sibuk / timeout'}.\nSilakan kirim ulang perintah beberapa saat lagi.`;
          const sent = await sendBotText(cleanBotId, remoteJid, errNote, {
            cfg,
            quotedMsg: msg,
            isAdminContext: true
          });
          trackSentBotMessage(sent);
          return;
        }
      }
    }

    if (isHandoverAiCheck) {
      await forwardHandoverFollowupAndLog('Pesan Susulan Pelanggan (Menunggu Balasan Admin)');
      return;
    }

    // 8. Evaluasi aturan Auto-Reply manual (fallback / mode rules_only)
    if (!isAdmin && cfg.store_qris_image && effectiveText && qrisSvc.isExplicitQrisPaymentRequest(effectiveText)) {
      const qrisSent = await qrisSvc.sendQrisImageToChat(
        sock,
        cleanBotId,
        remoteJid,
        cfg,
        { nominal: qrisSvc.extractNominalFromText(effectiveText) },
        { quotedMsg: String(remoteJid || '').endsWith('@g.us') ? msg : null }
      );
      if (qrisSent.ok) {
        trackSentBotMessage(qrisSent.sentMsg);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: qrisSent.caption,
          reply_source: 'direct_qris',
          message_id: msgId,
          reply_message_id: qrisSent.sentMsg?.key?.id || null,
          incoming_at: incomingAt
        });
        return;
      }
    }

    const allowDefaultFallback =
      !currentlyPaused && (isAdmin || isGroup || isGreetingOrGeneralCatalogQuery(effectiveText));

    const matchedRule = effectiveText
      ? matchAutoReplyRule((isAdmin && assistPolicy !== 'rules_only') ? rules.filter((r) => String(r?.target_role || '').trim().toLowerCase() === 'admin') : rules, effectiveText, senderRole, {
          allowDefault: allowDefaultFallback,
          allowIntent: true
        })
      : null;

    const rawRuleReply = matchedRule
      ? String(matchedRule.reply || matchedRule.reply_text || '').trim()
      : '';

    if (matchedRule && rawRuleReply && !/^\[\s*dinonaktifkan/i.test(rawRuleReply)) {
      const ruleReply = await renderRuleWithCatalogVars(
        rawRuleReply,
        { nama: senderName, nomor: senderPhone },
        cfg,
        effectiveText
      );
      await markBatchAsRead();
      const sent = await sendBotText(cleanBotId, remoteJid, ruleReply, {
        cfg,
        quotedMsg: (isAdmin || String(remoteJid || '').endsWith('@g.us')) ? msg : null,
        isAdminContext: isAdmin
      });
      trackSentBotMessage(sent);

      if (matchedRule.expects_followup && matchedRule.followup_reply) {
        pendingRuleFollowups.set(conversationKey, matchedRule);
      }

      if (matchedRule.pause_bot && !isAdmin) {
        if (typeof dbStore.setHumanTakeover === 'function') {
          dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
          if (senderPhone) dbStore.setHumanTakeover(cleanBotId, `${senderPhone}@s.whatsapp.net`, true, INDEFINITE_TAKEOVER_MINUTES);
        }
        recentAdminEscalations.set(conversationKey, Date.now());
        await forwardToConfiguredGroups({
          rawMsg: typeof msg !== "undefined" ? msg : null, sock,
          botId: cleanBotId,
          cfg,
          senderPhone,
          senderName,
          remoteJid,
          messageText: effectiveText,
          reason: `Aturan "${matchedRule.matched_keyword || 'Auto-Reply'}" dialihkan ke Admin`,
          isEscalation: true
        });
      }

      saveChatLogSafe({
        bot_id: cleanBotId,
        sender_jid: remoteJid,
        sender_number: senderPhone,
        sender_name: senderName,
        message: effectiveText,
        reply: ruleReply,
        reply_source: `rule:${matchedRule.matched_type || 'match'}`,
        handed_over: matchedRule.pause_bot && !isAdmin,
        message_id: msgId,
        reply_message_id: sent?.key?.id || null,
        incoming_at: incomingAt
      });
    } else if (!isAdmin && !isGroup && effectiveText && !currentlyPaused) {
      // Maksud pertanyaan tidak dimengerti / belum ada jawaban pasti -> alihkan ke Admin
      const baseEscalationText =
        'Mohon maaf Kak, agar tidak keliru memahami maksud pertanyaan Kakak, pesan ini kami teruskan ke Admin ya Kak supaya segera dibantu secara langsung. 🙏';
      const escalationReply = appendOffHoursAdminHandoffNotice(baseEscalationText, cfg, true);

      await markBatchAsRead();
      const sentEsc = await sendBotText(cleanBotId, remoteJid, escalationReply, {
        cfg,
        quotedMsg: null,
        isAdminContext: false
      });
      trackSentBotMessage(sentEsc);

      if (typeof dbStore.setHumanTakeover === 'function') {
        dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
        if (senderPhone) {
          dbStore.setHumanTakeover(cleanBotId, `${senderPhone}@s.whatsapp.net`, true, INDEFINITE_TAKEOVER_MINUTES);
        }
      }
      recentAdminEscalations.set(conversationKey, Date.now());

      await forwardToConfiguredGroups({
        rawMsg: typeof msg !== "undefined" ? msg : null, sock,
        botId: cleanBotId,
        cfg,
        senderPhone,
        senderName,
        remoteJid,
        messageText: effectiveText,
        reason: 'Maksud Pertanyaan Tidak Dimengerti — Dialihkan ke Admin',
        isEscalation: true
      });

      saveChatLogSafe({
        bot_id: cleanBotId,
        sender_jid: remoteJid,
        sender_number: senderPhone,
        sender_name: senderName,
        message: effectiveText,
        reply: escalationReply,
        reply_source: 'ununderstood_escalated',
        handed_over: true,
        message_id: msgId,
        reply_message_id: sentEsc?.key?.id || null,
        incoming_at: incomingAt
      });
    }
  } finally {
    await stopTyping();
  }
}

Object.assign(ctx, { __aimKreasiInvitationPrice, executeAiActionTags, enqueueUnreadMessageKey, toRuleBool, parseRuleKeywords, detectCustomerQuestionIntent, matchAutoReplyRule, matchRuleFollowup, buildRulesReferenceContext, getActivePausedQueue, getSqliteDbForRules, listBotRulesSafe, createBotRuleSafe, updateBotRuleSafe, deleteBotRuleSafe, buildMenu9RulesText, getCheapestCatalogPriceLabel, enrichOffHoursWithCatalog, renderRuleWithCatalogVars, runConversationReplyPipeline });
module.exports = { __aimKreasiInvitationPrice, executeAiActionTags, enqueueUnreadMessageKey, toRuleBool, parseRuleKeywords, detectCustomerQuestionIntent, matchAutoReplyRule, matchRuleFollowup, buildRulesReferenceContext, getActivePausedQueue, getSqliteDbForRules, listBotRulesSafe, createBotRuleSafe, updateBotRuleSafe, deleteBotRuleSafe, buildMenu9RulesText, getCheapestCatalogPriceLabel, enrichOffHoursWithCatalog, renderRuleWithCatalogVars, runConversationReplyPipeline };
