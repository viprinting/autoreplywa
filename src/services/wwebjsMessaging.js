const { recordOutgoingMessageIdInDb } = require('./baileysReceiptTracker');
const fs = require('fs');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');

const dbStore = require('../../database');
const {
  PUBLIC_DIR,
  UPLOADS_DIR,
  sessions,
  trackBotSentId,
  recordBotSentMessage
} = require('../state');
const { appendBotFooterIfEnabled } = require('../utils/helpers');
const {
  toWaWebChatId,
  toBaileysJid,
  sendWwebjsPayloadSafe
} = require('./wwebjsBridge');

function resolveLocalFilePath(mediaUrl) {
  const rel = String(mediaUrl || '').replace(/^\/+/, '');
  if (!rel) return '';
  const candidates = [];
  if (UPLOADS_DIR) {
    const cleanUploadRel = rel.replace(/^uploads[\\/]+/i, '');
    candidates.push(path.resolve(UPLOADS_DIR, cleanUploadRel));
  }
  if (PUBLIC_DIR) {
    candidates.push(path.resolve(PUBLIC_DIR, rel));
  }
  candidates.push(path.resolve(process.cwd(), rel));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch (_) {}
  }
  return '';
}

async function sendBotText(botId, rawTarget, text, options = {}) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') {
    throw new Error(`Sesi WhatsApp Web "${botId}" belum terhubung.`);
  }

  const cfg = options.cfg || dbStore.getAccountConfig(botId) || {};
  const sanitizedText = String(text || '')
    .replace(/\[SKIP_ADMIN_MODE\]/gi, '')
    .replace(/\[?\s*Dialihkan ke Admin[^\]]*\]?/gi, '')
    .trim();
  if (!sanitizedText) return null;

  const finalText = appendBotFooterIfEnabled(sanitizedText, cfg, {
    isAdminContext: options.isAdminContext,
    skipFooter: options.skipFooter
  });

  const chatId = toWaWebChatId(rawTarget);
  if (!chatId) throw new Error('Nomor tujuan tidak valid.');

  const sendOpts = {};
  if (Array.isArray(options.mentions) && options.mentions.length > 0) {
    sendOpts.mentions = options.mentions
      .map((m) => toWaWebChatId(m))
      .filter(Boolean);
  }
  let rawQuotedObj = options.quotedMsg?._wwebjsRaw || null;
  let quotedSerialized =
    rawQuotedObj?.id?._serialized ||
    options.quotedMsg?.id?._serialized ||
    String(options.quotedMessageId || '').trim();

  if (quotedSerialized && !quotedSerialized.includes('_')) {
    try {
      const chatObj = await session.client.getChatById(chatId);
      const recentMsgs = await chatObj.fetchMessages({ limit: 80 });
      const foundQuoted = recentMsgs.find(
        (m) => m?.id?.id === quotedSerialized || m?.id?._serialized === quotedSerialized
      );
      if (foundQuoted) {
        rawQuotedObj = foundQuoted;
        quotedSerialized = foundQuoted.id?._serialized || quotedSerialized;
      }
    } catch (_) {}
  }

  if (quotedSerialized) {
    sendOpts.quotedMessageId = quotedSerialized;
  }

  const sent = await sendWwebjsPayloadSafe(
    botId,
    session.client,
    chatId,
    finalText,
    sendOpts,
    rawQuotedObj
  );
  const msgId = sent?.id?.id || sent?.id?._serialized || `${Date.now()}`;
  const fakeBaileysMsg = {
    key: { id: msgId, remoteJid: toBaileysJid(chatId), fromMe: true },
    message: { conversation: finalText }
  };

  trackBotSentId(msgId);
  recordBotSentMessage(botId, fakeBaileysMsg, toBaileysJid(chatId), options.targetLabel || chatId, finalText);
  
    // [WWEBJS-RECEIPT-ID-PATCH]
    try {
      const _wIds = [sent?.id?._serialized, sent?.id?.id, msgId].filter(Boolean);
      if (_wIds.length) recordOutgoingMessageIdInDb(botId, finalJid || targetJid, _wIds);
    } catch (_) {}
return fakeBaileysMsg;
}

