const fs = require('fs');
const path = require('path');

let baileys = null;
try { baileys = require('@whiskeysockets/baileys'); } catch (_) {}

const dbStore = require('../../database');
const { sessions, botSentMessageIds } = require('../state');
const { normalizePhoneNumber, unwrapMessageContent } = require('../utils/helpers');
const { saveImageBufferToLocal } = require('../utils/chatMediaStore');
const {
  resolveMirrorBotId,
  getAccountSupabaseCredentials,
  getMirrorIncomingTransaksiRange
} = require('../db/supabaseMirror');

const ROOT_DIR = path.join(__dirname, '..', '..');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

function formatRupiah(n) {
  return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

function parseNominalValue(rawVal) {
  if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) return Math.round(rawVal);
  const s = String(rawVal || '').trim().replace(/[.,]00\b/, '');
  const num = Number(s.replace(/[^\d]/g, '')) || 0;
  return num >= 100 && num <= 1000000000 ? num : 0;
}

function resolveGeminiApiKey(cfg = {}, botId = 'bot_utama') {
  const direct = cfg.gemini_api_key || cfg.geminiApiKey || cfg.api_key || '';
  if (String(direct).trim()) return String(direct).trim();
  try {
    if (typeof dbStore.getBotConfig === 'function') {
      const bc = dbStore.getBotConfig(botId) || {};
      if (bc.gemini_api_key) return String(bc.gemini_api_key).trim();
    }
  } catch (_) {}
  if (process.env.GEMINI_API_KEY) return String(process.env.GEMINI_API_KEY).trim();
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.trim().match(/^(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*(.+)$/);
        if (m && m[1]) return m[1].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  } catch (_) {}
  return '';
}

