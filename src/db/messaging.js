const { db, DEFAULT_BOT_ID, nowIso, getWitaDateStr, normalizePhone } = require('./core');
const { getBotConfig } = require('./accounts');
const { ensureContactsTableSchema } = require('./schema');

function upsertContact(botId = DEFAULT_BOT_ID, { phone, name, source } = {}) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone || cleanPhone.length < 8) return;

  const cleanName = String(name || '').trim();
  const validName = cleanName && !cleanName.startsWith('+') ? cleanName : '';
  const ts = nowIso();

  db.prepare(`
    INSERT INTO wa_contacts (bot_id, phone, name, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(bot_id, phone) DO UPDATE SET
      name = CASE WHEN excluded.name != '' THEN excluded.name ELSE wa_contacts.name END,
      source = CASE WHEN wa_contacts.source = '' OR excluded.source = 'wa_contact' THEN excluded.source ELSE wa_contacts.source END,
      updated_at = excluded.updated_at
  `).run(botId, cleanPhone, validName, String(source || 'chat_history'), ts, ts);
}

function upsertContactsBulk(botId = DEFAULT_BOT_ID, list = []) {
  const tx = db.transaction((items) => {
    for (const item of items) {
      upsertContact(botId, item);
    }
  });
  tx(list || []);
}

function getContacts(botId = DEFAULT_BOT_ID) {
  return db
    .prepare(`
      SELECT * FROM wa_contacts
      WHERE bot_id = ?
      ORDER BY updated_at DESC, rowid DESC
    `)
    .all(botId);
}

function getContactsCount(botId = DEFAULT_BOT_ID) {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM wa_contacts WHERE bot_id = ?').get(botId);
  return Number(row?.cnt || 0);
}

function markContactBroadcasted(botId = DEFAULT_BOT_ID, phone) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return;
  db.prepare(`
    UPDATE wa_contacts
    SET last_broadcast_at = ?, updated_at = ?
    WHERE bot_id = ? AND phone = ?
  `).run(nowIso(), nowIso(), botId, cleanPhone);
}

function parseRecipientList(botId, body = {}) {
  const cfg = getBotConfig(botId, false) || {};
  const excludedNumbers = [];
  for (const part of String(cfg.excluded_numbers || '').split(/[,;\n]+/)) {
    const text = part.trim();
    if (!text) continue;
    const multiMatches = text.match(/(?:\+?62|0)[\d\s-]{8,16}\d/g);
    if (multiMatches && multiMatches.length > 1) {
      for (const m of multiMatches) {
        const norm = normalizePhone(m);
        if (norm) excludedNumbers.push(norm);
      }
    } else {
      const norm = normalizePhone(text);
      if (norm) excludedNumbers.push(norm);
    }
  }
  const excludedSet = new Set(excludedNumbers);

  const mapByPhone = new Map();

  if (Array.isArray(body.recipients) && body.recipients.length > 0) {
    for (const item of body.recipients) {
      const p = normalizePhone(typeof item === 'string' ? item : item?.phone);
      if (p && p.length >= 8 && !excludedSet.has(p) && !mapByPhone.has(p)) {
        mapByPhone.set(p, {
          phone: p,
          name: String(typeof item === 'object' ? item?.name || '' : '').trim()
        });
      }
    }
  } else if (body.target_mode === 'all_contacts') {
    for (const c of getContacts(botId)) {
      const p = normalizePhone(c.phone);
      if (p && p.length >= 8 && !excludedSet.has(p) && !mapByPhone.has(p)) {
        mapByPhone.set(p, { phone: p, name: String(c.name || '').trim() });
      }
    }
  } else if (body.raw_numbers) {
    const lines = String(body.raw_numbers)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      const [rawPhone, rawName] = line.split(/[|,\t;]/);
      const p = normalizePhone(rawPhone);
      if (p && p.length >= 8 && !excludedSet.has(p) && !mapByPhone.has(p)) {
        mapByPhone.set(p, { phone: p, name: String(rawName || '').trim() });
      }
    }
  }

  return Array.from(mapByPhone.values());
}

