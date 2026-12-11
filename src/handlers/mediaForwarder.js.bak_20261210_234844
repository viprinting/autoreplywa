const ctx = require('./handlerContext');
const { fs, downloadMediaMessage, sessions, normalizePhoneNumber, unwrapMessageContent, sendBotText, sendBotMedia, listJoinedGroups, saveImageBufferToLocal, saveImageSourceToLocal, formatMessageWithImages, lastForwardBatch, groupSubjectCache, ESCALATED_GROUP_FORWARDS_FILE } = ctx;
// Lazy cross-module wrappers (bebas circular dependency)
const trackSentBotMessage = (...args) => ctx.trackSentBotMessage(...args);
const lookupContactLabel = (...args) => ctx.lookupContactLabel(...args);
const recordSentBotKey = (...args) => ctx.recordSentBotKey(...args);
const resolveAdminTargetJids = (...args) => ctx.resolveAdminTargetJids(...args);
const resolveGroupForwardTargetJids = (...args) => ctx.resolveGroupForwardTargetJids(...args);
const extractMentionedJidsAndNormalizeText = (...args) => ctx.extractMentionedJidsAndNormalizeText(...args);
const parseGroupTargets = (...args) => ctx.parseGroupTargets(...args);
const saveChatLogSafe = (...args) => ctx.saveChatLogSafe(...args);
const matchesGroupTargetTrigger = (...args) => ctx.matchesGroupTargetTrigger(...args);
const getEscalationCustomerKeys = (...args) => ctx.getEscalationCustomerKeys(...args);

