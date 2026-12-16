const GROUP_TRIGGER_LABELS = {
  semua: 'Semua Notifikasi (Bukti Transfer, Nota & Eskalasi Admin)',
  bukti_transfer: 'Bukti Transfer & Pembayaran Masuk',
  nota_pembelian_operasional: 'Nota Pembelian & Pengeluaran Operasional',
  nota_pembelian: 'Nota Pembelian Barang / Stok',
  nota_operasional: 'Nota Pengeluaran Operasional',
  eskalasi_admin: 'Eskalasi Chat Pelanggan ke Admin (Takeover)',
  pesanan: 'Pesanan & Order Baru',
  komplain: 'Komplain & Kendala Pelanggan'
};

function formatGroupTriggerBadge(k) {
  const c = String(k || 'semua').trim().toLowerCase();
  return GROUP_TRIGGER_LABELS[c] || c;
}

function getTargetTriggers(it) {
  if (!it || typeof it !== 'object') return ['semua'];
  if (Array.isArray(it.triggers) && it.triggers.length) return it.triggers;
  if (typeof it.trigger === 'string' && it.trigger.trim()) return [it.trigger.trim()];
  return ['semua'];
}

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

function getGroupSelectEls() {
  const card = document.getElementById('groupForwardCard') || document.getElementById('tab-groups');
  const sels = card ? Array.from(card.querySelectorAll('select')) : [];
  return {
    sel: document.getElementById('groupForwardSelect') || sels[0] || null,
    trig: document.getElementById('groupForwardTriggerInput') || sels[1] || null,
    manual: document.getElementById('groupForwardManualJidInput') || null
  };
}

function populateWaGroupsSelect() {
  if (typeof renderWaWhitelistGroupsChecklist === 'function') {
    renderWaWhitelistGroupsChecklist();
  }
  const { sel } = getGroupSelectEls();
  if (!sel) return;
  if (document.activeElement === sel) return;
  const cur = sel.value;
  const gs = Array.isArray(window.AppState?.waGroupsCache) ? window.AppState.waGroupsCache : [];
  const nextHtml =
    '<option value="">-- Pilih Grup WhatsApp (' + gs.length + ' grup) --</option>' +
    gs.map((g) => {
      const jid = String(g.id || g.jid || g.group_jid || '').trim();
      if (!jid) return '';
      const sub = String(g.subject || g.name || g.group_name || jid).trim();
      return '<option value="' + escapeHtml(jid) + '">' + escapeHtml(sub) + ' (' + escapeHtml(jid) + ')</option>';
    }).join('');
  if (sel.__lastOptionsHtml !== nextHtml) {
    sel.__lastOptionsHtml = nextHtml;
    sel.innerHTML = nextHtml;
  }
  if (cur && Array.from(sel.options).some((o) => o.value === cur) && sel.value !== cur) {
    sel.value = cur;
  }
}

async function refreshWaGroups(silent = false) {
  const botId = window.AppState.ACTIVE_BOT_ID;
  const { sel } = getGroupSelectEls();
  if (sel && !(window.AppState.waGroupsCache || []).length) {
    sel.innerHTML = '<option value="">Memuat daftar grup WhatsApp...</option>';
  }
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
  renderGroupForwardTargets();
  if (!Array.isArray(window.AppState.waGroupsCache) || !window.AppState.waGroupsCache.length) {
    refreshWaGroups(true);
  }
}

function renderGroupForwardTargets() {
  const c = document.getElementById('groupForwardTargetsList');
  if (!c) return;
  const t = Array.isArray(window.AppState?.groupForwardTargets) ? window.AppState.groupForwardTargets : [];
  const nextHtml = !t.length
    ? '<div style="font-size:0.85rem;color:#64748b;">Belum ada grup tujuan penerusan notifikasi.</div>'
    : t.map((it, i) => {
        const tr = getTargetTriggers(it)
          .map((k) => '<span class="sync-pill ok">' + escapeHtml(formatGroupTriggerBadge(k)) + '</span>')
          .join(' ');
        const chk = it.enabled !== false ? 'checked' : '';
        return '<div class="rule-item" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<div><strong>' + escapeHtml(it.group_name || it.group_jid) + '</strong>' +
          '<div style="font-size:0.78rem;color:#64748b;">ID: <code>' + escapeHtml(it.group_jid) + '</code></div>' +
          '<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;"><span style="font-size:0.78rem;color:#475569;">Pemicu:</span> ' + tr + '</div></div>' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
          '<label class="switch-wrap"><input type="checkbox" ' + chk + ' onchange="toggleGroupForwardTargetEnabled(' + i + ',this.checked)" /><span>Aktif</span></label>' +
          '<button type="button" class="danger sm" onclick="removeGroupForwardTarget(' + i + ')">🗑️ Hapus</button></div></div>';
      }).join('');
  if (c.__lastTargetsHtml !== nextHtml) {
    c.__lastTargetsHtml = nextHtml;
    c.innerHTML = nextHtml;
  }
}

