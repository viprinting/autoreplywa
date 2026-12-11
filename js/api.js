// ============================================================================
// HELPER UMUM & KONFIGURASI KONEKSI SERVER / API_SECRET / ENGINE [3001|WWebJS]
// ============================================================================
const STORAGE_ENGINE_KEY = 'wa_account_engine';
const STORAGE_WWEBJS_URL_KEY = 'wa_wwebjs_server_url';

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeWaEngine(rawEngine) {
  const clean = String(rawEngine || '').toLowerCase().trim();
  if (clean === 'baileys' || clean === '3000') return 'baileys';
  if (clean === 'wwebjs' || clean === '3001') return 'wwebjs';
  return '';
}

function getAccountWaEngine(botId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama') {
  const cleanBotId = String(botId || 'bot_utama').trim();
  try {
    const saved = normalizeWaEngine(localStorage.getItem(`${STORAGE_ENGINE_KEY}_${cleanBotId}`));
    if (saved) return saved;
  } catch (_) {}

  const accounts = Array.isArray(window.AppState?.accountsCache) ? window.AppState.accountsCache : [];
  const acc = accounts.find((a) => String(a?.id) === cleanBotId);
  const fromAcc = normalizeWaEngine(acc?.wa_engine);
  if (fromAcc) return fromAcc;

  const cfg = window.AppState?.latestBotConfig;
  if (cfg && String(cfg.id || cfg.bot_id || '') === cleanBotId) {
    const fromCfg = normalizeWaEngine(cfg.wa_engine);
    if (fromCfg) return fromCfg;
  }

  return normalizeWaEngine(window.DASHBOARD_CONFIG?.defaultWaEngine) || 'wwebjs';
}

function setAccountWaEngine(botId, engine) {
  const cleanBotId = String(botId || window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim();
  const cleanEngine = normalizeWaEngine(engine) || 'wwebjs';
  try {
    localStorage.setItem(`${STORAGE_ENGINE_KEY}_${cleanBotId}`, cleanEngine);
  } catch (_) {}

  if (window.AppState) {
    if (cleanBotId === window.AppState.ACTIVE_BOT_ID) {
      window.AppState.ACTIVE_WA_ENGINE = cleanEngine;
    }
    if (Array.isArray(window.AppState.accountsCache)) {
      const hit = window.AppState.accountsCache.find((a) => String(a?.id) === cleanBotId);
      if (hit) hit.wa_engine = cleanEngine;
    }
    if (window.AppState.latestBotConfig && String(window.AppState.latestBotConfig.id) === cleanBotId) {
      window.AppState.latestBotConfig.wa_engine = cleanEngine;
    }
  }

  try {
    window.dispatchEvent(new CustomEvent('wa-engine-changed', { detail: { botId: cleanBotId, engine: cleanEngine } }));
  } catch (_) {}

  return cleanEngine;
}

function getWwebjsServerUrl() {
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    if (String(window.location.port) === '3001') return window.location.origin;
    return localStorage.getItem(STORAGE_WWEBJS_URL_KEY) || 'http://localhost:3001';
  }
  return String(localStorage.getItem(STORAGE_WWEBJS_URL_KEY) || '').trim().replace(/\/+$/, '');
}

function setWwebjsServerUrl(url) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!cleanUrl) return '';
  try {
    localStorage.setItem(STORAGE_WWEBJS_URL_KEY, cleanUrl);
  } catch (_) {}
  if (window.AppState) {
    window.AppState.WWEBJS_SERVER_URL = cleanUrl;
  }
  return cleanUrl;
}

function getConfiguredDefaultSecret() {
  return String(
    window.WA_DASHBOARD_CONFIG?.apiSecret ||
    window.DASHBOARD_CONFIG?.apiSecret ||
    window.DEFAULT_API_SECRET ||
    ''
  ).trim();
}

