const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { downloadMediaMessage, downloadContentFromMessage } = require('@whiskeysockets/baileys');
const dbStore = require('../../database');
const stateMod = require('../state');
const helpers = require('../utils/helpers');
const { isSupabaseConfigured, findMatchingIncomingTransaction } = require('./supabaseService');
const aiService = require('./aiService');
const notaService = require('./notaService');

function fmtRp(n) { return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID'); }

function getConfiguredStoreAccounts(cfg = {}) {
  const accounts = [];
  const mainBank = String(cfg.store_bank_name || '').trim();
  const mainAcc = String(cfg.store_account_number || '').trim();
  const mainHolder = String(cfg.store_account_holder || '').trim();
  const storeName = String(cfg.store_name || '').trim();
  if (mainBank || mainAcc || mainHolder) {
    accounts.push({
      label: [mainBank, mainAcc, mainHolder ? 'a.n. ' + mainHolder : ''].filter(Boolean).join(' '),
      bank: mainBank,
      number: mainAcc,
      digits: mainAcc.replace(/\D/g, ''),
      holder: mainHolder
    });
  }
  const rawExtra = String(cfg.store_extra_accounts || '').trim();
  if (rawExtra) {
    try {
      const parsed = JSON.parse(rawExtra);
      if (Array.isArray(parsed)) {
        for (const it of parsed) {
          if (typeof it === 'string' && it.trim()) {
            const d = it.replace(/\D/g, '');
            accounts.push({ label: it.trim(), bank: '', number: d, digits: d, holder: mainHolder });
          } else if (it && typeof it === 'object') {
            const b = String(it.bank || it.bank_name || '').trim();
            const n = String(it.number || it.account_number || it.rekening || '').trim();
            const h = String(it.holder || it.account_holder || it.atas_nama || mainHolder || '').trim();
            if (b || n || h) {
              accounts.push({
                label: [b, n, h ? 'a.n. ' + h : ''].filter(Boolean).join(' '),
                bank: b,
                number: n,
                digits: n.replace(/\D/g, ''),
                holder: h
              });
            }
          }
        }
      }
    } catch (_) {
      for (const l of rawExtra.split(/[\n;]+/)) {
        const c = l.trim();
        if (!c) continue;
        const d = c.replace(/\D/g, '');
        accounts.push({ label: c, bank: '', number: d, digits: d, holder: mainHolder });
      }
    }
  }
  if (accounts.length > 0 || cfg.store_qris_image) {
    const qrisMerchants = Array.from(new Set([cfg.store_qris_merchant, storeName, mainHolder].filter(Boolean)));
    for (const m of qrisMerchants) {
      accounts.push({ label: 'QRIS ' + m, bank: 'QRIS', number: '', digits: '', holder: m, isQris: true });
    }
  }
  return accounts;
}

function normalizePersonName(raw = '') {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\b(BPK|BP|IBU|SDR|SDRI|TN|NY|PT|CV|TBK)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesRecipientName(configuredHolder, receiptName) {
  const rec = normalizePersonName(receiptName);
  const hold = normalizePersonName(configuredHolder);
  if (!rec || !hold || hold.length < 3) return null;
  if (rec === hold || rec.includes(hold) || hold.includes(rec)) return true;
  const hWords = hold.split(' ').filter(Boolean);
  const rWords = rec.split(' ').filter(Boolean);
  if (!hWords.length || !rWords.length) return false;
  if (hWords.length === 1) {
    return rWords[0] === hWords[0] || (hWords[0].length >= 5 && rWords[0].startsWith(hWords[0]));
  }
  const firstOk = rWords[0] === hWords[0] || (rWords[0].length >= 4 && hWords[0].startsWith(rWords[0]));
  if (!firstOk) return false;
  if (rWords.length === 1) return false;
  let matchedCount = 1;
  for (let i = 1; i < rWords.length; i++) {
    const rw = rWords[i];
    const hit = hWords.slice(1).some((hw) => hw === rw || (rw.length === 1 && hw.startsWith(rw)) || (rw.length >= 4 && hw.startsWith(rw)));
    if (!hit) return false;
    matchedCount++;
  }
  return matchedCount >= 2;
}

function matchesAccountNumber(configuredDigits, receiptRawAcc) {
  const raw = String(receiptRawAcc || '').trim();
  const recDigits = raw.replace(/\D/g, '');
  if (!recDigits || !configuredDigits) return null;
  const isMasked = /[*xX?]/.test(raw);
  if (isMasked) {
    const parts = raw.split(/[^0-9]+/).filter(Boolean);
    if (parts.length >= 2) {
      const head = parts[0];
      const tail = parts[parts.length - 1];
      return configuredDigits.startsWith(head) && configuredDigits.endsWith(tail) && (head.length + tail.length >= 4);
    }
    return recDigits.length >= 3 && (configuredDigits.endsWith(recDigits) || configuredDigits.startsWith(recDigits));
  }
  if (configuredDigits === recDigits) return true;
  if (recDigits.length >= 8 && (recDigits.endsWith(configuredDigits) || configuredDigits.endsWith(recDigits))) return true;
  if (recDigits.length >= 4 && recDigits.length <= 6 && configuredDigits.endsWith(recDigits)) return true;
  return false;
}

function validateTransferDestination(extracted = {}, cfg = {}) {
  const storeAccounts = getConfiguredStoreAccounts(cfg);
  const nonQris = storeAccounts.filter((a) => !a.isQris);
  if (nonQris.length === 0) {
    return { isValid: false, matchedLabel: '', availableSummary: '', reason: 'no_configured_account' };
  }
  const availableSummary = nonQris.map((a) => '- ' + a.label).join('\n');
  const recBank = String(extracted.recipient_bank || '').toLowerCase().trim();
  const methodLower = String(extracted.bank_or_method || '').toLowerCase().trim();
  const isQris = /qris/i.test(recBank) || /qris/i.test(methodLower);

  for (const acc of nonQris) {
    const bankLower = String(acc.bank || '').toLowerCase().trim();
    if (recBank && bankLower && !isQris && !recBank.includes(bankLower) && !bankLower.includes(recBank)) {
      continue;
    }
    const accCheck = matchesAccountNumber(acc.digits, extracted.recipient_account);
    const nameCheck = matchesRecipientName(acc.holder, extracted.recipient_name);

    if (accCheck === false || nameCheck === false) continue;

    if (acc.digits && acc.holder) {
      if (accCheck === true && nameCheck === true) {
        return { isValid: true, matchedLabel: acc.label, availableSummary };
      }
      if (accCheck === true && nameCheck === null) {
        return { isValid: true, matchedLabel: acc.label, availableSummary };
      }
      if (nameCheck === true && accCheck === null) {
        return { isValid: true, matchedLabel: acc.label, availableSummary };
      }
    } else if (acc.digits && accCheck === true) {
      return { isValid: true, matchedLabel: acc.label, availableSummary };
    } else if (acc.holder && nameCheck === true) {
      return { isValid: true, matchedLabel: acc.label, availableSummary };
    }
  }

  if (isQris) {
    for (const acc of storeAccounts.filter((a) => a.isQris)) {
      const nameCheck = matchesRecipientName(acc.holder, extracted.recipient_name);
      if (nameCheck === true) {
        return { isValid: true, matchedLabel: 'QRIS (' + acc.holder + ')', availableSummary };
      }
    }
  }

  return { isValid: false, matchedLabel: '', availableSummary, reason: 'destination_mismatch' };
}

async function saveIncomingMediaFile(sock, botId, msg, content, mediaType) {
  const uploadsDir = stateMod.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
  const isImg = mediaType === 'image';
  const mediaObj = isImg ? content?.imageMessage : content?.documentMessage;
  if (!mediaObj) return null;
  const mimeType = String(mediaObj.mimetype || (isImg ? 'image/jpeg' : 'application/pdf')).trim();
  const origName = String(mediaObj.fileName || (isImg ? 'bukti.jpg' : 'bukti.pdf')).trim();
  if (!isImg && !mimeType.toLowerCase().includes('pdf') && !origName.toLowerCase().endsWith('.pdf')) return null;
  let buffer = null;
  try {
    buffer = (Buffer.isBuffer(msg?._wwebjsMedia?.buffer) ? msg._wwebjsMedia.buffer : await downloadMediaMessage(msg, 'buffer', {}, { reuploadRequest: sock?.updateMediaMessage }));
  } catch (_) {
    const stream = await downloadContentFromMessage(mediaObj, isImg ? 'image' : 'document');
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    buffer = Buffer.concat(chunks);
  }
  if (!buffer || !buffer.length) return null;
  const ext = isImg ? (mimeType.includes('png') ? '.png' : '.jpg') : '.pdf';
  const savedName = botId + '_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex') + ext;
  const filePath = path.join(uploadsDir, savedName);
  fs.writeFileSync(filePath, buffer);
  return { buffer, mimeType, fileName: origName, savedName, filePath, mediaUrl: '/uploads/' + savedName, base64: buffer.toString('base64') };
}

function fallbackParseReceiptText(text = '') {
  const raw = String(text || '');
  const rpMatch = raw.match(/(?:rp\.?\s*|nominal\s*:?\s*|total\s*:?\s*)([1-9]\d{0,2}(?:[.,]\d{3})+|\d{4,9})/i);
  const nominal = rpMatch ? Number(String(rpMatch[1]).replace(/\D/g, '')) || 0 : 0;
  const bankMatch = raw.match(/\b(BRI|BCA|BNI|MANDIRI|BSI|BTN|CIMB|PERMATA|DANAMON|SEABANK|JAGO|QRIS|DANA|OVO|GOPAY|SHOPEEPAY)\b/i);
  return { is_transfer_proof: false, detected_nominal: nominal, bank_or_method: bankMatch ? bankMatch[1].toUpperCase() : '', sender_bank_name: '', recipient_bank: '', recipient_name: '', recipient_account: '', ref_id: '' };
}

async function extractReceiptInfo(cfg, mediaInfo, caption) {
  const fb = fallbackParseReceiptText(caption);
  const genericKey = String(cfg.ai_api_key || cfg.api_key || '').trim();
  const geminiKey = String(cfg.gemini_api_key || (genericKey.startsWith('AIza') ? genericKey : '') || process.env.GEMINI_API_KEY || '').trim();
  const openrouterKey = String(cfg.openrouter_api_key || (genericKey.startsWith('sk-or-') ? genericKey : '') || process.env.OPENROUTER_API_KEY || '').trim();
  const groqKey = String(cfg.groq_api_key || (genericKey.startsWith('gsk_') ? genericKey : '') || process.env.GROQ_API_KEY || '').trim();
  const prompt = 'Analisis gambar/dokumen ini secara teliti. Apakah ini BUKTI TRANSFER / PEMBAYARAN yang sudah berhasil (transfer bank, e-wallet DANA/OVO/GoPay/ShopeePay, atau QRIS)? Balas HANYA JSON valid tanpa markdown dengan key: is_transfer_proof (boolean), detected_nominal (angka bulat NOMINAL POKOK transfer yang diterima tujuan, TIDAK termasuk biaya admin bank; contoh jika Nominal Rp635.000, Biaya Admin Rp6.500, Total Rp641.500 maka isi 635000), admin_fee (angka bulat biaya admin transfer jika tertera, isi 0 jika tidak ada), total_debited (angka bulat total transaksi/debet jika tertera), bank_or_method (nama bank/ewallet pengirim atau QRIS), sender_bank_name (bank/ewallet pengirim), recipient_bank (bank tujuan misal BCA/BRI/MANDIRI/QRIS), recipient_name (nama pemilik rekening/merchant penerima dana, bukan nama pengirim), recipient_account (nomor rekening/VA tujuan penerima persis seperti di struk termasuk tanda bintang * jika disamarkan, kosongkan jika tidak ada), ref_id (nomor referensi transaksi jika ada). Caption: ' + String(caption || '-');
  const sysPrompt = 'Ekstraktor struk transfer bank, e-wallet, dan QRIS Indonesia. Wajib memisahkan nominal pokok transfer dari biaya admin bank serta teliti membaca nama penerima dan nomor rekening tujuan. Output wajib JSON murni tanpa markdown.';
  const parseJsonResult = (rawRes) => {
    if (rawRes && rawRes.ok === false) throw new Error(rawRes.error || 'AI error');
    const rawOut = typeof rawRes === 'string' ? rawRes : (rawRes?.text || rawRes?.reply || '');
    const txt = String(rawOut).replace(/```json|```/gi, '').trim();
    const jStart = txt.indexOf('{'), jEnd = txt.lastIndexOf('}');
    if (jStart < 0 || jEnd <= jStart) throw new Error('JSON tidak ditemukan: ' + txt.slice(0, 80));
    const parsed = JSON.parse(txt.slice(jStart, jEnd + 1));
    const rawNominal = Math.round(Number(String(parsed.detected_nominal || 0).replace(/[^0-9]/g, '')) || fb.detected_nominal || 0);
    const adminFee = Math.round(Number(String(parsed.admin_fee || 0).replace(/[^0-9]/g, '')) || 0);
    const totalDebited = Math.round(Number(String(parsed.total_debited || 0).replace(/[^0-9]/g, '')) || 0);
    let cleanNominal = rawNominal;
    if (adminFee > 0 && totalDebited > adminFee && cleanNominal === totalDebited) {
      cleanNominal = totalDebited - adminFee;
    }
    return {
      is_transfer_proof: Boolean(parsed.is_transfer_proof),
      detected_nominal: cleanNominal,
      admin_fee: adminFee,
      total_debited: totalDebited || (adminFee > 0 ? cleanNominal + adminFee : cleanNominal),
      bank_or_method: String(parsed.bank_or_method || fb.bank_or_method || '').trim(),
      sender_bank_name: String(parsed.sender_bank_name || '').trim(),
      recipient_bank: String(parsed.recipient_bank || '').trim(),
      recipient_name: String(parsed.recipient_name || '').trim(),
      recipient_account: String(parsed.recipient_account || '').trim(),
      ref_id: String(parsed.ref_id || parsed.reference_id || '').trim()
    };
  };
  if (geminiKey && typeof aiService.callGeminiSingleModel === 'function') {
    let liveGemini = [];
    try {
      if (typeof aiService.fetchAvailableModelsForProvider === 'function') {
        liveGemini = (await aiService.fetchAvailableModelsForProvider('gemini', geminiKey)) || [];
      }
    } catch (_) {}
    const rawCfgModels = typeof aiService.parseModelList === 'function' ? aiService.parseModelList(cfg.gemini_models || cfg.ai_model, []) : [];
    const candidates = Array.from(new Set(['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', ...rawCfgModels, ...liveGemini, 'gemini-flash-latest']))
      .filter((m) => /^gemini-/i.test(String(m || '')) && !/embedding|imagen|veo|tts|aqa|robotics|computer-use/i.test(String(m || '')));
    for (const mdl of candidates.slice(0, 6)) {
      try {
        const res = await aiService.callGeminiSingleModel({ apiKey: geminiKey, model: mdl, systemPrompt: sysPrompt, userText: prompt, imageAttachment: { base64: mediaInfo.base64, mimeType: mediaInfo.mimeType }, temperature: 0.1, maxTokens: 2048 });
        const out = parseJsonResult(res);
        console.log('[RECEIPT_OCR] Sukses Gemini (' + mdl + '):', JSON.stringify(out));
        return out;
      } catch (err) {
        console.warn('[RECEIPT_OCR] Gagal Gemini (' + mdl + '):', err.message);
      }
    }
  }
  if (openrouterKey && typeof aiService.callOpenAICompatibleSingleModel === 'function') {
    const orModels = ['google/gemini-2.0-flash-001', 'google/gemini-2.5-flash', 'meta-llama/llama-3.2-11b-vision-instruct:free', 'qwen/qwen2.5-vl-72b-instruct:free', 'openrouter/free'];
    for (const mdl of orModels) {
      try {
        const res = await aiService.callOpenAICompatibleSingleModel({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: openrouterKey, model: mdl, systemPrompt: sysPrompt, userText: prompt, imageAttachment: { base64: mediaInfo.base64, mimeType: mediaInfo.mimeType }, temperature: 0.1, maxTokens: 1500 });
        const out = parseJsonResult(res);
        console.log('[RECEIPT_OCR] Sukses OpenRouter (' + mdl + '):', JSON.stringify(out));
        return out;
      } catch (err) {
        console.warn('[RECEIPT_OCR] Gagal OpenRouter (' + mdl + '):', err.message);
      }
    }
  }
  if (groqKey && typeof aiService.callOpenAICompatibleSingleModel === 'function') {
    for (const mdl of ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct']) {
      try {
        const res = await aiService.callOpenAICompatibleSingleModel({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: groqKey, model: mdl, systemPrompt: sysPrompt, userText: prompt, imageAttachment: { base64: mediaInfo.base64, mimeType: mediaInfo.mimeType }, temperature: 0.1, maxTokens: 1500 });
        const out = parseJsonResult(res);
        console.log('[RECEIPT_OCR] Sukses Groq (' + mdl + '):', JSON.stringify(out));
        return out;
      } catch (err) {
        console.warn('[RECEIPT_OCR] Gagal Groq (' + mdl + '):', err.message);
      }
    }
  }
  return fb;
}

const DUPLICATE_COOLDOWN_MS = 15 * 60 * 1000;
const HOLD_TRANSFER_WINDOW_MS = 24 * 60 * 60 * 1000;
const PROOF_LOGS_FILE = path.join(__dirname, '..', '..', 'data', 'transfer-proof-logs.json');
function readJsonSafe(fp, fb) { try { if (!fs.existsSync(fp)) return fb; return JSON.parse(fs.readFileSync(fp, 'utf8') || 'null') ?? fb; } catch (_) { return fb; } }
function writeJsonSafe(fp, val) { try { const d = path.dirname(fp); if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(fp, JSON.stringify(val, null, 2)); } catch (_) {} }
function readProofLogs() { const a = readJsonSafe(PROOF_LOGS_FILE, []); return Array.isArray(a) ? a : []; }
function writeProofLogs(list) { const cut = Date.now() - 7 * 86400000; writeJsonSafe(PROOF_LOGS_FILE, (Array.isArray(list) ? list : []).filter((x) => Number(x?.createdAt || 0) >= cut).slice(-1000)); }
function computeFileHash(fp) { try { if (!fp || !fs.existsSync(fp)) return ''; return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex'); } catch (_) { return ''; } }
function normalizeRefId(ex) { return String(ex?.ref_id || ex?.reference_id || ex?.no_referensi || '').trim(); }
const senderMediaQueues = new Map();
function enqueueSenderMedia(k, fn) { const p = senderMediaQueues.get(k) || Promise.resolve(); const n = p.then(fn, fn); senderMediaQueues.set(k, n.finally(() => { if (senderMediaQueues.get(k) === n) senderMediaQueues.delete(k); })); return n; }

function findDuplicateProof(botId, q) {
  const list = readProofLogs().filter((p) => p && p.botId === botId);
  for (const p of list) {
    if (q.msgId && p.msgId && p.msgId === q.msgId) return { isDuplicate: true, reason: 'message_id', existing: p };
    if (q.fileHash && p.fileHash && p.fileHash === q.fileHash) return { isDuplicate: true, reason: 'file_hash', existing: p };
    if (q.refId && p.refId && p.refId === q.refId && Number(p.nominal) === Number(q.nominal)) return { isDuplicate: true, reason: 'ref_id', existing: p };
  }
  if (q.senderPhone && Number(q.nominal) > 0) {
    const mA = String(q.method || '').trim().toLowerCase();
    for (const p of list) {
      if (p.senderPhone !== q.senderPhone || Number(p.nominal) !== Number(q.nominal)) continue;
      if (Date.now() - Number(p.createdAt || 0) > DUPLICATE_COOLDOWN_MS) continue;
      if (q.refId && p.refId && q.refId !== p.refId) continue;
      const mB = String(p.method || '').trim().toLowerCase();
      if (mA && mB && mA !== mB) continue;
      return { isDuplicate: true, reason: 'recent_same_nominal', existing: p };
    }
  }
  return { isDuplicate: false };
}

function isTrxAlreadyClaimed(botId, trxId) {
  const c = String(trxId || '').trim();
  if (!c || c === 'COCOK' || c === 'EXPIRED_MANUAL' || c === 'DUPLICATE_TRX_CLAIMED') return false;
  return readProofLogs().some((p) => p && p.botId === botId && String(p.trxId || '').trim() === c);
}

function getClaimedTrxIds(botId) {
  return readProofLogs()
    .filter((p) => p && p.botId === botId && p.trxId && !['COCOK', 'EXPIRED_MANUAL', 'DUPLICATE_TRX_CLAIMED'].includes(String(p.trxId).trim()))
    .map((p) => String(p.trxId).trim());
}

function buildCandidateNominals(extracted = {}) {
  const base = Math.round(Number(extracted.detected_nominal) || 0);
  const totalDeb = Math.round(Number(extracted.total_debited) || 0);
  const adminFee = Math.round(Number(extracted.admin_fee) || 0);
  const list = [];
  if (base > 0) list.push(base);
  if (totalDeb > 0 && !list.includes(totalDeb)) list.push(totalDeb);
  if (adminFee > 0 && totalDeb > adminFee && !list.includes(totalDeb - adminFee)) {
    list.unshift(totalDeb - adminFee);
  }
  const sBank = String(extracted.sender_bank_name || extracted.bank_or_method || '').toLowerCase();
  const rBank = String(extracted.recipient_bank || '').toLowerCase();
  const isCrossBank = sBank && rBank && !sBank.includes(rBank) && !rBank.includes(sBank);
  if (adminFee === 0 && isCrossBank && base > 10000) {
    if (!list.includes(base - 6500)) list.push(base - 6500);
    if (!list.includes(base - 2500)) list.push(base - 2500);
  }
  return list.filter((n) => n > 0);
}

function recordTransferProof(entry) { const list = readProofLogs(); list.push({ ...entry, createdAt: entry.createdAt || Date.now() }); writeProofLogs(list); }
function updateRecordedTransferProof(id, patch) { if (!id) return; const list = readProofLogs(); let ch = false; for (let i = 0; i < list.length; i++) { if (list[i] && list[i].id === id) { list[i] = { ...list[i], ...patch }; ch = true; } } if (ch) writeProofLogs(list); }
function formatWitaClock(ts) { try { return new Date(Number(ts || Date.now())).toLocaleTimeString('id-ID', { timeZone: 'Asia/Makassar', hour: '2-digit', minute: '2-digit' }) + ' WITA'; } catch (_) { return 'sebelumnya'; } }

function extractTrxDisplayDetails(trx) {
  if (!trx) return { trxId: '', trxKet: '' };
  const trxId = String(trx.code || trx.id || trx.kode_transaksi || 'COCOK').trim();
  const rawKet = String(trx.itemsSummary || trx.keterangan || '-').split(' ').filter(Boolean).join(' ').trim();
  const sub = String(trx.customerName || trx.subjek || '').trim();
  let trxKet = rawKet;
  if (sub && sub !== 'Pelanggan' && !rawKet.toLowerCase().includes(sub.toLowerCase())) {
    trxKet = rawKet && rawKet !== '-' ? sub + ' - ' + rawKet : sub;
  }
  if (Number(trx.remaining || 0) > 0) trxKet += ' (DP / Sisa: ' + fmtRp(trx.remaining) + ')';
  return { trxId, trxKet };
}

function formatWitaDateTime(tsMs) {
  try {
    return new Date(Number(tsMs || Date.now())).toLocaleString('id-ID', {
      timeZone: 'Asia/Makassar',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' WITA';
  } catch (_) {
    return '-';
  }
}

function buildTransferCaption(cfg, botId, info) {
  const storeLabel = String(cfg.store_name || botId || 'Toko').trim();
  const waktuStr = formatWitaDateTime(info.proofTimeMs || Date.now());
  return [
    '\u2705 *BUKTI TRANSFER TERVERIFIKASI OTOMATIS*',
    '\uD83C\uDFEA *Toko:* ' + storeLabel,
    '\uD83D\uDC64 *Pengirim:* ' + (info.senderName || '-') + (info.senderPhone ? ' (' + info.senderPhone + ')' : ''),
    '\uD83D\uDCB0 *Nominal:* *' + fmtRp(info.nominal) + '*',
    info.method ? '\uD83C\uDFE6 *Bank/Metode:* ' + info.method : '',
    info.matchedAccount ? '\uD83C\uDFAF *Tujuan:* ' + info.matchedAccount : '',
    info.trxId ? '\uD83E\uDDFE *ID Transaksi:* *' + info.trxId + '*' : '',
    info.trxKet ? '\uD83D\uDCDD *Keterangan:* ' + info.trxKet : '',
    '\uD83D\uDD52 *Waktu:* ' + waktuStr,
    '\uD83D\uDCCC *Status:* ' + (info.trxLabel || 'Cocok dengan Data Transaksi')
  ].filter(Boolean).join('\n');
}

function resolveTransferTargetJids(cfg, botId = '') {
  const t = new Set();
  const parseTargets = (raw) => {
    try {
      const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!Array.isArray(r)) return;
      for (const g of r) {
        if (typeof g === 'string' && g.trim()) {
          t.add(g.trim());
        } else if (g && typeof g === 'object' && g.enabled !== false && g.group_jid) {
          const trigs = Array.isArray(g.triggers) && g.triggers.length
            ? g.triggers.map((x) => String(x || '').trim().toLowerCase())
            : (g.trigger ? [String(g.trigger).trim().toLowerCase()] : ['semua']);
          if (trigs.includes('bukti_transfer') || trigs.includes('semua') || trigs.includes('all')) {
            t.add(String(g.group_jid).trim());
          }
        }
      }
    } catch (_) {}
  };

  parseTargets(cfg?.group_forward_targets);
  if (t.size === 0 && botId && typeof dbStore.getBotConfig === 'function') {
    const fresh = dbStore.getBotConfig(botId, false) || {};
    parseTargets(fresh.group_forward_targets);
  }
  return Array.from(t).filter(Boolean).map((r) => (r.includes('@') ? r : r + '@g.us'));
}

function resolveProofMediaBuffer(info = {}) {
  if (Buffer.isBuffer(info.buffer) && info.buffer.length > 0) {
    return info.buffer;
  }
  const uDir = stateMod.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
  const rootDir = process.cwd();
  const rawUrl = String(info.mediaUrl || '').trim();
  const baseName = rawUrl ? path.basename(rawUrl) : '';
  const relClean = rawUrl.replace(/^\/+/, '');

  const candidates = [
    info.filePath,
    baseName ? path.join(uDir, baseName) : '',
    baseName ? path.join(rootDir, 'uploads', baseName) : '',
    baseName ? path.join(rootDir, 'uploads', 'chat-media', baseName) : '',
    baseName ? path.join(rootDir, 'public', 'uploads', baseName) : '',
    relClean ? path.join(rootDir, relClean) : '',
    relClean ? path.join(rootDir, 'public', relClean) : ''
  ].filter(Boolean);

  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        return fs.readFileSync(fp);
      }
    } catch (_) {}
  }
  return null;
}

async function forwardTransferToGroups(sock, botId, cfg, info) {
  if (!sock) return [];
  const jids = resolveTransferTargetJids(cfg, botId);
  if (jids.length === 0) return [];
  const lines = buildTransferCaption(cfg, botId, info);
  const fileBuf = resolveProofMediaBuffer(info);
  const isPdf = String(info.mediaType || '').toLowerCase() === 'document' || /\.pdf$/i.test(String(info.fileName || info.mediaUrl || ''));
  const out = [];

  for (const jid of jids) {
    try {
      let s = null;
      if (fileBuf && !isPdf) {
        s = await sock.sendMessage(jid, { image: fileBuf, caption: lines });
      } else if (fileBuf && isPdf) {
        s = await sock.sendMessage(jid, {
          document: fileBuf,
          mimetype: 'application/pdf',
          fileName: info.fileName || 'bukti-transfer.pdf',
          caption: lines
        });
      } else {
        s = await sock.sendMessage(jid, { text: lines });
      }
      if (s && s.key) out.push({ jid, key: s.key, sentAtMs: Date.now() });
    } catch (e) {
      console.warn('[TRANSFER_FWD] Gagal:', e.message);
    }
  }
  return out;
}
function processMediaMessage(p) {
  const k = (p.botId || 'def') + '_' + (p.senderPhone || p.remoteJid || 'anon');
  return enqueueSenderMedia(k, () => runProcessMediaMessage(p));
}

async function runProcessMediaMessage({
  sock,
  botId,
  msg,
  content,
  mediaType,
  caption,
  remoteJid,
  senderPhone,
  senderName,
  cfg = {},
  isAdmin = false,
  isExcluded = false
}) {
  const freshCfg = typeof dbStore.getBotConfig === 'function' ? (dbStore.getBotConfig(botId, false) || {}) : {};
  cfg = { ...freshCfg, ...cfg };
  for (const k of ['store_bank_name', 'store_account_number', 'store_account_holder', 'store_extra_accounts', 'store_qris_image', 'store_qris_merchant']) {
    if (!String(cfg[k] || '').trim() && freshCfg[k]) cfg[k] = freshCfg[k];
  }
  if (mediaType !== 'image' && mediaType !== 'document') return { handled: false };
  const mediaInfo = await saveIncomingMediaFile(sock, botId, msg, content, mediaType);
  if (!mediaInfo) return { handled: false };

  const adminList = typeof helpers.parsePhoneList === 'function' ? helpers.parsePhoneList(cfg.admin_numbers) : [];
  const excludedList = typeof helpers.parsePhoneList === 'function' ? helpers.parsePhoneList(cfg.excluded_numbers) : [];
  const senderIsAdmin = Boolean(isAdmin) || Boolean(senderPhone && adminList.includes(senderPhone));
  const senderIsExcluded = !senderIsAdmin && (Boolean(isExcluded) || Boolean(senderPhone && excludedList.includes(senderPhone)));

  const isMutationPdf =
    mediaType === 'document' &&
    /\b(?:mutasi|rekening|koran|statement|estatement|trx|transaksi)\b/i.test(
      `${mediaInfo.fileName || ''} ${caption || ''}`
    );

  const tryHandleNotaFlow = async () => {
    if (isMutationPdf) return null;
    const nota = await notaService.extractPurchaseNotaInfo(cfg, mediaInfo, caption);
    if (!nota || (!nota.is_nota && !nota.is_purchase_nota)) return null;

    const enqRes = await notaService.enqueueNotaForAdminVerification({
      sock,
      botId,
      cfg,
      notaInfo: nota,
      mediaInfo: {
        mediaUrl: mediaInfo.mediaUrl,
        mediaType,
        mimeType: mediaInfo.mimeType,
        fileName: mediaInfo.fileName
      },
      senderJid: remoteJid,
      senderPhone,
      senderName,
      isSenderAdmin: senderIsAdmin,
      isSenderExcluded: senderIsExcluded
    });

    if (senderIsAdmin) {
      return {
        handled: true,
        replyText: enqRes.previewText,
        source: 'nota_draft_preview'
      };
    }

    if (senderIsExcluded) {
      return {
        handled: true,
        replyText: '',
        source: enqRes.ok ? 'nota_forwarded_to_admin_silent' : 'nota_queued_no_admin'
      };
    }

    return {
      handled: true,
      replyText: enqRes.ok
        ? '✅ Terima kasih Kak ' + (senderName || '') + ', nota/dokumen telah kami terima dan diteruskan ke Admin untuk diverifikasi (ID Antrean: *#' + enqRes.queueId + '*).'
        : '✅ Terima kasih Kak ' + (senderName || '') + ', nota/dokumen telah diterima dalam antrean verifikasi Admin (ID Antrean: *#' + enqRes.queueId + '*).',
      source: enqRes.ok ? 'nota_forwarded_to_admin' : 'nota_queued_no_admin'
    };
  };

  if (senderIsAdmin) {
    if (isMutationPdf) {
      return { handled: false };
    }
    const adminNotaRes = await tryHandleNotaFlow();
    if (adminNotaRes) return adminNotaRes;
  }

  const uDir = stateMod.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
  const diskPath = mediaInfo.mediaUrl ? path.join(uDir, path.basename(mediaInfo.mediaUrl)) : '';
  const fileHash = computeFileHash(diskPath);
  const msgId = (msg && msg.key && msg.key.id) || '';

  const preDup = findDuplicateProof(botId, { msgId, fileHash });
  if (preDup.isDuplicate) {
    const ex = preDup.existing;
    const note = ex.trxId ? ' (ID Transaksi: *' + ex.trxId + '*)' : ' (dalam antrean pencocokan transaksi)';
    return {
      handled: true,
      replyText: senderIsExcluded
        ? ''
        : '⚠️ Kak ' + (senderName || '') + ', bukti transfer' + (Number(ex.nominal) > 0 ? ' sebesar *' + fmtRp(ex.nominal) + '*' : '') + ' ini sudah kami terima sebelumnya pada pukul ' + formatWitaClock(ex.createdAt) + note + ' sehingga tidak dicatat ganda.',
      source: 'transfer_duplicate'
    };
  }

  const hasNotaHint = /\b(nota|faktur|invoice|struk\s*belanja|kwitansi|kuitansi|pembelian|operasional|beli|kulakan|supplier|toko|utang|tempo|input|masukkan|biaya|bbm|bensin|listrik|pln|ongkir|belanja)\b/i.test(
    String(caption || '')
  );

  if (!senderIsAdmin && hasNotaHint) {
    const hintNotaRes = await tryHandleNotaFlow();
    if (hintNotaRes) return hintNotaRes;
  }

  const extracted = await extractReceiptInfo(cfg, mediaInfo, caption);
  if (!extracted.is_transfer_proof) {
    if (!senderIsAdmin && !hasNotaHint) {
      const fallbackNotaRes = await tryHandleNotaFlow();
      if (fallbackNotaRes) return fallbackNotaRes;
    }
    return { handled: false };
  }

  // Validasi nama penerima & nomor rekening tujuan; abaikan jika tidak sesuai
  const dest = validateTransferDestination(extracted, cfg);
  if (!dest.isValid) {
    console.log('[TRANSFER_IGNORED][' + botId + '] Nama penerima / norek tujuan tidak sesuai:', JSON.stringify({
      reason: dest.reason,
      recipient_bank: extracted.recipient_bank,
      recipient_name: extracted.recipient_name,
      recipient_account: extracted.recipient_account
    }));
    return {
      handled: true,
      replyText: '',
      forwardToAdmin: false,
      source: 'transfer_ignored_invalid_dest'
    };
  }

  const refId = normalizeRefId(extracted);
  const dup = findDuplicateProof(botId, {
    msgId,
    fileHash,
    senderPhone,
    nominal: extracted.detected_nominal,
    method: extracted.bank_or_method,
    matchedAccount: dest.matchedLabel,
    refId
  });
  if (dup.isDuplicate) {
    const ex = dup.existing;
    const note = ex.trxId ? ' (ID Transaksi: *' + ex.trxId + '*)' : ' (dalam antrean pencocokan transaksi)';
    return {
      handled: true,
      replyText: senderIsExcluded
        ? ''
        : '⚠️ Kak ' + (senderName || '') + ', bukti transfer sebesar *' + fmtRp(extracted.detected_nominal) + '* ini sudah kami terima sebelumnya pada pukul ' + formatWitaClock(ex.createdAt) + note + ' sehingga tidak dicatat ganda.',
      source: 'transfer_duplicate'
    };
  }

  const nowMs = Date.now();
  const rawMsgTsObj = msg && msg.messageTimestamp;
  const rawMsgTsNum = typeof rawMsgTsObj === 'number'
    ? rawMsgTsObj
    : (rawMsgTsObj && typeof rawMsgTsObj.toNumber === 'function'
      ? rawMsgTsObj.toNumber()
      : Number(rawMsgTsObj && rawMsgTsObj.low !== undefined ? rawMsgTsObj.low : rawMsgTsObj || 0));
  const proofTimeMs = rawMsgTsNum > 0 ? (rawMsgTsNum > 1e12 ? rawMsgTsNum : rawMsgTsNum * 1000) : nowMs;

  let matchedTrx = null;
  let verifiedNominal = Math.round(Number(extracted.detected_nominal) || 0);
  const candidateNominals = buildCandidateNominals(extracted);
  const claimedIds = getClaimedTrxIds(botId);

  if (typeof findMatchingIncomingTransaction === 'function' && candidateNominals.length > 0) {
    try {
      let mRes = await findMatchingIncomingTransaction(cfg, {
        nominal: verifiedNominal,
        nominals: candidateNominals,
        proofTimeMs,
        windowHours: 24,
        excludeTrxIds: claimedIds
      });
      if (!mRes?.matched) {
        mRes = await findMatchingIncomingTransaction(cfg, {
          nominal: verifiedNominal,
          nominals: candidateNominals,
          proofTimeMs,
          windowHours: 168,
          excludeTrxIds: claimedIds
        });
      }
      if (mRes?.matched && mRes.transaction) {
        matchedTrx = mRes.transaction;
        if (Number(mRes.matchedNominal) > 0) verifiedNominal = Number(mRes.matchedNominal);
      } else {
        const dupTrxRes = await findMatchingIncomingTransaction(cfg, {
          nominal: verifiedNominal,
          nominals: candidateNominals,
          proofTimeMs,
          windowHours: 168,
          excludeTrxIds: []
        });
        if (dupTrxRes?.matched && dupTrxRes.transaction) {
          const { trxId: claimedTrxId } = extractTrxDisplayDetails(dupTrxRes.transaction);
          if (isTrxAlreadyClaimed(botId, claimedTrxId)) {
            return {
              handled: true,
              replyText: senderIsExcluded
                ? ''
                : '⚠️ Kak ' + (senderName || '') + ', transaksi kasir *' + claimedTrxId + '* sebesar *' + fmtRp(dupTrxRes.matchedNominal || verifiedNominal) + '* sudah terverifikasi dengan bukti transfer sebelumnya, sehingga bukti ini tidak dicatat sebagai transfer baru.',
              source: 'transfer_duplicate_trx'
            };
          }
        }
      }
    } catch (_) {}
  }

  const trackKey = botId + '_' + senderPhone + '_' + nowMs;

  // 1. Jika nominal transaksi sudah cocok -> langsung teruskan ke grup tujuan
  if (matchedTrx) {
    const { trxId, trxKet } = extractTrxDisplayDetails(matchedTrx);
    if (isTrxAlreadyClaimed(botId, trxId)) {
      return {
        handled: true,
        replyText: senderIsExcluded
          ? ''
          : '⚠️ Kak ' + (senderName || '') + ', transaksi kasir *' + trxId + '* sebesar *' + fmtRp(verifiedNominal) + '* sudah terverifikasi dengan bukti transfer sebelumnya, sehingga bukti ini tidak dicatat sebagai transfer baru.',
        source: 'transfer_duplicate_trx'
      };
    }
    recordTransferProof({ id: trackKey, botId, msgId, fileHash, senderPhone, nominal: verifiedNominal, method: extracted.bank_or_method, matchedAccount: dest.matchedLabel, refId, trxId, proofTimeMs, status: 'verified', createdAt: nowMs });
    await forwardTransferToGroups(sock, botId, cfg, {
      senderName,
      senderPhone,
      nominal: verifiedNominal,
      method: extracted.bank_or_method,
      matchedAccount: dest.matchedLabel,
      trxId,
      trxKet,
      trxLabel: 'Terverifikasi Otomatis (Cocok Transaksi Kasir)',
      mediaUrl: mediaInfo.mediaUrl,
      filePath: mediaInfo.filePath,
      buffer: mediaInfo.buffer,
      mediaType,
      fileName: mediaInfo.fileName,
      proofTimeMs
    });
    return {
      handled: true,
      replyText: senderIsExcluded
        ? ''
        : '✅ Terima kasih Kak ' + (senderName || '') + ', bukti transfer sebesar *' + fmtRp(verifiedNominal) + '* ke *' + dest.matchedLabel + '* sudah kami terima dan terverifikasi otomatis di sistem.',
      source: 'transfer_verified'
    };
  }

  // 2. Jika nominal transaksi BELUM cocok -> TAHAN bukti transfer (jangan teruskan ke grup dulu)
  recordTransferProof({ id: trackKey, botId, msgId, fileHash, senderPhone, nominal: extracted.detected_nominal, method: extracted.bank_or_method, matchedAccount: dest.matchedLabel, refId, trxId: '', status: 'pending', createdAt: nowMs });
  if (typeof dbStore.insertPendingTransfer === 'function') {
    dbStore.insertPendingTransfer(botId, {
      message_id: msgId || null,
      sender_jid: remoteJid,
      sender_number: senderPhone,
      sender_name: senderName,
      incoming_text: caption,
      media_url: mediaInfo.mediaUrl,
      media_type: mediaType,
      media_filename: mediaInfo.fileName,
      media_mimetype: mediaInfo.mimeType,
      detected_nominal: extracted.detected_nominal,
      bank_or_method: extracted.bank_or_method,
      sender_bank_name: extracted.sender_bank_name,
      recipient_name: extracted.recipient_name,
      recipient_account: extracted.recipient_account,
      matched_account_label: dest.matchedLabel,
      proof_time_ms: proofTimeMs,
      expires_at_ms: nowMs + HOLD_TRANSFER_WINDOW_MS
    });
  }

  return {
    handled: true,
    replyText: senderIsExcluded
      ? ''
      : 'Terima kasih Kak ' + (senderName || '') + ', bukti transfer sebesar *' + fmtRp(extracted.detected_nominal) + '* ke *' + dest.matchedLabel + '* sudah kami terima dan sedang menunggu pencocokan transaksi kasir.',
    source: 'transfer_held'
  };
}

async function processPendingTransfersTick() {
  if (typeof dbStore.getDuePendingTransfers !== 'function') return;
  const rows = dbStore.getDuePendingTransfers(50);
  for (const row of rows) {
    try {
      const cfg = typeof dbStore.getBotConfig === 'function' ? (dbStore.getBotConfig(row.bot_id) || {}) : {};
      const sock = (stateMod.sessions && stateMod.sessions.get(row.bot_id) && stateMod.sessions.get(row.bot_id).sock) || null;
      let matchedTrx = null;
      let resolvedNominal = Math.round(Number(row.detected_nominal) || 0);
      const pendingCandidates = buildCandidateNominals({
        detected_nominal: row.detected_nominal,
        sender_bank_name: row.sender_bank_name,
        bank_or_method: row.bank_or_method,
        recipient_bank: row.matched_account_label
      });
      const claimedIds = getClaimedTrxIds(row.bot_id);
      if (typeof findMatchingIncomingTransaction === 'function' && pendingCandidates.length > 0) {
        let mRes = await findMatchingIncomingTransaction(cfg, {
          nominal: resolvedNominal,
          nominals: pendingCandidates,
          proofTimeMs: row.proof_time_ms,
          windowHours: 24,
          excludeTrxIds: claimedIds
        });
        if (!mRes?.matched) {
          mRes = await findMatchingIncomingTransaction(cfg, {
            nominal: resolvedNominal,
            nominals: pendingCandidates,
            proofTimeMs: row.proof_time_ms,
            windowHours: 168,
            excludeTrxIds: claimedIds
          });
        }
        if (mRes?.matched && mRes.transaction) {
          matchedTrx = mRes.transaction;
          if (Number(mRes.matchedNominal) > 0) resolvedNominal = Number(mRes.matchedNominal);
        }
      }

      const trackKey = row.bot_id + '_' + row.sender_number + '_' + row.proof_time_ms;
      if (matchedTrx) {
        const { trxId, trxKet } = extractTrxDisplayDetails(matchedTrx);
        if (isTrxAlreadyClaimed(row.bot_id, trxId)) {
          if (typeof dbStore.markPendingTransferSent === 'function') dbStore.markPendingTransferSent(row.id, 'DUPLICATE_TRX_CLAIMED');
          updateRecordedTransferProof(trackKey, { status: 'duplicate_trx' });
          continue;
        }
        if (typeof dbStore.markPendingTransferSent === 'function') dbStore.markPendingTransferSent(row.id, trxId);
        updateRecordedTransferProof(trackKey, { status: 'verified', trxId, nominal: resolvedNominal });
        await forwardTransferToGroups(sock, row.bot_id, cfg, {
          senderName: row.sender_name,
          senderPhone: row.sender_number,
          nominal: resolvedNominal,
          method: row.bank_or_method,
          matchedAccount: row.matched_account_label,
          trxId,
          trxKet,
          trxLabel: 'Terverifikasi Otomatis (Cocok Transaksi Kasir)',
          mediaUrl: row.media_url,
          mediaType: row.media_type,
          fileName: row.media_filename,
          proofTimeMs: row.proof_time_ms
        });
      } else if (Date.now() > Number(row.expires_at_ms || 0)) {
        if (typeof dbStore.markPendingTransferSent === 'function') dbStore.markPendingTransferSent(row.id, 'EXPIRED_MANUAL');
        updateRecordedTransferProof(trackKey, { status: 'expired' });
      } else if (typeof dbStore.markPendingTransferChecked === 'function') {
        dbStore.markPendingTransferChecked(row.id, '');
      }
    } catch (err) {
      if (typeof dbStore.markPendingTransferChecked === 'function') dbStore.markPendingTransferChecked(row.id, err.message);
    }
  }
}

module.exports = { getConfiguredStoreAccounts, validateTransferDestination, processMediaMessage, processPendingTransfersTick };