function __resolveAccountMinPriceText(cfg, currentVars) {
  const fallback = String(currentVars?.harga_mulai || currentVars?.starting_price || '').trim();
  const idBlob = `${cfg?.id || ''} ${cfg?.bot_id || ''} ${cfg?.store_name || ''} ${cfg?.account_name || ''} ${cfg?.store_wa_number || ''}`.toLowerCase();
  const isAimKreasi = idBlob.includes('aimkreasi') || idBlob.includes('aim kreasi') || idBlob.includes('6285136284050');
  if (!isAimKreasi) return fallback;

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
  return fallback;
}

const fs = require('fs');
const path = require('path');
const dbStore = require('../../database');
const {
  PORT,
  AUTH_BASE_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  RUNTIME_STATE_PATH,
  getBotLidMap
} = require('../state');

const DEFAULT_BOT_FOOTER_TEMPLATE =
  '🤖 _Pesan ini dibalas otomatis oleh Bot {nama_toko}. Ketik *4* jika ingin terhubung langsung dengan Admin._';

// ============================================================================
// RINGKASAN STATUS RUNTIME SERVER
// ============================================================================
function writeRuntimeSummaryFile() {
  try {
    const accounts = dbStore.listAccounts();
    const summary = {
      updated_at: dbStore.nowIso(),
      port: PORT,
      total_accounts: accounts.length,
      connected_accounts: accounts.filter((a) => a.status === 'connected').length,
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.bot_role_name,
        status: a.status,
        enabled: a.enabled,
        ai_enabled: a.ai_enabled
      }))
    };
    fs.writeFileSync(RUNTIME_STATE_PATH, JSON.stringify(summary, null, 2));
  } catch (_) {}
}

// ============================================================================
// HELPER WAKTU, TANGGAL & KALENDER WITA (ASIA/MAKASSAR)
// ============================================================================
function getWitaParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Makassar',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = formatter.formatToParts(date);
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dayStr = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);

  return {
    dayIndex: weekdayMap[dayStr] ?? 1,
    hour,
    minute,
    totalMinutes: hour * 60 + minute
  };
}

function getWitaGreeting() {
  const { hour } = getWitaParts();
  if (hour >= 4 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

function getWitaDateBounds() {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date()); // YYYY-MM-DD
  const monthPrefix = todayStr.slice(0, 7); // YYYY-MM
  const todayStartIso = `${todayStr}T00:00:00`;
  const monthStartIso = `${monthPrefix}-01T00:00:00`;
  return { todayStr, monthPrefix, todayStartIso, monthStartIso };
}

function shiftWitaDateStr(baseYmd, deltaDays) {
  const ms = Date.parse(`${baseYmd}T12:00:00+08:00`) + deltaDays * 24 * 3600 * 1000;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(ms));
}

function extractTargetDateWita(
  message,
  fallbackMessages = [],
  todayStr = getWitaDateBounds().todayStr
) {
  const monthMap = {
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

  const currentYear = todayStr.slice(0, 4);
  const currentMonth = todayStr.slice(5, 7);
  const pad2 = (n) => String(n).padStart(2, '0');

  const parseFromText = (raw) => {
    const text = String(raw || '').toLowerCase();
    if (!text) return '';

    // 1. Format YYYY-MM-DD
    const isoMatch = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    if (isoMatch) {
      return `${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}`;
    }

    // 2. Format nama bulan Indonesia: "28 november" atau "28 nov 2026"
    const indoMonthMatch = text.match(
      /\b(\d{1,2})\s+(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|agt|september|sep|oktober|okt|november|nov|desember|des)(?:\s+(20\d{2}))?\b/
    );
    if (indoMonthMatch) {
      const dd = pad2(indoMonthMatch[1]);
      const mm = monthMap[indoMonthMatch[2]];
      const yyyy = indoMonthMatch[3] || currentYear;
      return `${yyyy}-${mm}-${dd}`;
    }

    // 3. Format DD/MM/YYYY atau DD-MM-YYYY
    const dmyMatch = text.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](20\d{2}))?\b/);
    if (dmyMatch) {
      const dd = pad2(dmyMatch[1]);
      const mm = pad2(dmyMatch[2]);
      const yyyy = dmyMatch[3] || currentYear;
      if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
        return `${yyyy}-${mm}-${dd}`;
      }
    }

    // 4. Relatif: kemarin / X hari lalu / tanggal X
    if (/\b(?:kemarin|kemaren)\b/.test(text)) {
      return shiftWitaDateStr(todayStr, -1);
    }
    const daysAgoMatch = text.match(/\b(\d{1,2})\s+hari\s+(?:yang\s+)?lalu\b/);
    if (daysAgoMatch) {
      return shiftWitaDateStr(todayStr, -Number(daysAgoMatch[1]));
    }
    const tglOnlyMatch = text.match(/\b(?:tanggal|tgl)\s+(\d{1,2})\b/);
    if (tglOnlyMatch) {
      const dd = pad2(tglOnlyMatch[1]);
      if (Number(dd) >= 1 && Number(dd) <= 31) {
        return `${currentYear}-${currentMonth}-${dd}`;
      }
    }

    return '';
  };

  const direct = parseFromText(message);
  if (direct) return direct;

  for (let i = fallbackMessages.length - 1; i >= 0; i -= 1) {
    const prev = parseFromText(fallbackMessages[i]);
    if (prev) return prev;
  }
  return '';
}

