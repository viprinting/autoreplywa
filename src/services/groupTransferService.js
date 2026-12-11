const fs = require('fs');
const path = require('path');

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (_) {}

let dbStore = null;
try {
  dbStore = require('../database/dbStore');
} catch (_) {
  try {
    dbStore = require('../db/dbStore');
  } catch (_) {}
}

const ROOT_DIR = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOAD_GROUP_TF_DIR = path.join(ROOT_DIR, 'uploads', 'group-tf');
const CONFIG_PATH = path.join(DATA_DIR, 'transfer-groups-config.json');
const PROOFS_PATH = path.join(DATA_DIR, 'group-transfer-proofs.json');
const LEGACY_PROOF_LOG_PATH = path.join(DATA_DIR, 'transfer-proof-logs.json');
const LAST_PDF_CACHE_PATH = path.join(DATA_DIR, 'last-admin-mutation-pdf.json');
const BATCH_MODE_PATH = path.join(DATA_DIR, 'group-tf-batch-mode.json');

const MAX_GROUPS = 3;

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOAD_GROUP_TF_DIR)) fs.mkdirSync(UPLOAD_GROUP_TF_DIR, { recursive: true });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  ensureDirs();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function extractPhoneFromJid(jid) {
  if (!jid) return '';
  const clean = String(jid).split('@')[0].split(':')[0];
  return normalizePhone(clean);
}

function getWitaNowParts(dateObj = new Date()) {
  const witaMs = dateObj.getTime() + 8 * 3600 * 1000;
  const d = new Date(witaMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    ymd: `${yyyy}-${mm}-${dd}`,
    ym: `${yyyy}-${mm}`,
    time: `${hh}:${mi}`,
    full: `${dd}/${mm}/${yyyy} ${hh}:${mi} WITA`
  };
}

function formatRupiah(num) {
  const n = Math.round(Number(num) || 0);
  return 'Rp ' + n.toLocaleString('id-ID');
}

function scanConfigValue(keys) {
  for (const k of keys) {
    if (process.env[k]) return String(process.env[k]).trim();
  }
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath)) {
      const envLines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of envLines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const envKey = trimmed.slice(0, eqIdx).trim();
          const envVal = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
          if (keys.includes(envKey) && envVal) return envVal;
        }
      }
    }
  } catch (_) {}

  try {
    if (fs.existsSync(DATA_DIR)) {
      const files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'));
      for (const f of files) {
        const obj = readJsonSafe(path.join(DATA_DIR, f), null);
        if (obj && typeof obj === 'object') {
          for (const k of keys) {
            if (obj[k]) return String(obj[k]).trim();
          }
          if (obj.bots && typeof obj.bots === 'object') {
            for (const b of Object.values(obj.bots)) {
              for (const k of keys) {
                if (b && b[k]) return String(b[k]).trim();
              }
            }
          }
        }
      }
    }
  } catch (_) {}
  return '';
}

function resolveGeminiApiKey(cfg = {}, botId = 'default') {
  const direct = cfg.gemini_api_key || cfg.geminiApiKey || cfg.api_key || '';
  if (direct && String(direct).trim()) return String(direct).trim();

  if (dbStore) {
    try {
      if (typeof dbStore.getBotConfig === 'function') {
        const bCfg = dbStore.getBotConfig(botId) || {};
        if (bCfg.gemini_api_key) return String(bCfg.gemini_api_key).trim();
      }
      if (typeof dbStore.listAccounts === 'function') {
        const accs = dbStore.listAccounts() || [];
        for (const a of accs) {
          if (a?.gemini_api_key) return String(a.gemini_api_key).trim();
          if (typeof dbStore.getBotConfig === 'function' && a?.id) {
            const ac = dbStore.getBotConfig(a.id) || {};
            if (ac.gemini_api_key) return String(ac.gemini_api_key).trim();
          }
        }
      }
    } catch (_) {}
  }

  return scanConfigValue(['GEMINI_API_KEY', 'gemini_api_key', 'GOOGLE_API_KEY']) || '';
}

function resolveAdminPhones(cfg = {}) {
  const raw =
    cfg.admin_numbers ||
    cfg.adminNumbers ||
    scanConfigValue(['ADMIN_NUMBERS', 'admin_numbers']) ||
    '';
  return String(raw)
    .split(/[,;\s\n]+/)
    .map(normalizePhone)
    .filter(Boolean);
}

