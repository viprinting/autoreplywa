const { MessageMedia } = require('whatsapp-web.js');
const { trackBotSentId } = require('../state');
const { normalizePhoneNumber } = require('../utils/helpers');

const _seenWwebjsIncomingIds = new Set();
const _lidCacheByBot = new Map();
const _lastRawMsgByTarget = new Map();

function markWwebjsIncomingSeen(rawMsg) {
  const mid = (rawMsg && rawMsg.id && (rawMsg.id._serialized || rawMsg.id.id)) || '';
  if (!mid) return false;
  if (_seenWwebjsIncomingIds.has(mid)) return true;
  _seenWwebjsIncomingIds.add(mid);
  if (_seenWwebjsIncomingIds.size > 500) {
    const first = _seenWwebjsIncomingIds.values().next().value;
    _seenWwebjsIncomingIds.delete(first);
  }
  return false;
}

function toWaWebChatId(rawTarget) {
  const target = String(rawTarget || '').trim();
  if (!target) return '';
  if (target.endsWith('@g.us') || target.endsWith('@c.us') || target.endsWith('@lid')) {
    return target;
  }
  if (target.endsWith('@s.whatsapp.net')) {
    const digits = target.split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits ? `${digits}@c.us` : '';
  }
  const norm = normalizePhoneNumber(target);
  return norm ? `${norm}@c.us` : '';
}

function toBaileysJid(chatId) {
  const raw = String(chatId || '').trim();
  if (raw.endsWith('@c.us')) {
    return raw.replace(/@c\.us$/, '@s.whatsapp.net');
  }
  return raw;
}

function rememberLidMapping(botId, resolvedPhoneOrJid, rawLidJid, rawMsg = null) {
  if (!botId) return;
  const lidStr = String(rawLidJid || '').trim();
  const digits = String(resolvedPhoneOrJid || '').replace(/\D/g, '');

  if (rawMsg) {
    if (lidStr) _lastRawMsgByTarget.set(`${botId}:${lidStr}`, rawMsg);
    if (digits) {
      _lastRawMsgByTarget.set(`${botId}:${digits}`, rawMsg);
      _lastRawMsgByTarget.set(`${botId}:${digits}@c.us`, rawMsg);
      _lastRawMsgByTarget.set(`${botId}:${digits}@s.whatsapp.net`, rawMsg);
    }
  }

  if (!lidStr.endsWith('@lid') || !digits) return;
  let botMap = _lidCacheByBot.get(botId);
  if (!botMap) {
    botMap = new Map();
    _lidCacheByBot.set(botId, botMap);
  }
  botMap.set(`${digits}@c.us`, lidStr);
  botMap.set(`${digits}@s.whatsapp.net`, lidStr);
  botMap.set(digits, lidStr);
}

function getAlternativeLidJid(botId, target) {
  const botMap = _lidCacheByBot.get(botId);
  if (!botMap) return '';
  const raw = String(target || '').trim();
  const digits = raw.replace(/\D/g, '');
  return botMap.get(raw) || (digits ? botMap.get(digits) : '') || '';
}

async function resolveWwebjsSenderJid(client, rawMsg, rawId, botId = '') {
  const idStr = String(rawId || '').trim();
  if (!idStr) return '';
  if (idStr.endsWith('@g.us')) return idStr;
  if (idStr.endsWith('@c.us')) {
    const resolved = idStr.replace(/@c\.us$/i, '@s.whatsapp.net');
    if (botId) rememberLidMapping(botId, resolved, '', rawMsg);
    return resolved;
  }
  if (idStr.endsWith('@s.whatsapp.net')) {
    if (botId) rememberLidMapping(botId, idStr, '', rawMsg);
    return idStr;
  }
  if (idStr.endsWith('@lid')) {
    try {
      if (rawMsg && typeof rawMsg.getContact === 'function') {
        const c = await rawMsg.getContact();
        const num = String((c && (c.number || (c.id && c.id.server === 'c.us' && c.id.user))) || '').replace(/\D/g, '');
        if (num && num.length >= 8) {
          const resolved = `${num}@s.whatsapp.net`;
          if (botId) rememberLidMapping(botId, resolved, idStr, rawMsg);
          return resolved;
        }
      }
    } catch (_) {}
    try {
      if (client && typeof client.getContactLidAndPhone === 'function') {
        const res = await client.getContactLidAndPhone([idStr]);
        const item = Array.isArray(res) ? res[0] : null;
        const pn = String((item && (item.pn || item.phone)) || '').replace(/\D/g, '');
        if (pn && pn.length >= 8) {
          const resolved = `${pn}@s.whatsapp.net`;
          if (botId) rememberLidMapping(botId, resolved, idStr, rawMsg);
          return resolved;
        }
      }
    } catch (_) {}
    if (botId) rememberLidMapping(botId, '', idStr, rawMsg);
  }
  return idStr;
}