function createBroadcast(botId = DEFAULT_BOT_ID, body = {}) {
  const template = String(body.message_template || body.message || '').trim();
  if (!template) {
    throw new Error('Template pesan broadcast tidak boleh kosong.');
  }

  const recipients = parseRecipientList(botId, body);
  if (recipients.length === 0) {
    throw new Error('Tidak ada nomor tujuan valid (atau semua nomor masuk daftar pengecualian).');
  }

  const ts = nowIso();
  const title =
    String(body.title || '').trim() ||
    `Broadcast ${getWitaDateStr()} (${recipients.length} kontak)`;
  const minDelay = Math.max(5, Number(body.min_delay_sec || 15));
  const maxDelay = Math.max(minDelay, Number(body.max_delay_sec || 35));
  const batchSize = Math.max(1, Number(body.batch_size || 15));
  const batchPauseMin = Math.max(1, Number(body.batch_pause_min || 5));
  const dailyLimit = Math.max(1, Number(body.daily_limit || 150));
  const safeHoursOnly = body.safe_hours_only === false || body.safe_hours_only === 0 ? 0 : 1;

  const insertBc = db.prepare(`
    INSERT INTO wa_broadcasts (
      bot_id, title, message_template, status, total_recipients,
      sent_count, failed_count, min_delay_sec, max_delay_sec,
      batch_size, batch_pause_min, daily_limit, safe_hours_only,
      current_note, created_at, updated_at
    ) VALUES (?, ?, ?, 'running', ?, 0, 0, ?, ?, ?, ?, ?, ?, 'Menunggu antrean pengiriman...', ?, ?)
  `);

  const insertRec = db.prepare(`
    INSERT INTO wa_broadcast_recipients (
      broadcast_id, bot_id, phone, name, status
    ) VALUES (?, ?, ?, ?, 'pending')
  `);

  const runTx = db.transaction(() => {
    const info = insertBc.run(
      botId,
      title,
      template,
      recipients.length,
      minDelay,
      maxDelay,
      batchSize,
      batchPauseMin,
      dailyLimit,
      safeHoursOnly,
      ts,
      ts
    );
    const broadcastId = Number(info.lastInsertRowid);

    for (const r of recipients) {
      insertRec.run(broadcastId, botId, r.phone, r.name);
      if (r.name) {
        upsertContact(botId, { phone: r.phone, name: r.name, source: 'broadcast_import' });
      }
    }

    return db.prepare('SELECT * FROM wa_broadcasts WHERE id = ?').get(broadcastId);
  });

  const broadcast = runTx();
  return { broadcast };
}

function getBroadcasts(botId = DEFAULT_BOT_ID) {
  return db
    .prepare(`
      SELECT * FROM wa_broadcasts
      WHERE bot_id = ?
      ORDER BY id DESC
    `)
    .all(botId)
    .map((b) => ({
      ...b,
      safe_hours_only: Boolean(b.safe_hours_only)
    }));
}

function getBroadcastById(broadcastId, botId = null) {
  const id = Number(broadcastId);
  if (!Number.isFinite(id)) return null;
  const row = botId
    ? db.prepare('SELECT * FROM wa_broadcasts WHERE id = ? AND bot_id = ?').get(id, botId)
    : db.prepare('SELECT * FROM wa_broadcasts WHERE id = ?').get(id);
  return row ? { ...row, safe_hours_only: Boolean(row.safe_hours_only) } : null;
}

function updateBroadcastStatus(arg1, arg2, arg3 = null) {
  let broadcastId = arg1;
  let status = arg2;
  let botId = arg3;

  // Mendukung pemanggilan (botId, broadcastId, status) dari apiRoutes.js
  if (typeof arg1 === 'string' && !/^\d+$/.test(arg1.trim())) {
    botId = arg1;
    broadcastId = arg2;
    status = arg3;
  }

  const cleanStatus = String(status || '').trim().toLowerCase();
  const noteMap = {
    running: 'Pengiriman broadcast dilanjutkan...',
    paused: 'Broadcast dijeda oleh admin.',
    cancelled: 'Broadcast dibatalkan oleh admin.'
  };
  updateBroadcastProgress(
    broadcastId,
    {
      status: cleanStatus,
      current_note: noteMap[cleanStatus] || `Status diubah menjadi ${cleanStatus}`
    },
    botId
  );
  return getBroadcastById(broadcastId, botId);
}