function unwrapMessageContent(message) {
  let m = message || {};
  for (let i = 0; i < 6; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function extractMessageText(msg) {
  const m = unwrapMessageContent(msg?.message);
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.documentMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function isForwardedMessage(msg) {
  const m = unwrapMessageContent(msg?.message);
  const ctx =
    m.imageMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    m.extendedTextMessage?.contextInfo ||
    {};
  return Boolean(ctx.isForwarded || Number(ctx.forwardingScore || 0) > 0);
}

function getAllGroupsConfig() {
  const db = readJsonSafe(CONFIG_PATH, { bots: {} });
  if (!db.bots || typeof db.bots !== 'object') db.bots = {};
  return db;
}

function getBotTransferGroups(botId = 'default') {
  const db = getAllGroupsConfig();
  const key = String(botId || 'default');
  if (!Array.isArray(db.bots[key])) {
    const merged = [];
    for (const arr of Object.values(db.bots)) {
      if (Array.isArray(arr)) {
        for (const g of arr) {
          if (g?.jid && !merged.some((x) => x.jid === g.jid)) merged.push(g);
        }
      }
    }
    return merged.slice(0, MAX_GROUPS);
  }
  return db.bots[key];
}

function saveBotTransferGroups(botId = 'default', groups = []) {
  const db = getAllGroupsConfig();
  const key = String(botId || 'default');
  db.bots[key] = groups.slice(0, MAX_GROUPS);
  writeJsonSafe(CONFIG_PATH, db);
  return db.bots[key];
}

function isRegisteredTransferGroup(botId, groupJid) {
  if (!groupJid || !String(groupJid).endsWith('@g.us')) return false;
  const groups = getBotTransferGroups(botId);
  return groups.some((g) => g.jid === groupJid);
}

function getAllGroupProofs() {
  const list = readJsonSafe(PROOFS_PATH, []);
  return Array.isArray(list) ? list : [];
}

function saveAllGroupProofs(list) {
  writeJsonSafe(PROOFS_PATH, list.slice(-2000));
}

function getBatchSession(botId, senderJid) {
  const sessions = readJsonSafe(BATCH_MODE_PATH, {});
  const key = `${botId || 'default'}:${senderJid || 'admin'}`;
  const s = sessions[key];
  if (!s) return null;
  if (Date.now() - Number(s.updatedAt || s.startedAt || 0) > 30 * 60 * 1000) {
    delete sessions[key];
    writeJsonSafe(BATCH_MODE_PATH, sessions);
    return null;
  }
  return s;
}

function setBatchSession(botId, senderJid, data) {
  const sessions = readJsonSafe(BATCH_MODE_PATH, {});
  const key = `${botId || 'default'}:${senderJid || 'admin'}`;
  if (!data) {
    delete sessions[key];
  } else {
    sessions[key] = { ...data, updatedAt: Date.now() };
  }
  writeJsonSafe(BATCH_MODE_PATH, sessions);
  return sessions[key] || null;
}

function parseNominalValue(rawVal) {
  if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) {
    return Math.round(rawVal);
  }
  const s = String(rawVal || '').trim();
  if (!s) return 0;
  const withoutDecimals = s.replace(/[.,]00\b/, '');
  const digits = withoutDecimals.replace(/[^\d]/g, '');
  const num = Number(digits) || 0;
  return num >= 100 && num <= 1000000000 ? num : 0;
}

function normalizeReceiptDate(rawDate) {
  const s = String(rawDate || '').trim();
  if (!s || /^(null|undefined|unknown|tidak\s*ada|-)$/i.test(s)) return '';

  // Format YYYY-MM-DD atau YYYY/MM/DD
  let m = s.match(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
  if (m) {
    return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  }

  // Format DD/MM/YYYY atau DD-MM-YYYY atau DD/MM/YY
  m = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2}|\d{2})\b/);
  if (m) {
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yyyy}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  }

  // Format nama bulan Indonesia/Inggris: "04 Des 2026", "4 Desember 2026", "04 Dec 2026", "04/12"
  const monthMap = {
    jan: '01', januari: '01', january: '01',
    feb: '02', februari: '02', february: '02',
    mar: '03', maret: '03', march: '03',
    apr: '04', april: '04',
    mei: '05', may: '05',
    jun: '06', juni: '06', june: '06',
    jul: '07', juli: '07', july: '07',
    agu: '08', agt: '08', agustus: '08', aug: '08', august: '08',
    sep: '09', sept: '09', september: '09',
    okt: '10', oktober: '10', oct: '10', october: '10',
    nov: '11', november: '11',
    des: '12', desember: '12', dec: '12', december: '12'
  };
  m = s.match(/\b(\d{1,2})\s+([a-zA-Z]+)(?:\s+(20\d{2}|\d{2}))?\b/);
  if (m) {
    const mm = monthMap[m[2].toLowerCase()];
    if (mm) {
      const yyyy = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(new Date().getFullYear());
      return `${yyyy}-${mm}-${String(m[1]).padStart(2, '0')}`;
    }
  }

  // Format DD/MM tanpa tahun (misalnya pada header m-BCA "04/12 14:25:10")
  m = s.match(/\b(\d{1,2})[\/\-](\d{1,2})\b/);
  if (m) {
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
      return `${new Date().getFullYear()}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  return '';
}

function parseNominalFromText(text) {
  const clean = String(text || '');
  const rpMatches = [...clean.matchAll(/(?:rp\.?|idr|nominal|jumlah|sebesar|total)\s*[:=]?\s*([0-9]{1,3}(?:[.,][0-9]{3})+|[0-9]{4,9})/gi)];
  for (const m of rpMatches) {
    const val = parseNominalValue(m[1]);
    if (val >= 1000) return val;
  }
  const plainNums = [...clean.matchAll(/\b([0-9]{1,3}(?:[.,][0-9]{3})+)\b/g)];
  for (const m of plainNums) {
    const val = parseNominalValue(m[1]);
    if (val >= 1000) return val;
  }
  return 0;
}

function detectBankFromText(text) {
  const m = String(text || '').match(/\b(BCA|BRI|BNI|MANDIRI|BSI|SEABANK|JAGO|PERMATA|CIMB|DANAMON|BTPN|JENIUS|GOPAY|OVO|DANA|SHOPEEPAY|LINKAJA|QRIS|BI-?FAST)\b/i);
  return m ? m[1].toUpperCase() : '';
}

function formatDestinationSummary(p) {
  const parts = [];
  if (p.bankTujuan) parts.push(p.bankTujuan);
  if (p.rekeningTujuan) parts.push(p.rekeningTujuan);
  if (p.namaPenerima) parts.push(`a.n. ${p.namaPenerima}`);
  return parts.length ? parts.join(' ') : '-';
}

async function analyzeTransferImageWithGemini(apiKey, buffer, mimeType, captionText) {
  if (!apiKey) {
    console.warn('[GroupTF] GEMINI_API_KEY kosong/tidak ditemukan!');
    return { _error: 'API_KEY_KOSONG' };
  }
  if (!buffer || typeof fetch !== 'function') {
    return { _error: 'BUFFER_KOSONG' };
  }

  const envModels = String(process.env.GEMINI_GROUP_TRANSFER_MODELS || process.env.GEMINI_OCR_MODELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const models = envModels.length > 0 ? envModels : ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite'];
  const prompt = [
    'Anda adalah sistem OCR akuntansi perbankan Indonesia. Baca seluruh teks pada gambar/foto layar struk bukti transfer bank, e-wallet, atau QRIS ini dengan sangat teliti.',
    'INSTRUKSI WAJIB:',
    '1. NOMINAL: Ambil angka nominal utama transfer sebagai angka bulat tanpa titik/koma (contoh: Rp 150.000,00 -> 150000). Jangan memasukkan biaya admin ke nominal utama kecuali tidak dipisah.',
    '2. TANGGAL & JAM ASLI STRUK: Baca tanggal dan jam transaksi yang TERCETAK DI DALAM GAMBAR STRUK (misalnya pada header m-BCA "03/12 15:40:12" atau "03 Des 2026" -> tulis "tanggal_transfer": "2026-12-03" dan "jam_transfer": "15:40"). JANGAN menebak tanggal hari ini jika tidak tertulis di struk; jika tanggal di struk buram/terpotong, isi "" (string kosong).',
    '3. TUJUAN TRANSFER (SANGAT PENTING): Ekstrak lengkap ke mana dana ditransfer:',
    '   - "bank_tujuan": Nama bank/e-wallet tujuan (misalnya BCA, BRI, BNI, MANDIRI, BSI, QRIS, DANA, dll)',
    '   - "rekening_tujuan": Nomor rekening tujuan / nomor virtual account / ID merchant (contoh: "1234567890" atau "***4567")',
    '   - "nama_penerima": Nama pemilik rekening/merchant tujuan transfer (contoh: "MUFLIH PRINT" atau "MAULVI DZIBYAN SYAIB")',
    '4. PENGIRIM: Ekstrak "bank_asal", "rekening_asal", dan "nama_pengirim".',
    'Balas HANYA dengan JSON valid sesuai struktur berikut:',
    '{"is_transfer_proof": true, "nominal": 150000, "bank_asal": "BCA", "rekening_asal": "111***222", "nama_pengirim": "NAMA PENGIRIM", "bank_tujuan": "BCA", "rekening_tujuan": "888***999", "nama_penerima": "NAMA PENERIMA", "tanggal_transfer": "YYYY-MM-DD", "jam_transfer": "HH:MM", "nomor_referensi": "REF", "keterangan": "BERITA TRANSFER"}',
    captionText ? `Caption pesan WA: "${captionText}"` : ''
  ].filter(Boolean).join('\n');

  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: mimeType || 'image/jpeg',
              data: buffer.toString('base64')
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json'
    }
  };

  let lastErr = '';
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        lastErr = `HTTP_${res.status}_${model}`;
        console.warn(`[GroupTF] Gemini API error (${lastErr}):`, errBody.slice(0, 200));
        continue;
      }
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const cleaned = (jsonMatch ? jsonMatch[0] : rawText).replace(/```json|```/gi, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object') {
        parsed.nominal = parseNominalValue(parsed.nominal);
        parsed.tanggal_transfer = normalizeReceiptDate(parsed.tanggal_transfer);
        return parsed;
      }
    } catch (err) {
      lastErr = err?.message || String(err);
      console.warn(`[GroupTF] Parse/Fetch error (${model}):`, lastErr);
    }
  }
  return { _error: lastErr || 'OCR_GAGAL' };
}

async function extractAndSaveProofMedia({ botId, msg, cfg, sourceGroupJid, sourceGroupName, isBatchForward = false }) {
  if (!baileys || typeof baileys.downloadMediaMessage !== 'function') return { saved: false, reason: 'no_baileys' };

  const unwrapped = unwrapMessageContent(msg?.message);
  const imgMsg = unwrapped.imageMessage;
  const docMsg = unwrapped.documentMessage;
  const isPdfDoc = docMsg && (/pdf/i.test(docMsg.mimetype || '') || /\.pdf$/i.test(docMsg.fileName || ''));
  const caption = extractMessageText(msg);

  if (!imgMsg && !isPdfDoc) {
    return { saved: false, reason: 'not_media' };
  }

  const msgId = msg?.key?.id || `gtf_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
  const existing = getAllGroupProofs();
  if (existing.some((x) => x.messageId === msgId)) {
    return { saved: true, duplicate: true };
  }

  let buffer = null;
  try {
    buffer = await baileys.downloadMediaMessage(msg, 'buffer', {});
  } catch (err) {
    console.warn('[groupTransferService] Gagal download media:', err?.message || err);
    return { saved: false, reason: 'download_failed' };
  }
  if (!buffer || !buffer.length) return { saved: false, reason: 'empty_buffer' };

  const tsSec = Number(msg?.messageTimestamp?.low ?? msg?.messageTimestamp ?? Math.floor(Date.now() / 1000));
  const msgDate = tsSec > 0 ? new Date(tsSec * 1000) : new Date();
  const wita = getWitaNowParts(msgDate);

  const monthDir = path.join(UPLOAD_GROUP_TF_DIR, wita.ym);
  if (!fs.existsSync(monthDir)) fs.mkdirSync(monthDir, { recursive: true });
  const mimeType = imgMsg ? (imgMsg.mimetype || 'image/jpeg') : 'application/pdf';
  const ext = isPdfDoc ? 'pdf' : mimeType.includes('png') ? 'png' : 'jpg';
  const savedFilePath = path.join(monthDir, `${msgId}.${ext}`);
  fs.writeFileSync(savedFilePath, buffer);

  const apiKey = resolveGeminiApiKey(cfg, botId);
  const aiExtracted = await analyzeTransferImageWithGemini(apiKey, buffer, mimeType, caption);

  const hasTfKeyword = /\b(?:tf|transfer|bukti|bayar|dp|lunas|bca|bri|bni|mandiri|bsi|qris|seabank|dana|ovo|gopay)\b/i.test(caption);
  if (!isBatchForward && aiExtracted && !aiExtracted._error && aiExtracted.is_transfer_proof === false && !hasTfKeyword && !(Number(aiExtracted.nominal) > 0)) {
    return { saved: false, reason: 'not_transfer_proof', ignoredMedia: true };
  }

  const senderJid = msg?.key?.participantAlt || msg?.key?.participant || msg?.key?.remoteJid || '';
  const senderPhone = extractPhoneFromJid(senderJid);
  const senderName = msg?.pushName || senderPhone || 'Anggota Grup';

  const nominal = Number(aiExtracted?.nominal) || parseNominalFromText(caption) || 0;
  const bankTujuan = aiExtracted?.bank_tujuan || detectBankFromText(caption) || '';
  const rekeningTujuan = aiExtracted?.rekening_tujuan || '';
  const namaPenerima = aiExtracted?.nama_penerima || '';
  const bankAsal = aiExtracted?.bank_asal || '';
  const rekeningAsal = aiExtracted?.rekening_asal || '';
  const namaPengirim = aiExtracted?.nama_pengirim || '';

  // Jika mode forward massal (isBatchForward), jangan pakai tanggal forward WA sebagai tanggal struk jika OCR gagal membaca tanggal di foto
  const parsedReceiptDate = normalizeReceiptDate(aiExtracted?.tanggal_transfer);
  const tanggalTransfer = parsedReceiptDate || (isBatchForward ? '' : wita.ymd);
  const jamTransfer = aiExtracted?.jam_transfer || (isBatchForward && !parsedReceiptDate ? '' : wita.time);
  const nomorReferensi = aiExtracted?.nomor_referensi || '';
  const keterangan = aiExtracted?.keterangan || caption || '';

  const record = {
    id: `GTF-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    messageId: msgId,
    botId: String(botId || 'default'),
    groupJid: sourceGroupJid,
    groupName: sourceGroupName,
    senderJid,
    senderPhone,
    senderName,
    createdAt: msgDate.getTime(),
    dateWita: wita.ymd,
    timeWita: wita.time,
    tanggalTransfer,
    jamTransfer,
    isForwardedSource: Boolean(isBatchForward),
    nominal,
    bankAsal,
    rekeningAsal,
    namaPengirim,
    bankTujuan,
    rekeningTujuan,
    namaPenerima,
    nomorReferensi,
    keterangan,
    caption,
    mediaPath: path.relative(ROOT_DIR, savedFilePath),
    ocrError: aiExtracted?._error || '',
    status: isBatchForward ? 'FORWARD_ADMIN' : 'TEREKAM_GRUP'
  };

  existing.push(record);
  saveAllGroupProofs(existing);

  try {
    const legacyLogs = readJsonSafe(LEGACY_PROOF_LOG_PATH, []);
    if (Array.isArray(legacyLogs)) {
      legacyLogs.push({
        createdAt: record.createdAt,
        senderPhone: `${record.senderPhone} (${record.groupName})`,
        nominal: record.nominal,
        method: [record.bankAsal, record.bankTujuan].filter(Boolean).join(' -> ') || 'Transfer Grup',
        matchedAccount: formatDestinationSummary(record),
        refId: record.nomorReferensi || record.id,
        trxId: 'BELUM_COCOK',
        status: `GRUP_TF:${record.groupName}`
      });
      writeJsonSafe(LEGACY_PROOF_LOG_PATH, legacyLogs.slice(-500));
    }
  } catch (_) {}

  console.log(`[GroupTF] Bukti TF terekam (${record.groupName}) | ${formatRupiah(record.nominal)} | Tujuan: ${formatDestinationSummary(record)} | Tgl Struk: ${record.tanggalTransfer || 'Tidak terbaca'}`);
  return { saved: true, record };
}

async function rescanAllIncompleteProofs(botId, cfg = {}) {
  const apiKey = resolveGeminiApiKey(cfg, botId);
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY tidak ditemukan di konfigurasi bot maupun .env.' };
  }

  const all = getAllGroupProofs();
  // Pindai ulang yang nominal 0, ATAU belum ada tujuan transfer/rekening tujuan, ATAU tanggal struk belum terbaca
  const targets = all.filter(
    (p) =>
      p.mediaPath &&
      (!Number(p.nominal) ||
        Number(p.nominal) === 0 ||
        (!p.namaPenerima && !p.rekeningTujuan) ||
        !p.tanggalTransfer ||
        (p.isForwardedSource && p.tanggalTransfer === p.dateWita))
  );

  if (!targets.length) {
    return { ok: true, updated: 0, totalTarget: 0 };
  }

  let updated = 0;
  for (const item of targets) {
    const fullPath = path.join(ROOT_DIR, item.mediaPath);
    if (!fs.existsSync(fullPath)) continue;
    const buf = fs.readFileSync(fullPath);
    const mimeType = fullPath.endsWith('.pdf') ? 'application/pdf' : fullPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const ai = await analyzeTransferImageWithGemini(apiKey, buf, mimeType, item.caption || '');
    if (ai && !ai._error) {
      if (Number(ai.nominal) > 0) item.nominal = Number(ai.nominal);
      if (ai.bank_asal) item.bankAsal = ai.bank_asal;
      if (ai.rekening_asal) item.rekeningAsal = ai.rekening_asal;
      if (ai.nama_pengirim) item.namaPengirim = ai.nama_pengirim;
      if (ai.bank_tujuan) item.bankTujuan = ai.bank_tujuan;
      if (ai.rekening_tujuan) item.rekeningTujuan = ai.rekening_tujuan;
      if (ai.nama_penerima) item.namaPenerima = ai.nama_penerima;

      const parsedDate = normalizeReceiptDate(ai.tanggal_transfer);
      if (parsedDate) {
        item.tanggalTransfer = parsedDate;
      } else if (item.isForwardedSource) {
        item.tanggalTransfer = '';
      }
      if (ai.jam_transfer) item.jamTransfer = ai.jam_transfer;
      if (ai.nomor_referensi) item.nomorReferensi = ai.nomor_referensi;
      if (ai.keterangan) item.keterangan = ai.keterangan;
      item.ocrError = '';
      updated++;
    }
  }
  saveAllGroupProofs(all);
  return { ok: true, updated, totalTarget: targets.length };
}

async function captureGroupTransferProof({ botId, sock, msg, cfg }) {
  const remoteJid = msg?.key?.remoteJid || '';
  const groups = getBotTransferGroups(botId);
  const groupInfo = groups.find((g) => g.jid === remoteJid);
  if (!groupInfo) return false;

  const res = await extractAndSaveProofMedia({
    botId,
    msg,
    cfg,
    sourceGroupJid: remoteJid,
    sourceGroupName: groupInfo.name || remoteJid,
    isBatchForward: false
  });
  return Boolean(res.saved || res.ignoredMedia);
}

function isSenderAdmin(msg, cfg = {}) {
  if (msg?.key?.fromMe) return true;
  const remoteJid = msg?.key?.remoteJid || '';
  const candidateJids = [
    msg?.key?.participantAlt,
    msg?.key?.participant,
    msg?.key?.remoteJidAlt,
    remoteJid.endsWith('@g.us') ? '' : remoteJid
  ].filter(Boolean);

  const adminPhones = resolveAdminPhones(cfg);
  for (const jid of candidateJids) {
    const phone = extractPhoneFromJid(jid);
    if (phone && adminPhones.includes(phone)) return true;
  }
  return false;
}

function parseMonthFilterFromText(text) {
  const lower = String(text || '').toLowerCase();
  const months = {
    januari: '01', jan: '01',
    februari: '02', feb: '02',
    maret: '03', mar: '03',
    april: '04', apr: '04',
    mei: '05',
    juni: '06', jun: '06',
    juli: '07', jul: '07',
    agustus: '08', agu: '08', agt: '08',
    september: '09', sep: '09',
    oktober: '10', okt: '10',
    november: '11', nov: '11',
    desember: '12', des: '12'
  };

  const nowYear = new Date().getFullYear();
  if (/\bbulan\s+lalu\b/.test(lower)) {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  if (/\bbulan\s+ini\b/.test(lower)) {
    return getWitaNowParts().ym;
  }

  for (const [name, mm] of Object.entries(months)) {
    const re = new RegExp(`\\b${name}\\b(?:\\s+(20\\d{2}))?`, 'i');
    const m = lower.match(re);
    if (m) {
      const yr = m[1] || String(nowYear);
      return `${yr}-${mm}`;
    }
  }
  return '';
}

function parseSingleDayFilterFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\bhari\s+ini\b/.test(lower)) return getWitaNowParts().ymd;
  if (/\bkemarin\b/.test(lower)) {
    return getWitaNowParts(new Date(Date.now() - 86400000)).ymd;
  }
  const m = lower.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](20\d{2}))?\b/);
  if (m) {
    const dd = String(m[1]).padStart(2, '0');
    const mm = String(m[2]).padStart(2, '0');
    const yyyy = m[3] || String(new Date().getFullYear());
    return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

function formatGroupListReply(botId) {
  const groups = getBotTransferGroups(botId);
  const allProofs = getAllGroupProofs();
  if (!groups.length) {
    return [
      '📋 *DAFTAR GRUP BUKTI TRANSFER (0/3)*',
      '',
      'Belum ada grup yang ditetapkan.',
      '',
      '*Cara Menetapkan (Maksimal 3 Grup):*',
      '1. Masukkan nomor bot ke masing-masing grup bukti transfer',
      '2. Ketik perintah: */setgruptf* di dalam grup tersebut'
    ].join('\n');
  }

  const lines = [
    `📋 *DAFTAR GRUP BUKTI TRANSFER (${groups.length}/${MAX_GROUPS})*`,
    ''
  ];

  groups.forEach((g, idx) => {
    const count = allProofs.filter((p) => p.groupJid === g.jid).length;
    lines.push(`*${idx + 1}. ${g.name}*`);
    lines.push(`   • ID: \`${g.jid}\``);
    lines.push(`   • Bukti TF terekam: *${count} transaksi*`);
  });

  lines.push('');
  lines.push('*Perintah Manajemen & Pencocokan:*');
  lines.push('• */tampungtf 1* — mode forward massal bukti TF lama');
  lines.push('• */selesaitf* — akhiri mode forward massal');
  lines.push('• */ulangtf* — baca ulang nominal, tanggal & tujuan transfer');
  lines.push('• */rekapgruptf* — lihat daftar bukti TF yang terekam');
  lines.push('• */cocokkantf* — cocokkan dengan mutasi PDF');
  return lines.join('\n');
}

