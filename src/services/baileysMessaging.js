const fs = require('fs');
const path = require('path');

const dbStore = require('../../database');
const {
  PUBLIC_DIR,
  sessions,
  sentBotMessagesHistory,
  deletedBotMessageIds,
  trackBotSentId,
  recordBotSentMessage,
  markBotMessageDeleted,
  rememberSentProto,
  getCanonicalSenderKey,
  consumeUnreadCustomerKeys
} = require('../state');
const { appendBotFooterIfEnabled } = require('../utils/helpers');
const { resolveTargetJid, getAlternativeLidJid } = require('./baileysHelpers');
const { recordOutgoingMessageIdInDb } = require('./baileysReceiptTracker');

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.zip': 'application/zip'
};

function detectMimeType(fileName, explicitMime = '') {
  const cleanMime = String(explicitMime || '').trim();
  if (cleanMime) return cleanMime;
  const ext = path.extname(String(fileName || '')).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

async function sendWithLidFallback(botId, sock, targetJid, payload, sendOptions) {
  try {
    return await sock.sendMessage(targetJid, payload, sendOptions);
  } catch (err) {
    const altLid = getAlternativeLidJid(botId, targetJid);
    if (altLid && altLid !== targetJid) {
      return await sock.sendMessage(altLid, payload, sendOptions);
    }
    throw err;
  }
}

async function sendBotText(botId, rawTarget, text, options = {}) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').sendBotText(botId, rawTarget, text, options);
  }
  if (!session?.sock) {
    throw new Error(`Sesi WhatsApp akun "${botId}" belum terhubung.`);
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

  if (!finalText) {
    throw new Error('Isi pesan teks tidak boleh kosong.');
  }

  const targetJid = resolveTargetJid(botId, rawTarget);
  if (!targetJid) {
    throw new Error('Nomor atau JID tujuan tidak valid.');
  }

  const payload = { text: finalText };
  if (Array.isArray(options.mentions) && options.mentions.length > 0) {
    payload.mentions = options.mentions;
  }

  const isGroupTarget = String(targetJid || '').endsWith('@g.us');
  const adminDigitsList = String(cfg.admin_numbers || '')
    .split(/[\n,;]+/)
    .map((s) => s.replace(/\D/g, '').replace(/^0+/, '62'))
    .filter(Boolean);
  const targetDigits = String(targetJid || '').split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^0+/, '62');
  const isAdminTarget = Boolean(options.isAdminContext) || (Boolean(targetDigits) && adminDigitsList.includes(targetDigits));
  const allowQuoted = isGroupTarget || isAdminTarget || Boolean(options.forceQuoted);

  const sendOptions = {};
  if (options.quotedMsg && allowQuoted) {
    sendOptions.quoted = options.quotedMsg;
  } else if (options.quotedMessageId && allowQuoted) {
    sendOptions.quoted = {
      key: {
        remoteJid: targetJid,
        fromMe: Boolean(options.quotedFromMe),
        id: String(options.quotedMessageId).trim()
      },
      message: {
        conversation: String(options.quotedText || ' ').trim() || ' '
      }
    };
  }

  const sentMsg = await sendWithLidFallback(botId, session.sock, targetJid, payload, sendOptions);
  const msgId = sentMsg?.key?.id;
  if (msgId) {
    const finalJid = sentMsg.key.remoteJid || targetJid;
    trackBotSentId(msgId);
    rememberSentProto(sentMsg);
    recordBotSentMessage(botId, sentMsg, finalJid, options.targetLabel || targetJid, finalText);
    recordOutgoingMessageIdInDb(botId, finalJid, msgId);
  }

  return sentMsg;
}

