const fs = require('fs');
const path = require('path');
const dbStore = require('../../database');

let cachedDb = null;

function getSqliteDb() {
  if (cachedDb) return cachedDb;
  if (dbStore && dbStore.db) {
    cachedDb = dbStore.db;
    return cachedDb;
  }
  if (dbStore && typeof dbStore.getDb === 'function') {
    const d = dbStore.getDb();
    if (d) {
      cachedDb = d;
      return cachedDb;
    }
  }

  const Database = require('better-sqlite3');
  const dataDir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const candidates = [
    path.join(process.cwd(), 'muflih_wa.db'),
    path.join(dataDir, 'muflih_wa.db'),
    path.join(dataDir, 'wa_bot.db'),
    path.join(dataDir, 'database.sqlite')
  ];
  const dbPath = candidates.find((p) => fs.existsSync(p)) || path.join(dataDir, 'wa_bot.db');
  cachedDb = new Database(dbPath);
  return cachedDb;
}

function normalizePhoneDigits(raw) {
  let digits = String(raw || '')
    .replace(/@.*$/, '')
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

function isValidRealPhone(digits) {
  const clean = normalizePhoneDigits(digits);
  return clean.length >= 8 && clean.length <= 15;
}

function toUserJid(phoneOrJid) {
  const raw = String(phoneOrJid || '').trim();
  if (raw.endsWith('@s.whatsapp.net')) return raw;
  const digits = normalizePhoneDigits(raw);
  return isValidRealPhone(digits) ? `${digits}@s.whatsapp.net` : '';
}

function normalizeSupplierCategory(rawCat, fallback = 'PEMBELIAN') {
  const val = String(rawCat || '').trim().toUpperCase();
  if (/OPERASIONAL|BIAYA|BEBAN|UTILITAS|LISTRIK|BBM|SERVIS|ONGKIR|ATK|^OP$/.test(val)) {
    return 'OPERASIONAL';
  }
  if (/UMUM|GENERAL|LAIN/.test(val)) {
    return 'UMUM';
  }
  if (/PEMBELIAN|BAHAN|STOK|SUPPLIER|TOKO|^PB$/.test(val)) {
    return 'PEMBELIAN';
  }
  return fallback;
}

function ensureAutoSaveAndSupplierSchema() {
  const db = getSqliteDb();
  if (!db) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_auto_save_contact_settings (
      bot_id TEXT PRIMARY KEY,
      enabled INTEGER DEFAULT 0,
      only_private_chat INTEGER DEFAULT 1,
      exclude_admins INTEGER DEFAULT 1,
      name_prefix TEXT DEFAULT '',
      apps_script_url TEXT DEFAULT '',
      google_client_id TEXT DEFAULT '',
      google_client_secret TEXT DEFAULT '',
      google_refresh_token TEXT DEFAULT '',
      google_access_token TEXT DEFAULT '',
      ask_confirm_supplier INTEGER DEFAULT 1,
      supplier_name_prefix TEXT DEFAULT 'Supplier - ',
      sync_supplier_to_google INTEGER DEFAULT 1,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS wa_supplier_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      jid TEXT DEFAULT '',
      name TEXT NOT NULL,
      company_name TEXT DEFAULT '',
      category TEXT DEFAULT 'PEMBELIAN',
      notes TEXT DEFAULT '',
      source TEXT DEFAULT 'nota_confirm',
      google_synced INTEGER DEFAULT 0,
      last_nota_at TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(bot_id, phone)
    );

    CREATE INDEX IF NOT EXISTS idx_wa_supplier_contacts_bot
      ON wa_supplier_contacts(bot_id, name);

    CREATE TABLE IF NOT EXISTS wa_pending_supplier_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      confirm_code TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      jid TEXT DEFAULT '',
      proposed_name TEXT NOT NULL,
      wa_push_name TEXT DEFAULT '',
      nota_supplier_name TEXT DEFAULT '',
      category TEXT DEFAULT 'PEMBELIAN',
      nota_queue_id TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      requested_by_admin TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_wa_pending_supplier_bot_status
      ON wa_pending_supplier_contacts(bot_id, status, phone);
  `);

  // Migrasi kolom tambahan jika tabel lama sudah ada
  const existingCols = db
    .prepare('PRAGMA table_info(wa_auto_save_contact_settings)')
    .all()
    .map((c) => c.name);

  const requiredCols = [
    ['ask_confirm_supplier', 'INTEGER DEFAULT 1'],
    ['supplier_name_prefix', "TEXT DEFAULT 'Supplier - '"],
    ['sync_supplier_to_google', 'INTEGER DEFAULT 1']
  ];
  for (const [colName, colDef] of requiredCols) {
    if (!existingCols.includes(colName)) {
      try {
        db.exec(`ALTER TABLE wa_auto_save_contact_settings ADD COLUMN ${colName} ${colDef}`);
      } catch (_) {}
    }
  }
}

try {
  ensureAutoSaveAndSupplierSchema();
} catch (err) {
  console.error('[AUTO_SAVE_CONTACT] Gagal inisialisasi skema database:', err.message);
}

// ============================================================================
// PENGATURAN AUTO-SAVE & GOOGLE CONTACTS
// ============================================================================
function getSettings(botId) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  const row = db
    .prepare('SELECT * FROM wa_auto_save_contact_settings WHERE bot_id = ?')
    .get(cleanBotId);

  return {
    bot_id: cleanBotId,
    enabled: Boolean(row?.enabled),
    only_private_chat: row?.only_private_chat !== undefined ? Boolean(row.only_private_chat) : true,
    exclude_admins: row?.exclude_admins !== undefined ? Boolean(row.exclude_admins) : true,
    name_prefix: String(row?.name_prefix || '').trim(),
    apps_script_url: String(row?.apps_script_url || '').trim(),
    google_client_id: String(row?.google_client_id || '').trim(),
    google_client_secret: String(row?.google_client_secret || '').trim(),
    google_refresh_token: String(row?.google_refresh_token || '').trim(),
    google_access_token: String(row?.google_access_token || '').trim(),
    ask_confirm_supplier:
      row?.ask_confirm_supplier !== undefined ? Boolean(row.ask_confirm_supplier) : true,
    supplier_name_prefix:
      row?.supplier_name_prefix !== undefined && row?.supplier_name_prefix !== null
        ? String(row.supplier_name_prefix)
        : 'Supplier - ',
    sync_supplier_to_google:
      row?.sync_supplier_to_google !== undefined ? Boolean(row.sync_supplier_to_google) : true,
    updated_at: row?.updated_at || null
  };
}

function saveSettings(botId, payload = {}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();
  const prev = getSettings(cleanBotId);
  const nowIso = new Date().toISOString();

  const pickSecret = (incomingVal, oldVal) => {
    const s = String(incomingVal ?? '').trim();
    if (!s || s === '********' || s === '••••••••') return oldVal;
    return s;
  };

  const next = {
    bot_id: cleanBotId,
    enabled: payload.enabled !== undefined ? (payload.enabled ? 1 : 0) : prev.enabled ? 1 : 0,
    only_private_chat:
      payload.only_private_chat !== undefined
        ? payload.only_private_chat
          ? 1
          : 0
        : prev.only_private_chat
          ? 1
          : 0,
    exclude_admins:
      payload.exclude_admins !== undefined
        ? payload.exclude_admins
          ? 1
          : 0
        : prev.exclude_admins
          ? 1
          : 0,
    name_prefix:
      payload.name_prefix !== undefined ? String(payload.name_prefix).trim() : prev.name_prefix,
    apps_script_url:
      payload.apps_script_url !== undefined
        ? String(payload.apps_script_url).trim()
        : prev.apps_script_url,
    google_client_id: pickSecret(payload.google_client_id, prev.google_client_id),
    google_client_secret: pickSecret(payload.google_client_secret, prev.google_client_secret),
    google_refresh_token: pickSecret(payload.google_refresh_token, prev.google_refresh_token),
    google_access_token: pickSecret(payload.google_access_token, prev.google_access_token),
    ask_confirm_supplier:
      payload.ask_confirm_supplier !== undefined
        ? payload.ask_confirm_supplier
          ? 1
          : 0
        : prev.ask_confirm_supplier
          ? 1
          : 0,
    supplier_name_prefix:
      payload.supplier_name_prefix !== undefined
        ? String(payload.supplier_name_prefix)
        : prev.supplier_name_prefix,
    sync_supplier_to_google:
      payload.sync_supplier_to_google !== undefined
        ? payload.sync_supplier_to_google
          ? 1
          : 0
        : prev.sync_supplier_to_google
          ? 1
          : 0,
    updated_at: nowIso
  };

  db.prepare(`
    INSERT INTO wa_auto_save_contact_settings (
      bot_id, enabled, only_private_chat, exclude_admins, name_prefix,
      apps_script_url, google_client_id, google_client_secret, google_refresh_token,
      google_access_token, ask_confirm_supplier, supplier_name_prefix,
      sync_supplier_to_google, updated_at
    ) VALUES (
      @bot_id, @enabled, @only_private_chat, @exclude_admins, @name_prefix,
      @apps_script_url, @google_client_id, @google_client_secret, @google_refresh_token,
      @google_access_token, @ask_confirm_supplier, @supplier_name_prefix,
      @sync_supplier_to_google, @updated_at
    )
    ON CONFLICT(bot_id) DO UPDATE SET
      enabled = excluded.enabled,
      only_private_chat = excluded.only_private_chat,
      exclude_admins = excluded.exclude_admins,
      name_prefix = excluded.name_prefix,
      apps_script_url = excluded.apps_script_url,
      google_client_id = excluded.google_client_id,
      google_client_secret = excluded.google_client_secret,
      google_refresh_token = excluded.google_refresh_token,
      google_access_token = excluded.google_access_token,
      ask_confirm_supplier = excluded.ask_confirm_supplier,
      supplier_name_prefix = excluded.supplier_name_prefix,
      sync_supplier_to_google = excluded.sync_supplier_to_google,
      updated_at = excluded.updated_at
  `).run(next);

  return getSettings(cleanBotId);
}

async function refreshGoogleAccessToken(settings, botId) {
  if (!settings.google_client_id || !settings.google_client_secret || !settings.google_refresh_token) {
    return settings.google_access_token || '';
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: settings.google_client_id,
      client_secret: settings.google_client_secret,
      refresh_token: settings.google_refresh_token,
      grant_type: 'refresh_token'
    }).toString()
  });
  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => '');
    throw new Error(`Gagal refresh token Google (${resp.status}): ${errTxt.slice(0, 150)}`);
  }
  const data = await resp.json();
  const newToken = String(data?.access_token || '').trim();
  if (newToken && botId) {
    saveSettings(botId, { google_access_token: newToken });
  }
  return newToken;
}

async function pushToGoogleContacts(settings, rawName, rawPhone, botId = '', options = {}) {
  const phone = normalizePhoneDigits(rawPhone);
  if (!isValidRealPhone(phone)) {
    return { ok: false, error: 'Nomor telepon tidak valid untuk disimpan.' };
  }

  const prefix =
    options.overridePrefix !== undefined
      ? String(options.overridePrefix)
      : String(settings?.name_prefix || '');
  const baseName = String(rawName || `+${phone}`).trim() || `+${phone}`;
  const fullName =
    prefix && !baseName.toLowerCase().startsWith(prefix.trim().toLowerCase())
      ? `${prefix}${baseName}`.trim()
      : baseName;

  // 1. Mode Google Apps Script Webhook
  if (settings?.apps_script_url) {
    try {
      const resp = await fetch(settings.apps_script_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_contact',
          name: fullName,
          phone: `+${phone}`,
          rawPhone: phone,
          category: options.category || 'CUSTOMER',
          note: options.note || '',
          botId
        })
      });
      const text = await resp.text();
      if (!resp.ok) {
        return { ok: false, error: `Apps Script error (${resp.status}): ${text.slice(0, 150)}` };
      }
      return { ok: true, provider: 'apps_script', savedName: fullName };
    } catch (err) {
      return { ok: false, error: `Gagal koneksi ke Apps Script: ${err.message}` };
    }
  }

  // 2. Mode Google People API (OAuth2)
  let token = String(settings?.google_access_token || '').trim();
  if (!token && settings?.google_refresh_token) {
    try {
      token = await refreshGoogleAccessToken(settings, botId);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  if (!token) {
    return {
      ok: false,
      error: 'Integrasi Google Contacts (Apps Script URL atau Google OAuth Token) belum diisi.'
    };
  }

  const sendPeopleRequest = async (accessToken) => {
    const body = {
      names: [{ givenName: fullName }],
      phoneNumbers: [{ value: `+${phone}`, type: options.category === 'SUPPLIER' ? 'work' : 'mobile' }]
    };
    if (options.note) {
      body.biographies = [{ value: String(options.note), contentType: 'TEXT_PLAIN' }];
    }
    return fetch('https://people.googleapis.com/v1/people:createContact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify(body)
    });
  };

  try {
    let resp = await sendPeopleRequest(token);
    if (resp.status === 401 && settings?.google_refresh_token) {
      token = await refreshGoogleAccessToken(settings, botId);
      resp = await sendPeopleRequest(token);
    }
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      return {
        ok: false,
        error: `Google People API error (${resp.status}): ${errBody.slice(0, 180)}`
      };
    }
    return { ok: true, provider: 'google_people_api', savedName: fullName };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ============================================================================
// MANAJEMEN KONTAK SUPPLIER & ANTREAN KONFIRMASI ADMIN (TAHAP 1)
// ============================================================================
function isKnownSupplier(botId, phoneOrJid) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const phone = normalizePhoneDigits(phoneOrJid);
  if (!isValidRealPhone(phone)) return null;

  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();
  return (
    db
      .prepare('SELECT * FROM wa_supplier_contacts WHERE bot_id = ? AND phone = ? LIMIT 1')
      .get(cleanBotId, phone) || null
  );
}

function hasPendingSupplierConfirm(botId, phoneOrJid) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const phone = normalizePhoneDigits(phoneOrJid);
  if (!isValidRealPhone(phone)) return null;

  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();
  return (
    db
      .prepare(
        "SELECT * FROM wa_pending_supplier_contacts WHERE bot_id = ? AND phone = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
      )
      .get(cleanBotId, phone) || null
  );
}

function listSupplierContacts(botId, { search = '', category = '' } = {}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  const clauses = ['bot_id = ?'];
  const params = [cleanBotId];

  const cleanCat = String(category || '').trim().toUpperCase();
  if (cleanCat && cleanCat !== 'ALL' && cleanCat !== 'SEMUA') {
    clauses.push('UPPER(category) = ?');
    params.push(cleanCat);
  }

  const q = String(search || '').trim().toLowerCase();
  if (q) {
    clauses.push(
      '(LOWER(name) LIKE ? OR LOWER(company_name) LIKE ? OR phone LIKE ? OR LOWER(notes) LIKE ?)'
    );
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  return db
    .prepare(
      `SELECT * FROM wa_supplier_contacts WHERE ${clauses.join(' AND ')} ORDER BY name COLLATE NOCASE ASC, id DESC`
    )
    .all(...params);
}

async function upsertSupplierContact(botId, payload = {}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const phone = normalizePhoneDigits(payload.phone || payload.number || payload.jid);
  if (!isValidRealPhone(phone)) {
    throw new Error('Nomor WhatsApp supplier tidak valid (minimal 8 digit).');
  }

  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();
  const existing = isKnownSupplier(cleanBotId, phone);
  const nowIso = new Date().toISOString();

  const name =
    String(payload.name || payload.company_name || existing?.name || `+${phone}`).trim() ||
    `+${phone}`;
  const companyName = String(
    payload.company_name !== undefined ? payload.company_name : existing?.company_name || name
  ).trim();
  const category = normalizeSupplierCategory(
    payload.category || existing?.category || 'PEMBELIAN',
    'PEMBELIAN'
  );
  const notes = String(payload.notes !== undefined ? payload.notes : existing?.notes || '').trim();
  const source = String(payload.source || existing?.source || 'nota_confirm').trim();
  const lastNotaAt = String(
    payload.last_nota_at || existing?.last_nota_at || nowIso
  ).trim();
  const jid = toUserJid(payload.jid || phone);

  let googleSynced = existing ? Number(existing.google_synced || 0) : 0;
  const settings = getSettings(cleanBotId);
  const shouldSyncGoogle =
    payload.syncGoogle !== false &&
    settings.sync_supplier_to_google &&
    (settings.apps_script_url || settings.google_access_token || settings.google_refresh_token);

  if (shouldSyncGoogle && !googleSynced) {
    const gRes = await pushToGoogleContacts(settings, name, phone, cleanBotId, {
      overridePrefix: settings.supplier_name_prefix,
      category: 'SUPPLIER',
      note: `Kategori: ${category}${notes ? ` | ${notes}` : ''}`
    }).catch(() => ({ ok: false }));
    if (gRes?.ok) {
      googleSynced = 1;
    }
  }

  db.prepare(`
    INSERT INTO wa_supplier_contacts (
      bot_id, phone, jid, name, company_name, category, notes,
      source, google_synced, last_nota_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(bot_id, phone) DO UPDATE SET
      jid = excluded.jid,
      name = excluded.name,
      company_name = excluded.company_name,
      category = excluded.category,
      notes = excluded.notes,
      source = excluded.source,
      google_synced = CASE WHEN excluded.google_synced = 1 THEN 1 ELSE wa_supplier_contacts.google_synced END,
      last_nota_at = excluded.last_nota_at,
      updated_at = excluded.updated_at
  `).run(
    cleanBotId,
    phone,
    jid,
    name,
    companyName,
    category,
    notes,
    source,
    googleSynced,
    lastNotaAt,
    existing?.created_at || nowIso,
    nowIso
  );

  // Pastikan nomor ini tidak tercampur di tabel kontak pelanggan biasa (wa_contacts)
  try {
    const hasContactsTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wa_contacts'")
      .get();
    if (hasContactsTable) {
      db.prepare('DELETE FROM wa_contacts WHERE bot_id = ? AND (phone = ? OR jid = ?)').run(
        cleanBotId,
        phone,
        jid
      );
    }
  } catch (_) {}

  // Tandai antrean pending untuk nomor ini sebagai approved jika masih ada
  db.prepare(`
    UPDATE wa_pending_supplier_contacts
    SET status = 'approved', updated_at = ?
    WHERE bot_id = ? AND phone = ? AND status = 'pending'
  `).run(nowIso, cleanBotId, phone);

  return isKnownSupplier(cleanBotId, phone);
}

function deleteSupplierContact(botId, identifier) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  const raw = String(identifier || '').trim();
  if (!raw) return false;

  if (/^\d+$/.test(raw) && raw.length < 8) {
    const info = db
      .prepare('DELETE FROM wa_supplier_contacts WHERE bot_id = ? AND id = ?')
      .run(cleanBotId, Number(raw));
    return info.changes > 0;
  }

  const phone = normalizePhoneDigits(raw);
  const info = db
    .prepare('DELETE FROM wa_supplier_contacts WHERE bot_id = ? AND (phone = ? OR id = ?)')
    .run(cleanBotId, phone, Number(raw) || -1);
  return info.changes > 0;
}

function generateSupplierConfirmCode(db, botId) {
  for (let i = 0; i < 20; i++) {
    const code = `SUP-${Math.floor(1000 + Math.random() * 9000)}`;
    const dup = db
      .prepare(
        "SELECT 1 FROM wa_pending_supplier_contacts WHERE bot_id = ? AND confirm_code = ? AND status = 'pending'"
      )
      .get(botId, code);
    if (!dup) return code;
  }
  return `SUP-${String(Date.now()).slice(-4)}`;
}

function formatSupplierConfirmPrompt(item) {
  if (!item) return '';
  const catLabel = item.category === 'OPERASIONAL' ? 'Operasional' : 'Pembelian';
  const notaNameLine =
    item.nota_supplier_name && item.nota_supplier_name !== item.proposed_name
      ? `\n• *Nama Toko di Nota:* ${item.nota_supplier_name}`
      : '';
  const pushNameLine =
    item.wa_push_name && !item.wa_push_name.startsWith('+')
      ? `\n• *Nama Profil WA:* ${item.wa_push_name}`
      : '';

  return [
    `📇 *KONFIRMASI SIMPAN KONTAK SUPPLIER (#${item.confirm_code})*`,
    '',
    `Nomor pengirim nota belum terdaftar di daftar *Kontak Supplier*:`,
    `• *Nomor WA:* +${item.phone}`,
    `• *Usulan Nama Kontak:* *${item.proposed_name}*${notaNameLine}${pushNameLine}`,
    `• *Kategori Nota:* ${catLabel}`,
    item.nota_queue_id ? `• *Ref. Antrean Nota:* #${item.nota_queue_id}` : '',
    '',
    `Apakah nomor ini ingin disimpan ke daftar *Kontak Supplier*?`,
    `• Balas *SIMPAN SUPPLIER* (atau *SIMPAN SUPPLIER ${item.confirm_code}*) untuk menyimpan sesuai usulan nama.`,
    `• Balas *SIMPAN SUPPLIER <Nama Baru>* untuk menyimpan dengan nama khusus.`,
    `• Balas *ABAIKAN SUPPLIER* jika tidak perlu disimpan.`
  ]
    .filter(Boolean)
    .join('\n');
}

function createSupplierConfirmRequest(botId, payload = {}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const phone = normalizePhoneDigits(payload.phone || payload.senderPhone || payload.jid);
  if (!isValidRealPhone(phone)) {
    return { created: false, reason: 'invalid_phone' };
  }

  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  // 1. Sudah terdaftar di Kontak Supplier -> perbarui timestamp nota terakhir saja
  const existingSupplier = isKnownSupplier(cleanBotId, phone);
  if (existingSupplier) {
    const nowIso = new Date().toISOString();
    db.prepare('UPDATE wa_supplier_contacts SET last_nota_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso,
      nowIso,
      existingSupplier.id
    );
    return {
      created: false,
      alreadySupplier: true,
      supplier: existingSupplier
    };
  }

  // 2. Sudah ada permintaan konfirmasi pending untuk nomor ini -> perbarui metadata & kembalikan item yang ada
  const existingPending = hasPendingSupplierConfirm(cleanBotId, phone);
  if (existingPending) {
    const nowIso = new Date().toISOString();
    const updatedNotaName =
      String(payload.notaSupplierName || payload.nota_supplier_name || '').trim() ||
      existingPending.nota_supplier_name;
    const updatedQueueId =
      String(payload.notaQueueId || payload.nota_queue_id || '').trim() ||
      existingPending.nota_queue_id;
    db.prepare(`
      UPDATE wa_pending_supplier_contacts
      SET nota_supplier_name = ?, nota_queue_id = ?, updated_at = ?
      WHERE id = ?
    `).run(updatedNotaName, updatedQueueId, nowIso, existingPending.id);

    const refreshed = db
      .prepare('SELECT * FROM wa_pending_supplier_contacts WHERE id = ?')
      .get(existingPending.id);
    return {
      created: false,
      alreadyPending: true,
      item: refreshed,
      promptText: formatSupplierConfirmPrompt(refreshed)
    };
  }

  const notaSupplierName = String(
    payload.notaSupplierName || payload.nota_supplier_name || ''
  ).trim();
  const waPushName = String(payload.waPushName || payload.senderName || '').trim();
  const cleanNotaName =
    notaSupplierName && !/^(supplier|supplier umum|toko \/ merchant|-)$/i.test(notaSupplierName)
      ? notaSupplierName
      : '';
  const cleanPushName =
    waPushName && !waPushName.startsWith('+') && !/^(pengirim|kak|admin|user)$/i.test(waPushName)
      ? waPushName
      : '';

  const proposedName = cleanNotaName || cleanPushName || `Supplier ${phone.slice(-4)}`;
  const category = normalizeSupplierCategory(payload.category || 'PEMBELIAN', 'PEMBELIAN');
  const confirmCode = generateSupplierConfirmCode(db, cleanBotId);
  const nowIso = new Date().toISOString();
  const jid = toUserJid(payload.jid || phone);

  const info = db
    .prepare(`
      INSERT INTO wa_pending_supplier_contacts (
        confirm_code, bot_id, phone, jid, proposed_name, wa_push_name,
        nota_supplier_name, category, nota_queue_id, status, requested_by_admin,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
    `)
    .run(
      confirmCode,
      cleanBotId,
      phone,
      jid,
      proposedName,
      cleanPushName,
      cleanNotaName,
      category,
      String(payload.notaQueueId || payload.nota_queue_id || '').trim(),
      String(payload.requestedByAdmin || '').trim(),
      nowIso,
      nowIso
    );

  const createdItem = db
    .prepare('SELECT * FROM wa_pending_supplier_contacts WHERE id = ?')
    .get(info.lastInsertRowid);

  return {
    created: true,
    item: createdItem,
    promptText: formatSupplierConfirmPrompt(createdItem)
  };
}

function listPendingSupplierConfirms(botId) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  return db
    .prepare(
      "SELECT * FROM wa_pending_supplier_contacts WHERE bot_id = ? AND status = 'pending' ORDER BY id DESC"
    )
    .all(cleanBotId);
}

async function resolveSupplierConfirmRequest(
  botId,
  { id = null, confirmCode = '', action = 'approve', customName = '', customCategory = '' } = {}
) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  ensureAutoSaveAndSupplierSchema();
  const db = getSqliteDb();

  let pendingRow = null;
  if (id) {
    pendingRow = db
      .prepare(
        "SELECT * FROM wa_pending_supplier_contacts WHERE bot_id = ? AND id = ? AND status = 'pending'"
      )
      .get(cleanBotId, Number(id));
  } else if (confirmCode) {
    const cleanCode = String(confirmCode).trim().toUpperCase();
    pendingRow = db
      .prepare(
        "SELECT * FROM wa_pending_supplier_contacts WHERE bot_id = ? AND UPPER(confirm_code) = ? AND status = 'pending'"
      )
      .get(cleanBotId, cleanCode);
  } else {
    pendingRow = db
      .prepare(
        "SELECT * FROM wa_pending_supplier_contacts WHERE bot_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
      )
      .get(cleanBotId);
  }

  if (!pendingRow) {
    return { ok: false, error: 'Tidak ada antrean konfirmasi kontak supplier yang menunggu.' };
  }

  const nowIso = new Date().toISOString();
  const normalizedAction = String(action || '').trim().toLowerCase();

  if (normalizedAction === 'reject' || normalizedAction === 'ignore' || normalizedAction === 'batal') {
    db.prepare(
      "UPDATE wa_pending_supplier_contacts SET status = 'rejected', updated_at = ? WHERE id = ?"
    ).run(nowIso, pendingRow.id);
    return {
      ok: true,
      action: 'rejected',
      item: pendingRow
    };
  }

  const finalName = String(customName || pendingRow.proposed_name || `+${pendingRow.phone}`).trim();
  const finalCategory = normalizeSupplierCategory(
    customCategory || pendingRow.category || 'PEMBELIAN',
    'PEMBELIAN'
  );

  const savedSupplier = await upsertSupplierContact(cleanBotId, {
    phone: pendingRow.phone,
    jid: pendingRow.jid,
    name: finalName,
    company_name: pendingRow.nota_supplier_name || finalName,
    category: finalCategory,
    notes: pendingRow.nota_queue_id ? `Ref Nota: #${pendingRow.nota_queue_id}` : '',
    source: 'nota_confirm'
  });

  db.prepare(
    "UPDATE wa_pending_supplier_contacts SET status = 'approved', proposed_name = ?, updated_at = ? WHERE id = ?"
  ).run(finalName, nowIso, pendingRow.id);

  return {
    ok: true,
    action: 'approved',
    supplier: savedSupplier,
    item: pendingRow
  };
}

