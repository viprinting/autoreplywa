const { db, DEFAULT_BOT_ID, nowIso } = require('./core');

function formatRule(row) {
  if (!row) return null;
  return {
    ...row,
    target_role: row.target_role || 'all',
    is_default: Boolean(row.is_default),
    is_active: row.is_active === undefined ? true : Boolean(row.is_active),
    pause_bot: Boolean(row.pause_bot),
    expects_followup: Boolean(row.expects_followup),
    followup_pause_bot: Boolean(row.followup_pause_bot)
  };
}

function getRules(botId = DEFAULT_BOT_ID) {
  const rows = db
    .prepare(`
      SELECT * FROM wa_rules
      WHERE bot_id = ? OR (? = ? AND (bot_id IS NULL OR bot_id = ''))
      ORDER BY is_default ASC, sort_order ASC, id ASC
    `)
    .all(botId, botId, DEFAULT_BOT_ID);
  return rows.map(formatRule);
}

function addRule(botId = DEFAULT_BOT_ID, data = {}) {
  const ts = nowIso();
  const isDefault = data.is_default ? 1 : 0;
  const targetRole = ['all', 'customer', 'admin'].includes(data.target_role)
    ? data.target_role
    : 'all';

  if (isDefault) {
    db.prepare('UPDATE wa_rules SET is_default = 0 WHERE bot_id = ? AND target_role = ?').run(
      botId,
      targetRole
    );
  }

  const info = db
    .prepare(`
      INSERT INTO wa_rules (
        bot_id, target_role, exact_keywords, contains_keywords, reply, is_default,
        pause_bot, expects_followup, followup_keywords, followup_reply,
        followup_pause_bot, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      botId,
      targetRole,
      String(data.exact_keywords || '').trim(),
      String(data.contains_keywords || '').trim(),
      String(data.reply || '').trim(),
      isDefault,
      data.pause_bot ? 1 : 0,
      data.expects_followup ? 1 : 0,
      String(data.followup_keywords || '').trim(),
      String(data.followup_reply || '').trim(),
      data.followup_pause_bot ? 1 : 0,
      Number(data.sort_order || 0),
      ts,
      ts
    );

  const created = db.prepare('SELECT * FROM wa_rules WHERE id = ?').get(info.lastInsertRowid);
  return formatRule(created);
}

function normalizeRuleId(ruleId) {
  const raw = String(ruleId ?? '').trim();
  if (!raw || raw === 'undefined' || raw === 'null') return null;
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

function updateRule(ruleId, data = {}, botId = null) {
  const id = normalizeRuleId(ruleId);
  if (id === null) throw new Error('ID aturan tidak valid.');

  const existing = botId
    ? db
        .prepare("SELECT * FROM wa_rules WHERE id = ? AND (bot_id = ? OR bot_id IS NULL OR bot_id = '')")
        .get(id, botId)
    : db.prepare('SELECT * FROM wa_rules WHERE id = ?').get(id);
  if (!existing) throw new Error('Aturan auto-reply tidak ditemukan pada akun ini.');

  const isDefault =
    data.is_default !== undefined ? (data.is_default ? 1 : 0) : existing.is_default;
  const targetRole =
    data.target_role !== undefined && ['all', 'customer', 'admin'].includes(data.target_role)
      ? data.target_role
      : existing.target_role || 'all';

  if (isDefault) {
    db.prepare(
      'UPDATE wa_rules SET is_default = 0 WHERE bot_id = ? AND target_role = ? AND id != ?'
    ).run(existing.bot_id || botId || DEFAULT_BOT_ID, targetRole, id);
  }

  db.prepare(`
    UPDATE wa_rules SET
      bot_id = COALESCE(NULLIF(bot_id, ''), ?),
      target_role = ?,
      exact_keywords = ?,
      contains_keywords = ?,
      reply = ?,
      is_default = ?,
      pause_bot = ?,
      expects_followup = ?,
      followup_keywords = ?,
      followup_reply = ?,
      followup_pause_bot = ?,
      sort_order = ?,
      is_active = ?,
      media_url = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    botId || DEFAULT_BOT_ID,
    targetRole,
    data.exact_keywords !== undefined ? String(data.exact_keywords).trim() : existing.exact_keywords,
    data.contains_keywords !== undefined
      ? String(data.contains_keywords).trim()
      : existing.contains_keywords,
    data.reply !== undefined ? String(data.reply).trim() : existing.reply,
    isDefault,
    data.pause_bot !== undefined ? (data.pause_bot ? 1 : 0) : existing.pause_bot,
    data.expects_followup !== undefined
      ? (data.expects_followup ? 1 : 0)
      : existing.expects_followup,
    data.followup_keywords !== undefined
      ? String(data.followup_keywords).trim()
      : existing.followup_keywords,
    data.followup_reply !== undefined
      ? String(data.followup_reply).trim()
      : existing.followup_reply,
    data.followup_pause_bot !== undefined
      ? (data.followup_pause_bot ? 1 : 0)
      : existing.followup_pause_bot,
    data.sort_order !== undefined ? Number(data.sort_order) : (existing.sort_order ?? 0),
    data.is_active !== undefined ? (data.is_active ? 1 : 0) : (existing.is_active !== undefined ? existing.is_active : 1),
    data.media_url !== undefined ? String(data.media_url).trim() : (existing.media_url || ''),
    nowIso(),
    id
  );

  return formatRule(db.prepare('SELECT * FROM wa_rules WHERE id = ?').get(id));
}

