function populateGroupSettingsForm(cfg, force = false) {
  try { const gp = typeof cfg?.group_policies === 'string' ? JSON.parse(cfg.group_policies) : (cfg?.group_policies || cfg?.group_policies_json); if (gp && typeof gp === 'object') window.currentGroupPolicies = gp; } catch (_) {}
  if (!cfg || typeof cfg !== 'object') return;
  const a = document.activeElement;
  const t = document.getElementById('tab-groups');
  if (!force && t && a && t.contains(a)) return;
  const el = document.getElementById('allowGroupReplyCheckbox');
  if (el) el.checked = Number(cfg.allow_group_reply) === 1 || cfg.allow_group_reply === true;
  const px = document.getElementById('groupTriggerPrefixInput');
  if (px) px.value = cfg.group_trigger_prefix !== undefined ? String(cfg.group_trigger_prefix || '') : '!bot, /ai';
}

async function saveGroupReplySettings() {
  const el = document.getElementById('allowGroupReplyCheckbox');
  const px = document.getElementById('groupTriggerPrefixInput');
  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        allow_group_reply: el && el.checked ? 1 : 0,
        group_trigger_prefix: px ? px.value.trim() : ''
      })
    });
    alert('Pengaturan balasan grup tersimpan.');
    if (typeof window.pollState === 'function') await window.pollState(true);
  } catch (e) {
    alert('Gagal simpan: ' + e.message);
  }
}

function populateWaGroupsSelect() {
  if (typeof renderWaWhitelistGroupsChecklist === 'function') {
    renderWaWhitelistGroupsChecklist();
  }
}

async function refreshWaGroups(silent = false) {
  const botId = window.AppState.ACTIVE_BOT_ID;
  try {
    let r;
    try {
      r = await apiFetch('/api/groups/sync', {
        method: 'POST',
        body: JSON.stringify({ bot_id: botId })
      });
    } catch (_) {
      r = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/groups');
    }
    const gs = Array.isArray(r) ? r : Array.isArray(r?.groups) ? r.groups : [];
    window.AppState.waGroupsCache = gs; window.latestWaGroups = gs;
    populateWaGroupsSelect();
    if (!silent) {
      alert(gs.length > 0
        ? 'Daftar grup diperbarui (' + gs.length + ' grup).'
        : 'Belum ada grup ditemukan dari sesi WA akun ini. Pastikan WhatsApp sudah terhubung atau masukkan ID Grup secara manual.');
    }
  } catch (e) {
    populateWaGroupsSelect();
    if (!silent) alert('Gagal memuat grup: ' + e.message);
  }
}

function ensureWaGroupsLoaded() {
  populateWaGroupsSelect();
  if (!Array.isArray(window.AppState.waGroupsCache) || !window.AppState.waGroupsCache.length) {
    refreshWaGroups(true);
  }
}

Object.assign(window, {
  populateGroupSettingsForm,
  saveGroupReplySettings,
  populateWaGroupsSelect,
  refreshWaGroups,
  ensureWaGroupsLoaded
});
// === GROUP_TAB_STRICT_VISIBILITY_START ===
function isGroupTabSelected() {
  if (document.documentElement.classList.contains('ui-mode-basic') ||
      (document.body && document.body.classList.contains('ui-mode-basic'))) {
    return false;
  }
  const stateTab = String(window.AppState?.ACTIVE_TAB || '').trim();
  if (stateTab) {
    return stateTab === 'tab-groups';
  }
  const tabGroups = document.getElementById('tab-groups');
  return Boolean(tabGroups && tabGroups.classList.contains('active') && !tabGroups.classList.contains('hidden'));
}

function syncGroupTabVisibility() {
  const active = isGroupTabSelected();
  const tabGroups = document.getElementById('tab-groups');
  const replyCard = document.getElementById('groupReplySettingsCard');

  if (tabGroups) {
    tabGroups.classList.remove('gf-active-tab');
    tabGroups.classList.toggle('active', active);
    tabGroups.classList.toggle('hidden', !active);
    if (active) {
      tabGroups.removeAttribute('hidden');
      tabGroups.style.removeProperty('display');
    } else {
      tabGroups.style.setProperty('display', 'none', 'important');
    }
  }

  if (replyCard) {
    if (tabGroups && replyCard.parentElement !== tabGroups) {
      tabGroups.insertBefore(replyCard, tabGroups.firstChild);
    }
    replyCard.classList.remove('hidden', 'gf-hidden-by-tab');
    replyCard.removeAttribute('hidden');
    replyCard.style.removeProperty('display');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  syncGroupTabVisibility();
  setTimeout(syncGroupTabVisibility, 80);
});

document.addEventListener('click', (ev) => {
  const trigger = ev.target && ev.target.closest
    ? ev.target.closest('[data-tab], [data-fn-tab], .tab-btn, .fonnte-nav-item, .basic-subnav-btn, .ui-mode-btn')
    : null;
  if (!trigger) return;
  setTimeout(syncGroupTabVisibility, 0);
  setTimeout(syncGroupTabVisibility, 60);
});

window.isGroupTabSelected = isGroupTabSelected;
window.syncGroupTabVisibility = syncGroupTabVisibility;
// === GROUP_TAB_STRICT_VISIBILITY_END ===

// === TELEGRAM_GROUP_INTEGRATION_START ===
function updateTelegramStatusBadge() {
  const enabledEl = document.getElementById('telegramEnabledCheckbox');
  const replaceEl = document.getElementById('telegramReplaceWaGroupCheckbox');
  const badgeEl = document.getElementById('telegramStatusBadge');
  const navBadgeEl = document.getElementById('fnBadgeTelegram');

  const isEnabled = Boolean(enabledEl && enabledEl.checked);
  const isReplacingWa = Boolean(replaceEl && replaceEl.checked);

  if (badgeEl) {
    if (isEnabled && isReplacingWa) {
      badgeEl.className = 'sync-pill ok';
      badgeEl.textContent = 'Aktif • Pengganti Grup WA';
    } else if (isEnabled) {
      badgeEl.className = 'sync-pill ai';
      badgeEl.textContent = 'Aktif • Mode Paralel';
    } else {
      badgeEl.className = 'sync-pill neutral';
      badgeEl.textContent = 'Nonaktif';
    }
  }

  if (navBadgeEl) {
    navBadgeEl.className = isEnabled ? 'fonnte-nav-badge' : 'fonnte-nav-badge neutral';
    navBadgeEl.textContent = isEnabled ? 'ON' : 'OFF';
  }
}

function toggleTelegramTokenVisibility() {
  const input = document.getElementById('telegramBotTokenInput');
  const btn = document.getElementById('btnToggleTelegramToken');
  if (!input) return;
  const nextType = input.type === 'password' ? 'text' : 'password';
  input.type = nextType;
  if (btn) {
    btn.textContent = nextType === 'password' ? '👁️' : '🙈';
  }
}

function populateTelegramSettingsForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  const card = document.getElementById('telegramGroupCard');
  const activeEl = document.activeElement;
  if (!force && card && activeEl && card.contains(activeEl)) {
    updateTelegramStatusBadge();
    return;
  }

  const botLabelEl = document.getElementById('telegramCardBotLabel');
  if (botLabelEl) {
    botLabelEl.textContent = String(window.AppState?.ACTIVE_BOT_ID || cfg.bot_id || cfg.id || 'bot_utama').trim();
  }

  const enabledEl = document.getElementById('telegramEnabledCheckbox');
  const replaceEl = document.getElementById('telegramReplaceWaGroupCheckbox');
  const tokenEl = document.getElementById('telegramBotTokenInput');
  const chatIdEl = document.getElementById('telegramChatIdInput');
  const escChatIdEl = document.getElementById('telegramEscalationChatIdInput');
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');

  if (enabledEl) {
    enabledEl.checked = Number(cfg.telegram_enabled ?? cfg.tg_enabled ?? 0) === 1 || cfg.telegram_enabled === true;
  }
  if (replaceEl) {
    replaceEl.checked = true;
  }
  const nextToken = cfg.telegram_bot_token ?? cfg.tg_bot_token;
  if (tokenEl && (force || nextToken !== undefined)) {
    tokenEl.value = String(nextToken || '');
  }
  const nextChatId = cfg.telegram_chat_id ?? cfg.telegram_admin_chat_id ?? cfg.tg_chat_id;
  if (chatIdEl && (force || nextChatId !== undefined)) {
    chatIdEl.value = String(nextChatId || '');
  }
  const nextEscId = cfg.telegram_escalation_chat_id ?? cfg.tg_escalation_chat_id;
  if (escChatIdEl && (force || nextEscId !== undefined)) {
    escChatIdEl.value = String(nextEscId || '');
  }
  if (adminIdsEl && (force || cfg.telegram_admin_ids !== undefined)) {
    if (Array.isArray(cfg.telegram_admin_ids)) {
      adminIdsEl.value = cfg.telegram_admin_ids.join(', ');
    } else {
      adminIdsEl.value = String(cfg.telegram_admin_ids || '');
    }
  }

  updateTelegramStatusBadge();
}

function showTelegramFeedback(message, isError = false) {
  const box = document.getElementById('telegramTestFeedbackBox');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
  box.style.background = isError ? '#fef2f2' : '#ecfdf5';
  box.style.border = isError ? '1px solid #fecaca' : '1px solid #a7f3d0';
  box.style.color = isError ? '#b91c1c' : '#065f46';
}

async function saveTelegramSettings() {
  const botId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  const enabledEl = document.getElementById('telegramEnabledCheckbox');
  const replaceEl = document.getElementById('telegramReplaceWaGroupCheckbox');
  const tokenEl = document.getElementById('telegramBotTokenInput');
  const chatIdEl = document.getElementById('telegramChatIdInput');
  const escChatIdEl = document.getElementById('telegramEscalationChatIdInput');
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');
  const saveBtn = document.getElementById('btnSaveTelegramSettings');

  const telegramEnabled = enabledEl && enabledEl.checked ? 1 : 0;
  const telegramReplaceWaGroup = replaceEl && replaceEl.checked ? 1 : 0;
  const telegramBotToken = tokenEl ? tokenEl.value.trim() : '';
  const telegramChatId = chatIdEl ? chatIdEl.value.trim() : '';
  const telegramEscalationChatId = escChatIdEl ? escChatIdEl.value.trim() : '';
  const telegramAdminIds = adminIdsEl
    ? adminIdsEl.value
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ')
    : '';

  if (telegramEnabled && !telegramBotToken) {
    alert('Masukkan Token Bot Telegram terlebih dahulu sebelum mengaktifkan Bot Telegram.');
    if (tokenEl) tokenEl.focus();
    return;
  }

  if (saveBtn) saveBtn.disabled = true;
  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: botId,
        telegram_enabled: telegramEnabled,
        telegram_replace_wa_group: telegramReplaceWaGroup,
        telegram_bot_token: telegramBotToken,
        telegram_chat_id: telegramChatId,
        telegram_admin_chat_id: telegramChatId,
        telegram_escalation_chat_id: telegramEscalationChatId,
        telegram_admin_ids: telegramAdminIds
      })
    });

    if (window.AppState?.latestBotConfig && typeof window.AppState.latestBotConfig === 'object') {
      Object.assign(window.AppState.latestBotConfig, {
        telegram_enabled: telegramEnabled,
        telegram_replace_wa_group: telegramReplaceWaGroup,
        telegram_bot_token: telegramBotToken,
        telegram_chat_id: telegramChatId,
        telegram_admin_chat_id: telegramChatId,
        telegram_escalation_chat_id: telegramEscalationChatId,
        telegram_admin_ids: telegramAdminIds
      });
    }

    updateTelegramStatusBadge();
    showTelegramFeedback('✅ Pengaturan Integrasi Grup Telegram berhasil disimpan.', false);
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    showTelegramFeedback('❌ Gagal menyimpan pengaturan Telegram: ' + err.message, true);
    alert('Gagal menyimpan pengaturan Telegram: ' + err.message);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function testTelegramSend() {
  const botId = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  const enabledEl = document.getElementById('telegramEnabledCheckbox');
  const replaceEl = document.getElementById('telegramReplaceWaGroupCheckbox');
  const tokenEl = document.getElementById('telegramBotTokenInput');
  const chatIdEl = document.getElementById('telegramChatIdInput');
  const escChatIdEl = document.getElementById('telegramEscalationChatIdInput');
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');
  const testBtn = document.getElementById('btnTestTelegramSend');

  const telegramBotToken = tokenEl ? tokenEl.value.trim() : '';
  const telegramChatId = chatIdEl ? chatIdEl.value.trim() : '';
  const telegramEscalationChatId = escChatIdEl ? escChatIdEl.value.trim() : '';
  const telegramAdminIds = adminIdsEl ? adminIdsEl.value.trim() : '';

  if (!telegramBotToken) {
    alert('Isi Token Bot Telegram terlebih dahulu untuk melakukan tes pengiriman.');
    if (tokenEl) tokenEl.focus();
    return;
  }
  if (!telegramChatId && !telegramEscalationChatId && !telegramAdminIds) {
    alert('Isi Chat ID Grup Telegram, Chat ID Eskalasi, atau ID User Admin Telegram sebagai tujuan tes pengiriman.');
    if (chatIdEl) chatIdEl.focus();
    return;
  }

  const origLabel = testBtn ? testBtn.textContent : '📨 Tes Kirim ke Telegram';
  if (testBtn) {
    testBtn.disabled = true;
    testBtn.textContent = '⏳ Mengirim Tes...';
  }

  try {
    const res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/test', {
      method: 'POST',
      timeoutMs: 20000,
      body: JSON.stringify({
        bot_id: botId,
        telegram_enabled: enabledEl && enabledEl.checked ? 1 : 0,
        telegram_replace_wa_group: 1,
        telegram_bot_token: telegramBotToken,
        telegram_chat_id: telegramChatId,
        telegram_escalation_chat_id: telegramEscalationChatId,
        telegram_admin_ids: telegramAdminIds,
        message: '✅ Tes koneksi Integrasi Grup Telegram dari Dashboard berhasil!'
      })
    });

    const successMsg = res?.message || '✅ Pesan tes berhasil dikirim ke Telegram!';
    showTelegramFeedback(successMsg, false);
  } catch (err) {
    const errMsg = '❌ Tes kirim ke Telegram gagal: ' + err.message;
    showTelegramFeedback(errMsg, true);
    alert(errMsg);
  } finally {
    if (testBtn) {
      testBtn.disabled = false;
      testBtn.textContent = origLabel;
    }
  }
}