// ============================================================================
// AUTO-SAVE KONTAK PELANGGAN BIASA (DENGAN PENGECUALIAN SUPPLIER)
// ============================================================================
const recentAutoSavedCache = new Map();

async function handleIncomingContactAutoSave({
  botId,
  senderNumber,
  senderName,
  isGroup = false,
  skipSupplierCheck = false
} = {}) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const phone = normalizePhoneDigits(senderNumber);
  if (!isValidRealPhone(phone)) return { saved: false, reason: 'invalid_phone' };

  const settings = getSettings(cleanBotId);
  if (!settings.enabled) return { saved: false, reason: 'disabled' };
  if (settings.only_private_chat && isGroup) return { saved: false, reason: 'group_ignored' };

  // Jangan simpan ke kontak pelanggan biasa jika nomor adalah Supplier atau sedang menunggu konfirmasi Supplier
  if (!skipSupplierCheck) {
    if (isKnownSupplier(cleanBotId, phone)) {
      return { saved: false, reason: 'already_supplier' };
    }
    if (hasPendingSupplierConfirm(cleanBotId, phone)) {
      return { saved: false, reason: 'pending_supplier_confirm' };
    }
  }

  const cacheKey = `${cleanBotId}:${phone}`;
  const lastSavedAt = recentAutoSavedCache.get(cacheKey) || 0;
  if (Date.now() - lastSavedAt < 12 * 60 * 60 * 1000) {
    return { saved: false, reason: 'recently_processed' };
  }
  recentAutoSavedCache.set(cacheKey, Date.now());

  const cleanName = String(senderName || '').trim();
  const displayName =
    cleanName && !cleanName.startsWith('+') && cleanName !== phone ? cleanName : `+${phone}`;

  // Simpan ke tabel kontak pelanggan lokal (wa_contacts) jika tersedia
  try {
    const db = getSqliteDb();
    const cols = db.prepare('PRAGMA table_info(wa_contacts)').all().map((c) => c.name);
    if (cols.length > 0) {
      const jid = `${phone}@s.whatsapp.net`;
      const existing = db
        .prepare('SELECT * FROM wa_contacts WHERE bot_id = ? AND (phone = ? OR jid = ?) LIMIT 1')
        .get(cleanBotId, phone, jid);
      if (!existing) {
        const rowMap = {
          bot_id: cleanBotId,
          jid,
          phone,
          number: phone,
          name: displayName,
          push_name: displayName,
          source: 'auto_save',
          updated_at: new Date().toISOString()
        };
        const insertCols = cols.filter((c) => Object.prototype.hasOwnProperty.call(rowMap, c));
        db.prepare(
          `INSERT OR IGNORE INTO wa_contacts (${insertCols.join(',')}) VALUES (${insertCols
            .map(() => '?')
            .join(',')})`
        ).run(...insertCols.map((c) => rowMap[c]));
      }
    }
  } catch (_) {}

  // Sinkronkan ke Google Contacts jika terkonfigurasi
  if (settings.apps_script_url || settings.google_access_token || settings.google_refresh_token) {
    const gRes = await pushToGoogleContacts(settings, displayName, phone, cleanBotId, {
      category: 'CUSTOMER'
    });
    return { saved: gRes.ok, google: gRes };
  }

  return { saved: true, localOnly: true };
}

module.exports = {
  normalizePhoneDigits,
  isValidRealPhone,
  normalizeSupplierCategory,
  ensureAutoSaveAndSupplierSchema,
  getSettings,
  saveSettings,
  pushToGoogleContacts,
  handleIncomingContactAutoSave,
  // Ekspor Tahap 1: Kontak Supplier & Antrean Konfirmasi
  isKnownSupplier,
  hasPendingSupplierConfirm,
  listSupplierContacts,
  upsertSupplierContact,
  deleteSupplierContact,
  formatSupplierConfirmPrompt,
  createSupplierConfirmRequest,
  listPendingSupplierConfirms,
  resolveSupplierConfirmRequest
};