const ctx = require('./handlerContext');
require('./jidHelpers');
require('./adminCommands');
require('./mediaForwarder');
require('./aiResponder');
const { applyDynamicStoreAndRoleConfig, autoSaveContactSvc, fs, downloadMediaMessage, downloadContentFromMessage, dbStore, sessions, botSentMessageIds, getCanonicalSenderKey, matchAndStripPrefix, normalizePhoneNumber, parsePhoneList, registerLidPhonePair, lookupStoredPhoneForLid, unwrapMessageContent, generateAIReply, getCatalogProducts, sendBotText, startTypingIndicator, sentBotMessagesHistory, deletedBotMessageIds, defaultProcessMediaMessage, qrisSvc, handleAdminNotaReply, cashierSvc, historySyncSvc, saveImageBufferToLocal, formatMessageWithImages, syncUnsavedContactToSupabase, extractMessageWithReply, normalizePhone, pendingUnreadMsgKeys, lastDiscussedProducts, recentSentBotKeys, adminMenuSessions, _origMenuSet, _origMenuGet, pendingCustomerDebounce, CUSTOMER_MESSAGE_DEBOUNCE_MS, OFFLINE_MAX_AGE_SEC, OFFLINE_SETTLE_DELAY_MS, ADMIN_STOCK_READY_REGEX } = ctx;
const { enqueueUnreadMessageKey, extractIncomingImageAttachment, matchAutoReplyRule, matchRuleFollowup, updatePhoneListConfig, applyPhoneListToAccounts, getDynamicAdminKeys, grantDynamicAdminSession, isDynamicAdminActive, getPendingAdminPasswordChallenge, setPendingAdminPasswordChallenge, clearPendingAdminPasswordChallenge, getConfiguredAdminPassword, verifyAdminOverrideAccess, getEffectiveAdminPrefixes, isAdminActivationAttempt, handleAdminWhatsAppCommand, runConversationReplyPipeline, extractMessageTextAndMedia, loadEscalatedGroupForwards, isCustomerAwaitingAdmin, revokeEscalatedGroupForwardsForCustomer, forwardToConfiguredGroups, handleDirectAdminIntervention, handleDashboardAdminReply, recordDirectAdminReply, isAnsweredByDirectAdmin, triggerFollowupAfterAdminStockConfirm } = ctx;
function extractActionTagPayloads(text, tagName) {
  let source = String(text || '');
  const payloads = [];
  const prefixRegex = new RegExp(`\\[\\s*${tagName}\\s*:`, 'i');

  while (true) {
    const match = prefixRegex.exec(source);
    if (!match) break;

    const tagStart = match.index;
    let cursor = tagStart + match[0].length;
    while (cursor < source.length && /\s/.test(source[cursor])) {
      cursor += 1;
    }

    if (source[cursor] !== '{') {
      break;
    }

    const jsonStart = cursor;
    let depth = 0;
    let inString = false;
    let escapeNext = false;
    let jsonEnd = -1;

    for (let i = jsonStart; i < source.length; i += 1) {
      const ch = source[i];
      if (inString) {
        if (escapeNext) {
          escapeNext = false;
        } else if (ch === '\\') {
          escapeNext = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          jsonEnd = i;
          break;
        }
      }
    }

    if (jsonEnd === -1) {
      break;
    }

    let closeBracketIdx = jsonEnd + 1;
    while (closeBracketIdx < source.length && /\s/.test(source[closeBracketIdx])) {
      closeBracketIdx += 1;
    }

    if (source[closeBracketIdx] !== ']') {
      break;
    }

    payloads.push(source.slice(jsonStart, jsonEnd + 1));
    source = (source.slice(0, tagStart) + source.slice(closeBracketIdx + 1)).trim();
  }

  return { cleanText: source, payloads };
}

async function flushUnreadMessageKeys(sock, botId, remoteJid, extraMsgs = []) {
  if (!sock || !remoteJid || typeof sock.readMessages !== 'function') return;
  const keysToRead = new Map();
  const candidateStoreKeys = new Set([`${botId}:${remoteJid}`]);
  if (typeof getEscalationCustomerKeys === 'function') {
    for (const k of getEscalationCustomerKeys(botId, remoteJid)) {
      if (!k.includes(':phone:')) candidateStoreKeys.add(k);
    }
  }

  for (const storeKey of candidateStoreKeys) {
    const bucket = pendingUnreadMsgKeys.get(storeKey);
    if (bucket && bucket.size > 0) {
      for (const [id, k] of bucket.entries()) {
        keysToRead.set(id, k);
      }
      bucket.clear();
    }
  }

  for (const m of Array.isArray(extraMsgs) ? extraMsgs : [extraMsgs]) {
    if (m?.key && !m.key.fromMe && m.key.id) {
      keysToRead.set(String(m.key.id), m.key);
    }
  }

  if (keysToRead.size === 0) return;
  try {
    await sock.readMessages(Array.from(keysToRead.values()));
  } catch (err) {
    console.warn(`[READ_RECEIPT][${botId}] Gagal mengirim centang biru massal:`, err.message);
  }
}

async function markIncomingAsRead(sock, botId, msg) {
  if (!sock || !msg?.key || msg.key.fromMe) return;
  const remoteJid = String(msg.key.remoteJid || '').trim();
  await flushUnreadMessageKeys(sock, botId, remoteJid, [msg]);
}

// ============================================================================
// HELPER RESOLUSI IDENTITAS PENGIRIM & MEDIA LAMPIRAN
// ============================================================================
function resolveSenderIdentity(botId, msg) {
  const key = msg?.key || {};
  const remoteJid = String(key.remoteJid || '').trim();
  const isGroup = remoteJid.endsWith('@g.us');
  const rawParticipant = isGroup ? String(key.participant || '').trim() : remoteJid;
  const altJid = String(
    key.remoteJidAlt ||
    key.participantAlt ||
    key.senderPn ||
    key.participantPn ||
    key.peerRecipientPn ||
    msg?.senderPn ||
    msg?.participantPn ||
    ''
  ).trim();

  const rawPush = !key.fromMe ? String(msg?.pushName || msg?.verifiedBizName || '').trim() : '';
  const pushName = /^(admin|pelanggan|kak|user|customer|whatsapp)$/i.test(rawPush) ? '' : rawPush;

  let phone = '';
  if (altJid.endsWith('@s.whatsapp.net')) {
    phone = normalizePhoneNumber(altJid);
  }
  if (!phone && rawParticipant.endsWith('@s.whatsapp.net')) {
    phone = normalizePhoneNumber(rawParticipant);
  }
  if (!phone && rawParticipant.endsWith('@lid')) {
    const lidDigits = rawParticipant.split('@')[0].split(':')[0].replace(/\D/g, '');
    const candidateSocks = [sessions.get(botId)?.sock, ...Array.from(sessions.values()).map((s) => s?.sock)].filter(Boolean);
    for (const s of candidateSocks) {
      try {
        const lidRepo = s?.signalRepository?.lidMapping;
        if (lidRepo && typeof lidRepo.getPNForLID === 'function') {
          const mappedPn = lidRepo.getPNForLID(rawParticipant) || lidRepo.getPNForLID(`${lidDigits}@lid`);
          if (mappedPn) {
            phone = normalizePhoneNumber(mappedPn);
            if (phone) break;
          }
        }
      } catch (_) {}
    }

    if (!phone) phone = lookupStoredPhoneForLid(botId, lidDigits);
    if (!phone && typeof dbStore.listAccounts === 'function') {
      for (const a of dbStore.listAccounts()) {
        phone = lookupStoredPhoneForLid(a.id, lidDigits);
        if (phone) break;
      }
    }

    if (!phone) {
      try {
        const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
        if (_db) {
          const rContact = _db.prepare('SELECT phone, number FROM wa_contacts WHERE jid LIKE ? LIMIT 1').get(lidDigits + '%');
          phone = normalizePhoneNumber(rContact?.phone || rContact?.number || '');

          if (!phone) {
            const rLogLid = _db
              .prepare("SELECT sender_number FROM wa_logs WHERE sender_jid LIKE ? AND sender_number != '' ORDER BY id DESC LIMIT 1")
              .get(lidDigits + '%');
            phone = normalizePhoneNumber(rLogLid?.sender_number || '');
          }

          if (!phone && pushName && pushName.length >= 3 && !pushName.startsWith('+')) {
            const recentSameName = _db
              .prepare(
                "SELECT DISTINCT sender_number FROM wa_logs WHERE bot_id = ? AND sender_name = ? AND sender_number != '' AND created_at >= datetime('now', '-30 minutes') LIMIT 2"
              )
              .all(botId, pushName);
            const validRecentPhones = recentSameName
              .map((row) => normalizePhoneNumber(row?.sender_number || ''))
              .filter(Boolean);
            if (validRecentPhones.length === 1) {
              phone = validRecentPhones[0];
            }
          }

          if (!phone && pushName && pushName.length >= 3 && !pushName.startsWith('+')) {
            const contactSameName = _db
              .prepare("SELECT DISTINCT phone, number FROM wa_contacts WHERE bot_id = ? AND name = ? LIMIT 2")
              .all(botId, pushName);
            const validContactPhones = contactSameName
              .map((row) => normalizePhoneNumber(row?.phone || row?.number || ''))
              .filter(Boolean);
            if (validContactPhones.length === 1) {
              phone = validContactPhones[0];
            }
          }
        }
      } catch (_) {}
    }

    if (phone) {
      registerLidPhonePair(botId, rawParticipant, phone);
      if (typeof dbStore.listAccounts === 'function') {
        for (const a of dbStore.listAccounts()) {
          registerLidPhonePair(a.id, rawParticipant, phone);
        }
      }
    }
  }

  if (phone && rawParticipant.endsWith('@lid')) {
    registerLidPhonePair(botId, rawParticipant, phone);
  } else if (phone && altJid.endsWith('@lid')) {
    registerLidPhonePair(botId, altJid, phone);
  }

  const displayName = pushName || (phone ? `+${phone}` : 'Kak');

  return {
    remoteJid,
    isGroup,
    participantJid: rawParticipant,
    senderNumber: phone,
    senderName: displayName,
    canonicalId: getCanonicalSenderKey(phone, isGroup ? rawParticipant : remoteJid)
  };
}

async function extractIncomingPdfAttachment(botId, msg) {
  const content = unwrapMessageContent(msg?.message);
  const doc = content?.documentMessage;
  if (!doc) return null;

  const mime = String(doc.mimetype || '').toLowerCase();
  const fileName = String(doc.fileName || 'dokumen.pdf').trim();
  if (!mime.includes('pdf') && !fileName.toLowerCase().endsWith('.pdf')) {
    return null;
  }

  const sock = sessions.get(botId)?.sock;
  if (!sock) return null;

  try {
    let buffer = null;
    try {
      buffer = (Buffer.isBuffer(msg?._wwebjsMedia?.buffer) ? msg._wwebjsMedia.buffer : await downloadMediaMessage(msg,
        'buffer',
        {},
        { reuploadRequest: sock.updateMediaMessage }
      ));
    } catch (_) {
      const stream = await downloadContentFromMessage(doc, 'document');
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      buffer = Buffer.concat(chunks);
    }

    if (!buffer || !buffer.length) return null;

    return {
      buffer,
      mimeType: doc.mimetype || 'application/pdf',
      fileName
    };
  } catch (_) {
    return null;
  }
}

