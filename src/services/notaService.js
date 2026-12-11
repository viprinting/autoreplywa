function _matchesNotaGroupTrigger(g, categoryHint = '') {
  if (!g || typeof g !== 'object') return true;
  const trigs = Array.isArray(g.triggers) && g.triggers.length
    ? g.triggers.map((x) => String(x || '').trim().toLowerCase())
    : (g.trigger ? [String(g.trigger).trim().toLowerCase()] : ['semua']);
  if (!trigs.length || trigs.includes('semua') || trigs.includes('all')) return true;
  const cat = String(categoryHint || '').trim().toUpperCase();
  if (cat === 'OPERASIONAL') {
    return trigs.some((t) => ['nota_pembelian_operasional', 'nota_operasional', 'nota', 'operasional'].includes(t));
  }
  if (cat === 'PEMBELIAN') {
    return trigs.some((t) => ['nota_pembelian_operasional', 'nota_pembelian', 'nota', 'pembelian'].includes(t));
  }
  return trigs.some((t) => ['nota_pembelian_operasional', 'nota_pembelian', 'nota_operasional', 'nota', 'pembelian', 'operasional'].includes(t));
}
const fs = require('fs');
const path = require('path');
const stateMod = require('../state');
const helpers = require('../utils/helpers');
const supabaseService = require('./supabaseService');
const dbStore = require('../../database');
// SUPPLIER_CONTACT_CONFIRM_STAGE2
let autoSaveContactSvc = null;
try {
  autoSaveContactSvc = require('./autoSaveContactService');
} catch (_) {}
const { createClient } = require('@supabase/supabase-js');
const { submitTransactionToSupabase, normalizeMetodeKasir } = require('./cashierRpcService');

const DRAFT_FILE = path.join(__dirname, '..', '..', 'data', 'pending-nota-drafts.json');
const DRAFT_TTL_MS = 6 * 60 * 60 * 1000; // 6 jam

function getSupabaseClientForNota(cfg = {}) {
  const url = String(cfg.supabase_url || process.env.SUPABASE_URL || '').trim();
  const key = String(
    cfg.supabase_service_role_key ||
    cfg.supabase_key ||
    cfg.supabase_anon_key ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !key) throw new Error('URL atau API Key Supabase belum dikonfigurasi pada akun ini.');
  return createClient(url, key, { auth: { persistSession: false } });
}

function fmtRp(n) {
  return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

function normalizePhoneDigits(raw) {
  if (typeof helpers.normalizePhoneNumber === 'function') {
    return helpers.normalizePhoneNumber(raw);
  }
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  return d;
}

function toUserJid(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.includes('@')) return s;
  const digits = normalizePhoneDigits(s);
  return digits ? `${digits}@s.whatsapp.net` : '';
}

function resolveEffectiveCfg(botId, cfg = {}) {
  const stored =
    typeof dbStore.getAccountConfig === 'function'
      ? dbStore.getAccountConfig(botId)
      : typeof dbStore.getBotConfig === 'function'
        ? dbStore.getBotConfig(botId)
        : {};
  return { ...(stored || {}), ...(cfg || {}), id: botId };
}

function resolveAdminJidsForBot(botId, cfg = {}) {
  const eff = resolveEffectiveCfg(botId, cfg);
  const jids = new Set();

  const addCandidate = (val) => {
    if (!val) return;
    if (Array.isArray(val)) {
      val.forEach(addCandidate);
      return;
    }
    const str = String(val).trim();
    if (!str) return;
    for (const part of str.split(/[,;\n\s]+/)) {
      const jid = toUserJid(part);
      if (jid && !jid.endsWith('@g.us')) jids.add(jid);
    }
  };

  addCandidate(eff.admin_numbers);
  addCandidate(eff.admin_number);
  addCandidate(eff.owner_number);
  addCandidate(eff.owner_phone);
  addCandidate(eff.admin_phone);
  addCandidate(process.env.ADMIN_NUMBERS);
  addCandidate(process.env.ADMIN_NUMBER);

  if (typeof dbStore.getAdminNumbers === 'function') {
    try {
      addCandidate(dbStore.getAdminNumbers(botId));
    } catch (_) {}
  }

  return Array.from(jids);
}

function normalizeTxCategoryType(rawType, fallback = 'PEMBELIAN') {
  const val = String(rawType || '').trim().toUpperCase();
  if (/OPERASIONAL|BIAYA|BEBAN|UTILITAS|LISTRIK|BBM|BENSIN|SERVIS|ONGKIR|KONSUMSI|^OP$/.test(val)) {
    return 'OPERASIONAL';
  }
  if (/PEMBELIAN|BELANJA|BAHAN|STOK|KULAKAN|SUPPLIER|^PB$/.test(val)) {
    return 'PEMBELIAN';
  }
  return fallback;
}

function loadAllStockRowsForNota(cfg = {}) {
  const rawId = String(cfg?.id || cfg?.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const botId = typeof dbStore.resolveMirrorBotId === 'function'
    ? (dbStore.resolveMirrorBotId(rawId) || rawId)
    : rawId;
  const db = dbStore && dbStore.db ? dbStore.db : (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
  if (!db) return [];
  try {
    return db
      .prepare('SELECT id, nama_barang, kategori, sisa_stok, harga_beli_terbaru, harga_jual_umum FROM sb_stok WHERE bot_id = ? ORDER BY nama_barang ASC')
      .all(botId);
  } catch (_) {
    return [];
  }
}

function predictBestStockMatchForNotaItem(stockRows, item) {
  if (!Array.isArray(stockRows) || !stockRows.length || !item?.name) return null;
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const getCodes = (s) => {
    const out = new Set();
    for (const m of String(s || '').toLowerCase().matchAll(/\b([a-z]{1,6})[\s._-]*(\d{1,5}[a-z]?)\b/gi)) {
      out.add((m[1] + m[2]).toLowerCase());
    }
    return Array.from(out);
  };
  const qNorm = norm(item.name);
  const qCompact = qNorm.replace(/\s+/g, '');
  const qCodes = getCodes(item.name);
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);
  if (!qNorm) return null;

  let best = null;
  for (const row of stockRows) {
    const sName = String(row.nama_barang || '').trim();
    const sId = String(row.id || '').trim();
    const sNorm = norm(sName);
    const sCompact = sNorm.replace(/\s+/g, '');
    const sIdCompact = norm(sId).replace(/\s+/g, '');
    const sCodes = getCodes(sName + ' ' + sId);
    const sTokens = norm(sName + ' ' + (row.kategori || '') + ' ' + sId).split(' ').filter((t) => t.length >= 2);
    if (!sNorm) continue;

    let score = 0;
    if (qNorm === sNorm || (qCompact.length >= 2 && qCompact === sCompact)) {
      score = 1.0;
    } else {
      if (qCodes.length > 0) {
        const hits = qCodes.filter((qc) => sCodes.includes(qc) || sCompact.includes(qc) || sIdCompact === qc).length;
        if (hits > 0) score += 0.75 * (hits / qCodes.length);
      }
      if (qCompact.length >= 3 && (sCompact.includes(qCompact) || qCompact.includes(sCompact))) {
        score += 0.35;
      }
      if (qTokens.length > 0 && sTokens.length > 0) {
        const hits = qTokens.filter((qt) => sTokens.some((st) => st === qt || (qt.length >= 3 && st.startsWith(qt)))).length;
        score += (hits / qTokens.length) * 0.5;
      }
    }
    score = Math.min(1.0, Number(score.toFixed(3)));
    if (score >= 0.45 && (!best || score > best.score)) {
      best = {
        id: sId,
        nama_barang: sName,
        kategori: String(row.kategori || '-').trim() || '-',
        sisa_stok: Number(row.sisa_stok || 0),
        score
      };
    }
  }
  return best;
}

function enrichItemsWithStockPrediction(cfg, items = [], { autoApplyHighConfidence = true } = {}) {
  const stockRows = loadAllStockRowsForNota(cfg);
  if (!stockRows.length || !Array.isArray(items)) return items;
  return items.map((it) => {
    const match = predictBestStockMatchForNotaItem(stockRows, it);
    if (!match) return { ...it, kategori: it.kategori || '-' };
    const updated = {
      ...it,
      kategori: (it.kategori && it.kategori !== '-') ? it.kategori : (match.kategori || '-'),
      stock_match: match
    };
    if (autoApplyHighConfidence && match.score >= 0.8 && match.nama_barang.toLowerCase() !== String(it.name || '').toLowerCase()) {
      updated.raw_name = it.raw_name || it.name;
      updated.name = match.nama_barang;
    }
    return updated;
  });
}

function inferNotaCategoryHeuristic({ supplier = '', ket = '', items = [], caption = '', aiType = '', aiReason = '' }) {
  const cap = String(caption || '').trim();
  if (/\b(?:operasional|biaya\s+ops|beban\s+ops|input\s+operasional|masuk\s+operasional)\b/i.test(cap)) {
    return {
      tx_type: 'OPERASIONAL',
      reason: 'Instruksi eksplisit pada keterangan pesan mengarah ke Operasional.'
    };
  }
  if (/\b(?:pembelian|kulakan|stok\s+barang|bahan\s+baku|input\s+pembelian|masuk\s+pembelian)\b/i.test(cap)) {
    return {
      tx_type: 'PEMBELIAN',
      reason: 'Instruksi eksplisit pada keterangan pesan mengarah ke Pembelian.'
    };
  }

  const stockMatchedCount = (items || []).filter((it) => it.stock_match && it.stock_match.score >= 0.6).length;
  const fullText = [
    supplier,
    ket,
    ...(items || []).map((i) => `${i.name} ${i.kategori || ''}`)
  ].join(' ').toLowerCase();

  const operationalRx = /\b(?:pln|token\s*listrik|listrik|pdam|air\s*minum|galon|wifi|indihome|biznet|internet|pulsa|kuota|paket\s*data|pertamina|spbu|bbm|bensin|pertalite|pertamax|solar|oli|tambal\s*ban|parkir|tol|ongkir|ekspedisi|kurir|j&t|jne|sicepat|grab|gojek|maxim|servis|service|perbaikan|maintenance|sparepart\s*mesin|makan|minum|konsumsi|snack|kopi|gula|teh|kebersihan|sabun|sapu|pel|tisu|tissue|lakban|isolasi|lem|gunting|cutter|atk|sewa|iuran|sampah|keamanan)\b/i;
  const pembelianRx = /\b(?:kertas|art\s*paper|art\s*carton|ivory|hvs|bc|linen|jasmine|sticker|stiker|vinyl|chromo|bontax|flexi|banner|spanduk|x-banner|roll\s*up|tinta|toner|cartridge|cyan|magenta|yellow|black|laminasi|glossy|doff|blangko|undangan|amplop|plastik\s*opp|pita|id\s*card|lanyard|yoyo|pin|ganci|mug|kaos|dtf|sablon|plat|cetak|percetakan)\b/i;

  if (stockMatchedCount > 0) {
    return {
      tx_type: 'PEMBELIAN',
      reason: aiReason || `Terdeteksi ${stockMatchedCount} item cocok dengan data stok bahan/produk toko.`
    };
  }

  const hasOpsKeyword = operationalRx.test(fullText);
  const hasBuyKeyword = pembelianRx.test(fullText);

  if (hasOpsKeyword && !hasBuyKeyword) {
    return {
      tx_type: 'OPERASIONAL',
      reason: aiReason || 'Jenis pengeluaran/merchant mengarah ke biaya operasional rutin.'
    };
  }
  if (hasBuyKeyword && !hasOpsKeyword) {
    return {
      tx_type: 'PEMBELIAN',
      reason: aiReason || 'Item nota merupakan bahan produksi/stok percetakan.'
    };
  }

  const normalizedAi = normalizeTxCategoryType(aiType, 'PEMBELIAN');
  return {
    tx_type: normalizedAi,
    reason: aiReason || (normalizedAi === 'OPERASIONAL'
      ? 'Terdeteksi sebagai pengeluaran operasional non-stok.'
      : 'Terdeteksi sebagai pembelian barang/bahan.')
  };
}

function formatPaymentStatusSummary(d, resolvedMethod = '') {
  const isUtang = d.payment_status === 'utang';
  const total = Math.max(0, Number(d.total_amount || 0));
  const dp = isUtang ? Math.min(total, Math.max(0, Number(d.dp_amount || 0))) : total;
  const sisa = Math.max(0, total - dp);
  const metode = String(resolvedMethod || d.payment_method || 'Cash').trim();

  if (isUtang && sisa > 0) {
    if (dp > 0) {
      return `Utang (DP ${fmtRp(dp)} via ${metode} | Sisa: ${fmtRp(sisa)})`;
    }
    return `Utang / Belum Lunas (${fmtRp(total)})`;
  }
  const lowerM = metode.toLowerCase();
  if (lowerM.includes('rek') || lowerM.includes('transfer') || lowerM.includes('qris')) {
    return `Lunas (${metode})`;
  }
  return `Lunas (${metode})`;
}

function formatNotaPreviewMessage(d, { queueCount = 1 } = {}) {
  const txType = normalizeTxCategoryType(d.tx_type || d.predicted_type, 'PEMBELIAN');
  const isUtang = d.payment_status === 'utang';
  const sisa = Math.max(0, Number(d.total_amount || 0) - Number(d.dp_amount || 0));

  const itemLines = d.items && d.items.length
    ? d.items.map((it, idx) => {
        let extra = '';
        if (it.raw_name && it.raw_name !== it.name) {
          extra = `\n   ↳ _Disesuaikan stok dari "${it.raw_name}" (Sisa: ${it.stock_match?.sisa_stok ?? '-'})_`;
        } else if (it.stock_match && it.stock_match.nama_barang.toLowerCase() !== String(it.name || '').toLowerCase()) {
          extra = `\n   ↳ 💡 _Prediksi stok: *${it.stock_match.nama_barang}* (${Math.round(it.stock_match.score * 100)}% | Sisa: ${it.stock_match.sisa_stok})_`;
        }
        return `${idx + 1}. ${it.name} (${it.qty} ${it.unit} x ${fmtRp(it.unit_price)}) = ${fmtRp(it.subtotal)}${extra}`;
      }).join('\n')
    : '- (Belum ada rincian item terdeteksi)';

  const payLine = isUtang
    ? `Utang / Tempo (DP: ${fmtRp(d.dp_amount)} | Sisa Utang: *${fmtRp(sisa)}*)`
    : `Lunas (${d.payment_method || 'Cash'})`;

  const senderBlock = d.forwardedFromExternal
    ? [
        `• *ID Antrean:* #${d.queueId || '-'}`,
        `• *Dikirim Oleh:* ${d.senderName || 'Pengirim'} (${d.senderPhone || '-'}) [${d.senderRoleLabel || 'Non-Admin'}]`
      ]
    : (d.queueId ? [`• *ID Antrean:* #${d.queueId}`] : []);

  const queueNotice = queueCount > 1
    ? `\n📌 _Terdapat *${queueCount} nota* dalam antrean verifikasi. Balas *YA* untuk memproses nota ini, atau sebutkan ID (mis. *YA ${d.queueId}*)._`
    : '';

  return [
    `🧾 *VERIFIKASI NOTA ${txType} (MENUNGGU KONFIRMASI)*`,
    '',
    ...senderBlock,
    `• *Prediksi Jenis:* *${txType}*`,
    (d.no_invoice || d.no_faktur || d.invoice_no) ? `• *No. Invoice:* *${d.no_invoice || d.no_faktur || d.invoice_no}*` : '',
    (d.tanggal || d.receipt_date) ? `• *Tanggal Nota:* ${d.tanggal || d.receipt_date}` : '',
    d.prediction_reason ? `• *Alasan Prediksi:* _${d.prediction_reason}_` : '',
    `• *Supplier / Toko:* ${d.supplier || '-'}`,
    d.ket ? `• *Keterangan:* ${d.ket}` : '',
    `• *Status Bayar:* ${payLine}`,
    '',
    '*Rincian Item:*',
    itemLines,
    '',
    d.discount > 0 ? `• *Diskon:* ${fmtRp(d.discount)}` : '',
    `• *Total Nota:* *${fmtRp(d.total_amount)}*`,
    queueNotice,
    '',
    '✏️ *Perintah Koreksi Cepat:*',
    '• Jenis: _operasional_ atau _pembelian_',
    '• Bayar: _cash muflih_, _cash vi_, _rekening_, atau _utang dp 50000_',
    '• Detail: _ubah supplier Nama_, _ubah ket Keterangan_, _ubah total 150000_, _ubah item 1 nama X qty 2 harga 50000_, _hapus item 2_',
    '✅ Balas *YA* untuk simpan ke tabel transaksi & teruskan ke grup, atau *BATAL*.'
  ]
    .filter((v, i, arr) => v !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n');
}

async function runDirectNotaJsonAI(cfg, sysPrompt, userText, mediaAttachment = null) {
  const genericKey = String(cfg.ai_api_key || cfg.api_key || '').trim();
  const gemKey = String(cfg.gemini_api_key || (/^AIza/i.test(genericKey) ? genericKey : '') || process.env.GEMINI_API_KEY || '').trim();
  if (gemKey) {
    const rawModels = String(cfg.gemini_models || cfg.ai_model || '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    const models = [...new Set([...rawModels.filter((m) => /gemini/i.test(m)), 'gemini-2.5-flash', 'gemini-2.0-flash'])];
    for (const model of models) {
      try {
        const parts = [];
        if (mediaAttachment?.base64) {
          parts.push({
            inlineData: {
              mimeType: mediaAttachment.mimeType || 'image/jpeg',
              data: mediaAttachment.base64
            }
          });
        }
        parts.push({ text: userText });
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gemKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sysPrompt }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 2048 }
          })
        });
        if (resp.ok) {
          const json = await resp.json();
          const out = (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
          if (out) return out;
        }
      } catch (_) {}
    }
  }

  const oaKey = String(
    cfg.openrouter_api_key ||
    (/^sk-or-/i.test(genericKey) ? genericKey : '') ||
    cfg.openai_api_key ||
    (/^sk-/i.test(genericKey) ? genericKey : '') ||
    process.env.OPENROUTER_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();
  if (oaKey && (!mediaAttachment?.mimeType || mediaAttachment.mimeType.startsWith('image/'))) {
    const isOr = oaKey.startsWith('sk-or-');
    const baseUrl = isOr ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    const model = isOr ? (cfg.openrouter_model || 'google/gemini-2.0-flash-001') : 'gpt-4o-mini';
    try {
      const content = mediaAttachment?.base64
        ? [
            { type: 'image_url', image_url: { url: `data:${mediaAttachment.mimeType || 'image/jpeg'};base64,${mediaAttachment.base64}` } },
            { type: 'text', text: userText }
          ]
        : userText;
      const resp = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oaKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content }],
          temperature: 0.1,
          max_tokens: 2048
        })
      });
      if (resp.ok) {
        const json = await resp.json();
        const out = String(json?.choices?.[0]?.message?.content || '').trim();
        if (out) return out;
      }
    } catch (_) {}
  }
  return '';
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map((it) => {
      const name = String(it?.name || it?.nama || it?.item || '').trim();
      const qty = Math.max(1, Number(it?.qty || it?.jumlah || 1));
      const unit = String(it?.unit || it?.satuan || 'pcs').trim();
      const unitPrice = Math.max(0, Math.round(Number(it?.unit_price ?? it?.harga_satuan ?? it?.harga ?? 0) || 0));
      const sub = Math.max(0, Math.round(Number(it?.subtotal ?? it?.total ?? (qty * unitPrice)) || 0));
      return name
        ? {
            name,
            qty,
            unit,
            unit_price: unitPrice,
            subtotal: sub || qty * unitPrice,
            kategori: String(it?.kategori || '-').trim() || '-'
          }
        : null;
    })
    .filter(Boolean);
}