function applyGroupTabSingleCardIsolation() {
  const active = typeof isGroupTabSelected === 'function'
    ? isGroupTabSelected()
    : (window.AppState?.ACTIVE_TAB === 'tab-groups');
  const ids = ['unifiedGroupSettingsCard', 'groupReplySettingsCard', 'telegramGroupCard', 'waExcludedGroupsCard', 'waResiGroupsCard'];
  const storedId = 'unifiedGroupSettingsCard';
  const validId = 'unifiedGroupSettingsCard';
  for (const cid of ids) {
    const el = document.getElementById(cid);
    if (!el) continue;
    const show = active && cid === validId;
    el.classList.toggle('hidden', !show);
    el.classList.toggle('gf-hidden-by-tab', !show);
    if (show) {
      el.removeAttribute('hidden');
      el.style.removeProperty('display');
      el.style.removeProperty('pointer-events');
      el.style.removeProperty('opacity');
    } else {
      el.style.setProperty('display', 'none', 'important');
    }
  }
}

function syncTelegramCardVisibility() {
  const tabGroups = document.getElementById('tab-groups');
  const replyCard = document.getElementById('groupReplySettingsCard');
  const telegramCard = document.getElementById('telegramGroupCard');

  if (telegramCard && tabGroups && telegramCard.parentElement !== tabGroups) {
    if (replyCard && replyCard.parentElement === tabGroups && replyCard.nextSibling) {
      tabGroups.insertBefore(telegramCard, replyCard.nextSibling);
    } else {
      tabGroups.appendChild(telegramCard);
    }
  }

  document.querySelectorAll('#featureSidebarList [data-tg-sidebar-btn="1"]').forEach((b) => b.remove());
  applyGroupTabSingleCardIsolation();
  updateTelegramStatusBadge();
}

(function wrapGroupTabVisibilityForTelegram() {
  const origSyncGroup = window.syncGroupTabVisibility;
  if (typeof origSyncGroup === 'function' && !origSyncGroup.__telegramWrapped) {
    const wrapped = function syncedGroupAndTelegramVisibility() {
      const res = origSyncGroup.apply(this, arguments);
      syncTelegramCardVisibility();
      return res;
    };
    wrapped.__telegramWrapped = true;
    window.syncGroupTabVisibility = wrapped;
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  if (window.AppState?.latestBotConfig) {
    populateTelegramSettingsForm(window.AppState.latestBotConfig, true);
  }
  syncTelegramCardVisibility();
  setTimeout(syncTelegramCardVisibility, 120);
});

Object.assign(window, {
  updateTelegramStatusBadge,
  toggleTelegramTokenVisibility,
  populateTelegramSettingsForm,
  saveTelegramSettings,
  testTelegramSend,
  applyGroupTabSingleCardIsolation,
  syncTelegramCardVisibility
});

// === TELEGRAM_DETECTED_GROUPS_UI_START ===
(function () {
  let _tgDetectedGroupsCache = [];
  let _tgDetectedGroupsBotId = '';
  let _tgDetectedLastAutoFetchAt = 0;
  let _tgDetectedLoading = false;

  function escTgHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function getTgActiveBotId() {
    return String(window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim() || 'bot_utama';
  }

  function bindDetectedListActions(listEl) {
    if (!listEl || listEl.dataset.tgActionsBound === '1') return;
    listEl.dataset.tgActionsBound = '1';
    listEl.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-tg-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-tg-action') || '';
      const cid = btn.getAttribute('data-tg-chat-id') || '';
      if (!/^-\d+$/.test(cid)) return;

      if (action === 'use-main') {
        const el = document.getElementById('telegramChatIdInput');
        if (el) {
          el.value = cid;
          el.focus();
        }
        renderDetectedTelegramGroups(_tgDetectedGroupsCache);
        if (typeof showTelegramFeedback === 'function') {
          showTelegramFeedback('Chat ID Grup Utama diisi ke ' + cid + '. Klik "Simpan Pengaturan Telegram" untuk menyimpan.', false);
        }
      } else if (action === 'use-esc') {
        const el = document.getElementById('telegramEscalationChatIdInput');
        if (el) {
          el.value = cid;
          el.focus();
        }
        renderDetectedTelegramGroups(_tgDetectedGroupsCache);
        if (typeof showTelegramFeedback === 'function') {
          showTelegramFeedback('Chat ID Eskalasi diisi ke ' + cid + '. Klik "Simpan Pengaturan Telegram" untuk menyimpan.', false);
        }
      } else if (action === 'remove') {
        const row = _tgDetectedGroupsCache.find((g) => String(g.chat_id) === cid);
        const label = row && row.title ? row.title + ' (' + cid + ')' : cid;
        if (!confirm('Hapus grup "' + label + '" dari daftar deteksi? (Tidak mengeluarkan bot dari grup Telegram.)')) return;
        const botId = getTgActiveBotId();
        try {
          await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/groups/' + encodeURIComponent(cid), {
            method: 'DELETE'
          });
          _tgDetectedGroupsCache = _tgDetectedGroupsCache.filter((g) => String(g.chat_id) !== cid);
          renderDetectedTelegramGroups(_tgDetectedGroupsCache);
        } catch (err) {
          alert('Gagal menghapus grup dari daftar: ' + err.message);
        }
      }
    });
  }

  function renderDetectedTelegramGroups(groups) {
    _tgDetectedGroupsCache = Array.isArray(groups) ? groups : [];
    const listEl = document.getElementById('tgDetectedGroupsList');
    const badgeEl = document.getElementById('tgDetectedGroupsCountBadge');
    if (badgeEl) {
      badgeEl.textContent = _tgDetectedGroupsCache.length + ' Grup';
      badgeEl.className = 'sync-pill ' + (_tgDetectedGroupsCache.length > 0 ? 'ok' : 'neutral');
    }
    if (!listEl) return;
    bindDetectedListActions(listEl);

    if (_tgDetectedGroupsCache.length === 0) {
      listEl.innerHTML = '<div style="font-size:0.82rem;color:#64748b;">Belum ada grup terdeteksi untuk akun ini. Undang bot ke grup atau kirim 1 pesan (mis. <code>/id</code>) di grup lama, lalu klik <strong>Segarkan Daftar</strong>.</div>';
      return;
    }

    const mainVal = String(document.getElementById('telegramChatIdInput')?.value || '').trim();
    const escVal = String(document.getElementById('telegramEscalationChatIdInput')?.value || '').trim();

    listEl.innerHTML = _tgDetectedGroupsCache.map((g) => {
      const cid = String(g.chat_id || '').trim();
      const title = escTgHtml(g.title || '(Tanpa Nama Grup)');
      const ctype = String(g.chat_type || 'group').toLowerCase();
      const typeLabel = ctype === 'supergroup' ? 'Supergroup' : (ctype === 'channel' ? 'Channel' : 'Grup');
      const isMain = mainVal && cid === mainVal;
      const isEsc = escVal && cid === escVal;
      const isLeft = Number(g.is_active) === 0 || g.bot_status === 'left' || g.bot_status === 'kicked';

      const badges = [
        '<span style="font-size:0.7rem;background:#e2e8f0;color:#334155;padding:1px 6px;border-radius:999px;">' + typeLabel + '</span>'
      ];
      if (isMain) badges.push('<span style="font-size:0.7rem;background:#dcfce7;color:#166534;border:1px solid #86efac;padding:1px 6px;border-radius:999px;font-weight:700;">Grup Utama</span>');
      if (isEsc) badges.push('<span style="font-size:0.7rem;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;padding:1px 6px;border-radius:999px;font-weight:700;">Eskalasi</span>');
      if (isLeft) badges.push('<span style="font-size:0.7rem;background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;padding:1px 6px;border-radius:999px;">Bot Keluar</span>');

      return (
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;">' +
          '<div style="min-width:180px;">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<strong style="font-size:0.86rem;color:#0f172a;">' + title + '</strong>' +
              badges.join('') +
            '</div>' +
            '<div style="font-size:0.76rem;color:#64748b;margin-top:2px;">ID: <code>' + escTgHtml(cid) + '</code>' + (g.username ? ' · @' + escTgHtml(g.username) : '') + '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<button type="button" class="' + (isMain ? 'success' : 'secondary') + ' sm" data-tg-action="use-main" data-tg-chat-id="' + escTgHtml(cid) + '">' + (isMain ? '✓ Utama' : 'Pakai: Utama') + '</button>' +
            '<button type="button" class="' + (isEsc ? 'primary' : 'secondary') + ' sm" data-tg-action="use-esc" data-tg-chat-id="' + escTgHtml(cid) + '">' + (isEsc ? '✓ Eskalasi' : 'Pakai: Eskalasi') + '</button>' +
            '<button type="button" class="secondary sm" data-tg-action="remove" data-tg-chat-id="' + escTgHtml(cid) + '" title="Hapus dari daftar deteksi">✕</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  async function refreshDetectedTelegramGroups(forceSync = false) {
    if (_tgDetectedLoading && !forceSync) return;
    const botId = getTgActiveBotId();
    const btn = document.getElementById('btnRefreshTgDetectedGroups');
    const listEl = document.getElementById('tgDetectedGroupsList');
    _tgDetectedGroupsBotId = botId;
    _tgDetectedLastAutoFetchAt = Date.now();
    _tgDetectedLoading = true;
    const origBtnText = btn ? btn.textContent : '';
    if (btn && forceSync) {
      btn.disabled = true;
      btn.textContent = '⏳ Menyegarkan...';
    }
    try {
      let res;
      if (forceSync) {
        const token = String(document.getElementById('telegramBotTokenInput')?.value || '').trim();
        const mainId = String(document.getElementById('telegramChatIdInput')?.value || '').trim();
        const escId = String(document.getElementById('telegramEscalationChatIdInput')?.value || '').trim();
        res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/groups/sync', {
          method: 'POST',
          timeoutMs: 25000,
          body: JSON.stringify({
            telegram_bot_token: token,
            telegram_chat_id: mainId,
            telegram_escalation_chat_id: escId
          })
        });
      } else {
        res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/groups', {
          method: 'GET',
          timeoutMs: 15000
        });
      }
      renderDetectedTelegramGroups(res?.groups || []);
      if (forceSync && typeof showTelegramFeedback === 'function') {
        const n = Array.isArray(res?.groups) ? res.groups.length : 0;
        const errCount = Array.isArray(res?.errors) ? res.errors.length : 0;
        const msg = errCount > 0
          ? 'Daftar diperbarui (' + n + ' grup). ' + errCount + ' grup gagal diambil info terbarunya (cek apakah bot masih berada di grup tersebut).'
          : '✅ Daftar grup Telegram diperbarui (' + n + ' grup terdeteksi).';
        showTelegramFeedback(msg, errCount > 0);
      }
    } catch (err) {
      if (forceSync) {
        if (typeof showTelegramFeedback === 'function') {
          showTelegramFeedback('❌ Gagal menyegarkan daftar grup: ' + err.message, true);
        }
      } else if (listEl && _tgDetectedGroupsCache.length === 0) {
        listEl.innerHTML = '<div style="font-size:0.82rem;color:#b91c1c;">Gagal memuat daftar grup: ' + escTgHtml(err.message) + '</div>';
      }
    } finally {
      _tgDetectedLoading = false;
      if (btn && forceSync) {
        btn.disabled = false;
        btn.textContent = origBtnText || '🔄 Segarkan Daftar';
      }
    }
  }

  function maybeAutoLoadDetectedTelegramGroups() {
    const botId = getTgActiveBotId();
    const card = document.getElementById('telegramGroupCard');
    if (!card || card.classList.contains('hidden') || card.style.display === 'none') return;
    const now = Date.now();
    if (botId !== _tgDetectedGroupsBotId || now - _tgDetectedLastAutoFetchAt > 30000) {
      refreshDetectedTelegramGroups(false);
    }
  }

  const origPopulate = window.populateTelegramSettingsForm;
  if (typeof origPopulate === 'function' && !origPopulate.__tgGroupsWrapped) {
    const w = function wrappedPopulateTelegramForGroups(cfg, force) {
      const r = origPopulate.apply(this, arguments);
      const curBot = getTgActiveBotId();
      if (curBot !== _tgDetectedGroupsBotId) {
        maybeAutoLoadDetectedTelegramGroups();
      } else {
        renderDetectedTelegramGroups(_tgDetectedGroupsCache);
      }
      return r;
    };
    w.__tgGroupsWrapped = true;
    window.populateTelegramSettingsForm = w;
  }

  const origSyncVis = window.syncTelegramCardVisibility;
  if (typeof origSyncVis === 'function' && !origSyncVis.__tgGroupsWrapped) {
    const w = function wrappedSyncTelegramVisForGroups() {
      const r = origSyncVis.apply(this, arguments);
      maybeAutoLoadDetectedTelegramGroups();
      return r;
    };
    w.__tgGroupsWrapped = true;
    window.syncTelegramCardVisibility = w;
  }

  const origSave = window.saveTelegramSettings;
  if (typeof origSave === 'function' && !origSave.__tgGroupsWrapped) {
    const w = async function wrappedSaveTelegramForGroups() {
      const r = await origSave.apply(this, arguments);
      renderDetectedTelegramGroups(_tgDetectedGroupsCache);
      return r;
    };
    w.__tgGroupsWrapped = true;
    window.saveTelegramSettings = w;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const mainEl = document.getElementById('telegramChatIdInput');
    const escEl = document.getElementById('telegramEscalationChatIdInput');
    if (mainEl) mainEl.addEventListener('input', () => renderDetectedTelegramGroups(_tgDetectedGroupsCache));
    if (escEl) escEl.addEventListener('input', () => renderDetectedTelegramGroups(_tgDetectedGroupsCache));
    setTimeout(maybeAutoLoadDetectedTelegramGroups, 300);
  });

  window.refreshDetectedTelegramGroups = refreshDetectedTelegramGroups;
  window.renderDetectedTelegramGroups = renderDetectedTelegramGroups;
})();
// === TELEGRAM_DETECTED_GROUPS_UI_END ===

