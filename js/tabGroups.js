function populateGroupSettingsForm(cfg, force = false) {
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
    window.AppState.waGroupsCache = gs;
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
  const ids = ['groupReplySettingsCard', 'telegramGroupCard', 'waExcludedGroupsCard'];
  const storedId = (window.AppState?.activeFeatureByTab && window.AppState.activeFeatureByTab['tab-groups']) || 'groupReplySettingsCard';
  const validId = ids.includes(storedId) ? storedId : 'groupReplySettingsCard';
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