function recalcDraftTotal(d) {
  if (Array.isArray(d.items) && d.items.length > 0) {
    d.items.forEach((it) => {
      it.subtotal = Math.round(Number(it.qty || 1) * Number(it.unit_price || 0));
    });
    d.total_amount = Math.max(0, d.items.reduce((a, b) => a + b.subtotal, 0) - Math.max(0, Number(d.discount || 0)));
  }
  return d;
}

function loadAllDrafts() {
  try {
    if (!fs.existsSync(DRAFT_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(DRAFT_FILE, 'utf8') || '{}') || {};
    const now = Date.now();
    let changed = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || now - Number(v.updatedAt || 0) > DRAFT_TTL_MS) {
        delete parsed[k];
        changed = true;
      }
    }
    if (changed) saveAllDrafts(parsed);
    return parsed;
  } catch (_) {
    return {};
  }
}

function saveAllDrafts(m) {
  const dir = path.dirname(DRAFT_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(DRAFT_FILE, JSON.stringify(m, null, 2));
}

function listPendingQueueDrafts(botId) {
  const all = loadAllDrafts();
  const prefix = `${botId}:queue:`;
  return Object.entries(all)
    .filter(([k, v]) => k.startsWith(prefix) && v)
    .map(([, v]) => v)
    .sort((a, b) => Number(a.createdAt || a.updatedAt || 0) - Number(b.createdAt || b.updatedAt || 0));
}

function getNotaDraft(b, j) {
  const all = loadAllDrafts();
  const k = `${b}:${j}`;
  const d = all[k];
  if (!d) return null;
  const isEmptyZero = (!Array.isArray(d.items) || d.items.length === 0) && Number(d.total_amount || 0) <= 0;
  if (isEmptyZero || Date.now() - Number(d.updatedAt || 0) > DRAFT_TTL_MS) {
    delete all[k];
    saveAllDrafts(all);
    return null;
  }
  return d;
}

function setNotaDraft(b, j, d) {
  const all = loadAllDrafts();
  d.updatedAt = Date.now();
  if (!d.createdAt) d.createdAt = d.updatedAt;
  all[`${b}:${j}`] = d;
  if (d.queueId) {
    all[`${b}:queue:${d.queueId}`] = d;
  }
  saveAllDrafts(all);
  return d;
}

function clearNotaDraft(b, j, queueId = '') {
  const all = loadAllDrafts();
  const existing = all[`${b}:${j}`];
  const targetQid = String(queueId || existing?.queueId || '').trim();
  delete all[`${b}:${j}`];
  if (targetQid) {
    delete all[`${b}:queue:${targetQid}`];
  }
  saveAllDrafts(all);
}

function generateNotaQueueId(botId) {
  const existing = new Set(listPendingQueueDrafts(botId).map((d) => String(d.queueId || '').toUpperCase()));
  for (let i = 0; i < 20; i++) {
    const code = 'NT-' + Math.floor(1000 + Math.random() * 9000);
    if (!existing.has(code)) return code;
  }
  return 'NT-' + String(Date.now()).slice(-5);
}

async function extractPurchaseNotaInfo(cfg, mediaInfo, caption = '') {
  console.log('[NOTA_OCR] Memeriksa dokumen/gambar nota (' + (mediaInfo?.fileName || mediaInfo?.mimeType || 'media') + ')...');
  const cap = String(caption || '').trim();
  const hasNotaHint = /\b(nota|faktur|invoice|struk\s*belanja|kwitansi|kuitansi|pembelian|operasional|beli|kulakan|supplier|toko|utang|tempo|input|masukkan|biaya|bbm|bensin|listrik|pln|ongkir)\b/i.test(cap);

  let b64 = mediaInfo?.base64 || '';
  if (!b64 && mediaInfo?.mediaUrl) {
    try {
      const uDir = stateMod.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
      const fp = path.join(uDir, path.basename(mediaInfo.mediaUrl));
      if (fs.existsSync(fp)) b64 = fs.readFileSync(fp).toString('base64');
    } catch (_) {}
  }

  const stockList = loadAllStockRowsForNota(cfg)
    .slice(0, 200)
    .map((r) => r.nama_barang + (r.kategori ? ' [' + r.kategori + ']' : ''))
    .join(', ');

  const prompt = [
    'Analisa gambar/dokumen ini. Jika merupakan NOTA PEMBELIAN BARANG/BAHAN atau NOTA PENGELUARAN OPERASIONAL (kwitansi, struk belanja, faktur, invoice, struk listrik/BBM/ongkir/servis/konsumsi/ATK), ekstrak ke JSON murni tanpa markdown:',
    '{"is_nota":true,"tx_type":"PEMBELIAN atau OPERASIONAL","prediction_reason":"alasan singkat klasifikasi","supplier":"nama toko/merchant/penerima","ket":"ringkasan singkat transaksi","invoice_no":"","receipt_date":"","items":[{"name":"","qty":1,"unit":"pcs","unit_price":0,"subtotal":0,"kategori":"-"}],"discount":0,"total_amount":0,"payment_status":"lunas atau utang","dp_amount":0,"payment_method":"Cash Muflih Print | Cash Vi Printing | Rekening | Tempo"}',
    'Aturan penting:',
    '1. Jika gambar hanya bukti transfer bank/QRIS tanpa rincian belanja/nota pengeluaran, set is_nota:false.',
    '2. tx_type = "PEMBELIAN" jika membeli bahan baku/stok cetak/kertas/tinta/banner/undangan/barang dagangan. tx_type = "OPERASIONAL" jika biaya rutin/jasa/utilitas/listrik/air/internet/BBM/ongkir/makan-minum/servis/ATK kantor.',
    '3. Daftar stok toko (indikator kuat PEMBELIAN jika cocok): [' + stockList + '].',
    '4. Caption/pesan pengirim: ' + (cap || '-')
  ].join('\n');

  const rawOut = await runDirectNotaJsonAI(
    cfg,
    'Ekstraktor & klasifikator nota pembelian dan operasional akurat. Output wajib JSON valid murni tanpa markdown.',
    prompt,
    b64 ? { base64: b64, mimeType: mediaInfo?.mimeType || 'image/jpeg' } : null
  );

  const txt = String(rawOut || '').replace(/```json|```/gi, '').trim();
  const a = txt.indexOf('{');
  const b = txt.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const p = JSON.parse(txt.slice(a, b + 1));
      const items = enrichItemsWithStockPrediction(cfg, normalizeItems(p.items), { autoApplyHighConfidence: true });
      const sum = items.reduce((x, y) => x + y.subtotal, 0);
      const disc = Math.max(0, Math.round(Number(p.discount) || 0));
      const total = Math.max(0, Math.round(Number(p.total_amount) || Math.max(0, sum - disc)));
      const flagNota = p.is_nota !== undefined ? Boolean(p.is_nota) : Boolean(p.is_purchase_nota);

      if ((!flagNota && !hasNotaHint) || (items.length === 0 && total <= 0)) {
        return {
          is_nota: false,
          is_purchase_nota: false,
          tx_type: 'PEMBELIAN',
          predicted_type: 'PEMBELIAN',
          supplier: 'Supplier',
          items: [],
          total_amount: 0
        };
      }

      const supplier = String(p.supplier || 'Toko / Merchant').trim();
      const ket = String(p.ket || '').trim();
      const pred = inferNotaCategoryHeuristic({
        supplier,
        ket,
        items,
        caption: cap,
        aiType: p.tx_type || p.category,
        aiReason: String(p.prediction_reason || '').trim()
      });

      const status = /utang|tempo|belum/i.test(String(p.payment_status || cap)) ? 'utang' : 'lunas';
      const shopName = String(cfg?.store_name || cfg?.account_name || 'MUFLIH PRINT').trim();
      let method = String(p.payment_method || '').trim();
      if (/vi/i.test(cap)) method = 'Cash Vi Printing';
      else if (/muflih/i.test(cap)) method = 'Cash Muflih Print';
      else if (/rekening|transfer|tf|bca|bri|mandiri|bni|bsi|qris/i.test(String(p.payment_method || cap))) method = 'Rekening';
      else if (status === 'utang') method = 'Tempo';
      else method = normalizeMetodeKasir(method || 'Cash', shopName);

      const finalKet = ket || (
        pred.tx_type === 'OPERASIONAL'
          ? (items.length > 0 ? `${items.map((i) => i.name).join(', ')} (${supplier})` : `Biaya Operasional - ${supplier}`)
          : `Pembelian dari ${supplier}`
      );

      return {
        is_nota: true,
        is_purchase_nota: true,
        tx_type: pred.tx_type,
        predicted_type: pred.tx_type,
        prediction_reason: pred.reason,
        supplier,
        ket: finalKet,
        invoice_no: String(p.invoice_no || '').trim(),
        receipt_date: String(p.receipt_date || '').trim(),
        items,
        discount: disc,
        total_amount: total,
        payment_status: status,
        dp_amount: Math.max(0, Math.round(Number(p.dp_amount) || 0)),
        payment_method: method,
        category: pred.tx_type === 'OPERASIONAL' ? 'Operasional' : 'Pembelian'
      };
    } catch (_) {}
  }

  return {
    is_nota: false,
    is_purchase_nota: false,
    tx_type: 'PEMBELIAN',
    predicted_type: 'PEMBELIAN',
    supplier: 'Supplier',
    invoice_no: '',
    receipt_date: '',
    items: [],
    discount: 0,
    total_amount: 0,
    payment_status: 'lunas',
    dp_amount: 0,
    payment_method: 'Cash',
    category: 'Pembelian'
  };
}

