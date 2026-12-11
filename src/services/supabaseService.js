// [PATCHED: DETERMINISTIC-POS-FINANCE]
const POS_FINANCE_SYNC_COOLDOWN_MS = 15 * 1000;
let _lastPosFinanceSyncAt = 0;
let _ongoingPosFinanceSync = null;

function _clearPosRecapCacheSafe() {
  try {
    if (typeof posRecapCache === 'undefined' || !posRecapCache) return;
    if (typeof posRecapCache.clear === 'function') {
      posRecapCache.clear();
      return;
    }
    if (typeof posRecapCache === 'object') {
      for (const k of Object.keys(posRecapCache)) {
        const val = posRecapCache[k];
        if (typeof val === 'function') continue;
        if (val && typeof val.clear === 'function') {
          val.clear();
        } else {
          delete posRecapCache[k];
        }
      }
    }
  } catch (_) {}
}

async function syncPosFinanceTablesIfNeeded(cfgOrId = {}, force = false) {
  const now = Date.now();
  if (!force && now - _lastPosFinanceSyncAt < POS_FINANCE_SYNC_COOLDOWN_MS) return;
  if (_ongoingPosFinanceSync) return _ongoingPosFinanceSync;

  _ongoingPosFinanceSync = (async () => {
    try {
      if (typeof syncSupabaseTableToLocal === 'function') {
        for (const tbl of ['transaksi', 'piutang', 'utang']) {
          await syncSupabaseTableToLocal(cfgOrId, tbl);
        }
      }
      _clearPosRecapCacheSafe();
      _lastPosFinanceSyncAt = Date.now();
    } catch (err) {
      console.error('[POS Auto-Sync] Gagal sinkronisasi:', err.message);
    } finally {
      _ongoingPosFinanceSync = null;
    }
  })();

  return _ongoingPosFinanceSync;
}

function _getWitaDateString() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function _getLocalSqliteDb() {
  if (typeof db !== 'undefined' && db && typeof db.prepare === 'function') return db;
  if (typeof dbStore !== 'undefined' && dbStore) {
    if (dbStore.db && typeof dbStore.db.prepare === 'function') return dbStore.db;
    if (typeof dbStore.getDb === 'function') {
      const d = dbStore.getDb();
      if (d && typeof d.prepare === 'function') return d;
    }
  }
  return null;
}

function _queryLocalMirrorTable(sqliteDb, tableName, mirrorBotId = '') {
  if (!sqliteDb) return [];
  const exists = sqliteDb
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
    .get(tableName);
  if (!exists) return [];

  const cols = sqliteDb.prepare(`PRAGMA table_info(${tableName})`).all();
  const hasBotId = Array.isArray(cols) && cols.some((c) => c.name === 'bot_id');
  if (hasBotId && mirrorBotId) {
    return sqliteDb.prepare(`SELECT * FROM ${tableName} WHERE bot_id = ?`).all(mirrorBotId);
  }
  return sqliteDb.prepare(`SELECT * FROM ${tableName}`).all();
}



function _normalizeAccountLabel(rawAccount, storeHint = '') {
  const val = String(rawAccount || '').trim();
  if (!val) return '';
  if (typeof normalizeKasirWallet === 'function') {
    const mapped = normalizeKasirWallet(val, storeHint);
    if (mapped) return mapped;
  }
  const low = val.toLowerCase();
  if (low.includes('vi')) return 'Cash Vi Printing';
  if (low.includes('muflih')) { const hintUpper = (typeof storeHint !== 'undefined' ? String(storeHint || '') : '').toUpperCase(); if (hintUpper.includes('VI')) return 'Cash Vi Printing'; if (hintUpper.includes('MUFLIH')) return 'Cash Muflih Print'; return (typeof storeHint !== 'undefined' && storeHint) ? `Cash ${storeHint}` : 'Cash'; }
  if (low.includes('rek') || low.includes('bank') || low.includes('bca') || low.includes('bsi') || low.includes('qris') || low.includes('transfer')) {
    return 'Rekening';
  }
  if (low.includes('bendahara')) return 'Kas Bendahara';
  if (low.includes('cash') || low.includes('tunai') || low.includes('kas')) {
    return String(storeHint || '').toUpperCase().includes('VI') ? 'Cash Vi Printing' : 'Cash Muflih Print';
  }
  return val;
}

function _isTransferMutationRow(row = {}) {
  const kode = String(row.id || row.kode || row.no_transaksi || row.id_transaksi || '').trim().toUpperCase();
  const tipe = String(row.tipe || row.jenis || row.type || '').trim().toLowerCase();
  const kategori = String(row.kategori || '').trim().toLowerCase();
  const ket = String(row.keterangan || row.deskripsi || '').trim().toLowerCase();

  if (kode.startsWith('TRF-') || kode.startsWith('TRF_')) return true;

  const transferLabels = new Set([
    'transfer',
    'transfer saldo',
    'transfer_saldo',
    'mutasi',
    'mutasi saldo',
    'mutasi_kas',
    'peralihan',
    'peralihan saldo',
    'pindah_dana',
    'pindah saldo'
  ]);
  if (transferLabels.has(tipe) || transferLabels.has(kategori)) return true;

  if (
    /^(?:transfer|mutasi|peralihan|pindah(?:\s+saldo|\s+dana|\s+kas)?)\s+(?:ke|dari)\s+/i.test(ket) ||
    /\b(?:transfer\s+saldo|peralihan\s+(?:dana|saldo)|pindah\s+(?:dana|saldo|kas)|mutasi\s+(?:antar\s+)?(?:akun|kas|rekening|dompet)|dana\s+dari\s+.+\s*(?:->|\u2192|ke)\s*.+)\b/i.test(ket)
  ) {
    return true;
  }
  return false;
}

