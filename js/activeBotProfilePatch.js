// ============================================================================
// MASTER MODE: SINKRONISASI TAB USER PROFILE SESUAI AKUN WA YANG DIPILIH
// ============================================================================
(function () {
  const MASTER_SESSION_KEY = 'wa_hosted_master_all_accounts_v1';
  const HOSTED_SESSION_KEY = 'wa_hosted_auth_session_v1';
  let lastSyncedProfileBotId = '';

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
          let list = u.bot_ids || u.bots || [];
          if (typeof list === 'string') {
            try {
              list = JSON.parse(list);
            } catch (_) {
              list = list.split(',').map((s) => s.trim()).filter(Boolean);
            }
          }
          return Array.isArray(list) && list.map(String).includes(String(botId));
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

    const ownerInfo = matchedUser
      ? `Tertaut ke akun toko <strong>@${matchedUser.username}</strong> (${matchedUser.printing_name || displayName})`
      : 'Belum tertaut ke username toko khusus (menggunakan profil langsung akun WA ini)';

    banner.innerHTML =
      `👑 <strong>Mode Master — User Profile Akun WA Terpilih:</strong> <code>${botId}</code> (${displayName})<br/>` +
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

    let botIds = [];
    if (matchedUser) {
      let rawList = matchedUser.bot_ids || matchedUser.bots || [];
      if (typeof rawList === 'string') {
        try {
          rawList = JSON.parse(rawList);
        } catch (_) {
          rawList = rawList.split(',').map((s) => s.trim()).filter(Boolean);
        }
      }
      if (Array.isArray(rawList)) botIds = rawList.map(String);
    }
    if (!botIds.includes(String(botId))) {
      botIds.unshift(String(botId));
    }

    listEl.innerHTML = botIds
      .map((id) => {
        const info = allAccounts.find((a) => String(a.id) === String(id)) || (id === botId ? acc : null);
        const name = (info && (info.name || info.account_name)) || id;
        const status = (info && info.status) || 'disconnected';
        const isCurrent = String(id) === String(botId);
        return (
          `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;background:${isCurrent ? '#f0fdf4' : '#fff'};">` +
          `<div><strong>${name}</strong> <code style="font-size:0.8rem;">(${id})</code> ` +
          (isCurrent ? '<span class="sync-pill ok" style="margin-left:4px;">Sedang Dipilih</span>' : '') +
          `<div style="font-size:0.78rem;color:#64748b;">Status WA: ${status}</div></div>` +
          (!isCurrent
            ? `<button type="button" class="secondary sm" onclick="switchAccount('${id}')">Pilih Akun</button>`
            : '') +
          `</div>`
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

    // Saat tab-profile aktif di Mode Master, tampilkan kartu Supabase Akun WA secara langsung agar mudah diedit
    const tabProfileEl = document.getElementById('tab-profile');
    const sbCardEl = document.getElementById('profileBotSupabaseCard');
    if (tabProfileEl && !tabProfileEl.classList.contains('hidden') && sbCardEl) {
      sbCardEl.classList.remove('hidden');
    }

    lastSyncedProfileBotId = botId;
  }

  function installHooks() {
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
        if (isMasterModeActive()) {
          await syncMasterSelectedBotProfile(botId);
        }
        return res;
      };
      wrappedSwitchAccount.__masterProfileWrapped = true;
      window.switchAccount = wrappedSwitchAccount;
    }

    if (typeof window.saveUserProfileChanges === 'function' && !window.saveUserProfileChanges.__masterProfileWrapped) {
      const origSaveProfile = window.saveUserProfileChanges;
      const wrappedSaveProfile = async function () {
        if (!isMasterModeActive()) {
          return origSaveProfile.apply(this, arguments);
        }

        const botId = getSelectedBotId();
        const printingName = String(document.getElementById('profilePrintingNameInput')?.value || '').trim();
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
          alert(`Profil untuk akun WA "${botId}" berhasil disimpan.`);
        } catch (err) {
          alert(`Gagal menyimpan profil akun WA: ${err.message}`);
        }
      };
      wrappedSaveProfile.__masterProfileWrapped = true;
      window.saveUserProfileChanges = wrappedSaveProfile;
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

  document.addEventListener('DOMContentLoaded', () => {
    installHooks();
    if (isMasterModeActive()) {
      syncMasterSelectedBotProfile();
    }
  });

  setInterval(() => {
    if (!isMasterModeActive()) return;
    installHooks();
    const currentBotId = getSelectedBotId();
    if (currentBotId && currentBotId !== lastSyncedProfileBotId) {
      syncMasterSelectedBotProfile(currentBotId);
    }
  }, 1500);

  window.syncMasterSelectedBotProfile = syncMasterSelectedBotProfile;
})();