function formatSupplierNameClean(raw) {
  const s = String(raw || '')
    .replace(/^(?:jadi|menjadi|ke|adalah)\s+/i, '')
    .replace(/^["']+|["']+$/g, '')
    .trim();
  if (!s) return 'Supplier';
  return s === s.toLowerCase()
    ? s.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : s;
}

async function applyNotaCorrection(cfg, d, rawText) {
  const t = String(rawText || '').trim();
  const shopName = String(cfg?.store_name || cfg?.account_name || 'MUFLIH PRINT').trim();
  let m;

  // 0. Ubah jenis transaksi: Operasional vs Pembelian
  if (/^(?:ubah|ganti|revisi|koreksi|masuk|kategori|jenis)?\s*(?:ke\s+|jadi\s+|menjadi\s+)?(?:operasional|biaya\s+operasional|op)$/i.test(t)) {
    d.tx_type = 'OPERASIONAL';
    d.category = 'Operasional';
    return d;
  }
  if (/^(?:ubah|ganti|revisi|koreksi|masuk|kategori|jenis)?\s*(?:ke\s+|jadi\s+|menjadi\s+)?(?:pembelian|stok|bahan|pb)$/i.test(t)) {
    d.tx_type = 'PEMBELIAN';
    d.category = 'Pembelian';
    return d;
  }

  if (/^(?:sesuaikan|cocokkan|samakan)\s+(?:nama\s+)?(?:barang|item|stok)/i.test(t)) {
    const sr = loadAllStockRowsForNota(cfg);
    if (Array.isArray(d.items) && sr.length) {
      d.items = d.items.map((it) => {
        const mt = predictBestStockMatchForNotaItem(sr, it);
        return mt
          ? { ...it, raw_name: it.raw_name || it.name, name: mt.nama_barang, kategori: mt.kategori || it.kategori || '-', stock_match: mt }
          : it;
      });
    }
    return d;
  }

  // 1. Koreksi supplier / toko
  if ((m = t.match(/^(?:ubah|ganti|revisi|koreksi)?\s*(?:nama\s+)?(?:supplier|toko|vendor|merchant)(?:\s+(?:nya|jadi|menjadi|ke|adalah))?\s*:?\s*(.+)$/i))) {
    d.supplier = formatSupplierNameClean(m[1]);
    return d;
  }

  // 1B. Koreksi keterangan
  if ((m = t.match(/^(?:ubah|ganti|revisi|koreksi)?\s*(?:ket|keterangan|catatan)(?:\s+(?:nya|jadi|menjadi|ke|adalah))?\s*:?\s*(.+)$/i))) {
    d.ket = String(m[1] || '').trim();
    return d;
  }

  // 2. Koreksi total / diskon
  if ((m = t.match(/^(?:ubah|ganti|revisi)?\s*total(?:\s+nota|\s+harga)?(?:\s+(?:jadi|menjadi|ke))?\s*:?\s*(?:rp\.?\s*)?([\d.,]+)/i))) {
    d.total_amount = Math.round(Number(m[1].replace(/\D/g, '')) || 0);
    return d;
  }
  if ((m = t.match(/^(?:ubah|ganti|revisi)?\s*diskon(?:\s+(?:jadi|menjadi|ke))?\s*:?\s*(?:rp\.?\s*)?([\d.,]+)/i))) {
    d.discount = Math.round(Number(m[1].replace(/\D/g, '')) || 0);
    return recalcDraftTotal(d);
  }

  // 3. Koreksi metode pembayaran
  if ((m = t.match(/^(?:ubah|ganti|revisi|koreksi)?\s*metode(?:\s+bayar|\s+kas)?(?:\s+(?:jadi|menjadi|ke))?\s*:?\s*(.+)$/i))) {
    d.payment_method = normalizeMetodeKasir(m[1].trim(), shopName);
    return d;
  }
  if (/^(?:rekening|rek|transfer|tf|bca|bri|mandiri|bni|bsi|qris|cash\s*muflih(?:\s*print)?|cash\s*vi(?:\s*printing)?|tunai|cash)(?:\s+(?:tunai|lunas|aja|saja))?$/i.test(t)) {
    d.payment_method = normalizeMetodeKasir(t, shopName);
    if (d.payment_status !== 'utang') d.payment_status = 'lunas';
    return d;
  }

  // 4. Status lunas / utang
  if (/^(?:ubah|ganti|revisi)?\s*(?:status\s+)?lunas\b/i.test(t)) {
    d.payment_status = 'lunas';
    d.dp_amount = 0;
    if (!d.payment_method || /tempo/i.test(d.payment_method)) d.payment_method = normalizeMetodeKasir('Cash', shopName);
    return d;
  }
  if ((m = t.match(/^(?:ubah|ganti|revisi)?\s*(?:status\s+)?(?:utang|tempo)(?:\s+dp\s*:?\s*(?:rp\.?\s*)?([\d.,]+))?/i))) {
    d.payment_status = 'utang';
    if (m[1]) {
      d.dp_amount = Math.round(Number(m[1].replace(/\D/g, '')) || 0);
      if (d.dp_amount > 0 && (!d.payment_method || /tempo/i.test(d.payment_method))) {
        d.payment_method = normalizeMetodeKasir('Cash', shopName);
      }
    } else {
      d.payment_method = 'Tempo';
    }
    return d;
  }

  // 5. Hapus / ubah item
  if ((m = t.match(/^hapus\s+item\s+(?:no\.?\s*)?(\d+)$/i))) {
    const ix = parseInt(m[1], 10) - 1;
    if (d.items?.[ix]) {
      d.items.splice(ix, 1);
      return recalcDraftTotal(d);
    }
  }
  if ((m = t.match(/^(?:ubah|edit|revisi|ganti)\s+item\s+(?:no\.?\s*)?(\d+)\s+(.+)$/i))) {
    const ix = parseInt(m[1], 10) - 1;
    const rest = m[2];
    if (d.items?.[ix]) {
      const qm = rest.match(/\bqty\s*:?\s*(\d+)/i);
      const hm = rest.match(/\bharga\s*:?\s*(?:rp\.?\s*)?([\d.,]+)/i);
      const nm = rest
        .replace(/\bqty\s*:?\s*\d+/gi, '')
        .replace(/\bharga\s*:?\s*(?:rp\.?\s*)?[\d.,]+/gi, '')
        .replace(/^(?:nama|jadi|menjadi)\s*:?\s*/i, '')
        .trim();
      if (nm) {
        d.items[ix].name = nm;
        delete d.items[ix].raw_name;
      }
      if (qm) d.items[ix].qty = Math.max(1, parseInt(qm[1], 10));
      if (hm) d.items[ix].unit_price = Math.round(Number(hm[1].replace(/\D/g, '')) || 0);
      d.items = enrichItemsWithStockPrediction(cfg, d.items, { autoApplyHighConfidence: false });
      return recalcDraftTotal(d);
    }
  }

  // 6. Balasan singkat 1-4 kata tanpa angka/perintah lain -> nama supplier
  const words = t.split(/\s+/);
  if (
    words.length >= 1 &&
    words.length <= 4 &&
    !/\d/.test(t) &&
    !/^(?:ya+|iya+|ok|oke|batal|cancel|hapus|ubah|ganti|revisi|sesuaikan|menu|halo|hai|tes|test|operasional|pembelian)$/i.test(words[0])
  ) {
    d.supplier = formatSupplierNameClean(t);
    return d;
  }

  // 7. Fallback AI untuk koreksi gabungan
  const rawOut = await runDirectNotaJsonAI(
    cfg,
    'Perbarui JSON draft nota (PEMBELIAN atau OPERASIONAL) sesuai koreksi admin. Field yang boleh berubah: tx_type ("PEMBELIAN" atau "OPERASIONAL"), supplier, ket, items, discount, total_amount, payment_status ("lunas" atau "utang"), dp_amount, payment_method. Balas HANYA JSON valid tanpa markdown.',
    'JSON saat ini: ' + JSON.stringify({
      tx_type: d.tx_type || 'PEMBELIAN',
      supplier: d.supplier,
      ket: d.ket,
      items: d.items,
      discount: d.discount,
      total_amount: d.total_amount,
      payment_status: d.payment_status,
      dp_amount: d.dp_amount,
      payment_method: d.payment_method
    }) + '\nKoreksi admin: ' + t
  );
  const txt = String(rawOut || '').replace(/```json|```/gi, '').trim();
  const a = txt.indexOf('{');
  const b = txt.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const p = JSON.parse(txt.slice(a, b + 1));
      d.tx_type = normalizeTxCategoryType(p.tx_type || d.tx_type, d.tx_type || 'PEMBELIAN');
      d.category = d.tx_type === 'OPERASIONAL' ? 'Operasional' : 'Pembelian';
      d.supplier = formatSupplierNameClean(p.supplier || d.supplier);
      if (p.ket !== undefined) d.ket = String(p.ket || '').trim();
      if (Array.isArray(p.items)) {
        d.items = enrichItemsWithStockPrediction(cfg, normalizeItems(p.items), { autoApplyHighConfidence: false });
      }
      d.discount = Math.max(0, Math.round(Number(p.discount ?? d.discount) || 0));
      d.total_amount = Math.max(0, Math.round(Number(p.total_amount ?? d.total_amount) || 0));
      d.payment_status = /utang|tempo/i.test(String(p.payment_status || d.payment_status)) ? 'utang' : 'lunas';
      d.dp_amount = Math.max(0, Math.round(Number(p.dp_amount ?? d.dp_amount) || 0));
      d.payment_method = normalizeMetodeKasir(String(p.payment_method || d.payment_method).trim(), shopName);
      return d;
    } catch (_) {}
  }
  return d;
}