function formatDbWitaIso(ms = Date.now()) {
  const d = new Date(ms);
  const datePart = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Makassar',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(d);
  return `${datePart}T${timePart}`;
}

function parseDbWitaMs(isoValue) {
  if (!isoValue) return NaN;
  if (isoValue instanceof Date) return isoValue.getTime();
  const str = String(isoValue).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}(?::\d{2})?)/);
  if (match) {
    const timeFull = match[2].length === 5 ? `${match[2]}:00` : match[2];
    return Date.parse(`${match[1]}T${timeFull}+08:00`);
  }
  return Date.parse(str);
}

function formatWitaDateTime(isoValue) {
  if (!isoValue) return '-';
  const formatDateObjWita = (dateObj) => {
    if (Number.isNaN(dateObj.getTime())) return '-';
    const datePart = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Makassar',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dateObj);
    const timePart = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Makassar',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(dateObj);
    return `${datePart} ${timePart} WITA`;
  };

  if (isoValue instanceof Date) {
    return formatDateObjWita(isoValue);
  }

  const str = String(isoValue).trim();
  // Konversi jika string memiliki zona waktu (mis. 'Z' dari SQLite toISOString() atau '+08:00')
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    return formatDateObjWita(new Date(str));
  }

  // Jika string waktu lokal tanpa zona waktu (mis. kolom waktu Supabase yang sudah WITA)
  const match = str.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/);
  if (match) {
    return `${match[1]} ${match[2]} WITA`;
  }
  return str;
}