// === TELEGRAM_ADMIN_LIST_UI_START ===
(function () {
  let _tgAdminsCache = [];
  let _tgPendingPhonesCache = [];
  let _tgAdminsBotId = '';
  let _tgAdminsLastAutoFetchAt = 0;
  let _tgAdminsLoading = false;

  function escAdmHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function getAdmActiveBotId() {
    return String(window.AppState?.ACTIVE_BOT_ID || 'bot_utama').trim() || 'bot_utama';
  }

  function readAdminIdsFromInput() {
    const el = document.getElementById('telegramAdminIdsInput');
    const raw = el ? String(el.value || '') : '';
    return Array.from(new Set(raw.split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^\d{5,}$/.test(s))));
  }

  function writeAdminIdsToInput(list) {
    const el = document.getElementById('telegramAdminIdsInput');
    if (!el) return;
    el.value = Array.from(new Set(list.filter((s) => /^\d{5,}$/.test(s)))).join(', ');
  }

  function clearTelegramAdminForm() {
    const u = document.getElementById('tgAdminUserIdInput');
    const n = document.getElementById('tgAdminNameInput');
    const p = document.getElementById('tgAdminPhoneInput');
    const c = document.getElementById('btnCancelTgAdminEdit');
    const b = document.getElementById('btnSaveTgAdminEntry');
    if (u) u.value = '';
    if (n) n.value = '';
    if (p) p.value = '';
    if (c) c.classList.add('hidden');
    if (b) b.textContent = '+ Simpan Admin';
  }

  function bindAdminListActions(listEl) {
    if (!listEl || listEl.dataset.tgAdmBound === '1') return;
    listEl.dataset.tgAdmBound = '1';
    listEl.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-tg-admin-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-tg-admin-action') || '';
      const uid = btn.getAttribute('data-tg-user-id') || '';
      const phone = btn.getAttribute('data-tg-phone') || '';

      if (action === 'toggle-config' && /^\d{5,}$/.test(uid)) {
        const cur = readAdminIdsFromInput();
        if (cur.includes(uid)) {
          writeAdminIdsToInput(cur.filter((id) => id !== uid));
          if (typeof showTelegramFeedback === 'function') {
            showTelegramFeedback('User ID ' + uid + ' dilepas dari kolom ID User Admin Telegram. Klik "Simpan Pengaturan Telegram" untuk menyimpan.', false);
          }
        } else {
          writeAdminIdsToInput([...cur, uid]);
          if (typeof showTelegramFeedback === 'function') {
            showTelegramFeedback('User ID ' + uid + ' ditambahkan ke kolom ID User Admin Telegram. Klik "Simpan Pengaturan Telegram" untuk menyimpan.', false);
          }
        }
        renderTelegramAdmins(_tgAdminsCache, _tgPendingPhonesCache);
      } else if (action === 'edit' && /^\d{5,}$/.test(uid)) {
        const row = _tgAdminsCache.find((a) => String(a.user_id) === uid);
        const uEl = document.getElementById('tgAdminUserIdInput');
        const nEl = document.getElementById('tgAdminNameInput');
        const pEl = document.getElementById('tgAdminPhoneInput');
        const cEl = document.getElementById('btnCancelTgAdminEdit');
        const bEl = document.getElementById('btnSaveTgAdminEntry');
        if (uEl) uEl.value = uid;
        if (nEl) nEl.value = row?.name || '';
        if (pEl) pEl.value = row?.phone_display || row?.phone || '';
        if (cEl) cEl.classList.remove('hidden');
        if (bEl) bEl.textContent = 'Simpan Edit';
        if (pEl && !pEl.value) pEl.focus();
        else if (nEl) nEl.focus();
      } else if (action === 'remove-admin' && /^\d{5,}$/.test(uid)) {
        const row = _tgAdminsCache.find((a) => String(a.user_id) === uid);
        const label = row?.name ? row.name + ' (' + uid + ')' : uid;
        const extra = row?.in_whitelist ? ' (termasuk dari whitelist global /tgadmin)' : '';
        if (!confirm('Hapus data admin "' + label + '" dari daftar' + extra + '?')) return;
        const botId = getAdmActiveBotId();
        try {
          const qs = row?.in_whitelist ? '?removeWhitelist=1' : '';
          const res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/admins/' + encodeURIComponent(uid) + qs, {
            method: 'DELETE'
          });
          renderTelegramAdmins(res?.admins || [], res?.pendingPhones || []);
          if (readAdminIdsFromInput().includes(uid) && typeof showTelegramFeedback === 'function') {
            showTelegramFeedback('Data tersimpan dihapus. Untuk mencabut akses, klik "✓ Admin" lalu "Simpan Pengaturan Telegram".', false);
          }
        } catch (err) {
          alert('Gagal menghapus admin Telegram: ' + err.message);
        }
      } else if (action === 'remove-pending' && /^\d{9,}$/.test(phone)) {
        if (!confirm('Hapus nomor HP "' + phone + '" dari antrean verifikasi admin?')) return;
        const botId = getAdmActiveBotId();
        try {
          const res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/admins/' + encodeURIComponent('phone:' + phone), {
            method: 'DELETE'
          });
          renderTelegramAdmins(res?.admins || [], res?.pendingPhones || []);
        } catch (err) {
          alert('Gagal menghapus antrean nomor HP: ' + err.message);
        }
      }
    });
  }

  function renderTelegramAdmins(admins, pendingPhones) {
    _tgAdminsCache = Array.isArray(admins) ? admins : [];
    _tgPendingPhonesCache = Array.isArray(pendingPhones) ? pendingPhones : [];
    const listEl = document.getElementById('tgAdminsList');
    const badgeEl = document.getElementById('tgAdminsCountBadge');
    const total = _tgAdminsCache.length + _tgPendingPhonesCache.length;
    if (badgeEl) {
      badgeEl.textContent = total + ' Admin';
      badgeEl.className = 'sync-pill ' + (_tgAdminsCache.length > 0 ? 'ok' : 'neutral');
    }
    if (!listEl) return;
    bindAdminListActions(listEl);

    if (total === 0) {
      listEl.innerHTML = '<div style="font-size:0.82rem;color:#64748b;">Belum ada admin Telegram terdaftar/terdeteksi. Isi form di atas atau kirim <code>/id</code> dari akun Telegram admin.</div>';
      return;
    }

    const cfgSet = new Set(readAdminIdsFromInput());
    const adminCards = _tgAdminsCache.map((a) => {
      const uid = String(a.user_id || '').trim();
      const nameText = String(a.name || '').trim() || '(Belum Diketahui)';
      const usernameText = String(a.username || '').trim();
      const phoneDisp = String(a.phone_display || a.phone || '').trim();
      const waName = String(a.wa_contact_name || '').trim();
      const inCfg = cfgSet.has(uid);
      const inWl = a.in_whitelist === true;

      const badges = [];
      if (inCfg) badges.push('<span style="font-size:0.7rem;background:#dcfce7;color:#166534;border:1px solid #86efac;padding:1px 6px;border-radius:999px;font-weight:700;">Aktif (Config)</span>');
      if (inWl) badges.push('<span style="font-size:0.7rem;background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;padding:1px 6px;border-radius:999px;font-weight:700;">Whitelist /tgadmin</span>');
      if (!inCfg && !inWl) badges.push('<span style="font-size:0.7rem;background:#e2e8f0;color:#334155;padding:1px 6px;border-radius:999px;">Terdeteksi</span>');

      const waHint = (waName && waName.toLowerCase() !== nameText.toLowerCase())
        ? ' <span style="font-size:0.7rem;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;padding:0 5px;border-radius:999px;">WA: ' + escAdmHtml(waName) + '</span>'
        : '';
      const phoneHtml = phoneDisp
        ? 'Kontak: <code>' + escAdmHtml(phoneDisp) + '</code>' + waHint
        : 'Kontak: <em style="color:#94a3b8;">belum diisi</em>';

      return (
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;">' +
          '<div style="min-width:190px;">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<strong style="font-size:0.86rem;color:#0f172a;">' + escAdmHtml(nameText) + '</strong>' +
              (usernameText ? '<span style="font-size:0.76rem;color:#64748b;">@' + escAdmHtml(usernameText) + '</span>' : '') +
              badges.join('') +
            '</div>' +
            '<div style="font-size:0.76rem;color:#475569;margin-top:2px;">ID: <code>' + escAdmHtml(uid) + '</code> · ' + phoneHtml + '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<button type="button" class="' + (inCfg ? 'success' : 'secondary') + ' sm" data-tg-admin-action="toggle-config" data-tg-user-id="' + escAdmHtml(uid) + '">' + (inCfg ? '✓ Admin' : 'Pakai: Admin') + '</button>' +
            '<button type="button" class="secondary sm" data-tg-admin-action="edit" data-tg-user-id="' + escAdmHtml(uid) + '">Edit</button>' +
            '<button type="button" class="secondary sm" data-tg-admin-action="remove-admin" data-tg-user-id="' + escAdmHtml(uid) + '" title="Hapus dari daftar">✕</button>' +
          '</div>' +
        '</div>'
      );
    });

    const pendingCards = _tgPendingPhonesCache.map((p) => {
      const np = String(p.phone || '').trim();
      const pDisp = String(p.phone_display || np).trim();
      const pName = String(p.name || '').trim() || '(Calon Admin)';
      const waName = String(p.wa_contact_name || '').trim();
      const waHint = (waName && waName.toLowerCase() !== pName.toLowerCase())
        ? ' <span style="font-size:0.7rem;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;padding:0 5px;border-radius:999px;">WA: ' + escAdmHtml(waName) + '</span>'
        : '';
      return (
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid #fde68a;border-radius:8px;background:#fffbeb;">' +
          '<div style="min-width:190px;">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<strong style="font-size:0.86rem;color:#0f172a;">' + escAdmHtml(pName) + '</strong>' +
              '<span style="font-size:0.7rem;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;padding:1px 6px;border-radius:999px;font-weight:700;">Menunggu Verifikasi</span>' +
            '</div>' +
            '<div style="font-size:0.76rem;color:#475569;margin-top:2px;">Kontak: <code>' + escAdmHtml(pDisp) + '</code>' + waHint + ' · <em>menunggu kirim kontak di bot</em></div>' +
          '</div>' +
          '<button type="button" class="secondary sm" data-tg-admin-action="remove-pending" data-tg-phone="' + escAdmHtml(np) + '" title="Hapus dari antrean">✕</button>' +
        '</div>'
      );
    });

    listEl.innerHTML = [...adminCards, ...pendingCards].join('');
  }

  async function refreshTelegramAdmins(forceSync = false) {
    if (_tgAdminsLoading && !forceSync) return;
    const botId = getAdmActiveBotId();
    const btn = document.getElementById('btnRefreshTgAdmins');
    const listEl = document.getElementById('tgAdminsList');
    _tgAdminsBotId = botId;
    _tgAdminsLastAutoFetchAt = Date.now();
    _tgAdminsLoading = true;
    const origText = btn ? btn.textContent : '';
    if (btn && forceSync) {
      btn.disabled = true;
      btn.textContent = '⏳ Menyegarkan...';
    }
    try {
      let res;
      if (forceSync) {
        const token = String(document.getElementById('telegramBotTokenInput')?.value || '').trim();
        const adminIdsStr = String(document.getElementById('telegramAdminIdsInput')?.value || '').trim();
        res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/admins/sync', {
          method: 'POST',
          timeoutMs: 25000,
          body: JSON.stringify({ telegram_bot_token: token, telegram_admin_ids: adminIdsStr })
        });
      } else {
        res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/admins', {
          method: 'GET',
          timeoutMs: 15000
        });
      }
      renderTelegramAdmins(res?.admins || [], res?.pendingPhones || []);
      if (forceSync && typeof showTelegramFeedback === 'function') {
        const n = (res?.admins?.length || 0) + (res?.pendingPhones?.length || 0);
        const errCount = Array.isArray(res?.errors) ? res.errors.length : 0;
        const msg = errCount > 0
          ? 'Daftar admin diperbarui (' + n + ' item). ' + errCount + ' ID belum bisa diambil namanya (pastikan user tersebut pernah chat/start bot).' 
          : '✅ Daftar admin Telegram diperbarui (' + n + ' item).';
        showTelegramFeedback(msg, errCount > 0);
      }
    } catch (err) {
      if (forceSync && typeof showTelegramFeedback === 'function') {
        showTelegramFeedback('❌ Gagal menyegarkan daftar admin: ' + err.message, true);
      } else if (listEl && _tgAdminsCache.length === 0) {
        listEl.innerHTML = '<div style="font-size:0.82rem;color:#b91c1c;">Gagal memuat daftar admin: ' + escAdmHtml(err.message) + '</div>';
      }
    } finally {
      _tgAdminsLoading = false;
      if (btn && forceSync) {
        btn.disabled = false;
        btn.textContent = origText || '🔄 Segarkan Daftar';
      }
    }
  }

  async function submitTelegramAdminEntry() {
    const botId = getAdmActiveBotId();
    const uVal = String(document.getElementById('tgAdminUserIdInput')?.value || '').trim();
    const nVal = String(document.getElementById('tgAdminNameInput')?.value || '').trim();
    const pVal = String(document.getElementById('tgAdminPhoneInput')?.value || '').trim();
    const btn = document.getElementById('btnSaveTgAdminEntry');
    if (!uVal && !pVal) {
      alert('Isi User ID Telegram atau No. HP / Kontak terlebih dahulu.');
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/telegram/admins', {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({ user_id: uVal, name: nVal, phone: pVal })
      });
      if (res?.mode === 'user_id' && res?.savedUserId) {
        const cur = readAdminIdsFromInput();
        if (!cur.includes(res.savedUserId)) {
          writeAdminIdsToInput([...cur, res.savedUserId]);
        }
      }
      renderTelegramAdmins(res?.admins || [], res?.pendingPhones || []);
      clearTelegramAdminForm();
      if (typeof showTelegramFeedback === 'function') {
        if (res?.mode === 'pending_phone') {
          showTelegramFeedback('Nomor HP ditambahkan ke antrean verifikasi. Saat pengguna membuka bot Telegram, akan muncul tombol Verifikasi Nomor HP Admin.', false);
        } else if (res?.mode === 'already_admin') {
          showTelegramFeedback('Nomor HP tersebut sudah terdaftar sebagai admin whitelist.', false);
        } else {
          showTelegramFeedback('✅ Data nama/kontak admin Telegram disimpan. Klik "Simpan Pengaturan Telegram" jika User ID baru ditambahkan.', false);
        }
      }
    } catch (err) {
      alert('Gagal menyimpan data admin Telegram: ' + err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function maybeAutoLoadTelegramAdmins() {
    const botId = getAdmActiveBotId();
    const card = document.getElementById('telegramGroupCard');
    if (!card || card.classList.contains('hidden') || card.style.display === 'none') return;
    const now = Date.now();
    if (botId !== _tgAdminsBotId || now - _tgAdminsLastAutoFetchAt > 30000) {
      refreshTelegramAdmins(false);
    }
  }

  const origPop = window.populateTelegramSettingsForm;
  if (typeof origPop === 'function' && !origPop.__tgAdminsWrapped) {
    const w = function wrappedPopulateTelegramForAdmins(cfg, force) {
      const r = origPop.apply(this, arguments);
      if (getAdmActiveBotId() !== _tgAdminsBotId) maybeAutoLoadTelegramAdmins();
      else renderTelegramAdmins(_tgAdminsCache, _tgPendingPhonesCache);
      return r;
    };
    w.__tgAdminsWrapped = true;
    window.populateTelegramSettingsForm = w;
  }

  const origSync = window.syncTelegramCardVisibility;
  if (typeof origSync === 'function' && !origSync.__tgAdminsWrapped) {
    const w = function wrappedSyncTelegramVisForAdmins() {
      const r = origSync.apply(this, arguments);
      maybeAutoLoadTelegramAdmins();
      return r;
    };
    w.__tgAdminsWrapped = true;
    window.syncTelegramCardVisibility = w;
  }

  const origSave = window.saveTelegramSettings;
  if (typeof origSave === 'function' && !origSave.__tgAdminsWrapped) {
    const w = async function wrappedSaveTelegramForAdmins() {
      const r = await origSave.apply(this, arguments);
      renderTelegramAdmins(_tgAdminsCache, _tgPendingPhonesCache);
      return r;
    };
    w.__tgAdminsWrapped = true;
    window.saveTelegramSettings = w;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const admEl = document.getElementById('telegramAdminIdsInput');
    if (admEl) admEl.addEventListener('input', () => renderTelegramAdmins(_tgAdminsCache, _tgPendingPhonesCache));
    setTimeout(maybeAutoLoadTelegramAdmins, 350);
  });

  window.refreshTelegramAdmins = refreshTelegramAdmins;
  window.submitTelegramAdminEntry = submitTelegramAdminEntry;
  window.clearTelegramAdminForm = clearTelegramAdminForm;
  window.renderTelegramAdmins = renderTelegramAdmins;
})();
// === TELEGRAM_ADMIN_LIST_UI_END ===