function extractStorePaymentProfiles(cfg = {}) {
  const paymentChunks = [];
  const allowedAccounts = new Set();
  const allowedNames = new Set();

  const addName = (raw) => {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (clean.length >= 3) allowedNames.add(clean);
  };

  addName(cfg.store_name || cfg.nama_toko);
  addName(cfg.admin_name || cfg.nama_admin || cfg.owner_name);
  addName(cfg.qris_merchant_name || cfg.merchant_name);

  for (const [k, v] of Object.entries(cfg || {})) {
    if (v === null || v === undefined || v === '') continue;
    if (/(?:rekening|norek|bank|ewallet|payment|qris|account|knowledge|description)/i.test(k)) {
      paymentChunks.push(typeof v === 'string' ? v : JSON.stringify(v));
    }
  }

  const combinedText = paymentChunks.join('\n');
  for (const m of combinedText.matchAll(/\b\d{6,20}\b/g)) {
    allowedAccounts.add(m[0]);
  }
  for (const m of combinedText.matchAll(/(?:a\.?\s*n\.?|atas\s+nama)\s*[:\-]?\s*([A-Za-z0-9 .,'-]{3,50})/gi)) {
    const candidate = String(m[1] || '').split(/[\n\r|;/()]/)[0].trim();
    addName(candidate);
  }

  const hasQris = Boolean(
    cfg.qris_image_url || cfg.qris_url || cfg.qris_data || /\bqris\b/i.test(combinedText)
  );

  return {
    allowedAccounts: Array.from(allowedAccounts),
    allowedNames: Array.from(allowedNames),
    hasQris
  };
}

function normalizeNameTokens(raw) {
  const stopWords = new Set(['AN', 'BPK', 'BAPAK', 'IBU', 'SDR', 'SDRI', 'PT', 'CV', 'UD', 'TOKO', 'DAN']);
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t));
}

function isAccountNumberMatch(receiptAccRaw, allowedAccounts) {
  const raw = String(receiptAccRaw || '').trim();
  if (!raw) return false;
  const fullDigits = raw.replace(/\D/g, '');
  const chunks = raw.split(/\D+/).filter(Boolean);
  const lastChunk = chunks.length ? chunks[chunks.length - 1] : '';
  const firstChunk = chunks.length >= 2 ? chunks[0] : '';

  for (const acc of allowedAccounts) {
    if (fullDigits.length >= 6 && (acc === fullDigits || acc.endsWith(fullDigits) || fullDigits.endsWith(acc))) {
      return true;
    }
    if (lastChunk.length >= 4 && acc.endsWith(lastChunk)) {
      if (!firstChunk || firstChunk.length < 2 || acc.startsWith(firstChunk)) return true;
    }
  }
  return false;
}

function isRecipientNameMatch(receiptNameRaw, allowedNames) {
  const rTokens = normalizeNameTokens(receiptNameRaw);
  if (!rTokens.length) return false;

  for (const allowed of allowedNames) {
    const aTokens = normalizeNameTokens(allowed);
    if (!aTokens.length) continue;
    let hits = 0;
    for (const rt of rTokens) {
      if (aTokens.some((at) => at === rt || (rt.length >= 5 && at.startsWith(rt.slice(0, 5))) || (at.length >= 5 && rt.startsWith(at.slice(0, 5))))) {
        hits += 1;
      }
    }
    const minRequired = Math.min(2, Math.max(1, Math.min(rTokens.length, aTokens.length)));
    if (hits >= minRequired) return true;
  }
  return false;
}

function verifyStoreAccountMatch(extracted, cfg = {}) {
  const profile = extractStorePaymentProfiles(cfg);
  const bank = String(extracted.bank_tujuan || '').trim().toUpperCase();
  const accRaw = String(extracted.rekening_tujuan || '').trim();
  const nameRaw = String(extracted.nama_penerima || '').trim();
  const isQrisReceipt = bank.includes('QRIS') || /\bqris\b/i.test(String(extracted.keterangan || ''));

  if (!profile.allowedAccounts.length && !profile.hasQris) {
    return { matched: false, reason: 'Data rekening toko belum diatur pada menu Data Toko' };
  }

  const accOk = isQrisReceipt
    ? profile.hasQris
    : isAccountNumberMatch(accRaw, profile.allowedAccounts);
  if (!accOk) {
    return {
      matched: false,
      reason: `No.Rek tujuan (${accRaw || 'tidak terbaca'}) tidak sesuai rekening toko`
    };
  }

  const nameOk = isRecipientNameMatch(nameRaw, profile.allowedNames);
  if (!nameOk) {
    return {
      matched: false,
      reason: `Nama penerima (${nameRaw || 'tidak terbaca'}) tidak sesuai data toko`
    };
  }

  return {
    matched: true,
    matchedAccountLabel: [bank || (isQrisReceipt ? 'QRIS' : 'Transfer'), accRaw, nameRaw ? `a.n. ${nameRaw}` : '']
      .filter(Boolean)
      .join(' ')
  };
}

async function analyzeTransferReceiptOcr(apiKey, buffer, mimeType, captionText = '') {
  if (!apiKey || !buffer || typeof fetch !== 'function') return null;
  const models = ['gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];
  const prompt = [
    'Ekstrak data struk bukti transfer/QRIS Indonesia ini dalam JSON valid.',
    'Jika gambar BUKAN bukti transfer/pembayaran, isi "is_transfer_proof": false.',
    'Format JSON wajib:',
    '{"is_transfer_proof": true, "nominal": 150000, "bank_asal": "BCA", "rekening_asal": "", "nama_pengirim": "NAMA PENGIRIM", "bank_tujuan": "BCA", "rekening_tujuan": "1234567890", "nama_penerima": "NAMA PENERIMA", "tanggal_transfer": "YYYY-MM-DD", "jam_transfer": "HH:MM", "nomor_referensi": "", "keterangan": ""}',
    captionText ? `Caption pengirim: "${captionText}"` : ''
  ].filter(Boolean).join('\n');

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mimeType || 'image/jpeg', data: buffer.toString('base64') } }] }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 768, responseMimeType: 'application/json' }
          })
        }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const m = raw.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse((m ? m[0] : raw).replace(/```json|```/gi, '').trim());
      if (parsed && typeof parsed === 'object') {
        parsed.nominal = parseNominalValue(parsed.nominal);
        return parsed;
      }
    } catch (_) {}
  }
  return null;
}