async function sendProductImagesToChat(sock, remoteJid, items = []) {
  if (!sock || !remoteJid || !Array.isArray(items) || items.length === 0) {
    return { sentCount: 0, failedNames: [], savedUrls: [] };
  }

  const fmt = (n) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
  let sentCount = 0;
  const failedNames = [];
  const savedUrls = [];
  const validItems = items.filter((it) => String(it?.image || '').trim());

  for (let i = 0; i < validItems.length; i += 1) {
    const item = validItems[i];
    const imgSource = String(item.image || '').trim();

    const indexSuffix =
      Number(item.photoTotal) > 1 ? ` (Foto ${item.photoIndex}/${item.photoTotal})` : '';
    const hasPromo = Boolean(item.isPromo && Number(item.promoPrice) > 0);
    const priceLabel = hasPromo
      ? Number(item.price) > 0
        ? `Harga: ~${fmt(item.price)}~ *${fmt(item.promoPrice)}*`
        : `Harga: *${fmt(item.promoPrice)}*`
      : Number(item.price) > 0
        ? `Harga: ${fmt(item.price)}`
        : '';

    const caption =
      Number(item.photoIndex) > 1
        ? `*${item.name}*${indexSuffix}`
        : [`*${item.name}*${indexSuffix}`, priceLabel]
            .filter(Boolean)
            .join('\n');

    try {
      let mediaContent = null;
      if (imgSource.startsWith('data:image/')) {
        const base64Part = imgSource.split(',')[1] || '';
        mediaContent = { image: Buffer.from(base64Part, 'base64'), caption };
      } else if (fs.existsSync(imgSource)) {
        mediaContent = { image: fs.readFileSync(imgSource), caption };
      } else {
        mediaContent = { image: { url: imgSource }, caption };
      }

      const sentImg = await sock.sendMessage(remoteJid, mediaContent);
      trackSentBotMessage(sentImg);
      sentCount += 1;
      const _u = await saveImageSourceToLocal(imgSource, 'prod');
      if (_u) savedUrls.push(_u);

      if (i < validItems.length - 1) {
        const delayMs = sentCount % 5 === 0 ? 3000 : 450;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    } catch (err) {
      console.warn(`[PRODUCT_IMAGE] Gagal mengirim foto ${item.name}:`, err.message);
      if (!failedNames.includes(item.name)) {
        failedNames.push(item.name);
      }
    }
  }

  return { sentCount, failedNames, savedUrls };
}

async function extractIncomingImageAttachment(botId, msg) {
  const content = unwrapMessageContent(msg?.message);
  if (!content?.imageMessage) return null;

  const sock = sessions.get(botId)?.sock;
  if (!sock) return null;

  try {
    const buffer = (Buffer.isBuffer(msg?._wwebjsMedia?.buffer) ? msg._wwebjsMedia.buffer : await downloadMediaMessage(msg,
      'buffer',
      {},
      { reuploadRequest: sock.updateMediaMessage }
    ));
    if (!buffer || !buffer.length) return null;

    return {
      base64: buffer.toString('base64'),
      mimeType: content.imageMessage.mimetype || 'image/jpeg'
    };
  } catch (_) {
    return null;
  }
}

function extractForwardRichContext(msg) {
  const root = unwrapMessageContent(msg && msg.message) || (msg && msg.message) || {};
  const types = [
    "extendedTextMessage",
    "imageMessage",
    "videoMessage",
    "documentMessage",
    "audioMessage",
    "stickerMessage",
    "buttonsResponseMessage",
    "listResponseMessage",
    "templateButtonReplyMessage"
  ];
  let activeContent = null;
  for (const t of types) {
    if (root[t]) { activeContent = root[t]; break; }
  }
  const ctx = (activeContent && activeContent.contextInfo) || root.contextInfo || {};
  const directMentions = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
  const quotedMsg = ctx.quotedMessage || null;
  const quotedInner = quotedMsg ? (unwrapMessageContent(quotedMsg) || quotedMsg) : null;
  let quotedMentions = [];
  if (quotedInner) {
    for (const t of types) {
      if (quotedInner[t] && quotedInner[t].contextInfo && Array.isArray(quotedInner[t].contextInfo.mentionedJid)) {
        quotedMentions = quotedInner[t].contextInfo.mentionedJid;
        break;
      }
    }
  }
  return {
    directMentions,
    quotedMentions,
    stanzaId: ctx.stanzaId || "",
    participant: ctx.participant || "",
    remoteJid: ctx.remoteJid || "",
    quotedMessage: quotedMsg
  };
}

function resolveSingleForwardToken(botId, cfg, rawPart) {
  const part = String(rawPart || "").trim().replace(/^[,;]+|[,;:]+$/g, "");
  if (!part) return [];
  const lower = part.toLowerCase();
  const allAdmins = resolveAdminTargetJids(cfg);
  const allGroups = resolveGroupForwardTargetJids(cfg);

  if (lower === "admin" || lower === "admins") return allAdmins;
  if (lower === "grup" || lower === "group" || lower === "groups") return allGroups;
  if (lower === "all" || lower === "semua") return [...allAdmins, ...allGroups];

  if (part.includes("@") && !part.startsWith("@")) {
    const lbl = (typeof lookupContactLabel === "function" ? lookupContactLabel(botId, part) : "") || part;
    return [{ jid: part, label: lbl, type: part.endsWith("@g.us") ? "group" : "direct" }];
  }

  const strippedNum = part.replace(/^@/, "");
  if (/^[+\d][\d\s-]{6,18}$/.test(strippedNum)) {
    const cleanNum = normalizePhoneNumber(strippedNum);
    if (cleanNum && cleanNum.length >= 8) {
      const jid = cleanNum + "@s.whatsapp.net";
      const lbl = (typeof lookupContactLabel === "function" ? lookupContactLabel(botId, cleanNum) : "") || cleanNum;
      return [{ jid, label: lbl, type: "direct" }];
    }
  }

  if (lower.length >= 3) {
    const matchedGroup = allGroups.find((g) => g.label.toLowerCase().includes(lower));
    if (matchedGroup) return [matchedGroup];
  }

  return [];
}

function resolveForwardTargetsAndText(botId, cfg, rawArgs, hasQuoted) {
  const text = String(rawArgs || "").trim();
  if (!text) {
    if (hasQuoted) {
      const defGroups = resolveGroupForwardTargetJids(cfg);
      return { targets: defGroups.length ? defGroups : resolveAdminTargetJids(cfg), customText: "" };
    }
    return { targets: [], customText: "" };
  }

  const targets = [];
  const seen = new Set();
  const addAll = (arr) => {
    for (const t of arr) {
      if (t && t.jid && !seen.has(t.jid)) {
        seen.add(t.jid);
        targets.push(t);
      }
    }
  };

  let remaining = text;
  let consumedAny = false;
  while (remaining.length > 0) {
    const m = remaining.match(/^(\S+)([\s\S]*)$/);
    if (!m) break;
    const token = m[1];
    const rest = (m[2] || "").replace(/^\s+/, "");
    const subParts = token.split(",").map((s) => s.trim()).filter(Boolean);
    let tokenMatched = false;
    for (const sp of subParts) {
      const hit = resolveSingleForwardToken(botId, cfg, sp);
      if (hit.length) {
        addAll(hit);
        tokenMatched = true;
      } else {
        tokenMatched = false;
        break;
      }
    }
    if (!tokenMatched) break;
    consumedAny = true;
    remaining = rest;
  }

  if (consumedAny && targets.length) {
    return { targets, customText: remaining.trim() };
  }

  if (hasQuoted) {
    const defGroups = resolveGroupForwardTargetJids(cfg);
    return { targets: defGroups.length ? defGroups : resolveAdminTargetJids(cfg), customText: text };
  }

  return { targets: [], customText: text };
}

function buildQuotedForwardPayload(targetJid, sourceRemoteJid, quotedInfo, richCtx) {
  const qMsg = (quotedInfo && quotedInfo.quotedMsg) || (richCtx && richCtx.quotedMessage) || null;
  const stanzaId = (quotedInfo && quotedInfo.stanzaId) || (richCtx && richCtx.stanzaId) || "";
  const participant = (quotedInfo && quotedInfo.participant) || (richCtx && richCtx.participant) || "";
  const fromMe = Boolean(quotedInfo && quotedInfo.fromMe);
  const originJid = sourceRemoteJid || (richCtx && richCtx.remoteJid) || "";
  if (!qMsg || !stanzaId) return { contextQuoteFields: {}, sendOptions: {} };
  const effectiveParticipant = participant || (fromMe ? undefined : originJid);
  const contextQuoteFields = {
    stanzaId,
    ...(effectiveParticipant ? { participant: effectiveParticipant } : {}),
    quotedMessage: qMsg,
    ...(originJid && originJid !== targetJid ? { remoteJid: originJid } : {})
  };
  const sendOptions = (originJid && originJid === targetJid)
    ? {
        quoted: {
          key: {
            remoteJid: originJid,
            fromMe,
            id: stanzaId,
            ...(effectiveParticipant ? { participant: effectiveParticipant } : {})
          },
          message: qMsg
        }
      }
    : {};
  return { contextQuoteFields, sendOptions };
}

async function sendNativeForwardedMessage(sock, botId, targetJid, payload = {}, opts = {}) {
  const {
    forwardWAMsg = null,
    text = "",
    mediaBuffer = null,
    mediaType = "",
    mimeType = "",
    fileName = "",
    mentionedJid = [],
    quotedInfo = null,
    richCtx = null,
    sourceRemoteJid = ""
  } = payload;

  const { text: normalizedText, mentionedJid: finalMentions } = extractMentionedJidsAndNormalizeText(
    text,
    opts.cfg || {},
    mentionedJid
  );
  const { contextQuoteFields, sendOptions } = buildQuotedForwardPayload(
    targetJid,
    sourceRemoteJid,
    quotedInfo,
    richCtx
  );
  const hasCustomEnhancements = Boolean(finalMentions.length || Object.keys(contextQuoteFields).length);
  const forwardedContext = {
    isForwarded: true,
    forwardingScore: 1,
    ...(finalMentions.length ? { mentionedJid: finalMentions } : {}),
    ...contextQuoteFields
  };

  if (!hasCustomEnhancements && sock && typeof sock.sendMessage === "function" && forwardWAMsg && forwardWAMsg.message) {
    try {
      const sentNative = await sock.sendMessage(targetJid, { forward: forwardWAMsg });
      if (sentNative) {
        trackSentBotMessage(sentNative);
        recordSentBotKey(botId, sentNative);
        return sentNative;
      }
    } catch (_) {}
  }

  if (sock && typeof sock.sendMessage === "function") {
    let msgContent = null;
    const topMentions = finalMentions.length ? { mentions: finalMentions } : {};
    if (mediaBuffer && mediaType === "image") {
      msgContent = { image: mediaBuffer, caption: normalizedText || undefined, mimetype: mimeType || "image/jpeg", ...topMentions, contextInfo: forwardedContext };
    } else if (mediaBuffer && mediaType === "video") {
      msgContent = { video: mediaBuffer, caption: normalizedText || undefined, mimetype: mimeType || "video/mp4", ...topMentions, contextInfo: forwardedContext };
    } else if (mediaBuffer && mediaType === "document") {
      msgContent = { document: mediaBuffer, mimetype: mimeType || "application/pdf", fileName: fileName || "dokumen.pdf", caption: normalizedText || undefined, ...topMentions, contextInfo: forwardedContext };
    } else if (normalizedText) {
      msgContent = { text: normalizedText, ...topMentions, contextInfo: forwardedContext };
    }
    if (msgContent) {
      const sentCtx = await sock.sendMessage(targetJid, msgContent, sendOptions);
      trackSentBotMessage(sentCtx);
      recordSentBotKey(botId, sentCtx);
      return sentCtx;
    }
  }

  if (mediaBuffer) {
    return sendBotMedia(botId, targetJid, { buffer: mediaBuffer, mediaType, mimeType, fileName, caption: normalizedText }, { cfg: opts.cfg, skipFooter: true, targetLabel: opts.targetLabel });
  }
  return sendBotText(botId, targetJid, normalizedText, { cfg: opts.cfg, skipFooter: true, targetLabel: opts.targetLabel });
}

async function executeForwardToTargets({ sock, botId, cfg, remoteJid, targets, quotedInfo, richCtx = null, customText = "", mentionedJid = [] }) {
  const sentLabels = [];
  const sentItems = [];
  const failed = [];
  let mediaBuf = null;
  let fwdImgUrl = "";

  if (quotedInfo && quotedInfo.quotedMsg && (quotedInfo.mediaType === "image" || quotedInfo.mediaType === "document" || quotedInfo.mediaType === "video")) {
    try {
      mediaBuf = await downloadMediaMessage(
        { key: { remoteJid, id: quotedInfo.stanzaId || "quoted" }, message: quotedInfo.quotedMsg },
        "buffer",
        {},
        { reuploadRequest: sock.updateMediaMessage }
      );
    } catch (_) {}
  }

  if (mediaBuf && quotedInfo && quotedInfo.mediaType === "image") {
    fwdImgUrl = saveImageBufferToLocal(mediaBuf, quotedInfo.mimeType || "image/jpeg", "fwd");
  }

  const hasCustomCaption = Boolean(String(customText || "").trim());
  const cap = hasCustomCaption && quotedInfo && quotedInfo.text
    ? (customText + "\n\n> _Kutipan:_ " + quotedInfo.text)
    : (customText || (quotedInfo && quotedInfo.text) || "");

  const combinedMentions = Array.from(new Set([
    ...(Array.isArray(mentionedJid) ? mentionedJid : []),
    ...(richCtx && Array.isArray(richCtx.directMentions) ? richCtx.directMentions : []),
    ...(richCtx && Array.isArray(richCtx.quotedMentions) ? richCtx.quotedMentions : [])
  ]));

  const nativeForwardMsg = !hasCustomCaption && !combinedMentions.length && quotedInfo && quotedInfo.quotedMsg
    ? {
        key: {
          remoteJid,
          fromMe: Boolean(quotedInfo.fromMe),
          id: quotedInfo.stanzaId || ("fwd_" + Date.now()),
          ...(quotedInfo.participant ? { participant: quotedInfo.participant } : {})
        },
        message: quotedInfo.quotedMsg
      }
    : null;

  for (const t of targets) {
    try {
      if (!nativeForwardMsg && !mediaBuf && !cap) throw new Error("Isi pesan kosong");
      const sm = await sendNativeForwardedMessage(
        sock,
        botId,
        t.jid,
        {
          forwardWAMsg: nativeForwardMsg,
          text: cap,
          mediaBuffer: mediaBuf,
          mediaType: (quotedInfo && quotedInfo.mediaType) || "",
          mimeType: (quotedInfo && quotedInfo.mimeType) || "",
          fileName: (quotedInfo && quotedInfo.fileName) || "",
          mentionedJid: combinedMentions,
          quotedInfo,
          richCtx,
          sourceRemoteJid: remoteJid
        },
        { cfg, targetLabel: t.label }
      );
      sentLabels.push(t.label);
      if (sm && sm.key && sm.key.id) {
        sentItems.push({ remoteJid: t.jid, id: sm.key.id, key: sm.key, label: t.label });
      }
      saveChatLogSafe({
        bot_id: botId,
        sender_jid: t.jid,
        sender_number: normalizePhoneNumber(t.jid) || t.jid,
        sender_name: t.label,
        message: "[Pesan Diteruskan Admin]",
        reply: formatMessageWithImages(cap || "[Pesan Diteruskan]", fwdImgUrl ? [fwdImgUrl] : []),
        reply_source: "admin_forward",
        message_id: null,
        reply_message_id: (sm && sm.key && sm.key.id) || null,
        incoming_at: new Date().toISOString()
      });
    } catch (e) {
      failed.push(t.label + " (" + e.message + ")");
    }
  }

  if (sentItems.length) lastForwardBatch.set(botId, sentItems);
  return { sentLabels, sentIds: sentItems.map((x) => x.id), sentItems, failed };
}

function extractMessageTextAndMedia(rawMessage) {
  let content = unwrapMessageContent(rawMessage) || {};
  for (let depth = 0; depth < 5; depth += 1) {
    const next =
      content.ephemeralMessage?.message ||
      content.viewOnceMessage?.message ||
      content.viewOnceMessageV2?.message ||
      content.viewOnceMessageV2Extension?.message ||
      content.documentWithCaptionMessage?.message ||
      content.editedMessage?.message ||
      content.associatedChildMessage?.message ||
      content.protocolMessage?.editedMessage ||
      null;
    if (!next || typeof next !== 'object') break;
    content = unwrapMessageContent(next) || next;
  }
  const text = String(
    content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      content.documentMessage?.caption ||
      content.buttonsResponseMessage?.selectedDisplayText ||
      content.listResponseMessage?.title ||
      content.templateButtonReplyMessage?.selectedDisplayText ||
      ''
  ).trim();

  const ctxInfo = content.extendedTextMessage?.contextInfo || content.imageMessage?.contextInfo || content.documentMessage?.contextInfo || content.videoMessage?.contextInfo || content.audioMessage?.contextInfo || null; const quotedMsg = ctxInfo?.quotedMessage || null; const quotedStanzaId = String(ctxInfo?.stanzaId || '').trim(); const quotedParticipant = String(ctxInfo?.participant || '').trim();

  let mediaType = '';
  if (content.imageMessage) mediaType = 'image';
  else if (content.documentMessage) mediaType = 'document';
  else if (content.audioMessage) mediaType = 'audio';
  else if (content.videoMessage) mediaType = 'video';

  return { content, text, quotedMsg, quotedStanzaId, quotedParticipant, mediaType };
}

async function isTransferOnlyGroup(sock, botId, groupJid) {
  const envTf = String(process.env.WA_TRANSFER_GROUP_JID || '').trim();
  if (envTf && (groupJid === envTf || groupJid.startsWith(envTf.split('@')[0] + '@'))) return true;
  let subj = groupSubjectCache.get(groupJid);
  if (subj === undefined) {
    subj = '';
    try {
      if (typeof listJoinedGroups === 'function') {
        const grps = (await listJoinedGroups(botId)) || [];
        const hit = grps.find((g) => g && g.jid === groupJid);
        if (hit && hit.subject) subj = String(hit.subject);
      }
      if (!subj && sock && typeof sock.groupMetadata === 'function') {
        const meta = await sock.groupMetadata(groupJid);
        if (meta && meta.subject) subj = String(meta.subject);
      }
    } catch (_) {}
    groupSubjectCache.set(groupJid, subj);
  }
  return /(?:bukti|tf|transfer|pembayaran)/i.test(subj);
}

function loadEscalatedGroupForwards(){if(ctx.escalatedGroupForwardsCache)return ctx.escalatedGroupForwardsCache;try{if(fs.existsSync(ESCALATED_GROUP_FORWARDS_FILE)){ctx.escalatedGroupForwardsCache=JSON.parse(fs.readFileSync(ESCALATED_GROUP_FORWARDS_FILE,'utf8'))||{};return ctx.escalatedGroupForwardsCache;}}catch(_){}ctx.escalatedGroupForwardsCache={};return ctx.escalatedGroupForwardsCache;}

function saveEscalatedGroupForwards(){if(!ctx.escalatedGroupForwardsCache)return;try{const dir=require('path').dirname(ESCALATED_GROUP_FORWARDS_FILE);if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(ESCALATED_GROUP_FORWARDS_FILE,JSON.stringify(ctx.escalatedGroupForwardsCache,null,2));}catch(e){console.warn('[ESCALATION_STORE]',e.message);}}

function recordEscalatedGroupForwardMessage(botId,remoteJid,senderPhone,groupJid,sentMsg){if(!sentMsg?.key?.id||!groupJid)return;const store=loadEscalatedGroupForwards();const keys=getEscalationCustomerKeys(botId,remoteJid,senderPhone);const entry={groupJid,key:{remoteJid:sentMsg.key.remoteJid||groupJid,fromMe:true,id:sentMsg.key.id},sentAt:Date.now()};for(const k of keys){if(!Array.isArray(store[k]))store[k]=[];if(!store[k].some(it=>it?.key?.id===entry.key.id))store[k].push(entry);}saveEscalatedGroupForwards();}

function resolveLocalUploadDiskPath(mediaUrl) {
  const clean = String(mediaUrl || '').trim().replace(/\\/g, '/');
  if (!clean) return '';
  const pathMod = require('path');
  const rootDir = pathMod.join(__dirname, '..', '..');
  const uploadsDir = pathMod.join(rootDir, 'uploads');

  if (fs.existsSync(clean)) return clean;

  const relClean = clean.replace(/^\/+/, '');
  const candidate1 = pathMod.join(rootDir, relClean);
  if (fs.existsSync(candidate1)) return candidate1;

  const candidate2 = pathMod.join(uploadsDir, pathMod.basename(relClean));
  if (fs.existsSync(candidate2)) return candidate2;

  return '';
}

async function forwardToConfiguredGroups(opts) {
  const sock = opts?.sock;
  const botId = opts?.botId;
  const cfg = opts?.cfg || {};
  const senderPhone = opts?.senderPhone || '';
  const senderName = opts?.senderName || '';
  const remoteJid = opts?.remoteJid || '';
  const messageText = opts?.messageText || '';
  const reason = opts?.reason || '';
  const isEscalation = Boolean(opts?.isEscalation);
  const rawMsg = opts?.rawMsg || null;
  const isTransferAlert = Boolean(opts?.isTransfer) || /(?:bukti\s*tf|bukti\s*transfer|transfer)/i.test(reason);

  const targets = parseGroupTargets(cfg.group_forward_targets);
  if (!targets.length || !sock) return;

  const richCtx = rawMsg ? extractForwardRichContext(rawMsg) : { directMentions: [], quotedMentions: [], stanzaId: '', participant: '', quotedMessage: null };
  const rawHeader = [
    (isTransferAlert ? '💳 *Notifikasi Bukti Transfer (' : '📩 *Chat Dialihkan ke Admin (') + botId + ')*',
    reason ? '• Keterangan: ' + reason : '',
    '• Nama: ' + (senderName || '-'),
    '• Nomor: ' + (senderPhone || remoteJid),
    senderPhone ? '• Link WA: https://wa.me/' + senderPhone : '',
    '• Pesan:\n' + (messageText || '(Lampiran Media)'),
    '\n🗑️ _Pesan ini akan otomatis ditarik (hapus untuk semua orang) saat antrean di-resume atau Admin membalas chat pelanggan._'
  ].filter(Boolean).join('\n');

  const { text: header, mentionedJid } = extractMentionedJidsAndNormalizeText(
    rawHeader,
    cfg,
    [...richCtx.directMentions, ...richCtx.quotedMentions]
  );

  const diskPath = resolveLocalUploadDiskPath(opts?.mediaUrl || '');
  const hasFile = Boolean(diskPath && fs.existsSync(diskPath));

  for (const te of targets) {
    if (typeof te === 'object' && te && te.enabled === false) continue;
    const targetJid = typeof te === 'string' ? te : te.group_jid;
    const tt = typeof te === 'object' && te
      ? (Array.isArray(te.triggers) && te.triggers.length ? te.triggers : (te.trigger ? [te.trigger] : ['semua']))
      : ['semua'];

    if (!matchesGroupTargetTrigger(tt, { isTransferAlert, isEscalation, reason, messageText })) continue;
    const norm = targetJid.includes('@') ? targetJid : targetJid + '@g.us';
    if (!isTransferAlert && isEscalation && await isTransferOnlyGroup(sock, botId, norm)) continue;

    const { contextQuoteFields } = buildQuotedForwardPayload(norm, remoteJid, null, richCtx);
    const forwardedContext = {
      isForwarded: true,
      forwardingScore: 1,
      ...(mentionedJid.length ? { mentionedJid } : {}),
      ...contextQuoteFields
    };
    const topMentions = mentionedJid.length ? { mentions: mentionedJid } : {};

    try {
      let sent = null;
      if (hasFile && String(opts.mediaType) === 'image') {
        sent = await sock.sendMessage(norm, {
          image: fs.readFileSync(diskPath),
          caption: header,
          ...topMentions,
          contextInfo: forwardedContext
        });
      } else if (hasFile) {
        sent = await sock.sendMessage(norm, {
          document: fs.readFileSync(diskPath),
          mimetype: 'application/pdf',
          fileName: opts.fileName || 'bukti-transfer.pdf',
          caption: header,
          ...topMentions,
          contextInfo: forwardedContext
        });
      } else {
        sent = await sock.sendMessage(norm, {
          text: header,
          ...topMentions,
          contextInfo: forwardedContext
        });
      }

      trackSentBotMessage(sent);
      if (sent?.key?.id && (remoteJid || senderPhone)) {
        recordEscalatedGroupForwardMessage(botId, remoteJid, senderPhone, norm, sent);
      }

      const rawContent = unwrapMessageContent(rawMsg?.message) || {};
      const hasExtraRawMedia = Boolean(
        !hasFile &&
        (rawContent.audioMessage || rawContent.stickerMessage || rawContent.videoMessage || rawContent.contactMessage || rawContent.locationMessage)
      );
      if (hasExtraRawMedia && rawMsg) {
        try {
          const sentRaw = await sock.sendMessage(norm, { forward: rawMsg });
          trackSentBotMessage(sentRaw);
          if (sentRaw?.key?.id && (remoteJid || senderPhone)) {
            recordEscalatedGroupForwardMessage(botId, remoteJid, senderPhone, norm, sentRaw);
          }
        } catch (_) {}
      }
    } catch (e) {
      console.warn('[FORWARD]', e.message);
    }
  }
}

Object.assign(ctx, { sendProductImagesToChat, extractIncomingImageAttachment, extractForwardRichContext, resolveSingleForwardToken, resolveForwardTargetsAndText, buildQuotedForwardPayload, sendNativeForwardedMessage, executeForwardToTargets, extractMessageTextAndMedia, isTransferOnlyGroup, loadEscalatedGroupForwards, saveEscalatedGroupForwards, recordEscalatedGroupForwardMessage, forwardToConfiguredGroups });
module.exports = { sendProductImagesToChat, extractIncomingImageAttachment, extractForwardRichContext, resolveSingleForwardToken, resolveForwardTargetsAndText, buildQuotedForwardPayload, sendNativeForwardedMessage, executeForwardToTargets, extractMessageTextAndMedia, isTransferOnlyGroup, loadEscalatedGroupForwards, saveEscalatedGroupForwards, recordEscalatedGroupForwardMessage, forwardToConfiguredGroups };