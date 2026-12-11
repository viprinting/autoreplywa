const crypto = require('crypto');
const { db, DEFAULT_BOT_ID, nowIso, normalizeBotId, normalizePhone } = require('./core');
const { ensureDefaultAccount, ensurePollOptionsSchema } = require('./schema');

function normalizeEngineValue(rawEngine, fallback = '') {
  const clean = String(rawEngine || '').toLowerCase().trim();
  if (clean === 'wwebjs' || clean === '3001') return 'wwebjs';
  if (clean === 'baileys' || clean === '3000') return 'baileys';
  return fallback;
}

function ensureAccountsExtraColumns() {
  try {
    const existingCols = new Set(db.prepare('PRAGMA table_info(wa_bot_config)').all().map((col) => col.name));
    if (!existingCols.has('wa_engine')) {
      db.prepare("ALTER TABLE wa_bot_config ADD COLUMN wa_engine TEXT DEFAULT 'wwebjs'").run();
    }
    if (!existingCols.has('phone')) {
      db.prepare("ALTER TABLE wa_bot_config ADD COLUMN phone TEXT DEFAULT ''").run();
    }
    if (!existingCols.has('last_error')) {
      db.prepare("ALTER TABLE wa_bot_config ADD COLUMN last_error TEXT DEFAULT ''").run();
    }
  } catch (_) {}
}

function formatBotConfig(row) {
  if (!row) return null;
  const policy =
    row.admin_assist_policy ||
    (row.admin_mode_assist ? 'rules_only' : 'off');
  let groupTargets = [];
  try {
    const parsed = JSON.parse(row.group_forward_targets || '[]');
    if (Array.isArray(parsed)) groupTargets = parsed;
  } catch (_) {}

  const resolvedEngine = normalizeEngineValue(
    row.wa_engine,
    normalizeEngineValue(process.env.WA_ENGINE, 'wwebjs')
  );

  return {
    ...row,
    account_name: row.name,
    wa_engine: resolvedEngine,
    phone: normalizePhone(row.phone || row.store_wa_number || ''),
    last_error: String(row.last_error || ''),
    bank_name: row.store_bank_name || '',
    account_number: row.store_account_number || '',
    account_holder: row.store_account_holder || '',
    enabled: Boolean(row.enabled),
    ai_enabled: Boolean(row.ai_enabled),
    admin_mode_assist: policy !== 'off',
    admin_assist_policy: policy,
    bot_footer_enabled: Boolean(row.bot_footer_enabled),
    bot_footer_text: String(row.bot_footer_text || ''),
    allow_self_command: row.allow_self_command !== undefined ? Boolean(row.allow_self_command) : true,
    allow_group_reply: Boolean(row.allow_group_reply),
    off_hours_enabled: row.off_hours_enabled !== undefined && row.off_hours_enabled !== null
      ? Boolean(row.off_hours_enabled)
      : Boolean(String(row.off_hours_reply || '').trim()),
    off_hours_cooldown_min: Number(row.off_hours_cooldown_min ?? 60),
    off_hours: {
      enabled: row.off_hours_enabled !== undefined && row.off_hours_enabled !== null
        ? Boolean(row.off_hours_enabled)
        : Boolean(String(row.off_hours_reply || '').trim()),
      days: String(row.off_hours_days ?? '0'),
      start: String(row.off_hours_start || '18:00'),
      end: String(row.off_hours_end || '08:00'),
      cooldown_min: Number(row.off_hours_cooldown_min ?? 60),
      reply: String(row.off_hours_reply || '')
    },
    group_forward_targets: groupTargets
  };
}

function listAccounts() {
  ensureDefaultAccount();
  ensureAccountsExtraColumns();
  const rows = db
    .prepare(`
      SELECT c.*,
             (SELECT COUNT(*) FROM wa_admin_queue q WHERE q.bot_id = c.id AND q.needs_reply = 1) AS waiting_count
      FROM wa_bot_config c
      ORDER BY CASE WHEN c.id = ? THEN 0 ELSE 1 END, c.created_at ASC
    `)
    .all(DEFAULT_BOT_ID);
  return rows.map((r) => ({
    ...formatBotConfig(r),
    waiting_count: Number(r.waiting_count || 0)
  }));
}