async function findMatchingStoreTransaction(botId, nominal, proofInfo = {}) {
  const targetNominal = Math.round(Number(nominal) || 0);
  if (targetNominal <= 0) return null;

  const baseMs = Number(proofInfo.proofTimeMs || Date.now());
  const receiptDateMs = proofInfo.receiptDate ? Date.parse(`${proofInfo.receiptDate}T00:00:00+08:00`) : NaN;
  const earliestMs = Number.isFinite(receiptDateMs)
    ? Math.min(baseMs - 14 * 86400000, receiptDateMs - 3 * 86400000)
    : baseMs - 14 * 86400000;
  const minIso = new Date(earliestMs).toISOString();
  const maxIso = new Date(baseMs + 2 * 86400000).toISOString();

  let rows = [];
  try {
    rows = getMirrorIncomingTransaksiRange(minIso, maxIso, botId) || [];
  } catch (_) {}

  if (!rows.length && typeof fetch === 'function') {
    try {
      const creds = getAccountSupabaseCredentials(botId);
      if (creds.supabaseUrl && creds.supabaseAnonKey) {
        const url = `${creds.supabaseUrl}/rest/v1/transaksi?select=id,waktu,tipe,kategori,metode,keterangan,masuk,subjek&masuk=eq.${targetNominal}&waktu=gte.${encodeURIComponent(minIso)}&order=waktu.desc&limit=30`;
        const r = await fetch(url, {
          headers: { apikey: creds.supabaseAnonKey, Authorization: `Bearer ${creds.supabaseAnonKey}` }
        });
        if (r.ok) rows = await r.json();
      }
    } catch (_) {}
  }

  const usedIds = new Set();
  try {
    const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (_db) {
      const sentRows = _db.prepare("SELECT matched_trx_id FROM wa_pending_transfers WHERE bot_id = ? AND status = 'sent' AND matched_trx_id != ''").all(botId);
      for (const sr of sentRows) usedIds.add(String(sr.matched_trx_id));
    }
  } catch (_) {}

  const senderHint = `${proofInfo.senderBankName || ''} ${proofInfo.senderName || ''}`.toLowerCase();
  const candidates = rows.filter((t) => {
    if (Math.round(Number(t.masuk) || 0) !== targetNominal) return false;
    if (usedIds.has(String(t.id))) return false;
    const blob = `${t.tipe || ''} ${t.kategori || ''} ${t.keterangan || ''}`.toLowerCase();
    return !/\b(?:dihapus|batal|void)\b/.test(blob);
  });

  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    const aText = `${a.subjek || ''} ${a.keterangan || ''}`.toLowerCase();
    const bText = `${b.subjek || ''} ${b.keterangan || ''}`.toLowerCase();
    const aScore = senderHint && aText.includes(senderHint.trim()) ? 10 : 0;
    const bScore = senderHint && bText.includes(senderHint.trim()) ? 10 : 0;
    if (bScore !== aScore) return bScore - aScore;
    return Math.abs(Date.parse(a.waktu || '') - baseMs) - Math.abs(Date.parse(b.waktu || '') - baseMs);
  });

  return candidates[0];
}

function getTargetForwardGroupJids(botId, cfg = {}) {
  const jids = new Set();
  let raw = cfg.group_forward_targets;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try { raw = JSON.parse(raw); } catch (_) {}
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) {
        jids.add(item.includes('@') ? item.trim() : `${item.trim()}@g.us`);
      } else if (item && typeof item === 'object' && item.enabled !== false) {
        const g = String(item.group_jid || item.jid || '').trim();
        const tr = Array.isArray(item.triggers) ? item.triggers.map((x) => String(x).toLowerCase()) : ['semua'];
        if (g && (tr.includes('semua') || tr.includes('all') || tr.includes('bukti_transfer'))) {
          jids.add(g.includes('@') ? g : `${g}@g.us`);
        }
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const part of raw.split(/[\n,;]+/)) {
      const g = part.trim();
      if (g) jids.add(g.includes('@') ? g : `${g}@g.us`);
    }
  }
  return Array.from(jids);
}