function getBroadcastRecipients(broadcastId, botId = null) {
  const id = Number(broadcastId);
  if (botId) {
    return db
      .prepare(`
        SELECT * FROM wa_broadcast_recipients
        WHERE broadcast_id = ? AND bot_id = ?
        ORDER BY id ASC
      `)
      .all(id, botId);
  }
  return db
    .prepare(`
      SELECT * FROM wa_broadcast_recipients
      WHERE broadcast_id = ?
      ORDER BY id ASC
    `)
    .all(id);
}

function getNextPendingRecipient(broadcastId) {
  return db
    .prepare(`
      SELECT * FROM wa_broadcast_recipients
      WHERE broadcast_id = ? AND status = 'pending'
      ORDER BY id ASC
      LIMIT 1
    `)
    .get(Number(broadcastId));
}

function updateBroadcastRecipient(recipientId, data = {}) {
  db.prepare(`
    UPDATE wa_broadcast_recipients
    SET status = COALESCE(?, status),
        rendered_message = COALESCE(?, rendered_message),
        error_msg = COALESCE(?, error_msg),
        sent_at = COALESCE(?, sent_at)
    WHERE id = ?
  `).run(
    data.status ?? null,
    data.rendered_message ?? null,
    data.error_msg ?? null,
    data.sent_at ?? null,
    Number(recipientId)
  );
}

