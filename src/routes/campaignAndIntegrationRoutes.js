const express = require('express');
const fs = require('fs');
const path = require('path');

const dbStore = require('../../database');
const { sessions, getHistorySyncStatus } = require('../state');
const {
  writeRuntimeSummaryFile,
  parsePhoneList
} = require('../utils/helpers');
const supabaseService = require('../services/supabaseService');
const {
  isSupabaseConfigured,
  invalidateSupabaseCache,
  getCatalogProducts,
  getStockItems,
  getSalesRecapByDate,
  getMonthlySalesRecap
} = supabaseService;
const {
  getActiveWaService,
  getTargetBotId,
  buildRecentLogsList
} = require('./apiHelpers');

function loadAutoSaveContactService() {
  const candidates = [
    path.resolve(__dirname, '../services/autoSaveContactService.js'),
    path.resolve(__dirname, './autoSaveContactService.js')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return require(p);
  }
  return null;
}

const router = express.Router();

// ============================================================================
// BROADCAST MASSAL & PESAN TERJADWAL
// ============================================================================
function handleCreateBroadcast(botId, body, res) {
  try {
    const {
      title,
      message_template,
      media_url = '',
      recipients = [],
      raw_numbers = '',
      min_delay_sec = 8,
      max_delay_sec = 18,
      batch_size = 15,
      batch_pause_sec,
      batch_pause_min,
      ignore_safe_hours,
      safe_hours_only
    } = body || {};

    const normalizedRecipients = [];
    const seen = new Set();

    for (const r of Array.isArray(recipients) ? recipients : []) {
      const phones = parsePhoneList(r?.phone || r);
      for (const p of phones) {
        if (!seen.has(p)) {
          seen.add(p);
          normalizedRecipients.push({ phone: p, name: String(r?.name || 'Kak').trim() });
        }
      }
    }

    for (const p of parsePhoneList(raw_numbers)) {
      if (!seen.has(p)) {
        seen.add(p);
        normalizedRecipients.push({ phone: p, name: 'Kak' });
      }
    }

    if (normalizedRecipients.length === 0) {
      return res.status(400).json({ ok: false, error: 'Daftar nomor penerima broadcast kosong.' });
    }

    const resolvedPauseSec =
      batch_pause_sec !== undefined
        ? Number(batch_pause_sec)
        : batch_pause_min !== undefined
          ? Number(batch_pause_min) * 60
          : 120;

    const resolvedIgnoreSafeHours =
      ignore_safe_hours !== undefined
        ? Boolean(ignore_safe_hours)
        : safe_hours_only !== undefined
          ? !Boolean(safe_hours_only)
          : false;

    const campaign = dbStore.createBroadcastCampaign(botId, {
      title: String(title || `Broadcast ${new Date().toLocaleDateString('id-ID')}`).trim(),
      message_template: String(message_template || '').trim(),
      media_url: String(media_url || '').trim(),
      recipients: normalizedRecipients,
      min_delay_sec: Number(min_delay_sec),
      max_delay_sec: Number(max_delay_sec),
      batch_size: Number(batch_size),
      batch_pause_sec: resolvedPauseSec,
      ignore_safe_hours: resolvedIgnoreSafeHours ? 1 : 0
    });

    return res.json({ ok: true, id: campaign?.id, broadcast: campaign, campaign });
  } catch (err) {
    return res.status(400).json({ ok: false, error: err.message });
  }
}

router.post('/broadcasts', (req, res) => {
  return handleCreateBroadcast(getTargetBotId(req), req.body || {}, res);
});

router.get('/broadcasts/:broadcastId/recipients', (req, res) => {
  const botId = getTargetBotId(req);
  const recipients =
    typeof dbStore.listBroadcastRecipients === 'function'
      ? dbStore.listBroadcastRecipients(botId, Number(req.params.broadcastId))
      : [];
  res.json({ ok: true, recipients });
});

