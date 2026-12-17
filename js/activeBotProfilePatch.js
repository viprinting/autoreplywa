// ============================================================================
// MASTER MODE: AUTO-LOGIN VIA NAMA PERCETAKAN & SINKRONISASI TAB USER PROFILE
// ============================================================================
(function () {
  const MASTER_SESSION_KEY = 'wa_hosted_master_all_accounts_v1';
  const HOSTED_SESSION_KEY = 'wa_hosted_auth_session_v1';
  const MASTER_PRINTING_SECRET = 'adminmuflih123456';
  let lastSyncedProfileBotId = '';

  function isMasterSecretMatch(val) {
    return String(val || '').trim().toLowerCase() === MASTER_PRINTING_SECRET;
  }

  function triggerAutoMasterMode(sourceInputEl) {
    if (window.__AUTO_MASTER_SECRET_TRIGGERED__) return;
    window.__AUTO_MASTER_SECRET_TRIGGERED__ = true;

    try {
      if (sourceInputEl) sourceInputEl.value = '';
      sessionStorage.setItem(MASTER_SESSION_KEY, '1');
      window.__IS_MASTER_MODE__ = true;
      document.documentElement.classList.remove('auth-gate-pending');
      const authScreen = document.getElementById('hostedAuthScreen');
      if (authScreen) authScreen.classList.add('hidden');
    } catch (_) {}

    setTimeout(() => {
      window.location.reload();
    }, 60);
  }

  function bindMasterSecretInput(inputId) {
    const el = document.getElementById(inputId);
    if (!el || el.__masterSecretBound) return;
    el.__masterSecretBound = true;

    const checkAndActivate = () => {
      if (isMasterSecretMatch(el.value)) {
        triggerAutoMasterMode(el);
      }
    };

    el.addEventListener('input', checkAndActivate);
    el.addEventListener('change', checkAndActivate);
    checkAndActivate();
  }

  function isMasterModeActive() {
    try {
      if (sessionStorage.getItem(MASTER_SESSION_KEY) === '1') return true;
      if (window.__IS_MASTER_MODE__ === true) return true;
      const raw = localStorage.getItem(HOSTED_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          (parsed.is_master ||
            parsed.role === 'master' ||
            String(parsed.username || '').trim().toLowerCase() === 'master')
        ) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function getSelectedBotId() {
    const selectEl = document.getElementById('accountSelect');
    const fromSelect = selectEl && selectEl.value ? String(selectEl.value).trim() : '';
    const fromState =
      window.AppState && window.AppState.ACTIVE_BOT_ID
        ? String(window.AppState.ACTIVE_BOT_ID).trim()
        : '';
    return fromSelect || fromState || 'bot_utama';
  }

  function getSelectedAccountInfo(botId) {
    const accounts =
      window.AppState && Array.isArray(window.AppState.accountsCache)
        ? window.AppState.accountsCache
        : [];
    return accounts.find((a) => String(a.id) === String(botId)) || null;
  }

  function getSupabaseCreds() {
    const cfg = window.DASHBOARD_CONFIG || {};
    const state = window.AppState || {};
    const url = String(
      cfg.SUPABASE_URL ||
        state.DEFAULT_SUPABASE_URL ||
        localStorage.getItem('wa_sb_url') ||
        ''
    )
      .trim()
      .replace(/\/+$/, '');
    const key = String(
      cfg.SUPABASE_ANON_KEY ||
        state.DEFAULT_SUPABASE_ANON_KEY ||
        localStorage.getItem('wa_sb_anon_key') ||
        ''
    ).trim();
    return { url, key };
  }

  function parseBotIdsList(rawList) {
    if (Array.isArray(rawList)) return rawList.map(String).filter(Boolean);
    if (typeof rawList === 'string' && rawList.trim()) {
      try {
        const parsed = JSON.parse(rawList);
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
      } catch (_) {}
      return rawList.split(',').map((s) => s.trim()).filter(Boolean);
    }
    return [];
  }

  async function findHostedUserByBotId(botId) {
    const { url, key } = getSupabaseCreds();
    if (!url || !key || !botId) return null;

    const tables = ['wa_hosted_users', 'wa_user_profiles'];
    for (const table of tables) {
      try {
        const resp = await fetch(`${url}/rest/v1/${table}?select=*`, {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`
          }
        });
        if (!resp.ok) continue;
        const rows = await resp.json();
        if (!Array.isArray(rows)) continue;

        const matched = rows.find((u) => {
          const list = parseBotIdsList(u.bot_ids || u.bots);
          return list.includes(String(botId));
        });

        if (matched) {
          return { table, user: matched };
        }
      } catch (_) {}
    }
    return null;
  }

  function ensureProfileTabButtonVisible() {
    if (!isMasterModeActive()) return;
    document.querySelectorAll('[data-tab="tab-profile"]').forEach((btn) => {
      btn.classList.remove('hidden');
      btn.style.removeProperty('display');
    });
  }

  function renderMasterBanner(botId, acc, cfg, matchedUser) {
    const card = document.getElementById('profileAccountCard');
    if (!card) return;

    let banner = document.getElementById('masterSelectedBotProfileBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'masterSelectedBotProfileBanner';
      banner.className = 'info-banner';
      banner.style.marginBottom = '12px';
      banner.style.background = '#eff6ff';
      banner.style.borderColor = '#bfdbfe';
      banner.style.color = '#1e3a8a';
      const header = card.querySelector('.card-header');
      if (header && header.nextSibling) {
        card.insertBefore(banner, header.nextSibling);
      } else {
        card.prepend(banner);
      }
    }

    const displayName =
      (acc && (acc.name || acc.account_name)) ||
      (cfg && cfg.store_name) ||
      botId;

    const engine = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(botId) : 'wwebjs';
    const engineTag = engine === 'telegram_only' ? '[Telegram Only]' : '[3001|WWebJS]';

    const ownerInfo = matchedUser
      ? `Tertaut ke akun toko <strong>@${matchedUser.username}</strong> (${matchedUser.printing_name || displayName})`
      : 'Belum tertaut ke username toko khusus (menggunakan profil langsung akun WA ini)';

    banner.innerHTML =
      `👑 <strong>Mode Master — User Profile Akun WA Terpilih:</strong> <code>${botId}</code> (${displayName}) <code>${engineTag}</code><br/>` +
      `<span style="font-size:0.82rem;">${ownerInfo}</span>`;
  }

  async function loadBotSupabaseFields(botId, acc) {
    const badge = document.getElementById('profileActiveBotSbBadge');
    const urlInp = document.getElementById('botSpecificSbUrlInput');
    const anonInp = document.getElementById('botSpecificSbAnonInput');
    const svcInp = document.getElementById('botSpecificSbServiceInput');

    if (badge) {
      const label = acc && acc.name ? `${acc.name} (${botId})` : botId;
      badge.textContent = label;
    }

    if (typeof window.apiFetch !== 'function') return;

    try {
      const res = await window.apiFetch(`/api/bot-config?bot_id=${encodeURIComponent(botId)}`);
      if (res && res.ok) {
        if (urlInp) urlInp.value = res.supabase_url || '';
        if (anonInp) anonInp.value = res.supabase_anon_key || '';
        if (svcInp) svcInp.value = res.supabase_service_role_key || '';
      }
    } catch (_) {}
  }

  function renderMasterRegisteredBots(botId, acc, matchedUser) {
    const listEl = document.getElementById('profileRegisteredBotsList');
    if (!listEl) return;

    const allAccounts =
      window.AppState && Array.isArray(window.AppState.accountsCache)
        ? window.AppState.accountsCache
        : [];

    let botIds = matchedUser ? parseBotIdsList(matchedUser.bot_ids || matchedUser.bots) : [];
    if (!botIds.includes(String(botId))) {
      botIds.unshift(String(botId));
    }

    listEl.innerHTML = botIds
      .map((id) => {
        const info = allAccounts.find((a) => String(a.id) === String(id)) || (id === botId ? acc : null);
        const name = (info && (info.name || info.account_name)) || id;
        const status = (info && info.status) || 'disconnected';
        const isCurrent = String(id) === String(botId);
        const eng = typeof window.getAccountWaEngine === 'function' ? window.getAccountWaEngine(id) : 'wwebjs';
        const engTag = eng === 'telegram_only' ? '[Telegram Only]' : '[3001|WWebJS]';
        return (
          `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;background:${isCurrent ? '#f0fdf4' : '#fff'};">` +
          `<div><strong>${name}</strong> <code style="font-size:0.8rem;">(${id})</code> ` +
          `<span style="font-size:0.75rem;color:#0f766e;">${engTag}</span> ` +
          (isCurrent ? '<span class="sync-pill ok" style="margin-left:4px;">Sedang Dipilih</span>' : '') +
          `<div style="font-size:0.78rem;color:#64748b;">Status WA: ${status}</div></div>` +
          `<div style="display:flex;gap:6px;">` +
          (isCurrent
            ? `<button type="button" class="primary sm" onclick="connectAccountWithWwebjs('${id}')">🔗 Tautkan [3001|WWebJS]</button>`
            : `<button type="button" class="secondary sm" onclick="switchAccount('${id}')">Pilih Akun</button>`) +
          `</div></div>`
        );
      })
      .join('');
  }

  async function syncMasterSelectedBotProfile(forceBotId) {
    if (!isMasterModeActive()) return;

    ensureProfileTabButtonVisible();

    const botId = String(forceBotId || getSelectedBotId()).trim();
    const acc = getSelectedAccountInfo(botId);
    const cfg = (window.AppState && window.AppState.latestBotConfig) || {};

    const found = await findHostedUserByBotId(botId);
    const matchedUser = found ? found.user : null;
    window.__MASTER_MATCHED_HOSTED_USER__ = found;

    const badgeEl = document.getElementById('profileUsernameBadge');
    const domainEl = document.getElementById('profileDomainUrlText');
    const nameInp = document.getElementById('profilePrintingNameInput');
    const userInp = document.getElementById('profileUsernameInput');

    const effectiveUsername = matchedUser ? String(matchedUser.username || '').trim() : '';
    const effectivePrintingName =
      (matchedUser && matchedUser.printing_name) ||
      cfg.store_name ||
      (acc && (acc.name || acc.account_name)) ||
      botId;

    if (badgeEl) {
      badgeEl.textContent = effectiveUsername ? `@${effectiveUsername}` : `@master (${botId})`;
    }
    if (domainEl) {
      const slug = effectiveUsername || botId;
      domainEl.textContent = `https://autoreplywa.vercel.app/${slug}`;
    }
    if (nameInp && document.activeElement !== nameInp) {
      nameInp.value = effectivePrintingName;
    }
    if (userInp && document.activeElement !== userInp) {
      userInp.value = effectiveUsername;
    }

    renderMasterBanner(botId, acc, cfg, matchedUser);
    renderMasterRegisteredBots(botId, acc, matchedUser);
    await loadBotSupabaseFields(botId, acc);

    const tabProfileEl = document.getElementById('tab-profile');
    const sbCardEl = document.getElementById('profileBotSupabaseCard');
    if (tabProfileEl && !tabProfileEl.classList.contains('hidden') && sbCardEl) {
      sbCardEl.classList.remove('hidden');
    }

    lastSyncedProfileBotId = botId;
  }

  function installHooks() {
    bindMasterSecretInput('signupPrintingNameInput');
    bindMasterSecretInput('profilePrintingNameInput');

    if (typeof window.handleHostedSignup === 'function' && !window.handleHostedSignup.__masterSecretWrapped) {
      const origSignup = window.handleHostedSignup;
      const wrappedSignup = function (event) {
        const nameInp = document.getElementById('signupPrintingNameInput');
        if (nameInp && isMasterSecretMatch(nameInp.value)) {
          if (event && typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          triggerAutoMasterMode(nameInp);
          return;
        }
        return origSignup.apply(this, arguments);
      };
      wrappedSignup.__masterSecretWrapped = true;
      window.handleHostedSignup = wrappedSignup;
    }

    ensureProfileTabButtonVisible();

    if (typeof window.switchTab === 'function' && !window.switchTab.__masterProfileWrapped) {
      const origSwitchTab = window.switchTab;
      const wrappedSwitchTab = function (tabId) {
        const res = origSwitchTab.apply(this, arguments);
        if (tabId === 'tab-profile' && isMasterModeActive()) {
          syncMasterSelectedBotProfile();
        }
        return res;
      };
      wrappedSwitchTab.__masterProfileWrapped = true;
      window.switchTab = wrappedSwitchTab;
    }

    if (typeof window.switchAccount === 'function' && !window.switchAccount.__masterProfileWrapped) {
      const origSwitchAccount = window.switchAccount;
      const wrappedSwitchAccount = async function (botId) {
        const res = await origSwitchAccount.apply(this, arguments);
        if (typeof window.updateEngineControlBar === 'function') {
          window.updateEngineControlBar();
        }
        if (isMasterModeActive()) {
          await syncMasterSelectedBotProfile(botId);
        }
        return res;
      };
      wrappedSwitchAccount.__masterProfileWrapped = true;
      window.switchAccount = wrappedSwitchAccount;
    }

    if (typeof window.saveBotSpecificSupabaseConfig === 'function' && !window.saveBotSpecificSupabaseConfig.__masterProfileWrapped) {
      const origSaveBotSupabase = window.saveBotSpecificSupabaseConfig;
      const wrappedSaveBotSupabase = async function () {
        if (!isMasterModeActive()) {
          return origSaveBotSupabase.apply(this, arguments);
        }

        const botId = getSelectedBotId();
        if (!botId || botId === '__unassigned__') {
          alert('Pilih atau buat akun WA terlebih dahulu sebelum mengatur Supabase.');
          return;
        }

        const sbUrl = String(document.getElementById('botSpecificSbUrlInput')?.value || '')
          .trim()
          .replace(/\/+$/, '');
        const sbAnon = String(document.getElementById('botSpecificSbAnonInput')?.value || '').trim();
        const sbSvc = String(document.getElementById('botSpecificSbServiceInput')?.value || '').trim();

        const matched = window.__MASTER_MATCHED_HOSTED_USER__;
        const storeBotIds = matched && matched.user ? parseBotIdsList(matched.user.bot_ids || matched.user.bots) : [];
        const mainBotId = storeBotIds.length > 0 ? storeBotIds[0] : (botId === 'bot_utama' ? 'bot_utama' : '');
        const isStoreMainBot = Boolean(mainBotId) && mainBotId === botId;

        try {
          if (typeof window.apiFetch !== 'function') {
            throw new Error('Fungsi apiFetch tidak tersedia.');
          }

          await window.apiFetch('/api/bot-config', {
            method: 'POST',
            body: JSON.stringify({
              bot_id: botId,
              main_bot_id: mainBotId,
              is_store_main_bot: isStoreMainBot,
              store_bot_ids: storeBotIds,
              supabase_url: sbUrl,
              supabase_anon_key: sbAnon,
              supabase_service_role_key: sbSvc
            })
          });

          await loadBotSupabaseFields(botId, getSelectedAccountInfo(botId));
          if (typeof window.pollState === 'function') {
            await window.pollState(true);
          }
          alert(`✅ Konfigurasi Supabase untuk akun WA "${botId}" berhasil disimpan.`);
        } catch (err) {
          alert(`Gagal menyimpan konfigurasi Supabase akun WA: ${err.message}`);
        }
      };
      wrappedSaveBotSupabase.__masterProfileWrapped = true;
      window.saveBotSpecificSupabaseConfig = wrappedSaveBotSupabase;
    }

    if (typeof window.saveUserProfileChanges === 'function' && !window.saveUserProfileChanges.__masterProfileWrapped) {
      const origSaveProfile = window.saveUserProfileChanges;
      const wrappedSaveProfile = async function () {
        const nameInp = document.getElementById('profilePrintingNameInput');
        if (nameInp && isMasterSecretMatch(nameInp.value)) {
          triggerAutoMasterMode(nameInp);
          return;
        }

        if (!isMasterModeActive()) {
          return origSaveProfile.apply(this, arguments);
        }

        const botId = getSelectedBotId();
        const printingName = String(nameInp?.value || '').trim();
        const username = String(document.getElementById('profileUsernameInput')?.value || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, '');

        if (!printingName) {
          alert('Nama percetakan wajib diisi.');
          return;
        }

        try {
          if (typeof window.apiFetch === 'function') {
            await window.apiFetch('/api/config', {
              method: 'POST',
              body: JSON.stringify({
                bot_id: botId,
                name: printingName,
                account_name: printingName,
                store_name: printingName
              })
            });
          }

          const matched = window.__MASTER_MATCHED_HOSTED_USER__;
          const { url, key } = getSupabaseCreds();
          if (matched && matched.user && url && key) {
            const patchBody = { printing_name: printingName };
            if (username) patchBody.username = username;
            await fetch(`${url}/rest/v1/${matched.table}?id=eq.${encodeURIComponent(matched.user.id)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                apikey: key,
                Authorization: `Bearer ${key}`,
                Prefer: 'return=minimal'
              },
              body: JSON.stringify(patchBody)
            });
          }

          if (typeof window.pollState === 'function') {
            await window.pollState(true);
          }
          await syncMasterSelectedBotProfile(botId);
          alert(`✅ Profil untuk akun WA "${botId}" berhasil disimpan.`);
        } catch (err) {
          alert(`Gagal menyimpan profil akun WA: ${err.message}`);
        }
      };
      wrappedSaveProfile.__masterProfileWrapped = true;
      window.saveUserProfileChanges = wrappedSaveProfile;
    }

    if (typeof window.linkExistingBotToCurrentUser === 'function' && !window.linkExistingBotToCurrentUser.__masterProfileWrapped) {
      const origLinkBot = window.linkExistingBotToCurrentUser;
      const wrappedLinkBot = async function () {
        if (!isMasterModeActive()) {
          return origLinkBot.apply(this, arguments);
        }

        const matched = window.__MASTER_MATCHED_HOSTED_USER__;
        const newBotId = String(document.getElementById('profileLinkBotIdInput')?.value || '').trim();
        if (!newBotId) {
          alert('Masukkan ID akun WA yang ingin ditautkan.');
          return;
        }
        if (!matched || !matched.user) {
          alert('Akun WA saat ini belum tertaut ke profil username toko di Supabase. Buat akun toko terlebih dahulu atau pilih akun WA yang sudah tertaut ke profil toko.');
          return;
        }

        const { url, key } = getSupabaseCreds();
        const currentList = parseBotIdsList(matched.user.bot_ids || matched.user.bots);
        if (!currentList.includes(newBotId)) {
          currentList.push(newBotId);
        }

        try {
          await fetch(`${url}/rest/v1/${matched.table}?id=eq.${encodeURIComponent(matched.user.id)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              apikey: key,
              Authorization: `Bearer ${key}`,
              Prefer: 'return=minimal'
            },
            body: JSON.stringify({ bot_ids: currentList })
          });
          const inp = document.getElementById('profileLinkBotIdInput');
          if (inp) inp.value = '';
          await syncMasterSelectedBotProfile(getSelectedBotId());
          alert(`✅ Akun WA "${newBotId}" berhasil ditautkan ke @${matched.user.username}.`);
        } catch (err) {
          alert(`Gagal menautkan akun WA: ${err.message}`);
        }
      };
      wrappedLinkBot.__masterProfileWrapped = true;
      window.linkExistingBotToCurrentUser = wrappedLinkBot;
    }

    const selectEl = document.getElementById('accountSelect');
    if (selectEl && !selectEl.__masterProfileListener) {
      selectEl.__masterProfileListener = true;
      selectEl.addEventListener('change', (e) => {
        if (isMasterModeActive()) {
          syncMasterSelectedBotProfile(e.target.value);
        }
      });
    }
  }

  installHooks();

  document.addEventListener('DOMContentLoaded', () => {
    installHooks();
    if (isMasterModeActive()) {
      syncMasterSelectedBotProfile();
    }
  });

  setInterval(() => {
    installHooks();
    if (!isMasterModeActive()) return;
    const currentBotId = getSelectedBotId();
    if (currentBotId && currentBotId !== lastSyncedProfileBotId) {
      syncMasterSelectedBotProfile(currentBotId);
    }
  }, 1000);

  window.syncMasterSelectedBotProfile = syncMasterSelectedBotProfile;
})();