async function sendWwebjsPayloadSafe(botId, client, primaryChatId, payload, sendOpts = {}, fallbackRawMsg = null) {
  const candidates = [];
  const addCandidate = (id) => {
    const val = String(id || '').trim();
    if (val && !candidates.includes(val)) candidates.push(val);
  };

  addCandidate(primaryChatId);

  const botMap = _lidCacheByBot.get(botId);
  const digits = String(primaryChatId || '').replace(/\D/g, '');
  if (botMap) {
    addCandidate(botMap.get(primaryChatId));
    if (digits) addCandidate(botMap.get(digits));
  }

  const rememberedMsg =
    fallbackRawMsg ||
    _lastRawMsgByTarget.get(`${botId}:${primaryChatId}`) ||
    (digits ? _lastRawMsgByTarget.get(`${botId}:${digits}`) : null);

  const rawFrom = rememberedMsg?.fromMe ? rememberedMsg?.to : rememberedMsg?.from;
  addCandidate(rawFrom);

  if (digits && !String(primaryChatId).endsWith('@g.us')) {
    addCandidate(`${digits}@c.us`);
  }

  if (typeof client.getContactLidAndPhone === 'function' && candidates.length > 0) {
    try {
      await client.getContactLidAndPhone(candidates);
    } catch (_) {}
  }

  let lastErr = null;
  for (const targetId of candidates) {
    try {
      return await client.sendMessage(targetId, payload, sendOpts);
    } catch (err) {
      lastErr = err;
      const errMsg = String(err?.message || err || '');
      if (!/No LID for user|invalid wid|chat not found/i.test(errMsg)) {
        throw err;
      }
      try {
        const chat = await client.getChatById(targetId);
        if (chat && typeof chat.sendMessage === 'function') {
          return await chat.sendMessage(payload, sendOpts);
        }
      } catch (_) {}
    }
  }

  if (rememberedMsg && typeof rememberedMsg.reply === 'function') {
    try {
      return await rememberedMsg.reply(payload, undefined, sendOpts);
    } catch (replyErr) {
      lastErr = replyErr;
    }
  }

  throw lastErr || new Error('Gagal mengirim pesan WhatsApp Web (No LID for user).');
}