async function sendBotMedia(botId, rawTarget, mediaInput = {}, options = {}) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') {
    throw new Error(`Sesi WhatsApp Web "${botId}" belum terhubung.`);
  }

  const chatId = toWaWebChatId(rawTarget);
  if (!chatId) throw new Error('Nomor tujuan tidak valid.');

  const cfg = options.cfg || dbStore.getAccountConfig(botId) || {};
  const rawCaption = mediaInput.caption || mediaInput.text || '';
  const caption = rawCaption
    ? appendBotFooterIfEnabled(rawCaption, cfg, {
        isAdminContext: options.isAdminContext,
        skipFooter: options.skipFooter
      })
    : '';

  const rawForwardObj =
    mediaInput.forward?._wwebjsRaw ||
    (typeof mediaInput.forward?.forward === 'function' ? mediaInput.forward : null);
  if (rawForwardObj && typeof rawForwardObj.forward === 'function') {
    await rawForwardObj.forward(chatId);
    if (caption) {
      await sendBotText(botId, chatId, caption, { cfg, skipFooter: true, targetLabel: options.targetLabel });
    }
    const msgId = `fwd_${Date.now()}`;
    const fakeBaileysMsg = {
      key: { id: msgId, remoteJid: toBaileysJid(chatId), fromMe: true },
      message: { conversation: caption || '[Terusan Media]' }
    };
    trackBotSentId(msgId);
    recordBotSentMessage(botId, fakeBaileysMsg, toBaileysJid(chatId), options.targetLabel || chatId, caption || '[Terusan Media]');
    
    // [WWEBJS-RECEIPT-ID-PATCH]
    try {
      const _wIds = [sent?.id?._serialized, sent?.id?.id, msgId].filter(Boolean);
      if (_wIds.length) recordOutgoingMessageIdInDb(botId, finalJid || targetJid, _wIds);
    } catch (_) {}
return fakeBaileysMsg;
  }

  let mediaObj = null;
  const rawBuffer =
    (Buffer.isBuffer(mediaInput.buffer) && mediaInput.buffer) ||
    (Buffer.isBuffer(mediaInput.image) && mediaInput.image) ||
    (Buffer.isBuffer(mediaInput.document) && mediaInput.document) ||
    (Buffer.isBuffer(mediaInput.video) && mediaInput.video) ||
    null;

  const rawBase64 = String(mediaInput.base64Data || mediaInput.base64 || '')
    .replace(/^data:[^;]+;base64,/, '')
    .trim();
  const defaultMime = Buffer.isBuffer(mediaInput.image)
    ? 'image/jpeg'
    : Buffer.isBuffer(mediaInput.document)
      ? 'application/pdf'
      : 'application/octet-stream';
  const mime = String(mediaInput.mimeType || mediaInput.mimetype || defaultMime).trim();
  const fileName = String(mediaInput.fileName || mediaInput.filename || 'lampiran').trim();

  if (rawBuffer) {
    mediaObj = new MessageMedia(mime, rawBuffer.toString('base64'), fileName);
  } else if (rawBase64) {
    mediaObj = new MessageMedia(mime, rawBase64, fileName);
  } else if (mediaInput.mediaUrl || mediaInput.url) {
    const rawUrl = String(mediaInput.mediaUrl || mediaInput.url).trim();
    const absPath = resolveLocalFilePath(rawUrl);
    if (absPath) {
      mediaObj = MessageMedia.fromFilePath(absPath);
    } else if (/^https?:\/\//i.test(rawUrl)) {
      mediaObj = await MessageMedia.fromUrl(rawUrl, { unsafeMime: true });
    }
  }

  if (!mediaObj) {
    throw new Error('File media atau buffer tidak ditemukan untuk diteruskan.');
  }

  const sendOpts = {
    caption: caption || undefined,
    sendMediaAsDocument: Boolean(
      mediaInput.sendAsDocument ||
      (!/^image\//i.test(mediaObj.mimetype || mime) && !/^video\//i.test(mediaObj.mimetype || mime))
    )
  };
  if (Array.isArray(options.mentions) && options.mentions.length > 0) {
    sendOpts.mentions = options.mentions.map((m) => toWaWebChatId(m)).filter(Boolean);
  }

  const sent = await sendWwebjsPayloadSafe(botId, session.client, chatId, mediaObj, sendOpts);
  const msgId = sent?.id?.id || sent?.id?._serialized || `${Date.now()}`;
  const fakeBaileysMsg = {
    key: { id: msgId, remoteJid: toBaileysJid(chatId), fromMe: true },
    message: { conversation: caption || `[Media: ${fileName}]` }
  };

  trackBotSentId(msgId);
  recordBotSentMessage(botId, fakeBaileysMsg, toBaileysJid(chatId), options.targetLabel || chatId, caption || `[Media: ${fileName}]`);
  
    // [WWEBJS-RECEIPT-ID-PATCH]
    try {
      const _wIds = [sent?.id?._serialized, sent?.id?.id, msgId].filter(Boolean);
      if (_wIds.length) recordOutgoingMessageIdInDb(botId, finalJid || targetJid, _wIds);
    } catch (_) {}
return fakeBaileysMsg;
}

