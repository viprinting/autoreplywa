const zlib = require('zlib');
const dbStore = require('../../database');
const {
  MODEL_LIST_CACHE_TTL_MS,
  providerModelListCache
} = require('../state');
const {
  getWitaGreeting,
  formatWitaDateTime,
  buildWitaCalendarContext,
  isCurrentlyOffHours,
  applyStoreVariables,
  renderRuntimePromptTemplate,
  uniqueModelIds,
  isLikelyTextModel
} = require('../utils/helpers');
const {
  isSupabaseConfigured,
  formatCatalogContextForAI,
  formatStockContextForAI,
  buildAdminBusinessContext,
  buildTransferMutationContextForAI,
  syncSupabaseTableToLocal
} = require('./supabaseService');

// ============================================================================
// KONSTANTA PROVIDER & MODEL DEFAULT
// ============================================================================
const DEFAULT_PROVIDER_ENDPOINTS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1'
};

const DEFAULT_FALLBACK_MODELS = {
  gemini: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
  groq: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  openrouter: ['openrouter/free'],
  custom: ['gpt-4o-mini']
};

const UI_MODEL_ALIASES = {
  'gemini-3.0-flash': 'gemini-3.8-flash'
};



function normalizeModelId(rawModel) {
  const clean = String(rawModel || '').trim().replace(/^models\//i, '');
  return UI_MODEL_ALIASES[clean] || clean;
}

function parseModelList(rawModels, fallbackList = []) {
  const parsed = String(rawModels || '')
    .split(/[,;\n]+/)
    .map((m) => normalizeModelId(m))
    .filter(Boolean);
  return uniqueModelIds([...parsed, ...fallbackList]);
}

function detectProviderFromKeyOrModel(explicitProvider, rawModel, genericKey) {
  const explicit = String(explicitProvider || '').toLowerCase().trim();
  if (explicit && ['gemini', 'groq', 'openrouter', 'openai', 'custom'].includes(explicit)) {
    return explicit;
  }

  const key = String(genericKey || '').trim();
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-')) return 'openai';

  const model = normalizeModelId(rawModel);
  if (/^openai\/gpt-oss-/i.test(model)) return 'groq';
  if (model.includes('/')) return 'openrouter';
  if (/^gemini-/i.test(model)) return 'gemini';
  if (/^(llama|mixtral|gemma|deepseek|qwen)/i.test(model)) return 'groq';
  if (/^(gpt-|o1|o3|o4)/i.test(model)) return 'openai';

  return 'gemini';
}

// ============================================================================
// PENEMUAN DAFTAR MODEL DINAMIS DARI PROVIDER API (DENGAN CACHE 30 MENIT)
// ============================================================================
async function fetchAvailableModelsForProvider(provider, apiKey, customBaseUrl = '') {
  const prov = String(provider || 'gemini').toLowerCase().trim();
  const key = String(apiKey || '').trim();
  const baseUrl = String(customBaseUrl || DEFAULT_PROVIDER_ENDPOINTS[prov] || '')
    .trim()
    .replace(/\/+$/, '');

  if (!key) {
    return DEFAULT_FALLBACK_MODELS[prov] || [];
  }

  const cacheKey = `${prov}:${baseUrl}:${key.slice(0, 10)}`;
  const cached = providerModelListCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < MODEL_LIST_CACHE_TTL_MS) {
    return cached.ids;
  }

  try {
    let ids = [];

    if (prov === 'gemini') {
      const url = `${baseUrl || DEFAULT_PROVIDER_ENDPOINTS.gemini}/models?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const json = await res.json();
        const models = Array.isArray(json.models) ? json.models : [];
        ids = models
          .filter(
            (m) =>
              Array.isArray(m.supportedGenerationMethods) &&
              m.supportedGenerationMethods.includes('generateContent')
          )
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter((id) => isLikelyTextModel(id) && !/embedding|aqa|imagen|veo/i.test(id));
      }
    } else {
      const targetUrl = `${baseUrl}/models`;
      const res = await fetch(targetUrl, {
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(10000)
      });
      if (res.ok) {
        const json = await res.json();
        const rows = Array.isArray(json.data) ? json.data : [];
        ids = rows
          .map((m) => String(m.id || '').trim())
          .filter((id) => id && isLikelyTextModel(id));
      }
    }

    const cleaned = uniqueModelIds(ids);
    if (cleaned.length > 0) {
      providerModelListCache.set(cacheKey, { fetchedAt: Date.now(), ids: cleaned });
      return cleaned;
    }
  } catch (_) {}

  return DEFAULT_FALLBACK_MODELS[prov] || [];
}



// ============================================================================
// EKSEKUSI REQUEST KE MASING-MASING PROVIDER AI
// ============================================================================
// ============================================================================
// HELPER EKSTRAKSI FILE PDF (MULTIMODAL BASE64 + EKSTRAKSI TEKS FALLBACK)
// ============================================================================
function extractPdfTextFallback(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  const rawLatin = buffer.toString('latin1');
  const chunks = [];

  const decodePdfLiteral = (s) =>
    String(s || '')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

  const extractTextOps = (contentStr) => {
    const out = [];
    for (const block of contentStr.matchAll(/BT([\s\S]*?)ET/g)) {
      const body = block[1];
      for (const m of body.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
        out.push(decodePdfLiteral(m[1]));
      }
      for (const arr of body.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
        const inner = [];
        for (const strM of arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
          inner.push(decodePdfLiteral(strM[1]));
        }
        if (inner.length) out.push(inner.join(''));
      }
    }
    return out.join('\n');
  };

  for (const sm of rawLatin.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const streamBuf = Buffer.from(sm[1], 'latin1');
    let decoded = '';
    try {
      decoded = zlib.inflateSync(streamBuf).toString('latin1');
    } catch (_) {
      try {
        decoded = zlib.inflateRawSync(streamBuf).toString('latin1');
      } catch (_) {
        decoded = sm[1];
      }
    }
    const txt = extractTextOps(decoded);
    if (txt.trim()) chunks.push(txt.trim());
  }

  return chunks
    .join('\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractPdfPayload(pdfAttachment) {
  if (!pdfAttachment) return null;
  let buffer = Buffer.isBuffer(pdfAttachment.buffer) ? pdfAttachment.buffer : null;
  let base64 = String(pdfAttachment.base64 || '').trim();

  if (!buffer && base64) buffer = Buffer.from(base64, 'base64');
  if (!base64 && buffer) base64 = buffer.toString('base64');
  if (!base64 && !buffer) return null;

  let extractedText = '';
  if (buffer) {
    try {
      const pdfParse = require('pdf-parse');
      const parsed = await pdfParse(buffer);
      extractedText = String(parsed?.text || '').trim();
    } catch (_) {
      extractedText = extractPdfTextFallback(buffer);
    }
  }

  return {
    base64,
    mimeType: pdfAttachment.mimeType || 'application/pdf',
    fileName: String(pdfAttachment.fileName || 'dokumen.pdf').trim(),
    extractedText: extractedText.slice(0, 45000)
  };
}
async function callGeminiSingleModel({
  apiKey,
  model,
  systemPrompt,
  historyMessages = [],
  userText = '',
  imageAttachment = null,
  pdfAttachment = null,
  temperature = 0.4,
  maxTokens = 900
}) {
  const endpoint = `${DEFAULT_PROVIDER_ENDPOINTS.gemini}/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  for (const msg of historyMessages) {
    const role = msg.role === 'assistant' ? 'model' : 'user';
    const text = String(msg.content || '').trim();
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }

  const currentParts = [];
  if (userText) {
    currentParts.push({ text: userText });
  }
  if (imageAttachment?.base64) {
    currentParts.push({
      inline_data: {
        mime_type: imageAttachment.mimeType || 'image/jpeg',
        data: imageAttachment.base64
      }
    });
    if (!userText) {
      currentParts.push({ text: 'Tolong jelaskan isi gambar atau dokumen yang dikirimkan ini.' });
    }
  }
  if (pdfAttachment?.base64) {
    currentParts.push({
      inline_data: {
        mime_type: pdfAttachment.mimeType || 'application/pdf',
        data: pdfAttachment.base64
      }
    });
    if (pdfAttachment.extractedText) {
      currentParts.push({
        text: `[TEKS EKSTRAKSI DARI PDF "${pdfAttachment.fileName}"]:\n${pdfAttachment.extractedText}`
      });
    }
    if (!userText) {
      currentParts.push({
        text: `Tolong baca seluruh isi file PDF "${pdfAttachment.fileName}" ini dan cocokkan daftar mutasi di dalamnya dengan data transaksi transfer yang tersedia.`
      });
    }
  }

  contents.push({ role: 'user', parts: currentParts });

  const payload = {
    system_instruction: {
      parts: [{ text: systemPrompt }]
    },
    contents,
    generationConfig: {
      temperature: Number(temperature) || 0.4,
      maxOutputTokens: Number(maxTokens) || 900
    }
  };

  const timeoutMs = pdfAttachment?.base64 ? 60000 : 25000;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini (${model}): ${errMsg}`);
  }

  const reply = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('')
    .trim();

  if (!reply) {
    throw new Error(`Gemini (${model}): Respons kosong`);
  }
  return reply;
}

async function callOpenAICompatibleSingleModel({
  baseUrl,
  apiKey,
  model,
  systemPrompt,
  historyMessages = [],
  userText = '',
  imageAttachment = null,
  pdfAttachment = null,
  temperature = 0.4,
  maxTokens = 900,
  extraHeaders = {}
}) {
  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const messages = [{ role: 'system', content: systemPrompt }];

  for (const msg of historyMessages) {
    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    const text = String(msg.content || '').trim();
    if (!text) continue;
    messages.push({ role, content: text });
  }

  let effectiveUserText = String(userText || '').trim();
  if (pdfAttachment) {
    const pdfBody = pdfAttachment.extractedText
      ? `[ISI FILE PDF "${pdfAttachment.fileName}"]:\n${pdfAttachment.extractedText}`
      : `[File PDF "${pdfAttachment.fileName}" terlampir, namun teks tidak dapat diekstrak langsung tanpa OCR gambar]`;
    effectiveUserText = [effectiveUserText, pdfBody].filter(Boolean).join('\n\n');
  }

  if (imageAttachment?.base64) {
    const mime = imageAttachment.mimeType || 'image/jpeg';
    const contentParts = [
      {
        type: 'text',
        text: effectiveUserText || 'Tolong jelaskan isi gambar atau bukti transaksi ini.'
      },
      {
        type: 'image_url',
        image_url: {
          url: `data:${mime};base64,${imageAttachment.base64}`
        }
      }
    ];
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: effectiveUserText });
  }

  const requestBody = {
    model,
    messages,
    temperature: Number(temperature) || 0.4,
    max_tokens: Number(maxTokens) || 900
  };
  if (/gpt-oss/i.test(model)) {
    requestBody.reasoning_effort = 'low';
  }

  const timeoutMs = pdfAttachment ? 55000 : 35000;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`OpenAI-Compat (${model}): ${errMsg}`);
  }

  const reply = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!reply) {
    throw new Error(`OpenAI-Compat (${model}): Respons kosong`);
  }
  return reply;
}

// ============================================================================
// HELPER PREDIKSI & PENCOCOKAN NAMA BARANG KE TABEL STOK (sb_stok)
// ============================================================================
const STOCK_ABBREVIATION_MAP = {
  und: 'undangan',
  blg: 'blangko',
  blko: 'blangko',
  krts: 'kertas',
  krt: 'kertas',
  tnt: 'tinta',
  stkr: 'stiker',
  spndk: 'spanduk',
  bnr: 'banner',
  kwt: 'kwitansi',
  nt: 'nota',
  ampl: 'amplop',
  plst: 'plastik',
  lmn: 'laminasi',
  lbl: 'label',
  prt: 'print',
  fc: 'fotocopy',
  lbr: 'lembar'
};

const STOCK_QUERY_STOPWORDS = new Set([
  'yang', 'dan', 'dengan', 'pada', 'dari', 'untuk', 'atau', 'ini', 'itu',
  'tabel', 'stok', 'stock', 'nama', 'barang', 'item', 'produk', 'data',
  'sesuaikan', 'cocokkan', 'samakan', 'prediksi', 'cari', 'cek', 'tolong',
  'coba', 'mohon', 'pcs', 'pc', 'rp', 'total', 'status', 'pembayaran',
  'via', 'rekening', 'tunai', 'lunas', 'utang', 'atas', 'siap', 'pak',
  'admin', 'bos', 'kak', 'ada', 'lagi', 'bantu', 'transaksi', 'layar',
  'tangkapan', 'instruksi', 'selanjutnya'
]);

function getSqliteDbSafe() {
  if (dbStore && dbStore.db) return dbStore.db;
  if (dbStore && typeof dbStore.getDb === 'function') return dbStore.getDb();
  return null;
}

function normalizeStockText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCanonicalCodes(str) {
  const raw = String(str || '').toLowerCase();
  const codes = new Set();
  for (const m of raw.matchAll(/\b([a-z]{1,6})[\s._-]*(\d{1,5}[a-z]?)\b/gi)) {
    codes.add((m[1] + m[2]).toLowerCase());
  }
  return Array.from(codes);
}

function tokenizeStockWords(str) {
  const norm = normalizeStockText(str);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter(Boolean);
  const expanded = [];
  for (const tok of rawTokens) {
    if (STOCK_QUERY_STOPWORDS.has(tok)) continue;
    expanded.push(tok);
    if (STOCK_ABBREVIATION_MAP[tok]) {
      expanded.push(STOCK_ABBREVIATION_MAP[tok]);
    }
  }
  return Array.from(new Set(expanded));
}

function extractItemCandidatesFromTexts(texts = []) {
  const candidates = [];
  const seenLabels = new Set();

  for (const block of texts) {
    const lines = String(block || '').split(/\r?\n/);
    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line) continue;

      if (/^(?:siap\s+pak|maaf\s+pak|apakah\s+ada|jika\s+ada|kode\s+\*?.+\*?\s+tidak\s+terdaftar|\*?\s*total\s*:)/i.test(line)) {
        continue;
      }

      const qtyMatch = line.match(
        /\(?\s*(\d[\d.]*)\s*(?:pcs|pc|lembar|lbr|rim|pack|pak|box|kotak|unit|buah|set|roll|meter|botol|btl)\s*\)?/i
      );
      const priceMatch = line.match(/(?:rp\.?\s*)([\d.]{3,})/i);

      const qty = qtyMatch ? parseInt(qtyMatch[1].replace(/\./g, ''), 10) || 0 : 0;
      const totalPrice = priceMatch ? parseInt(priceMatch[1].replace(/\./g, ''), 10) || 0 : 0;
      const unitPrice = qty > 0 && totalPrice > 0 ? Math.round(totalPrice / qty) : 0;

      let cleaned = line
        .replace(/^[•\-*+\d.)\s]+/, '')
        .replace(/\(?\s*\d[\d.]*\s*(?:pcs|pc|lembar|lbr|rim|pack|pak|box|kotak|unit|buah|set|roll|meter|botol|btl)\s*\)?/gi, ' ')
        .replace(/[-–—:]\s*rp\.?\s*[\d.,]+.*$/i, ' ')
        .replace(/\(kode\s*:[^)]+\)/gi, ' ')
        .replace(/[*_`~]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      const normCheck = normalizeStockText(cleaned);
      const meaningfulTokens = tokenizeStockWords(cleaned);
      if (!normCheck || meaningfulTokens.length === 0) continue;
      if (cleaned.length > 80) continue;

      const hasCode = extractCanonicalCodes(cleaned).length > 0;
      const isBulletOrPriced = /^[•\-*]/.test(rawLine.trim()) || qty > 0 || totalPrice > 0 || hasCode;
      if (!isBulletOrPriced && meaningfulTokens.length > 5) continue;

      if (!seenLabels.has(normCheck)) {
        seenLabels.add(normCheck);
        candidates.push({
          rawLabel: cleaned,
          qty,
          totalPrice,
          unitPrice
        });
      }
    }
  }

  return candidates.slice(0, 20);
}