function trackSentIdSafe(sent) {
  const id = sent?.key?.id;
  if (!id) return;
  if (botSentMessageIds instanceof Set) botSentMessageIds.add(id);
  else if (botSentMessageIds instanceof Map) botSentMessageIds.set(id, Date.now());
}

async function forwardVerifiedProofToGroups({ sock, botId, cfg, proofData, trx, modeLabel = 'TERVERIFIKASI OTOMATIS' }) {
  const activeSock = sock || sessions.get(botId)?.sock;
  if (!activeSock) return false;
  const targets = getTargetForwardGroupJids(botId, cfg);
  if (!targets.length) return false;

  const senderPhone = normalizePhoneNumber(proofData.sender_number || proofData.sender_jid || '');
  const caption = [
    `✅ *BUKTI TRANSFER ${modeLabel}*`,
    `• Dari WA: ${proofData.sender_name || '-'} (${senderPhone ? '+' + senderPhone : '-'})`,
    `• Nominal TF: *${formatRupiah(proofData.detected_nominal)}*`,
    `• Rekening Toko: *${proofData.matched_account_label || [proofData.bank_or_method, proofData.recipient_account, proofData.recipient_name].filter(Boolean).join(' ') || '-'}*`,
    proofData.sender_bank_name ? `• Pengirim Struk: ${proofData.sender_bank_name}` : '',
    trx ? `• Cocok Transaksi: *${trx.id}* (${trx.subjek || trx.kategori || 'Transaksi Masuk'})` : '• Cocok Transaksi: *Konfirmasi Manual Admin*',
    proofData.incoming_text ? `• Catatan Pengirim: ${proofData.incoming_text}` : ''
  ].filter(Boolean).join('\n');

  let fileBuf = Buffer.isBuffer(proofData._buffer) ? proofData._buffer : null;
  if (!fileBuf && proofData.media_url) {
    const cleanRel = String(proofData.media_url).replace(/^\/+/, '').replace(/\//g, path.sep);
    const candidatePaths = [
      path.join(ROOT_DIR, cleanRel),
      path.join(UPLOADS_DIR, path.basename(cleanRel))
    ];
    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        fileBuf = fs.readFileSync(p);
        break;
      }
    }
  }

  const fwdContext = { isForwarded: true, forwardingScore: 1 };
  let sentCount = 0;

  for (const groupJid of targets) {
    try {
      let sent = null;
      if (fileBuf && fileBuf.length > 0 && proofData.media_type === 'image') {
        sent = await activeSock.sendMessage(groupJid, {
          image: fileBuf,
          mimetype: proofData.media_mimetype || 'image/jpeg',
          caption,
          contextInfo: fwdContext
        });
      } else if (fileBuf && fileBuf.length > 0) {
        sent = await activeSock.sendMessage(groupJid, {
          document: fileBuf,
          mimetype: proofData.media_mimetype || 'application/pdf',
          fileName: proofData.media_filename || 'bukti-transfer.pdf',
          caption,
          contextInfo: fwdContext
        });
      } else {
        sent = await activeSock.sendMessage(groupJid, { text: caption, contextInfo: fwdContext });
      }
      trackSentIdSafe(sent);
      sentCount += 1;
    } catch (err) {
      console.warn(`[SECRETARY_TF][${botId}] Gagal forward ke grup ${groupJid}:`, err.message);
    }
  }
  return sentCount > 0;
}

