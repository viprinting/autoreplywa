const ctx = require('./handlerContext');
const { dbStore, normalizePhoneNumber, parsePhoneList, normalizePhone, INDO_CHAT_SLANG_MAP } = ctx;
// Lazy cross-module wrappers (bebas circular dependency)
const toRuleBool = (...args) => ctx.toRuleBool(...args);
const parseRuleKeywords = (...args) => ctx.parseRuleKeywords(...args);
const isConfigFlagEnabled = (...args) => ctx.isConfigFlagEnabled(...args);
const persistBotConfigPatch = (...args) => ctx.persistBotConfigPatch(...args);
const getActivePausedQueue = (...args) => ctx.getActivePausedQueue(...args);
const lookupContactLabel = (...args) => ctx.lookupContactLabel(...args);
const removeNumbersFromListConfig = (...args) => ctx.removeNumbersFromListConfig(...args);
const indexToLetters = (...args) => ctx.indexToLetters(...args);
const getMenuBotAccounts = (...args) => ctx.getMenuBotAccounts(...args);
const listBotRulesSafe = (...args) => ctx.listBotRulesSafe(...args);
const parseGroupTargets = (...args) => ctx.parseGroupTargets(...args);

function executePhoneListAction(botId, cfg, remoteJid, payload = {}) {
  const NL = String.fromCharCode(10);
  const action = String(payload.action || payload.aksi || 'add').toLowerCase();
  const listType = String(payload.type || payload.jenis || payload.target || 'admin').toLowerCase();
  const fld = listType.includes('kecuali') || listType.includes('excl') ? 'excluded_numbers' : 'admin_numbers';
  const lbl = fld === 'admin_numbers' ? 'Nomor Admin' : 'Nomor Dikecualikan';
  const isAll = Boolean(payload.all || payload.semua || /\b(?:all|semua)\b/i.test(String(payload.scope || '')));
  const allAccs = getMenuBotAccounts(botId, cfg);
  const targetAccounts = isAll ? allAccs : allAccs.filter((a) => a.id === botId);
  const scopeLabel = isAll ? `Semua Akun Bot (${targetAccounts.length} akun)` : (targetAccounts[0]?.label || botId);

  if (action === 'list' || action === 'lihat' || action === 'cek') {
    return formatScopedPhoneListReport(targetAccounts, fld === 'admin_numbers' ? 'admin' : 'excluded');
  }

  const rawNums = Array.isArray(payload.numbers) ? payload.numbers : [payload.number, payload.nomor, payload.phone].filter(Boolean);
  const parsed = parsePhoneList(rawNums.join(',')).map((p) => ({ phone: p, name: lookupContactLabel(botId, p) }));
  if (!parsed.length) {
    return '⚠️ Nomor WhatsApp tidak ditemukan. Sebutkan nomor yang ingin diproses.';
  }

  if (action === 'remove' || action === 'hapus' || action === 'delete') {
    const delRes = removePhoneFromAccounts(targetAccounts, fld, parsed.map((x) => x.phone));
    return [`🗑️ Proses hapus dari *${lbl}* (${scopeLabel}):`, delRes.summaryText].join(NL);
  }

  const summaryText = applyPhoneListToAccounts(targetAccounts, fld, parsed, 'add');
  return [
    `✅ Ditambahkan ke *${lbl}* (${scopeLabel}):`,
    ...parsed.map((x) => `• *${x.name}*`),
    '',
    summaryText
  ].join(NL);
}

function normalizeKeywordText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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