// === TELEGRAM_GROUP_INTEGRATION_END ===

// === WA_EXCLUDED_GROUPS_WHITELIST_START ===
function normalizeAllowedGroupsArray(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : (() => {
        const str = String(raw).trim();
        if (!str) return [];
        if (str.startsWith('[') && str.endsWith(']')) {
          try {
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) return parsed;
          } catch (_) {}
        }
        return str.split(/[\s,;\r\n]+/);
      })();
  const out = new Set();
  for (const item of list) {
    const rawStr = typeof item === 'object' && item !== null
      ? String(item.group_jid || item.jid || item.id || '')
      : String(item || '');
    const clean = rawStr.trim().toLowerCase();
    if (!clean) continue;
    if (clean.endsWith('@g.us')) {
      const local = clean.slice(0, -5).trim();
      if (local) out.add(local + '@g.us');
    } else if (/^\d{8,}(?:-\d+)?$/.test(clean)) {
      out.add(clean + '@g.us');
    }
  }
  return Array.from(out);
}

function updateWaWhitelistGroupsBadges() {
  const state = (window.AppState = window.AppState || {});
  const count = normalizeAllowedGroupsArray(state.allowedGroupsSelected || []).length;
  document.querySelectorAll('#waWhitelistGroupsCountBadge, .badge-wa-whitelist').forEach((badgeEl) => {
    badgeEl.textContent = count + ' Grup Aktif';
    badgeEl.className = count > 0 ? 'sync-pill ok badge-wa-whitelist' : 'sync-pill neutral badge-wa-whitelist';
  });
  document.querySelectorAll('#fnBadgeWaWhitelist, .fn-badge-wa-whitelist').forEach((navBadgeEl) => {
    navBadgeEl.textContent = String(count);
    navBadgeEl.className = count > 0 ? 'fonnte-nav-badge ok fn-badge-wa-whitelist' : 'fonnte-nav-badge neutral fn-badge-wa-whitelist';
  });
}

function populateWaWhitelistGroupsForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  const state = (window.AppState = window.AppState || {});
  if (!force && state.allowedGroupsDirty) {
    updateWaWhitelistGroupsBadges();
    return;
  }
  const rawAllowed =
    cfg.allowed_groups !== undefined
      ? cfg.allowed_groups
      : cfg.wa_allowed_groups !== undefined
        ? cfg.wa_allowed_groups
        : [];
  state.allowedGroupsSelected = normalizeAllowedGroupsArray(rawAllowed);
  if (force) {
    state.allowedGroupsDirty = false;
  }
  updateWaWhitelistGroupsBadges();
  renderWaWhitelistGroupsChecklist();
}