function _parseTransferAccountsFromText(ketOrRow = '', detailObj = {}, storeHint = '') {
  const isRowObj = typeof ketOrRow === 'object' && ketOrRow !== null;
  const ket = isRowObj ? (ketOrRow.keterangan || ketOrRow.deskripsi || '') : ketOrRow;
  const rowMetode = isRowObj ? _normalizeAccountLabel(ketOrRow.metode || '', storeHint) : '';
  const rowTipe = isRowObj ? String(ketOrRow.tipe || '').trim().toUpperCase() : '';

  let dari = _normalizeAccountLabel(
    detailObj.dari_akun || detailObj.akun_asal || detailObj.from_account || detailObj.from || '',
    storeHint
  );
  let ke = _normalizeAccountLabel(
    detailObj.ke_akun || detailObj.akun_tujuan || detailObj.to_account || detailObj.to || '',
    storeHint
  );

  const cleanKet = String(ket || '').replace(/\s+/g, ' ').trim();
  if ((!dari || !ke) && cleanKet) {
    const mDariKe = cleanKet.match(/\bdari\s+(.+?)\s+(?:ke|->|\u2192)\s+(.+?)(?:$|[.,;(])/i);
    if (mDariKe) {
      if (!dari) dari = _normalizeAccountLabel(mDariKe[1], storeHint);
      if (!ke) ke = _normalizeAccountLabel(mDariKe[2], storeHint);
    }

    // Pola double-entry kasir: "Transfer ke Cash Muflih Print" (metode = akun asal)
    if (!ke) {
      const mTransferKe = cleanKet.match(/^(?:transfer|mutasi|peralihan|pindah(?:\s+saldo|\s+dana|\s+kas)?)\s+ke\s+(.+?)(?:$|[.,;(])/i);
      if (mTransferKe) {
        ke = _normalizeAccountLabel(mTransferKe[1], storeHint);
        if (!dari && rowMetode) dari = rowMetode;
      }
    }

    // Pola double-entry kasir: "Transfer dari Cash Vi Printing" (metode = akun tujuan)
    if (!dari) {
      const mTransferDari = cleanKet.match(/^(?:transfer|mutasi|peralihan|pindah(?:\s+saldo|\s+dana|\s+kas)?)\s+dari\s+(.+?)(?:$|[.,;(])/i);
      if (mTransferDari) {
        dari = _normalizeAccountLabel(mTransferDari[1], storeHint);
        if (!ke && rowMetode) ke = rowMetode;
      }
    }

    if (!dari || !ke) {
      const mArrow = cleanKet.match(/(?:^|:\s*|-\s*)([a-zA-Z0-9\s]+?)\s*(?:->|\u2192)\s*([a-zA-Z0-9\s]+?)(?:$|[.,;(])/i);
      if (mArrow) {
        if (!dari) dari = _normalizeAccountLabel(mArrow[1], storeHint);
        if (!ke) ke = _normalizeAccountLabel(mArrow[2], storeHint);
      }
    }

    if (!dari || !ke) {
      const walletRx = '(cash(?:\\s+muflih\\s+print|\\s+vi\\s+printing)?|tunai|rekening|bank|bca|bsi|qris|kas\\s+bendahara|bendahara)';
      const mKe = cleanKet.match(new RegExp(`\\b${walletRx}\\s+ke\\s+${walletRx}\\b`, 'i'));
      if (mKe) {
        if (!dari) dari = _normalizeAccountLabel(mKe[1], storeHint);
        if (!ke) ke = _normalizeAccountLabel(mKe[2], storeHint);
      }
    }
  }

  if (rowMetode) {
    if (!dari && rowTipe === 'KELUAR') dari = rowMetode;
    if (!ke && rowTipe === 'MASUK') ke = rowMetode;
  }

  return { dari, ke };
}

function _formatRupiah(amount) {
  const num = Math.round(Number(amount) || 0);
  return `${num < 0 ? '-' : ''}Rp ${Math.abs(num).toLocaleString('id-ID')}`;
}

function _formatSignedRupiah(amount) {
  const num = Math.round(Number(amount) || 0);
  if (num > 0) return `+Rp ${num.toLocaleString('id-ID')}`;
  if (num < 0) return `-Rp ${Math.abs(num).toLocaleString('id-ID')}`;
  return 'Rp 0';
}

function buildDeterministicPosBlockFromLocalDb(contextArg, userMessage = '', recentUserMessages = []) {
  try {
    const sqliteDb = _getLocalSqliteDb();
    if (!sqliteDb) return '';

    const cfg = typeof contextArg === 'object' && contextArg !== null ? getEffectiveBotConfig(contextArg) : {};
    const mirrorBotId = resolveMirrorBot(contextArg);
    const lowerMsg = String(userMessage || '').toLowerCase();
    const wantsAllStores = /\b(?:semua\s+(?:toko|cabang)|gabungan|keseluruhan)\b/.test(lowerMsg);
    const storeFilter = wantsAllStores
      ? ''
      : typeof contextArg === 'string'
        ? contextArg
        : (contextArg?.storeFilter || resolveStoreFilter(cfg));

    const extractedDate = typeof extractTargetDateWita === 'function'
      ? extractTargetDateWita(userMessage, recentUserMessages)
      : '';
    const targetDate = (typeof contextArg === 'object' && contextArg?.targetDate)
      ? String(contextArg.targetDate)
      : (extractedDate || _getWitaDateString());

    const matchStore = (row) => {
      if (!storeFilter) return true;
      const rowStore = String(row.toko || row.cabang || row.store || '').trim();
      if (!rowStore || /^(pusat|semua|all)$/i.test(rowStore)) return true;
      if (typeof matchesStoreFilter === 'function') {
        return matchesStoreFilter(rowStore, storeFilter);
      }
      return rowStore.toLowerCase().includes(String(storeFilter).trim().toLowerCase());
    };

    const allTransaksi = _queryLocalMirrorTable(sqliteDb, 'sb_transaksi', mirrorBotId)
      .filter((r) => !isDeletedTransactionRow(r));

    const dailyTransaksi = allTransaksi.filter((r) => {
      const rawTime = r.waktu || r.tanggal || r.created_at || '';
      const dayStr = typeof getKasirDayOnly === 'function'
        ? getKasirDayOnly(rawTime)
        : String(rawTime).slice(0, 10);
      return dayStr === targetDate;
    });

    let totalPemasukan = 0;
    let totalPengeluaran = 0;
    const mutasiAkun = {
      'Cash Muflih Print': 0,
      'Cash Vi Printing': 0,
      'Rekening': 0,
      'Kas Bendahara': 0
    };

    const addAccountDelta = (akunName, delta) => {
      const label = _normalizeAccountLabel(akunName, storeFilter) || 'Cash Muflih Print';
      if (typeof mutasiAkun[label] !== 'number') mutasiAkun[label] = 0;
      mutasiAkun[label] += delta;
    };

    const rawTransferRows = [];
    const regularTransactions = [];

    for (const row of dailyTransaksi) {
      if (_isTransferMutationRow(row)) {
        rawTransferRows.push(row);
      } else if (matchStore(row)) {
        regularTransactions.push(row);
      }
    }

    for (const row of regularTransactions) {
      const masuk = Math.abs(Number(row.masuk ?? 0) || 0);
      const keluar = Math.abs(Number(row.keluar ?? 0) || 0);
      const fallbackNom = Math.abs(Number(row.nominal ?? row.total ?? row.jumlah ?? 0) || 0);
      const jenis = String(row.tipe || row.jenis || row.kategori || '').trim().toLowerCase();
      const ket = String(row.keterangan || row.deskripsi || '').trim().toLowerCase();
      const akun = _normalizeAccountLabel(
        row.metode || row.akun || row.metode_pembayaran || 'Cash',
        row.toko || row.cabang || storeFilter
      );
      const isRefund = /\b(?:refund|batal|retur)\b/i.test(`${jenis} ${ket}`);

      if (isRefund) {
        if (keluar > 0) addAccountDelta(akun, -keluar);
        if (masuk > 0) addAccountDelta(akun, masuk);
        continue;
      }

      const isExpense =
        (keluar > 0 && masuk === 0) ||
        (masuk === 0 && keluar === 0 && (
          jenis.includes('keluar') ||
          jenis.includes('biaya') ||
          jenis.includes('beban') ||
          jenis.includes('operasional') ||
          jenis.includes('beli') ||
          Number(row.nominal) < 0
        ));

      if (isExpense) {
        const outAmt = keluar > 0 ? keluar : fallbackNom;
        if (outAmt > 0) {
          totalPengeluaran += outAmt;
          addAccountDelta(akun, -outAmt);
        }
      } else {
        const inAmt = masuk > 0 ? masuk : fallbackNom;
        if (inAmt > 0) {
          totalPemasukan += inAmt;
          addAccountDelta(akun, inAmt);
        }
      }
    }

    const normTransfers = rawTransferRows.map((r, idx) => {
      const rawId = String(r.id || r.kode || r.no_transaksi || `TRF-${idx + 1}`).trim();
      const baseCode = rawId.toUpperCase().replace(/[-_](?:OUT|IN|KELUAR|MASUK|DEBIT|KREDIT|1|2)$/i, '');
      const masuk = Math.abs(Number(r.masuk ?? 0) || 0);
      const keluar = Math.abs(Number(r.keluar ?? 0) || 0);
      const nominal = masuk > 0 ? masuk : (keluar > 0 ? keluar : Math.abs(Number(r.nominal ?? r.total ?? r.jumlah ?? 0) || 0));
      const store = String(r.toko || r.cabang || r.store || '').trim();
      const wallet = _normalizeAccountLabel(r.metode || r.akun || r.metode_pembayaran || '', store);
      const ket = String(r.keterangan || r.deskripsi || '').trim();
      const waktu = String(r.waktu || r.tanggal || r.created_at || '').trim();
      const waktuMs = typeof parseKasirTimestampWitaMs === 'function' ? parseKasirTimestampWitaMs(waktu) : Date.parse(waktu);
      const detail = parseJsonSafe(r.detail_json, {});
      return {
        row: r,
        rawId,
        baseCode,
        masuk,
        keluar,
        nominal,
        store,
        wallet,
        ket,
        waktu,
        waktuMs,
        detail
      };
    });

    const groupedByBase = new Map();
    for (const item of normTransfers) {
      const key = item.baseCode || item.rawId;
      if (!groupedByBase.has(key)) groupedByBase.set(key, []);
      groupedByBase.get(key).push(item);
    }

    const pairedEvents = [];
    const singleLegPool = [];

    for (const [, group] of groupedByBase.entries()) {
      if (group.length >= 2) {
        const outLeg = group.find((x) => x.keluar > 0 && x.masuk === 0) || group[0];
        const inLeg = group.find((x) => x !== outLeg && x.masuk > 0) || group[1];
        const parsedText = _parseTransferAccountsFromText(outLeg.ket || inLeg.ket, outLeg.detail, outLeg.store || inLeg.store);
        const dari = outLeg.wallet || parsedText.dari || 'Akun Asal';
        const ke = inLeg.wallet || parsedText.ke || 'Akun Tujuan';
        const nominal = outLeg.nominal || inLeg.nominal;
        pairedEvents.push({
          kode: outLeg.baseCode || outLeg.rawId,
          dari,
          ke,
          nominal,
          waktu: outLeg.waktu || inLeg.waktu,
          keterangan: outLeg.ket || inLeg.ket || `${dari} → ${ke}`,
          stores: [outLeg.store, inLeg.store].filter(Boolean)
        });
      } else {
        singleLegPool.push(group[0]);
      }
    }

    singleLegPool.sort((a, b) => a.waktu.localeCompare(b.waktu) || a.rawId.localeCompare(b.rawId));
    const usedIndices = new Set();

    for (let i = 0; i < singleLegPool.length; i++) {
      if (usedIndices.has(i)) continue;
      const cur = singleLegPool[i];
      const isOut = cur.keluar > 0 && cur.masuk === 0;
      const isIn = cur.masuk > 0 && cur.keluar === 0;

      if (isOut || isIn) {
        let partnerIdx = -1;
        for (let j = i + 1; j < singleLegPool.length; j++) {
          if (usedIndices.has(j)) continue;
          const cand = singleLegPool[j];
          const candIsComplement = isOut ? (cand.masuk > 0 && cand.keluar === 0) : (cand.keluar > 0 && cand.masuk === 0);
          if (!candIsComplement) continue;
          if (cand.nominal !== cur.nominal) continue;

          const timeClose =
            (!Number.isNaN(cur.waktuMs) && !Number.isNaN(cand.waktuMs) && Math.abs(cand.waktuMs - cur.waktuMs) <= 120 * 1000) ||
            (cur.waktu && cand.waktu && cur.waktu.slice(0, 16) === cand.waktu.slice(0, 16));
          if (!timeClose) continue;

          partnerIdx = j;
          break;
        }

        if (partnerIdx !== -1) {
          usedIndices.add(i);
          usedIndices.add(partnerIdx);
          const partner = singleLegPool[partnerIdx];
          const outLeg = isOut ? cur : partner;
          const inLeg = isIn ? cur : partner;
          const parsedText = _parseTransferAccountsFromText(outLeg.ket || inLeg.ket, outLeg.detail, outLeg.store || inLeg.store);
          const dari = outLeg.wallet || parsedText.dari || 'Akun Asal';
          const ke = inLeg.wallet || parsedText.ke || 'Akun Tujuan';
          const kodeLabel = outLeg.rawId === inLeg.rawId ? outLeg.rawId : `${outLeg.rawId} / ${inLeg.rawId}`;

          pairedEvents.push({
            kode: kodeLabel,
            dari,
            ke,
            nominal: outLeg.nominal,
            waktu: outLeg.waktu || inLeg.waktu,
            keterangan: outLeg.ket || inLeg.ket || `${dari} → ${ke}`,
            stores: [outLeg.store, inLeg.store].filter(Boolean)
          });
          continue;
        }
      }

      usedIndices.add(i);
      const parsedText = _parseTransferAccountsFromText(cur.row, cur.detail, cur.store);
      let dari = parsedText.dari;
      let ke = parsedText.ke;

      if (cur.keluar > 0 && cur.masuk === 0) {
        if (!dari && cur.wallet) dari = cur.wallet;
      } else if (cur.masuk > 0 && cur.keluar === 0) {
        if (!ke && cur.wallet) ke = cur.wallet;
      } else if (!dari && cur.wallet) {
        dari = cur.wallet;
      }

      if (!dari) dari = 'Akun Asal';
      if (!ke) ke = 'Akun Tujuan';

      pairedEvents.push({
        kode: cur.rawId,
        dari,
        ke,
        nominal: cur.nominal,
        waktu: cur.waktu,
        keterangan: cur.ket || `${dari} → ${ke}`,
        stores: cur.store ? [cur.store] : []
      });
    }

    const daftarPeralihan = pairedEvents.filter((ev) => {
      if (!storeFilter) return true;
      const sfLow = storeFilter.toLowerCase();
      if (ev.stores.length === 0) return true;
      if (ev.stores.some((s) => /^(pusat|semua|all)$/i.test(s) || matchesStoreFilter(s, storeFilter))) return true;
      if (ev.dari.toLowerCase().includes(sfLow) || ev.ke.toLowerCase().includes(sfLow) || ev.keterangan.toLowerCase().includes(sfLow)) {
        return true;
      }
      return false;
    });

    let totalNominalPeralihan = 0;
    for (const trf of daftarPeralihan) {
      if (trf.nominal > 0) {
        totalNominalPeralihan += trf.nominal;
        if (trf.dari && trf.dari !== 'Akun Asal') addAccountDelta(trf.dari, -trf.nominal);
        if (trf.ke && trf.ke !== 'Akun Tujuan') addAccountDelta(trf.ke, trf.nominal);
      }
    }

    const rawPiutang = _queryLocalMirrorTable(sqliteDb, 'sb_piutang', mirrorBotId)
      .filter((p) => !isDeletedTransactionRow(p));
    const piutangAktif = [];
    const seenPiutangCodes = new Set();

    for (const p of rawPiutang) {
      const total = Number(p.total_tagihan ?? p.total ?? p.nominal ?? 0) || 0;
      const dibayar = Number(p.dp ?? p.dibayar ?? p.terbayar ?? 0) || 0;
      const sisa = p.sisa_piutang !== undefined && p.sisa_piutang !== null
        ? Math.max(0, Number(p.sisa_piutang) || 0)
        : p.sisa !== undefined && p.sisa !== null
          ? Math.max(0, Number(p.sisa) || 0)
          : Math.max(0, total - dibayar);
      const status = String(p.status || '').trim().toLowerCase();
      const kode = String(p.id_penjualan || p.kode || '-').trim();
      const nama = String(p.nama_pelanggan || p.nama || p.pelanggan || p.customer || 'Pelanggan').trim();
      const waktu = String(p.waktu || p.tanggal || '').trim();

      if (sisa > 0 && !['lunas', 'paid', 'selesai', 'batal'].includes(status)) {
        if (kode && kode !== '-') seenPiutangCodes.add(kode.toLowerCase());
        piutangAktif.push({ kode, nama, total, dibayar, sisa, waktu });
      }
    }

    for (const tx of allTransaksi) {
      if (!matchStore(tx)) continue;
      const masuk = Math.abs(Number(tx.masuk ?? 0) || 0);
      const keluar = Math.abs(Number(tx.keluar ?? 0) || 0);
      if (keluar > 0 && masuk === 0) continue;
      if (_isTransferMutationRow(tx)) continue;
      const total = Number(tx.total ?? 0) || 0;
      const sisa = Number(tx.sisa_piutang ?? tx.sisa_bayar ?? tx.sisa ?? Math.max(0, total - masuk)) || 0;
      const kode = String(tx.id || '').trim();
      const status = String(tx.status_bayar || tx.status || '').trim().toLowerCase();
      if (sisa > 0 && !['lunas', 'paid', 'batal'].includes(status) && (!kode || !seenPiutangCodes.has(kode.toLowerCase()))) {
        piutangAktif.push({
          kode: kode || '-',
          nama: String(tx.subjek || tx.nama_pelanggan || 'Pelanggan').trim(),
          total: total || masuk + sisa,
          dibayar: masuk,
          sisa,
          waktu: String(tx.waktu || '').trim()
        });
      }
    }

    const totalPiutangAktif = piutangAktif.reduce((acc, item) => acc + item.sisa, 0);

    const rawUtang = _queryLocalMirrorTable(sqliteDb, 'sb_utang', mirrorBotId)
      .filter((u) => !isDeletedTransactionRow(u));
    const utangAktif = [];
    const seenUtangCodes = new Set();

    for (const u of rawUtang) {
      const total = Number(u.total_tagihan ?? u.total ?? u.nominal ?? 0) || 0;
      const dibayar = Number(u.dp ?? u.dibayar ?? u.terbayar ?? 0) || 0;
      const sisa = u.sisa_utang !== undefined && u.sisa_utang !== null
        ? Math.max(0, Number(u.sisa_utang) || 0)
        : u.sisa !== undefined && u.sisa !== null
          ? Math.max(0, Number(u.sisa) || 0)
          : Math.max(0, total - dibayar);
      const status = String(u.status || '').trim().toLowerCase();
      const kode = String(u.id_pembelian || u.kode || '-').trim();
      const nama = String(u.supplier || u.nama || u.keterangan || 'Supplier').trim();
      const waktu = String(u.waktu || u.tanggal || '').trim();

      if (sisa > 0 && !['lunas', 'paid', 'selesai', 'batal'].includes(status)) {
        if (kode && kode !== '-') seenUtangCodes.add(kode.toLowerCase());
        utangAktif.push({ kode, nama, total, dibayar, sisa, waktu });
      }
    }

    for (const tx of allTransaksi) {
      if (!matchStore(tx)) continue;
      const keluar = Math.abs(Number(tx.keluar ?? 0) || 0);
      const masuk = Math.abs(Number(tx.masuk ?? 0) || 0);
      if (!(keluar > 0 && masuk === 0)) continue;
      if (_isTransferMutationRow(tx)) continue;
      const total = Number(tx.total ?? 0) || 0;
      const sisa = Number(tx.sisa_utang ?? tx.sisa_bayar ?? tx.sisa ?? Math.max(0, total - keluar)) || 0;
      const kode = String(tx.id || '').trim();
      const status = String(tx.status_bayar || tx.status || '').trim().toLowerCase();
      if (sisa > 0 && !['lunas', 'paid', 'batal'].includes(status) && (!kode || !seenUtangCodes.has(kode.toLowerCase()))) {
        utangAktif.push({
          kode: kode || '-',
          nama: String(tx.subjek || tx.supplier || 'Supplier').trim(),
          total: total || keluar + sisa,
          dibayar: keluar,
          sisa,
          waktu: String(tx.waktu || '').trim()
        });
      }
    }

    const totalUtangAktif = utangAktif.reduce((acc, item) => acc + item.sisa, 0);

    const peralihanLines = daftarPeralihan.length > 0
      ? daftarPeralihan
          .map((t, i) => {
            const jamLabel = t.waktu ? ` | ${typeof formatKasirDateTime === 'function' ? formatKasirDateTime(t.waktu) : t.waktu}` : '';
            return `  ${i + 1}. [${t.kode}] ${t.dari} -> ${t.ke}: ${_formatRupiah(t.nominal)}${jamLabel} (${t.keterangan})`;
          })
          .join('\n')
      : '  - Tidak ada mutasi peralihan';

    const piutangLines = piutangAktif.length > 0
      ? piutangAktif
          .map((p, i) => {
            const tgl = p.waktu ? ` (${typeof getKasirDayOnly === 'function' ? getKasirDayOnly(p.waktu) : p.waktu.slice(0, 10)})` : '';
            return `  ${i + 1}. [${p.kode}] ${p.nama}${tgl} — Sisa Piutang: ${_formatRupiah(p.sisa)} (Total Tagihan: ${_formatRupiah(p.total)} | DP/Terbayar: ${_formatRupiah(p.dibayar)})`;
          })
          .join('\n')
      : '  - Tidak ada piutang aktif';

    const utangLines = utangAktif.length > 0
      ? utangAktif
          .map((u, i) => {
            const tgl = u.waktu ? ` (${typeof getKasirDayOnly === 'function' ? getKasirDayOnly(u.waktu) : u.waktu.slice(0, 10)})` : '';
            return `  ${i + 1}. [${u.kode}] ${u.nama}${tgl} — Sisa Utang: ${_formatRupiah(u.sisa)} (Total Tagihan: ${_formatRupiah(u.total)} | DP/Terbayar: ${_formatRupiah(u.dibayar)})`;
          })
          .join('\n')
      : '  - Tidak ada utang aktif';

    const mutasiAkunSummary = Object.entries(mutasiAkun)
      .filter(([akun, val]) => ['Cash Muflih Print', 'Cash Vi Printing', 'Rekening', 'Kas Bendahara'].includes(akun) || val !== 0)
      .map(([akun, val]) => `${akun} ${_formatSignedRupiah(val)}`)
      .join(' | ');

    return [
      `=== DATA KEUANGAN POS TERHITUNG (${targetDate} WITA - EKSAK, JANGAN DIHITUNG ULANG) ===`,
      `Total Pemasukan/Omzet : ${_formatRupiah(totalPemasukan)}`,
      `Total Pengeluaran     : ${_formatRupiah(totalPengeluaran)}`,
      `Surplus/Defisit Bersih: ${_formatSignedRupiah(totalPemasukan - totalPengeluaran)}`,
      `Mutasi Bersih per Akun: ${mutasiAkunSummary}`,
      `Jumlah Mutasi Peralihan Saldo: ${daftarPeralihan.length} mutasi (Total Nominal: ${_formatRupiah(totalNominalPeralihan)})`,
      peralihanLines,
      `Total Piutang Aktif (${piutangAktif.length} pelanggan): ${_formatRupiah(totalPiutangAktif)}`,
      piutangLines,
      `Total Utang Aktif (${utangAktif.length} item): ${_formatRupiah(totalUtangAktif)}`,
      utangLines,
      '==================================================================================',
    ].join('\n');
  } catch (err) {
    console.error('[Deterministic POS Block] Error:', err.message);
    return '';
  }
}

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
function isKulinerStore(cfgOrId = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const raw = [
    resolveBotId(cfg),
    resolveStoreFilter(cfg),
    cfg.nama_toko || '',
    cfg.store_name || '',
    cfg.account_name || '',
    cfg.bot_role_name || '',
    cfg.ai_system_prompt || ''
  ].join(' ').toLowerCase();
  return raw.includes('warung') || /warung|gorengan|kuliner|makanan|minuman|kafe|cafe|resto/.test(raw);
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
  const _localDb = require('../../database');
  if (typeof _localDb.hasStoreSupabaseConfig === 'function' && !_localDb.hasStoreSupabaseConfig(cfgOrId)) {
    return typeof _localDb.getLocalAccountProducts === 'function' ? _localDb.getLocalAccountProducts(cfgOrId) : [];
  }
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

  const promoEndNotes = [];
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
    if (maxPromo && maxPromo > 0) promoRules.push(`maksimal promo ${maxPromo} pcs`);
    if (snkPromo) promoRules.push(snkPromo);

    const hasPromo = isPromo && promoPrice > 0;
    if (hasPromo && promoRules.length > 0) {
      promoEndNotes.push(`• ${name}: ${promoRules.join('; ')}`);
    }

    const catTag = category ? ` [${category}]` : '';
    const priceTag = price > 0 ? `Harga Normal: ${formatRupiah(price)}` : 'Harga: Hubungi Admin';
    const promoTag = hasPromo
      ? ` | Harga Promo: ${formatRupiah(promoPrice)}${promoRules.length ? ' *[Syarat Promo di Akhir]*' : ''}`
      : '';
    const imgCount = Array.isArray(p.images) ? p.images.length : p.image ? 1 : 0;
    const photoTag = imgCount > 0 ? ` | Foto: ${imgCount} gambar` : '';

    if (isAllCompact) {
      return `• ${name}${catTag} — ${priceTag}${promoTag}${photoTag}`;
    }

    const descTag = desc ? ` | Spek: ${desc.slice(0, 140)}` : '';
    return `• ${name}${catTag}: ${priceTag}${promoTag}${photoTag}${descTag}`;
  });

  const promoFooter = promoEndNotes.length > 0
    ? `\n\nSYARAT & KETENTUAN HARGA PROMO (WAJIB TAMPILKAN 2 HARGA DI ATAS & JELASKAN SYARAT INI DI AKHIR BALASAN):\n${promoEndNotes.join('\n')}`
    : '';

  return `DATA KATALOG & HARGA PRODUK (${items.length} dari ${allProducts.length} produk):\n${lines.join('\n')}${promoFooter}`;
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
  const promoConditionGroups = new Map();

  const lines = products.map((p, idx) => {
    const name = String(p.name || '-').trim();
    const unitLabel = String(p.unit || 'pcs').trim();
    const priceStr = p.price > 0 ? formatRupiah(p.price) : 'Hubungi Admin';
    const hasPromo = Boolean(p.isPromo && p.promoPrice > 0);
    const minPromo = Number(p.minPromoOrder ?? 1) || 1;
    const maxPromo = p.maxPromoOrder !== null && p.maxPromoOrder !== undefined ? Number(p.maxPromoOrder) : null;
    const snkPromo = String(p.promoTerms || '').trim();

    const conds = [];
    if (hasPromo && minPromo > 1) {
      conds.push(`wajib ${minPromo} ${unitLabel} pertama harga normal (promo berlaku di atas ${minPromo} ${unitLabel})`);
    }
    if (hasPromo && maxPromo && maxPromo > 0) {
      conds.push(`maksimal promo ${maxPromo} ${unitLabel}`);
    }
    if (hasPromo && snkPromo) {
      conds.push(snkPromo);
    }

    if (conds.length > 0) {
      const condKey = conds.join('; ');
      if (!promoConditionGroups.has(condKey)) promoConditionGroups.set(condKey, []);
      promoConditionGroups.get(condKey).push(name);
    }

    const promoStr = hasPromo
      ? ` | Promo: ${formatRupiah(p.promoPrice)}${conds.length > 0 ? '*' : ''}`
      : '';

    if (nameAndPriceOnly) {
      return `${idx + 1}. *${name}*: Normal ${priceStr}${promoStr}`;
    }

    const catTag = p.category ? ` [${p.category}]` : '';
    return `${idx + 1}. *${name}*${catTag} – Normal: ${priceStr}${promoStr}`;
  });

  let promoTermsFooter = '';
  if (promoConditionGroups.size > 0) {
    const termLines = [];
    for (const [condText, prodNames] of promoConditionGroups.entries()) {
      const label = prodNames.length > 6
        ? `${prodNames.slice(0, 6).join(', ')} (+${prodNames.length - 6} produk lainnya)`
        : prodNames.join(', ');
      termLines.push(`• *${label}*: ${condText}`);
    }
    promoTermsFooter = `\n\n📝 *Syarat & Ketentuan Harga Promo:*\n${termLines.join('\n')}`;
  }

  const modeLabel = nameAndPriceOnly ? 'nama & harga' : 'lengkap';
  return `Siap Kak, berikut daftar *${products.length} produk* (${modeLabel}) di katalog saat ini:\n\n${lines.join('\n')}${promoTermsFooter}`;
}

async function calculateCatalogOrder(cfgOrId = {}, orderItems = []) {
  const kulinerMode = isKulinerStore(cfgOrId);
  const allProducts = await getCatalogProducts(cfgOrId);
  if (!allProducts.length) {
    return {
      ok: false,
      isKulinerBot: kulinerMode,
      error: kulinerMode
        ? 'Data menu gorengan di database lokal masih kosong.'
        : 'Data katalog di database lokal masih kosong. Jalankan perintah sinkronisasi terlebih dahulu.'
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
      isKulinerBot: kulinerMode,
      notFoundNames,
      error:
        notFoundNames.length > 0
          ? (kulinerMode
              ? `Menu gorengan "${notFoundNames.join(', ')}" tidak ditemukan di daftar menu.`
              : `Produk "${notFoundNames.join(', ')}" tidak ditemukan di katalog.`)
          : (kulinerMode
              ? 'Nama gorengan dan jumlah pesanan belum disebutkan.'
              : 'Produk dan jumlah pesanan belum disebutkan.')
    };
  }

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

    const rawUnit = String(product.unit || 'pcs').trim();
    const resolvedUnit = kulinerMode && (!rawUnit || /^pcs$/i.test(rawUnit)) ? 'biji' : rawUnit;

    breakdown.push({
      id: product.id,
      name: product.name,
      category: product.category,
      unit: resolvedUnit,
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
    isKulinerBot: kulinerMode,
    items: breakdown,
    grandTotal,
    notFoundNames
  };
}

function formatPriceCalculationText(calcRes, { isAdmin = false, includeGreeting = true } = {}) {
  const _isKulinerBot = Boolean(calcRes?.isKulinerBot);
  if (!calcRes || !calcRes.ok) {
    return `⚠️ ${calcRes?.error || 'Gagal menghitung harga pesanan.'}`;
  }

  const endPromoTerms = [];
  const lines = calcRes.items.map((item, idx) => {
    const unitLabel = _isKulinerBot && (!item.unit || /^pcs$/i.test(item.unit)) ? 'biji' : (item.unit || 'pcs');
    const header = `*${idx + 1}. ${item.name}* (${item.qty} ${unitLabel})`;
    const detailLines = [];

    if (item.price <= 0 && item.promoPrice <= 0) {
      detailLines.push(`• Harga: Hubungi Admin (harga satuan belum diatur di ${_isKulinerBot ? 'menu' : 'katalog'})`);
      return [header, ...detailLines].join('\n');
    }

    const hasPromoOffer = Boolean(item.isPromo && item.promoPrice > 0);
    const hasMinOrMax = Boolean(
      (item.minPromoOrder && item.minPromoOrder > 1) ||
      (item.maxPromoOrder !== null && item.maxPromoOrder !== undefined && Number(item.maxPromoOrder) > 0) ||
      item.promoTerms
    );

    if (hasPromoOffer && hasMinOrMax) {
      const condParts = [];
      if (item.minPromoOrder > 1) {
        condParts.push(`wajib ${item.minPromoOrder} ${unitLabel} pertama harga normal (harga promo berlaku di atas ${item.minPromoOrder} ${unitLabel})`);
      }
      if (item.maxPromoOrder !== null && item.maxPromoOrder !== undefined && Number(item.maxPromoOrder) > 0) {
        condParts.push(`maksimal promo ${item.maxPromoOrder} ${unitLabel}`);
      }
      if (item.promoTerms) {
        condParts.push(item.promoTerms);
      }
      endPromoTerms.push(`• *${item.name}*: ${condParts.join('; ')}`);
    }

    if (hasPromoOffer && hasMinOrMax) {
      detailLines.push(
        `• Harga Satuan: Normal *${formatRupiah(item.price)}* | Promo *${formatRupiah(item.promoPrice)}*`
      );
    }

    if (item.qtyPromo > 0 && item.qtyNormal === 0) {
      if (!hasMinOrMax) {
        detailLines.push(
          `• Harga Satuan: ~${formatRupiah(item.price)}~ → *${formatRupiah(item.promoPrice)}* (Promo)`
        );
      }
      detailLines.push(
        `• Perhitungan: ${item.qtyPromo} ${unitLabel} × ${formatRupiah(item.promoPrice)} = *${formatRupiah(item.subtotal)}*`
      );
    } else if (item.qtyPromo > 0 && item.qtyNormal > 0) {
      detailLines.push(`• Rincian Perhitungan:`);
      detailLines.push(
        `  - ${item.qtyNormal} ${unitLabel} × ${formatRupiah(item.price)} (Normal) = ${formatRupiah(item.subtotalNormal)}`
      );
      detailLines.push(
        `  - ${item.qtyPromo} ${unitLabel} × ${formatRupiah(item.promoPrice)} (Promo) = ${formatRupiah(item.subtotalPromo)}`
      );
      detailLines.push(`• Subtotal: *${formatRupiah(item.subtotal)}*`);
    } else {
      if (!hasMinOrMax) {
        detailLines.push(`• Harga Satuan: *${formatRupiah(item.price)}* (Normal)`);
      }
      detailLines.push(
        `• Perhitungan: ${item.qtyNormal} ${unitLabel} × ${formatRupiah(item.price)} = *${formatRupiah(item.subtotal)}*`
      );
    }

    return [header, ...detailLines].join('\n');
  });

  const promoTermsSection =
    endPromoTerms.length > 0
      ? `\n\n📝 *Syarat & Ketentuan Harga Promo:*\n${endPromoTerms.join('\n')}`
      : '';

  const missingNote =
    calcRes.notFoundNames && calcRes.notFoundNames.length > 0
      ? `\n\n⚠️ *${_isKulinerBot ? 'Gorengan tidak ditemukan di menu' : 'Produk tidak ditemukan di katalog'}:* ${calcRes.notFoundNames.join(', ')}`
      : '';

  const headerLine = isAdmin
    ? `Siap Kak, berikut rincian perhitungan harga ${_isKulinerBot ? 'menunya' : 'katalognya'}:`
    : includeGreeting
      ? 'Berikut estimasi rincian perhitungan harga pesanan Kakak:'
      : `*Rincian Estimasi Harga Dasar ${_isKulinerBot ? 'Gorengan' : 'Produk'}:*`;

  const totalSection = isAdmin
    ? `💰 *Total Keseluruhan: ${formatRupiah(calcRes.grandTotal)}*`
    : `💰 *Estimasi Total Harga ${_isKulinerBot ? 'Gorengan' : 'Produk'}: ${formatRupiah(calcRes.grandTotal)}*\n\n📝 _Catatan: Total di atas merupakan estimasi harga dasar ${_isKulinerBot ? 'gorengan sesuai menu' : 'produk sesuai katalog'}. Penentuan total harga keseluruhan tetap akan dikonfirmasi kembali oleh Admin untuk memastikan tidak ada lagi tambahan biaya ${_isKulinerBot ? '(seperti ongkir atau penyesuaian ketentuan pesanan)' : '(seperti biaya desain, tambahan foto/denah, ongkir, atau penyesuaian ketentuan pesanan)'}._`;

  return `${headerLine}\n\n${lines.join('\n\n')}${promoTermsSection}\n\n${totalSection}${missingNote}`;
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
    isTransfer: _isTransferMutationRow(row),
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

function parseKasirTimestampWitaMs(raw) {
  if (!raw) return NaN;
  const wc = extractKasirWallClock(raw);
  if (wc && wc.date) {
    const timePart = wc.time ? (wc.time.length === 5 ? wc.time + ':00' : wc.time) : '12:00:00';
    const parsedWita = Date.parse(wc.date + 'T' + timePart + '+08:00');
    if (!Number.isNaN(parsedWita)) return parsedWita;
  }
  return Date.parse(String(raw));
}

async function findMatchingIncomingTransaction(
  cfgOrId = {},
  {
    nominal = 0,
    nominals = [],
    proofTimeMs = Date.now(),
    windowHours = 24,
    excludeTrxIds = []
  } = {}
) {
  const candidateNominals = Array.from(
    new Set(
      [nominal, ...(Array.isArray(nominals) ? nominals : [])]
        .map((n) => Math.round(Number(n) || 0))
        .filter((n) => n > 0)
    )
  );
  if (candidateNominals.length === 0) {
    return { matched: false, transaction: null, matchedNominal: 0 };
  }

  const cfg = getEffectiveBotConfig(cfgOrId);
  if (typeof ensureFinanceMirrorFresh === 'function') {
    await ensureFinanceMirrorFresh(cfg).catch(() => {});
  }

  const storeFilter = resolveStoreFilter(cfg);
  const refMs = Number(proofTimeMs) || Date.now();
  const pastHours = Math.max(1, Number(windowHours) || 24);
  const pastWindowMs = pastHours * 3600 * 1000;
  const futureWindowMs = Math.max(4, Math.min(pastHours, 24)) * 3600 * 1000;
  const proofDayYmd = getWitaDayOnly(refMs);
  const excludedSet = new Set(
    (Array.isArray(excludeTrxIds) ? excludeTrxIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean)
  );

  // Ambil seluruh transaksi aktif dari mirror lokal agar tidak terpotong selisih format UTC vs WITA
  const normalizedList = await fetchRecentTransactions(cfg, 600);

  const findBestCandidate = (enforceStoreFilter) => {
    const matches = [];
    for (const tx of normalizedList) {
      if (tx.direction !== 'in') continue;
      if (enforceStoreFilter && !matchesStoreFilter(tx.store, storeFilter)) continue;

      const txCode = String(tx.code || tx.id || '').trim();
      if (txCode && excludedSet.has(txCode)) continue;

      const paidVal = Math.round(tx.paid);
      const totalVal = Math.round(tx.total);
      const matchedNomIdx = candidateNominals.findIndex(
        (target) => paidVal === target || totalVal === target
      );
      if (matchedNomIdx < 0) continue;

      let deltaMs = 0;
      if (tx.createdAt) {
        const txMs = parseKasirTimestampWitaMs(tx.createdAt);
        if (!Number.isNaN(txMs)) {
          // refMs adalah waktu pengiriman bukti di WhatsApp
          const diffFromProof = refMs - txMs; // positif = transaksi dicatat sebelum bukti dikirim
          if (diffFromProof >= 0 && diffFromProof > pastWindowMs) continue;
          if (diffFromProof < 0 && Math.abs(diffFromProof) > futureWindowMs) continue;
          deltaMs = Math.abs(diffFromProof);
        } else if (pastHours <= 24) {
          const txDayYmd = getKasirDayOnly(tx.createdAt);
          if (txDayYmd && proofDayYmd && txDayYmd !== proofDayYmd) continue;
        }
      }

      const isRekening = String(tx.paymentMethod || '').toLowerCase() === 'rekening' ? 0 : 1;
      matches.push({
        tx,
        matchedNominal: candidateNominals[matchedNomIdx],
        nomPriority: matchedNomIdx,
        walletPriority: isRekening,
        deltaMs
      });
    }

    matches.sort((a, b) => {
      if (a.nomPriority !== b.nomPriority) return a.nomPriority - b.nomPriority;
      if (a.walletPriority !== b.walletPriority) return a.walletPriority - b.walletPriority;
      return a.deltaMs - b.deltaMs;
    });

    return matches[0] || null;
  };

  let best = findBestCandidate(true);
  if (!best && storeFilter && !String(cfg.supabase_store_filter || '').trim()) {
    best = findBestCandidate(false);
  }

  return {
    matched: Boolean(best),
    transaction: best ? best.tx : null,
    matchedNominal: best ? best.matchedNominal : 0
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
  let transferIn = 0;
  let transferOut = 0;
  let refundIn = 0;
  let refundOut = 0;
  let incomeCount = 0;
  const byMethod = {};
  const byStore = {};

  for (const tx of matched) {
    if (tx.isTransfer) {
      if (tx.direction === 'out') {
        transferOut += tx.keluar || tx.paid || tx.total;
      } else {
        transferIn += tx.masuk || tx.paid || tx.total;
      }
      continue;
    }

    if (tx.isRefund) {
      if (tx.direction === 'out') {
        refundOut += tx.keluar || tx.paid || tx.total;
      } else {
        refundIn += tx.masuk || tx.paid || tx.total;
      }
      continue;
    }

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
    transferIn,
    transferOut,
    refundIn,
    refundOut,
    byMethod,
    byStore,
    recentItems: matched.filter((tx) => !tx.isTransfer).slice(0, 8)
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
      const isTrf = _isTransferMutationRow(row);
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

  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const bundle = dbStore.getMirrorFinanceBundle('1970-01-01', mirrorBotId) || {};
    const piutangRows = unwrapRows(bundle.piutangRows || bundle.piutang || bundle.receivables);

    for (const p of piutangRows) {
      if (isDeletedTransactionRow(p)) continue;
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

  const allTx = await fetchRecentTransactions(cfg, 1000, options);
  for (const tx of allTx) {
    const txCodeLower = String(tx.code || '').toLowerCase();
    if (
      tx.direction === 'in' &&
      !tx.isTransfer &&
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

  const trimmed = items.slice(0, 100);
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
  const seenCodes = new Set();

  if (typeof dbStore.getMirrorFinanceBundle === 'function') {
    const bundle = dbStore.getMirrorFinanceBundle('1970-01-01', mirrorBotId) || {};
    const utangRows = unwrapRows(bundle.utangRows || bundle.utang || bundle.payables);

    for (const u of utangRows) {
      if (isDeletedTransactionRow(u)) continue;
      const total = Number(u.total_tagihan ?? 0) || 0;
      const paid = Number(u.dp ?? 0) || 0;
      const remaining = Math.max(0, Number(u.sisa_utang ?? 0) || 0);
      const status = String(u.status || '').toLowerCase();
      const code = String(u.id_pembelian || '-').trim();

      if (remaining > 0 && status !== 'lunas') {
        if (code && code !== '-') seenCodes.add(code.toLowerCase());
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

  const allTx = await fetchRecentTransactions(cfg, 1000);
  for (const tx of allTx) {
    const txCodeLower = String(tx.code || '').toLowerCase();
    if (
      tx.direction === 'out' &&
      !tx.isTransfer &&
      tx.remaining > 0 &&
      (!txCodeLower || !seenCodes.has(txCodeLower))
    ) {
      items.push({
        id: tx.id,
        code: tx.code || '-',
        supplier: tx.customerName || 'Supplier',
        total: tx.total,
        paid: tx.paid,
        remaining: tx.remaining,
        status: tx.paymentStatus,
        createdAt: tx.createdAt
      });
    }
  }

  const trimmed = items.slice(0, 100);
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
  const transferTag = tx.isTransfer ? ' [MUTASI ANTAR AKUN — BUKAN OMZET/PENGELUARAN]' : '';
  const header = `  ${idx + 1}. *[${tx.code || '-'}]* (${formatKasirDateTime(tx.createdAt)})${storeTag} — *${tx.typeLabel}*${transferTag}`;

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


function isInternalFundTransferTx(tx = {}) {
  const code = String(tx.id || tx.kode || tx.kode_transaksi || tx.no_transaksi || '').trim().toUpperCase();
  const tipe = String(tx.tipe || tx.jenis || tx.type || tx.kategori || '').trim().toLowerCase();
  const desc = String(tx.keterangan || tx.deskripsi || tx.catatan || '').trim().toLowerCase();
  if (code.startsWith('TRF-') || code.startsWith('TRF_')) return true;
  if (['transfer', 'mutasi', 'peralihan', 'pindah_dana', 'pindah saldo', 'mutasi_kas'].includes(tipe)) return true;
  if (/\b(?:peralihan\s+dana|pindah\s+(?:dana|saldo|kas)|mutasi\s+(?:antar\s+)?(?:akun|kas|rekening|dompet)|dana\s+dari\s+.+\s*(?:->|→|ke)\s*.+)\b/i.test(desc)) return true;
  return false;
}

async function _origBuildAdminBusinessContext(cfgOrId = {}, userMessage = '', recentUserMessages = []) {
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

    const hasDailyTransfer = Number(daily.transferIn || 0) > 0 || Number(daily.transferOut || 0) > 0;
    sections.push(
      [
        `REKAP PENJUALAN & KAS POS (${daily.dateStr} | ${daily.storeFilter}):`,
        `- Jumlah Nota Masuk (Penjualan): ${daily.transactionCount} transaksi`,
        `- Total Omzet (Tidak Termasuk Transfer Antar Akun): ${formatRupiah(daily.totalOmzet)}`,
        `- Uang Masuk Penjualan (Terbayar): ${formatRupiah(daily.totalPaid)}`,
        `- Piutang / Sisa Belum Lunas: ${formatRupiah(daily.totalUnpaid)}`,
        daily.totalExpense > 0 ? `- Pengeluaran Tercatat (Operasional/Pembelian): ${formatRupiah(daily.totalExpense)}` : '',
        hasDailyTransfer
          ? `- Transfer / Mutasi Antar Akun Dana (Bukan Omzet/Pengeluaran): Masuk ${formatRupiah(daily.transferIn || 0)} | Keluar ${formatRupiah(daily.transferOut || 0)}`
          : '',
        methodLines ? `- Rincian Dompet Masuk Penjualan Hari Itu: ${methodLines}` : '',
        storeLines ? `- Rincian Cabang: ${storeLines}` : '',
        `- Aturan Akuntansi Wajib: Transaksi Transfer antar akun dana (kode TRF- / mutasi kas) hanya peralihan saldo antar dompet dan JANGAN pernah dijumlahkan ke Total Omzet maupun Pengeluaran.`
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
        if (tx.isTransfer) return false;
        if (!matchesStoreFilter(tx.store, sf)) return false;
        if (wantOut && tx.direction !== 'out') return false;
        if (wantIn && tx.direction !== 'in') return false;
        if (Number(tx.paid || 0) <= 0) return false;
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
  if (/\b(?:piutang|utang|hutang|belum\s+lunas|tagihan|dp|sisa\s+bayar|bon)\b/.test(lower)) {
    const rec = await getReceivablesSummary(cfg, { allStores: wantsAllStores });
    const topLines = rec.items
      .slice(0, 50)
      .map(
        (tx, idx) =>
          `  ${idx + 1}. [${tx.code || '-'}] ${tx.customerName}${tx.createdAt ? ` (${getKasirDayOnly(tx.createdAt)})` : ''}: Sisa Piutang *${formatRupiah(tx.remaining)}* (Tagihan: ${formatRupiah(tx.total)} | Terbayar/DP: ${formatRupiah(tx.paid)})`
      )
      .join(String.fromCharCode(10));
    sections.push(
      [
        `DAFTAR RINCIAN PIUTANG BELUM LUNAS (${rec.count} item, total sisa ${formatRupiah(rec.totalReceivable)}):`,
        topLines || '  - Tidak ada piutang aktif.'
      ].join(String.fromCharCode(10))
    );
  }

  // 4. Cek Utang Supplier
  if (/\b(?:utang|hutang|piutang|supplier|pembelian)\b/.test(lower)) {
    const pay = await getPayablesSummary(cfg);
    const payLines = pay.items
      .slice(0, 50)
      .map(
        (u, idx) =>
          `  ${idx + 1}. [${u.code || '-'}] ${u.supplier}${u.createdAt ? ` (${getKasirDayOnly(u.createdAt)})` : ''}: Sisa Utang *${formatRupiah(u.remaining)}* (Tagihan: ${formatRupiah(u.total)} | Terbayar/DP: ${formatRupiah(u.paid)})`
      )
      .join(String.fromCharCode(10));
    sections.push(
      [
        `DAFTAR RINCIAN UTANG SUPPLIER BELUM LUNAS (${pay.count} item, total sisa ${formatRupiah(pay.totalPayable)}):`,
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
  const hasFilterHargaRules =
    Array.isArray(params.filter_harga_rules) && params.filter_harga_rules.length > 0;

  if (!rawNames.length && !targetId && !targetCategory && !applyAll && !hasFilterHarga && !hasFilterPromo && !hasFilterHargaRules) {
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
  } else if (applyAll || hasFilterHarga || hasFilterPromo || hasFilterHargaRules) {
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

  if (hasFilterHargaRules) {
    const validRules = params.filter_harga_rules
      .map((r) => ({
        op: String(r?.op || '=').trim(),
        value: Number(String(r?.value ?? '').replace(/[^\d.-]/g, ''))
      }))
      .filter((r) => ['=', '>', '>=', '<', '<='].includes(r.op) && Number.isFinite(r.value));

    if (!validRules.length) {
      return { ok: false, error: 'Aturan filter_harga_rules tidak valid.' };
    }

    matchedProducts = matchedProducts.filter((p) => {
      const hargaNormal = Number(p.harga || 0);
      return validRules.some((rule) => {
        if (rule.op === '=') return hargaNormal === rule.value;
        if (rule.op === '>') return hargaNormal > rule.value;
        if (rule.op === '>=') return hargaNormal >= rule.value;
        if (rule.op === '<') return hargaNormal < rule.value;
        if (rule.op === '<=') return hargaNormal <= rule.value;
        return false;
      });
    });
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

  if (params.min_pemesanan_promo !== undefined) {
    if (params.min_pemesanan_promo === null || String(params.min_pemesanan_promo).trim() === '') {
      updatePayload.min_pemesanan_promo = 1;
    } else {
      const numMin = parseInt(String(params.min_pemesanan_promo).replace(/[^\d-]/g, ''), 10);
      if (!Number.isFinite(numMin) || numMin < 1) {
        return { ok: false, error: 'Minimal pemesanan promo harus berupa angka bulat minimal 1.' };
      }
      updatePayload.min_pemesanan_promo = numMin;
    }
  }

  if (params.max_pemesanan_promo !== undefined) {
    const rawMaxStr = String(params.max_pemesanan_promo ?? '').trim();
    if (
      params.max_pemesanan_promo === null ||
      rawMaxStr === '' ||
      /^(?:null|none|unlimited|tanpa\s*batas|hapus|-|0)$/i.test(rawMaxStr)
    ) {
      updatePayload.max_pemesanan_promo = null;
    } else {
      const numMax = parseInt(rawMaxStr.replace(/[^\d-]/g, ''), 10);
      if (!Number.isFinite(numMax) || numMax < 1) {
        return {
          ok: false,
          error: 'Maksimal pemesanan promo harus berupa angka bulat positif atau dikosongkan.'
        };
      }
      updatePayload.max_pemesanan_promo = numMax;
    }
  }

  if (
    updatePayload.min_pemesanan_promo !== undefined &&
    updatePayload.max_pemesanan_promo !== undefined &&
    updatePayload.max_pemesanan_promo !== null &&
    updatePayload.max_pemesanan_promo < updatePayload.min_pemesanan_promo
  ) {
    return {
      ok: false,
      error: 'Maksimal pemesanan promo tidak boleh lebih kecil dari minimal pemesanan promo.'
    };
  }

  const nextCategory = String(
    params.kategori_baru ?? params.new_kategori ?? params.new_category ?? ''
  ).trim();
  if (nextCategory) {
    updatePayload.kategori = nextCategory;
  }

  if (Object.keys(updatePayload).length === 0) {
    return { ok: false, error: 'Tidak ada kolom produk yang diubah.' };
  }

  const targetIds = matchedProducts.map((p) => p.id);
  const previousMap = new Map(
    matchedProducts.map((p) => [
      p.id,
      {
        nama: p.nama,
        kategori: p.kategori,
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


// ============================================================================
// CRUD PRODUK & VALIDASI 3 KATEGORI UNDANGAN (public.products)
// ============================================================================
const VALID_INVITATION_CATEGORIES = [
  'Undangan Basic',
  'Undangan Premium',
  'Undangan Exclusive'
];

const INVALID_INVITATION_GUIDE_MSG =
  'Kategori undangan hanya terbagi 3 pilihan resmi yaitu:\n' +
  '1. *Undangan Basic*\n' +
  '2. *Undangan Premium*\n' +
  '3. *Undangan Exclusive*\n\n' +
  'Silakan pilih dan sebutkan salah satu dari ketiga kategori tersebut ya.';

function validateProductCategory(rawCategory, productName = '', requireIfInvitationName = false) {
  const clean = String(rawCategory ?? '').trim();
  const isInvitationProductName = /\b(?:undangan|blangko)\b/i.test(String(productName || ''));

  if (!clean) {
    if (requireIfInvitationName && isInvitationProductName) {
      return { ok: false, error: INVALID_INVITATION_GUIDE_MSG };
    }
    return { ok: true, value: null };
  }

  if (/^undangan\s+basic$/i.test(clean)) {
    return { ok: true, value: 'Undangan Basic' };
  }
  if (/^undangan\s+premium$/i.test(clean)) {
    return { ok: true, value: 'Undangan Premium' };
  }
  if (/^undangan\s+exclusive$/i.test(clean)) {
    return { ok: true, value: 'Undangan Exclusive' };
  }

  const looksLikeInvitationCategory =
    /\b(?:undangan|blangko|softcover|hardcover|eksklusif|exclusive|premium|basic)\b/i.test(clean) ||
    isInvitationProductName;

  if (looksLikeInvitationCategory) {
    return { ok: false, error: INVALID_INVITATION_GUIDE_MSG };
  }

  return { ok: true, value: clean };
}

function evaluateNumericFilterRules(actualValue, exactVal, rulesArr) {
  const num = Number(actualValue ?? 0);

  if (exactVal !== undefined && exactVal !== null && exactVal !== '') {
    const target = Number(exactVal);
    if (Number.isFinite(target) && num !== target) return false;
  }

  if (Array.isArray(rulesArr) && rulesArr.length > 0) {
    for (const r of rulesArr) {
      if (!r || r.value === undefined || r.value === null || r.value === '') continue;
      const target = Number(r.value);
      if (!Number.isFinite(target)) continue;
      const op = String(r.op || '=').trim();
      if (op === '=' || op === '==') {
        if (num !== target) return false;
      } else if (op === '!=' || op === '<>') {
        if (num === target) return false;
      } else if (op === '>') {
        if (!(num > target)) return false;
      } else if (op === '>=') {
        if (!(num >= target)) return false;
      } else if (op === '<') {
        if (!(num < target)) return false;
      } else if (op === '<=') {
        if (!(num <= target)) return false;
      }
    }
  }

  return true;
}

function hasExplicitProductFilter(payload = {}) {
  if (!payload || typeof payload !== 'object') return false;
  if (payload.semua === true) return true;
  const filterKeys = [
    'id',
    'ids',
    'nama',
    'prefix',
    'awalan',
    'kode_awalan',
    'contains',
    'kata_kunci',
    'kategori',
    'filter_harga',
    'filter_harga_rules',
    'filter_harga_promo',
    'filter_harga_promo_rules',
    'filter_is_promo',
    'filter_snk',
    'filter_min_pemesanan_promo',
    'filter_max_pemesanan_promo'
  ];
  return filterKeys.some((k) => {
    const v = payload[k];
    if (v === undefined || v === null || v === '') return false;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  });
}

function filterCatalogRowsByCriteria(rows = [], payload = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  if (!hasExplicitProductFilter(payload)) return [];

  const targetIds = new Set(
    [
      ...(payload.id ? [String(payload.id).trim()] : []),
      ...(Array.isArray(payload.ids) ? payload.ids.map((x) => String(x || '').trim()) : [])
    ].filter(Boolean)
  );

  const nameTokens = Array.isArray(payload.nama)
    ? payload.nama.map((n) => String(n || '').trim().toLowerCase()).filter(Boolean)
    : payload.nama
      ? [String(payload.nama).trim().toLowerCase()]
      : [];

  const rawPrefixes = payload.prefix ?? payload.awalan ?? payload.kode_awalan;
  const prefixTokens = Array.isArray(rawPrefixes)
    ? rawPrefixes.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean)
    : rawPrefixes
      ? [String(rawPrefixes).trim().toLowerCase()]
      : [];

  const containsToken = String(payload.contains ?? payload.kata_kunci ?? '')
    .trim()
    .toLowerCase();

  const catTokens = Array.isArray(payload.kategori)
    ? payload.kategori.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean)
    : payload.kategori
      ? [String(payload.kategori).trim().toLowerCase()]
      : [];

  return rows.filter((row) => {
    const rowId = String(row.id || '').trim();
    const rowName = String(row.nama || row.name || '').trim().toLowerCase();
    const rowNameCompact = rowName.replace(/[^a-z0-9]/g, '');
    const rowCat = String(row.kategori || row.category || '').trim().toLowerCase();
    const rowDesc = String(row.deskripsi || row.description || '').trim().toLowerCase();
    const rowSnk = String(row.snk_promo || '').trim();
    const rowHarga = Number(row.harga ?? row.price ?? 0);
    const rowPromo = Number(row.harga_promo ?? row.promoPrice ?? 0);
    const rowIsPromo = Boolean(row.is_promo ?? row.isPromo) && rowPromo > 0;

    if (targetIds.size > 0 && !targetIds.has(rowId)) return false;

    if (nameTokens.length > 0) {
      const matchedName = nameTokens.some((tok) => {
        const tokCompact = tok.replace(/[^a-z0-9]/g, '');
        if (rowName === tok || (tokCompact && rowNameCompact === tokCompact)) return true;
        if (tok.endsWith('-') || tok.endsWith('*')) {
          const cleanPref = tok.replace(/[-*]+$/, '');
          return cleanPref && rowName.startsWith(cleanPref);
        }
        return tok.length >= 3 && rowName.includes(tok);
      });
      if (!matchedName) return false;
    }

    if (prefixTokens.length > 0) {
      if (!prefixTokens.some((pref) => rowName.startsWith(pref))) return false;
    }

    if (containsToken) {
      if (!rowName.includes(containsToken) && !rowDesc.includes(containsToken)) return false;
    }

    if (catTokens.length > 0) {
      const matchedCat = catTokens.some((ct) => {
        if (ct === 'undangan') {
          return rowCat === 'undangan' || rowCat.includes('undangan');
        }
        return rowCat === ct;
      });
      if (!matchedCat) return false;
    }

    if (!evaluateNumericFilterRules(rowHarga, payload.filter_harga, payload.filter_harga_rules)) {
      return false;
    }

    if (
      !evaluateNumericFilterRules(
        rowPromo,
        payload.filter_harga_promo,
        payload.filter_harga_promo_rules
      )
    ) {
      return false;
    }

    if (payload.filter_is_promo !== undefined && payload.filter_is_promo !== null) {
      const wantPromo = Boolean(payload.filter_is_promo);
      if (rowIsPromo !== wantPromo) return false;
    }

    if (payload.filter_snk !== undefined && payload.filter_snk !== null) {
      const fSnk = String(payload.filter_snk).trim().toLowerCase();
      if (fSnk === '' || fSnk === 'kosong' || fSnk === 'null') {
        if (rowSnk !== '') return false;
      } else if (fSnk === 'ada' || fSnk === 'terisi') {
        if (rowSnk === '') return false;
      } else if (!rowSnk.toLowerCase().includes(fSnk)) {
        return false;
      }
    }

    if (payload.filter_min_pemesanan_promo !== undefined && payload.filter_min_pemesanan_promo !== null) {
      if (Number(row.min_pemesanan_promo || 1) !== Number(payload.filter_min_pemesanan_promo)) {
        return false;
      }
    }

    if (payload.filter_max_pemesanan_promo !== undefined && payload.filter_max_pemesanan_promo !== null) {
      if (Number(row.max_pemesanan_promo || 0) !== Number(payload.filter_max_pemesanan_promo)) {
        return false;
      }
    }

    return true;
  });
}

function syncMutatedProductsToLocalMirror(mirrorBotId, upsertedRows = [], deletedIds = []) {
  try {
    const _db = dbStore?.db || (typeof dbStore?.getDb === 'function' ? dbStore.getDb() : null);
    if (!_db) return;
    const colsInfo = _db.prepare('PRAGMA table_info(sb_products)').all();
    if (!Array.isArray(colsInfo) || colsInfo.length === 0) return;
    const validCols = new Set(colsInfo.map((c) => c.name));

    if (Array.isArray(deletedIds) && deletedIds.length > 0) {
      const delStmt = _db.prepare('DELETE FROM sb_products WHERE bot_id = ? AND id = ?');
      for (const delId of deletedIds) {
        if (delId) delStmt.run(mirrorBotId, String(delId));
      }
    }

    if (Array.isArray(upsertedRows) && upsertedRows.length > 0) {
      for (const row of upsertedRows) {
        if (!row || !row.id) continue;
        const existing = _db
          .prepare('SELECT * FROM sb_products WHERE bot_id = ? AND id = ?')
          .get(mirrorBotId, String(row.id));
        const merged = {
          ...(existing || {}),
          ...row,
          bot_id: mirrorBotId,
          id: String(row.id),
          is_promo: row.is_promo ? 1 : 0,
          harga_promo: Number(row.harga_promo || 0),
          min_pemesanan_promo: Math.max(1, Number(row.min_pemesanan_promo || 1)),
          max_pemesanan_promo:
            row.max_pemesanan_promo !== null && row.max_pemesanan_promo !== undefined
              ? Number(row.max_pemesanan_promo)
              : null,
          raw_json: JSON.stringify(row)
        };
        const insertCols = Object.keys(merged).filter((k) => validCols.has(k));
        if (insertCols.length > 0) {
          const placeholders = insertCols.map(() => '?').join(', ');
          _db
            .prepare(`INSERT OR REPLACE INTO sb_products (${insertCols.join(', ')}) VALUES (${placeholders})`)
            .run(...insertCols.map((k) => merged[k]));
        }
      }
    }
  } catch (err) {
    console.warn('[MIRROR_PRODUCTS_SYNC]', err.message);
  }
}

async function addCatalogProducts(cfgOrId = {}, payload = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, error: 'Kredensial Supabase belum dikonfigurasi pada akun ini.' };
  }

  const rawItems = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.items)
      ? payload.items
      : payload.nama
        ? [payload]
        : [];

  if (rawItems.length === 0) {
    return { ok: false, error: 'Data produk yang akan ditambahkan masih kosong.' };
  }

  const tables = getTableNames(cfg);
  const existingFetch = await fetchRemoteTableRows(supabase, tables.products, 50000, 1000);
  const existingRows = existingFetch.ok ? existingFetch.rows : [];
  const existingNamesLower = new Set(
    existingRows.map((r) => String(r.nama || '').trim().toLowerCase()).filter(Boolean)
  );

  const batchNamesLower = new Set();
  const duplicateNames = [];
  const rowsToInsert = [];

  for (const item of rawItems) {
    const nama = String(item?.nama || item?.name || '').trim();
    if (!nama) {
      return { ok: false, error: 'Nama produk wajib diisi.' };
    }

    const harga = Number(item?.harga ?? item?.price);
    if (!Number.isFinite(harga) || harga < 0) {
      return { ok: false, error: `Harga normal untuk produk "${nama}" tidak valid.` };
    }

    const catCheck = validateProductCategory(
      item?.kategori ?? item?.category ?? payload?.kategori,
      nama,
      true
    );
    if (!catCheck.ok) {
      return { ok: false, error: catCheck.error };
    }

    const lowerName = nama.toLowerCase();
    if (existingNamesLower.has(lowerName) || batchNamesLower.has(lowerName)) {
      duplicateNames.push(nama);
      continue;
    }
    batchNamesLower.add(lowerName);

    const rawPromo = Number(item?.harga_promo ?? 0);
    const hasPromo =
      item?.is_promo !== undefined
        ? Boolean(item.is_promo) && rawPromo > 0
        : rawPromo > 0;
    const hargaPromo = hasPromo ? rawPromo : 0;

    const minPromo = Math.max(1, parseInt(item?.min_pemesanan_promo ?? 1, 10) || 1);
    const rawMax = item?.max_pemesanan_promo;
    const maxPromo =
      rawMax !== undefined && rawMax !== null && rawMax !== '' && Number(rawMax) > 0
        ? parseInt(rawMax, 10)
        : null;

    const snkRaw = item?.snk_promo !== undefined ? String(item.snk_promo || '').trim() : '';
    const descRaw = item?.deskripsi !== undefined ? String(item.deskripsi || '').trim() : '';
    const imgRaw = item?.image !== undefined ? String(item.image || '').trim() : '';

    rowsToInsert.push({
      nama,
      harga,
      is_promo: hasPromo,
      harga_promo: hargaPromo,
      deskripsi: descRaw || null,
      image: imgRaw || null,
      kategori: catCheck.value,
      snk_promo: snkRaw || null,
      min_pemesanan_promo: minPromo,
      max_pemesanan_promo: maxPromo
    });
  }

  if (duplicateNames.length > 0) {
    return {
      ok: false,
      error: `Produk berikut sudah terdaftar di katalog (nama produk bersifat unik): *${duplicateNames.join(', ')}*. Gunakan perintah ubah produk jika ingin memperbaruinya.`
    };
  }

  const { data: insertedData, error: insertErr } = await supabase
    .from(tables.products)
    .insert(rowsToInsert)
    .select('*');

  if (insertErr) {
    return { ok: false, error: insertErr.message };
  }

  const inserted = Array.isArray(insertedData) ? insertedData : [];
  syncMutatedProductsToLocalMirror(mirrorBotId, inserted, []);
  invalidateSupabaseCache('products');

  return {
    ok: true,
    products: inserted
  };
}

async function deleteCatalogProducts(cfgOrId = {}, payload = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, error: 'Kredensial Supabase belum dikonfigurasi pada akun ini.' };
  }

  if (payload.semua === true && payload.konfirmasi_hapus_semua !== true) {
    return {
      ok: false,
      error: 'Penghapusan seluruh katalog memerlukan konfirmasi eksplisit.'
    };
  }

  if (!hasExplicitProductFilter(payload)) {
    return {
      ok: false,
      error: 'Sebutkan nama produk, kategori, atau syarat produk yang ingin dihapus.'
    };
  }

  const tables = getTableNames(cfg);
  const fetched = await fetchRemoteTableRows(supabase, tables.products, 50000, 1000);
  if (!fetched.ok) {
    return { ok: false, error: fetched.error };
  }

  const matched = filterCatalogRowsByCriteria(fetched.rows, payload);
  if (matched.length === 0) {
    return {
      ok: false,
      error: 'Tidak ditemukan produk yang cocok dengan kriteria penghapusan.'
    };
  }

  const idsToDelete = matched.map((r) => r.id).filter(Boolean);
  for (let i = 0; i < idsToDelete.length; i += 100) {
    const chunk = idsToDelete.slice(i, i + 100);
    const { error: delErr } = await supabase
      .from(tables.products)
      .delete()
      .in('id', chunk);
    if (delErr) {
      return { ok: false, error: delErr.message };
    }
  }

  syncMutatedProductsToLocalMirror(mirrorBotId, [], idsToDelete);
  invalidateSupabaseCache('products');

  return {
    ok: true,
    deleted: matched
  };
}

async function updateCatalogProductsEnhanced(cfgOrId = {}, payload = {}) {
  const cfg = getEffectiveBotConfig(cfgOrId);
  const mirrorBotId = resolveMirrorBot(cfg);
  const supabase = getSupabaseClient(cfg);
  if (!supabase) {
    return { ok: false, error: 'Kredensial Supabase belum dikonfigurasi pada akun ini.' };
  }

  if (!hasExplicitProductFilter(payload)) {
    return {
      ok: false,
      error: 'Sebutkan nama produk, kategori, atau syarat produk yang ingin diperbarui.'
    };
  }

  const updateFields = {};

  if (payload.harga !== undefined && payload.harga !== null && payload.harga !== '') {
    const h = Number(payload.harga);
    if (!Number.isFinite(h) || h < 0) {
      return { ok: false, error: 'Nominal harga normal tidak valid.' };
    }
    updateFields.harga = h;
  }

  if (payload.harga_promo !== undefined || payload.is_promo !== undefined) {
    if (payload.is_promo === false || Number(payload.harga_promo) === 0) {
      updateFields.harga_promo = 0;
      updateFields.is_promo = false;
    } else if (payload.harga_promo !== undefined) {
      const hp = Number(payload.harga_promo);
      if (!Number.isFinite(hp) || hp < 0) {
        return { ok: false, error: 'Nominal harga promo tidak valid.' };
      }
      updateFields.harga_promo = hp;
      updateFields.is_promo = payload.is_promo !== undefined ? Boolean(payload.is_promo) : hp > 0;
    } else if (payload.is_promo !== undefined) {
      updateFields.is_promo = Boolean(payload.is_promo);
    }
  }

  const rawNewCat = payload.kategori_baru ?? payload.new_kategori ?? payload.target_kategori;
  if (rawNewCat !== undefined) {
    const catCheck = validateProductCategory(rawNewCat, '', false);
    if (!catCheck.ok) {
      return { ok: false, error: catCheck.error };
    }
    updateFields.kategori = catCheck.value;
  }

  if (payload.snk_promo !== undefined || payload.snk !== undefined) {
    const snkVal = String(payload.snk_promo ?? payload.snk ?? '').trim();
    updateFields.snk_promo = snkVal || null;
  }

  if (payload.min_pemesanan_promo !== undefined && payload.min_pemesanan_promo !== null) {
    const minVal = Math.max(1, parseInt(payload.min_pemesanan_promo, 10) || 1);
    updateFields.min_pemesanan_promo = minVal;
  }

  if (payload.max_pemesanan_promo !== undefined) {
    const rawMax = payload.max_pemesanan_promo;
    updateFields.max_pemesanan_promo =
      rawMax !== null && rawMax !== '' && Number(rawMax) > 0
        ? parseInt(rawMax, 10)
        : null;
  }

  if (payload.deskripsi !== undefined) {
    const descVal = String(payload.deskripsi || '').trim();
    updateFields.deskripsi = descVal || null;
  }

  if (payload.image !== undefined) {
    const imgVal = String(payload.image || '').trim();
    updateFields.image = imgVal || null;
  }

  const rawNewName = payload.nama_baru ?? payload.new_nama;
  if (rawNewName !== undefined && String(rawNewName).trim()) {
    updateFields.nama = String(rawNewName).trim();
  }

  if (Object.keys(updateFields).length === 0) {
    return { ok: false, error: 'Tidak ada kolom yang diperbarui.' };
  }

  const tables = getTableNames(cfg);
  const fetched = await fetchRemoteTableRows(supabase, tables.products, 50000, 1000);
  if (!fetched.ok) {
    return { ok: false, error: fetched.error };
  }

  const matched = filterCatalogRowsByCriteria(fetched.rows, payload);
  if (matched.length === 0) {
    return {
      ok: false,
      error: 'Tidak ada produk yang cocok dengan kriteria pencarian.'
    };
  }

  if (updateFields.nama) {
    if (matched.length > 1) {
      return {
        ok: false,
        error: 'Perubahan nama produk hanya bisa dilakukan untuk 1 produk pada satu waktu karena nama produk bersifat unik.'
      };
    }
    const targetLower = updateFields.nama.toLowerCase();
    const conflict = fetched.rows.find(
      (r) => r.id !== matched[0].id && String(r.nama || '').trim().toLowerCase() === targetLower
    );
    if (conflict) {
      return {
        ok: false,
        error: `Nama produk "${updateFields.nama}" sudah digunakan produk lain.`
      };
    }
  }

  const previousSample = { ...matched[0] };
  const targetIds = matched.map((r) => r.id).filter(Boolean);
  const updatedRows = [];

  for (let i = 0; i < targetIds.length; i += 100) {
    const chunk = targetIds.slice(i, i + 100);
    const { data: updData, error: updErr } = await supabase
      .from(tables.products)
      .update(updateFields)
      .in('id', chunk)
      .select('*');

    if (updErr) {
      return { ok: false, error: updErr.message };
    }
    if (Array.isArray(updData)) {
      updatedRows.push(...updData);
    }
  }

  syncMutatedProductsToLocalMirror(mirrorBotId, updatedRows, []);
  invalidateSupabaseCache('products');

  return {
    ok: true,
    products: updatedRows,
    previous: previousSample
  };
}

async function buildAdminBusinessContext(...args) {
  await syncPosFinanceTablesIfNeeded(args[0], Boolean(args[0]?.forceSync));
  const origCtx = await _origBuildAdminBusinessContext(...args);
  const deterministicBlock = buildDeterministicPosBlockFromLocalDb(args[0], args[1], args[2]);
  if (!deterministicBlock) return origCtx;
  return `${deterministicBlock}\n\n${origCtx || ''}`.trim();
}

async function buildDirectDailyFinanceReport(cfg = {}, userMessage = '', recentUserMessages = []) {
  if (typeof syncPosFinanceTablesIfNeeded === 'function') {
    await syncPosFinanceTablesIfNeeded(cfg, true);
  }

  const sqliteDb = _getLocalSqliteDb();
  if (!sqliteDb) {
    return '⚠️ Data transaksi POS belum tersedia di database lokal. Jalankan */bot sync* terlebih dahulu.';
  }

  const effCfg = typeof cfg === 'object' && cfg !== null ? getEffectiveBotConfig(cfg) : {};
  const mirrorBotId = resolveMirrorBot(effCfg);
  const lowerMsg = String(userMessage || '').toLowerCase();
  const wantsAllStores = /\b(?:semua\s+(?:toko|cabang)|gabungan|keseluruhan)\b/.test(lowerMsg);
  const storeFilter = wantsAllStores
    ? ''
    : typeof cfg === 'string'
      ? cfg
      : (cfg?.storeFilter || resolveStoreFilter(effCfg));

  const extractedDate = typeof extractTargetDateWita === 'function'
    ? extractTargetDateWita(userMessage, recentUserMessages)
    : '';
  const targetDate = (typeof cfg === 'object' && cfg?.targetDate)
    ? String(cfg.targetDate)
    : (extractedDate || _getWitaDateString());

  const posBlock = buildDeterministicPosBlockFromLocalDb(cfg, userMessage, recentUserMessages);
  if (!posBlock) {
    return '⚠️ Data transaksi POS belum tersedia di database lokal. Jalankan */bot sync* terlebih dahulu.';
  }

  const matchStore = (row) => {
    if (!storeFilter) return true;
    const rowStore = String(row.toko || row.cabang || row.store || '').trim();
    if (!rowStore || /^(pusat|semua|all)$/i.test(rowStore)) return true;
    return typeof matchesStoreFilter === 'function'
      ? matchesStoreFilter(rowStore, storeFilter)
      : rowStore.toLowerCase().includes(String(storeFilter).trim().toLowerCase());
  };

  const piutangMap = getPiutangLookupMap(mirrorBotId);
  const utangMap = getUtangLookupMap(mirrorBotId);
  const allRows = _queryLocalMirrorTable(sqliteDb, 'sb_transaksi', mirrorBotId)
    .filter((r) => !isDeletedTransactionRow(r));

  const dailyNonTransfer = allRows
    .filter((r) => !_isTransferMutationRow(r) && matchStore(r))
    .filter((r) => getKasirDayOnly(r.waktu || r.tanggal || r.created_at || '') === targetDate)
    .map((r) => {
      const idKey = String(r.id || '').trim();
      return normalizeTransactionRow(
        r,
        idKey ? piutangMap.get(idKey) || null : null,
        idKey ? utangMap.get(idKey) || null : null
      );
    })
    .filter((tx) => !tx.isRefund);

  // Hanya masukkan transaksi dengan uang masuk/keluar aktual > 0 (jangan masukkan yang Rp 0)
  const masukList = dailyNonTransfer.filter((tx) => tx.direction === 'in' && Number(tx.paid || 0) > 0);
  const keluarList = dailyNonTransfer.filter((tx) => tx.direction === 'out' && Number(tx.paid || 0) > 0);
  const unpaidMasukList = dailyNonTransfer.filter(
    (tx) => tx.direction === 'in' && Number(tx.paid || 0) === 0 && Number(tx.total || 0) > 0
  );

  const parseLineVal = (prefix) => {
    const line = posBlock.split('\n').find((l) => l.startsWith(prefix));
    return line ? line.split(':').slice(1).join(':').trim() : 'Rp 0';
  };

  const totalMasukStr = parseLineVal('Total Pemasukan/Omzet');
  const totalKeluarStr = parseLineVal('Total Pengeluaran');
  const surplusStr = parseLineVal('Surplus/Defisit Bersih');

  // Pisahkan Order Baru (Lunas) vs Pelunasan Piutang Lama
  const sameDayUnpaidByCode = new Map();
  for (const uTx of unpaidMasukList) {
    if (uTx.code) {
      sameDayUnpaidByCode.set(uTx.code.toUpperCase(), Number(uTx.total || 0));
    }
  }

  let orderBaruLunas = 0;
  let pelunasanPiutangLama = 0;

  for (const tx of masukList) {
    const paidAmt = Number(tx.paid || 0);
    const labelText = `${tx.category || ''} ${tx.keterangan || ''} ${tx.itemsSummary || ''}`;
    const isPelunasan = /\b(?:pelunasan|penerimaan\s+piutang|bayar\s+piutang)\b/i.test(labelText);

    if (!isPelunasan) {
      orderBaruLunas += paidAmt;
    } else {
      let settledTodayAmt = 0;
      for (const [uCode, uTotal] of sameDayUnpaidByCode.entries()) {
        if (labelText.toUpperCase().includes(uCode)) {
          settledTodayAmt += Math.min(paidAmt - settledTodayAmt, uTotal);
        }
      }
      orderBaruLunas += settledTodayAmt;
      pelunasanPiutangLama += Math.max(0, paidAmt - settledTodayAmt);
    }
  }

  // Ambil daftar mutasi peralihan dana dari posBlock
  const peralihanHeader = posBlock.split('\n').find((l) => l.startsWith('Jumlah Mutasi Peralihan Saldo:'));
  const peralihanMatch = peralihanHeader && peralihanHeader.match(/:\s*(\d+)\s+mutasi\s+\(Total Nominal:\s*([^)]+)\)/i);
  const trfItems = [];
  if (peralihanMatch && Number(peralihanMatch[1]) > 0) {
    const posLines = posBlock.split('\n');
    const trfStartIdx = posLines.indexOf(peralihanHeader) + 1;
    for (let i = trfStartIdx; i < posLines.length; i++) {
      if (!posLines[i].startsWith('  ')) break;
      trfItems.push(posLines[i].trim().replace(/->/g, '→'));
    }
  }

  // Hitung rincian pergerakan per akun (Opsi 1)
  const defaultWallets = ['Cash Vi Printing', 'Cash Muflih Print', 'Rekening', 'Kas Bendahara'];
  const accountFlow = {};
  const ensureWallet = (name) => {
    const key = String(name || '').trim();
    if (!key || key === '-' || key === 'Belum Bayar' || key === 'Utang / Bayar Nanti') return null;
    if (!accountFlow[key]) {
      accountFlow[key] = { inAmt: 0, outAmt: 0, trfIn: 0, trfOut: 0, fromSet: new Set(), toSet: new Set() };
    }
    return accountFlow[key];
  };
  defaultWallets.forEach(ensureWallet);

  for (const tx of masukList) {
    const w = ensureWallet(tx.paymentMethod);
    if (w) w.inAmt += Number(tx.paid || 0);
  }
  for (const tx of keluarList) {
    const w = ensureWallet(tx.paymentMethod);
    if (w) w.outAmt += Number(tx.paid || 0);
  }
  for (const line of trfItems) {
    const m = line.match(/^\d+\.\s*\[[^\]]+\]\s*(.+?)\s*(?:→|->)\s*(.+?):\s*Rp\s*([\d.]+)/i);
    if (m) {
      const dari = m[1].trim();
      const ke = m[2].trim();
      const nom = Number(m[3].replace(/\./g, '')) || 0;
      const wFrom = ensureWallet(dari);
      const wTo = ensureWallet(ke);
      if (wFrom) {
        wFrom.trfOut += nom;
        wFrom.toSet.add(ke);
      }
      if (wTo) {
        wTo.trfIn += nom;
        wTo.fromSet.add(dari);
      }
    }
  }

  const akunFlowLines = Object.entries(accountFlow)
    .filter(([, f]) => (f.inAmt || 0) !== 0 || (f.outAmt || 0) !== 0 || (f.trfIn || 0) !== 0 || (f.trfOut || 0) !== 0)
    .map(([akun, f]) => {
    const net = f.inAmt - f.outAmt + f.trfIn - f.trfOut;
    const parts = [];
    if (f.inAmt > 0) parts.push(`+${_formatRupiah(f.inAmt)} (masuk)`);
    if (f.trfIn > 0) {
      const src = [...f.fromSet].join(', ');
      parts.push(`+${_formatRupiah(f.trfIn)} (terima${src ? ' dari ' + src : ''})`);
    }
    if (f.trfOut > 0) {
      const dst = [...f.toSet].join(', ');
      parts.push(`− ${_formatRupiah(f.trfOut)} (setor${dst ? ' ke ' + dst : ''})`);
    }
    if (f.outAmt > 0) parts.push(`− ${_formatRupiah(f.outAmt)} (keluar)`);

    if (parts.length === 0) {
      return `• *${akun}*: *Rp 0*`;
    }
    return `• *${akun}*: ${parts.join(' ')} = *${_formatSignedRupiah(net)}*`;
  });

  const lines = [
    `📊 *LAPORAN KEUANGAN — ${targetDate}*`,
    storeFilter ? `_Cabang: ${storeFilter}_` : '_Semua Cabang_',
    '',
    '💰 *RINGKASAN ARUS KAS*',
    `• Total Uang Diterima: *${totalMasukStr}* (${masukList.length} transaksi)`,
    `  ├─ Order Baru (Lunas): *${_formatRupiah(orderBaruLunas)}*`,
    `  └─ Pelunasan Piutang Lama: *${_formatRupiah(pelunasanPiutangLama)}*`,
    `• Total Uang Keluar: *${keluarList.length > 0 ? '-' + totalKeluarStr : 'Rp 0'}* (${keluarList.length} transaksi)`,
    `• Arus Kas Bersih Hari Ini: *${surplusStr}*`,
    '',
    '🏦 *RINCIAN PERGERAKAN PER AKUN*',
    ...akunFlowLines,
    '',
    `📥 *UANG MASUK (${masukList.length} Transaksi)*`
  ];

  if (masukList.length > 0) {
    masukList.forEach((tx, idx) => {
      const nom = Number(tx.paid || 0);
      const who = tx.customerName && tx.customerName !== 'Pelanggan' ? ` — a.n. *${tx.customerName}*` : '';
      lines.push(`${idx + 1}. *${tx.code || '-'}* • *${_formatRupiah(nom)}* _(${tx.paymentMethod})_`);
      lines.push(`   ↳ ${tx.itemsSummary}${who}`);
    });
  } else {
    lines.push('• Tidak ada uang masuk.');
  }

  lines.push('', `📤 *UANG KELUAR (${keluarList.length} Transaksi)*`);
  if (keluarList.length > 0) {
    keluarList.forEach((tx, idx) => {
      const nom = Number(tx.paid || 0);
      const who = tx.customerName && tx.customerName !== 'Pelanggan' ? ` (${tx.customerName})` : '';
      lines.push(`${idx + 1}. *${tx.code || '-'}* • *${_formatRupiah(nom)}* _(${tx.paymentMethod})_`);
      lines.push(`   ↳ ${tx.itemsSummary}${who}`);
    });
  } else {
    lines.push('• Tidak ada uang keluar.');
  }

  if (trfItems.length > 0) {
    lines.push(
      '',
      `🔄 *PERALIHAN DANA ANTAR AKUN (${peralihanMatch[1]} Mutasi — Total: ${peralihanMatch[2]})*`,
      '_(Tidak dihitung sebagai omzet maupun pengeluaran)_',
      ...trfItems
    );
  }

  return lines.join('\n');
}
module.exports = {
  buildDirectDailyFinanceReport,
  validateProductCategory,
  addCatalogProducts,
  deleteCatalogProducts,
  updateCatalogProductsEnhanced,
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
  updateProductPrice: updateCatalogProductsEnhanced,
  upsertCustomerLead
};