function updateBroadcastProgress(broadcastId, data = {}, botId = null) {
  const id = Number(broadcastId);
  const existing = botId
    ? db.prepare('SELECT * FROM wa_broadcasts WHERE id = ? AND bot_id = ?').get(id, botId)
    : db.prepare('SELECT * FROM wa_broadcasts WHERE id = ?').get(id);
  if (!existing) return;

  db.prepare(`
    UPDATE wa_broadcasts
    SET status = ?,
        sent_count = ?,
        failed_count = ?,
        current_note = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    data.status !== undefined ? String(data.status) : existing.status,
    data.sent_count !== undefined ? Number(data.sent_count) : existing.sent_count,
    data.failed_count !== undefined ? Number(data.failed_count) : existing.failed_count,
    data.current_note !== undefined ? String(data.current_note) : existing.current_note,
    nowIso(),
    id
  );
}

function deleteBroadcast(broadcastId, botId = null) {
  const id = Number(broadcastId);
  const tx = db.transaction(() => {
    if (botId) {
      db.prepare('DELETE FROM wa_broadcast_recipients WHERE broadcast_id = ? AND bot_id = ?').run(id, botId);
      db.prepare('DELETE FROM wa_broadcasts WHERE id = ? AND bot_id = ?').run(id, botId);
    } else {
      db.prepare('DELETE FROM wa_broadcast_recipients WHERE broadcast_id = ?').run(id);
      db.prepare('DELETE FROM wa_broadcasts WHERE id = ?').run(id);
    }
  });
  tx();
}

function countBroadcastSentToday(botId = DEFAULT_BOT_ID) {
  const todayWita = getWitaDateStr();
  const rows = db
    .prepare(`
      SELECT sent_at FROM wa_broadcast_recipients
      WHERE bot_id = ? AND status = 'sent' AND sent_at != ''
      ORDER BY id DESC
      LIMIT 1000
    `)
    .all(botId);

  let count = 0;
  for (const r of rows) {
    if (getWitaDateStr(r.sent_at) === todayWita) {
      count++;
    }
  }
  return count;
}

function listBroadcasts(botId = DEFAULT_BOT_ID) {
  return getBroadcasts(botId);
}

function createBroadcastCampaign(botId = DEFAULT_BOT_ID, body = {}) {
  const mapped = {
    ...body,
    safe_hours_only: body.ignore_safe_hours ? 0 : 1,
    batch_pause_min: body.batch_pause_sec
      ? Math.max(1, Math.round(Number(body.batch_pause_sec) / 60))
      : body.batch_pause_min || 5
  };
  const { broadcast } = createBroadcast(botId, mapped);
  return broadcast;
}

function getNextPendingBroadcastItem(botId = DEFAULT_BOT_ID) {
  const bc = db
    .prepare(`
      SELECT * FROM wa_broadcasts
      WHERE bot_id = ? AND status = 'running'
      ORDER BY id ASC
      LIMIT 1
    `)
    .get(botId);
  if (!bc) return null;

  const rec = getNextPendingRecipient(bc.id);
  if (!rec) {
    updateBroadcastProgress(bc.id, {
      status: 'completed',
      current_note: 'Semua pesan broadcast selesai diproses.'
    });
    return null;
  }

  return {
    broadcast_id: bc.id,
    item_id: rec.id,
    recipient_phone: rec.phone,
    recipient_name: rec.name,
    message_template: bc.message_template,
    media_url: '',
    min_delay_sec: bc.min_delay_sec,
    max_delay_sec: bc.max_delay_sec,
    batch_size: bc.batch_size,
    batch_pause_sec: (Number(bc.batch_pause_min) || 5) * 60,
    ignore_safe_hours: !bc.safe_hours_only
  };
}

function markBroadcastItemResult(itemId, status, errorMsg = '') {
  const rec = db
    .prepare('SELECT id, broadcast_id FROM wa_broadcast_recipients WHERE id = ?')
    .get(Number(itemId));
  if (!rec) return;

  updateBroadcastRecipient(rec.id, {
    status,
    error_msg: errorMsg || '',
    sent_at: status === 'sent' ? nowIso() : ''
  });

  const stats = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_cnt,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fail_cnt,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pend_cnt
      FROM wa_broadcast_recipients
      WHERE broadcast_id = ?
    `)
    .get(rec.broadcast_id);

  const isDone = Number(stats?.pend_cnt || 0) === 0;
  updateBroadcastProgress(rec.broadcast_id, {
    status: isDone ? 'completed' : 'running',
    sent_count: Number(stats?.sent_cnt || 0),
    failed_count: Number(stats?.fail_cnt || 0),
    current_note: isDone ? 'Broadcast selesai.' : 'Sedang mengirim...'
  });
}

function listScheduledMessages(botId = DEFAULT_BOT_ID) {
  return db
    .prepare('SELECT * FROM wa_scheduled_messages WHERE account_id = ? ORDER BY scheduled_at ASC')
    .all(botId);
}

function createScheduledMessage(botId = DEFAULT_BOT_ID, data = {}) {
  const targetJid = String(data.target_jid || data.to || data.target || '').trim();
  const message = String(data.message || '').trim();
  const scheduledAt = String(data.scheduled_at || '').trim();
  if (!targetJid || !scheduledAt) {
    throw new Error('Tujuan dan waktu jadwal pengiriman wajib diisi.');
  }
  const info = db
    .prepare(`
      INSERT INTO wa_scheduled_messages (
        account_id, target_jid, target_name, message, media_url, scheduled_at, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `)
    .run(
      botId,
      targetJid,
      String(data.target_name || '').trim(),
      message,
      String(data.media_url || '').trim(),
      scheduledAt,
      nowIso()
    );
  return db.prepare('SELECT * FROM wa_scheduled_messages WHERE id = ?').get(info.lastInsertRowid);
}

function deleteScheduledMessage(botId, id) {
  db.prepare('DELETE FROM wa_scheduled_messages WHERE id = ? AND account_id = ?').run(
    Number(id),
    botId
  );
}

function getDueScheduledMessages() {
  return db
    .prepare(`
      SELECT * FROM wa_scheduled_messages
      WHERE status = 'pending' AND scheduled_at <= ?
      ORDER BY scheduled_at ASC
      LIMIT 20
    `)
    .all(nowIso());
}