function formatGroupProofsRecap(botId, filterText = '') {
  const groups = getBotTransferGroups(botId);
  const groupJids = new Set(groups.map((g) => g.jid));
  let proofs = getAllGroupProofs().filter(
    (p) => !groupJids.size || groupJids.has(p.groupJid) || String(p.groupJid || '').startsWith('manual_')
  );

  const dayFilter = parseSingleDayFilterFromText(filterText);
  const monthFilter = !dayFilter ? parseMonthFilterFromText(filterText) : '';
  let periodLabel = 'Semua Periode Tersimpan';

  if (dayFilter) {
    proofs = proofs.filter((p) => p.tanggalTransfer === dayFilter || (!p.isForwardedSource && p.dateWita === dayFilter));
    periodLabel = `Tanggal ${dayFilter}`;
  } else if (monthFilter) {
    proofs = proofs.filter(
      (p) =>
        String(p.tanggalTransfer || '').startsWith(monthFilter) ||
        (!p.isForwardedSource && String(p.dateWita || '').startsWith(monthFilter))
    );
    periodLabel = `Bulan ${monthFilter}`;
  } else {
    proofs = proofs.slice(-50);
  }

  if (!proofs.length) {
    return `📭 Belum ada bukti transfer dari grup yang terekam untuk *${periodLabel}*.`;
  }

  const totalNominal = proofs.reduce((acc, p) => acc + (Number(p.nominal) || 0), 0);
  const lines = [
    `🧾 *REKAP BUKTI TRANSFER GRUP (${periodLabel})*`,
    `Total: *${proofs.length} bukti* | Akumulasi: *${formatRupiah(totalNominal)}*`,
    ''
  ];

  proofs.slice(-40).forEach((p, idx) => {
    const pengirim = [p.namaPengirim || p.senderName, p.bankAsal].filter(Boolean).join(' - ') || '-';
    const tujuan = formatDestinationSummary(p);
    const tglStr = p.tanggalTransfer
      ? `${p.tanggalTransfer}${p.jamTransfer ? ' ' + p.jamTransfer : ''}`
      : 'Tgl Struk Tidak Terbaca';
    const ref = p.nomorReferensi ? ` | Ref: ${p.nomorReferensi}` : '';
    lines.push(
      `${idx + 1}. *[${tglStr}]* ${formatRupiah(p.nominal)}\n` +
      `   • Tujuan TF: *${tujuan}*\n` +
      `   • Pengirim: ${pengirim} | Grup: _${p.groupName}_${ref}`
    );
  });

  return lines.join('\n');
}