async function saveGroupForwardTargets(silent = false) {
  try {
    const list = Array.isArray(window.AppState?.groupForwardTargets) ? window.AppState.groupForwardTargets : [];
    await apiFetch('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        group_forward_targets: list
      })
    });
    if (!silent) alert('Target grup penerusan notifikasi berhasil disimpan.');
    if (typeof window.pollState === 'function') await window.pollState(true);
  } catch (e) {
    alert('Gagal menyimpan pengaturan grup: ' + e.message);
  }
}

async function addGroupForwardTarget(ev) {
  if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
  const { sel, trig, manual } = getGroupSelectEls();
  let jid = sel ? String(sel.value || '').trim() : '';
  const manualVal = manual ? String(manual.value || '').trim() : '';
  if (!jid && manualVal) {
    jid = manualVal.includes('@') ? manualVal : manualVal + '@g.us';
  }
  if (!jid) {
    alert('Pilih grup WhatsApp tujuan dari daftar atau masukkan ID Grup (@g.us) terlebih dahulu.');
    return;
  }
  const gObj = (window.AppState.waGroupsCache || []).find((g) => (g.id || g.jid || g.group_jid) === jid);
  const rawOpt = sel && sel.selectedIndex >= 0 ? (sel.options[sel.selectedIndex]?.textContent || '') : '';
  const parsedName = rawOpt.replace(/\s*\([^)]*@g\.us[^)]*\)\s*$/i, '').trim();
  const nm = gObj?.subject || gObj?.name || gObj?.group_name || (sel && sel.value === jid && parsedName ? parsedName : jid);
  const tr = String(trig ? trig.value : 'semua').trim() || 'semua';

  if (!Array.isArray(window.AppState.groupForwardTargets)) window.AppState.groupForwardTargets = [];
  const idx = window.AppState.groupForwardTargets.findIndex((x) => x.group_jid === jid);

  if (idx >= 0) {
    const existing = window.AppState.groupForwardTargets[idx];
    let mergedTriggers;
    if (tr === 'semua') {
      mergedTriggers = ['semua'];
    } else {
      const prevList = getTargetTriggers(existing).filter((k) => k && k !== 'semua');
      mergedTriggers = prevList.includes(tr) ? prevList : [...prevList, tr];
    }
    window.AppState.groupForwardTargets[idx] = {
      ...existing,
      group_jid: jid,
      group_name: nm,
      trigger: mergedTriggers[0],
      triggers: mergedTriggers,
      enabled: true
    };
  } else {
    window.AppState.groupForwardTargets.push({
      group_jid: jid,
      group_name: nm,
      trigger: tr,
      triggers: [tr],
      enabled: true
    });
  }

  if (manual) manual.value = '';
  renderGroupForwardTargets();
  if (typeof window.renderFeatureSidebar === 'function') window.renderFeatureSidebar();
  await saveGroupForwardTargets(false);
}

async function toggleGroupForwardTargetEnabled(index, enabled) {
  const idx = Number(index);
  const targets =
    (typeof groupForwardTargets !== 'undefined' && Array.isArray(groupForwardTargets))
      ? groupForwardTargets
      : (window.AppState && Array.isArray(window.AppState.groupForwardTargets)
          ? window.AppState.groupForwardTargets
          : null);
  if (targets && targets[idx]) {
    targets[idx].enabled = enabled !== undefined ? Boolean(enabled) : !targets[idx].enabled;
  }
  if (window.AppState) {
    window.AppState.groupTargetsLockUntil = Date.now() + 4000;
  }
  if (typeof renderGroupForwardTargetsList === 'function') {
    renderGroupForwardTargetsList();
  } else if (typeof renderGroupForwardTargets === 'function') {
    renderGroupForwardTargets();
  }
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }
  await saveGroupForwardTargets(true);
}