function getFilteredWaWhitelistEntries() {
  const state = (window.AppState = window.AppState || {});
  const cachedGroups = Array.isArray(state.waGroupsCache) ? state.waGroupsCache : [];
  const selectedSet = new Set(normalizeAllowedGroupsArray(state.allowedGroupsSelected || []));
  const byJid = new Map();

  for (const g of cachedGroups) {
    const rawJid = String(g?.id || g?.jid || g?.group_jid || '').trim().toLowerCase();
    if (!rawJid || !rawJid.endsWith('@g.us')) continue;
    const subj = String(g?.subject || g?.name || g?.group_name || rawJid).trim();
    byJid.set(rawJid, { jid: rawJid, subject: subj || rawJid });
  }

  for (const jid of selectedSet) {
    if (!byJid.has(jid)) {
      byJid.set(jid, { jid, subject: jid });
    }
  }

  const searchInput = document.getElementById('waWhitelistGroupSearchInput');
  const query = searchInput ? String(searchInput.value || '').trim().toLowerCase() : '';

  const allEntries = Array.from(byJid.values()).sort((a, b) =>
    a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' })
  );

  const filtered = query
    ? allEntries.filter(
        (item) =>
          item.subject.toLowerCase().includes(query) ||
          item.jid.toLowerCase().includes(query)
      )
    : allEntries;

  return { allEntries, filtered, selectedSet };
}

function renderWaWhitelistGroupsChecklist() {
  const container = document.getElementById('waWhitelistGroupsChecklist');
  const infoEl = document.getElementById('waWhitelistGroupsInfoText');
  if (!container) return;

  const { allEntries, filtered, selectedSet } = getFilteredWaWhitelistEntries();
  updateWaWhitelistGroupsBadges();

  if (infoEl) {
    infoEl.textContent =
      'Menampilkan ' +
      filtered.length +
      ' dari ' +
      allEntries.length +
      ' grup WhatsApp (' +
      selectedSet.size +
      ' dikecualikan/aktif).';
  }

  let nextHtml = '';
  if (!allEntries.length) {
    nextHtml =
      '<div style="font-size:0.84rem;color:#64748b;padding:8px;">Belum ada grup WhatsApp ditemukan dari sesi WWebJS aktif. Klik <strong>Muat Ulang Daftar Grup WA</strong> atau tambahkan JID grup (<code>@g.us</code>) secara manual di atas.</div>';
  } else if (!filtered.length) {
    nextHtml =
      '<div style="font-size:0.84rem;color:#64748b;padding:8px;">Tidak ada grup WhatsApp yang cocok dengan kata kunci pencarian.</div>';
  } else {
    nextHtml = filtered
      .map((item) => {
        const isChecked = selectedSet.has(item.jid);
        const safeJid = escapeHtml(item.jid);
        const safeSubject = escapeHtml(item.subject);
        const rowBg = isChecked ? '#ecfdf5' : '#ffffff';
        const rowBorder = isChecked ? '#6ee7b7' : '#cbd5e1';
        return (
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:8px;border:1px solid ' +
          rowBorder +
          ';background:' +
          rowBg +
          ';cursor:pointer;margin:0;">' +
          '<span style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">' +
          '<input type="checkbox" ' +
          (isChecked ? 'checked ' : '') +
          'data-jid="' +
          safeJid +
          '" onchange="toggleWaWhitelistGroup(this.dataset.jid, this.checked)" style="width:17px;height:17px;cursor:pointer;flex:0 0 auto;" />' +
          '<span style="min-width:0;flex:1;">' +
          '<strong style="display:block;font-size:0.88rem;color:#0f172a;word-break:break-word;">' +
          safeSubject +
          '</strong>' +
          '<code style="font-size:0.75rem;color:#475569;word-break:break-all;">' +
          safeJid +
          '</code>' +
          '</span>' +
          '</span>' +
          (isChecked
            ? '<span class="sync-pill ok" style="flex:0 0 auto;">Aktif Panduan &amp; Laporan</span>'
            : '<span class="sync-pill neutral" style="flex:0 0 auto;">Diabaikan</span>') +
          '</label>'
        );
      })
      .join('');
  }

  if (container.__lastWhitelistHtml !== nextHtml) {
    container.__lastWhitelistHtml = nextHtml;
    container.innerHTML = nextHtml;
  }
}

function toggleWaWhitelistGroup(jid, checked) {
  const cleanJid = String(jid || '').trim().toLowerCase();
  if (!cleanJid) return;
  const state = (window.AppState = window.AppState || {});
  const nextSet = new Set(normalizeAllowedGroupsArray(state.allowedGroupsSelected || []));
  if (checked) {
    nextSet.add(cleanJid);
  } else {
    nextSet.delete(cleanJid);
  }
  state.allowedGroupsSelected = Array.from(nextSet);
  state.allowedGroupsDirty = true;
  renderWaWhitelistGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }
}

function toggleAllFilteredWaWhitelistGroups(checked) {
  const state = (window.AppState = window.AppState || {});
  const { filtered, selectedSet } = getFilteredWaWhitelistEntries();
  if (!filtered.length) return;
  for (const item of filtered) {
    if (checked) {
      selectedSet.add(item.jid);
    } else {
      selectedSet.delete(item.jid);
    }
  }
  state.allowedGroupsSelected = Array.from(selectedSet);
  state.allowedGroupsDirty = true;
  renderWaWhitelistGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }
}

function addManualWaWhitelistGroup() {
  const input = document.getElementById('waWhitelistManualJidInput');
  const raw = input ? String(input.value || '').trim().toLowerCase() : '';
  if (!raw) {
    alert('Masukkan JID grup WhatsApp (contoh: 120363421730994663@g.us) terlebih dahulu.');
    return;
  }
  const normalized = raw.endsWith('@g.us') ? raw : raw + '@g.us';
  if (!/^[^@\s]+@g\.us$/.test(normalized)) {
    alert('Format JID grup tidak valid. Gunakan format angka@g.us.');
    return;
  }
  const state = (window.AppState = window.AppState || {});
  const nextSet = new Set(normalizeAllowedGroupsArray(state.allowedGroupsSelected || []));
  nextSet.add(normalized);
  state.allowedGroupsSelected = Array.from(nextSet);
  state.allowedGroupsDirty = true;
  if (input) input.value = '';
  renderWaWhitelistGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }
}