function rememberDiscussedProducts(conversationKey, names = []) {
  const cleanNames = [...new Set(names.map((n) => String(n || '').trim()).filter(Boolean))];
  if (!conversationKey || cleanNames.length === 0) return;
  lastDiscussedProducts.set(conversationKey, {
    names: cleanNames.slice(0, 5),
    updatedAt: Date.now()
  });
}

function getRecentDiscussedProducts(conversationKey, maxAgeMs = 30 * 60 * 1000) {
  const entry = lastDiscussedProducts.get(conversationKey);
  if (!entry) return [];
  if (Date.now() - entry.updatedAt > maxAgeMs) {
    lastDiscussedProducts.delete(conversationKey);
    return [];
  }
  return entry.names;
}

async function detectProductMentionsInText(cfg, text = '') {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return [];
  const cleanCompact = clean.replace(/[^a-z0-9]/g, '');
  const products = await getCatalogProducts(cfg);
  const found = [];

  for (const p of products) {
    const pName = String(p.name || '').trim();
    const pLower = pName.toLowerCase();
    const pCompact = pLower.replace(/[^a-z0-9]/g, '');
    if (!pLower) continue;

    const escaped = pLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');

    const codeTokens = pLower
      .split(/\s+/)
      .filter((tok) => /^[a-z]{1,5}\d{1,5}$/i.test(tok) && tok.length >= 3);
    const codeMatched = codeTokens.some((code) => cleanCompact.includes(code));

    if (
      wordRegex.test(clean) ||
      (pCompact.length >= 3 && cleanCompact.includes(pCompact)) ||
      codeMatched
    ) {
      found.push(pName);
    }
  }
  return found;
}

// ============================================================================
// HANDLER KHUSUS PERINTAH INTERNAL ADMIN VIA WHATSAPP
// ============================================================================
function isConfigFlagEnabled(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  const str = String(val).trim().toLowerCase();
  return str === '1' || str === 'true' || str === 'yes' || str === 'on';
}

function persistBotConfigPatch(botId, patch) {
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'enabled') && typeof dbStore.updateAccount === 'function') { try { dbStore.updateAccount(botId, { enabled: patch.enabled ? 1 : 0 }); } catch (_) {} }
  if (typeof dbStore.updateBotConfig === 'function') {
    return dbStore.updateBotConfig(botId, patch);
  }
  if (typeof dbStore.saveAccountConfig === 'function') {
    const current = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(botId) : {};
    return dbStore.saveAccountConfig(botId, { ...current, ...patch });
  }
  throw new Error('Fungsi updateBotConfig tidak tersedia pada modul database.');
}

function trackSentBotMessage(sentMsg, botId = '', fallbackJid = '') {
  const msgId = sentMsg?.key?.id;
  if (!msgId) return;
  if (botSentMessageIds instanceof Set) {
    botSentMessageIds.add(msgId);
  } else if (botSentMessageIds instanceof Map) {
    botSentMessageIds.set(msgId, Date.now());
  }
  try {
    const rJid = sentMsg?.key?.remoteJid || fallbackJid || '';
    if (rJid || botId) {
      const { recordOutgoingMessageIdInDb } = require('../services/baileysReceiptTracker');
      recordOutgoingMessageIdInDb(botId || '', rJid, msgId);
    }
  } catch (_) {}
}

function isBotSentMessage(msgId) {
  if (!msgId) return false;
  if (botSentMessageIds instanceof Set) return botSentMessageIds.has(msgId);
  if (botSentMessageIds instanceof Map) return botSentMessageIds.has(msgId);
  return false;
}

function parseVcardContacts(raw){const c=unwrapMessageContent(raw)||{};const arr=[];if(c.contactMessage)arr.push(c.contactMessage);if(Array.isArray(c.contactsArrayMessage?.contacts))arr.push(...c.contactsArrayMessage.contacts);const out=[];const seen=new Set();for(const it of arr){const v=String(it?.vcard||'');const fn=v.match(/^FN[^:]*:(.*)$/im);const nm=String(it?.displayName||(fn?fn[1]:'')||'').trim();const ps=[];for(const m of v.matchAll(/waid=(\d{7,16})/gi)){const n=normalizePhoneNumber(m[1]);if(n)ps.push(n);}if(!ps.length)for(const m of v.matchAll(/^TEL[^:]*:(.*)$/gim)){const n=normalizePhoneNumber(m[1]);if(n)ps.push(n);}for(const p of ps)if(!seen.has(p)){seen.add(p);out.push({phone:p,name:nm||'+'+p});}}return out;}

function lookupContactLabel(id,p){const cl=normalizePhoneNumber(p)||String(p||'').trim();if(!cl)return '';try{if(typeof dbStore.listContacts==='function'){const fd=(dbStore.listContacts(id)||[]).find(x=>normalizePhoneNumber(x.phone||x.number||x.jid)===cl);const nm=String(fd?.name||fd?.push_name||'').trim();if(nm&&nm!==cl&&nm!=='+'+cl)return nm+' ('+cl+')';}}catch(_){}return cl;}

function removeNumbersFromListConfig(id,fld,raw){const cfg=typeof dbStore.getBotConfig==='function'?dbStore.getBotConfig(id)||{}:{};const s=new Set(parsePhoneList(cfg[fld]));const rem=[];for(const r of raw){const p=normalizePhoneNumber(r);if(p&&s.delete(p))rem.push(lookupContactLabel(id,p));}const up=Array.from(s);persistBotConfigPatch(id,{[fld]:up.join(fld==='excluded_numbers'?String.fromCharCode(10):', ')});return{removed:rem,remaining:up.length};}

function extractQuotedSummary(rawMsg){const ex=extractMessageTextAndMedia(rawMsg);if(!ex.quotedMsg)return{quotedMsg:null,stanzaId:ex.quotedStanzaId||'',participant:'',text:'',mediaType:'',fileName:'',mimeType:''};const q=unwrapMessageContent(ex.quotedMsg)||{};const vcs=typeof parseVcardContacts==='function'?parseVcardContacts(ex.quotedMsg):[];let qt=String(q.conversation||q.extendedTextMessage?.text||q.imageMessage?.caption||q.videoMessage?.caption||q.documentMessage?.caption||'').trim();if(!qt&&vcs.length)qt='Kontak: '+vcs.map(v=>v.name+' ('+v.phone+')').join(', ');let mt='';if(q.imageMessage)mt='image';else if(q.documentMessage)mt='document';else if(q.videoMessage)mt='video';else if(q.audioMessage)mt='audio';const fn=String(q.documentMessage?.fileName||'').trim();const mm=String(q.imageMessage?.mimetype||q.documentMessage?.mimetype||q.videoMessage?.mimetype||'').trim();return{quotedMsg:ex.quotedMsg,stanzaId:ex.quotedStanzaId||'',participant:ex.quotedParticipant||'',text:qt,mediaType:mt,fileName:fn,mimeType:mm};}

function recordSentBotKey(botId, sentMsg) {
  try {
    const key = sentMsg && sentMsg.key;
    const rJid = key && key.remoteJid;
    const id = key && key.id;
    if (!botId || !rJid || !id) return;
    const mapKey = botId + ":" + rJid;
    const list = recentSentBotKeys.get(mapKey) || [];
    if (!list.some((x) => x.id === id)) {
      list.push({ id, key, timestamp: Date.now() });
      if (list.length > 30) list.splice(0, list.length - 30);
      recentSentBotKeys.set(mapKey, list);
    }
  } catch (_) {}
}

function indexToLetters(i) {
  if (i < 26) return String.fromCharCode(65 + i);
  return String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
}

function lettersToIndex(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s.length === 1 && s >= 'A' && s <= 'Z') return s.charCodeAt(0) - 65;
  if (s.length === 2 && s >= 'AA' && s <= 'ZZ') return (s.charCodeAt(0) - 64) * 26 + (s.charCodeAt(1) - 65);
  return -1;
}

function getMenuBotAccounts(cleanBotId, cfg = {}) {
  const rawList = typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() || [] : [];
  const mapped = rawList
    .filter((a) => a && a.id)
    .map((a) => ({
      id: String(a.id).trim(),
      label: String(a.name || a.account_name || a.id).trim()
    }));
  if (!mapped.some((a) => a.id === cleanBotId)) {
    mapped.unshift({
      id: cleanBotId,
      label: String(cfg?.account_name || cfg?.store_name || cleanBotId).trim()
    });
  }
  return mapped;
}

