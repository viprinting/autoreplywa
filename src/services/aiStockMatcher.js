const dbStore = require('../../database');
const {
  isSupabaseConfigured,
  syncSupabaseTableToLocal
} = require('./supabaseService');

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

module.exports = {
  loadAllStockRowsForBot,
  buildSmartStockContextForAI
};