function getAccountSupabaseConfig(botId = window.AppState.ACTIVE_BOT_ID) {
  try {
    const raw = localStorage.getItem(`${window.SUPABASE_CACHE_PREFIX}${botId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.url && parsed.anonKey) {
        return { url: parsed.url, anonKey: parsed.anonKey, isCustom: true };
      }
    }
  } catch (_) {}
  return {
    url:
      window.DEFAULT_SUPABASE_URL ||
      window.WA_DASHBOARD_CONFIG?.supabaseUrl ||
      window.DASHBOARD_CONFIG?.supabaseUrl ||
      '',
    anonKey:
      window.DEFAULT_SUPABASE_ANON_KEY ||
      window.WA_DASHBOARD_CONFIG?.supabaseAnonKey ||
      window.DASHBOARD_CONFIG?.supabaseAnonKey ||
      '',
    isCustom: false
  };
}

function getAccountServerUrl(botId = window.AppState.ACTIVE_BOT_ID) {
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    return window.location.origin;
  }
  const perBotUrl =
    localStorage.getItem(`${window.STORAGE_URL_KEY}_${botId}`) ||
    localStorage.getItem(`wa_local_server_url_${botId}`);
  if (perBotUrl) return perBotUrl;

  const sb = getAccountSupabaseConfig(botId);
  if (sb.isCustom) return '';
  return (
    localStorage.getItem(window.STORAGE_URL_KEY) ||
    localStorage.getItem('wa_local_server_url') ||
    ''
  );
}

function setAccountServerUrl(botId, url) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!cleanUrl) return;
  try {
    localStorage.setItem(`${window.STORAGE_URL_KEY}_${botId}`, cleanUrl);
    if (botId === 'bot_utama') localStorage.setItem(window.STORAGE_URL_KEY, cleanUrl);
  } catch (_) {}
  if (botId === window.AppState.ACTIVE_BOT_ID) {
    window.AppState.SERVER_URL = cleanUrl;
  }
}

function persistServerSecret(secretValue, botId = window.AppState.ACTIVE_BOT_ID) {
  const clean = String(secretValue || '').trim();
  if (!clean) return '';
  try {
    sessionStorage.setItem(`${window.STORAGE_SECRET_KEY}_${botId}`, clean);
    localStorage.setItem(`${window.STORAGE_SECRET_KEY}_${botId}`, clean);
    const sb = getAccountSupabaseConfig(botId);
    if (!sb.isCustom) {
      sessionStorage.setItem(window.STORAGE_SECRET_KEY, clean);
      localStorage.setItem(window.STORAGE_SECRET_KEY, clean);
    }
  } catch (_) {}
  if (botId === window.AppState.ACTIVE_BOT_ID) {
    window.AppState.SERVER_SECRET = clean;
    window.AppState.secretPromptCancelled = false;
  }
  return clean;
}

function getAccountServerSecret(botId = window.AppState.ACTIVE_BOT_ID) {
  const perBotSecret =
    sessionStorage.getItem(`${window.STORAGE_SECRET_KEY}_${botId}`) ||
    localStorage.getItem(`${window.STORAGE_SECRET_KEY}_${botId}`);
  if (perBotSecret) return perBotSecret;

  const sb = getAccountSupabaseConfig(botId);
  if (!sb.isCustom) {
    const globalSecret =
      sessionStorage.getItem(window.STORAGE_SECRET_KEY) ||
      localStorage.getItem(window.STORAGE_SECRET_KEY);
    if (globalSecret) return globalSecret;
  }

  const defaultSecret = getConfiguredDefaultSecret();
  if (defaultSecret) {
    return persistServerSecret(defaultSecret, botId);
  }
  return '';
}

window.AppState.SERVER_URL = getAccountServerUrl(window.AppState.ACTIVE_BOT_ID);
window.AppState.SERVER_SECRET = getAccountServerSecret(window.AppState.ACTIVE_BOT_ID);
window.AppState.ACTIVE_WA_ENGINE = getAccountWaEngine(window.AppState.ACTIVE_BOT_ID);

function updateApiSecretButtonState(isInvalid = false) {
  const btn = document.getElementById('btnChangeApiSecret');
  if (!btn) return;
  if (isInvalid) {
    btn.classList.remove('secondary');
    btn.classList.add('warn');
    btn.textContent = '⚠️ Input Ulang API Secret';
  } else {
    btn.classList.remove('warn');
    btn.classList.add('secondary');
    btn.textContent = '🔑 Ubah API Secret';
  }
}

function clearInvalidServerSecret(badSecret = '', statusCode = 401) {
  const activeBotId = window.AppState.ACTIVE_BOT_ID;
  try {
    sessionStorage.removeItem(`${window.STORAGE_SECRET_KEY}_${activeBotId}`);
    localStorage.removeItem(`${window.STORAGE_SECRET_KEY}_${activeBotId}`);
    const sb = getAccountSupabaseConfig(activeBotId);
    const globalSecret =
      sessionStorage.getItem(window.STORAGE_SECRET_KEY) ||
      localStorage.getItem(window.STORAGE_SECRET_KEY) ||
      '';
    if (!sb.isCustom || (badSecret && globalSecret === badSecret)) {
      sessionStorage.removeItem(window.STORAGE_SECRET_KEY);
      localStorage.removeItem(window.STORAGE_SECRET_KEY);
    }
  } catch (_) {}

  window.AppState.SERVER_SECRET = '';
  window.AppState.secretPromptCancelled = true;
  updateApiSecretButtonState(true);

  const badge = document.getElementById('serverConnBadge');
  if (badge) {
    badge.style.color = '#f87171';
    badge.textContent = `API_SECRET tidak valid (HTTP ${statusCode}) — klik "⚠️ Input Ulang API Secret"`;
  }
}

async function autoFetchServerSecret() {
  const state = window.AppState;
  const existing = getAccountServerSecret(state.ACTIVE_BOT_ID);
  if (existing) {
    state.SERVER_SECRET = existing;
    return existing;
  }
  const probeUrl = state.SERVER_URL || getWwebjsServerUrl();
  if (!probeUrl) return '';
  try {
    const res = await fetch(`${probeUrl}/api/public-config`);
    if (res.ok) {
      const cfgData = await res.json().catch(() => ({}));
      const fetchedSecret = String(cfgData?.apiSecret || '').trim();
      if (fetchedSecret) {
        return persistServerSecret(fetchedSecret, state.ACTIVE_BOT_ID);
      }
    }
  } catch (_) {}
  return '';
}

function ensureServerSecret(forcePrompt = false) {
  const state = window.AppState;
  if (forcePrompt) {
    state.secretPromptCancelled = false;
  } else {
    state.SERVER_SECRET = getAccountServerSecret(state.ACTIVE_BOT_ID);
    if (state.SERVER_SECRET) return state.SERVER_SECRET;
    if (state.secretPromptCancelled) {
      throw new Error('API_SECRET belum dimasukkan. Klik tombol "Ubah API Secret" di bar atas.');
    }
  }

  const promptLabel = forcePrompt
    ? `Masukkan API_SECRET baru untuk akun "${state.ACTIVE_BOT_ID}" (sesuai API_SECRET di .env server laptop):`
    : `Masukkan API_SECRET untuk akun "${state.ACTIVE_BOT_ID}" (dari file .env server laptop):`;

  const value = window.prompt(promptLabel);
  if (!value || !value.trim()) {
    if (!forcePrompt) {
      state.secretPromptCancelled = true;
    }
    throw new Error('API_SECRET belum dimasukkan.');
  }

  persistServerSecret(value.trim(), state.ACTIVE_BOT_ID);
  updateApiSecretButtonState(false);
  return state.SERVER_SECRET;
}

async function changeServerApiSecret() {
  try {
    ensureServerSecret(true);
    window.AppState.consecutivePollFailures = 0;
    const badge = document.getElementById('serverConnBadge');
    if (badge) {
      badge.style.color = '#fbbf24';
      badge.textContent = 'Memverifikasi API_SECRET...';
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    if (err && err.message && !err.message.includes('belum dimasukkan')) {
      alert(err.message);
    }
  }
}

function appendBotQuery(endpoint, botIdOverride = '') {
  if (!endpoint) return endpoint;
  if (endpoint.includes('bot_id=')) return endpoint;
  const sep = endpoint.includes('?') ? '&' : '?';
  const targetId = botIdOverride || window.AppState.ACTIVE_BOT_ID;
  return `${endpoint}${sep}bot_id=${encodeURIComponent(targetId)}`;
}

function resolveRequestBotAndEngine(endpoint, options = {}) {
  let bodyObj = {};
  if (typeof options.body === 'string' && options.body.trim().startsWith('{')) {
    try {
      bodyObj = JSON.parse(options.body);
    } catch (_) {}
  }

  const pathMatch = String(endpoint || '').match(/\/api\/accounts\/([^/?]+)/);
  const queryMatch = String(endpoint || '').match(/[?&]bot_id=([^&]+)/);

  const targetBotId = String(
    options.botId ||
    bodyObj.bot_id ||
    bodyObj.id ||
    (pathMatch ? decodeURIComponent(pathMatch[1]) : '') ||
    (queryMatch ? decodeURIComponent(queryMatch[1]) : '') ||
    window.AppState.ACTIVE_BOT_ID ||
    'bot_utama'
  ).trim();

  const targetEngine =
    normalizeWaEngine(options.waEngine) ||
    normalizeWaEngine(bodyObj.engine) ||
    normalizeWaEngine(bodyObj.wa_engine) ||
    getAccountWaEngine(targetBotId);

  return { targetBotId, targetEngine };
}

async function apiFetch(endpoint, options = {}) {
  const state = window.AppState;
  const { targetBotId, targetEngine } = resolveRequestBotAndEngine(endpoint, options);
  const wwebjsDirectUrl = targetEngine === 'wwebjs' ? getWwebjsServerUrl() : '';

  if (!state.SERVER_URL && !wwebjsDirectUrl) {
    const manualUrl = window.prompt(
      'Masukkan URL Server Laptop (contoh: http://localhost:3001 atau URL Cloudflare Tunnel):'
    );
    if (manualUrl && manualUrl.trim()) {
      setAccountServerUrl(state.ACTIVE_BOT_ID, manualUrl.trim());
    } else {
      throw new Error('URL Server Laptop belum diisi.');
    }
  }

  if (!getAccountServerSecret(state.ACTIVE_BOT_ID) && !state.secretPromptCancelled) {
    await autoFetchServerSecret();
  }

  const apiSecret = ensureServerSecret();
  const {
    timeoutMs = 15000,
    headers: extraHeaders = {},
    waEngine: _omitEngine,
    botId: _omitBotId,
    signal: externalSignal,
    ...fetchOptions
  } = options;

  const isMaster = sessionStorage.getItem('wa_hosted_master_all_accounts_v1') === '1';
  const headers = {
    'Content-Type': 'application/json',
    'x-api-secret': apiSecret,
    'x-api-key': apiSecret,
    'Authorization': `Bearer ${apiSecret}`,
    'x-wa-engine': targetEngine,
    'x-target-port': targetEngine === 'wwebjs' ? '3001' : '3000',
    'x-master-mode': isMaster ? '1' : '0',
    ...extraHeaders
  };

  const finalEndpoint = appendBotQuery(endpoint, targetBotId);
  const candidateBases = [];
  if (wwebjsDirectUrl && wwebjsDirectUrl !== state.SERVER_URL) {
    candidateBases.push(wwebjsDirectUrl);
  }
  if (state.SERVER_URL) {
    candidateBases.push(state.SERVER_URL);
  }
  if (candidateBases.length === 0 && wwebjsDirectUrl) {
    candidateBases.push(wwebjsDirectUrl);
  }

  let lastErr = null;
  for (let i = 0; i < candidateBases.length; i++) {
    const baseUrl = candidateBases[i];
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}${finalEndpoint}`, {
        ...fetchOptions,
        headers,
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401 || res.status === 403) {
        clearInvalidServerSecret(apiSecret, res.status);
        throw new Error(
          data.error || `API_SECRET tidak valid (HTTP ${res.status}). Silakan klik "⚠️ Input Ulang API Secret".`
        );
      }

      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      updateApiSecretButtonState(false);
      return data;
    } catch (err) {
      lastErr = err.name === 'AbortError'
        ? new Error('Koneksi timeout (server lambat merespons).')
        : err;
      if (i < candidateBases.length - 1) continue;
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastErr || new Error('Gagal terhubung ke server WhatsApp.');
}

function normalizeRelativeMediaPath(rawUrl) {
  let clean = String(rawUrl || '').trim().replace(/\\/g, '/');
  if (!clean) return '';
  if (/^(https?:\/\/|data:|blob:)/i.test(clean)) return clean;

  const uploadsIdx = clean.toLowerCase().lastIndexOf('/uploads/');
  if (uploadsIdx !== -1) return clean.slice(uploadsIdx);

  const chatMediaIdx = clean.toLowerCase().lastIndexOf('/chat-media/');
  if (chatMediaIdx !== -1) return clean.slice(chatMediaIdx);

  const stripped = clean.replace(/^\/+/, '');
  if (stripped.toLowerCase().startsWith('uploads/') || stripped.toLowerCase().startsWith('chat-media/')) {
    return `/${stripped}`;
  }
  return `/uploads/${stripped}`;
}

function getOrderedMediaBaseUrls(preferredEngine = '') {
  const activeBotId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  const engine = normalizeWaEngine(preferredEngine) || getAccountWaEngine(activeBotId);
  const wwebjsBase = getWwebjsServerUrl();
  const mainBase = String(
    window.AppState?.SERVER_URL ||
    getAccountServerUrl(activeBotId) ||
    localStorage.getItem(window.STORAGE_URL_KEY) ||
    ''
  ).trim().replace(/\/+$/, '');

  const ordered = engine === 'wwebjs'
    ? [wwebjsBase, mainBase]
    : [mainBase, wwebjsBase];

  const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (isLocal) ordered.push(window.location.origin);

  const unique = [];
  for (const b of ordered) {
    const cleanB = String(b || '').trim().replace(/\/+$/, '');
    if (cleanB && !unique.includes(cleanB)) unique.push(cleanB);
  }
  if (unique.length === 0) unique.push(window.location.origin);
  return unique;
}

function getMediaCandidateUrls(rawUrl, transferId = '', preferredEngine = '') {
  const normalizedPath = normalizeRelativeMediaPath(rawUrl);
  if (!normalizedPath) return [];
  if (/^(https?:\/\/|data:|blob:)/i.test(normalizedPath)) return [normalizedPath];

  const bases = getOrderedMediaBaseUrls(preferredEngine);
  const urls = bases.map((b) => `${b}${normalizedPath}`);

  if (transferId) {
    const secret = getAccountServerSecret(window.AppState?.ACTIVE_BOT_ID || 'bot_utama');
    const qSecret = secret ? `?secret=${encodeURIComponent(secret)}` : '';
    for (const b of bases) {
      urls.push(`${b}/api/pending-transfers/${encodeURIComponent(transferId)}/media${qSecret}`);
    }
  }
  return Array.from(new Set(urls));
}

function resolveMediaFullUrl(rawUrl, preferredEngine = '') {
  const candidates = getMediaCandidateUrls(rawUrl, '', preferredEngine);
  return candidates[0] || '';
}

async function syncServerUrlFromSupabase() {
  const state = window.AppState;
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    state.SERVER_URL = window.location.origin;
    setAccountServerUrl(state.ACTIVE_BOT_ID, state.SERVER_URL);
    return state.SERVER_URL;
  }

  const cachedUrl = getAccountServerUrl(state.ACTIVE_BOT_ID);
  if (cachedUrl) {
    state.SERVER_URL = cachedUrl;
  }

  const sb = getAccountSupabaseConfig(state.ACTIVE_BOT_ID);
  if (!sb || !sb.url || !sb.anonKey) {
    return state.SERVER_URL;
  }

  const baseUrl = sb.url.replace(/\/+$/, '');
  const authHeaders = {
    apikey: sb.anonKey,
    Authorization: `Bearer ${sb.anonKey}`
  };

  try {
    const endpointId =
      state.latestBotConfig?.supabase_endpoint_id ||
      window.WA_DASHBOARD_CONFIG?.endpointId ||
      window.DASHBOARD_CONFIG?.endpointId ||
      'utama';
    const wwebjsEndpointId =
      window.WA_DASHBOARD_CONFIG?.wwebjsEndpointId ||
      window.DASHBOARD_CONFIG?.wwebjsEndpointId ||
      'wwebjs';

    const resEp = await fetch(
      `${baseUrl}/rest/v1/wa_server_endpoint?select=id,tunnel_url`,
      { headers: authHeaders }
    );
    if (resEp.ok) {
      const rowsEp = await resEp.json();
      if (Array.isArray(rowsEp)) {
        const primaryRow =
          rowsEp.find((r) => r.id === endpointId && r.tunnel_url) ||
          rowsEp.find((r) => r.id === 'utama' && r.tunnel_url);
        if (primaryRow?.tunnel_url) {
          setAccountServerUrl(state.ACTIVE_BOT_ID, primaryRow.tunnel_url.trim());
        }

        const wwebjsRow = rowsEp.find((r) => r.id === wwebjsEndpointId && r.tunnel_url);
        if (wwebjsRow?.tunnel_url) {
          setWwebjsServerUrl(wwebjsRow.tunnel_url.trim());
        }
      }
    }
  } catch (_) {}

  return state.SERVER_URL;
}

window.escapeHtml = escapeHtml;
window.normalizeWaEngine = normalizeWaEngine;
window.getAccountWaEngine = getAccountWaEngine;
window.setAccountWaEngine = setAccountWaEngine;
window.getWwebjsServerUrl = getWwebjsServerUrl;
window.setWwebjsServerUrl = setWwebjsServerUrl;
window.getConfiguredDefaultSecret = getConfiguredDefaultSecret;
window.getAccountSupabaseConfig = getAccountSupabaseConfig;
window.getAccountServerUrl = getAccountServerUrl;
window.setAccountServerUrl = setAccountServerUrl;
window.persistServerSecret = persistServerSecret;
window.getAccountServerSecret = getAccountServerSecret;
window.updateApiSecretButtonState = updateApiSecretButtonState;
window.clearInvalidServerSecret = clearInvalidServerSecret;
window.autoFetchServerSecret = autoFetchServerSecret;
window.ensureServerSecret = ensureServerSecret;
window.changeServerApiSecret = changeServerApiSecret;
window.appendBotQuery = appendBotQuery;
window.apiFetch = apiFetch;
window.getMediaCandidateUrls = getMediaCandidateUrls;
window.resolveMediaFullUrl = resolveMediaFullUrl;
window.syncServerUrlFromSupabase = syncServerUrlFromSupabase;