function buildMenu9ScopeSelectionText(accounts = []) {
  const NL = String.fromCharCode(10);
  return [
    '*5. Kelola Nomor Admin & Dikecualikan*',
    'Pilih akun bot target (balas *huruf*):',
    '',
    'A. *Semua Akun Bot* (' + accounts.length + ' akun)',
    ...accounts.map((acc, i) => indexToLetters(i + 1) + '. *' + acc.label + '* (' + acc.id + ')'),
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

function buildMenu9ActionSelectionText(scopeLabel) {
  const NL = String.fromCharCode(10);
  return [
    '*5. Kelola Nomor Admin & Dikecualikan*',
    'Target: *' + scopeLabel + '*',
    'Balas *huruf* pilihan:',
    '',
    'A. Lihat Daftar Nomor Admin',
    'B. Lihat Daftar Nomor Dikecualikan',
    'C. Tambah Nomor Admin',
    'D. Tambah Nomor Dikecualikan',
    'E. Hapus Nomor dari Daftar Admin',
    'F. Hapus Nomor dari Daftar Dikecualikan',
    'G. Ganti Target Akun',
    'H. Atur / Hapus Password Mode Admin',
    '   _ℹ️ Mengunci login /admin dari nomor luar dengan sandi (ketik - untuk menghapus)._',
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

function buildMenu8StoreText() {
  const NL = String.fromCharCode(10);
  return [
    '*8. Pengaturan Data Toko & Jam Operasional*',
    'Balas *huruf* pilihan:',
    '',
    'A. Lihat Profil & Data Toko Saat Ini',
    'B. Ubah Nama Toko',
    'C. Ubah Nama Admin / Pemilik',
    'D. Ubah Nomor WhatsApp Resmi Toko',
    'E. Ubah Website / Katalog Online',
    'F. Ubah Alamat & Link Google Maps',
    'G. Ubah Rekening Pembayaran Utama',
    'H. Ubah Rekening Tambahan / E-Wallet',
    'I. Atur Jam Buka/Tutup & Pesan Luar Jam Kerja',
    'J. Atur Nama Peran Bot & Footer Balasan',
    'K. Atur / Lihat Gambar QRIS Pembayaran',
    '0. Kembali ke Menu Utama'
  ].join(NL);
}

function getAllSenderSessionKeys(botId, senderPhone = '', remoteJid = '', participantJid = '') {
  const keys = new Set(getDynamicAdminKeys(botId, senderPhone, remoteJid, participantJid));
  const cleanPhone = normalizePhoneNumber(senderPhone || remoteJid);
  if (cleanPhone) {
    keys.add(`${botId}:phone:${cleanPhone}`);
    keys.add(`${botId}:jid:${cleanPhone}@s.whatsapp.net`);
  }
  const lidRaw = [remoteJid, participantJid].find((j) => String(j || '').endsWith('@lid'));
  if (lidRaw) {
    const lidDigits = String(lidRaw).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (lidDigits) {
      keys.add(`${botId}:jid:${lidDigits}@lid`);
      const mappedPhone = lookupStoredPhoneForLid(botId, lidDigits);
      if (mappedPhone) {
        keys.add(`${botId}:phone:${mappedPhone}`);
        keys.add(`${botId}:jid:${mappedPhone}@s.whatsapp.net`);
      }
    }
  }
  return Array.from(keys);
}

function parseGroupTargets(raw){if(!raw)return[];if(Array.isArray(raw))return raw.map(it=>{if(typeof it==='object'&&it!==null){if(it.enabled===false)return null;const jid=String(it.group_jid||it.jid||'').trim();if(!jid)return null;const tr=Array.isArray(it.triggers)?it.triggers.map(t=>String(t||'').trim().toLowerCase()).filter(Boolean):['semua'];return{group_jid:jid,triggers:tr.length?tr:['semua']};}const s=String(it||'').trim();return s?{group_jid:s,triggers:['semua']}:null;}).filter(Boolean);const str=String(raw).trim();if(!str)return[];if(str.startsWith('[')&&str.endsWith(']')){try{const p=JSON.parse(str);if(Array.isArray(p))return parseGroupTargets(p);}catch(_){}}return str.split(/[\n,;]+/).map(s=>s.trim()).filter(Boolean).map(jid=>({group_jid:jid,triggers:['semua']}));}

function saveChatLogSafe(payload) {
  const tsIso = new Date().toISOString();
  const botId = payload.bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama';
  const senderJid = String(payload.sender_jid || payload.sender || '').trim();
  const senderNumber =
    normalizePhone(payload.sender_number || senderJid.split('@')[0]) ||
    String(payload.sender || '').trim();

  try {
    if (typeof dbStore.insertLog === 'function') {
      dbStore.insertLog(botId, {
        sender_jid: senderJid,
        sender_number: senderNumber,
        sender_name: String(payload.sender_name || (senderNumber ? `+${senderNumber}` : '')),
        incoming: String(payload.message || ''),
        reply: String(payload.reply || ''),
        log_type: String(payload.reply_source || 'bot_reply'),
        handed_over: payload.handed_over ? 1 : 0,
        message_id: payload.message_id || null,
        reply_message_id: payload.reply_message_id || null,
        incoming_at: payload.incoming_at || tsIso,
        created_at: payload.created_at || tsIso
      });
    }
  } catch (err) {
    console.error(`[LOG][${botId}] Gagal menyimpan chat log:`, err.message);
  }
}

function matchesGroupTargetTrigger(triggers, ctx = {}) {
  const list = Array.isArray(triggers)
    ? triggers.map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
    : ['semua'];
  if (!list.length || list.includes('semua') || list.includes('all')) return true;
  const hay = ((ctx.reason || '') + ' ' + (ctx.messageText || '')).toLowerCase();
  const notaCat = String(ctx.notaCategory || ctx.category || '').trim().toUpperCase();
  const isNotaOp =
    notaCat === 'OPERASIONAL' ||
    /\b(?:nota\s*operasional|pengeluaran\s*operasional|biaya\s*operasional|kategori\s*:\s*\*?operasional)\b/i.test(hay);
  const isNotaBuy =
    notaCat === 'PEMBELIAN' ||
    /\b(?:nota\s*pembelian|pembelian\s*barang|kulakan|kategori\s*:\s*\*?pembelian)\b/i.test(hay);
  const isAnyNota = Boolean(ctx.isNota || isNotaOp || isNotaBuy || /\b(?:nota|faktur|kwitansi|kuitansi)\b/i.test(hay));

  for (const tr of list) {
    if (tr === 'bukti_transfer' && (ctx.isTransferAlert || ctx.isTransfer || /(?:bukti|transfer|\btf\b|pembayaran|bayar)/i.test(hay))) return true;
    if (tr === 'nota_pembelian_operasional' && isAnyNota) return true;
    if (tr === 'nota_pembelian' && isNotaBuy) return true;
    if (tr === 'nota_operasional' && isNotaOp) return true;
    if (tr === 'eskalasi_admin' && (ctx.isEscalation || /(?:alihkan|eskalasi|admin|takeover|bantuan|susulan)/i.test(hay))) return true;
    if (tr === 'pesanan' && /(?:pesan|order|undangan|cetak|cetakan|beli)/i.test(hay)) return true;
    if (tr === 'komplain' && /(?:komplain|keluh|kendala|rusak|salah|revisi|kecewa|batal)/i.test(hay)) return true;
    if (hay.includes(tr)) return true;
  }
  return false;
}

function getEscalationCustomerKeys(botId, remoteJid, senderPhone = '') {
  const keys = new Set();
  const cleanJid = String(remoteJid || '').trim();
  let cleanPhone = normalizePhoneNumber(senderPhone || (!cleanJid.endsWith('@lid') ? cleanJid.split('@')[0] : ''));
  if (!cleanPhone && cleanJid.endsWith('@lid')) {
    const lid = cleanJid.split('@')[0].split(':')[0].replace(/\D/g, '');
    cleanPhone = lookupStoredPhoneForLid(botId, lid) || '';
  }

  try {
    const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (_db) {
      if (cleanJid && !cleanPhone) {
        const r = _db.prepare('SELECT sender_number FROM wa_logs WHERE bot_id=? AND sender_jid=? AND sender_number!="" ORDER BY id DESC LIMIT 1').get(botId, cleanJid);
        if (r?.sender_number) cleanPhone = normalizePhoneNumber(r.sender_number);
      }
      if (cleanPhone) {
        const rows = _db.prepare('SELECT DISTINCT sender_jid FROM wa_logs WHERE bot_id=? AND sender_number=? AND sender_jid!="" LIMIT 8').all(botId, cleanPhone);
        for (const rw of rows) if (rw?.sender_jid) keys.add(botId + ':' + rw.sender_jid);
        const cRows = _db.prepare('SELECT DISTINCT jid FROM wa_contacts WHERE bot_id=? AND (phone=? OR number=?) AND jid!="" LIMIT 5').all(botId, cleanPhone, cleanPhone);
        for (const cw of cRows) if (cw?.jid) keys.add(botId + ':' + cw.jid);
      }
    }
  } catch (_) {}

  if (cleanPhone) {
    const store = loadEscalatedGroupForwards();
    const prefix = botId + ':';
    for (const k of Object.keys(store)) {
      if (!k.startsWith(prefix) || !k.endsWith('@lid')) continue;
      const lidDigits = k.slice(prefix.length).split('@')[0].split(':')[0].replace(/\D/g, '');
      if (lidDigits && lookupStoredPhoneForLid(botId, lidDigits) === cleanPhone) {
        keys.add(k);
      }
    }
  }

  if (cleanJid) keys.add(botId + ':' + cleanJid);
  if (cleanPhone) {
    keys.add(botId + ':phone:' + cleanPhone);
    keys.add(botId + ':' + cleanPhone + '@s.whatsapp.net');
  }
  return Array.from(keys);
}

async function markRecentCustomerMessagesRead(sock, cleanBotId, remoteJid, customerPhone = '') {
  const activeSock = sock || sessions.get(cleanBotId)?.sock;
  if (!activeSock || typeof activeSock.readMessages !== 'function') return;

  await flushUnreadMessageKeys(activeSock, cleanBotId, remoteJid);

  try {
    const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (_db) {
      const rows = _db
        .prepare(
          `SELECT sender_jid, message_id FROM wa_logs
           WHERE bot_id = ? AND (sender_jid = ? OR sender_number = ?)
             AND message_id IS NOT NULL AND message_id != ''
           ORDER BY id DESC LIMIT 10`
        )
        .all(cleanBotId, remoteJid, customerPhone);

      const keys = rows.map((r) => ({
        remoteJid: r.sender_jid || remoteJid,
        id: r.message_id,
        fromMe: false
      }));

      if (keys.length > 0) {
        await activeSock.readMessages(keys);
      }
    }
  } catch (err) {
    console.warn(`[READ_RECEIPT][${cleanBotId}] Fallback readMessages gagal:`, err.message);
  }
}

function toUnixSecSafe(ts) { if (!ts) return 0; if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts); if (typeof ts === 'object') { if (typeof ts.toNumber === 'function') return toUnixSecSafe(ts.toNumber()); if (typeof ts.low === 'number') return toUnixSecSafe(ts.low); } const n = Number(ts); return Number.isFinite(n) && n > 0 ? (n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)) : 0; }

function wasMessageSentByBot(cleanBotId, msgId) { if (!msgId) return false; if (isBotSentMessage(msgId)) return true; if (deletedBotMessageIds && deletedBotMessageIds.has(msgId)) return true; const hist = (sentBotMessagesHistory && sentBotMessagesHistory.get(cleanBotId)) || []; if (hist.some((h) => h && h.id === msgId)) return true; try { const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null); if (_db) { const row = _db.prepare('SELECT 1 FROM wa_logs WHERE bot_id = ? AND reply_message_id = ? LIMIT 1').get(cleanBotId, msgId); if (row) return true; } } catch (_) {} return false; }

function buildChatLookupKeys(cleanBotId, remoteJid, identity) { const keys = new Set(); if (remoteJid) keys.add(cleanBotId + ':' + remoteJid); if (!identity?.isGroup) { if (identity?.canonicalId) keys.add(cleanBotId + ':' + identity.canonicalId); if (identity?.senderNumber) keys.add(cleanBotId + ':phone:' + identity.senderNumber); } return Array.from(keys); }

function findEscalatedCustomerByGroupQuote(botId, groupJid, quotedStanzaId) {
  if (!groupJid || !quotedStanzaId) return null;
  const store = loadEscalatedGroupForwards();
  const prefix = `${botId}:`;
  for (const [k, entries] of Object.entries(store)) {
    if (!k.startsWith(prefix) || !Array.isArray(entries)) continue;
    const hit = entries.find(
      (it) => it && it.groupJid === groupJid && it.key?.id === quotedStanzaId
    );
    if (hit) {
      const rawKey = k.slice(prefix.length);
      if (rawKey.startsWith('phone:')) {
        const ph = normalizePhoneNumber(rawKey.slice(6));
        if (ph) return { customerJid: `${ph}@s.whatsapp.net`, customerPhone: ph };
      } else if (rawKey.includes('@')) {
        return {
          customerJid: rawKey,
          customerPhone: normalizePhoneNumber(rawKey) || ''
        };
      }
    }
  }
  return null;
}

async function handleIncomingMessagesUpsert(depsOrBotId, upsertPayload) {
  const isDepsObj =
    depsOrBotId &&
    typeof depsOrBotId === 'object' &&
    !Array.isArray(depsOrBotId) &&
    (depsOrBotId.sock || depsOrBotId.botId);

  const deps = isDepsObj ? depsOrBotId : {};
  const cleanBotId = String(
    (isDepsObj ? deps.botId : depsOrBotId) || dbStore.DEFAULT_BOT_ID || 'bot_utama'
  ).trim();
  const sock = deps.sock || sessions.get(cleanBotId)?.sock;
  const processMediaMessage =
    typeof deps.processMediaMessage === 'function'
      ? deps.processMediaMessage
      : defaultProcessMediaMessage;
  const syncSupabaseFn = deps.syncSupabaseFn || null;
  const aiResponder =
    typeof deps.generateAIReply === 'function' ? deps.generateAIReply : generateAIReply;

  if (!sock) return;

  const messages = Array.isArray(upsertPayload?.messages)
    ? upsertPayload.messages
    : Array.isArray(upsertPayload)
      ? upsertPayload
      : [];

  if (messages.length === 0) return;
  const isHistoryAppend = upsertPayload?.type === 'append';

  const account =
    typeof dbStore.getAccountById === 'function'
      ? dbStore.getAccountById(cleanBotId)
      : { id: cleanBotId, enabled: true };

  if (!account) return;

  const rawCfg =
    typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(cleanBotId) || {} : {};
  let cfg =
    typeof dbStore.getEffectiveStoreConfig === 'function'
      ? dbStore.getEffectiveStoreConfig(rawCfg)
      : rawCfg;

  const isBotActive =
    isConfigFlagEnabled(account.enabled, true) && isConfigFlagEnabled(cfg.enabled, true);

  const adminNumbers = parsePhoneList(cfg.admin_numbers);
  const excludedNumbers = parsePhoneList(cfg.excluded_numbers);
  const whitelistNumbers = parsePhoneList(cfg.whitelist_numbers);
  const ownBotPhone = normalizePhoneNumber(String(sock?.user?.id || '').split(':')[0]);
  const ownBotLid = String(sock?.user?.lid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  if (ownBotLid && ownBotPhone && typeof registerLidPhonePair === 'function') {
    registerLidPhonePair(cleanBotId, ownBotLid, ownBotPhone);
  }

  // Pre-scan pesan keluar (fromMe) yang dikirim Admin langsung (bukan oleh bot):
  // -> Hapus untuk semua orang pesan terusan di grup & aktifkan kembali auto-reply
  const batchToken = Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  for (let preIdx = 0; preIdx < messages.length; preIdx++) {
    const preMsg = messages[preIdx];
    if (!preMsg?.message || !preMsg.key?.fromMe) continue;
    const preJid = String(preMsg.key?.remoteJid || '').trim();
    if (!preJid || preJid === 'status@broadcast' || preJid.endsWith('@newsletter')) continue;
    const preId = String(preMsg.key?.id || '').trim();
    const preEx = extractMessageTextAndMedia(preMsg.message);
    const preVcards = parseVcardContacts(preMsg.message);
    if (!preEx.text && !preEx.mediaType && !preVcards.length) continue;
    const selfCmd = matchAndStripPrefix(
      preEx.text,
      getEffectiveAdminPrefixes(cfg)
    );
    const isSelfChat = ownBotPhone && normalizePhoneNumber(preJid) === ownBotPhone;
    if ((selfCmd && selfCmd.matched) || (isSelfChat && preVcards.length)) continue;
    if (wasMessageSentByBot(cleanBotId, preId)) continue;

    const preIdentity = resolveSenderIdentity(cleanBotId, preMsg);
    const preTsSec = toUnixSecSafe(preMsg?.messageTimestamp) || Math.floor(Date.now() / 1000);
    recordDirectAdminReply(cleanBotId, preJid, preIdentity, preTsSec, preIdx, batchToken);

    if (!preIdentity.isGroup && !preMsg.message?.protocolMessage) {
      const wasAwaiting = isCustomerAwaitingAdmin(cleanBotId, preJid, preIdentity.senderNumber);
      await handleDirectAdminIntervention(sock, cleanBotId, preJid, preIdentity);

      if (preEx.text) {
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: preJid,
          sender_number: preIdentity.senderNumber || normalizePhoneNumber(preJid),
          sender_name: preIdentity.senderName,
          message: '',
          reply: `[Info Admin]: ${preEx.text}`,
          reply_source: 'admin_manual_reply',
          message_id: preId || null,
          reply_message_id: preId || null,
          incoming_at: new Date(preTsSec * 1000).toISOString()
        });

        if (wasAwaiting && ADMIN_STOCK_READY_REGEX.test(preEx.text)) {
          await triggerFollowupAfterAdminStockConfirm({
            sock,
            cleanBotId,
            cfg,
            customerJid: preJid,
            customerPhone: preIdentity.senderNumber || normalizePhoneNumber(preJid),
            adminNote: preEx.text,
            aiResponder
          }).catch((err) =>
            console.warn(`[STOCK_CONFIRM_FOLLOWUP][${cleanBotId}]`, err.message)
          );
        }
      }
    }

    if (preId && typeof dbStore.markMessagesProcessed === 'function') {
      dbStore.markMessagesProcessed(cleanBotId, [preId]);
    }
  }

  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    const rawMsgTsSec = toUnixSecSafe(msg?.messageTimestamp);
    const incomingAt =
      rawMsgTsSec > 0 ? new Date(rawMsgTsSec * 1000).toISOString() : new Date().toISOString();
    try {
      if (!msg?.message) {
        if (msg?.messageStubType) {
          console.warn('[MSG_STUB][' + cleanBotId + '] Pesan masuk belum terdekripsi (stubType=' + msg.messageStubType + ') dari ' + (msg.key?.remoteJid || '-'));
          if (typeof sock.sendRetryRequest === 'function' && msg?.key?.id && !msg.key.fromMe) {
            sock.sendRetryRequest(msg).catch(() => {});
          }
        }
        continue;
      }

      const msgId = String(msg.key?.id || '').trim();
      if (isBotSentMessage(msgId)) continue;
      if (msgId && typeof dbStore.hasProcessedMessage === 'function') {
        if (dbStore.hasProcessedMessage(cleanBotId, msgId)) continue;
      }

      const remoteJid = String(msg.key?.remoteJid || '').trim();
      if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
        continue;
      }

      const isFromMe = Boolean(msg.key?.fromMe);
      const { content, text, quotedMsg, mediaType } = extractMessageTextAndMedia(msg.message);
      const attachedContacts = parseVcardContacts(msg.message);
      if (!text && !mediaType && !attachedContacts.length) continue;

      let isSelfAdminCommand = false;
      try {
        const autoFwdSvc = require('../services/autoForwardGroupService');
        const autoFwdRes = await autoFwdSvc.handleIncomingMessage({
          botId: typeof cleanBotId !== 'undefined' ? cleanBotId : 'default',
          sock,
          msg,
          cfg: typeof cfg !== 'undefined' ? cfg : {},
          isHistoryAppend: Boolean(typeof isHistoryAppend !== 'undefined' ? isHistoryAppend : false)
        });
        if (autoFwdRes && autoFwdRes.handled) {
          continue;
        }
      } catch (autoFwdErr) {
        console.warn('[autoForwardGroupService] warning:', autoFwdErr?.message || autoFwdErr);
      }
      try {
        const groupTfSvc = require('../services/groupTransferService');
        const groupTfRes = await groupTfSvc.handleIncomingMessage({
          botId: typeof cleanBotId !== 'undefined' ? cleanBotId : 'default',
          sock,
          msg,
          cfg: typeof cfg !== 'undefined' ? cfg : {},
          isHistoryAppend: Boolean(typeof isHistoryAppend !== 'undefined' ? isHistoryAppend : false)
        });
        if (groupTfRes && groupTfRes.handled) {
          continue;
        }
      } catch (gtfMsgErr) {
        console.warn('[groupTransferService] messageHandler warning:', gtfMsgErr?.message || gtfMsgErr);
      }
      const _earlyAge = rawMsgTsSec > 0 ? Math.max(0, Math.floor(Date.now() / 1000) - rawMsgTsSec) : 0;
      if (isHistoryAppend && _earlyAge > 900) {
        await historySyncSvc.syncSingleHistoricalMessage(cleanBotId, sock, msg);
        continue;
      }

      if (isFromMe) {
        if (mediaType === 'image' && remoteJid.endsWith('@s.whatsapp.net')) {
          const _si = await extractIncomingImageAttachment(cleanBotId, msg);
          const _su = _si?.base64
            ? saveImageBufferToLocal(
                Buffer.from(_si.base64, 'base64'),
                _si.mimeType,
                'admin_out'
              )
            : '';
          if (_su) {
            if (msgId && typeof dbStore.markMessagesProcessed === 'function') {
              dbStore.markMessagesProcessed(cleanBotId, [msgId]);
            }
            const _tp = normalizePhoneNumber(remoteJid) || remoteJid;
            saveChatLogSafe({
              bot_id: cleanBotId,
              sender_jid: remoteJid,
              sender_number: _tp,
              sender_name: lookupContactLabel(cleanBotId, _tp) || _tp,
              message: '',
              reply: formatMessageWithImages(text, [_su]),
              reply_source: 'admin_manual_image',
              message_id: msgId,
              incoming_at: incomingAt
            });
            continue;
          }
        }
        if (!isConfigFlagEnabled(cfg.allow_self_command, true)) continue;
        const selfMatch = matchAndStripPrefix(
          text,
          getEffectiveAdminPrefixes(cfg)
        );
        const remoteLidDigits = remoteJid.endsWith('@lid') ? remoteJid.split('@')[0].split(':')[0].replace(/\D/g, '') : '';
        const isSelfNum = Boolean(
          (ownBotPhone && normalizePhoneNumber(remoteJid) === ownBotPhone) ||
          (ownBotLid && remoteLidDigits && remoteLidDigits === ownBotLid)
        );
        if ((!selfMatch || !selfMatch.matched) && !(isSelfNum && attachedContacts.length)) {
          continue;
        }
        isSelfAdminCommand = true;
      }

      const identity = resolveSenderIdentity(cleanBotId, msg);
      const isGroup = identity.isGroup;
      const senderPhone = isSelfAdminCommand
        ? ownBotPhone || identity.senderNumber
        : identity.senderNumber;
      const rawMsgPush = !isFromMe ? String(msg.pushName || '').trim() : '';
      const validWaPush =
        rawMsgPush && !/^(admin|pelanggan|kak)$/i.test(rawMsgPush) ? rawMsgPush : '';
      let senderName = validWaPush || identity.senderName;

      if (!isFromMe && !isGroup && (senderPhone || remoteJid)) {
        try {
          const _db = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
          if (_db) {
            const _cols = _db.prepare('PRAGMA table_info(wa_contacts)').all().map((c) => c.name);
            if (_cols.length) {
              const _wCol = _cols.includes('phone') && senderPhone ? 'phone' : 'jid';
              const _wVal = _wCol === 'phone' ? senderPhone : remoteJid;
              const _ex = _db
                .prepare('SELECT name FROM wa_contacts WHERE bot_id = ? AND ' + _wCol + ' = ?')
                .get(cleanBotId, _wVal);
              if (validWaPush && !validWaPush.startsWith('+')) {
                if (!_ex) {
                  const _m = {
                    bot_id: cleanBotId,
                    jid: remoteJid,
                    phone: senderPhone,
                    number: senderPhone,
                    name: validWaPush,
                    push_name: validWaPush,
                    source: 'wa_pushname',
                    updated_at: new Date().toISOString()
                  };
                  const _uc = _cols.filter((c) => Object.prototype.hasOwnProperty.call(_m, c));
                  _db
                    .prepare(
                      'INSERT OR IGNORE INTO wa_contacts (' +
                        _uc.join(',') +
                        ') VALUES (' +
                        _uc.map(() => '?').join(',') +
                        ')'
                    )
                    .run(..._uc.map((c) => _m[c]));
                } else if (
                  !_ex.name ||
                  String(_ex.name).startsWith('+') ||
                  /^admin$/i.test(String(_ex.name).trim())
                ) {
                  _db
                    .prepare(
                      'UPDATE wa_contacts SET name = ? WHERE bot_id = ? AND ' + _wCol + ' = ?'
                    )
                    .run(validWaPush, cleanBotId, _wVal);
                }
              } else if (
                _ex &&
                _ex.name &&
                !String(_ex.name).startsWith('+') &&
                !/^admin$/i.test(String(_ex.name).trim())
              ) {
                senderName = String(_ex.name).trim();
              }
            }
          }
        } catch (_) {}
      }

      const msgTsSec =
        rawMsgTsSec > 0 ? rawMsgTsSec : isHistoryAppend ? Math.floor(Date.now() / 1000) : 0;
      const msgAgeSec =
        msgTsSec > 0 ? Math.max(0, Math.floor(Date.now() / 1000) - msgTsSec) : 0;
      const isOfflineMessage = isHistoryAppend || msgAgeSec > 20;

      if (msgId && typeof dbStore.markMessagesProcessed === 'function') {
        dbStore.markMessagesProcessed(cleanBotId, [msgId]);
      }
      if (!isFromMe && isOfflineMessage && msgTsSec > 0 && msgAgeSec > OFFLINE_MAX_AGE_SEC) {
        continue;
      }
      if (
        !isFromMe &&
        isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, msgIdx, batchToken)
      ) {
        console.log(
          '[OFFLINE_SKIP][' +
            cleanBotId +
            '] Lewati pesan/bukti tf dari ' +
            (identity.senderNumber || remoteJid) +
            ' (sudah dibalas admin langsung).'
        );
        continue;
      }

      if (!isFromMe && !isGroup) {
        enqueueUnreadMessageKey(cleanBotId, msg);
      }

      const markReadThenType = async (minTypingMs = 700) => {
        await markIncomingAsRead(sock, cleanBotId, msg);
        await new Promise((r) => setTimeout(r, 450));
        return startTypingIndicator(cleanBotId, remoteJid, minTypingMs);
      };

      if (!isFromMe && !isGroup && senderPhone) {
        syncUnsavedContactToSupabase({
          phone: senderPhone,
          name: senderName,
          source: cleanBotId
        }).catch(() => {});
      }

      const participantJid = identity.participantJid || '';
      const isRegisteredAdmin =
        isSelfAdminCommand || Boolean(senderPhone && adminNumbers.includes(senderPhone));
      let hasDynamicAdmin = !isRegisteredAdmin && isDynamicAdminActive(cleanBotId, senderPhone, remoteJid, participantJid);
      let overrideTextAfterAuth = text;

      if (!isRegisteredAdmin && !hasDynamicAdmin && text) {
        const pendingChallenge = getPendingAdminPasswordChallenge(cleanBotId, remoteJid);
        if (pendingChallenge && !isAdminActivationAttempt(cfg, text)) {
          const cleanCandidate = String(text || '').trim();
          if (/^(?:batal|cancel|keluar)$/i.test(cleanCandidate)) {
            clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
            const cancelAck = await sendBotText(cleanBotId, remoteJid, '❌ Verifikasi masuk Mode Admin dibatalkan.', {
              cfg,
              quotedMsg: msg,
              isAdminContext: true
            });
            trackSentBotMessage(cancelAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          }
          const expectedPin = getConfiguredAdminPassword(cfg);
          if (!expectedPin || cleanCandidate === expectedPin) {
            clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
            if (pendingChallenge.allAccounts && typeof dbStore.listAccounts === 'function') {
              for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid, participantJid);
            }
            grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid, participantJid);
            const okAck = await sendBotText(
              cleanBotId,
              remoteJid,
              '✅ *Password Benar — Mode Admin Aktif* pada *' + (cfg.store_name || cfg.name || cleanBotId) + '* (berlaku 24 jam).\nKetik *menu* untuk membuka daftar tugas Admin, atau */admin logout* untuk keluar.',
              { cfg, quotedMsg: msg, isAdminContext: true }
            );
            trackSentBotMessage(okAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          } else {
            const wrongAck = await sendBotText(
              cleanBotId,
              remoteJid,
              '❌ *Password Admin salah.*\nSilakan balas dengan *password Admin* yang benar, atau ketik *batal* untuk membatalkan.',
              { cfg, quotedMsg: msg, isAdminContext: true }
            );
            trackSentBotMessage(wrongAck);
            await markIncomingAsRead(sock, cleanBotId, msg);
            continue;
          }
        }
      }

      if (!isRegisteredAdmin && text && isAdminActivationAttempt(cfg, text)) {
        const wantsAllAccounts = /\b(all|semua)\b/i.test(text);
        const authCheck = verifyAdminOverrideAccess(cfg, text, hasDynamicAdmin);
        if (authCheck.allowed) {
          clearPendingAdminPasswordChallenge(cleanBotId, remoteJid);
          if (wantsAllAccounts && typeof dbStore.listAccounts === 'function') {
            for (const a of dbStore.listAccounts()) grantDynamicAdminSession(a.id, senderPhone, remoteJid, participantJid);
          }
          grantDynamicAdminSession(cleanBotId, senderPhone, remoteJid, participantJid);
          hasDynamicAdmin = true;
          overrideTextAfterAuth = authCheck.cleanedText;
        } else if (authCheck.pinRequired) {
          setPendingAdminPasswordChallenge(cleanBotId, remoteJid, wantsAllAccounts);
          const nonScopeTokens = String(text || '').trim().split(/\s+/).filter((t) => !/^(?:all|semua)$/i.test(t));
          const hasWrongInlinePass = nonScopeTokens.length > 1;
          const pinWarn = await sendBotText(
            cleanBotId,
            remoteJid,
            hasWrongInlinePass
              ? '❌ *Password Admin salah.*\nBalas pesan ini dengan *password Admin* yang benar, atau ketik *batal*.'
              : '🔒 *Password Diperlukan untuk Mode Admin*\nBalas pesan ini dengan *password Admin* untuk masuk (atau ketik */admin <password>*).',
            {
              cfg,
              quotedMsg: msg,
              isAdminContext: true
            }
          );
          trackSentBotMessage(pinWarn);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }

      const isAdmin = isRegisteredAdmin || hasDynamicAdmin;
      const isSenderExcluded = !isAdmin && Boolean(senderPhone && excludedNumbers.includes(senderPhone));

      if (isAdmin && overrideTextAfterAuth && /^\s*(?:\/login|!login|\/admin|!admin)(?:\s+(?:all|semua))?\s*$/i.test(overrideTextAfterAuth)) {
        const regAck = await sendBotText(
          cleanBotId,
          remoteJid,
          '🔓 *Mode Admin Aktif* pada *' + (cfg.store_name || cfg.name || cleanBotId) + '*.\nKetik *menu* untuk membuka daftar perintah Admin, atau */logout* untuk keluar.',
          { cfg, quotedMsg: msg, isAdminContext: true }
        );
        trackSentBotMessage(regAck);
        await markIncomingAsRead(sock, cleanBotId, msg);
        continue;
      }
      const senderRole = isAdmin ? 'admin' : 'customer';
      // SUPPLIER_CONTACT_HANDLER_STAGE2
      if (!isAdmin && !isSenderExcluded && typeof autoSaveContactSvc?.handleIncomingContactAutoSave === 'function') {
        const isPotentialNotaMedia = (mediaType === 'image' || mediaType === 'document');
        const autoSaveCfg = typeof autoSaveContactSvc.getSettings === 'function'
          ? autoSaveContactSvc.getSettings(cleanBotId)
          : null;
        if (!isPotentialNotaMedia || !autoSaveCfg?.ask_confirm_supplier) {
          autoSaveContactSvc.handleIncomingContactAutoSave({
            botId: cleanBotId,
            senderNumber: senderPhone,
            senderName,
            isGroup
          }).catch(() => {});
        }
      }

      if (isGroup && isAdmin && text) {
        const qGroupInfo = extractQuotedSummary(msg.message);
        if (qGroupInfo?.stanzaId) {
          const escalatedTarget = findEscalatedCustomerByGroupQuote(
            cleanBotId,
            remoteJid,
            qGroupInfo.stanzaId
          );
          if (escalatedTarget?.customerJid) {
            await handleDirectAdminIntervention(
              sock,
              cleanBotId,
              escalatedTarget.customerJid,
              { senderNumber: escalatedTarget.customerPhone }
            );
            saveChatLogSafe({
              bot_id: cleanBotId,
              sender_jid: escalatedTarget.customerJid,
              sender_number: escalatedTarget.customerPhone,
              sender_name: escalatedTarget.customerPhone
                ? `+${escalatedTarget.customerPhone}`
                : 'Kak',
              message: '',
              reply: `[Info Admin via Grup]: ${text}`,
              reply_source: 'admin_group_confirm',
              message_id: msgId || null,
              incoming_at: incomingAt
            });

            if (ADMIN_STOCK_READY_REGEX.test(text)) {
              const sentOk = await triggerFollowupAfterAdminStockConfirm({
                sock,
                cleanBotId,
                cfg,
                customerJid: escalatedTarget.customerJid,
                customerPhone: escalatedTarget.customerPhone,
                adminNote: text,
                aiResponder
              });
              const groupAck = await sock.sendMessage(
                remoteJid,
                {
                  text: sentOk
                    ? `✅ Konfirmasi ketersediaan diterima. Bot telah melanjutkan proses pembayaran / format order ke *${escalatedTarget.customerPhone || escalatedTarget.customerJid}*.`
                    : `✅ Status tunggu Admin untuk *${escalatedTarget.customerPhone || escalatedTarget.customerJid}* telah dibuka.`
                },
                { quoted: msg }
              );
              trackSentBotMessage(groupAck);
              await markIncomingAsRead(sock, cleanBotId, msg);
              continue;
            }
          }
        }
      }

      if (isAdmin && attachedContacts.length) {
        const NL = String.fromCharCode(10);
        const curMenuSess = adminMenuSessions.get(cleanBotId + ':' + remoteJid);
        if (curMenuSess && (curMenuSess.step === 'sub_9_add_admin' || curMenuSess.step === 'sub_9_add_excl')) {
          const st = curMenuSess.items || {};
          const targetAccounts = Array.isArray(st.targetAccounts) && st.targetAccounts.length
            ? st.targetAccounts
            : getMenuBotAccounts(cleanBotId, cfg).filter((a) => a.id === cleanBotId);
          const scopeLabel = st.scopeLabel || cleanBotId;
          const isA = curMenuSess.step === 'sub_9_add_admin';
          const fld = isA ? 'admin_numbers' : 'excluded_numbers';
          const lbl = isA ? 'Nomor Admin' : 'Nomor Dikecualikan';
          const perAccSummary = applyPhoneListToAccounts(targetAccounts, fld, attachedContacts, 'add');
          adminMenuSessions.set(cleanBotId + ':' + remoteJid, {
            step: 'sub_9_action',
            items: { targetAccounts, scopeLabel }
          });
          const mTxtDirect = [
            '✅ Kontak ditambahkan ke *' + lbl + '* (' + scopeLabel + '):',
            ...attachedContacts.map((x) => '• *' + x.name + '* (' + x.phone + ')'),
            '',
            perAccSummary,
            '',
            'Balas *A-G* untuk lanjut kelola akun ini, atau *0* untuk Menu Utama.'
          ].join(NL);
          const sentDirect = await sendBotText(cleanBotId, remoteJid, mTxtDirect, {
            cfg,
            quotedMsg: msg,
            isAdminContext: true
          });
          trackSentBotMessage(sentDirect);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
        adminMenuSessions.set(cleanBotId + ':' + remoteJid, {
          step: 'contact_action',
          items: attachedContacts
        });
        const mTxt = [
          '📇 *Kontak Terdeteksi (' + attachedContacts.length + '):*',
          ...attachedContacts.map((x, i) => i + 1 + '. *' + x.name + '* (' + x.phone + ')'),
          '',
          'Balas *huruf* pilihan:',
          '*A.* Jadikan *Admin (Akun Ini)*',
          '*B.* Jadikan *Admin (Semua Akun)*',
          '*C.* Masukkan ke *Dikecualikan (Akun Ini)*',
          '*D.* Masukkan ke *Dikecualikan (Semua Akun)*',
          '*E.* Hapus dari *Admin (Semua Akun)*',
          '*F.* Hapus dari *Dikecualikan (Semua Akun)*',
          '*0.* Batal'
        ].join(NL);
        const sent = await sendBotText(cleanBotId, remoteJid, mTxt, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sent);
        await markIncomingAsRead(sock, cleanBotId, msg);
        continue;
      }

      if (isAdmin && text && quotedMsg) {
        const qc = parseVcardContacts(quotedMsg);
        const qm = text
          .trim()
          .match(
            /^(?:jadikan\s+admin|tambah\s+admin|hapus\s+admin|kecualikan|tambah\s+kecualikan|hapus\s+kecualikan)$/i
          );
        if (qc.length && qm) {
          const isAdm = qm[0].toLowerCase().includes('admin');
          const isRem = qm[0].toLowerCase().startsWith('hapus');
          const fld = isAdm ? 'admin_numbers' : 'excluded_numbers';
          const lbl = isAdm ? 'Nomor Admin' : 'Nomor Dikecualikan';
          const tot = updatePhoneListConfig(
            cleanBotId,
            fld,
            qc,
            isRem ? 'remove' : 'add'
          ).length;
          const rTxt =
            (isRem ? '🗑️ Dihapus dari *' : '✅ Ditambahkan ke *') +
            lbl +
            '*: ' +
            qc.map((t) => t.name + ' (' + t.phone + ')').join(', ') +
            '\nTotal ' +
            lbl +
            ': *' +
            tot +
            ' nomor*.';
          const sent = await sendBotText(cleanBotId, remoteJid, rTxt, {
            cfg,
            quotedMsg: msg,
            isAdminContext: true
          });
          trackSentBotMessage(sent);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }

      // 1. Cek perintah sistem admin WhatsApp (termasuk upload gambar QRIS langsung tanpa slash)
      let effectiveText = overrideTextAfterAuth;
      if (isAdmin && mediaType === 'image' && !effectiveText) {
        const curMenuQris = adminMenuSessions.get(cleanBotId + ':' + remoteJid);
        if (curMenuQris && curMenuQris.step === 'sub_store_qris_wait') {
          const saveRes = await qrisSvc.extractAndSaveQrisFromMessage(sock, cleanBotId, msg, quotedMsg, false);
          adminMenuSessions.set(cleanBotId + ':' + remoteJid, { step: 'sub_store', items: [] });
          const sentQrisOk = await sendBotText(
            cleanBotId,
            remoteJid,
            saveRes.ok
              ? '✅ *Gambar QRIS Toko Berhasil Diperbarui!*\n\n' + buildMenu8StoreText()
              : '⚠️ ' + saveRes.error,
            { cfg, quotedMsg: msg, isAdminContext: true }
          );
          trackSentBotMessage(sentQrisOk);
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }
      if (isAdmin && effectiveText && /^(?:set|atur|simpan|upload|ganti|ubah)\s*qris(?:\s+(?:all|semua))?$/i.test(effectiveText.trim())) {
        effectiveText = '/bot ' + effectiveText.trim();
      }
      if (isAdmin && effectiveText) {
        const cmdRes = await handleAdminWhatsAppCommand({
          sock,
          botId: cleanBotId,
          remoteJid,
          senderPhone,
          messageText: effectiveText,
          cfg,
          msg,
          quotedMsg,
          syncSupabaseFn
        });
        if (cmdRes.handled) {
          await markIncomingAsRead(sock, cleanBotId, msg);
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: text,
            reply: '[Perintah Admin Dieksekusi]',
            reply_source: 'admin_command',
            message_id: msgId,
            incoming_at: incomingAt
          });
          continue;
        }
        if (cmdRes.strippedPrompt) {
          effectiveText = cmdRes.strippedPrompt;
        }
      }

      const _qNotaChk = !mediaType ? extractQuotedSummary(msg.message) : null;
      const _hasNewNotaMedia = Boolean(mediaType === 'image' || mediaType === 'document' || (_qNotaChk?.quotedMsg && (_qNotaChk.mediaType === 'image' || _qNotaChk.mediaType === 'document')));
      const _isNewPurchaseCmd = isAdmin && /^(?:tolong\s+|coba\s+)?(?:input|masukkan|catat|tambah|buat)\s+(?:transaksi\s+)?(?:pembelian|operasional|nota|pengeluaran)\b/i.test(String(text || '').trim());
      if (_isNewPurchaseCmd) {
        try {
          const { clearNotaDraft } = require('../services/notaService');
          clearNotaDraft(cleanBotId, remoteJid);
          if (senderPhone) clearNotaDraft(cleanBotId, senderPhone + '@s.whatsapp.net');
        } catch (_) {}
      }

      // Jika admin swipe-reply pada salah satu pratinjau antrean nota (#NT-XXXX), sisipkan ID antrean secara otomatis
      let notaReplyInput = effectiveText;
      if (isAdmin && effectiveText && _qNotaChk?.text) {
        const qNtMatch = _qNotaChk.text.match(/\b(NT-\d{3,6})\b/i);
        if (qNtMatch && !/\bNT-\d{3,6}\b/i.test(notaReplyInput)) {
          notaReplyInput = `${notaReplyInput} ${qNtMatch[1].toUpperCase()}`;
        }
      }

      let supplierConfirmRes = null;
      if (isAdmin && effectiveText && !_hasNewNotaMedia && autoSaveContactSvc) {
        const cleanAdminCmd = String(effectiveText || '').trim();
        const quotedTxt = String(_qNotaChk?.text || '');
        const isReplyToSupPrompt = Boolean(
          quotedTxt && (/KONFIRMASI SIMPAN KONTAK SUPPLIER/i.test(quotedTxt) || /\bSUP-\d{3,6}\b/i.test(quotedTxt))
        );
        const quotedSupCodeMatch = quotedTxt.match(/\b(SUP-\d{3,6})\b/i);
        const quotedSupCode = quotedSupCodeMatch ? quotedSupCodeMatch[1].toUpperCase() : '';

        if (isReplyToSupPrompt && typeof autoSaveContactSvc.resolveSupplierConfirmRequest === 'function') {
          if (/^(?:batal|cancel|tolak|abaikan|tidak|enggak|nggak|ga|0)[.!?]*$/i.test(cleanAdminCmd)) {
            const rej = await autoSaveContactSvc.resolveSupplierConfirmRequest(cleanBotId, {
              confirmCode: quotedSupCode,
              action: 'reject'
            });
            supplierConfirmRes = {
              handled: true,
              replyText: rej.ok
                ? `❌ Permintaan simpan kontak supplier (+${rej.item?.phone || '-'}) diabaikan.`
                : `⚠️ ${rej.error}`
            };
          } else if (/^(?:ya+|iya+|ok|oke|simpan|konfirmasi|setuju|lanjut|acc|gas)[.!?]*$/i.test(cleanAdminCmd)) {
            const app = await autoSaveContactSvc.resolveSupplierConfirmRequest(cleanBotId, {
              confirmCode: quotedSupCode,
              action: 'approve'
            });
            supplierConfirmRes = {
              handled: true,
              replyText: app.ok
                ? `✅ *Kontak Supplier Tersimpan!*\n• *Nama:* ${app.supplier?.name}\n• *Nomor:* +${app.supplier?.phone}\n• *Kategori:* ${app.supplier?.category}${app.supplier?.google_synced ? '\n• *Google Contacts:* Tersinkronisasi' : ''}`
                : `⚠️ ${app.error}`
            };
          } else if (!/^[!/]/.test(cleanAdminCmd)) {
            const customSupName = cleanAdminCmd
              .replace(/^(?:simpan(?:\s+kontak)?(?:\s+supplier)?|ubah\s+nama|ganti\s+nama|nama)\s*:?\s*/i, '')
              .trim();
            if (customSupName) {
              const appCustom = await autoSaveContactSvc.resolveSupplierConfirmRequest(cleanBotId, {
                confirmCode: quotedSupCode,
                action: 'approve',
                customName: customSupName
              });
              supplierConfirmRes = {
                handled: true,
                replyText: appCustom.ok
                  ? `✅ *Kontak Supplier Tersimpan!*\n• *Nama:* ${appCustom.supplier?.name}\n• *Nomor:* +${appCustom.supplier?.phone}\n• *Kategori:* ${appCustom.supplier?.category}${appCustom.supplier?.google_synced ? '\n• *Google Contacts:* Tersinkronisasi' : ''}`
                  : `⚠️ ${appCustom.error}`
              };
            }
          }
        }

        if (!supplierConfirmRes) {
          const approveMatch = cleanAdminCmd.match(/^(?:simpan|konfirmasi|acc)\s+(?:kontak\s+)?supplier(?:\s+(SUP-\d{3,6}))?(?:\s+(.+))?$/i);
          const rejectMatch  = cleanAdminCmd.match(/^(?:abaikan|tolak|batal|hapus)\s+(?:kontak\s+)?supplier(?:\s+(SUP-\d{3,6}))?$/i);
          const listMatch    = cleanAdminCmd.match(/^(?:daftar|list|lihat|cek)\s+(?:kontak\s+)?supplier$/i);

          if (approveMatch && typeof autoSaveContactSvc.resolveSupplierConfirmRequest === 'function') {
            const codeArg = approveMatch[1] ? approveMatch[1].toUpperCase() : '';
            const rawCustomName = String(approveMatch[2] || '')
              .replace(/^(?:nama|sebagai|jadi)\s*:?\s*/i, '')
              .trim();
            const app = await autoSaveContactSvc.resolveSupplierConfirmRequest(cleanBotId, {
              confirmCode: codeArg,
              action: 'approve',
              customName: rawCustomName
            });
            supplierConfirmRes = {
              handled: true,
              replyText: app.ok
                ? `✅ *Kontak Supplier Tersimpan!*\n• *Nama:* ${app.supplier?.name}\n• *Nomor:* +${app.supplier?.phone}\n• *Kategori:* ${app.supplier?.category}${app.supplier?.google_synced ? '\n• *Google Contacts:* Tersinkronisasi' : ''}`
                : `⚠️ ${app.error}`
            };
          } else if (rejectMatch && typeof autoSaveContactSvc.resolveSupplierConfirmRequest === 'function') {
            const codeArg = rejectMatch[1] ? rejectMatch[1].toUpperCase() : '';
            const rej = await autoSaveContactSvc.resolveSupplierConfirmRequest(cleanBotId, {
              confirmCode: codeArg,
              action: 'reject'
            });
            supplierConfirmRes = {
              handled: true,
              replyText: rej.ok
                ? `❌ Permintaan simpan kontak supplier (+${rej.item?.phone || '-'}) diabaikan.`
                : `⚠️ ${rej.error}`
            };
          } else if (listMatch && typeof autoSaveContactSvc.listSupplierContacts === 'function') {
            const supList = autoSaveContactSvc.listSupplierContacts(cleanBotId);
            const lines = supList.length
              ? supList.slice(0, 40).map((s, idx) => `${idx + 1}. *${s.name}* (+${s.phone}) [${s.category}]`)
              : ['_Belum ada kontak supplier yang tersimpan._'];
            supplierConfirmRes = {
              handled: true,
              replyText: `📇 *Daftar Kontak Supplier (${supList.length}):*\n\n${lines.join('\n')}`
            };
          }
        }
      }

      if (supplierConfirmRes?.handled) {
        const stopSupTyping = await markReadThenType(600);
        await stopSupTyping();
        const sentSup = await sendBotText(cleanBotId, remoteJid, supplierConfirmRes.replyText, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sentSup);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: supplierConfirmRes.replyText,
          reply_source: 'supplier_contact_handler',
          message_id: msgId,
          reply_message_id: sentSup?.key?.id || null,
          incoming_at: incomingAt
        });
        continue;
      }

      const notaRes =
        isAdmin && notaReplyInput && !_hasNewNotaMedia && !_isNewPurchaseCmd
          ? await handleAdminNotaReply({
              sock,
              botId: cleanBotId,
              remoteJid,
              senderPhone,
              senderName,
              text: notaReplyInput,
              cfg
            })
          : null;
      const _isDirectCashier = isAdmin && cashierSvc.isDirectCashierCommand(effectiveText);
      if (_isDirectCashier) { try { const { clearNotaDraft } = require('../services/notaService'); clearNotaDraft(cleanBotId, remoteJid); } catch (_) {} }
      const cashierRes = isAdmin && effectiveText && !_hasNewNotaMedia && !_isNewPurchaseCmd && !notaRes?.handled ? await cashierSvc.handleAdminCashierChat({ sock, botId: cleanBotId, remoteJid, senderPhone, senderName, text: effectiveText, cfg }) : null;
      if (cashierRes?.handled) { const stopCashierTyping = await markReadThenType(650); await stopCashierTyping(); const sentCashier = await sendBotText(cleanBotId, remoteJid, cashierRes.replyText, { cfg, quotedMsg: msg, isAdminContext: true }); trackSentBotMessage(sentCashier); saveChatLogSafe({ bot_id: cleanBotId, sender_jid: remoteJid, sender_number: senderPhone, sender_name: senderName, message: effectiveText, reply: cashierRes.replyText, reply_source: cashierRes.source || 'cashier_handler', message_id: msgId, reply_message_id: sentCashier?.key?.id || null, incoming_at: incomingAt }); continue; }
      if (notaRes?.handled) {
        const stopNotaTyping = await markReadThenType(650);
        await stopNotaTyping();
        const sentNota = await sendBotText(cleanBotId, remoteJid, notaRes.replyText, {
          cfg,
          quotedMsg: msg,
          isAdminContext: true
        });
        trackSentBotMessage(sentNota);
        saveChatLogSafe({
          bot_id: cleanBotId,
          sender_jid: remoteJid,
          sender_number: senderPhone,
          sender_name: senderName,
          message: effectiveText,
          reply: notaRes.replyText,
          reply_source: notaRes.source || 'nota_handler',
          message_id: msgId,
          reply_message_id: sentNota?.key?.id || null,
          incoming_at: incomingAt
        });
        continue;
      }

      // Jika saklar utama "Bot Aktif" (enabled) nonaktif, abaikan pesan selain perintah admin
      if (!isBotActive && !isAdmin) {
        continue;
      }

      cfg = applyDynamicStoreAndRoleConfig(cfg);
      const secretaryTransferSvc = require('../services/secretaryTransferService');

      if (isAdmin && effectiveText) {
        const secCmd = await secretaryTransferSvc.handleAdminPendingTransferCommand({
          sock,
          botId: cleanBotId,
          remoteJid,
          text: effectiveText,
          cfg,
          msg
        });
        if (secCmd.handled) {
          await markIncomingAsRead(sock, cleanBotId, msg);
          continue;
        }
      }

      // 2. Filter mode target balasan
      const isSecretaryMode = /\b(?:sekretaris|secretary)\b/i.test(
        String(cfg.bot_role_name || '').trim()
      );
      const rawTargetMode = String(cfg.reply_target_mode || 'customers_and_admin')
        .trim()
        .toLowerCase();
      const targetMode = isSecretaryMode ? 'admin_only' : rawTargetMode;
      if (!isAdmin && isSecretaryMode) {
        if (!isGroup) {
          const hasTfMedia = Boolean(
            mediaType === 'image' ||
            mediaType === 'document' ||
            quotedMsg?.imageMessage ||
            quotedMsg?.documentMessage
          );
          if (hasTfMedia) {
            const secRes = await secretaryTransferSvc.handleIncomingSecretaryTransferProof({
              sock,
              botId: cleanBotId,
              msg,
              cfg,
              senderPhone,
              senderName,
              remoteJid,
              text: effectiveText,
              mediaType,
              quotedMsg,
              msgId,
              incomingAt
            });
            // Jika bukan bukti transfer sekretaris, tetap cek apakah ini nota pembelian/operasional untuk diteruskan ke Admin
            if ((!secRes?.handled || secRes?.isTransfer === false || secRes?.reason === 'not_transfer_proof') && typeof processMediaMessage === 'function') {
              const secMediaType = mediaType || (quotedMsg?.imageMessage ? 'image' : 'document');
              await processMediaMessage({
                sock,
                botId: cleanBotId,
                msg,
                content,
                mediaType: secMediaType,
                caption: effectiveText,
                remoteJid,
                senderPhone,
                senderName,
                cfg,
                isAdmin: false,
                isExcluded: true
              });
            }
          }
        }
        continue;
      }
      if (isAdmin) {
        if (targetMode === 'customer_only' && !isSelfAdminCommand && !hasDynamicAdmin) continue;
        if (targetMode === 'admin_only' && !isSelfAdminCommand && !isSecretaryMode) {
          try {
            const exclFile = require('path').join(__dirname, '..', '..', 'data', 'exclusive-admin-lock.json');
            if (fs.existsSync(exclFile)) {
              const lockData = JSON.parse(fs.readFileSync(exclFile, 'utf8')) || {};
              const entry = lockData[cleanBotId];
              if (entry && Array.isArray(entry.keys) && entry.keys.length > 0) {
                const myKeys = [remoteJid, senderPhone, participantJid].filter(Boolean);
                if (!myKeys.some((k) => entry.keys.includes(k))) continue;
              }
            }
          } catch (_) {}
        }
      } else {
        if (targetMode === 'admin_only') continue;
        if (targetMode === 'private_only' && isGroup) continue;
        if (targetMode === 'group_only' && !isGroup) continue;
        if (targetMode === 'whitelist' && senderPhone && !whitelistNumbers.includes(senderPhone)) {
          continue;
        }
        // Nomor yang dikecualikan tetap diperbolehkan masuk jika mengirim gambar/PDF (untuk verifikasi nota), namun dilarang masuk ke auto-reply teks
        if (isSenderExcluded && !_hasNewNotaMedia) {
          continue;
        }
      }

      // 3. Validasi aturan balasan grup & prefix pemicu grup
      if (isGroup && !isAdmin) {
        const allowGroup = isConfigFlagEnabled(cfg.allow_group_reply, false);
        if (!allowGroup) continue;

        const groupPrefixRaw = String(cfg.group_trigger_prefix || '').trim();
        if (groupPrefixRaw) {
          const strippedGroup = matchAndStripPrefix(effectiveText, groupPrefixRaw);
          if (!strippedGroup || !strippedGroup.matched) {
            continue;
          }
          effectiveText = String(strippedGroup.remainder || '').trim();
          if (!effectiveText && !mediaType) continue;
        }
      }

      // 4. Cek apakah chat pelanggan sedang dialihkan ke Admin (auto-reply mati sampai Admin membalas langsung)
      const isPaused =
        !isAdmin && isCustomerAwaitingAdmin(cleanBotId, remoteJid, senderPhone);
      const assistPolicy = String(
        cfg.admin_assist_policy || (cfg.admin_mode_assist ? 'rules_only' : 'off')
      )
        .trim()
        .toLowerCase();

      const handoverModeTop = String(cfg.ai_handover_reply_mode || 'pause').trim().toLowerCase();
      const allowSmartHandoverCheck =
        isPaused &&
        !isGroup &&
        handoverModeTop === 'smart_clear_only' &&
        isConfigFlagEnabled(cfg.ai_enabled, false) &&
        typeof aiResponder === 'function';

      if (isPaused && !allowSmartHandoverCheck && !_hasNewNotaMedia) {
        if (!isGroup && (effectiveText || mediaType)) {
          await forwardToConfiguredGroups({
            rawMsg: typeof msg !== "undefined" ? msg : null, sock,
            botId: cleanBotId,
            cfg,
            senderPhone,
            senderName,
            remoteJid,
            messageText: effectiveText || `[Media: ${mediaType}]`,
            reason: 'Pesan Susulan Pelanggan (Menunggu Admin)',
            isEscalation: true
          });
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: effectiveText || '[Media: ' + mediaType + ']',
            reply: '',
            reply_source: 'paused_logged',
            handed_over: true,
            message_id: msgId,
            incoming_at: incomingAt
          });
        }
        continue;
      }

      const replyParsed = await extractMessageWithReply(msg, sock);
      if (replyParsed.hasQuoted && replyParsed.quotedText && !effectiveText.includes('[Pesan yang di-reply]:')) {
        effectiveText = replyParsed.combinedText;
      }
      const qMedia = !mediaType ? extractQuotedSummary(msg.message) : null;
      const hasQuotedMedia = Boolean(
        (replyParsed.mediaSource === 'quoted' && replyParsed.media) ||
        (qMedia?.quotedMsg && (qMedia.mediaType === 'image' || qMedia.mediaType === 'document'))
      );
      const activeMediaMsg = mediaType
        ? msg
        : hasQuotedMedia
          ? {
              key: {
                remoteJid,
                id: replyParsed.quotedStanzaId || qMedia?.stanzaId || msgId,
                ...((replyParsed.quotedParticipant || qMedia?.participant)
                  ? { participant: replyParsed.quotedParticipant || qMedia.participant }
                  : {})
              },
              message: qMedia?.quotedMsg || msg.message
            }
          : null;
      const activeMediaContent = mediaType
        ? content
        : hasQuotedMedia && qMedia?.quotedMsg
          ? (unwrapMessageContent(qMedia.quotedMsg) || {})
          : content;
      const activeMediaType =
        mediaType ||
        (replyParsed.mediaSource === 'quoted' ? replyParsed.media?.mediaType || '' : '') ||
        (hasQuotedMedia ? qMedia?.mediaType || '' : '');
      const activeMediaCaption = mediaType
        ? effectiveText
        : [replyParsed.quotedText || qMedia?.text, text].filter(Boolean).join('\n');
      let incomingImageAttachment = null, savedIncomingImageUrl = '';
      if (activeMediaType === 'image') {
        if (replyParsed.media?.mediaType === 'image' && replyParsed.media?.buffer) {
          incomingImageAttachment = {
            base64: replyParsed.media.buffer.toString('base64'),
            mimeType: replyParsed.media.mimetype || 'image/jpeg'
          };
        } else if (activeMediaMsg) {
          incomingImageAttachment = await extractIncomingImageAttachment(cleanBotId, activeMediaMsg);
        }
        if (incomingImageAttachment?.base64) {
          savedIncomingImageUrl = saveImageBufferToLocal(
            Buffer.from(incomingImageAttachment.base64, 'base64'),
            incomingImageAttachment.mimeType,
            isAdmin ? 'admin_in' : 'cust'
          );
        }
      }

      let mediaMarkedRead = false;
      if (activeMediaType && typeof processMediaMessage === 'function') {
        if (!isAdmin && isOfflineMessage) {
          await new Promise((r) => setTimeout(r, OFFLINE_SETTLE_DELAY_MS));
          if (
            isAnsweredByDirectAdmin(cleanBotId, remoteJid, identity, msgTsSec, msgIdx, batchToken)
          ) {
            console.log(
              '[OFFLINE_SKIP][' +
                cleanBotId +
                '] Batal proses media/bukti tf dari ' +
                (identity.senderNumber || remoteJid) +
                ' (sudah dibalas admin langsung).'
            );
            continue;
          }
        }
        if (!isSenderExcluded) {
          await markIncomingAsRead(sock, cleanBotId, msg);
          mediaMarkedRead = true;
          await new Promise((r) => setTimeout(r, 500));
        }
        const stopMediaTyping = isSenderExcluded ? async () => {} : startTypingIndicator(cleanBotId, remoteJid, 1000);
        let mediaOutcome = null;
        try {
          mediaOutcome = await processMediaMessage({
            sock,
            botId: cleanBotId,
            msg: activeMediaMsg,
            content: activeMediaContent,
            mediaType: activeMediaType,
            caption: activeMediaCaption,
            remoteJid,
            senderPhone,
            senderName,
            cfg,
            isAdmin,
            isExcluded: isSenderExcluded
          });
        } finally {
          await stopMediaTyping();
        }

        if (mediaOutcome?.handled) {
          let replyMsgId = null;
          if (mediaOutcome.replyText) {
            const sent = await sock.sendMessage(
              remoteJid,
              { text: mediaOutcome.replyText },
              { quoted: msg }
            );
            trackSentBotMessage(sent);
            replyMsgId = sent?.key?.id || null;
          }
          if (mediaOutcome.forwardToAdmin) {
            await forwardToConfiguredGroups({
              rawMsg: typeof msg !== "undefined" ? msg : null, sock,
              botId: cleanBotId,
              cfg,
              senderPhone,
              senderName,
              remoteJid,
              messageText: effectiveText || `[Media ${mediaType}]`,
              reason: mediaOutcome.forwardReason || 'Lampiran Media / Bukti Transfer',
              isTransfer: Boolean(mediaOutcome.isTransfer),
              isEscalation: !mediaOutcome.isTransfer,
              mediaUrl: mediaOutcome.mediaUrl || '',
              mediaType: mediaOutcome.mediaType || activeMediaType || mediaType || '',
              fileName: mediaOutcome.fileName || ''
            });
          }
          saveChatLogSafe({
            bot_id: cleanBotId,
            sender_jid: remoteJid,
            sender_number: senderPhone,
            sender_name: senderName,
            message: formatMessageWithImages(
              effectiveText || `[Media: ${mediaType}]`,
              savedIncomingImageUrl ? [savedIncomingImageUrl] : []
            ),
            reply: mediaOutcome.replyText || `[Media Diproses: ${mediaOutcome.source || 'media_handler'}]`,
            reply_source: mediaOutcome.source || 'media_handler',
            message_id: msgId,
            reply_message_id: replyMsgId,
            incoming_at: incomingAt
          });
          continue;
        }

        // Nomor yang dikecualikan tidak boleh lanjut ke AI / auto-reply biasa jika media bukan nota/bukti transfer
        if (isSenderExcluded) {
          continue;
        }

        // Jika chat sedang dialihkan ke Admin dan media bukan nota, teruskan ke grup seperti alur susulan
        if (isPaused && !allowSmartHandoverCheck) {
          if (!isGroup) {
            await forwardToConfiguredGroups({
              rawMsg: typeof msg !== "undefined" ? msg : null, sock,
              botId: cleanBotId,
              cfg,
              senderPhone,
              senderName,
              remoteJid,
              messageText: effectiveText || `[Media: ${activeMediaType}]`,
              reason: 'Pesan Susulan Pelanggan (Menunggu Admin)',
              isEscalation: true
            });
            saveChatLogSafe({
              bot_id: cleanBotId,
              sender_jid: remoteJid,
              sender_number: senderPhone,
              sender_name: senderName,
              message: effectiveText || '[Media: ' + activeMediaType + ']',
              reply: '',
              reply_source: 'paused_logged',
              handed_over: true,
              message_id: msgId,
              incoming_at: incomingAt
            });
          }
          continue;
        }
      }

      if (isSenderExcluded) {
        continue;
      }

      const pipelineCtx = {
        sock,
        cleanBotId,
        cfg,
        msg,
        msgs: [msg],
        msgId,
        remoteJid,
        senderPhone,
        senderName,
        senderRole,
        isAdmin,
        isRegisteredAdmin,
        hasDynamicAdmin,
        isPaused,
        assistPolicy,
        effectiveText,
        mediaType,
        quotedMediaMsg: hasQuotedMedia ? activeMediaMsg : null,
        quotedMediaType: hasQuotedMedia ? activeMediaType : '',
        preloadedMedia: replyParsed.media || null,
        alreadyMarkedRead: mediaMarkedRead,
        incomingAt,
        aiResponder,
        syncSupabaseFn,
        ownBotPhone
      };

      // Gabungkan beberapa bubble chat pelanggan yang masuk dalam rentang 3,5 detik menjadi satu respons
      if (!isAdmin && !activeMediaType && effectiveText) {
        const debounceKey = `${cleanBotId}:${remoteJid}`;
        const existingEntry = pendingCustomerDebounce.get(debounceKey);

        if (existingEntry) {
          clearTimeout(existingEntry.timer);
          existingEntry.texts.push(effectiveText);
          existingEntry.msgs.push(msg);
          existingEntry.latestMsgTsSec = Math.max(
            Number(existingEntry.latestMsgTsSec || 0),
            msgTsSec
          );
          existingEntry.ctx = {
            ...pipelineCtx,
            msgs: existingEntry.msgs
          };
        } else {
          pendingCustomerDebounce.set(debounceKey, {
            texts: [effectiveText],
            msgs: [msg],
            identity,
            latestMsgTsSec: msgTsSec,
            ctx: pipelineCtx,
            timer: null
          });
        }

        const currentEntry = pendingCustomerDebounce.get(debounceKey);
        currentEntry.timer = setTimeout(
          async () => {
            pendingCustomerDebounce.delete(debounceKey);
            if (
              isAnsweredByDirectAdmin(
                cleanBotId,
                remoteJid,
                currentEntry.identity,
                currentEntry.latestMsgTsSec
              )
            ) {
              console.log(
                '[OFFLINE_SKIP][' +
                  cleanBotId +
                  '] Batal balas chat ' +
                  (senderPhone || remoteJid) +
                  ' (sudah dibalas admin langsung).'
              );
              return;
            }
            const mergedText = currentEntry.texts.join('\n').trim();
            try {
              await runConversationReplyPipeline({
                ...currentEntry.ctx,
                msgs: currentEntry.msgs,
                effectiveText: mergedText
              });
            } catch (debErr) {
              console.error(`[MSG_HANDLER][${cleanBotId}] Error pipeline debounce:`, debErr);
            }
          },
          isOfflineMessage ? OFFLINE_SETTLE_DELAY_MS : CUSTOMER_MESSAGE_DEBOUNCE_MS
        );
        continue;
      }

      await runConversationReplyPipeline(pipelineCtx);
    } catch (msgErr) {
      console.error(`[MSG_HANDLER][${cleanBotId}] Gagal memproses pesan masuk:`, msgErr);
    }
  }
}