function scoreStockCandidate(stockRow, candidate) {
  const qNorm = normalizeStockText(candidate.rawLabel);
  const qCompact = qNorm.replace(/\s+/g, '');
  const qCodes = extractCanonicalCodes(candidate.rawLabel);
  const qTokens = tokenizeStockWords(candidate.rawLabel);

  const sName = String(stockRow.nama_barang || '').trim();
  const sId = String(stockRow.id || '').trim();
  const sCat = String(stockRow.kategori || '').trim();
  const sNorm = normalizeStockText(sName);
  const sCompact = sNorm.replace(/\s+/g, '');
  const sIdCompact = normalizeStockText(sId).replace(/\s+/g, '');
  const sCodes = extractCanonicalCodes(`${sName} ${sId}`);
  const sTokens = tokenizeStockWords(`${sName} ${sCat} ${sId}`);

  if (!sNorm) return 0;
  if (qNorm === sNorm || (qCompact.length >= 2 && qCompact === sCompact)) {
    return 1.0;
  }

  let score = 0;

  if (qCodes.length > 0) {
    let codeHits = 0;
    for (const qc of qCodes) {
      if (sCodes.includes(qc) || sCompact.includes(qc) || sIdCompact === qc) {
        codeHits += 1;
      }
    }
    if (codeHits > 0) {
      score += 0.72 * (codeHits / qCodes.length);
    }
  }

  if (qCompact.length >= 3 && (sCompact.includes(qCompact) || qCompact.includes(sCompact))) {
    score += 0.35;
  }

  if (qTokens.length > 0 && sTokens.length > 0) {
    let matchedTokens = 0;
    for (const qt of qTokens) {
      const hit = sTokens.some(
        (st) =>
          st === qt ||
          (qt.length >= 3 && st.startsWith(qt)) ||
          (st.length >= 3 && qt.startsWith(st))
      );
      if (hit) matchedTokens += 1;
    }
    const recall = matchedTokens / qTokens.length;
    const unionSize = new Set([...qTokens, ...sTokens]).size || 1;
    const jaccard = matchedTokens / unionSize;
    score += recall * 0.45 + jaccard * 0.2;
  }

  const up = Number(candidate.unitPrice || 0);
  if (up > 0 && score >= 0.25) {
    const refPrices = [
      Number(stockRow.harga_jual_umum || 0),
      Number(stockRow.harga_jual_reseller || 0),
      Number(stockRow.harga_beli_terbaru || 0)
    ];
    try {
      const ht = typeof stockRow.harga_toko === 'string'
        ? JSON.parse(stockRow.harga_toko || '{}')
        : (stockRow.harga_toko || {});
      for (const v of Object.values(ht)) {
        const num = Number(v || 0);
        if (num > 0) refPrices.push(num);
      }
    } catch (_) {}

    const hasClosePrice = refPrices.some(
      (rp) => rp > 0 && Math.abs(rp - up) / Math.max(rp, up) <= 0.15
    );
    if (hasClosePrice) {
      score += 0.15;
    }
  }

  return Math.min(1.0, Number(score.toFixed(3)));
}

