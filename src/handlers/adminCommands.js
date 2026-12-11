const ctx = require('./handlerContext');
const { fs, dbStore, sessions, parsePrefixList, matchAndStripPrefix, normalizePhoneNumber, parsePhoneList, lookupStoredPhoneForLid, isCurrentlyOffHours, generateAIReply, updateProductPrice, buildDirectCatalogReply, resolveProductImagesForSending, syncAllSupabaseTablesToLocal, syncSupabaseTableToLocal, getCatalogProducts, buildDirectPriceCalculationReply, sendBotText, revokeBotMessageById, sentBotMessagesHistory, deletedBotMessageIds, qrisSvc, cashierSvc, historySyncSvc, formatMessageWithImages, normalizePhone, pendingUnreadMsgKeys, lastForwardBatch, recentSentBotKeys, alarmSvc, adminMenuSessions, DYNAMIC_ADMIN_FILE, DYNAMIC_ADMIN_TTL_MS, pendingAdminPasswordAuth, ADMIN_PASSWORD_CHALLENGE_TTL_MS, pendingRuleFollowups, pendingCustomerDebounce, recentAdminEscalations, OFF_HOURS_ADMIN_HANDOFF_NOTICE, pathModOffline, OFFLINE_ADMIN_REPLY_FILE } = ctx;
// Lazy cross-module wrappers (bebas circular dependency)
const executeAiActionTags = (...args) => ctx.executeAiActionTags(...args);
const sendProductImagesToChat = (...args) => ctx.sendProductImagesToChat(...args);
const buildRulesReferenceContext = (...args) => ctx.buildRulesReferenceContext(...args);
const isConfigFlagEnabled = (...args) => ctx.isConfigFlagEnabled(...args);
const extractTargetCustomerJid = (...args) => ctx.extractTargetCustomerJid(...args);
const persistBotConfigPatch = (...args) => ctx.persistBotConfigPatch(...args);
const getActivePausedQueue = (...args) => ctx.getActivePausedQueue(...args);
const formatPausedDurationInfo = (...args) => ctx.formatPausedDurationInfo(...args);
const formatPausedListReport = (...args) => ctx.formatPausedListReport(...args);
const trackSentBotMessage = (...args) => ctx.trackSentBotMessage(...args);
const parseVcardContacts = (...args) => ctx.parseVcardContacts(...args);
const updatePhoneListConfig = (...args) => ctx.updatePhoneListConfig(...args);
const lookupContactLabel = (...args) => ctx.lookupContactLabel(...args);
const formatPhoneListReport = (...args) => ctx.formatPhoneListReport(...args);
const extractQuotedSummary = (...args) => ctx.extractQuotedSummary(...args);
const recordSentBotKey = (...args) => ctx.recordSentBotKey(...args);
const extractForwardRichContext = (...args) => ctx.extractForwardRichContext(...args);
const resolveForwardTargetsAndText = (...args) => ctx.resolveForwardTargetsAndText(...args);
const extractMentionedJidsAndNormalizeText = (...args) => ctx.extractMentionedJidsAndNormalizeText(...args);
const executeForwardToTargets = (...args) => ctx.executeForwardToTargets(...args);
const indexToLetters = (...args) => ctx.indexToLetters(...args);
const lettersToIndex = (...args) => ctx.lettersToIndex(...args);
const getMenuBotAccounts = (...args) => ctx.getMenuBotAccounts(...args);
const buildMenu9ScopeSelectionText = (...args) => ctx.buildMenu9ScopeSelectionText(...args);
const buildMenu9ActionSelectionText = (...args) => ctx.buildMenu9ActionSelectionText(...args);
const formatScopedPhoneListReport = (...args) => ctx.formatScopedPhoneListReport(...args);
const applyPhoneListToAccounts = (...args) => ctx.applyPhoneListToAccounts(...args);
const removePhoneFromAccounts = (...args) => ctx.removePhoneFromAccounts(...args);
const listBotRulesSafe = (...args) => ctx.listBotRulesSafe(...args);
const createBotRuleSafe = (...args) => ctx.createBotRuleSafe(...args);
const updateBotRuleSafe = (...args) => ctx.updateBotRuleSafe(...args);
const deleteBotRuleSafe = (...args) => ctx.deleteBotRuleSafe(...args);
const formatStoreProfileReport = (...args) => ctx.formatStoreProfileReport(...args);
const formatAutoReplyRulesReport = (...args) => ctx.formatAutoReplyRulesReport(...args);
const buildMenu8StoreText = (...args) => ctx.buildMenu8StoreText(...args);
const buildMenu9RulesText = (...args) => ctx.buildMenu9RulesText(...args);
const getAllSenderSessionKeys = (...args) => ctx.getAllSenderSessionKeys(...args);
const saveChatLogSafe = (...args) => ctx.saveChatLogSafe(...args);
const loadEscalatedGroupForwards = (...args) => ctx.loadEscalatedGroupForwards(...args);
const saveEscalatedGroupForwards = (...args) => ctx.saveEscalatedGroupForwards(...args);
const getEscalationCustomerKeys = (...args) => ctx.getEscalationCustomerKeys(...args);
const markRecentCustomerMessagesRead = (...args) => ctx.markRecentCustomerMessagesRead(...args);
const wasMessageSentByBot = (...args) => ctx.wasMessageSentByBot(...args);
const buildChatLookupKeys = (...args) => ctx.buildChatLookupKeys(...args);
const findEscalatedCustomerByGroupQuote = (...args) => ctx.findEscalatedCustomerByGroupQuote(...args);

function isRuleRoleMatched(targetRole, senderRole) {
  const target = String(targetRole || 'all').trim().toLowerCase();
  const sender = String(senderRole || 'customer').trim().toLowerCase();

  if (!target || target === 'all' || target === 'semua') return true;
  if (target === 'admin') return sender === 'admin';
  if (target === 'customer' || target === 'user' || target === 'pelanggan') {
    return sender !== 'admin';
  }
  return target === sender;
}

async function runSupabaseSyncForAdmin(cleanBotId, cfg = {}, syncSupabaseFn = null, targetTable = 'all') {
  const normalizedTable = String(targetTable || 'all').trim().toLowerCase();

  if (normalizedTable && normalizedTable !== 'all' && normalizedTable !== 'semua') {
    const singleRes = await syncSupabaseTableToLocal(cfg, normalizedTable);
    if (!singleRes.ok) {
      throw new Error(singleRes.error || `Gagal menyinkronkan tabel ${normalizedTable}`);
    }
    return `✅ *Sinkronisasi Tabel "${normalizedTable}" Selesai*\n• Total data tersimpan ke database lokal: *${singleRes.count} baris*`;
  }

  const res = await syncAllSupabaseTablesToLocal(cfg);
  if (!res || !res.ok) {
    if (typeof syncSupabaseFn === 'function') {
      await syncSupabaseFn(cleanBotId);
      return '✅ Sinkronisasi data dari Supabase ke database lokal selesai.';
    }
    throw new Error(res?.error || res?.message || 'Gagal menyinkronkan data dari Supabase.');
  }

  const t = res.tables || {};
  return [
    `✅ *Sinkronisasi Supabase ke Database Lokal Selesai*`,
    `• Produk & Foto: *${t.products ?? 0}* baris`,
    `• Stok Barang: *${t.stok ?? 0}* baris`,
    `• Transaksi: *${t.transaksi ?? 0}* baris`,
    `• Piutang: *${t.piutang ?? 0}* baris`,
    `• Utang: *${t.utang ?? 0}* baris`,
    `• Total Keseluruhan: *${res.totalRows ?? 0}* baris`
  ].join('\n');
}

async function revokeSentBotMessages(sock, botId, opts = {}) {
  const explicitKey = opts.explicitKey || null;
  const targetJid = String(opts.targetJid || "").trim();
  const count = Math.max(1, Math.min(20, Number(opts.count || 1)));
  const keysToRevoke = [];
  const seenIds = new Set();

  const pushKey = (k) => {
    if (!k || !k.remoteJid || !k.id || seenIds.has(k.id)) return;
    seenIds.add(k.id);
    keysToRevoke.push(k);
  };

  if (explicitKey && explicitKey.remoteJid && explicitKey.id) {
    pushKey(explicitKey);
  } else if (targetJid) {
    const candidateJids = new Set([targetJid]);
    const normPh = normalizePhoneNumber(targetJid);
    if (normPh && !targetJid.endsWith("@g.us")) {
      candidateJids.add(normPh + "@s.whatsapp.net");
    }
    for (const cJid of candidateJids) {
      const memList = recentSentBotKeys.get(botId + ":" + cJid) || [];
      for (let i = memList.length - 1; i >= 0 && keysToRevoke.length < count; i--) {
        pushKey(memList[i].key);
      }
    }
    if (keysToRevoke.length < count) {
      try {
        const _db = dbStore.db || (typeof dbStore.getDb === "function" ? dbStore.getDb() : null);
        if (_db) {
          for (const cJid of candidateJids) {
            const rows = _db.prepare("SELECT reply_message_id, sender_jid FROM wa_logs WHERE bot_id=? AND sender_jid=? AND reply_message_id IS NOT NULL AND reply_message_id != '' ORDER BY id DESC LIMIT ?").all(botId, cJid, count * 2);
            for (const r of rows) {
              if (keysToRevoke.length >= count) break;
              if (r && r.reply_message_id) {
                pushKey({ remoteJid: r.sender_jid || cJid, fromMe: true, id: r.reply_message_id });
              }
            }
          }
        }
      } catch (_) {}
    }
  }

  let revoked = 0;
  const failed = [];
  for (const k of keysToRevoke) {
    try {
      await sock.sendMessage(k.remoteJid, { delete: k });
      revoked++;
      const mapKey = botId + ":" + k.remoteJid;
      const cur = recentSentBotKeys.get(mapKey);
      if (Array.isArray(cur)) {
        recentSentBotKeys.set(mapKey, cur.filter((x) => x.id !== k.id));
      }
      try {
        const _db = dbStore.db || (typeof dbStore.getDb === "function" ? dbStore.getDb() : null);
        if (_db) {
          _db.prepare("UPDATE wa_logs SET reply_message_id = NULL WHERE bot_id=? AND reply_message_id=?").run(botId, k.id);
        }
      } catch (_) {}
    } catch (e) {
      failed.push(e.message || "gagal");
    }
  }
  return { revoked, attempted: keysToRevoke.length, failed };
}

function buildAdminShortcutsSection() {
  const NL = String.fromCharCode(10);
  return [
    '\u26A1 *Cara Pintas Perintah Cepat (Shortcuts):*',
    '',
    '*A. Mode Admin (Dari Nomor Mana Pun):*',
    '\u2022 */admin* atau *!admin* \u2014 Masuk mode Admin 24 jam (tambah *all* untuk semua akun)',
    '\u2022 */admin logout* atau *keluar mode admin* \u2014 Keluar dari mode Admin sementara',
    '\u2022 */admin <password>* \u2014 Masuk mode Admin 24 jam jika password aktif (tambah *all* untuk semua akun)',
    '\u2022 */admin setpassword sandi123* | */admin setpasswordall sandi123* \u2014 Pasang / ubah password Admin',
    '\u2022 */admin cekpassword* | */admin hapuspassword* \u2014 Cek status / hapus password Admin',
    '',
    '🔐 *Penjelasan Password Mode Admin:*',
    '\u2022 *Fungsi:* Mengunci akses masuk *Mode Admin* dari nomor luar yang belum terdaftar di daftar Nomor Admin (nomor admin utama tetap otomatis aktif tanpa password).',
    '\u2022 *Cara Masuk:* Ketik */admin <password>* (1 langkah), atau ketik */admin* lalu balas dengan password saat diminta bot (sesi aktif 24 jam, keluar: */admin logout*).',
    '\u2022 *Atur / Ubah:* Ketik */admin setpassword <sandi>* (akun ini), */admin setpasswordall <sandi>* (semua akun), atau pilih *Menu 5 \u2192 H*.',
    '\u2022 *Cek / Hapus:* Ketik */admin cekpassword* (lihat status/sandi) atau */admin hapuspassword* (nonaktifkan password).',
    '\u2022 */bot simpanadmin 0812xxxx* \u2014 Simpan nomor Admin secara permanen',
    '',
    '*B. Hidupkan / Matikan Bot & AI:*',
    '\u2022 */bot on* | */bot off* \u2014 Hidupkan / matikan bot akun ini (tambah *all* untuk semua akun)',
    '\u2022 */bot ai on* | */bot ai off* \u2014 Hidupkan / matikan balasan AI akun ini',
    '\u2022 */admin onlyme* \u2014 Matikan auto-reply semua nomor kecuali nomor ini (tambah *all* u/ semua akun)',
    '\u2022 */admin semua* \u2014 Buka kembali auto-reply normal untuk semua nomor',
    '\u2022 */bot status* \u2014 Cek status aktif bot, AI & jumlah chat dijeda',
    '',
    '*C. Cara Pintas Lainnya:*',
    '\u2022 */bot pause 0812xxxx* | */bot resume 0812xxxx* \u2014 Jeda / lanjutkan bot pada chat pelanggan',
    '\u2022 */bot paused* \u2014 Lihat daftar chat pelanggan yang sedang dijeda',
    '\u2022 */bot sync* \u2014 Sinkronisasi data & foto produk dari Supabase ke lokal',
    '\u2022 */bot listadmin* | */bot listkecualikan* \u2014 Lihat daftar nomor Admin / Dikecualikan',
    '\u2022 */setgruptf* | */rekapgruptf* | */cocokkantf* \u2014 Grup bukti TF & cocokkan mutasi PDF',
    '\u2022 */autofwd on* | */autofwd off* | */autofwd list* \u2014 Auto-forward pesan grup',
    '\u2022 Reply pesan \u2192 ketik *teruskan ke [no/grup]* | *tarik* \u2014 Teruskan atau hapus pesan bot',
    '\u2022 *alarm [hari] jam 08:00 [pesan]* | *daftar alarm* \u2014 Pengingat & jadwal kirim chat',
    '\u2022 */bot toko* | */bot setnama* | */bot setalamat* | */bot setrekening* \u2014 Cek & ubah data toko',
    '\u2022 */bot rules* | */bot addrule kata => balasan* \u2014 Cek & tambah auto-reply'
  ].join(NL);
}

function buildAdminTaskMenuText(cfg = {}, cleanBotId = 'bot_utama') {
  const NL = String.fromCharCode(10);
  const storeName = String(cfg?.store_name || cfg?.account_name || cleanBotId).trim();
  const _rawAdminRole = String(cfg?.bot_role_name || '').trim(); const botRole = (!_rawAdminRole || /^customer\s*service$/i.test(_rawAdminRole)) ? 'Asisten Admin' : _rawAdminRole;
  return [
    '*Menu Utama ' + botRole + ' \u2014 ' + storeName + '*',
    'Balas dengan *angka (1\u20139)* untuk membuka sub-menu:',
    '',
    '1. *Keuangan, Kasir & Utang/Piutang*',
    '2. *Produk, Harga & Kalkulasi Pesanan*',
    '3. *Stok Inventaris & Sinkronisasi Data*',
    '4. *Kontrol Bot & Jeda Pelanggan*',
    '5. *Kelola Nomor Admin & Dikecualikan*',
    '6. *Grup: Bukti Transfer & Auto-Forward*',
    '7. *Teruskan Pesan, Tarik Chat & Alarm*',
    '8. *Pengaturan Data Toko & Jam Operasional*',
    '9. *Kelola Aturan Auto-Reply & Knowledge Base*',
    '',
    '\uD83D\uDCA1 _Balas *angka (1\u20139)* lalu *huruf (A, B, C...)* pada sub-menu. Ketik *0* untuk kembali ke Menu Utama._',
    '',
    '──────────────',
    buildAdminShortcutsSection()
  ].join(NL);
}