function markScheduledMessageSent(id, status = 'sent', errorMsg = '') {
  db.prepare(`
    UPDATE wa_scheduled_messages
    SET status = ?, error_msg = ?, sent_at = ?
    WHERE id = ?
  `).run(status, String(errorMsg || ''), status === 'sent' ? nowIso() : '', Number(id));
}

function getAllContactsForPicker(botId = DEFAULT_BOT_ID) {
  const cleanBotId = String(botId || DEFAULT_BOT_ID).trim();
  const contactMap = new Map();

  const upsertEntry = (rawPhone, rawJid, rawName, source = 'log') => {
    const jidStr = String(rawJid || '').trim();
    if (jidStr.endsWith('@g.us') || jidStr === 'status@broadcast' || jidStr.endsWith('@newsletter')) {
      return;
    }

    const phone = normalizePhone(rawPhone || jidStr.split('@')[0]);
    if (!phone || phone.length < 8) return;

    const cleanName = String(rawName || '').trim();
    const isGenericName = !cleanName || cleanName.startsWith('+') || cleanName === phone;
    const existing = contactMap.get(phone);

    if (!existing) {
      contactMap.set(phone, {
        phone,
        jid: jidStr.endsWith('@s.whatsapp.net') ? jidStr : `${phone}@s.whatsapp.net`,
        name: cleanName || `+${phone}`,
        source
      });
      return;
    }

    if (!isGenericName && (existing.name.startsWith('+') || existing.name === phone)) {
      existing.name = cleanName;
    }
    if (source === 'contacts' && existing.source !== 'contacts') {
      existing.source = 'contacts';
    }
  };

  // 1. Ambil dari tabel wa_contacts (jika tersedia)
  try {
    const contactRows = db
      .prepare(`SELECT * FROM wa_contacts WHERE bot_id = ?`)
      .all(cleanBotId);
    for (const row of contactRows) {
      upsertEntry(
        row.phone || row.number || row.sender_number,
        row.jid || row.wa_jid,
        row.name || row.push_name || row.notify || row.verified_name,
        'contacts'
      );
    }
  } catch (_) {
    // Abaikan jika tabel wa_contacts belum dibuat
  }

  // 2. Ambil dari riwayat chat wa_logs
  try {
    const logRows = db
      .prepare(`
        SELECT sender_jid, sender_number, sender_name
        FROM wa_logs
        WHERE bot_id = ?
        ORDER BY id DESC
        LIMIT 2000
      `)
      .all(cleanBotId);
    for (const row of logRows) {
      upsertEntry(row.sender_number, row.sender_jid, row.sender_name, 'chat');
    }
  } catch (_) {}

  // 3. Ambil dari antrean admin_queue
  try {
    const queueRows = db
      .prepare(`SELECT jid, phone, name FROM admin_queue WHERE bot_id = ?`)
      .all(cleanBotId);
    for (const row of queueRows) {
      upsertEntry(row.phone, row.jid, row.name, 'queue');
    }
  } catch (_) {}

  return Array.from(contactMap.values()).sort((a, b) => {
    const aNamed = !a.name.startsWith('+');
    const bNamed = !b.name.startsWith('+');
    if (aNamed !== bNamed) return aNamed ? -1 : 1;
    return a.name.localeCompare(b.name, 'id-ID', { sensitivity: 'base' });
  });
}