async function handleIncomingSecretaryTransferProof({
  sock, botId, msg, cfg, senderPhone, senderName, remoteJid, text, mediaType, quotedMsg, msgId
}) {
  const activeMediaType = mediaType || (quotedMsg?.imageMessage ? 'image' : quotedMsg?.documentMessage ? 'document' : '');
  if (activeMediaType !== 'image' && activeMediaType !== 'document') return false;

  const targetMsg = mediaType ? msg : { key: { remoteJid, id: msgId || `q_${Date.now()}` }, message: quotedMsg };
  const unwrapped = unwrapMessageContent(targetMsg?.message) || {};
  const doc = unwrapped.documentMessage;
  if (activeMediaType === 'document') {
    const mime = String(doc?.mimetype || '').toLowerCase();
    const fn = String(doc?.fileName || '').toLowerCase();
    if (!mime.includes('pdf') && !fn.endsWith('.pdf')) return false;
  }

  let buffer = null;
  if (Buffer.isBuffer(targetMsg?._wwebjsMedia?.buffer)) {
    buffer = targetMsg._wwebjsMedia.buffer;
  } else if (Buffer.isBuffer(msg?._wwebjsMedia?.buffer)) {
    buffer = msg._wwebjsMedia.buffer;
  } else if (baileys && typeof baileys.downloadMediaMessage === 'function') {
    try {
      buffer = await baileys.downloadMediaMessage(targetMsg, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    } catch (_) {}
  }

  if (!buffer || !buffer.length) {
    console.warn(`[SECRETARY_TF][${botId}] Gagal mengambil buffer media dari ${senderPhone || remoteJid}`);
    return false;
  }
  console.log(`[SECRETARY_TF][${botId}] Memeriksa bukti TF dari ${senderPhone || remoteJid} (${buffer.length} bytes)...`);

  const mimeType = activeMediaType === 'image'
    ? (unwrapped.imageMessage?.mimetype || 'image/jpeg')
    : (doc?.mimetype || 'application/pdf');
  const fileName = activeMediaType === 'document' ? (doc?.fileName || 'bukti-transfer.pdf') : 'bukti-transfer.jpg';

  const secTfDir = path.join(UPLOADS_DIR, 'secretary-tf');
  fs.mkdirSync(secTfDir, { recursive: true });
  const ext = activeMediaType === 'document' ? 'pdf' : (mimeType.includes('png') ? 'png' : 'jpg');
  const storedName = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
  fs.writeFileSync(path.join(secTfDir, storedName), buffer);
  const mediaUrl = `/uploads/secretary-tf/${storedName}`;

  const apiKey = resolveGeminiApiKey(cfg, botId);
  const ocr = await analyzeTransferReceiptOcr(apiKey, buffer, mimeType, text);
  const hasTfHint = /\b(?:tf|transfer|bukti|bayar|dp|lunas|bca|bri|bni|mandiri|bsi|qris|dana|ovo|gopay)\b/i.test(text || '');
  if (!ocr || (ocr.is_transfer_proof === false && !Number(ocr.nominal) && !hasTfHint)) {
    return false;
  }

  const proofTimeMs = Date.now();
  const storeCheck = verifyStoreAccountMatch(ocr, cfg);
  const matchedTrx = storeCheck.matched
    ? await findMatchingStoreTransaction(botId, ocr.nominal, {
        proofTimeMs,
        receiptDate: ocr.tanggal_transfer || '',
        senderName,
        senderBankName: `${ocr.bank_asal || ''} ${ocr.nama_pengirim || ''}`.trim()
      })
    : null;

  const proofPayload = {
    message_id: msgId || `sec_${proofTimeMs}`,
    sender_jid: remoteJid,
    sender_number: senderPhone,
    sender_name: senderName,
    incoming_text: text || '',
    media_url: mediaUrl,
    media_type: activeMediaType,
    media_filename: fileName,
    media_mimetype: mimeType,
    detected_nominal: Number(ocr.nominal) || 0,
    bank_or_method: ocr.bank_tujuan || '',
    sender_bank_name: [ocr.bank_asal, ocr.nama_pengirim].filter(Boolean).join(' - '),
    recipient_name: ocr.nama_penerima || '',
    recipient_account: ocr.rekening_tujuan || '',
    matched_account_label: storeCheck.matchedAccountLabel || '',
    proof_time_ms: proofTimeMs,
    expires_at_ms: proofTimeMs + 7 * 86400000
  };

  if (storeCheck.matched && matchedTrx) {
    const fwdOk = await forwardVerifiedProofToGroups({
      sock,
      botId,
      cfg,
      proofData: { ...proofPayload, _buffer: buffer },
      trx: matchedTrx,
      modeLabel: 'TERVERIFIKASI OTOMATIS'
    });
    if (fwdOk) {
      if (typeof dbStore.insertPendingTransfer === 'function' && typeof dbStore.markPendingTransferSent === 'function') {
        const rowId = dbStore.insertPendingTransfer(botId, proofPayload);
        if (rowId) dbStore.markPendingTransferSent(rowId, matchedTrx.id);
      }
      return true;
    }
  }

  const pendingReason = !storeCheck.matched
    ? storeCheck.reason
    : `Nominal ${formatRupiah(ocr.nominal)} belum sesuai/belum ada di data transaksi`;

  console.log(`[SECRETARY_TF][${botId}] Masuk daftar pending: ${pendingReason}`);
  if (typeof dbStore.insertPendingTransfer === 'function') {
    const rowId = dbStore.insertPendingTransfer(botId, proofPayload);
    if (rowId && typeof dbStore.markPendingTransferChecked === 'function') {
      dbStore.markPendingTransferChecked(rowId, pendingReason);
    }
  }
  return true;
}

async function processPendingSecretaryTransfers(onlyBotId = '') {
  if (typeof dbStore.getDuePendingTransfers !== 'function') return 0;
  const dueRows = dbStore.getDuePendingTransfers(50) || [];
  let forwarded = 0;

  for (const row of dueRows) {
    if (onlyBotId && resolveMirrorBotId(row.bot_id) !== resolveMirrorBotId(onlyBotId)) continue;
    const rawCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(row.bot_id) || {} : {};
    const cfg = typeof dbStore.getEffectiveStoreConfig === 'function' ? dbStore.getEffectiveStoreConfig(rawCfg) : rawCfg;

    const storeCheck = verifyStoreAccountMatch({
      bank_tujuan: row.bank_or_method,
      rekening_tujuan: row.recipient_account,
      nama_penerima: row.recipient_name,
      keterangan: row.incoming_text
    }, cfg);

    if (!storeCheck.matched) {
      if (typeof dbStore.markPendingTransferChecked === 'function') {
        dbStore.markPendingTransferChecked(row.id, storeCheck.reason);
      }
      continue;
    }

    const trx = await findMatchingStoreTransaction(row.bot_id, row.detected_nominal, {
      proofTimeMs: row.proof_time_ms,
      senderName: row.sender_name,
      senderBankName: row.sender_bank_name
    });

    if (!trx) {
      if (typeof dbStore.markPendingTransferChecked === 'function') {
        dbStore.markPendingTransferChecked(row.id, `Nominal ${formatRupiah(row.detected_nominal)} belum ada di data transaksi`);
      }
      continue;
    }

    const enriched = { ...row, matched_account_label: storeCheck.matchedAccountLabel };
    const sent = await forwardVerifiedProofToGroups({
      botId: row.bot_id,
      cfg,
      proofData: enriched,
      trx,
      modeLabel: 'TERVERIFIKASI OTOMATIS (DARI PENDING)'
    });

    if (sent && typeof dbStore.markPendingTransferSent === 'function') {
      dbStore.markPendingTransferSent(row.id, trx.id);
      forwarded += 1;
    }
  }
  return forwarded;
}

async function confirmPendingTransferManually(botId, pendingId) {
  const rows = typeof dbStore.listPendingTransfers === 'function' ? dbStore.listPendingTransfers(botId, 200) : [];
  const item = rows.find((r) => Number(r.id) === Number(pendingId));
  if (!item) return { ok: false, error: `ID pending #${pendingId} tidak ditemukan.` };

  const rawCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(botId) || {} : {};
  const cfg = typeof dbStore.getEffectiveStoreConfig === 'function' ? dbStore.getEffectiveStoreConfig(rawCfg) : rawCfg;
  const sent = await forwardVerifiedProofToGroups({
    botId,
    cfg,
    proofData: item,
    trx: null,
    modeLabel: 'KONFIRMASI MANUAL ADMIN'
  });

  if (!sent) {
    return { ok: false, error: 'Gagal mengirim ke grup tujuan. Pastikan grup tujuan forward sudah diatur & bot terhubung.' };
  }
  if (typeof dbStore.markPendingTransferSent === 'function') {
    dbStore.markPendingTransferSent(item.id, 'MANUAL_CONFIRMED');
  }
  return { ok: true, item };
}

async function handleAdminPendingTransferCommand({ sock, botId, remoteJid, text, cfg, msg }) {
  const clean = String(text || '').trim();
  if (/^(?:\/pendingtf|(?:daftar|list|cek)\s+pending\s*(?:tf|transfer))$/i.test(clean)) {
    const items = typeof dbStore.listPendingTransfers === 'function' ? dbStore.listPendingTransfers(botId, 50) : [];
    const reply = !items.length
      ? '✅ Tidak ada bukti transfer dalam daftar *Pending* saat ini.'
      : [
          `⏳ *DAFTAR BUKTI TRANSFER PENDING (${items.length})*`,
          '',
          ...items.map((it) =>
            `• *ID #${it.id}* | *${formatRupiah(it.detected_nominal)}*\n` +
            `  Pengirim: ${it.sender_name || '-'} (+${it.sender_number || '-'})\n` +
            `  Tujuan Struk: ${[it.bank_or_method, it.recipient_account, it.recipient_name].filter(Boolean).join(' ') || '-'}\n` +
            `  Alasan Pending: _${it.error_msg || 'Menunggu kecocokan data'}_`
          ),
          '',
          'Ketik */konfirmtf <ID>* untuk meneruskan manual ke grup, atau */tolaktf <ID>* untuk menghapus.'
        ].join('\n');
    const sent = await sock.sendMessage(remoteJid, { text: reply }, { quoted: msg });
    trackSentIdSafe(sent);
    return { handled: true };
  }

  const confirmMatch = clean.match(/^(?:\/konfirmtf|\/acctf|(?:konfirmasi|acc)\s+(?:pending\s*)?(?:tf|transfer))\s+#?(\d+)$/i);
  if (confirmMatch) {
    const id = Number(confirmMatch[1]);
    const res = await confirmPendingTransferManually(botId, id);
    const sent = await sock.sendMessage(
      remoteJid,
      { text: res.ok ? `✅ Bukti transfer *ID #${id}* (${formatRupiah(res.item.detected_nominal)}) telah dikonfirmasi manual dan diteruskan ke grup.` : `⚠️ ${res.error}` },
      { quoted: msg }
    );
    trackSentIdSafe(sent);
    return { handled: true };
  }

  const delMatch = clean.match(/^(?:\/tolaktf|\/hapuspendingtf|(?:tolak|hapus)\s+pending\s*(?:tf|transfer))\s+#?(\d+)$/i);
  if (delMatch) {
    const id = Number(delMatch[1]);
    if (typeof dbStore.deletePendingTransfer === 'function') {
      dbStore.deletePendingTransfer(botId, id);
    }
    const sent = await sock.sendMessage(remoteJid, { text: `🗑️ Bukti transfer pending *ID #${id}* telah dihapus.` }, { quoted: msg });
    trackSentIdSafe(sent);
    return { handled: true };
  }

  return { handled: false };
}

if (!global.__secretaryPendingWorkerStarted) {
  global.__secretaryPendingWorkerStarted = true;
  setInterval(() => {
    processPendingSecretaryTransfers().catch(() => {});
  }, 20000);
}

module.exports = {
  handleIncomingSecretaryTransferProof,
  processPendingSecretaryTransfers,
  confirmPendingTransferManually,
  handleAdminPendingTransferCommand
};
