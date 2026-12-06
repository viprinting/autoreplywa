const readReceiptTracker = require('../utils/readReceiptTracker');
const fs = require('fs');
const { downloadMediaMessage, downloadContentFromMessage } = require('@whiskeysockets/baileys');
const dbStore = require('../../database');
const {
  sessions,
  botSentMessageIds,
  userConversationState,
  getCanonicalSenderKey
} = require('../state');
const {
  getWitaGreeting,
  applyReplyVariables,
  parsePrefixList,
  matchAndStripPrefix,
  normalizePhoneNumber,
  parsePhoneList,
  getTargetAdminPhones,
  registerLidPhonePair,
  lookupStoredPhoneForLid,
  unwrapMessageContent
} = require('../utils/helpers');
const { generateAIReply } = require('../services/aiService');
const {
  updateProductPrice,
  buildDirectCatalogReply,
  resolveProductImagesForSending,
  syncAllSupabaseTablesToLocal,
  syncSupabaseTableToLocal,
  getCatalogProducts,
  buildDirectPriceCalculationReply
} = require('../services/supabaseService');
const { sendBotText, sendBotMedia, listJoinedGroups, revokeBotMessageById, startTypingIndicator } = require('../services/baileysService'); const { sentBotMessagesHistory, deletedBotMessageIds } = require('../state');
const { processMediaMessage: defaultProcessMediaMessage } = require('../services/mediaService');
const { handleAdminNotaReply } = require('../services/notaService');
const cashierSvc = require('../services/cashierRpcService'); const historySyncSvc = require('../services/historySyncService'); const { saveImageBufferToLocal, saveImageSourceToLocal, formatMessageWithImages } = require('../utils/chatMediaStore');
const { syncUnsavedContactToSupabase } = require('../services/contactSyncSupabase');
const { extractMessageWithReply } = require('../utils/replyReader');