function upsertSyncedContacts(botId = DEFAULT_BOT_ID, contacts = []) {
  const cleanBotId = String(botId || DEFAULT_BOT_ID).trim();
  if (!Array.isArray(contacts) || contacts.length === 0) return 0;

  ensureContactsTableSchema();
  const nowIso = new Date().toISOString();

  const selectExisting = db.prepare(
    `SELECT phone, name, push_name, source FROM wa_contacts WHERE bot_id = ? AND phone = ?`
  );
  const insertStmt = db.prepare(`
    INSERT INTO wa_contacts (bot_id, jid, phone, name, push_name, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE wa_contacts
    SET jid = COALESCE(NULLIF(?, ''), jid),
        name = ?,
        push_name = COALESCE(NULLIF(?, ''), push_name),
        source = ?,
        updated_at = ?
    WHERE bot_id = ? AND phone = ?
  `);

  let updateLogsNameStmt = null;
  let updateQueueNameStmt = null;
  try {
    updateLogsNameStmt = db.prepare(`
      UPDATE wa_logs
      SET sender_name = ?
      WHERE bot_id = ?
        AND (sender_number = ? OR sender_jid = ?)
        AND (sender_name IS NULL OR TRIM(sender_name) = '' OR sender_name = ? OR sender_name = ? OR sender_name LIKE '+%')
    `);
  } catch (_) {}
  try {
    updateQueueNameStmt = db.prepare(`
      UPDATE wa_admin_queue
      SET name = ?
      WHERE bot_id = ?
        AND (phone = ? OR jid = ?)
        AND (name IS NULL OR TRIM(name) = '' OR name = ? OR name = ? OR name LIKE '+%')
    `);
  } catch (_) {}

  const syncNameToHistory = (phone, validJid, resolvedName) => {
    const cleanResolved = String(resolvedName || '').trim();
    if (!cleanResolved || cleanResolved.startsWith('+') || cleanResolved === phone) return;
    try {
      if (updateLogsNameStmt) {
        updateLogsNameStmt.run(cleanResolved, cleanBotId, phone, validJid, phone, `+${phone}`);
      }
      if (updateQueueNameStmt) {
        updateQueueNameStmt.run(cleanResolved, cleanBotId, phone, validJid, phone, `+${phone}`);
      }
    } catch (_) {}
  };

  let savedCount = 0;
  const runBatch = db.transaction((items) => {
    for (const item of items) {
      if (!item) continue;
      const rawCandidates = [item.phoneNumber, item.phone, item.jid, item.id];
      let phone = '';
      let validJid = '';

      for (const cand of rawCandidates) {
        const s = String(cand || '').trim();
        if (!s || s.endsWith('@g.us') || s.endsWith('@newsletter') || s === 'status@broadcast') continue;
        if (s.endsWith('@s.whatsapp.net') && !validJid) validJid = s;
        if (!s.endsWith('@lid')) {
          const norm = normalizePhone(s.split('@')[0].split(':')[0]);
          if (norm && norm.length >= 8) {
            phone = norm;
            if (!validJid) validJid = `${norm}@s.whatsapp.net`;
            break;
          }
        }
      }

      if (!phone) continue;

      const deviceName = String(item.name || item.verifiedName || '').trim();
      const pushName = String(item.notify || item.pushName || item.push_name || '').trim();
      const source = deviceName ? 'device_contact' : String(item.source || 'whatsapp_sync');

      const existing = selectExisting.get(cleanBotId, phone);
      if (!existing) {
        const finalName = deviceName || pushName || `+${phone}`;
        insertStmt.run(cleanBotId, validJid, phone, finalName, pushName, source, nowIso);
        syncNameToHistory(phone, validJid, finalName);
        savedCount += 1;
        continue;
      }

      const prevName = String(existing.name || '').trim();
      const prevIsGeneric = !prevName || prevName.startsWith('+') || prevName === phone;
      let nextName = prevName;

      if (deviceName) {
        nextName = deviceName;
      } else if (prevIsGeneric && pushName) {
        nextName = pushName;
      } else if (!nextName) {
        nextName = `+${phone}`;
      }

      const nextSource =
        deviceName || existing.source === 'device_contact' ? 'device_contact' : source;

      updateStmt.run(validJid, nextName, pushName, nextSource, nowIso, cleanBotId, phone);
      syncNameToHistory(phone, validJid, nextName);
      savedCount += 1;
    }
  });

  runBatch(contacts);
  return savedCount;
}