function deleteRule(ruleId, botId = null) {
  const id = normalizeRuleId(ruleId);
  if (id === null) throw new Error('ID aturan tidak valid.');

  const info = botId
    ? db
        .prepare("DELETE FROM wa_rules WHERE id = ? AND (bot_id = ? OR bot_id IS NULL OR bot_id = '')")
        .run(id, botId)
    : db.prepare('DELETE FROM wa_rules WHERE id = ?').run(id);

  if (info.changes === 0) {
    throw new Error('Aturan tidak ditemukan atau sudah terhapus.');
  }
}

function listAutoReplies(botId = DEFAULT_BOT_ID) {
  const rules = getRules(botId);
  const adapted = [];
  for (const r of rules) {
    if (r.is_default) continue;
    if (String(r.exact_keywords || '').trim()) {
      adapted.push({
        ...r,
        enabled: 1,
        keyword: r.exact_keywords,
        match_type: 'exact'
      });
    }
    if (String(r.contains_keywords || '').trim()) {
      adapted.push({
        ...r,
        enabled: 1,
        keyword: r.contains_keywords,
        match_type: 'contains'
      });
    }
  }
  return adapted;
}

function createAutoReply(botId, data = {}) {
  const mapped = { ...data };
  if (data.keyword !== undefined && !data.exact_keywords && !data.contains_keywords) {
    if (String(data.match_type || '').toLowerCase() === 'exact') {
      mapped.exact_keywords = data.keyword;
    } else {
      mapped.contains_keywords = data.keyword;
    }
  }
  return addRule(botId, mapped);
}

function updateAutoReply(botId, ruleId, data = {}) {
  const mapped = { ...data };
  if (data.keyword !== undefined && !data.exact_keywords && !data.contains_keywords) {
    if (String(data.match_type || '').toLowerCase() === 'exact') {
      mapped.exact_keywords = data.keyword;
      mapped.contains_keywords = '';
    } else {
      mapped.contains_keywords = data.keyword;
      mapped.exact_keywords = '';
    }
  }
  return updateRule(ruleId, mapped, botId);
}

function deleteAutoReply(botId, ruleId) {
  return deleteRule(ruleId, botId);
}