adminMenuSessions.set = (k, v) => _origMenuSet(k, v && typeof v === 'object' ? { ...v, at: Date.now() } : v);

adminMenuSessions.get = (k) => { const v = _origMenuGet(k); if (!v) return undefined; if (v.at && Date.now() - v.at > 180000) { adminMenuSessions.delete(k); return undefined; } return v; };

if(typeof dbStore.onAdminQueueResolved==='function'){dbStore.onAdminQueueResolved((bId,jid,ph)=>{handleDirectAdminIntervention(null,bId,jid,{senderNumber:ph},true).catch(()=>{});});}
Object.assign(ctx, { extractActionTagPayloads, flushUnreadMessageKeys, markIncomingAsRead, resolveSenderIdentity, extractIncomingPdfAttachment, rememberDiscussedProducts, getRecentDiscussedProducts, detectProductMentionsInText, isConfigFlagEnabled, persistBotConfigPatch, trackSentBotMessage, isBotSentMessage, parseVcardContacts, lookupContactLabel, removeNumbersFromListConfig, extractQuotedSummary, recordSentBotKey, indexToLetters, lettersToIndex, getMenuBotAccounts, buildMenu9ScopeSelectionText, buildMenu9ActionSelectionText, buildMenu8StoreText, getAllSenderSessionKeys, parseGroupTargets, saveChatLogSafe, matchesGroupTargetTrigger, getEscalationCustomerKeys, markRecentCustomerMessagesRead, toUnixSecSafe, wasMessageSentByBot, buildChatLookupKeys, findEscalatedCustomerByGroupQuote, handleIncomingMessagesUpsert });
module.exports = {
  handleIncomingMessagesUpsert,
  revokeEscalatedGroupForwardsForCustomer,
  isCustomerAwaitingAdmin,
  handleAdminWhatsAppCommand,
  matchAutoReplyRule,
  matchRuleFollowup,
  handleDashboardAdminReply
};