async function sendBotMedia(botId, rawTarget, mediaInput = {}, options = {}) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').sendBotMedia(botId, rawTarget, mediaInput, options);
  }
  if (!session?.sock) {
    throw new Error(`Sesi WhatsApp akun "${botId}" belum terhubung.`);
  }

  const targetJid = resolveTargetJid(botId, rawTarget);
  if (!targetJid) {
    throw new Error('Nomor atau JID tujuan tidak valid.');
  }

  const cfg = options.cfg || dbStore.getAccountConfig(botId) || {};
  const caption = mediaInput.caption
    ? appendBotFooterIfEnabled(mediaInput.caption, cfg, {
        isAdminContext: options.isAdminContext,
        skipFooter: options.skipFooter
      })
    : '';

  let mediaBuffer = mediaInput.buffer || null;
  let fileName = String(mediaInput.fileName || '').trim();

  if (!mediaBuffer && mediaInput.mediaUrl) {
    const rel = String(mediaInput.mediaUrl).replace(/^\/+/, '');
    const absPath = path.resolve(PUBLIC_DIR, rel);
    if (fs.existsSync(absPath)) {
      mediaBuffer = fs.readFileSync(absPath);
      if (!fileName) fileName = path.basename(absPath);
    }
  }

  if (!mediaBuffer) {
    throw new Error('File media atau buffer tidak ditemukan.');
  }

  const mimeType = detectMimeType(fileName, mediaInput.mimeType);
  const isImage =
    mediaInput.mediaType === 'image' ||
    /^image\//i.test(mimeType) ||
    /\.(jpg|jpeg|png|webp|gif)$/i.test(fileName);
  const isVideo =
    mediaInput.mediaType === 'video' ||
    /^video\//i.test(mimeType) ||
    /\.(mp4|mov|mkv)$/i.test(fileName);

  let msgPayload;
  if (isImage) {
    msgPayload = {
      image: mediaBuffer,
      caption: caption || undefined,
      mimetype: mimeType === 'application/octet-stream' ? 'image/jpeg' : mimeType
    };
  } else if (isVideo) {
    msgPayload = {
      video: mediaBuffer,
      caption: caption || undefined,
      mimetype: mimeType === 'application/octet-stream' ? 'video/mp4' : mimeType
    };
  } else {
    msgPayload = {
      document: mediaBuffer,
      mimetype: mimeType === 'application/octet-stream' ? 'application/pdf' : mimeType,
      fileName: fileName || 'dokumen.pdf',
      caption: caption || undefined
    };
  }

  const isGroupMediaTarget = String(targetJid || '').endsWith('@g.us');
  const adminMediaDigits = String(cfg.admin_numbers || '')
    .split(/[\n,;]+/)
    .map((s) => s.replace(/\D/g, '').replace(/^0+/, '62'))
    .filter(Boolean);
  const targetMediaDigits = String(targetJid || '').split('@')[0].split(':')[0].replace(/\D/g, '').replace(/^0+/, '62');
  const isAdminMediaTarget = Boolean(options.isAdminContext) || (Boolean(targetMediaDigits) && adminMediaDigits.includes(targetMediaDigits));
  const allowMediaQuoted = isGroupMediaTarget || isAdminMediaTarget;

  const sendOptions = {
    quoted: (options.quotedMsg && allowMediaQuoted) ? options.quotedMsg : undefined
  };

  const sentMsg = await sendWithLidFallback(botId, session.sock, targetJid, msgPayload, sendOptions);
  const msgId = sentMsg?.key?.id;
  if (msgId) {
    const finalJid = sentMsg.key.remoteJid || targetJid;
    trackBotSentId(msgId);
    rememberSentProto(sentMsg);
    recordBotSentMessage(
      botId,
      sentMsg,
      finalJid,
      options.targetLabel || targetJid,
      caption || `[Media: ${fileName || 'Lampiran'}]`
    );
    recordOutgoingMessageIdInDb(botId, finalJid, msgId);
  }

  return sentMsg;
}

async function markCustomerMessagesRead(botId, senderNumber, remoteJid, extraKeys = []) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').markCustomerMessagesRead(botId, senderNumber, remoteJid);
  }
  if (!session?.sock) return;

  const canonicalId = getCanonicalSenderKey(senderNumber, remoteJid);
  const keys = consumeUnreadCustomerKeys(botId, canonicalId, extraKeys);
  if (!keys.length) return;

  try {
    await session.sock.readMessages(keys);
  } catch (_) {}
}

function startTypingIndicator(botId, rawTarget, minDurationMs = 1000) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').startTypingIndicator(botId, rawTarget);
  }
  const jid = resolveTargetJid(botId, rawTarget);
  if (!session?.sock || !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) {
    return async () => {};
  }

  let stopped = false;
  let typingStartedAt = Date.now();

  const pulse = async () => {
    if (stopped || !session?.sock) return;
    try {
      await session.sock.sendPresenceUpdate('composing', jid);
    } catch (_) {}
  };

  const startPromise = (async () => {
    if (typeof session.sock.presenceSubscribe === 'function') {
      try {
        await session.sock.presenceSubscribe(jid);
      } catch (_) {}
    }
    if (stopped) return;
    typingStartedAt = Date.now();
    await pulse();
  })();

  const iv = setInterval(() => {
    pulse();
  }, 3500);
  const maxTimer = setTimeout(() => {
    stopped = true;
    clearInterval(iv);
  }, 45000);

  return async () => {
    if (stopped) return;
    await startPromise.catch(() => {});
    const wait = minDurationMs - (Date.now() - typingStartedAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    stopped = true;
    clearInterval(iv);
    clearTimeout(maxTimer);
    if (session?.sock) {
      await session.sock.sendPresenceUpdate('paused', jid).catch(() => {});
    }
  };
}

