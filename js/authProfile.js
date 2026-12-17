window.__isWaBotConnected = window.__isWaBotConnected || function (botId) {
  var id = String(botId || '').trim();
  if (!id) return false;
  var list = Array.isArray(window.AppState && window.AppState.accountsCache)
    ? window.AppState.accountsCache
    : [];
  var acc = list.find(function (a) {
    return String((a && (a.id || a.bot_id)) || '').trim() === id;
  });
  var st = String((acc && acc.status) || '').toLowerCase().trim();
  return st === 'connected' || st === 'open' || st === 'ready';
};
// ============================================================================
// HOSTED AUTH (SIGN UP / LOGIN), CTRL+F MASTER VIEW & BOT UTAMA PER TOKO
// ============================================================================
(function () {
  const AUTH_SESSION_KEY = 'wa_hosted_auth_session_v1';
  const MASTER_VIEW_KEY = 'wa_hosted_master_all_accounts_v1';
  const RESERVED_SLUGS = new Set([
    'css', 'js', 'api', 'uploads', 'chat-media', 'index.html', 'dashboard-config.js', 'favicon.ico'
  ]);

  const _esc = typeof window.escapeHtml === 'function'
    ? window.escapeHtml
    : function (s) {
        return String(s ?? '').replace(/[&<>"']/g, function (c) {
          return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
      };

  const _cfg = window.DASHBOARD_CONFIG || {};
  const MAIN_SB_URL = String(
    _cfg.supabaseUrl || _cfg.SUPABASE_URL || window.DEFAULT_SUPABASE_URL || window.SUPABASE_URL || ''
  ).trim().replace(/\/+$/, '');
  const MAIN_SB_ANON = String(
    _cfg.supabaseAnonKey || _cfg.SUPABASE_ANON_KEY || window.DEFAULT_SUPABASE_ANON_KEY || window.SUPABASE_ANON_KEY || ''
  ).trim();
  const MAIN_ENDPOINT_ID = String(
    _cfg.endpointId || window.DEFAULT_SUPABASE_ENDPOINT_ID || 'utama'
  ).trim();
  const WWEBJS_ENDPOINT_ID = String(
    _cfg.wwebjsEndpointId || 'wwebjs'
  ).trim();

  let _provisioningPromise = null;
  let _botSbRpcUnavailable = sessionStorage.getItem('wa_bot_sb_rpc_404') === '1';
  let _lastLoadedSbKey = '';

  function isHostedDomain() {
    const host = String(window.location.hostname || '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    if (params.get('force_auth') === '1') return true;
    return host === 'autoreplywa.vercel.app' || host.endsWith('.autoreplywa.vercel.app');
  }

  function isLocalServerOrigin() {
    const host = String(window.location.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
  }

  function isMasterAllAccountsMode() {
    return sessionStorage.getItem(MASTER_VIEW_KEY) === '1';
  }

  function setMasterAllAccountsMode(active) {
    if (active) {
      sessionStorage.setItem(MASTER_VIEW_KEY, '1');
    } else {
      sessionStorage.removeItem(MASTER_VIEW_KEY);
    }
  }

  window.__getMasterMainSupabaseCreds = function () {
    return { url: MAIN_SB_URL, key: MAIN_SB_ANON };
  };

  function scrubMainSupabaseFromUiGlobals() {
    if (!isHostedDomain()) return;
    try {
      if (window.DASHBOARD_CONFIG) {
        delete window.DASHBOARD_CONFIG.supabaseUrl;
        delete window.DASHBOARD_CONFIG.supabaseAnonKey;
        delete window.DASHBOARD_CONFIG.SUPABASE_URL;
        delete window.DASHBOARD_CONFIG.SUPABASE_ANON_KEY;
      }
      if (window.WA_DASHBOARD_CONFIG) {
        delete window.WA_DASHBOARD_CONFIG.supabaseUrl;
        delete window.WA_DASHBOARD_CONFIG.supabaseAnonKey;
      }
      window.SUPABASE_URL = '';
      window.SUPABASE_ANON_KEY = '';
      window.DEFAULT_SUPABASE_URL = '';
      window.DEFAULT_SUPABASE_ANON_KEY = '';
      if (window.AppState) {
        window.AppState.SUPABASE_URL = '';
        window.AppState.SUPABASE_ANON_KEY = '';
      }
      if (MAIN_SB_URL && localStorage.getItem('wa_supabase_url') === MAIN_SB_URL) {
        localStorage.removeItem('wa_supabase_url');
      }
      if (MAIN_SB_ANON && localStorage.getItem('wa_supabase_anon_key') === MAIN_SB_ANON) {
        localStorage.removeItem('wa_supabase_anon_key');
      }
      localStorage.removeItem('wa_hosted_sb_url_v1');
      localStorage.removeItem('wa_hosted_sb_anon_v1');
    } catch (_) {}
  }

  scrubMainSupabaseFromUiGlobals();

  function applySecretToStateAndStorage(secretVal) {
    const cleanSecret = String(secretVal || '').trim();
    if (!cleanSecret) return '';
    const state = (window.AppState = window.AppState || {});
    const secretKey = window.STORAGE_SECRET_KEY || 'wa_server_secret';
    state.SERVER_SECRET = cleanSecret;
    state.secretPromptCancelled = false;
    try {
      sessionStorage.setItem(secretKey, cleanSecret);
      localStorage.setItem(secretKey, cleanSecret);
      localStorage.setItem('API_SECRET', cleanSecret);
      if (state.ACTIVE_BOT_ID && state.ACTIVE_BOT_ID !== '__unassigned__') {
        sessionStorage.setItem(`${secretKey}_${state.ACTIVE_BOT_ID}`, cleanSecret);
        localStorage.setItem(`${secretKey}_${state.ACTIVE_BOT_ID}`, cleanSecret);
      }
      const accounts = Array.isArray(state.accountsCache) ? state.accountsCache : [];
      accounts.forEach((a) => {
        if (a && a.id) {
          sessionStorage.setItem(`${secretKey}_${a.id}`, cleanSecret);
          localStorage.setItem(`${secretKey}_${a.id}`, cleanSecret);
        }
      });
    } catch (_) {}
    return cleanSecret;
  }

  async function fetchPublicSecretFromServer(baseUrl) {
    const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!cleanBase) return '';
    try {
      const pubRes = await fetch(`${cleanBase}/api/public-config`);
      if (!pubRes.ok) return '';
      const pubData = await pubRes.json();
      if (pubData && pubData.apiSecret) {
        return applySecretToStateAndStorage(pubData.apiSecret);
      }
    } catch (_) {}
    return '';
  }

  function sanitizeUsername(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
  }

  function getUsernameFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const qUser = sanitizeUsername(params.get('u') || params.get('user') || params.get('username') || '');
    if (qUser && !RESERVED_SLUGS.has(qUser)) return qUser;

    const cleanPath = String(window.location.pathname || '').replace(/^\/+|\/+$/g, '');
    if (!cleanPath || cleanPath.includes('/')) return '';
    const slug = sanitizeUsername(cleanPath);
    if (!slug || RESERVED_SLUGS.has(slug) || slug.includes('.html')) return '';
    return slug;
  }

  function setUsernameInUrl(username) {
    const clean = sanitizeUsername(username);
    if (!clean) return;
    if (isHostedDomain()) {
      const targetPath = '/' + encodeURIComponent(clean);
      if (window.location.pathname !== targetPath || window.location.search) {
        window.history.replaceState(null, '', targetPath);
      }
    } else {
      const url = new URL(window.location.href);
      url.searchParams.set('u', clean);
      window.history.replaceState(null, '', url.toString());
    }
  }

  function getAuthSession() {
    try {
      const raw = localStorage.getItem(AUTH_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.username) return null;
      parsed.username = sanitizeUsername(parsed.username);
      parsed.bot_ids = Array.isArray(parsed.bot_ids) ? parsed.bot_ids.map(String) : [];
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function getDefaultMainBotIdForUsername(username) {
    const cleanSlug = sanitizeUsername(username).replace(/[^a-z0-9_]/g, '_');
    return `bot_${cleanSlug || 'store'}`;
  }

  function getStoreMainBotId(sess = getAuthSession()) {
    if (!sess || !sess.username) return 'bot_utama';
    const expectedMain = getDefaultMainBotIdForUsername(sess.username);
    const list = Array.isArray(sess.bot_ids) ? sess.bot_ids.filter((b) => b && b !== '__unassigned__') : [];
    if (list.includes(expectedMain)) return expectedMain;
    if (list.length > 0) return list[0];
    return expectedMain;
  }

  function orderStoreBotIds(username, rawBotIds) {
    const expectedMain = getDefaultMainBotIdForUsername(username);
    const cleanList = Array.from(
      new Set((Array.isArray(rawBotIds) ? rawBotIds : []).map((b) => String(b || '').trim()).filter((b) => b && b !== '__unassigned__'))
    );
    if (cleanList.includes(expectedMain)) {
      return [expectedMain, ...cleanList.filter((id) => id !== expectedMain)];
    }
    return cleanList;
  }

  function saveAuthSession(sessionObj) {
    if (!sessionObj) {
      localStorage.removeItem(AUTH_SESSION_KEY);
      return;
    }
    const cleanUser = sanitizeUsername(sessionObj.username);
    const normalized = {
      id: sessionObj.id || '',
      printing_name: String(sessionObj.printing_name || '').trim(),
      username: cleanUser,
      bot_ids: orderStoreBotIds(cleanUser, sessionObj.bot_ids),
      logged_in_at: sessionObj.logged_in_at || new Date().toISOString()
    };
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(normalized));
  }

  function isHostedSessionValid() {
    if (!isHostedDomain()) return true;
    if (isMasterAllAccountsMode()) return true;
    const urlUser = getUsernameFromUrl();
    const sess = getAuthSession();
    if (!urlUser || !sess || !sess.username) return false;
    return sess.username === urlUser;
  }

  async function autoPullServerFromSupabase(force = false) {
    const state = (window.AppState = window.AppState || {});

    if (isLocalServerOrigin()) {
      const localOrigin = window.location.origin.replace(/\/+$/, '');
      state.SERVER_URL = localOrigin;
      try {
        localStorage.setItem('wa_server_url', localOrigin);
        localStorage.setItem('SERVER_URL', localOrigin);
        if (state.ACTIVE_BOT_ID && state.ACTIVE_BOT_ID !== '__unassigned__') {
          localStorage.setItem(`wa_server_url_${state.ACTIVE_BOT_ID}`, localOrigin);
        }
      } catch (_) {}
      await fetchPublicSecretFromServer(localOrigin);
      return localOrigin;
    }

    if (isHostedDomain() && !isHostedSessionValid() && !force) {
      return '';
    }

    if (!MAIN_SB_URL || !MAIN_SB_ANON) return state.SERVER_URL || '';
    if (!force && state._autoPullPromise) {
      return state._autoPullPromise;
    }

    state._autoPullPromise = (async () => {
      try {
        const resp = await fetch(
          `${MAIN_SB_URL}/rest/v1/wa_server_endpoint?select=id,tunnel_url,updated_at&order=updated_at.desc`,
          {
            headers: {
              apikey: MAIN_SB_ANON,
              Authorization: `Bearer ${MAIN_SB_ANON}`
            }
          }
        );
        if (!resp.ok) return state.SERVER_URL || '';
        const rows = await resp.json();
        if (!Array.isArray(rows) || rows.length === 0) return state.SERVER_URL || '';

        const wwebjsRow = rows.find((r) => r.id === WWEBJS_ENDPOINT_ID && r.tunnel_url);
        if (wwebjsRow && wwebjsRow.tunnel_url && typeof window.setWwebjsServerUrl === 'function') {
          window.setWwebjsServerUrl(String(wwebjsRow.tunnel_url).trim());
        }

        const preferred =
          rows.find((r) => r.id === MAIN_ENDPOINT_ID && r.tunnel_url) ||
          rows.find((r) => r.id === 'utama' && r.tunnel_url) ||
          rows.find((r) => r.tunnel_url);

        const tunnelUrl = String(preferred?.tunnel_url || '').trim().replace(/\/+$/, '');
        if (!tunnelUrl) return state.SERVER_URL || '';

        state.SERVER_URL = tunnelUrl;
        try {
          localStorage.setItem('wa_server_url', tunnelUrl);
          localStorage.setItem('SERVER_URL', tunnelUrl);
          if (state.ACTIVE_BOT_ID && state.ACTIVE_BOT_ID !== '__unassigned__') {
            localStorage.setItem(`wa_server_url_${state.ACTIVE_BOT_ID}`, tunnelUrl);
          }
        } catch (_) {}

        await fetchPublicSecretFromServer(tunnelUrl);
        return tunnelUrl;
      } catch (_) {
        return state.SERVER_URL || '';
      } finally {
        state._autoPullPromise = null;
      }
    })();

    return state._autoPullPromise;
  }

  window.syncServerUrlFromSupabase = async function () {
    return autoPullServerFromSupabase(true);
  };

  const origWindowPrompt = window.prompt;
  window.prompt = function (message) {
    const msg = String(message || '');
    if (/URL\s*Server\s*Laptop|Cloudflare\s*Tunnel/i.test(msg)) {
      autoPullServerFromSupabase(true);
      return window.AppState?.SERVER_URL || (isLocalServerOrigin() ? window.location.origin : '');
    }
    if (/API_SECRET|API\s*Secret/i.test(msg)) {
      const targetUrl = window.AppState?.SERVER_URL || (isLocalServerOrigin() ? window.location.origin : '');
      if (targetUrl) fetchPublicSecretFromServer(targetUrl);
      return window.AppState?.SERVER_SECRET || localStorage.getItem('wa_server_secret') || '';
    }
    return origWindowPrompt.apply(this, arguments);
  };

  async function callSupabaseRpc(fnName, paramsObj = {}) {
    if (!MAIN_SB_URL || !MAIN_SB_ANON) {
      throw new Error('Koneksi backend autentikasi belum tersedia.');
    }
    const resp = await fetch(`${MAIN_SB_URL}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: MAIN_SB_ANON,
        Authorization: `Bearer ${MAIN_SB_ANON}`
      },
      body: JSON.stringify(paramsObj)
    });
    const text = await resp.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      throw new Error(`Respon server tidak valid (${resp.status}).`);
    }
    if (!resp.ok) {
      throw new Error(data?.message || data?.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  function switchAuthMode(mode) {
    const isSignup = mode === 'signup';
    const loginForm = document.getElementById('authLoginForm');
    const signupForm = document.getElementById('authSignupForm');
    const tabLogin = document.getElementById('authTabLoginBtn');
    const tabSignup = document.getElementById('authTabSignupBtn');
    const errBox = document.getElementById('hostedAuthAlert');
    if (errBox) errBox.classList.add('hidden');
    if (loginForm) loginForm.classList.toggle('hidden', isSignup);
    if (signupForm) signupForm.classList.toggle('hidden', !isSignup);
    if (tabLogin) tabLogin.classList.toggle('active', !isSignup);
    if (tabSignup) tabSignup.classList.toggle('active', isSignup);
  }

  function showAuthAlert(msg, isError = true) {
    const box = document.getElementById('hostedAuthAlert');
    if (!box) return;
    box.textContent = msg;
    box.classList.remove('hidden');
    box.style.background = isError ? '#fef2f2' : '#f0fdf4';
    box.style.borderColor = isError ? '#fecaca' : '#bbf7d0';
    box.style.color = isError ? '#b91c1c' : '#166534';
  }

  function enforceActiveBotScope() {
    if (!isHostedDomain() || !isHostedSessionValid()) return;
    if (isMasterAllAccountsMode()) {
      const state = window.AppState;
      if (state && (!state.ACTIVE_BOT_ID || state.ACTIVE_BOT_ID === '__unassigned__')) {
        state.ACTIVE_BOT_ID = 'bot_utama';
      }
      return;
    }
    const sess = getAuthSession();
    const state = window.AppState;
    if (!sess || !state) return;
    const allowed = orderStoreBotIds(sess.username, sess.bot_ids);
    const mainBotId = getStoreMainBotId(sess);
    if (allowed.length === 0) {
      state.ACTIVE_BOT_ID = mainBotId;
    } else if (!allowed.includes(state.ACTIVE_BOT_ID)) {
      state.ACTIVE_BOT_ID = mainBotId;
      try {
        localStorage.setItem(window.ACTIVE_BOT_KEY, state.ACTIVE_BOT_ID);
      } catch (_) {}
    }
  }

  const origApiFetch = window.apiFetch;

  async function triggerAccountStartEndpoint(botId) {
    if (typeof origApiFetch !== 'function' || !botId) return;
    const engine = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(botId) : 'wwebjs';
    try {
      await origApiFetch(`/api/accounts/${encodeURIComponent(botId)}/connect`, {
        method: 'POST',
        waEngine: engine,
        botId,
        body: JSON.stringify({ bot_id: botId, engine, forceRestart: true })
      });
    } catch (_) {
      await origApiFetch(`/api/accounts/${encodeURIComponent(botId)}/restart`, {
        method: 'POST',
        waEngine: engine,
        botId
      }).catch(() => {});
    }
  }

  async function ensureUserHasDefaultBotAccount(triggerRestart = false) {
    if (!isHostedDomain() || !isHostedSessionValid() || isMasterAllAccountsMode()) return '';
    const sess = getAuthSession();
    if (!sess || !sess.username) return '';

    const mainBotId = getDefaultMainBotIdForUsername(sess.username);
    const allowed = orderStoreBotIds(sess.username, sess.bot_ids);
    const hasMainBot = allowed.includes(mainBotId);

    if (hasMainBot) {
      if (window.AppState && (!window.AppState.ACTIVE_BOT_ID || window.AppState.ACTIVE_BOT_ID === '__unassigned__')) {
        window.AppState.ACTIVE_BOT_ID = mainBotId;
      }
      if (triggerRestart) {
        await triggerAccountStartEndpoint(mainBotId);
      }
      return mainBotId;
    }

    if (_provisioningPromise) return _provisioningPromise;

    _provisioningPromise = (async () => {
      try {
        await autoPullServerFromSupabase(true);
        const displayName = `${sess.printing_name || sess.username} (Bot Utama)`;
        const engine = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(mainBotId) : 'wwebjs';

        if (typeof origApiFetch === 'function') {
          await origApiFetch('/api/accounts', {
            method: 'POST',
            waEngine: engine,
            botId: mainBotId,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: mainBotId,
              bot_id: mainBotId,
              name: displayName,
              account_name: displayName,
              store_name: sess.printing_name || sess.username,
              engine,
              auto_start: true
            })
          }).catch(() => {});
        }

        await registerBotIdForCurrentUser(mainBotId, displayName);

        const updatedSess = getAuthSession() || sess;
        const orderedIds = orderStoreBotIds(updatedSess.username, [mainBotId, ...(updatedSess.bot_ids || [])]);
        saveAuthSession({ ...updatedSess, bot_ids: orderedIds });

        if (window.AppState) {
          window.AppState.ACTIVE_BOT_ID = mainBotId;
          try {
            localStorage.setItem(window.ACTIVE_BOT_KEY, mainBotId);
            if (window.AppState.SERVER_URL) {
              localStorage.setItem(`wa_server_url_${mainBotId}`, window.AppState.SERVER_URL);
            }
            if (window.AppState.SERVER_SECRET) {
              localStorage.setItem(`wa_server_secret_${mainBotId}`, window.AppState.SERVER_SECRET);
            }
          } catch (_) {}
        }

        if (triggerRestart) {
          await triggerAccountStartEndpoint(mainBotId);
        }

        populateUserProfileTab();
        return mainBotId;
      } finally {
        _provisioningPromise = null;
      }
    })();

    return _provisioningPromise;
  }

  function renderSupabaseInheritanceNotice(botId, mainBotId, isInherited, hasOwnConfig) {
    const urlInp = document.getElementById('botSpecificSbUrlInput');
    const cardBody = urlInp?.closest('.card') || urlInp?.parentElement?.parentElement;
    if (!cardBody) return;

    let noteEl = document.getElementById('botSpecificSbInheritanceNote');
    if (!noteEl) {
      noteEl = document.createElement('div');
      noteEl.id = 'botSpecificSbInheritanceNote';
      noteEl.style.cssText =
        'margin: 8px 0 12px 0; padding: 10px 12px; border-radius: 8px; font-size: 0.83rem; line-height: 1.45; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155;';
      const targetAnchor = urlInp?.closest('.form-grid') || urlInp?.parentElement;
      if (targetAnchor && targetAnchor.parentNode) {
        targetAnchor.parentNode.insertBefore(noteEl, targetAnchor);
      }
    }

    if (botId === mainBotId) {
      noteEl.style.background = '#eff6ff';
      noteEl.style.borderColor = '#bfdbfe';
      noteEl.style.color = '#1e3a8a';
      noteEl.innerHTML = `⭐ <strong>Bot Utama Toko (${_esc(botId)})</strong>: Konfigurasi Supabase yang disimpan di sini otomatis dipakai oleh akun WA lainnya di toko ini jika belum diatur secara terpisah.`;
    } else if (isInherited) {
      noteEl.style.background = '#f0fdf4';
      noteEl.style.borderColor = '#bbf7d0';
      noteEl.style.color = '#166534';
      noteEl.innerHTML = `🔄 <strong>Menggunakan Konfigurasi Bot Utama (${_esc(mainBotId)})</strong>: Akun WA ini belum memiliki database Supabase sendiri, sehingga otomatis memakai Supabase milik Bot Utama toko. Isi & simpan form di bawah jika ingin memakai Supabase berbeda.`;
    } else if (hasOwnConfig) {
      noteEl.style.background = '#fefce8';
      noteEl.style.borderColor = '#fde047';
      noteEl.style.color = '#854d0e';
      noteEl.innerHTML = `✅ <strong>Konfigurasi Supabase Khusus (${_esc(botId)})</strong>: Akun WA ini memakai database Supabase sendiri. Kosongkan URL lalu klik Simpan untuk kembali memakai Supabase Bot Utama (${_esc(mainBotId)}).`;
    } else {
      noteEl.style.background = '#f8fafc';
      noteEl.style.borderColor = '#cbd5e1';
      noteEl.style.color = '#334155';
      noteEl.innerHTML = `ℹ️ Bot Utama toko ini adalah <strong>${_esc(mainBotId)}</strong>. Atur Supabase di Bot Utama agar otomatis berlaku untuk semua akun WA di toko ini.`;
    }
  }

  async function loadBotSpecificSupabaseConfig(forceReload = false) {
    if (!isHostedDomain() || !isHostedSessionValid() || isMasterAllAccountsMode()) return;
    scrubMainSupabaseFromUiGlobals();

    const sess = getAuthSession();
    const mainBotId = getStoreMainBotId(sess);
    const botId = window.AppState?.ACTIVE_BOT_ID || mainBotId;
    const isMainBot = botId === mainBotId;

    const badge = document.getElementById('profileActiveBotSbBadge');
    if (badge) {
      badge.textContent = isMainBot ? `⭐ ${botId} (Bot Utama)` : `${botId} (Cabang)`;
    }

    const urlInp = document.getElementById('botSpecificSbUrlInput');
    const anonInp = document.getElementById('botSpecificSbAnonInput');
    const svcInp = document.getElementById('botSpecificSbServiceInput');

    if (!sess || !botId || botId === '__unassigned__') {
      if (urlInp) urlInp.value = '';
      if (anonInp) anonInp.value = '';
      if (svcInp) svcInp.value = '';
      return;
    }

    const cacheKey = `${sess.username}:${botId}:${mainBotId}`;
    if (!forceReload && _lastLoadedSbKey === cacheKey && urlInp && urlInp.value) {
      return;
    }
    _lastLoadedSbKey = cacheKey;

    let cfg = { supabase_url: '', supabase_anon_key: '', supabase_service_key: '', inherited: false };

    try {
      const localRaw = localStorage.getItem(`wa_bot_sb_${sess.username}_${botId}`);
      if (localRaw) {
        const parsedLocal = JSON.parse(localRaw);
        cfg = { ...cfg, ...parsedLocal };
      }
    } catch (_) {}

    const liveCfg = window.AppState?.latestBotConfig || window.currentBotConfig || {};
    if (liveCfg && (liveCfg.id === botId || liveCfg.bot_id === botId) && liveCfg.supabase_url) {
      cfg.supabase_url = liveCfg.supabase_url;
      cfg.supabase_anon_key = liveCfg.supabase_anon_key || cfg.supabase_anon_key;
      if (liveCfg.supabase_service_role_key || liveCfg.supabase_service_key) {
        cfg.supabase_service_key = liveCfg.supabase_service_role_key || liveCfg.supabase_service_key;
      }
      cfg.inherited = Boolean(liveCfg.supabase_inherited);
    }

    if (typeof origApiFetch === 'function') {
      try {
        const srvRes = await origApiFetch(
          `/api/bot-config?bot_id=${encodeURIComponent(botId)}&main_bot_id=${encodeURIComponent(mainBotId)}`
        );
        if (srvRes && srvRes.ok && srvRes.supabase_url) {
          cfg = {
            supabase_url: srvRes.supabase_url || '',
            supabase_anon_key: srvRes.supabase_anon_key || '',
            supabase_service_key: srvRes.supabase_service_role_key || srvRes.supabase_service_key || '',
            inherited: Boolean(srvRes.inherited)
          };
          if (!cfg.inherited) {
            localStorage.setItem(
              `wa_bot_sb_${sess.username}_${botId}`,
              JSON.stringify({
                supabase_url: cfg.supabase_url,
                supabase_anon_key: cfg.supabase_anon_key,
                supabase_service_key: cfg.supabase_service_key
              })
            );
          }
        }
      } catch (_) {}
    }

    if (!cfg.supabase_url && !isMainBot) {
      try {
        const mainLocalRaw = localStorage.getItem(`wa_bot_sb_${sess.username}_${mainBotId}`);
        if (mainLocalRaw) {
          const parsedMain = JSON.parse(mainLocalRaw);
          if (parsedMain && parsedMain.supabase_url) {
            cfg = {
              supabase_url: parsedMain.supabase_url,
              supabase_anon_key: parsedMain.supabase_anon_key || '',
              supabase_service_key: parsedMain.supabase_service_key || '',
              inherited: true
            };
          }
        }
      } catch (_) {}
    }

    if (!cfg.supabase_url && !_botSbRpcUnavailable) {
      try {
        const res = await callSupabaseRpc('wa_user_get_bot_supabase', {
          p_username: sess.username,
          p_bot_id: botId
        });
        if (res && res.ok && res.supabase_url) {
          cfg = {
            supabase_url: res.supabase_url,
            supabase_anon_key: res.supabase_anon_key || '',
            supabase_service_key: res.supabase_service_key || '',
            inherited: false
          };
        } else if (!isMainBot) {
          const mainRes = await callSupabaseRpc('wa_user_get_bot_supabase', {
            p_username: sess.username,
            p_bot_id: mainBotId
          });
          if (mainRes && mainRes.ok && mainRes.supabase_url) {
            cfg = {
              supabase_url: mainRes.supabase_url,
              supabase_anon_key: mainRes.supabase_anon_key || '',
              supabase_service_key: mainRes.supabase_service_key || '',
              inherited: true
            };
          }
        }
      } catch (err) {
        if (/404|Not Found|PGRST202/i.test(String(err?.message || ''))) {
          _botSbRpcUnavailable = true;
          try { sessionStorage.setItem('wa_bot_sb_rpc_404', '1'); } catch (_) {}
        }
      }
    }

    if (MAIN_SB_URL && cfg.supabase_url === MAIN_SB_URL) {
      cfg = { supabase_url: '', supabase_anon_key: '', supabase_service_key: '', inherited: false };
    }

    if (window.AppState) {
      window.AppState.SUPABASE_URL = cfg.supabase_url || '';
      window.AppState.SUPABASE_ANON_KEY = cfg.supabase_anon_key || '';
    }

    if (urlInp && document.activeElement !== urlInp) urlInp.value = cfg.supabase_url || '';
    if (anonInp && document.activeElement !== anonInp) anonInp.value = cfg.supabase_anon_key || '';
    if (svcInp && document.activeElement !== svcInp) svcInp.value = cfg.supabase_service_key || '';

    let localHrisCache = {};
    try {
      const rawHrisLocal = localStorage.getItem(`wa_bot_hris_sb_${botId}`);
      if (rawHrisLocal) localHrisCache = JSON.parse(rawHrisLocal) || {};
    } catch (_) {}

    const mergedForHris = {
      ...(liveCfg || {}),
      id: botId,
      bot_id: botId,
      supabase_url: cfg.supabase_url || liveCfg.supabase_url || '',
      supabase_anon_key: cfg.supabase_anon_key || liveCfg.supabase_anon_key || '',
      hris_supabase_url: String(
        cfg.hris_supabase_url ||
        liveCfg.hris_supabase_url ||
        localHrisCache.hris_supabase_url ||
        ''
      ).trim(),
      hris_supabase_anon_key: String(
        cfg.hris_supabase_anon_key ||
        liveCfg.hris_supabase_anon_key ||
        localHrisCache.hris_supabase_anon_key ||
        ''
      ).trim(),
      hris_same_as_main:
        cfg.hris_same_as_main !== undefined
          ? cfg.hris_same_as_main
          : (liveCfg.hris_same_as_main !== undefined
              ? liveCfg.hris_same_as_main
              : localHrisCache.hris_same_as_main)
    };

    if (typeof window.syncHrisSupabaseUi === 'function') {
      window.syncHrisSupabaseUi(mergedForHris, { force: Boolean(forceReload) });
    }

    renderSupabaseInheritanceNotice(
      botId,
      mainBotId,
      Boolean(cfg.inherited),
      Boolean(cfg.supabase_url) && !cfg.inherited
    );
  
    /* __HRIS_LOAD_HOOK_INJECTED__ */
    try {
      if (typeof window.syncHrisSupabaseUi === 'function') {
        window.syncHrisSupabaseUi(null, { force: true });
      }
    } catch (_) {}
}

  async function saveBotSpecificSupabaseConfig() {
    const sess = getAuthSession();
    const mainBotId = getStoreMainBotId(sess);
    const botId = window.AppState?.ACTIVE_BOT_ID || mainBotId;
    if (!sess || !botId || botId === '__unassigned__') {
      alert('Pilih atau buat akun WA terlebih dahulu sebelum mengatur Supabase.');
      return;
    }

    const sbUrl = String(document.getElementById('botSpecificSbUrlInput')?.value || '').trim().replace(/\/+$/, '');
    const sbAnon = String(document.getElementById('botSpecificSbAnonInput')?.value || '').trim();
    const sbSvc = String(document.getElementById('botSpecificSbServiceInput')?.value || '').trim();

    if (MAIN_SB_URL && sbUrl === MAIN_SB_URL) {
      alert('Gunakan proyek Supabase milik toko Anda, bukan URL sistem utama.');
      return;
    }

    const isMainBot = botId === mainBotId;
    const storeBotIds = orderStoreBotIds(sess.username, [mainBotId, ...(sess.bot_ids || [])]);

    try {
      if (sbUrl) {
        localStorage.setItem(
          `wa_bot_sb_${sess.username}_${botId}`,
          JSON.stringify({
            supabase_url: sbUrl,
            supabase_anon_key: sbAnon,
            supabase_service_key: sbSvc
          })
        );
      } else {
        localStorage.removeItem(`wa_bot_sb_${sess.username}_${botId}`);
      }

      if (typeof origApiFetch === 'function') {
        await origApiFetch(`/api/bot-config?bot_id=${encodeURIComponent(botId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bot_id: botId,
            main_bot_id: mainBotId,
            is_store_main_bot: isMainBot,
            store_bot_ids: storeBotIds,
            supabase_url: sbUrl,
            supabase_anon_key: sbAnon,
            supabase_service_role_key: sbSvc
          })
        });
      }

      if (!_botSbRpcUnavailable) {
        await callSupabaseRpc('wa_user_save_bot_supabase', {
          p_username: sess.username,
          p_bot_id: botId,
          p_supabase_url: sbUrl,
          p_supabase_anon_key: sbAnon,
          p_supabase_service_key: sbSvc
        }).catch(() => {});
      }

      _lastLoadedSbKey = '';
      await loadBotSpecificSupabaseConfig(true);

      if (isMainBot && sbUrl) {
        alert(`Konfigurasi Supabase Bot Utama (${botId}) berhasil disimpan dan otomatis berlaku untuk akun WA lain di toko ini yang belum dikonfigurasi.`);
      } else if (!isMainBot && !sbUrl) {
        alert(`Konfigurasi khusus dihapus. Akun WA (${botId}) kini kembali memakai Supabase dari Bot Utama (${mainBotId}).`);
      } else {
        alert(`Konfigurasi Supabase untuk akun WA "${botId}" berhasil disimpan.`);
      }
    } catch (err) {
      alert(`Gagal menyimpan konfigurasi Supabase: ${err.message}`);
    }
  }

  function populateUserProfileTab() {
    const sess = getAuthSession();
    const isMaster = isMasterAllAccountsMode();
    const profileTabBtn = document.querySelector('.tab-btn[data-tab="tab-profile"]');
    if (profileTabBtn) {
      profileTabBtn.classList.toggle('hidden', isMaster || (!isHostedDomain() && !sess));
    }

    const topStorePill = document.getElementById('topBarStorePill');
    const topLogoutBtn = document.getElementById('btnLogoutStoreTop');
    if (topStorePill) {
      topStorePill.classList.toggle('hidden', !sess && !isMaster);
      if (isMaster) {
        topStorePill.textContent = '🛡️ Mode Semua Akun WA (Master)';
      } else if (sess) {
        topStorePill.textContent = `🏪 ${sess.printing_name || sess.username} (@${sess.username})`;
      }
    }
    if (topLogoutBtn) {
      topLogoutBtn.classList.toggle('hidden', !isHostedDomain() && !sess && !isMaster);
      topLogoutBtn.textContent = isMaster ? '🚪 Keluar Mode Master' : '🚪 Logout Toko';
    }

    if (!sess || isMaster) return;

    const badge = document.getElementById('profileUsernameBadge');
    if (badge) badge.textContent = `@${sess.username}`;

    const domainPreview = document.getElementById('profileDomainUrlText');
    if (domainPreview) {
      domainPreview.textContent = `${window.location.origin}/${sess.username}`;
    }

    const pName = document.getElementById('profilePrintingNameInput');
    if (pName && document.activeElement !== pName) pName.value = sess.printing_name || '';

    const uName = document.getElementById('profileUsernameInput');
    if (uName && document.activeElement !== uName) uName.value = sess.username || '';

    renderProfileRegisteredBots();
    loadBotSpecificSupabaseConfig(false);
  }

  function renderProfileRegisteredBots() {
    const box = document.getElementById('profileRegisteredBotsList');
    if (!box) return;
    const sess = getAuthSession();
    if (!sess) return;
    const mainBotId = getStoreMainBotId(sess);
    const botIds = orderStoreBotIds(sess.username, [mainBotId, ...(sess.bot_ids || [])]);
    const accounts = window.AppState?.accountsCache || [];

    box.innerHTML = botIds
      .map((bid) => {
        const isMain = bid === mainBotId;
        const acc = accounts.find((a) => a.id === bid);
        const engine = (typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(bid) : 'wwebjs');
        const engineTag = engine === 'telegram_only' ? '[Telegram Only]' : '';
        const statusText = acc
          ? `${acc.name || acc.account_name || bid} • ${acc.status || 'terdaftar'} • ${engineTag}`
          : `Bot Utama Toko • ${engineTag}`;
        const badgeHtml = isMain
          ? `<span style="background:#dbeafe;color:#1e40af;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:600;margin-left:6px;">⭐ Bot Utama Toko</span>`
          : `<span style="background:#f1f5f9;color:#475569;padding:2px 8px;border-radius:999px;font-size:0.72rem;margin-left:6px;">Akun WA Cabang</span>`;
        const actionBtn = isMain
          ? (window.__isWaBotConnected(bid) ? '' : `<button type="button" class="secondary sm" onclick="connectAccountWithWwebjs('${_esc(bid)}')">🔄 Scan QR Ulang</button>`)
          : `<button type="button" class="danger sm" onclick="unlinkBotFromCurrentUser('${_esc(bid)}')">🗑️ Lepas</button>`;

        return `
          <div class="queue-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
            <div>
              <strong>${_esc(bid)}</strong>${badgeHtml}
              <div style="font-size:0.78rem;color:#64748b;">${_esc(statusText)}</div>
            </div>
            ${actionBtn}
          </div>
        `;
      })
      .join('');
  }

  function applyAuthGateUi() {
    document.documentElement.classList.remove('auth-gate-pending');
    scrubMainSupabaseFromUiGlobals();
    const authScreen = document.getElementById('hostedAuthScreen');
    const serverBar = document.querySelector('.server-bar');
    const mainContainer = document.querySelector('body > .container');

    if (!isHostedDomain()) {
      if (authScreen) authScreen.classList.add('hidden');
      if (serverBar) serverBar.classList.remove('hidden');
      if (mainContainer) mainContainer.classList.remove('hidden');
      autoPullServerFromSupabase(false);
      populateUserProfileTab();
      return;
    }

    const urlUser = getUsernameFromUrl();
    const valid = isHostedSessionValid();

    if (!valid) {
      if (authScreen) authScreen.classList.remove('hidden');
      if (serverBar) serverBar.classList.add('hidden');
      if (mainContainer) mainContainer.classList.add('hidden');

      const infoEl = document.getElementById('hostedAuthDomainNotice');
      const loginUserInp = document.getElementById('loginUsernameInput');
      if (urlUser) {
        if (loginUserInp && !loginUserInp.value) loginUserInp.value = urlUser;
        if (infoEl) {
          infoEl.innerHTML = `Domain terdeteksi untuk akun <strong>@${_esc(urlUser)}</strong>. Silakan <strong>Login</strong> untuk membuka dashboard atau <strong>Sign Up</strong> jika belum memiliki akun.`;
        }
        switchAuthMode('login');
      } else {
        if (infoEl) {
          infoEl.innerHTML = `Selamat datang di <strong>autoreplywa.vercel.app</strong>. Silakan <strong>Sign Up</strong> untuk mendaftarkan percetakan baru atau <strong>Login</strong> ke akun Anda.`;
        }
        switchAuthMode('signup');
      }
      return;
    }

    if (authScreen) authScreen.classList.add('hidden');
    if (serverBar) serverBar.classList.remove('hidden');
    if (mainContainer) mainContainer.classList.remove('hidden');

    enforceActiveBotScope();
    populateUserProfileTab();
    if (!isMasterAllAccountsMode() && typeof window.renderAccountSelector === 'function') {
      window.renderAccountSelector([], null);
    }
    autoPullServerFromSupabase(false);
  }

  async function enterMasterAllAccountsMode() {
    setMasterAllAccountsMode(true);
    if (window.AppState && (!window.AppState.ACTIVE_BOT_ID || window.AppState.ACTIVE_BOT_ID === '__unassigned__')) {
      window.AppState.ACTIVE_BOT_ID = 'bot_utama';
    }
    await autoPullServerFromSupabase(true);
    applyAuthGateUi();
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  }

  function onAuthScreenShortcut(ev) {
    const isCtrlF = (ev.ctrlKey || ev.metaKey) && !ev.altKey && (String(ev.key || '').toLowerCase() === 'f' || ev.code === 'KeyF');
    if (!isCtrlF) return;
    const authScreen = document.getElementById('hostedAuthScreen');
    if (authScreen && !authScreen.classList.contains('hidden')) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      enterMasterAllAccountsMode();
    }
  }
  window.addEventListener('keydown', onAuthScreenShortcut, { capture: true });
  document.addEventListener('keydown', onAuthScreenShortcut, { capture: true });

  async function handleHostedSignup(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    setMasterAllAccountsMode(false);
    const btn = document.getElementById('btnSubmitSignup');
    const printingName = String(document.getElementById('signupPrintingNameInput')?.value || '').trim();
    const username = sanitizeUsername(document.getElementById('signupUsernameInput')?.value || '');
    const password = String(document.getElementById('signupPasswordInput')?.value || '');
    const confirmPassword = String(document.getElementById('signupConfirmPasswordInput')?.value || '');

    if (!printingName || !username || !password || !confirmPassword) {
      showAuthAlert('Semua kolom Sign Up wajib diisi.');
      return;
    }
    if (password !== confirmPassword) {
      showAuthAlert('Password dan Konfirmasi Password tidak sama.');
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const res = await callSupabaseRpc('wa_auth_signup', {
        p_printing_name: printingName,
        p_username: username,
        p_password: password
      });
      if (!res || !res.ok) {
        showAuthAlert(res?.error || 'Pendaftaran gagal.');
        return;
      }

      saveAuthSession({
        ...res.user,
        bot_ids: res.bot_ids || []
      });
      setUsernameInUrl(res.user.username);
      await autoPullServerFromSupabase(true);
      applyAuthGateUi();
      await ensureUserHasDefaultBotAccount(true);
      if (typeof window.pollState === 'function') {
        await window.pollState(true);
      }
    } catch (err) {
      showAuthAlert(`Gagal mendaftar: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function handleHostedLogin(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    setMasterAllAccountsMode(false);
    const btn = document.getElementById('btnSubmitLogin');
    const username = sanitizeUsername(document.getElementById('loginUsernameInput')?.value || '');
    const password = String(document.getElementById('loginPasswordInput')?.value || '');

    if (!username || !password) {
      showAuthAlert('Masukkan username dan password.');
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const res = await callSupabaseRpc('wa_auth_login', {
        p_username: username,
        p_password: password
      });
      if (!res || !res.ok) {
        showAuthAlert(res?.error || 'Login gagal.');
        return;
      }

      saveAuthSession({
        ...res.user,
        bot_ids: res.bot_ids || []
      });
      setUsernameInUrl(res.user.username);
      await autoPullServerFromSupabase(true);
      applyAuthGateUi();
      await ensureUserHasDefaultBotAccount(true);
      if (typeof window.pollState === 'function') {
        await window.pollState(true);
      }
    } catch (err) {
      showAuthAlert(`Gagal login: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function logoutHostedUser() {
    setMasterAllAccountsMode(false);
    saveAuthSession(null);
    if (isHostedDomain()) {
      window.history.replaceState(null, '', '/');
    }
    applyAuthGateUi();
  }

  async function saveUserProfileChanges() {
    const sess = getAuthSession();
    if (!sess) return;
    const newPrintingName = String(document.getElementById('profilePrintingNameInput')?.value || '').trim();
    const newUsername = sanitizeUsername(document.getElementById('profileUsernameInput')?.value || '');

    if (!newPrintingName || !newUsername) {
      alert('Nama percetakan dan username tidak boleh kosong.');
      return;
    }

    try {
      const res = await callSupabaseRpc('wa_auth_update_profile', {
        p_current_username: sess.username,
        p_new_printing_name: newPrintingName,
        p_new_username: newUsername
      });
      if (!res || !res.ok) {
        alert(res?.error || 'Gagal memperbarui profil.');
        return;
      }

      saveAuthSession({
        ...res.user,
        bot_ids: res.bot_ids || sess.bot_ids || []
      });
      setUsernameInUrl(res.user.username);
      populateUserProfileTab();
      alert('Profil & username berhasil diperbarui.');
    } catch (err) {
      alert(`Gagal menyimpan perubahan profil: ${err.message}`);
    }
  }

  async function saveUserPasswordChange() {
    const sess = getAuthSession();
    if (!sess) return;
    const oldPassword = String(document.getElementById('profileOldPasswordInput')?.value || '');
    const newPassword = String(document.getElementById('profileNewPasswordInput')?.value || '');
    const confirmPassword = String(document.getElementById('profileConfirmPasswordInput')?.value || '');

    if (!oldPassword || !newPassword || !confirmPassword) {
      alert('Lengkapi password lama, password baru, dan konfirmasi password baru.');
      return;
    }
    if (newPassword !== confirmPassword) {
      alert('Password baru dan konfirmasi password tidak cocok.');
      return;
    }

    try {
      const res = await callSupabaseRpc('wa_auth_change_password', {
        p_username: sess.username,
        p_old_password: oldPassword,
        p_new_password: newPassword
      });
      if (!res || !res.ok) {
        alert(res?.error || 'Gagal mengganti password.');
        return;
      }
      document.getElementById('profileOldPasswordInput').value = '';
      document.getElementById('profileNewPasswordInput').value = '';
      document.getElementById('profileConfirmPasswordInput').value = '';
      alert('Password berhasil diperbarui.');
    } catch (err) {
      alert(`Gagal memperbarui password: ${err.message}`);
    }
  }

  async function registerBotIdForCurrentUser(botId, label = '') {
    const sess = getAuthSession();
    const cleanBot = String(botId || '').trim();
    if (!sess || !cleanBot || cleanBot === '__unassigned__') return;

    const mergedLocal = orderStoreBotIds(sess.username, [...(sess.bot_ids || []), cleanBot]);
    saveAuthSession({ ...sess, bot_ids: mergedLocal });

    try {
      const res = await callSupabaseRpc('wa_user_link_bot', {
        p_username: sess.username,
        p_bot_id: cleanBot,
        p_account_label: label || null
      });
      if (res && res.ok) {
        saveAuthSession({ ...sess, bot_ids: orderStoreBotIds(sess.username, [...mergedLocal, ...(res.bot_ids || [])]) });
      }
    } catch (_) {}

    enforceActiveBotScope();
    populateUserProfileTab();
  }

  async function linkExistingBotToCurrentUser() {
    const inp = document.getElementById('profileLinkBotIdInput');
    const cleanBot = String(inp?.value || '').trim();
    if (!cleanBot) {
      alert('Masukkan ID Akun WA (contoh: bot_vi_printing).');
      return;
    }
    await registerBotIdForCurrentUser(cleanBot);
    if (inp) inp.value = '';
    if (typeof window.pollState === 'function') await window.pollState(true);
    alert(`Akun WA "${cleanBot}" berhasil ditautkan ke profil Anda.`);
  }

  async function unlinkBotFromCurrentUser(botId) {
    const sess = getAuthSession();
    if (!sess || !botId) return;
    const mainBotId = getStoreMainBotId(sess);
    if (botId === mainBotId) {
      alert(`Akun "${botId}" adalah Bot Utama toko ini dan tidak dapat dilepas.`);
      return;
    }
    if (!window.confirm(`Lepas akun WA "${botId}" dari profil @${sess.username}?`)) return;
    try {
      const res = await callSupabaseRpc('wa_user_unlink_bot', {
        p_username: sess.username,
        p_bot_id: botId
      }).catch(() => null);
      const nextIds = res && res.ok
        ? res.bot_ids || []
        : (sess.bot_ids || []).filter((id) => id !== botId);
      saveAuthSession({ ...sess, bot_ids: nextIds });
      enforceActiveBotScope();
      populateUserProfileTab();
      if (typeof window.pollState === 'function') await window.pollState(true);
    } catch (err) {
      alert(`Gagal melepas akun WA: ${err.message}`);
    }
  }

  async function refreshSessionFromSupabase() {
    if (isMasterAllAccountsMode()) return;
    const sess = getAuthSession();
    if (!sess || !sess.username) return;
    try {
      const res = await callSupabaseRpc('wa_auth_get_user', { p_username: sess.username });
      if (res && res.ok && res.user) {
        saveAuthSession({
          ...res.user,
          bot_ids: orderStoreBotIds(sess.username, [...(sess.bot_ids || []), ...(res.bot_ids || [])])
        });
        enforceActiveBotScope();
        populateUserProfileTab();
      }
    } catch (_) {}
  }

  const origRenderAccountSelector = window.renderAccountSelector;
  window.renderAccountSelector = function (accounts, currentCfg) {
    if (Array.isArray(accounts) && typeof window.setAccountWaEngine === 'function') {
      accounts.forEach((a) => {
        if (a && a.id && a.wa_engine) {
          window.setAccountWaEngine(a.id, a.wa_engine);
        }
      });
    }

    if (isHostedDomain() && !isMasterAllAccountsMode()) {
      scrubMainSupabaseFromUiGlobals();
      const sess = getAuthSession();
      const mainBotId = getStoreMainBotId(sess);
      const allowed = orderStoreBotIds(sess?.username || '', [mainBotId, ...(sess?.bot_ids || [])]);
      const allList = Array.isArray(accounts) ? accounts : [];
      const filtered = [];

      allowed.forEach((bid) => {
        const found = allList.find((a) => a && a.id === bid);
        const isMain = bid === mainBotId;
        const baseName = found
          ? found.name || found.account_name || bid
          : isMain
            ? `${sess?.printing_name || sess?.username || bid} (Bot Utama)`
            : bid;
        const displayName = isMain && !/bot\s*utama/i.test(baseName) ? `${baseName} [Bot Utama]` : baseName;

        filtered.push({
          ...(found || {}),
          id: bid,
          name: displayName,
          account_name: displayName,
          wa_engine: found?.wa_engine || (typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(bid) : 'wwebjs'),
          status: found
            ? found.status
            : currentCfg && currentCfg.id === bid
              ? currentCfg.status || 'disconnected'
              : 'disconnected',
          waiting_count: Number(found?.waiting_count || 0)
        });
      });

      if (!filtered.some((a) => a.id === window.AppState.ACTIVE_BOT_ID)) {
        window.AppState.ACTIVE_BOT_ID = mainBotId;
        try {
          localStorage.setItem(window.ACTIVE_BOT_KEY, mainBotId);
        } catch (_) {}
      }

      const safeCfg =
        currentCfg && allowed.includes(currentCfg.id)
          ? currentCfg
          : { id: window.AppState.ACTIVE_BOT_ID, status: filtered[0]?.status || 'disconnected' };

      if (origRenderAccountSelector) origRenderAccountSelector(filtered, safeCfg);
      renderProfileRegisteredBots();
      loadBotSpecificSupabaseConfig(false);
      if (typeof window.updateEngineControlBar === 'function') window.updateEngineControlBar();
      return;
    }

    if (origRenderAccountSelector) origRenderAccountSelector(accounts, currentCfg);
    if (typeof window.updateEngineControlBar === 'function') window.updateEngineControlBar();
  };

  document.addEventListener('change', (ev) => {
    if (ev.target && ev.target.id === 'accountSelect') {
      _lastLoadedSbKey = '';
      setTimeout(() => {
        loadBotSpecificSupabaseConfig(true);
        if (typeof window.updateEngineControlBar === 'function') window.updateEngineControlBar();
      }, 60);
    }
  });

  if (typeof origApiFetch === 'function') {
    window.apiFetch = async function (path, options = {}) {
      if (isHostedDomain() && !isHostedSessionValid()) {
        return { ok: false, skipped: true };
      }

      const method = String(options?.method || 'GET').toUpperCase();
      const rawPathStr = String(path || '');
      const cleanUrl = rawPathStr.split('?')[0];

      if (rawPathStr.includes('__unassigned__')) {
        const createdBotId = await ensureUserHasDefaultBotAccount(/\/restart$/.test(cleanUrl));
        if (createdBotId && typeof window.pollState === 'function') {
          setTimeout(() => { window.pollState(true); }, 350);
        }
        return {
          ok: true,
          skipped: true,
          id: createdBotId || 'bot_default',
          accounts: [],
          config: { id: createdBotId || 'bot_default', status: 'disconnected', enabled: 0 },
          rules: [],
          chats: [],
          queue: [],
          contacts: [],
          groups: [],
          broadcasts: [],
          pricingConfig: { rules: [], productOverrides: {} }
        };
      }

      if (!window.AppState?.SERVER_URL || isLocalServerOrigin()) {
        await autoPullServerFromSupabase(false);
      }
      if (!window.AppState?.SERVER_SECRET && window.AppState?.SERVER_URL) {
        await fetchPublicSecretFromServer(window.AppState.SERVER_URL);
      }

      let res;
      try {
        res = await origApiFetch.apply(this, arguments);
      } catch (err) {
        if (!isLocalServerOrigin()) {
          const freshUrl = await autoPullServerFromSupabase(true);
          if (freshUrl) {
            res = await origApiFetch.apply(this, arguments);
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (isHostedDomain() && !isMasterAllAccountsMode() && isHostedSessionValid()) {
        if (method === 'POST' && /^\/api\/accounts\/?$/.test(cleanUrl)) {
          let bodyObj = {};
          try {
            bodyObj = typeof options.body === 'string' ? JSON.parse(options.body) : {};
          } catch (_) {}
          const createdId = res?.account?.id || res?.id || res?.bot_id || bodyObj.id || bodyObj.bot_id;
          const createdName = res?.account?.name || bodyObj.name || bodyObj.account_name || '';
          const curSess = getAuthSession();
          const mainBotId = getStoreMainBotId(curSess);

          if (createdId) {
            await registerBotIdForCurrentUser(createdId, createdName);
            if (createdId !== mainBotId) {
              try {
                const mainCfgRes = await origApiFetch(`/api/bot-config?bot_id=${encodeURIComponent(mainBotId)}`);
                await origApiFetch(`/api/bot-config?bot_id=${encodeURIComponent(createdId)}`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    bot_id: createdId,
                    main_bot_id: mainBotId,
                    is_store_main_bot: false,
                    supabase_url: mainCfgRes?.supabase_url || '',
                    supabase_anon_key: mainCfgRes?.supabase_anon_key || '',
                    supabase_service_role_key: mainCfgRes?.supabase_service_role_key || '',
                    inherited: true
                  })
                }).catch(() => {});
              } catch (_) {}
            }
          }
        }

        const delMatch = cleanUrl.match(/^\/api\/accounts\/([^/]+)$/);
        if (method === 'DELETE' && delMatch) {
          const deletedId = decodeURIComponent(delMatch[1]);
          const curSess = getAuthSession();
          if (curSess && deletedId) {
            const uRes = await callSupabaseRpc('wa_user_unlink_bot', {
              p_username: curSess.username,
              p_bot_id: deletedId
            }).catch(() => null);
            const nextIds = uRes && uRes.ok
              ? uRes.bot_ids || []
              : (curSess.bot_ids || []).filter((id) => id !== deletedId);
            saveAuthSession({ ...curSess, bot_ids: nextIds });
            enforceActiveBotScope();
            populateUserProfileTab();
          }
        }
      }

      return res;
    };
  }

  const origPollStateHosted = window.pollState;
  if (typeof origPollStateHosted === 'function') {
    window.pollState = async function (forcePull = false, ...rest) {
      if (isHostedDomain() && !isHostedSessionValid()) return;
      if (forcePull || !window.AppState?.SERVER_URL) {
        await autoPullServerFromSupabase(true);
      }
      return origPollStateHosted.apply(this, [forcePull, ...rest]);
    };
  }

  applyAuthGateUi();
  document.addEventListener('DOMContentLoaded', async () => {
    scrubMainSupabaseFromUiGlobals();
    if (!isHostedDomain() || isHostedSessionValid()) {
      await autoPullServerFromSupabase(true);
    }
    applyAuthGateUi();
    if (isHostedDomain() && isHostedSessionValid()) {
      await refreshSessionFromSupabase();
      await ensureUserHasDefaultBotAccount(false);
      await loadBotSpecificSupabaseConfig(true);
      if (typeof window.pollState === 'function') {
        await window.pollState(true);
      }
    }
  });
  window.addEventListener('popstate', applyAuthGateUi);

  Object.assign(window, {
    isHostedDomain,
    isHostedSessionValid,
    isMasterAllAccountsMode,
    enterMasterAllAccountsMode,
    getStoreMainBotId,
    ensureUserHasDefaultBotAccount,
    autoPullServerFromSupabase,
    switchAuthMode,
    handleHostedSignup,
    handleHostedLogin,
    logoutHostedUser,
    saveUserProfileChanges,
    saveUserPasswordChange,
    saveBotSpecificSupabaseConfig,
    loadBotSpecificSupabaseConfig,
    linkExistingBotToCurrentUser,
    unlinkBotFromCurrentUser,
    callSupabaseRpc,
    callSupabaseRpc,
    populateUserProfileTab,
    renderUserProfileTab: populateUserProfileTab,
    applyAuthGateUi
  });
})();
/* === MASTER_SELECTED_ACCOUNT_PROFILE_V1 === */
(function () {
  if (window.__MASTER_PROFILE_PATCH_V1__) return;
  window.__MASTER_PROFILE_PATCH_V1__ = true;

  let cachedHostedUsers = [];
  let lastUsersFetchAt = 0;
  let hostedUsersTableUnavailable = sessionStorage.getItem("wa_hosted_users_404") === "1";

  function isMasterMode() {
    try {
      return sessionStorage.getItem("wa_hosted_master_all_accounts_v1") === "1";
    } catch (_) {
      return false;
    }
  }

  function getSupabaseCredsForLookup() {
    if (typeof window.__getMasterMainSupabaseCreds === "function") {
      const internal = window.__getMasterMainSupabaseCreds();
      if (internal && internal.url && internal.key) {
        return internal;
      }
    }
    const state = window.AppState || {};
    const cfg = window.DASHBOARD_CONFIG || window.WA_DASHBOARD_CONFIG || {};
    const url = String(
      cfg.supabaseUrl ||
      state.DEFAULT_SUPABASE_URL ||
      localStorage.getItem("wa_supabase_url") ||
      ""
    ).trim().replace(/\/+$/, "");
    const key = String(
      cfg.supabaseAnonKey ||
      state.DEFAULT_SUPABASE_ANON_KEY ||
      localStorage.getItem("wa_supabase_anon_key") ||
      ""
    ).trim();
    return { url, key };
  }

  function normalizeBotIdsList(raw) {
    if (Array.isArray(raw)) return raw.map((x) => String(x || "").trim()).filter(Boolean);
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map((x) => String(x || "").trim()).filter(Boolean);
      } catch (_) {}
      return trimmed.split(",").map((x) => x.trim()).filter(Boolean);
    }
    return [];
  }

  async function fetchAllHostedUsersForMaster(force) {
    if (hostedUsersTableUnavailable && !force) {
      return cachedHostedUsers;
    }
    const now = Date.now();
    if (!force && cachedHostedUsers.length > 0 && now - lastUsersFetchAt < 15000) {
      return cachedHostedUsers;
    }
    const { url, key } = getSupabaseCredsForLookup();
    if (!url || !key) return cachedHostedUsers;

    try {
      const resp = await fetch(`${url}/rest/v1/wa_hosted_users?select=*`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        }
      });
      if (resp.status === 404) {
        hostedUsersTableUnavailable = true;
        try { sessionStorage.setItem("wa_hosted_users_404", "1"); } catch (_) {}
        return cachedHostedUsers;
      }
      if (resp.ok) {
        hostedUsersTableUnavailable = false;
        try { sessionStorage.removeItem("wa_hosted_users_404"); } catch (_) {}
        const rows = await resp.json();
        if (Array.isArray(rows)) {
          cachedHostedUsers = rows;
          lastUsersFetchAt = now;
        }
      }
    } catch (_) {}
    return cachedHostedUsers;
  }

  function setInputIfAllowed(id, val, force) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!force && window.FormEditGuard) {
      if (document.activeElement === el) return;
    }
    const nextVal = val == null ? "" : String(val);
    if (el.value !== nextVal) {
      el.value = nextVal;
    }
    if (force && window.FormEditGuard) {
      window.FormEditGuard.recordField(el);
    }
  }

  async function renderMasterSelectedUserProfile(force) {
    if (!isMasterMode()) return;

    const profileTabBtn = document.querySelector('.tab-btn[data-tab="tab-profile"]');
    if (profileTabBtn) {
      profileTabBtn.classList.remove("hidden");
      profileTabBtn.style.display = "";
    }

    const activeBotId = String((window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama").trim();
    const accounts = Array.isArray(window.AppState?.accountsCache) ? window.AppState.accountsCache : [];
    const activeAcc = accounts.find((a) => a.id === activeBotId) || {};
    const botCfg = (window.AppState && window.AppState.latestBotConfig) || {};

    const users = await fetchAllHostedUsersForMaster(Boolean(force));
    let matchedUser = users.find((u) => normalizeBotIdsList(u.bot_ids).includes(activeBotId)) || null;
    if (!matchedUser && activeBotId === "bot_utama") {
      matchedUser = users.find((u) => String(u.username || "").toLowerCase() === "muflihprint") || null;
    }

    window.__MASTER_SELECTED_PROFILE_USER__ = matchedUser;

    const topPill = document.getElementById("topBarStorePill");
    if (topPill) {
      topPill.classList.remove("hidden");
      const labelName = matchedUser?.printing_name || botCfg.store_name || activeAcc.name || activeBotId;
      topPill.textContent = `👑 Master: ${labelName}`;
    }

    const badgeEl = document.getElementById("profileUsernameBadge");
    const urlTextEl = document.getElementById("profileDomainUrlText");
    const sbBadgeEl = document.getElementById("profileActiveBotSbBadge");
    const botsListEl = document.getElementById("profileRegisteredBotsList");

    if (sbBadgeEl) {
      sbBadgeEl.textContent = `${activeAcc.name || activeBotId} (${activeBotId})`;
    }

    if (matchedUser) {
      const uname = String(matchedUser.username || "").trim();
      if (badgeEl) badgeEl.textContent = uname ? `@${uname}` : `@${activeBotId}`;
      if (urlTextEl) {
        urlTextEl.textContent = uname
          ? `https://autoreplywa.vercel.app/${uname}`
          : "https://autoreplywa.vercel.app/";
      }
      setInputIfAllowed("profilePrintingNameInput", matchedUser.printing_name || "", Boolean(force));
      setInputIfAllowed("profileUsernameInput", uname, Boolean(force));
    } else {
      if (badgeEl) badgeEl.textContent = `Belum tertaut (${activeBotId})`;
      if (urlTextEl) urlTextEl.textContent = "https://autoreplywa.vercel.app/ (Belum ada profil khusus untuk akun WA ini)";
      setInputIfAllowed("profilePrintingNameInput", botCfg.store_name || activeAcc.name || "", Boolean(force));
      setInputIfAllowed("profileUsernameInput", "", Boolean(force));
    }

    setInputIfAllowed("botSpecificSbUrlInput", botCfg.supabase_url || "", Boolean(force));
    setInputIfAllowed("botSpecificSbAnonInput", botCfg.supabase_anon_key || "", Boolean(force));
    setInputIfAllowed(
      "botSpecificSbServiceInput",
      botCfg.supabase_service_role_key || botCfg.supabase_service_key || "",
      Boolean(force)
    );

    if (botsListEl) {
      const linkedIds = matchedUser ? normalizeBotIdsList(matchedUser.bot_ids) : [activeBotId];
      const uniqueIds = Array.from(new Set([...linkedIds, activeBotId]));
      botsListEl.innerHTML = uniqueIds
        .map((bid) => {
          const accObj = accounts.find((a) => a.id === bid);
          const bName = accObj ? (accObj.name || accObj.account_name || bid) : bid;
          const isCurrent = bid === activeBotId;
          const eng = typeof window.getAccountWaEngine === "function" ? window.getAccountWaEngine(bid) : "wwebjs";
          const engTag = eng === "telegram_only" ? "[Telegram Only]" : "";
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid ${isCurrent ? "#2563eb" : "#e2e8f0"};border-radius:8px;margin-bottom:6px;background:${isCurrent ? "#eff6ff" : "#fff"};">
              <div>
                <strong>${bName}</strong> <code style="font-size:0.78rem;">${bid}</code>
                <span style="font-size:0.75rem;color:#0f766e;margin-left:4px;">${engTag}</span>
                ${isCurrent ? '<span class="sync-pill ok" style="margin-left:6px;">Aktif Dipilih</span>' : ""}
              </div>
              <div style="display:flex;gap:6px;">
                ${isCurrent ? (window.__isWaBotConnected(bid) ? '' : `<button type="button" class="primary sm" onclick="connectAccountWithWwebjs('${bid}')">🔄 Scan QR Ulang</button>`) : `<button type="button" class="secondary sm" onclick="switchAccount('${bid}')">Pilih Akun</button>`}
              </div>
            </div>
          `;
        })
        .join("");
    }

    if (window.FormEditGuard && !force) {
      window.FormEditGuard.restoreProtectedFields();
    }
  }

  const origSaveProfile = window.saveUserProfileChanges;
  window.saveUserProfileChanges = async function masterAwareSaveUserProfileChanges() {
    if (!isMasterMode()) {
      if (typeof origSaveProfile === "function") return origSaveProfile.apply(this, arguments);
      return;
    }

    const { url, key } = getSupabaseCredsForLookup();
    if (!url || !key) {
      alert("Konfigurasi Supabase utama belum tersedia.");
      return;
    }

    const activeBotId = String((window.AppState && window.AppState.ACTIVE_BOT_ID) || "bot_utama").trim();
    const printingName = String(document.getElementById("profilePrintingNameInput")?.value || "").trim();
    const username = String(document.getElementById("profileUsernameInput")?.value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "");

    if (!printingName || !username) {
      alert("Nama Percetakan dan Username wajib diisi.");
      return;
    }

    const currentUser = window.__MASTER_SELECTED_PROFILE_USER__;

    try {
      if (currentUser && currentUser.id) {
        const existingBots = normalizeBotIdsList(currentUser.bot_ids);
        if (!existingBots.includes(activeBotId)) existingBots.push(activeBotId);

        const resp = await fetch(`${url}/rest/v1/wa_hosted_users?id=eq.${encodeURIComponent(currentUser.id)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: "return=representation"
          },
          body: JSON.stringify({
            printing_name: printingName,
            username,
            bot_ids: existingBots
          })
        });
        if (!resp.ok) throw new Error(await resp.text());
      } else {
        const resp = await fetch(`${url}/rest/v1/wa_hosted_users`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: key,
            Authorization: `Bearer ${key}`,
            Prefer: "return=representation"
          },
          body: JSON.stringify({
            printing_name: printingName,
            username,
            password_hash: "123456",
            bot_ids: [activeBotId]
          })
        });
        if (!resp.ok) throw new Error(await resp.text());
      }

      if (window.FormEditGuard) {
        window.FormEditGuard.clearDirty(activeBotId, "#tab-profile");
      }
      await renderMasterSelectedUserProfile(true);
      alert(`Profil akun WA "${activeBotId}" (@${username}) berhasil disimpan.`);
    } catch (err) {
      alert(`Gagal menyimpan profil di Mode Master: ${err.message}`);
    }
  };

  const origSavePassword = window.saveUserPasswordChange;
  window.saveUserPasswordChange = async function masterAwareSaveUserPasswordChange() {
    if (!isMasterMode()) {
      if (typeof origSavePassword === "function") return origSavePassword.apply(this, arguments);
      return;
    }

    const currentUser = window.__MASTER_SELECTED_PROFILE_USER__;
    if (!currentUser || !currentUser.id) {
      alert("Simpan Nama Percetakan & Username terlebih dahulu sebelum mengatur password.");
      return;
    }

    const newPass = String(document.getElementById("profileNewPasswordInput")?.value || "");
    const confirmPass = String(document.getElementById("profileConfirmPasswordInput")?.value || "");
    if (newPass.length < 6) {
      alert("Password baru minimal 6 karakter.");
      return;
    }
    if (newPass !== confirmPass) {
      alert("Konfirmasi password baru tidak cocok.");
      return;
    }

    const { url, key } = getSupabaseCredsForLookup();
    try {
      const resp = await fetch(`${url}/rest/v1/wa_hosted_users?id=eq.${encodeURIComponent(currentUser.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          apikey: key,
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({ password_hash: newPass })
      });
      if (!resp.ok) throw new Error(await resp.text());

      ["profileOldPasswordInput", "profileNewPasswordInput", "profileConfirmPasswordInput"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      if (window.FormEditGuard) {
        window.FormEditGuard.clearDirty(null, "#profilePasswordCard");
      }
      alert(`Password untuk @${currentUser.username} berhasil diperbarui.`);
    } catch (err) {
      alert(`Gagal memperbarui password: ${err.message}`);
    }
  };

  const origRenderProfileTab = window.renderUserProfileTab;
  window.renderUserProfileTab = async function wrappedRenderUserProfileTab(force) {
    if (isMasterMode()) {
      return renderMasterSelectedUserProfile(Boolean(force));
    }
    if (typeof origRenderProfileTab === "function") {
      const res = await origRenderProfileTab.apply(this, arguments);
      if (window.FormEditGuard && !force) {
        window.FormEditGuard.restoreProtectedFields();
      }
      return res;
    }
  };

  window.renderMasterSelectedUserProfile = renderMasterSelectedUserProfile;

  document.addEventListener("DOMContentLoaded", () => {
    if (isMasterMode()) {
      setTimeout(() => renderMasterSelectedUserProfile(true), 500);
    }
  });
})();

/* === FIX_SAVE_BOT_SUPABASE_404_PATCH === */
(function () {
  function normUrl(v) {
    return String(v || "").trim().replace(/\/+$/, "");
  }

  function getActiveBotIdSafe() {
    var activeStateId = String(
      (window.AppState && window.AppState.ACTIVE_BOT_ID) ||
      (window.currentBotConfig && (window.currentBotConfig.id || window.currentBotConfig.bot_id)) ||
      window.activeBotId ||
      ""
    ).trim();
    if (activeStateId && activeStateId !== "__unassigned__") return activeStateId;

    var badgeEl = document.getElementById("profileActiveBotSbBadge");
    var badgeTxt = badgeEl ? String(badgeEl.textContent || "").trim() : "";
    var matchStar = badgeTxt.match(/(?:^|\s)(bot_[a-zA-Z0-9_]+)/);
    if (matchStar && matchStar[1]) return matchStar[1];

    return "bot_utama";
  }

  function getSessionSafe() {
    try {
      var raw = localStorage.getItem("wa_hosted_auth_session_v1");
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function readSupabaseFormValues() {
    var mainUrlEl = document.getElementById("botSpecificSbUrlInput");
    var mainKeyEl = document.getElementById("botSpecificSbAnonInput");
    var mainSvcEl = document.getElementById("botSpecificSbServiceInput");
    var sameCb = document.getElementById("botHrisSameAsMainSbCheckbox");
    var hrisUrlEl = document.getElementById("botHrisSupabaseUrlInput");
    var hrisKeyEl = document.getElementById("botHrisSupabaseAnonKeyInput");

    var sbUrl = normUrl(mainUrlEl ? mainUrlEl.value : "");
    var sbAnon = String(mainKeyEl ? mainKeyEl.value : "").trim();
    var sbSvc = String(mainSvcEl ? mainSvcEl.value : "").trim();

    var isSame = Boolean(sameCb && sameCb.checked);
    var hrisUrl = isSame ? sbUrl : normUrl(hrisUrlEl ? hrisUrlEl.value : "");
    var hrisKey = isSame ? sbAnon : String(hrisKeyEl ? hrisKeyEl.value : "").trim();

    if (isSame) {
      if (hrisUrlEl) hrisUrlEl.value = hrisUrl;
      if (hrisKeyEl) hrisKeyEl.value = hrisKey;
    }

    return {
      supabase_url: sbUrl,
      supabase_anon_key: sbAnon,
      supabase_service_role_key: sbSvc,
      hris_supabase_url: hrisUrl,
      hris_supabase_anon_key: hrisKey,
      hris_same_as_main: isSame ? 1 : 0
    };
  }

  async function saveToSupabaseCloudAuth(botId, vals) {
    var sess = getSessionSafe();
    var username = sess && sess.username ? String(sess.username).trim() : "";
    var rpcFn = typeof window.callSupabaseRpc === "function" ? window.callSupabaseRpc : null;
    var ok = false;

    if (rpcFn && username) {
      try {
        await rpcFn("wa_user_save_bot_supabase", {
          p_username: username,
          p_bot_id: botId,
          p_supabase_url: vals.supabase_url,
          p_supabase_anon_key: vals.supabase_anon_key,
          p_supabase_service_key: vals.supabase_service_role_key
        });
        ok = true;
      } catch (_) {}
    }

    try {
      var creds = typeof window.__getMasterMainSupabaseCreds === "function"
        ? window.__getMasterMainSupabaseCreds()
        : null;
      if (creds && creds.url && creds.key) {
        var baseUpd = {
          supabase_url: vals.supabase_url,
          supabase_anon_key: vals.supabase_anon_key
        };
        if (vals.supabase_service_role_key) {
          baseUpd.supabase_service_role_key = vals.supabase_service_role_key;
        }
        var fullUpd = Object.assign({}, baseUpd, {
          hris_supabase_url: vals.hris_supabase_url,
          hris_supabase_anon_key: vals.hris_supabase_anon_key
        });

        var endpoint = creds.url + "/rest/v1/wa_user_accounts?bot_id=eq." + encodeURIComponent(botId);
        var headers = {
          "Content-Type": "application/json",
          apikey: creds.key,
          Authorization: "Bearer " + creds.key,
          Prefer: "return=minimal"
        };

        var resp = await fetch(endpoint, {
          method: "PATCH",
          headers: headers,
          body: JSON.stringify(fullUpd)
        });
        if (!resp || !resp.ok) {
          resp = await fetch(endpoint, {
            method: "PATCH",
            headers: headers,
            body: JSON.stringify(baseUpd)
          });
        }
        if (resp && resp.ok) ok = true;
      }
    } catch (_) {}

    return ok;
  }

  async function saveToLocalBackendApi(botId, vals) {
    var sess = getSessionSafe();
    var mainBotId = typeof window.getStoreMainBotId === "function"
      ? window.getStoreMainBotId(sess)
      : botId;

    var payload = {
      bot_id: botId,
      main_bot_id: mainBotId,
      is_store_main_bot: botId === mainBotId,
      supabase_url: vals.supabase_url,
      supabase_anon_key: vals.supabase_anon_key,
      hris_supabase_url: vals.hris_supabase_url,
      hris_supabase_anon_key: vals.hris_supabase_anon_key,
      hrd_supabase_url: vals.hris_supabase_url,
      hrd_supabase_anon_key: vals.hris_supabase_anon_key,
      hris_same_as_main: vals.hris_same_as_main
    };
    if (vals.supabase_service_role_key) {
      payload.supabase_service_role_key = vals.supabase_service_role_key;
    }

    var endpoints = [
      "/api/config?bot_id=" + encodeURIComponent(botId),
      "/api/bot-config?bot_id=" + encodeURIComponent(botId)
    ];

    for (var i = 0; i < endpoints.length; i++) {
      try {
        var r = null;
        if (typeof window.apiFetch === "function") {
          r = await window.apiFetch(endpoints[i], {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
        } else {
          var rawRes = await fetch(endpoints[i], {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (rawRes && rawRes.ok) r = await rawRes.json();
        }
        if (r && (r.ok || r.botConfig || r.config)) {
          return r.botConfig || r.config || r;
        }
      } catch (_) {}
    }
    return null;
  }

  function applyLocalUiCache(botId, vals, serverCfg) {
    var sess = getSessionSafe();
    var nowMs = Date.now();

    try {
      localStorage.setItem(
        "wa_bot_hris_sb_" + botId,
        JSON.stringify({
          bot_id: botId,
          supabase_url: vals.supabase_url,
          supabase_anon_key: vals.supabase_anon_key,
          hris_supabase_url: vals.hris_supabase_url,
          hris_supabase_anon_key: vals.hris_supabase_anon_key,
          hris_same_as_main: vals.hris_same_as_main,
          saved_at: nowMs
        })
      );
      if (sess && sess.username) {
        localStorage.setItem(
          "wa_bot_sb_" + sess.username + "_" + botId,
          JSON.stringify({
            supabase_url: vals.supabase_url,
            supabase_anon_key: vals.supabase_anon_key,
            supabase_service_key: vals.supabase_service_role_key,
            hris_supabase_url: vals.hris_supabase_url,
            hris_supabase_anon_key: vals.hris_supabase_anon_key,
            hris_same_as_main: vals.hris_same_as_main
          })
        );
      }
    } catch (_) {}

    var section = document.getElementById("botHrisSupabaseSection");
    if (section) {
      section.dataset.dirty = "0";
      section.dataset.loadedBotId = botId;
      section.dataset.savedAt = String(nowMs);
    }

    var patchObj = Object.assign(
      {},
      serverCfg && typeof serverCfg === "object" ? serverCfg : {},
      {
        id: botId,
        bot_id: botId,
        supabase_url: vals.supabase_url,
        supabase_anon_key: vals.supabase_anon_key,
        hris_supabase_url: vals.hris_supabase_url,
        hris_supabase_anon_key: vals.hris_supabase_anon_key,
        effective_hris_supabase_url: vals.hris_supabase_url,
        effective_hris_supabase_anon_key: vals.hris_supabase_anon_key,
        hris_same_as_main: vals.hris_same_as_main,
        hris_supabase_inherited: 0
      }
    );

    if (window.AppState) {
      window.AppState.SUPABASE_URL = vals.supabase_url;
      window.AppState.SUPABASE_ANON_KEY = vals.supabase_anon_key;
      window.AppState.latestBotConfig = Object.assign({}, window.AppState.latestBotConfig || {}, patchObj);
      var lists = [window.AppState.accountsCache, window.AppState.accounts];
      for (var l = 0; l < lists.length; l++) {
        var arr = lists[l];
        if (!Array.isArray(arr)) continue;
        for (var i = 0; i < arr.length; i++) {
          if (arr[i] && (arr[i].id === botId || arr[i].bot_id === botId)) {
            Object.assign(arr[i], patchObj);
          }
        }
      }
    }
    window.currentBotConfig = Object.assign({}, window.currentBotConfig || {}, patchObj);

    if (typeof window.syncHrisSupabaseUi === "function") {
      window.syncHrisSupabaseUi(window.currentBotConfig, { force: true });
    }
  }

  var isSavingNow = false;
  async function unifiedSaveBotSpecificSupabaseConfig(targetBtn) {
    if (isSavingNow) return;
    isSavingNow = true;

    var btn = targetBtn ||
      document.getElementById("btnSaveBotSpecificSupabase") ||
      document.querySelector('#profileBotSupabaseCard button');
    var origBtnHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Menyimpan...";
    }

    try {
      var botId = getActiveBotIdSafe();
      var vals = readSupabaseFormValues();

      var cloudPromise = saveToSupabaseCloudAuth(botId, vals);
      var backendRes = await saveToLocalBackendApi(botId, vals);
      var cloudOk = await cloudPromise;

      applyLocalUiCache(botId, vals, backendRes);

      if (cloudOk || backendRes) {
        var modeLabel = vals.hris_same_as_main === 1
          ? " (HRD: Sama dengan Utama)"
          : (vals.hris_supabase_url ? " (HRD: Kustom Akun Ini)" : "");
        var msg = "✅ Konfigurasi Supabase '" + botId + "' tersimpan" + modeLabel + ".";
        if (typeof window.showToast === "function") window.showToast(msg, "success");
        else alert(msg);
      } else {
        var errMsg = "Gagal menyimpan ke server. Cek koneksi server port 3001.";
        if (typeof window.showToast === "function") window.showToast(errMsg, "error");
        else alert(errMsg);
      }
    } finally {
      isSavingNow = false;
      if (btn) {
        btn.disabled = false;
        if (origBtnHtml) btn.innerHTML = origBtnHtml;
      }
    }
  }

  // Capture-phase interceptor: mencegat klik tombol simpan apa pun cara binding-nya
  if (!window.__hrisCaptureClickBound) {
    window.__hrisCaptureClickBound = true;
    document.addEventListener("click", function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!target) return;
      var onclickAttr = String(target.getAttribute("onclick") || "");
      var inSbCard = Boolean(target.closest("#profileBotSupabaseCard"));
      var btnTxt = String(target.textContent || "").toLowerCase();
      var isSaveSbBtn =
        target.id === "btnSaveBotSpecificSupabase" ||
        onclickAttr.indexOf("saveBotSpecificSupabaseConfig") !== -1 ||
        (inSbCard && (btnTxt.indexOf("simpan") !== -1 || btnTxt.indexOf("save") !== -1));

      if (isSaveSbBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        unifiedSaveBotSpecificSupabaseConfig(target);
      }
    }, true);
  }

  window.saveBotSpecificSupabaseConfig = unifiedSaveBotSpecificSupabaseConfig;
})();
/* === END_FIX_SAVE_BOT_SUPABASE_404_PATCH === */
