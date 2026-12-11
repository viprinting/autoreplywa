const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { downloadMediaMessage, downloadContentFromMessage } = require('@whiskeysockets/baileys');
const dbStore = require('../../database');
const stateMod = require('../state');
const { unwrapMessageContent } = require('../utils/helpers');
const { sendBotMedia } = require('./baileysService');

function ensureQrisConfigColumns() {
  try {
    const db = dbStore?.db || (typeof dbStore?.getDb === 'function' ? dbStore.getDb() : null);
    if (!db) return;
    const cols = new Set(db.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name));
    if (cols.size > 0) {
      if (!cols.has('store_qris_image')) {
        db.prepare("ALTER TABLE wa_bot_config ADD COLUMN store_qris_image TEXT DEFAULT ''").run();
      }
      if (!cols.has('store_qris_merchant')) {
        db.prepare("ALTER TABLE wa_bot_config ADD COLUMN store_qris_merchant TEXT DEFAULT ''").run();
      }
    }
  } catch (_) {}
}

ensureQrisConfigColumns();

function saveQrisConfigForBot(botId, patch = {}) {
  ensureQrisConfigColumns();
  const cleanId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  if (typeof dbStore.updateBotConfig === 'function') {
    dbStore.updateBotConfig(cleanId, patch);
  } else if (typeof dbStore.saveAccountConfig === 'function') {
    const cur = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanId) : {};
    dbStore.saveAccountConfig(cleanId, { ...cur, ...patch });
  }
  try {
    const db = dbStore?.db || (typeof dbStore?.getDb === 'function' ? dbStore.getDb() : null);
    if (db) {
      const cols = new Set(db.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name));
      const sets = [];
      const vals = [];
      for (const [k, v] of Object.entries(patch)) {
        if (cols.has(k)) {
          sets.push(`${k} = ?`);
          vals.push(v);
        }
      }
      if (sets.length > 0) {
        vals.push(cleanId);
        db.prepare(`UPDATE wa_bot_config SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      }
    }
  } catch (_) {}
}

function getFreshBotConfig(botId, fallbackCfg = {}) {
  const cleanId = String(
    botId || fallbackCfg?.id || fallbackCfg?.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama'
  ).trim();
  const fromDb = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanId) : null;
  const merged = { ...(fallbackCfg || {}), ...(fromDb || {}) };

  if (fromDb) {
    merged.store_qris_image = String(fromDb.store_qris_image || '').trim();
    merged.store_qris_merchant = String(fromDb.store_qris_merchant || '').trim();
  } else {
    merged.store_qris_image = String(fallbackCfg?.store_qris_image || '').trim();
    merged.store_qris_merchant = String(fallbackCfg?.store_qris_merchant || '').trim();
  }
  return merged;
}

function isQrisConfiguredForAccount(botId, fallbackCfg = {}) {
  const cleanId = String(
    botId || fallbackCfg?.id || fallbackCfg?.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama'
  ).trim();
  const resolved = resolveQrisImageForSending({ ...(fallbackCfg || {}), id: cleanId });
  return Boolean(resolved && resolved.ok);
}

function resolveDiskPathFromConfigValue(rawVal) {
  const val = String(rawVal || '').trim();
  if (!val) return '';
  if (fs.existsSync(val)) return val;

  const rel = val.replace(/^\/+/, '');
  const baseName = path.basename(rel);
  const rootDir = path.resolve(__dirname, '..', '..');
  const publicDir = stateMod.PUBLIC_DIR || path.join(rootDir, 'public');
  const uploadsDir = stateMod.UPLOADS_DIR || path.join(rootDir, 'uploads');

  const candidates = [
    path.resolve(publicDir, rel),
    path.resolve(publicDir, 'uploads', 'qris', baseName),
    path.resolve(publicDir, 'uploads', baseName),
    path.resolve(uploadsDir, 'qris', baseName),
    path.resolve(uploadsDir, baseName),
    path.resolve(rootDir, rel)
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return '';
}

function resolveQrisImageForSending(cfg = {}, payload = {}) {
  const fresh = getFreshBotConfig(cfg.id || cfg.bot_id, cfg);
  const rawImg = String(fresh.store_qris_image || '').trim();
  if (!rawImg) {
    return {
      ok: false,
      error: 'Gambar QRIS belum diatur. Kirim gambar QRIS dengan caption *set qris* untuk mengaturnya.'
    };
  }

  const diskPath = resolveDiskPathFromConfigValue(rawImg);
  const isHttp = /^https?:\/\//i.test(rawImg);
  if (!diskPath && !isHttp) {
    return {
      ok: false,
      error: 'File gambar QRIS tidak ditemukan di server. Silakan upload ulang dengan caption *set qris*.'
    };
  }

  const nominal = Math.max(0, Math.round(Number(String(payload.nominal || 0).replace(/[^0-9]/g, '')) || 0));
  const keterangan = String(payload.keterangan || '').trim();
  const storeName = String(fresh.store_name || fresh.account_name || 'Toko').trim();
  const merchantName = String(fresh.store_qris_merchant || fresh.store_account_holder || storeName).trim();

  return {
    ok: true,
    diskPath,
    mediaUrl: rawImg,
    isHttp,
    nominal,
    keterangan,
    storeName,
    merchantName
  };
}

function buildQrisCaption(resolved, options = {}) {
  const storeName = String(resolved.storeName || 'Toko').trim();
  const merchantName = String(resolved.merchantName || '').trim();
  const nominal = Number(resolved.nominal || 0);
  const keterangan = String(resolved.keterangan || '').trim();

  const lines = [
    `Ini kode QRIS resmi *${storeName}* ya Kak 😊`,
    ''
  ];

  if (merchantName) {
    lines.push(`• *Nama Merchant:* ${merchantName}`);
  }
  if (nominal > 0) {
    lines.push(`• *Total Tagihan:* Rp ${nominal.toLocaleString('id-ID')}`);
  }
  if (keterangan && keterangan.toLowerCase() !== `pembayaran ${storeName.toLowerCase()}`) {
    lines.push(`• *Catatan:* ${keterangan}`);
  }

  lines.push(
    '',
    'Silakan langsung di-scan pakai aplikasi Mobile Banking atau E-Wallet (DANA, OVO, GoPay, ShopeePay, dll) ya Kak 📲',
    '',
    '*Screenshot/Bukti pembayarannya* dikirim ke sini ya kak, kami info jika pesanannya sudah selesai 😊🙏'
  );

  if (options.isPreview) {
    lines.push('', '_(Preview QRIS Toko)_');
  }

  return lines.join('\n');
}

async function sendQrisImageToChat(sock, botId, remoteJid, cfg = {}, qrisSpec = {}, options = {}) {
  const effectiveCfg = { ...(cfg || {}), id: botId || cfg?.id || cfg?.bot_id };
  const resolved = qrisSpec.ok ? qrisSpec : resolveQrisImageForSending(effectiveCfg, qrisSpec);
  if (!resolved.ok) return { ok: false, error: resolved.error };

  const caption = buildQrisCaption(resolved, { isPreview: Boolean(options.isPreview) });
  let buffer = null;
  if (resolved.diskPath && fs.existsSync(resolved.diskPath)) {
    buffer = fs.readFileSync(resolved.diskPath);
  } else if (resolved.isHttp) {
    const resp = await fetch(resolved.mediaUrl);
    if (!resp.ok) throw new Error(`Gagal mengunduh gambar QRIS (HTTP ${resp.status})`);
    buffer = Buffer.from(await resp.arrayBuffer());
  }

  if (!buffer || !buffer.length) {
    return { ok: false, error: 'Buffer gambar QRIS kosong.' };
  }

  const ext = path.extname(resolved.diskPath || resolved.mediaUrl || '').toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

  let sentMsg = null;
  try {
    sentMsg = await sendBotMedia(
      botId,
      remoteJid,
      {
        buffer,
        mediaType: 'image',
        mimeType,
        fileName: `QRIS_${resolved.storeName.replace(/[^a-zA-Z0-9]+/g, '_')}${ext || '.jpg'}`,
        caption
      },
      {
        cfg: effectiveCfg,
        quotedMsg: options.quotedMsg || undefined,
        isAdminContext: Boolean(options.isPreview)
      }
    );
  } catch (mediaErr) {
    console.warn(`[QRIS][${botId}] sendBotMedia gagal, mencoba sock.sendMessage:`, mediaErr.message);
    if (sock && typeof sock.sendMessage === 'function') {
      sentMsg = await sock.sendMessage(
        remoteJid,
        { image: buffer, mimetype: mimeType, caption },
        options.quotedMsg ? { quoted: options.quotedMsg } : undefined
      );
    } else {
      throw mediaErr;
    }
  }

  return { ok: true, sentMsg, caption };
}

async function extractAndSaveQrisFromMessage(sock, botId, msg, quotedMsg = null, applyAll = false) {
  let targetMsg = null;
  let imgObj = null;

  const directContent = unwrapMessageContent(msg?.message);
  if (directContent?.imageMessage) {
    targetMsg = msg;
    imgObj = directContent.imageMessage;
  } else if (quotedMsg) {
    const qContent = unwrapMessageContent(quotedMsg);
    if (qContent?.imageMessage) {
      targetMsg = {
        key: msg.key,
        message: quotedMsg
      };
      imgObj = qContent.imageMessage;
    }
  }

  if (!targetMsg || !imgObj) {
    return { ok: false, error: 'Tidak ada gambar QRIS ditemukan. Kirim gambar QRIS dengan caption *set qris* atau reply gambar QRIS.' };
  }

  let buffer = null;
  try {
    buffer = await downloadMediaMessage(
      targetMsg,
      'buffer',
      {},
      { reuploadRequest: sock?.updateMediaMessage }
    );
  } catch (_) {
    const stream = await downloadContentFromMessage(imgObj, 'image');
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    buffer = Buffer.concat(chunks);
  }

  if (!buffer || !buffer.length) {
    return { ok: false, error: 'Gagal mengunduh file gambar QRIS dari WhatsApp.' };
  }

  const mime = String(imgObj.mimetype || 'image/jpeg').toLowerCase();
  const ext = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : '.jpg';
  const publicDir = stateMod.PUBLIC_DIR || path.join(__dirname, '..', '..', 'public');
  const qrisDir = path.join(publicDir, 'uploads', 'qris');
  fs.mkdirSync(qrisDir, { recursive: true });

  const fileName = `qris_${botId}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}${ext}`;
  const fullPath = path.join(qrisDir, fileName);
  fs.writeFileSync(fullPath, buffer);

  const relUrl = `/uploads/qris/${fileName}`;
  const targetAccounts =
    applyAll && typeof dbStore.listAccounts === 'function'
      ? dbStore.listAccounts()
      : [{ id: botId }];

  for (const acc of targetAccounts) {
    saveQrisConfigForBot(acc.id, { store_qris_image: relUrl });
  }

  return {
    ok: true,
    mediaUrl: relUrl,
    diskPath: fullPath,
    accountCount: targetAccounts.length
  };
}

function isExplicitQrisPaymentRequest(text = '') {
  const t = String(text || '').trim();
  if (!t || t.length > 260) return false;
  if (/\b(?:sudah|udah|sdh|telah|bukti|struk|resi|berhasil|sukses|nih|ini\s+bukti)\b[\s\S]*\bqris(?:nya)?\b/i.test(t)) {
    return false;
  }
  if (/^(?:qris|qrisnya|kode\s*qris|barcode\s*qris|foto\s*qris|gambar\s*qris)[?!.\s]*$/i.test(t)) {
    return true;
  }
  return /\bqris(?:nya)?\b/i.test(t) &&
    /\b(?:qris|minta|kirim|kirimkan|bagi|share|mana|ada|bisa|boleh|mau|ingin|bayar|pembayaran|tf|transfer|via|lewat|pakai|pake|kode|barcode|gambar|foto|scan)\b/i.test(t);
}

function extractNominalFromText(text = '') {
  const m = String(text || '').match(/(?:rp\.?\s*|nominal\s*:?\s*|total\s*:?\s*)([1-9]\d{0,2}(?:[.,]\d{3})+|\d{4,9})/i);
  return m ? Number(String(m[1]).replace(/\D/g, '')) || 0 : 0;
}

function formatAdminQrisStatus(botId, fallbackCfg = {}) {
  const fresh = getFreshBotConfig(botId, fallbackCfg);
  const resolved = resolveQrisImageForSending(fresh);
  const merchant = String(fresh.store_qris_merchant || fresh.store_account_holder || fresh.store_name || '-').trim();
  return [
    `💳 *Pengaturan QRIS Pembayaran (${fresh.account_name || botId})*`,
    `• Status Gambar QRIS: ${resolved.ok ? 'TERPASANG ✅' : 'BELUM DIATUR ⚠️'}`,
    `• Nama Merchant QRIS: *${merchant}*`,
    resolved.ok ? `• Lokasi File: \`${resolved.mediaUrl}\`` : ''
  ].filter(Boolean).join('\n');
}

module.exports = {
  ensureQrisConfigColumns,
  saveQrisConfigForBot,
  getFreshBotConfig,
  isQrisConfiguredForAccount,
  resolveQrisImageForSending,
  buildQrisCaption,
  sendQrisImageToChat,
  extractAndSaveQrisFromMessage,
  isExplicitQrisPaymentRequest,
  extractNominalFromText,
  formatAdminQrisStatus
};