function createPurchaseDraftFromChat(botId, remoteJid, rawPayload = {}, meta = {}, cfg = {}) {
  const effCfg = resolveEffectiveCfg(botId, cfg);
  const items = enrichItemsWithStockPrediction(effCfg, normalizeItems(rawPayload.items), { autoApplyHighConfidence: true });
  const sum = items.reduce((a, x) => a + x.subtotal, 0);
  const discount = Math.max(0, Math.round(Number(rawPayload.discount) || 0));
  const totalAmount = Math.max(0, Math.round(Number(rawPayload.total_amount) || Math.max(0, sum - discount)));
  const isUtang = /utang|tempo|belum/i.test(String(rawPayload.payment_status || ''));
  const paymentStatus = isUtang ? 'utang' : 'lunas';
  const dpAmount = isUtang ? Math.min(totalAmount, Math.max(0, Math.round(Number(rawPayload.dp_amount) || 0))) : 0;
  const txType = normalizeTxCategoryType(rawPayload.tx_type || rawPayload.category, 'PEMBELIAN');
  const queueId = generateNotaQueueId(botId);

  const draft = {
    queueId,
    source: 'chat_text',
    tx_type: txType,
    predicted_type: txType,
    prediction_reason: String(rawPayload.prediction_reason || '').trim(),
    supplier: String(rawPayload.supplier || 'Supplier').trim(),
    ket: String(rawPayload.ket || '').trim(),
    invoice_no: String(rawPayload.invoice_no || '').trim(),
    receipt_date: String(rawPayload.receipt_date || '').trim(),
    items,
    discount,
    total_amount: totalAmount,
    payment_status: paymentStatus,
    dp_amount: dpAmount,
    payment_method: String(rawPayload.payment_method || (isUtang ? 'Tempo' : 'Cash')).trim(),
    category: txType === 'OPERASIONAL' ? 'Operasional' : 'Pembelian',
    senderPhone: String(meta.senderPhone || '').trim(),
    senderName: String(meta.senderName || '').trim()
  };

  setNotaDraft(botId, remoteJid, draft);
  if (meta.senderPhone) {
    const pj = toUserJid(meta.senderPhone);
    if (pj && pj !== remoteJid) setNotaDraft(botId, pj, draft);
  }
  return { draft, previewText: formatNotaPreviewMessage(draft) };
}

async function sendMediaOrTextToJid(sock, jid, d, text) {
  const uploadsDir = stateMod.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
  const diskPath = d.mediaUrl ? path.join(uploadsDir, path.basename(d.mediaUrl)) : '';
  const hasFile = diskPath && fs.existsSync(diskPath);

  if (hasFile && d.mediaType === 'image') {
    await sock.sendMessage(jid, { image: fs.readFileSync(diskPath), caption: text });
  } else if (hasFile) {
    await sock.sendMessage(jid, {
      document: fs.readFileSync(diskPath),
      mimetype: d.mimeType || 'application/pdf',
      fileName: d.fileName || 'nota-transaksi.pdf',
      caption: text
    });
  } else {
    await sock.sendMessage(jid, { text });
  }
}

async function enqueueNotaForAdminVerification({
  sock,
  botId,
  cfg = {},
  notaInfo,
  mediaInfo = {},
  senderJid = '',
  senderPhone = '',
  senderName = '',
  isSenderAdmin = false,
  isSenderExcluded = false
}) {
  const effCfg = resolveEffectiveCfg(botId, cfg);
  const queueId = generateNotaQueueId(botId);
  const txType = normalizeTxCategoryType(notaInfo.tx_type || notaInfo.predicted_type, 'PEMBELIAN');
  const senderRoleLabel = isSenderAdmin
    ? 'Admin'
    : isSenderExcluded
      ? 'Nomor Dikecualikan'
      : 'Non-Admin / Pelanggan';

  const draft = {
    ...notaInfo,
    queueId,
    tx_type: txType,
    predicted_type: txType,
    category: txType === 'OPERASIONAL' ? 'Operasional' : 'Pembelian',
    mediaUrl: mediaInfo.mediaUrl || notaInfo.mediaUrl || '',
    mediaType: mediaInfo.mediaType || notaInfo.mediaType || 'image',
    mimeType: mediaInfo.mimeType || notaInfo.mimeType || 'image/jpeg',
    fileName: mediaInfo.fileName || notaInfo.fileName || '',
    senderJid: String(senderJid || '').trim(),
    senderPhone: normalizePhoneDigits(senderPhone || senderJid),
    senderName: String(senderName || 'Pengirim').trim(),
    senderRoleLabel,
    forwardedFromExternal: !isSenderAdmin
  };

  const pendingBefore = listPendingQueueDrafts(botId);
  const queueCount = pendingBefore.length + 1;

  if (isSenderAdmin) {
    if (senderJid) setNotaDraft(botId, senderJid, draft);
    const pj = toUserJid(senderPhone);
    if (pj && pj !== senderJid) setNotaDraft(botId, pj, draft);
    return {
      ok: true,
      mode: 'admin_direct',
      queueId,
      draft,
      previewText: formatNotaPreviewMessage(draft, { queueCount })
    };
  }

  // Non-admin atau nomor dikecualikan: teruskan ke admin untuk verifikasi
  const adminJids = resolveAdminJidsForBot(botId, effCfg);
  if (adminJids.length === 0) {
    // Fallback simpan ke antrean bot agar tetap bisa diverifikasi admin saat menghubungi bot
    setNotaDraft(botId, `queue:${queueId}`, draft);
    return {
      ok: false,
      mode: 'no_admin_configured',
      queueId,
      draft,
      error: 'Nomor admin belum diatur pada konfigurasi akun bot.'
    };
  }

  for (const admJid of adminJids) {
    setNotaDraft(botId, admJid, draft);
  }

  const previewText = formatNotaPreviewMessage(draft, { queueCount });
  let sentCount = 0;
  if (sock) {
    for (const admJid of adminJids) {
      try {
        await sendMediaOrTextToJid(sock, admJid, draft, previewText);
        sentCount += 1;
      } catch (err) {
        console.error('[NOTA_FORWARD_ADMIN_ERR]', admJid, err.message);
      }
    }
  }

  return {
    ok: sentCount > 0,
    mode: 'forwarded_to_admin',
    queueId,
    draft,
    adminJids,
    sentCount,
    previewText
  };
}

function _resolveNotaForwardGroupJids(botId, cfg = {}, txType = 'PEMBELIAN') {
  const freshCfg =
    typeof dbStore.getBotConfig === 'function'
      ? (dbStore.getBotConfig(botId, false) || {})
      : typeof dbStore.getAccountConfig === 'function'
        ? (dbStore.getAccountConfig(botId) || {})
        : {};

  let rawTargets = freshCfg.group_forward_targets !== undefined && freshCfg.group_forward_targets !== null
    ? freshCfg.group_forward_targets
    : cfg.group_forward_targets;

  if (typeof rawTargets === 'string') {
    const trimmed = rawTargets.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        rawTargets = JSON.parse(trimmed);
      } catch (_) {}
    }
  }

  // Fallback jika konfigurasi tersimpan di file JSON transfer-groups-config / auto-forward-groups
  if (!rawTargets || (Array.isArray(rawTargets) && rawTargets.length === 0)) {
    for (const fname of ['transfer-groups-config.json', 'auto-forward-groups.json']) {
      try {
        const fpath = path.join(__dirname, '..', '..', 'data', fname);
        if (fs.existsSync(fpath)) {
          const parsed = JSON.parse(fs.readFileSync(fpath, 'utf8') || '{}');
          if (Array.isArray(parsed) && parsed.length > 0) {
            rawTargets = parsed;
            break;
          }
          if (parsed && typeof parsed === 'object') {
            const scoped = parsed[botId] || parsed.targets || parsed.groups;
            if (Array.isArray(scoped) && scoped.length > 0) {
              rawTargets = scoped;
              break;
            }
          }
        }
      } catch (_) {}
    }
  }

  const jids = new Set();
  const addJid = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    jids.add(clean.includes('@') ? clean : `${clean}@g.us`);
  };

  if (Array.isArray(rawTargets)) {
    for (const item of rawTargets) {
      if (!item) continue;
      if (typeof item === 'string') {
        addJid(item);
        continue;
      }
      if (typeof item === 'object') {
        if (item.enabled === false || item.active === false) continue;
        const jid = item.jid || item.group_jid || item.groupJid || item.id || item.target;
        if (!jid) continue;
        if (_matchesNotaGroupTrigger(item, txType)) {
          addJid(jid);
        }
      }
    }
  } else if (typeof rawTargets === 'string' && rawTargets.trim()) {
    for (const part of rawTargets.split(/[,;\n\s]+/)) {
      addJid(part);
    }
  }

  return Array.from(jids);
}

