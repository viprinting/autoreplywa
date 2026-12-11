const express = require('express');
const dbStore = require('../../database');
const { sessions, getHistorySyncStatus } = require('../state');
const {
  writeRuntimeSummaryFile,
  readLocalUploadAsBase64
} = require('../utils/helpers');
const { invalidateSupabaseCache } = require('../services/supabaseService');
const {
  fetchAvailableModelsForProvider,
  generateAIReply
} = require('../services/aiService');
const {
  resolveRequestedWaEngine,
  getAccountWaEngine,
  setAccountWaEngine,
  purgeOppositeEngineSession,
  isMasterModeRequest,
  getActiveWaService,
  getTargetBotId,
  buildFormattedAccountsList,
  buildContactsList,
  buildAdminQueueList,
  buildRecentLogsList,
  normalizeRuleForUi
} = require('./apiHelpers');

const router = express.Router();

router.post('/internal/purge-session', async (req, res) => {
  try {
    const botId = String(req.body?.botId || req.body?.bot_id || '').trim();
    const activeEngine = String(req.body?.activeEngine || req.body?.wa_engine || '').trim();
    if (!botId || !activeEngine) {
      return res.status(400).json({ ok: false, error: 'botId dan activeEngine wajib diisi.' });
    }
    await purgeOppositeEngineSession(botId, activeEngine, { notifyOtherPort: false });
    return res.json({ ok: true, botId, activeEngine });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/health', (req, res) => {
  const accounts = buildFormattedAccountsList();
  res.json({
    ok: true,
    engine: String(process.env.WA_ENGINE || 'baileys').toLowerCase().trim(),
    port: Number(process.env.PORT || 3000),
    uptimeSec: Math.floor(process.uptime()),
    totalAccounts: accounts.length,
    connectedAccounts: accounts.filter((a) => a.status === 'connected').length
  });
});

router.get('/state', (req, res) => {
  const accounts = buildFormattedAccountsList();
  const requestedId = getTargetBotId(req);

  const activeAcc =
    accounts.find((a) => a.id === requestedId) ||
    accounts.find((a) => a.id === 'bot_utama') ||
    accounts[0] ||
    null;

  const activeId = activeAcc?.id || requestedId;
  const rawCfg = dbStore.getAccountConfig(activeId) || {};
  if (!rawCfg.ai_handover_reply_mode) {
    const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
    if (rawDb) {
      try {
        const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
        if (cols.includes('ai_handover_reply_mode')) {
          const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
          const row = rawDb.prepare(`SELECT ai_handover_reply_mode FROM wa_bot_config WHERE ${pkCol} = ?`).get(activeId);
          if (row && row.ai_handover_reply_mode) rawCfg.ai_handover_reply_mode = row.ai_handover_reply_mode;
        }
      } catch (_) {}
    }
  }

  const rules = (dbStore.getRules ? dbStore.getRules(activeId) : []).map(normalizeRuleForUi);
  const contacts = buildContactsList(activeId);
  const adminQueue = buildAdminQueueList(activeId);
  const pendingTransfers =
    typeof dbStore.listPendingTransfers === 'function' ? dbStore.listPendingTransfers(activeId) : [];
  const broadcasts = dbStore.listBroadcasts ? dbStore.listBroadcasts(activeId) : [];
  const recentLogs = buildRecentLogsList(activeId);
  const historySync = getHistorySyncStatus(activeId);

  const pollCfg =
    typeof dbStore.getPollOptionsConfig === 'function' ? dbStore.getPollOptionsConfig(activeId) : {};

  const activeEngine = activeAcc?.wa_engine || getAccountWaEngine(activeId, req);
  const activeQr = activeAcc?.qr_code || activeAcc?.qr || null;

  const botConfig = {
    ...rawCfg,
    ...pollCfg,
    id: activeId,
    wa_engine: activeEngine,
    account_name: activeAcc?.name || rawCfg.account_name || rawCfg.store_name || activeId,
    status: activeAcc?.status || 'disconnected',
    qr_code: activeQr,
    qr: activeQr,
    phone: activeAcc?.phone || rawCfg.phone || null,
    last_error: activeAcc?.last_error || rawCfg.last_error || ''
  };

  const fromDbGroups = typeof dbStore.getGroups === 'function' ? dbStore.getGroups(activeId) : [];
  const groups = Array.isArray(fromDbGroups) && fromDbGroups.length > 0
    ? fromDbGroups.map((g) => ({
        id: g.group_jid,
        jid: g.group_jid,
        group_jid: g.group_jid,
        subject: g.subject || g.group_jid
      }))
    : Array.isArray(rawCfg.saved_groups)
      ? rawCfg.saved_groups
      : [];

  res.json({
    ok: true,
    bot_id: activeId,
    wa_engine: activeEngine,
    status: botConfig.status,
    qr_code: botConfig.qr_code,
    botConfig,
    config: botConfig,
    account: activeAcc,
    accounts,
    totalAccounts: accounts.length,
    connectedAccounts: accounts.filter((a) => a.status === 'connected').length,
    contactsCount: contacts.length,
    recentLogs,
    historySync,
    rules,
    groups,
    adminQueue,
    pendingTransfers,
    broadcasts,
    scheduled: dbStore.listScheduledMessages ? dbStore.listScheduledMessages(activeId) : []
  });
});

router.post('/config', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const body = req.body || {};

    if (body.name || body.account_name) {
      const nextName = String(body.name || body.account_name).trim();
      if (nextName) {
        dbStore.updateAccount(botId, { name: nextName });
      }
    }

    const explicitEngine = String(body.wa_engine || body.engine || '').toLowerCase().trim();
    if (explicitEngine === 'wwebjs' || explicitEngine === 'baileys') {
      setAccountWaEngine(botId, explicitEngine);
      await purgeOppositeEngineSession(botId, explicitEngine);
    }

    const saved = dbStore.saveAccountConfig(botId, body);
    if (body.ai_handover_reply_mode !== undefined || body.handover_ai_mode !== undefined) {
      const handoverModeVal = String(body.ai_handover_reply_mode ?? body.handover_ai_mode ?? 'pause').trim() || 'pause';
      const rawDb = dbStore.db || (typeof dbStore.getDb === 'function' ? dbStore.getDb() : null);
      if (rawDb) {
        try {
          const cols = rawDb.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name);
          if (!cols.includes('ai_handover_reply_mode')) {
            rawDb.exec("ALTER TABLE wa_bot_config ADD COLUMN ai_handover_reply_mode TEXT DEFAULT 'pause'");
          }
          const pkCol = cols.includes('bot_id') ? 'bot_id' : 'id';
          rawDb.prepare(`UPDATE wa_bot_config SET ai_handover_reply_mode = ? WHERE ${pkCol} = ?`).run(handoverModeVal, botId);
        } catch (_) {}
      }
      if (saved && typeof saved === 'object') {
        saved.ai_handover_reply_mode = handoverModeVal;
      }
    }

    const hasPollFields = Object.keys(body).some((k) => k.startsWith('poll_options_'));
    const savedPoll =
      hasPollFields && typeof dbStore.savePollOptionsConfig === 'function'
        ? dbStore.savePollOptionsConfig(botId, body)
        : typeof dbStore.getPollOptionsConfig === 'function'
          ? dbStore.getPollOptionsConfig(botId)
          : {};

    invalidateSupabaseCache();
    writeRuntimeSummaryFile();

    const rt = sessions.get(botId);
    const activeEngine = getAccountWaEngine(botId, req);
    const botConfig = {
      ...saved,
      ...savedPoll,
      id: botId,
      wa_engine: activeEngine,
      status: rt?.status || saved?.status || 'disconnected',
      qr_code: rt?.qr || saved?.qr_code || null
    };

    res.json({ ok: true, botConfig, config: botConfig });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts', (req, res) => {
  res.json({ ok: true, accounts: buildFormattedAccountsList() });
});