function copyAutoReplyToBots(sourceBotId = DEFAULT_BOT_ID, targetBotIds = [], options = {}) {
  const cleanSource = String(sourceBotId || DEFAULT_BOT_ID).trim() || DEFAULT_BOT_ID;
  const mode = String(options.mode || 'replace').trim().toLowerCase() === 'merge' ? 'merge' : 'replace';
  const includeConfig = options.includeConfig !== false;

  const sourceAcc = db.prepare('SELECT * FROM wa_bot_config WHERE id = ?').get(cleanSource);
  if (!sourceAcc) {
    throw new Error(`Bot sumber (${cleanSource}) tidak ditemukan.`);
  }

  let targets = Array.isArray(targetBotIds) ? targetBotIds : [targetBotIds];
  targets = targets.map((t) => String(t || '').trim()).filter(Boolean);

  if (targets.includes('__all__') || targets.includes('all')) {
    targets = db
      .prepare('SELECT id FROM wa_bot_config WHERE id != ?')
      .all(cleanSource)
      .map((r) => r.id);
  }

  const uniqueTargets = Array.from(new Set(targets)).filter((id) => id !== cleanSource);
  if (uniqueTargets.length === 0) {
    throw new Error('Pilih minimal satu bot tujuan yang berbeda dari bot sumber.');
  }

  const sourceRules = getRules(cleanSource);
  const ruleCols = db
    .prepare('PRAGMA table_info(wa_rules)')
    .all()
    .map((c) => c.name)
    .filter((c) => c !== 'id' && c !== 'bot_id');

  const configColsSet = new Set(
    db.prepare('PRAGMA table_info(wa_bot_config)').all().map((c) => c.name)
  );

  const autoReplyConfigFields = [
    'reply_target_mode',
    'admin_assist_policy',
    'admin_mode_assist',
    'bot_footer_enabled',
    'bot_footer_text',
    'off_hours_days',
    'off_hours_start',
    'off_hours_end',
    'off_hours_reply',
    'off_hours_cooldown_min',
    'allow_group_reply',
    'group_trigger_prefix',
    'poll_options_enabled',
    'poll_options_style',
    'poll_options_title',
    'poll_options_target',
    'poll_options_trigger',
    'poll_options_keywords',
    'poll_options_items'
  ].filter((f) => configColsSet.has(f));

  const insertCols = ['bot_id', ...ruleCols];
  const insertPlaceholders = insertCols.map(() => '?').join(', ');
  const insertRuleStmt = db.prepare(
    `INSERT INTO wa_rules (${insertCols.join(', ')}) VALUES (${insertPlaceholders})`
  );

  const checkDupStmt = db.prepare(`
    SELECT 1 FROM wa_rules
    WHERE bot_id = ?
      AND COALESCE(target_role, 'all') = ?
      AND COALESCE(exact_keywords, '') = ?
      AND COALESCE(contains_keywords, '') = ?
      AND COALESCE(reply, '') = ?
      AND COALESCE(is_default, 0) = ?
    LIMIT 1
  `);

  const ts = nowIso();
  const results = [];

  const runCopyTx = db.transaction(() => {
    for (const targetId of uniqueTargets) {
      const targetAcc = db.prepare('SELECT id, name FROM wa_bot_config WHERE id = ?').get(targetId);
      if (!targetAcc) continue;

      let deletedCount = 0;
      if (mode === 'replace') {
        const delInfo = db.prepare('DELETE FROM wa_rules WHERE bot_id = ?').run(targetId);
        deletedCount = Number(delInfo.changes || 0);
      }

      let copiedCount = 0;
      let skippedCount = 0;

      for (const r of sourceRules) {
        const targetRole = String(r.target_role || 'all');
        const exactKw = String(r.exact_keywords || '');
        const containsKw = String(r.contains_keywords || '');
        const replyTxt = String(r.reply || '');
        const isDef = r.is_default ? 1 : 0;

        if (mode === 'merge') {
          const dup = checkDupStmt.get(targetId, targetRole, exactKw, containsKw, replyTxt, isDef);
          if (dup) {
            skippedCount += 1;
            continue;
          }
          if (isDef === 1) {
            db.prepare('UPDATE wa_rules SET is_default = 0 WHERE bot_id = ? AND target_role = ?').run(
              targetId,
              targetRole
            );
          }
        }

        const values = [targetId];
        for (const col of ruleCols) {
          if (col === 'created_at' || col === 'updated_at') {
            values.push(ts);
          } else if (
            col === 'is_default' ||
            col === 'pause_bot' ||
            col === 'expects_followup' ||
            col === 'followup_pause_bot'
          ) {
            values.push(r[col] ? 1 : 0);
          } else if (col === 'sort_order') {
            values.push(Number(r[col] || 0));
          } else {
            values.push(r[col] !== undefined && r[col] !== null ? r[col] : '');
          }
        }

        insertRuleStmt.run(...values);
        copiedCount += 1;
      }

      let configCopied = false;
      if (includeConfig && autoReplyConfigFields.length > 0) {
        const setClauses = autoReplyConfigFields.map((f) => `${f} = ?`);
        const cfgValues = autoReplyConfigFields.map((f) =>
          sourceAcc[f] !== undefined && sourceAcc[f] !== null ? sourceAcc[f] : ''
        );
        setClauses.push('updated_at = ?');
        cfgValues.push(ts);
        cfgValues.push(targetId);

        db.prepare(`UPDATE wa_bot_config SET ${setClauses.join(', ')} WHERE id = ?`).run(...cfgValues);
        configCopied = true;
      }

      results.push({
        bot_id: targetId,
        name: targetAcc.name || targetId,
        deleted: deletedCount,
        copied: copiedCount,
        skipped: skippedCount,
        config_copied: configCopied
      });
    }
  });

  runCopyTx();

  return {
    source_bot_id: cleanSource,
    source_name: sourceAcc.name || cleanSource,
    source_rules_count: sourceRules.length,
    mode,
    include_config: includeConfig,
    results
  };
}