function extractActionTagPayloads(text, tagName) {
  let source = String(text || '');
  const payloads = [];
  const prefixRegex = new RegExp(`\\[\\s*${tagName}\\s*:`, 'i');

  while (true) {
    const match = prefixRegex.exec(source);
    if (!match) break;

    const tagStart = match.index;
    let cursor = tagStart + match[0].length;
    while (cursor < source.length && /\s/.test(source[cursor])) {
      cursor += 1;
    }

    if (source[cursor] !== '{') {
      break;
    }

    const jsonStart = cursor;
    let depth = 0;
    let inString = false;
    let escapeNext = false;
    let jsonEnd = -1;

    for (let i = jsonStart; i < source.length; i += 1) {
      const ch = source[i];
      if (inString) {
        if (escapeNext) {
          escapeNext = false;
        } else if (ch === '\\') {
          escapeNext = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          jsonEnd = i;
          break;
        }
      }
    }

    if (jsonEnd === -1) {
      break;
    }

    let closeBracketIdx = jsonEnd + 1;
    while (closeBracketIdx < source.length && /\s/.test(source[closeBracketIdx])) {
      closeBracketIdx += 1;
    }

    if (source[closeBracketIdx] !== ']') {
      break;
    }

    payloads.push(source.slice(jsonStart, jsonEnd + 1));
    source = (source.slice(0, tagStart) + source.slice(closeBracketIdx + 1)).trim();
  }

  return { cleanText: source, payloads };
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

  const priceExtracted = extractActionTagPayloads(cleanText, 'UBAH_HARGA');
  cleanText = priceExtracted.cleanText;
  const priceMatches = priceExtracted.payloads;

  const photoExtracted = extractActionTagPayloads(cleanText, 'KIRIM_FOTO_PRODUK');
  cleanText = photoExtracted.cleanText;
  const photoMatches = photoExtracted.payloads;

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

  if (isAdmin && (kasirTrxExtracted.payloads.length > 0 || kasirHapusExtracted.payloads.length > 0 || legacyHapusExtracted.payloads.length > 0)) {
    const tBot = String(context.botId || cfg.id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
    const tJid = String(context.remoteJid || '').trim();
    for (const rawJ of [...kasirTrxExtracted.payloads, ...kasirHapusExtracted.payloads, ...legacyHapusExtracted.payloads]) {
      try {
        const dRes = cashierSvc.createCashierDraftFromAiTag(tBot, tJid, JSON.parse(rawJ), cfg);
        actionLogs.push(dRes.previewText);
      } catch (e) {
        actionLogs.push('?? *Gagal Draft Kasir:* ' + e.message);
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
      actionLogs.push('?? *Mode Database Server Lokal Aktif:* Akun toko ini belum memiliki pengaturan Supabase, sehingga seluruh perubahan data tersimpan langsung pada database server lokal.');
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

  // 1. Mutasi Harga Produk (Khusus Admin)
  if (isAdmin && priceMatches.length > 0) {
    for (const rawJson of priceMatches) {
      try {
        const payload = JSON.parse(rawJson);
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
      const payload = JSON.parse(rawJson);
      if (!isAdmin) {
        payload.limit = Math.min(Number(payload.limit) || 5, 5);
      }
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
      const payload = JSON.parse(rawJson);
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
        const payload = JSON.parse(rawJson);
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
        const payload = JSON.parse(rawJson);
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

  return { text: cleanText, images: productImagesToSend };
}

async function sendProductImagesToChat(sock, remoteJid, items = []) {
  if (!sock || !remoteJid || !Array.isArray(items) || items.length === 0) {
    return { sentCount: 0, failedNames: [], savedUrls: [] };
  }

  const fmt = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
  let sentCount = 0;
  const failedNames = []; const savedUrls = [];

  for (const item of items) {
    const imgSource = String(item.image || '').trim();
    if (!imgSource) continue;

    const indexSuffix =
      Number(item.photoTotal) > 1 ? ` (Foto ${item.photoIndex}/${item.photoTotal})` : '';
    const catLabel = item.category ? ` [${item.category}]` : '';
    const priceLabel = item.price > 0 ? `Harga Umum: ${fmt(item.price)}` : '';
    const promoLabel =
      item.isPromo && item.promoPrice > 0
        ? `Harga Promo: *${fmt(item.promoPrice)}*${item.promoTerms ? ` (${item.promoTerms})` : ''}`
        : '';

    const caption =
      Number(item.photoIndex) > 1
        ? `*${item.name}*${indexSuffix}`
        : [`*${item.name}*${indexSuffix}${catLabel}`, priceLabel, promoLabel]
            .filter(Boolean)
            .join('\n');

    try {
      let mediaContent = null;
      if (imgSource.startsWith('data:image/')) {
        const base64Part = imgSource.split(',')[1] || '';
        mediaContent = { image: Buffer.from(base64Part, 'base64'), caption };
      } else if (fs.existsSync(imgSource)) {
        mediaContent = { image: fs.readFileSync(imgSource), caption };
      } else {
        mediaContent = { image: { url: imgSource }, caption };
      }

      const sentImg = await sock.sendMessage(remoteJid, mediaContent);
      trackSentBotMessage(sentImg);
      sentCount += 1; const _u = await saveImageSourceToLocal(imgSource, 'prod'); if (_u) savedUrls.push(_u);
      await new Promise((r) => setTimeout(r, 450));
    } catch (err) {
      console.warn(`[PRODUCT_IMAGE] Gagal mengirim foto ${item.name}:`, err.message);
      if (!failedNames.includes(item.name)) {
        failedNames.push(item.name);
      }
    }
  }

  return { sentCount, failedNames, savedUrls };
}

const normalizePhone = normalizePhoneNumber;

// ============================================================================
// HELPER CENTANG BIRU (READ RECEIPT) UNTUK PESAN YANG SUDAH DIBALAS
// ============================================================================
async function markIncomingAsRead(sock, botId, msg) {
  if (!sock || !msg?.key || msg.key.fromMe) return;
  try {
    if (typeof sock.readMessages === 'function') {
      await sock.readMessages([msg.key]);
    }
  } catch (err) {
    console.warn(`[READ_RECEIPT][${botId}] Gagal mengirim centang biru:`, err.message);
  }
}

// ============================================================================
// HELPER RESOLUSI IDENTITAS PENGIRIM & MEDIA LAMPIRAN
// ============================================================================
function resolveSenderIdentity(botId, msg) {
  const key = msg?.key || {};
  const remoteJid = String(key.remoteJid || '').trim();
  const isGroup = remoteJid.endsWith('@g.us');
  const rawParticipant = isGroup ? String(key.participant || '').trim() : remoteJid;
  const altJid = String(key.remoteJidAlt || key.participantAlt || key.senderPn || key.participantPn || '').trim();

  let phone = '';
  if (altJid.endsWith('@s.whatsapp.net')) {
    phone = normalizePhoneNumber(altJid);
  }
  if (!phone && rawParticipant.endsWith('@s.whatsapp.net')) {
    phone = normalizePhoneNumber(rawParticipant);
  }
  if (!phone && rawParticipant.endsWith('@lid')) {
    const lidDigits = rawParticipant.split('@')[0].split(':')[0].replace(/\D/g, '');
    phone = lookupStoredPhoneForLid(botId, lidDigits);
    /* LID_CROSS_ACCOUNT_PATCH */
    if (!phone && typeof dbStore.listAccounts === 'function') { for (const a of dbStore.listAccounts()) { phone = lookupStoredPhoneForLid(a.id, lidDigits); if (phone) break; } }
    if (!phone) { try { const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null); if (_db) { const r = _db.prepare('SELECT phone, number FROM wa_contacts WHERE jid LIKE ? LIMIT 1').get(lidDigits + '%'); phone = normalizePhoneNumber(r?.phone || r?.number || ''); } } catch (_) {} }
    if (phone) registerLidPhonePair(botId, rawParticipant, phone);
  }

  if (phone && rawParticipant.endsWith('@lid')) {
    registerLidPhonePair(botId, rawParticipant, phone);
  } else if (phone && altJid.endsWith('@lid')) {
    registerLidPhonePair(botId, altJid, phone);
  }

  const rawPush = !key.fromMe ? String(msg?.pushName || '').trim() : '';
  const pushName = /^(admin|pelanggan|kak)$/i.test(rawPush) ? '' : rawPush;
  const displayName = pushName || (phone ? `+${phone}` : 'Kak');

  return {
    remoteJid,
    isGroup,
    participantJid: rawParticipant,
    senderNumber: phone,
    senderName: displayName,
    canonicalId: getCanonicalSenderKey(phone, isGroup ? rawParticipant : remoteJid)
  };
}

async function extractIncomingImageAttachment(botId, msg) {
  const content = unwrapMessageContent(msg?.message);
  if (!content?.imageMessage) return null;

  const sock = sessions.get(botId)?.sock;
  if (!sock) return null;

  try {
    const buffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { reuploadRequest: sock.updateMediaMessage }
    );
    if (!buffer || !buffer.length) return null;

    return {
      base64: buffer.toString('base64'),
      mimeType: content.imageMessage.mimetype || 'image/jpeg'
    };
  } catch (_) {
    return null;
  }
}

async function extractIncomingPdfAttachment(botId, msg) {
  const content = unwrapMessageContent(msg?.message);
  const doc = content?.documentMessage;
  if (!doc) return null;

  const mime = String(doc.mimetype || '').toLowerCase();
  const fileName = String(doc.fileName || 'dokumen.pdf').trim();
  if (!mime.includes('pdf') && !fileName.toLowerCase().endsWith('.pdf')) {
    return null;
  }

  const sock = sessions.get(botId)?.sock;
  if (!sock) return null;

  try {
    let buffer = null;
    try {
      buffer = await downloadMediaMessage(
        msg,
        'buffer',
        {},
        { reuploadRequest: sock.updateMediaMessage }
      );
    } catch (_) {
      const stream = await downloadContentFromMessage(doc, 'document');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      buffer = Buffer.concat(chunks);
    }

    if (!buffer || !buffer.length) return null;

    return {
      buffer,
      mimeType: doc.mimetype || 'application/pdf',
      fileName
    };
  } catch (_) {
    return null;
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

function normalizeKeywordText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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

function isRuleRoleMatched(targetRole, senderRole) {
  const target = String(targetRole || 'all').trim().toLowerCase();
  const sender = String(senderRole || 'customer').trim().toLowerCase();

  if (!target || target === 'all' || target === 'semua') return true;
  if (target === 'admin') return sender === 'admin';
  if (target === 'customer' || target === 'user' || target === 'pelanggan') {
    return sender !== 'admin';
  }
  return target === sender;
}

function normalizeMatchedRule(rule, matchedType = 'exact', matchedKeyword = '') {
  return {
    ...rule,
    enabled: toRuleBool(rule.enabled, true),
    is_default: toRuleBool(rule.is_default, false),
    pause_bot: toRuleBool(rule.pause_bot, false),
    expects_followup: toRuleBool(rule.expects_followup, false),
    followup_keywords: parseRuleKeywords(rule.followup_keywords),
    followup_reply: String(rule.followup_reply || '').trim(),
    followup_pause_bot: toRuleBool(rule.followup_pause_bot, false),
    exact_keywords_list: parseRuleKeywords(rule.exact_keywords),
    contains_keywords_list: parseRuleKeywords(rule.contains_keywords),
    matched_type: matchedType,
    matched_keyword: matchedKeyword
  };
}

function matchAutoReplyRule(rules = [], messageText = '', senderRole = 'customer', { allowDefault = true } = {}) {
  const cleanText = normalizeKeywordText(messageText);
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
      if (cleanText === kw) {
        return normalizeMatchedRule(rule, 'exact', kw);
      }
    }
  }

  for (const rule of keywordRules) {
    const containsList = parseRuleKeywords(rule.contains_keywords);
    for (const kw of containsList) {
      if (cleanText.includes(kw)) {
        return normalizeMatchedRule(rule, 'contains', kw);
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

function buildRulesReferenceContext(rules = [], senderRole = 'customer', cfg = {}, senderName = 'Kak', senderPhone = '') {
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
        : [r.exact_keywords, r.contains_keywords].filter(Boolean).join(', ') || `Aturan #${idx + 1}`;
      const rendered = applyReplyVariables(
        String(r.reply || '').trim(),
        { nama: senderName, nomor: senderPhone },
        cfg
      );
      return `[${label}]:\n${rendered}`;
    })
    .join('\n\n');
}

const lastDiscussedProducts = new Map(); // conversationKey -> { names: string[], updatedAt: number }

function rememberDiscussedProducts(conversationKey, names = []) {
  const cleanNames = [...new Set(names.map((n) => String(n || '').trim()).filter(Boolean))];
  if (!conversationKey || cleanNames.length === 0) return;
  lastDiscussedProducts.set(conversationKey, {
    names: cleanNames.slice(0, 5),
    updatedAt: Date.now()
  });
}

function getRecentDiscussedProducts(conversationKey, maxAgeMs = 30 * 60 * 1000) {
  const entry = lastDiscussedProducts.get(conversationKey);
  if (!entry) return [];
  if (Date.now() - entry.updatedAt > maxAgeMs) {
    lastDiscussedProducts.delete(conversationKey);
    return [];
  }
  return entry.names;
}

async function detectProductMentionsInText(cfg, text = '') {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return [];
  const cleanCompact = clean.replace(/[^a-z0-9]/g, '');
  const products = await getCatalogProducts(cfg);
  const found = [];

  for (const p of products) {
    const pName = String(p.name || '').trim();
    const pLower = pName.toLowerCase();
    const pCompact = pLower.replace(/[^a-z0-9]/g, '');
    if (!pLower) continue;

    // Cocokkan kode/nama persis dengan batas kata atau tanpa spasi (mis. "ad05" / "ad 05")
    const escaped = pLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');

    // Cocokkan juga jika nama produk mengandung kode khusus seperti AD05, CG04, dll.
    const codeTokens = pLower
      .split(/\s+/)
      .filter((tok) => /^[a-z]{1,5}\d{1,5}$/i.test(tok) && tok.length >= 3);
    const codeMatched = codeTokens.some((code) => cleanCompact.includes(code));

    if (
      wordRegex.test(clean) ||
      (pCompact.length >= 3 && cleanCompact.includes(pCompact)) ||
      codeMatched
    ) {
      found.push(pName);
    }
  }
  return found;
}

// ============================================================================
// HANDLER KHUSUS PERINTAH INTERNAL ADMIN VIA WHATSAPP
// ============================================================================
function isConfigFlagEnabled(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  const str = String(val).trim().toLowerCase();
  return str === '1' || str === 'true' || str === 'yes' || str === 'on';
}

function extractTargetCustomerJid(argStr, remoteJid, quotedMsg) {
  const fromArg = normalizePhone(argStr);
  if (fromArg) {
    return { phone: fromArg, jid: `${fromArg}@s.whatsapp.net` };
  }

  const quotedText = String(
    quotedMsg?.conversation ||
      quotedMsg?.extendedTextMessage?.text ||
      quotedMsg?.imageMessage?.caption ||
      quotedMsg?.documentMessage?.caption ||
      ''
  );
  if (quotedText) {
    const waLinkMatch = quotedText.match(/wa\.me\/(\d{8,15})/i);
    if (waLinkMatch && waLinkMatch[1]) {
      const phone = normalizePhone(waLinkMatch[1]);
      if (phone) return { phone, jid: `${phone}@s.whatsapp.net` };
    }
    const phoneMatch = quotedText.match(/(?:\+?62|0)8\d{7,12}/);
    if (phoneMatch && phoneMatch[0]) {
      const phone = normalizePhone(phoneMatch[0]);
      if (phone) return { phone, jid: `${phone}@s.whatsapp.net` };
    }
  }

  if (remoteJid && !String(remoteJid).endsWith('@g.us')) {
    const fromRemote = normalizePhone(remoteJid);
    if (fromRemote) {
      return { phone: fromRemote, jid: `${fromRemote}@s.whatsapp.net` };
    }
  }

  return { phone: '', jid: '' };
}

function persistBotConfigPatch(botId, patch) {
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'enabled') && typeof dbStore.updateAccount === 'function') { try { dbStore.updateAccount(botId, { enabled: patch.enabled ? 1 : 0 }); } catch (_) {} }
  if (typeof dbStore.updateBotConfig === 'function') {
    return dbStore.updateBotConfig(botId, patch);
  }
  if (typeof dbStore.saveAccountConfig === 'function') {
    const current = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(botId) : {};
    return dbStore.saveAccountConfig(botId, { ...current, ...patch });
  }
  throw new Error('Fungsi updateBotConfig tidak tersedia pada modul database.');
}

function getActivePausedQueue(botId) {
  if (typeof dbStore.getAdminQueue !== 'function') return [];
  const nowMs = Date.now();
  return dbStore.getAdminQueue(botId).filter((item) => Number(item.paused_until || 0) > nowMs);
}

function formatPausedDurationInfo(pausedUntilMs) {
  const remainMs = Number(pausedUntilMs || 0) - Date.now();
  if (remainMs <= 0) return 'Segera berakhir';
  if (remainMs > 30 * 24 * 3600 * 1000) {
    return 'Dijeda sampai Admin membalas langsung / di-resume manual';
  }
  const totalMins = Math.max(1, Math.ceil(remainMs / 60000));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const durParts = [];
  if (hrs > 0) durParts.push(`${hrs} jam`);
  if (mins > 0) durParts.push(`${mins} menit`);
  let endWita = '';
  try {
    endWita = new Date(Number(pausedUntilMs)).toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Makassar',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (_) {}
  return `Sisa *${durParts.join(' ')}*${endWita ? ` (aktif otomatis pukul ${endWita} WITA)` : ''}`;
}

function formatPausedListReport(botId, displayPrefix = '/bot') {
  const pausedList = getActivePausedQueue(botId);
  if (pausedList.length === 0) {
    return [
      '✅ *Tidak ada chat pelanggan yang sedang dijeda saat ini.*',
      '',
      '💡 *Cara menjeda bot pada nomor pelanggan:*',
      `• Ketik ${displayPrefix} pause 0812xxxx (jeda default 60 menit)`,
      `• Ketik ${displayPrefix} pause 0812xxxx 30 (jeda sesuai menit yang diinginkan)`
    ].join('\n');
  }

  const lines = pausedList.slice(0, 30).map((item, idx) => {
    const rawJid = typeof item === 'string' ? item : item.jid || item.phone || '';
    const phone = normalizePhone(rawJid) || rawJid;
    const label = lookupContactLabel(botId, phone) || phone;
    const durInfo = formatPausedDurationInfo(item.paused_until);
    return `${idx + 1}. *${label}*\n   ⏳ ${durInfo}`;
  });

  const samplePhone = normalizePhone(pausedList[0]?.jid || pausedList[0]?.phone || '') || '0812xxxx';

  return [
    `⏸️ *Daftar Nomor yang Dijeda (${pausedList.length}):*`,
    lines.join('\n'),
    '',
    '▶️ *Cara Mengaktifkan Kembali Bot:*',
    `1. Ketik *${displayPrefix} resume ${samplePhone}* (ganti dengan nomor tujuan)`,
    '2. Atau *balas langsung chat pelanggan* tersebut dari WhatsApp (jeda otomatis dibuka setelah Admin membalas)',
    '3. Atau ketik *menu* → *4* → *H* lalu pilih huruf nomor pelanggan'
  ].join('\n');
}

function trackSentBotMessage(sentMsg) {
  const msgId = sentMsg?.key?.id;
  if (!msgId) return;
  if (botSentMessageIds instanceof Set) {
    botSentMessageIds.add(msgId);
  } else if (botSentMessageIds instanceof Map) {
    botSentMessageIds.set(msgId, Date.now());
  }
}

function isBotSentMessage(msgId) {
  if (!msgId) return false;
  if (botSentMessageIds instanceof Set) return botSentMessageIds.has(msgId);
  if (botSentMessageIds instanceof Map) return botSentMessageIds.has(msgId);
  return false;
}

async function runSupabaseSyncForAdmin(cleanBotId, cfg = {}, syncSupabaseFn = null, targetTable = 'all') {
  const normalizedTable = String(targetTable || 'all').trim().toLowerCase();

  if (normalizedTable && normalizedTable !== 'all' && normalizedTable !== 'semua') {
    const singleRes = await syncSupabaseTableToLocal(cfg, normalizedTable);
    if (!singleRes.ok) {
      throw new Error(singleRes.error || `Gagal menyinkronkan tabel ${normalizedTable}`);
    }
    return `✅ *Sinkronisasi Tabel "${normalizedTable}" Selesai*\n• Total data tersimpan ke database lokal: *${singleRes.count} baris*`;
  }

  const res = await syncAllSupabaseTablesToLocal(cfg);
  if (!res || !res.ok) {
    if (typeof syncSupabaseFn === 'function') {
      await syncSupabaseFn(cleanBotId);
      return '✅ Sinkronisasi data dari Supabase ke database lokal selesai.';
    }
    throw new Error(res?.error || res?.message || 'Gagal menyinkronkan data dari Supabase.');
  }

  const t = res.tables || {};
  return [
    `✅ *Sinkronisasi Supabase ke Database Lokal Selesai*`,
    `• Produk & Foto: *${t.products ?? 0}* baris`,
    `• Stok Barang: *${t.stok ?? 0}* baris`,
    `• Transaksi: *${t.transaksi ?? 0}* baris`,
    `• Piutang: *${t.piutang ?? 0}* baris`,
    `• Utang: *${t.utang ?? 0}* baris`,
    `• Total Keseluruhan: *${res.totalRows ?? 0}* baris`
  ].join('\n');
}

function parseVcardContacts(raw){const c=unwrapMessageContent(raw)||{};const arr=[];if(c.contactMessage)arr.push(c.contactMessage);if(Array.isArray(c.contactsArrayMessage?.contacts))arr.push(...c.contactsArrayMessage.contacts);const out=[];const seen=new Set();for(const it of arr){const v=String(it?.vcard||'');const fn=v.match(/^FN[^:]*:(.*)$/im);const nm=String(it?.displayName||(fn?fn[1]:'')||'').trim();const ps=[];for(const m of v.matchAll(/waid=(\d{7,16})/gi)){const n=normalizePhoneNumber(m[1]);if(n)ps.push(n);}if(!ps.length)for(const m of v.matchAll(/^TEL[^:]*:(.*)$/gim)){const n=normalizePhoneNumber(m[1]);if(n)ps.push(n);}for(const p of ps)if(!seen.has(p)){seen.add(p);out.push({phone:p,name:nm||'+'+p});}}return out;} function updatePhoneListConfig(id,fld,items,mode){const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const s=new Set(parsePhoneList(cfg[fld]));for(const it of items){const p=normalizePhoneNumber(typeof it==='object'?it.phone:it);if(p)mode==='remove'?s.delete(p):s.add(p);}const a=Array.from(s);persistBotConfigPatch(id,{[fld]:a.join(fld==='excluded_numbers'?String.fromCharCode(10):', ')});return a;} function lookupContactLabel(id,p){const cl=normalizePhoneNumber(p)||String(p||'').trim();if(!cl)return '';try{if(typeof dbStore.listContacts==='function'){const fd=(dbStore.listContacts(id)||[]).find(x=>normalizePhoneNumber(x.phone||x.number||x.jid)===cl);const nm=String(fd?.name||fd?.push_name||'').trim();if(nm&&nm!==cl&&nm!=='+'+cl)return nm+' ('+cl+')';}}catch(_){}return cl;} function formatPhoneListReport(id,mode='all'){const NL=String.fromCharCode(10);const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const ad=parsePhoneList(cfg.admin_numbers);const ex=parsePhoneList(cfg.excluded_numbers);const out=[];if(mode==='all'||mode==='admin'){out.push('👮 *Daftar Nomor Admin ('+ad.length+'):*');out.push(ad.length?ad.map((p,i)=>(i+1)+'. '+lookupContactLabel(id,p)).join(NL):'(kosong)');}if(mode==='all')out.push('');if(mode==='all'||mode==='excluded'){out.push('🚫 *Daftar Nomor Dikecualikan ('+ex.length+'):*');out.push(ex.length?ex.map((p,i)=>(i+1)+'. '+lookupContactLabel(id,p)).join(NL):'(kosong)');}return out.join(NL);} function removeNumbersFromListConfig(id,fld,raw){const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const s=new Set(parsePhoneList(cfg[fld]));const rem=[];for(const r of raw){const p=normalizePhoneNumber(r);if(p&&s.delete(p))rem.push(lookupContactLabel(id,p));}const up=Array.from(s);persistBotConfigPatch(id,{[fld]:up.join(fld==='excluded_numbers'?String.fromCharCode(10):', ')});return{removed:rem,remaining:up.length};} const recentContextContacts = new Map(); function rememberContextPhones(id,jid,items=[]){if(!id||!jid||!Array.isArray(items)||!items.length)return;const seen=new Set();const clean=[];for(const it of items){const p=normalizePhoneNumber(typeof it==='object'?it.phone:it);if(!p||seen.has(p))continue;seen.add(p);const nm=typeof it==='object'&&it.name?String(it.name).trim():'';clean.push({phone:p,name:nm||lookupContactLabel(id,p)});}if(clean.length)recentContextContacts.set(id+':'+jid,{items:clean,at:Date.now()});} function extractPhonesFromText(id,txt){const out=[];const seen=new Set();for(const m of String(txt||'').matchAll(/(?:\+?62|0)8\d{7,13}/g)){const p=normalizePhoneNumber(m[0]);if(p&&!seen.has(p)){seen.add(p);out.push({phone:p,name:lookupContactLabel(id,p)});}}return out;} function resolveContextTargets(id,jid,txt,qMsg,skip=[]){const skipSet=new Set(skip.filter(Boolean));const explicit=extractPhonesFromText(id,txt);if(explicit.length)return explicit;let cands=[];if(qMsg){const vc=parseVcardContacts(qMsg);if(vc.length)cands=vc;else{const qt=extractMessageTextAndMedia(qMsg).text;cands=extractPhonesFromText(id,qt).filter(x=>!skipSet.has(x.phone));}}if(!cands.length){const mem=recentContextContacts.get(id+':'+jid);if(mem&&Date.now()-mem.at<1200000)cands=mem.items.filter(x=>!skipSet.has(x.phone));}if(!cands.length&&typeof dbStore.getRecentConversationHistory==='function'){const hist=dbStore.getRecentConversationHistory(id,jid,6)||[];for(let i=hist.length-1;i>=0;i--){const found=extractPhonesFromText(id,hist[i]?.content||'').filter(x=>!skipSet.has(x.phone));if(found.length){cands=found;break;}}}const idxM=String(txt||'').match(/\b(?:nomor|no\.?)\s*(\d{1,2})\b/i);if(idxM&&cands.length){const ix=parseInt(idxM[1],10)-1;if(cands[ix])return[cands[ix]];}return cands;} const forwardConfirmMap = new Map(); const lastForwardBatch = new Map(); function extractQuotedSummary(rawMsg){const ex=extractMessageTextAndMedia(rawMsg);if(!ex.quotedMsg)return{quotedMsg:null,stanzaId:ex.quotedStanzaId||'',participant:'',text:'',mediaType:'',fileName:'',mimeType:''};const q=unwrapMessageContent(ex.quotedMsg)||{};const vcs=typeof parseVcardContacts==='function'?parseVcardContacts(ex.quotedMsg):[];let qt=String(q.conversation||q.extendedTextMessage?.text||q.imageMessage?.caption||q.videoMessage?.caption||q.documentMessage?.caption||'').trim();if(!qt&&vcs.length)qt='Kontak: '+vcs.map(v=>v.name+' ('+v.phone+')').join(', ');let mt='';if(q.imageMessage)mt='image';else if(q.documentMessage)mt='document';else if(q.videoMessage)mt='video';else if(q.audioMessage)mt='audio';const fn=String(q.documentMessage?.fileName||'').trim();const mm=String(q.imageMessage?.mimetype||q.documentMessage?.mimetype||q.videoMessage?.mimetype||'').trim();return{quotedMsg:ex.quotedMsg,stanzaId:ex.quotedStanzaId||'',participant:ex.quotedParticipant||'',text:qt,mediaType:mt,fileName:fn,mimeType:mm};} function extractDraftFromHistory(botId,jid){if(typeof dbStore.getRecentConversationHistory!=='function')return '';const hist=dbStore.getRecentConversationHistory(botId,jid,6)||[];for(let i=hist.length-1;i>=0;i--){if(hist[i]?.role!=='assistant')continue;const txt=String(hist[i]?.content||'').trim();if(!txt||/^(?:✅|⚠️|🗑️|📇|⏰|📨|\*Daftar|\*Pilih)/i.test(txt))continue;const qm=txt.match(/\x22([^\x22]{10,})\x22/);if(qm)return qm[1].trim();return txt;}return '';} function resolveContextForwardTarget(botId,jid,part,skip=[]){const cands=resolveContextTargets(botId,jid,'',null,skip);if(!cands.length)return null;const pl=String(part||'').toLowerCase().trim();const isRef=/^(?:admin\s+baru|dia|itu|tersebut|tadi|nomor\s+(?:itu|tadi|tersebut)|kontak\s+(?:itu|tadi|tersebut))$/i.test(pl);if(isRef&&cands.length===1)return{jid:cands[0].phone+'@s.whatsapp.net',label:cands[0].name};const matched=cands.filter(x=>x.name.toLowerCase().includes(pl)||pl.includes(x.name.toLowerCase().split('(')[0].trim()));if(matched.length===1)return{jid:matched[0].phone+'@s.whatsapp.net',label:matched[0].name};if(cands.length===1&&typeof dbStore.getRecentConversationHistory==='function'){const recent=(dbStore.getRecentConversationHistory(botId,jid,4)||[]).map(m=>String(m?.content||'').toLowerCase()).join(' ');if(pl.length>=3&&recent.includes(pl))return{jid:cands[0].phone+'@s.whatsapp.net',label:cands[0].name};}return null;} async function resolveForwardTargets(botId,rawStr,ctxJid='',skipPhones=[]){const parts=String(rawStr||'').split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);const targets=[];const notFound=[];for(const part of parts){if(/^(?:grup|group)\b/i.test(part)||part.endsWith('@g.us')){const q=part.replace(/^(?:grup|group)\s*/i,'').trim();const grps=(await listJoinedGroups(botId))||[];if(!q)return{needsPick:true,pickType:'group',items:grps.map(g=>({jid:g.jid,label:'Grup: '+g.subject}))};const ql=q.toLowerCase();const m=grps.filter(g=>g.jid===q||String(g.subject||'').toLowerCase().includes(ql));if(m.length===1)targets.push({jid:m[0].jid,label:'Grup: '+m[0].subject});else if(m.length>1)return{needsPick:true,pickType:'group',items:m.map(g=>({jid:g.jid,label:'Grup: '+g.subject}))};else{const ctxTg=ctxJid?resolveContextForwardTarget(botId,ctxJid,part,skipPhones):null;if(ctxTg)targets.push(ctxTg);else notFound.push(part);}}else{const ph=normalizePhoneNumber(part);if(ph&&ph.length>=8){targets.push({jid:ph+'@s.whatsapp.net',label:lookupContactLabel(botId,ph)});}else{const cts=typeof dbStore.listContacts==='function'?dbStore.listContacts(botId)||[]:[];const ql=part.toLowerCase();const m=cts.filter(x=>String(x.name||x.push_name||'').toLowerCase().includes(ql)).map(x=>({jid:(normalizePhoneNumber(x.phone||x.number||x.jid))+'@s.whatsapp.net',label:(x.name||x.push_name)+' ('+normalizePhoneNumber(x.phone||x.number||x.jid)+')'})).filter(x=>!x.jid.startsWith('@')&&x.jid.length>16);if(m.length===1)targets.push(m[0]);else if(m.length>1)return{needsPick:true,pickType:'contact',items:m.slice(0,20)};else{const ctxTg=ctxJid?resolveContextForwardTarget(botId,ctxJid,part,skipPhones):null;if(ctxTg)targets.push(ctxTg);else notFound.push(part);}}}}return{targets,notFound};} async function executeForwardToTargets({sock,botId,cfg,remoteJid,targets,quotedInfo,customText}){const sentLabels=[];const sentIds=[];const failed=[];let mediaBuf=null,fwdImgUrl='';if(quotedInfo?.quotedMsg&&(quotedInfo.mediaType==='image'||quotedInfo.mediaType==='document')){try{mediaBuf=await downloadMediaMessage({key:{remoteJid,id:quotedInfo.stanzaId||'quoted'},message:quotedInfo.quotedMsg},'buffer',{},{reuploadRequest:sock.updateMediaMessage});}catch(_){}}if(mediaBuf&&quotedInfo?.mediaType==='image')fwdImgUrl=saveImageBufferToLocal(mediaBuf,quotedInfo.mimeType||'image/jpeg','fwd');const cap=customText&&quotedInfo?.text?customText+'\n\n'+quotedInfo.text:(customText||quotedInfo?.text||'');for(const t of targets){try{let sm=null;if(mediaBuf){sm=await sendBotMedia(botId,t.jid,{buffer:mediaBuf,mediaType:quotedInfo.mediaType,mimeType:quotedInfo.mimeType,fileName:quotedInfo.fileName,caption:cap},{cfg,skipFooter:true,targetLabel:t.label});}else{if(!cap)throw new Error('Isi pesan kosong');sm=await sendBotText(botId,t.jid,cap,{cfg,skipFooter:true,targetLabel:t.label});}sentLabels.push(t.label);if(sm?.key?.id)sentIds.push(sm.key.id);saveChatLogSafe({bot_id:botId,sender_jid:t.jid,sender_number:normalizePhoneNumber(t.jid)||t.jid,sender_name:t.label,message:'[Pesan Diteruskan Admin]',reply:formatMessageWithImages(cap||'[Foto Diteruskan]',fwdImgUrl?[fwdImgUrl]:[]),reply_source:'admin_forward',message_id:null,reply_message_id:sm?.key?.id||null,incoming_at:new Date().toISOString()});}catch(e){failed.push(t.label+' ('+e.message+')');}}if(sentIds.length)lastForwardBatch.set(botId,sentIds);return{sentLabels,sentIds,failed};} async function executeRevokeBotMessages(botId,opts={}){const ids=[];if(opts.targetId){const mapped=forwardConfirmMap.get(opts.targetId);if(Array.isArray(mapped)&&mapped.length)ids.push(...mapped);else ids.push(opts.targetId);}else if(opts.allBatch&&lastForwardBatch.get(botId)?.length){ids.push(...lastForwardBatch.get(botId));}else{ids.push('');}const okList=[];const errList=[];for(const id of ids){const r=await revokeBotMessageById(botId,id);if(r.ok)okList.push(r.targetLabel||r.deletedId);else errList.push(r.error);}return{okList,errList};} const alarmSvc = require('../services/alarmService'); const adminMenuSessions = new Map(); const _origMenuSet = adminMenuSessions.set.bind(adminMenuSessions); const _origMenuGet = adminMenuSessions.get.bind(adminMenuSessions); adminMenuSessions.set = (k, v) => _origMenuSet(k, v && typeof v === 'object' ? { ...v, at: Date.now() } : v); adminMenuSessions.get = (k) => { const v = _origMenuGet(k); if (!v) return undefined; if (v.at && Date.now() - v.at > 180000) { adminMenuSessions.delete(k); return undefined; } return v; };

function indexToLetters(i) {
  if (i < 26) return String.fromCharCode(65 + i);
  return String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
}

function lettersToIndex(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s.length === 1 && s >= 'A' && s <= 'Z') return s.charCodeAt(0) - 65;
  if (s.length === 2 && s >= 'AA' && s <= 'ZZ') return (s.charCodeAt(0) - 64) * 26 + (s.charCodeAt(1) - 65);
  return -1;
}

function getMenuBotAccounts(cleanBotId, cfg = {}) {
  const rawList = typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() || [] : [];
  const mapped = rawList
    .filter((a) => a && a.id)
    .map((a) => ({
      id: String(a.id).trim(),
      label: String(a.name || a.account_name || a.id).trim()
    }));
  if (!mapped.some((a) => a.id === cleanBotId)) {
    mapped.unshift({
      id: cleanBotId,
      label: String(cfg?.account_name || cfg?.store_name || cleanBotId).trim()
    });
  }
  return mapped;
}

function buildMenu9ScopeSelectionText(accounts = []) {
  const NL = String.fromCharCode(10);
  return [
    '*5. Kelola Nomor Admin & Dikecualikan*',
    'Pilih akun bot target (balas *huruf*):',
    '',
    'A. *Semua Akun Bot* (' + accounts.length + ' akun)',
    ...accounts.map((acc, i) => indexToLetters(i + 1) + '. *' + acc.label + '* (' + acc.id + ')'),
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

function buildMenu9ActionSelectionText(scopeLabel) {
  const NL = String.fromCharCode(10);
  return [
    '*5. Kelola Nomor Admin & Dikecualikan*',
    'Target: *' + scopeLabel + '*',
    'Balas *huruf* pilihan:',
    '',
    'A. Lihat Daftar Nomor Admin',
    'B. Lihat Daftar Nomor Dikecualikan',
    'C. Tambah Nomor Admin',
    'D. Tambah Nomor Dikecualikan',
    'E. Hapus Nomor dari Daftar Admin',
    'F. Hapus Nomor dari Daftar Dikecualikan',
    'G. Ganti Target Akun',
    'H. Atur / Hapus Password Mode Admin',
    '   _ℹ️ Mengunci login /admin dari nomor luar dengan sandi (ketik - untuk menghapus)._',
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

function formatScopedPhoneListReport(targetAccounts = [], mode = 'all') {
  const NL = String.fromCharCode(10);
  if (targetAccounts.length <= 1) {
    const acc = targetAccounts[0];
    const header = acc ? '🤖 *Akun: ' + acc.label + ' (' + acc.id + ')*' + NL : '';
    return header + formatPhoneListReport(acc ? acc.id : 'bot_utama', mode);
  }
  return targetAccounts
    .map((acc) => '🤖 *Akun: ' + acc.label + ' (' + acc.id + ')*' + NL + formatPhoneListReport(acc.id, mode))
    .join(NL + NL + '──────────────' + NL + NL);
}

function applyPhoneListToAccounts(targetAccounts = [], fld, items = [], mode = 'add') {
  const NL = String.fromCharCode(10);
  const results = [];
  for (const acc of targetAccounts) {
    const updated = updatePhoneListConfig(acc.id, fld, items, mode);
    results.push('• *' + acc.label + '* (' + acc.id + '): total *' + updated.length + ' nomor*');
  }
  return results.join(NL);
}

function removePhoneFromAccounts(targetAccounts = [], fld, rawNumbers = []) {
  const NL = String.fromCharCode(10);
  const results = [];
  let totalRemoved = 0;
  for (const acc of targetAccounts) {
    const res = removeNumbersFromListConfig(acc.id, fld, rawNumbers);
    totalRemoved += res.removed.length;
    results.push(
      '• *' + acc.label + '* (' + acc.id + '): ' +
      (res.removed.length ? 'dihapus (' + res.removed.join(', ') + ')' : 'tidak terdaftar') +
      ' — sisa *' + res.remaining + ' nomor*'
    );
  }
  return { totalRemoved, summaryText: results.join(NL) };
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

function formatStoreProfileReport(cleanBotId, fallbackCfg = {}) {
  const NL = String.fromCharCode(10);
  const c = (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || fallbackCfg || {};
  const bankLine = (c.store_bank_name || c.store_account_number)
    ? `${c.store_bank_name || '-'} ${c.store_account_number || '-'} a.n. ${c.store_account_holder || '-'}`
    : '(belum diatur)';
  const jamBuka = c.off_hours_end || '08:00';
  const jamTutup = c.off_hours_start || '18:00';
  const footerInfo = isConfigFlagEnabled(c.bot_footer_enabled, false)
    ? `AKTIF (${c.bot_footer_text || 'Default'})`
    : 'Nonaktif';

  return [
    `🏪 *Profil & Data Toko (${c.account_name || cleanBotId})*`,
    `• Nama Toko: *${c.store_name || '-'}*`,
    `• Nama Admin: *${c.store_admin_name || '-'}*`,
    `• No. WA Resmi: ${c.store_wa_number || '-'}`,
    `• Website / Katalog: ${c.store_website || '-'}`,
    `• Alamat Toko: ${c.store_address || '-'}`,
    `• Google Maps: ${c.store_maps_url || '-'}`,
    `• Rekening Utama: *${bankLine}*`,
    `• Rekening Tambahan: ${c.store_extra_accounts || '-'}`,
    `• Jam Operasional: *${jamBuka} – ${jamTutup} WITA*`,
    `• Balasan Luar Jam Kerja: ${c.off_hours_reply || '(belum diatur)'}`,
    `• Peran Bot: *${c.bot_role_name || 'Customer Service'}*`,
    `• Footer Otomatis: ${footerInfo}`
  ].join(NL);
}

function formatAutoReplyRulesReport(cleanBotId) {
  const NL = String.fromCharCode(10);
  const rules = listBotRulesSafe(cleanBotId);
  if (!rules.length) {
    return [
      '⚡ *Daftar Aturan Auto-Reply (0 aturan)*',
      'Belum ada aturan auto-reply tersimpan pada akun ini.',
      '',
      'Balas *B* untuk menambah aturan baru, atau *F* untuk menyalin dari Bot Utama.'
    ].join(NL);
  }

  const lines = rules.map((r, i) => {
    const active = r.is_active === undefined ? true : Number(r.is_active) !== 0 && r.is_active !== false;
    const statusIcon = active ? '✅' : '⏸️';
    const triggers = [];
    if (Number(r.is_default) === 1 || r.is_default === true) triggers.push('⭐ Default');
    if (r.exact_keywords) triggers.push(`🎯 Exact: "${r.exact_keywords}"`);
    if (r.contains_keywords) triggers.push(`🔍 Contains: "${r.contains_keywords}"`);
    const roleTag = r.target_role === 'admin' ? ' [Admin]' : r.target_role === 'customer' ? ' [Pelanggan]' : '';
    const fwdTag = Number(r.pause_bot) === 1 || r.pause_bot === true ? ' [🙋 Ke Admin]' : '';
    const preview = String(r.reply || '').replace(/\s+/g, ' ').trim().slice(0, 75);
    return `${indexToLetters(i)}. ${statusIcon} *${triggers.join(' | ') || 'Tanpa Kata Kunci'}*${roleTag}${fwdTag}${NL}   ↳ "${preview}${String(r.reply || '').length > 75 ? '...' : ''}"`;
  });

  return [
    `⚡ *Daftar Aturan Auto-Reply (${rules.length} aturan):*`,
    ...lines
  ].join(NL);
}

function buildMenu8StoreText() {
  const NL = String.fromCharCode(10);
  return [
    '*8. Pengaturan Data Toko & Jam Operasional*',
    'Balas *huruf* pilihan:',
    '',
    'A. Lihat Profil & Data Toko Saat Ini',
    'B. Ubah Nama Toko',
    'C. Ubah Nama Admin / Pemilik',
    'D. Ubah Nomor WhatsApp Resmi Toko',
    'E. Ubah Website / Katalog Online',
    'F. Ubah Alamat & Link Google Maps',
    'G. Ubah Rekening Pembayaran Utama',
    'H. Ubah Rekening Tambahan / E-Wallet',
    'I. Atur Jam Buka/Tutup & Pesan Luar Jam Kerja',
    'J. Atur Nama Peran Bot & Footer Balasan',
    '0. Kembali ke Menu Utama'
  ].join(NL);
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

function buildAdminShortcutsSection() {
  const NL = String.fromCharCode(10);
  return [
    '\u26A1 *Cara Pintas Perintah Cepat (Shortcuts):*',
    '',
    '*A. Mode Admin (Dari Nomor Mana Pun):*',
    '\u2022 */admin* atau *!admin* \u2014 Masuk mode Admin 24 jam (tambah *all* untuk semua akun)',
    '\u2022 */admin logout* atau *keluar mode admin* \u2014 Keluar dari mode Admin sementara',
    '\u2022 */admin <password>* \u2014 Masuk mode Admin 24 jam jika password aktif (tambah *all* untuk semua akun)',
    '\u2022 */admin setpassword sandi123* | */admin setpasswordall sandi123* \u2014 Pasang / ubah password Admin',
    '\u2022 */admin cekpassword* | */admin hapuspassword* \u2014 Cek status / hapus password Admin',
    '',
    '🔐 *Penjelasan Password Mode Admin:*',
    '\u2022 *Fungsi:* Mengunci akses masuk *Mode Admin* dari nomor luar yang belum terdaftar di daftar Nomor Admin (nomor admin utama tetap otomatis aktif tanpa password).',
    '\u2022 *Cara Masuk:* Ketik */admin <password>* (1 langkah), atau ketik */admin* lalu balas dengan password saat diminta bot (sesi aktif 24 jam, keluar: */admin logout*).',
    '\u2022 *Atur / Ubah:* Ketik */admin setpassword <sandi>* (akun ini), */admin setpasswordall <sandi>* (semua akun), atau pilih *Menu 5 \u2192 H*.',
    '\u2022 *Cek / Hapus:* Ketik */admin cekpassword* (lihat status/sandi) atau */admin hapuspassword* (nonaktifkan password).',
    '\u2022 */bot simpanadmin 0812xxxx* \u2014 Simpan nomor Admin secara permanen',
    '',
    '*B. Hidupkan / Matikan Bot & AI:*',
    '\u2022 */bot on* | */bot off* \u2014 Hidupkan / matikan bot akun ini (tambah *all* untuk semua akun)',
    '\u2022 */bot ai on* | */bot ai off* \u2014 Hidupkan / matikan balasan AI akun ini',
    '\u2022 */admin onlyme* \u2014 Matikan auto-reply semua nomor kecuali nomor ini (tambah *all* u/ semua akun)',
    '\u2022 */admin semua* \u2014 Buka kembali auto-reply normal untuk semua nomor',
    '\u2022 */bot status* \u2014 Cek status aktif bot, AI & jumlah chat dijeda',
    '',
    '*C. Cara Pintas Lainnya:*',
    '\u2022 */bot pause 0812xxxx* | */bot resume 0812xxxx* \u2014 Jeda / lanjutkan bot pada chat pelanggan',
    '\u2022 */bot paused* \u2014 Lihat daftar chat pelanggan yang sedang dijeda',
    '\u2022 */bot sync* \u2014 Sinkronisasi data & foto produk dari Supabase ke lokal',
    '\u2022 */bot listadmin* | */bot listkecualikan* \u2014 Lihat daftar nomor Admin / Dikecualikan',
    '\u2022 */setgruptf* | */rekapgruptf* | */cocokkantf* \u2014 Grup bukti TF & cocokkan mutasi PDF',
    '\u2022 */autofwd on* | */autofwd off* | */autofwd list* \u2014 Auto-forward pesan grup',
    '\u2022 Reply pesan \u2192 ketik *teruskan ke [no/grup]* | *tarik* \u2014 Teruskan atau hapus pesan bot',
    '\u2022 *alarm [hari] jam 08:00 [pesan]* | *daftar alarm* \u2014 Pengingat & jadwal kirim chat',
    '\u2022 */bot toko* | */bot setnama* | */bot setalamat* | */bot setrekening* \u2014 Cek & ubah data toko',
    '\u2022 */bot rules* | */bot addrule kata => balasan* \u2014 Cek & tambah auto-reply'
  ].join(NL);
}

function buildAdminTaskMenuText(cfg = {}, cleanBotId = 'bot_utama') {
  const NL = String.fromCharCode(10);
  const storeName = String(cfg?.store_name || cfg?.account_name || cleanBotId).trim();
  const botRole = String(cfg?.bot_role_name || 'Asisten Admin').trim();
  return [
    '*Menu Utama ' + botRole + ' \u2014 ' + storeName + '*',
    'Balas dengan *angka (1\u20139)* untuk membuka sub-menu:',
    '',
    '1. *Keuangan, Kasir & Utang/Piutang*',
    '2. *Produk, Harga & Kalkulasi Pesanan*',
    '3. *Stok Inventaris & Sinkronisasi Data*',
    '4. *Kontrol Bot & Jeda Pelanggan*',
    '5. *Kelola Nomor Admin & Dikecualikan*',
    '6. *Grup: Bukti Transfer & Auto-Forward*',
    '7. *Teruskan Pesan, Tarik Chat & Alarm*',
    '8. *Pengaturan Data Toko & Jam Operasional*',
    '9. *Kelola Aturan Auto-Reply & Knowledge Base*',
    '',
    '\uD83D\uDCA1 _Balas *angka (1\u20139)* lalu *huruf (A, B, C...)* pada sub-menu. Ketik *0* untuk kembali ke Menu Utama._',
    '',
    '──────────────',
    buildAdminShortcutsSection()
  ].join(NL);
}

async function handleAdminNumericFlow({ sock, cleanBotId, cfg, remoteJid, rawText, syncSupabaseFn }) {
  const NL = String.fromCharCode(10);
  const key = cleanBotId + ':' + remoteJid;
  const clean = String(rawText || '').trim();
  const numMatch = clean.match(/^(?:no\.?\s*|nomor\s*|pilih\s*|#)?(\d+)\.?$/i);
  const letMatch = clean.match(/^(?:opsi\s*|pilih\s*)?([a-z]{1,2})\.?$/i);
  const session = adminMenuSessions.get(key) || { step: 'main', items: [] };

  if (session.step && session.step.startsWith('cashier_')) {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    const cStep = await cashierSvc.handleCashierMenuStep({ botId: cleanBotId, remoteJid, text: clean, cfg, session });
    if (cStep) {
      adminMenuSessions.set(key, cStep.nextSession || { step: 'main', items: [] });
      return { type: 'reply', text: cStep.replyText };
    }
  }

  if (session.step === 'sub_store_edit_val') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: buildMenu8StoreText() };
    }
    const fieldKey = session.items?.field || '';
    const fieldLabel = session.items?.label || 'Data Toko';
    const patch = {};

    if (fieldKey === 'store_wa_number') {
      const norm = normalizePhoneNumber(clean);
      patch.store_wa_number = norm || clean;
    } else if (fieldKey === 'address_and_maps') {
      const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const urlLine = lines.find((l) => /^https?:\/\//i.test(l));
      const addrLines = lines.filter((l) => !/^https?:\/\//i.test(l));
      if (urlLine && addrLines.length === 0) {
        patch.store_maps_url = urlLine;
      } else {
        if (addrLines.length > 0) patch.store_address = addrLines.join(', ');
        if (urlLine) patch.store_maps_url = urlLine;
      }
    } else if (fieldKey === 'main_bank') {
      const parts = clean.includes('|')
        ? clean.split('|').map((s) => s.trim())
        : clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return {
          type: 'reply',
          text: '⚠️ Format rekening belum lengkap. Gunakan pemisah *|* seperti contoh:\n*BCA | 1234567890 | Muflih Print*\nAtau ketik *0* untuk batal.'
        };
      }
      patch.store_bank_name = parts[0] || '';
      patch.store_account_number = parts[1] || '';
      patch.store_account_holder = parts[2] || '';
    } else if (fieldKey === 'store_extra_accounts') {
      patch.store_extra_accounts = clean === '-' ? '' : clean;
    } else if (fieldKey === 'off_hours_config') {
      if (/^(?:off|nonaktif|hapus|-)$/i.test(clean)) {
        patch.off_hours_start = '';
        patch.off_hours_end = '';
        patch.off_hours_reply = '';
      } else {
        const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const timeMatch = lines[0].match(/(\d{1,2}[:.]\d{2})\s*[-–s/d]+\s*(\d{1,2}[:.]\d{2})/i);
        if (timeMatch) {
          patch.off_hours_end = timeMatch[1].replace('.', ':').padStart(5, '0');
          patch.off_hours_start = timeMatch[2].replace('.', ':').padStart(5, '0');
          if (lines.length > 1) {
            patch.off_hours_reply = lines.slice(1).join('\n');
          }
        } else {
          patch.off_hours_reply = clean;
        }
      }
    } else if (fieldKey === 'role_and_footer') {
      const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (lines[0] && lines[0] !== '-') {
        patch.bot_role_name = lines[0];
      }
      if (lines.length > 1) {
        if (/^(?:off|nonaktif|hapus|-)$/i.test(lines[1])) {
          patch.bot_footer_enabled = 0;
          patch.bot_footer_text = '';
        } else {
          patch.bot_footer_enabled = 1;
          patch.bot_footer_text = lines.slice(1).join('\n');
        }
      }
    } else if (fieldKey) {
      patch[fieldKey] = clean === '-' ? '' : clean;
    }

    persistBotConfigPatch(cleanBotId, patch);
    adminMenuSessions.set(key, { step: 'sub_store', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ *${fieldLabel}* berhasil diperbarui.`,
        '',
        formatStoreProfileReport(cleanBotId, cfg),
        '',
        'Balas *A–J* untuk ubah data toko lainnya, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_add_kw') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const isDefault = /^(?:default|fallback|\*)$/i.test(clean);
    const isExact = /^exact\s*:/i.test(clean);
    const rawKw = clean.replace(/^exact\s*:/i, '').trim();
    const draft = {
      is_default: isDefault ? 1 : 0,
      exact_keywords: !isDefault && isExact ? rawKw : '',
      contains_keywords: !isDefault && !isExact ? rawKw : ''
    };
    adminMenuSessions.set(key, { step: 'sub_rules_add_reply', items: draft });
    return {
      type: 'reply',
      text: [
        '✍️ *Langkah 2/3 — Isi Teks Balasan*',
        `Pemicu: *${isDefault ? 'Default / Fallback' : (isExact ? 'Exact: ' + rawKw : 'Contains: ' + rawKw)}*`,
        '',
        'Ketik *pesan balasan otomatis* yang akan dikirim bot (mendukung variabel *{nama}*, *{toko}*, *{alamat}*, *{maps}*, *{wa}*, *{rekening}*, *{salam}*).',
        'Ketik *0* untuk batal.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_add_reply') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const draft = { ...(session.items || {}), reply: clean };
    adminMenuSessions.set(key, { step: 'sub_rules_add_opts', items: draft });
    return {
      type: 'reply',
      text: [
        '⚙️ *Langkah 3/3 — Pilih Mode Aturan (Balas Huruf):*',
        '',
        'A. Simpan Langsung (Target: Semua, Mode Normal)',
        'B. Simpan & Teruskan ke Admin setelah membalas',
        'C. Simpan Khusus Pelanggan Saja',
        'D. Simpan Khusus Pelanggan + Teruskan ke Admin',
        '0. Batal'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_val') {
    const st = session.items || {};
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const patch = {};
    if (st.field === 'contains_keywords') patch.contains_keywords = clean === '-' ? '' : clean;
    else if (st.field === 'exact_keywords') patch.exact_keywords = clean === '-' ? '' : clean;
    else if (st.field === 'reply') patch.reply = clean;
    else if (st.field === 'target_role') {
      const v = clean.toLowerCase();
      patch.target_role = v.includes('admin') ? 'admin' : (v.includes('pelanggan') || v.includes('cust')) ? 'customer' : 'all';
    }
    const updated = updateBotRuleSafe(cleanBotId, st.ruleId, patch);
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ Aturan Auto-Reply (#${updated.id}) berhasil diperbarui.`,
        `• Exact: ${updated.exact_keywords || '-'}`,
        `• Contains: ${updated.contains_keywords || '-'}`,
        `• Balasan: ${String(updated.reply || '').slice(0, 120)}`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_kb_val') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const mode = session.items?.mode || 'append';
    const currentKb = String((typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId)?.ai_business_knowledge : cfg?.ai_business_knowledge) || '').trim();
    const nextKb = mode === 'replace'
      ? (clean === '-' ? '' : clean)
      : [currentKb, clean].filter(Boolean).join('\n\n');
    persistBotConfigPatch(cleanBotId, { ai_business_knowledge: nextKb });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        '✅ *Knowledge Base & SOP Toko (AI)* berhasil diperbarui.',
        `• Total panjang teks: *${nextKb.length} karakter*`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_9_set_password') {
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
      return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
    }
    const isClear = /^(?:-|hapus|off|nonaktif|kosongkan)$/i.test(clean);
    if (!isClear && clean.length < 4) {
      return {
        type: 'reply',
        text: '⚠️ Password minimal *4 karakter* agar aman. Ketik password baru, *-* untuk menghapus password, atau *0* untuk batal.'
      };
    }
    const nextPass = isClear ? '' : clean;
    for (const acc of targetAccounts) {
      persistBotConfigPatch(acc.id, { admin_override_pin: nextPass });
    }
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        isClear
          ? '🔓 *Password Mode Admin berhasil dihapus* pada *' + scopeLabel + '*.'
          : '🔒 *Password Mode Admin berhasil diatur* pada *' + scopeLabel + '*.',
        isClear
          ? '• Nomor luar kini dapat masuk mode Admin dengan mengetik */admin*.'
          : '• Untuk masuk mode Admin lewat chat, ketik: */admin ' + nextPass + '* (atau ketik */admin* lalu balas password).',
        '',
        'Balas *A–H* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_9_add_admin' || session.step === 'sub_9_add_excl') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    const parsedNums = parsePhoneList(clean).map((p) => ({ phone: p, name: lookupContactLabel(cleanBotId, p) }));
    if (!parsedNums.length) {
      return {
        type: 'reply',
        text: '\u26A0\uFE0F Format nomor tidak dikenali. Ketik nomor WhatsApp (contoh: *08123456789* atau pisahkan dengan koma), lampirkan kartu kontak, atau ketik *0* untuk Menu Utama.'
      };
    }
    const isA = session.step === 'sub_9_add_admin';
    const fld = isA ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const perAccSummary = applyPhoneListToAccounts(targetAccounts, fld, parsedNums, 'add');
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        '\u2705 Ditambahkan ke *' + lbl + '* (' + scopeLabel + '):',
        ...parsedNums.map((x) => '\u2022 *' + x.name + '*'),
        '',
        perAccSummary,
        '',
        'Balas *A\u2013G* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (numMatch) {
    const num = parseInt(numMatch[1], 10);
    if (num === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    if (num === 1) {
      adminMenuSessions.set(key, { step: 'sub_1', items: [] });
      return {
        type: 'reply',
        text: [
          '*1. Keuangan, Kasir & Utang/Piutang*',
          'Balas *huruf* pilihan:',
          '',
          'A. Rekap Keuangan & Omzet Hari Ini',
          'B. Rekap Keuangan & Omzet Kemarin',
          'C. Rekap Keuangan & Omzet Bulan Ini',
          'D. Ringkasan Saldo Kas & Transaksi Terbaru',
          'E. Cek Daftar Piutang Pelanggan & Utang Toko',
          'F. Menu Kasir (Operasional, Mutasi Kas, Utang/Piutang, Hapus)',
          'G. Panduan Input Pembelian / Scan Nota',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 2) {
      adminMenuSessions.set(key, { step: 'sub_2', items: [] });
      return {
        type: 'reply',
        text: [
          '*2. Produk, Harga & Kalkulasi Pesanan*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tampilkan Semua Produk & Harga',
          'B. Tampilkan Daftar Produk Promo',
          'C. Ubah Harga Jual Produk',
          'D. Ubah Harga Promo Produk',
          'E. Kirim Foto Produk',
          'F. Hitung Total Pesanan',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 3) {
      adminMenuSessions.set(key, { step: 'sub_3', items: [] });
      return {
        type: 'reply',
        text: [
          '*3. Stok Inventaris & Sinkronisasi Data*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tampilkan Semua Stok Inventaris',
          'B. Tampilkan Stok Menipis / Habis',
          'C. Sinkronisasi Semua Tabel & Foto Produk (Supabase)',
          'D. Sinkronisasi Katalog & Foto Produk Saja',
          'E. Sinkronisasi Stok Inventaris Saja',
          'F. Sinkronisasi Transaksi, Piutang & Utang',
          'G. Sinkronisasi Riwayat Chat WhatsApp (7 Hari / 1 Bulan / Semua)',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 4) {
      adminMenuSessions.set(key, { step: 'sub_4', items: [] });
      return {
        type: 'reply',
        text: [
          '*4. Kontrol Bot & Jeda Pelanggan*',
          'Balas *huruf* pilihan:',
          '',
          'A. Cek Status Bot & AI Akun Ini',
          'B. Aktifkan Bot Akun Ini',
          'C. Nonaktifkan Bot Akun Ini',
          'D. Aktifkan Semua Akun Bot',
          'E. Nonaktifkan Semua Akun Bot',
          'F. Aktifkan AI Auto-Reply',
          'G. Nonaktifkan AI Auto-Reply',
          'H. Lihat & Lanjutkan Chat Pelanggan Dijeda',
          'I. Matikan Auto-Reply Semua Nomor (Kecuali Nomor Ini)',
          'J. Buka Auto-Reply Untuk Semua Nomor (Normal)',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 5) {
      const accounts = getMenuBotAccounts(cleanBotId, cfg);
      adminMenuSessions.set(key, { step: 'sub_9_scope', items: accounts });
      return { type: 'reply', text: buildMenu9ScopeSelectionText(accounts) };
    }
    if (num === 6) {
      adminMenuSessions.set(key, { step: 'sub_6', items: [] });
      return {
        type: 'reply',
        text: [
          '*6. Grup: Bukti Transfer & Auto-Forward*',
          'Balas *huruf* pilihan:',
          '',
          'A. Lihat Daftar 3 Grup Bukti TF (/gruptf)',
          'B. Lihat Rekap Bukti Transfer Grup (/rekapgruptf)',
          'C. Cocokkan Mutasi PDF dgn Bukti TF Grup (/cocokkantf)',
          'D. Panduan & Perintah Cepat Bukti TF Grup',
          'E. Lihat Daftar Grup Aktif Auto-Forward (/autofwd list)',
          'F. Panduan & Perintah Cepat Auto-Forward Grup',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 8) {
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: buildMenu8StoreText() };
    }
    if (num === 9) {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    if (num === 7) {
      adminMenuSessions.set(key, { step: 'sub_7', items: [] });
      return {
        type: 'reply',
        text: [
          '*7. Teruskan Pesan, Tarik Chat & Alarm*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tarik / Hapus Pesan Terkirim Bot',
          'B. Lihat Daftar Alarm & Pesan Terjadwal',
          'C. Panduan Perintah Teruskan, Tarik & Alarm',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (session.step === 'sub_2_price_val' || session.step === 'sub_2_promo_val') {
      const targetProd = session.items[0];
      const isPromo = session.step === 'sub_2_promo_val';
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const patch = isPromo ? { nama: targetProd, harga_promo: num, is_promo: num > 0 } : { nama: targetProd, harga: num };
      const res = (typeof dbStore.hasStoreSupabaseConfig === 'function' && !dbStore.hasStoreSupabaseConfig(cfg))
        ? dbStore.localUpdateProductPrice(cfg, patch)
        : await updateProductPrice(cfg, patch);
      return res.ok
        ? { type: 'reply', text: '\u2705 ' + (isPromo ? 'Harga promo' : 'Harga jual') + ' *' + targetProd + '* diubah menjadi *Rp ' + num.toLocaleString('id-ID') + '*.' + NL + NL + 'Balas *0* untuk Menu Utama.' }
        : { type: 'reply', text: '\u26A0\uFE0F Gagal: ' + (res.error || 'Error') };
    }
    if (session.step === 'sub_4_qty' && num >= 10) {
      const targetProd = session.items[0];
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: (await buildDirectPriceCalculationReply(cfg, [{ nama: targetProd, qty: num }], { isAdmin: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    return null;
  }

  if (!letMatch || session.step === 'main' || (letMatch[1].length === 2 && (session.items || []).length <= 26)) return null;
  const idx = lettersToIndex(letMatch[1]);
  if (idx < 0) return null;

  if (session.step === 'sub_1') {
    if (idx === 5) {
      const cm = cashierSvc.startCashierNumericMenu(cleanBotId, remoteJid, cfg);
      adminMenuSessions.set(key, cm.nextSession);
      return { type: 'reply', text: cm.replyText };
    }
    if (idx === 6) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Panduan Input Pembelian / Scan Nota:*',
          '\u2022 Kirim atau reply *foto/PDF nota* dengan keterangan: _catat pembelian_',
          '\u2022 Atau ketik langsung: _catat pembelian [barang] [qty] [total] [tunai/utang] dari [supplier]_',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    const m1 = [
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, kas, dan omzet hari ini secara ringkas.',
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, dan omzet kemarin secara ringkas.',
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, dan omzet bulan ini secara ringkas.',
      'Tampilkan ringkasan saldo kas terkini dan 10 transaksi terakhir.',
      'Tampilkan daftar piutang pelanggan yang belum lunas serta daftar catatan utang toko terkini beserta nominalnya.'
    ];
    if (!m1[idx]) return { type: 'reply', text: 'Pilihan huruf tidak valid. Balas *A\u2013G* atau *0* untuk Menu Utama.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'ai', prompt: m1[idx] };
  }

  if (session.step === 'sub_2') {
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: (await buildDirectCatalogReply(cfg, { nameAndPriceOnly: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'Tampilkan daftar semua produk yang sedang promo beserta harga normal, harga promo, dan S&K promonya.' };
    }
    if (idx >= 2 && idx <= 5) {
      const prods = (await getCatalogProducts(cfg)).slice(0, 40);
      if (!prods.length) return { type: 'reply', text: 'Belum ada data produk. Balas *3* lalu *C* untuk sinkronisasi Supabase.' };
      if (idx === 2 || idx === 3) {
        adminMenuSessions.set(key, { step: idx === 2 ? 'sub_2_price' : 'sub_2_promo', items: prods.map((p) => p.name) });
        const label = idx === 2 ? 'Harga Jual' : 'Harga Promo';
        return {
          type: 'reply',
          text: [
            '*Pilih Produk untuk Ubah ' + label + ' (Balas Huruf):*',
            '',
            ...prods.map((p, i) => indexToLetters(i) + '. ' + p.name + ' (Rp ' + Number((idx === 2 ? p.price : p.promoPrice) || 0).toLocaleString('id-ID') + ')'),
            '0. Kembali ke Menu Utama'
          ].join(NL)
        };
      }
      adminMenuSessions.set(key, { step: idx === 4 ? 'sub_3_pick' : 'sub_4_pick', items: prods.map((p) => p.name) });
      const title = idx === 4 ? '*Kirim Foto Produk*' + NL + 'Balas *huruf* produk:' : '*Hitung Total Pesanan*' + NL + 'Balas *huruf* produk:';
      return { type: 'reply', text: [title, '', ...prods.map((p, i) => indexToLetters(i) + '. ' + p.name), '0. Kembali ke Menu Utama'].join(NL) };
    }
    return { type: 'reply', text: 'Pilihan huruf tidak valid. Balas *A\u2013F* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_2_price' || session.step === 'sub_2_promo') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    const isPromo = session.step === 'sub_2_promo';
    adminMenuSessions.set(key, { step: isPromo ? 'sub_2_promo_val' : 'sub_2_price_val', items: [picked] });
    return { type: 'reply', text: ['Produk dipilih: *' + picked + '*', 'Balas dengan *angka ' + (isPromo ? 'harga promo' : 'harga jual') + ' baru* (contoh: *2300*) atau *0* untuk batal.'].join(NL) };
  }

  if (session.step === 'sub_3_pick') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    const photoRes = await resolveProductImagesForSending(cfg, { nama: picked });
    if (photoRes.ok && Array.isArray(photoRes.items) && photoRes.items.length > 0) {
      await sendProductImagesToChat(sock, remoteJid, photoRes.items);
      return { type: 'reply', text: '\u2705 Foto *' + picked + '* terkirim. Balas huruf produk lain (*A\u2013' + indexToLetters(session.items.length - 1) + '*) atau *0* untuk Menu Utama.' };
    }
    return { type: 'reply', text: '\u26A0\uFE0F Foto *' + picked + '* belum tersedia di database. Balas huruf lain atau *0*.' };
  }

  if (session.step === 'sub_4_pick') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'sub_4_qty', items: [picked] });
    return {
      type: 'reply',
      text: ['Produk: *' + picked + '*', 'Balas *huruf* jumlah pesanan (atau ketik angka \u2265 10):', '', 'A. 100 pcs', 'B. 200 pcs', 'C. 300 pcs', 'D. 500 pcs', 'E. 1.000 pcs', '0. Kembali ke Menu Utama'].join(NL)
    };
  }

  if (session.step === 'sub_4_qty') {
    const preset = [100, 200, 300, 500, 1000];
    const qty = preset[idx];
    if (!qty) return { type: 'reply', text: 'Balas *huruf A\u2013E*, ketik angka jumlah pcs (\u2265 10), atau *0*.' };
    const targetProd = session.items[0];
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: (await buildDirectPriceCalculationReply(cfg, [{ nama: targetProd, qty }], { isAdmin: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_3_chat_sync') {
    const rangeMap = [
      { key: '7d', label: '7 Hari yang Lalu' },
      { key: '30d', label: '1 Bulan Terakhir' },
      { key: 'all', label: 'Semua Riwayat Chat' }
    ];
    if (idx === 3) {
      const p = historySyncSvc.getSyncProgress(cleanBotId);
      return {
        type: 'reply',
        text: [
          '📊 *Status Sinkronisasi Chat (' + p.rangeLabel + ')*',
          '• Progres: *' + p.percent + '%* (' + p.status + ')',
          '• Tahap: ' + p.phase,
          '• Pesan Baru Tersimpan: *' + p.insertedMessages + '* (Diproses: ' + p.processedMessages + ')',
          '',
          'Balas *D* untuk muat ulang persentase, atau *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    const chosen = rangeMap[idx];
    if (!chosen) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *A* (7 Hari), *B* (1 Bulan), *C* (Semua), *D* (Cek Persentase), atau *0*.' };
    }
    historySyncSvc.triggerActiveHistoryPull(cleanBotId, sock, { range: chosen.key }).catch(() => {});
    const initProg = historySyncSvc.getSyncProgress(cleanBotId);
    let lastPct = initProg.percent || 5;
    const pollTimer = setInterval(async () => {
      try {
        const cur = historySyncSvc.getSyncProgress(cleanBotId);
        if (cur.status === 'completed' || cur.status === 'error') {
          clearInterval(pollTimer);
          const doneTxt = cur.status === 'completed'
            ? '✅ *Sinkronisasi Chat Selesai — 100%*' + NL + '• Rentang: *' + cur.rangeLabel + '*' + NL + '• Pesan Baru Tersimpan: *' + cur.insertedMessages + '*' + NL + '• Total Diproses: *' + cur.processedMessages + '*'
            : '❌ *Sinkronisasi Chat Gagal (' + cur.percent + '%):* ' + (cur.error || 'Terjadi kesalahan');
          const sDone = await sock.sendMessage(remoteJid, { text: doneTxt });
          trackSentBotMessage(sDone);
        } else if (cur.percent - lastPct >= 25) {
          lastPct = cur.percent;
          const sMid = await sock.sendMessage(remoteJid, { text: '🔄 Proses sinkronisasi chat (*' + cur.rangeLabel + '*): *' + cur.percent + '%*...' });
          trackSentBotMessage(sMid);
        }
      } catch (_) {
        clearInterval(pollTimer);
      }
    }, 2500);
    setTimeout(() => clearInterval(pollTimer), 120000);
    return {
      type: 'reply',
      text: [
        '🔄 *Memulai Sinkronisasi Chat (' + chosen.label + ')*',
        '• Progres Awal: *' + initProg.percent + '%*',
        '• Status: ' + initProg.phase,
        '',
        'Balas *D* kapan saja untuk cek persentase terbaru, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_3') {
    if (idx === 6) {
      adminMenuSessions.set(key, { step: 'sub_3_chat_sync', items: [] });
      return {
        type: 'reply',
        text: [
          '*Sinkronisasi Riwayat Chat WhatsApp*',
          'Pilih rentang waktu sinkronisasi (balas *huruf*):',
          '',
          'A. *7 Hari yang Lalu*',
          'B. *1 Bulan Terakhir*',
          'C. *Semua Riwayat Chat*',
          'D. *Cek Persentase Proses Sinkronisasi*',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 0 || idx === 1) {
      const mStock = [
        'Tampilkan seluruh data stok inventaris terkini beserta jumlah sisanya.',
        'Tampilkan daftar stok inventaris yang menipis atau habis saja.'
      ];
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: mStock[idx] };
    }
    const tbl = ['all', 'products', 'stok', 'transaksi'][idx - 2];
    if (!tbl) return { type: 'reply', text: 'Balas *A\u2013F* atau *0* untuk Menu Utama.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: (await runSupabaseSyncForAdmin(cleanBotId, cfg, syncSupabaseFn, tbl)) + NL + NL + 'Balas *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_4') {
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const f = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
      return {
        type: 'reply',
        text: [
          '*Status Bot (' + (f?.account_name || cleanBotId) + ')*',
          '\u2022 Bot: ' + (isConfigFlagEnabled(f?.enabled, true) ? 'AKTIF \u2705' : 'NONAKTIF \u23F8\uFE0F'),
          '\u2022 AI: ' + (isConfigFlagEnabled(f?.ai_enabled, false) ? 'AKTIF \u2705' : 'NONAKTIF \u23F8\uFE0F'),
          '\u2022 Chat Dijeda: ' + getActivePausedQueue(cleanBotId).length + ' pelanggan',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 1 || idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 1;
      persistBotConfigPatch(cleanBotId, { enabled: on ? 1 : 0 });
      return { type: 'reply', text: (on ? '\u2705 Bot *' + cleanBotId + '* AKTIF.' : '\u23F8\uFE0F Bot *' + cleanBotId + '* NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 3 || idx === 4) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 3;
      const accs = typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() : [{ id: cleanBotId }];
      accs.forEach((a) => persistBotConfigPatch(a.id, { enabled: on ? 1 : 0 }));
      return { type: 'reply', text: (on ? '\u2705 Semua bot (' + accs.length + ') AKTIF.' : '\u23F8\uFE0F Semua bot (' + accs.length + ') NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 5 || idx === 6) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 5;
      persistBotConfigPatch(cleanBotId, { ai_enabled: on, ai_mode: on ? 'auto' : 'manual' });
      return { type: 'reply', text: (on ? '\u2705 AI *' + cleanBotId + '* AKTIF.' : '\u23F8\uFE0F AI *' + cleanBotId + '* NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 7) {
      const paused = getActivePausedQueue(cleanBotId);
      if (!paused.length) {
        adminMenuSessions.set(key, { step: 'main', items: [] });
        return {
          type: 'reply',
          text: [
            '✅ *Tidak ada chat pelanggan yang sedang dijeda.*',
            '',
            '💡 *Cara menjeda nomor pelanggan:*',
            '• Ketik */bot pause 0812xxxx* (jeda 60 menit) atau */bot pause 0812xxxx 30* (jeda 30 menit)',
            '',
            'Balas *0* untuk Menu Utama.'
          ].join(NL)
        };
      }
      const targets = paused.slice(0, 26).map((it) => {
        const r = typeof it === 'string' ? it : it.jid || it.phone || '';
        const p = normalizePhone(r) || r;
        return {
          phone: p,
          label: lookupContactLabel(cleanBotId, p) || p,
          jid: r.includes('@') ? r : p + '@s.whatsapp.net',
          durInfo: formatPausedDurationInfo(it.paused_until)
        };
      });
      adminMenuSessions.set(key, { step: 'sub_8_resume', items: targets });
      return {
        type: 'reply',
        text: [
          '*⏸️ Chat Pelanggan Dijeda:*',
          ...targets.map((t, i) => indexToLetters(i) + '. *' + t.label + '*' + NL + '   ⏳ ' + t.durInfo),
          '',
          '▶️ *Cara Mengaktifkan Kembali Bot:*',
          '• Balas *huruf (A–' + indexToLetters(targets.length - 1) + ')* di atas untuk langsung aktifkan kembali',
          '• Atau ketik */bot resume [nomor]*',
          '• Atau balas langsung chat pelanggan di WhatsApp',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 8 || idx === 9) {
      const enableLock = idx === 8;
      const exclFile = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
      let lockData = {};
      try {
        if (fs.existsSync(exclFile)) lockData = JSON.parse(fs.readFileSync(exclFile, 'utf8')) || {};
      } catch (_) {}
      const senderDigits = normalizePhoneNumber(remoteJid);
      if (enableLock) {
        grantDynamicAdminSession(cleanBotId, senderDigits, remoteJid);
        lockData[cleanBotId] = {
          keys: [remoteJid, senderDigits ? `${senderDigits}@s.whatsapp.net` : '', senderDigits].filter(Boolean),
          updatedAt: Date.now()
        };
        persistBotConfigPatch(cleanBotId, { enabled: 1, reply_target_mode: 'admin_only' });
      } else {
        delete lockData[cleanBotId];
        persistBotConfigPatch(cleanBotId, { reply_target_mode: 'customers_and_admin' });
      }
      try {
        const dir = require('path').dirname(exclFile);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(exclFile, JSON.stringify(lockData, null, 2));
      } catch (_) {}
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: (enableLock
          ? '🔒 *Auto-Reply dimatikan untuk semua nomor kecuali nomor Anda saat ini.*' + NL + 'Pilih *Menu 4 → J* atau ketik */admin semua* untuk membuka kembali.'
          : '🔓 *Auto-Reply kembali normal untuk semua nomor.*') + NL + NL + 'Balas *0* untuk Menu Utama.'
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013J* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_6') {
    const gtfSvc = require('../services/groupTransferService');
    const fwdSvc = require('../services/autoForwardGroupService');
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: gtfSvc.formatGroupListReply(cleanBotId) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: gtfSvc.formatGroupProofsRecap(cleanBotId, '') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'cocokkan dengan bukti transfer di grup' };
    }
    if (idx === 3) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Perintah Cepat Bukti Transfer Grup (Maks. 3 Grup):*',
          '\u2022 */setgruptf* \u2014 Daftarkan grup saat ini (ketik di grup)',
          '\u2022 */gruptf* \u2014 Lihat 3 grup terdaftar & jumlah bukti',
          '\u2022 */hapusgruptf 1* \u2014 Hapus grup ke-1/2/3 (atau */resetgruptf*)',
          '\u2022 */tampungtf 1* \u2014 Mode forward massal bukti TF lama',
          '\u2022 */selesaitf* \u2014 Akhiri mode forward massal bukti TF',
          '\u2022 */rekapgruptf* \u2014 Rekap bukti TF yang terekam',
          '\u2022 */cocokkantf* \u2014 Cocokkan mutasi PDF dgn bukti TF grup',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 4) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: fwdSvc.formatRulesList(cleanBotId) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 5) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Perintah Cepat Auto-Forward Pesan Grup:*',
          '\u2022 */autofwd on* \u2014 Teruskan otomatis semua pesan dari grup (ketik di grup)',
          '\u2022 */autofwd on 62812xxxx* \u2014 Teruskan ke nomor tertentu',
          '\u2022 */autofwd off* \u2014 Matikan auto-forward grup (atau */autofwd off 1*)',
          '\u2022 */autofwd list* \u2014 Lihat daftar grup aktif auto-forward',
          '\u2022 */autofwd tujuan* \u2014 Jadikan chat ini sebagai penerima forward',
          '\u2022 */autofwd filter media* / *semua* \u2014 Filter media atau semua',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013F* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_7') {
    if (idx === 0) {
      const hist = (sentBotMessagesHistory.get(cleanBotId) || []).filter((h) => !deletedBotMessageIds.has(h.id)).slice(0, 15);
      if (!hist.length) {
        adminMenuSessions.set(key, { step: 'main', items: [] });
        return { type: 'reply', text: '\u2139\uFE0F Belum ada riwayat pesan terkirim bot terbaru yang bisa ditarik.' + NL + NL + 'Balas *0* untuk Menu Utama.' };
      }
      adminMenuSessions.set(key, { step: 'revoke_pick', items: hist });
      return {
        type: 'reply',
        text: [
          '*Pilih Pesan Bot yang Ingin Ditarik (Balas Huruf):*',
          '',
          ...hist.map((h, i) => indexToLetters(i) + '. *' + (h.targetLabel || h.targetJid) + '* \u2014 ' + String(h.preview || '').slice(0, 45)),
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'daftar alarm' };
    }
    if (idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Panduan Perintah Teruskan, Tarik & Alarm:*',
          '\u2022 *Teruskan & Tarik:* Reply pesan \u2192 ketik _teruskan ke [no/grup]_ | _tarik_ | _daftar pesan terkirim_',
          '\u2022 *Alarm Rutin:* _alarm [hari] jam 08:00 [teks pengingat]_',
          '\u2022 *Jadwal Kirim:* _kirim chat ke [no/grup] [tgl/hari] jam 09:00 [teks]_',
          '\u2022 *Kelola Alarm:* _daftar alarm_ atau _hapus alarm_',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013C* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_store') {
    if (idx === 0) {
      return {
        type: 'reply',
        text: formatStoreProfileReport(cleanBotId, cfg) + NL + NL + 'Balas *B–J* untuk mengubah data toko, atau *0* untuk Menu Utama.'
      };
    }
    const fieldSpecs = [
      null,
      { field: 'store_name', label: 'Nama Toko', prompt: 'Ketik *Nama Toko* yang baru (contoh: *Muflih Print*):' },
      { field: 'store_admin_name', label: 'Nama Admin / Pemilik', prompt: 'Ketik *Nama Admin / Pemilik* toko:' },
      { field: 'store_wa_number', label: 'Nomor WhatsApp Resmi Toko', prompt: 'Ketik *Nomor WhatsApp Resmi* toko (contoh: *081234567890*):' },
      { field: 'store_website', label: 'Website / Katalog Online', prompt: 'Ketik *URL Website / Katalog* toko (atau *-* untuk mengosongkan):' },
      { field: 'address_and_maps', label: 'Alamat & Link Google Maps', prompt: 'Ketik *Alamat Toko* (bisa 2 baris dengan link Google Maps di baris kedua, atau kirim link Maps saja):' },
      { field: 'main_bank', label: 'Rekening Pembayaran Utama', prompt: 'Ketik *Rekening Utama* dengan format:\n*Nama Bank | No. Rekening | Atas Nama*\nContoh: *BCA | 1234567890 | Muflih Print*' },
      { field: 'store_extra_accounts', label: 'Rekening Tambahan / E-Wallet', prompt: 'Ketik *Rekening Tambahan / E-Wallet* (contoh: *BSI 7123456789 a.n. Maulvi / DANA 0812xxxx*, atau *-* untuk hapus):' },
      { field: 'off_hours_config', label: 'Jam Operasional & Pesan Luar Jam Kerja', prompt: 'Ketik *Jam Buka - Tutup* (contoh: *08:00 - 18:00*) dan opsional pesan tutup di baris kedua (atau ketik *off* untuk menonaktifkan):' },
      { field: 'role_and_footer', label: 'Nama Peran Bot & Footer Balasan', prompt: 'Ketik *Nama Peran Bot* di baris 1 (contoh: *Customer Service*), dan opsional *Teks Footer* di baris 2 (atau *off* di baris 2 untuk matikan footer):' }
    ];
    const spec = fieldSpecs[idx];
    if (!spec) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *huruf A–J* atau *0* untuk Menu Utama.' };
    }
    adminMenuSessions.set(key, { step: 'sub_store_edit_val', items: { field: spec.field, label: spec.label } });
    return {
      type: 'reply',
      text: [
        `✏️ *Ubah ${spec.label}*`,
        spec.prompt,
        '',
        'Ketik *0* untuk batal.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules') {
    if (idx === 0) {
      return {
        type: 'reply',
        text: formatAutoReplyRulesReport(cleanBotId) + NL + NL + 'Balas *B* (Tambah), *C* (Edit), *D* (Aktif/Nonaktif), *E* (Hapus), atau *0* untuk Menu Utama.'
      };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'sub_rules_add_kw', items: {} });
      return {
        type: 'reply',
        text: [
          '➕ *Langkah 1/3 — Kata Kunci Pemicu*',
          'Ketik kata kunci pemicu auto-reply (pisahkan dengan koma):',
          '• Contoh biasa (Contains): *harga, daftar harga, katalog*',
          '• Contoh sama persis (Exact): *exact: 1, norek, bca*',
          '• Contoh balasan default: *default*',
          '',
          'Ketik *0* untuk batal.'
        ].join(NL)
      };
    }
    if (idx === 2 || idx === 3 || idx === 4) {
      const rules = listBotRulesSafe(cleanBotId);
      if (!rules.length) {
        return { type: 'reply', text: 'Belum ada aturan auto-reply. Balas *B* untuk menambah aturan baru.' };
      }
      const modeMap = { 2: 'sub_rules_edit_pick', 3: 'sub_rules_toggle_pick', 4: 'sub_rules_del_pick' };
      const titleMap = {
        2: '✏️ *Pilih Aturan yang Ingin Diedit (Balas Huruf):*',
        3: '⏯️ *Pilih Aturan untuk Diaktifkan / Dinonaktifkan (Balas Huruf):*',
        4: '🗑️ *Pilih Aturan yang Ingin Dihapus (Balas Huruf):*'
      };
      adminMenuSessions.set(key, { step: modeMap[idx], items: rules });
      return {
        type: 'reply',
        text: [
          titleMap[idx],
          '',
          formatAutoReplyRulesReport(cleanBotId),
          '',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 5) {
      const mainId = dbStore.DEFAULT_BOT_ID || 'bot_utama';
      if (cleanBotId === mainId) {
        return { type: 'reply', text: 'ℹ️ Akun ini sudah merupakan *Bot Utama* (' + mainId + ').' + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
      }
      adminMenuSessions.set(key, { step: 'sub_rules_copy_mode', items: [] });
      return {
        type: 'reply',
        text: [
          '📋 *Salin Aturan Auto-Reply dari Bot Utama*',
          'Pilih metode penyalinan (balas *huruf*):',
          '',
          'A. Timpa Semua Aturan dari Bot Utama',
          'B. Gabungkan dengan Aturan yang Sudah Ada',
          '0. Batal'
        ].join(NL)
      };
    }
    if (idx === 6) {
      const freshCfg = (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || cfg || {};
      const kb = String(freshCfg.ai_business_knowledge || '').trim();
      adminMenuSessions.set(key, { step: 'sub_rules_kb_mode', items: [] });
      return {
        type: 'reply',
        text: [
          '📚 *Knowledge Base & SOP Toko (AI)*',
          kb ? `Isi saat ini (${kb.length} karakter):\n${kb.slice(0, 700)}${kb.length > 700 ? '\n...(terpotong)...' : ''}` : '_(Belum ada Knowledge Base tersimpan)_',
          '',
          'Balas *huruf* pilihan:',
          'A. Tambah Catatan / SOP Baru di Bagian Bawah',
          'B. Ganti Seluruh Isi Knowledge Base',
          '0. Batal'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Pilihan tidak valid. Balas *huruf A–G* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_rules_add_opts') {
    if (idx > 3) {
      return { type: 'reply', text: 'Balas *A*, *B*, *C*, *D*, atau *0* untuk batal.' };
    }
    const draft = session.items || {};
    const targetRole = idx === 2 || idx === 3 ? 'customer' : 'all';
    const pauseBot = idx === 1 || idx === 3 ? 1 : 0;
    const created = createBotRuleSafe(cleanBotId, {
      ...draft,
      target_role: targetRole,
      pause_bot: pauseBot,
      is_active: 1
    });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ *Aturan Auto-Reply Baru Tersimpan (#${created.id})*`,
        `• Pemicu: ${created.is_default ? '⭐ Default' : (created.exact_keywords ? 'Exact: ' + created.exact_keywords : 'Contains: ' + created.contains_keywords)}`,
        `• Target: ${targetRole === 'customer' ? 'Khusus Pelanggan' : 'Semua'}`,
        `• Teruskan ke Admin: ${pauseBot ? 'Ya' : 'Tidak'}`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    adminMenuSessions.set(key, { step: 'sub_rules_edit_field', items: { ruleId: picked.id } });
    return {
      type: 'reply',
      text: [
        `✏️ *Edit Aturan Auto-Reply (#${picked.id})*`,
        `• Exact: ${picked.exact_keywords || '-'}`,
        `• Contains: ${picked.contains_keywords || '-'}`,
        `• Target: ${picked.target_role || 'all'} | Ke Admin: ${Number(picked.pause_bot) === 1 ? 'Ya' : 'Tidak'}`,
        `• Balasan: ${String(picked.reply || '').slice(0, 150)}`,
        '',
        'Balas *huruf* bagian yang ingin diubah:',
        'A. Ubah Kata Kunci Contains',
        'B. Ubah Kata Kunci Exact',
        'C. Ubah Isi Teks Balasan',
        'D. Ganti Target (Semua / Pelanggan / Admin)',
        'E. Toggle Teruskan ke Admin (Ya / Tidak)',
        '0. Batal'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_field') {
    const ruleId = session.items?.ruleId;
    const currentRule = listBotRulesSafe(cleanBotId).find((r) => String(r.id) === String(ruleId));
    if (!currentRule) {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: '⚠️ Aturan tidak ditemukan.' };
    }
    if (idx === 3) {
      const cycle = { all: 'customer', customer: 'admin', admin: 'all' };
      const nextRole = cycle[currentRule.target_role || 'all'] || 'all';
      updateBotRuleSafe(cleanBotId, ruleId, { target_role: nextRole });
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: `✅ Target aturan (#${ruleId}) diubah menjadi *${nextRole}*.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
    }
    if (idx === 4) {
      const nextPause = Number(currentRule.pause_bot) === 1 ? 0 : 1;
      updateBotRuleSafe(cleanBotId, ruleId, { pause_bot: nextPause });
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: `✅ Teruskan ke Admin pada aturan (#${ruleId}) diubah menjadi *${nextPause ? 'AKTIF' : 'NONAKTIF'}*.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
    }
    const fieldMap = [
      { field: 'contains_keywords', prompt: 'Ketik *Kata Kunci Contains* baru (pisah koma, atau *-* untuk kosongkan):' },
      { field: 'exact_keywords', prompt: 'Ketik *Kata Kunci Exact* baru (pisah koma, atau *-* untuk kosongkan):' },
      { field: 'reply', prompt: 'Ketik *Isi Teks Balasan* yang baru:' }
    ];
    const pickedField = fieldMap[idx];
    if (!pickedField) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *A–E* atau *0*.' };
    }
    adminMenuSessions.set(key, { step: 'sub_rules_edit_val', items: { ruleId, field: pickedField.field } });
    return { type: 'reply', text: pickedField.prompt + NL + 'Ketik *0* untuk batal.' };
  }

  if (session.step === 'sub_rules_toggle_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    const currentlyActive = picked.is_active === undefined ? true : Number(picked.is_active) !== 0 && picked.is_active !== false;
    const nextActive = currentlyActive ? 0 : 1;
    updateBotRuleSafe(cleanBotId, picked.id, { is_active: nextActive });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `${nextActive ? '▶️ Aturan *DIAKTIFKAN*' : '⏸️ Aturan *DINONAKTIFKAN*'} (#${picked.id}: ${picked.exact_keywords || picked.contains_keywords || 'Default'}).` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_del_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    deleteBotRuleSafe(cleanBotId, picked.id);
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `🗑️ Aturan Auto-Reply (#${picked.id}: ${picked.exact_keywords || picked.contains_keywords || 'Default'}) berhasil dihapus.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_copy_mode') {
    if (idx > 1) return { type: 'reply', text: 'Balas *A*, *B*, atau *0* untuk batal.' };
    const modeArg = idx === 1 ? 'merge' : 'replace';
    const summary = dbStore.copyAutoReplyToBots(dbStore.DEFAULT_BOT_ID || 'bot_utama', [cleanBotId], {
      mode: modeArg,
      includeConfig: true
    });
    const r = (summary.results && summary.results[0]) || { copied: 0 };
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `✅ Berhasil menyalin *${r.copied} aturan* dari Bot Utama (mode: ${modeArg === 'merge' ? 'Gabung' : 'Timpa'}).` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_kb_mode') {
    if (idx > 1) return { type: 'reply', text: 'Balas *A*, *B*, atau *0* untuk batal.' };
    const mode = idx === 1 ? 'replace' : 'append';
    adminMenuSessions.set(key, { step: 'sub_rules_kb_val', items: { mode } });
    return {
      type: 'reply',
      text: (mode === 'replace'
        ? '📝 Ketik *isi lengkap Knowledge Base & SOP Toko* yang baru (atau *-* untuk mengosongkan):'
        : '📝 Ketik *catatan / SOP tambahan* yang ingin ditambahkan ke Knowledge Base:') + NL + 'Ketik *0* untuk batal.'
    };
  }

  if (session.step === 'sub_9_scope') {
    const accounts = Array.isArray(session.items) && session.items.length
      ? session.items
      : getMenuBotAccounts(cleanBotId, cfg);
    if (idx === 0) {
      const scopeLabel = 'Semua Akun Bot (' + accounts.length + ' akun)';
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts: accounts, scopeLabel } });
      return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
    }
    const pickedAcc = accounts[idx - 1];
    if (!pickedAcc) {
      return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters(accounts.length) + '* atau *0* untuk Menu Utama.' };
    }
    const scopeLabel = pickedAcc.label + ' (' + pickedAcc.id + ')';
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts: [pickedAcc], scopeLabel } });
    return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
  }

  if (session.step === 'sub_9_action') {
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;

    if (idx === 0 || idx === 1) {
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: formatScopedPhoneListReport(targetAccounts, idx === 0 ? 'admin' : 'excluded') +
          NL + NL + 'Balas *A\u2013G* untuk opsi lain pada target ini, atau *0* untuk Menu Utama.'
      };
    }
    if (idx === 2 || idx === 3) {
      const isA = idx === 2;
      const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
      adminMenuSessions.set(key, { step: isA ? 'sub_9_add_admin' : 'sub_9_add_excl', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: [
          '\u2795 *Tambah ' + lbl + '*',
          'Target: *' + scopeLabel + '*',
          '',
          'Ketik nomor WhatsApp yang ingin ditambahkan (contoh: *08123456789* atau pisahkan dengan koma), atau lampirkan *kartu kontak*.',
          'Ketik *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 4 || idx === 5) {
      const isA = idx === 4;
      const fld = isA ? 'admin_numbers' : 'excluded_numbers';
      const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
      const phoneOwners = new Map();
      for (const acc of targetAccounts) {
        const fc = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(acc.id) || {} : {};
        for (const p of parsePhoneList(fc[fld])) {
          if (!phoneOwners.has(p)) phoneOwners.set(p, []);
          phoneOwners.get(p).push(acc.label);
        }
      }
      const uniquePhones = Array.from(phoneOwners.keys());
      if (!uniquePhones.length) {
        adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
        return {
          type: 'reply',
          text: 'Daftar *' + lbl + '* pada *' + scopeLabel + '* masih kosong.' + NL + NL + 'Balas *A\u2013G* untuk opsi lain, atau *0* untuk Menu Utama.'
        };
      }
      adminMenuSessions.set(key, {
        step: isA ? 'sub_9_del_admin' : 'sub_9_del_excl',
        items: { numbers: uniquePhones, targetAccounts, scopeLabel }
      });
      const listLines = uniquePhones.map((p, i) => {
        const ownerSuffix = targetAccounts.length > 1 ? ' _[' + phoneOwners.get(p).join(', ') + ']_' : '';
        return indexToLetters(i) + '. ' + lookupContactLabel(cleanBotId, p) + ownerSuffix;
      });
      return {
        type: 'reply',
        text: [
          '*Pilih ' + lbl + ' yang Dihapus (Balas Huruf):*',
          'Target: *' + scopeLabel + '*',
          '',
          ...listLines,
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 6) {
      const accounts = getMenuBotAccounts(cleanBotId, cfg);
      adminMenuSessions.set(key, { step: 'sub_9_scope', items: accounts });
      return { type: 'reply', text: buildMenu9ScopeSelectionText(accounts) };
    }
    if (idx === 7) {
      const statusLines = targetAccounts.map((acc) => {
        const fc = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(acc.id) || {} : {};
        const hasPw = Boolean(String(fc.admin_override_pin || '').trim());
        return '• *' + acc.label + '*: ' + (hasPw ? '🔒 Aktif (terpasang)' : '🔓 Belum diatur');
      });
      adminMenuSessions.set(key, { step: 'sub_9_set_password', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: [
          '🔐 *Atur / Hapus Password Mode Admin*',
          'Target: *' + scopeLabel + '*',
          ...statusLines,
          '',
          'Ketik *password baru* (minimal 4 karakter), ketik *-* untuk menghapus password, atau *0* untuk batal.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013H* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_9_del_admin' || session.step === 'sub_9_del_excl') {
    const st = session.items || {};
    const nums = Array.isArray(st) ? st : (st.numbers || []);
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    const pk = nums[idx];
    if (!pk) {
      return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters(nums.length - 1) + '* atau *0*.' };
    }
    const isA = session.step === 'sub_9_del_admin';
    const fld = isA ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const delRes = removePhoneFromAccounts(targetAccounts, fld, [pk]);
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        '\uD83D\uDDD1\uFE0F Proses hapus *' + lookupContactLabel(cleanBotId, pk) + '* dari *' + lbl + '* (' + scopeLabel + '):',
        delRes.summaryText,
        '',
        'Balas *A\u2013G* untuk opsi lain pada target ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'fwd_pick_target') {
    const st = session.items || {};
    const pk = (st.targets || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((st.targets || []).length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    const r = await executeForwardToTargets({ sock, botId: cleanBotId, cfg, remoteJid, targets: [pk], quotedInfo: st.quotedInfo, customText: st.customText });
    return { type: 'reply', text: r.sentLabels.length ? '\u2705 Pesan diteruskan ke *' + r.sentLabels.join(', ') + '*.' + NL + 'Ketik *tarik* untuk menghapus untuk semua orang.' : '\u26A0\uFE0F Gagal meneruskan: ' + r.failed.join(', ') };
  }
  if (session.step === 'revoke_pick') {
    const pk = (session.items || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((session.items || []).length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    const r = await revokeBotMessageById(cleanBotId, pk.id);
    return { type: 'reply', text: r.ok ? '\uD83D\uDDD1\uFE0F Pesan ke *' + (r.targetLabel || pk.id) + '* berhasil ditarik (hapus untuk semua orang).' : '\u26A0\uFE0F Gagal menarik pesan: ' + r.error };
  }
  if (session.step === 'alarm_del_pick') {
    const pk = (session.items || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((session.items || []).length - 1) + '* atau *0*.' };
    alarmSvc.deleteAlarmRecord(cleanBotId, pk.id);
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: '\uD83D\uDDD1\uFE0F Alarm/Jadwal *' + pk.time_hhmm + '* (' + pk.message + ') berhasil dihapus.' };
  }
  if (session.step === 'alarm_target_pick') {
    const st = session.items || {};
    const pk = (st.targets || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid.' };
    alarmSvc.createAlarmRecord(cleanBotId, { kind: st.kind, targetJid: pk.jid, targetLabel: pk.label, daysMask: st.spec.daysMask, timeHhmm: st.spec.timeHhmm, runDate: st.spec.runDate, message: st.spec.message, burstCount: st.burstCount });
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: '\u2705 Tersimpan ke *' + pk.label + '* pukul *' + st.spec.timeHhmm + ' WITA* (' + alarmSvc.formatDaysLabel(st.spec.daysMask, st.spec.runDate) + ').' };
  }
  if (session.step === 'sub_8_resume') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    if (typeof dbStore.setHumanTakeover === 'function') dbStore.setHumanTakeover(cleanBotId, picked.jid, false);
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: '\u25B6\uFE0F Bot aktif kembali untuk *' + picked.phone + '*.' + NL + NL + 'Balas *0* untuk Menu Utama.' };
  }
  if (session.step === 'contact_action') {
    const cts = session.items || [];
    if (!cts.length || idx > 5) {
      return { type: 'reply', text: 'Balas *A* (Admin Akun Ini), *B* (Admin Semua Akun), *C* (Kecualikan Akun Ini), *D* (Kecualikan Semua Akun), *E* (Hapus Admin Semua Akun), *F* (Hapus Kecualikan Semua Akun), atau *0*.' };
    }
    const isAdm = idx === 0 || idx === 1 || idx === 4;
    const isAll = idx === 1 || idx === 3 || idx === 4 || idx === 5;
    const isRem = idx === 4 || idx === 5;
    const fld = isAdm ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isAdm ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const allAccs = getMenuBotAccounts(cleanBotId, cfg);
    const targetAccounts = isAll ? allAccs : allAccs.filter((a) => a.id === cleanBotId);
    const scopeLabel = isAll ? 'Semua Akun Bot (' + targetAccounts.length + ' akun)' : (targetAccounts[0]?.label || cleanBotId);
    const summaryText = applyPhoneListToAccounts(targetAccounts, fld, cts, isRem ? 'remove' : 'add');
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return {
      type: 'reply',
      text: [
        (isRem ? '\uD83D\uDDD1\uFE0F Dihapus dari *' : '\u2705 Ditambahkan ke *') + lbl + '* (' + scopeLabel + '):',
        ...cts.map((x) => '\u2022 *' + x.name + '* (' + x.phone + ')'),
        '',
        summaryText,
        '',
        'Balas *0* untuk Menu Utama.'
      ].join(NL)
    };
  }
  return null;
}

const DYNAMIC_ADMIN_FILE = require('path').join(__dirname, '..', '..', 'data', 'dynamic-admin-sessions.json');
const DYNAMIC_ADMIN_TTL_MS = 24 * 60 * 60 * 1000;
let dynamicAdminSessions = null;

function loadDynamicAdminSessions() {
  if (dynamicAdminSessions) return dynamicAdminSessions;
  dynamicAdminSessions = new Map();
  try {
    if (fs.existsSync(DYNAMIC_ADMIN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DYNAMIC_ADMIN_FILE, 'utf8')) || {};
      const now = Date.now();
      for (const [k, exp] of Object.entries(parsed)) {
        if (Number(exp) > now) dynamicAdminSessions.set(k, Number(exp));
      }
    }
  } catch (_) {}
  return dynamicAdminSessions;
}

function saveDynamicAdminSessions() {
  if (!dynamicAdminSessions) return;
  try {
    const dir = require('path').dirname(DYNAMIC_ADMIN_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const obj = {};
    for (const [k, exp] of dynamicAdminSessions.entries()) {
      if (Number(exp) > now) obj[k] = Number(exp);
      else dynamicAdminSessions.delete(k);
    }
    fs.writeFileSync(DYNAMIC_ADMIN_FILE, JSON.stringify(obj, null, 2));
  } catch (_) {}
}

function getDynamicAdminKeys(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const keys = [];
  const cleanPhone = normalizePhoneNumber(senderPhone);
  const cleanJid = String(remoteJid || '').trim();
  const cleanPart = String(participantJid || '').trim();
  if (cleanPhone) keys.push(`${botId}:phone:${cleanPhone}`);
  if (cleanJid && !cleanJid.endsWith('@g.us')) keys.push(`${botId}:jid:${cleanJid}`);
  if (cleanPart && !cleanPart.endsWith('@g.us')) keys.push(`${botId}:jid:${cleanPart}`);
  return Array.from(new Set(keys));
}

function grantDynamicAdminSession(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const store = loadDynamicAdminSessions();
  const exp = Date.now() + DYNAMIC_ADMIN_TTL_MS;
  for (const k of getDynamicAdminKeys(botId, senderPhone, remoteJid, participantJid)) {
    store.set(k, exp);
  }
  saveDynamicAdminSessions();
}

function revokeDynamicAdminSession(botId, senderPhone = '', remoteJid = '') {
  const store = loadDynamicAdminSessions();
  for (const k of getDynamicAdminKeys(botId, senderPhone, remoteJid)) {
    store.delete(k);
  }
  saveDynamicAdminSessions();
}

function isDynamicAdminActive(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const store = loadDynamicAdminSessions();
  const now = Date.now();
  let dirty = false;
  for (const k of getDynamicAdminKeys(botId, senderPhone, remoteJid, participantJid)) {
    const exp = Number(store.get(k) || 0);
    if (exp > now) return true;
    if (exp > 0) {
      store.delete(k);
      dirty = true;
    }
  }
  if (dirty) saveDynamicAdminSessions();
  return false;
}

const pendingAdminPasswordAuth = new Map();
const ADMIN_PASSWORD_CHALLENGE_TTL_MS = 3 * 60 * 1000;

function getPendingAdminPasswordChallenge(botId, remoteJid) {
  const k = `${botId}:${remoteJid}`;
  const item = pendingAdminPasswordAuth.get(k);
  if (!item) return null;
  if (Date.now() - Number(item.at || 0) > ADMIN_PASSWORD_CHALLENGE_TTL_MS) {
    pendingAdminPasswordAuth.delete(k);
    return null;
  }
  return item;
}

function setPendingAdminPasswordChallenge(botId, remoteJid, allAccounts = false) {
  pendingAdminPasswordAuth.set(`${botId}:${remoteJid}`, {
    allAccounts: Boolean(allAccounts),
    at: Date.now()
  });
}

function clearPendingAdminPasswordChallenge(botId, remoteJid) {
  pendingAdminPasswordAuth.delete(`${botId}:${remoteJid}`);
}

function getConfiguredAdminPassword(cfg = {}) {
  return String(cfg.admin_override_pin || process.env.ADMIN_OVERRIDE_PIN || '').trim();
}

function verifyAdminOverrideAccess(cfg = {}, rawText = '', alreadyUnlocked = false) {
  const expectedPin = getConfiguredAdminPassword(cfg);
  if (!expectedPin) {
    return { allowed: true, cleanedText: rawText, pinRequired: false };
  }
  const trimmed = String(rawText || '').trim();
  if (trimmed.endsWith(expectedPin) && trimmed.length > expectedPin.length) {
    const before = trimmed.slice(0, trimmed.length - expectedPin.length);
    if (/\s$/.test(before)) {
      return { allowed: true, cleanedText: before.trim(), pinRequired: true };
    }
  }
  const tokens = trimmed.split(/\s+/);
  const pinIdx = tokens.findIndex((t, idx) => idx > 0 && t === expectedPin);
  if (pinIdx !== -1) {
    tokens.splice(pinIdx, 1);
    return { allowed: true, cleanedText: tokens.join(' ').trim(), pinRequired: true };
  }
  if (alreadyUnlocked) {
    return { allowed: true, cleanedText: rawText, pinRequired: true };
  }
  return { allowed: false, cleanedText: rawText, pinRequired: true };
}

function getEffectiveAdminPrefixes(cfg = {}) {
  const base = ['!ai', '/ai', '!bot', '/bot', '!admin', '/admin'];
  const custom = parsePrefixList(cfg.admin_command_prefix || '');
  return Array.from(new Set([...custom, ...base])).join(', ');
}

function isAdminActivationAttempt(cfg = {}, rawText = '') {
  const txt = String(rawText || '').trim();
  if (!txt) return false;
  if (/^[!/]\s*(?:admin|bot|ai|mode\s*admin|login|aktivasi|aktifkan\s+bot|nyalakan\s+bot)(?:\s|$)/i.test(txt)) {
    return true;
  }
  const probe = matchAndStripPrefix(txt, getEffectiveAdminPrefixes(cfg));
  return Boolean(probe && probe.matched);
}

async function handleAdminWhatsAppCommand({
  sock,
  botId,
  remoteJid,
  senderPhone,
  messageText,
  cfg = {},
  quotedMsg = null,
  syncSupabaseFn = null
}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const text = String(messageText || '').trim().replace(/^\*+|\*+$/g, '').trim();
  if (!text) return { handled: false, strippedPrompt: '' };

  const effectivePrefixes = getEffectiveAdminPrefixes(cfg);
  const configuredPrefixes = parsePrefixList(effectivePrefixes);
  const displayPrefix = configuredPrefixes[0] || '/bot';

  let withoutPrefix = '';
  let matchedPrefix = '';
  const stripped = matchAndStripPrefix(text, effectivePrefixes);
  if (stripped && stripped.matched) {
    withoutPrefix = String(stripped.remainder || '').trim();
    matchedPrefix = String(stripped.prefix || '').toLowerCase();
  } else if (text.startsWith('/') || text.startsWith('!')) {
    withoutPrefix = text.slice(1).trim();
  } else {
    return { handled: false, strippedPrompt: '' };
  }

  if (!withoutPrefix) {
    if (matchedPrefix.includes('bot') || matchedPrefix.includes('admin')) {
      const headerNote = matchedPrefix.includes('admin')
        ? '✅ *Mode Admin Aktif* untuk chat ini (berlaku 24 jam).\n\n'
        : '';
      const sent = await sock.sendMessage(remoteJid, { text: headerNote + buildAdminTaskMenuText(cfg, cleanBotId) });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    return { handled: false, strippedPrompt: '' };
  }

  const [rawCmd, ...args] = withoutPrefix.split(/\s+/);
  let cmd = String(rawCmd || '').toLowerCase();
  let argStr = args.join(' ').trim();

  const ON_KEYWORDS = new Set(['on', 'aktif', 'aktifkan', 'nyala', 'nyalakan', '1', 'true']);
  const OFF_KEYWORDS = new Set(['off', 'mati', 'matikan', 'nonaktif', 'nonaktifkan', '0', 'false']);

  if ((cmd === 'bot' || cmd === 'admin') && args.length > 0) {
    const subFirst = String(args[0] || '').toLowerCase();
    if (!ON_KEYWORDS.has(subFirst) && !OFF_KEYWORDS.has(subFirst)) {
      cmd = subFirst;
      argStr = args.slice(1).join(' ').trim();
    }
  }

  const applyBotEnabledState = (nextEnabled, applyAllAccounts = false) => {
    const targetAccounts =
      applyAllAccounts && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    const updatedLabels = [];
    for (const acc of targetAccounts) {
      persistBotConfigPatch(acc.id, { enabled: nextEnabled ? 1 : 0 });
      updatedLabels.push(acc.name ? `${acc.name} (${acc.id})` : acc.id);
    }
    return updatedLabels;
  };

  if (cmd === 'login' || cmd === 'modeadmin' || cmd === 'aktivasi' || (cmd === 'mode' && /^admin\b/i.test(argStr))) {
    if (/\b(all|semua)\b/i.test(argStr) && typeof dbStore.listAccounts === 'function') {
      for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid);
    }
    grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
    const sent = await sock.sendMessage(remoteJid, {
      text: `✅ *Mode Admin Aktif* untuk chat ini selama 24 jam (tanpa perlu daftar nomor).\n• Ketik *menu* atau */bot* untuk membuka daftar tugas\n• Ketik */admin logout* untuk keluar dari mode Admin`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['setpin', 'pinadmin', 'setpassword', 'setpass', 'setsandi', 'password', 'sandi', 'setpasswordall'].includes(cmd)) {
    const newPin = String(argStr || '').trim();
    const applyAll = cmd === 'setpasswordall';
    if (!newPin) {
      const sent = await sock.sendMessage(remoteJid, {
        text: '⚠️ Masukkan password baru (minimal 4 karakter).\n• Akun ini saja: */admin setpassword sandi123*\n• Semua akun bot: */admin setpasswordall sandi123*'
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    if (newPin.length < 4) {
      const sent = await sock.sendMessage(remoteJid, { text: '⚠️ Password minimal *4 karakter* agar aman.' });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    const targets = applyAll && typeof dbStore.listAccounts === 'function'
      ? dbStore.listAccounts()
      : [{ id: cleanBotId, name: cfg?.store_name || cfg?.account_name || cleanBotId }];
    for (const acc of targets) {
      persistBotConfigPatch(acc.id, { admin_override_pin: newPin });
    }
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        `🔒 *Password Mode Admin Berhasil Diatur*${applyAll ? ` (Semua Akun: ${targets.length} akun)` : ''}`,
        `• Cara masuk mode Admin via chat: */admin ${newPin}*`,
        '• Atau ketik */admin* lalu balas dengan password tersebut.',
        '• Untuk menghapus password: */admin hapuspassword*'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['hapuspin', 'delpin', 'hapuspassword', 'delpassword', 'hapussandi', 'delsandi'].includes(cmd)) {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targets = isAll && typeof dbStore.listAccounts === 'function'
      ? dbStore.listAccounts()
      : [{ id: cleanBotId }];
    for (const acc of targets) {
      persistBotConfigPatch(acc.id, { admin_override_pin: '' });
    }
    const sent = await sock.sendMessage(remoteJid, {
      text: `🔓 Password aktivasi Admin dihapus${isAll ? ` pada ${targets.length} akun` : ''}. Nomor mana pun kini bisa langsung masuk dengan mengetik */admin*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['cekpassword', 'statuspassword', 'cekpin', 'statuspin'].includes(cmd)) {
    const curPin = getConfiguredAdminPassword(
      (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || cfg
    );
    const sent = await sock.sendMessage(remoteJid, {
      text: curPin
        ? `🔐 *Status Password Mode Admin:* AKTIF\n• Password saat ini: *${curPin}*\n• Ubah: */admin setpassword <baru>* | Hapus: */admin hapuspassword*`
        : '🔓 *Status Password Mode Admin:* BELUM DIATUR (bebas tanpa password)\n• Pasang password: */admin setpassword <sandi>*'
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'simpanadmin' || cmd === 'daftarkanadmin') {
    const targetNum = normalizePhoneNumber(argStr) || normalizePhoneNumber(senderPhone);
    if (!targetNum) {
      const sent = await sock.sendMessage(remoteJid, {
        text: '⚠️ Nomor telepon tidak terdeteksi. Gunakan format: *!bot simpanadmin 0812xxxx*'
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    const totalAdmins = updatePhoneListConfig(cleanBotId, 'admin_numbers', [{ phone: targetNum, name: '+' + targetNum }], 'add').length;
    const sent = await sock.sendMessage(remoteJid, {
      text: `✅ Nomor *${targetNum}* berhasil disimpan permanen ke *Daftar Admin* (Total: *${totalAdmins} nomor*).`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'logout' || cmd === 'keluaradmin') {
    if (/\b(all|semua)\b/i.test(argStr) && typeof dbStore.listAccounts === 'function') {
      for (const a of dbStore.listAccounts()) revokeDynamicAdminSession(a.id, senderPhone, remoteJid);
    }
    revokeDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
    adminMenuSessions.delete(cleanBotId + ':' + remoteJid);
    const sent = await sock.sendMessage(remoteJid, {
      text: '🔒 Sesi Admin sementara pada nomor ini telah diakhiri.'
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  const EXCLUSIVE_LOCK_FILE = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
  const setExclusiveAdminLock = (targetBotIds, activeKeys, enableLock) => {
    let lockData = {};
    try {
      if (fs.existsSync(EXCLUSIVE_LOCK_FILE)) {
        lockData = JSON.parse(fs.readFileSync(EXCLUSIVE_LOCK_FILE, 'utf8')) || {};
      }
    } catch (_) {}
    const cleanKeys = Array.from(new Set((activeKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
    for (const bId of targetBotIds) {
      if (enableLock) {
        lockData[bId] = { keys: cleanKeys, updatedAt: Date.now() };
        persistBotConfigPatch(bId, { enabled: 1, reply_target_mode: 'admin_only' });
      } else {
        delete lockData[bId];
        persistBotConfigPatch(bId, { reply_target_mode: 'customers_and_admin' });
      }
    }
    try {
      const dir = require('path').dirname(EXCLUSIVE_LOCK_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(EXCLUSIVE_LOCK_FILE, JSON.stringify(lockData, null, 2));
    } catch (_) {}
  };

  if (
    cmd === 'onlyme' ||
    cmd === 'khusus' ||
    cmd === 'khususadmin' ||
    cmd === 'adminonly' ||
    cmd === 'muteall' ||
    cmd === 'mute'
  ) {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targetAccounts =
      isAll && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    for (const acc of targetAccounts) {
      grantDynamicAdminSession(acc.id, senderPhone, remoteJid);
    }
    setExclusiveAdminLock(
      targetAccounts.map((a) => a.id),
      [remoteJid, senderPhone ? `${senderPhone}@s.whatsapp.net` : '', senderPhone],
      true
    );

    const labels = targetAccounts.map((a) => (a.name ? `${a.name} (${a.id})` : a.id));
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        '🔒 *Auto-Reply Dimatikan untuk Semua Nomor Kecuali Nomor Ini*',
        `• Akun aktif: ${labels.join(', ')}`,
        '• Pelanggan, grup & nomor lain tidak akan dibalas otomatis.',
        '• Ketik */admin semua* atau */admin normal* untuk mengaktifkan kembali balasan ke semua nomor.'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'semua' || cmd === 'normal' || cmd === 'buka' || cmd === 'public' || cmd === 'unmute') {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targetAccounts =
      isAll && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    setExclusiveAdminLock(targetAccounts.map((a) => a.id), [], false);
    const labels = targetAccounts.map((a) => (a.name ? `${a.name} (${a.id})` : a.id));
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        '🔓 *Auto-Reply Kembali Normal (Semua Nomor Aktif)*',
        `• Akun aktif: ${labels.join(', ')}`,
        '• Bot kembali melayani pelanggan dan admin sesuai pengaturan normal.'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'shortcut' || cmd === 'shortcuts' || cmd === 'pintasan' || cmd === 'carapintas') {
    const sent = await sock.sendMessage(remoteJid, { text: buildAdminShortcutsSection() });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'help' || cmd === 'menu' || cmd === 'menuadmin' || cmd === 'tugas' || cmd === 'opsitugas' || cmd === 'bantuan') {
    const sent = await sock.sendMessage(remoteJid, { text: buildAdminTaskMenuText(cfg, cleanBotId, displayPrefix) });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'status' || cmd === 'cekbot') {
    const freshCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const botActive = isConfigFlagEnabled(freshCfg?.enabled, true);
    const aiActive = isConfigFlagEnabled(freshCfg?.ai_enabled, false);
    const groupActive = isConfigFlagEnabled(freshCfg?.allow_group_reply, false);
    const pausedList = getActivePausedQueue(cleanBotId);

    const statusText = [
      `*Status Bot (${freshCfg?.account_name || cleanBotId})*`,
      `• Bot Auto-Reply: ${botActive ? 'AKTIF ✅' : 'NONAKTIF ⏸️'}`,
      `• AI Auto-Reply: ${aiActive ? 'AKTIF ✅' : 'NONAKTIF ⏸️'}`,
      `• Peran Bot: ${freshCfg?.bot_role_name || 'Customer Service'}`,
      `• Balas Grup: ${groupActive ? 'AKTIF ✅' : 'NONAKTIF ❌'}`,
      `• Mode Target: ${freshCfg?.reply_target_mode || 'customers_and_admin'}`,
      `• Chat Dijeda: ${pausedList.length} pelanggan`,
      `• Admin Pengirim: ${senderPhone || '-'}`
    ].join('\n');

    const sent = await sock.sendMessage(remoteJid, { text: statusText });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah langsung dengan prefix !bot / /bot: "!bot on", "!bot off", "!bot off all"
  if ((matchedPrefix.includes('bot') || matchedPrefix.includes('admin') || text.startsWith('/') || text.startsWith('!')) && (ON_KEYWORDS.has(cmd) || OFF_KEYWORDS.has(cmd))) {
    const turnOn = ON_KEYWORDS.has(cmd);
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const labels = applyBotEnabledState(turnOn, isAll);
    const sent = await sock.sendMessage(remoteJid, {
      text: turnOn
        ? `✅ Bot Auto-Reply berhasil *DIAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
        : `⏸️ Bot Auto-Reply berhasil *DINONAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah dengan sub-perintah bot: "!ai bot on", "!ai bot off", "!ai bot off all"
  if (cmd === 'bot') {
    const [subModeRaw, scopeRaw] = argStr.toLowerCase().split(/\s+/);
    const subMode = subModeRaw || '';
    const isAll = scopeRaw === 'all' || scopeRaw === 'semua';

    if (ON_KEYWORDS.has(subMode) || OFF_KEYWORDS.has(subMode)) {
      const turnOn = ON_KEYWORDS.has(subMode);
      const labels = applyBotEnabledState(turnOn, isAll);
      const sent = await sock.sendMessage(remoteJid, {
        text: turnOn
          ? `✅ Bot Auto-Reply berhasil *DIAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
          : `⏸️ Bot Auto-Reply berhasil *DINONAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    const currentCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const isBotCurrentlyOn = isConfigFlagEnabled(currentCfg?.enabled, true);
    const sent = await sock.sendMessage(remoteJid, {
      text: `Status Bot Auto-Reply saat ini: *${isBotCurrentlyOn ? 'AKTIF' : 'NONAKTIF'}*.\nGunakan *!bot on* atau *!bot off*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah khusus AI: "!ai on", "!ai off", "!bot ai on", "!bot ai off"
  if (cmd === 'ai' || (matchedPrefix.includes('ai') && (ON_KEYWORDS.has(cmd) || OFF_KEYWORDS.has(cmd)))) {
    const mode = cmd === 'ai' ? argStr.toLowerCase() : cmd;
    if (ON_KEYWORDS.has(mode)) {
      persistBotConfigPatch(cleanBotId, { ai_enabled: true, ai_mode: 'ai_only' });
      const sent = await sock.sendMessage(remoteJid, {
        text: `✅ AI Auto-Reply untuk *${cleanBotId}* berhasil *DIAKTIFKAN*.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    if (OFF_KEYWORDS.has(mode)) {
      persistBotConfigPatch(cleanBotId, { ai_enabled: false, ai_mode: 'manual' });
      const sent = await sock.sendMessage(remoteJid, {
        text: `⏸️ AI Auto-Reply untuk *${cleanBotId}* berhasil *DINONAKTIFKAN*.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    const currentCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const isCurrentlyOn = isConfigFlagEnabled(currentCfg?.ai_enabled, false);
    const sent = await sock.sendMessage(remoteJid, {
      text: `Status AI saat ini: *${isCurrentlyOn ? 'AKTIF' : 'NONAKTIF'}*.\nGunakan *${displayPrefix} ai on* atau *${displayPrefix} ai off*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'pause' || cmd === 'diam' || cmd === 'takeover' || cmd === 'jeda') {
    const argParts = argStr.split(/\s+/).filter(Boolean);
    const customMins = argParts.length >= 2 && /^\d+$/.test(argParts[1]) ? Math.max(1, parseInt(argParts[1], 10)) : 60;
    const targetArg = argParts[0] || '';
    const { phone, jid } = targetArg || quotedMsg
      ? extractTargetCustomerJid(targetArg, remoteJid, quotedMsg)
      : { phone: '', jid: '' };

    if (!phone || !jid) {
      const sent = await sock.sendMessage(remoteJid, {
        text: `⚠️ Masukkan nomor pelanggan yang ingin dijeda.\nContoh: *${displayPrefix} pause 0812xxxx* (jeda 60 menit) atau *${displayPrefix} pause 0812xxxx 30* (jeda 30 menit).`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    if (typeof dbStore.setHumanTakeover === 'function') {
      dbStore.setHumanTakeover(cleanBotId, jid, true, customMins);
    }

    const sent = await sock.sendMessage(remoteJid, {
      text: [
        `⏸️ Bot dijeda untuk pelanggan *${phone}* selama *${customMins} menit*.`,
        '',
        '*Cara mengaktifkan kembali:*',
        `• Ketik *${displayPrefix} resume ${phone}*`,
        '• Atau balas chat pelanggan tersebut langsung dari WhatsApp (otomatis aktif kembali)',
        `• Ketik *${displayPrefix} paused* untuk melihat daftar nomor dijeda & sisa waktunya`
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'resume' || cmd === 'lanjut' || cmd === 'unpause' || cmd === 'selesai' || cmd === 'aktifkanjeda') {
    const { phone, jid } = argStr || quotedMsg
      ? extractTargetCustomerJid(argStr, remoteJid, quotedMsg)
      : { phone: '', jid: '' };

    if (!phone || !jid) {
      const sent = await sock.sendMessage(remoteJid, {
        text: `⚠️ Masukkan nomor pelanggan yang ingin diaktifkan kembali.\nContoh: *${displayPrefix} resume 0812xxxx* atau ketik *${displayPrefix} paused* untuk melihat daftarnya.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    if (typeof dbStore.setHumanTakeover === 'function') {
      dbStore.setHumanTakeover(cleanBotId, jid, false);
    }

    const sent = await sock.sendMessage(remoteJid, {
      text: `▶️ Bot diaktifkan kembali untuk pelanggan *${phone}*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'paused' || cmd === 'listpause' || cmd === 'daftarjeda' || cmd === 'listjeda' || cmd === 'cekjeda') {
    const sent = await sock.sendMessage(remoteJid, {
      text: formatPausedListReport(cleanBotId, displayPrefix)
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'syncchat' || cmd === 'sinkronchat' || cmd === 'synchistory') {
    const subArg = String(argStr || '').trim().toLowerCase();
    if (!subArg) {
      const cur = historySyncSvc.getSyncProgress(cleanBotId);
      const sInfo = await sock.sendMessage(remoteJid, {
        text: [
          '*Sinkronisasi Riwayat Chat WhatsApp*',
          '• Status Terakhir: *' + cur.percent + '%* (' + cur.phase + ')',
          '',
          '*Pilihan Perintah:*',
          '• *' + displayPrefix + ' syncchat 7hari* — Tarik chat 7 hari yang lalu',
          '• *' + displayPrefix + ' syncchat 1bulan* — Tarik chat 1 bulan terakhir',
          '• *' + displayPrefix + ' syncchat semua* — Tarik semua riwayat chat',
          '• *' + displayPrefix + ' syncchat status* — Cek persentase proses'
        ].join('\n')
      });
      trackSentBotMessage(sInfo);
      return { handled: true, strippedPrompt: '' };
    }
    if (subArg === 'status' || subArg === 'cek' || subArg === 'persen') {
      const cur = historySyncSvc.getSyncProgress(cleanBotId);
      const sStat = await sock.sendMessage(remoteJid, {
        text: '📊 *Progres Sinkronisasi Chat (' + cur.rangeLabel + '): ' + cur.percent + '%*\n• Tahap: ' + cur.phase + '\n• Pesan Baru Tersimpan: *' + cur.insertedMessages + '*'
      });
      trackSentBotMessage(sStat);
      return { handled: true, strippedPrompt: '' };
    }
    const rInfo = historySyncSvc.normalizeSyncRange(subArg);
    historySyncSvc.triggerActiveHistoryPull(cleanBotId, sock, { range: rInfo.key }).catch(() => {});
    const p0 = historySyncSvc.getSyncProgress(cleanBotId);
    const sStart = await sock.sendMessage(remoteJid, {
      text: '🔄 *Sinkronisasi Chat (' + rInfo.label + ') Dimulai — ' + p0.percent + '%*\nKetik *' + displayPrefix + ' syncchat status* untuk memantau persentase.'
    });
    trackSentBotMessage(sStart);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'toko' || cmd === 'profiltoko' || cmd === 'datatoko') {
    const sent = await sock.sendMessage(remoteJid, { text: formatStoreProfileReport(cleanBotId, cfg) });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setnama' || cmd === 'setnamatoko') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setnama Muflih Print*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_name: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Nama toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setalamat') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setalamat Jl. Barawaja No. 19 Makassar*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_address: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Alamat toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setmaps') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setmaps https://maps.app.goo.gl/xxxx*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_maps_url: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Link Google Maps toko diperbarui.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setwa') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setwa 081234567890*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const norm = normalizePhoneNumber(argStr) || argStr;
    persistBotConfigPatch(cleanBotId, { store_wa_number: norm });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Nomor WhatsApp resmi toko diubah menjadi *${norm}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setweb') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setweb https://muflihprint.vercel.app*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_website: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Website toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setrekening' || cmd === 'setbank') {
    const parts = argStr.split('|').map((s) => s.trim());
    if (parts.length < 2) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Format: */bot setrekening BCA | 1234567890 | Muflih Print*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, {
      store_bank_name: parts[0] || '',
      store_account_number: parts[1] || '',
      store_account_holder: parts[2] || ''
    });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Rekening utama diubah menjadi *${parts[0]} ${parts[1]} a.n. ${parts[2] || '-'}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'rules' || cmd === 'autoreply' || cmd === 'listrules') {
    const s = await sock.sendMessage(remoteJid, { text: formatAutoReplyRulesReport(cleanBotId) });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'addrule' || cmd === 'tambahrule') {
    const sepIdx = argStr.indexOf('=>');
    if (sepIdx === -1) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Format: */bot addrule kata kunci => isi balasan*\nContoh: */bot addrule jam buka => Buka Senin-Sabtu 08.00 - 18.00 WITA*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const rawKw = argStr.slice(0, sepIdx).trim();
    const replyVal = argStr.slice(sepIdx + 2).trim();
    if (!rawKw || !replyVal) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Kata kunci dan isi balasan tidak boleh kosong.' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const isExact = /^exact\s*:/i.test(rawKw);
    const isDef = /^(?:default|fallback)$/i.test(rawKw);
    const cleanKw = rawKw.replace(/^exact\s*:/i, '').trim();
    const created = createBotRuleSafe(cleanBotId, {
      is_default: isDef ? 1 : 0,
      exact_keywords: !isDef && isExact ? cleanKw : '',
      contains_keywords: !isDef && !isExact ? cleanKw : '',
      reply: replyVal,
      is_active: 1
    });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Aturan Auto-Reply (#${created.id}) berhasil ditambahkan untuk *${rawKw}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'copyrules' || cmd === 'salinrules' || cmd === 'salinautoreply') {
    const modeArg = String(argStr || '').trim().toLowerCase().includes('gabung') ? 'merge' : 'replace';
    const summary = dbStore.copyAutoReplyToBots(dbStore.DEFAULT_BOT_ID || 'bot_utama', [cleanBotId], {
      mode: modeArg,
      includeConfig: true
    });
    const r = (summary.results && summary.results[0]) || { copied: 0, skipped: 0 };
    const sMsg = await sock.sendMessage(remoteJid, {
      text: [
        '✅ *Pengaturan Auto-Reply Berhasil Disalin*',
        '• Dari: *' + summary.source_name + '* (' + summary.source_bot_id + ')',
        '• Ke: *' + (r.name || cleanBotId) + '*',
        '• Mode: ' + (modeArg === 'merge' ? 'Gabungkan' : 'Timpa Semua'),
        '• Aturan Disalin: *' + r.copied + '* aturan'
      ].join('\n')
    });
    trackSentBotMessage(sMsg);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'sync' || cmd === 'syncsupabase' || cmd === 'sinkron' || cmd === 'sinkronisasi') {
    const waitSent = await sock.sendMessage(remoteJid, {
      text: '🔄 Memulai sinkronisasi data & foto produk dari Supabase ke database lokal...'
    });
    trackSentBotMessage(waitSent);
    try {
      const summaryText = await runSupabaseSyncForAdmin(cleanBotId, cfg, syncSupabaseFn, argStr || 'all');
      const okSent = await sock.sendMessage(remoteJid, {
        text: summaryText
      });
      trackSentBotMessage(okSent);
    } catch (err) {
      const errSent = await sock.sendMessage(remoteJid, {
        text: `❌ Gagal sinkronisasi Supabase: ${err.message}`
      });
      trackSentBotMessage(errSent);
    }
    return { handled: true, strippedPrompt: '' };
  }

  if(['admin','tambahadmin','hapusadmin','kecualikan','hapuskecualikan'].includes(cmd)){const qc=parseVcardContacts(quotedMsg);const ap=parsePhoneList(argStr).map(p=>({phone:p,name:'+'+p}));const tg=qc.length?qc:ap;if(!tg.length){const s=await sock.sendMessage(remoteJid,{text:'Lampirkan kontak, reply kartu kontak, atau ketik: *!bot admin 0812xxxx* / *!bot kecualikan 0812xxxx*'});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};}const isAdm=cmd.includes('admin');const isRem=cmd.startsWith('hapus');const fld=isAdm?'admin_numbers':'excluded_numbers';const lbl=isAdm?'Nomor Admin':'Nomor Dikecualikan';const tot=updatePhoneListConfig(cleanBotId,fld,tg,isRem?'remove':'add').length;const s=await sock.sendMessage(remoteJid,{text:(isRem?'🗑️ Dihapus dari *':'✅ Ditambahkan ke *')+lbl+'*: '+tg.map(t=>t.name+' ('+t.phone+')').join(', ')+'\nTotal '+lbl+': *'+tot+' nomor*.'});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};} if(['listadmin','daftaradmin','cekadmin','listkecualikan','daftarkecualikan','cekkecualikan','listnomor'].includes(cmd)){const md=cmd.includes('kecualikan')?'excluded':cmd.includes('admin')?'admin':'all';const s=await sock.sendMessage(remoteJid,{text:formatPhoneListReport(cleanBotId,md)});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};} if(['hapusadmin','deladmin','hapuskecualikan','delkecualikan','unexclude'].includes(cmd)){const ps=parsePhoneList(argStr);if(!ps.length){const s=await sock.sendMessage(remoteJid,{text:'Masukkan nomor yang ingin dihapus. Contoh: *!bot '+cmd+' 0812xxxx*'});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};}const isA=cmd.includes('admin');const lbl=isA?'Nomor Admin':'Nomor Dikecualikan';const res=removeNumbersFromListConfig(cleanBotId,isA?'admin_numbers':'excluded_numbers',ps);const txt=res.removed.length?'🗑️ Dihapus dari *'+lbl+'*: '+res.removed.join(', ')+'\nSisa '+lbl+': *'+res.remaining+' nomor*.':'⚠️ Nomor tidak ditemukan di daftar *'+lbl+'*.';const s=await sock.sendMessage(remoteJid,{text:txt});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};} return { handled: false, strippedPrompt: withoutPrefix };
}

// ============================================================================
// HANDLER UTAMA PESAN MASUK BAILEYS (messages.upsert)
// ============================================================================
const pendingRuleFollowups = new Map();
const pendingCustomerDebounce = new Map(); // conversationKey -> { timer, texts, msgs, ctx }
const recentAdminEscalations = new Map(); // conversationKey -> timestampMs

const CUSTOMER_MESSAGE_DEBOUNCE_MS = 3500;
const INDEFINITE_TAKEOVER_MINUTES = 525600; // 1 tahun (aktif terus sampai admin membalas langsung)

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
  incomingAt,
  aiResponder,
  syncSupabaseFn,
  ownBotPhone = ''
}) {
  const conversationKey = `${cleanBotId}:${remoteJid}`;
  const rules = typeof dbStore.getRules === 'function' ? dbStore.getRules(cleanBotId) : [];
  const aiEnabled = isConfigFlagEnabled(cfg.ai_enabled, false);
  const allMsgsToRead = Array.isArray(msgs) && msgs.length > 0 ? msgs : [msg];

  const markBatchAsRead = async () => {
    for (const itemMsg of allMsgsToRead) {
      await markIncomingAsRead(sock, cleanBotId, itemMsg);
    }
  };

  // Cek ulang status pengalihan admin terbaru (tetap aktif sampai admin membalas langsung)
  const currentlyPaused =
    !isAdmin && (isPaused || isCustomerAwaitingAdmin(cleanBotId, remoteJid, senderPhone));

  // Jika chat sudah dialihkan ke Admin dan tidak ada balasan dari bot:
  // 1. JANGAN kirim centang biru (markBatchAsRead tidak dipanggil)
  // 2. Matikan auto-reply sepenuhnya sampai Admin membalas langsung
  // 3. Teruskan pesan susulan pelanggan ke grup (yang akan dihapus otomatis saat Admin membalas)
  if (!isAdmin && currentlyPaused) {
    if (effectiveText) {
      await forwardToConfiguredGroups({
        sock,
        botId: cleanBotId,
        cfg,
        senderPhone,
        senderName,
        remoteJid,
        messageText: effectiveText,
        reason: 'Pesan Susulan Pelanggan (Menunggu Balasan Admin)',
        isEscalation: true
      });
      saveChatLogSafe({
        bot_id: cleanBotId,
        sender_jid: remoteJid,
        sender_number: senderPhone,
        sender_name: senderName,
        message: effectiveText,
        reply: '[Dialihkan ke Admin - Auto-Reply Nonaktif & Tanpa Centang Biru]',
        reply_source: 'forwarded_followup',
        handed_over: true,
        message_id: msgId,
        incoming_at: incomingAt
      });
    }
    return;
  }

  // Kirim centang biru terlebih dahulu sebelum memunculkan status "sedang mengetik"
  await markBatchAsRead();
  await new Promise((r) => setTimeout(r, 150));

  const stopTyping = startTypingIndicator(cleanBotId, remoteJid, 800);
  try {
    // 6. Cek follow-up aturan manual jika sedang menunggu jawaban lanjutan
    const pendingRule = pendingRuleFollowups.get(conversationKey);
    if (pendingRule && effectiveText) {
      pendingRuleFollowups.delete(conversationKey);
      const followupMatch = matchRuleFollowup(pendingRule, effectiveText);
      if (followupMatch && followupMatch.matched) {
        const sent = await sock.sendMessage(
          remoteJid,
          { text: followupMatch.reply_text },
          { quoted: msg }
        );
        trackSentBotMessage(sent);

        if (followupMatch.pause_bot && !isAdmin) {
          if (typeof dbStore.setHumanTakeover === 'function') {
            dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
          }
          recentAdminEscalations.set(conversationKey, Date.now());
          await forwardToConfiguredGroups({
            sock,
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
    if (hasDynamicAdmin && !isRegisteredAdmin && /^(?:keluar\s+(?:dari\s+)?(?:mode\s+)?admin|logout\s+admin|nonaktifkan\s+admin)[.!?]*$/i.test(trimmedAdminText)) {
      revokeDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
      adminMenuSessions.delete(conversationKey);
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

    if (
      !isPurchaseInputIntent &&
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
          const sent = await sendBotText(cleanBotId, remoteJid, calcReply, {
            cfg,
            quotedMsg: msg,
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

        const baseRefRules = buildRulesReferenceContext(rules, senderRole, cfg, senderName, senderPhone);
        const referenceRulesText = isAdmin ? [baseRefRules, cashierSvc.getCashierAiInstructionNote()].filter(Boolean).join('\n\n') : baseRefRules;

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

          if (replyText.includes('[SKIP_ADMIN_MODE]')) {
            return;
          }

          const escalateTagRegex = /\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi;
          const shouldPause = escalateTagRegex.test(replyText);
          replyText = replyText.replace(escalateTagRegex, '').trim();
          const actionOutcome = await executeAiActionTags(cfg, replyText, isAdmin, {
            botId: cleanBotId,
            remoteJid,
            senderPhone,
            senderName
          });
          replyText = actionOutcome.text;

          if (replyText || actionOutcome.images.length > 0) {
            let sent = null;
            if (replyText) {
              sent = await sendBotText(cleanBotId, remoteJid, replyText, {
                cfg,
                quotedMsg: msg,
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

            if (actionOutcome.images.length > 0) {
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
            }

            // Jika dialihkan ke Admin: matikan auto-reply berikutnya sampai Admin membalas langsung,
            // tetapi pesan ini tetap centang biru karena masih mendapat balasan dari bot
            if (shouldPause && !isAdmin) {
              if (typeof dbStore.setHumanTakeover === 'function') {
                dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
              }
              recentAdminEscalations.set(conversationKey, Date.now());
              await forwardToConfiguredGroups({
                sock,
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

    // 8. Evaluasi aturan Auto-Reply manual (fallback / mode rules_only)
    const matchedRule = effectiveText
      ? matchAutoReplyRule(rules, effectiveText, senderRole, {
          allowDefault: !currentlyPaused
        })
      : null;

    const rawRuleReply = matchedRule
      ? String(matchedRule.reply || matchedRule.reply_text || '').trim()
      : '';

    if (matchedRule && rawRuleReply) {
      const ruleReply = applyReplyVariables(
        rawRuleReply,
        { nama: senderName, nomor: senderPhone },
        cfg
      );
      const sent = await sendBotText(cleanBotId, remoteJid, ruleReply, {
        cfg,
        quotedMsg: msg,
        isAdminContext: isAdmin
      });
      trackSentBotMessage(sent);

      if (matchedRule.expects_followup && matchedRule.followup_reply) {
        pendingRuleFollowups.set(conversationKey, matchedRule);
      }

      if (matchedRule.pause_bot && !isAdmin) {
        if (typeof dbStore.setHumanTakeover === 'function') {
          dbStore.setHumanTakeover(cleanBotId, remoteJid, true, INDEFINITE_TAKEOVER_MINUTES);
        }
        recentAdminEscalations.set(conversationKey, Date.now());
        await forwardToConfiguredGroups({
          sock,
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
    }
  } finally {
    await stopTyping();
  }
}

function parseGroupTargets(raw){if(!raw)return[];if(Array.isArray(raw))return raw.map(it=>{if(typeof it==='object'&&it!==null){if(it.enabled===false)return null;const jid=String(it.group_jid||it.jid||'').trim();if(!jid)return null;const tr=Array.isArray(it.triggers)?it.triggers.map(t=>String(t||'').trim().toLowerCase()).filter(Boolean):['semua'];return{group_jid:jid,triggers:tr.length?tr:['semua']};}const s=String(it||'').trim();return s?{group_jid:s,triggers:['semua']}:null;}).filter(Boolean);const str=String(raw).trim();if(!str)return[];if(str.startsWith('[')&&str.endsWith(']')){try{const p=JSON.parse(str);if(Array.isArray(p))return parseGroupTargets(p);}catch(_){}}return str.split(/[\n,;]+/).map(s=>s.trim()).filter(Boolean).map(jid=>({group_jid:jid,triggers:['semua']}));}

function extractMessageTextAndMedia(rawMessage) {
  const content = unwrapMessageContent(rawMessage) || {};
  const text = String(
    content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      content.documentMessage?.caption ||
      content.buttonsResponseMessage?.selectedDisplayText ||
      content.listResponseMessage?.title ||
      content.templateButtonReplyMessage?.selectedDisplayText ||
      ''
  ).trim();

  const ctxInfo = content.extendedTextMessage?.contextInfo || content.imageMessage?.contextInfo || content.documentMessage?.contextInfo || content.videoMessage?.contextInfo || content.audioMessage?.contextInfo || null; const quotedMsg = ctxInfo?.quotedMessage || null; const quotedStanzaId = String(ctxInfo?.stanzaId || '').trim(); const quotedParticipant = String(ctxInfo?.participant || '').trim();

  let mediaType = '';
  if (content.imageMessage) mediaType = 'image';
  else if (content.documentMessage) mediaType = 'document';
  else if (content.audioMessage) mediaType = 'audio';
  else if (content.videoMessage) mediaType = 'video';

  return { content, text, quotedMsg, quotedStanzaId, quotedParticipant, mediaType };
}

function saveChatLogSafe(payload) {
  const tsIso = new Date().toISOString();
  const botId = payload.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama';
  const senderJid = String(payload.sender_jid || payload.sender || '').trim();
  const senderNumber =
    normalizePhone(payload.sender_number || senderJid.split('@')[0]) ||
    String(payload.sender || '').trim();

  try {
    if (typeof dbStore.insertLog === 'function') {
      dbStore.insertLog(botId, {
        sender_jid: senderJid,
        sender_number: senderNumber,
        sender_name: String(payload.sender_name || (senderNumber ? `+${senderNumber}` : '')),
        incoming: String(payload.message || ''),
        reply: String(payload.reply || ''),
        log_type: String(payload.reply_source || 'bot_reply'),
        handed_over: payload.handed_over ? 1 : 0,
        message_id: payload.message_id || null,
        reply_message_id: payload.reply_message_id || null,
        incoming_at: payload.incoming_at || tsIso,
        created_at: payload.created_at || tsIso
      });
    }
  } catch (err) {
    console.error(`[LOG][${botId}] Gagal menyimpan chat log:`, err.message);
  }
}

const groupSubjectCache = new Map();
async function isTransferOnlyGroup(sock, botId, groupJid) {
  const envTf = String(process.env.WA_TRANSFER_GROUP_JID || '').trim();
  if (envTf && (groupJid === envTf || groupJid.startsWith(envTf.split('@')[0] + '@'))) return true;
  let subj = groupSubjectCache.get(groupJid);
  if (subj === undefined) {
    subj = '';
    try {
      if (typeof listJoinedGroups === 'function') {
        const grps = (await listJoinedGroups(botId)) || [];
        const hit = grps.find((g) => g && g.jid === groupJid);
        if (hit && hit.subject) subj = String(hit.subject);
      }
      if (!subj && sock && typeof sock.groupMetadata === 'function') {
        const meta = await sock.groupMetadata(groupJid);
        if (meta && meta.subject) subj = String(meta.subject);
      }
    } catch (_) {}
    groupSubjectCache.set(groupJid, subj);
  }
  return /(?:bukti|tf|transfer|pembayaran)/i.test(subj);
}

function matchesGroupTargetTrigger(triggers,ctx={}){const list=Array.isArray(triggers)?triggers.map(t=>String(t||'').trim().toLowerCase()).filter(Boolean):['semua'];if(!list.length||list.includes('semua')||list.includes('all'))return true;const hay=((ctx.reason||'')+' '+(ctx.messageText||'')).toLowerCase();for(const tr of list){if(tr==='bukti_transfer'&&(ctx.isTransferAlert||/(?:bukti|transfer|\btf\b|pembayaran|bayar)/i.test(hay)))return true;if(tr==='eskalasi_admin'&&(ctx.isEscalation||/(?:alihkan|eskalasi|admin|takeover|bantuan|susulan)/i.test(hay)))return true;if(tr==='pesanan'&&/(?:pesan|order|undangan|cetak|cetakan|beli)/i.test(hay))return true;if(tr==='komplain'&&/(?:komplain|keluh|kendala|rusak|salah|revisi|kecewa|batal)/i.test(hay))return true;if(hay.includes(tr))return true;}return false;}
const ESCALATED_GROUP_FORWARDS_FILE=require('path').join(__dirname,'..','..','data','escalated-group-forwards.json');let escalatedGroupForwardsCache=null;
function loadEscalatedGroupForwards(){if(escalatedGroupForwardsCache)return escalatedGroupForwardsCache;try{if(fs.existsSync(ESCALATED_GROUP_FORWARDS_FILE)){escalatedGroupForwardsCache=JSON.parse(fs.readFileSync(ESCALATED_GROUP_FORWARDS_FILE,'utf8'))||{};return escalatedGroupForwardsCache;}}catch(_){}escalatedGroupForwardsCache={};return escalatedGroupForwardsCache;}
function saveEscalatedGroupForwards(){if(!escalatedGroupForwardsCache)return;try{const dir=require('path').dirname(ESCALATED_GROUP_FORWARDS_FILE);if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(ESCALATED_GROUP_FORWARDS_FILE,JSON.stringify(escalatedGroupForwardsCache,null,2));}catch(e){console.warn('[ESCALATION_STORE]',e.message);}}
function getEscalationCustomerKeys(botId,remoteJid,senderPhone=''){const keys=new Set();const cleanJid=String(remoteJid||'').trim();let cleanPhone=normalizePhoneNumber(senderPhone||(!cleanJid.endsWith('@lid')?cleanJid.split('@')[0]:''));if(!cleanPhone&&cleanJid.endsWith('@lid')){const lid=cleanJid.split('@')[0].split(':')[0].replace(/\D/g,'');cleanPhone=lookupStoredPhoneForLid(botId,lid)||'';}try{const _db=dbStore.db||(typeof dbStore.getDb==='function'?dbStore.getDb():null);if(_db){if(cleanJid&&!cleanPhone){const r=_db.prepare('SELECT sender_number FROM wa_logs WHERE bot_id=? AND sender_jid=? AND sender_number!="" ORDER BY id DESC LIMIT 1').get(botId,cleanJid);if(r?.sender_number)cleanPhone=normalizePhoneNumber(r.sender_number);}if(cleanPhone){const rows=_db.prepare('SELECT DISTINCT sender_jid FROM wa_logs WHERE bot_id=? AND sender_number=? AND sender_jid!="" LIMIT 5').all(botId,cleanPhone);for(const rw of rows)if(rw?.sender_jid)keys.add(botId+':'+rw.sender_jid);}}}catch(_){}if(cleanJid)keys.add(botId+':'+cleanJid);if(cleanPhone){keys.add(botId+':phone:'+cleanPhone);keys.add(botId+':'+cleanPhone+'@s.whatsapp.net');}return Array.from(keys);}
function recordEscalatedGroupForwardMessage(botId,remoteJid,senderPhone,groupJid,sentMsg){if(!sentMsg?.key?.id||!groupJid)return;const store=loadEscalatedGroupForwards();const keys=getEscalationCustomerKeys(botId,remoteJid,senderPhone);const entry={groupJid,key:{remoteJid:sentMsg.key.remoteJid||groupJid,fromMe:true,id:sentMsg.key.id},sentAt:Date.now()};for(const k of keys){if(!Array.isArray(store[k]))store[k]=[];if(!store[k].some(it=>it?.key?.id===entry.key.id))store[k].push(entry);}saveEscalatedGroupForwards();}
function isCustomerAwaitingAdmin(botId,remoteJid,senderPhone=''){if(typeof dbStore.isHumanTakeoverActive==='function'&&dbStore.isHumanTakeoverActive(botId,remoteJid))return true;const store=loadEscalatedGroupForwards();return getEscalationCustomerKeys(botId,remoteJid,senderPhone).some(k=>Array.isArray(store[k])&&store[k].length>0);}
async function revokeEscalatedGroupForwardsForCustomer(sock,botId,remoteJid,senderPhone=''){const store=loadEscalatedGroupForwards();const keys=getEscalationCustomerKeys(botId,remoteJid,senderPhone);const toDel=new Map();for(const k of keys){for(const it of(Array.isArray(store[k])?store[k]:[]))if(it?.key?.id&&!toDel.has(it.key.id))toDel.set(it.key.id,it);delete store[k];}if(toDel.size>0)saveEscalatedGroupForwards();const activeSock=sock||sessions.get(botId)?.sock;let n=0;for(const it of toDel.values()){try{if(activeSock)await activeSock.sendMessage(it.groupJid,{delete:it.key});else if(typeof revokeBotMessageById==='function')await revokeBotMessageById(botId,it.key.id);if(deletedBotMessageIds instanceof Set)deletedBotMessageIds.add(it.key.id);n++;await new Promise(r=>setTimeout(r,200));}catch(e){console.warn('[ESCALATION_REVOKE]',e.message);}}return n;}
async function forwardToConfiguredGroups(opts){const sock=opts?.sock,botId=opts?.botId,cfg=opts?.cfg||{},senderPhone=opts?.senderPhone||'',senderName=opts?.senderName||'',remoteJid=opts?.remoteJid||'',messageText=opts?.messageText||'',reason=opts?.reason||'',isEscalation=Boolean(opts?.isEscalation);const isTransferAlert=Boolean(opts?.isTransfer)||/(?:bukti\s*tf|bukti\s*transfer|transfer)/i.test(reason);const targets=parseGroupTargets(cfg.group_forward_targets);if(!targets.length||!sock)return;const header=[(isTransferAlert?'💳 *Notifikasi Bukti Transfer (':'📩 *Chat Dialihkan ke Admin (')+botId+')*',reason?'• Keterangan: '+reason:'','• Nama: '+(senderName||'-'),'• Nomor: '+(senderPhone||remoteJid),senderPhone?'• Link WA: https://wa.me/'+senderPhone:'','• Pesan:\n'+(messageText||'(Lampiran Media)'),'\n🗑️ _Pesan ini akan otomatis dihapus untuk semua orang setelah Admin membalas chat pelanggan._'].filter(Boolean).join('\n');const pathMod=require('path'),uploadsDir=pathMod.join(__dirname,'..','..','uploads'),mediaUrl=opts?.mediaUrl||'',diskPath=mediaUrl?pathMod.join(uploadsDir,pathMod.basename(mediaUrl)):'',hasFile=diskPath&&fs.existsSync(diskPath);for(const te of targets){if(typeof te==='object'&&te&&te.enabled===false)continue;const targetJid=typeof te==='string'?te:te.group_jid,tt=typeof te==='object'&&te?(Array.isArray(te.triggers)&&te.triggers.length?te.triggers:(te.trigger?[te.trigger]:['semua'])):['semua'];if(!matchesGroupTargetTrigger(tt,{isTransferAlert,isEscalation,reason,messageText}))continue;const norm=targetJid.includes('@')?targetJid:targetJid+'@g.us';if(!isTransferAlert&&isEscalation&&await isTransferOnlyGroup(sock,botId,norm))continue;try{let sent=null;if(hasFile&&String(opts.mediaType)==='image')sent=await sock.sendMessage(norm,{image:fs.readFileSync(diskPath),caption:header});else if(hasFile)sent=await sock.sendMessage(norm,{document:fs.readFileSync(diskPath),mimetype:'application/pdf',fileName:opts.fileName||'bukti-transfer.pdf',caption:header});else sent=await sock.sendMessage(norm,{text:header});trackSentBotMessage(sent);if(sent?.key?.id&&(remoteJid||senderPhone))recordEscalatedGroupForwardMessage(botId,remoteJid,senderPhone,norm,sent);}catch(e){console.warn('[FORWARD]',e.message);}}}
async function handleDirectAdminIntervention(sock,cleanBotId,remoteJid,identity,fromQueueEvent=false){const customerPhone=identity?.senderNumber||normalizePhoneNumber(remoteJid);recentAdminEscalations.delete(cleanBotId+':'+remoteJid);if(!fromQueueEvent&&typeof dbStore.setHumanTakeover==='function'){dbStore.setHumanTakeover(cleanBotId,remoteJid,false,525600,true);if(customerPhone)dbStore.setHumanTakeover(cleanBotId,customerPhone+'@s.whatsapp.net',false,525600,true);for(const k of getEscalationCustomerKeys(cleanBotId,remoteJid,customerPhone)){const rawK=k.slice(cleanBotId.length+1);if(rawK&&!rawK.startsWith('phone:'))dbStore.setHumanTakeover(cleanBotId,rawK,false,525600,true);}}const cnt=await revokeEscalatedGroupForwardsForCustomer(sock,cleanBotId,remoteJid,customerPhone);if(cnt>0)console.log('[ESCALATION_RESOLVED]['+cleanBotId+'] '+cnt+' pesan grup dihapus untuk semua orang.');}
if(typeof dbStore.onAdminQueueResolved==='function'){dbStore.onAdminQueueResolved((bId,jid,ph)=>{handleDirectAdminIntervention(null,bId,jid,{senderNumber:ph},true).catch(()=>{});});}
function recordDirectAdminReply(cleanBotId,remoteJid,identity,tsSec,seq,batchToken){const store=loadDirectAdminReplyCache(),keys=buildChatLookupKeys(cleanBotId,remoteJid,identity);let ch=false;for(const k of keys){const prev=store[k];if(!prev||tsSec>prev.tsSec||(tsSec===prev.tsSec&&seq>=(prev.seq||0))){store[k]={tsSec,seq,batchToken};ch=true;}}if(ch)saveDirectAdminReplyCache();const deb=pendingCustomerDebounce.get(cleanBotId+':'+remoteJid);if(deb&&tsSec>=Number(deb.latestMsgTsSec||0)){clearTimeout(deb.timer);pendingCustomerDebounce.delete(cleanBotId+':'+remoteJid);}}
const pathModOffline = require('path');
const OFFLINE_ADMIN_REPLY_FILE = pathModOffline.join(__dirname, '..', '..', 'data', 'offline-admin-replies.json');
const OFFLINE_MAX_AGE_SEC = 24 * 3600;
const OFFLINE_SETTLE_DELAY_MS = 5000;
let directAdminReplyCache = null;
function toUnixSecSafe(ts) { if (!ts) return 0; if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts); if (typeof ts === 'object') { if (typeof ts.toNumber === 'function') return toUnixSecSafe(ts.toNumber()); if (typeof ts.low === 'number') return toUnixSecSafe(ts.low); } const n = Number(ts); return Number.isFinite(n) && n > 0 ? (n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)) : 0; }
function loadDirectAdminReplyCache() { if (directAdminReplyCache) return directAdminReplyCache; try { if (fs.existsSync(OFFLINE_ADMIN_REPLY_FILE)) { directAdminReplyCache = JSON.parse(fs.readFileSync(OFFLINE_ADMIN_REPLY_FILE, 'utf8')) || {}; return directAdminReplyCache; } } catch (_) {} directAdminReplyCache = {}; return directAdminReplyCache; }
function saveDirectAdminReplyCache() { if (!directAdminReplyCache) return; try { const dir = pathModOffline.dirname(OFFLINE_ADMIN_REPLY_FILE); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); const cutoffSec = Math.floor(Date.now() / 1000) - 7 * 86400; for (const [k, v] of Object.entries(directAdminReplyCache)) { if (!v || Number(v.tsSec || 0) < cutoffSec) delete directAdminReplyCache[k]; } fs.writeFileSync(OFFLINE_ADMIN_REPLY_FILE, JSON.stringify(directAdminReplyCache)); } catch (_) {} }
function wasMessageSentByBot(cleanBotId, msgId) { if (!msgId) return false; if (isBotSentMessage(msgId)) return true; if (deletedBotMessageIds && deletedBotMessageIds.has(msgId)) return true; const hist = (sentBotMessagesHistory && sentBotMessagesHistory.get(cleanBotId)) || []; if (hist.some((h) => h && h.id === msgId)) return true; try { const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null); if (_db) { const row = _db.prepare('SELECT 1 FROM wa_logs WHERE bot_id = ? AND reply_message_id = ? LIMIT 1').get(cleanBotId, msgId); if (row) return true; } } catch (_) {} return false; }
function buildChatLookupKeys(cleanBotId, remoteJid, identity) { const keys = new Set(); if (remoteJid) keys.add(cleanBotId + ':' + remoteJid); if (!identity?.isGroup) { if (identity?.canonicalId) keys.add(cleanBotId + ':' + identity.canonicalId); if (identity?.senderNumber) keys.add(cleanBotId + ':phone:' + identity.senderNumber); } return Array.from(keys); }
function isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, seq = -1, batchToken = '') { if (!msgTsSec || msgTsSec <= 0) return false; const store = loadDirectAdminReplyCache(); const keys = buildChatLookupKeys(cleanBotId, remoteJid, identity); for (const k of keys) { const rec = store[k]; if (!rec) continue; if (rec.tsSec > msgTsSec) return true; if (rec.tsSec === msgTsSec && batchToken && rec.batchToken === batchToken && rec.seq > seq) return true; } return false; }
async function handleIncomingMessagesUpsert(depsOrBotId, upsertPayload) {
  const isDepsObj =
    depsOrBotId &&
    typeof depsOrBotId === 'object' &&
    !Array.isArray(depsOrBotId) &&
    (depsOrBotId.sock || depsOrBotId.botId);

  const deps = isDepsObj ? depsOrBotId : {};
  const cleanBotId = String(
    (isDepsObj ? deps.botId : depsOrBotId) || dbStore.DEFAULT_BOT_ID || 'bot_utama'
  ).trim();
  const sock = deps.sock || sessions.get(cleanBotId)?.sock;
  const processMediaMessage =
    typeof deps.processMediaMessage === 'function'
      ? deps.processMediaMessage
      : defaultProcessMediaMessage;
  const syncSupabaseFn = deps.syncSupabaseFn || null;
  const aiResponder =
    typeof deps.generateAIReply === 'function' ? deps.generateAIReply : generateAIReply;

  if (!sock) return;

  const messages = Array.isArray(upsertPayload?.messages)
    ? upsertPayload.messages
    : Array.isArray(upsertPayload)
      ? upsertPayload
      : [];

  if (messages.length === 0) return;
  const isHistoryAppend = upsertPayload?.type === 'append';

  const account =
    typeof dbStore.getAccountById === 'function'
      ? dbStore.getAccountById(cleanBotId)
      : { id: cleanBotId, enabled: true };

  if (!account) return;

  const rawCfg =
    typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) || {} : {};
  const cfg =
    typeof dbStore.getEffectiveStoreConfig === 'function'
      ? dbStore.getEffectiveStoreConfig(rawCfg)
      : rawCfg;

  const isBotActive =
    isConfigFlagEnabled(account.enabled, true) && isConfigFlagEnabled(cfg.enabled, true);

  const adminNumbers = parsePhoneList(cfg.admin_numbers);
  const excludedNumbers = parsePhoneList(cfg.excluded_numbers);
  const whitelistNumbers = parsePhoneList(cfg.whitelist_numbers);
  const ownBotPhone = normalizePhoneNumber(String(sock?.user?.id || '').split(':')[0]);
  const ownBotLid = String(sock?.user?.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  if (ownBotLid && ownBotPhone && typeof registerLidPhonePair === 'function') {
    registerLidPhonePair(cleanBotId, ownBotLid, ownBotPhone);
  }

  // Pre-scan pesan keluar (fromMe) yang dikirim Admin langsung (bukan oleh bot):
  // -> Hapus untuk semua orang pesan terusan di grup & aktifkan kembali auto-reply
  const batchToken = Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  for (let preIdx = 0; preIdx < messages.length; preIdx++) {
    const preMsg = messages[preIdx];
    if (!preMsg?.message || !preMsg.key?.fromMe) continue;
    const preJid = String(preMsg.key?.remoteJid || '').trim();
    if (!preJid || preJid === 'status@broadcast' || preJid.endsWith('@newsletter')) continue;
    const preId = String(preMsg.key?.id || '').trim();
    const preEx = extractMessageTextAndMedia(preMsg.message);
    const preVcards = parseVcardContacts(preMsg.message);
    const selfCmd = matchAndStripPrefix(
      preEx.text,
      cfg.admin_command_prefix || '!ai, /ai, !bot, /bot'
    );
    const isSelfChat = ownBotPhone && normalizePhoneNumber(preJid) === ownBotPhone;
    if ((selfCmd && selfCmd.matched) || (isSelfChat && preVcards.length)) continue;
    if (wasMessageSentByBot(cleanBotId, preId)) continue;

    const preIdentity = resolveSenderIdentity(cleanBotId, preMsg);
    const preTsSec = toUnixSecSafe(preMsg?.messageTimestamp) || Math.floor(Date.now() / 1000);
    recordDirectAdminReply(cleanBotId, preJid, preIdentity, preTsSec, preIdx, batchToken);

    if (!preIdentity.isGroup && !preMsg.message?.protocolMessage) {
      await handleDirectAdminIntervention(sock, cleanBotId, preJid, preIdentity);
    }

    if (preId && typeof dbStore.markMessagesProcessed === 'function') {
      dbStore.markMessagesProcessed(cleanBotId, [preId]);
    }
  }

  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    const rawMsgTsSec = toUnixSecSafe(msg?.messageTimestamp);
    const incomingAt =
      rawMsgTsSec > 0 ? new Date(rawMsgTsSec * 1000).toISOString() : new Date().toISOString();
    try {
      if (!msg?.message) {
        if (msg?.messageStubType) {
          console.warn('[MSG_STUB][' + cleanBotId + '] Pesan masuk belum terdekripsi (stubType=' + msg.messageStubType + ') dari ' + (msg.key?.remoteJid || '-'));
        }
        continue;
      }

      const msgId = String(msg.key?.id || '').trim();
      if (isBotSentMessage(msgId)) continue;
      if (msgId && typeof dbStore.hasProcessedMessage === 'function') {
        if (dbStore.hasProcessedMessage(cleanBotId, msgId)) continue;
      }

      const remoteJid = String(msg.key?.remoteJid || '').trim();
      if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
        continue;
      }

      const isFromMe = Boolean(msg.key?.fromMe);
      const { content, text, quotedMsg, mediaType } = extractMessageTextAndMedia(msg.message);
      const attachedContacts = parseVcardContacts(msg.message);
      if (!text && !mediaType && !attachedContacts.length) continue;

      let isSelfAdminCommand = false;
      try {
        const autoFwdSvc = require('../services/autoForwardGroupService');
        const autoFwdRes = await autoFwdSvc.handleIncomingMessage({
          botId: typeof cleanBotId !== 'undefined' ? cleanBotId : 'default',
          sock,
          msg,
          cfg: typeof cfg !== 'undefined' ? cfg : {},
          isHistoryAppend: Boolean(typeof isHistoryAppend !== 'undefined' ? isHistoryAppend : false)
        });
        if (autoFwdRes && autoFwdRes.handled) {
          continue;
        }
      } catch (autoFwdErr) {
        console.warn('[autoForwardGroupService] warning:', autoFwdErr?.message || autoFwdErr);
      }
      try {
        const groupTfSvc = require('../services/groupTransferService');
        const groupTfRes = await groupTfSvc.handleIncomingMessage({
          botId: typeof cleanBotId !== 'undefined' ? cleanBotId : 'default',
          sock,
          msg,
          cfg: typeof cfg !== 'undefined' ? cfg : {},
          isHistoryAppend: Boolean(typeof isHistoryAppend !== 'undefined' ? isHistoryAppend : false)
        });
        if (groupTfRes && groupTfRes.handled) {
          continue;
        }
      } catch (gtfMsgErr) {
        console.warn('[groupTransferService] messageHandler warning:', gtfMsgErr?.message || gtfMsgErr);
      }
      const _earlyAge = rawMsgTsSec > 0 ? Math.max(0, Math.floor(Date.now() / 1000) - rawMsgTsSec) : 0;
      if (isHistoryAppend && _earlyAge > 900) {
        await historySyncSvc.syncSingleHistoricalMessage(cleanBotId, sock, msg);
        continue;
      }

      if (isFromMe) {
        if (mediaType === 'image' && remoteJid.endsWith('@s.whatsapp.net')) {
          const _si = await extractIncomingImageAttachment(cleanBotId, msg);
          const _su = _si?.base64
            ? saveImageBufferToLocal(
                Buffer.from(_si.base64, 'base64'),
                _si.mimeType,
                'admin_out'
              )
            : '';
          if (_su) {
            if (msgId && typeof dbStore.markMessagesProcessed === 'function') {
              dbStore.markMessagesProcessed(cleanBotId, [msgId]);
            }
            const _tp = normalizePhoneNumber(remoteJid) || remoteJid;
            saveChatLogSafe({
              bot_id: cleanBotId,
              sender_jid: remoteJid,
              sender_number: _tp,
              sender_name: lookupContactLabel(cleanBotId, _tp) || _tp,
              message: '',
              reply: formatMessageWithImages(text, [_su]),
              reply_source: 'admin_manual_image',
              message_id: msgId,
              incoming_at: incomingAt
            });
            continue;
          }
        }
        if (!isConfigFlagEnabled(cfg.allow_self_command, true)) continue;
        const selfMatch = matchAndStripPrefix(
          text,
          cfg.admin_command_prefix || '!ai, /ai, !bot, /bot'
        );
        const remoteLidDigits = remoteJid.endsWith('@lid') ? remoteJid.split('@')[0].split(':')[0].replace(/\D/g, '') : '';
        const isSelfNum = Boolean(
          (ownBotPhone && normalizePhoneNumber(remoteJid) === ownBotPhone) ||
          (ownBotLid && remoteLidDigits && remoteLidDigits === ownBotLid)
        );
        if ((!selfMatch || !selfMatch.matched) && !(isSelfNum && attachedContacts.length)) {
          continue;
        }
        isSelfAdminCommand = true;
      }

      const identity = resolveSenderIdentity(cleanBotId, msg);
      const isGroup = identity.isGroup;
      const senderPhone = isSelfAdminCommand
        ? ownBotPhone || identity.senderNumber
        : identity.senderNumber;
      const rawMsgPush = !isFromMe ? String(msg.pushName || '').trim() : '';
      const validWaPush =
        rawMsgPush && !/^(admin|pelanggan|kak)$/i.test(rawMsgPush) ? rawMsgPush : '';
      let senderName = validWaPush || identity.senderName;

      if (!isFromMe && !isGroup && (senderPhone || remoteJid)) {
        try {
          const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
          if (_db) {
            const _cols = _db.prepare('PRAGMA table_info(wa_contacts)').all().map((c) => c.name);
            if (_cols.length) {
              const _wCol = _cols.includes('phone') && senderPhone ? 'phone' : 'jid';
              const _wVal = _wCol === 'phone' ? senderPhone : remoteJid;
              const _ex = _db
                .prepare('SELECT name FROM wa_contacts WHERE bot_id = ? AND ' + _wCol + ' = ?')
                .get(cleanBotId, _wVal);
              if (validWaPush && !validWaPush.startsWith('+')) {
                if (!_ex) {
                  const _m = {
                    bot_id: cleanBotId,
                    jid: remoteJid,
                    phone: senderPhone,
                    number: senderPhone,
                    name: validWaPush,
                    push_name: validWaPush,
                    source: 'wa_pushname',
                    updated_at: new Date().toISOString()
                  };
                  const _uc = _cols.filter((c) => Object.prototype.hasOwnProperty.call(_m, c));
                  _db
                    .prepare(
                      'INSERT OR IGNORE INTO wa_contacts (' +
                        _uc.join(',') +
                        ') VALUES (' +
                        _uc.map(() => '?').join(',') +
                        ')'
                    )
                    .run(..._uc.map((c) => _m[c]));
                } else if (
                  !_ex.name ||
                  String(_ex.name).startsWith('+') ||
                  /^admin$/i.test(String(_ex.name).trim())
                ) {
                  _db
                    .prepare(
                      'UPDATE wa_contacts SET name = ? WHERE bot_id = ? AND ' + _wCol + ' = ?'
                    )
                    .run(validWaPush, cleanBotId, _wVal);
                }
              } else if (
                _ex &&
                _ex.name &&
                !String(_ex.name).startsWith('+') &&
                !/^admin$/i.test(String(_ex.name).trim())
              ) {
                senderName = String(_ex.name).trim();
              }
            }
          }
        } catch (_) {}
      }

      const msgTsSec =
        rawMsgTsSec > 0 ? rawMsgTsSec : isHistoryAppend ? Math.floor(Date.now() / 1000) : 0;
      const msgAgeSec =
        msgTsSec > 0 ? Math.max(0, Math.floor(Date.now() / 1000) - msgTsSec) : 0;
      const isOfflineMessage = isHistoryAppend || msgAgeSec > 20;

      if (msgId && typeof dbStore.markMessagesProcessed === 'function') {
        dbStore.markMessagesProcessed(cleanBotId, [msgId]);
      }
      if (!isFromMe && isOfflineMessage && msgTsSec > 0 && msgAgeSec > OFFLINE_MAX_AGE_SEC) {
        continue;
      }
      if (
        !isFromMe &&
        isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, msgIdx, batchToken)
      ) {
        console.log(
          '[OFFLINE_SKIP][' +
            cleanBotId +
            '] Lewati pesan/bukti tf dari ' +
            (identity.senderNumber || remoteJid) +
            ' (sudah dibalas admin langsung).'
        );
        continue;
      }

      // CATATAN PENTING: markIncomingAsRead TIDAK dipanggil di sini agar chat yang
      // dialihkan ke Admin tidak memicu centang biru sebelum ditangani.

      if (!isFromMe && !isGroup && senderPhone) {
        syncUnsavedContactToSupabase({
          phone: senderPhone,
          name: senderName,
          source: cleanBotId
        }).catch(() => {});
      }

      const participantJid = identity.participantJid || '';
      const isRegisteredAdmin =
        isSelfAdminCommand || Boolean(senderPhone && adminNumbers.includes(senderPhone));
      let hasDynamicAdmin = !isRegisteredAdmin && isDynamicAdminActive(cleanBotId, senderPhone, remoteJid, participantJid);
      let overrideTextAfterAuth = text;

      if (!isRegisteredAdmin && !hasDynamicAdmin && text) {
        const pendingChallenge = getPendingAdminPasswordChallenge(cleanBotId, remoteJid);
        if (pendingChallenge && !isAdminActivationAttempt(cfg, text)) {
          const cleanCandidate = String(text || '').trim();
          if (/^(?:batal|cancel|keluar)$/i.test(cleanCandidate)) {
            clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
            const cancelAck = await sendBotText(cleanBotId, remoteJid, '❌ Verifikasi masuk Mode Admin dibatalkan.', {
              cfg,
              quotedMsg: msg,
              isAdminContext: true
            });
            trackSentBotMessage(cancelAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          }
          const expectedPin = getConfiguredAdminPassword(cfg);
          if (!expectedPin || cleanCandidate === expectedPin) {
            clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
            if (pendingChallenge.allAccounts && typeof dbStore.listAccounts === 'function') {
              for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid, participantJid);
            }
            grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid, participantJid);
            const okAck = await sendBotText(
              cleanBotId,
              remoteJid,
              '✅ *Password Benar — Mode Admin Aktif* pada *' + (cfg.store_name || cfg.name || cleanBotId) + '* (berlaku 24 jam).\nKetik *menu* untuk membuka daftar tugas Admin, atau */admin logout* untuk keluar.',
              { cfg, quotedMsg: msg, isAdminContext: true }
            );
            trackSentBotMessage(okAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          } else {
            const wrongAck = await sendBotText(
              cleanBotId,
              remoteJid,
              '❌ *Password Admin salah.*\nSilakan balas dengan *password Admin* yang benar, atau ketik *batal* untuk membatalkan.',
              { cfg, quotedMsg: msg, isAdminContext: true }
            );
            trackSentBotMessage(wrongAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          }
        }
      }

      if (!isRegisteredAdmin && text && isAdminActivationAttempt(cfg, text)) {
        const wantsAllAccounts = /\b(all|semua)\b/i.test(text);
        const authCheck = verifyAdminOverrideAccess(cfg, text, hasDynamicAdmin);
        if (authCheck.allowed) {
          clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
          if (wantsAllAccounts && typeof dbStore.listAccounts === 'function') {
            for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid, participantJid);
          }
          grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid, participantJid);
          hasDynamicAdmin = true;
          overrideTextAfterAuth = authCheck.cleanedText;
        } else if (authCheck.pinRequired) {
          setPendingAdminPasswordChallenge(cleanBotId, remoteJid, wantsAllAccounts);
          const nonScopeTokens = String(text || '').trim().split(/\s+/).filter((t) => !/^(?:all|semua)$/i.test(t));
          const hasWrongInlinePass = nonScopeTokens.length > 1;
          const pinWarn = await sendBotText(
            cleanBotId,
            remoteJid,
            hasWrongInlinePass
              ? '❌ *Password Admin salah.*\nBalas pesan ini dengan *password Admin* yang benar, atau ketik *batal*.'
              : '🔒 *Password Diperlukan untuk Mode Admin*\nBalas pesan ini dengan *password Admin* untuk masuk (atau ketik */admin <password>*).',
            {
              cfg,
              quotedMsg: msg,
              isAdminContext: true
            }
          );
          trackSentBotMessage(pinWarn);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }

      const isAdmin = isRegisteredAdmin || hasDynamicAdmin;
      if (isAdmin && overrideTextAfterAuth && /^\s*(?:\/login|!login|\/admin|!admin)(?:\s+(?:all|semua))?\s*$/i.test(overrideTextAfterAuth)) {
        const regAck = await sendBotText(
          cleanBotId,
          remoteJid,
          '🔓 *Mode Admin Aktif* pada *' + (cfg.store_name || cfg.name || cleanBotId) + '*.\nKetik *menu* untuk membuka daftar perintah Admin, atau */logout* untuk keluar.',
          { cfg, quotedMsg: msg, isAdminContext: true }
        );
        trackSentBotMessage(regAck);
        await markIncomingAsRead(sock, cleanBotId, msg);
        continue;
      }
      const senderRole = isAdmin ? 'admin' : 'customer';

      if (isAdmin && attachedContacts.length) {
        const NL = String.fromCharCode(10);
        const curMenuSess = adminMenuSessions.get(cleanBotId + ':' + remoteJid);
        if (curMenuSess && (curMenuSess.step === 'sub_9_add_admin' || curMenuSess.step === 'sub_9_add_excl')) {
          const st = curMenuSess.items || {};
          const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
            ? st.targetAccounts
            : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
          const scopeLabel = st.scopeLabel || cleanBotId;
          const isA = curMenuSess.step === 'sub_9_add_admin';
          const fld = isA ? 'admin_numbers' : 'excluded_numbers';
          const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
          const perAccSummary = applyPhoneListToAccounts(targetAccounts, fld, attachedContacts, 'add');
          adminMenuSessions.set(cleanBotId + ':' + remoteJid, {
            step: 'sub_9_action',
            items: { targetAccounts, scopeLabel }
          });
          const mTxtDirect = [
            '✅ Kontak ditambahkan ke *' + lbl + '* (' + scopeLabel + '):',
            ...attachedContacts.map((x) => '• *' + x.name + '* (' + x.phone + ')'),
            '',
            perAccSummary,
            '',
            'Balas *A-G* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
          ].join(NL);
          const sentDirect = await sendBotText(cleanBotId, remoteJid, mTxtDirect, {
            cfg,
            quotedMsg: msg,
            isAdminContext: true
          });
          trackSentBotMessage(sentDirect);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
        adminMenuSessions.set(cleanBotId + ':' + remoteJid, {
          step: 'contact_action',
          items: attachedContacts
        });
        const mTxt = [
          '📇 *Kontak Terdeteksi (' + attachedContacts.length + '):*',
          ...attachedContacts.map((x, i) => i + 1 + '. *' + x.name + '* (' + x.phone + ')'),
          '',
          'Balas *huruf* pilihan:',
          '*A.* Jadikan *Admin (Akun Ini)*',
          '*B.* Jadikan *Admin (Semua Akun)*',
          '*C.* Masukkan ke *Dikecualikan (Akun Ini)*',
          '*D.* Masukkan ke *Dikecualikan (Semua Akun)*',
          '*E.* Hapus dari *Admin (Semua Akun)*',
          '*F.* Hapus dari *Dikecualikan (Semua Akun)*',
          '*0.* Batal'
        ].join(NL);
        const sent = await sendBotText(cleanBotId, remoteJid, mTxt, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sent);
        await markIncomingAsRead(sock, cleanBotId, msg);
        continue;
      }

      if (isAdmin && text && quotedMsg) {
        const qc = parseVcardContacts(quotedMsg);
        const qm = text
          .trim()
          .match(
            /^(?:jadikan\s+admin|tambah\s+admin|hapus\s+admin|kecualikan|tambah\s+kecualikan|hapus\s+kecualikan)$/i
          );
        if (qc.length && qm) {
          const isAdm = qm[0].toLowerCase().includes('admin');
          const isRem = qm[0].toLowerCase().startsWith('hapus');
          const fld = isAdm ? 'admin_numbers' : 'excluded_numbers';
          const lbl = isAdm ? 'Nomor Admin' : 'Nomor Dikecualikan';
          const tot = updatePhoneListConfig(
            cleanBotId,
            fld,
            qc,
            isRem ? 'remove' : 'add'
          ).length;
          const rTxt =
            (isRem ? '🗑️ Dihapus dari *' : '✅ Ditambahkan ke *') +
            lbl +
            '*: ' +
            qc.map((t) => t.name + ' (' + t.phone + ')').join(', ') +
            '\nTotal ' +
            lbl +
            ': *' +
            tot +
            ' nomor*.';
          const sent = await sendBotText(cleanBotId, remoteJid, rTxt, {
            cfg,
            quotedMsg: msg,
            isAdminContext: true
          });
          trackSentBotMessage(sent);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }

      // 1. Cek perintah sistem admin WhatsApp
      let effectiveText = overrideTextAfterAuth;
      if (isAdmin && effectiveText) {
        const cmdRes = await handleAdminWhatsAppCommand({
          sock,
          botId: cleanBotId,
          remoteJid,
          senderPhone,
          messageText: effectiveText,
          cfg,
          quotedMsg,
          syncSupabaseFn
        });
        if (cmdRes.handled) {
          await markIncomingAsRead(sock, cleanBotId, msg);
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: text,
            reply: '[Perintah Admin Dieksekusi]',
            reply_source: 'admin_command',
            message_id: msgId,
            incoming_at: incomingAt
          });
          continue;
        }
        if (cmdRes.strippedPrompt) {
          effectiveText = cmdRes.strippedPrompt;
        }
      }

      const _qNotaChk = !mediaType ? extractQuotedSummary(msg.message) : null;
      const _hasNewNotaMedia = Boolean(mediaType === 'image' || mediaType === 'document' || (_qNotaChk?.quotedMsg && (_qNotaChk.mediaType === 'image' || _qNotaChk.mediaType === 'document')));
      const _isNewPurchaseCmd = isAdmin && /^(?:tolong\s+|coba\s+)?(?:input|masukkan|catat|tambah|buat)\s+(?:transaksi\s+)?pembelian\b/i.test(String(text || '').trim());
      if (_isNewPurchaseCmd || _hasNewNotaMedia) {
        try {
          const { clearNotaDraft } = require('../services/notaService');
          clearNotaDraft(cleanBotId, remoteJid);
          if (senderPhone) clearNotaDraft(cleanBotId, senderPhone + '@s.whatsapp.net');
        } catch (_) {}
      }
      const notaRes =
        isAdmin && effectiveText && !_hasNewNotaMedia && !_isNewPurchaseCmd
          ? await handleAdminNotaReply({
              sock,
              botId: cleanBotId,
              remoteJid,
              senderPhone,
              senderName,
              text: effectiveText,
              cfg
            })
          : null;
      const _isDirectCashier = isAdmin && cashierSvc.isDirectCashierCommand(effectiveText);
      if (_isDirectCashier) { try { const { clearNotaDraft } = require('../services/notaService'); clearNotaDraft(cleanBotId, remoteJid); } catch (_) {} }
      const cashierRes = isAdmin && effectiveText && !_hasNewNotaMedia && !_isNewPurchaseCmd && !notaRes?.handled ? await cashierSvc.handleAdminCashierChat({ sock, botId: cleanBotId, remoteJid, senderPhone, senderName, text: effectiveText, cfg }) : null;
      if (cashierRes?.handled) { const sentCashier = await sendBotText(cleanBotId, remoteJid, cashierRes.replyText, { cfg, quotedMsg: msg, isAdminContext: true }); trackSentBotMessage(sentCashier); await markIncomingAsRead(sock, cleanBotId, msg); saveChatLogSafe({ bot_id: cleanBotId, sender_jid: remoteJid, sender_number: senderPhone, sender_name: senderName, message: effectiveText, reply: cashierRes.replyText, reply_source: cashierRes.source || 'cashier_handler', message_id: msgId, reply_message_id: sentCashier?.key?.id || null, incoming_at: incomingAt }); continue; }
      if (notaRes?.handled) {
        const sentNota = await sendBotText(cleanBotId, remoteJid, notaRes.replyText, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sentNota);
        await markIncomingAsRead(sock, cleanBotId, msg);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: notaRes.replyText,
          reply_source: notaRes.source || 'nota_handler',
          message_id: msgId,
          reply_message_id: sentNota?.key?.id || null,
          incoming_at: incomingAt
        });
        continue;
      }

      // Jika saklar utama "Bot Aktif" (enabled) nonaktif, abaikan pesan selain perintah admin
      if (!isBotActive && !isAdmin) {
        continue;
      }

      // 2. Filter mode target balasan
      const targetMode = String(cfg.reply_target_mode || 'customers_and_admin')
        .trim()
        .toLowerCase();
      if (isAdmin) {
        if (targetMode === 'customer_only' && !isSelfAdminCommand && !hasDynamicAdmin) continue;
        if (targetMode === 'admin_only' && !isSelfAdminCommand) {
          try {
            const exclFile = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
            if (fs.existsSync(exclFile)) {
              const lockData = JSON.parse(fs.readFileSync(exclFile, 'utf8')) || {};
              const entry = lockData[cleanBotId];
              if (entry && Array.isArray(entry.keys) && entry.keys.length > 0) {
                const myKeys = [remoteJid, senderPhone, participantJid].filter(Boolean);
                if (!myKeys.some((k) => entry.keys.includes(k))) continue;
              }
            }
          } catch (_) {}
        }
      } else {
        if (cleanBotId === 'bot_utama') {
          console.log('[TRACE_CUSTOMER][bot_utama]', JSON.stringify({
            remoteJid,
            senderPhone: senderPhone || '(kosong)',
            targetMode,
            enabled: cfg?.enabled,
            ai_enabled: cfg?.ai_enabled,
            text: String(text || '').slice(0, 60)
          }));
        }
        if (targetMode === 'admin_only') continue;
        if (targetMode === 'private_only' && isGroup) continue;
        if (targetMode === 'group_only' && !isGroup) continue;
        if (targetMode === 'whitelist' && senderPhone && !whitelistNumbers.includes(senderPhone)) {
          continue;
        }
        if (senderPhone && excludedNumbers.includes(senderPhone)) {
          continue;
        }
      }

      // 3. Validasi aturan balasan grup & prefix pemicu grup
      if (isGroup && !isAdmin) {
        const allowGroup = isConfigFlagEnabled(cfg.allow_group_reply, false);
        if (!allowGroup) continue;

        const groupPrefixRaw = String(cfg.group_trigger_prefix || '').trim();
        if (groupPrefixRaw) {
          const strippedGroup = matchAndStripPrefix(effectiveText, groupPrefixRaw);
          if (!strippedGroup || !strippedGroup.matched) {
            continue;
          }
          effectiveText = String(strippedGroup.remainder || '').trim();
          if (!effectiveText && !mediaType) continue;
        }
      }

      // 4. Cek apakah chat pelanggan sedang dialihkan ke Admin (auto-reply mati sampai Admin membalas langsung)
      const isPaused =
        !isAdmin && isCustomerAwaitingAdmin(cleanBotId, remoteJid, senderPhone);
      const assistPolicy = String(
        cfg.admin_assist_policy || (cfg.admin_mode_assist ? 'rules_only' : 'off')
      )
        .trim()
        .toLowerCase();

      if (isPaused) {
        if (!isGroup && (effectiveText || mediaType)) {
          await forwardToConfiguredGroups({
            sock,
            botId: cleanBotId,
            cfg,
            senderPhone,
            senderName,
            remoteJid,
            messageText: effectiveText || `[Media: ${mediaType}]`,
            reason: 'Pesan Susulan Pelanggan (Menunggu Admin)',
            isEscalation: true
          });
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: effectiveText || '[Media: ' + mediaType + ']',
            reply: '[Dialihkan ke Admin - Auto-Reply Nonaktif & Tanpa Centang Biru]',
            reply_source: 'paused_logged',
            handed_over: true,
            message_id: msgId,
            incoming_at: incomingAt
          });
        }
        continue;
      }

      const replyParsed = await extractMessageWithReply(msg, sock);
      if (replyParsed.hasQuoted && replyParsed.quotedText && !effectiveText.includes('[Pesan yang di-reply]:')) {
        effectiveText = replyParsed.combinedText;
      }
      const qMedia = !mediaType ? extractQuotedSummary(msg.message) : null;
      const hasQuotedMedia = Boolean(
        (replyParsed.mediaSource === 'quoted' && replyParsed.media) ||
        (qMedia?.quotedMsg && (qMedia.mediaType === 'image' || qMedia.mediaType === 'document'))
      );
      const activeMediaMsg = mediaType
        ? msg
        : hasQuotedMedia
          ? {
              key: {
                remoteJid,
                id: replyParsed.quotedStanzaId || qMedia?.stanzaId || msgId,
                ...((replyParsed.quotedParticipant || qMedia?.participant)
                  ? { participant: replyParsed.quotedParticipant || qMedia.participant }
                  : {})
              },
              message: qMedia?.quotedMsg || msg.message
            }
          : null;
      const activeMediaContent = mediaType
        ? content
        : hasQuotedMedia && qMedia?.quotedMsg
          ? (unwrapMessageContent(qMedia.quotedMsg) || {})
          : content;
      const activeMediaType =
        mediaType ||
        (replyParsed.mediaSource === 'quoted' ? replyParsed.media?.mediaType || '' : '') ||
        (hasQuotedMedia ? qMedia?.mediaType || '' : '');
      const activeMediaCaption = mediaType
        ? effectiveText
        : [replyParsed.quotedText || qMedia?.text, text].filter(Boolean).join('\n');
      let incomingImageAttachment = null, savedIncomingImageUrl = '';
      if (activeMediaType === 'image') {
        if (replyParsed.media?.mediaType === 'image' && replyParsed.media?.buffer) {
          incomingImageAttachment = {
            base64: replyParsed.media.buffer.toString('base64'),
            mimeType: replyParsed.media.mimetype || 'image/jpeg'
          };
        } else if (activeMediaMsg) {
          incomingImageAttachment = await extractIncomingImageAttachment(cleanBotId, activeMediaMsg);
        }
        if (incomingImageAttachment?.base64) {
          savedIncomingImageUrl = saveImageBufferToLocal(
            Buffer.from(incomingImageAttachment.base64, 'base64'),
            incomingImageAttachment.mimeType,
            isAdmin ? 'admin_in' : 'cust'
          );
        }
      }

      if (activeMediaType && typeof processMediaMessage === 'function') {
        if (!isAdmin && isOfflineMessage) {
          await new Promise((r) => setTimeout(r, OFFLINE_SETTLE_DELAY_MS));
          if (
            isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, msgIdx, batchToken)
          ) {
            console.log(
              '[OFFLINE_SKIP][' +
                cleanBotId +
                '] Batal proses media/bukti tf dari ' +
                (identity.senderNumber || remoteJid) +
                ' (sudah dibalas admin langsung).'
            );
            continue;
          }
        }
        const stopMediaTyping = !isAdmin
          ? startTypingIndicator(cleanBotId, remoteJid, 700)
          : async () => {};
        let mediaOutcome = null;
        try {
          mediaOutcome = await processMediaMessage({
            sock,
            botId: cleanBotId,
            msg: activeMediaMsg,
            content: activeMediaContent,
            mediaType: activeMediaType,
            caption: activeMediaCaption,
            remoteJid,
            senderPhone,
            senderName,
            cfg,
            isAdmin
          });
        } finally {
          await stopMediaTyping();
        }

        if (mediaOutcome?.handled) {
          let replyMsgId = null;
          if (mediaOutcome.replyText) {
            const sent = await sock.sendMessage(
              remoteJid,
              { text: mediaOutcome.replyText },
              { quoted: msg }
            );
            trackSentBotMessage(sent);
            await markIncomingAsRead(sock, cleanBotId, msg);
            replyMsgId = sent?.key?.id || null;
          }
          if (mediaOutcome.forwardToAdmin) {
            await forwardToConfiguredGroups({
              sock,
              botId: cleanBotId,
              cfg,
              senderPhone,
              senderName,
              remoteJid,
              messageText: effectiveText || `[Media ${mediaType}]`,
              reason: mediaOutcome.forwardReason || 'Lampiran Media / Bukti Transfer',
              isTransfer: Boolean(mediaOutcome.isTransfer),
              isEscalation: !mediaOutcome.isTransfer,
              mediaUrl: mediaOutcome.mediaUrl || '',
              mediaType: mediaOutcome.mediaType || '',
              fileName: mediaOutcome.fileName || ''
            });
          }
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: formatMessageWithImages(
              effectiveText || `[Media: ${mediaType}]`,
              savedIncomingImageUrl ? [savedIncomingImageUrl] : []
            ),
            reply: mediaOutcome.replyText || '[Media Diproses]',
            reply_source: mediaOutcome.source || 'media_handler',
            message_id: msgId,
            reply_message_id: replyMsgId,
            incoming_at: incomingAt
          });
          continue;
        }
      }

      const pipelineCtx = {
        sock,
        cleanBotId,
        cfg,
        msg,
        msgs: [msg],
        msgId,
        remoteJid,
        senderPhone,
        senderName,
        senderRole,
        isAdmin,
        isRegisteredAdmin,
        hasDynamicAdmin,
        isPaused,
        assistPolicy,
        effectiveText,
        mediaType,
        quotedMediaMsg: hasQuotedMedia ? activeMediaMsg : null,
        quotedMediaType: hasQuotedMedia ? activeMediaType : '',
        preloadedMedia: replyParsed.media || null,
        incomingAt,
        aiResponder,
        syncSupabaseFn,
        ownBotPhone
      };

      // Gabungkan beberapa bubble chat pelanggan yang masuk dalam rentang 3,5 detik menjadi satu respons
      if (!isAdmin && !activeMediaType && effectiveText) {
        const debounceKey = `${cleanBotId}:${remoteJid}`;
        const existingEntry = pendingCustomerDebounce.get(debounceKey);

        if (existingEntry) {
          clearTimeout(existingEntry.timer);
          existingEntry.texts.push(effectiveText);
          existingEntry.msgs.push(msg);
          existingEntry.latestMsgTsSec = Math.max(
            Number(existingEntry.latestMsgTsSec || 0),
            msgTsSec
          );
          existingEntry.ctx = {
            ...pipelineCtx,
            msgs: existingEntry.msgs
          };
        } else {
          pendingCustomerDebounce.set(debounceKey, {
            texts: [effectiveText],
            msgs: [msg],
            identity,
            latestMsgTsSec: msgTsSec,
            ctx: pipelineCtx,
            timer: null
          });
        }

        const currentEntry = pendingCustomerDebounce.get(debounceKey);
        currentEntry.timer = setTimeout(
          async () => {
            pendingCustomerDebounce.delete(debounceKey);
            if (
              isAnsweredByDirectAdmin(
                cleanBotId,
                remoteJid,
                currentEntry.identity,
                currentEntry.latestMsgTsSec
              )
            ) {
              console.log(
                '[OFFLINE_SKIP][' +
                  cleanBotId +
                  '] Batal balas chat ' +
                  (senderPhone || remoteJid) +
                  ' (sudah dibalas admin langsung).'
              );
              return;
            }
            const mergedText = currentEntry.texts.join('\n').trim();
            try {
              await runConversationReplyPipeline({
                ...currentEntry.ctx,
                msgs: currentEntry.msgs,
                effectiveText: mergedText
              });
            } catch (debErr) {
              console.error(`[MSG_HANDLER][${cleanBotId}] Error pipeline debounce:`, debErr);
            }
          },
          isOfflineMessage ? OFFLINE_SETTLE_DELAY_MS : CUSTOMER_MESSAGE_DEBOUNCE_MS
        );
        continue;
      }

      await runConversationReplyPipeline(pipelineCtx);
    } catch (msgErr) {
      console.error(`[MSG_HANDLER][${cleanBotId}] Gagal memproses pesan masuk:`, msgErr);
    }
  }
}

module.exports = {
  handleIncomingMessagesUpsert,
  revokeEscalatedGroupForwardsForCustomer,
  isCustomerAwaitingAdmin,
  handleAdminWhatsAppCommand,
  matchAutoReplyRule,
  matchRuleFollowup
};