function getWitaDayOnly(isoValue) {
  if (!isoValue) return '';
  if (isoValue instanceof Date) {
    if (Number.isNaN(isoValue.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Makassar',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(isoValue);
  }

  const str = String(isoValue).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function formatDiffDurationIndo(diffMs) {
  const totalMin = Math.max(0, Math.round(diffMs / 60000));
  if (totalMin < 1) return 'baru saja (< 1 menit)';
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} menit`;
  if (mins === 0) return `${hours} jam`;
  return `${hours} jam ${mins} menit`;
}

function buildWitaCalendarContext(cfg = {}) {
  const dayNames = ['Minggu (Ahad)', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const enShortToIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const offDays = new Set(
    String(cfg.off_hours_days ?? '0')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '')
      .map(Number)
  );
  const openTime = cfg.off_hours_end || '08:00';
  const closeTime = cfg.off_hours_start || '18:00';

  const offDayNames = dayNames.filter((_, idx) => offDays.has(idx));
  const scheduleLines = [];
  const nowMs = Date.now();

  for (let offset = 0; offset < 7; offset += 1) {
    const targetDate = new Date(nowMs + offset * 24 * 3600 * 1000);
    const enWeekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Makassar',
      weekday: 'short'
    }).format(targetDate);
    const dayIndex = enShortToIndex[enWeekday] ?? 0;

    const dateLabel = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Makassar',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(targetDate);
    const dayName = dayNames[dayIndex] || '';
    const isHoliday = offDays.has(dayIndex);
    const statusLabel = isHoliday
      ? 'HARI LIBUR / TUTUP REGULER'
      : `BUKA (${openTime} – ${closeTime} WITA)`;

    let relativeTag = '';
    if (offset === 0) relativeTag = 'HARI INI';
    else if (offset === 1) relativeTag = 'BESOK';
    else if (offset === 2) relativeTag = 'BESOK LUSA (LUSA)';

    const prefix = relativeTag ? `${relativeTag} (${dayName}, ${dateLabel})` : `${dayName}, ${dateLabel}`;
    scheduleLines.push(`  • ${prefix}: ${statusLabel}`);
  }

  return [
    `- Jadwal Libur Mingguan Toko: ${offDayNames.length > 0 ? offDayNames.join(', ') : 'Tidak ada'}`,
    `- Kalender & Status Buka/Libur 7 Hari ke Depan (WITA):`,
    ...scheduleLines
  ].join('\n');
}

// ============================================================================
// HELPER JAM OPERASIONAL & JAM AMAN BROADCAST
// ============================================================================
function parseMinutes(hhmm, fallbackMin) {
  const match = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallbackMin;
  return Number(match[1]) * 60 + Number(match[2]);
}

function isCurrentlyOffHours(cfg) {
  if (cfg && cfg.off_hours_enabled !== undefined && cfg.off_hours_enabled !== null) {
    const v = cfg.off_hours_enabled;
    if (v === false || v === 0 || v === '0' || String(v).toLowerCase() === 'false') {
      return false;
    }
  }
  const { dayIndex, totalMinutes } = getWitaParts();
  const offDays = String(cfg.off_hours_days ?? '0')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map(Number);

  if (offDays.includes(dayIndex)) return true;

  const startMin = parseMinutes(cfg.off_hours_start, 18 * 60);
  const endMin = parseMinutes(cfg.off_hours_end, 8 * 60);

  if (startMin === endMin) return false;
  if (startMin > endMin) {
    return totalMinutes >= startMin || totalMinutes < endMin;
  }
  return totalMinutes >= startMin && totalMinutes < endMin;
}

function isWithinBroadcastSafeHours() {
  const { totalMinutes } = getWitaParts();
  return totalMinutes >= 8 * 60 && totalMinutes < 21 * 60;
}

// ============================================================================
// HELPER VARIABEL TOKO, VARIABEL BALASAN, FOOTER BOT & SPINTAX
// ============================================================================
function applyStoreVariables(text, cfg = {}) {
  const storeName = String(cfg.store_name || cfg.account_name || '').trim();
  const storeAdmin = String(cfg.store_admin_name || '').trim();
  const storeWa = String(cfg.store_wa_number || '').trim();
  const storeAddress = String(cfg.store_address || '').trim();
  const storeMaps = String(cfg.store_maps_url || cfg.store_maps || '').trim();
  const storeWeb = String(cfg.store_website || '').trim();
  const storeHours = String(
    cfg.store_hours ||
      `Senin - Sabtu, ${cfg.off_hours_end || '08:00'} - ${cfg.off_hours_start || '18:00'} WITA`
  ).trim();
  const bank = String(cfg.store_bank_name || cfg.bank_name || '').trim();
  const norek = String(cfg.store_account_number || cfg.account_number || '').trim();
  const holder = String(cfg.store_account_holder || cfg.account_holder || '').trim();
  const extraAccounts = String(cfg.store_extra_accounts || '').trim();

  const paymentLines = [];
  if (bank) paymentLines.push(`🏦 *${bank}*`);
  if (norek) paymentLines.push(`No. Rekening: *${norek}*`);
  if (holder) paymentLines.push(`Atas Nama: *${holder}*`);
  if (extraAccounts) paymentLines.push(extraAccounts);
  const paymentInfo = paymentLines.join('\n');

  return String(text || '')
    .replace(/\{\{\s*store_name\s*\}\}|\{nama_toko\}/gi, storeName)
    .replace(/\{\{\s*store_address\s*\}\}|\{alamat_toko\}/gi, storeAddress)
    .replace(/\{\{\s*store_maps\s*\}\}|\{maps_toko\}/gi, storeMaps)
    .replace(/\{\{\s*store_whatsapp\s*\}\}|\{wa_toko\}/gi, storeWa)
    .replace(/\{\{\s*store_website\s*\}\}|\{web_toko\}/gi, storeWeb)
    .replace(/\{\{\s*store_admin\s*\}\}|\{nama_admin\}/gi, storeAdmin)
    .replace(/\{\{\s*store_hours\s*\}\}/gi, storeHours)
    .replace(/\{\{\s*(?:store_bank|store_bank_name)\s*\}\}|\{bank_toko\}/gi, bank)
    .replace(/\{\{\s*(?:store_norek|store_account_number)\s*\}\}|\{norek_toko\}|\{norek\}/gi, norek)
    .replace(/\{\{\s*(?:store_account_holder|account_holder)\s*\}\}|\{atas_nama_toko\}/gi, holder)
    .replace(/\{\{\s*(?:store_payment_info|info_rekening)\s*\}\}|\{info_rekening\}/gi, paymentInfo)
    .replace(/\{peran_bot\}/gi, String(cfg.bot_role_name || 'Customer Service').trim());
}

function applyReplyVariables(template, ctx = {}, cfg = {}) {
  const nama = ctx.nama || 'Kak';
  const nomor = ctx.nomor || '';
  const pesan = ctx.pesan || '';
  const salam = getWitaGreeting();
  const sapaanAwal = ctx.isFirstGreeting ? `Halo Kak *${nama}*, ` : '';
  const minPriceText = typeof __resolveAccountMinPriceText === 'function' ? __resolveAccountMinPriceText(cfg, ctx) : '';

  let withChatVars = String(template || '')
    .replace(/\{sapaan_awal\}/gi, sapaanAwal)
    .replace(/\{salam\}/gi, salam)
    .replace(/\{nama\}/gi, nama)
    .replace(/\{nomor\}/gi, nomor)
    .replace(/\{pesan\}/gi, pesan);

  if (minPriceText) {
    withChatVars = withChatVars.replace(/\{harga_(?:termurah|mulai)\}/gi, minPriceText);
  }

  return applyStoreVariables(withChatVars, cfg);
}

function appendBotFooterIfEnabled(replyText, cfg = {}, options = {}) {
  const baseText = String(replyText || '').trim();
  if (!baseText) return baseText;

  // Jangan tempel catatan kaki pelanggan pada respons asisten internal Admin atau notifikasi grup
  if (options.isAdminContext || options.skipFooter) return baseText;
  if (!cfg || !cfg.bot_footer_enabled) return baseText;

  const rawTemplate = String(cfg.bot_footer_text || '').trim() || DEFAULT_BOT_FOOTER_TEMPLATE;
  const resolvedFooter = applyStoreVariables(rawTemplate, cfg).trim();
  if (!resolvedFooter) return baseText;

  // Cegah duplikasi jika catatan kaki sudah ada di akhir pesan
  if (baseText.endsWith(resolvedFooter)) return baseText;

  return `${baseText}\n\n${resolvedFooter}`;
}

function renderSpintax(template, ctx = {}, cfg = {}) {
  const spun = String(template || '').replace(/\{([^{}|]+\|[^{}]+)\}/g, (_, choicesStr) => {
    const opts = choicesStr
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : '';
  });

  const withRecipientVars = spun
    .replace(/\{nama\}/gi, ctx.name || 'Kak')
    .replace(/\{nomor\}/gi, ctx.phone || '')
    .replace(/\{salam\}/gi, getWitaGreeting());

  return applyStoreVariables(withRecipientVars, cfg);
}

function renderRuntimePromptTemplate(template, vars = {}, cfg = {}) {
  const raw = String(template || '').trim();
  if (!raw) return '';
  const withRuntimeVars = raw
    .replace(/\{status_sesi\}/gi, vars.sessionStatus || '')
    .replace(/\{status_admin_assist\}/gi, vars.adminAssistStatus || '')
    .replace(/\{status_jam_kerja\}/gi, vars.offHoursStatus || '')
    .replace(/\{jam_buka\}/gi, vars.openTime || '')
    .replace(/\{jam_tutup\}/gi, vars.closeTime || '')
    .replace(/\{nama_pengirim\}/gi, vars.senderName || 'Kak')
    .replace(/\{nomor_pengirim\}/gi, vars.senderNumber || '')
    .replace(/\{peran_pengirim\}/gi, vars.senderRoleLabel || '')
    .replace(/\{waktu_wita\}/gi, vars.witaTime || '');
  return applyStoreVariables(withRuntimeVars, cfg);
}

// ============================================================================
// HELPER PREFIX PERINTAH, NORMALISASI NOMOR & MAPPING LID <-> PN
// ============================================================================
function parsePrefixList(rawPrefixes) {
  return String(rawPrefixes || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function matchAndStripPrefix(text, prefixes) {
  const trimmed = String(text || '').trim();
  const lower = trimmed.toLowerCase();
  for (const pref of prefixes) {
    const pLower = pref.toLowerCase();
    if (lower === pLower) {
      return { matched: true, strippedText: '' };
    }
    if (
      lower.startsWith(pLower) &&
      (trimmed.length === pref.length || /[\s:\n]/.test(trimmed[pref.length]))
    ) {
      return {
        matched: true,
        strippedText: trimmed.slice(pref.length).replace(/^[\s:]+/, '').trim()
      };
    }
  }
  return { matched: false, strippedText: trimmed };
}

function normalizePhoneNumber(raw) {
  const cleaned = String(raw || '').split('@')[0].split(':')[0].trim();
  if (!cleaned) return '';
  if (typeof dbStore.normalizePhone === 'function') {
    const res = dbStore.normalizePhone(cleaned);
    if (res) return String(res).trim();
  }
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

function parsePhoneList(raw) {
  if (!raw) return [];
  let items = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else {
    const str = String(raw).trim();
    if (!str) return [];
    if (str.startsWith('[') && str.endsWith(']')) {
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) items = parsed;
      } catch (_) {}
    }
    if (items.length === 0) {
      items = str.split(/[,;\n]+/);
    }
  }

  const result = [];
  for (const item of items) {
    const text = String(item || '').trim();
    if (!text) continue;
    // Jika dalam satu baris terdapat beberapa nomor terpisah spasi (mis. "08123456789 08987654321")
    const multiMatches = text.match(/(?:\+?62|0)[\d\s-]{8,16}\d/g);
    if (multiMatches && multiMatches.length > 1) {
      for (const m of multiMatches) {
        const norm = normalizePhoneNumber(m);
        if (norm) result.push(norm);
      }
    } else {
      const norm = normalizePhoneNumber(text);
      if (norm) result.push(norm);
    }
  }
  return result;
}

function getAdminNumberSet(cfg = {}) {
  return new Set(
    String(cfg.admin_numbers || '')
      .split(/[\s,;\n]+/)
      .map(dbStore.normalizePhone)
      .filter(Boolean)
  );
}

function getTargetAdminPhones(cfg = {}, fallbackSenderNumber = '') {
  const adminPhones = parsePhoneList(cfg.admin_numbers);
  if (adminPhones.length > 0) return adminPhones;

  const storeWaPhones = parsePhoneList(cfg.store_wa_number);
  if (storeWaPhones.length > 0) return storeWaPhones;

  const fallback = normalizePhoneNumber(fallbackSenderNumber);
  return /^62\d{8,13}$/.test(fallback) ? [fallback] : [];
}

function registerLidPhonePair(botId, rawLid, rawPhone) {
  const lidDigits = String(rawLid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  const phone = normalizePhoneNumber(rawPhone);
  if (!lidDigits || !phone || !/^62\d{8,13}$/.test(phone)) return;
  const map = getBotLidMap(botId);
  map.lidToPhone.set(lidDigits, phone);
  map.phoneToLid.set(phone, lidDigits);
}

function lookupStoredPhoneForLid(botId, lidDigits) {
  if (!lidDigits) return '';
  const map = getBotLidMap(botId);
  if (map.lidToPhone.has(lidDigits)) return map.lidToPhone.get(lidDigits);

  try {
    const revFile = path.join(AUTH_BASE_DIR, botId, `lid-mapping-${lidDigits}_reverse.json`);
    if (fs.existsSync(revFile)) {
      const raw = JSON.parse(fs.readFileSync(revFile, 'utf8'));
      const norm = normalizePhoneNumber(raw);
      if (norm) {
        registerLidPhonePair(botId, lidDigits, norm);
        return norm;
      }
    }
  } catch (_) {}
  return '';
}

function lookupStoredLidForPhone(botId, phone) {
  if (!phone) return '';
  const map = getBotLidMap(botId);
  if (map.phoneToLid.has(phone)) return map.phoneToLid.get(phone);

  try {
    const fwdFile = path.join(AUTH_BASE_DIR, botId, `lid-mapping-${phone}.json`);
    if (fs.existsSync(fwdFile)) {
      const raw = JSON.parse(fs.readFileSync(fwdFile, 'utf8'));
      const lidDigits = String(raw || '').replace(/\D/g, '');
      if (lidDigits) {
        registerLidPhonePair(botId, lidDigits, phone);
        return lidDigits;
      }
    }
  } catch (_) {}
  return '';
}

// ============================================================================
// HELPER FORMAT RUPIAH, UNWRAP PESAN WA & PEMBACA FILE UPLOAD LOKAL
// ============================================================================
function formatRupiah(value) {
  return `Rp ${Number(value).toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
}

function unwrapMessageContent(msg) {
  if (!msg) return null;
  if (msg.ephemeralMessage) return unwrapMessageContent(msg.ephemeralMessage.message);
  if (msg.viewOnceMessage) return unwrapMessageContent(msg.viewOnceMessage.message);
  if (msg.viewOnceMessageV2) return unwrapMessageContent(msg.viewOnceMessageV2.message);
  if (msg.documentWithCaptionMessage) {
    return unwrapMessageContent(msg.documentWithCaptionMessage.message);
  }
  return msg;
}

function readLocalUploadAsBase64(mediaUrl, fallbackMime = 'image/jpeg') {
  if (!mediaUrl) return null;
  const relPath = String(mediaUrl).replace(/^\/+/, '');
  const absPath = path.resolve(PUBLIC_DIR, relPath);
  const uploadsRoot = `${path.resolve(UPLOADS_DIR)}${path.sep}`;
  if (!absPath.startsWith(uploadsRoot) || !fs.existsSync(absPath)) return null;

  const buffer = fs.readFileSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mimeMap = {
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg'
  };
  return {
    base64: buffer.toString('base64'),
    mimeType: mimeMap[ext] || fallbackMime,
    mediaUrl
  };
}

function uniqueModelIds(values) {
  return [...new Set((values || []).map((v) => String(v || '').trim()).filter(Boolean))];
}

function isLikelyTextModel(modelId) {
  return !/(whisper|transcri|speech|audio|tts|embed|rerank|guard|moderation|orpheus)/i.test(modelId);
}

module.exports = {
  DEFAULT_BOT_FOOTER_TEMPLATE,
  writeRuntimeSummaryFile,
  getWitaParts,
  getWitaGreeting,
  getWitaDateBounds,
  shiftWitaDateStr,
  extractTargetDateWita,
  formatDbWitaIso,
  parseDbWitaMs,
  formatWitaDateTime,
  getWitaDayOnly,
  formatDiffDurationIndo,
  buildWitaCalendarContext,
  parseMinutes,
  isCurrentlyOffHours,
  isWithinBroadcastSafeHours,
  applyStoreVariables,
  applyReplyVariables,
  appendBotFooterIfEnabled,
  renderSpintax,
  renderRuntimePromptTemplate,
  parsePrefixList,
  matchAndStripPrefix,
  normalizePhoneNumber,
  parsePhoneList,
  getAdminNumberSet,
  getTargetAdminPhones,
  registerLidPhonePair,
  lookupStoredPhoneForLid,
  lookupStoredLidForPhone,
  formatRupiah,
  unwrapMessageContent,
  readLocalUploadAsBase64,
  uniqueModelIds,
  isLikelyTextModel
};