async function handleIncomingMessage({ botId = 'default', sock, msg, cfg = {}, isHistoryAppend = false }) {
  const remoteJid = msg?.key?.remoteJid || '';
  if (!remoteJid || remoteJid === 'status@broadcast') return { handled: false };

  const isGroup = remoteJid.endsWith('@g.us');

  if (isHistoryAppend) {
    if (isGroup && isRegisteredTransferGroup(botId, remoteJid)) {
      await captureGroupTransferProof({ botId, sock, msg, cfg });
    }
    return { handled: false };
  }

  const text = extractMessageText(msg);
  const admin = isSenderAdmin(msg, cfg);

  if (admin && text) {
    // /ulangtf -> baca ulang semua foto yang belum lengkap (Rp 0, tujuan kosong, atau tanggal struk belum terbaca)
    if (/^\/(?:ulangtf|rescantf|bacau?langtf)$/i.test(text)) {
      await sock.sendMessage(remoteJid, { text: '⏳ Sedang membaca ulang nominal, tanggal struk, dan tujuan transfer...' }, { quoted: msg });
      const res = await rescanAllIncompleteProofs(botId, cfg);
      if (!res.ok) {
        await sock.sendMessage(remoteJid, { text: `⚠️ Gagal membaca ulang: ${res.error}` }, { quoted: msg });
      } else {
        await sock.sendMessage(
          remoteJid,
          { text: `✅ Selesai memperbarui *${res.updated}* dari *${res.totalTarget}* bukti transfer.\n\n${formatGroupProofsRecap(botId, '')}` },
          { quoted: msg }
        );
      }
      return { handled: true };
    }

    // /setgruptf
    const setMatch = text.match(/^(?:\/(?:setgruptf|tambahgruptf|daftargruptf)|(?:set|tambah|tetapkan)\s+grup\s*(?:tf|transfer))(?:\s+([^\s]+@g\.us))?(?:\s+(.+))?$/i);
    if (setMatch) {
      let targetJid = setMatch[1] || (isGroup ? remoteJid : '');
      let targetName = (setMatch[2] || '').trim();

      if (!targetJid) {
        await sock.sendMessage(remoteJid, { text: '⚠️ Ketik perintah */setgruptf* langsung *di dalam grup WhatsApp*.' }, { quoted: msg });
        return { handled: true };
      }

      if (!targetName && isGroup && sock && typeof sock.groupMetadata === 'function') {
        try {
          const meta = await sock.groupMetadata(targetJid);
          if (meta?.subject) targetName = meta.subject;
        } catch (_) {}
      }
      if (!targetName) targetName = `Grup Bukti TF (${targetJid.slice(0, 12)})`;

      const groups = getBotTransferGroups(botId);
      const existingIdx = groups.findIndex((g) => g.jid === targetJid);
      if (existingIdx >= 0) {
        groups[existingIdx].name = targetName;
        groups[existingIdx].updatedAt = new Date().toISOString();
        saveBotTransferGroups(botId, groups);
        await sock.sendMessage(remoteJid, { text: `✅ Grup *${targetName}* diperbarui (Slot ${existingIdx + 1}/${MAX_GROUPS}).\n\n${formatGroupListReply(botId)}` }, { quoted: msg });
        return { handled: true };
      }

      if (groups.length >= MAX_GROUPS) {
        await sock.sendMessage(remoteJid, { text: `⚠️ Slot grup sudah penuh (*${MAX_GROUPS}/${MAX_GROUPS}*). Hapus dulu dengan */hapusgruptf 1*.` }, { quoted: msg });
        return { handled: true };
      }

      groups.push({
        jid: targetJid,
        name: targetName,
        addedAt: new Date().toISOString(),
        addedBy: extractPhoneFromJid(msg?.key?.participantAlt || msg?.key?.participant || remoteJid)
      });
      saveBotTransferGroups(botId, groups);
      await sock.sendMessage(remoteJid, { text: `✅ Berhasil menetapkan *${targetName}* sebagai *Grup Bukti Transfer ke-${groups.length}* (${groups.length}/${MAX_GROUPS}).` }, { quoted: msg });
      return { handled: true };
    }

    // /tampungtf
    const batchStartMatch = text.match(/^(?:\/tampungtf|tampung\s+bukti\s*(?:tf|transfer))(?:\s+(.+))?$/i);
    if (batchStartMatch && !isGroup) {
      const arg = (batchStartMatch[1] || '').trim();
      const groups = getBotTransferGroups(botId);
      let sourceGroupJid = 'manual_forward';
      let sourceGroupName = 'Forward Bukti TF Grup';

      if (/^[1-3]$/.test(arg) && groups[Number(arg) - 1]) {
        sourceGroupJid = groups[Number(arg) - 1].jid;
        sourceGroupName = groups[Number(arg) - 1].name;
      } else if (arg) {
        const foundByName = groups.find((g) => g.name.toLowerCase().includes(arg.toLowerCase()));
        if (foundByName) {
          sourceGroupJid = foundByName.jid;
          sourceGroupName = foundByName.name;
        } else {
          sourceGroupName = arg;
        }
      } else if (groups[0]) {
        sourceGroupJid = groups[0].jid;
        sourceGroupName = groups[0].name;
      }

      setBatchSession(botId, remoteJid, {
        active: true,
        startedAt: Date.now(),
        sourceGroupJid,
        sourceGroupName,
        count: 0,
        totalNominal: 0
      });

      await sock.sendMessage(
        remoteJid,
        {
          text:
            `📥 *MODE TAMPUNG BUKTI TRANSFER AKTIF*\n` +
            `Label Sumber: *${sourceGroupName}*\n\n` +
            `Silakan *Forward sekaligus* foto/PDF bukti transfer lama dari grup ke chat ini.\n` +
            `Jika sudah selesai mengirim semua, ketik */selesaitf*.`
        },
        { quoted: msg }
      );
      return { handled: true };
    }

    // /selesaitf
    if (/^(?:\/selesaitf|selesai\s*tf)$/i.test(text) && !isGroup) {
      const session = getBatchSession(botId, remoteJid);
      setBatchSession(botId, remoteJid, null);
      if (!session) {
        await sock.sendMessage(remoteJid, { text: 'ℹ️ Mode tampung bukti transfer sedang tidak aktif.' }, { quoted: msg });
        return { handled: true };
      }
      await sock.sendMessage(
        remoteJid,
        {
          text:
            `✅ *MODE TAMPUNG SELESAI*\n` +
            `Sumber: *${session.sourceGroupName}*\n` +
            `Total Bukti Ditambahkan: *${session.count} transaksi*\n` +
            `Total Akumulasi Nominal: *${formatRupiah(session.totalNominal)}*`
        },
        { quoted: msg }
      );
      return { handled: true };
    }

    // /gruptf
    if (/^(?:\/(?:gruptf|listgruptf|daftargruptf|cekgruptf)|(?:daftar|list|cek)\s+grup\s*(?:tf|transfer))$/i.test(text)) {
      await sock.sendMessage(remoteJid, { text: formatGroupListReply(botId) }, { quoted: msg });
      return { handled: true };
    }

    // /hapusgruptf
    const delMatch = text.match(/^(?:\/hapusgruptf|hapus\s+grup\s*(?:tf|transfer))(?:\s+(.+))?$/i);
    if (delMatch) {
      const arg = (delMatch[1] || '').trim();
      const groups = getBotTransferGroups(botId);
      let removeIdx = -1;
      if (/^[1-3]$/.test(arg)) removeIdx = Number(arg) - 1;
      else if (arg.endsWith('@g.us')) removeIdx = groups.findIndex((g) => g.jid === arg);
      else if (!arg && isGroup) removeIdx = groups.findIndex((g) => g.jid === remoteJid);

      if (removeIdx < 0 || removeIdx >= groups.length) {
        await sock.sendMessage(remoteJid, { text: `⚠️ Sebutkan nomor urut grup (1-${groups.length}), contoh: */hapusgruptf 1*` }, { quoted: msg });
        return { handled: true };
      }
      const removed = groups.splice(removeIdx, 1)[0];
      saveBotTransferGroups(botId, groups);
      await sock.sendMessage(remoteJid, { text: `🗑️ Grup *${removed.name}* dihapus.\n\n${formatGroupListReply(botId)}` }, { quoted: msg });
      return { handled: true };
    }

    // /resetgruptf
    if (/^\/resetgruptf$/i.test(text)) {
      saveBotTransferGroups(botId, []);
      await sock.sendMessage(remoteJid, { text: '🗑️ Semua daftar grup bukti transfer telah direset (0/3).' }, { quoted: msg });
      return { handled: true };
    }

    // /rekapgruptf
    const recapMatch = text.match(/^(?:\/rekapgruptf|(?:rekap|lihat|cek)\s+bukti\s*(?:tf|transfer)\s*(?:di\s+)?grup)(?:\s+(.*))?$/i);
    if (recapMatch) {
      const filterArg = recapMatch[1] || '';
      await sock.sendMessage(remoteJid, { text: formatGroupProofsRecap(botId, filterArg) }, { quoted: msg });
      return { handled: true };
    }
  }

  // Forward dari Admin (mode /tampungtf atau forward langsung)
  if (!isGroup && admin) {
    const batchSession = getBatchSession(botId, remoteJid);
    const unwrapped = unwrapMessageContent(msg?.message);
    const hasImage = Boolean(unwrapped.imageMessage);
    const isForwardedImage = hasImage && isForwardedMessage(msg);

    if ((batchSession && batchSession.active && (hasImage || unwrapped.documentMessage)) || (isForwardedImage && getBotTransferGroups(botId).length > 0)) {
      const targetGroup = batchSession?.active
        ? { jid: batchSession.sourceGroupJid, name: batchSession.sourceGroupName }
        : getBotTransferGroups(botId)[0];

      const res = await extractAndSaveProofMedia({
        botId,
        msg,
        cfg,
        sourceGroupJid: targetGroup.jid,
        sourceGroupName: targetGroup.name,
        isBatchForward: true
      });
      if (res.saved && res.record) {
        if (batchSession?.active) {
          batchSession.count = (batchSession.count || 0) + 1;
          batchSession.totalNominal = (batchSession.totalNominal || 0) + (Number(res.record.nominal) || 0);
          setBatchSession(botId, remoteJid, batchSession);
        }
        const r = res.record;
        const errHint = r.nominal === 0 && r.ocrError ? ` _(${r.ocrError})_` : '';
        const tglStr = r.tanggalTransfer
          ? `${r.tanggalTransfer}${r.jamTransfer ? ' ' + r.jamTransfer : ''}`
          : 'Tgl Struk Tidak Terbaca';
        const tujuanStr = formatDestinationSummary(r);
        const pengirimStr = [r.namaPengirim || r.senderName, r.bankAsal].filter(Boolean).join(' - ');

        await sock.sendMessage(
          remoteJid,
          {
            text:
              `📥 *Bukti TF Terekam*\n` +
              `• Nominal: *${formatRupiah(r.nominal)}*\n` +
              `• Tujuan TF: *${tujuanStr}*\n` +
              `• Tgl Struk: *${tglStr}*\n` +
              `• Pengirim: ${pengirimStr}${errHint}`
          },
          { quoted: msg }
        );
      }
      return { handled: true };
    }
  }

  // Pesan masuk dari grup terdaftar
  if (isGroup && isRegisteredTransferGroup(botId, remoteJid)) {
    const captured = await captureGroupTransferProof({ botId, sock, msg, cfg });
    if (captured) return { handled: true };
  }

  return { handled: false };
}

