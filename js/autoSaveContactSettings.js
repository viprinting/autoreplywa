(function () {
  function getActiveBotIdSafe() {
    if (window.AppState && window.AppState.ACTIVE_BOT_ID) return window.AppState.ACTIVE_BOT_ID;
    if (typeof currentAccountId !== 'undefined' && currentAccountId) return currentAccountId;
    const sel = document.getElementById('accountSelect');
    if (sel && sel.value) return sel.value;
    return 'bot_utama';
  }

  function getResolvedSecretSafe(botId) {
    try {
      if (typeof window.getAccountServerSecret === 'function') {
        const s = window.getAccountServerSecret(botId);
        if (s) return s;
      }
      if (window.AppState && window.AppState.SERVER_SECRET) {
        return String(window.AppState.SERVER_SECRET).trim();
      }
      const keyName = window.STORAGE_SECRET_KEY || 'wa_bot_api_secret';
      return (
        sessionStorage.getItem(`${keyName}_${botId}`) ||
        localStorage.getItem(`${keyName}_${botId}`) ||
        sessionStorage.getItem(keyName) ||
        localStorage.getItem(keyName) ||
        localStorage.getItem('wa_server_api_secret') ||
        localStorage.getItem('api_secret') ||
        ''
      ).trim();
    } catch (_) {
      return '';
    }
  }

  async function ensureAutoSaveAuthReady() {
    const botId = getActiveBotIdSafe();
    if (!getApiBaseSafe() && typeof window.syncServerUrlFromSupabase === 'function') {
      try {
        await window.syncServerUrlFromSupabase();
      } catch (_) {}
    }
    if (!getResolvedSecretSafe(botId) && typeof window.autoFetchServerSecret === 'function') {
      try {
        await window.autoFetchServerSecret();
      } catch (_) {}
    }
  }

  function getApiHeadersSafe() {
    const botId = getActiveBotIdSafe();
    const headers = { 'Content-Type': 'application/json' };
    const secret = getResolvedSecretSafe(botId);
    if (secret) {
      headers['x-api-secret'] = secret;
      headers['x-api-key'] = secret;
      headers['Authorization'] = `Bearer ${secret}`;
    }
    return headers;
  }

  function getApiBaseSafe() {
    const botId = getActiveBotIdSafe();
    if (window.AppState && window.AppState.SERVER_URL) {
      return String(window.AppState.SERVER_URL).replace(/\/+$/, '');
    }
    if (typeof window.getAccountServerUrl === 'function') {
      const u = window.getAccountServerUrl(botId);
      if (u) return String(u).replace(/\/+$/, '');
    }
    if (typeof serverBaseUrl !== 'undefined' && serverBaseUrl) {
      return String(serverBaseUrl).replace(/\/+$/, '');
    }
    return '';
  }

  function updateGoogleStatusBadges(data) {
    const connected = Boolean(
      data && (data.google_email || data.google_webhook_url || data.google_refresh_token)
    );
    const label = connected
      ? `Terhubung: ${data.google_email || 'Akun Google'}`
      : 'Belum Terhubung';

    const b1 = document.getElementById('autoSaveGoogleBadge');
    const b2 = document.getElementById('googleAccountStatusBadge');
    [b1, b2].forEach((el) => {
      if (!el) return;
      el.textContent = el === b1 ? `Akun Google: ${connected ? (data.google_email || 'Aktif') : 'Belum Terhubung'}` : label;
      el.classList.remove('ok', 'danger');
      el.classList.add(connected ? 'ok' : 'danger');
    });
  }

  window.toggleGoogleSyncMethodFields = function () {
    const method = document.getElementById('googleSyncMethodSelect')?.value || 'apps_script';
    const appBox = document.getElementById('googleAppsScriptFieldsBox');
    const oauthBox = document.getElementById('googleOAuthFieldsBox');
    if (appBox) appBox.classList.toggle('hidden', method !== 'apps_script');
    if (oauthBox) oauthBox.classList.toggle('hidden', method !== 'oauth_people_api');
  };

  window.toggleAutoSaveContactState = function (enabled) {
    const el = document.getElementById('autoSaveContactEnabledCheckbox');
    if (el) el.checked = Boolean(enabled);
  };

  window.openGoogleAccountSettingsSection = function () {
    if (typeof switchTab === 'function') {
      switchTab('tab-profile');
    }
    setTimeout(() => {
      document.querySelectorAll('#tab-profile .card').forEach((c) => c.classList.add('hidden'));
      const card = document.getElementById('googleAccountCard');
      if (card) {
        card.classList.remove('hidden');
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      const list = document.getElementById('featureSidebarList');
      if (list) {
        list.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
        list.querySelector('[data-target="googleAccountCard"]')?.classList.add('active');
      }
      loadAutoSaveContactSettings();
    }, 80);
  };

  window.copyGoogleAppsScriptTemplate = async function () {
    const code = [
      'function doPost(e) {',
      '  try {',
      '    var data = JSON.parse(e.postData.contents || "{}");',
      '    var name = String(data.name || "Pelanggan WA").trim();',
      '    var phone = String(data.phone || "").trim();',
      '    if (!phone) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Nomor kosong" })).setMimeType(ContentService.MimeType.JSON);',
      '    if (phone.indexOf("+") !== 0) phone = "+" + phone;',
      '    var existing = ContactsApp.getContactsByPhone(phone);',
      '    if (existing && existing.length > 0) {',
      '      return ContentService.createTextOutput(JSON.stringify({ ok: true, status: "already_exists" })).setMimeType(ContentService.MimeType.JSON);',
      '    }',
      '    var c = ContactsApp.createContact(name, "", "");',
      '    c.addPhone(ContactsApp.Field.MOBILE_PHONE, phone);',
      '    if (data.note) c.setNotes(String(data.note));',
      '    return ContentService.createTextOutput(JSON.stringify({ ok: true, status: "created" })).setMimeType(ContentService.MimeType.JSON);',
      '  } catch (err) {',
      '    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(ContentService.MimeType.JSON);',
      '  }',
      '}'
    ].join('\n');

    try {
      await navigator.clipboard.writeText(code);
      alert('✅ Kode Google Apps Script berhasil disalin!\n\nLangkah cepat:\n1. Buka script.google.com dengan Akun Google tujuan\n2. Buat Project Baru & tempel kode ini\n3. Klik Deploy > New deployment > Web app (Who has access: Anyone)\n4. Salin Web App URL dan tempel ke kolom di dashboard ini.');
    } catch (_) {
      prompt('Salin manual kode Google Apps Script di bawah ini:', code);
    }
  };

  window.loadAutoSaveContactSettings = async function () {
    const botId = getActiveBotIdSafe();
    try {
      await ensureAutoSaveAuthReady();
      const res = await fetch(`${getApiBaseSafe()}/api/bots/${encodeURIComponent(botId)}/auto-save-contact`, {
        headers: getApiHeadersSafe()
      });
      if (!res.ok) return;
      const json = await res.json();
      const d = json.data || json || {};

      const enabledEl = document.getElementById('autoSaveContactEnabledCheckbox');
      const targetEl = document.getElementById('autoSaveContactTargetSelect');
      const prefixEl = document.getElementById('autoSaveContactPrefixInput');
      const skipGrpEl = document.getElementById('autoSaveSkipGroupsCheckbox');
      const emailEl = document.getElementById('googleAccountEmailInput');
      const methodEl = document.getElementById('googleSyncMethodSelect');
      const urlEl = document.getElementById('googleContactsWebhookUrlInput');
      const cidEl = document.getElementById('googleOAuthClientIdInput');
      const csecEl = document.getElementById('googleOAuthClientSecretInput');
      const rtokEl = document.getElementById('googleOAuthRefreshTokenInput');

      if (enabledEl) enabledEl.checked = Boolean(d.enabled);
      if (targetEl) targetEl.value = d.save_target || 'both';
      if (prefixEl) prefixEl.value = d.name_prefix ?? 'Pelanggan - ';
      if (skipGrpEl) skipGrpEl.checked = d.skip_groups !== undefined ? Boolean(d.skip_groups) : true;
      if (emailEl) emailEl.value = d.google_email || '';
      if (methodEl) methodEl.value = d.sync_method || 'apps_script';
      if (urlEl) urlEl.value = d.google_webhook_url || '';
      if (cidEl) cidEl.value = d.google_client_id || '';
      if (csecEl) csecEl.value = d.google_client_secret || '';
      if (rtokEl) rtokEl.value = d.google_refresh_token || '';

      toggleGoogleSyncMethodFields();
      updateGoogleStatusBadges(d);
    } catch (err) {
      console.warn('[AUTO_SAVE_CONTACT] Gagal memuat pengaturan:', err.message);
    }
  };

  window.saveAutoSaveContactSettings = async function () {
    const botId = getActiveBotIdSafe();
    const payload = {
      enabled: Boolean(document.getElementById('autoSaveContactEnabledCheckbox')?.checked),
      save_target: document.getElementById('autoSaveContactTargetSelect')?.value || 'both',
      name_prefix: document.getElementById('autoSaveContactPrefixInput')?.value ?? 'Pelanggan - ',
      skip_groups: Boolean(document.getElementById('autoSaveSkipGroupsCheckbox')?.checked),
      google_email: (document.getElementById('googleAccountEmailInput')?.value || '').trim(),
      sync_method: document.getElementById('googleSyncMethodSelect')?.value || 'apps_script',
      google_webhook_url: (document.getElementById('googleContactsWebhookUrlInput')?.value || '').trim(),
      google_client_id: (document.getElementById('googleOAuthClientIdInput')?.value || '').trim(),
      google_client_secret: (document.getElementById('googleOAuthClientSecretInput')?.value || '').trim(),
      google_refresh_token: (document.getElementById('googleOAuthRefreshTokenInput')?.value || '').trim()
    };

    try {
      await ensureAutoSaveAuthReady();
      const res = await fetch(`${getApiBaseSafe()}/api/bots/${encodeURIComponent(botId)}/auto-save-contact`, {
        method: 'POST',
        headers: getApiHeadersSafe(),
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Gagal menyimpan pengaturan');
      }
      updateGoogleStatusBadges(payload);
      alert('✅ Pengaturan Simpan Nomor Otomatis & Akun Google berhasil disimpan!');
    } catch (err) {
      alert('❌ Gagal menyimpan: ' + err.message);
    }
  };

  window.disconnectGoogleAccount = async function () {
    if (!confirm('Putuskan tautan Akun Google untuk akun WhatsApp ini?')) return;
    ['googleAccountEmailInput', 'googleContactsWebhookUrlInput', 'googleOAuthClientIdInput', 'googleOAuthClientSecretInput', 'googleOAuthRefreshTokenInput'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    await saveAutoSaveContactSettings();
  };

  window.testGoogleContactSync = async function () {
    const botId = getActiveBotIdSafe();
    await saveAutoSaveContactSettings();
    try {
      await ensureAutoSaveAuthReady();
      const res = await fetch(`${getApiBaseSafe()}/api/bots/${encodeURIComponent(botId)}/auto-save-contact/test`, {
        method: 'POST',
        headers: getApiHeadersSafe(),
        body: JSON.stringify({
          name: 'Tes Kontak Bot WA',
          phone: '6281200000001'
        })
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Koneksi ke Akun Google gagal');
      }
      alert('✅ Berhasil! Kontak uji coba berhasil dikirim ke Akun Google.');
    } catch (err) {
      alert('❌ Tes Akun Google gagal: ' + err.message);
    }
  };

  let _injectingSidebar = false;
  function injectSidebarItemsIfNeeded() {
    if (_injectingSidebar) return;
    const list = document.getElementById('featureSidebarList');
    if (!list) return;
    _injectingSidebar = true;
    try {
      const sampleBtn = list.querySelector('button');
      const btnClass = sampleBtn ? sampleBtn.className.replace(/\bactive\b/g, '').trim() : 'feature-nav-item';

      const storeTabActive = !document.getElementById('tab-store')?.classList.contains('hidden');
      if (storeTabActive && !list.querySelector('[data-target="autoSaveContactCard"]')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = btnClass;
        btn.dataset.target = 'autoSaveContactCard';
        btn.textContent = '📇 Simpan Nomor Otomatis';
        btn.onclick = () => {
          document.querySelectorAll('#tab-store .card').forEach((c) => c.classList.add('hidden'));
          document.getElementById('autoSaveContactCard')?.classList.remove('hidden');
          list.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          loadAutoSaveContactSettings();
        };
        list.appendChild(btn);
      }

      const profileTabActive = !document.getElementById('tab-profile')?.classList.contains('hidden');
      if (profileTabActive && !list.querySelector('[data-target="googleAccountCard"]')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = btnClass;
        btn.dataset.target = 'googleAccountCard';
        btn.textContent = '🔗 Pengaturan Akun Google';
        btn.onclick = () => {
          document.querySelectorAll('#tab-profile .card').forEach((c) => c.classList.add('hidden'));
          document.getElementById('googleAccountCard')?.classList.remove('hidden');
          list.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          loadAutoSaveContactSettings();
        };
        list.appendChild(btn);
      }
    } finally {
      _injectingSidebar = false;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const list = document.getElementById('featureSidebarList');
    if (list && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => injectSidebarItemsIfNeeded()).observe(list, { childList: true });
    }
    setTimeout(() => {
      injectSidebarItemsIfNeeded();
      loadAutoSaveContactSettings();
    }, 350);
  });

  document.addEventListener('click', (e) => {
    const sideBtn = e.target && e.target.closest('#featureSidebarList button');
    if (sideBtn) {
      if (sideBtn.dataset.target !== 'autoSaveContactCard') {
        document.getElementById('autoSaveContactCard')?.classList.add('hidden');
      }
      if (sideBtn.dataset.target !== 'googleAccountCard') {
        document.getElementById('googleAccountCard')?.classList.add('hidden');
      }
    }
    if (e.target && (e.target.closest('.tab-btn') || e.target.closest('#accountSelect') || e.target.closest('#accountQuickList'))) {
      setTimeout(() => {
        injectSidebarItemsIfNeeded();
        loadAutoSaveContactSettings();
      }, 120);
    }
  });
})();