async function markCustomerMessagesRead(botId, senderNumber, remoteJid) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') return;
  try {
    const chatId = toWaWebChatId(remoteJid || senderNumber);
    if (chatId) await session.client.sendSeen(chatId);
  } catch (_) {}
}

function startTypingIndicator(botId, rawTarget) {
  const session = sessions.get(botId);
  const chatId = toWaWebChatId(rawTarget);
  if (!session?.client || session.status !== 'connected' || !chatId) return async () => {};

  let chatRef = null;
  session.client.getChatById(chatId).then((c) => {
    chatRef = c;
    return c.sendStateTyping();
  }).catch(() => {});

  return async () => {
    try {
      if (chatRef) await chatRef.clearState();
    } catch (_) {}
  };
}

async function sendTypingIndicator(botId, targetJid, durationMs = 1200) {
  const stop = startTypingIndicator(botId, targetJid);
  await new Promise((r) => setTimeout(r, Math.min(Math.max(durationMs, 400), 4000)));
  await stop();
}

async function listJoinedGroups(botId) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') return [];
  try {
    const chats = await session.client.getChats();
    return chats
      .filter((c) => c.isGroup)
      .map((g) => ({
        jid: g.id._serialized,
        subject: g.name || g.id._serialized,
        participantsCount: Array.isArray(g.participants) ? g.participants.length : 0
      }));
  } catch (_) {
    return [];
  }
}

async function getGroupMetadataCached(botId, groupJid) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') return null;
  try {
    const chat = await session.client.getChatById(groupJid);
    return {
      subject: chat?.name || groupJid,
      participants: Array.isArray(chat?.participants) ? chat.participants : [],
      fetchedAt: Date.now()
    };
  } catch (_) {
    return null;
  }
}

async function revokeBotMessageById(botId, targetJid, messageId) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') {
    return { ok: false, error: 'Sesi WhatsApp Web belum terhubung.' };
  }
  const chatId = toWaWebChatId(targetJid);
  const delId = String(messageId || '').trim();
  if (!chatId || !delId) {
    return { ok: false, error: 'Target chat atau ID pesan tidak valid.' };
  }
  try {
    const chat = await session.client.getChatById(chatId);
    const msgs = await chat.fetchMessages({ limit: 80 });
    const targetMsg = msgs.find(
      (m) => m?.id?.id === delId || m?.id?._serialized === delId
    );
    if (!targetMsg) {
      return { ok: false, error: 'Pesan tidak ditemukan dalam riwayat chat terbaru.' };
    }
    await targetMsg.delete(true);
    return { ok: true, deletedId: delId };
  } catch (err) {
    return { ok: false, error: err?.message || 'Gagal menarik pesan WhatsApp Web.' };
  }
}

async function forwardBotMessage(botId, rawTarget, payload = {}, options = {}) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') {
    throw new Error(`Sesi WhatsApp Web "${botId}" belum terhubung.`);
  }
  const destChatId = toWaWebChatId(rawTarget);
  if (!destChatId) throw new Error('Nomor atau JID tujuan teruskan tidak valid.');

  const sourceChatId = toWaWebChatId(payload.sourceJid || '');
  const sourceMsgId = String(payload.sourceMessageId || '').trim();
  if (sourceChatId && sourceMsgId) {
    try {
      const srcChat = await session.client.getChatById(sourceChatId);
      const msgs = await srcChat.fetchMessages({ limit: 80 });
      const found = msgs.find(
        (m) => m?.id?.id === sourceMsgId || m?.id?._serialized === sourceMsgId
      );
      if (found && typeof found.forward === 'function') {
        await found.forward(destChatId);
        const msgId = `fwd_${Date.now()}`;
        const preview = String(payload.text || payload.caption || '[Pesan Diteruskan]').trim();
        const fakeBaileysMsg = {
          key: { id: msgId, remoteJid: toBaileysJid(destChatId), fromMe: true },
          message: { conversation: preview }
        };
        trackBotSentId(msgId);
        recordBotSentMessage(botId, fakeBaileysMsg, toBaileysJid(destChatId), options.targetLabel || destChatId, preview);
        return fakeBaileysMsg;
      }
    } catch (_) {}
  }

  if (payload.mediaUrl) {
    return sendBotMedia(
      botId,
      destChatId,
      {
        mediaUrl: payload.mediaUrl,
        fileName: payload.fileName || '',
        caption: String(payload.caption || payload.text || '').trim()
      },
      { skipFooter: true, targetLabel: options.targetLabel || destChatId }
    );
  }

  const text = String(payload.text || payload.caption || '').trim();
  if (!text) throw new Error('Isi pesan yang akan diteruskan kosong.');
  return sendBotText(botId, destChatId, text, {
    skipFooter: true,
    targetLabel: options.targetLabel || destChatId
  });
}