async function forwardNotaToGroups(sock, botId, cfg, d, { trxId = '-', paymentSummary = '' } = {}) {
  if (!sock) return;
  const txType = normalizeTxCategoryType(d.tx_type || d.predicted_type, 'PEMBELIAN');
  const targetJids = _resolveNotaForwardGroupJids(botId, cfg, txType);

  if (!targetJids.length) {
    console.warn(`[NOTA_FORWARD_GROUP][${botId}] Tidak ada grup aktif dengan pemicu "${txType}" / "Semua Notifikasi".`);
    return;
  }

  const shopName = String(cfg.store_name || cfg.account_name || botId).trim();
  const itemSummary = (d.items || [])
    .map((it) => `- ${it.name} (${it.qty} ${it.unit}) = ${fmtRp(it.subtotal)}`)
    .join('\n');

  const invNo = String(d.no_invoice || d.no_faktur || d.invoice_no || '').trim();
  const notaDate = String(d.tanggal || d.receipt_date || '').trim();
  const caption = [
    `🧾 *NOTA ${txType} TERVERIFIKASI (${shopName})*`,
    `• *ID Transaksi:* *${trxId}*`,
    invNo ? `• *No. Invoice:* *${invNo}*` : '',
    notaDate ? `• *Tanggal Nota:* ${notaDate}` : '',
    `• *Jenis:* ${txType}`,
    `• *Supplier / Toko:* ${d.supplier || '-'}`,
    d.ket ? `• *Keterangan:* ${d.ket}` : '',
    `• *Nominal:* *${fmtRp(d.total_amount)}*`,
    `• *Status Pembayaran:* *${paymentSummary}*`,
    d.forwardedFromExternal && d.senderName
      ? `• *Pengirim Nota:* ${d.senderName} (${d.senderPhone || '-'})`
      : '',
    itemSummary ? `• *Rincian Item:*\n${itemSummary}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  for (const jid of targetJids) {
    try {
      await sendMediaOrTextToJid(sock, jid, d, caption);
      console.log(`[NOTA_FORWARD_GROUP][${botId}] Nota ${txType} (${trxId}) diteruskan ke ${jid}`);
    } catch (err) {
      console.error('[NOTA_FORWARD_GROUP_ERR]', jid, err.message);
    }
  }
}

async function commitNotaToSupabase(sock, botId, cfg, d) {
  const effCfg = resolveEffectiveCfg(botId, cfg);
  const supabase = getSupabaseClientForNota(effCfg);
  const shopName = String(effCfg?.store_name || effCfg?.account_name || botId || 'MUFLIH PRINT').trim();
  const supplier = String(d.supplier || 'Supplier').trim();
  const isUtang = d.payment_status === 'utang';
  const totalAmount = Number(d.total_amount || 0);
  const dpAmount = isUtang ? Math.min(totalAmount, Math.max(0, Number(d.dp_amount || 0))) : totalAmount;
  const sisa = Math.max(0, totalAmount - dpAmount);
  const txType = normalizeTxCategoryType(d.tx_type || d.predicted_type, 'PEMBELIAN');

  const items = (d.items || []).map((it) => ({
    nama: String(it.name || '').trim(),
    keterangan: String(it.name || '').trim(),
    qty: Number(it.qty || 1),
    harga: Number(it.unit_price || 0),
    nominal: Number(it.subtotal || (Number(it.qty || 1) * Number(it.unit_price || 0))),
    kategori: String(it.kategori || it.stock_match?.kategori || (txType === 'OPERASIONAL' ? 'Operasional' : '-')).trim() || '-'
  }));

  const normalizedPayMethod = dpAmount > 0
    ? normalizeMetodeKasir(d.payment_method || 'Cash', shopName)
    : '';

  const invNo = String(d.no_invoice || d.no_faktur || d.invoice_no || '').trim();
  const notaDate = String(d.tanggal || d.receipt_date || '').trim();
  const baseKet = d.ket || (txType === 'OPERASIONAL' ? `Operasional - ${supplier}` : `Pembelian dari ${supplier}`);
  const finalKet = invNo && !baseKet.includes(invNo) ? `${baseKet} [${invNo}]` : baseKet;
  const txData = {
    type: txType,
    supplier,
    no_invoice: invNo,
    no_faktur: invNo,
    invoice_no: invNo,
    tanggal: notaDate || undefined,
    ket: finalKet,
    items,
    total: totalAmount,
    nominal: totalAmount,
    dp: dpAmount,
    isUtang: isUtang && dpAmount === 0,
    isBayarNanti: isUtang && dpAmount === 0,
    metode: normalizedPayMethod
  };

  const { result, payload } = await submitTransactionToSupabase(supabase, txData, shopName);
  const trxId = String(
    result?.id ||
    result?.trx_id ||
    result?.id_transaksi ||
    result?.data?.id ||
    `${txType === 'OPERASIONAL' ? 'OP' : 'PB'}-${Date.now()}`
  ).trim();

  const metodeLabel = payload.metode || normalizedPayMethod || (isUtang ? 'Tempo / Utang' : normalizeMetodeKasir('Cash', shopName));
  const paymentSummary = formatPaymentStatusSummary(d, metodeLabel);

  if (autoSaveContactSvc && d.senderPhone) {
    try {
      const cleanSender = typeof autoSaveContactSvc.normalizePhoneDigits === 'function'
        ? autoSaveContactSvc.normalizePhoneDigits(d.senderPhone)
        : String(d.senderPhone || '').replace(/\D/g, '');
      if (cleanSender) {
        const knownSup = typeof autoSaveContactSvc.isKnownSupplier === 'function'
          ? autoSaveContactSvc.isKnownSupplier(botId, cleanSender)
          : null;
        if (knownSup && typeof autoSaveContactSvc.upsertSupplierContact === 'function') {
          await autoSaveContactSvc.upsertSupplierContact(botId, {
            phone: cleanSender,
            last_nota_at: new Date().toISOString(),
            syncGoogle: false
          });
        } else if (typeof autoSaveContactSvc.hasPendingSupplierConfirm === 'function') {
          const pendingSup = autoSaveContactSvc.hasPendingSupplierConfirm(botId, cleanSender);
          if (pendingSup && supplier && !/^(supplier|supplier umum|toko \/ merchant|-)$/i.test(supplier)) {
            await autoSaveContactSvc.createSupplierConfirmRequest(botId, {
              phone: cleanSender,
              notaSupplierName: supplier,
              notaQueueId: d.queueId || ''
            });
          }
        }
      }
    } catch (_) {}
  }

  // Sinkronkan mirror lokal secara non-blocking
  if (typeof supabaseService.syncSupabaseTableToLocal === 'function') {
    Promise.allSettled([
      supabaseService.syncSupabaseTableToLocal(effCfg, 'transaksi'),
      supabaseService.syncSupabaseTableToLocal(effCfg, 'utang')
    ]).catch(() => {});
  }

  await forwardNotaToGroups(sock, botId, effCfg, d, { trxId, paymentSummary });

  if (isUtang && sisa > 0) {
    return [
      `✅ *Transaksi ${txType} Tersimpan ke Tabel Transaksi!*`,
      `• ID Transaksi: *${trxId}*`,
      `• Jenis: *${txType}*`,
      `• Toko: *${shopName}*`,
      `• Supplier / Tujuan: *${supplier}*`,
      `• Nominal Total: *${fmtRp(totalAmount)}*`,
      `• Status Pembayaran: *${paymentSummary}*`,
      `• Sisa Utang: *${fmtRp(sisa)}*`,
      `📤 Laporan & bukti nota telah diteruskan ke grup.`
    ].join('\n');
  }

  return [
    `✅ *Transaksi ${txType} Tersimpan ke Tabel Transaksi!*`,
    `• ID Transaksi: *${trxId}*`,
    `• Jenis: *${txType}*`,
    `• Toko: *${shopName}*`,
    `• Supplier / Tujuan: *${supplier}*`,
    `• Nominal: *${fmtRp(totalAmount)}*`,
    `• Status Pembayaran: *${paymentSummary}*`,
    `📤 Laporan & bukti nota telah diteruskan ke grup.`
  ].join('\n');
}

function promoteNextQueuedNotaToAdmins(botId, cfg = {}) {
  const remaining = listPendingQueueDrafts(botId);
  if (!remaining.length) return null;
  const nextDraft = remaining[0];
  const adminJids = resolveAdminJidsForBot(botId, cfg);
  for (const admJid of adminJids) {
    setNotaDraft(botId, admJid, nextDraft);
  }
  return { nextDraft, remainingCount: remaining.length };
}

async function handleAdminNotaReply({ sock, botId, remoteJid, senderPhone = '', text, cfg = {} }) {
  const clean = String(text || '').trim();
  if (!clean || /^[!/]/.test(clean)) return { handled: false };

  const cleanPhone = normalizePhoneDigits(senderPhone);
  const phoneJid = cleanPhone ? `${cleanPhone}@s.whatsapp.net` : '';

  // Cek apakah admin menyebut ID Antrean spesifik (mis. "YA NT-1234", "BATAL NT-1234", "PILIH NT-1234")
  const qidMatch = clean.match(/\b(NT-\d{3,6})\b/i);
  const explicitQueueId = qidMatch ? qidMatch[1].toUpperCase() : '';
  const textWithoutQid = explicitQueueId
    ? clean.replace(new RegExp(`\\b${explicitQueueId}\\b`, 'i'), '').replace(/\s+/g, ' ').trim()
    : clean;

  let activeJid = remoteJid;
  let draft = explicitQueueId
    ? getNotaDraft(botId, `queue:${explicitQueueId}`)
    : getNotaDraft(botId, remoteJid);

  if (!draft && !explicitQueueId && phoneJid && phoneJid !== remoteJid) {
    draft = getNotaDraft(botId, phoneJid);
    if (draft) activeJid = phoneJid;
  }

  if (!draft && !explicitQueueId) {
    const queued = listPendingQueueDrafts(botId);
    if (queued.length > 0) {
      draft = queued[0];
    }
  }

  if (!draft) return { handled: false };

  const clearAllForDraft = () => {
    const qid = draft.queueId || explicitQueueId || '';
    clearNotaDraft(botId, activeJid, qid);
    if (remoteJid && remoteJid !== activeJid) clearNotaDraft(botId, remoteJid, qid);
    if (phoneJid && phoneJid !== activeJid) clearNotaDraft(botId, phoneJid, qid);
    for (const admJid of resolveAdminJidsForBot(botId, cfg)) {
      const cur = getNotaDraft(botId, admJid);
      if (!cur || (qid && cur.queueId === qid)) {
        clearNotaDraft(botId, admJid, qid);
      }
    }
  };

  if (/^pilih$/i.test(textWithoutQid) && explicitQueueId) {
    setNotaDraft(botId, remoteJid, draft);
    if (phoneJid) setNotaDraft(botId, phoneJid, draft);
    return {
      handled: true,
      replyText: formatNotaPreviewMessage(draft, { queueCount: listPendingQueueDrafts(botId).length }),
      source: 'nota_selected'
    };
  }

  if (/^(?:batal|cancel|tolak|hapus\s*nota|tidak\s*jadi|0)$/i.test(textWithoutQid)) {
    const cancelledId = draft.queueId || '-';
    clearAllForDraft();
    const nextInfo = promoteNextQueuedNotaToAdmins(botId, cfg);
    const nextSuffix = nextInfo
      ? `\n\n📌 *Antrean Berikutnya (#${nextInfo.nextDraft.queueId} — ${nextInfo.remainingCount} tersisa):*\n\n${formatNotaPreviewMessage(nextInfo.nextDraft, { queueCount: nextInfo.remainingCount })}`
      : '';
    return {
      handled: true,
      replyText: `❌ Draft nota (${cancelledId}) dibatalkan dan tidak disimpan ke database.${nextSuffix}`,
      source: 'nota_cancelled'
    };
  }

  if (/^(?:ya+|iya+|ok|oke|simpan|konfirmasi|setuju|lanjut|acc|gas)[.!?]*$/i.test(textWithoutQid)) {
    try {
      const msgOk = await commitNotaToSupabase(sock, botId, cfg, draft);
      clearAllForDraft();
      const nextInfo = promoteNextQueuedNotaToAdmins(botId, cfg);
      const nextSuffix = nextInfo
        ? `\n\n📌 *Antrean Nota Berikutnya (#${nextInfo.nextDraft.queueId} — ${nextInfo.remainingCount} tersisa):*\n\n${formatNotaPreviewMessage(nextInfo.nextDraft, { queueCount: nextInfo.remainingCount })}`
        : '';
      return {
        handled: true,
        replyText: msgOk + nextSuffix,
        source: 'nota_committed'
      };
    } catch (err) {
      return {
        handled: true,
        replyText: `⚠️ Gagal menyimpan ke Supabase: ${err.message}\nKetik *YA* untuk coba ulang atau *BATAL*.`,
        source: 'nota_commit_error'
      };
    }
  }

  const updated = await applyNotaCorrection(cfg, draft, textWithoutQid);
  setNotaDraft(botId, activeJid, updated);
  if (remoteJid && remoteJid !== activeJid) setNotaDraft(botId, remoteJid, updated);
  if (phoneJid && phoneJid !== activeJid) setNotaDraft(botId, phoneJid, updated);

  return {
    handled: true,
    replyText: `✏️ *Rincian Nota Diperbarui:*\n\n${formatNotaPreviewMessage(updated, { queueCount: listPendingQueueDrafts(botId).length })}`,
    source: 'nota_revised'
  };
}

module.exports = {
  getNotaDraft,
  setNotaDraft,
  clearNotaDraft,
  listPendingQueueDrafts,
  resolveAdminJidsForBot,
  extractPurchaseNotaInfo,
  extractNotaInfo: extractPurchaseNotaInfo,
  formatNotaPreviewMessage,
  createPurchaseDraftFromChat,
  enqueueNotaForAdminVerification,
  applyNotaCorrection,
  commitNotaToSupabase,
  handleAdminNotaReply
};

// === NOTA_VISION_AND_ADMIN_FORWARD_PATCH_V2 ===
(function applyNotaVisionAndForwardPatch() {
  const _fs = require('fs');
  const _path = require('path');
  const _crypto = require('crypto');
  const _dbStore = require('../../database');
  const _aiSvc = require('./aiService');
  const _helpers = require('../utils/helpers');
  const _stateMod = require('../state');

  const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const _ocrInFlightOrCache = new Map();

  // Bersihkan antrean uji coba lama yang masih berstatus pending agar tidak menumpuk
  (function cleanupPendingTestQueue() {
    try {
      const _db = _dbStore.db || (typeof _dbStore.getDb === 'function' ? _dbStore.getDb() : null);
      if (!_db) return;
      const tables = _db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      for (const tbl of tables) {
        if (!/nota.*queue|queue.*nota|nota_pending|nota_draft/i.test(tbl)) continue;
        const cols = _db.prepare(`PRAGMA table_info("${tbl}")`).all().map((c) => c.name);
        const statusCol = cols.find((c) => /^status$/i.test(c));
        if (statusCol) {
          const info = _db.prepare(`DELETE FROM "${tbl}" WHERE LOWER(COALESCE("${statusCol}", 'pending')) IN ('pending', 'waiting', 'menunggu')`).run();
          if (info && info.changes > 0) {
            console.log(`[NOTA_QUEUE] Membersihkan ${info.changes} antrean lama yang belum dikonfirmasi di ${tbl}.`);
          }
        }
      }
    } catch (_) {}
  })();

  function _getWitaTodayIso() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar' }).format(new Date());
    } catch (_) {
      return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }
  }

  function _normalizeDateIso(rawDate) {
    const s = String(rawDate || '').trim();
    if (!s) return _getWitaTodayIso();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    return _getWitaTodayIso();
  }

  const _dailyInvoiceSeq = new Map();

  function _generateSequentialInvoiceNo(dateIso) {
    const cleanIso = _normalizeDateIso(dateIso);
    const ymd = cleanIso.replace(/[^0-9]/g, '').slice(0, 8) || _getWitaTodayIso().replace(/[^0-9]/g, '');
    const prefix = `INV-${ymd}-`;
    let maxSeq = _dailyInvoiceSeq.get(ymd) || 0;

    try {
      const _db = _dbStore.db || (typeof _dbStore.getDb === 'function' ? _dbStore.getDb() : null);
      if (_db) {
        const tables = _db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
        for (const tbl of tables) {
          if (!/(?:nota|transaksi|pembelian|pengeluaran|keuangan)/i.test(tbl)) continue;
          const cols = _db.prepare(`PRAGMA table_info("${tbl}")`).all().map((c) => c.name);
          const invCols = cols.filter((c) => /(?:invoice|faktur|no_nota|nomor_nota|keterangan|notes|draft|payload|data)/i.test(c));
          if (!invCols.length) continue;

          const rows = _db.prepare(`SELECT ${invCols.map((c) => `"${c}"`).join(', ')} FROM "${tbl}" ORDER BY rowid DESC LIMIT 300`).all() || [];
          const re = new RegExp(`INV-${ymd}-(\\d+)`, 'gi');
          for (const r of rows) {
            for (const c of invCols) {
              const txt = String(r[c] || '');
              let m;
              while ((m = re.exec(txt)) !== null) {
                const num = parseInt(m[1], 10);
                if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
              }
            }
          }
        }
      }
    } catch (_) {}

    const nextSeq = maxSeq + 1;
    _dailyInvoiceSeq.set(ymd, nextSeq);
    return `${prefix}${String(nextSeq).padStart(3, '0')}`;
  }

  function _resolveUploadDiskPath(mediaInfo = {}) {
    const candidates = [
      mediaInfo.filePath,
      mediaInfo.path,
      mediaInfo.mediaUrl ? _path.join(_stateMod.UPLOADS_DIR || _path.join(__dirname, '..', '..', 'uploads'), _path.basename(mediaInfo.mediaUrl)) : '',
      mediaInfo.mediaUrl ? _path.join(__dirname, '..', '..', mediaInfo.mediaUrl.replace(/^[\\/]+/, '')) : ''
    ].filter(Boolean);
    for (const p of candidates) {
      try {
        if (_fs.existsSync(p)) return p;
      } catch (_) {}
    }
    return '';
  }

  function _loadMediaBase64(mediaInfo = {}) {
    if (mediaInfo.base64) {
      return { base64: mediaInfo.base64, mimeType: mediaInfo.mimeType || 'image/jpeg' };
    }
    if (Buffer.isBuffer(mediaInfo.buffer) && mediaInfo.buffer.length) {
      return { base64: mediaInfo.buffer.toString('base64'), mimeType: mediaInfo.mimeType || 'image/jpeg' };
    }
    const diskPath = _resolveUploadDiskPath(mediaInfo);
    if (diskPath) {
      const buf = _fs.readFileSync(diskPath);
      const ext = _path.extname(diskPath).toLowerCase();
      const mime = mediaInfo.mimeType || (ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : 'image/jpeg');
      return { base64: buf.toString('base64'), mimeType: mime };
    }
    return null;
  }

  function _parseIndoNumber(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
    const s = String(val ?? '').trim();
    if (!s) return 0;
    const cleaned = s.replace(/rp\.?/gi, '').replace(/\s+/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
      return Math.round(Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0);
    }
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
      return Math.round(Number(cleaned.replace(/,/g, '')) || 0);
    }
    const digitsOnly = cleaned.replace(/[^0-9]/g, '');
    return digitsOnly ? Math.round(Number(digitsOnly) || 0) : 0;
  }

  function _normalizeCodeSpacing(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/\./g, ' ')
      .replace(/([a-z])(\d)/g, '$1 $2')
      .replace(/(\d)([a-z])/g, '$1 $2')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _readLocalStockRows() {
    const _db = _dbStore.db || (typeof _dbStore.getDb === 'function' ? _dbStore.getDb() : null);
    if (!_db) return [];
    let tables = [];
    try {
      tables = _db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    } catch (_) {
      return [];
    }

    const stockTables = tables.filter((t) => /(?:stok|stock|barang|inventory|inventaris|produk|products)/i.test(t));
    stockTables.sort((a, b) => {
      const score = (n) => (/stok|stock|invent/i.test(n) ? 0 : /barang/i.test(n) ? 1 : 2);
      return score(a) - score(b);
    });

    const out = [];
    for (const tbl of stockTables) {
      try {
        const rows = _db.prepare(`SELECT * FROM "${tbl}" LIMIT 2500`).all() || [];
        for (const r of rows) {
          const nameVal = String(
            r.nama_barang || r.nama_stok || r.nama_item || r.item_name || r.nama || r.name || r.produk || ''
          ).trim();
          if (!nameVal) continue;
          const unitVal = String(r.satuan || r.unit || r.uom || '').trim();
          const codeVal = String(r.kode_barang || r.kode || r.sku || r.code || '').trim();
          const catVal = String(r.kategori || r.category || r.jenis || '').trim();
          const buyPrice = _parseIndoNumber(r.harga_beli || r.harga_modal || r.harga_satuan || r.harga || r.price || 0);
          out.push({
            table: tbl,
            id: r.id ?? r.kode_barang ?? r.sku ?? null,
            code: codeVal,
            category: catVal,
            name: nameVal,
            unit: unitVal,
            buyPrice,
            norm: _normalizeCodeSpacing(`${codeVal} ${nameVal}`),
            compact: `${codeVal}${nameVal}`.toLowerCase().replace(/[^a-z0-9]/g, '')
          });
        }
        if (out.length > 0 && /stok|stock|invent/i.test(tbl)) break;
      } catch (_) {}
    }
    return out;
  }

  async function _ensureStockRows(cfg = {}) {
    let rows = _readLocalStockRows();
    if (rows.length === 0) {
      try {
        const sbSvc = require('./supabaseService');
        if (typeof sbSvc.syncSupabaseTableToLocal === 'function') {
          await sbSvc.syncSupabaseTableToLocal(cfg, 'stok').catch(() => {});
        }
        rows = _readLocalStockRows();
        if (rows.length === 0 && typeof sbSvc.syncAllSupabaseTablesToLocal === 'function') {
          await sbSvc.syncAllSupabaseTablesToLocal(cfg).catch(() => {});
          rows = _readLocalStockRows();
        }
      } catch (_) {}
    }
    return rows;
  }

  function _findBestStockMatch(rawName, itemCategory = '', stockRows = []) {
    const cleanRaw = String(rawName || '').trim();
    const cleanCat = String(itemCategory || '').trim();
    if (!cleanRaw || !stockRows.length) return { exact: null, similarExamples: [] };

    const combinedQuery = cleanCat && !cleanRaw.toLowerCase().includes(cleanCat.toLowerCase())
      ? `${cleanCat} ${cleanRaw}`
      : cleanRaw;

    const rawLower = cleanRaw.toLowerCase();
    const rawNorm = _normalizeCodeSpacing(cleanRaw);
    const combNorm = _normalizeCodeSpacing(combinedQuery);
    const rawCompact = rawLower.replace(/[^a-z0-9]/g, '');
    const rawTokens = rawNorm.split(' ').filter((t) => t.length >= 2);
    const combTokens = combNorm.split(' ').filter((t) => t.length >= 2);
    const codeTokens = rawTokens.filter((t) => /\d/.test(t));
    const alphaTokens = rawTokens.filter((t) => /^[a-z]{2,}$/.test(t));

    let best = null;
    let bestScore = 0;
    const scoredSimilar = [];

    for (const st of stockRows) {
      const stLower = st.name.toLowerCase();
      if (stLower === rawLower || stLower === combinedQuery.toLowerCase() || st.compact === rawCompact) {
        return { exact: st, similarExamples: [st.name] };
      }

      const stTokens = st.norm.split(' ').filter((t) => t.length >= 2);
      const stCatNorm = _normalizeCodeSpacing(st.category);

      if (rawTokens.length >= 2 && codeTokens.length >= 1 && alphaTokens.length >= 1) {
        const allRawTokensInStock = rawTokens.every((t) => stTokens.includes(t));
        if (allRawTokensInStock) {
          const bonus = (cleanCat && (st.norm.includes(_normalizeCodeSpacing(cleanCat)) || stCatNorm.includes(_normalizeCodeSpacing(cleanCat)))) ? 2 : 1;
          const candScore = 10 + bonus;
          if (candScore > bestScore) {
            bestScore = candScore;
            best = st;
          }
        }
      }

      let hits = 0;
      for (const tok of combTokens) {
        if (stTokens.includes(tok) || st.norm.includes(tok) || stCatNorm.includes(tok)) hits++;
      }

      let codeHit = false;
      for (const ct of codeTokens) {
        if (stTokens.includes(ct)) {
          codeHit = true;
          hits += 1.5;
        }
      }

      const denom = Math.max(combTokens.length, 1);
      const ratio = hits / denom;

      if (hits >= 1) {
        scoredSimilar.push({ name: st.name, unit: st.unit, score: ratio });
      }

      const validExactCandidate = codeTokens.length > 0 ? (codeHit && ratio >= 0.75) : (ratio >= 0.8);
      if (validExactCandidate && ratio > bestScore) {
        bestScore = ratio;
        best = st;
      }
    }

    scoredSimilar.sort((a, b) => b.score - a.score);
    const similarExamples = Array.from(new Set(scoredSimilar.slice(0, 6).map((x) => x.name)));

    return { exact: best, similarExamples };
  }

  function _formatLikeSimilarStock(rawName, itemCategory = '', similarExamples = []) {
    let normalized = String(rawName || '')
      .replace(/\./g, ' ')
      .replace(/([A-Za-z]{1,5})(\d{1,5})/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) return 'Item Nota';

    const cleanCat = String(itemCategory || '').trim();
    if (cleanCat && !normalized.toLowerCase().includes(cleanCat.toLowerCase())) {
      normalized = `${cleanCat} ${normalized}`;
    }

    if (!similarExamples.length) return normalized;

    const sample = similarExamples[0];
    if (/^blangko\s+undangan\b/i.test(sample) && /^blangko\b/i.test(normalized) && !/^blangko\s+undangan\b/i.test(normalized)) {
      normalized = normalized.replace(/^blangko\b/i, 'Blangko Undangan');
    }

    const isSampleAllCaps = sample === sample.toUpperCase() && /[A-Z]/.test(sample);
    if (isSampleAllCaps) {
      return normalized.toUpperCase();
    }
    return normalized
      .split(' ')
      .map((w) => ((/^[A-Z0-9]{1,4}$/i.test(w) && /\d/.test(w)) || w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(' ');
  }

  function _buildItemWithAllAliases({ resolvedName, rawItemName, exactStock, qty, resolvedUnit, price, subtotal }) {
    return {
      nama_barang: resolvedName,
      raw_nama_barang: rawItemName,
      matched_stock_id: exactStock ? exactStock.id : null,
      matched_stock_name: exactStock ? exactStock.name : '',
      is_new_stock: !exactStock,
      qty,
      jumlah: qty,
      quantity: qty,
      satuan: resolvedUnit,
      unit: resolvedUnit,
      uom: resolvedUnit,
      harga_satuan: price,
      unit_price: price,
      unitPrice: price,
      harga: price,
      price,
      harga_beli: price,
      hargaBeli: price,
      subtotal,
      total: subtotal,
      total_harga: subtotal,
      totalHarga: subtotal,
      amount: subtotal,
      name: resolvedName,
      item_name: resolvedName,
      itemName: resolvedName,
      stockId: exactStock ? exactStock.id : null,
      stockName: exactStock ? exactStock.name : '',
      isNewStock: !exactStock
    };
  }

  function _syncStoredQueueRow(queueId, notaInfo) {
    if (!queueId || !notaInfo) return;
    try {
      const _db = _dbStore.db || (typeof _dbStore.getDb === 'function' ? _dbStore.getDb() : null);
      if (!_db) return;
      const tables = _db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      for (const tbl of tables) {
        if (!/nota/i.test(tbl)) continue;
        const cols = _db.prepare(`PRAGMA table_info("${tbl}")`).all().map((c) => c.name);
        const idCol = cols.find((c) => /^(id|queue_id|nota_id|kode)$/i.test(c));
        if (!idCol) continue;
        const row = _db.prepare(`SELECT * FROM "${tbl}" WHERE "${idCol}" = ?`).get(queueId);
        if (!row) continue;

        const updates = [];
        const vals = [];
        const totalVal = Math.round(Number(notaInfo.total_nominal ?? notaInfo.total ?? 0) || 0);
        const invVal = String(notaInfo.no_invoice || notaInfo.no_faktur || '').trim();

        for (const col of cols) {
          if (/^(no_invoice|no_faktur|invoice_number|nomor_faktur)$/i.test(col) && invVal) {
            updates.push(`"${col}" = ?`);
            vals.push(invVal);
          } else if (/^(total|total_nominal|total_amount|grand_total|nominal)$/i.test(col) && totalVal > 0) {
            updates.push(`"${col}" = ?`);
            vals.push(totalVal);
          } else if (/^(items|items_json|rincian|detail_items)$/i.test(col)) {
            updates.push(`"${col}" = ?`);
            vals.push(JSON.stringify(notaInfo.items || []));
          } else if (/^(draft|payload|nota_json|data|data_json)$/i.test(col)) {
            let prevObj = {};
            try { prevObj = JSON.parse(row[col] || '{}'); } catch (_) {}
            updates.push(`"${col}" = ?`);
            vals.push(JSON.stringify({
              ...prevObj,
              ...notaInfo,
              no_invoice: invVal,
              no_faktur: invVal,
              invoiceNumber: invVal,
              total_nominal: totalVal,
              total: totalVal
            }));
          }
        }
        if (updates.length > 0) {
          vals.push(queueId);
          _db.prepare(`UPDATE "${tbl}" SET ${updates.join(', ')} WHERE "${idCol}" = ?`).run(...vals);
        }
      }
    } catch (e) {
      console.warn('[NOTA_QUEUE_SYNC] Peringatan sinkronisasi baris antrean:', e.message);
    }
  }

  const _origExtract = typeof extractPurchaseNotaInfo === 'function' ? extractPurchaseNotaInfo : null;
  const _origEnqueue = typeof enqueueNotaForAdminVerification === 'function' ? enqueueNotaForAdminVerification : null;
  const _origReply = typeof handleAdminNotaReply === 'function' ? handleAdminNotaReply : null;

  async function _runNotaOcrPipeline(cfg, loaded, mediaInfo, caption) {
    console.log('[NOTA_OCR] Memeriksa dokumen/gambar nota (' + (mediaInfo?.fileName || mediaInfo?.mimeType || 'media') + ')...');

    const stockRows = await _ensureStockRows(cfg);
    const stockSampleNames = stockRows.slice(0, 140).map((s) => (s.unit ? `${s.name} [${s.unit}]` : s.name));

    const genericKey = String(cfg.ai_api_key || cfg.api_key || '').trim();
    const geminiKey = String(cfg.gemini_api_key || (genericKey.startsWith('AIza') ? genericKey : '') || process.env.GEMINI_API_KEY || '').trim();
    const openrouterKey = String(cfg.openrouter_api_key || (genericKey.startsWith('sk-or-') ? genericKey : '') || process.env.OPENROUTER_API_KEY || '').trim();
    const groqKey = String(cfg.groq_api_key || (genericKey.startsWith('gsk_') ? genericKey : '') || process.env.GROQ_API_KEY || '').trim();

    const sysPrompt = 'Ekstraktor faktur pembelian, struk POS kasir pembelian bahan percetakan, kuitansi, dan nota pengeluaran operasional Indonesia. Output WAJIB JSON murni tanpa markdown.';
    const userPrompt = [
      'Periksa gambar/PDF ini secara teliti. Apakah ini NOTA / FAKTUR / STRUK KASIR / INVOICE / KUITANSI pembelian barang atau pengeluaran operasional?',
      'Catatan: Jika ini bukti transfer bank/QRIS atau foto biasa bukan nota/struk transaksi, isi is_nota: false.',
      'Balas HANYA JSON valid dengan key:',
      '- is_nota (boolean)',
      '- kategori ("PEMBELIAN" jika pembelian bahan/barang/blangko/kertas/tinta/stok toko, atau "OPERASIONAL" jika listrik/air/internet/bbm/bensin/ongkir/kurir/makan/konsumsi/service/atk kantor)',
      '- supplier (nama toko/supplier/vendor penerbit nota; jika tidak tertulis di gambar tapi disebutkan di caption pengirim gunakan dari caption, jika tidak ada isi "Supplier Umum")',
      '- no_faktur (nomor invoice / nomor faktur / nomor nota / nomor kuitansi yang tertulis pada nota, misal "INV09112612"; kosongkan string "" jika tidak ada sama sekali)',
      '- tanggal (YYYY-MM-DD jika terbaca, kosongkan "" jika tidak tertulis)',
      '- jatuh_tempo (YYYY-MM-DD jika tertulis tempo/kredit, kosongkan jika tunai)',
      '- metode_bayar ("TUNAI" jika lunas/cash/transfer/bayar saat beli, atau "UTANG" jika tertulis belum lunas/kredit)',
      '- total_nominal (angka bulat total akhir nota, contoh jika tertulis 789.600 maka isi 789600)',
      '- keterangan (ringkasan singkat isi nota)',
      '- items (array objek untuk SETIAP baris barang pada tabel nota dengan key: nama_barang, kategori_barang, qty, satuan, harga_satuan, subtotal. Jika tidak tertulis harga satuan, hitung subtotal dibagi qty)',
      stockSampleNames.length
        ? 'Referensi Daftar Stok Toko (jika item di nota cocok dengan salah satu nama stok di bawah, gunakan nama persis dari daftar stok ini; jika belum ada, ikuti format/gaya penamaan barang serupa di daftar stok): ' + stockSampleNames.join(', ')
        : '',
      'Caption pengirim: ' + String(caption || '-')
    ].filter(Boolean).join('\n');

    const normalizeParsedNota = (rawRes) => {
      if (rawRes && rawRes.ok === false) throw new Error(rawRes.error || 'AI error');
      const rawOut = typeof rawRes === 'string' ? rawRes : (rawRes?.text || rawRes?.reply || '');
      const clean = String(rawOut).replace(/```json|```/gi, '').trim();
      const s = clean.indexOf('{');
      const e = clean.lastIndexOf('}');
      if (s < 0 || e <= s) throw new Error('JSON nota tidak ditemukan: ' + clean.slice(0, 100));
      const p = JSON.parse(clean.slice(s, e + 1));

      const parsedTotal = _parseIndoNumber(p.total_nominal ?? p.total ?? p.total_amount ?? p.subtotal ?? p.bayar ?? p.nominal ?? 0);
      const rawItems = Array.isArray(p.items) ? p.items : [];

      const draftItems = rawItems.map((it) => {
        const rawItemName = String(it.nama_barang || it.name || it.item_name || '').trim() || 'Item Nota';
        const itemCategory = String(it.kategori_barang || it.kategori || it.category || '').trim();
        const qty = Number(it.qty || it.jumlah || 1) || 1;
        let price = _parseIndoNumber(it.harga_satuan ?? it.unit_price ?? it.harga ?? it.price ?? 0);
        let subtotal = _parseIndoNumber(it.subtotal ?? it.total_harga ?? it.total ?? it.amount ?? 0);

        if (price === 0 && subtotal > 0 && qty > 0) {
          price = Math.round(subtotal / qty);
        }
        if (subtotal === 0 && price > 0 && qty > 0) {
          subtotal = price * qty;
        }

        const matchRes = _findBestStockMatch(rawItemName, itemCategory, stockRows);
        const exactStock = matchRes.exact;
        const resolvedName = exactStock
          ? exactStock.name
          : _formatLikeSimilarStock(rawItemName, itemCategory, matchRes.similarExamples);
        const rawUnit = String(it.satuan || it.unit || '').trim();
        const resolvedUnit = rawUnit || (exactStock && exactStock.unit) || 'pcs';

        return { resolvedName, rawItemName, exactStock, qty, resolvedUnit, price, subtotal };
      });

      const knownSubSum = draftItems.reduce((acc, x) => acc + (Number(x.subtotal) || 0), 0);
      const zeroSubItems = draftItems.filter((x) => x.subtotal === 0 && x.qty > 0);
      if (parsedTotal > knownSubSum && zeroSubItems.length === 1) {
        const rem = parsedTotal - knownSubSum;
        zeroSubItems[0].subtotal = rem;
        zeroSubItems[0].price = Math.round(rem / zeroSubItems[0].qty);
      }

      for (const d of draftItems) {
        if (d.price === 0 && d.subtotal > 0 && d.qty > 0) {
          d.price = Math.round(d.subtotal / d.qty);
        }
        if (d.price === 0 && d.exactStock && d.exactStock.buyPrice > 0) {
          d.price = d.exactStock.buyPrice;
          if (d.subtotal === 0) d.subtotal = d.price * d.qty;
        }
      }

      const mappedItems = draftItems.map((d) => _buildItemWithAllAliases(d));
      const sumItems = mappedItems.reduce((acc, x) => acc + (Number(x.subtotal) || 0), 0);
      const totalNominal = parsedTotal > 0 ? Math.max(parsedTotal, sumItems) : sumItems;
      const cat = String(p.kategori || 'PEMBELIAN').toUpperCase().includes('OPERASIONAL') ? 'OPERASIONAL' : 'PEMBELIAN';
      const isCredit = String(p.metode_bayar || '').toUpperCase() === 'UTANG';

      const notaDateIso = _normalizeDateIso(p.tanggal);
      const detectedInv = String(p.no_faktur || p.no_invoice || p.invoice || '').trim();
      const isAutoInvoice = !detectedInv || /^[-–—]+$/.test(detectedInv);
      const finalInvoiceNo = isAutoInvoice ? _generateSequentialInvoiceNo(notaDateIso) : detectedInv;

      return {
        is_nota: Boolean(p.is_nota),
        is_purchase_nota: Boolean(p.is_nota),
        jenis: cat,
        kategori: cat,
        category: cat,
        type: cat,
        supplier: String(p.supplier || 'Supplier Umum').trim(),
        no_invoice: finalInvoiceNo,
        no_faktur: finalInvoiceNo,
        invoiceNumber: finalInvoiceNo,
        invoice_number: finalInvoiceNo,
        is_auto_invoice: isAutoInvoice,
        tanggal: notaDateIso,
        date: notaDateIso,
        jatuh_tempo: String(p.jatuh_tempo || '').trim(),
        dueDate: String(p.jatuh_tempo || '').trim(),
        tx_type: cat,
        predicted_type: cat,
        invoice_no: finalInvoiceNo,
        receipt_date: notaDateIso,
        payment_status: isCredit ? 'utang' : 'lunas',
        payment_method: isCredit ? 'Tempo' : 'Cash',
        dp_amount: 0,
        ket: String(p.keterangan || '').trim(),
        metode_bayar: isCredit ? 'UTANG' : 'TUNAI',
        isCredit,
        total_nominal: totalNominal,
        total_amount: totalNominal,
        totalAmount: totalNominal,
        grand_total: totalNominal,
        grandTotal: totalNominal,
        subtotal: totalNominal,
        nominal: totalNominal,
        total: totalNominal,
        amount: totalNominal,
        keterangan: String(p.keterangan || '').trim(),
        notes: String(p.keterangan || '').trim(),
        items: mappedItems
      };
    };

    if (geminiKey && typeof _aiSvc.callGeminiSingleModel === 'function') {
      const geminiModels = [
        'gemini-flash-lite-latest',
        'gemini-3.5-flash-lite',
        'gemini-3.8-flash-lite',
        'gemini-flash-latest',
        'gemini-2.5-flash-lite',
        'gemini-3-flash-preview'
      ];
      for (const mdl of geminiModels) {
        const maxAttempts = (mdl === 'gemini-flash-lite-latest' || mdl === 'gemini-flash-latest') ? 2 : 1;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            const res = await _aiSvc.callGeminiSingleModel({
              apiKey: geminiKey,
              model: mdl,
              systemPrompt: sysPrompt,
              userText: userPrompt,
              imageAttachment: { base64: loaded.base64, mimeType: loaded.mimeType },
              temperature: 0.1,
              maxTokens: 2048
            });
            const parsed = normalizeParsedNota(res);
            console.log('[NOTA_OCR] Sukses Gemini (' + mdl + '):', JSON.stringify(parsed));
            return parsed;
          } catch (err) {
            const msg = String(err.message || '');
            const isTransient = /high demand|try again later|overloaded|503|429|resource_exhausted/i.test(msg);
            if (isTransient && attempt < maxAttempts) {
              console.warn(`[NOTA_OCR] Gemini (${mdl}) sibuk sementara, mencoba ulang dalam 1.8 detik...`);
              await _sleep(1800);
              continue;
            }
            console.warn('[NOTA_OCR] Gagal Gemini (' + mdl + '):', msg);
            break;
          }
        }
      }
    }

    if (openrouterKey && typeof _aiSvc.callOpenAICompatibleSingleModel === 'function') {
      const orModels = [
        'google/gemini-2.5-flash-lite',
        'google/gemma-3-27b-it:free',
        'mistralai/mistral-small-3.1-24b-instruct:free',
        'openrouter/free'
      ];
      for (const mdl of orModels) {
        try {
          const res = await _aiSvc.callOpenAICompatibleSingleModel({
            baseUrl: 'https://openrouter.ai/api/v1',
            apiKey: openrouterKey,
            model: mdl,
            systemPrompt: sysPrompt,
            userText: userPrompt,
            imageAttachment: { base64: loaded.base64, mimeType: loaded.mimeType },
            temperature: 0.1,
            maxTokens: 2048
          });
          const parsed = normalizeParsedNota(res);
          console.log('[NOTA_OCR] Sukses OpenRouter (' + mdl + '):', JSON.stringify(parsed));
          return parsed;
        } catch (err) {
          console.warn('[NOTA_OCR] Gagal OpenRouter (' + mdl + '):', err.message);
        }
      }
    }

    if (groqKey && typeof _aiSvc.callOpenAICompatibleSingleModel === 'function') {
      const groqModels = [
        'llama-3.2-90b-vision-preview',
        'llama-3.2-11b-vision-preview'
      ];
      for (const mdl of groqModels) {
        try {
          const res = await _aiSvc.callOpenAICompatibleSingleModel({
            baseUrl: 'https://api.groq.com/openai/v1',
            apiKey: groqKey,
            model: mdl,
            systemPrompt: sysPrompt,
            userText: userPrompt,
            imageAttachment: { base64: loaded.base64, mimeType: loaded.mimeType },
            temperature: 0.1,
            maxTokens: 2048
          });
          const parsed = normalizeParsedNota(res);
          console.log('[NOTA_OCR] Sukses Groq (' + mdl + '):', JSON.stringify(parsed));
          return parsed;
        } catch (err) {
          console.warn('[NOTA_OCR] Gagal Groq (' + mdl + '):', err.message);
        }
      }
    }

    if (_origExtract) {
      try {
        return await _origExtract(cfg, mediaInfo, caption);
      } catch (e) {
        console.warn('[NOTA_OCR] Fallback _origExtract gagal:', e.message);
      }
    }
    return { is_nota: false, is_purchase_nota: false };
  }

  extractPurchaseNotaInfo = async function patchedExtractPurchaseNotaInfo(cfg = {}, mediaInfo = {}, caption = '') {
    const loaded = _loadMediaBase64(mediaInfo);
    if (!loaded || !loaded.base64) {
      console.warn('[NOTA_OCR] Gagal membaca buffer/base64 media nota.');
      return { is_nota: false, is_purchase_nota: false };
    }

    const cacheKey = _crypto
      .createHash('sha256')
      .update(loaded.base64.slice(0, 4096) + '|' + loaded.base64.length + '|' + String(caption || ''))
      .digest('hex');

    const now = Date.now();
    const existing = _ocrInFlightOrCache.get(cacheKey);
    if (existing && now - existing.ts < 20000) {
      return await existing.promise;
    }

    const promise = _runNotaOcrPipeline(cfg, loaded, mediaInfo, caption);
    _ocrInFlightOrCache.set(cacheKey, { ts: now, promise });
    try {
      return await promise;
    } catch (err) {
      _ocrInFlightOrCache.delete(cacheKey);
      throw err;
    }
  };

  enqueueNotaForAdminVerification = async function patchedEnqueueNotaForAdminVerification(params = {}) {
    const { sock, botId, cfg = {}, notaInfo = {}, mediaInfo = {}, senderPhone = '', senderName = '', isSenderAdmin = false } = params;

    let knownSupplier = null;
    if (autoSaveContactSvc && senderPhone && !isSenderAdmin && typeof autoSaveContactSvc.isKnownSupplier === 'function') {
      try {
        knownSupplier = autoSaveContactSvc.isKnownSupplier(botId, senderPhone);
        if (knownSupplier) {
          if (!notaInfo.supplier || /^(supplier|supplier umum|toko \/ merchant|-)$/i.test(String(notaInfo.supplier).trim())) {
            notaInfo.supplier = knownSupplier.name;
          }
          if (typeof autoSaveContactSvc.upsertSupplierContact === 'function') {
            await autoSaveContactSvc.upsertSupplierContact(botId, {
              phone: knownSupplier.phone,
              last_nota_at: new Date().toISOString(),
              syncGoogle: false
            });
          }
        }
      } catch (_) {}
    }

    if (!notaInfo.no_invoice && !notaInfo.no_faktur) {
      const autoInv = _generateSequentialInvoiceNo(notaInfo.tanggal);
      notaInfo.no_invoice = autoInv;
      notaInfo.no_faktur = autoInv;
      notaInfo.invoiceNumber = autoInv;
      notaInfo.is_auto_invoice = true;
    } else {
      const inv = String(notaInfo.no_invoice || notaInfo.no_faktur).trim();
      notaInfo.no_invoice = inv;
      notaInfo.no_faktur = inv;
      notaInfo.invoiceNumber = inv;
    }

    let baseRes = { ok: false, queueId: 'NT-' + String(Date.now()).slice(-4), previewText: '' };
    if (_origEnqueue) {
      try {
        baseRes = await _origEnqueue({ ...params, notaInfo, sock: null });
      } catch (e) {
        console.warn('[NOTA_QUEUE] Peringatan _origEnqueue:', e.message);
      }
    }

    _syncStoredQueueRow(baseRes.queueId, notaInfo);

    const fmtRp = (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
    const totalVal = Math.round(Number(notaInfo.total_nominal ?? notaInfo.total_amount ?? notaInfo.total ?? 0) || 0);
    const invDisplay = notaInfo.is_auto_invoice
      ? `*${notaInfo.no_invoice}* _(Otomatis)_`
      : `*${notaInfo.no_invoice}*`;

    const itemsLines = (Array.isArray(notaInfo.items) ? notaInfo.items : []).map((it, idx) => {
      const itemName = it.nama_barang || it.name || 'Item Nota';
      const unitLabel = it.satuan || it.unit || 'pcs';
      const unitPrice = Number(it.harga_satuan ?? it.unit_price ?? it.price ?? 0) || 0;
      const sub = Number(it.subtotal ?? it.total ?? (unitPrice * (Number(it.qty) || 1))) || 0;
      const stockTag = it.matched_stock_name
        ? ' _[Stok Terdeteksi]_'
        : ' _[Format Stok Serupa]_';
      return `${idx + 1}. *${itemName}*${stockTag} (${it.qty} ${unitLabel} x ${fmtRp(unitPrice)}) = *${fmtRp(sub)}*`;
    });

    const knownSupplierTag = knownSupplier ? ` [Supplier Terdaftar: ${knownSupplier.name}]` : '';
    const senderTag = [senderName, senderPhone ? `(${senderPhone})` : ''].filter(Boolean).join(' ') + knownSupplierTag;
    const previewText = [
      `🧾 *VERIFIKASI NOTA ${notaInfo.kategori || 'PEMBELIAN'} (MENUNGGU KONFIRMASI)*`,
      '',
      `- ID Antrean: *#${baseRes.queueId}*`,
      senderTag ? `- Dikirim Oleh: ${senderTag}` : '',
      `- Prediksi Jenis: *${notaInfo.kategori || 'PEMBELIAN'}*`,
      `- No. Invoice: ${invDisplay}`,
      `- Tanggal Nota: ${notaInfo.tanggal || _getWitaTodayIso()}`,
      `- Supplier / Toko: *${notaInfo.supplier || '-'}*`,
      `- Status Bayar: *${notaInfo.metode_bayar === 'UTANG' ? 'Utang / Tempo' : 'Lunas (Cash)'}*` + (notaInfo.jatuh_tempo ? ` (Jth Tempo: ${notaInfo.jatuh_tempo})` : ''),
      itemsLines.length ? '\n*Rincian Item:*\n' + itemsLines.join('\n') : '',
      `\n- Total Nota: *${fmtRp(totalVal)}*`,
      '',
      '✏️ *Perintah Koreksi Cepat:*',
      '- Jenis: `operasional` atau `pembelian`',
      '- Bayar: `cash muflih`, `cash vi`, `rekening`, atau `utang dp 50000`',
      '- Detail: `ubah invoice NOMOR`, `ubah supplier Nama`, `ubah ket Keterangan`, `ubah total 150000`, `ubah item 1 nama X qty 2 harga 50000`, `hapus item 2`',
      `✅ Balas *YA* (atau *YA ${baseRes.queueId}*) untuk simpan ke tabel transaksi & teruskan ke grup, atau *BATAL*.`
    ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');

    if (isSenderAdmin) {
      return { ...baseRes, ok: true, previewText };
    }

    const freshCfg = typeof _dbStore.getBotConfig === 'function' ? (_dbStore.getBotConfig(botId, false) || {}) : {};
    const mergedCfg = { ...freshCfg, ...cfg };
    const admins = typeof _helpers.parsePhoneList === 'function' ? _helpers.parsePhoneList(mergedCfg.admin_numbers) : [];

    if (!sock || admins.length === 0) {
      console.warn('[NOTA_VERIFY_FWD] Tidak ada sock aktif atau admin_numbers kosong untuk bot ' + botId);
      return { ...baseRes, ok: false, previewText };
    }

    const diskPath = _resolveUploadDiskPath(mediaInfo);
    const hasFile = Boolean(diskPath && _fs.existsSync(diskPath));
    const isPdf = String(mediaInfo.mimeType || '').toLowerCase().includes('pdf') || String(mediaInfo.fileName || '').toLowerCase().endsWith('.pdf');
    const senderInfo = [senderName, senderPhone ? `(${senderPhone})` : ''].filter(Boolean).join(' ') || 'Pengirim';
    const adminCaption = `📩 *Nota Masuk dari ${senderInfo}*\n\n${previewText}`;

    let forwardedCount = 0;
    for (const admPhone of admins) {
      const cleanAdm = String(admPhone || '').replace(/\D/g, '');
      if (!cleanAdm) continue;
      const targetJid = cleanAdm + '@s.whatsapp.net';
      try {
        if (hasFile && !isPdf) {
          const sentImgRes = await sock.sendMessage(targetJid, { image: _fs.readFileSync(diskPath), caption: adminCaption });
        try {
          const resolvedLid = [sentImgRes?.to, sentImgRes?.id?.remote, sentImgRes?.key?.remoteJid, sentImgRes?._data?.to?._serialized]
            .map((v) => String(v || '').trim())
            .find((v) => v.endsWith('@lid'));
          if (resolvedLid) {
            const _db = _dbStore.db || (typeof _dbStore.getDb === 'function' ? _dbStore.getDb() : null);
            if (_db) {
              _db.exec('CREATE TABLE IF NOT EXISTS lid_phone_mappings (lid TEXT PRIMARY KEY, phone TEXT NOT NULL, updated_at TEXT)');
              _db.prepare('INSERT OR REPLACE INTO lid_phone_mappings (lid, phone, updated_at) VALUES (?, ?, ?)').run(resolvedLid, cleanAdm, new Date().toISOString());
            }
            if (typeof _helpers.registerLidPhonePair === 'function') {
              _helpers.registerLidPhonePair(botId, resolvedLid, cleanAdm);
            }
          }
        } catch (_) {}
        } else if (hasFile && isPdf) {
          await sock.sendMessage(targetJid, {
            document: _fs.readFileSync(diskPath),
            mimetype: 'application/pdf',
            fileName: mediaInfo.fileName || 'nota.pdf',
            caption: adminCaption
          });
        } else {
          await sock.sendMessage(targetJid, { text: adminCaption });
        }
        forwardedCount++;
        console.log('[NOTA_VERIFY_FWD][' + botId + '] Gambar & ekstrak nota #' + baseRes.queueId + ' berhasil dikirim ke Admin ' + cleanAdm);
      } catch (err) {
        console.error('[NOTA_VERIFY_FWD][' + botId + '] Gagal kirim media nota ke Admin ' + cleanAdm + ':', err.message);
        try {
          await sock.sendMessage(targetJid, { text: adminCaption });
          forwardedCount++;
        } catch (err2) {
          console.error('[NOTA_VERIFY_FWD][' + botId + '] Gagal total kirim ke Admin ' + cleanAdm + ':', err2.message);
        }
      }
    }

    if (forwardedCount > 0 && !isSenderAdmin && !knownSupplier && senderPhone && autoSaveContactSvc) {
      try {
        const cleanSender = typeof autoSaveContactSvc.normalizePhoneDigits === 'function'
          ? autoSaveContactSvc.normalizePhoneDigits(senderPhone)
          : String(senderPhone || '').replace(/\D/g, '');
        const isSenderAlsoAdmin = admins.some((a) => String(a || '').replace(/\D/g, '') === cleanSender);
        const autoSaveCfg = typeof autoSaveContactSvc.getSettings === 'function'
          ? autoSaveContactSvc.getSettings(botId)
          : { ask_confirm_supplier: true };

        if (
          cleanSender &&
          !isSenderAlsoAdmin &&
          autoSaveCfg.ask_confirm_supplier !== false &&
          typeof autoSaveContactSvc.createSupplierConfirmRequest === 'function'
        ) {
          const supConfirmRes = autoSaveContactSvc.createSupplierConfirmRequest(botId, {
            phone: cleanSender,
            senderName,
            notaSupplierName: notaInfo.supplier,
            category: notaInfo.kategori || notaInfo.tx_type || 'PEMBELIAN',
            notaQueueId: baseRes.queueId
          });

          if (supConfirmRes?.created && supConfirmRes?.promptText) {
            for (const admPhone of admins) {
              const cleanAdm = String(admPhone || '').replace(/\D/g, '');
              if (!cleanAdm) continue;
              const targetJid = cleanAdm + '@s.whatsapp.net';
              try {
                await sock.sendMessage(targetJid, { text: supConfirmRes.promptText });
              } catch (supSendErr) {
                console.warn('[SUPPLIER_CONFIRM_FWD][' + botId + '] Gagal kirim konfirmasi supplier ke Admin ' + cleanAdm + ':', supSendErr.message);
              }
            }
          }
        }
      } catch (supErr) {
        console.warn('[SUPPLIER_CONFIRM_FWD][' + botId + '] Peringatan:', supErr.message);
      }
    }

    return { ...baseRes, ok: forwardedCount > 0, previewText };
  };

  if (_origReply) {
    handleAdminNotaReply = async function patchedHandleAdminNotaReply(params = {}) {
      const rawText = String(params.text || params.messageText || '').trim();
      const invEditMatch = rawText.match(/^ubah\s+(?:no[\s._-]*)?(?:invoice|faktur|nota)\s+(.+)$/i);
      if (invEditMatch && typeof listPendingQueueDrafts === 'function' && typeof setNotaDraft === 'function') {
        const newInv = String(invEditMatch[1] || '').trim();
        const bId = params.botId || 'bot_utama';
        const queued = listPendingQueueDrafts(bId);
        if (newInv && queued.length > 0) {
          const targetDraft = queued[0];
          targetDraft.no_invoice = newInv;
          targetDraft.no_faktur = newInv;
          targetDraft.invoice_no = newInv;
          targetDraft.invoiceNumber = newInv;
          targetDraft.is_auto_invoice = false;
          if (params.remoteJid) setNotaDraft(bId, params.remoteJid, targetDraft);
          if (targetDraft.queueId) setNotaDraft(bId, `queue:${targetDraft.queueId}`, targetDraft);
          _syncStoredQueueRow(targetDraft.queueId, { no_invoice: newInv, no_faktur: newInv, invoiceNumber: newInv });
          return {
            handled: true,
            replyText: `✏️ *No. Invoice Diperbarui menjadi ${newInv}:*\n\n${formatNotaPreviewMessage(targetDraft, { queueCount: queued.length })}`
          };
        }
      }
      return await _origReply(params);
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports.extractPurchaseNotaInfo = extractPurchaseNotaInfo;
    module.exports.enqueueNotaForAdminVerification = enqueueNotaForAdminVerification;
    if (typeof handleAdminNotaReply === 'function') {
      module.exports.handleAdminNotaReply = handleAdminNotaReply;
    }
  }
})();