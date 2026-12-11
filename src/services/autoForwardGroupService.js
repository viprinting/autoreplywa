const fs = require('fs');
const path = require('path');

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (_) {}

const ROOT_DIR = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'auto-forward-groups.json');

const sentForwardIds = new Set();
const groupNameCache = new Map();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return { rules: [] };
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8') || '{}');
    if (!Array.isArray(parsed.rules)) parsed.rules = [];
    return parsed;
  } catch (_) {
    return { rules: [] };
  }
}

function writeConfig(data) {
  ensureDataDir();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function phoneToJid(phone) {
  const norm = normalizePhone(phone);
  return norm ? `${norm}@s.whatsapp.net` : '';
}

function extractPhoneFromJid(jid) {
  if (!jid) return '';
  return normalizePhone(String(jid).split('@')[0].split(':')[0]);
}

function resolveAdminPhones(cfg = {}) {
  const sources = [cfg.admin_numbers, cfg.adminNumbers, process.env.ADMIN_NUMBERS];
  try {
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const l of lines) {
        const m = l.trim().match(/^ADMIN_NUMBERS\s*=\s*(.+)$/i);
        if (m) sources.push(m[1].replace(/^['"]|['"]$/g, ''));
      }
    }
  } catch (_) {}

  const set = new Set();
  for (const src of sources) {
    if (!src) continue;
    String(src).split(/[,;\s\n]+/).map(normalizePhone).filter(Boolean).forEach((p) => set.add(p));
  }
  return Array.from(set);
}

function isSenderAdmin(msg, cfg = {}) {
  if (msg?.key?.fromMe) return true;
  const remoteJid = msg?.key?.remoteJid || '';
  const candidates = [
    msg?.key?.participantAlt,
    msg?.key?.participant,
    msg?.key?.remoteJidAlt,
    remoteJid.endsWith('@g.us') ? '' : remoteJid
  ].filter(Boolean);

  const admins = resolveAdminPhones(cfg);
  for (const jid of candidates) {
    const p = extractPhoneFromJid(jid);
    if (p && admins.includes(p)) return true;
  }
  return false;
}

function unwrapMessage(message) {
  let m = message || {};
  for (let i = 0; i < 6; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m;
}

function getRawText(msg) {
  const m = unwrapMessage(msg?.message);
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

async function getGroupTitle(sock, groupJid) {
  const cached = groupNameCache.get(groupJid);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.name;
  try {
    if (sock && typeof sock.groupMetadata === 'function') {
      const meta = await sock.groupMetadata(groupJid);
      if (meta?.subject) {
        groupNameCache.set(groupJid, { name: meta.subject, ts: Date.now() });
        return meta.subject;
      }
    }
  } catch (_) {}
  return groupJid;
}

async function fetchAllBotGroups(sock) {
  try {
    if (sock && typeof sock.groupFetchAllParticipating === 'function') {
      const map = await sock.groupFetchAllParticipating();
      return Object.values(map || {}).map((g) => {
        if (g?.id && g?.subject) {
          groupNameCache.set(g.id, { name: g.subject, ts: Date.now() });
        }
        return { jid: g.id, name: g.subject || g.id };
      });
    }
  } catch (_) {}
  return [];
}

function formatWitaTime(tsSec) {
  const ms = (Number(tsSec) > 0 ? Number(tsSec) * 1000 : Date.now()) + 8 * 3600 * 1000;
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mi} WITA`;
}

function trackSentId(res) {
  const id = res?.key?.id;
  if (id) {
    sentForwardIds.add(id);
    if (sentForwardIds.size > 1000) {
      const first = sentForwardIds.values().next().value;
      sentForwardIds.delete(first);
    }
  }
}

function formatRulesList(botId) {
  const db = readConfig();
  const rules = db.rules.filter((r) => !r.botId || r.botId === botId || r.botId === 'default');
  if (!rules.length) {
    return [
      '📡 *DAFTAR AUTO-FORWARD GRUP (KOSONG)*',
      '',
      '*Cara 1 — Senyap dari Chat Pribadi Bot:*',
      '• Ketik */autofwd listgrup* untuk melihat daftar grup',
      '• Ketik */autofwd grup <nama grup> ke 08123456789*',
      '',
      '*Cara 2 — Langsung di Dalam Grup:*',
      '• Buka grup lalu ketik */autofwd on 08123456789*',
      '',
      '*Perintah Lainnya:*',
      '• */autofwd off 1* — matikan auto-forward grup ke-1',
      '• */autofwd tujuan 08123456789* — ubah nomor penerima',
      '• */autofwd filter semua* atau */autofwd filter media*'
    ].join('\n');
  }

  const lines = [`📡 *DAFTAR AUTO-FORWARD GRUP (${rules.length} AKTIF)*`, ''];
  rules.forEach((r, idx) => {
    const targetDisplay = r.targetName || r.targetJid.replace('@s.whatsapp.net', '');
    lines.push(`*${idx + 1}. ${r.groupName}*`);
    lines.push(`   • Status: *AKTIF* (Filter: *${(r.filter || 'semua').toUpperCase()}*)`);
    lines.push(`   • Tujuan: \`${targetDisplay}\``);
  });

  lines.push('');
  lines.push('*Perintah Kontrol:*');
  lines.push('• */autofwd grup <nama grup> ke <nomor>* — tambah grup baru dari chat pribadi');
  lines.push('• */autofwd off 1* — matikan grup nomor 1');
  lines.push('• */autofwd tujuan <nomor>* — ubah nomor tujuan');
  lines.push('• */autofwd filter media* / */autofwd filter semua*');
  return lines.join('\n');
}