function enqueuePendingTransfer(botId = DEFAULT_BOT_ID, data = {}) {
  const ts = nowIso();
  const proofTimeMs = Number(data.proof_time_ms || Date.now());
  const expiresAtMs = Number(data.expires_at_ms || proofTimeMs + 24 * 3600 * 1000);
  const msgId = data.message_id ? String(data.message_id).trim() : null;

  const info = db.prepare(`
    INSERT OR IGNORE INTO wa_pending_transfers (
      bot_id, message_id, sender_jid, sender_number, sender_name,
      incoming_text, media_url, media_type, media_filename, media_mimetype,
      detected_nominal, bank_or_method, sender_bank_name,
      recipient_name, recipient_account, matched_account_label,
      proof_time_ms, expires_at_ms, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    botId,
    msgId,
    String(data.sender_jid || ''),
    String(data.sender_number || ''),
    String(data.sender_name || ''),
    String(data.incoming_text || ''),
    String(data.media_url || ''),
    String(data.media_type || ''),
    String(data.media_filename || ''),
    String(data.media_mimetype || ''),
    Math.max(0, Number(data.detected_nominal || 0)),
    String(data.bank_or_method || ''),
    String(data.sender_bank_name || ''),
    String(data.recipient_name || ''),
    String(data.recipient_account || ''),
    String(data.matched_account_label || ''),
    proofTimeMs,
    expiresAtMs,
    ts
  );

  return Number(info.lastInsertRowid || 0);
}

function getPendingTransfers(botId = null, status = 'pending') {
  if (botId && status) {
    return db
      .prepare('SELECT * FROM wa_pending_transfers WHERE bot_id = ? AND status = ? ORDER BY id ASC')
      .all(botId, status);
  }
  if (botId) {
    return db
      .prepare('SELECT * FROM wa_pending_transfers WHERE bot_id = ? ORDER BY id DESC LIMIT 100')
      .all(botId);
  }
  if (status) {
    return db
      .prepare('SELECT * FROM wa_pending_transfers WHERE status = ? ORDER BY id ASC')
      .all(status);
  }
  return db.prepare('SELECT * FROM wa_pending_transfers ORDER BY id DESC LIMIT 100').all();
}

function touchPendingTransferChecked(id, errorMsg = '') {
  db.prepare(`
    UPDATE wa_pending_transfers
    SET last_checked_at = ?, error_msg = ?
    WHERE id = ?
  `).run(nowIso(), String(errorMsg || ''), Number(id));
}

function markPendingTransferSent(id, matchedTrxId = '') {
  db.prepare(`
    UPDATE wa_pending_transfers
    SET status = 'sent',
        matched_trx_id = ?,
        sent_at = ?,
        last_checked_at = ?,
        error_msg = ''
    WHERE id = ?
  `).run(String(matchedTrxId || ''), nowIso(), nowIso(), Number(id));
}

function markPendingTransferExpired(id, reason = '') {
  db.prepare(`
    UPDATE wa_pending_transfers
    SET status = 'expired',
        last_checked_at = ?,
        error_msg = ?
    WHERE id = ?
  `).run(nowIso(), String(reason || ''), Number(id));
}

function cancelPendingTransfer(id, botId = null) {
  if (botId) {
    db.prepare(`UPDATE wa_pending_transfers SET status = 'cancelled' WHERE id = ? AND bot_id = ?`).run(
      Number(id),
      botId
    );
  } else {
    db.prepare(`UPDATE wa_pending_transfers SET status = 'cancelled' WHERE id = ?`).run(Number(id));
  }
}

module.exports = { upsertContact, listContacts: getContacts, upsertContactsBulk, getContacts, getContactsCount, markContactBroadcasted, parseRecipientList, createBroadcast, getBroadcasts, getBroadcastById, updateBroadcastStatus, getBroadcastRecipients, getNextPendingRecipient, updateBroadcastRecipient, updateBroadcastProgress, deleteBroadcast, countBroadcastSentToday, listBroadcasts, createBroadcastCampaign, getNextPendingBroadcastItem, markBroadcastItemResult, listScheduledMessages, createScheduledMessage, deleteScheduledMessage, getDueScheduledMessages, markScheduledMessageSent, getAllContactsForPicker, upsertSyncedContacts, enqueuePendingTransfer, getPendingTransfers, touchPendingTransferChecked, markPendingTransferSent, markPendingTransferExpired, cancelPendingTransfer };