async function sendTypingIndicator(botId, targetJid, durationMs = 1200) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').sendTypingIndicator(botId, targetJid, durationMs);
  }
  if (!session?.sock || !targetJid) return;

  try {
    await session.sock.sendPresenceUpdate('composing', targetJid);
    await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(durationMs, 400), 4000)));
    await session.sock.sendPresenceUpdate('paused', targetJid);
  } catch (_) {}
}

async function revokeBotMessageById(botId, targetJidOrMsgId = '', maybeMsgId = '') {
  const hasExplicitJid = arguments.length >= 3 && String(maybeMsgId || '').trim() !== '';
  const explicitJid = hasExplicitJid ? resolveTargetJid(botId, targetJidOrMsgId) : '';
  const targetMsgId = String(hasExplicitJid ? maybeMsgId : targetJidOrMsgId || '').trim();

  const session = sessions.get(botId);
  if (session?.client) {
    const history = sentBotMessagesHistory.get(botId) || [];
    const item = targetMsgId
      ? history.find((h) => h.id === targetMsgId && !deletedBotMessageIds.has(h.id))
      : history.find((h) => !deletedBotMessageIds.has(h.id));
    const finalJid = explicitJid || item?.targetJid || '';
    const finalId = targetMsgId || item?.id || '';
    if (!finalJid || !finalId) {
      return { ok: false, error: 'Tidak ada pesan terbaru yang dapat ditarik.' };
    }
    const res = await require('./wwebjsMessaging').revokeBotMessageById(botId, finalJid, finalId);
    if (res?.ok) markBotMessageDeleted(finalId);
    return res;
  }
  if (!session?.sock) {
    return { ok: false, error: 'Sesi WhatsApp belum terhubung.' };
  }

  const history = sentBotMessagesHistory.get(botId) || [];
  const item = targetMsgId
    ? history.find((h) => h.id === targetMsgId && !deletedBotMessageIds.has(h.id))
    : history.find((h) => !deletedBotMessageIds.has(h.id));

  const deleteJid = item?.targetJid || explicitJid;
  const deleteId = item?.id || targetMsgId;
  const deleteKey = item?.key || (deleteJid && deleteId ? { remoteJid: deleteJid, fromMe: true, id: deleteId } : null);

  if (!deleteJid || !deleteKey) {
    return { ok: false, error: 'Pesan tidak ditemukan atau ID pesan kosong.' };
  }

  try {
    await session.sock.sendMessage(deleteJid, { delete: deleteKey });
    if (deleteId) markBotMessageDeleted(deleteId);
    return {
      ok: true,
      deletedId: deleteId,
      targetLabel: item?.targetLabel || deleteJid,
      preview: item?.preview || ''
    };
  } catch (err) {
    return { ok: false, error: err.message || 'Gagal menghapus pesan di WhatsApp.' };
  }
}

async function forwardBotMessage(botId, rawTarget, payload = {}, options = {}) {
  const session = sessions.get(botId);
  if (session?.client) {
    return require('./wwebjsMessaging').forwardBotMessage(botId, rawTarget, payload, options);
  }
  if (!session?.sock) {
    throw new Error(`Sesi WhatsApp akun "${botId}" belum terhubung.`);
  }

  const targetJid = resolveTargetJid(botId, rawTarget);
  if (!targetJid) {
    throw new Error('Nomor atau JID tujuan teruskan tidak valid.');
  }

  if (payload.mediaUrl) {
    return sendBotMedia(
      botId,
      targetJid,
      {
        mediaUrl: payload.mediaUrl,
        fileName: payload.fileName || '',
        caption: String(payload.caption || payload.text || '').trim()
      },
      { skipFooter: true, targetLabel: options.targetLabel || targetJid }
    );
  }

  const text = String(payload.text || payload.caption || '').trim();
  if (!text) {
    throw new Error('Isi pesan yang akan diteruskan tidak boleh kosong.');
  }

  const msgPayload = {
    text,
    contextInfo: {
      isForwarded: true,
      forwardingScore: 1
    }
  };

  const sentMsg = await sendWithLidFallback(botId, session.sock, targetJid, msgPayload, {});
  const msgId = sentMsg?.key?.id;
  if (msgId) {
    const finalJid = sentMsg.key.remoteJid || targetJid;
    trackBotSentId(msgId);
    rememberSentProto(sentMsg);
    recordBotSentMessage(botId, sentMsg, finalJid, options.targetLabel || targetJid, text);
    recordOutgoingMessageIdInDb(botId, finalJid, msgId);
  }
  return sentMsg;
}

module.exports = {
  sendBotText,
  sendBotMedia,
  markCustomerMessagesRead,
  startTypingIndicator,
  sendTypingIndicator,
  revokeBotMessageById,
  forwardBotMessage
};