const { db, DEFAULT_BOT_ID, nowIso, getTableColumns, ensureColumns } = require('./core');

function initSchema() {
  // 1. Konfigurasi per Akun WhatsApp + Identitas Toko/Usaha + Prompt & Peran Fleksibel
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_bot_config (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'Akun Utama',
      status TEXT NOT NULL DEFAULT 'disconnected',
      qr_code TEXT DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      bot_role_name TEXT DEFAULT 'Customer Service',
      reply_target_mode TEXT DEFAULT 'customers_and_admin',
      admin_numbers TEXT DEFAULT '',
      whitelist_numbers TEXT DEFAULT '',
      admin_override_pin TEXT DEFAULT '',
      admin_command_prefix TEXT DEFAULT '!ai, /ai, !bot, /bot',
      allow_self_command INTEGER NOT NULL DEFAULT 1,
      allow_group_reply INTEGER NOT NULL DEFAULT 0,
      group_trigger_prefix TEXT DEFAULT '!bot, /ai',
      group_forward_targets TEXT DEFAULT '[]',
      admin_assist_policy TEXT DEFAULT 'rules_only',
      ai_handover_reply_mode TEXT DEFAULT '',
      ai_enabled INTEGER NOT NULL DEFAULT 0,
      ai_mode TEXT DEFAULT 'manual',
      ai_model TEXT NOT NULL DEFAULT 'openai/gpt-oss-120b',
      ai_system_prompt TEXT DEFAULT '',
      ai_admin_prompt TEXT DEFAULT '',
      ai_runtime_prompt TEXT DEFAULT '',
      ai_business_knowledge TEXT DEFAULT '',
      groq_api_key TEXT DEFAULT '',
      gemini_api_key TEXT DEFAULT '',
      openrouter_api_key TEXT DEFAULT '',
      supabase_url TEXT DEFAULT '',
      supabase_anon_key TEXT DEFAULT '',
      supabase_service_role_key TEXT DEFAULT '',
      parent_main_bot_id TEXT DEFAULT '',
      supabase_inherited INTEGER NOT NULL DEFAULT 0,
      supabase_endpoint_id TEXT DEFAULT 'utama',
      excluded_numbers TEXT DEFAULT '',
      admin_mode_assist INTEGER NOT NULL DEFAULT 0,
      bot_footer_enabled INTEGER NOT NULL DEFAULT 0,
      bot_footer_text TEXT DEFAULT '',
      off_hours_enabled INTEGER NOT NULL DEFAULT 1,
      off_hours_days TEXT DEFAULT '0',
      off_hours_start TEXT DEFAULT '18:00',
      off_hours_end TEXT DEFAULT '08:00',
      off_hours_reply TEXT DEFAULT '',
      off_hours_cooldown_min INTEGER NOT NULL DEFAULT 60,
      store_name TEXT DEFAULT '',
      store_admin_name TEXT DEFAULT '',
      store_wa_number TEXT DEFAULT '',
      store_website TEXT DEFAULT '',
      store_address TEXT DEFAULT '',
      store_maps_url TEXT DEFAULT '',
      store_bank_name TEXT DEFAULT '',
      store_account_number TEXT DEFAULT '',
      store_account_holder TEXT DEFAULT '',
      store_extra_accounts TEXT DEFAULT '',
      store_qris_image TEXT DEFAULT '',
      store_qris_merchant TEXT DEFAULT '',
      price_adjustments_json TEXT DEFAULT '{}',
      last_synced_at TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );
  `);

  ensureColumns('wa_bot_config', {
    name: "TEXT NOT NULL DEFAULT 'Akun Utama'",
    status: "TEXT NOT NULL DEFAULT 'disconnected'",
    qr_code: "TEXT DEFAULT ''",
    enabled: 'INTEGER NOT NULL DEFAULT 1',
    bot_role_name: "TEXT DEFAULT 'Customer Service'",
    reply_target_mode: "TEXT DEFAULT 'customers_and_admin'",
    admin_numbers: "TEXT DEFAULT ''",
    whitelist_numbers: "TEXT DEFAULT ''",
    admin_override_pin: "TEXT DEFAULT ''",
    admin_command_prefix: "TEXT DEFAULT '!ai, /ai, !bot, /bot'",
    allow_self_command: 'INTEGER NOT NULL DEFAULT 1',
    allow_group_reply: 'INTEGER NOT NULL DEFAULT 0',
    group_trigger_prefix: "TEXT DEFAULT '!bot, /ai'",
    group_forward_targets: "TEXT DEFAULT '[]'",
    admin_assist_policy: "TEXT DEFAULT 'rules_only'",
    ai_handover_reply_mode: "TEXT DEFAULT ''",
    ai_enabled: 'INTEGER NOT NULL DEFAULT 0',
    ai_mode: "TEXT DEFAULT 'manual'",
    ai_model: "TEXT NOT NULL DEFAULT 'openai/gpt-oss-120b'",
    ai_system_prompt: "TEXT DEFAULT ''",
    ai_admin_prompt: "TEXT DEFAULT ''",
    ai_runtime_prompt: "TEXT DEFAULT ''",
    ai_business_knowledge: "TEXT DEFAULT ''",
    groq_api_key: "TEXT DEFAULT ''",
    gemini_api_key: "TEXT DEFAULT ''",
    openrouter_api_key: "TEXT DEFAULT ''",
    supabase_url: "TEXT DEFAULT ''",
    supabase_anon_key: "TEXT DEFAULT ''",
    supabase_service_role_key: "TEXT DEFAULT ''",
    parent_main_bot_id: "TEXT DEFAULT ''",
    supabase_inherited: 'INTEGER NOT NULL DEFAULT 0',
    supabase_endpoint_id: "TEXT DEFAULT 'utama'",
    excluded_numbers: "TEXT DEFAULT ''",
    admin_mode_assist: 'INTEGER NOT NULL DEFAULT 0',
    bot_footer_enabled: 'INTEGER NOT NULL DEFAULT 0',
    bot_footer_text: "TEXT DEFAULT ''",
    off_hours_enabled: 'INTEGER NOT NULL DEFAULT 1',
    off_hours_days: "TEXT DEFAULT '0'",
    off_hours_start: "TEXT DEFAULT '18:00'",
    off_hours_end: "TEXT DEFAULT '08:00'",
    off_hours_reply: "TEXT DEFAULT ''",
    off_hours_cooldown_min: 'INTEGER NOT NULL DEFAULT 60',
    store_name: "TEXT DEFAULT ''",
    store_admin_name: "TEXT DEFAULT ''",
    store_wa_number: "TEXT DEFAULT ''",
    store_website: "TEXT DEFAULT ''",
    store_address: "TEXT DEFAULT ''",
    store_maps_url: "TEXT DEFAULT ''",
    store_bank_name: "TEXT DEFAULT ''",
    store_account_number: "TEXT DEFAULT ''",
    store_account_holder: "TEXT DEFAULT ''",
    store_extra_accounts: "TEXT DEFAULT ''",
    store_qris_image: "TEXT DEFAULT ''",
    store_qris_merchant: "TEXT DEFAULT ''",
    price_adjustments_json: "TEXT DEFAULT '{}'",
    last_synced_at: "TEXT DEFAULT ''",
    created_at: "TEXT DEFAULT ''",
    updated_at: "TEXT DEFAULT ''"
  });

  // 2. Aturan Auto-Reply per Akun WA
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      target_role TEXT NOT NULL DEFAULT 'all',
      exact_keywords TEXT DEFAULT '',
      contains_keywords TEXT DEFAULT '',
      reply TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      pause_bot INTEGER NOT NULL DEFAULT 0,
      expects_followup INTEGER NOT NULL DEFAULT 0,
      followup_keywords TEXT DEFAULT '',
      followup_reply TEXT DEFAULT '',
      followup_pause_bot INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );
  `);

  ensureColumns('wa_rules', {
    bot_id: "TEXT NOT NULL DEFAULT 'bot_utama'",
    target_role: "TEXT NOT NULL DEFAULT 'all'",
    exact_keywords: "TEXT DEFAULT ''",
    contains_keywords: "TEXT DEFAULT ''",
    reply: "TEXT NOT NULL DEFAULT ''",
    is_default: 'INTEGER NOT NULL DEFAULT 0',
    pause_bot: 'INTEGER NOT NULL DEFAULT 0',
    expects_followup: 'INTEGER NOT NULL DEFAULT 0',
    followup_keywords: "TEXT DEFAULT ''",
    followup_reply: "TEXT DEFAULT ''",
    followup_pause_bot: 'INTEGER NOT NULL DEFAULT 0',
    sort_order: 'INTEGER NOT NULL DEFAULT 0',
    is_active: 'INTEGER NOT NULL DEFAULT 1',
    media_url: "TEXT DEFAULT ''",
    created_at: "TEXT DEFAULT ''",
    updated_at: "TEXT DEFAULT ''"
  });

  // 3. Riwayat Percakapan & Media per Akun WA
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      sender_jid TEXT DEFAULT '',
      sender_number TEXT DEFAULT '',
      sender_name TEXT DEFAULT '',
      incoming TEXT DEFAULT '',
      reply TEXT DEFAULT '',
      log_type TEXT DEFAULT 'bot_reply',
      handed_over INTEGER NOT NULL DEFAULT 0,
      media_url TEXT DEFAULT '',
      media_type TEXT DEFAULT '',
      media_filename TEXT DEFAULT '',
      media_mimetype TEXT DEFAULT '',
      message_id TEXT DEFAULT NULL,
      reply_message_id TEXT DEFAULT NULL,
      incoming_at TEXT DEFAULT '',
      created_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_jid_time
      ON wa_logs (bot_id, sender_jid, created_at);

    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_reply_id
      ON wa_logs (bot_id, reply_message_id);
  `);

  ensureColumns('wa_logs', {
    bot_id: "TEXT NOT NULL DEFAULT 'bot_utama'",
    sender_jid: "TEXT DEFAULT ''",
    sender_number: "TEXT DEFAULT ''",
    sender_name: "TEXT DEFAULT ''",
    incoming: "TEXT DEFAULT ''",
    reply: "TEXT DEFAULT ''",
    log_type: "TEXT DEFAULT 'bot_reply'",
    handed_over: 'INTEGER NOT NULL DEFAULT 0',
    media_url: "TEXT DEFAULT ''",
    media_type: "TEXT DEFAULT ''",
    media_filename: "TEXT DEFAULT ''",
    media_mimetype: "TEXT DEFAULT ''",
    message_id: 'TEXT DEFAULT NULL',
    reply_message_id: 'TEXT DEFAULT NULL',
    incoming_at: "TEXT DEFAULT ''",
    created_at: "TEXT DEFAULT ''"
  });

  // 4. Antrean Chat Admin
  const queueCols = getTableColumns('wa_admin_queue');
  if (queueCols.length > 0 && !queueCols.includes('bot_id')) {
    db.exec(`
      ALTER TABLE wa_admin_queue RENAME TO wa_admin_queue_legacy;
      CREATE TABLE wa_admin_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL DEFAULT 'bot_utama',
        jid TEXT NOT NULL,
        phone TEXT DEFAULT '',
        display_number TEXT DEFAULT '',
        name TEXT DEFAULT '',
        paused_until INTEGER NOT NULL DEFAULT 0,
        needs_reply INTEGER NOT NULL DEFAULT 1,
        unread_count INTEGER NOT NULL DEFAULT 1,
        message_text TEXT DEFAULT '',
        updated_at TEXT DEFAULT '',
        UNIQUE(bot_id, jid)
      );
      INSERT OR IGNORE INTO wa_admin_queue (bot_id, jid, phone, display_number, name, paused_until, needs_reply, unread_count, message_text, updated_at)
      SELECT 'bot_utama', jid, COALESCE(phone, ''), COALESCE(display_number, ''), COALESCE(name, ''),
             COALESCE(paused_until, 0), COALESCE(needs_reply, 1), CASE WHEN COALESCE(needs_reply, 1) = 1 THEN 1 ELSE 0 END,
             COALESCE(message_text, ''), COALESCE(updated_at, '')
      FROM wa_admin_queue_legacy;
      DROP TABLE wa_admin_queue_legacy;
    `);
  } else {
    db.exec(`
      CREATE TABLE IF NOT EXISTS wa_admin_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL DEFAULT 'bot_utama',
        jid TEXT NOT NULL,
        phone TEXT DEFAULT '',
        display_number TEXT DEFAULT '',
        name TEXT DEFAULT '',
        paused_until INTEGER NOT NULL DEFAULT 0,
        needs_reply INTEGER NOT NULL DEFAULT 1,
        unread_count INTEGER NOT NULL DEFAULT 1,
        message_text TEXT DEFAULT '',
        updated_at TEXT DEFAULT '',
        UNIQUE(bot_id, jid)
      );
    `);
  }

  ensureColumns('wa_admin_queue', {
    phone: "TEXT DEFAULT ''",
    display_number: "TEXT DEFAULT ''",
    name: "TEXT DEFAULT ''",
    paused_until: 'INTEGER NOT NULL DEFAULT 0',
    needs_reply: 'INTEGER NOT NULL DEFAULT 1',
    unread_count: 'INTEGER NOT NULL DEFAULT 1',
    message_text: "TEXT DEFAULT ''",
    updated_at: "TEXT DEFAULT ''"
  });

  // 5. Buku Kontak per Akun WA
  const contactCols = getTableColumns('wa_contacts');
  if (contactCols.length > 0 && (!contactCols.includes('bot_id') || !contactCols.includes('id'))) {
    const botIdExpr = contactCols.includes('bot_id') ? "COALESCE(NULLIF(bot_id, ''), 'bot_utama')" : "'bot_utama'";
    db.exec(`
      ALTER TABLE wa_contacts RENAME TO wa_contacts_legacy;
      CREATE TABLE wa_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL DEFAULT 'bot_utama',
        phone TEXT NOT NULL,
        name TEXT DEFAULT '',
        source TEXT DEFAULT 'chat_history',
        last_broadcast_at TEXT DEFAULT '',
        created_at TEXT DEFAULT '',
        updated_at TEXT DEFAULT '',
        UNIQUE(bot_id, phone)
      );
      INSERT OR IGNORE INTO wa_contacts (bot_id, phone, name, source, last_broadcast_at, created_at, updated_at)
      SELECT ${botIdExpr}, phone, COALESCE(name, ''), COALESCE(source, 'chat_history'),
             COALESCE(last_broadcast_at, ''), COALESCE(created_at, ''), COALESCE(updated_at, '')
      FROM wa_contacts_legacy;
      DROP TABLE wa_contacts_legacy;
    `);
  } else {
    db.exec(`
      CREATE TABLE IF NOT EXISTS wa_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL DEFAULT 'bot_utama',
        phone TEXT NOT NULL,
        name TEXT DEFAULT '',
        source TEXT DEFAULT 'chat_history',
        last_broadcast_at TEXT DEFAULT '',
        created_at TEXT DEFAULT '',
        updated_at TEXT DEFAULT '',
        UNIQUE(bot_id, phone)
      );
    `);
  }

  ensureColumns('wa_contacts', {
    bot_id: "TEXT NOT NULL DEFAULT 'bot_utama'",
    phone: "TEXT NOT NULL DEFAULT ''",
    name: "TEXT DEFAULT ''",
    source: "TEXT DEFAULT 'chat_history'",
    last_broadcast_at: "TEXT DEFAULT ''",
    created_at: "TEXT DEFAULT ''",
    updated_at: "TEXT DEFAULT ''"
  });

  // 6. Kampanye & Penerima Broadcast Anti-Spam per Akun WA
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      title TEXT DEFAULT '',
      message_template TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      total_recipients INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      min_delay_sec INTEGER NOT NULL DEFAULT 15,
      max_delay_sec INTEGER NOT NULL DEFAULT 35,
      batch_size INTEGER NOT NULL DEFAULT 15,
      batch_pause_min INTEGER NOT NULL DEFAULT 5,
      daily_limit INTEGER NOT NULL DEFAULT 150,
      safe_hours_only INTEGER NOT NULL DEFAULT 1,
      current_note TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS wa_broadcast_recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      broadcast_id INTEGER NOT NULL,
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      phone TEXT NOT NULL,
      name TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      rendered_message TEXT DEFAULT '',
      error_msg TEXT DEFAULT '',
      sent_at TEXT DEFAULT ''
    );
  `);

  ensureColumns('wa_broadcasts', {
    bot_id: "TEXT NOT NULL DEFAULT 'bot_utama'",
    title: "TEXT DEFAULT ''",
    message_template: "TEXT NOT NULL DEFAULT ''",
    status: "TEXT NOT NULL DEFAULT 'running'",
    total_recipients: 'INTEGER NOT NULL DEFAULT 0',
    sent_count: 'INTEGER NOT NULL DEFAULT 0',
    failed_count: 'INTEGER NOT NULL DEFAULT 0',
    min_delay_sec: 'INTEGER NOT NULL DEFAULT 15',
    max_delay_sec: 'INTEGER NOT NULL DEFAULT 35',
    batch_size: 'INTEGER NOT NULL DEFAULT 15',
    batch_pause_min: 'INTEGER NOT NULL DEFAULT 5',
    daily_limit: 'INTEGER NOT NULL DEFAULT 150',
    safe_hours_only: 'INTEGER NOT NULL DEFAULT 1',
    current_note: "TEXT DEFAULT ''",
    created_at: "TEXT DEFAULT ''",
    updated_at: "TEXT DEFAULT ''"
  });

  ensureColumns('wa_broadcast_recipients', {
    bot_id: "TEXT NOT NULL DEFAULT 'bot_utama'",
    phone: "TEXT NOT NULL DEFAULT ''",
    name: "TEXT DEFAULT ''",
    status: "TEXT NOT NULL DEFAULT 'pending'",
    rendered_message: "TEXT DEFAULT ''",
    error_msg: "TEXT DEFAULT ''",
    sent_at: "TEXT DEFAULT ''"
  });

  // Indeks untuk performa kueri per bot_id
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_wa_rules_bot ON wa_rules(bot_id, is_default, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot ON wa_logs(bot_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_logs_bot_sender ON wa_logs(bot_id, sender_number, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_logs_bot_message
      ON wa_logs(bot_id, message_id)
      WHERE message_id IS NOT NULL AND message_id <> '';
    CREATE INDEX IF NOT EXISTS idx_wa_queue_bot ON wa_admin_queue(bot_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_contacts_bot ON wa_contacts(bot_id, phone);
    CREATE INDEX IF NOT EXISTS idx_wa_bc_bot ON wa_broadcasts(bot_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wa_bc_rec_status ON wa_broadcast_recipients(broadcast_id, status, id);
  `);

  // 7. Daftar Grup WhatsApp per Akun (untuk fitur teruskan pesan ke grup)
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_groups (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      group_jid TEXT NOT NULL,
      subject TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      PRIMARY KEY (bot_id, group_jid)
    );
  `);

  // 8. Riwayat ID Pesan yang Sudah Diproses (Mencegah duplikasi saat reconnect / catch-up offline)
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_processed_messages (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      message_id TEXT NOT NULL,
      created_at TEXT DEFAULT '',
      PRIMARY KEY (bot_id, message_id)
    );
  `);

  // 9. Antrean Bukti Transfer yang Ditahan Menunggu Data Cocok di Tabel Transaksi
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_pending_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      message_id TEXT DEFAULT '',
      sender_jid TEXT NOT NULL,
      sender_number TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      incoming_text TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      media_type TEXT DEFAULT '',
      media_filename TEXT DEFAULT '',
      media_mimetype TEXT DEFAULT '',
      detected_nominal REAL NOT NULL DEFAULT 0,
      bank_or_method TEXT DEFAULT '',
      sender_bank_name TEXT DEFAULT '',
      recipient_name TEXT DEFAULT '',
      recipient_account TEXT DEFAULT '',
      matched_account_label TEXT DEFAULT '',
      proof_time_ms INTEGER NOT NULL DEFAULT 0,
      expires_at_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      matched_trx_id TEXT DEFAULT '',
      last_checked_at TEXT DEFAULT '',
      sent_at TEXT DEFAULT '',
      error_msg TEXT DEFAULT '',
      created_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_wa_pending_tf_status
      ON wa_pending_transfers(status, expires_at_ms);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_pending_tf_bot_msg
      ON wa_pending_transfers(bot_id, message_id)
      WHERE message_id IS NOT NULL AND message_id <> '';
  `);

  ensureDefaultAccount();
}

function ensureDefaultAccount() {
  const existing = db.prepare('SELECT id FROM wa_bot_config WHERE id = ?').get(DEFAULT_BOT_ID);
  if (!existing) {
    const ts = nowIso();
    db.prepare(`
      INSERT INTO wa_bot_config (
        id, name, status, enabled, bot_role_name, reply_target_mode,
        ai_enabled, ai_model, ai_system_prompt, created_at, updated_at
      ) VALUES (?, ?, 'disconnected', 1, 'Customer Service', 'customers_and_admin', 0, 'openai/gpt-oss-120b', '', ?, ?)
    `).run(DEFAULT_BOT_ID, 'Akun Utama', ts, ts);
  }
}

function migrateLegacyMirrorTable(legacyTable, newCreateSql, insertSelectSql) {
  const cols = getTableColumns(legacyTable);
  if (cols.length > 0 && !cols.includes('bot_id')) {
    const tmpName = `${legacyTable}_legacy`;
    db.exec(`
      ALTER TABLE ${legacyTable} RENAME TO ${tmpName};
      ${newCreateSql}
      ${insertSelectSql.replace('__LEGACY__', tmpName)}
      DROP TABLE ${tmpName};
    `);
  }
}

function initSupabaseMirrorSchema() {
  migrateLegacyMirrorTable(
    'sb_sync_meta',
    `CREATE TABLE sb_sync_meta (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      table_name TEXT NOT NULL,
      last_synced_at TEXT DEFAULT '',
      row_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (bot_id, table_name)
    );`,
    `INSERT OR IGNORE INTO sb_sync_meta (bot_id, table_name, last_synced_at, row_count)
     SELECT 'bot_utama', table_name, COALESCE(last_synced_at, ''), COALESCE(row_count, 0) FROM __LEGACY__;`
  );

  migrateLegacyMirrorTable(
    'sb_products',
    `CREATE TABLE sb_products (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      nama TEXT NOT NULL DEFAULT '',
      harga REAL NOT NULL DEFAULT 0,
      is_promo INTEGER NOT NULL DEFAULT 0,
      harga_promo REAL DEFAULT 0,
      deskripsi TEXT DEFAULT '',
      image TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      kategori TEXT DEFAULT '',
      snk_promo TEXT DEFAULT '',
      min_pemesanan_promo INTEGER NOT NULL DEFAULT 1,
      max_pemesanan_promo INTEGER DEFAULT NULL,
      PRIMARY KEY (bot_id, id)
    );`,
    `INSERT OR IGNORE INTO sb_products (
       bot_id, id, nama, harga, is_promo, harga_promo, deskripsi, image, created_at,
       kategori, snk_promo, min_pemesanan_promo, max_pemesanan_promo
     )
     SELECT 'bot_utama', id, nama, harga, is_promo, COALESCE(harga_promo, 0),
            COALESCE(deskripsi, ''), COALESCE(image, ''), '',
            COALESCE(kategori, ''), COALESCE(snk_promo, ''),
            COALESCE(min_pemesanan_promo, 1), max_pemesanan_promo
     FROM __LEGACY__;`
  );

  migrateLegacyMirrorTable(
    'sb_stok',
    `CREATE TABLE sb_stok (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      nama_barang TEXT NOT NULL DEFAULT '',
      masuk REAL NOT NULL DEFAULT 0,
      keluar REAL NOT NULL DEFAULT 0,
      sisa_stok REAL NOT NULL DEFAULT 0,
      harga_beli_terbaru REAL NOT NULL DEFAULT 0,
      kategori TEXT DEFAULT '',
      harga_jual_umum REAL NOT NULL DEFAULT 0,
      harga_jual_reseller REAL NOT NULL DEFAULT 0,
      last_updated TEXT DEFAULT '',
      harga_toko TEXT DEFAULT '{}',
      PRIMARY KEY (bot_id, id)
    );`,
    `INSERT OR IGNORE INTO sb_stok (
       bot_id, id, nama_barang, masuk, keluar, sisa_stok, harga_beli_terbaru,
       kategori, harga_jual_umum, harga_jual_reseller, last_updated, harga_toko
     )
     SELECT 'bot_utama', id, nama_barang, masuk, keluar, sisa_stok, harga_beli_terbaru,
            kategori, harga_jual_umum, harga_jual_reseller,
            last_updated, COALESCE(CAST(harga_toko AS TEXT), '{}')
     FROM __LEGACY__;`
  );

  migrateLegacyMirrorTable(
    'sb_transaksi',
    `CREATE TABLE sb_transaksi (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      tipe TEXT DEFAULT '',
      kategori TEXT DEFAULT '',
      metode TEXT DEFAULT '',
      keterangan TEXT DEFAULT '',
      masuk REAL NOT NULL DEFAULT 0,
      keluar REAL NOT NULL DEFAULT 0,
      subjek TEXT DEFAULT '',
      diskon REAL NOT NULL DEFAULT 0,
      detail_json TEXT DEFAULT '{}',
      catatan_revisi TEXT DEFAULT '',
      keterangan_selesai TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id)
    );`,
    `INSERT OR IGNORE INTO sb_transaksi
     SELECT 'bot_utama', id, waktu, tipe, kategori, metode, keterangan, masuk, keluar,
            subjek, diskon, COALESCE(detail_json, '{}'), catatan_revisi, keterangan_selesai FROM __LEGACY__;`
  );

  migrateLegacyMirrorTable(
    'sb_piutang',
    `CREATE TABLE sb_piutang (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id_penjualan TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      nama_pelanggan TEXT DEFAULT '',
      total_tagihan REAL NOT NULL DEFAULT 0,
      dp REAL NOT NULL DEFAULT 0,
      sisa_piutang REAL NOT NULL DEFAULT 0,
      status TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id_penjualan)
    );`,
    `INSERT OR IGNORE INTO sb_piutang
     SELECT 'bot_utama', id_penjualan, waktu, nama_pelanggan, total_tagihan, dp, sisa_piutang, status FROM __LEGACY__;`
  );

  migrateLegacyMirrorTable(
    'sb_utang',
    `CREATE TABLE sb_utang (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id_pembelian TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      supplier TEXT DEFAULT '',
      total_tagihan REAL NOT NULL DEFAULT 0,
      dp REAL NOT NULL DEFAULT 0,
      sisa_utang REAL NOT NULL DEFAULT 0,
      status TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id_pembelian)
    );`,
    `INSERT OR IGNORE INTO sb_utang
     SELECT 'bot_utama', id_pembelian, waktu, supplier, total_tagihan, dp, sisa_utang, status FROM __LEGACY__;`
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS sb_sync_meta (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      table_name TEXT NOT NULL,
      last_synced_at TEXT DEFAULT '',
      row_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (bot_id, table_name)
    );

    CREATE TABLE IF NOT EXISTS sb_products (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      nama TEXT NOT NULL DEFAULT '',
      harga REAL NOT NULL DEFAULT 0,
      is_promo INTEGER NOT NULL DEFAULT 0,
      harga_promo REAL DEFAULT 0,
      deskripsi TEXT DEFAULT '',
      image TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      kategori TEXT DEFAULT '',
      snk_promo TEXT DEFAULT '',
      min_pemesanan_promo INTEGER NOT NULL DEFAULT 1,
      max_pemesanan_promo INTEGER DEFAULT NULL,
      PRIMARY KEY (bot_id, id)
    );

    CREATE TABLE IF NOT EXISTS sb_stok (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      nama_barang TEXT NOT NULL DEFAULT '',
      masuk REAL NOT NULL DEFAULT 0,
      keluar REAL NOT NULL DEFAULT 0,
      sisa_stok REAL NOT NULL DEFAULT 0,
      harga_beli_terbaru REAL NOT NULL DEFAULT 0,
      kategori TEXT DEFAULT '',
      harga_jual_umum REAL NOT NULL DEFAULT 0,
      harga_jual_reseller REAL NOT NULL DEFAULT 0,
      last_updated TEXT DEFAULT '',
      harga_toko TEXT DEFAULT '{}',
      PRIMARY KEY (bot_id, id)
    );

    CREATE TABLE IF NOT EXISTS sb_transaksi (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      tipe TEXT DEFAULT '',
      kategori TEXT DEFAULT '',
      metode TEXT DEFAULT '',
      keterangan TEXT DEFAULT '',
      masuk REAL NOT NULL DEFAULT 0,
      keluar REAL NOT NULL DEFAULT 0,
      subjek TEXT DEFAULT '',
      diskon REAL NOT NULL DEFAULT 0,
      detail_json TEXT DEFAULT '{}',
      catatan_revisi TEXT DEFAULT '',
      keterangan_selesai TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id)
    );

    CREATE TABLE IF NOT EXISTS sb_piutang (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id_penjualan TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      nama_pelanggan TEXT DEFAULT '',
      total_tagihan REAL NOT NULL DEFAULT 0,
      dp REAL NOT NULL DEFAULT 0,
      sisa_piutang REAL NOT NULL DEFAULT 0,
      status TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id_penjualan)
    );

    CREATE TABLE IF NOT EXISTS sb_utang (
      bot_id TEXT NOT NULL DEFAULT 'bot_utama',
      id_pembelian TEXT NOT NULL,
      waktu TEXT DEFAULT '',
      supplier TEXT DEFAULT '',
      total_tagihan REAL NOT NULL DEFAULT 0,
      dp REAL NOT NULL DEFAULT 0,
      sisa_utang REAL NOT NULL DEFAULT 0,
      status TEXT DEFAULT '',
      PRIMARY KEY (bot_id, id_pembelian)
    );
  `);

  ensureColumns('sb_products', {
    deskripsi: "TEXT DEFAULT ''",
    image: "TEXT DEFAULT ''",
    local_image_paths: "TEXT DEFAULT '[]'",
    created_at: "TEXT DEFAULT ''",
    kategori: "TEXT DEFAULT ''",
    snk_promo: "TEXT DEFAULT ''",
    min_pemesanan_promo: 'INTEGER NOT NULL DEFAULT 1',
    max_pemesanan_promo: 'INTEGER DEFAULT NULL'
  });

  ensureColumns('sb_stok', {
    kategori: "TEXT DEFAULT ''",
    harga_beli_terbaru: 'REAL NOT NULL DEFAULT 0',
    harga_jual_umum: 'REAL NOT NULL DEFAULT 0',
    harga_jual_reseller: 'REAL NOT NULL DEFAULT 0',
    last_updated: "TEXT DEFAULT ''",
    harga_toko: "TEXT DEFAULT '{}'"
  });

  ensureColumns('sb_transaksi', {
    diskon: 'REAL NOT NULL DEFAULT 0',
    detail_json: "TEXT DEFAULT '{}'",
    catatan_revisi: "TEXT DEFAULT ''",
    keterangan_selesai: "TEXT DEFAULT ''"
  });

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sb_products_bot_nama ON sb_products(bot_id, LOWER(nama));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sb_stok_bot_nama ON sb_stok(bot_id, nama_barang);
    CREATE INDEX IF NOT EXISTS idx_sb_transaksi_bot_waktu ON sb_transaksi(bot_id, waktu DESC);
    CREATE INDEX IF NOT EXISTS idx_sb_transaksi_bot_masuk ON sb_transaksi(bot_id, masuk, waktu DESC);
    CREATE INDEX IF NOT EXISTS idx_sb_piutang_bot_status ON sb_piutang(bot_id, status, sisa_piutang);
    CREATE INDEX IF NOT EXISTS idx_sb_utang_bot_status ON sb_utang(bot_id, status, sisa_utang);
  `);
}

function ensureContactsTableSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id TEXT NOT NULL,
      jid TEXT DEFAULT '',
      phone TEXT NOT NULL,
      name TEXT DEFAULT '',
      push_name TEXT DEFAULT '',
      source TEXT DEFAULT 'device_contact',
      last_broadcast_at TEXT DEFAULT NULL,
      updated_at TEXT DEFAULT '',
      UNIQUE(bot_id, phone)
    )
  `);

  const cols = db.prepare(`PRAGMA table_info(wa_contacts)`).all().map((c) => c.name);
  if (!cols.includes('jid')) db.exec(`ALTER TABLE wa_contacts ADD COLUMN jid TEXT DEFAULT ''`);
  if (!cols.includes('push_name')) db.exec(`ALTER TABLE wa_contacts ADD COLUMN push_name TEXT DEFAULT ''`);
  if (!cols.includes('source')) db.exec(`ALTER TABLE wa_contacts ADD COLUMN source TEXT DEFAULT 'device_contact'`);
  if (!cols.includes('updated_at')) db.exec(`ALTER TABLE wa_contacts ADD COLUMN updated_at TEXT DEFAULT ''`);
}

function ensurePollOptionsSchema() {
  const cols = db.prepare(`PRAGMA table_info(wa_bot_config)`).all().map((c) => c.name);
  if (!cols.includes('poll_options_enabled')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_enabled INTEGER DEFAULT 0`);
  }
  if (!cols.includes('poll_options_title')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_title TEXT DEFAULT 'Silakan pilih opsi berikut:'`);
  }
  if (!cols.includes('poll_options_target')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_target TEXT DEFAULT 'customers_and_admin'`);
  }
  if (!cols.includes('poll_options_trigger')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_trigger TEXT DEFAULT 'keyword_or_first'`);
  }
  if (!cols.includes('poll_options_keywords')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_keywords TEXT DEFAULT 'menu, opsi, bantuan, pilihan'`);
  }
  if (!cols.includes('poll_options_items')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_items TEXT DEFAULT '[]'`);
  }
  if (!cols.includes('poll_options_style')) {
    db.exec(`ALTER TABLE wa_bot_config ADD COLUMN poll_options_style TEXT DEFAULT 'text_numbered'`);
  }
}

function initScheduledMessagesSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wa_scheduled_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL DEFAULT 'bot_utama',
      target_jid TEXT NOT NULL,
      target_name TEXT DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      media_url TEXT DEFAULT '',
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_msg TEXT DEFAULT '',
      sent_at TEXT DEFAULT '',
      created_at TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_wa_sched_status_time ON wa_scheduled_messages(status, scheduled_at);
  `);
}

initSchema();
initSupabaseMirrorSchema();
initScheduledMessagesSchema();

module.exports = {
  initSchema,
  ensureDefaultAccount,
  migrateLegacyMirrorTable,
  initSupabaseMirrorSchema,
  ensureContactsTableSchema,
  ensurePollOptionsSchema,
  initScheduledMessagesSchema
};