async function refreshWaWhitelistGroups() {
  const btn = document.getElementById('btnRefreshWaWhitelistGroups');
  const origText = btn ? btn.textContent : '🔄 Muat Ulang Daftar Grup WA';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Memuat Grup WA...';
  }
  try {
    await refreshWaGroups(false);
    renderWaWhitelistGroupsChecklist();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

async function saveWaWhitelistGroups() {
  const state = (window.AppState = window.AppState || {});
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const btn = document.getElementById('btnSaveWaWhitelistGroups');
  const selectedGroups = normalizeAllowedGroupsArray(state.allowedGroupsSelected || []);

  if (btn) btn.disabled = true;
  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: botId,
        allowed_groups: selectedGroups
      })
    });
    state.allowedGroupsSelected = selectedGroups;
    state.allowedGroupsDirty = false;
    if (state.latestBotConfig && typeof state.latestBotConfig === 'object') {
      state.latestBotConfig.allowed_groups = selectedGroups;
      state.latestBotConfig.wa_allowed_groups = selectedGroups;
    }
    updateWaWhitelistGroupsBadges();
    renderWaWhitelistGroupsChecklist();
    if (typeof window.renderFeatureSidebar === 'function') {
      window.renderFeatureSidebar();
    }
    alert('Daftar Grup WhatsApp yang dikecualikan berhasil disimpan (' + selectedGroups.length + ' grup).');
    if (typeof window.pollState === 'function') {
      await window.pollState(true);
    }
  } catch (err) {
    alert('Gagal menyimpan Grup WhatsApp yang dikecualikan: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function syncWaExcludedGroupsCardVisibility() {
  const tabGroups = document.getElementById('tab-groups');
  const telegramCard = document.getElementById('telegramGroupCard');
  const card = document.getElementById('waExcludedGroupsCard');

  if (card && tabGroups) {
    if (telegramCard && telegramCard.parentElement === tabGroups) {
      if (telegramCard.nextSibling !== card) {
        tabGroups.insertBefore(card, telegramCard.nextSibling);
      }
    } else if (card.parentElement !== tabGroups) {
      tabGroups.appendChild(card);
    }
  }

  if (typeof applyGroupTabSingleCardIsolation === 'function') {
    applyGroupTabSingleCardIsolation();
  }
  updateWaWhitelistGroupsBadges();
}

(function wrapGroupHelpersForWaWhitelist() {
  const origSyncTg = window.syncTelegramCardVisibility;
  if (typeof origSyncTg === 'function' && !origSyncTg.__waWhitelistWrapped) {
    const wrappedSync = function syncedTelegramAndWaWhitelistVisibility() {
      const res = origSyncTg.apply(this, arguments);
      syncWaExcludedGroupsCardVisibility();
      return res;
    };
    wrappedSync.__waWhitelistWrapped = true;
    window.syncTelegramCardVisibility = wrappedSync;
  }

  const origEnsureGroups = window.ensureWaGroupsLoaded;
  if (typeof origEnsureGroups === 'function' && !origEnsureGroups.__waWhitelistWrapped) {
    const wrappedEnsure = function ensureWaGroupsAndWhitelistChecklist() {
      const res = origEnsureGroups.apply(this, arguments);
      renderWaWhitelistGroupsChecklist();
      return res;
    };
    wrappedEnsure.__waWhitelistWrapped = true;
    window.ensureWaGroupsLoaded = wrappedEnsure;
  }
})();

document.addEventListener('DOMContentLoaded', () => {
  if (window.AppState?.latestBotConfig) {
    populateWaWhitelistGroupsForm(window.AppState.latestBotConfig, true);
  }
  syncWaExcludedGroupsCardVisibility();
  setTimeout(syncWaExcludedGroupsCardVisibility, 140);
});

Object.assign(window, {
  normalizeAllowedGroupsArray,
  updateWaWhitelistGroupsBadges,
  populateWaWhitelistGroupsForm,
  renderWaWhitelistGroupsChecklist,
  toggleWaWhitelistGroup,
  toggleAllFilteredWaWhitelistGroups,
  addManualWaWhitelistGroup,
  refreshWaWhitelistGroups,
  saveWaWhitelistGroups,
  syncWaExcludedGroupsCardVisibility
});
// === WA_EXCLUDED_GROUPS_WHITELIST_END ===

// === WA_RESI_GROUPS_SILENT_START ===
function normalizeWaResiGroupsArray(raw) {
  return typeof normalizeAllowedGroupsArray === 'function' ? normalizeAllowedGroupsArray(raw) : [];
}

function updateWaResiGroupsBadges() {
  const state = (window.AppState = window.AppState || {});
  const count = normalizeWaResiGroupsArray(state.waResiGroupsSelected || []).length;
  document.querySelectorAll('#waResiGroupsCountBadge, .badge-wa-resi-groups').forEach((el) => {
    el.textContent = count + ' Grup Resi';
    el.className = count > 0 ? 'sync-pill ok badge-wa-resi-groups' : 'sync-pill neutral badge-wa-resi-groups';
  });
  document.querySelectorAll('#fnBadgeWaResiGroups, .fn-badge-wa-resi-groups').forEach((el) => {
    el.textContent = String(count);
    el.className = count > 0 ? 'fonnte-nav-badge ok fn-badge-wa-resi-groups' : 'fonnte-nav-badge neutral fn-badge-wa-resi-groups';
  });
}

function populateWaResiGroupsForm(cfg, force = false) {
  if (!cfg || typeof cfg !== 'object') return;
  const state = (window.AppState = window.AppState || {});
  const activeBot = String(state.ACTIVE_BOT_ID || cfg.id || '');
  const botChanged = state.waResiGroupsBotId !== activeBot;
  if (!force && !botChanged && state.waResiGroupsDirty) {
    updateWaResiGroupsBadges();
    return;
  }
  state.waResiGroupsBotId = activeBot;
  state.waResiGroupsSelected = normalizeWaResiGroupsArray(cfg.wa_resi_groups || []);
  if (force || botChanged) state.waResiGroupsDirty = false;
  updateWaResiGroupsBadges();
  renderWaResiGroupsChecklist();
}

function getFilteredWaResiEntries() {
  const state = (window.AppState = window.AppState || {});
  const cachedGroups = Array.isArray(state.waGroupsCache) ? state.waGroupsCache : [];
  const selectedSet = new Set(normalizeWaResiGroupsArray(state.waResiGroupsSelected || []));
  const whitelistSet = new Set(normalizeWaResiGroupsArray(state.allowedGroupsSelected || []));
  const byJid = new Map();
  for (const g of cachedGroups) {
    const rawJid = String(g?.id || g?.jid || g?.group_jid || '').trim().toLowerCase();
    if (!rawJid || !rawJid.endsWith('@g.us')) continue;
    const subj = String(g?.subject || g?.name || g?.group_name || rawJid).trim();
    byJid.set(rawJid, { jid: rawJid, subject: subj || rawJid });
  }
  for (const jid of selectedSet) {
    if (!byJid.has(jid)) byJid.set(jid, { jid, subject: jid });
  }
  const searchInput = document.getElementById('waResiGroupSearchInput');
  const query = searchInput ? String(searchInput.value || '').trim().toLowerCase() : '';
  const allEntries = Array.from(byJid.values()).sort((a, b) => a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' }));
  const filtered = query ? allEntries.filter((it) => it.subject.toLowerCase().includes(query) || it.jid.toLowerCase().includes(query)) : allEntries;
  return { allEntries, filtered, selectedSet, whitelistSet };
}

function renderWaResiGroupsChecklist() {
  const container = document.getElementById('waResiGroupsChecklist');
  const infoEl = document.getElementById('waResiGroupsInfoText');
  if (!container) return;
  const { allEntries, filtered, selectedSet, whitelistSet } = getFilteredWaResiEntries();
  updateWaResiGroupsBadges();
  if (infoEl) {
    infoEl.textContent = 'Menampilkan ' + filtered.length + ' dari ' + allEntries.length + ' grup WhatsApp (' + selectedSet.size + ' dijadikan grup resi mode diam).';
  }
  let nextHtml = '';
  if (!allEntries.length) {
    nextHtml = '<div style="font-size:0.84rem;color:#64748b;padding:8px;">Belum ada grup WhatsApp ditemukan untuk akun ini. Pastikan WhatsApp sudah <strong>Terhubung</strong>, lalu klik <strong>Muat Ulang Daftar Grup WA</strong> (atau masukkan JID <code>@g.us</code> manual di atas).</div>';
  } else if (!filtered.length) {
    nextHtml = '<div style="font-size:0.84rem;color:#64748b;padding:8px;">Tidak ada grup WhatsApp yang cocok dengan kata kunci pencarian.</div>';
  } else {
    nextHtml = filtered.map((item) => {
      const isChecked = selectedSet.has(item.jid);
      const inWhitelist = whitelistSet.has(item.jid);
      const safeJid = escapeHtml(item.jid);
      const safeSubject = escapeHtml(item.subject);
      const rowBg = isChecked ? '#eff6ff' : '#ffffff';
      const rowBorder = isChecked ? '#93c5fd' : '#cbd5e1';
      const badge = isChecked
        ? (inWhitelist ? '<span class="sync-pill warn" style="flex:0 0 auto;">Mode Diam Prioritas</span>' : '<span class="sync-pill ok" style="flex:0 0 auto;">Resi Otomatis (Diam)</span>')
        : '<span class="sync-pill neutral" style="flex:0 0 auto;">Nonaktif</span>';
      return '<label style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:8px;border:1px solid ' + rowBorder + ';background:' + rowBg + ';cursor:pointer;margin:0;">' +
        '<span style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">' +
        '<input type="checkbox" ' + (isChecked ? 'checked ' : '') + 'data-jid="' + safeJid + '" onchange="toggleWaResiGroup(this.dataset.jid, this.checked)" style="width:17px;height:17px;cursor:pointer;flex:0 0 auto;" />' +
        '<span style="min-width:0;flex:1;"><strong style="display:block;font-size:0.88rem;color:#0f172a;word-break:break-word;">' + safeSubject + '</strong><code style="font-size:0.75rem;color:#475569;word-break:break-all;">' + safeJid + '</code></span>' +
        '</span>' + badge + '</label>';
    }).join('');
  }
  if (container.__lastResiHtml !== nextHtml) {
    container.__lastResiHtml = nextHtml;
    container.innerHTML = nextHtml;
  }
}

function toggleWaResiGroup(jid, checked) {
  const cleanJid = String(jid || '').trim().toLowerCase();
  if (!cleanJid) return;
  const state = (window.AppState = window.AppState || {});
  const nextSet = new Set(normalizeWaResiGroupsArray(state.waResiGroupsSelected || []));
  if (checked) nextSet.add(cleanJid); else nextSet.delete(cleanJid);
  state.waResiGroupsSelected = Array.from(nextSet);
  state.waResiGroupsDirty = true;
  renderWaResiGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') window.renderFeatureSidebar();
}

function toggleAllFilteredWaResiGroups(checked) {
  const state = (window.AppState = window.AppState || {});
  const { filtered, selectedSet } = getFilteredWaResiEntries();
  if (!filtered.length) return;
  for (const item of filtered) {
    if (checked) selectedSet.add(item.jid); else selectedSet.delete(item.jid);
  }
  state.waResiGroupsSelected = Array.from(selectedSet);
  state.waResiGroupsDirty = true;
  renderWaResiGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') window.renderFeatureSidebar();
}

function addManualWaResiGroup() {
  const input = document.getElementById('waResiManualJidInput');
  const raw = input ? String(input.value || '').trim().toLowerCase() : '';
  if (!raw) { alert('Masukkan JID grup WhatsApp (contoh: 120363421730994663@g.us) terlebih dahulu.'); return; }
  const normalized = raw.endsWith('@g.us') ? raw : raw + '@g.us';
  if (!/^[^@\s]+@g\.us$/.test(normalized)) { alert('Format JID grup tidak valid. Gunakan format angka@g.us.'); return; }
  const state = (window.AppState = window.AppState || {});
  const nextSet = new Set(normalizeWaResiGroupsArray(state.waResiGroupsSelected || []));
  nextSet.add(normalized);
  state.waResiGroupsSelected = Array.from(nextSet);
  state.waResiGroupsDirty = true;
  if (input) input.value = '';
  renderWaResiGroupsChecklist();
  if (typeof window.renderFeatureSidebar === 'function') window.renderFeatureSidebar();
}

async function refreshWaResiGroups(silent = false) {
  const btn = document.getElementById('btnRefreshWaResiGroups');
  const origText = btn ? btn.textContent : 'Muat Ulang Daftar Grup WA';
  if (btn && !silent) { btn.disabled = true; btn.textContent = 'Memindai grup WA...'; }
  try {
    const botId = window.AppState.ACTIVE_BOT_ID;
    let r;
    try {
      r = await apiFetch('/api/groups/sync', { method: 'POST', body: JSON.stringify({ bot_id: botId }) });
    } catch (_) {
      r = await apiFetch('/api/accounts/' + encodeURIComponent(botId) + '/groups');
    }
    const gs = Array.isArray(r) ? r : (Array.isArray(r?.groups) ? r.groups : []);
    window.AppState.waGroupsCache = gs;
    if (Array.isArray(r?.wa_resi_groups) && !window.AppState.waResiGroupsDirty) {
      window.AppState.waResiGroupsSelected = normalizeWaResiGroupsArray(r.wa_resi_groups);
    }
    renderWaResiGroupsChecklist();
    if (typeof renderWaWhitelistGroupsChecklist === 'function') renderWaWhitelistGroupsChecklist();
    if (!silent) {
      alert(gs.length > 0 ? ('Daftar grup WA diperbarui (' + gs.length + ' grup terdeteksi).') : 'Belum ada grup ditemukan dari sesi WA akun ini. Pastikan status WA Terhubung.');
    }
  } catch (e) {
    renderWaResiGroupsChecklist();
    if (!silent) alert('Gagal memuat grup WA: ' + e.message);
  } finally {
    if (btn && !silent) { btn.disabled = false; btn.textContent = origText; }
  }
}

async function saveWaResiGroups() {
  const btn = document.getElementById('btnSaveWaResiGroups');
  const origText = btn ? btn.textContent : 'Simpan Grup Resi';
  const state = (window.AppState = window.AppState || {});
  const selectedGroups = normalizeWaResiGroupsArray(state.waResiGroupsSelected || []);
  if (btn) { btn.disabled = true; btn.textContent = 'Menyimpan...'; }
  try {
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({ bot_id: state.ACTIVE_BOT_ID, wa_resi_groups: selectedGroups })
    });
    state.waResiGroupsSelected = selectedGroups;
    state.waResiGroupsDirty = false;
    if (state.latestBotConfig && typeof state.latestBotConfig === 'object') {
      state.latestBotConfig.wa_resi_groups = selectedGroups;
    }
    updateWaResiGroupsBadges();
    renderWaResiGroupsChecklist();
    if (typeof window.renderFeatureSidebar === 'function') window.renderFeatureSidebar();
    alert('Grup WA Resi (Mode Diam Total) tersimpan (' + selectedGroups.length + ' grup aktif).');
    if (typeof window.pollState === 'function') await window.pollState(true);
  } catch (e) {
    alert('Gagal menyimpan grup resi: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origText; }
  }
}

function ensureWaResiGroupsLoaded() {
  renderWaResiGroupsChecklist();
  if (!Array.isArray(window.AppState?.waGroupsCache) || !window.AppState.waGroupsCache.length) {
    refreshWaResiGroups(true);
  }
}

function syncWaResiGroupsCardVisibility() {
  const card = document.getElementById('waResiGroupsCard');
  if (!card) return;
  const tabGroups = document.getElementById('tab-groups');
  const tabActive = tabGroups && !tabGroups.classList.contains('hidden');
  const activeCard = (window.AppState?.activeFeatureByTab && window.AppState.activeFeatureByTab['tab-groups']) || 'groupReplySettingsCard';
  if (tabActive && activeCard === 'waResiGroupsCard') {
    card.classList.remove('hidden');
    card.style.display = '';
    ['groupReplySettingsCard', 'telegramGroupCard', 'waExcludedGroupsCard'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) { el.classList.add('hidden'); el.style.display = 'none'; }
    });
    ensureWaResiGroupsLoaded();
  } else {
    card.classList.add('hidden');
    card.style.display = 'none';
  }
}

(function wireWaResiGroupsHooks() {
  const _origPop = window.populateGroupSettingsForm;
  if (typeof _origPop === 'function' && !_origPop.__waResiWrapped) {
    const wrapped = function (cfg, force = false) {
      const r = _origPop.apply(this, arguments);
      try { populateWaResiGroupsForm(cfg, force); } catch (_) {}
      return r;
    };
    wrapped.__waResiWrapped = true;
    window.populateGroupSettingsForm = wrapped;
  }
  const _origWlPop = window.populateWaWhitelistGroupsForm;
  if (typeof _origWlPop === 'function' && !_origWlPop.__waResiWrapped) {
    const wrappedWl = function (cfg, force = false) {
      const r = _origWlPop.apply(this, arguments);
      try { populateWaResiGroupsForm(cfg, force); } catch (_) {}
      return r;
    };
    wrappedWl.__waResiWrapped = true;
    window.populateWaWhitelistGroupsForm = wrappedWl;
  }
  const _origRef = window.refreshWaGroups;
  if (typeof _origRef === 'function' && !_origRef.__waResiWrapped) {
    const wrappedRef = async function () {
      const r = await _origRef.apply(this, arguments);
      try { renderWaResiGroupsChecklist(); } catch (_) {}
      return r;
    };
    wrappedRef.__waResiWrapped = true;
    window.refreshWaGroups = wrappedRef;
  }
  const _origVis = window.syncWaExcludedGroupsCardVisibility;
  if (typeof _origVis === 'function' && !_origVis.__waResiWrapped) {
    const wrappedVis = function () {
      const r = _origVis.apply(this, arguments);
      try { syncWaResiGroupsCardVisibility(); } catch (_) {}
      return r;
    };
    wrappedVis.__waResiWrapped = true;
    window.syncWaExcludedGroupsCardVisibility = wrappedVis;
  }
  document.addEventListener('click', (ev) => {
    if (ev.target?.closest && ev.target.closest('[data-fn-tab], .tab-btn, .fonnte-nav-item')) {
      setTimeout(syncWaResiGroupsCardVisibility, 30);
      setTimeout(syncWaResiGroupsCardVisibility, 160);
    }
  }, true);
  if (window.AppState?.latestBotConfig) {
    try { populateWaResiGroupsForm(window.AppState.latestBotConfig, true); } catch (_) {}
  }
  setTimeout(syncWaResiGroupsCardVisibility, 120);
})();