async function toBaileysMessageStub(msg, client = null, botId = '') {
  const rawRemote = msg.fromMe ? msg.to : msg.from;
  const resolvedJid = client
    ? await resolveWwebjsSenderJid(client, msg, rawRemote, botId)
    : '';
  const remoteJid = toBaileysJid(resolvedJid || rawRemote);
  const remoteJidAlt = (resolvedJid && rawRemote && resolvedJid !== rawRemote)
    ? toBaileysJid(rawRemote)
    : '';

  if (botId) {
    rememberLidMapping(botId, remoteJid, rawRemote, msg);
  }

  const participant = msg.author ? toBaileysJid(msg.author) : undefined;
  const msgId = msg.id?.id || msg.id?._serialized || `${Date.now()}`;
  const body = String(msg.body || '').trim();

  let downloadedMedia = null;
  if (msg.hasMedia && typeof msg.downloadMedia === 'function') {
    try {
      const rawMedia = await msg.downloadMedia();
      if (rawMedia && rawMedia.data) {
        downloadedMedia = {
          buffer: Buffer.from(rawMedia.data, 'base64'),
          base64: rawMedia.data,
          mimetype: rawMedia.mimetype || msg._data?.mimetype || 'application/octet-stream',
          filename: rawMedia.filename || msg._data?.filename || ''
        };
      }
    } catch (err) {
      console.warn('[WWEBJS] Gagal mengunduh lampiran media masuk:', err.message);
    }
  }

  const messagePayload = {};
  if (msg.hasMedia) {
    const mime = downloadedMedia?.mimetype || msg._data?.mimetype || '';
    const fileName = downloadedMedia?.filename || msg._data?.filename || 'lampiran';

    if (msg.type === 'image' || /^image\//i.test(mime)) {
      messagePayload.imageMessage = {
        caption: body,
        mimetype: mime || 'image/jpeg',
        _buffer: downloadedMedia?.buffer || null
      };
    } else if (msg.type === 'video' || /^video\//i.test(mime)) {
      messagePayload.videoMessage = {
        caption: body,
        mimetype: mime || 'video/mp4',
        _buffer: downloadedMedia?.buffer || null
      };
    } else if (msg.type === 'ptt' || msg.type === 'audio' || /^audio\//i.test(mime)) {
      messagePayload.audioMessage = {
        ptt: msg.type === 'ptt',
        mimetype: mime || 'audio/ogg; codecs=opus',
        _buffer: downloadedMedia?.buffer || null
      };
    } else {
      messagePayload.documentMessage = {
        caption: body,
        fileName,
        mimetype: mime || 'application/pdf',
        _buffer: downloadedMedia?.buffer || null
      };
    }
  } else {
    messagePayload.conversation = body;
  }

  return {
    key: {
      remoteJid,
      ...(remoteJidAlt ? { remoteJidAlt } : {}),
      fromMe: Boolean(msg.fromMe),
      id: msgId,
      ...(participant ? { participant } : {})
    },
    pushName: msg._data?.notifyName || '',
    messageTimestamp: Number(msg.timestamp || Math.floor(Date.now() / 1000)),
    message: messagePayload,
    _wwebjsRaw: msg,
    _wwebjsMedia: downloadedMedia
  };
}

async function downloadIncomingMediaBuffer(msgOrStub) {
  if (!msgOrStub) return null;
  if (Buffer.isBuffer(msgOrStub._wwebjsMedia?.buffer)) {
    return msgOrStub._wwebjsMedia.buffer;
  }
  const inner =
    msgOrStub.message?.imageMessage ||
    msgOrStub.message?.documentMessage ||
    msgOrStub.message?.videoMessage ||
    msgOrStub.message?.audioMessage;
  if (Buffer.isBuffer(inner?._buffer)) {
    return inner._buffer;
  }
  const raw = msgOrStub._wwebjsRaw || msgOrStub;
  if (raw && typeof raw.downloadMedia === 'function') {
    try {
      const m = await raw.downloadMedia();
      if (m && m.data) return Buffer.from(m.data, 'base64');
    } catch (_) {}
  }
  return null;
}

function extractPlainTextFromWaMessage(m) {
  return (
    m?.conversation ||
    m?.extendedTextMessage?.text ||
    m?.imageMessage?.caption ||
    m?.videoMessage?.caption ||
    m?.documentMessage?.caption ||
    ''
  );
}