async function handleAdminNumericFlow({ sock, cleanBotId, cfg, remoteJid, rawText, syncSupabaseFn }) {
  const NL = String.fromCharCode(10);
  const key = cleanBotId + ':' + remoteJid;
  const clean = String(rawText || '').trim();
  const numMatch = clean.match(/^(?:no\.?\s*|nomor\s*|pilih\s*|#)?(\d+)\.?$/i);
  const letMatch = clean.match(/^(?:opsi\s*|pilih\s*)?([a-z]{1,2})\.?$/i);
  const session = adminMenuSessions.get(key) || { step: 'main', items: [] };

  if (session.step && session.step.startsWith('cashier_')) {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    const cStep = await cashierSvc.handleCashierMenuStep({ botId: cleanBotId, remoteJid, text: clean, cfg, session });
    if (cStep) {
      adminMenuSessions.set(key, cStep.nextSession || { step: 'main', items: [] });
      return { type: 'reply', text: cStep.replyText };
    }
  }

  if (session.step === 'sub_store_edit_val') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: buildMenu8StoreText() };
    }
    const fieldKey = session.items?.field || '';
    const fieldLabel = session.items?.label || 'Data Toko';
    const patch = {};

    if (fieldKey === 'store_wa_number') {
      const norm = normalizePhoneNumber(clean);
      patch.store_wa_number = norm || clean;
    } else if (fieldKey === 'address_and_maps') {
      const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const urlLine = lines.find((l) => /^https?:\/\//i.test(l));
      const addrLines = lines.filter((l) => !/^https?:\/\//i.test(l));
      if (urlLine && addrLines.length === 0) {
        patch.store_maps_url = urlLine;
      } else {
        if (addrLines.length > 0) patch.store_address = addrLines.join(', ');
        if (urlLine) patch.store_maps_url = urlLine;
      }
    } else if (fieldKey === 'main_bank') {
      const parts = clean.includes('|')
        ? clean.split('|').map((s) => s.trim())
        : clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (parts.length < 2) {
        return {
          type: 'reply',
          text: '⚠️ Format rekening belum lengkap. Gunakan pemisah *|* seperti contoh:\n*BCA | 1234567890 | Muflih Print*\nAtau ketik *0* untuk batal.'
        };
      }
      patch.store_bank_name = parts[0] || '';
      patch.store_account_number = parts[1] || '';
      patch.store_account_holder = parts[2] || '';
    } else if (fieldKey === 'store_extra_accounts') {
      patch.store_extra_accounts = clean === '-' ? '' : clean;
    } else if (fieldKey === 'off_hours_config') {
      if (/^(?:off|nonaktif|hapus|-)$/i.test(clean)) {
        patch.off_hours_start = '';
        patch.off_hours_end = '';
        patch.off_hours_reply = '';
      } else {
        const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const timeMatch = lines[0].match(/(\d{1,2}[:.]\d{2})\s*[-–s/d]+\s*(\d{1,2}[:.]\d{2})/i);
        if (timeMatch) {
          patch.off_hours_end = timeMatch[1].replace('.', ':').padStart(5, '0');
          patch.off_hours_start = timeMatch[2].replace('.', ':').padStart(5, '0');
          if (lines.length > 1) {
            patch.off_hours_reply = lines.slice(1).join('\n');
          }
        } else {
          patch.off_hours_reply = clean;
        }
      }
    } else if (fieldKey === 'role_and_footer') {
      const lines = clean.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (lines[0] && lines[0] !== '-') {
        patch.bot_role_name = lines[0];
      }
      if (lines.length > 1) {
        if (/^(?:off|nonaktif|hapus|-)$/i.test(lines[1])) {
          patch.bot_footer_enabled = 0;
          patch.bot_footer_text = '';
        } else {
          patch.bot_footer_enabled = 1;
          patch.bot_footer_text = lines.slice(1).join('\n');
        }
      }
    } else if (fieldKey) {
      patch[fieldKey] = clean === '-' ? '' : clean;
    }

    persistBotConfigPatch(cleanBotId, patch);
    adminMenuSessions.set(key, { step: 'sub_store', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ *${fieldLabel}* berhasil diperbarui.`,
        '',
        formatStoreProfileReport(cleanBotId, cfg),
        '',
        'Balas *A–K* untuk ubah data toko lainnya, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_add_kw') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const isDefault = /^(?:default|fallback|\*)$/i.test(clean);
    const isExact = /^exact\s*:/i.test(clean);
    const rawKw = clean.replace(/^exact\s*:/i, '').trim();
    const draft = {
      is_default: isDefault ? 1 : 0,
      exact_keywords: !isDefault && isExact ? rawKw : '',
      contains_keywords: !isDefault && !isExact ? rawKw : ''
    };
    adminMenuSessions.set(key, { step: 'sub_rules_add_reply', items: draft });
    return {
      type: 'reply',
      text: [
        '✍️ *Langkah 2/3 — Isi Teks Balasan*',
        `Pemicu: *${isDefault ? 'Default / Fallback' : (isExact ? 'Exact: ' + rawKw : 'Contains: ' + rawKw)}*`,
        '',
        'Ketik *pesan balasan otomatis* yang akan dikirim bot (mendukung variabel *{nama}*, *{toko}*, *{alamat}*, *{maps}*, *{wa}*, *{rekening}*, *{salam}*).',
        'Ketik *0* untuk batal.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_add_reply') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const draft = { ...(session.items || {}), reply: clean };
    adminMenuSessions.set(key, { step: 'sub_rules_add_opts', items: draft });
    return {
      type: 'reply',
      text: [
        '⚙️ *Langkah 3/3 — Pilih Mode Aturan (Balas Huruf):*',
        '',
        'A. Simpan Langsung (Target: Semua, Mode Normal)',
        'B. Simpan & Teruskan ke Admin setelah membalas',
        'C. Simpan Khusus Pelanggan Saja',
        'D. Simpan Khusus Pelanggan + Teruskan ke Admin',
        '0. Batal'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_val') {
    const st = session.items || {};
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const patch = {};
    if (st.field === 'contains_keywords') patch.contains_keywords = clean === '-' ? '' : clean;
    else if (st.field === 'exact_keywords') patch.exact_keywords = clean === '-' ? '' : clean;
    else if (st.field === 'reply') patch.reply = clean;
    else if (st.field === 'target_role') {
      const v = clean.toLowerCase();
      patch.target_role = v.includes('admin') ? 'admin' : (v.includes('pelanggan') || v.includes('cust')) ? 'customer' : 'all';
    }
    const updated = updateBotRuleSafe(cleanBotId, st.ruleId, patch);
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ Aturan Auto-Reply (#${updated.id}) berhasil diperbarui.`,
        `• Exact: ${updated.exact_keywords || '-'}`,
        `• Contains: ${updated.contains_keywords || '-'}`,
        `• Balasan: ${String(updated.reply || '').slice(0, 120)}`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_kb_val') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    const mode = session.items?.mode || 'append';
    const freshKbCfg = (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || cfg || {};
    const currentKb = String(freshKbCfg.ai_business_knowledge || freshKbCfg.knowledge_base || '').trim();
    const nextKb = mode === 'replace'
      ? (clean === '-' ? '' : clean)
      : [currentKb, clean].filter(Boolean).join('\n\n');
    persistBotConfigPatch(cleanBotId, { ai_business_knowledge: nextKb });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        '✅ *Knowledge Base & SOP Toko (AI)* berhasil diperbarui.',
        `• Total panjang teks: *${nextKb.length} karakter*`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_9_set_password') {
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
      return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
    }
    const isClear = /^(?:-|hapus|off|nonaktif|kosongkan)$/i.test(clean);
    if (!isClear && clean.length < 4) {
      return {
        type: 'reply',
        text: '⚠️ Password minimal *4 karakter* agar aman. Ketik password baru, *-* untuk menghapus password, atau *0* untuk batal.'
      };
    }
    const nextPass = isClear ? '' : clean;
    for (const acc of targetAccounts) {
      persistBotConfigPatch(acc.id, { admin_override_pin: nextPass });
    }
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        isClear
          ? '🔓 *Password Mode Admin berhasil dihapus* pada *' + scopeLabel + '*.'
          : '🔒 *Password Mode Admin berhasil diatur* pada *' + scopeLabel + '*.',
        isClear
          ? '• Nomor luar kini dapat masuk mode Admin dengan mengetik */admin*.'
          : '• Untuk masuk mode Admin lewat chat, ketik: */admin ' + nextPass + '* (atau ketik */admin* lalu balas password).',
        '',
        'Balas *A–H* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_9_add_admin' || session.step === 'sub_9_add_excl') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    const parsedNums = parsePhoneList(clean).map((p) => ({ phone: p, name: lookupContactLabel(cleanBotId, p) }));
    if (!parsedNums.length) {
      return {
        type: 'reply',
        text: '\u26A0\uFE0F Format nomor tidak dikenali. Ketik nomor WhatsApp (contoh: *08123456789* atau pisahkan dengan koma), lampirkan kartu kontak, atau ketik *0* untuk Menu Utama.'
      };
    }
    const isA = session.step === 'sub_9_add_admin';
    const fld = isA ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const perAccSummary = applyPhoneListToAccounts(targetAccounts, fld, parsedNums, 'add');
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        '\u2705 Ditambahkan ke *' + lbl + '* (' + scopeLabel + '):',
        ...parsedNums.map((x) => '\u2022 *' + x.name + '*'),
        '',
        perAccSummary,
        '',
        'Balas *A\u2013G* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (numMatch) {
    const num = parseInt(numMatch[1], 10);
    if (num === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: buildAdminTaskMenuText(cfg, cleanBotId) };
    }
    if (num === 1) {
      adminMenuSessions.set(key, { step: 'sub_1', items: [] });
      return {
        type: 'reply',
        text: [
          '*1. Keuangan, Kasir & Utang/Piutang*',
          'Balas *huruf* pilihan:',
          '',
          'A. Rekap Keuangan & Omzet Hari Ini',
          'B. Rekap Keuangan & Omzet Kemarin',
          'C. Rekap Keuangan & Omzet Bulan Ini',
          'D. Ringkasan Saldo Kas & Transaksi Terbaru',
          'E. Cek Daftar Piutang Pelanggan & Utang Toko',
          'F. Menu Kasir (Operasional, Mutasi Kas, Utang/Piutang, Hapus)',
          'G. Panduan Input Pembelian / Scan Nota',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 2) {
      adminMenuSessions.set(key, { step: 'sub_2', items: [] });
      return {
        type: 'reply',
        text: [
          '*2. Produk, Harga & Kalkulasi Pesanan*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tampilkan Semua Produk & Harga',
          'B. Tampilkan Daftar Produk Promo',
          'C. Ubah Harga Jual Produk',
          'D. Ubah Harga Promo Produk',
          'E. Kirim Foto Produk',
          'F. Hitung Total Pesanan',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 3) {
      adminMenuSessions.set(key, { step: 'sub_3', items: [] });
      return {
        type: 'reply',
        text: [
          '*3. Stok Inventaris & Sinkronisasi Data*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tampilkan Semua Stok Inventaris',
          'B. Tampilkan Stok Menipis / Habis',
          'C. Sinkronisasi Semua Tabel & Foto Produk (Supabase)',
          'D. Sinkronisasi Katalog & Foto Produk Saja',
          'E. Sinkronisasi Stok Inventaris Saja',
          'F. Sinkronisasi Transaksi, Piutang & Utang',
          'G. Sinkronisasi Riwayat Chat WhatsApp (7 Hari / 1 Bulan / Semua)',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 4) {
      adminMenuSessions.set(key, { step: 'sub_4', items: [] });
      return {
        type: 'reply',
        text: [
          '*4. Kontrol Bot & Jeda Pelanggan*',
          'Balas *huruf* pilihan:',
          '',
          'A. Cek Status Bot & AI Akun Ini',
          'B. Aktifkan Bot Akun Ini',
          'C. Nonaktifkan Bot Akun Ini',
          'D. Aktifkan Semua Akun Bot',
          'E. Nonaktifkan Semua Akun Bot',
          'F. Aktifkan AI Auto-Reply',
          'G. Nonaktifkan AI Auto-Reply',
          'H. Lihat & Lanjutkan Chat Pelanggan Dijeda',
          'I. Matikan Auto-Reply Semua Nomor (Kecuali Nomor Ini)',
          'J. Buka Auto-Reply Untuk Semua Nomor (Normal)',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 5) {
      const accounts = getMenuBotAccounts(cleanBotId, cfg);
      adminMenuSessions.set(key, { step: 'sub_9_scope', items: accounts });
      return { type: 'reply', text: buildMenu9ScopeSelectionText(accounts) };
    }
    if (num === 6) {
      adminMenuSessions.set(key, { step: 'sub_6', items: [] });
      return {
        type: 'reply',
        text: [
          '*6. Grup: Bukti Transfer & Auto-Forward*',
          'Balas *huruf* pilihan:',
          '',
          'A. Lihat Daftar 3 Grup Bukti TF (/gruptf)',
          'B. Lihat Rekap Bukti Transfer Grup (/rekapgruptf)',
          'C. Cocokkan Mutasi PDF dgn Bukti TF Grup (/cocokkantf)',
          'D. Panduan & Perintah Cepat Bukti TF Grup',
          'E. Lihat Daftar Grup Aktif Auto-Forward (/autofwd list)',
          'F. Panduan & Perintah Cepat Auto-Forward Grup',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (num === 8) {
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: buildMenu8StoreText() };
    }
    if (num === 9) {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: buildMenu9RulesText() };
    }
    if (num === 7) {
      adminMenuSessions.set(key, { step: 'sub_7', items: [] });
      return {
        type: 'reply',
        text: [
          '*7. Teruskan Pesan, Tarik Chat & Alarm*',
          'Balas *huruf* pilihan:',
          '',
          'A. Tarik / Hapus Pesan Terkirim Bot',
          'B. Lihat Daftar Alarm & Pesan Terjadwal',
          'C. Panduan Perintah Teruskan, Tarik & Alarm',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (session.step === 'sub_2_price_val' || session.step === 'sub_2_promo_val') {
      const targetProd = session.items[0];
      const isPromo = session.step === 'sub_2_promo_val';
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const patch = isPromo ? { nama: targetProd, harga_promo: num, is_promo: num > 0 } : { nama: targetProd, harga: num };
      const res = (typeof dbStore.hasStoreSupabaseConfig === 'function' && !dbStore.hasStoreSupabaseConfig(cfg))
        ? dbStore.localUpdateProductPrice(cfg, patch)
        : await updateProductPrice(cfg, patch);
      return res.ok
        ? { type: 'reply', text: '\u2705 ' + (isPromo ? 'Harga promo' : 'Harga jual') + ' *' + targetProd + '* diubah menjadi *Rp ' + num.toLocaleString('id-ID') + '*.' + NL + NL + 'Balas *0* untuk Menu Utama.' }
        : { type: 'reply', text: '\u26A0\uFE0F Gagal: ' + (res.error || 'Error') };
    }
    if (session.step === 'sub_4_qty' && num >= 10) {
      const targetProd = session.items[0];
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: (await buildDirectPriceCalculationReply(cfg, [{ nama: targetProd, qty: num }], { isAdmin: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    return null;
  }

  if (!letMatch || session.step === 'main' || (letMatch[1].length === 2 && (session.items || []).length <= 26)) return null;
  const idx = lettersToIndex(letMatch[1]);
  if (idx < 0) return null;

  if (session.step === 'sub_1') {
    if (idx === 5) {
      const cm = cashierSvc.startCashierNumericMenu(cleanBotId, remoteJid, cfg);
      adminMenuSessions.set(key, cm.nextSession);
      return { type: 'reply', text: cm.replyText };
    }
    if (idx === 6) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Panduan Input Pembelian / Scan Nota:*',
          '\u2022 Kirim atau reply *foto/PDF nota* dengan keterangan: _catat pembelian_',
          '\u2022 Atau ketik langsung: _catat pembelian [barang] [qty] [total] [tunai/utang] dari [supplier]_',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    const m1 = [
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, kas, dan omzet hari ini secara ringkas.',
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, dan omzet kemarin secara ringkas.',
      'Tampilkan rekap laporan keuangan, pemasukan, pengeluaran, dan omzet bulan ini secara ringkas.',
      'Tampilkan ringkasan saldo kas terkini dan 10 transaksi terakhir.',
      'Tampilkan daftar piutang pelanggan yang belum lunas serta daftar catatan utang toko terkini beserta nominalnya.'
    ];
    if (!m1[idx]) return { type: 'reply', text: 'Pilihan huruf tidak valid. Balas *A\u2013G* atau *0* untuk Menu Utama.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'ai', prompt: m1[idx] };
  }

  if (session.step === 'sub_2') {
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: (await buildDirectCatalogReply(cfg, { nameAndPriceOnly: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'Tampilkan daftar semua produk yang sedang promo beserta harga normal, harga promo, dan S&K promonya.' };
    }
    if (idx >= 2 && idx <= 5) {
      const prods = (await getCatalogProducts(cfg)).slice(0, 40);
      if (!prods.length) return { type: 'reply', text: 'Belum ada data produk. Balas *3* lalu *C* untuk sinkronisasi Supabase.' };
      if (idx === 2 || idx === 3) {
        adminMenuSessions.set(key, { step: idx === 2 ? 'sub_2_price' : 'sub_2_promo', items: prods.map((p) => p.name) });
        const label = idx === 2 ? 'Harga Jual' : 'Harga Promo';
        return {
          type: 'reply',
          text: [
            '*Pilih Produk untuk Ubah ' + label + ' (Balas Huruf):*',
            '',
            ...prods.map((p, i) => indexToLetters(i) + '. ' + p.name + ' (Rp ' + Number((idx === 2 ? p.price : p.promoPrice) || 0).toLocaleString('id-ID') + ')'),
            '0. Kembali ke Menu Utama'
          ].join(NL)
        };
      }
      adminMenuSessions.set(key, { step: idx === 4 ? 'sub_3_pick' : 'sub_4_pick', items: prods.map((p) => p.name) });
      const title = idx === 4 ? '*Kirim Foto Produk*' + NL + 'Balas *huruf* produk:' : '*Hitung Total Pesanan*' + NL + 'Balas *huruf* produk:';
      return { type: 'reply', text: [title, '', ...prods.map((p, i) => indexToLetters(i) + '. ' + p.name), '0. Kembali ke Menu Utama'].join(NL) };
    }
    return { type: 'reply', text: 'Pilihan huruf tidak valid. Balas *A\u2013F* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_2_price' || session.step === 'sub_2_promo') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    const isPromo = session.step === 'sub_2_promo';
    adminMenuSessions.set(key, { step: isPromo ? 'sub_2_promo_val' : 'sub_2_price_val', items: [picked] });
    return { type: 'reply', text: ['Produk dipilih: *' + picked + '*', 'Balas dengan *angka ' + (isPromo ? 'harga promo' : 'harga jual') + ' baru* (contoh: *2300*) atau *0* untuk batal.'].join(NL) };
  }

  if (session.step === 'sub_3_pick') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    const photoRes = await resolveProductImagesForSending(cfg, { nama: picked });
    if (photoRes.ok && Array.isArray(photoRes.items) && photoRes.items.length > 0) {
      await sendProductImagesToChat(sock, remoteJid, photoRes.items);
      return { type: 'reply', text: '\u2705 Foto *' + picked + '* terkirim. Balas huruf produk lain (*A\u2013' + indexToLetters(session.items.length - 1) + '*) atau *0* untuk Menu Utama.' };
    }
    return { type: 'reply', text: '\u26A0\uFE0F Foto *' + picked + '* belum tersedia di database. Balas huruf lain atau *0*.' };
  }

  if (session.step === 'sub_4_pick') {
    const picked = session.items[idx];
    if (!picked) return { type: 'reply', text: 'Huruf produk tidak ditemukan. Balas *A\u2013' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'sub_4_qty', items: [picked] });
    return {
      type: 'reply',
      text: ['Produk: *' + picked + '*', 'Balas *huruf* jumlah pesanan (atau ketik angka \u2265 10):', '', 'A. 100 pcs', 'B. 200 pcs', 'C. 300 pcs', 'D. 500 pcs', 'E. 1.000 pcs', '0. Kembali ke Menu Utama'].join(NL)
    };
  }

  if (session.step === 'sub_4_qty') {
    const preset = [100, 200, 300, 500, 1000];
    const qty = preset[idx];
    if (!qty) return { type: 'reply', text: 'Balas *huruf A\u2013E*, ketik angka jumlah pcs (\u2265 10), atau *0*.' };
    const targetProd = session.items[0];
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: (await buildDirectPriceCalculationReply(cfg, [{ nama: targetProd, qty }], { isAdmin: true })) + NL + NL + 'Balas *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_3_chat_sync') {
    const rangeMap = [
      { key: '7d', label: '7 Hari yang Lalu' },
      { key: '30d', label: '1 Bulan Terakhir' },
      { key: 'all', label: 'Semua Riwayat Chat' }
    ];
    if (idx === 3) {
      const p = historySyncSvc.getSyncProgress(cleanBotId);
      return {
        type: 'reply',
        text: [
          '📊 *Status Sinkronisasi Chat (' + p.rangeLabel + ')*',
          '• Progres: *' + p.percent + '%* (' + p.status + ')',
          '• Tahap: ' + p.phase,
          '• Pesan Baru Tersimpan: *' + p.insertedMessages + '* (Diproses: ' + p.processedMessages + ')',
          '',
          'Balas *D* untuk muat ulang persentase, atau *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    const chosen = rangeMap[idx];
    if (!chosen) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *A* (7 Hari), *B* (1 Bulan), *C* (Semua), *D* (Cek Persentase), atau *0*.' };
    }
    historySyncSvc.triggerActiveHistoryPull(cleanBotId, sock, { range: chosen.key }).catch(() => {});
    const initProg = historySyncSvc.getSyncProgress(cleanBotId);
    let lastPct = initProg.percent || 5;
    const pollTimer = setInterval(async () => {
      try {
        const cur = historySyncSvc.getSyncProgress(cleanBotId);
        if (cur.status === 'completed' || cur.status === 'error') {
          clearInterval(pollTimer);
          const doneTxt = cur.status === 'completed'
            ? '✅ *Sinkronisasi Chat Selesai — 100%*' + NL + '• Rentang: *' + cur.rangeLabel + '*' + NL + '• Pesan Baru Tersimpan: *' + cur.insertedMessages + '*' + NL + '• Total Diproses: *' + cur.processedMessages + '*'
            : '❌ *Sinkronisasi Chat Gagal (' + cur.percent + '%):* ' + (cur.error || 'Terjadi kesalahan');
          const sDone = await sock.sendMessage(remoteJid, { text: doneTxt });
          trackSentBotMessage(sDone);
        } else if (cur.percent - lastPct >= 25) {
          lastPct = cur.percent;
          const sMid = await sock.sendMessage(remoteJid, { text: '🔄 Proses sinkronisasi chat (*' + cur.rangeLabel + '*): *' + cur.percent + '%*...' });
          trackSentBotMessage(sMid);
        }
      } catch (_) {
        clearInterval(pollTimer);
      }
    }, 2500);
    setTimeout(() => clearInterval(pollTimer), 120000);
    return {
      type: 'reply',
      text: [
        '🔄 *Memulai Sinkronisasi Chat (' + chosen.label + ')*',
        '• Progres Awal: *' + initProg.percent + '%*',
        '• Status: ' + initProg.phase,
        '',
        'Balas *D* kapan saja untuk cek persentase terbaru, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_3') {
    if (idx === 6) {
      adminMenuSessions.set(key, { step: 'sub_3_chat_sync', items: [] });
      return {
        type: 'reply',
        text: [
          '*Sinkronisasi Riwayat Chat WhatsApp*',
          'Pilih rentang waktu sinkronisasi (balas *huruf*):',
          '',
          'A. *7 Hari yang Lalu*',
          'B. *1 Bulan Terakhir*',
          'C. *Semua Riwayat Chat*',
          'D. *Cek Persentase Proses Sinkronisasi*',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 0 || idx === 1) {
      const mStock = [
        'Tampilkan seluruh data stok inventaris terkini beserta jumlah sisanya.',
        'Tampilkan daftar stok inventaris yang menipis atau habis saja.'
      ];
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: mStock[idx] };
    }
    const tbl = ['all', 'products', 'stok', 'transaksi'][idx - 2];
    if (!tbl) return { type: 'reply', text: 'Balas *A\u2013F* atau *0* untuk Menu Utama.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: (await runSupabaseSyncForAdmin(cleanBotId, cfg, syncSupabaseFn, tbl)) + NL + NL + 'Balas *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_4') {
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const f = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
      return {
        type: 'reply',
        text: [
          '*Status Bot (' + (f?.account_name || cleanBotId) + ')*',
          '\u2022 Bot: ' + (isConfigFlagEnabled(f?.enabled, true) ? 'AKTIF \u2705' : 'NONAKTIF \u23F8\uFE0F'),
          '\u2022 AI: ' + (isConfigFlagEnabled(f?.ai_enabled, false) ? 'AKTIF \u2705' : 'NONAKTIF \u23F8\uFE0F'),
          '\u2022 Chat Dijeda: ' + getActivePausedQueue(cleanBotId).length + ' pelanggan',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 1 || idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 1;
      persistBotConfigPatch(cleanBotId, { enabled: on ? 1 : 0 });
      return { type: 'reply', text: (on ? '\u2705 Bot *' + cleanBotId + '* AKTIF.' : '\u23F8\uFE0F Bot *' + cleanBotId + '* NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 3 || idx === 4) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 3;
      const accs = typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() : [{ id: cleanBotId }];
      accs.forEach((a) => persistBotConfigPatch(a.id, { enabled: on ? 1 : 0 }));
      return { type: 'reply', text: (on ? '\u2705 Semua bot (' + accs.length + ') AKTIF.' : '\u23F8\uFE0F Semua bot (' + accs.length + ') NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 5 || idx === 6) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      const on = idx === 5;
      persistBotConfigPatch(cleanBotId, { ai_enabled: on, ai_mode: on ? 'auto' : 'manual' });
      return { type: 'reply', text: (on ? '\u2705 AI *' + cleanBotId + '* AKTIF.' : '\u23F8\uFE0F AI *' + cleanBotId + '* NONAKTIF.') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 7) {
      const paused = getActivePausedQueue(cleanBotId);
      if (!paused.length) {
        adminMenuSessions.set(key, { step: 'main', items: [] });
        return {
          type: 'reply',
          text: [
            '✅ *Tidak ada chat pelanggan yang sedang dijeda.*',
            '',
            '💡 *Cara menjeda nomor pelanggan:*',
            '• Ketik */bot pause 0812xxxx* (jeda 60 menit) atau */bot pause 0812xxxx 30* (jeda 30 menit)',
            '',
            'Balas *0* untuk Menu Utama.'
          ].join(NL)
        };
      }
      const targets = paused.slice(0, 26).map((it) => {
        const r = typeof it === 'string' ? it : it.jid || it.phone || '';
        const p = normalizePhone(r) || r;
        return {
          phone: p,
          label: lookupContactLabel(cleanBotId, p) || p,
          jid: r.includes('@') ? r : p + '@s.whatsapp.net',
          durInfo: formatPausedDurationInfo(it.paused_until)
        };
      });
      adminMenuSessions.set(key, { step: 'sub_8_resume', items: targets });
      return {
        type: 'reply',
        text: [
          '*⏸️ Chat Pelanggan Dijeda:*',
          ...targets.map((t, i) => indexToLetters(i) + '. *' + t.label + '*' + NL + '   ⏳ ' + t.durInfo),
          '',
          '▶️ *Cara Mengaktifkan Kembali Bot:*',
          '• Balas *huruf (A–' + indexToLetters(targets.length - 1) + ')* di atas untuk langsung aktifkan kembali',
          '• Atau ketik */bot resume [nomor]*',
          '• Atau balas langsung chat pelanggan di WhatsApp',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 8 || idx === 9) {
      const enableLock = idx === 8;
      const exclFile = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
      let lockData = {};
      try {
        if (fs.existsSync(exclFile)) lockData = JSON.parse(fs.readFileSync(exclFile, 'utf8')) || {};
      } catch (_) {}
      const senderDigits = normalizePhoneNumber(remoteJid);
      if (enableLock) {
        grantDynamicAdminSession(cleanBotId, senderDigits, remoteJid);
        lockData[cleanBotId] = {
          keys: [remoteJid, senderDigits ? `${senderDigits}@s.whatsapp.net` : '', senderDigits].filter(Boolean),
          updatedAt: Date.now()
        };
        persistBotConfigPatch(cleanBotId, { enabled: 1, reply_target_mode: 'admin_only' });
      } else {
        delete lockData[cleanBotId];
        persistBotConfigPatch(cleanBotId, { reply_target_mode: 'customers_and_admin' });
      }
      try {
        const dir = require('path').dirname(exclFile);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(exclFile, JSON.stringify(lockData, null, 2));
      } catch (_) {}
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: (enableLock
          ? '🔒 *Auto-Reply dimatikan untuk semua nomor kecuali nomor Anda saat ini.*' + NL + 'Pilih *Menu 4 → J* atau ketik */admin semua* untuk membuka kembali.'
          : '🔓 *Auto-Reply kembali normal untuk semua nomor.*') + NL + NL + 'Balas *0* untuk Menu Utama.'
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013J* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_6') {
    const gtfSvc = require('../services/groupTransferService');
    const fwdSvc = require('../services/autoForwardGroupService');
    if (idx === 0) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: gtfSvc.formatGroupListReply(cleanBotId) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: gtfSvc.formatGroupProofsRecap(cleanBotId, '') + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'cocokkan dengan bukti transfer di grup' };
    }
    if (idx === 3) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Perintah Cepat Bukti Transfer Grup (Maks. 3 Grup):*',
          '\u2022 */setgruptf* \u2014 Daftarkan grup saat ini (ketik di grup)',
          '\u2022 */gruptf* \u2014 Lihat 3 grup terdaftar & jumlah bukti',
          '\u2022 */hapusgruptf 1* \u2014 Hapus grup ke-1/2/3 (atau */resetgruptf*)',
          '\u2022 */tampungtf 1* \u2014 Mode forward massal bukti TF lama',
          '\u2022 */selesaitf* \u2014 Akhiri mode forward massal bukti TF',
          '\u2022 */rekapgruptf* \u2014 Rekap bukti TF yang terekam',
          '\u2022 */cocokkantf* \u2014 Cocokkan mutasi PDF dgn bukti TF grup',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 4) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'reply', text: fwdSvc.formatRulesList(cleanBotId) + NL + NL + 'Balas *0* untuk Menu Utama.' };
    }
    if (idx === 5) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Perintah Cepat Auto-Forward Pesan Grup:*',
          '\u2022 */autofwd on* \u2014 Teruskan otomatis semua pesan dari grup (ketik di grup)',
          '\u2022 */autofwd on 62812xxxx* \u2014 Teruskan ke nomor tertentu',
          '\u2022 */autofwd off* \u2014 Matikan auto-forward grup (atau */autofwd off 1*)',
          '\u2022 */autofwd list* \u2014 Lihat daftar grup aktif auto-forward',
          '\u2022 */autofwd tujuan* \u2014 Jadikan chat ini sebagai penerima forward',
          '\u2022 */autofwd filter media* / *semua* \u2014 Filter media atau semua',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013F* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_7') {
    if (idx === 0) {
      const hist = (sentBotMessagesHistory.get(cleanBotId) || []).filter((h) => !deletedBotMessageIds.has(h.id)).slice(0, 15);
      if (!hist.length) {
        adminMenuSessions.set(key, { step: 'main', items: [] });
        return { type: 'reply', text: '\u2139\uFE0F Belum ada riwayat pesan terkirim bot terbaru yang bisa ditarik.' + NL + NL + 'Balas *0* untuk Menu Utama.' };
      }
      adminMenuSessions.set(key, { step: 'revoke_pick', items: hist });
      return {
        type: 'reply',
        text: [
          '*Pilih Pesan Bot yang Ingin Ditarik (Balas Huruf):*',
          '',
          ...hist.map((h, i) => indexToLetters(i) + '. *' + (h.targetLabel || h.targetJid) + '* \u2014 ' + String(h.preview || '').slice(0, 45)),
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return { type: 'ai', prompt: 'daftar alarm' };
    }
    if (idx === 2) {
      adminMenuSessions.set(key, { step: 'main', items: [] });
      return {
        type: 'reply',
        text: [
          '*Panduan Perintah Teruskan, Tarik & Alarm:*',
          '\u2022 *Teruskan & Tarik:* Reply pesan \u2192 ketik _teruskan ke [no/grup]_ | _tarik_ | _daftar pesan terkirim_',
          '\u2022 *Alarm Rutin:* _alarm [hari] jam 08:00 [teks pengingat]_',
          '\u2022 *Jadwal Kirim:* _kirim chat ke [no/grup] [tgl/hari] jam 09:00 [teks]_',
          '\u2022 *Kelola Alarm:* _daftar alarm_ atau _hapus alarm_',
          '',
          'Balas *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013C* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_store_qris_wait') {
    if (clean === '0') {
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: buildMenu8StoreText() };
    }
    if (/^(?:-|hapus|off|nonaktif)$/i.test(clean)) {
      qrisSvc.saveQrisConfigForBot(cleanBotId, { store_qris_image: '' });
      adminMenuSessions.set(key, { step: 'sub_store', items: [] });
      return { type: 'reply', text: '🗑️ Gambar QRIS toko berhasil dihapus.' + NL + NL + buildMenu8StoreText() };
    }
    if (/^(?:merchant|nama)\s*:/i.test(clean)) {
      const mName = clean.replace(/^(?:merchant|nama)\s*:/i, '').trim();
      qrisSvc.saveQrisConfigForBot(cleanBotId, { store_qris_merchant: mName });
      return { type: 'reply', text: `✅ Nama Merchant QRIS diubah menjadi *${mName}*.` + NL + 'Kirim *gambar QRIS* sekarang atau ketik *0* untuk kembali.' };
    }
    return { type: 'reply', text: '📲 Silakan *kirim gambar/foto QRIS* ke chat ini, ketik *merchant: Nama Merchant*, *-* untuk hapus, atau *0* untuk batal.' };
  }

  if (session.step === 'sub_store') {
    if (idx === 10) {
      const qrisStatus = qrisSvc.formatAdminQrisStatus(cleanBotId, cfg);
      const existingQris = qrisSvc.resolveQrisImageForSending(cfg);
      if (existingQris.ok) {
        await qrisSvc.sendQrisImageToChat(sock, cleanBotId, remoteJid, cfg, existingQris, { isPreview: true }).catch(() => {});
      }
      adminMenuSessions.set(key, { step: 'sub_store_qris_wait', items: {} });
      return {
        type: 'reply',
        text: [
          qrisStatus,
          '',
          '📲 *Cara Mengatur / Mengganti Gambar QRIS:*',
          '• Kirim *foto/gambar QRIS* langsung di chat ini',
          '• Atau ketik *merchant: Nama Merchant* untuk ubah nama merchant',
          '• Ketik *-* untuk menghapus gambar QRIS',
          '• Ketik *0* untuk kembali ke Menu Data Toko'
        ].join(NL)
      };
    }
    if (idx === 0) {
      return {
        type: 'reply',
        text: formatStoreProfileReport(cleanBotId, cfg) + NL + NL + 'Balas *B–K* untuk mengubah data toko, atau *0* untuk Menu Utama.'
      };
    }
    const fieldSpecs = [
      null,
      { field: 'store_name', label: 'Nama Toko', prompt: 'Ketik *Nama Toko* yang baru (contoh: *Muflih Print*):' },
      { field: 'store_admin_name', label: 'Nama Admin / Pemilik', prompt: 'Ketik *Nama Admin / Pemilik* toko:' },
      { field: 'store_wa_number', label: 'Nomor WhatsApp Resmi Toko', prompt: 'Ketik *Nomor WhatsApp Resmi* toko (contoh: *081234567890*):' },
      { field: 'store_website', label: 'Website / Katalog Online', prompt: 'Ketik *URL Website / Katalog* toko (atau *-* untuk mengosongkan):' },
      { field: 'address_and_maps', label: 'Alamat & Link Google Maps', prompt: 'Ketik *Alamat Toko* (bisa 2 baris dengan link Google Maps di baris kedua, atau kirim link Maps saja):' },
      { field: 'main_bank', label: 'Rekening Pembayaran Utama', prompt: 'Ketik *Rekening Utama* dengan format:\n*Nama Bank | No. Rekening | Atas Nama*\nContoh: *BCA | 1234567890 | Muflih Print*' },
      { field: 'store_extra_accounts', label: 'Rekening Tambahan / E-Wallet', prompt: 'Ketik *Rekening Tambahan / E-Wallet* (contoh: *BSI 7123456789 a.n. Maulvi / DANA 0812xxxx*, atau *-* untuk hapus):' },
      { field: 'off_hours_config', label: 'Jam Operasional & Pesan Luar Jam Kerja', prompt: 'Ketik *Jam Buka - Tutup* (contoh: *08:00 - 18:00*) dan opsional pesan tutup di baris kedua (atau ketik *off* untuk menonaktifkan):' },
      { field: 'role_and_footer', label: 'Nama Peran Bot & Footer Balasan', prompt: 'Ketik *Nama Peran Bot* di baris 1 (contoh: *Customer Service*), dan opsional *Teks Footer* di baris 2 (atau *off* di baris 2 untuk matikan footer):' }
    ];
    const spec = fieldSpecs[idx];
    if (!spec) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *huruf A–J* atau *0* untuk Menu Utama.' };
    }
    adminMenuSessions.set(key, { step: 'sub_store_edit_val', items: { field: spec.field, label: spec.label } });
    return {
      type: 'reply',
      text: [
        `✏️ *Ubah ${spec.label}*`,
        spec.prompt,
        '',
        'Ketik *0* untuk batal.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules') {
    if (idx === 0) {
      return {
        type: 'reply',
        text: formatAutoReplyRulesReport(cleanBotId) + NL + NL + 'Balas *B* (Tambah), *C* (Edit), *D* (Aktif/Nonaktif), *E* (Hapus), atau *0* untuk Menu Utama.'
      };
    }
    if (idx === 1) {
      adminMenuSessions.set(key, { step: 'sub_rules_add_kw', items: {} });
      return {
        type: 'reply',
        text: [
          '➕ *Langkah 1/3 — Kata Kunci Pemicu*',
          'Ketik kata kunci pemicu auto-reply (pisahkan dengan koma):',
          '• Contoh biasa (Contains): *harga, daftar harga, katalog*',
          '• Contoh sama persis (Exact): *exact: 1, norek, bca*',
          '• Contoh balasan default: *default*',
          '',
          'Ketik *0* untuk batal.'
        ].join(NL)
      };
    }
    if (idx === 2 || idx === 3 || idx === 4) {
      const rules = listBotRulesSafe(cleanBotId);
      if (!rules.length) {
        return { type: 'reply', text: 'Belum ada aturan auto-reply. Balas *B* untuk menambah aturan baru.' };
      }
      const modeMap = { 2: 'sub_rules_edit_pick', 3: 'sub_rules_toggle_pick', 4: 'sub_rules_del_pick' };
      const titleMap = {
        2: '✏️ *Pilih Aturan yang Ingin Diedit (Balas Huruf):*',
        3: '⏯️ *Pilih Aturan untuk Diaktifkan / Dinonaktifkan (Balas Huruf):*',
        4: '🗑️ *Pilih Aturan yang Ingin Dihapus (Balas Huruf):*'
      };
      adminMenuSessions.set(key, { step: modeMap[idx], items: rules });
      return {
        type: 'reply',
        text: [
          titleMap[idx],
          '',
          formatAutoReplyRulesReport(cleanBotId),
          '',
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 5) {
      const mainId = dbStore.DEFAULT_BOT_ID || 'bot_utama';
      if (cleanBotId === mainId) {
        return { type: 'reply', text: 'ℹ️ Akun ini sudah merupakan *Bot Utama* (' + mainId + ').' + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
      }
      adminMenuSessions.set(key, { step: 'sub_rules_copy_mode', items: [] });
      return {
        type: 'reply',
        text: [
          '📋 *Salin Aturan Auto-Reply dari Bot Utama*',
          'Pilih metode penyalinan (balas *huruf*):',
          '',
          'A. Timpa Semua Aturan dari Bot Utama',
          'B. Gabungkan dengan Aturan yang Sudah Ada',
          '0. Batal'
        ].join(NL)
      };
    }
    if (idx === 6) {
      const freshCfg = (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || cfg || {};
      const kb = String(freshCfg.ai_business_knowledge || freshCfg.knowledge_base || '').trim();
      adminMenuSessions.set(key, { step: 'sub_rules_kb_mode', items: [] });
      return {
        type: 'reply',
        text: [
          '📚 *Knowledge Base & SOP Toko (AI)*',
          kb ? `Isi saat ini (${kb.length} karakter):\n${kb.slice(0, 700)}${kb.length > 700 ? '\n...(terpotong)...' : ''}` : '_(Belum ada Knowledge Base tersimpan)_',
          '',
          'Balas *huruf* pilihan:',
          'A. Tambah Catatan / SOP Baru di Bagian Bawah',
          'B. Ganti Seluruh Isi Knowledge Base',
          '0. Batal'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Pilihan tidak valid. Balas *huruf A–G* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_rules_add_opts') {
    if (idx > 3) {
      return { type: 'reply', text: 'Balas *A*, *B*, *C*, *D*, atau *0* untuk batal.' };
    }
    const draft = session.items || {};
    const targetRole = idx === 2 || idx === 3 ? 'customer' : 'all';
    const pauseBot = idx === 1 || idx === 3 ? 1 : 0;
    const created = createBotRuleSafe(cleanBotId, {
      ...draft,
      target_role: targetRole,
      pause_bot: pauseBot,
      is_active: 1
    });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: [
        `✅ *Aturan Auto-Reply Baru Tersimpan (#${created.id})*`,
        `• Pemicu: ${created.is_default ? '⭐ Default' : (created.exact_keywords ? 'Exact: ' + created.exact_keywords : 'Contains: ' + created.contains_keywords)}`,
        `• Target: ${targetRole === 'customer' ? 'Khusus Pelanggan' : 'Semua'}`,
        `• Teruskan ke Admin: ${pauseBot ? 'Ya' : 'Tidak'}`,
        '',
        'Balas *A–G* pada Menu Auto-Reply, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    adminMenuSessions.set(key, { step: 'sub_rules_edit_field', items: { ruleId: picked.id } });
    return {
      type: 'reply',
      text: [
        `✏️ *Edit Aturan Auto-Reply (#${picked.id})*`,
        `• Exact: ${picked.exact_keywords || '-'}`,
        `• Contains: ${picked.contains_keywords || '-'}`,
        `• Target: ${picked.target_role || 'all'} | Ke Admin: ${Number(picked.pause_bot) === 1 ? 'Ya' : 'Tidak'}`,
        `• Balasan: ${String(picked.reply || '').slice(0, 150)}`,
        '',
        'Balas *huruf* bagian yang ingin diubah:',
        'A. Ubah Kata Kunci Contains',
        'B. Ubah Kata Kunci Exact',
        'C. Ubah Isi Teks Balasan',
        'D. Ganti Target (Semua / Pelanggan / Admin)',
        'E. Toggle Teruskan ke Admin (Ya / Tidak)',
        '0. Batal'
      ].join(NL)
    };
  }

  if (session.step === 'sub_rules_edit_field') {
    const ruleId = session.items?.ruleId;
    const currentRule = listBotRulesSafe(cleanBotId).find((r) => String(r.id) === String(ruleId));
    if (!currentRule) {
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: '⚠️ Aturan tidak ditemukan.' };
    }
    if (idx === 3) {
      const cycle = { all: 'customer', customer: 'admin', admin: 'all' };
      const nextRole = cycle[currentRule.target_role || 'all'] || 'all';
      updateBotRuleSafe(cleanBotId, ruleId, { target_role: nextRole });
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: `✅ Target aturan (#${ruleId}) diubah menjadi *${nextRole}*.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
    }
    if (idx === 4) {
      const nextPause = Number(currentRule.pause_bot) === 1 ? 0 : 1;
      updateBotRuleSafe(cleanBotId, ruleId, { pause_bot: nextPause });
      adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
      return { type: 'reply', text: `✅ Teruskan ke Admin pada aturan (#${ruleId}) diubah menjadi *${nextPause ? 'AKTIF' : 'NONAKTIF'}*.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.' };
    }
    const fieldMap = [
      { field: 'contains_keywords', prompt: 'Ketik *Kata Kunci Contains* baru (pisah koma, atau *-* untuk kosongkan):' },
      { field: 'exact_keywords', prompt: 'Ketik *Kata Kunci Exact* baru (pisah koma, atau *-* untuk kosongkan):' },
      { field: 'reply', prompt: 'Ketik *Isi Teks Balasan* yang baru:' }
    ];
    const pickedField = fieldMap[idx];
    if (!pickedField) {
      return { type: 'reply', text: 'Pilihan tidak valid. Balas *A–E* atau *0*.' };
    }
    adminMenuSessions.set(key, { step: 'sub_rules_edit_val', items: { ruleId, field: pickedField.field } });
    return { type: 'reply', text: pickedField.prompt + NL + 'Ketik *0* untuk batal.' };
  }

  if (session.step === 'sub_rules_toggle_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    const currentlyActive = picked.is_active === undefined ? true : Number(picked.is_active) !== 0 && picked.is_active !== false;
    const nextActive = currentlyActive ? 0 : 1;
    updateBotRuleSafe(cleanBotId, picked.id, { is_active: nextActive });
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `${nextActive ? '▶️ Aturan *DIAKTIFKAN*' : '⏸️ Aturan *DINONAKTIFKAN*'} (#${picked.id}: ${picked.exact_keywords || picked.contains_keywords || 'Default'}).` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_del_pick') {
    const rules = Array.isArray(session.items) ? session.items : [];
    const picked = rules[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf aturan tidak ditemukan. Balas *A–' + indexToLetters(rules.length - 1) + '* atau *0*.' };
    }
    deleteBotRuleSafe(cleanBotId, picked.id);
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `🗑️ Aturan Auto-Reply (#${picked.id}: ${picked.exact_keywords || picked.contains_keywords || 'Default'}) berhasil dihapus.` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_copy_mode') {
    if (idx > 1) return { type: 'reply', text: 'Balas *A*, *B*, atau *0* untuk batal.' };
    const modeArg = idx === 1 ? 'merge' : 'replace';
    const summary = dbStore.copyAutoReplyToBots(dbStore.DEFAULT_BOT_ID || 'bot_utama', [cleanBotId], {
      mode: modeArg,
      includeConfig: true
    });
    const r = (summary.results && summary.results[0]) || { copied: 0 };
    adminMenuSessions.set(key, { step: 'sub_rules', items: [] });
    return {
      type: 'reply',
      text: `✅ Berhasil menyalin *${r.copied} aturan* dari Bot Utama (mode: ${modeArg === 'merge' ? 'Gabung' : 'Timpa'}).` + NL + NL + 'Balas *A–G* atau *0* untuk Menu Utama.'
    };
  }

  if (session.step === 'sub_rules_kb_mode') {
    if (idx > 1) return { type: 'reply', text: 'Balas *A*, *B*, atau *0* untuk batal.' };
    const mode = idx === 1 ? 'replace' : 'append';
    adminMenuSessions.set(key, { step: 'sub_rules_kb_val', items: { mode } });
    return {
      type: 'reply',
      text: (mode === 'replace'
        ? '📝 Ketik *isi lengkap Knowledge Base & SOP Toko* yang baru (atau *-* untuk mengosongkan):'
        : '📝 Ketik *catatan / SOP tambahan* yang ingin ditambahkan ke Knowledge Base:') + NL + 'Ketik *0* untuk batal.'
    };
  }

  if (session.step === 'sub_9_scope') {
    const accounts = Array.isArray(session.items) && session.items.length
      ? session.items
      : getMenuBotAccounts(cleanBotId, cfg);
    if (idx === 0) {
      const scopeLabel = 'Semua Akun Bot (' + accounts.length + ' akun)';
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts: accounts, scopeLabel } });
      return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
    }
    const pickedAcc = accounts[idx - 1];
    if (!pickedAcc) {
      return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters(accounts.length) + '* atau *0* untuk Menu Utama.' };
    }
    const scopeLabel = pickedAcc.label + ' (' + pickedAcc.id + ')';
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts: [pickedAcc], scopeLabel } });
    return { type: 'reply', text: buildMenu9ActionSelectionText(scopeLabel) };
  }

  if (session.step === 'sub_9_action') {
    const st = session.items || {};
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;

    if (idx === 0 || idx === 1) {
      adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: formatScopedPhoneListReport(targetAccounts, idx === 0 ? 'admin' : 'excluded') +
          NL + NL + 'Balas *A\u2013G* untuk opsi lain pada target ini, atau *0* untuk Menu Utama.'
      };
    }
    if (idx === 2 || idx === 3) {
      const isA = idx === 2;
      const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
      adminMenuSessions.set(key, { step: isA ? 'sub_9_add_admin' : 'sub_9_add_excl', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: [
          '\u2795 *Tambah ' + lbl + '*',
          'Target: *' + scopeLabel + '*',
          '',
          'Ketik nomor WhatsApp yang ingin ditambahkan (contoh: *08123456789* atau pisahkan dengan koma), atau lampirkan *kartu kontak*.',
          'Ketik *0* untuk Menu Utama.'
        ].join(NL)
      };
    }
    if (idx === 4 || idx === 5) {
      const isA = idx === 4;
      const fld = isA ? 'admin_numbers' : 'excluded_numbers';
      const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
      const phoneOwners = new Map();
      for (const acc of targetAccounts) {
        const fc = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(acc.id) || {} : {};
        for (const p of parsePhoneList(fc[fld])) {
          if (!phoneOwners.has(p)) phoneOwners.set(p, []);
          phoneOwners.get(p).push(acc.label);
        }
      }
      const uniquePhones = Array.from(phoneOwners.keys());
      if (!uniquePhones.length) {
        adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
        return {
          type: 'reply',
          text: 'Daftar *' + lbl + '* pada *' + scopeLabel + '* masih kosong.' + NL + NL + 'Balas *A\u2013G* untuk opsi lain, atau *0* untuk Menu Utama.'
        };
      }
      adminMenuSessions.set(key, {
        step: isA ? 'sub_9_del_admin' : 'sub_9_del_excl',
        items: { numbers: uniquePhones, targetAccounts, scopeLabel }
      });
      const listLines = uniquePhones.map((p, i) => {
        const ownerSuffix = targetAccounts.length > 1 ? ' _[' + phoneOwners.get(p).join(', ') + ']_' : '';
        return indexToLetters(i) + '. ' + lookupContactLabel(cleanBotId, p) + ownerSuffix;
      });
      return {
        type: 'reply',
        text: [
          '*Pilih ' + lbl + ' yang Dihapus (Balas Huruf):*',
          'Target: *' + scopeLabel + '*',
          '',
          ...listLines,
          '0. Kembali ke Menu Utama'
        ].join(NL)
      };
    }
    if (idx === 6) {
      const accounts = getMenuBotAccounts(cleanBotId, cfg);
      adminMenuSessions.set(key, { step: 'sub_9_scope', items: accounts });
      return { type: 'reply', text: buildMenu9ScopeSelectionText(accounts) };
    }
    if (idx === 7) {
      const statusLines = targetAccounts.map((acc) => {
        const fc = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(acc.id) || {} : {};
        const hasPw = Boolean(String(fc.admin_override_pin || '').trim());
        return '• *' + acc.label + '*: ' + (hasPw ? '🔒 Aktif (terpasang)' : '🔓 Belum diatur');
      });
      adminMenuSessions.set(key, { step: 'sub_9_set_password', items: { targetAccounts, scopeLabel } });
      return {
        type: 'reply',
        text: [
          '🔐 *Atur / Hapus Password Mode Admin*',
          'Target: *' + scopeLabel + '*',
          ...statusLines,
          '',
          'Ketik *password baru* (minimal 4 karakter), ketik *-* untuk menghapus password, atau *0* untuk batal.'
        ].join(NL)
      };
    }
    return { type: 'reply', text: 'Balas *huruf A\u2013H* atau *0* untuk Menu Utama.' };
  }

  if (session.step === 'sub_9_del_admin' || session.step === 'sub_9_del_excl') {
    const st = session.items || {};
    const nums = Array.isArray(st) ? st : (st.numbers || []);
    const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
      ? st.targetAccounts
      : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
    const scopeLabel = st.scopeLabel || cleanBotId;
    const pk = nums[idx];
    if (!pk) {
      return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters(nums.length - 1) + '* atau *0*.' };
    }
    const isA = session.step === 'sub_9_del_admin';
    const fld = isA ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const delRes = removePhoneFromAccounts(targetAccounts, fld, [pk]);
    adminMenuSessions.set(key, { step: 'sub_9_action', items: { targetAccounts, scopeLabel } });
    return {
      type: 'reply',
      text: [
        '\uD83D\uDDD1\uFE0F Proses hapus *' + lookupContactLabel(cleanBotId, pk) + '* dari *' + lbl + '* (' + scopeLabel + '):',
        delRes.summaryText,
        '',
        'Balas *A\u2013G* untuk opsi lain pada target ini, atau *0* untuk Menu Utama.'
      ].join(NL)
    };
  }

  if (session.step === 'fwd_pick_target') {
    const st = session.items || {};
    const pk = (st.targets || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((st.targets || []).length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    const r = await executeForwardToTargets({ sock, botId: cleanBotId, cfg, remoteJid, targets: [pk], quotedInfo: st.quotedInfo, customText: st.customText });
    return { type: 'reply', text: r.sentLabels.length ? '\u2705 Pesan diteruskan ke *' + r.sentLabels.join(', ') + '*.' + NL + 'Ketik *tarik* untuk menghapus untuk semua orang.' : '\u26A0\uFE0F Gagal meneruskan: ' + r.failed.join(', ') };
  }
  if (session.step === 'revoke_pick') {
    const pk = (session.items || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((session.items || []).length - 1) + '* atau *0*.' };
    adminMenuSessions.set(key, { step: 'main', items: [] });
    const r = await revokeBotMessageById(cleanBotId, pk.id);
    return { type: 'reply', text: r.ok ? '\uD83D\uDDD1\uFE0F Pesan ke *' + (r.targetLabel || pk.id) + '* berhasil ditarik (hapus untuk semua orang).' : '\u26A0\uFE0F Gagal menarik pesan: ' + r.error };
  }
  if (session.step === 'alarm_del_pick') {
    const pk = (session.items || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid. Balas *A\u2013' + indexToLetters((session.items || []).length - 1) + '* atau *0*.' };
    alarmSvc.deleteAlarmRecord(cleanBotId, pk.id);
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: '\uD83D\uDDD1\uFE0F Alarm/Jadwal *' + pk.time_hhmm + '* (' + pk.message + ') berhasil dihapus.' };
  }
  if (session.step === 'alarm_target_pick') {
    const st = session.items || {};
    const pk = (st.targets || [])[idx];
    if (!pk) return { type: 'reply', text: 'Huruf tidak valid.' };
    alarmSvc.createAlarmRecord(cleanBotId, { kind: st.kind, targetJid: pk.jid, targetLabel: pk.label, daysMask: st.spec.daysMask, timeHhmm: st.spec.timeHhmm, runDate: st.spec.runDate, message: st.spec.message, burstCount: st.burstCount });
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return { type: 'reply', text: '\u2705 Tersimpan ke *' + pk.label + '* pukul *' + st.spec.timeHhmm + ' WITA* (' + alarmSvc.formatDaysLabel(st.spec.daysMask, st.spec.runDate) + ').' };
  }
  if (session.step === 'sub_8_resume') {
    const picked = session.items[idx];
    if (!picked) {
      return { type: 'reply', text: 'Huruf tidak ditemukan. Balas *A–' + indexToLetters(session.items.length - 1) + '* atau *0*.' };
    }
    const res = await handleDirectAdminIntervention(sock, cleanBotId, picked.jid, { senderNumber: picked.phone }, false);
    adminMenuSessions.set(key, { step: 'main', items: [] });
    const revokeNote = res?.revokedCount > 0
      ? NL + `🗑️ *${res.revokedCount} pesan terusan* di grup ikut ditarik (hapus untuk semua orang).`
      : '';
    return {
      type: 'reply',
      text: '▶️ Bot aktif kembali untuk *' + picked.label + '*.' + revokeNote + NL + NL + 'Balas *0* untuk Menu Utama.'
    };
  }
  if (session.step === 'contact_action') {
    const cts = session.items || [];
    if (!cts.length || idx > 5) {
      return { type: 'reply', text: 'Balas *A* (Admin Akun Ini), *B* (Admin Semua Akun), *C* (Kecualikan Akun Ini), *D* (Kecualikan Semua Akun), *E* (Hapus Admin Semua Akun), *F* (Hapus Kecualikan Semua Akun), atau *0*.' };
    }
    const isAdm = idx === 0 || idx === 1 || idx === 4;
    const isAll = idx === 1 || idx === 3 || idx === 4 || idx === 5;
    const isRem = idx === 4 || idx === 5;
    const fld = isAdm ? 'admin_numbers' : 'excluded_numbers';
    const lbl = isAdm ? 'Nomor Admin' : 'Nomor Dikecualikan';
    const allAccs = getMenuBotAccounts(cleanBotId, cfg);
    const targetAccounts = isAll ? allAccs : allAccs.filter((a) => a.id === cleanBotId);
    const scopeLabel = isAll ? 'Semua Akun Bot (' + targetAccounts.length + ' akun)' : (targetAccounts[0]?.label || cleanBotId);
    const summaryText = isRem ? removePhoneFromAccounts(targetAccounts, fld, cts.map((x) => x.phone)).summaryText : applyPhoneListToAccounts(targetAccounts, fld, cts, 'add');
    adminMenuSessions.set(key, { step: 'main', items: [] });
    return {
      type: 'reply',
      text: [
        (isRem ? '\uD83D\uDDD1\uFE0F Dihapus dari *' : '\u2705 Ditambahkan ke *') + lbl + '* (' + scopeLabel + '):',
        ...cts.map((x) => '\u2022 *' + x.name + '* (' + x.phone + ')'),
        '',
        summaryText,
        '',
        'Balas *0* untuk Menu Utama.'
      ].join(NL)
    };
  }
  return null;
}

function loadDynamicAdminSessions() {
  if (ctx.dynamicAdminSessions) return ctx.dynamicAdminSessions;
  ctx.dynamicAdminSessions = new Map();
  try {
    if (fs.existsSync(DYNAMIC_ADMIN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DYNAMIC_ADMIN_FILE, 'utf8')) || {};
      const now = Date.now();
      for (const [k, exp] of Object.entries(parsed)) {
        if (Number(exp) > now) ctx.dynamicAdminSessions.set(k, Number(exp));
      }
    }
  } catch (_) {}
  return ctx.dynamicAdminSessions;
}

function saveDynamicAdminSessions() {
  if (!ctx.dynamicAdminSessions) return;
  try {
    const dir = require('path').dirname(DYNAMIC_ADMIN_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const obj = {};
    for (const [k, exp] of ctx.dynamicAdminSessions.entries()) {
      if (Number(exp) > now) obj[k] = Number(exp);
      else ctx.dynamicAdminSessions.delete(k);
    }
    fs.writeFileSync(DYNAMIC_ADMIN_FILE, JSON.stringify(obj, null, 2));
  } catch (_) {}
}

function getDynamicAdminKeys(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const keys = [];
  let cleanPhone = normalizePhoneNumber(senderPhone);
  const cleanJid = String(remoteJid || '').trim();
  const cleanPart = String(participantJid || '').trim();

  if (!cleanPhone) {
    const lidSrc = [cleanJid, cleanPart].find((j) => j.endsWith('@lid'));
    if (lidSrc) {
      const lidDigits = lidSrc.split('@')[0].split(':')[0].replace(/\D/g, '');
      cleanPhone = lookupStoredPhoneForLid(botId, lidDigits) || '';
      if (!cleanPhone && typeof dbStore.listAccounts === 'function') {
        for (const a of dbStore.listAccounts()) {
          cleanPhone = lookupStoredPhoneForLid(a.id, lidDigits);
          if (cleanPhone) break;
        }
      }
    }
  }

  if (cleanPhone) {
    keys.push(`${botId}:phone:${cleanPhone}`);
    keys.push(`${botId}:jid:${cleanPhone}@s.whatsapp.net`);
  }
  if (cleanJid && !cleanJid.endsWith('@g.us')) keys.push(`${botId}:jid:${cleanJid}`);
  if (cleanPart && !cleanPart.endsWith('@g.us')) keys.push(`${botId}:jid:${cleanPart}`);
  return Array.from(new Set(keys));
}

function grantDynamicAdminSession(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const store = loadDynamicAdminSessions();
  const exp = Date.now() + DYNAMIC_ADMIN_TTL_MS;
  for (const k of getDynamicAdminKeys(botId, senderPhone, remoteJid, participantJid)) {
    store.set(k, exp);
  }
  saveDynamicAdminSessions();
}

function clearAdminMenuSessionsForSender(botId, senderPhone = '', remoteJid = '') {
  if (remoteJid) adminMenuSessions.delete(botId + ':' + remoteJid);
  const cleanPhone = normalizePhoneNumber(senderPhone || remoteJid);
  if (cleanPhone) {
    adminMenuSessions.delete(botId + ':' + cleanPhone + '@s.whatsapp.net');
    for (const menuKey of Array.from(adminMenuSessions.keys())) {
      if (!menuKey.startsWith(botId + ':') || !menuKey.endsWith('@lid')) continue;
      const lidDigits = menuKey.slice((botId + ':').length).split('@')[0];
      if (lookupStoredPhoneForLid(botId, lidDigits) === cleanPhone) {
        adminMenuSessions.delete(menuKey);
      }
    }
  }
}

function revokeDynamicAdminSession(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const store = loadDynamicAdminSessions();
  for (const k of getAllSenderSessionKeys(botId, senderPhone, remoteJid, participantJid)) {
    store.delete(k);
  }
  const cleanPhone = normalizePhoneNumber(senderPhone || remoteJid);
  if (cleanPhone) {
    for (const k of Array.from(store.keys())) {
      if (!k.startsWith(`${botId}:jid:`) || !k.endsWith('@lid')) continue;
      const lidDigits = k.slice(`${botId}:jid:`.length).split('@')[0];
      if (lookupStoredPhoneForLid(botId, lidDigits) === cleanPhone) {
        store.delete(k);
      }
    }
  }
  saveDynamicAdminSessions();
}

function isDynamicAdminActive(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const store = loadDynamicAdminSessions();
  const now = Date.now();
  let dirty = false;
  for (const k of getDynamicAdminKeys(botId, senderPhone, remoteJid, participantJid)) {
    const exp = Number(store.get(k) || 0);
    if (exp > now) return true;
    if (exp > 0) {
      store.delete(k);
      dirty = true;
    }
  }
  if (dirty) saveDynamicAdminSessions();
  return false;
}

function getPendingAdminPasswordChallenge(botId, remoteJid) {
  const k = `${botId}:${remoteJid}`;
  const item = pendingAdminPasswordAuth.get(k);
  if (!item) return null;
  if (Date.now() - Number(item.at || 0) > ADMIN_PASSWORD_CHALLENGE_TTL_MS) {
    pendingAdminPasswordAuth.delete(k);
    return null;
  }
  return item;
}

function setPendingAdminPasswordChallenge(botId, remoteJid, allAccounts = false) {
  pendingAdminPasswordAuth.set(`${botId}:${remoteJid}`, {
    allAccounts: Boolean(allAccounts),
    at: Date.now()
  });
}

function clearPendingAdminPasswordChallenge(botId, remoteJid) {
  pendingAdminPasswordAuth.delete(`${botId}:${remoteJid}`);
}

function getConfiguredAdminPassword(cfg = {}) {
  return String(cfg.admin_override_pin || process.env.ADMIN_OVERRIDE_PIN || '').trim();
}

function verifyAdminOverrideAccess(cfg = {}, rawText = '', alreadyUnlocked = false) {
  const expectedPin = getConfiguredAdminPassword(cfg);
  if (!expectedPin) {
    return { allowed: true, cleanedText: rawText, pinRequired: false };
  }
  const trimmed = String(rawText || '').trim();
  if (trimmed.endsWith(expectedPin) && trimmed.length > expectedPin.length) {
    const before = trimmed.slice(0, trimmed.length - expectedPin.length);
    if (/\s$/.test(before)) {
      return { allowed: true, cleanedText: before.trim(), pinRequired: true };
    }
  }
  const tokens = trimmed.split(/\s+/);
  const pinIdx = tokens.findIndex((t, idx) => idx > 0 && t === expectedPin);
  if (pinIdx !== -1) {
    tokens.splice(pinIdx, 1);
    return { allowed: true, cleanedText: tokens.join(' ').trim(), pinRequired: true };
  }
  if (alreadyUnlocked) {
    return { allowed: true, cleanedText: rawText, pinRequired: true };
  }
  return { allowed: false, cleanedText: rawText, pinRequired: true };
}

function getEffectiveAdminPrefixes(cfg = {}) {
  const base = ['!ai', '/ai', '!bot', '/bot', '!admin', '/admin'];
  const custom = parsePrefixList(cfg.admin_command_prefix || '');
  return Array.from(new Set([...custom, ...base])).join(', ');
}

function isAdminActivationAttempt(cfg = {}, rawText = '') {
  const txt = String(rawText || '').trim();
  if (!txt) return false;
  if (/^[!/]\s*(?:admin|bot|ai|mode\s*admin|login|aktivasi|aktifkan\s+bot|nyalakan\s+bot)(?:\s|$)/i.test(txt)) {
    return true;
  }
  const probe = matchAndStripPrefix(txt, getEffectiveAdminPrefixes(cfg));
  return Boolean(probe && probe.matched);
}

async function handleAdminWhatsAppCommand({
  sock,
  botId,
  remoteJid,
  senderPhone,
  messageText,
  cfg = {},
  msg = null,
  quotedMsg = null,
  syncSupabaseFn = null
}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const text = String(messageText || '').trim().replace(/^\*+|\*+$/g, '').trim();
  if (!text) return { handled: false, strippedPrompt: '' };

  const effectivePrefixes = getEffectiveAdminPrefixes(cfg);
  const configuredPrefixes = parsePrefixList(effectivePrefixes);
  const displayPrefix = configuredPrefixes[0] || '/bot';

  let withoutPrefix = '';
  let matchedPrefix = '';
  const stripped = matchAndStripPrefix(text, effectivePrefixes);
  if (stripped && stripped.matched) {
    withoutPrefix = String(stripped.remainder || '').trim();
    matchedPrefix = String(stripped.prefix || '').toLowerCase();
  } else if (text.startsWith('/') || text.startsWith('!')) {
    withoutPrefix = text.slice(1).trim();
  } else {
    return { handled: false, strippedPrompt: '' };
  }

  if (!withoutPrefix) {
    if (matchedPrefix.includes('bot') || matchedPrefix.includes('admin')) {
      const headerNote = matchedPrefix.includes('admin')
        ? '✅ *Mode Admin Aktif* untuk chat ini (berlaku 24 jam).\n\n'
        : '';
      const sent = await sock.sendMessage(remoteJid, { text: headerNote + buildAdminTaskMenuText(cfg, cleanBotId) });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    return { handled: false, strippedPrompt: '' };
  }

  const [rawCmd, ...args] = withoutPrefix.split(/\s+/);
  let cmd = String(rawCmd || '').toLowerCase();
  let argStr = args.join(' ').trim();

  const ON_KEYWORDS = new Set(['on', 'aktif', 'aktifkan', 'nyala', 'nyalakan', '1', 'true']);
  const OFF_KEYWORDS = new Set(['off', 'mati', 'matikan', 'nonaktif', 'nonaktifkan', '0', 'false']);

  if ((cmd === 'bot' || cmd === 'admin') && args.length > 0) {
    const subFirst = String(args[0] || '').toLowerCase();
    const isPhoneOrJidArg = /^[+\d@]/.test(subFirst);
    if (!ON_KEYWORDS.has(subFirst) && !OFF_KEYWORDS.has(subFirst) && !(cmd === 'admin' && isPhoneOrJidArg)) {
      cmd = subFirst;
      argStr = args.slice(1).join(' ').trim();
    }
  }

  const applyBotEnabledState = (nextEnabled, applyAllAccounts = false) => {
    const targetAccounts =
      applyAllAccounts && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    const updatedLabels = [];
    for (const acc of targetAccounts) {
      persistBotConfigPatch(acc.id, { enabled: nextEnabled ? 1 : 0 });
      updatedLabels.push(acc.name ? `${acc.name} (${acc.id})` : acc.id);
    }
    return updatedLabels;
  };

  if (cmd === 'login' || cmd === 'modeadmin' || cmd === 'aktivasi' || (cmd === 'mode' && /^admin\b/i.test(argStr))) {
    if (/\b(all|semua)\b/i.test(argStr) && typeof dbStore.listAccounts === 'function') {
      for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid);
    }
    grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
    const sent = await sock.sendMessage(remoteJid, {
      text: `✅ *Mode Admin Aktif* untuk chat ini selama 24 jam (tanpa perlu daftar nomor).\n• Ketik *menu* atau */bot* untuk membuka daftar tugas\n• Ketik */admin logout* untuk keluar dari mode Admin`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['setpin', 'pinadmin', 'setpassword', 'setpass', 'setsandi', 'password', 'sandi', 'setpasswordall'].includes(cmd)) {
    const newPin = String(argStr || '').trim();
    const applyAll = cmd === 'setpasswordall';
    if (!newPin) {
      const sent = await sock.sendMessage(remoteJid, {
        text: '⚠️ Masukkan password baru (minimal 4 karakter).\n• Akun ini saja: */admin setpassword sandi123*\n• Semua akun bot: */admin setpasswordall sandi123*'
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    if (newPin.length < 4) {
      const sent = await sock.sendMessage(remoteJid, { text: '⚠️ Password minimal *4 karakter* agar aman.' });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    const targets = applyAll && typeof dbStore.listAccounts === 'function'
      ? dbStore.listAccounts()
      : [{ id: cleanBotId, name: cfg?.store_name || cfg?.account_name || cleanBotId }];
    for (const acc of targets) {
      persistBotConfigPatch(acc.id, { admin_override_pin: newPin });
    }
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        `🔒 *Password Mode Admin Berhasil Diatur*${applyAll ? ` (Semua Akun: ${targets.length} akun)` : ''}`,
        `• Cara masuk mode Admin via chat: */admin ${newPin}*`,
        '• Atau ketik */admin* lalu balas dengan password tersebut.',
        '• Untuk menghapus password: */admin hapuspassword*'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['hapuspin', 'delpin', 'hapuspassword', 'delpassword', 'hapussandi', 'delsandi'].includes(cmd)) {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targets = isAll && typeof dbStore.listAccounts === 'function'
      ? dbStore.listAccounts()
      : [{ id: cleanBotId }];
    for (const acc of targets) {
      persistBotConfigPatch(acc.id, { admin_override_pin: '' });
    }
    const sent = await sock.sendMessage(remoteJid, {
      text: `🔓 Password aktivasi Admin dihapus${isAll ? ` pada ${targets.length} akun` : ''}. Nomor mana pun kini bisa langsung masuk dengan mengetik */admin*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (['cekpassword', 'statuspassword', 'cekpin', 'statuspin'].includes(cmd)) {
    const curPin = getConfiguredAdminPassword(
      (typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : null) || cfg
    );
    const sent = await sock.sendMessage(remoteJid, {
      text: curPin
        ? `🔐 *Status Password Mode Admin:* AKTIF\n• Password saat ini: *${curPin}*\n• Ubah: */admin setpassword <baru>* | Hapus: */admin hapuspassword*`
        : '🔓 *Status Password Mode Admin:* BELUM DIATUR (bebas tanpa password)\n• Pasang password: */admin setpassword <sandi>*'
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'simpanadmin' || cmd === 'daftarkanadmin') {
    const targetNum = normalizePhoneNumber(argStr) || normalizePhoneNumber(senderPhone);
    if (!targetNum) {
      const sent = await sock.sendMessage(remoteJid, {
        text: '⚠️ Nomor telepon tidak terdeteksi. Gunakan format: *!bot simpanadmin 0812xxxx*'
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }
    const totalAdmins = updatePhoneListConfig(cleanBotId, 'admin_numbers', [{ phone: targetNum, name: '+' + targetNum }], 'add').length;
    const sent = await sock.sendMessage(remoteJid, {
      text: `✅ Nomor *${targetNum}* berhasil disimpan permanen ke *Daftar Admin* (Total: *${totalAdmins} nomor*).`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'logout' || cmd === 'keluaradmin') {
    if (/\b(all|semua)\b/i.test(argStr) && typeof dbStore.listAccounts === 'function') {
      for (const a of dbStore.listAccounts()) revokeDynamicAdminSession(a.id, senderPhone, remoteJid);
    }
    revokeDynamicAdminSession(cleanBotId, senderPhone, remoteJid);
    clearAdminMenuSessionsForSender(cleanBotId, senderPhone, remoteJid);
    const sent = await sock.sendMessage(remoteJid, {
      text: '🔒 Sesi Admin sementara pada nomor ini telah diakhiri.'
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  const EXCLUSIVE_LOCK_FILE = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
  const setExclusiveAdminLock = (targetBotIds, activeKeys, enableLock) => {
    let lockData = {};
    try {
      if (fs.existsSync(EXCLUSIVE_LOCK_FILE)) {
        lockData = JSON.parse(fs.readFileSync(EXCLUSIVE_LOCK_FILE, 'utf8')) || {};
      }
    } catch (_) {}
    const cleanKeys = Array.from(new Set((activeKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
    for (const bId of targetBotIds) {
      if (enableLock) {
        lockData[bId] = { keys: cleanKeys, updatedAt: Date.now() };
        persistBotConfigPatch(bId, { enabled: 1, reply_target_mode: 'admin_only' });
      } else {
        delete lockData[bId];
        persistBotConfigPatch(bId, { reply_target_mode: 'customers_and_admin' });
      }
    }
    try {
      const dir = require('path').dirname(EXCLUSIVE_LOCK_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(EXCLUSIVE_LOCK_FILE, JSON.stringify(lockData, null, 2));
    } catch (_) {}
  };

  if (
    cmd === 'onlyme' ||
    cmd === 'khusus' ||
    cmd === 'khususadmin' ||
    cmd === 'adminonly' ||
    cmd === 'muteall' ||
    cmd === 'mute'
  ) {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targetAccounts =
      isAll && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    for (const acc of targetAccounts) {
      grantDynamicAdminSession(acc.id, senderPhone, remoteJid);
    }
    setExclusiveAdminLock(
      targetAccounts.map((a) => a.id),
      [remoteJid, senderPhone ? `${senderPhone}@s.whatsapp.net` : '', senderPhone],
      true
    );

    const labels = targetAccounts.map((a) => (a.name ? `${a.name} (${a.id})` : a.id));
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        '🔒 *Auto-Reply Dimatikan untuk Semua Nomor Kecuali Nomor Ini*',
        `• Akun aktif: ${labels.join(', ')}`,
        '• Pelanggan, grup & nomor lain tidak akan dibalas otomatis.',
        '• Ketik */admin semua* atau */admin normal* untuk mengaktifkan kembali balasan ke semua nomor.'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'semua' || cmd === 'normal' || cmd === 'buka' || cmd === 'public' || cmd === 'unmute') {
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const targetAccounts =
      isAll && typeof dbStore.listAccounts === 'function'
        ? dbStore.listAccounts()
        : [{ id: cleanBotId, name: cfg?.account_name || cfg?.store_name || cleanBotId }];

    setExclusiveAdminLock(targetAccounts.map((a) => a.id), [], false);
    const labels = targetAccounts.map((a) => (a.name ? `${a.name} (${a.id})` : a.id));
    const sent = await sock.sendMessage(remoteJid, {
      text: [
        '🔓 *Auto-Reply Kembali Normal (Semua Nomor Aktif)*',
        `• Akun aktif: ${labels.join(', ')}`,
        '• Bot kembali melayani pelanggan dan admin sesuai pengaturan normal.'
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'shortcut' || cmd === 'shortcuts' || cmd === 'pintasan' || cmd === 'carapintas') {
    const sent = await sock.sendMessage(remoteJid, { text: buildAdminShortcutsSection() });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'help' || cmd === 'menu' || cmd === 'menuadmin' || cmd === 'tugas' || cmd === 'opsitugas' || cmd === 'bantuan') {
    const sent = await sock.sendMessage(remoteJid, { text: buildAdminTaskMenuText(cfg, cleanBotId, displayPrefix) });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'status' || cmd === 'cekbot') {
    const freshCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const botActive = isConfigFlagEnabled(freshCfg?.enabled, true);
    const aiActive = isConfigFlagEnabled(freshCfg?.ai_enabled, false);
    const groupActive = isConfigFlagEnabled(freshCfg?.allow_group_reply, false);
    const pausedList = getActivePausedQueue(cleanBotId);

    const statusText = [
      `*Status Bot (${freshCfg?.account_name || cleanBotId})*`,
      `• Bot Auto-Reply: ${botActive ? 'AKTIF ✅' : 'NONAKTIF ⏸️'}`,
      `• AI Auto-Reply: ${aiActive ? 'AKTIF ✅' : 'NONAKTIF ⏸️'}`,
      `• Peran Bot: ${freshCfg?.bot_role_name || 'Customer Service'}`,
      `• Balas Grup: ${groupActive ? 'AKTIF ✅' : 'NONAKTIF ❌'}`,
      `• Mode Target: ${freshCfg?.reply_target_mode || 'customers_and_admin'}`,
      `• Chat Dijeda: ${pausedList.length} pelanggan`,
      `• Admin Pengirim: ${senderPhone || '-'}`
    ].join('\n');

    const sent = await sock.sendMessage(remoteJid, { text: statusText });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah langsung dengan prefix !bot / /bot: "!bot on", "!bot off", "!bot off all"
  if ((matchedPrefix.includes('bot') || matchedPrefix.includes('admin') || text.startsWith('/') || text.startsWith('!')) && (ON_KEYWORDS.has(cmd) || OFF_KEYWORDS.has(cmd))) {
    const turnOn = ON_KEYWORDS.has(cmd);
    const isAll = /\b(all|semua)\b/i.test(argStr);
    const labels = applyBotEnabledState(turnOn, isAll);
    const sent = await sock.sendMessage(remoteJid, {
      text: turnOn
        ? `✅ Bot Auto-Reply berhasil *DIAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
        : `⏸️ Bot Auto-Reply berhasil *DINONAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah dengan sub-perintah bot: "!ai bot on", "!ai bot off", "!ai bot off all"
  if (cmd === 'bot') {
    const [subModeRaw, scopeRaw] = argStr.toLowerCase().split(/\s+/);
    const subMode = subModeRaw || '';
    const isAll = scopeRaw === 'all' || scopeRaw === 'semua';

    if (ON_KEYWORDS.has(subMode) || OFF_KEYWORDS.has(subMode)) {
      const turnOn = ON_KEYWORDS.has(subMode);
      const labels = applyBotEnabledState(turnOn, isAll);
      const sent = await sock.sendMessage(remoteJid, {
        text: turnOn
          ? `✅ Bot Auto-Reply berhasil *DIAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
          : `⏸️ Bot Auto-Reply berhasil *DINONAKTIFKAN* untuk:\n• ${labels.join('\n• ')}`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    const currentCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const isBotCurrentlyOn = isConfigFlagEnabled(currentCfg?.enabled, true);
    const sent = await sock.sendMessage(remoteJid, {
      text: `Status Bot Auto-Reply saat ini: *${isBotCurrentlyOn ? 'AKTIF' : 'NONAKTIF'}*.\nGunakan *!bot on* atau *!bot off*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  // Perintah khusus AI: "!ai on", "!ai off", "!bot ai on", "!bot ai off"
  if (cmd === 'ai' || (matchedPrefix.includes('ai') && (ON_KEYWORDS.has(cmd) || OFF_KEYWORDS.has(cmd)))) {
    const mode = cmd === 'ai' ? argStr.toLowerCase() : cmd;
    if (ON_KEYWORDS.has(mode)) {
      persistBotConfigPatch(cleanBotId, { ai_enabled: true, ai_mode: 'ai_only' });
      const sent = await sock.sendMessage(remoteJid, {
        text: `✅ AI Auto-Reply untuk *${cleanBotId}* berhasil *DIAKTIFKAN*.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    if (OFF_KEYWORDS.has(mode)) {
      persistBotConfigPatch(cleanBotId, { ai_enabled: false, ai_mode: 'manual' });
      const sent = await sock.sendMessage(remoteJid, {
        text: `⏸️ AI Auto-Reply untuk *${cleanBotId}* berhasil *DINONAKTIFKAN*.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    const currentCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) : cfg;
    const isCurrentlyOn = isConfigFlagEnabled(currentCfg?.ai_enabled, false);
    const sent = await sock.sendMessage(remoteJid, {
      text: `Status AI saat ini: *${isCurrentlyOn ? 'AKTIF' : 'NONAKTIF'}*.\nGunakan *${displayPrefix} ai on* atau *${displayPrefix} ai off*.`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'pause' || cmd === 'diam' || cmd === 'takeover' || cmd === 'jeda') {
    const argParts = argStr.split(/\s+/).filter(Boolean);
    const customMins = argParts.length >= 2 && /^\d+$/.test(argParts[1]) ? Math.max(1, parseInt(argParts[1], 10)) : 60;
    const targetArg = argParts[0] || '';
    const { phone, jid } = targetArg || quotedMsg
      ? extractTargetCustomerJid(targetArg, remoteJid, quotedMsg)
      : { phone: '', jid: '' };

    if (!phone || !jid) {
      const sent = await sock.sendMessage(remoteJid, {
        text: `⚠️ Masukkan nomor pelanggan yang ingin dijeda.\nContoh: *${displayPrefix} pause 0812xxxx* (jeda 60 menit) atau *${displayPrefix} pause 0812xxxx 30* (jeda 30 menit).`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    if (typeof dbStore.setHumanTakeover === 'function') {
      dbStore.setHumanTakeover(cleanBotId, jid, true, customMins);
    }

    const sent = await sock.sendMessage(remoteJid, {
      text: [
        `⏸️ Bot dijeda untuk pelanggan *${phone}* selama *${customMins} menit*.`,
        '',
        '*Cara mengaktifkan kembali:*',
        `• Ketik *${displayPrefix} resume ${phone}*`,
        '• Atau balas chat pelanggan tersebut langsung dari WhatsApp (otomatis aktif kembali)',
        `• Ketik *${displayPrefix} paused* untuk melihat daftar nomor dijeda & sisa waktunya`
      ].join('\n')
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === "forward" || cmd === "teruskan" || cmd === "fwd") {
    const richCtx = extractForwardRichContext(msg);
    const quotedInfo = (quotedMsg || richCtx.quotedMessage)
      ? (extractQuotedSummary(msg && msg.message) || {
          quotedMsg: richCtx.quotedMessage,
          stanzaId: richCtx.stanzaId,
          participant: richCtx.participant,
          text: ""
        })
      : null;

    const { targets, customText } = resolveForwardTargetsAndText(cleanBotId, cfg, argStr, Boolean(quotedInfo));

    if (!targets.length) {
      const sentHelp = await sock.sendMessage(remoteJid, {
        text: [
          "\u26A0\uFE0F *Nomor / target tujuan tidak valid atau belum diisi.*",
          "",
          "\u2022 Teruskan teks ke nomor tertentu:",
          "  *" + displayPrefix + " forward 08123456789 Halo kak, pesanan Anda siap*",
          "\u2022 Teruskan ke beberapa nomor sekaligus:",
          "  *" + displayPrefix + " forward 08123456789,085299998888 Info penting*",
          "\u2022 Teruskan ke admin / grup / semua:",
          "  *" + displayPrefix + " forward admin Cek orderan @0812xxxx*",
          "  *" + displayPrefix + " forward grup Stok kertas menipis @admin*",
          "\u2022 Atau *reply* pesan mana saja lalu ketik:",
          "  *" + displayPrefix + " forward 08123456789* [catatan opsional]"
        ].join("\n")
      });
      trackSentBotMessage(sentHelp);
      recordSentBotKey(cleanBotId, sentHelp);
      return { handled: true, strippedPrompt: "" };
    }

    if (!quotedInfo && !customText) {
      const sentEmpty = await sock.sendMessage(remoteJid, {
        text: "\u26A0\uFE0F Masukkan teks yang ingin diteruskan atau *reply* pesan yang ingin diteruskan.\nContoh: *" + displayPrefix + " forward 08123456789 Halo kak, info pesanan*"
      });
      trackSentBotMessage(sentEmpty);
      recordSentBotKey(cleanBotId, sentEmpty);
      return { handled: true, strippedPrompt: "" };
    }

    const { text: normCustomText, mentionedJid: parsedMentions } = extractMentionedJidsAndNormalizeText(
      customText,
      cfg,
      [...richCtx.directMentions, ...richCtx.quotedMentions]
    );

    const { sentLabels, failed } = await executeForwardToTargets({
      sock,
      botId: cleanBotId,
      cfg,
      remoteJid,
      targets,
      quotedInfo,
      richCtx,
      customText: normCustomText,
      mentionedJid: parsedMentions
    });

    const lines = [];
    if (sentLabels.length) {
      lines.push("\uD83D\uDCE4 Pesan berhasil diteruskan ke: *" + sentLabels.join(", ") + "*");
      if (parsedMentions.length) lines.push("\uD83C\uDFF7\uFE0F Mention aktif: *" + parsedMentions.length + " kontak*");
      if (quotedInfo && quotedInfo.stanzaId) lines.push("\uD83D\uDCAC Menyertakan kutipan (*quoted*).");
      lines.push("\uD83D\uDDD1\uFE0F _Ketik *" + displayPrefix + " tarik forward* untuk menarik kembali pesan ini._");
    }
    if (failed.length) lines.push("\u26A0\uFE0F Gagal ke: " + failed.join(", "));

    const sentConfirm = await sock.sendMessage(remoteJid, {
      text: lines.join("\n") || "\u26A0\uFE0F Tidak ada pesan yang berhasil diteruskan."
    });
    trackSentBotMessage(sentConfirm);
    recordSentBotKey(cleanBotId, sentConfirm);
    return { handled: true, strippedPrompt: "" };
  }

  if (cmd === "tarik" || cmd === "unsend" || cmd === "revoke" || cmd === "hapuspesan" || cmd === "delete") {
    const cleanArg = String(argStr || "").trim();
    const richCtx = extractForwardRichContext(msg);
    const qSummary = (quotedMsg || richCtx.quotedMessage) ? extractQuotedSummary(msg && msg.message) : null;
    const quotedStanzaId = (qSummary && qSummary.stanzaId) || richCtx.stanzaId || "";

    if (/^(?:forward|fwd|terusan)$/i.test(cleanArg)) {
      const batch = lastForwardBatch.get(cleanBotId) || [];
      if (!batch.length) {
        const sentNone = await sock.sendMessage(remoteJid, { text: "\u2139\uFE0F Tidak ada riwayat pesan forward terakhir untuk ditarik." });
        trackSentBotMessage(sentNone);
        return { handled: true, strippedPrompt: "" };
      }
      let okCnt = 0;
      for (const item of batch) {
        const k = (typeof item === "object" && item && item.key)
          ? item.key
          : { remoteJid: (item && item.remoteJid) || remoteJid, fromMe: true, id: typeof item === "string" ? item : item.id };
        try {
          await sock.sendMessage(k.remoteJid, { delete: k });
          okCnt++;
        } catch (_) {}
      }
      lastForwardBatch.delete(cleanBotId);
      const sentDone = await sock.sendMessage(remoteJid, {
        text: okCnt > 0
          ? ("\uD83D\uDDD1\uFE0F *" + okCnt + " pesan terusan* berhasil ditarik (hapus untuk semua orang).")
          : "\u26A0\uFE0F Gagal menarik pesan terusan (kemungkinan sudah melewati batas waktu hapus WhatsApp)."
      });
      trackSentBotMessage(sentDone);
      return { handled: true, strippedPrompt: "" };
    }

    if (quotedStanzaId) {
      const qParticipant = (qSummary && qSummary.participant) || richCtx.participant || "";
      const ownJid = String(sock?.user?.id || '').split(':')[0].replace(/\D/g, '');
      const ownLid = String(sock?.user?.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      const qPartDigits = String(qParticipant || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      const isOwnQuoted =
        !qParticipant ||
        (ownJid && qPartDigits === ownJid) ||
        (ownLid && qPartDigits === ownLid) ||
        wasMessageSentByBot(cleanBotId, quotedStanzaId);
      const explicitKey = {
        remoteJid,
        fromMe: isOwnQuoted,
        id: quotedStanzaId,
        ...(remoteJid.endsWith("@g.us") && !isOwnQuoted && qParticipant ? { participant: qParticipant } : {})
      };
      const res = await revokeSentBotMessages(sock, cleanBotId, { explicitKey });
      const sentRep = await sock.sendMessage(remoteJid, {
        text: res.revoked > 0
          ? "\uD83D\uDDD1\uFE0F Pesan berhasil ditarik (hapus untuk semua orang)."
          : ("\u26A0\uFE0F Gagal menarik pesan" + (res.failed.length ? " (" + res.failed[0] + ")" : "") + ".")
      });
      trackSentBotMessage(sentRep);
      return { handled: true, strippedPrompt: "" };
    }

    let targetJid = remoteJid;
    let targetLabel = "chat ini";
    let count = 1;

    if (cleanArg) {
      const parts = cleanArg.split(/\s+/).filter(Boolean);
      if (parts.length === 1 && /^\d{1,2}$/.test(parts[0])) {
        count = Number(parts[0]);
      } else {
        const normTarget = normalizePhoneNumber(parts[0]);
        if (parts[0].includes("@")) {
          targetJid = parts[0];
          targetLabel = (typeof lookupContactLabel === "function" ? lookupContactLabel(cleanBotId, targetJid) : "") || targetJid;
        } else if (normTarget && normTarget.length >= 8) {
          targetJid = normTarget + "@s.whatsapp.net";
          targetLabel = (typeof lookupContactLabel === "function" ? lookupContactLabel(cleanBotId, normTarget) : "") || normTarget;
        } else {
          const sentErr = await sock.sendMessage(remoteJid, {
            text: [
              "\u26A0\uFE0F Format perintah tarik pesan tidak dikenali.",
              "\u2022 *Reply pesan* yang sudah dikirim lalu ketik *" + displayPrefix + " tarik*",
              "\u2022 Tarik pesan terakhir ke nomor tertentu: *" + displayPrefix + " tarik 08123456789*",
              "\u2022 Tarik 3 pesan terakhir ke nomor tertentu: *" + displayPrefix + " tarik 08123456789 3*",
              "\u2022 Tarik pesan hasil forward terakhir: *" + displayPrefix + " tarik forward*"
            ].join("\n")
          });
          trackSentBotMessage(sentErr);
          return { handled: true, strippedPrompt: "" };
        }
        if (parts[1] && /^\d{1,2}$/.test(parts[1])) {
          count = Number(parts[1]);
        }
      }
    }

    const res = await revokeSentBotMessages(sock, cleanBotId, { targetJid, count });
    const sentRes = await sock.sendMessage(remoteJid, {
      text: res.revoked > 0
        ? ("\uD83D\uDDD1\uFE0F *" + res.revoked + " pesan* terakhir ke *" + targetLabel + "* berhasil ditarik (hapus untuk semua orang).")
        : ("\u2139\uFE0F Tidak ada pesan terkirim yang dapat ditarik untuk *" + targetLabel + "*.")
    });
    trackSentBotMessage(sentRes);
    return { handled: true, strippedPrompt: "" };
  }

  

  if (cmd === 'resume' || cmd === 'lanjut' || cmd === 'unpause' || cmd === 'selesai' || cmd === 'aktifkanjeda') {
    // Mendukung "/bot resume all" untuk membuka semua antrean dijeda sekaligus menarik seluruh pesan terusannya
    if (/^(?:all|semua)$/i.test(argStr)) {
      const pausedList = getActivePausedQueue(cleanBotId);
      if (!pausedList.length) {
        const sentEmpty = await sock.sendMessage(remoteJid, {
          text: 'ℹ️ Tidak ada antrean chat pelanggan yang sedang dijeda saat ini.'
        });
        trackSentBotMessage(sentEmpty);
        return { handled: true, strippedPrompt: '' };
      }

      let totalRevoked = 0;
      for (const item of pausedList) {
        const rawJid = typeof item === 'string' ? item : item.jid || item.phone || '';
        const ph = normalizePhone(rawJid) || '';
        const targetJ = rawJid.includes('@') ? rawJid : `${ph}@s.whatsapp.net`;
        const res = await handleDirectAdminIntervention(sock, cleanBotId, targetJ, { senderNumber: ph }, false);
        totalRevoked += Number(res?.revokedCount || 0);
      }

      const sentAll = await sock.sendMessage(remoteJid, {
        text: [
          `▶️ *${pausedList.length} antrean pelanggan* berhasil diaktifkan kembali.`,
          totalRevoked > 0 ? `🗑️ *${totalRevoked} pesan terusan* di grup admin ikut ditarik (hapus untuk semua orang).` : ''
        ].filter(Boolean).join('\n')
      });
      trackSentBotMessage(sentAll);
      return { handled: true, strippedPrompt: '' };
    }

    let { phone, jid } = argStr || quotedMsg
      ? extractTargetCustomerJid(argStr, remoteJid, quotedMsg)
      : { phone: '', jid: '' };

    // Fallback jika admin me-reply pesan notifikasi terusan di grup yang pelanggan-nya memakai @lid
    if ((!phone || !jid) && msg?.message) {
      const qInfo = extractQuotedSummary(msg.message);
      if (qInfo?.stanzaId) {
        const escHit = findEscalatedCustomerByGroupQuote(cleanBotId, remoteJid, qInfo.stanzaId);
        if (escHit?.customerJid) {
          jid = escHit.customerJid;
          phone = escHit.customerPhone || normalizePhone(escHit.customerJid) || escHit.customerJid;
        }
      }
    }

    if (!phone && !jid) {
      const sent = await sock.sendMessage(remoteJid, {
        text: `⚠️ Masukkan nomor pelanggan yang ingin diaktifkan kembali (atau reply pesan terusan grup).\nContoh: *${displayPrefix} resume 0812xxxx* atau ketik *${displayPrefix} paused* untuk melihat daftarnya.`
      });
      trackSentBotMessage(sent);
      return { handled: true, strippedPrompt: '' };
    }

    const res = await handleDirectAdminIntervention(sock, cleanBotId, jid, { senderNumber: phone }, false);
    const label = lookupContactLabel(cleanBotId, phone || jid) || phone || jid;
    const revokeNote = res?.revokedCount > 0
      ? `\n🗑️ *${res.revokedCount} pesan terusan* di grup admin ikut ditarik (hapus untuk semua orang).`
      : '';

    const sent = await sock.sendMessage(remoteJid, {
      text: `▶️ Bot diaktifkan kembali untuk pelanggan *${label}*.${revokeNote}`
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'paused' || cmd === 'listpause' || cmd === 'daftarjeda' || cmd === 'listjeda' || cmd === 'cekjeda') {
    const sent = await sock.sendMessage(remoteJid, {
      text: formatPausedListReport(cleanBotId, displayPrefix)
    });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'syncchat' || cmd === 'sinkronchat' || cmd === 'synchistory') {
    const subArg = String(argStr || '').trim().toLowerCase();
    if (!subArg) {
      const cur = historySyncSvc.getSyncProgress(cleanBotId);
      const sInfo = await sock.sendMessage(remoteJid, {
        text: [
          '*Sinkronisasi Riwayat Chat WhatsApp*',
          '• Status Terakhir: *' + cur.percent + '%* (' + cur.phase + ')',
          '',
          '*Pilihan Perintah:*',
          '• *' + displayPrefix + ' syncchat 7hari* — Tarik chat 7 hari yang lalu',
          '• *' + displayPrefix + ' syncchat 1bulan* — Tarik chat 1 bulan terakhir',
          '• *' + displayPrefix + ' syncchat semua* — Tarik semua riwayat chat',
          '• *' + displayPrefix + ' syncchat status* — Cek persentase proses'
        ].join('\n')
      });
      trackSentBotMessage(sInfo);
      return { handled: true, strippedPrompt: '' };
    }
    if (subArg === 'status' || subArg === 'cek' || subArg === 'persen') {
      const cur = historySyncSvc.getSyncProgress(cleanBotId);
      const sStat = await sock.sendMessage(remoteJid, {
        text: '📊 *Progres Sinkronisasi Chat (' + cur.rangeLabel + '): ' + cur.percent + '%*\n• Tahap: ' + cur.phase + '\n• Pesan Baru Tersimpan: *' + cur.insertedMessages + '*'
      });
      trackSentBotMessage(sStat);
      return { handled: true, strippedPrompt: '' };
    }
    const rInfo = historySyncSvc.normalizeSyncRange(subArg);
    historySyncSvc.triggerActiveHistoryPull(cleanBotId, sock, { range: rInfo.key }).catch(() => {});
    const p0 = historySyncSvc.getSyncProgress(cleanBotId);
    const sStart = await sock.sendMessage(remoteJid, {
      text: '🔄 *Sinkronisasi Chat (' + rInfo.label + ') Dimulai — ' + p0.percent + '%*\nKetik *' + displayPrefix + ' syncchat status* untuk memantau persentase.'
    });
    trackSentBotMessage(sStart);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setqris' || cmd === 'aturqris' || cmd === 'simpanqris' || cmd === 'uploadqris') {
    const applyAll = /\b(all|semua)\b/i.test(argStr);
    const saveRes = await qrisSvc.extractAndSaveQrisFromMessage(sock, cleanBotId, msg, quotedMsg, applyAll);
    const s = await sock.sendMessage(remoteJid, {
      text: saveRes.ok
        ? `✅ *Gambar QRIS Berhasil Disimpan*${applyAll ? ` (${saveRes.accountCount} akun bot)` : ''}.\n• Sekarang pelanggan yang meminta pembayaran QRIS akan otomatis dikirimi gambar QRIS ini.`
        : `⚠️ ${saveRes.error}`
    });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'qris' || cmd === 'cekqris' || cmd === 'lihatqris') {
    const statusTxt = qrisSvc.formatAdminQrisStatus(cleanBotId, cfg);
    const resolved = qrisSvc.resolveQrisImageForSending(cfg);
    if (resolved.ok) {
      await qrisSvc.sendQrisImageToChat(sock, cleanBotId, remoteJid, cfg, resolved, { isPreview: true, quotedMsg: msg });
    } else {
      const s = await sock.sendMessage(remoteJid, { text: statusTxt + '\n\n💡 Kirim gambar QRIS dengan caption *set qris* untuk memasangnya.' });
      trackSentBotMessage(s);
    }
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'hapusqris' || cmd === 'delqris') {
    const applyAll = /\b(all|semua)\b/i.test(argStr);
    const targets = applyAll && typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() : [{ id: cleanBotId }];
    for (const acc of targets) {
      qrisSvc.saveQrisConfigForBot(acc.id, { store_qris_image: '' });
    }
    const s = await sock.sendMessage(remoteJid, { text: `🗑️ Gambar QRIS dihapus${applyAll ? ` pada ${targets.length} akun` : ''}.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'toko' || cmd === 'profiltoko' || cmd === 'datatoko') {
    const sent = await sock.sendMessage(remoteJid, { text: formatStoreProfileReport(cleanBotId, cfg) });
    trackSentBotMessage(sent);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setnama' || cmd === 'setnamatoko') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setnama Muflih Print*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_name: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Nama toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setalamat') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setalamat Jl. Barawaja No. 19 Makassar*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_address: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Alamat toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setmaps') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setmaps https://maps.app.goo.gl/xxxx*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_maps_url: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Link Google Maps toko diperbarui.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setwa') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setwa 081234567890*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const norm = normalizePhoneNumber(argStr) || argStr;
    persistBotConfigPatch(cleanBotId, { store_wa_number: norm });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Nomor WhatsApp resmi toko diubah menjadi *${norm}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setweb') {
    if (!argStr) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Contoh: */bot setweb https://muflihprint.vercel.app*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, { store_website: argStr });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Website toko diubah menjadi *${argStr}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'setrekening' || cmd === 'setbank') {
    const parts = argStr.split('|').map((s) => s.trim());
    if (parts.length < 2) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Format: */bot setrekening BCA | 1234567890 | Muflih Print*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    persistBotConfigPatch(cleanBotId, {
      store_bank_name: parts[0] || '',
      store_account_number: parts[1] || '',
      store_account_holder: parts[2] || ''
    });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Rekening utama diubah menjadi *${parts[0]} ${parts[1]} a.n. ${parts[2] || '-'}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'rules' || cmd === 'autoreply' || cmd === 'listrules') {
    const s = await sock.sendMessage(remoteJid, { text: formatAutoReplyRulesReport(cleanBotId) });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'addrule' || cmd === 'tambahrule') {
    const sepIdx = argStr.indexOf('=>');
    if (sepIdx === -1) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Format: */bot addrule kata kunci => isi balasan*\nContoh: */bot addrule jam buka => Buka Senin-Sabtu 08.00 - 18.00 WITA*' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const rawKw = argStr.slice(0, sepIdx).trim();
    const replyVal = argStr.slice(sepIdx + 2).trim();
    if (!rawKw || !replyVal) {
      const s = await sock.sendMessage(remoteJid, { text: '⚠️ Kata kunci dan isi balasan tidak boleh kosong.' });
      trackSentBotMessage(s);
      return { handled: true, strippedPrompt: '' };
    }
    const isExact = /^exact\s*:/i.test(rawKw);
    const isDef = /^(?:default|fallback)$/i.test(rawKw);
    const cleanKw = rawKw.replace(/^exact\s*:/i, '').trim();
    const created = createBotRuleSafe(cleanBotId, {
      is_default: isDef ? 1 : 0,
      exact_keywords: !isDef && isExact ? cleanKw : '',
      contains_keywords: !isDef && !isExact ? cleanKw : '',
      reply: replyVal,
      is_active: 1
    });
    const s = await sock.sendMessage(remoteJid, { text: `✅ Aturan Auto-Reply (#${created.id}) berhasil ditambahkan untuk *${rawKw}*.` });
    trackSentBotMessage(s);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'copyrules' || cmd === 'salinrules' || cmd === 'salinautoreply') {
    const modeArg = String(argStr || '').trim().toLowerCase().includes('gabung') ? 'merge' : 'replace';
    const summary = dbStore.copyAutoReplyToBots(dbStore.DEFAULT_BOT_ID || 'bot_utama', [cleanBotId], {
      mode: modeArg,
      includeConfig: true
    });
    const r = (summary.results && summary.results[0]) || { copied: 0, skipped: 0 };
    const sMsg = await sock.sendMessage(remoteJid, {
      text: [
        '✅ *Pengaturan Auto-Reply Berhasil Disalin*',
        '• Dari: *' + summary.source_name + '* (' + summary.source_bot_id + ')',
        '• Ke: *' + (r.name || cleanBotId) + '*',
        '• Mode: ' + (modeArg === 'merge' ? 'Gabungkan' : 'Timpa Semua'),
        '• Aturan Disalin: *' + r.copied + '* aturan'
      ].join('\n')
    });
    trackSentBotMessage(sMsg);
    return { handled: true, strippedPrompt: '' };
  }

  if (cmd === 'sync' || cmd === 'syncsupabase' || cmd === 'sinkron' || cmd === 'sinkronisasi') {
    const waitSent = await sock.sendMessage(remoteJid, {
      text: '🔄 Memulai sinkronisasi data & foto produk dari Supabase ke database lokal...'
    });
    trackSentBotMessage(waitSent);
    try {
      const summaryText = await runSupabaseSyncForAdmin(cleanBotId, cfg, syncSupabaseFn, argStr || 'all');
      const okSent = await sock.sendMessage(remoteJid, {
        text: summaryText
      });
      trackSentBotMessage(okSent);
    } catch (err) {
      const errSent = await sock.sendMessage(remoteJid, {
        text: `❌ Gagal sinkronisasi Supabase: ${err.message}`
      });
      trackSentBotMessage(errSent);
    }
    return { handled: true, strippedPrompt: '' };
  }

  if(['admin','tambahadmin','hapusadmin','deladmin','kecualikan','hapuskecualikan','delkecualikan','unexclude'].includes(cmd)){const qc=parseVcardContacts(quotedMsg);const ap=parsePhoneList(argStr).map(p=>({phone:p,name:'+'+p}));const tg=qc.length?qc:ap;if(!tg.length){const s=await sock.sendMessage(remoteJid,{text:'Lampirkan kontak, reply kartu kontak, atau ketik: *!bot admin 0812xxxx* / *!bot kecualikan 0812xxxx*'});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};}const isAdm=cmd.includes('admin');const isRem=cmd.startsWith('hapus');const fld=isAdm?'admin_numbers':'excluded_numbers';const lbl=isAdm?'Nomor Admin':'Nomor Dikecualikan';const tot=updatePhoneListConfig(cleanBotId,fld,tg,isRem?'remove':'add').length;const s=await sock.sendMessage(remoteJid,{text:(isRem?'🗑️ Dihapus dari *':'✅ Ditambahkan ke *')+lbl+'*: '+tg.map(t=>t.name+' ('+t.phone+')').join(', ')+'\nTotal '+lbl+': *'+tot+' nomor*.'});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};} if(['listadmin','daftaradmin','cekadmin','listkecualikan','daftarkecualikan','cekkecualikan','listnomor'].includes(cmd)){const md=cmd.includes('kecualikan')?'excluded':cmd.includes('admin')?'admin':'all';const s=await sock.sendMessage(remoteJid,{text:formatPhoneListReport(cleanBotId,md)});trackSentBotMessage(s);return{handled:true,strippedPrompt:''};}return { handled: false, strippedPrompt: withoutPrefix };
}

function appendOffHoursAdminHandoffNotice(replyText, cfg, isEscalatedToAdmin) {
  const base = String(replyText || '').trim();
  if (!base || !isEscalatedToAdmin) return base;
  if (typeof isCurrentlyOffHours !== 'function' || !isCurrentlyOffHours(cfg)) return base;
  if (base.includes('di luar jam operasional')) return base;
  const openTime = String(cfg?.off_hours_end || '08:00').trim();
  const closeTime = String(cfg?.off_hours_start || '18:00').trim();
  const jamOperasional = `${openTime} – ${closeTime}`;
  const rawNotice = OFF_HOURS_ADMIN_HANDOFF_NOTICE.replace(/\{\{store_hours\}\}|\{jam_operasional\}/gi, jamOperasional);
  const renderedNotice =
    typeof applyStoreVariables === 'function'
      ? applyStoreVariables(rawNotice, cfg)
      : rawNotice;
  return `${base}\n\n${String(renderedNotice || '').trim()}`;
}

function isCustomerAwaitingAdmin(botId, remoteJid, senderPhone = '') {
  const keys = getEscalationCustomerKeys(botId, remoteJid, senderPhone);
  if (typeof dbStore.isHumanTakeoverActive === 'function') {
    if (dbStore.isHumanTakeoverActive(botId, remoteJid)) return true;
    for (const k of keys) {
      const rawJid = k.slice(botId.length + 1);
      if (rawJid && !rawJid.startsWith('phone:') && dbStore.isHumanTakeoverActive(botId, rawJid)) {
        return true;
      }
    }
  }
  const store = loadEscalatedGroupForwards();
  return keys.some((k) => Array.isArray(store[k]) && store[k].length > 0);
}

async function revokeEscalatedGroupForwardsForCustomer(sock,botId,remoteJid,senderPhone=''){const store=loadEscalatedGroupForwards();const keys=getEscalationCustomerKeys(botId,remoteJid,senderPhone);const toDel=new Map();for(const k of keys){for(const it of(Array.isArray(store[k])?store[k]:[]))if(it?.key?.id&&!toDel.has(it.key.id))toDel.set(it.key.id,it);delete store[k];}if(toDel.size>0)saveEscalatedGroupForwards();const activeSock=sock||sessions.get(botId)?.sock;let n=0;for(const it of toDel.values()){try{if(activeSock)await activeSock.sendMessage(it.groupJid,{delete:it.key});else if(typeof revokeBotMessageById==='function')await revokeBotMessageById(botId,it.key.id);if(deletedBotMessageIds instanceof Set)deletedBotMessageIds.add(it.key.id);n++;await new Promise(r=>setTimeout(r,200));}catch(e){console.warn('[ESCALATION_REVOKE]',e.message);}}return n;}

async function handleDirectAdminIntervention(sock, cleanBotId, remoteJid, identity, fromQueueEvent = false) {
  const customerPhone = identity?.senderNumber || normalizePhoneNumber(remoteJid);
  const allKeys = getEscalationCustomerKeys(cleanBotId, remoteJid, customerPhone);

  recentAdminEscalations.delete(cleanBotId + ':' + remoteJid);
  for (const k of allKeys) {
    recentAdminEscalations.delete(k);
    pendingUnreadMsgKeys.delete(k);
    const rawJid = k.slice(cleanBotId.length + 1);
    if (rawJid && !rawJid.startsWith('phone:')) {
      pendingRuleFollowups.delete(cleanBotId + ':' + rawJid);
    }
  }

  await markRecentCustomerMessagesRead(sock, cleanBotId, remoteJid, customerPhone);

  if (!fromQueueEvent && typeof dbStore.setHumanTakeover === 'function') {
    dbStore.setHumanTakeover(cleanBotId, remoteJid, false, 525600, true);
    if (customerPhone) {
      dbStore.setHumanTakeover(cleanBotId, customerPhone + '@s.whatsapp.net', false, 525600, true);
    }
    for (const k of allKeys) {
      const rawK = k.slice(cleanBotId.length + 1);
      if (rawK && !rawK.startsWith('phone:')) {
        dbStore.setHumanTakeover(cleanBotId, rawK, false, 525600, true);
      }
    }
  }

  const cnt = await revokeEscalatedGroupForwardsForCustomer(sock, cleanBotId, remoteJid, customerPhone);
  if (cnt > 0) {
    console.log('[ESCALATION_RESOLVED][' + cleanBotId + '] ' + cnt + ' pesan grup dihapus untuk semua orang.');
  }
  return { customerPhone, revokedCount: cnt };
}

async function handleDashboardAdminReply({
  botId,
  remoteJid,
  messageText = '',
  sentMsg = null,
  mediaUrl = '',
  skipLog = false
}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const cleanJid = String(remoteJid || '').trim();
  const sock = sessions.get(cleanBotId)?.sock;

  let customerPhone = normalizePhoneNumber(cleanJid);
  if (!customerPhone && cleanJid.endsWith('@lid')) {
    const lidDigits = cleanJid.split('@')[0].split(':')[0].replace(/\D/g, '');
    customerPhone = lookupStoredPhoneForLid(cleanBotId, lidDigits) || '';
  }

  const isGroup = cleanJid.endsWith('@g.us');
  const identity = { isGroup, senderNumber: customerPhone };
  const tsSec = Math.floor(Date.now() / 1000);
  const sentId = sentMsg?.key?.id || null;

  if (sentMsg) {
    trackSentBotMessage(sentMsg);
  }
  if (sentId && typeof dbStore.markMessagesProcessed === 'function') {
    dbStore.markMessagesProcessed(cleanBotId, [sentId]);
  }

  recordDirectAdminReply(cleanBotId, cleanJid, identity, tsSec, 0, 'dashboard_' + Date.now());
  await handleDirectAdminIntervention(sock, cleanBotId, cleanJid, identity, false);

  const cleanText = String(messageText || '').trim();
  if (!skipLog && (cleanText || mediaUrl)) {
    const formattedReply = mediaUrl
      ? formatMessageWithImages(cleanText, [mediaUrl])
      : cleanText;
    saveChatLogSafe({
      bot_id: cleanBotId,
      sender_jid: cleanJid,
      sender_number: customerPhone || cleanJid,
      sender_name: lookupContactLabel(cleanBotId, customerPhone || cleanJid) || (customerPhone ? `+${customerPhone}` : cleanJid),
      message: '',
      reply: formattedReply,
      reply_source: 'admin_reply',
      message_id: sentId,
      reply_message_id: sentId,
      incoming_at: new Date(tsSec * 1000).toISOString()
    });
  }
}

function recordDirectAdminReply(cleanBotId,remoteJid,identity,tsSec,seq,batchToken){const store=loadDirectAdminReplyCache(),keys=buildChatLookupKeys(cleanBotId,remoteJid,identity);let ch=false;for(const k of keys){const prev=store[k];if(!prev||tsSec>prev.tsSec||(tsSec===prev.tsSec&&seq>=(prev.seq||0))){store[k]={tsSec,seq,batchToken};ch=true;}}if(ch)saveDirectAdminReplyCache();const deb=pendingCustomerDebounce.get(cleanBotId+':'+remoteJid);if(deb&&tsSec>=Number(deb.latestMsgTsSec||0)){clearTimeout(deb.timer);pendingCustomerDebounce.delete(cleanBotId+':'+remoteJid);}}

function loadDirectAdminReplyCache() { if (ctx.directAdminReplyCache) return ctx.directAdminReplyCache; try { if (fs.existsSync(OFFLINE_ADMIN_REPLY_FILE)) { ctx.directAdminReplyCache = JSON.parse(fs.readFileSync(OFFLINE_ADMIN_REPLY_FILE, 'utf8')) || {}; return ctx.directAdminReplyCache; } } catch (_) {} ctx.directAdminReplyCache = {}; return ctx.directAdminReplyCache; }

function saveDirectAdminReplyCache() { if (!ctx.directAdminReplyCache) return; try { const dir = pathModOffline.dirname(OFFLINE_ADMIN_REPLY_FILE); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); const cutoffSec = Math.floor(Date.now() / 1000) - 7 * 86400; for (const [k, v] of Object.entries(ctx.directAdminReplyCache)) { if (!v || Number(v.tsSec || 0) < cutoffSec) delete ctx.directAdminReplyCache[k]; } fs.writeFileSync(OFFLINE_ADMIN_REPLY_FILE, JSON.stringify(ctx.directAdminReplyCache)); } catch (_) {} }

function isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, seq = -1, batchToken = '') { if (!msgTsSec || msgTsSec <= 0) return false; const store = loadDirectAdminReplyCache(); const keys = buildChatLookupKeys(cleanBotId, remoteJid, identity); for (const k of keys) { const rec = store[k]; if (!rec) continue; if (rec.tsSec > msgTsSec) return true; if (rec.tsSec === msgTsSec && batchToken && rec.batchToken === batchToken && rec.seq > seq) return true; } return false; }

async function triggerFollowupAfterAdminStockConfirm({
  sock,
  cleanBotId,
  cfg,
  customerJid,
  customerPhone = '',
  adminNote = '',
  aiResponder = generateAIReply
}) {
  if (!sock || !customerJid || typeof aiResponder !== 'function') return false;
  if (!isConfigFlagEnabled(cfg.ai_enabled, false)) return false;

  const rules = typeof dbStore.getRules === 'function' ? dbStore.getRules(cleanBotId) : [];
  const referenceRulesText = await buildRulesReferenceContext(
    rules,
    'customer',
    cfg,
    'Kak',
    customerPhone
  );

  const storeUpper = String(cfg.store_name || cfg.account_name || 'TOKO').trim().toUpperCase();
  const syntheticPrompt = `[KONFIRMASI ADMIN]: Admin telah mengonfirmasi bahwa seluruh pesanan pelanggan tersedia ("${adminNote}"). Segera lanjutkan proses pemesanan kepada pelanggan dengan mengonfirmasi metode pembayaran dan/atau mengirimkan FORMAT ORDER ${storeUpper} (Wajib Diisi).`;

  const aiResult = await aiResponder(cleanBotId, cfg, {
    senderJid: customerJid,
    senderName: 'Kak',
    senderNumber: customerPhone,
    userMessage: syntheticPrompt,
    isAdmin: false,
    isFirstGreeting: false,
    referenceRulesText
  });

  if (!aiResult?.ok || !aiResult.reply) return false;

  let replyText = String(aiResult.reply)
    .replace(/\[SKIP_ADMIN_MODE\]/gi, '')
    .replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '')
    .replace(/Mohon tanyakan ketersediaannya terlebih dahulu[^.!?\n]*[.!?]?\s*/gi, '')
    .trim();

  const actionOutcome = await executeAiActionTags(cfg, replyText, false, {
    botId: cleanBotId,
    remoteJid: customerJid,
    senderPhone: customerPhone,
    senderName: 'Kak'
  });
  replyText = actionOutcome.text;

  if (!replyText && !(actionOutcome.qrisItems && actionOutcome.qrisItems.length > 0)) {
    return false;
  }

  let sent = null;
  if (replyText) {
    sent = await sendBotText(cleanBotId, customerJid, replyText, {
      cfg,
      isAdminContext: false
    });
    trackSentBotMessage(sent);
  }

  if (actionOutcome.qrisItems && actionOutcome.qrisItems.length > 0) {
    await qrisSvc.sendQrisImageToChat(
      sock,
      cleanBotId,
      customerJid,
      cfg,
      actionOutcome.qrisItems[0]
    );
  }

  saveChatLogSafe({
    bot_id: cleanBotId,
    sender_jid: customerJid,
    sender_number: customerPhone,
    sender_name: customerPhone ? `+${customerPhone}` : 'Kak',
    message: `[Konfirmasi Admin]: ${adminNote}`,
    reply: replyText,
    reply_source: `ai:${aiResult.provider || 'auto'}:admin_stock_confirmed`,
    handed_over: false,
    reply_message_id: sent?.key?.id || null,
    incoming_at: new Date().toISOString()
  });

  return true;
}

Object.assign(ctx, { isRuleRoleMatched, runSupabaseSyncForAdmin, revokeSentBotMessages, buildAdminShortcutsSection, buildAdminTaskMenuText, handleAdminNumericFlow, loadDynamicAdminSessions, saveDynamicAdminSessions, getDynamicAdminKeys, grantDynamicAdminSession, clearAdminMenuSessionsForSender, revokeDynamicAdminSession, isDynamicAdminActive, getPendingAdminPasswordChallenge, setPendingAdminPasswordChallenge, clearPendingAdminPasswordChallenge, getConfiguredAdminPassword, verifyAdminOverrideAccess, getEffectiveAdminPrefixes, isAdminActivationAttempt, handleAdminWhatsAppCommand, appendOffHoursAdminHandoffNotice, isCustomerAwaitingAdmin, revokeEscalatedGroupForwardsForCustomer, handleDirectAdminIntervention, handleDashboardAdminReply, recordDirectAdminReply, loadDirectAdminReplyCache, saveDirectAdminReplyCache, isAnsweredByDirectAdmin, triggerFollowupAfterAdminStockConfirm });
module.exports = { isRuleRoleMatched, runSupabaseSyncForAdmin, revokeSentBotMessages, buildAdminShortcutsSection, buildAdminTaskMenuText, handleAdminNumericFlow, loadDynamicAdminSessions, saveDynamicAdminSessions, getDynamicAdminKeys, grantDynamicAdminSession, clearAdminMenuSessionsForSender, revokeDynamicAdminSession, isDynamicAdminActive, getPendingAdminPasswordChallenge, setPendingAdminPasswordChallenge, clearPendingAdminPasswordChallenge, getConfiguredAdminPassword, verifyAdminOverrideAccess, getEffectiveAdminPrefixes, isAdminActivationAttempt, handleAdminWhatsAppCommand, appendOffHoursAdminHandoffNotice, isCustomerAwaitingAdmin, revokeEscalatedGroupForwardsForCustomer, handleDirectAdminIntervention, handleDashboardAdminReply, recordDirectAdminReply, loadDirectAdminReplyCache, saveDirectAdminReplyCache, isAnsweredByDirectAdmin, triggerFollowupAfterAdminStockConfirm };