function createAccount(rawInput) {
  ensureAccountsExtraColumns();
  const isObj = rawInput && typeof rawInput === 'object';
  const cleanName =
    String(isObj ? rawInput.name || rawInput.account_name || '' : rawInput || '').trim() ||
    `Akun WA #${listAccounts().length + 1}`;
  const customId = isObj && rawInput.id ? String(rawInput.id).trim() : '';
  const newId = customId || `bot_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const roleName = String((isObj && rawInput.bot_role_name) || 'Customer Service').trim();
  const storeName = String((isObj && rawInput.store_name) || '').trim();
  const chosenEngine = normalizeEngineValue(
    isObj ? (rawInput.engine || rawInput.wa_engine) : '',
    normalizeEngineValue(process.env.WA_ENGINE, 'wwebjs')
  );
  const ts = nowIso();

  db.prepare(`
    INSERT INTO wa_bot_config (
      id, name, status, enabled, bot_role_name, reply_target_mode,
      ai_enabled, ai_model, ai_system_prompt, store_name, wa_engine, created_at, updated_at
    ) VALUES (?, ?, 'disconnected', 1, ?, 'customers_and_admin', 0, 'openai/gpt-oss-120b', '', ?, ?, ?, ?)
  `).run(newId, cleanName, roleName, storeName, chosenEngine, ts, ts);

  return getBotConfig(newId, false);
}

function updateBotConfig(botId, payload = {}) {
  ensureAccountsExtraColumns();
  if (payload && typeof payload.off_hours === 'object' && payload.off_hours !== null) {
    const oh = payload.off_hours;
    if (oh.enabled !== undefined && payload.off_hours_enabled === undefined) payload.off_hours_enabled = oh.enabled ? 1 : 0;
    if (oh.days !== undefined && payload.off_hours_days === undefined) payload.off_hours_days = String(oh.days);
    if (oh.start !== undefined && payload.off_hours_start === undefined) payload.off_hours_start = String(oh.start);
    if (oh.end !== undefined && payload.off_hours_end === undefined) payload.off_hours_end = String(oh.end);
    if (oh.cooldown_min !== undefined && payload.off_hours_cooldown_min === undefined) payload.off_hours_cooldown_min = Number(oh.cooldown_min);
    if (oh.reply !== undefined && payload.off_hours_reply === undefined) payload.off_hours_reply = String(oh.reply);
  }
  const targetId = String(botId || DEFAULT_BOT_ID).trim() || DEFAULT_BOT_ID;
  let existing = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(targetId);
  if (!existing && targetId === DEFAULT_BOT_ID) {
    ensureDefaultAccount();
    existing = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(targetId);
  }
  if (!existing) throw new Error(`Akun WhatsApp (${targetId}) tidak ditemukan.`);

  const normalizedPayload = { ...payload };
  if (normalizedPayload.account_name !== undefined && normalizedPayload.name === undefined) {
    normalizedPayload.name = normalizedPayload.account_name;
  }
  if (normalizedPayload.engine !== undefined && normalizedPayload.wa_engine === undefined) {
    normalizedPayload.wa_engine = normalizedPayload.engine;
  }
  if (normalizedPayload.wa_engine !== undefined) {
    const normEng = normalizeEngineValue(normalizedPayload.wa_engine, '');
    if (normEng) {
      normalizedPayload.wa_engine = normEng;
    } else {
      delete normalizedPayload.wa_engine;
    }
  }
  if (normalizedPayload.phone !== undefined) {
    normalizedPayload.phone = normalizedPayload.phone ? normalizePhone(normalizedPayload.phone) : '';
    if (normalizedPayload.phone && !String(existing.store_wa_number || '').trim() && normalizedPayload.store_wa_number === undefined) {
      normalizedPayload.store_wa_number = normalizedPayload.phone;
    }
  }
  if (normalizedPayload.admin_override_password !== undefined && normalizedPayload.admin_override_pin === undefined) {
    normalizedPayload.admin_override_pin = normalizedPayload.admin_override_password;
  }
  if (normalizedPayload.bank_name !== undefined && normalizedPayload.store_bank_name === undefined) {
    normalizedPayload.store_bank_name = normalizedPayload.bank_name;
  }
  if (normalizedPayload.account_number !== undefined && normalizedPayload.store_account_number === undefined) {
    normalizedPayload.store_account_number = normalizedPayload.account_number;
  }
  if (normalizedPayload.account_holder !== undefined && normalizedPayload.store_account_holder === undefined) {
    normalizedPayload.store_account_holder = normalizedPayload.account_holder;
  }

  if (normalizedPayload.admin_assist_policy !== undefined) {
    normalizedPayload.admin_mode_assist = normalizedPayload.admin_assist_policy !== 'off' ? 1 : 0;
  } else if (normalizedPayload.admin_mode_assist !== undefined) {
    const isOn = Boolean(normalizedPayload.admin_mode_assist);
    const currentPolicy = existing.admin_assist_policy || 'off';
    normalizedPayload.admin_assist_policy = isOn
      ? currentPolicy === 'off'
        ? 'rules_only'
        : currentPolicy
      : 'off';
  }

  const allowedFields = [
    'name',
    'wa_engine',
    'phone',
    'last_error',
    'status',
    'qr_code',
    'enabled',
    'bot_role_name',
    'reply_target_mode',
    'admin_numbers',
    'whitelist_numbers',
    'admin_override_pin',
    'admin_command_prefix',
    'allow_self_command',
    'allow_group_reply',
    'group_trigger_prefix',
    'admin_assist_policy',
    'ai_handover_reply_mode',
    'bot_footer_enabled',
    'bot_footer_text',
    'ai_enabled',
    'ai_mode',
    'ai_model',
    'ai_system_prompt',
    'ai_admin_prompt',
    'ai_runtime_prompt',
    'ai_business_knowledge',
    'groq_api_key',
    'gemini_api_key',
    'openrouter_api_key',
    'supabase_url',
    'supabase_anon_key',
    'supabase_service_role_key',
    'parent_main_bot_id',
    'supabase_inherited',
    'supabase_endpoint_id',
    'excluded_numbers',
    'admin_mode_assist',
    'off_hours_enabled',
    'off_hours_days',
    'off_hours_start',
    'off_hours_end',
    'off_hours_reply',
    'off_hours_cooldown_min',
    'store_name',
    'store_admin_name',
    'store_wa_number',
    'store_website',
    'store_address',
    'store_maps_url',
    'store_bank_name',
    'store_account_number',
    'store_account_holder',
    'store_extra_accounts',
    'store_qris_image',
    'store_qris_merchant',
    'price_adjustments_json',
    'group_forward_targets',
    'last_synced_at'
  ];

  const boolFields = new Set([
    'enabled',
    'ai_enabled',
    'admin_mode_assist',
    'allow_self_command',
    'allow_group_reply',
    'bot_footer_enabled',
    'off_hours_enabled'
  ]);
  const intFields = new Set(['off_hours_cooldown_min', 'supabase_inherited']);

  if (
    normalizedPayload.reply_target_mode !== undefined &&
    !['customers_and_admin', 'customers_only', 'admin_only'].includes(normalizedPayload.reply_target_mode)
  ) {
    delete normalizedPayload.reply_target_mode;
  }

  const existingCols = new Set(db.prepare('PRAGMA table_info(wa_bot_config)').all().map((col) => col.name));
  const clauses = [];
  const values = [];

  for (const field of allowedFields) {
    if (
      !Object.prototype.hasOwnProperty.call(normalizedPayload, field) ||
      normalizedPayload[field] === undefined
    ) {
      continue;
    }
    let val = normalizedPayload[field];
    if (field === 'group_forward_targets') {
      val = Array.isArray(val) ? JSON.stringify(val) : String(val || '[]');
    } else if (boolFields.has(field)) {
      val = val ? 1 : 0;
    } else if (intFields.has(field)) {
      val = Math.max(0, Number(val) || 0);
    } else {
      val = String(val ?? '');
    }

    if (!existingCols.has(field)) {
      db.prepare(
        'ALTER TABLE wa_bot_config ADD COLUMN ' +
          field +
          (boolFields.has(field) || intFields.has(field) ? ' INTEGER DEFAULT 0' : ' TEXT')
      ).run();
      existingCols.add(field);
    }
    clauses.push(`${field} = ?`);
    values.push(val);
  }

  if (clauses.length > 0) {
    clauses.push('updated_at = ?');
    values.push(nowIso());
    values.push(targetId);
    db.prepare(`UPDATE wa_bot_config SET ${clauses.join(', ')} WHERE id = ?`).run(...values);
  }

  return getBotConfig(targetId, false);
}

function deleteAccount(targetId) {
  const id = String(targetId || '').trim();
  if (!id || id === DEFAULT_BOT_ID) {
    throw new Error('Akun utama (bot_utama) tidak dapat dihapus.');
  }

  const tx = db.transaction((accountId) => {
    db.prepare('DELETE FROM wa_rules WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_logs WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_admin_queue WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_contacts WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_broadcast_recipients WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_broadcasts WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_bot_config WHERE id = ?').run(accountId);
    db.prepare('DELETE FROM wa_groups WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_processed_messages WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_pending_transfers WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM wa_scheduled_messages WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_sync_meta WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_products WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_stok WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_transaksi WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_piutang WHERE bot_id = ?').run(accountId);
    db.prepare('DELETE FROM sb_utang WHERE bot_id = ?').run(accountId);
  });

  tx(id);
}

function getBotConfig(botId = DEFAULT_BOT_ID, autoCreate = true) {
  ensureAccountsExtraColumns();
  const targetId = normalizeBotId(botId);
  let row = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(targetId);
  if (!row && autoCreate && targetId === DEFAULT_BOT_ID) {
    ensureDefaultAccount();
    row = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(targetId);
  }
  return formatBotConfig(row);
}

function getAccountById(id) {
  ensureAccountsExtraColumns();
  const targetId = normalizeBotId(id);
  const row = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(targetId);
  if (!row) return null;
  return {
    ...formatBotConfig(row),
    phone: normalizePhone(row.phone || row.store_wa_number || '')
  };
}

function getAccountConfig(botId) {
  return getBotConfig(botId, true);
}

function updateAccountStatus(botId, status, phone = null) {
  const targetId = String(botId || DEFAULT_BOT_ID).trim() || DEFAULT_BOT_ID;
  const existing = db.prepare('SELECT id, store_wa_number FROM wa_bot_config WHERE id = ?').get(targetId);
  if (!existing) return null;

  const updates = { status: String(status || 'disconnected') };
  if (updates.status !== 'qr') {
    updates.qr_code = '';
  }
  if (phone !== null) {
    updates.phone = phone ? normalizePhone(phone) : '';
    if (updates.phone && !String(existing.store_wa_number || '').trim()) {
      updates.store_wa_number = updates.phone;
    }
  }
  return updateBotConfig(targetId, updates);
}

function updateAccount(botId, payload = {}) {
  return updateBotConfig(botId, payload);
}

function saveAccountConfig(botId, payload = {}) {
  return updateBotConfig(botId, payload);
}

function getPollOptionsConfig(botId = DEFAULT_BOT_ID) {
  const cleanBotId = String(botId || DEFAULT_BOT_ID).trim();
  ensurePollOptionsSchema();

  const row =
    db
      .prepare(`
        SELECT poll_options_enabled, poll_options_style, poll_options_title, poll_options_target,
               poll_options_trigger, poll_options_keywords, poll_options_items
        FROM wa_bot_config
        WHERE id = ?
      `)
      .get(cleanBotId) || {};

  let parsedItems = [];
  try {
    const raw = row.poll_options_items;
    if (Array.isArray(raw)) parsedItems = raw;
    else if (typeof raw === 'string' && raw.trim()) parsedItems = JSON.parse(raw);
  } catch (_) {
    parsedItems = [];
  }

  return {
    poll_options_enabled: Number(row.poll_options_enabled || 0) === 1 ? 1 : 0,
    poll_options_style: String(row.poll_options_style || 'text_numbered').trim(),
    poll_options_title: String(row.poll_options_title || 'Silakan pilih opsi berikut:').trim(),
    poll_options_target: String(row.poll_options_target || 'customers_and_admin').trim(),
    poll_options_trigger: String(row.poll_options_trigger || 'keyword_or_first').trim(),
    poll_options_keywords: String(row.poll_options_keywords || 'menu, opsi, bantuan, pilihan').trim(),
    poll_options_items: Array.isArray(parsedItems) ? parsedItems : []
  };
}

function savePollOptionsConfig(botId = DEFAULT_BOT_ID, payload = {}) {
  const cleanBotId = String(botId || DEFAULT_BOT_ID).trim();
  ensurePollOptionsSchema();

  const current = getPollOptionsConfig(cleanBotId);
  const nextEnabled =
    payload.poll_options_enabled !== undefined
      ? (payload.poll_options_enabled === true ||
        Number(payload.poll_options_enabled) === 1 ||
        String(payload.poll_options_enabled).toLowerCase() === 'true'
          ? 1
          : 0)
      : current.poll_options_enabled;

  const nextStyle =
    payload.poll_options_style !== undefined
      ? String(payload.poll_options_style || 'text_numbered').trim()
      : current.poll_options_style;

  const nextTitle =
    payload.poll_options_title !== undefined
      ? String(payload.poll_options_title || '').trim() || 'Silakan pilih opsi berikut:'
      : current.poll_options_title;

  const nextTarget =
    payload.poll_options_target !== undefined
      ? String(payload.poll_options_target || 'customers_and_admin').trim()
      : current.poll_options_target;

  const nextTrigger =
    payload.poll_options_trigger !== undefined
      ? String(payload.poll_options_trigger || 'keyword_or_first').trim()
      : current.poll_options_trigger;

  const nextKeywords =
    payload.poll_options_keywords !== undefined
      ? String(payload.poll_options_keywords || '').trim()
      : current.poll_options_keywords;

  let nextItems = current.poll_options_items;
  if (payload.poll_options_items !== undefined) {
    let rawList = payload.poll_options_items;
    if (typeof rawList === 'string') {
      try {
        rawList = JSON.parse(rawList);
      } catch (_) {
        rawList = [];
      }
    }
    if (Array.isArray(rawList)) {
      nextItems = rawList
        .map((item) => ({
          label: String(item?.label || item?.text || '').trim().slice(0, 100),
          reply: String(item?.reply || '').trim()
        }))
        .filter((item) => item.label)
        .slice(0, 12);
    }
  }

  db.prepare(`
    UPDATE wa_bot_config
    SET poll_options_enabled = ?,
        poll_options_style = ?,
        poll_options_title = ?,
        poll_options_target = ?,
        poll_options_trigger = ?,
        poll_options_keywords = ?,
        poll_options_items = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    nextEnabled,
    nextStyle,
    nextTitle,
    nextTarget,
    nextTrigger,
    nextKeywords,
    JSON.stringify(nextItems),
    new Date().toISOString(),
    cleanBotId
  );

  return getPollOptionsConfig(cleanBotId);
}

module.exports = {
  formatBotConfig,
  listAccounts,
  createAccount,
  updateBotConfig,
  deleteAccount,
  getBotConfig,
  getAccountById,
  getAccountConfig,
  updateAccountStatus,
  updateAccount,
  saveAccountConfig,
  getPollOptionsConfig,
  savePollOptionsConfig
};