function createBaileysCompatSock(botId, client, sessionObj, resolveLocalFilePathFn) {
  return {
    get user() {
      const ph = sessionObj?.phone || '';
      return ph ? { id: `${ph}@s.whatsapp.net` } : {};
    },

    async readMessages(keys = []) {
      if (!client || sessionObj.status !== 'connected') return;
      const seenTargets = new Set();
      for (const k of Array.isArray(keys) ? keys : []) {
        const rawJid = String(k?.remoteJid || '').trim();
        if (!rawJid || rawJid === 'status@broadcast') continue;
        const chatId = toWaWebChatId(rawJid);
        if (chatId) seenTargets.add(chatId);
      }
      for (const chatId of seenTargets) {
        try {
          await client.sendSeen(chatId);
        } catch (_) {}
      }
    },

    async sendMessage(rawTarget, content = {}, options = {}) {
      if (!client || sessionObj.status !== 'connected') {
        throw new Error(`Sesi WhatsApp Web "${botId}" belum terhubung.`);
      }
      const chatId = toWaWebChatId(rawTarget);
      if (!chatId) throw new Error('Target chat tidak valid.');

      if (content && content.delete) {
        const delId = content.delete.id || '';
        if (delId) {
          try {
            const chat = await client.getChatById(chatId);
            const msgs = await chat.fetchMessages({ limit: 30 });
            const targetMsg = msgs.find(
              (m) => m?.id?.id === delId || m?.id?._serialized === delId
            );
            if (targetMsg) await targetMsg.delete(true);
          } catch (_) {}
        }
        return null;
      }

      if (content && content.forward) {
        const rawFwd = content.forward._wwebjsRaw || content.forward;
        if (rawFwd && typeof rawFwd.forward === 'function') {
          await rawFwd.forward(chatId);
        }
        return {
          key: { id: `fwd_${Date.now()}`, remoteJid: toBaileysJid(chatId), fromMe: true },
          message: { conversation: '[Pesan Diteruskan]' }
        };
      }

      const sendOpts = {};
      if (Array.isArray(options.mentions) && options.mentions.length > 0) {
        sendOpts.mentions = options.mentions.map((m) => toWaWebChatId(m)).filter(Boolean);
      }
      const quotedSerialized =
        options.quoted?._wwebjsRaw?.id?._serialized || options.quoted?.id?._serialized;
      if (quotedSerialized) {
        sendOpts.quotedMessageId = quotedSerialized;
      }

      if (content && (content.image || content.document || content.video)) {
        const isDoc = Boolean(content.document);
        const mediaSrc = content.image || content.document || content.video;
        const mime =
          content.mimetype ||
          (content.image ? 'image/jpeg' : content.video ? 'video/mp4' : 'application/pdf');
        const fileName = content.fileName || (isDoc ? 'dokumen.pdf' : 'media');
        let mediaObj = null;

        if (Buffer.isBuffer(mediaSrc)) {
          mediaObj = new MessageMedia(mime, mediaSrc.toString('base64'), fileName);
        } else if (mediaSrc && typeof mediaSrc === 'object' && mediaSrc.url) {
          const absPath = typeof resolveLocalFilePathFn === 'function'
            ? resolveLocalFilePathFn(mediaSrc.url)
            : '';
          mediaObj = absPath
            ? MessageMedia.fromFilePath(absPath)
            : await MessageMedia.fromUrl(mediaSrc.url, { unsafeMime: true });
        }

        if (!mediaObj) throw new Error('Media tidak ditemukan untuk dikirim.');
        if (content.caption) sendOpts.caption = content.caption;
        if (isDoc) sendOpts.sendMediaAsDocument = true;

        const sentMedia = await sendWwebjsPayloadSafe(
          botId,
          client,
          chatId,
          mediaObj,
          sendOpts,
          options?.quoted?._wwebjsRaw || null
        );
        const mediaMsgId = sentMedia?.id?.id || sentMedia?.id?._serialized || `${Date.now()}`;
        trackBotSentId(mediaMsgId);
        return {
          key: { id: mediaMsgId, remoteJid: toBaileysJid(chatId), fromMe: true },
          message: { conversation: content.caption || `[Media: ${fileName}]` }
        };
      }

      const textBody = typeof content === 'string' ? content : String(content?.text || '');
      if (!textBody) return null;

      const sent = await sendWwebjsPayloadSafe(
        botId,
        client,
        chatId,
        textBody,
        sendOpts,
        options?.quoted?._wwebjsRaw || null
      );
      const msgId = sent?.id?.id || sent?.id?._serialized || `${Date.now()}`;
      trackBotSentId(msgId);
      return {
        key: { id: msgId, remoteJid: toBaileysJid(chatId), fromMe: true },
        message: { conversation: textBody }
      };
    },

    async groupMetadata(groupJid) {
      const { getGroupMetadataCached } = require('./wwebjsMessaging');
      return getGroupMetadataCached(botId, groupJid);
    },

    async updateMediaMessage() {}
  };
}

module.exports = {
  markWwebjsIncomingSeen,
  toWaWebChatId,
  toBaileysJid,
  rememberLidMapping,
  getAlternativeLidJid,
  resolveWwebjsSenderJid,
  sendWwebjsPayloadSafe,
  toBaileysMessageStub,
  downloadIncomingMediaBuffer,
  extractPlainTextFromWaMessage,
  createBaileysCompatSock
};