Object.assign(window, {
  normalizeWaResiGroupsArray,
  updateWaResiGroupsBadges,
  populateWaResiGroupsForm,
  renderWaResiGroupsChecklist,
  toggleWaResiGroup,
  toggleAllFilteredWaResiGroups,
  addManualWaResiGroup,
  refreshWaResiGroups,
  saveWaResiGroups,
  ensureWaResiGroupsLoaded,
  syncWaResiGroupsCardVisibility
});
// === WA_RESI_GROUPS_SILENT_END ===


/* WA_RESI_CLICK_FORCE_FIX_V1 */
(function forceWaResiTabOpen() {
  function openWaResiCardNow() {
    const state = (window.AppState = window.AppState || {});
    state.activeFeatureByTab = state.activeFeatureByTab || {};
    state.activeFeatureByTab['tab-groups'] = 'waResiGroupsCard';

    // Pastikan tab-groups aktif
    const tabGroups = document.getElementById('tab-groups');
    if (tabGroups) {
      tabGroups.classList.remove('hidden');
      tabGroups.style.display = '';
    }

    // Sembunyikan kartu grup lain
    ['groupReplySettingsCard', 'telegramGroupCard', 'waExcludedGroupsCard'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) { el.classList.add('hidden'); el.style.display = 'none'; }
    });

    // Tampilkan kartu Grup WA Resi (Diam)
    const card = document.getElementById('waResiGroupsCard');
    if (card) {
      card.classList.remove('hidden');
      card.style.display = '';
    }

    // Update status active di sidebar
    document.querySelectorAll('.fonnte-nav-item[data-fn-tab="tab-groups"]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-fn-card') === 'waResiGroupsCard');
    });

    if (typeof window.ensureWaResiGroupsLoaded === 'function') {
      try { window.ensureWaResiGroupsLoaded(); } catch (_) {}
    } else if (typeof window.renderWaResiGroupsChecklist === 'function') {
      try { window.renderWaResiGroupsChecklist(); } catch (_) {}
    }
  }

  // Intercept klik langsung pada tombol sidebar "Grup WA Resi (Diam)"
  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-fn-card="waResiGroupsCard"]') : null;
    if (!btn) return;
    setTimeout(openWaResiCardNow, 0);
    setTimeout(openWaResiCardNow, 80);
    setTimeout(openWaResiCardNow, 220);
  }, true);

  // Bungkus focusFeatureCard agar selalu mendukung waResiGroupsCard
  const origFocus = window.focusFeatureCard;
  if (typeof origFocus === 'function' && !origFocus.__waResiForceWrapped) {
    const wrapped = function (cardId, tabId) {
      const res = origFocus.apply(this, arguments);
      if (cardId === 'waResiGroupsCard') {
        openWaResiCardNow();
      }
      return res;
    };
    wrapped.__waResiForceWrapped = true;
    window.focusFeatureCard = wrapped;
  }

  window.openWaResiCardNow = openWaResiCardNow;
})();


/* WA_RESI_TAB_LOCK_V2 */
(function lockWaResiGroupsTabV2() {
  const TARGET_CARD = 'unifiedGroupSettingsCard';
  const OTHER_CARDS = ['groupReplySettingsCard', 'telegramGroupCard', 'waExcludedGroupsCard', 'waResiGroupsCard'];
  const state = (window.AppState = window.AppState || {});
  state.activeFeatureByTab = state.activeFeatureByTab || {};

  function isResiLockActive() {
    return state.activeFeatureByTab['tab-groups'] === TARGET_CARD;
  }

  function applyResiCardState() {
    if (!isResiLockActive()) return;
    const tabGroups = document.getElementById('tab-groups');
    if (tabGroups) {
      tabGroups.classList.remove('hidden');
      tabGroups.style.display = '';
    }
    for (const id of OTHER_CARDS) {
      const el = document.getElementById(id);
      if (el && (!el.classList.contains('hidden') || el.style.display !== 'none')) {
        el.classList.add('hidden');
        el.style.display = 'none';
      }
    }
    const card = document.getElementById(TARGET_CARD);
    if (card) {
      card.classList.remove('hidden');
      card.style.display = '';
    }
    document.querySelectorAll('.fonnte-nav-item').forEach((btn) => {
      const isTarget = btn.getAttribute('data-fn-tab') === 'tab-groups' && btn.getAttribute('data-fn-card') === TARGET_CARD;
      if (btn.getAttribute('data-fn-tab') === 'tab-groups') {
        btn.classList.toggle('active', isTarget);
      }
    });
    if (typeof window.renderWaResiGroupsChecklist === 'function') {
      try { window.renderWaResiGroupsChecklist(); } catch (_) {}
    }
  }

  function wrapGlobalFn(name, afterFn) {
    const fn = window[name];
    if (typeof fn === 'function' && !fn.__waResiLockV2) {
      const wrapped = function () {
        const res = fn.apply(this, arguments);
        try { afterFn(arguments); } catch (_) {}
        return res;
      };
      wrapped.__waResiLockV2 = true;
      window[name] = wrapped;
    }
  }

  document.addEventListener('click', (ev) => {
    const item = ev.target && ev.target.closest ? ev.target.closest('[data-fn-card], [data-fn-tab], .tab-btn, .fonnte-nav-item') : null;
    if (!item) return;
    const cardAttr = item.getAttribute('data-fn-card');
    const tabAttr = item.getAttribute('data-fn-tab');

    if (cardAttr === TARGET_CARD) {
      state.activeFeatureByTab['tab-groups'] = TARGET_CARD;
      applyResiCardState();
      if (typeof window.ensureWaResiGroupsLoaded === 'function') {
        try { window.ensureWaResiGroupsLoaded(); } catch (_) {}
      }
      [50, 180, 450, 900].forEach((ms) => setTimeout(applyResiCardState, ms));
      return;
    }

    if (cardAttr && cardAttr !== TARGET_CARD) {
      if (state.activeFeatureByTab['tab-groups'] === TARGET_CARD) {
        delete state.activeFeatureByTab['tab-groups'];
      }
      return;
    }

    if (tabAttr && tabAttr !== 'tab-groups') {
      if (state.activeFeatureByTab['tab-groups'] === TARGET_CARD) {
        delete state.activeFeatureByTab['tab-groups'];
      }
    }
  }, true);

  wrapGlobalFn('renderFeatureSidebar', applyResiCardState);
  wrapGlobalFn('syncTabVisibility', applyResiCardState);
  wrapGlobalFn('switchTab', (args) => {
    if (args && args[0] && args[0] !== 'tab-groups' && state.activeFeatureByTab['tab-groups'] === TARGET_CARD) {
      delete state.activeFeatureByTab['tab-groups'];
    }
    applyResiCardState();
  });

  // Jaga agar pollState tidak menimpa kartu saat lock aktif
  const origOpenNow = window.openWaResiCardNow;
  window.openWaResiCardNow = function () {
    state.activeFeatureByTab['tab-groups'] = TARGET_CARD;
    if (typeof origOpenNow === 'function') {
      try { origOpenNow(); } catch (_) {}
    }
    applyResiCardState();
  };

  setInterval(() => {
    if (isResiLockActive()) applyResiCardState();
  }, 600);
})();


/* WA_GROUPS_CACHE_PRESERVE_LIVE_V1 */
(function preserveLiveWaGroupsCache() {
  const state = (window.AppState = window.AppState || {});
  function mergeCache(incoming, botId) {
    const list = Array.isArray(incoming) ? incoming : [];
    const curBot = String(botId || state.ACTIVE_BOT_ID || '');
    if (state.waGroupsCacheBotId && curBot && state.waGroupsCacheBotId !== curBot) {
      state.waGroupsCache = list;
      state.waGroupsCacheBotId = curBot;
      return list;
    }
    const prev = Array.isArray(state.waGroupsCache) ? state.waGroupsCache : [];
    const map = new Map();
    const put = (g) => {
      const jid = String(g?.id || g?.jid || g?.group_jid || '').trim().toLowerCase();
      if (!jid || !jid.endsWith('@g.us')) return;
      const subj = String(g?.subject || g?.name || g?.group_name || '').trim();
      const existing = map.get(jid);
      if (!existing) {
        map.set(jid, { ...(typeof g === 'object' && g ? g : {}), id: jid, jid, group_jid: jid, subject: subj || jid, name: subj || jid });
      } else if (subj && subj !== jid && (!existing.subject || existing.subject === jid)) {
        map.set(jid, { ...existing, subject: subj, name: subj });
      }
    };
    // Jika incoming lebih pendek dari cache live saat bot sama (mis. kena LIMIT 100), pertahankan cache live & perbarui subject saja
    if (prev.length > list.length && list.length <= 100 && prev.length > 100) {
      prev.forEach(put);
      list.forEach(put);
    } else {
      list.forEach(put);
      prev.forEach(put);
    }
    const merged = Array.from(map.values()).sort((a, b) =>
      String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' })
    );
    state.waGroupsCache = merged;
    state.waGroupsCacheBotId = curBot;
    return merged;
  }

  const origRef = window.refreshWaGroups;
  if (typeof origRef === 'function' && !origRef.__waCacheWrapped) {
    window.refreshWaGroups = async function () {
      const res = await origRef.apply(this, arguments);
      if (Array.isArray(state.waGroupsCache)) {
        mergeCache(state.waGroupsCache, state.ACTIVE_BOT_ID);
      }
      return res;
    };
    window.refreshWaGroups.__waCacheWrapped = true;
  }

  const origPop = window.populateGroupSettingsForm;
  if (typeof origPop === 'function' && !origPop.__waCacheWrapped) {
    window.populateGroupSettingsForm = function (cfg) {
      const res = origPop.apply(this, arguments);
      const fromCfg = Array.isArray(cfg?.groups) ? cfg.groups : null;
      if (fromCfg && fromCfg.length) {
        mergeCache(fromCfg, state.ACTIVE_BOT_ID);
        if (typeof window.renderWaWhitelistGroupsChecklist === 'function') {
          try { window.renderWaWhitelistGroupsChecklist(); } catch (_) {}
        }
        if (typeof window.renderWaResiGroupsChecklist === 'function') {
          try { window.renderWaResiGroupsChecklist(); } catch (_) {}
        }
      }
      return res;
    };
    window.populateGroupSettingsForm.__waCacheWrapped = true;
  }

  window.__mergeWaGroupsCache = mergeCache;
})();


// === ACTIVE-ONLY GROUPS + MODAL PICKER (V1) ===
window.__selectedActiveGroupIds = window.__selectedActiveGroupIds || new Set();

function isGroupMarkedActive(jid, policy, state) {
  if (window.__selectedActiveGroupIds && window.__selectedActiveGroupIds.has(jid)) return true;
  if (policy && (policy.enabled === true || policy.active === true || policy.download_media === true || policy.telegram_forward === true || (policy.mode && policy.mode !== 'silent'))) return true;
  const allowed = Array.isArray(state?.allowed_groups) ? state.allowed_groups : (Array.isArray(window.latestAllowedGroups) ? window.latestAllowedGroups : []);
  const resi = Array.isArray(state?.wa_resi_groups) ? state.wa_resi_groups : (Array.isArray(window.latestWaResiGroups) ? window.latestWaResiGroups : []);
  return allowed.includes(jid) || resi.includes(jid);
}

function syncActiveGroupsFromConfig(cfg) {
  try {
    const set = new Set();
    const gp = typeof cfg?.group_policies === 'string' ? JSON.parse(cfg.group_policies) : (cfg?.group_policies || cfg?.group_policies_json || {});
    if (gp && typeof gp === 'object') {
      Object.entries(gp).forEach(([jid, pol]) => {
        if (pol && (pol.enabled === true || pol.active === true || pol.download_media === true || pol.telegram_forward === true || (pol.mode && pol.mode !== 'silent'))) {
          set.add(jid);
        }
      });
    }
    const allowed = Array.isArray(cfg?.allowed_groups) ? cfg.allowed_groups : [];
    const resi = Array.isArray(cfg?.wa_resi_groups) ? cfg.wa_resi_groups : [];
    window.latestAllowedGroups = allowed;
    window.latestWaResiGroups = resi;
    allowed.forEach(jid => set.add(jid));
    resi.forEach(jid => set.add(jid));
    window.__selectedActiveGroupIds = set;
  } catch (_) {}
}