router.post('/accounts', async (req, res) => {
  try {
    const { id, name, bot_role_name, store_name, auto_start = true } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ ok: false, error: 'Nama akun wajib diisi.' });
    }

    const masterDefault = String(process.env.MASTER_DEFAULT_ENGINE || 'wwebjs').toLowerCase().trim();
    const explicitEngine = resolveRequestedWaEngine(req);
    const chosenEngine = (explicitEngine === 'wwebjs' || explicitEngine === 'baileys')
      ? explicitEngine
      : (isMasterModeRequest(req) ? masterDefault : String(process.env.WA_ENGINE || 'wwebjs').toLowerCase().trim());

    const account = dbStore.createAccount({
      id: id ? String(id).trim() : undefined,
      name: String(name).trim(),
      bot_role_name: String(bot_role_name || 'Customer Service').trim(),
      store_name: String(store_name || name).trim(),
      engine: chosenEngine
    });

    setAccountWaEngine(account.id, chosenEngine);
    await purgeOppositeEngineSession(account.id, chosenEngine);
    const waService = getActiveWaService(account.id, req);

    writeRuntimeSummaryFile();
    if (auto_start && typeof waService.startAccountSession === 'function') {
      waService.startAccountSession(account.id, { resetRetry: true }).catch(() => {});
    }

    res.json({ ok: true, id: account.id, wa_engine: chosenEngine, account: { ...account, wa_engine: chosenEngine } });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.put('/accounts/:botId', async (req, res) => {
  try {
    const explicitEngine = resolveRequestedWaEngine(req);
    if (explicitEngine) {
      setAccountWaEngine(req.params.botId, explicitEngine);
      await purgeOppositeEngineSession(req.params.botId, explicitEngine);
    }
    const updated = dbStore.updateAccount(req.params.botId, req.body || {});
    writeRuntimeSummaryFile();
    res.json({ ok: true, account: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/accounts/:botId', async (req, res) => {
  try {
    const { botId } = req.params;
    const waService = getActiveWaService(botId, req);
    if (typeof waService.stopAccountSession === 'function') {
      await waService.stopAccountSession(botId, { logout: false, clearAuth: true });
    }
    await purgeOppositeEngineSession(botId, 'wwebjs');
    await purgeOppositeEngineSession(botId, 'baileys');
    dbStore.deleteAccount(botId);
    writeRuntimeSummaryFile();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

async function handleConnectOrRestartAccount(req, res) {
  try {
    const { botId } = req.params;
    const masterDefault = String(process.env.MASTER_DEFAULT_ENGINE || 'wwebjs').toLowerCase().trim();
    const explicitEngine = resolveRequestedWaEngine(req);

    if (explicitEngine === 'wwebjs' || explicitEngine === 'baileys') {
      setAccountWaEngine(botId, explicitEngine);
    } else if (isMasterModeRequest(req)) {
      setAccountWaEngine(botId, masterDefault);
    }

    const activeEngine = getAccountWaEngine(botId, req);
    await purgeOppositeEngineSession(botId, activeEngine);

    const waService = getActiveWaService(botId, req);
    dbStore.updateAccount(botId, { enabled: 1, wa_engine: activeEngine });
    await waService.startAccountSession(botId, {
      forceRestart: Boolean(req.body?.forceRestart ?? true),
      resetRetry: true
    });

    const rt = sessions.get(botId);
    res.json({
      ok: true,
      wa_engine: activeEngine,
      status: rt?.status || 'connecting',
      qr_code: rt?.qr || null
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
}

router.post('/accounts/:botId/connect', handleConnectOrRestartAccount);
router.post('/accounts/:botId/restart', handleConnectOrRestartAccount);

router.post('/accounts/:botId/disconnect', async (req, res) => {
  try {
    const { botId } = req.params;
    const waService = getActiveWaService(botId, req);
    const logout = Boolean(req.body?.logout);
    if (!logout) {
      dbStore.updateAccount(botId, { enabled: 0 });
    }
    await waService.stopAccountSession(botId, { logout, clearAuth: logout });
    res.json({ ok: true, status: logout ? 'logged_out' : 'disconnected' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/accounts/:botId/logout', async (req, res) => {
  try {
    const { botId } = req.params;
    const waService = getActiveWaService(botId, req);
    await waService.stopAccountSession(botId, { logout: true, clearAuth: true });
    res.json({ ok: true, status: 'logged_out' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/action/logout', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const waService = getActiveWaService(botId, req);
    await waService.stopAccountSession(botId, { logout: true, clearAuth: true });
    res.json({ ok: true, status: 'logged_out' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/config', (req, res) => {
  const cfg = dbStore.getAccountConfig(req.params.botId);
  if (!cfg) {
    return res.status(404).json({ ok: false, error: 'Konfigurasi akun tidak ditemukan.' });
  }
  res.json({ ok: true, config: cfg });
});

router.put('/accounts/:botId/config', (req, res) => {
  try {
    const saved = dbStore.saveAccountConfig(req.params.botId, req.body || {});
    invalidateSupabaseCache();
    writeRuntimeSummaryFile();
    res.json({ ok: true, config: saved });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/ai/models', async (req, res) => {
  try {
    const { provider, apiKey, customBaseUrl } = req.body || {};
    const models = await fetchAvailableModelsForProvider(provider, apiKey, customBaseUrl);
    res.json({ ok: true, models });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/test-ai', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const cfg = dbStore.getAccountConfig(botId) || {};
    const isAdmin = String(req.query.role || 'customer').toLowerCase() === 'admin';
    const userMessage = String(req.query.q || 'Halo, info layanan dan alamat lengkapnya?');

    const result = await generateAIReply(botId, cfg, {
      senderJid: `sandbox_${botId}@s.whatsapp.net`,
      senderName: isAdmin ? 'Admin Sandbox' : 'Pelanggan Uji Coba',
      senderNumber: '6281200000000',
      userMessage,
      imageAttachment: null,
      isAdmin,
      isFirstGreeting: true
    });

    res.json({
      ok: true,
      ...result,
      sample_reply: result?.reply || result?.text || result?.sample_reply || '-',
      provider_used: result?.provider || result?.provider_used || '-',
      model_used: result?.model || result?.model_used || cfg.ai_model || '-'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/ai/test', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const cfg = { ...(dbStore.getAccountConfig(botId) || {}), ...(req.body || {}) };
    const result = await generateAIReply(botId, cfg, {
      senderJid: `sandbox_${botId}@s.whatsapp.net`,
      senderName: 'Pelanggan Uji Coba',
      senderNumber: '6281200000000',
      userMessage: String(req.body?.message || 'Halo'),
      imageAttachment: null,
      isAdmin: false,
      isFirstGreeting: true
    });

    res.json({
      ok: true,
      ...result,
      reply: result?.reply || result?.text || '-'
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/accounts/:botId/test-ai', async (req, res) => {
  try {
    const { botId } = req.params;
    const cfg = dbStore.getAccountConfig(botId) || {};
    const { message, isAdmin = false, mediaUrl = '' } = req.body || {};

    const imageAttachment = mediaUrl ? readLocalUploadAsBase64(mediaUrl) : null;
    const result = await generateAIReply(botId, cfg, {
      senderJid: `sandbox_${botId}@s.whatsapp.net`,
      senderName: isAdmin ? 'Admin Sandbox' : 'Pelanggan Uji Coba',
      senderNumber: '6281200000000',
      userMessage: String(message || 'Halo, cek harga cetak spanduk 2x1 meter'),
      imageAttachment,
      isAdmin: Boolean(isAdmin),
      isFirstGreeting: true
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;