// === SAFE_COPY_AUTO_REPLY_PATCH_START ===
function sanitizeSqliteBindValue(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'bigint' || typeof val === 'string') return val;
  if (Buffer.isBuffer(val)) return val;
  try {
    return JSON.stringify(val);
  } catch (_) {
    return String(val);
  }
}

function copyAutoReplyToBotsSafe(sourceBotId, targetBotIdsInput, options = {}) {
  const coreMod = require('./core');
  const db = coreMod.db || (typeof coreMod.getDb === 'function' ? coreMod.getDb() : null);
  if (!db) {
    throw new Error('Koneksi database SQLite tidak tersedia.');
  }

  const srcId = String(sourceBotId || 'bot_utama').trim();
  const rawTargets = Array.isArray(targetBotIdsInput)
    ? targetBotIdsInput
    : targetBotIdsInput
      ? [targetBotIdsInput]
      : [];
  const targets = Array.from(
    new Set(
      rawTargets
        .map((id) => String(id || '').trim())
        .filter((id) => id && id !== srcId && id !== '__unassigned__')
    )
  );

  if (!targets.length) {
    throw new Error('Pilih minimal satu bot tujuan yang berbeda dari bot sumber.');
  }

  const mode = String(options.mode || 'replace').trim().toLowerCase();
  const includeConfig = options.includeConfig !== false;

  const ruleColsInfo = db.prepare('PRAGMA table_info(wa_auto_replies)').all();
  const ruleCopyCols = ruleColsInfo
    .map((c) => c.name)
    .filter((name) => name !== 'id' && name !== 'bot_id');

  const sourceRules = db
    .prepare('SELECT * FROM wa_auto_replies WHERE bot_id = ? ORDER BY id ASC')
    .all(srcId);

  const cfgColsInfo = db.prepare('PRAGMA table_info(wa_bot_config)').all();
  const excludedCfgCols = new Set([
    'id',
    'bot_id',
    'account_id',
    'name',
    'account_name',
    'store_name',
    'store_address',
    'store_maps',
    'store_whatsapp',
    'store_website',
    'admin_name',
    'bank_name',
    'account_number',
    'account_holder', 'store_qris_image', 'store_qris_merchant',
    'status',
    'qr_code',
    'phone',
    'last_error',
    'supabase_url',
    'supabase_anon_key',
    'supabase_service_role_key',
    'parent_main_bot_id',
    'supabase_inherited',
    'created_at',
    'updated_at'
  ]);
  const cfgCopyCols = cfgColsInfo
    .map((c) => c.name)
    .filter((name) => !excludedCfgCols.has(name));

  const sourceCfg = includeConfig
    ? db.prepare('SELECT * FROM wa_bot_config WHERE bot_id = ?').get(srcId)
    : null;

  const deleteTargetRulesStmt = db.prepare('DELETE FROM wa_auto_replies WHERE bot_id = ?');
  const insertCols = ['bot_id', ...ruleCopyCols];
  const insertPlaceholders = insertCols.map(() => '?').join(', ');
  const insertRuleStmt = db.prepare(
    `INSERT INTO wa_auto_replies (${insertCols.join(', ')}) VALUES (${insertPlaceholders})`
  );

  const ensureTargetCfgStmt = db.prepare(
    'INSERT OR IGNORE INTO wa_bot_config (bot_id) VALUES (?)'
  );
  const updateCfgStmt =
    includeConfig && sourceCfg && cfgCopyCols.length > 0
      ? db.prepare(
          `UPDATE wa_bot_config SET ${cfgCopyCols.map((c) => `${c} = ?`).join(', ')} WHERE bot_id = ?`
        )
      : null;

  let totalCopiedRules = 0;

  const runTx = db.transaction(() => {
    for (const targetId of targets) {
      if (mode === 'replace') {
        deleteTargetRulesStmt.run(targetId);
      }

      const existingKeys = new Set();
      if (mode !== 'replace') {
        const existingRows = db
          .prepare('SELECT * FROM wa_auto_replies WHERE bot_id = ?')
          .all(targetId);
        for (const er of existingRows) {
          const sig = JSON.stringify([
            er.exact_keywords || '',
            er.contains_keywords || '',
            er.keyword || '',
            er.reply || er.reply_text || ''
          ]);
          existingKeys.add(sig);
        }
      }

      for (const row of sourceRules) {
        if (mode !== 'replace') {
          const sig = JSON.stringify([
            row.exact_keywords || '',
            row.contains_keywords || '',
            row.keyword || '',
            row.reply || row.reply_text || ''
          ]);
          if (existingKeys.has(sig)) continue;
        }

        const bindValues = [
          targetId,
          ...ruleCopyCols.map((col) => sanitizeSqliteBindValue(row[col]))
        ];
        insertRuleStmt.run(...bindValues);
        totalCopiedRules += 1;
      }

      if (updateCfgStmt && sourceCfg) {
        ensureTargetCfgStmt.run(targetId);
        const cfgBindValues = [
          ...cfgCopyCols.map((col) => sanitizeSqliteBindValue(sourceCfg[col])),
          targetId
        ];
        updateCfgStmt.run(...cfgBindValues);
      }
    }
  });

  runTx();

  return {
    source_bot_id: srcId,
    target_bot_ids: targets,
    mode,
    copied_rules_count: totalCopiedRules,
    copied_config: Boolean(updateCfgStmt && sourceCfg)
  };
}
// === SAFE_COPY_AUTO_REPLY_PATCH_END ===

module.exports = {
  copyAutoReplyToBots: copyAutoReplyToBotsSafe,formatRule, getRules, addRule, normalizeRuleId, updateRule, deleteRule, listAutoReplies, createAutoReply, updateAutoReply, deleteAutoReply, copyAutoReplyToBots };
