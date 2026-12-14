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