function rememberAdminPdf(botId, senderJid, pdfAttachment, caption = '') {
  if (!pdfAttachment) return;
  try {
    const cache = readJsonSafe(LAST_PDF_CACHE_PATH, {});
    const key = `${botId || 'default'}:${senderJid || 'admin'}`;
    const entry = {
      savedAt: Date.now(),
      caption: String(caption || ''),
      fileName: pdfAttachment.fileName || pdfAttachment.filename || 'mutasi.pdf',
      mimeType: pdfAttachment.mimeType || 'application/pdf',
      filePath: pdfAttachment.filePath || pdfAttachment.path || '',
      mediaUrl: pdfAttachment.mediaUrl || pdfAttachment.url || '',
      base64: pdfAttachment.base64 && pdfAttachment.base64.length < 12 * 1024 * 1024 ? pdfAttachment.base64 : ''
    };
    cache[key] = entry;
    cache[`${botId || 'default'}:latest`] = entry;
    writeJsonSafe(LAST_PDF_CACHE_PATH, cache);
  } catch (_) {}
}

function getLastAdminPdf(botId, senderJid) {
  try {
    const cache = readJsonSafe(LAST_PDF_CACHE_PATH, {});
    const entry = cache[`${botId || 'default'}:${senderJid || 'admin'}`] || cache[`${botId || 'default'}:latest`];
    if (!entry) return null;
    if (Date.now() - Number(entry.savedAt || 0) > 6 * 3600 * 1000) return null;
    if (entry.filePath && fs.existsSync(entry.filePath)) {
      return {
        fileName: entry.fileName,
        mimeType: entry.mimeType,
        filePath: entry.filePath,
        base64: fs.readFileSync(entry.filePath).toString('base64')
      };
    }
    if (entry.base64) return { fileName: entry.fileName, mimeType: entry.mimeType, base64: entry.base64 };
    if (entry.mediaUrl) return { fileName: entry.fileName, mimeType: entry.mimeType, mediaUrl: entry.mediaUrl };
  } catch (_) {}
  return null;
}