function normalizeIndonesianChatText(text) {
  const base = normalizeKeywordText(text).replace(/[?!.,;:()[\]{}"']/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return '';
  return base
    .split(' ')
    .map((tok) => INDO_CHAT_SLANG_MAP[tok] || tok)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGreetingOrGeneralCatalogQuery(text) {
  const norm = normalizeIndonesianChatText(text);
  if (!norm) return false;
  if (
    /^(?:halo+|hallo+|hai+|hi|p|ping|tes+|test|permisi|admin|min|kak|assalamu'?alaikum(?:\s+warahmatullahi\s+wabarakatuh)?|selamat\s+(?:pagi|siang|sore|malam)|pagi|siang|sore|malam|info|katalog|daftar\s+harga|harga|menu|produk)(?:\s+(?:admin|min|kak|bos|gan))?$/i.test(norm)
  ) {
    return true;
  }
  if (norm.split(/\s+/).length <= 5 && /\b(?:info\s+produk|lihat\s+katalog|daftar\s+harga|tanya\s+harga|mau\s+tanya\s+harga)\b/i.test(norm)) {
    return true;
  }
  return false;
}

function extractTargetCustomerJid(argStr, remoteJid, quotedMsg) {
  const rawArg = String(argStr || '').trim();
  if (rawArg.endsWith('@lid')) {
    return { phone: '', jid: rawArg };
  }
  const fromArg = normalizePhone(rawArg);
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

function updatePhoneListConfig(id,fld,items,mode){const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const s=new Set(parsePhoneList(cfg[fld]));for(const it of items){const p=normalizePhoneNumber(typeof it==='object'?it.phone:it);if(p)mode==='remove'?s.delete(p):s.add(p);}const a=Array.from(s);persistBotConfigPatch(id,{[fld]:a.join(fld==='excluded_numbers'?String.fromCharCode(10):', ')});return a;}

function formatPhoneListReport(id,mode='all'){const NL=String.fromCharCode(10);const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const ad=parsePhoneList(cfg.admin_numbers);const ex=parsePhoneList(cfg.excluded_numbers);const out=[];if(mode==='all'||mode==='admin'){out.push('👮 *Daftar Nomor Admin ('+ad.length+'):*');out.push(ad.length?ad.map((p,i)=>(i+1)+'. '+lookupContactLabel(id,p)).join(NL):'(kosong)');}if(mode==='all')out.push('');if(mode==='all'||mode==='excluded'){out.push('🚫 *Daftar Nomor Dikecualikan ('+ex.length+'):*');out.push(ex.length?ex.map((p,i)=>(i+1)+'. '+lookupContactLabel(id,p)).join(NL):'(kosong)');}return out.join(NL);}

function resolveAdminTargetJids(cfg = {}) {
  const rawSources = [
    cfg.admin_numbers,
    cfg.admins,
    cfg.owner_number,
    cfg.admin_phone,
    typeof process !== "undefined" && process.env ? process.env.ADMIN_NUMBERS : ""
  ];
  try {
    if (typeof dbStore.getGlobalSettings === "function") {
      const gs = dbStore.getGlobalSettings();
      if (gs) rawSources.push(gs.admin_numbers, gs.owner_number);
    }
  } catch (_) {}
  const phones = new Set();
  for (const src of rawSources) {
    if (!src) continue;
    let list = [];
    if (Array.isArray(src)) {
      list = src;
    } else if (typeof src === "string") {
      const trimmed = src.trim();
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) list = parsed;
        } catch (_) {}
      }
      if (!list.length) list = trimmed.split(/[\s,;|]+/);
    }
    for (const item of list) {
      const val = typeof item === "object" && item ? (item.phone || item.number || item.jid || "") : String(item || "");
      const norm = normalizePhoneNumber(val);
      if (norm && norm.length >= 8) phones.add(norm);
    }
  }
  return Array.from(phones).map((ph) => ({
    jid: ph + "@s.whatsapp.net",
    label: "Admin (" + ph + ")",
    type: "admin"
  }));
}

function resolveGroupForwardTargetJids(cfg = {}) {
  const rawTargets = typeof parseGroupTargets === "function" ? parseGroupTargets(cfg.group_forward_targets) : [];
  const results = [];
  const seen = new Set();
  for (const te of rawTargets) {
    if (typeof te === "object" && te && te.enabled === false) continue;
    const rawJid = typeof te === "string" ? te : ((te && (te.group_jid || te.jid)) || "");
    if (!rawJid) continue;
    const jid = rawJid.includes("@") ? rawJid : (rawJid + "@g.us");
    if (seen.has(jid)) continue;
    seen.add(jid);
    const label = (typeof te === "object" && te && (te.group_name || te.name || te.label))
      ? String(te.group_name || te.name || te.label)
      : jid;
    results.push({ jid, label, type: "group" });
  }
  return results;
}

function extractMentionedJidsAndNormalizeText(text, cfg = {}, extraJids = []) {
  let outText = String(text || "");
  const jidSet = new Set();
  for (const j of extraJids) {
    if (!j) continue;
    const s = String(j).trim();
    if (s.includes("@")) {
      jidSet.add(s);
    } else {
      const ph = normalizePhoneNumber(s);
      if (ph && ph.length >= 8) jidSet.add(ph + "@s.whatsapp.net");
    }
  }
  if (/(?:^|\s)@admin\b/i.test(outText)) {
    const admins = resolveAdminTargetJids(cfg);
    if (admins.length) {
      const tags = admins.map((a) => {
        jidSet.add(a.jid);
        return "@" + a.jid.split("@")[0];
      }).join(" ");
      outText = outText.replace(/(^|\s)@admin\b/gi, "$1" + tags);
    }
  }
  outText = outText.replace(/(^|[\s(\[{])@(\+?\d{8,15})\b/g, (full, prefix, rawDigits) => {
    const norm = normalizePhoneNumber(rawDigits);
    if (!norm || norm.length < 8) return full;
    jidSet.add(norm + "@s.whatsapp.net");
    return prefix + "@" + norm;
  });
  return { text: outText, mentionedJid: Array.from(jidSet) };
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
    `• Bidang Usaha: *${c.ai_business_field || c.business_field || 'Percetakan & Digital Printing'}*`,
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

Object.assign(ctx, { executePhoneListAction, normalizeKeywordText, normalizeMatchedRule, normalizeIndonesianChatText, isGreetingOrGeneralCatalogQuery, extractTargetCustomerJid, formatPausedDurationInfo, formatPausedListReport, updatePhoneListConfig, formatPhoneListReport, resolveAdminTargetJids, resolveGroupForwardTargetJids, extractMentionedJidsAndNormalizeText, formatScopedPhoneListReport, applyPhoneListToAccounts, removePhoneFromAccounts, formatStoreProfileReport, formatAutoReplyRulesReport });
module.exports = { executePhoneListAction, normalizeKeywordText, normalizeMatchedRule, normalizeIndonesianChatText, isGreetingOrGeneralCatalogQuery, extractTargetCustomerJid, formatPausedDurationInfo, formatPausedListReport, updatePhoneListConfig, formatPhoneListReport, resolveAdminTargetJids, resolveGroupForwardTargetJids, extractMentionedJidsAndNormalizeText, formatScopedPhoneListReport, applyPhoneListToAccounts, removePhoneFromAccounts, formatStoreProfileReport, formatAutoReplyRulesReport };