router.post('/broadcasts/:broadcastId/status', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    dbStore.updateBroadcastStatus(botId, Number(req.params.broadcastId), req.body?.status);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/broadcasts/:broadcastId', (req, res) => {
  try {
    const botId = getTargetBotId(req);
    if (typeof dbStore.deleteBroadcastCampaign === 'function') {
      dbStore.deleteBroadcastCampaign(botId, Number(req.params.broadcastId));
    } else {
      dbStore.updateBroadcastStatus(botId, Number(req.params.broadcastId), 'cancelled');
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/broadcasts', (req, res) => {
  const broadcasts = dbStore.listBroadcasts ? dbStore.listBroadcasts(req.params.botId) : [];
  res.json({ ok: true, broadcasts });
});

router.post('/accounts/:botId/broadcasts', (req, res) => {
  return handleCreateBroadcast(req.params.botId, req.body || {}, res);
});

router.post('/accounts/:botId/broadcasts/:broadcastId/status', (req, res) => {
  try {
    const { status } = req.body || {};
    dbStore.updateBroadcastStatus(req.params.botId, Number(req.params.broadcastId), status);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/scheduled', (req, res) => {
  const items = dbStore.listScheduledMessages
    ? dbStore.listScheduledMessages(req.params.botId)
    : [];
  res.json({ ok: true, items });
});

router.post('/accounts/:botId/scheduled', (req, res) => {
  try {
    const item = dbStore.createScheduledMessage(req.params.botId, req.body || {});
    res.json({ ok: true, item });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.delete('/accounts/:botId/scheduled/:id', (req, res) => {
  try {
    dbStore.deleteScheduledMessage(req.params.botId, Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ============================================================================
// LAPORAN CHAT, SINKRONISASI SUPABASE, PRICING & AUTO-SAVE GOOGLE CONTACTS
// ============================================================================
router.get('/reports', (req, res) => {
  const botId = getTargetBotId(req);
  const days = Math.max(1, Number(req.query.days || 7));
  const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const logs = buildRecentLogsList(botId, { sinceMs, maxThreads: 300, perThreadLimit: 100 });
  res.json({ ok: true, logs });
});

router.post('/action/sync', async (req, res) => {
  try {
    const waService = getActiveWaService();
    const botId = getTargetBotId(req);
    const rt = sessions.get(botId);
    const syncedAt = new Date().toISOString();
    const configPatch = { last_synced_at: syncedAt };

    if (rt?.status === 'connected' && typeof waService.listJoinedGroups === 'function') {
      try {
        const rawGroups = await waService.listJoinedGroups(botId);
        if (Array.isArray(rawGroups)) {
          configPatch.saved_groups = rawGroups.map((g) => ({
            group_jid: g.id || g.jid || g.group_jid,
            subject: g.subject || g.name || g.id || g.jid
          }));
        }
      } catch (_) {}
    }

    if (typeof dbStore.saveAccountConfig === 'function') {
      dbStore.saveAccountConfig(botId, configPatch);
    }
    writeRuntimeSummaryFile();

    return res.json({
      ok: true,
      botId,
      syncedAt,
      historySync: getHistorySyncStatus(botId),
      message: 'Riwayat chat & data WhatsApp di database server lokal berhasil diperbarui.'
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/webhook/supabase-sync', (req, res) => {
  try {
    const payload = req.body || {};
    const table = String(payload.table || '').trim();
    const eventType = String(payload.type || payload.eventType || 'UPDATE').trim().toUpperCase();
    const record = payload.record || null;
    const oldRecord = payload.old_record || payload.oldRecord || null;
    const botId = getTargetBotId(req);

    if (table && typeof dbStore.applySupabaseWebhookEvent === 'function') {
      dbStore.applySupabaseWebhookEvent(botId, table, eventType, record, oldRecord);
    }

    invalidateSupabaseCache(table);
    return res.json({ ok: true, table, eventType });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/accounts/:botId/supabase/overview', async (req, res) => {
  try {
    const cfg = dbStore.getAccountConfig(req.params.botId) || {};
    if (!isSupabaseConfigured(cfg)) {
      return res.json({ ok: true, configured: false });
    }

    const forceRefresh = req.query.refresh === '1';
    if (forceRefresh) invalidateSupabaseCache();

    const [products, stocks, daily, monthly] = await Promise.all([
      getCatalogProducts(cfg, { forceRefresh }),
      getStockItems(cfg, { forceRefresh }),
      getSalesRecapByDate(cfg, '', { forceRefresh }),
      getMonthlySalesRecap(cfg, '', { forceRefresh })
    ]);

    res.json({
      ok: true,
      configured: true,
      catalogCount: products.length,
      stockCount: stocks.length,
      lowStockCount: stocks.filter((s) => s.isLow).length,
      dailyRecap: daily,
      monthlyRecap: monthly
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/pricing-config', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const cfg = dbStore.getAccountConfig(botId) || { id: botId };
    const forceRefresh = req.query.refresh === '1';
    if (forceRefresh) invalidateSupabaseCache('products');
    const pricingConfig = supabaseService.getLocalPriceAdjustmentsConfig(cfg);
    const products = await getCatalogProducts(cfg, { forceRefresh });
    res.json({ ok: true, bot_id: botId, pricingConfig, products });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/pricing-config', async (req, res) => {
  try {
    const botId = getTargetBotId(req);
    const rules = Array.isArray(req.body?.rules) ? req.body.rules : [];
    const productOverrides =
      req.body?.productOverrides && typeof req.body.productOverrides === 'object'
        ? req.body.productOverrides
        : {};
    const jsonStr = JSON.stringify({ rules, productOverrides });
    const savedCfg = dbStore.saveAccountConfig(botId, { price_adjustments_json: jsonStr });
    invalidateSupabaseCache('products');
    const pricingConfig = supabaseService.getLocalPriceAdjustmentsConfig(savedCfg || botId);
    const products = await getCatalogProducts(savedCfg || botId, { forceRefresh: false });
    res.json({ ok: true, bot_id: botId, pricingConfig, products });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.get('/bots/:botId/auto-save-contact', (req, res) => {
  try {
    const svc = loadAutoSaveContactService();
    if (!svc) return res.status(404).json({ ok: false, error: 'Modul autoSaveContactService tidak ditemukan.' });
    const data = svc.getSettings(req.params.botId);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/bots/:botId/auto-save-contact', (req, res) => {
  try {
    const svc = loadAutoSaveContactService();
    if (!svc) return res.status(404).json({ ok: false, error: 'Modul autoSaveContactService tidak ditemukan.' });
    const data = svc.saveSettings(req.params.botId, req.body || {});
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/bots/:botId/auto-save-contact/test', async (req, res) => {
  try {
    const svc = loadAutoSaveContactService();
    if (!svc) return res.status(404).json({ ok: false, error: 'Modul autoSaveContactService tidak ditemukan.' });
    const settings = svc.getSettings(req.params.botId);
    const result = await svc.pushToGoogleContacts(
      settings,
      req.body?.name || 'Tes Kontak Bot WA',
      req.body?.phone || '6281200000001',
      req.params.botId
    );
    if (!result.ok) return res.status(400).json(result);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

  // ============================================================================
  // SUPPLIER_CONTACTS_API_STAGE3: Manajemen Kontak Supplier & Konfirmasi Admin
  // ============================================================================
  const supplierContactSvc = require('../services/autoSaveContactService');

  const resolveSupplierBotId = (req) =>
    String(
      req.query?.botId || req.query?.bot_id || req.body?.botId || req.body?.bot_id ||
      req.headers?.['x-bot-id'] ||
      'bot_utama'
    ).trim() || 'bot_utama';

  // 1. Ambil daftar kontak supplier (+ antrean konfirmasi pending)
  router.get(['/supplier-contacts', '/api/supplier-contacts'], (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const search = String(req.query?.search || '').trim();
      const category = String(req.query?.category || '').trim();
      const suppliers = supplierContactSvc.listSupplierContacts(botId, { search, category });
      const pending = supplierContactSvc.listPendingSupplierConfirms(botId);
      return res.json({
        ok: true,
        botId,
        suppliers,
        pending,
        totalSuppliers: suppliers.length,
        totalPending: pending.length
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 2. Tambah atau perbarui kontak supplier secara manual dari dashboard
  router.post(['/supplier-contacts', '/api/supplier-contacts'], async (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const phone = String(req.body?.phone || req.body?.number || '').trim();
      const name = String(req.body?.name || '').trim();
      if (!phone) {
        return res.status(400).json({ ok: false, error: 'Nomor WhatsApp supplier wajib diisi.' });
      }
      if (!name) {
        return res.status(400).json({ ok: false, error: 'Nama supplier wajib diisi.' });
      }
      const supplier = await supplierContactSvc.upsertSupplierContact(botId, {
        phone,
        name,
        company_name: req.body?.company_name !== undefined ? req.body.company_name : name,
        category: req.body?.category || 'PEMBELIAN',
        notes: req.body?.notes || '',
        source: 'dashboard_manual',
        syncGoogle: req.body?.syncGoogle !== false
      });
      return res.json({ ok: true, supplier });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  // 3. Edit kontak supplier berdasarkan ID
  router.put(['/supplier-contacts/:id', '/api/supplier-contacts/:id'], async (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const targetId = Number(req.params.id);
      const allSuppliers = supplierContactSvc.listSupplierContacts(botId);
      const existing = allSuppliers.find((item) => Number(item.id) === targetId);

      const nextPhone = supplierContactSvc.normalizePhoneDigits(
        req.body?.phone || existing?.phone || ''
      );
      if (!supplierContactSvc.isValidRealPhone(nextPhone)) {
        return res.status(400).json({ ok: false, error: 'Nomor WhatsApp supplier tidak valid.' });
      }

      if (existing && existing.phone !== nextPhone) {
        supplierContactSvc.deleteSupplierContact(botId, existing.id);
      }

      const nextName = String(req.body?.name || existing?.name || '').trim();
      const supplier = await supplierContactSvc.upsertSupplierContact(botId, {
        phone: nextPhone,
        name: nextName,
        company_name:
          req.body?.company_name !== undefined
            ? req.body.company_name
            : existing?.company_name || nextName,
        category: req.body?.category || existing?.category || 'PEMBELIAN',
        notes: req.body?.notes !== undefined ? req.body.notes : existing?.notes || '',
        source: existing?.source || 'dashboard_edit',
        syncGoogle: req.body?.syncGoogle !== false
      });

      return res.json({ ok: true, supplier });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  // 4. Hapus kontak supplier berdasarkan ID atau nomor telepon
  router.delete(['/supplier-contacts/:identifier', '/api/supplier-contacts/:identifier'], (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const deleted = supplierContactSvc.deleteSupplierContact(botId, req.params.identifier);
      if (!deleted) {
        return res.status(404).json({ ok: false, error: 'Kontak supplier tidak ditemukan.' });
      }
      return res.json({ ok: true, deleted: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 5. Daftar antrean konfirmasi supplier yang masih pending
  router.get(['/supplier-contacts/pending', '/api/supplier-contacts/pending'], (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const pending = supplierContactSvc.listPendingSupplierConfirms(botId);
      return res.json({ ok: true, pending, total: pending.length });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // 6. Setujui (approve) atau abaikan (reject) antrean konfirmasi supplier dari dashboard
  router.post(['/supplier-contacts/pending/:id/resolve', '/api/supplier-contacts/pending/:id/resolve'], async (req, res) => {
    try {
      const botId = resolveSupplierBotId(req);
      const action = String(req.body?.action || 'approve').trim().toLowerCase();
      const customName = String(req.body?.customName || req.body?.name || '').trim();
      const customCategory = String(req.body?.customCategory || req.body?.category || '').trim();

      const result = await supplierContactSvc.resolveSupplierConfirmRequest(botId, {
        id: Number(req.params.id),
        action,
        customName,
        customCategory
      });

      if (!result.ok) {
        return res.status(400).json(result);
      }
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

module.exports = router;