function isGroupMatchRequest(userMessage) {
  const text = String(userMessage || '').trim();
  if (!text) return false;
  return (
    /^\/cocokkantf\b/i.test(text) ||
    /\b(?:cocok(?:kan)?|banding(?:kan)?|cek|rekonsiliasi|sinkron(?:kan)?)\b.*\b(?:bukti\s*(?:tf|transfer)|grup)\b/i.test(text) ||
    /\bbukti\s*(?:tf|transfer)\s*(?:di\s+)?grup\b/i.test(text)
  );
}

function buildGroupReconciliationAugmentation(botId, userMessage, pdfAttachment) {
  const groups = getBotTransferGroups(botId);
  const groupJids = new Set(groups.map((g) => g.jid));
  let proofs = getAllGroupProofs().filter(
    (p) => !groupJids.size || groupJids.has(p.groupJid) || String(p.groupJid || '').startsWith('manual_')
  );

  const dayFilter = parseSingleDayFilterFromText(userMessage);
  const monthFilter = !dayFilter ? parseMonthFilterFromText(userMessage) : '';

  if (dayFilter) {
    proofs = proofs.filter((p) => p.tanggalTransfer === dayFilter || (!p.isForwardedSource && p.dateWita === dayFilter));
  } else if (monthFilter) {
    proofs = proofs.filter(
      (p) =>
        String(p.tanggalTransfer || '').startsWith(monthFilter) ||
        (!p.isForwardedSource && String(p.dateWita || '').startsWith(monthFilter))
    );
  } else {
    const cutoffMs = Date.now() - 90 * 86400000;
    proofs = proofs.filter((p) => Number(p.createdAt || 0) >= cutoffMs);
  }

  const groupNamesStr = groups.length
    ? groups.map((g, i) => `${i + 1}. ${g.name}`).join(', ')
    : 'Belum ada grup ditetapkan';

  const proofLines = proofs.map((p, idx) => {
    const tglStruk = p.tanggalTransfer
      ? `${p.tanggalTransfer} ${p.jamTransfer || ''}`.trim()
      : 'TGL_STRUK_TIDAK_TERBACA';
    const asalInfo = [p.bankAsal, p.rekeningAsal, p.namaPengirim || p.senderName].filter(Boolean).join(' / ') || '-';
    const tujuanInfo = formatDestinationSummary(p);
    return `${idx + 1}. [Tgl Struk: ${tglStruk}] Nominal: ${formatRupiah(p.nominal)} (${p.nominal}) | Tujuan Transfer: ${tujuanInfo} | Pengirim: ${asalInfo} | Ref: ${p.nomorReferensi || '-'} | Grup WA: "${p.groupName}" | Ket: ${p.keterangan || '-'}`;
  });

  const referenceBlock = [
    '=== DATA BUKTI TRANSFER DARI 3 GRUP WHATSAPP TERDAFTAR ===',
    `Grup Terdaftar (${groups.length}/${MAX_GROUPS}): ${groupNamesStr}`,
    `Jumlah Bukti Transfer Terekam: ${proofs.length} transaksi`,
    proofLines.length
      ? proofLines.join('\n')
      : '(Belum ada foto/PDF bukti transfer yang terekam dari grup pada periode ini.)',
    '========================================================='
  ].join('\n');

  const enhancedUserMessage = [
    userMessage,
    '',
    '[INSTRUKSI SISTEM UNTUK REKONSILIASI MUTASI VS BUKTI TRANSFER GRUP]:',
    pdfAttachment
      ? 'Cocokkan setiap transaksi mutasi rekening pada lampiran PDF dengan DATA BUKTI TRANSFER DARI 3 GRUP WHATSAPP TERDAFTAR di konteks referensi.'
      : 'Cocokkan daftar mutasi yang ada dengan DATA BUKTI TRANSFER DARI 3 GRUP WHATSAPP TERDAFTAR di konteks referensi.',
    'ATURAN PENCOCOKAN TANGGAL & TUJUAN:',
    '- Gunakan **Tgl Struk** (tanggal yang tercetak di dalam struk bukti transfer) saat mencocokkan dengan tanggal posting di mutasi rekening PDF, BUKAN tanggal pesan di-forward. Beri toleransi selisih tanggal posting +/- 1 hingga 2 hari (misalnya transfer malam hari atau beda bank/kliring).',
    '- Jika Tgl Struk tertulis TGL_STRUK_TIDAK_TERBACA, cocokkan berdasarkan kesamaan Nominal + Nama Pengirim/Penerima + Nomor Referensi.',
    '- Wajib cantumkan **Tujuan Transfer** (Bank + No. Rekening + Nama Penerima) pada setiap item yang ditampilkan.',
    'Sajikan hasil pencocokan secara rapi dan terstruktur dalam 4 bagian:',
    '1. ✅ MUTASI COCOK DENGAN BUKTI TRANSFER GRUP (cantumkan Tanggal Mutasi vs Tgl Struk, Nominal, Tujuan Transfer, Nama Pengirim, Ref, dan asal Grup WA).',
    '2. ❓ MUTASI DI PDF YANG BELUM ADA BUKTI TRANSFERNYA DI GRUP.',
    '3. ⚠️ BUKTI TRANSFER DI GRUP YANG BELUM MUNCUL DI MUTASI PDF (cantumkan Tgl Struk, Nominal, Tujuan Transfer, Pengirim, dan Grup WA).',
    '4. 📊 RINGKASAN TOTAL & SELISIH.'
  ].join('\n');

  return {
    referenceBlock,
    enhancedUserMessage
  };
}

module.exports = {
  handleIncomingMessage,
  rememberAdminPdf,
  getLastAdminPdf,
  isGroupMatchRequest,
  buildGroupReconciliationAugmentation,
  getBotTransferGroups,
  formatGroupListReply,
  formatGroupProofsRecap
};