async function forwardGroupMessageToTarget({ sock, msg, rule }) {
  if (!sock || typeof sock.sendMessage !== 'function') return;
  const msgId = msg?.key?.id || '';
  if (msgId && sentForwardIds.has(msgId)) return;

  const groupJid = msg?.key?.remoteJid || '';
  if (!groupJid || groupJid === rule.targetJid) return;

  const m = unwrapMessage(msg?.message);
  if (!m || Object.keys(m).length === 0) return;

  if (m.protocolMessage || m.reactionMessage || m.senderKeyDistributionMessage || m.pollUpdateMessage) {
    return;
  }

  const hasImage = Boolean(m.imageMessage);
  const hasVideo = Boolean(m.videoMessage);
  const hasDoc = Boolean(m.documentMessage);
  const hasAudio = Boolean(m.audioMessage);
  const hasSticker = Boolean(m.stickerMessage);
  const hasLocation = Boolean(m.locationMessage || m.liveLocationMessage);
  const hasContact = Boolean(m.contactMessage || m.contactsArrayMessage);
  const textContent = m.conversation || m.extendedTextMessage?.text || '';
  const isMedia = hasImage || hasVideo || hasDoc || hasAudio || hasSticker;

  if (rule.filter === 'media' && !isMedia) return;
  if (!isMedia && !textContent && !hasLocation && !hasContact) return;

  const groupName = (await getGroupTitle(sock, groupJid)) || rule.groupName || groupJid;
  const senderJid = msg?.key?.participantAlt || msg?.key?.participant || '';
  const senderPhone = extractPhoneFromJid(senderJid);
  const senderName = msg?.pushName || senderPhone || 'Anggota Grup';
  const senderLabel = senderPhone && senderName !== senderPhone ? `${senderName} (+${senderPhone})` : senderName;
  const tsSec = Number(msg?.messageTimestamp?.low ?? msg?.messageTimestamp ?? 0);
  const timeStr = formatWitaTime(tsSec);

  const header = `📨 *[${groupName}]*\n👤 *${senderLabel}* • _${timeStr}_`;
  const fwdContext = { isForwarded: true, forwardingScore: 1 };

  try {
    if (textContent && !isMedia) {
      const sent = await sock.sendMessage(rule.targetJid, {
        text: `${header}\n────────────────────\n${textContent}`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
      return;
    }
    if (hasImage && baileys?.downloadMediaMessage) {
      const buf = await baileys.downloadMediaMessage(msg, 'buffer', {});
      const cap = m.imageMessage?.caption ? `\n────────────────────\n${m.imageMessage.caption}` : '';
      const sent = await sock.sendMessage(rule.targetJid, {
        image: buf,
        mimetype: m.imageMessage?.mimetype || 'image/jpeg',
        caption: `${header}${cap}`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
      return;
    }
    if (hasVideo && baileys?.downloadMediaMessage) {
      const buf = await baileys.downloadMediaMessage(msg, 'buffer', {});
      const cap = m.videoMessage?.caption ? `\n────────────────────\n${m.videoMessage.caption}` : '';
      const sent = await sock.sendMessage(rule.targetJid, {
        video: buf,
        mimetype: m.videoMessage?.mimetype || 'video/mp4',
        gifPlayback: Boolean(m.videoMessage?.gifPlayback),
        caption: `${header}${cap}`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
      return;
    }
    if (hasDoc && baileys?.downloadMediaMessage) {
      const buf = await baileys.downloadMediaMessage(msg, 'buffer', {});
      const fileName = m.documentMessage?.fileName || 'dokumen';
      const cap = m.documentMessage?.caption ? `\n────────────────────\n${m.documentMessage.caption}` : '';
      const sent = await sock.sendMessage(rule.targetJid, {
        document: buf,
        fileName,
        mimetype: m.documentMessage?.mimetype || 'application/octet-stream',
        caption: `${header}\n📎 File: *${fileName}*${cap}`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
      return;
    }
    if (hasAudio && baileys?.downloadMediaMessage) {
      const buf = await baileys.downloadMediaMessage(msg, 'buffer', {});
      const sentHdr = await sock.sendMessage(rule.targetJid, { text: `${header}\n🎙️ _Mengirim pesan suara/audio_` });
      trackSentId(sentHdr);
      const sentAud = await sock.sendMessage(rule.targetJid, {
        audio: buf,
        mimetype: m.audioMessage?.mimetype || 'audio/ogg; codecs=opus',
        ptt: Boolean(m.audioMessage?.ptt),
        contextInfo: fwdContext
      });
      trackSentId(sentAud);
      return;
    }
    if (hasSticker && baileys?.downloadMediaMessage) {
      const buf = await baileys.downloadMediaMessage(msg, 'buffer', {});
      const sentHdr = await sock.sendMessage(rule.targetJid, { text: `${header}\n💟 _Mengirim stiker_` });
      trackSentId(sentHdr);
      const sentStk = await sock.sendMessage(rule.targetJid, { sticker: buf, contextInfo: fwdContext });
      trackSentId(sentStk);
      return;
    }
    if (hasLocation) {
      const loc = m.locationMessage || m.liveLocationMessage;
      const sent = await sock.sendMessage(rule.targetJid, {
        text: `${header}\n📍 Lokasi: https://maps.google.com/?q=${loc?.degreesLatitude},${loc?.degreesLongitude}`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
      return;
    }
    if (hasContact) {
      const displayName = m.contactMessage?.displayName || 'Kontak';
      const sent = await sock.sendMessage(rule.targetJid, {
        text: `${header}\n👤 Kontak dibagikan: *${displayName}*`,
        contextInfo: fwdContext
      });
      trackSentId(sent);
    }
  } catch (err) {
    console.warn('[AutoForwardGroup] Gagal meneruskan pesan grup:', err?.message || err);
  }
}

async function handleIncomingMessage({ botId = 'default', sock, msg, cfg = {}, isHistoryAppend = false }) {
  const remoteJid = msg?.key?.remoteJid || '';
  if (!remoteJid || remoteJid === 'status@broadcast' || isHistoryAppend) return { handled: false };

  const msgId = msg?.key?.id || '';
  if (msgId && sentForwardIds.has(msgId)) return { handled: true };

  const isGroup = remoteJid.endsWith('@g.us');
  const text = getRawText(msg);
  const admin = isSenderAdmin(msg, cfg);

  if (admin && text && /^\/(?:autofwd|autoforward|cekautofwd)\b/i.test(text)) {
    const db = readConfig();

    // 1. Lihat daftar aturan aktif: /autofwd list
    if (/^\/(?:autofwd\s+(?:list|daftar|cek)|cekautofwd)$/i.test(text)) {
      const sent = await sock.sendMessage(remoteJid, { text: formatRulesList(botId) }, { quoted: msg });
      trackSentId(sent);
      return { handled: true };
    }

    // 2. Lihat semua grup yang diikuti bot: /autofwd listgrup
    if (/^\/(?:autofwd|autoforward)\s+(?:listgrup|semuagrup|grup)$/i.test(text)) {
      const allGroups = await fetchAllBotGroups(sock);
      if (!allGroups.length) {
        const sent = await sock.sendMessage(remoteJid, { text: 'ℹ️ Tidak ditemukan daftar grup aktif pada akun bot ini.' }, { quoted: msg });
        trackSentId(sent);
        return { handled: true };
      }
      const lines = ['📋 *DAFTAR GRUP YANG DIIKUTI BOT:*', ''];
      allGroups.forEach((g, i) => {
        lines.push(`${i + 1}. *${g.name}*\n   ID: \`${g.jid}\``);
      });
      lines.push('', 'Ketik: */autofwd grup <nama grup> ke <nomor tujuan>*');
      const sent = await sock.sendMessage(remoteJid, { text: lines.join('\n') }, { quoted: msg });
      trackSentId(sent);
      return { handled: true };
    }

    // 3. Setup senyap dari chat pribadi: /autofwd grup <nama/id grup> ke <nomor tujuan>
    const remoteSetupMatch = text.match(/^\/(?:autofwd|autoforward)\s+grup\s+(.+?)\s+(?:ke|to|->)\s+([^\s]+)$/i);
    if (remoteSetupMatch) {
      const groupQuery = remoteSetupMatch[1].trim();
      const targetArg = remoteSetupMatch[2].trim();
      const targetJid = targetArg.includes('@') ? targetArg : phoneToJid(targetArg);

      if (!targetJid) {
        const sent = await sock.sendMessage(remoteJid, { text: '⚠️ Nomor tujuan tidak valid. Contoh: */autofwd grup Bukti TF ke 08123456789*' }, { quoted: msg });
        trackSentId(sent);
        return { handled: true };
      }

      const allGroups = await fetchAllBotGroups(sock);
      let matchedGroup = allGroups.find((g) => g.jid === groupQuery);
      if (!matchedGroup) {
        const matches = allGroups.filter((g) => g.name.toLowerCase().includes(groupQuery.toLowerCase()));
        if (matches.length > 1) {
          const listStr = matches.map((g, i) => `${i + 1}. *${g.name}* (\`${g.jid}\`)`).join('\n');
          const sent = await sock.sendMessage(
            remoteJid,
            { text: `⚠️ Ditemukan lebih dari 1 grup cocok dengan *"${groupQuery}"*:\n\n${listStr}\n\nGunakan nama yang lebih spesifik atau ID grupnya.` },
            { quoted: msg }
          );
          trackSentId(sent);
          return { handled: true };
        }
        matchedGroup = matches[0];
      }

      if (!matchedGroup) {
        const sent = await sock.sendMessage(
          remoteJid,
          { text: `⚠️ Grup *"${groupQuery}"* tidak ditemukan. Ketik */autofwd listgrup* untuk melihat nama grup yang tersedia.` },
          { quoted: msg }
        );
        trackSentId(sent);
        return { handled: true };
      }

      const existingIdx = db.rules.findIndex((r) => r.groupJid === matchedGroup.jid);
      const newRule = {
        botId: String(botId || 'default'),
        groupJid: matchedGroup.jid,
        groupName: matchedGroup.name,
        targetJid,
        targetName: targetJid.replace('@s.whatsapp.net', ''),
        filter: existingIdx >= 0 ? db.rules[existingIdx].filter || 'semua' : 'semua',
        updatedAt: new Date().toISOString()
      };
      if (existingIdx >= 0) db.rules[existingIdx] = newRule;
      else db.rules.push(newRule);
      writeConfig(db);

      const sent = await sock.sendMessage(
        remoteJid,
        {
          text:
            `✅ *AUTO-FORWARD DIAKTIFKAN (MODE SENYAP)*\n` +
            `• Grup Sumber: *${matchedGroup.name}*\n` +
            `• Nomor Tujuan: \`${newRule.targetName}\`\n` +
            `• Filter: *${newRule.filter.toUpperCase()}*\n\n` +
            `Semua pesan baru di grup tersebut otomatis dikirim ke nomor tujuan.`
        },
        { quoted: msg }
      );
      trackSentId(sent);
      return { handled: true };
    }

    // 4. Aktifkan langsung di dalam grup: /autofwd on [nomor tujuan]
    const onMatch = text.match(/^\/(?:autofwd|autoforward)\s+on(?:\s+([^\s]+))?$/i);
    if (onMatch) {
      if (!isGroup) {
        const sent = await sock.sendMessage(
          remoteJid,
          { text: 'ℹ️ Untuk mengaktifkan dari chat pribadi, gunakan format:\n*/autofwd grup <nama grup> ke 08123456789*\n\nAtau ketik */autofwd on 08123456789* langsung di dalam grup.' },
          { quoted: msg }
        );
        trackSentId(sent);
        return { handled: true };
      }

      const arg = (onMatch[1] || '').trim();
      let targetJid = '';
      if (arg.endsWith('@g.us') || arg.endsWith('@s.whatsapp.net')) targetJid = arg;
      else if (arg) targetJid = phoneToJid(arg);
      else {
        const senderCandidate = msg?.key?.participantAlt || msg?.key?.participant || (msg?.key?.fromMe ? sock?.user?.id : '');
        const senderPhone = extractPhoneFromJid(senderCandidate) || resolveAdminPhones(cfg)[0] || '';
        targetJid = phoneToJid(senderPhone);
      }

      if (!targetJid) {
        const sent = await sock.sendMessage(remoteJid, { text: '⚠️ Nomor tujuan tidak valid. Contoh: */autofwd on 08123456789*' }, { quoted: msg });
        trackSentId(sent);
        return { handled: true };
      }

      const groupName = await getGroupTitle(sock, remoteJid);
      const existingIdx = db.rules.findIndex((r) => r.groupJid === remoteJid);
      const newRule = {
        botId: String(botId || 'default'),
        groupJid: remoteJid,
        groupName,
        targetJid,
        targetName: targetJid.replace('@s.whatsapp.net', ''),
        filter: existingIdx >= 0 ? db.rules[existingIdx].filter || 'semua' : 'semua',
        updatedAt: new Date().toISOString()
      };
      if (existingIdx >= 0) db.rules[existingIdx] = newRule;
      else db.rules.push(newRule);
      writeConfig(db);

      const sent = await sock.sendMessage(
        remoteJid,
        {
          text:
            `✅ *AUTO-FORWARD DIAKTIFKAN*\n` +
            `• Grup: *${groupName}*\n` +
            `• Tujuan: \`${newRule.targetName}\`\n` +
            `• Filter: *${newRule.filter.toUpperCase()}*`
        },
        { quoted: msg }
      );
      trackSentId(sent);
      return { handled: true };
    }

    // 5. Matikan auto-forward: /autofwd off [nomor urut]
    const offMatch = text.match(/^\/(?:autofwd|autoforward)\s+off(?:\s+(\d+))?$/i);
    if (offMatch) {
      const idxArg = offMatch[1] ? Number(offMatch[1]) - 1 : -1;
      let removed = null;
      if (idxArg >= 0 && idxArg < db.rules.length) removed = db.rules.splice(idxArg, 1)[0];
      else if (isGroup) {
        const gIdx = db.rules.findIndex((r) => r.groupJid === remoteJid);
        if (gIdx >= 0) removed = db.rules.splice(gIdx, 1)[0];
      }

      if (!removed) {
        const sent = await sock.sendMessage(remoteJid, { text: `⚠️ Grup tidak ditemukan.\n\n${formatRulesList(botId)}` }, { quoted: msg });
        trackSentId(sent);
        return { handled: true };
      }
      writeConfig(db);
      const sent = await sock.sendMessage(remoteJid, { text: `🛑 Auto-forward untuk grup *${removed.groupName}* telah *DIMATIKAN*.` }, { quoted: msg });
      trackSentId(sent);
      return { handled: true };
    }

    // 6. Ubah tujuan: /autofwd tujuan [nomor tujuan]
    const targetMatch = text.match(/^\/(?:autofwd|autoforward)\s+tujuan(?:\s+([^\s]+))?$/i);
    if (targetMatch) {
      if (!db.rules.length) {
        const sent = await sock.sendMessage(remoteJid, { text: '⚠️ Belum ada grup yang aktif auto-forward.' }, { quoted: msg });
        trackSentId(sent);
        return { handled: true };
      }
      const arg = (targetMatch[1] || '').trim();
      const newTargetJid = arg ? (arg.includes('@') ? arg : phoneToJid(arg)) : remoteJid;
      const newTargetName = arg ? newTargetJid.replace('@s.whatsapp.net', '') : (isGroup ? await getGroupTitle(sock, remoteJid) : extractPhoneFromJid(remoteJid));

      db.rules.forEach((r) => {
        r.targetJid = newTargetJid;
        r.targetName = newTargetName;
      });
      writeConfig(db);

      const sent = await sock.sendMessage(remoteJid, { text: `✅ Tujuan auto-forward diubah ke: *${newTargetName}*\n\n${formatRulesList(botId)}` }, { quoted: msg });
      trackSentId(sent);
      return { handled: true };
    }

    // 7. Filter: /autofwd filter semua | media
    const filterMatch = text.match(/^\/(?:autofwd|autoforward)\s+filter\s+(semua|media)$/i);
    if (filterMatch) {
      const mode = filterMatch[1].toLowerCase();
      if (isGroup) {
        const rule = db.rules.find((r) => r.groupJid === remoteJid);
        if (rule) rule.filter = mode;
      } else {
        db.rules.forEach((r) => { r.filter = mode; });
      }
      writeConfig(db);
      const sent = await sock.sendMessage(remoteJid, { text: `✅ Filter auto-forward diubah menjadi: *${mode.toUpperCase()}*` }, { quoted: msg });
      trackSentId(sent);
      return { handled: true };
    }
  }

  // Teruskan semua pesan masuk dari grup yang aktif auto-forward
  if (isGroup) {
    const db = readConfig();
    const activeRule = db.rules.find((r) => r.groupJid === remoteJid);
    if (activeRule) {
      await forwardGroupMessageToTarget({ sock, msg, rule: activeRule });
      return { handled: false };
    }
  }

  return { handled: false };
}

module.exports = {
  handleIncomingMessage,
  formatRulesList
};