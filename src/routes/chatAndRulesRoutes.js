const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dbStore = require('../../database');
const {
  UPLOADS_DIR,
  sessions,
  sentBotMessagesHistory,
  deletedBotMessageIds
} = require('../state');
const { handleDashboardAdminReply } = require('../handlers/messageHandler');
const {
  getActiveWaService,
  getTargetBotId,
  buildAdminQueueList,
  enrichLogsWithDeliveryStatus,
  buildContactsList,
  normalizeRuleForUi,
  saveDashboardAdminReplyLog,
  syncOrGetAccountGroups
} = require('./apiHelpers');

const router = express.Router();

// ============================================================================
// AUTO-REPLY RULES & UPLOAD MEDIA
// ============================================================================
router.get('/rules', (req, res) => {
  const botId = getTargetBotId(req);
  const rules = (dbStore.getRules ? dbStore.getRules(botId) : []).map(normalizeRuleForUi);
  res.json({ ok: true, rules });
});

router.post('/rules', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const body = req.body || {};
    const rule = dbStore.createAutoReply(botId, {
      ...body,
      reply_text: body.reply ?? body.reply_text ?? ''
    });
    res.json({ ok: true, rule: normalizeRuleForUi(rule) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.put('/rules/:ruleId', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const body = req.body || {};
    const rule = dbStore.updateAutoReply(botId, Number(req.params.ruleId), {
      ...body,
      reply_text: body.reply ?? body.reply_text ?? ''
    });
    res.json({ ok: true, rule: normalizeRuleForUi(rule) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/rules/:ruleId', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    dbStore.deleteAutoReply(botId, Number(req.params.ruleId));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/auto-replies', (req, res) => {
  const rules = (dbStore.getRules ? dbStore.getRules(req.params.botId) : []).map(normalizeRuleForUi);
  res.json({ ok: true, rules });
});

router.post('/accounts/:botId/auto-replies', (req, res) => {
  try {
    const body = req.body || {};
    const rule = dbStore.createAutoReply(req.params.botId, {
      ...body,
      reply_text: body.reply ?? body.reply_text ?? ''
    });
    res.json({ ok: true, rule: normalizeRuleForUi(rule) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.put('/accounts/:botId/auto-replies/:ruleId', (req, res) => {
  try {
    const body = req.body || {};
    const rule = dbStore.updateAutoReply(req.params.botId, Number(req.params.ruleId), {
      ...body,
      reply_text: body.reply ?? body.reply_text ?? ''
    });
    res.json({ ok: true, rule: normalizeRuleForUi(rule) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/accounts/:botId/auto-replies/:ruleId', (req, res) => {
  try {
    dbStore.deleteAutoReply(req.params.botId, Number(req.params.ruleId));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/upload', (req, res) => {
  try {
    const { fileName, base64Data } = req.body || {};
    if (!base64Data) {
      return res.status(400).json({ ok: false, error: 'Data file base64 kosong.' });
    }

    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const rawBase64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(rawBase64, 'base64');

    const safeExt = path.extname(String(fileName || 'file.jpg')).replace(/[^a-zA-Z0-9.]/g, '') || '.jpg';
    const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${safeExt}`;
    const targetPath = path.join(UPLOADS_DIR, storedName);

    fs.writeFileSync(targetPath, buffer);
    res.json({
      ok: true,
      mediaUrl: `/uploads/${storedName}`,
      fileName: storedName,
      sizeBytes: buffer.length
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ============================================================================
// KONTAK, ANTREAN TAKEOVER & GRUP
// ============================================================================
router.get('/contacts', (req, res) => {
  const botId = getTargetBotId(req);
  const contacts = buildContactsList(botId);
  res.json({ ok: true, bot_id: botId, total: contacts.length, contacts });
});

router.post('/contacts/sync', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const waService = getActiveWaService(req?.params?.botId || req?.query?.botId || req?.body?.botId || '', req);
    let syncResult = { ok: false, connected: false, message: 'Fungsi sync belum tersedia.' };

    if (typeof waService.syncDeviceContactsForAccount === 'function') {
      syncResult = await waService.syncDeviceContactsForAccount(botId);
    }

    const contacts = buildContactsList(botId);
    return res.json({
      ok: true,
      bot_id: botId,
      connected: Boolean(syncResult.connected),
      sync_message: syncResult.message || '',
      total: contacts.length,
      contacts
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post(['/queue/pause', '/queue/takeover'], (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const { jid, phone = '', name = '', message_text = '', minutes = 60, paused = true } = req.body || {};
    const targetJid = String(jid || '').trim();
    if (!targetJid) {
      return res.status(400).json({ ok: false, error: 'JID pelanggan wajib diisi.' });
    }
    if (paused === false) {
      if (typeof dbStore.setHumanTakeover === 'function') {
        dbStore.setHumanTakeover(botId, targetJid, false, 0);
      }
    } else if (typeof dbStore.upsertAdminQueue === 'function') {
      const normDigits = (v) => String(v || '').replace(/@.*$/, '').replace(/\D/g, '');
      const targetDigits = normDigits(targetJid);
      let resolvedPhone = normDigits(phone);
      let resolvedName = String(name || '').trim();
      let resolvedMsg = String(message_text || '').trim();

      if (typeof dbStore.getRecentLogs === 'function' && (!resolvedPhone || !resolvedName || !resolvedMsg)) {
        const logs = dbStore.getRecentLogs(botId, 400) || [];
        const matched = logs.find((r) => {
          const rJid = String(r?.sender_jid || '').trim();
          const rNum = normDigits(r?.sender_number || '');
          return rJid === targetJid || normDigits(rJid) === targetDigits || (resolvedPhone && rNum === resolvedPhone);
        });
        if (matched) {
          if (!resolvedPhone) resolvedPhone = normDigits(matched.sender_number || '');
          if (!resolvedName) resolvedName = String(matched.sender_name || '').trim();
          if (!resolvedMsg) resolvedMsg = String(matched.incoming || '').trim();
        }
      }

      dbStore.upsertAdminQueue(botId, {
        jid: targetJid,
        phone: resolvedPhone,
        name: resolvedName,
        message_text: resolvedMsg,
        paused_until: Date.now() + Math.max(1, Number(minutes) || 60) * 60 * 1000,
        needs_reply: true
      });
    }
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/queue/resume', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const { jid, all } = req.body || {};
    const sock = sessions.get(botId)?.sock || null;
    const msgHandler = require('../handlers/messageHandler');

    if (all) {
      const queue = buildAdminQueueList(botId);
      for (const item of queue) {
        if (typeof dbStore.setHumanTakeover === 'function') {
          dbStore.setHumanTakeover(botId, item.jid, false, 0);
        }
        if (typeof msgHandler.revokeEscalatedGroupForwardsForCustomer === 'function') {
          await msgHandler.revokeEscalatedGroupForwardsForCustomer(
            sock,
            botId,
            item.jid,
            item.phone || ''
          );
        }
      }
      if (typeof dbStore.resumeAdminQueue === 'function') {
        dbStore.resumeAdminQueue(botId, { all: true });
      }
    } else if (jid) {
      const targetJid = String(jid).trim();
      if (typeof dbStore.setHumanTakeover === 'function') {
        dbStore.setHumanTakeover(botId, targetJid, false, 0);
      }
      if (typeof msgHandler.revokeEscalatedGroupForwardsForCustomer === 'function') {
        await msgHandler.revokeEscalatedGroupForwardsForCustomer(sock, botId, targetJid, '');
      }
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/groups/sync', async (req, res) => {
  try {
    const groups = await syncOrGetAccountGroups(getTargetBotId(req));
    res.json({ ok: true, groups });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/groups', async (req, res) => {
  try {
    const groups = await syncOrGetAccountGroups(req.params.botId);
    res.json({ ok: true, groups });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/pending-transfers', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const items = typeof dbStore.listPendingTransfers === 'function' ? dbStore.listPendingTransfers(botId, 100) : [];
    res.json({ ok: true, items });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/pending-transfers/:id/media', (req, res) => {
  try {
    const transferId = Number(req.params.id);
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    const row = rawDb
      ? rawDb.prepare('SELECT * FROM wa_pending_transfers WHERE id = ?').get(transferId)
      : null;

    if (!row || !row.media_url) {
      return res.status(404).json({ ok: false, error: 'Media bukti transfer tidak ditemukan.' });
    }

    const cleanRel = String(row.media_url).trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const fileName = path.basename(cleanRel);
    const rootDir = process.cwd();
    const candidates = [
      path.join(rootDir, cleanRel),
      path.join(UPLOADS_DIR, fileName),
      path.join(UPLOADS_DIR, 'chat-media', fileName),
      path.join(rootDir, 'public', 'uploads', fileName)
    ];

    const groupTfDir = path.join(UPLOADS_DIR, 'group-tf');
    if (fs.existsSync(groupTfDir)) {
      for (const sub of fs.readdirSync(groupTfDir)) {
        candidates.push(path.join(groupTfDir, sub, fileName));
      }
    }

    const hitPath = candidates.find((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch (_) {
        return false;
      }
    });

    if (!hitPath) {
      return res.status(404).json({ ok: false, error: 'File fisik bukti transfer tidak ditemukan.' });
    }

    return res.sendFile(path.resolve(hitPath));
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/pending-transfers/:id/confirm', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const secSvc = require('../services/secretaryTransferService');
    const result = await secSvc.confirmPendingTransferManually(botId, Number(req.params.id));
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/pending-transfers/:id', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    if (typeof dbStore.deletePendingTransfer === 'function') {
      dbStore.deletePendingTransfer(botId, Number(req.params.id));
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ============================================================================
// PENGIRIMAN PESAN LANGSUNG, REVOKE PESAN & RIWAYAT PERCAKAPAN
// ============================================================================
router.post('/accounts/:botId/send', async (req, res) => {
  try {
    const waService = getActiveWaService(req?.params?.botId || req?.query?.botId || req?.body?.botId || '', req);
    const { botId } = req.params;
    const {
      to,
      target,
      message,
      mediaUrl,
      fileName,
      skipFooter = false,
      quotedMessageId = '',
      quoted_message_id = '',
      quotedText = '',
      quoted_text = '',
      quotedSender = '',
      quoted_sender = '',
      quotedFromMe = false
    } = req.body || {};
    const destination = String(to || target || '').trim();

    if (!destination) {
      return res.status(400).json({ ok: false, error: 'Nomor atau JID tujuan wajib diisi.' });
    }

    const cleanQuotedId = String(quotedMessageId || quoted_message_id || '').trim();
    const cleanQuotedText = String(quotedText || quoted_text || '').trim();
    const cleanQuotedSender = String(quotedSender || quoted_sender || '').trim();

    const cfg = dbStore.getAccountConfig(botId) || {};
    let sentMsg = null;

    if (mediaUrl) {
      sentMsg = await waService.sendBotMedia(
        botId,
        destination,
        { mediaUrl, fileName, caption: String(message || '') },
        {
          cfg,
          skipFooter: Boolean(skipFooter),
          forceQuoted: Boolean(cleanQuotedId),
          quotedMessageId: cleanQuotedId,
          quotedText: cleanQuotedText,
          quotedFromMe: Boolean(quotedFromMe)
        }
      );
    } else {
      sentMsg = await waService.sendBotText(botId, destination, String(message || ''), {
        cfg,
        skipFooter: Boolean(skipFooter),
        forceQuoted: Boolean(cleanQuotedId),
        quotedMessageId: cleanQuotedId,
        quotedText: cleanQuotedText,
        quotedFromMe: Boolean(quotedFromMe)
      });
    }

    const resolvedJid =
      sentMsg?.key?.remoteJid ||
      (destination.includes('@')
        ? destination
        : destination.replace(/\D/g, '').replace(/^0/, '62') + '@s.whatsapp.net');

    await handleDashboardAdminReply({
      botId,
      remoteJid: resolvedJid,
      messageText: String(message || ''),
      sentMsg
    });

    const savedAdminLog = saveDashboardAdminReplyLog(
      botId,
      resolvedJid || destination,
      String(message || ''),
      {
        sender_name: req.body?.sender_name || req.body?.name || '',
        wa_message_id: sentMsg?.key?.id || '',
        quoted_message_id: cleanQuotedId,
        quoted_sender: cleanQuotedSender,
        quoted_text: cleanQuotedText
      }
    );

    res.json({ ok: true, messageId: sentMsg?.key?.id || null, log: savedAdminLog });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/sent-messages', (req, res) => {
  const { botId } = req.params;
  const items = (sentBotMessagesHistory.get(botId) || []).map((item) => ({
    id: item.id,
    targetJid: item.targetJid,
    targetLabel: item.targetLabel,
    preview: item.preview,
    sentAt: item.sentAt,
    deleted: deletedBotMessageIds.has(item.id)
  }));
  res.json({ ok: true, items });
});

router.post('/accounts/:botId/revoke-message', async (req, res) => {
  try {
    const waService = getActiveWaService(req?.params?.botId || req?.query?.botId || req?.body?.botId || '', req);
    const { botId } = req.params;
    const logId = Number(req.body?.logId || req.body?.id || 0);
    const rawMsgId = String(req.body?.messageId || req.body?.waMessageId || '').trim();

    const dbRow = typeof dbStore.findLogMessageForAction === 'function'
      ? dbStore.findLogMessageForAction(botId, { logId, waMessageId: rawMsgId })
      : null;

    const resolvedMsgId = rawMsgId || String(dbRow?.wa_message_id || dbRow?.reply_message_id || dbRow?.message_id || '').trim();
    const historyItem = (sentBotMessagesHistory.get(botId) || []).find((i) => i.id === resolvedMsgId);
    const resolvedJid = String(
      req.body?.targetJid ||
      req.body?.jid ||
      historyItem?.targetJid ||
      dbRow?.sender_jid ||
      (dbRow?.sender_number ? `${dbRow.sender_number}@s.whatsapp.net` : '')
    ).trim();

    if (typeof waService.revokeBotMessageById !== 'function') {
      return res.status(400).json({ ok: false, error: 'Fitur tarik pesan tidak tersedia pada engine ini.' });
    }

    const result = resolvedJid
      ? await waService.revokeBotMessageById(botId, resolvedJid, resolvedMsgId)
      : await waService.revokeBotMessageById(botId, resolvedMsgId);

    if (result?.ok && typeof dbStore.markLogMessageRevoked === 'function') {
      dbStore.markLogMessageRevoked(botId, {
        logId: dbRow?.id || logId,
        waMessageId: resolvedMsgId || result.deletedId || '',
        senderJid: resolvedJid
      });
    }

    res.status(result?.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/accounts/:botId/forward-message', async (req, res) => {
  try {
    const waService = getActiveWaService(req?.params?.botId || req?.query?.botId || req?.body?.botId || '', req);
    const { botId } = req.params;
    const body = req.body || {};

    const rawTargets = Array.isArray(body.targets)
      ? body.targets
      : [body.to || body.target || body.targetJid].filter(Boolean);
    const destinations = Array.from(
      new Set(rawTargets.map((t) => String(t || '').trim()).filter(Boolean))
    );

    if (destinations.length === 0) {
      return res.status(400).json({ ok: false, error: 'Pilih minimal satu kontak atau grup tujuan.' });
    }

    const logId = Number(body.logId || body.id || 0);
    const dbRow = typeof dbStore.findLogMessageForAction === 'function'
      ? dbStore.findLogMessageForAction(botId, { logId, waMessageId: body.sourceMessageId || '' })
      : null;

    const cleanText = String(body.text || body.message || body.caption || dbRow?.reply || dbRow?.incoming || '').trim();
    const mediaUrl = String(body.mediaUrl || dbRow?.media_url || '').trim();
    const fileName = String(body.fileName || dbRow?.media_filename || '').trim();
    const sourceJid = String(body.sourceJid || dbRow?.sender_jid || '').trim();
    const sourceMessageId = String(
      body.sourceMessageId || dbRow?.wa_message_id || dbRow?.reply_message_id || dbRow?.message_id || ''
    ).trim();

    if (!cleanText && !mediaUrl && !sourceMessageId) {
      return res.status(400).json({ ok: false, error: 'Konten pesan yang akan diteruskan kosong.' });
    }

    const cfg = dbStore.getAccountConfig(botId) || {};
    const results = [];

    for (const dest of destinations) {
      let sentMsg = null;
      if (typeof waService.forwardBotMessage === 'function') {
        sentMsg = await waService.forwardBotMessage(
          botId,
          dest,
          { text: cleanText, caption: cleanText, mediaUrl, fileName, sourceJid, sourceMessageId },
          { targetLabel: dest }
        );
      } else if (mediaUrl) {
        sentMsg = await waService.sendBotMedia(
          botId,
          dest,
          { mediaUrl, fileName, caption: cleanText },
          { cfg, skipFooter: true }
        );
      } else {
        sentMsg = await waService.sendBotText(botId, dest, cleanText, { cfg, skipFooter: true });
      }

      const resolvedJid =
        sentMsg?.key?.remoteJid ||
        (dest.includes('@')
          ? dest
          : dest.replace(/\D/g, '').replace(/^0/, '62') + '@s.whatsapp.net');

      const previewLabel = cleanText || (fileName ? `[Terusan File: ${fileName}]` : '[Terusan Media]');
      const savedLog = saveDashboardAdminReplyLog(
        botId,
        resolvedJid || dest,
        previewLabel,
        {
          log_type: 'forwarded_msg',
          media_url: mediaUrl,
          media_filename: fileName,
          wa_message_id: sentMsg?.key?.id || '',
          is_forwarded: 1
        }
      );

      results.push({
        target: dest,
        resolvedJid,
        messageId: sentMsg?.key?.id || null,
        log: savedLog
      });
    }

    res.json({ ok: true, count: results.length, results });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/conversations/:jid', (req, res) => {
  const botId = getTargetBotId(req);
  const jid = decodeURIComponent(req.params.jid || '');
  const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 120));
  const rawMessages = dbStore.getConversationMessages
    ? dbStore.getConversationMessages(botId, jid, limit)
    : [];
  const messages = enrichLogsWithDeliveryStatus(botId, rawMessages);
  res.json({ ok: true, bot_id: botId, jid, messages });
});

router.get('/accounts/:botId/chats', (req, res) => {
  const chats = dbStore.listConversations ? dbStore.listConversations(req.params.botId) : [];
  res.json({ ok: true, chats });
});

router.get('/accounts/:botId/chats/:jid/messages', (req, res) => {
  const messages = dbStore.getConversationMessages
    ? dbStore.getConversationMessages(req.params.botId, decodeURIComponent(req.params.jid), 100)
    : [];
  res.json({ ok: true, messages });
});

router.post('/accounts/:botId/chats/:jid/takeover', async (req, res) => {
  try {
    const botId = req.params.botId;
    const jid = decodeURIComponent(req.params.jid);
    const active = Boolean(req.body?.active);
    const minutes = Math.max(5, Number(req.body?.minutes || 525600));
    if (typeof dbStore.setHumanTakeover === 'function') {
      dbStore.setHumanTakeover(botId, jid, active, minutes);
    }
    if (!active) {
      const sock = sessions.get(botId)?.sock || null;
      const msgHandler = require('../handlers/messageHandler');
      if (typeof msgHandler.revokeEscalatedGroupForwardsForCustomer === 'function') {
        await msgHandler.revokeEscalatedGroupForwardsForCustomer(sock, botId, jid, '');
      }
    }
    res.json({ ok: true, active });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

module.exports = router;