async function removeGroupForwardTarget(index) {
  const idx = Number(index);
  const targets =
    (typeof groupForwardTargets !== 'undefined' && Array.isArray(groupForwardTargets))
      ? groupForwardTargets
      : (window.AppState && Array.isArray(window.AppState.groupForwardTargets)
          ? window.AppState.groupForwardTargets
          : null);
  if (targets && idx >= 0 && idx < targets.length) {
    targets.splice(idx, 1);
  }
  if (window.AppState) {
    window.AppState.groupTargetsLockUntil = Date.now() + 4000;
  }
  if (typeof renderGroupForwardTargetsList === 'function') {
    renderGroupForwardTargetsList();
  } else if (typeof renderGroupForwardTargets === 'function') {
    renderGroupForwardTargets();
  }
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }
  await saveGroupForwardTargets(true);
}
Object.assign(window, {
  populateGroupSettingsForm,
  saveGroupReplySettings,
  populateWaGroupsSelect,
  refreshWaGroups,
  ensureWaGroupsLoaded,
  renderGroupForwardTargets,
  addGroupForwardTarget,
  addGroupTarget: addGroupForwardTarget,
  toggleGroupForwardTargetEnabled,
  removeGroupForwardTarget,
  removeGroupTarget: removeGroupForwardTarget,
  saveGroupForwardTargets,
  saveGroupTargets: saveGroupForwardTargets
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
  const forwardCard = document.getElementById('groupForwardCard');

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

  if (forwardCard) {
    if (tabGroups && forwardCard.parentElement !== tabGroups) {
      if (replyCard && replyCard.parentElement === tabGroups && replyCard.nextSibling) {
        tabGroups.insertBefore(forwardCard, replyCard.nextSibling);
      } else {
        tabGroups.appendChild(forwardCard);
      }
    }
    forwardCard.classList.remove('hidden', 'gf-hidden-by-tab');
    forwardCard.removeAttribute('hidden');
    forwardCard.style.removeProperty('display');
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
  const forwardCard = document.getElementById('groupForwardCard');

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

  if (forwardCard) {
    let notice = document.getElementById('telegramReplaceWaNotice');
    if (isEnabled && isReplacingWa) {
      if (!notice) {
        notice = document.createElement('div');
        notice.id = 'telegramReplaceWaNotice';
        notice.className = 'info-banner';
        notice.style.cssText = 'background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;margin-bottom:12px;';
        notice.innerHTML = '✈️ <strong>Mode Pengganti Grup WA Aktif:</strong> Seluruh forward notifikasi grup saat ini dialihkan ke <strong>Grup Telegram</strong> sesuai pengaturan di kartu <em>Integrasi Grup Telegram</em> di bawah.';
        const headerEl = forwardCard.querySelector('.card-header');
        if (headerEl && headerEl.nextSibling) {
          forwardCard.insertBefore(notice, headerEl.nextSibling);
        } else {
          forwardCard.prepend(notice);
        }
      }
    } else if (notice) {
      notice.remove();
    }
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

  const enabledEl = document.getElementById('telegramEnabledCheckbox');
  const replaceEl = document.getElementById('telegramReplaceWaGroupCheckbox');
  const tokenEl = document.getElementById('telegramBotTokenInput');
  const chatIdEl = document.getElementById('telegramChatIdInput');
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');

  if (enabledEl) {
    enabledEl.checked = Number(cfg.telegram_enabled) === 1 || cfg.telegram_enabled === true;
  }
  if (replaceEl) {
    replaceEl.checked = Number(cfg.telegram_replace_wa_group) === 1 || cfg.telegram_replace_wa_group === true;
  }
  if (tokenEl && cfg.telegram_bot_token !== undefined) {
    tokenEl.value = String(cfg.telegram_bot_token || '');
  }
  if (chatIdEl && cfg.telegram_chat_id !== undefined) {
    chatIdEl.value = String(cfg.telegram_chat_id || '');
  }
  if (adminIdsEl && cfg.telegram_admin_ids !== undefined) {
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
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');
  const saveBtn = document.getElementById('btnSaveTelegramSettings');

  const telegramEnabled = enabledEl && enabledEl.checked ? 1 : 0;
  const telegramReplaceWaGroup = replaceEl && replaceEl.checked ? 1 : 0;
  const telegramBotToken = tokenEl ? tokenEl.value.trim() : '';
  const telegramChatId = chatIdEl ? chatIdEl.value.trim() : '';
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
        telegram_admin_ids: telegramAdminIds
      })
    });

    if (window.AppState?.latestBotConfig && typeof window.AppState.latestBotConfig === 'object') {
      Object.assign(window.AppState.latestBotConfig, {
        telegram_enabled: telegramEnabled,
        telegram_replace_wa_group: telegramReplaceWaGroup,
        telegram_bot_token: telegramBotToken,
        telegram_chat_id: telegramChatId,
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
  const adminIdsEl = document.getElementById('telegramAdminIdsInput');
  const testBtn = document.getElementById('btnTestTelegramSend');

  const telegramBotToken = tokenEl ? tokenEl.value.trim() : '';
  const telegramChatId = chatIdEl ? chatIdEl.value.trim() : '';
  const telegramAdminIds = adminIdsEl ? adminIdsEl.value.trim() : '';

  if (!telegramBotToken) {
    alert('Isi Token Bot Telegram terlebih dahulu untuk melakukan tes pengiriman.');
    if (tokenEl) tokenEl.focus();
    return;
  }
  if (!telegramChatId && !telegramAdminIds) {
    alert('Isi Chat ID Grup Telegram atau ID User Admin Telegram sebagai tujuan tes pengiriman.');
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
        telegram_replace_wa_group: replaceEl && replaceEl.checked ? 1 : 0,
        telegram_bot_token: telegramBotToken,
        telegram_chat_id: telegramChatId,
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

function syncTelegramCardVisibility() {
  const active = typeof isGroupTabSelected === 'function' ? isGroupTabSelected() : false;
  const tabGroups = document.getElementById('tab-groups');
  const forwardCard = document.getElementById('groupForwardCard');
  const telegramCard = document.getElementById('telegramGroupCard');

  if (telegramCard) {
    if (tabGroups && telegramCard.parentElement !== tabGroups) {
      if (forwardCard && forwardCard.parentElement === tabGroups && forwardCard.nextSibling) {
        tabGroups.insertBefore(telegramCard, forwardCard.nextSibling);
      } else {
        tabGroups.appendChild(telegramCard);
      }
    }
    telegramCard.classList.remove('hidden', 'gf-hidden-by-tab');
    telegramCard.removeAttribute('hidden');
    if (active) {
      telegramCard.style.removeProperty('display');
    } else {
      telegramCard.style.setProperty('display', 'none', 'important');
    }
  }

  // Pastikan tombol sub-navigasi Telegram juga muncul di sidebar fitur tab-groups
  if (active) {
    const sidebarList = document.getElementById('featureSidebarList');
    if (sidebarList && !sidebarList.querySelector('[data-tg-sidebar-btn="1"]')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'feature-nav-item';
      btn.setAttribute('data-tg-sidebar-btn', '1');
      btn.textContent = '✈️ Integrasi Grup Telegram';
      btn.onclick = () => {
        const el = document.getElementById('telegramGroupCard');
        if (el) {
          el.classList.remove('hidden');
          el.style.removeProperty('display');
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
      sidebarList.appendChild(btn);
    }
  }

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
  syncTelegramCardVisibility
});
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
  const active = typeof isGroupTabSelected === 'function' ? isGroupTabSelected() : false;
  const tabGroups = document.getElementById('tab-groups');
  const telegramCard = document.getElementById('telegramGroupCard');
  const card = document.getElementById('waExcludedGroupsCard');

  if (card) {
    if (tabGroups) {
      if (telegramCard && telegramCard.parentElement === tabGroups) {
        if (telegramCard.nextSibling !== card) {
          tabGroups.insertBefore(card, telegramCard.nextSibling);
        }
      } else if (card.parentElement !== tabGroups) {
        tabGroups.appendChild(card);
      }
    }
    card.classList.remove('hidden', 'gf-hidden-by-tab');
    card.removeAttribute('hidden');
    if (active) {
      card.style.removeProperty('display');
      card.style.removeProperty('pointer-events');
      card.style.removeProperty('opacity');
    } else {
      card.style.setProperty('display', 'none', 'important');
    }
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
