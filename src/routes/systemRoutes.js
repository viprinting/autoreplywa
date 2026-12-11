const express = require('express');
const dbStore = require('../../database');
const { sessions } = require('../state');

function verifyApiSecret(req, res, next) {
  const expectedSecret = String(process.env.API_SECRET || '').trim();
  if (!expectedSecret) return next();

  const providedSecret = String(
    req.headers['x-api-secret'] ||
    req.headers['x-api-key'] ||
    (req.headers.authorization || '').replace(/^Bearer\s+/i, '') ||
    ''
  ).trim();

  if (providedSecret !== expectedSecret) {
    return res.status(401).json({ ok: false, error: 'Unauthorized: API_SECRET tidak valid.' });
  }
  return next();
}

function createSystemRoutes(waService) {
  const router = express.Router();

  router.get('/health', async (req, res) => {
    let sqliteOk = false;
    let accountsCount = 0;
    try {
      const accounts = typeof dbStore.listAccounts === 'function' ? dbStore.listAccounts() : [];
      sqliteOk = true;
      accountsCount = accounts.length;
    } catch (_) {}

    let supabaseOk = false;
    let supabaseStatus = 0;
    try {
      const sbUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
      if (sbUrl && sbKey) {
        const r = await fetch(`${sbUrl}/rest/v1/stok?select=id&limit=1`, {
          headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` }
        });
        supabaseStatus = r.status;
        supabaseOk = r.ok;
      }
    } catch (_) {}

    return res.json({
      ok: sqliteOk && supabaseOk,
      service: 'muflih-wa-api',
      engine: String(process.env.WA_ENGINE || 'baileys').toLowerCase(),
      sqlite: { ok: sqliteOk, accountsCount },
      supabase: { ok: supabaseOk, httpStatus: supabaseStatus }
    });
  });

  router.all('/sync-history', (req, res) => {
    try {
      const hs = require('../services/historySyncService');
      const targetId = String(
        (req.body && req.body.bot_id) ||
        (req.query && req.query.bot_id) ||
        dbStore.DEFAULT_BOT_ID ||
        'bot_utama'
      ).trim();
      const syncRange = String(
        (req.body && req.body.range) ||
        (req.query && req.query.range) ||
        'all'
      ).trim();

      if (req.method === 'GET' || String((req.query && req.query.status) || '') === '1') {
        return res.json({ ok: true, progress: hs.getSyncProgress(targetId) });
      }

      const active = [];
      for (const a of (dbStore.listAccounts() || [])) {
        if (targetId && a.id !== targetId) continue;
        const rt = sessions.get(a.id);
        if (rt && rt.sock && rt.status === 'connected') {
          active.push(a.id);
          hs.triggerActiveHistoryPull(a.id, rt.sock, { range: syncRange }).catch(() => {});
        } else if (a.enabled !== 0 && a.status !== 'logged_out' && a.status !== 'qr_expired') {
          waService.startAccountSession(a.id, { resetRetry: true }).catch(() => {});
        }
      }
      return res.json({
        ok: true,
        background: true,
        range: syncRange,
        accounts: active,
        progress: hs.getSyncProgress(targetId)
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  });

  router.get('/public-config', (req, res) => {
    const autoSecret = String(process.env.AUTO_FILL_API_SECRET || 'true').toLowerCase() !== 'false'
      ? String(process.env.API_SECRET || '').trim()
      : '';
    return res.json({
      ok: true,
      apiSecret: autoSecret,
      endpointId: String(process.env.SUPABASE_ENDPOINT_ID || 'utama').trim()
    });
  });

  router.post(['/accounts/:id/logout', '/logout'], verifyApiSecret, async (req, res) => {
    try {
      const targetId = String(req.params.id || req.body?.bot_id || req.query?.bot_id || '').trim();
      if (!targetId) {
        return res.status(400).json({ ok: false, error: 'ID akun wajib diisi.' });
      }

      if (typeof waService.stopAccountSession === 'function') {
        await waService.stopAccountSession(targetId, { logout: true, clearAuth: true });
      }
      if (typeof dbStore.updateAccountStatus === 'function') {
        dbStore.updateAccountStatus(targetId, 'logged_out');
      } else if (typeof dbStore.updateBotConfig === 'function') {
        dbStore.updateBotConfig(targetId, { status: 'logged_out', qr_code: '' });
      }

      return res.json({
        ok: true,
        bot_id: targetId,
        status: 'logged_out',
        message: `Akun ${targetId} berhasil logout.`
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message || 'Gagal logout akun WhatsApp.' });
    }
  });

  router.get('/bot-config', (req, res) => {
    try {
      const botId = String((req.query && req.query.bot_id) || 'bot_utama').trim();
      const mainBotId = String((req.query && req.query.main_bot_id) || '').trim();
      if (!botId || botId === '__unassigned__') {
        return res.json({ ok: true, bot_id: botId, supabase_url: '', supabase_anon_key: '', supabase_service_role_key: '' });
      }
      const cfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(botId, false) : null;
      const effectiveMainId = mainBotId || String((cfg && cfg.parent_main_bot_id) || '').trim();
      if ((!cfg || !String(cfg.supabase_url || '').trim()) && effectiveMainId && effectiveMainId !== botId) {
        const mainCfg = typeof dbStore.getBotConfig === 'function' ? dbStore.getBotConfig(effectiveMainId, false) : null;
        if (mainCfg && String(mainCfg.supabase_url || '').trim()) {
          return res.json({
            ok: true,
            bot_id: botId,
            inherited: true,
            inherited_from: effectiveMainId,
            supabase_url: String(mainCfg.supabase_url || '').trim(),
            supabase_anon_key: String(mainCfg.supabase_anon_key || '').trim(),
            supabase_service_role_key: String(mainCfg.supabase_service_role_key || '').trim()
          });
        }
      }
      return res.json({
        ok: true,
        bot_id: botId,
        inherited: Number((cfg && cfg.supabase_inherited) || 0) === 1,
        inherited_from: String((cfg && cfg.parent_main_bot_id) || '').trim(),
        supabase_url: String((cfg && cfg.supabase_url) || '').trim(),
        supabase_anon_key: String((cfg && cfg.supabase_anon_key) || '').trim(),
        supabase_service_role_key: String((cfg && cfg.supabase_service_role_key) || '').trim(),
        admin_override_pin: String((cfg && cfg.admin_override_pin) || '').trim(),
        has_admin_password: Boolean(String((cfg && cfg.admin_override_pin) || '').trim())
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/bot-config', (req, res) => {
    try {
      const body = req.body || {};
      const query = req.query || {};
      const botId = String(body.bot_id || query.bot_id || '').trim();
      if (!botId || botId === '__unassigned__') {
        return res.status(400).json({ ok: false, error: 'ID akun WA tidak valid.' });
      }
      if (typeof dbStore.getBotConfig === 'function' && !dbStore.getBotConfig(botId, false) && typeof dbStore.createAccount === 'function') {
        dbStore.createAccount({ id: botId, name: botId });
      }
      const mainBotId = String(body.main_bot_id || '').trim();
      const isStoreMainBot = Boolean(body.is_store_main_bot) || (Boolean(mainBotId) && mainBotId === botId);
      const storeBotIds = Array.isArray(body.store_bot_ids) ? body.store_bot_ids.map(String) : [];
      let sbUrl = body.supabase_url !== undefined ? String(body.supabase_url || '').trim().replace(/\/+$/, '') : undefined;
      let sbAnon = body.supabase_anon_key !== undefined ? String(body.supabase_anon_key || '').trim() : undefined;
      let sbSvc = body.supabase_service_role_key !== undefined ? String(body.supabase_service_role_key || '').trim() : undefined;
      let isInherited = Boolean(body.inherited) ? 1 : 0;

      if (!isStoreMainBot && sbUrl === '' && mainBotId && mainBotId !== botId && typeof dbStore.getBotConfig === 'function') {
        const mainCfg = dbStore.getBotConfig(mainBotId, false);
        if (mainCfg && String(mainCfg.supabase_url || '').trim()) {
          sbUrl = String(mainCfg.supabase_url || '').trim();
          sbAnon = String(mainCfg.supabase_anon_key || '').trim();
          sbSvc = String(mainCfg.supabase_service_role_key || '').trim();
          isInherited = 1;
        }
      }

      const patch = {};
      if (sbUrl !== undefined) patch.supabase_url = sbUrl;
      if (sbAnon !== undefined) patch.supabase_anon_key = sbAnon;
      if (sbSvc !== undefined) patch.supabase_service_role_key = sbSvc;

      const rawAdminPin = body.admin_override_pin !== undefined ? body.admin_override_pin : body.admin_override_password;
      if (rawAdminPin !== undefined) {
        patch.admin_override_pin = String(rawAdminPin || '').trim();
        if (Boolean(body.apply_password_all_bots) && typeof dbStore.listAccounts === 'function') {
          for (const acc of dbStore.listAccounts()) {
            if (acc && acc.id && acc.id !== botId) {
              dbStore.updateBotConfig(acc.id, { admin_override_pin: patch.admin_override_pin });
            }
          }
        }
      }

      if (!isStoreMainBot && mainBotId) {
        patch.parent_main_bot_id = mainBotId;
        patch.supabase_inherited = isInherited;
      } else if (isStoreMainBot) {
        patch.parent_main_bot_id = '';
        patch.supabase_inherited = 0;
      }

      if (Object.keys(patch).length > 0 && typeof dbStore.updateBotConfig === 'function') {
        dbStore.updateBotConfig(botId, patch);
      }

      if (isStoreMainBot && sbUrl && storeBotIds.length > 0 && typeof dbStore.getBotConfig === 'function' && typeof dbStore.updateBotConfig === 'function') {
        for (const otherId of storeBotIds) {
          const cleanOther = String(otherId || '').trim();
          if (!cleanOther || cleanOther === botId || cleanOther === '__unassigned__') continue;
          const otherCfg = dbStore.getBotConfig(cleanOther, false);
          if (!otherCfg) continue;
          const otherHasCustom = Boolean(String(otherCfg.supabase_url || '').trim()) && Number(otherCfg.supabase_inherited || 0) !== 1;
          if (!otherHasCustom) {
            dbStore.updateBotConfig(cleanOther, {
              supabase_url: sbUrl,
              supabase_anon_key: sbAnon || '',
              supabase_service_role_key: sbSvc || '',
              parent_main_bot_id: botId,
              supabase_inherited: 1
            });
          } else if (!otherCfg.parent_main_bot_id) {
            dbStore.updateBotConfig(cleanOther, { parent_main_bot_id: botId });
          }
        }
      }
      return res.json({ ok: true, bot_id: botId, inherited: isInherited === 1 });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/rules/copy', verifyApiSecret, (req, res) => {
    try {
      const body = req.body || {};
      const sourceBotId = String(body.source_bot_id || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
      const targetBotIds = body.target_bot_ids || body.target_bot_id || [];
      const mode = String(body.mode || 'replace').trim();
      const includeConfig = body.include_config !== false;

      const summary = dbStore.copyAutoReplyToBots(sourceBotId, targetBotIds, {
        mode,
        includeConfig
      });

      return res.json({
        ok: true,
        ...summary
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message || 'Gagal menyalin pengaturan auto-reply.' });
    }
  });

  router.use('/rules', (req, res, next) => {
    if (
      req.method === 'POST' &&
      req.path !== '/copy' &&
      req.query &&
      req.query.bot_id &&
      req.body &&
      typeof req.body === 'object'
    ) {
      const qBotId = String(req.query.bot_id).trim();
      if (qBotId && qBotId !== '__unassigned__') {
        if (Array.isArray(req.body)) {
          req.body.forEach((item) => { if (item && typeof item === 'object') item.bot_id = qBotId; });
        } else {
          req.body.bot_id = qBotId;
          if (Array.isArray(req.body.rules)) {
            req.body.rules.forEach((item) => { if (item && typeof item === 'object') item.bot_id = qBotId; });
          }
        }
      }
    }
    next();
  });

  return router;
}

module.exports = createSystemRoutes;