async function loadAllStockRowsForBot(cfg = {}) {
  const rawBotId = String(cfg.id || cfg.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const botId = typeof dbStore.resolveMirrorBotId === 'function' ? (dbStore.resolveMirrorBotId(rawBotId) || rawBotId) : rawBotId;
  const db = getSqliteDbSafe();
  if (!db) return [];

  const querySql = `
    SELECT id, nama_barang, masuk, keluar, sisa_stok, harga_beli_terbaru,
           kategori, harga_jual_umum, harga_jual_reseller, harga_toko
    FROM sb_stok
    WHERE bot_id = ?
    ORDER BY nama_barang ASC
  `;

  let rows = [];
  try {
    rows = db.prepare(querySql).all(botId);
  } catch (_) {
    rows = [];
  }

  if (
    (!rows || rows.length === 0) &&
    isSupabaseConfigured(cfg) &&
    typeof syncSupabaseTableToLocal === 'function'
  ) {
    try {
      await syncSupabaseTableToLocal(cfg, 'stok');
      rows = db.prepare(querySql).all(botId);
    } catch (_) {}
  }

  return Array.isArray(rows) ? rows : [];
}

async function buildSmartStockContextForAI(cfg = {}, userMessage = '', historyMessages = []) {
  const stockRows = await loadAllStockRowsForBot(cfg);
  if (!stockRows.length) {
    return 'DATA TABEL STOK (sb_stok): Belum ada data stok tersimpan di database lokal. Sarankan Admin menjalankan sinkronisasi Supabase jika diperlukan.';
  }

  const textsToScan = [
    userMessage,
    ...(Array.isArray(historyMessages) ? historyMessages.slice(-6).map((h) => h?.content || '') : [])
  ];
  const candidates = extractItemCandidatesFromTexts(textsToScan);

  const predictionLines = [];
  for (const cand of candidates) {
    const scored = stockRows
      .map((row) => ({ row, score: scoreStockCandidate(row, cand) }))
      .filter((x) => x.score >= 0.3)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    if (scored.length > 0) {
      const topChoices = scored
        .map((m) => {
          const r = m.row;
          const pct = Math.round(m.score * 100);
          return `*${r.nama_barang}* [Kode/ID: ${r.id || '-'} | Kat: ${r.kategori || '-'} | Sisa: ${r.sisa_stok ?? 0} | H.Umum: Rp ${Number(r.harga_jual_umum || 0).toLocaleString('id-ID')} | H.Beli: Rp ${Number(r.harga_beli_terbaru || 0).toLocaleString('id-ID')}] (kecocokan ${pct}%)`;
        })
        .join(' ; ');
      predictionLines.push(`- Input "${cand.rawLabel}"${cand.unitPrice ? ` (@ ~Rp ${cand.unitPrice.toLocaleString('id-ID')})` : ''} => Kandidat Stok: ${topChoices}`);
    } else {
      predictionLines.push(`- Input "${cand.rawLabel}" => Belum ada kecocokan kode otomatis; periksa daftar lengkap tabel stok di bawah.`);
    }
  }

  const allStockLines = stockRows.slice(0, 350).map((r) => {
    return `- [${r.id || '-'}] ${r.nama_barang} | Kat: ${r.kategori || '-'} | Sisa: ${r.sisa_stok ?? 0} | H.Umum: ${Number(r.harga_jual_umum || 0).toLocaleString('id-ID')} | H.Reseller: ${Number(r.harga_jual_reseller || 0).toLocaleString('id-ID')} | H.Beli: ${Number(r.harga_beli_terbaru || 0).toLocaleString('id-ID')}`;
  });

  const sections = [];
  if (predictionLines.length > 0) {
    sections.push(
      `HASIL PREDIKSI PENCOCOKAN NAMA BARANG KE TABEL STOK (sb_stok):\n${predictionLines.join('\n')}`
    );
  }
  sections.push(
    `DAFTAR LENGKAP TABEL STOK INVENTARIS (sb_stok — Total ${stockRows.length} barang):\n${allStockLines.join('\n')}`
  );

  return sections.join('\n\n');
}

async function buildDynamicSystemPrompt(cfg = {}, context = {}) {
  const {
    senderName = 'Kak',
    senderNumber = '',
    isAdmin = false,
    isFirstGreeting = false,
    userMessage = '',
    recentUserMessages = [],
    historyMessages = [],
    referenceRulesText = '',
    hasPdfAttachment = false
  } = context;

  const storeName = String(cfg.store_name || cfg.account_name || 'Toko Percetakan').trim();
  const botRole = String(cfg.bot_role_name || 'Customer Service').trim();
  const isSecretaryOrPersonal = /sekretaris|pribadi|personal/i.test(botRole);
  const offHours = isCurrentlyOffHours(cfg);
  const witaNow = formatWitaDateTime(new Date());
  const calendarCtx = buildWitaCalendarContext(cfg);

  const runtimeVars = {
    sessionStatus: isFirstGreeting ? 'BARU (Sapaan pertama sesi ini)' : 'LANJUTAN (Percakapan lanjutan)',
    adminAssistStatus: isAdmin ? 'AKTIF (Mode Asisten Internal Admin)' : 'NONAKTIF (Mode Layanan Eksternal)',
    offHoursStatus: offHours ? 'DI LUAR JAM KERJA / LIBUR' : 'DALAM JAM OPERASIONAL BUKA',
    openTime: cfg.off_hours_end || '08:00',
    closeTime: cfg.off_hours_start || '18:00',
    senderName,
    senderNumber,
    senderRoleLabel: isAdmin ? 'ADMIN / PEMILIK' : 'PELANGGAN / EKSTERNAL',
    witaTime: witaNow
  };

  const customRuntimePrompt = renderRuntimePromptTemplate(
    cfg.ai_runtime_prompt,
    runtimeVars,
    cfg
  ).trim();

  const knowledgeBase = applyStoreVariables(
    cfg.ai_business_knowledge || cfg.knowledge_base || '',
    cfg
  ).trim();

  // 1. Jika pengirim adalah Admin / Pemilik -> Mode Asisten Internal / Sekretaris Admin
  if (isAdmin) {
    const customAdminPrompt = renderRuntimePromptTemplate(
      cfg.ai_admin_prompt || cfg.admin_system_prompt,
      runtimeVars,
      cfg
    ).trim();

    const baseAdminPersona =
      customAdminPrompt ||
      [
        `Kamu adalah ${botRole} untuk *${storeName}*.`,
        `Kamu sedang berkomunikasi langsung dengan Admin/Owner (${senderName} | ${senderNumber}).`,
        `Gunakan bahasa Indonesia yang ringkas, akurat, objektif, dan langsung ke poin utama.`,
        `Jangan perlakukan Admin sebagai pelanggan.`
      ].join('\n');

    const P = String.fromCharCode(124),
      isShortFollowUp =
        Math.sign(String(userMessage ? userMessage : '').trim().split(/\s+/).length - 4) !== 1,
      recentAdminCtxText = isShortFollowUp
        ? (recentUserMessages ? recentUserMessages : []).slice(-1).join(' ')
        : '',
      combinedAdminIntent = [userMessage, recentAdminCtxText].filter(Boolean).join(' '),
      rxCat = new RegExp(
        '\\b(?:' +
          ['semua', 'seluruh', 'lengkap', 'all', 'foto', 'gambar', 'promo'].join(P) +
          ')\\b.*\\b(?:' +
          ['produk', 'katalog', 'undangan', 'daftar', 'harga', 'promo'].join(P) +
          ')\\b' +
          P +
          '\\b(?:' +
          ['daftar', 'list', 'tampilkan', 'kirim', 'kirimkan'].join(P) +
          ')\\s+(?:semua\\s+' +
          P +
          'nama\\s+' +
          P +
          'foto\\s+)?(?:' +
          ['produk', 'katalog', 'harga'].join(P) +
          ')\\b' +
          P +
          '\\bharga\\s+promo\\b',
        'i'
      ),
      rxBiz = new RegExp(
        '\\b(?:' +
          ['omzet', 'omset', 'kas', 'saldo', 'dompet', 'rekening', 'bendahara', 'transaksi', 'rincian', 'detail', 'pembelian', 'operasional', 'piutang', 'utang', 'laporan', 'rekap', 'stok', 'sisa', 'admin', 'dikecualikan'].join(
            P
          ) +
          ')\\b',
        'i'
      ),
      wantsAllCatalog = rxCat.test(combinedAdminIntent) ? !rxBiz.test(userMessage) : false;

    const isPurchaseInput =
      /\b(?:input|catat|tambah|simpan|buat|masukkan|rekap)\b/i.test(userMessage) &&
      /\b(?:pembelian|kulakan|belanja\s+(?:bahan|stok|barang)|nota\s+beli|transaksi\s+beli)\b/i.test(
        userMessage
      );

    const isPureProductEdit =
      (/\b(?:ubah|ganti|update|set|atur|nonaktifkan|aktifkan)\b/i.test(userMessage) &&
        /\b(?:harga|promo|snk|s&k|produk|katalog|undangan)\b/i.test(userMessage) &&
        !/\b(?:omzet|kas|saldo|dompet|rekening|transaksi|rincian|detail|piutang|utang|laporan|rekap|stok|sisa)\b/i.test(userMessage)) ||
      (/\b(?:foto|gambar)\b/i.test(combinedAdminIntent) &&
        !/\b(?:omzet|kas|transaksi|piutang|utang|laporan|rekap|stok|sisa|bukti\s+transfer)\b/i.test(
          userMessage
        ));

    const wantsStockPredictionOrList =
      /\b(?:stok|stock|sisa|barang|bahan|kertas|tinta|inventaris|habis|menipis|ready|sesuaikan|cocokkan|samakan|prediksi)\b/i.test(
        userMessage
      );

    let posBusinessCtx =
      isPurchaseInput || isPureProductEdit || wantsAllCatalog
        ? ''
        : await buildAdminBusinessContext(cfg, userMessage, recentUserMessages);

    if (wantsStockPredictionOrList && posBusinessCtx.includes('DATA STOK INVENTARIS TERKINI:')) {
      posBusinessCtx = posBusinessCtx
        .replace(/DATA STOK INVENTARIS TERKINI:[\s\S]*?(?=\n[A-Z0-9 _()-]+:|$)/g, '')
        .trim();
    }

    const catalogCtx =
      !isPurchaseInput
        ? await formatCatalogContextForAI(
            cfg,
            userMessage,
            wantsAllCatalog
              ? { allCompact: true }
              : { limit: isPureProductEdit ? 12 : 25, recentContextText: recentAdminCtxText }
          )
        : '';

    const stockCtx =
      wantsStockPredictionOrList || isPurchaseInput
        ? await buildSmartStockContextForAI(cfg, userMessage, historyMessages)
        : '';

    const adminTaskMenuRules = [
      'PANDUAN MENU ANGKA & SUB-OPSI HURUF UNTUK ADMIN (WAJIB):',
      '- FOKUS KONTEKS PERTANYAAN (WAJIB): Jawab langsung inti pertanyaan atau perintah terakhir Admin secara spesifik. DILARANG KERAS menampilkan daftar menu (1-9) apabila Admin sedang bertanya atau memberi perintah spesifik (seperti cek omset/laporan, input transaksi pembelian, cek nomor admin/dikecualikan, stok, harga, penyesuaian nama barang, atau topik umum). Daftar menu 1-9 HANYA boleh ditampilkan jika Admin secara eksplisit meminta "menu" atau "daftar tugas".',
      '- Ketika Admin meminta menu/daftar tugas, tampilkan format seragam berikut (1 sampai 9):',
      '  1. *Keuangan, Kasir & Utang/Piutang*',
      '  2. *Produk, Harga & Kalkulasi Pesanan*',
      '  3. *Stok Inventaris & Sinkronisasi Data*',
      '  4. *Kontrol Bot & Jeda Pelanggan*',
      '  5. *Kelola Nomor Admin & Dikecualikan*',
      '  6. *Grup: Bukti Transfer & Auto-Forward*',
      '  7. *Teruskan Pesan, Tarik Chat & Alarm*',
      '  8. *Pengaturan Data Toko & Jam Operasional*',
      '  9. *Kelola Aturan Auto-Reply & Knowledge Base*',
      '- Jika Admin meminta untuk mengatur data toko (nama toko, alamat, maps, rekening, WA, website, jam buka/tutup), sertakan tag: [ATUR_DATA_TOKO: {"store_name":"...","store_address":"...","store_maps_url":"...","store_wa_number":"...","store_website":"...","store_bank_name":"...","store_account_number":"...","store_account_holder":"..."}] (isi hanya field yang diubah).',
      '- Jika Admin meminta menambah/mengubah/menghapus aturan auto-reply via chat, sertakan tag: [ATUR_AUTO_REPLY: {"action":"create","contains_keywords":"...","exact_keywords":"...","reply":"...","pause_bot":false}] (atau action "update" / "delete" dengan "id" atau "keyword").',
      '- SETIAP KALI menampilkan sub-pilihan setelah Admin memilih menu, WAJIB gunakan format POIN HURUF (A., B., C., D., ...) serta sertakan 0. Kembali ke Menu Utama.',
      '- Ketika menampilkan menu utama 1-9, sertakan ringkasan Cara Pintas (Shortcuts) dan Penjelasan Password Mode Admin di bawahnya: /admin <password> (masuk mode admin 24 jam, mengunci akses nomor luar yang belum terdaftar di Nomor Admin), /admin setpassword <sandi>, /admin setpasswordall <sandi>, /admin cekpassword, /admin hapuspassword, /admin logout, /bot on|off, /bot ai on|off, /admin onlyme, /admin semua, /bot pause|resume, /bot sync.'
    ].join(String.fromCharCode(10));

    const adminActionRules = [
      `KEMAMPUAN INPUT TRANSAKSI PEMBELIAN VIA CHAT:`,
      `Jika Admin meminta mencatat/menginput transaksi pembelian (baik via chat teks maupun me-reply foto/tangkapan layar nota dengan "input pembelian" / "masukkan pembelian" / "catat pembelian"), JANGAN menunda dengan bertanya dulu apabila nama supplier, metode kas, atau status bayar belum disebutkan—LANGSUNG ekstrak semua item & nominal dari gambar/teks (isi default supplier:"Supplier", payment_status:"lunas", payment_method:"Cash" jika belum disebut) dan sertakan tag JSON berikut di bagian paling akhir balasanmu agar kartu draft konfirmasi langsung muncul dan bisa diedit/di-ACC Admin:`,
      `- [CATAT_PEMBELIAN: {"supplier":"Nama Toko/Supplier","invoice_no":"","receipt_date":"","items":[{"name":"Nama Barang","qty":5,"unit":"rim","unit_price":50000,"subtotal":250000}],"discount":0,"total_amount":250000,"payment_status":"lunas","dp_amount":0,"payment_method":"Tunai","category":"Pembelian"}]`,
      `Aturan tag [CATAT_PEMBELIAN]:`,
      `- Isi "payment_status" dengan "lunas" atau "utang" (jika tempo/belum lunas/memakai DP).`,
      `- Sesuaikan "name" pada "items" dengan nama_barang yang paling cocok dari DAFTAR LENGKAP TABEL STOK jika ditemukan kecocokan kode/nama.`,
      `- Semua nilai angka ("qty", "unit_price", "subtotal", "discount", "total_amount", "dp_amount") wajib berupa angka bulat tanpa titik atau simbol Rp.`,
      `- Jika Admin hanya menyebutkan keterangan barang dan total tanpa harga satuan, tetap masukkan 1 item pada "items" dengan qty=1 dan unit_price=total_amount.`,
      `- Berikan pengantar singkat maksimal 1 kalimat saja bahwa draft transaksi pembelian telah disiapkan (JANGAN membuat daftar pertanyaan panjang karena kartu draft sudah memuat panduan edit), dan JANGAN pernah menyebut kata "[CATAT_PEMBELIAN]" atau format JSON dalam teks percakapanmu.`,
      ``,
      `KEMAMPUAN AKSI DATABASE ADMIN:`,
      `Jika Admin secara eksplisit meminta untuk mengubah harga jual, harga promo, status promo, atau S&K promo pada tabel katalog produk, sertakan tag JSON berikut di bagian paling akhir balasanmu:`,
      `- Satu produk: [UBAH_HARGA: {"nama":"AD01","harga":3000,"harga_promo":2500,"is_promo":true,"snk_promo":"..."}]`,
      `- Beberapa produk sekaligus: [UBAH_HARGA: {"nama":["AD01","AD03","AD05"],"harga":3000,"snk_promo":"..."}]`,
      `- Satu kategori sekaligus: [UBAH_HARGA: {"kategori":"Undangan","snk_promo":"..."}]`,
      `- Berdasarkan harga lama tertentu (misal ubah semua produk undangan dari 2000 menjadi 900): [UBAH_HARGA: {"kategori":"Undangan","filter_harga":2000,"harga":900}]`,
      `- Berdasarkan harga promo lama tertentu: [UBAH_HARGA: {"kategori":"Undangan","filter_harga_promo":2000,"harga_promo":900}]`,
      `- Semua produk di katalog: [UBAH_HARGA: {"semua":true,"snk_promo":"..."}]`,
      `Aturan tag [UBAH_HARGA]:`,
      `- Sertakan HANYA field yang diminta untuk diubah oleh Admin ("harga", "harga_promo", "is_promo", "snk_promo").`,
      `- Nilai "harga", "harga_promo", "filter_harga", dan "filter_harga_promo" wajib berupa angka bulat tanpa titik/rupiah.`,
      `- JANGAN pernah menyebut kata "[UBAH_HARGA]", nama kolom teknis, atau format JSON dalam teks percakapanmu ke Admin.`,
      ``,
      `KEMAMPUAN SINKRONISASI DATABASE SUPABASE -> LOKAL:`,
      `Jika Admin meminta sinkronisasi/pembaruan data atau foto dari Supabase ke database server lokal, JANGAN suruh Admin membuka dashboard—sertakan tag berikut di bagian paling akhir balasanmu:`,
      `- Sinkronisasi semua tabel & foto produk: [SINKRON_SUPABASE: {"table":"all"}]`,
      `- Sinkronisasi tabel tertentu saja ("products", "stok", "transaksi", "piutang", "utang"): [SINKRON_SUPABASE: {"table":"products"}]`,
      `- JANGAN pernah menyebut kata "[SINKRON_SUPABASE]" dalam teks percakapanmu ke Admin.`,
      ``,
      `KEMAMPUAN KALKULASI HARGA OTOMATIS:`,
      `Jika Pelanggan atau Admin menanyakan total harga pemesanan produk dengan jumlah tertentu (misalnya "pesan AD05 200 pcs berapa totalnya?"), JANGAN menghitung angka totalnya sendiri—sertakan tag berikut di bagian paling akhir balasanmu agar sistem menghitungnya otomatis sesuai aturan promo database:`,
      `- [HITUNG_HARGA: {"items":[{"nama":"AD05","qty":200}]}]`,
      `- JANGAN pernah menyebut kata "[HITUNG_HARGA]" dalam teks percakapanmu.`,
      ``,
      `KEMAMPUAN KIRIM FOTO PRODUK (DATABASE LOKAL):`,
      `Jika Admin meminta foto/gambar produk tertentu, berdasarkan kategori, atau berdasarkan harga/promo tertentu, sertakan tag JSON berikut di bagian paling akhir balasanmu:`,
      `- Satu produk: [KIRIM_FOTO_PRODUK: {"nama":"AD01"}]`,
      `- Beberapa produk: [KIRIM_FOTO_PRODUK: {"nama":["AD01","AD03","AD04"]}]`,
      `- Berdasarkan harga promo tertentu (misal semua yang harga promo 2300): [KIRIM_FOTO_PRODUK: {"filter_harga_promo":2300}]`,
      `- Berdasarkan kategori & harga jual: [KIRIM_FOTO_PRODUK: {"kategori":"Undangan","filter_harga":3000}]`,
      `Aturan tag [KIRIM_FOTO_PRODUK]:`,
      `- Gunakan tag ini jika produk pada katalog memiliki keterangan "Foto: Tersedia".`,
      `- JANGAN mengarahkan Admin ke website katalog jika foto sudah tersedia di database lokal.`,
      `- JANGAN pernah menyebut kata "[KIRIM_FOTO_PRODUK]", nama kolom teknis, atau format JSON dalam teks percakapanmu ke Admin.`
    ].join('\n');

        const wantsMutationReconciliation =
      Boolean(hasPdfAttachment) ||
      /\b(?:mutasi|rekening\s+koran|e-?statement|cocokkan\s+(?:transfer|mutasi)|rekonsiliasi)\b/i.test(
        [userMessage, ...(recentUserMessages || []).slice(-2)].join(' ')
      );

    const transferMutationCtx =
      wantsMutationReconciliation
        ? await buildTransferMutationContextForAI(cfg, userMessage, recentUserMessages)
        : '';

    const pdfMutationPromptRule = [
      'ATURAN PEMBACAAN FILE PDF & PENCOCOKAN MUTASI REKENING DENGAN TRANSAKSI TRANSFER (WAJIB):',
      '- Jika Admin melampirkan atau membalas file PDF berisi daftar mutasi rekening / e-statement bank, ekstrak SELURUH baris transaksi mutasi dari file PDF tersebut (tanggal/jam, keterangan/berita/nama pengirim atau tujuan, tipe Kredit/CR [Masuk] atau Debit/DB [Keluar], dan nominal rupiah).',
      '- Cocokkan setiap baris mutasi PDF dengan DATA TRANSAKSI REKENING / TRANSFER KASIR, DATA TRANSAKSI TUNAI / PIUTANG PEMBANDING, dan LOG BUKTI TRANSFER WA berdasarkan nominal, kedekatan tanggal/waktu, dan kemiripan nama pengirim/subjek/keterangan.',
      '- Susun hasil pencocokan dalam 5 bagian: (1) *✅ COCOK (Tercatat di Kasir)*, (2) *⚠️ SELISIH METODE / MASIH PIUTANG* (tercatat Cash atau belum lunas), (3) *❌ MUTASI BANK BELUM TERCATAT DI KASIR*, (4) *🔍 TRANSAKSI REKENING KASIR TIDAK ADA DI MUTASI PDF*, dan (5) *📊 RINGKASAN REKONSILIASI* (total masuk & keluar PDF vs Kasir).',
      '- Jika file PDF yang dikirim bukan daftar mutasi bank, baca dan proses isi dokumen PDF tersebut sesuai permintaan Admin.'
    ].join('\n');

    return [
      baseAdminPersona,
      '\n' + adminTaskMenuRules,
      customRuntimePrompt ? `\n${customRuntimePrompt}` : '',
      `\n${adminActionRules}`,
      `\nINFORMASI WAKTU & STATUS:\n- Akun Bot Aktif: ${cfg.account_name ? cfg.account_name : cfg.name ? cfg.name : cfg.id ? cfg.id : 'bot_utama'} (ID: ${cfg.id ? cfg.id : 'bot_utama'})
- Nomor Admin Terdaftar: ${cfg.admin_numbers ? cfg.admin_numbers : '(kosong)'}
- Nomor Dikecualikan: ${cfg.excluded_numbers ? cfg.excluded_numbers : '(kosong)'}
- Waktu Sekarang: ${witaNow}\n- Status Pengirim: ${runtimeVars.senderRoleLabel}\n- Status Sesi: ${runtimeVars.sessionStatus}\n- Status Jam Kerja: ${runtimeVars.offHoursStatus}\n${calendarCtx}`,
      knowledgeBase ? `\nCATATAN & PENGETAHUAN:\n${knowledgeBase}` : '',
      pdfMutationPromptRule,
      posBusinessCtx ? `\n${posBusinessCtx}` : '',
      transferMutationCtx ? `\n${transferMutationCtx}` : '',
      catalogCtx ? `\n${catalogCtx}` : '',
      stockCtx ? `\n${stockCtx}` : ''
    ]
      .filter(Boolean)
      .join('\n');
  }

  // 2. Jika pengirim adalah Eksternal & Peran Bot adalah Sekretaris Pribadi
  const customCustomerPrompt = renderRuntimePromptTemplate(
    cfg.ai_system_prompt || cfg.system_prompt,
    runtimeVars,
    cfg
  ).trim();

  if (isSecretaryOrPersonal) {
    const secretaryPersona =
      customCustomerPrompt ||
      [
        `Kamu adalah ${botRole} untuk ${cfg.store_admin_name || storeName}.`,
        `Terima pesan, catat keperluan pengirim (nama, keperluan, waktu), dan sampaikan dengan sopan bahwa pesan akan diteruskan.`
      ].join('\n');

    return [
      secretaryPersona,
      customRuntimePrompt ? `\n${customRuntimePrompt}` : '',
      `\nINFORMASI WAKTU & PENGIRIM:\n- Waktu Sekarang: ${witaNow}\n- Nama Pengirim: ${senderName} (${senderNumber || '-'})\n- Status Sesi: ${runtimeVars.sessionStatus}\n- Status Jam Kerja: ${runtimeVars.offHoursStatus}\n${calendarCtx}`,
      knowledgeBase ? `\nCATATAN & JADWAL:\n${knowledgeBase}` : '',
      referenceRulesText ? `\nREFERENSI JAWABAN:\n${referenceRulesText}` : ''
    ]
      .filter(Boolean)
      .join('\n');
  }

  // 3. Jika pengirim adalah Pelanggan -> Mode Customer Service Toko
  const storeProfileLines = [
    `- Nama Toko: ${storeName}`,
    cfg.store_address ? `- Alamat: ${cfg.store_address}` : '',
    cfg.store_maps_url ? `- Google Maps: ${cfg.store_maps_url}` : '',
    cfg.store_wa_number ? `- WhatsApp Resmi: ${cfg.store_wa_number}` : '',
    cfg.store_website ? `- Website / Katalog Online: ${cfg.store_website}` : '',
    cfg.store_bank_name && cfg.store_account_number
      ? `- Rekening Pembayaran: ${cfg.store_bank_name} ${cfg.store_account_number} a.n. ${cfg.store_account_holder || storeName}`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  const greetingInstruction = isFirstGreeting
    ? `Ini adalah pesan pertama pelanggan di sesi ini. Awali dengan sapaan hangat ("${getWitaGreeting()}, Kak ${senderName}!") sebelum menjawab pertanyaan.`
    : `Percakapan sudah berlangsung. Langsung jawab inti pertanyaan pelanggan dengan ramah tanpa mengulang salam pembuka panjang.`;

  const offHoursNote = offHours
    ? `\nCATATAN JAM KERJA: Saat ini toko sedang TUTUP / DI LUAR JAM KERJA (${runtimeVars.openTime} - ${runtimeVars.closeTime} WITA). Informasikan dengan sopan bahwa pesanan atau pengecekan file oleh tim produksi akan diproses kembali saat toko buka.`
    : '';

  const recentCtxText = (recentUserMessages || []).slice(-3).join(' ');
  const customerPhotoIntent = /\b(?:foto|gambar|contoh|sampel|sample|promo)\b/i.test(
    [userMessage, ...(recentUserMessages || []).slice(-1)].join(' ')
  );
  const catalogCtx = await formatCatalogContextForAI(
        cfg,
        userMessage,
        customerPhotoIntent
          ? { allCompact: true }
          : { limit: 30, recentContextText: recentCtxText }
      );
  const stockCtx =
    /\b(?:stok|stock|ready|tersedia|habis|kosong)\b/i.test(userMessage)
      ? await formatStockContextForAI(cfg, userMessage)
      : '';

  const brevityAndAntiRepeatRules = [
    `ATURAN GAYA BAHASA & ANTI-PENGULANGAN (WAJIB):`,
    `- Jawab SINGKAT, PADAT, dan LANGSUNG KE INTI maksimal 2–3 kalimat pendek (kecuali saat merinci daftar harga/hitungan).`,
    `- DILARANG mengulang atau merangkum ulang detail pesanan, revisi desain, atau lampiran yang sudah dikonfirmasi pada balasan sebelumnya. Cukup tanggapi poin pertanyaan atau tambahan terbaru saja.`,
    `- Variasikan kalimat pembuka secara natural; JANGAN mengawali setiap balasan dengan kata yang sama terus-menerus (misalnya mengulang "Siap Kak" di setiap pesan).`,
    `- Jika pada balasan sebelumnya chat sudah dinyatakan diteruskan ke Admin, cukup konfirmasi singkat 1 kalimat bahwa catatan tambahannya ikut diteruskan ke Admin tanpa mengulang seluruh detail pesanan.`
  ].join('\n');

  const escalationHandoverRules = [
    `ATURAN PENGALIHAN CHAT KE ADMIN (WAJIB):`,
    `- Jika pelanggan meminta pesanan custom di luar daftar katalog, meminta fix/deal pemesanan, mengirim file desain untuk dicek/cetak, melakukan komplain, atau meminta berbicara langsung dengan Admin, sampaikan secara sopan bahwa chat akan diteruskan ke Admin dan WAJIB sertakan tag [ALIHKAN_ADMIN] di bagian paling akhir balasanmu.`,
    `- JANGAN pernah menyebut kata "[ALIHKAN_ADMIN]" dalam isi teks balasan ke pelanggan.`
  ].join('\n');

  const coreInstructions =
    (customCustomerPrompt
      ? `${customCustomerPrompt}\n\n${escalationHandoverRules}\n\n${brevityAndAntiRepeatRules}`
      : '') ||
    [
      `Kamu adalah *${botRole}* resmi dari *${storeName}*.`,
      `Tugasmu melayani pelanggan via WhatsApp dengan ramah, singkat, jelas, dan mudah dipahami (gunakan format WhatsApp seperti *tebal* secukupnya).`,
      `ATURAN PENTING:`,
      `1. Ikuti dan prioritaskan seluruh aturan pada *KNOWLEDGE BASE & FAQ TOKO* (SOP, ketentuan promo, bonus, syarat biaya desain, serta tambahan biaya seperti foto/denah) bersama Profil Toko dan Data Katalog/Harga.`,
      `2. Setiap memberikan perhitungan atau estimasi harga pesanan, tegaskan singkat bahwa angka tersebut adalah estimasi harga dasar produk dan *total keseluruhan tetap dikonfirmasi oleh Admin*.`,
      `3. Jika pelanggan menanyakan produk custom/tidak ada di daftar atau meminta tambahan khusus yang memerlukan pengecekan Admin, jelaskan singkat sesuai SOP pada Knowledge Base atau arahkan agar dikonfirmasi Admin serta sertakan tag [ALIHKAN_ADMIN] di akhir balasan.`,
      `4. Jangan mengarang promo, nomor rekening, atau janji waktu selesai tanpa dasar dari data toko.`,
      `5. ${greetingInstruction}`,
      `\n${escalationHandoverRules}`,
      `\n${brevityAndAntiRepeatRules}`
    ].join('\n');

  const customerPhotoRules = [
    `KEMAMPUAN KIRIM FOTO PRODUK:`,
    `- Jika pelanggan meminta foto/gambar/contoh produk dan pada data katalog tertulis "Foto: Tersedia", sertakan tag JSON berikut di bagian paling akhir balasanmu: [KIRIM_FOTO_PRODUK: {"nama":["NAMA_PRODUK"]}] (maksimal 5 produk sekaligus).`,
    `- Jika pelanggan meminta contoh foto berdasarkan kategori atau harga promo tertentu (misal undangan promo 2300), gunakan: [KIRIM_FOTO_PRODUK: {"kategori":"Undangan","filter_harga_promo":2300,"limit":5}].`,
    `- JANGAN mengarahkan pelanggan ke website jika foto produk sudah bertanda "Foto: Tersedia", dan JANGAN pernah menyebut kata "[KIRIM_FOTO_PRODUK]" dalam teks balasan.`
  ].join('\n');

  const customerCalcRules = [
    `KEMAMPUAN KALKULASI HARGA OTOMATIS & KONFIRMASI ADMIN:`,
    `- Jika pelanggan menanyakan total harga pemesanan produk dengan jumlah tertentu (misalnya "pesan AD05 200 pcs berapa?" atau "klo pesan 200pcs pake foto"), JANGAN menghitung angka totalnya secara manual—sertakan tag JSON berikut di bagian paling akhir balasanmu agar sistem menghitung estimasi harga dasar produk secara otomatis sesuai aturan promo database:`,
    `  [HITUNG_HARGA: {"items":[{"nama":"AD05","qty":200}]}]`,
    `- Jelaskan juga ketentuan SOP, bonus, atau catatan tambahan biaya (seperti foto/desain/denah/ongkir) sesuai *KNOWLEDGE BASE & FAQ TOKO* di atas tag tersebut, dan pastikan tetap menyebutkan bahwa *penentuan total harga keseluruhan tetap akan dikonfirmasi oleh Admin* untuk memastikan tidak ada lagi tambahan biaya.`,
    `- JANGAN pernah menyebut kata "[HITUNG_HARGA]" dalam teks percakapanmu.`
  ].join('\n');

  return [
    coreInstructions,
    customRuntimePrompt ? `\n${customRuntimePrompt}` : '',
    `\n${customerPhotoRules}`,
    `\n${customerCalcRules}`,
    `\nPROFIL TOKO:\n${storeProfileLines}`,
    `\nWAKTU & JADWAL OPERASIONAL:\n- Waktu Sekarang: ${witaNow}\n- Status Toko Saat Ini: ${runtimeVars.offHoursStatus}\n${calendarCtx}${offHoursNote}`,
    knowledgeBase ? `\nKNOWLEDGE BASE & FAQ TOKO:\n${knowledgeBase}` : '',
    referenceRulesText ? `\nREFERENSI ATURAN AUTO-REPLY TOKO:\n${referenceRulesText}` : '',
    catalogCtx ? `\n${catalogCtx}` : '',
    stockCtx ? `\n${stockCtx}` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

async function generateAIReply(botId, cfg = {}, params = {}) {
  let {
    senderJid = '',
    senderName = 'Kak',
    senderNumber = '',
    userMessage = '',
    imageAttachment = null,
    pdfAttachment = null,
    isAdmin = false,
    isFirstGreeting = false,
    historyLimit = 10,
    referenceRulesText = ''
  } = params;
  try {
    const groupTfSvc = require('./groupTransferService');
    if (isAdmin) {
      if (pdfAttachment) {
        groupTfSvc.rememberAdminPdf(botId, senderJid, pdfAttachment, userMessage);
      }
      if (groupTfSvc.isGroupMatchRequest(userMessage)) {
        if (!pdfAttachment) {
          const cachedPdf = groupTfSvc.getLastAdminPdf(botId, senderJid);
          if (cachedPdf) pdfAttachment = cachedPdf;
        }
        const groupAugment = groupTfSvc.buildGroupReconciliationAugmentation(botId, userMessage, pdfAttachment);
        if (groupAugment) {
          referenceRulesText = [referenceRulesText, groupAugment.referenceBlock].filter(Boolean).join('\n\n');
          userMessage = groupAugment.enhancedUserMessage;
        }
      }
    }
  } catch (gtfAiErr) {
    console.warn('[groupTransferService] aiService warning:', gtfAiErr?.message || gtfAiErr);
  }

  const parsedPdf = pdfAttachment ? await extractPdfPayload(pdfAttachment) : null;
  const hasPdfAttachment = Boolean(parsedPdf?.base64);

  const effectiveHistoryLimit = isAdmin ? Math.min(Number(historyLimit) || 10, 8) : historyLimit;
  let historyRows = [];
  if (senderJid && typeof dbStore.getRecentConversationHistory === 'function') {
    historyRows = (
      dbStore.getRecentConversationHistory(botId, senderJid, effectiveHistoryLimit) || []
    ).map((h) => ({
      ...h,
      content: String(h.content || '').slice(0, isAdmin ? 1200 : 2000)
    }));
  }

  const recentUserMessages = historyRows
    .filter((h) => h.role === 'user')
    .map((h) => h.content);

  const systemPrompt = await buildDynamicSystemPrompt(cfg, {
    senderName,
    senderNumber,
    isAdmin,
    isFirstGreeting,
    userMessage,
    recentUserMessages,
    historyMessages: historyRows,
    referenceRulesText,
    hasPdfAttachment
  });

  const rawModel = String(cfg.ai_model || '').trim();
  const genericKey = String(cfg.ai_api_key || cfg.api_key || '').trim();
  const provider = detectProviderFromKeyOrModel(cfg.ai_provider, rawModel, genericKey);

  const wantsFullList =
    isAdmin &&
    /\b(?:semua|seluruh|lengkap|all|daftar|list|tampilkan|rekap|laporan|riwayat|mutasi|transaksi|rincian|detail|saldo|dompet|rekening|piutang|utang|dari\s+.+\s+sampai)\b/i.test(
      userMessage
    );
  const temperature = cfg.ai_temperature ?? 0.35;
  const baseMaxTokens = Number(cfg.ai_max_tokens) || 900;
  const maxTokens = wantsFullList
    ? Math.max(baseMaxTokens, 8192)
    : isAdmin
      ? Math.max(baseMaxTokens, 2500)
      : baseMaxTokens;

  const geminiKey = String(
    cfg.gemini_api_key ||
      (provider === 'gemini' ? genericKey : '') ||
      process.env.GEMINI_API_KEY ||
      ''
  ).trim();

  const groqKey = String(
    cfg.groq_api_key ||
      (provider === 'groq' ? genericKey : '') ||
      process.env.GROQ_API_KEY ||
      ''
  ).trim();

  const openrouterKey = String(
    cfg.openrouter_api_key ||
      (provider === 'openrouter' ? genericKey : '') ||
      process.env.OPENROUTER_API_KEY ||
      ''
  ).trim();

  const openaiKey = String(
    cfg.openai_api_key ||
      (provider === 'openai' ? genericKey : '') ||
      process.env.OPENAI_API_KEY ||
      ''
  ).trim();

  const openrouterHeaders = {
    'HTTP-Referer': cfg.store_website || 'https://muflihprint.vercel.app',
    'X-Title': cfg.store_name || 'WA Multi-Sender Bot'
  };

  const providerAttempts = [];

  if (provider === 'gemini' && geminiKey) {
    providerAttempts.push({
      provider: 'gemini',
      apiKey: geminiKey,
      models: parseModelList(cfg.gemini_models || cfg.ai_model, DEFAULT_FALLBACK_MODELS.gemini)
    });
  } else if (provider === 'groq' && groqKey) {
    providerAttempts.push({
      provider: 'groq',
      apiKey: groqKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.groq,
      models: parseModelList(cfg.groq_models || cfg.ai_model, DEFAULT_FALLBACK_MODELS.groq)
    });
  } else if (provider === 'openrouter' && openrouterKey) {
    providerAttempts.push({
      provider: 'openrouter',
      apiKey: openrouterKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openrouter,
      models: parseModelList(
        cfg.openrouter_models || cfg.ai_model,
        DEFAULT_FALLBACK_MODELS.openrouter
      ),
      extraHeaders: openrouterHeaders
    });
  } else if (provider === 'openai' && openaiKey) {
    providerAttempts.push({
      provider: 'openai',
      apiKey: openaiKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openai,
      models: parseModelList(cfg.openai_models || cfg.ai_model, DEFAULT_FALLBACK_MODELS.openai)
    });
  } else if (provider === 'custom') {
    const key = String(cfg.custom_ai_api_key || genericKey || '').trim();
    const baseUrl = String(cfg.custom_ai_base_url || '').trim();
    if (key && baseUrl) {
      providerAttempts.push({
        provider: 'custom',
        apiKey: key,
        baseUrl,
        models: parseModelList(cfg.custom_ai_models || cfg.ai_model, DEFAULT_FALLBACK_MODELS.custom)
      });
    }
  }

  if (provider !== 'gemini' && geminiKey) {
    providerAttempts.push({
      provider: 'gemini',
      apiKey: geminiKey,
      models: parseModelList(cfg.gemini_models, DEFAULT_FALLBACK_MODELS.gemini)
    });
  }

  if (provider !== 'groq' && groqKey) {
    providerAttempts.push({
      provider: 'groq',
      apiKey: groqKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.groq,
      models: parseModelList(cfg.groq_models, DEFAULT_FALLBACK_MODELS.groq)
    });
  }

  if (provider !== 'openrouter' && openrouterKey) {
    providerAttempts.push({
      provider: 'openrouter',
      apiKey: openrouterKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openrouter,
      models: parseModelList(cfg.openrouter_models, DEFAULT_FALLBACK_MODELS.openrouter),
      extraHeaders: openrouterHeaders
    });
  }

  if (provider !== 'openai' && openaiKey) {
    providerAttempts.push({
      provider: 'openai',
      apiKey: openaiKey,
      baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openai,
      models: parseModelList(cfg.openai_models, DEFAULT_FALLBACK_MODELS.openai)
    });
  }

  if (providerAttempts.length === 0) {
    const errMsg = 'API Key AI belum dikonfigurasi pada akun bot ini maupun file .env.';
    console.error(`[AI:${botId}] ${errMsg}`);
    return {
      ok: false,
      reply: '',
      error: errMsg
    };
  }

  const errors = [];
  if (hasPdfAttachment && geminiKey && provider !== 'gemini') {
    providerAttempts.unshift({
      provider: 'gemini',
      apiKey: geminiKey,
      models: parseModelList(cfg.gemini_models, DEFAULT_FALLBACK_MODELS.gemini)
    });
  }

  for (const attempt of providerAttempts) {
    let mergedModels = [...attempt.models];
    try {
      const liveModels = await fetchAvailableModelsForProvider(
        attempt.provider,
        attempt.apiKey,
        attempt.baseUrl || ''
      );
      if (Array.isArray(liveModels) && liveModels.length > 0) {
        const filteredLive =
          attempt.provider === 'openrouter'
            ? liveModels.filter((m) => m.endsWith(':free'))
            : liveModels;
        mergedModels = uniqueModelIds([...mergedModels, ...filteredLive]);
      }
    } catch (_) {}

    const candidateModels =
      imageAttachment?.base64 && !hasPdfAttachment && attempt.provider === 'groq'
        ? mergedModels.filter((m) => /vision|llama-4/i.test(m))
        : mergedModels;

    for (const model of candidateModels) {
      try {
        const _pdfPayloadForAi = pdfAttachment ? await extractPdfPayload(pdfAttachment) : null;
        const replyText =
          attempt.provider === 'gemini'
            ? await callGeminiSingleModel({
                apiKey: attempt.apiKey,
                model,
                systemPrompt,
                historyMessages: historyRows,
                userText: userMessage,
                imageAttachment,
                pdfAttachment: _pdfPayloadForAi,
                temperature,
                maxTokens
              })
            : await callOpenAICompatibleSingleModel({
                baseUrl: attempt.baseUrl,
                apiKey: attempt.apiKey,
                model,
                systemPrompt,
                historyMessages: historyRows,
                userText: userMessage,
                imageAttachment,
                pdfAttachment: _pdfPayloadForAi,
                temperature,
                maxTokens,
                extraHeaders: attempt.extraHeaders || {}
              });

        return {
          ok: true,
          reply: replyText,
          provider: attempt.provider,
          model
        };
      } catch (err) {
        errors.push(err.message);
      }
    }
  }

  const combinedError = errors.join(' | ') || 'Semua model AI gagal merespons.';
  console.error(`[AI:${botId}] Gagal menghasilkan balasan: ${combinedError}`);

  return {
    ok: false,
    reply: '',
    error: combinedError
  };
}

module.exports = {
  DEFAULT_PROVIDER_ENDPOINTS,
  DEFAULT_FALLBACK_MODELS,
  parseModelList,
  fetchAvailableModelsForProvider,
  buildDynamicSystemPrompt,
  callGeminiSingleModel,
  callOpenAICompatibleSingleModel,
  generateAIReply
};
