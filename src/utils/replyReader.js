// Simpan sebagai: src/utils/replyReader.js
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

function unwrapMessage(message) {
  let m = message;
  while (m) {
    if (m.ephemeralMessage?.message) {
      m = m.ephemeralMessage.message;
    } else if (m.viewOnceMessage?.message) {
      m = m.viewOnceMessage.message;
    } else if (m.viewOnceMessageV2?.message) {
      m = m.viewOnceMessageV2.message;
    } else if (m.viewOnceMessageV2Extension?.message) {
      m = m.viewOnceMessageV2Extension.message;
    } else if (m.documentWithCaptionMessage?.message) {
      m = m.documentWithCaptionMessage.message;
    } else if (m.editedMessage?.message) {
      m = m.editedMessage.message;
    } else {
      break;
    }
  }
  return m || {};
}

function extractTextFromInner(inner) {
  if (!inner) return '';
  return (
    inner.conversation ||
    inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption ||
    inner.documentMessage?.caption ||
    inner.videoMessage?.caption ||
    ''
  ).trim();
}

function getContextInfo(inner) {
  if (!inner) return null;
  return (
    inner.extendedTextMessage?.contextInfo ||
    inner.imageMessage?.contextInfo ||
    inner.documentMessage?.contextInfo ||
    inner.videoMessage?.contextInfo ||
    inner.audioMessage?.contextInfo ||
    inner.stickerMessage?.contextInfo ||
    null
  );
}

function detectMediaInfo(inner) {
  if (!inner) return null;
  if (inner.imageMessage) {
    return {
      mediaType: 'image',
      mimetype: inner.imageMessage.mimetype || 'image/jpeg',
      fileName: 'image.jpg'
    };
  }
  if (inner.documentMessage) {
    return {
      mediaType: 'document',
      mimetype: inner.documentMessage.mimetype || 'application/pdf',
      fileName: inner.documentMessage.fileName || 'dokumen.pdf'
    };
  }
  if (inner.videoMessage) {
    return {
      mediaType: 'video',
      mimetype: inner.videoMessage.mimetype || 'video/mp4',
      fileName: 'video.mp4'
    };
  }
  return null;
}

/**
- Membaca teks & media dari pesan utama maupun pesan yang di-reply (quoted).
 */
async function extractMessageWithReply(msg, sock) {
  const inner = unwrapMessage(msg.message);
  const text = extractTextFromInner(inner);
  const contextInfo = getContextInfo(inner);

  let quotedText = '';
  let hasQuoted = false;
  let media = null;
  let mediaSource = null;

  // 1. Cek media pada pesan utama terlebih dahulu
  const directMediaInfo = detectMediaInfo(inner);
  if (directMediaInfo) {
    try {
      const buffer = await downloadMediaMessage(
        { key: msg.key, message: inner },
        'buffer',
        {},
        { logger: console, reuploadRequest: sock.updateMediaMessage }
      );
      media = { ...directMediaInfo, buffer };
      mediaSource = 'current';
    } catch (err) {
      console.error('[replyReader] Gagal unduh media pesan utama:', err.message);
    }
  }

  // 2. Cek apakah pesan ini me-reply pesan lain (quotedMessage)
  if (contextInfo?.quotedMessage) {
    hasQuoted = true;
    const quotedInner = unwrapMessage(contextInfo.quotedMessage);
    quotedText = extractTextFromInner(quotedInner);

    // Jika pesan utama tidak membawa media, cek media pada pesan yang di-reply
    if (!media) {
      const quotedMediaInfo = detectMediaInfo(quotedInner);
      if (quotedMediaInfo) {
        try {
          const fakeQuotedMsg = {
            key: {
              remoteJid: msg.key.remoteJid,
              fromMe: false,
              id: contextInfo.stanzaId,
              participant: contextInfo.participant
            },
            message: quotedInner
          };
          const buffer = await downloadMediaMessage(
            fakeQuotedMsg,
            'buffer',
            {},
            { logger: console, reuploadRequest: sock.updateMediaMessage }
          );
          media = { ...quotedMediaInfo, buffer };
          mediaSource = 'quoted';
        } catch (err) {
          console.error('[replyReader] Gagal unduh media dari pesan reply:', err.message);
        }
      }
    }
  }

  // Gabungkan konteks teks reply + instruksi balasan untuk diproses AI / bot
  let combinedText = text;
  if (hasQuoted && quotedText) {
    combinedText = text
      ? `[Pesan yang di-reply]:\n${quotedText}\n\n[Instruksi Balasan]:\n${text}`
      : quotedText;
  }

  return {
    text,
    quotedText,
    combinedText,
    hasQuoted,
    quotedStanzaId: contextInfo?.stanzaId || null,
    quotedParticipant: contextInfo?.participant || null,
    media,        // { mediaType, mimetype, fileName, buffer } atau null
    mediaSource   // 'current' | 'quoted' | null
  };
}

module.exports = {
  unwrapMessage,
  extractMessageWithReply
};