async function syncDeviceContactsForAccount(botId) {
  const session = sessions.get(botId);
  if (!session?.client || session.status !== 'connected') {
    return { ok: false, connected: false, syncedCount: 0, message: 'Sesi WhatsApp Web belum terhubung.' };
  }
  try {
    const contactByPhone = new Map();
    const collectEntry = (rawPhone, rawName, rawPushName, isSaved) => {
      const digits = String(rawPhone || '').split('@')[0].split(':')[0].replace(/\D/g, '');
      if (!digits || digits.length < 8 || digits.length > 15) return;
      const cleanName = String(rawName || '').trim();
      const cleanPush = String(rawPushName || '').trim();
      if (!isSaved && !cleanName && !cleanPush) return;

      const prev = contactByPhone.get(digits);
      if (!prev) {
        contactByPhone.set(digits, {
          id: `${digits}@s.whatsapp.net`,
          phone: digits,
          name: cleanName,
          notify: cleanPush,
          source: isSaved || cleanName ? 'device_contact' : 'whatsapp_sync'
        });
      } else {
        if (cleanName && !prev.name) prev.name = cleanName;
        if (cleanPush && !prev.notify) prev.notify = cleanPush;
        if (isSaved || cleanName) prev.source = 'device_contact';
      }
    };

    try {
      const contacts = await session.client.getContacts();
      for (const c of Array.isArray(contacts) ? contacts : []) {
        if (!c || c.isGroup) continue;
        const serialized = String(c.id?._serialized || '');
        if (serialized.endsWith('@g.us') || serialized.endsWith('@lid') || serialized === 'status@broadcast') continue;
        const phoneCandidate = c.number || (c.id?.server === 'c.us' ? c.id.user : '');
        collectEntry(
          phoneCandidate,
          c.name || c.verifiedName || '',
          c.pushname || '',
          Boolean(c.isMyContact || c.name)
        );
      }
    } catch (_) {}

    if (session.client.pupPage) {
      try {
        const storeContacts = await session.client.pupPage.evaluate(() => {
          if (!window.Store?.Contact?.getModelsArray) return [];
          const out = [];
          for (const m of window.Store.Contact.getModelsArray()) {
            const sid = String(m?.id?._serialized || '');
            if (!sid || !sid.endsWith('@c.us') || m.isGroup) continue;
            out.push({
              user: String(m.id?.user || ''),
              name: String(m.name || m.verifiedName || '').trim(),
              pushname: String(m.pushname || '').trim(),
              isMyContact: Boolean(m.isMyContact)
            });
          }
          return out;
        });
        for (const sc of Array.isArray(storeContacts) ? storeContacts : []) {
          collectEntry(sc.user, sc.name, sc.pushname, Boolean(sc.isMyContact || sc.name));
        }
      } catch (_) {}
    }

    const mapped = Array.from(contactByPhone.values());
    let count = 0;
    if (mapped.length > 0 && typeof dbStore.upsertSyncedContacts === 'function') {
      count = dbStore.upsertSyncedContacts(botId, mapped);
    }
    return {
      ok: true,
      connected: true,
      syncedCount: count,
      totalFetched: mapped.length,
      message: `Berhasil menyinkronkan ${count} kontak perangkat.`
    };
  } catch (err) {
    return { ok: false, connected: true, syncedCount: 0, message: err.message };
  }
}

module.exports = {
  resolveLocalFilePath,
  sendBotText,
  sendBotMedia,
  markCustomerMessagesRead,
  startTypingIndicator,
  sendTypingIndicator,
  listJoinedGroups,
  getGroupMetadataCached,
  revokeBotMessageById,
  forwardBotMessage,
  syncDeviceContactsForAccount
};