function openAddGroupModal() {
  const overlay = document.getElementById('addGroupModalOverlay');
  if (!overlay) return;
  const inp = document.getElementById('addGroupModalSearch');
  if (inp) inp.value = '';
  overlay.style.display = 'flex';
  renderAddGroupModalList();
}

function closeAddGroupModal() {
  const overlay = document.getElementById('addGroupModalOverlay');
  if (overlay) overlay.style.display = 'none';
}

function getAllKnownWaGroups() {
  const list = Array.isArray(window.latestWaGroups) && window.latestWaGroups.length
    ? window.latestWaGroups
    : (Array.isArray(window.AppState?.waGroupsCache) ? window.AppState.waGroupsCache : []);
  return list;
}

function renderAddGroupModalList() {
  const container = document.getElementById('addGroupModalList');
  const countEl = document.getElementById('addGroupModalCount');
  if (!container) return;
  const q = (document.getElementById('addGroupModalSearch')?.value || '').trim().toLowerCase();
  const groups = getAllKnownWaGroups().filter(g => {
    const jid = String(g.jid || g.id || '');
    const name = String(g.name || g.subject || jid);
    return !q || name.toLowerCase().includes(q) || jid.toLowerCase().includes(q);
  });

  if (!groups.length) {
    container.innerHTML = '<div style="color:#64748b;font-size:13px;padding:12px 0;">Tidak ada grup cocok. Klik "Muat Ulang Grup" bila daftar masih kosong.</div>';
  } else {
    container.innerHTML = groups.map(g => {
      const jid = String(g.jid || g.id || '');
      const name = String(g.name || g.subject || jid);
      const checked = window.__selectedActiveGroupIds.has(jid) ? 'checked' : '';
      return '<label style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;cursor:pointer;">' +
        '<input type="checkbox" class="modal-group-cb" data-jid="' + jid.replace(/"/g, '&quot;') + '" ' + checked + ' onchange="updateAddGroupModalCount()" />' +
        '<div style="min-width:0;flex:1;"><div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + name.replace(/</g, '&lt;') + '</div>' +
        '<div style="font-size:11px;color:#64748b;">' + jid.replace(/</g, '&lt;') + '</div></div></label>';
    }).join('');
  }
  updateAddGroupModalCount();
}

function toggleSelectAllModalGroups(checked) {
  document.querySelectorAll('#addGroupModalList .modal-group-cb').forEach(cb => { cb.checked = checked; });
  updateAddGroupModalCount();
}

function updateAddGroupModalCount() {
  const el = document.getElementById('addGroupModalCount');
  if (!el) return;
  const total = document.querySelectorAll('#addGroupModalList .modal-group-cb:checked').length;
  el.textContent = total + ' grup dipilih';
}

function applySelectedGroupsFromModal() {
  const cbs = Array.from(document.querySelectorAll('#addGroupModalList .modal-group-cb'));
  cbs.forEach(cb => {
    const jid = cb.getAttribute('data-jid');
    if (!jid) return;
    if (cb.checked) {
      window.__selectedActiveGroupIds.add(jid);
      window.currentGroupPolicies = window.currentGroupPolicies || {};
      if (!window.currentGroupPolicies[jid]) {
        window.currentGroupPolicies[jid] = { enabled: true, mode: 'silent', download_media: false, telegram_forward: false };
      } else {
        window.currentGroupPolicies[jid].enabled = true;
      }
    } else {
      window.__selectedActiveGroupIds.delete(jid);
      if (window.currentGroupPolicies && window.currentGroupPolicies[jid]) {
        window.currentGroupPolicies[jid].enabled = false;
      }
    }
  });
  closeAddGroupModal();
  if (typeof window.renderUnifiedWaGroupsTable === 'function') {
    window.renderUnifiedWaGroupsTable();
  }
}


// === STRICT ACTIVE-ONLY GROUPS FILTER (V2) ===
window.__forceShowAllInMainTable = false;

function isRowElementActive(rowEl) {
  if (!rowEl) return false;
  const cbs = Array.from(rowEl.querySelectorAll('input[type="checkbox"]'));
  if (cbs.some(cb => cb.checked)) return true;

  const jidAttr = rowEl.getAttribute('data-jid') || rowEl.dataset?.jid || '';
  const text = rowEl.textContent || '';
  const jidMatch = jidAttr || (text.match(/[0-9]+@g\.us/) ? text.match(/[0-9]+@g\.us/)[0] : '');

  if (jidMatch && window.__selectedActiveGroupIds && window.__selectedActiveGroupIds.has(jidMatch)) {
    return true;
  }
  const pol = jidMatch && window.currentGroupPolicies ? window.currentGroupPolicies[jidMatch] : null;
  if (pol && (pol.enabled === true || pol.active === true || pol.download_media === true || pol.telegram_forward === true)) {
    return true;
  }
  return false;
}

function enforceActiveOnlyGroupsDom() {
  if (window.__forceShowAllInMainTable) return;
  const card = document.getElementById('unifiedGroupSettingsCard');
  if (!card) return;

  // Target baris/item grup di dalam kartu (hindari menyentuh modal)
  const candidates = Array.from(card.querySelectorAll('tbody tr, [data-group-jid], .wa-group-row, .group-policy-row'));
  const rows = candidates.filter(el => {
    if (el.closest('#addGroupModalOverlay')) return false;
    return el.querySelector('input[type="checkbox"], select');
  });

  let visibleCount = 0;
  rows.forEach(row => {
    const active = isRowElementActive(row);
    row.style.setProperty('display', active ? '' : 'none', 'important');
    if (active) visibleCount++;
  });

  let emptyNotice = document.getElementById('unifiedActiveGroupsEmptyNotice');
  if (rows.length > 0 && visibleCount === 0) {
    if (!emptyNotice) {
      emptyNotice = document.createElement('div');
      emptyNotice.id = 'unifiedActiveGroupsEmptyNotice';
      emptyNotice.style.cssText = 'padding:14px;margin-top:8px;border:1px dashed #cbd5e1;border-radius:10px;color:#475569;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;';
      emptyNotice.innerHTML = '<span>Belum ada grup aktif yang ditampilkan.</span><button type="button" onclick="openAddGroupModal()" style="padding:6px 12px;border:none;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer;">+ Tambah Grup</button>';
      card.appendChild(emptyNotice);
    }
    emptyNotice.style.display = 'flex';
  } else if (emptyNotice) {
    emptyNotice.style.display = 'none';
  }
}

function installUnifiedGroupsStrictGuard() {
  if (typeof window.renderUnifiedWaGroupsTable === 'function' && !window.renderUnifiedWaGroupsTable.__strictWrapped) {
    const origRender = window.renderUnifiedWaGroupsTable;
    const wrapped = function (...args) {
      const res = origRender.apply(this, args);
      setTimeout(enforceActiveOnlyGroupsDom, 0);
      return res;
    };
    wrapped.__strictWrapped = true;
    window.renderUnifiedWaGroupsTable = wrapped;
  }

  const card = document.getElementById('unifiedGroupSettingsCard');
  if (card && !card.__strictObserverAttached) {
    card.__strictObserverAttached = true;
    const obs = new MutationObserver(() => {
      enforceActiveOnlyGroupsDom();
    });
    obs.observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ['checked'] });
    card.addEventListener('change', (e) => {
      if (e.target && e.target.matches('input[type="checkbox"]')) {
        enforceActiveOnlyGroupsDom();
      }
    });
  }
  enforceActiveOnlyGroupsDom();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(installUnifiedGroupsStrictGuard, 150));
} else {
  setTimeout(installUnifiedGroupsStrictGuard, 150);
}


// === STRICT ACTIVE-ONLY GROUPS FILTER (V3 - CARD/DIV SAFE) ===
function findGroupRowsInCard(card) {
  if (!card) return [];
  const all = Array.from(card.querySelectorAll('tbody tr, .wa-group-row, .group-policy-row, [data-group-jid], div, li'));
  const rows = all.filter(el => {
    if (!el || el.closest('#addGroupModalOverlay')) return false;
    if (el.id === 'unifiedGroupSettingsCard' || el.id === 'unifiedActiveGroupsEmptyNotice') return false;
    // Hindari container pembungkus besar yang memuat banyak baris
    const nestedMatches = Array.from(el.querySelectorAll('select')).length;
    if (nestedMatches > 2) return false;
    const hasSelect = el.querySelector('select') !== null;
    const hasCheck = el.querySelector('input[type="checkbox"]') !== null;
    const hasJidText = /@g\.us/.test(el.textContent || '');
    return hasJidText && (hasSelect || hasCheck);
  });
  // Buang elemen yang menjadi ancestor elemen lain di dalam hasil
  return rows.filter(el => !rows.some(other => other !== el && el.contains(other)));
}

function isRowElementActiveV3(rowEl) {
  if (!rowEl) return false;
  const cbs = Array.from(rowEl.querySelectorAll('input[type="checkbox"]'));
  if (cbs.some(cb => cb.checked)) return true;

  const text = rowEl.textContent || '';
  const m = text.match(/[0-9]+@g\.us/);
  const jid = rowEl.getAttribute('data-jid') || rowEl.dataset?.jid || (m ? m[0] : '');

  if (jid && window.__selectedActiveGroupIds && window.__selectedActiveGroupIds.has(jid)) {
    return true;
  }
  const pol = jid && window.currentGroupPolicies ? window.currentGroupPolicies[jid] : null;
  if (pol && (pol.enabled === true || pol.active === true || pol.download_media === true || pol.telegram_forward === true)) {
    return true;
  }
  return false;
}

window.enforceActiveOnlyGroupsDom = function enforceActiveOnlyGroupsDom() {
  if (window.__forceShowAllInMainTable) return;
  const card = document.getElementById('unifiedGroupSettingsCard');
  if (!card) return;

  const rows = findGroupRowsInCard(card);
  let visibleCount = 0;

  rows.forEach(row => {
    const active = isRowElementActiveV3(row);
    row.style.setProperty('display', active ? '' : 'none', 'important');
    if (active) visibleCount++;
  });

  let emptyNotice = document.getElementById('unifiedActiveGroupsEmptyNotice');
  if (rows.length > 0 && visibleCount === 0) {
    if (!emptyNotice) {
      emptyNotice = document.createElement('div');
      emptyNotice.id = 'unifiedActiveGroupsEmptyNotice';
      emptyNotice.style.cssText = 'padding:14px;margin-top:8px;border:1px dashed #cbd5e1;border-radius:10px;color:#475569;font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:12px;';
      emptyNotice.innerHTML = '<span>Belum ada grup aktif yang ditampilkan.</span><button type="button" onclick="openAddGroupModal()" style="padding:6px 12px;border:none;border-radius:8px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer;">+ Tambah Grup</button>';
      card.appendChild(emptyNotice);
    }
    emptyNotice.style.display = 'flex';
  } else if (emptyNotice) {
    emptyNotice.style.display = 'none';
  }
};

// Fallback buka folder media bila endpoint /api/... mengembalikan 404
if (typeof window.openGroupMediaArchiveFolder === 'function' && !window.openGroupMediaArchiveFolder.__v3Wrapped) {
  const origOpenFolder = window.openGroupMediaArchiveFolder;
  window.openGroupMediaArchiveFolder = async function (...args) {
    try {
      return await origOpenFolder.apply(this, args);
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.includes('404')) {
        alert('Endpoint buka folder media belum tersedia di server (HTTP 404). Path arsip lokal: C:\\muflih-wa-dashboard-v2\\uploads\\group-media-archive');
        return;
      }
      throw err;
    }
  };
  window.openGroupMediaArchiveFolder.__v3Wrapped = true;
}

setInterval(() => {
  if (document.getElementById('unifiedGroupSettingsCard')) {
    window.enforceActiveOnlyGroupsDom();
  }
}, 800);
