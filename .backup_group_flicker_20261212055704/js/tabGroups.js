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
  const cur = sel.value;
  const gs = Array.isArray(window.AppState?.waGroupsCache) ? window.AppState.waGroupsCache : [];
  sel.innerHTML =
    '<option value="">-- Pilih Grup WhatsApp (' + gs.length + ' grup) --</option>' +
    gs.map((g) => {
      const jid = String(g.id || g.jid || g.group_jid || '').trim();
      if (!jid) return '';
      const sub = String(g.subject || g.name || g.group_name || jid).trim();
      return '<option value="' + escapeHtml(jid) + '">' + escapeHtml(sub) + ' (' + escapeHtml(jid) + ')</option>';
    }).join('');
  if (cur && Array.from(sel.options).some((o) => o.value === cur)) sel.value = cur;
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
  if (!t.length) {
    c.innerHTML = '<div style="font-size:0.85rem;color:#64748b;">Belum ada grup tujuan penerusan notifikasi.</div>';
    return;
  }
  c.innerHTML = t.map((it, i) => {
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
  const tabGroups = document.getElementById('tab-groups');
  if (tabGroups && (tabGroups.classList.contains('active') || tabGroups.classList.contains('gf-active-tab'))) {
    return true;
  }
  const activeNavBtn = document.querySelector('.tab-btn.active[data-tab="tab-groups"], .fonnte-nav-item.active[data-fn-tab="tab-groups"]');
  if (activeNavBtn) return true;
  const pageTitle = (document.getElementById('fonntePageTitle')?.textContent || '').toLowerCase();
  if (pageTitle.includes('bot & forward grup') || pageTitle.includes('forward grup')) return true;
  const curTab = String(window.AppState?.ACTIVE_TAB || window.AppState?.activeTab || '').toLowerCase();
  return curTab === 'tab-groups' || curTab === 'groups' || curTab === 'group';
}

function syncGroupTabVisibility() {
  const active = isGroupTabSelected();
  const tabGroups = document.getElementById('tab-groups');
  const replyCard = document.getElementById('groupReplySettingsCard');
  const forwardCard = document.getElementById('groupForwardCard');

  if (tabGroups) {
    tabGroups.classList.toggle('gf-active-tab', active);
    tabGroups.classList.toggle('hidden', !active);
    if (active) {
      tabGroups.style.removeProperty('display');
    } else {
      tabGroups.style.setProperty('display', 'none', 'important');
    }
  }

  if (replyCard && tabGroups && replyCard.parentElement !== tabGroups) {
    tabGroups.insertBefore(replyCard, tabGroups.firstChild);
  }

  if (forwardCard) {
    if (tabGroups && forwardCard.parentElement !== tabGroups) {
      if (replyCard && replyCard.parentElement === tabGroups && replyCard.nextSibling) {
        tabGroups.insertBefore(forwardCard, replyCard.nextSibling);
      } else {
        tabGroups.appendChild(forwardCard);
      }
    }
    forwardCard.classList.remove('hidden');
    forwardCard.classList.remove('gf-hidden-by-tab');
    if (active) {
      forwardCard.style.removeProperty('display');
    } else {
      forwardCard.style.setProperty('display', 'block', 'important');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  syncGroupTabVisibility();
  setTimeout(syncGroupTabVisibility, 150);
  setTimeout(syncGroupTabVisibility, 600);
});

document.addEventListener('click', (ev) => {
  const trigger = ev.target && ev.target.closest ? ev.target.closest('[data-tab], [data-fn-tab], .tab-btn, .fonnte-nav-item, button, a') : null;
  if (!trigger) return;
  const dt = String(trigger.getAttribute('data-tab') || trigger.getAttribute('data-fn-tab') || '').toLowerCase();
  if (dt === 'tab-groups' || dt === 'groups' || /bots*&s*forwards*grup/i.test(trigger.textContent || '')) {
    const tabGroups = document.getElementById('tab-groups');
    document.querySelectorAll('.tab-content').forEach((sec) => {
      if (sec.id === 'tab-groups') {
        sec.classList.remove('hidden');
        sec.classList.add('active', 'gf-active-tab');
        sec.style.removeProperty('display');
      } else {
        sec.classList.remove('active', 'gf-active-tab');
        sec.classList.add('hidden');
      }
    });
    if (tabGroups && typeof window.ensureWaGroupsLoaded === 'function') {
      window.ensureWaGroupsLoaded();
    }
  }
  setTimeout(syncGroupTabVisibility, 25);
  setTimeout(syncGroupTabVisibility, 120);
});

window.syncGroupTabVisibility = syncGroupTabVisibility;
// === GROUP_TAB_STRICT_VISIBILITY_END ===

// === GROUP_TAB_VISIBILITY_GUARD ===
(function initGroupForwardCardGuard() {
  let cachedCardHtml = '';
  let scheduled = false;

  function enforceGroupForwardCard() {
    scheduled = false;
    const tab = document.getElementById('tab-groups');
    if (!tab) return;

    let forwardCard = document.getElementById('groupForwardCard');
    if (forwardCard && !cachedCardHtml) {
      cachedCardHtml = forwardCard.outerHTML;
    }

    if (!forwardCard && cachedCardHtml) {
      tab.insertAdjacentHTML('beforeend', cachedCardHtml);
      forwardCard = document.getElementById('groupForwardCard');
      if (typeof populateWaGroupsSelect === 'function') populateWaGroupsSelect();
      if (typeof renderGroupForwardTargets === 'function') renderGroupForwardTargets();
    }

    if (tab.classList.contains('hidden')) return;

    const replyCard = document.getElementById('groupReplySettingsCard');
    [replyCard, forwardCard].forEach((card) => {
      if (!card) return;
      const isHidden =
        card.classList.contains('hidden') ||
        card.classList.contains('gf-hidden-by-tab') ||
        card.hasAttribute('hidden') ||
        card.style.display === 'none' ||
        window.getComputedStyle(card).display === 'none';

      if (isHidden) {
        card.classList.remove('hidden', 'gf-hidden-by-tab');
        card.removeAttribute('hidden');
        card.style.setProperty('display', 'block', 'important');
        card.style.setProperty('visibility', 'visible', 'important');
        card.style.setProperty('opacity', '1', 'important');
      }
    });
  }

  function scheduleEnforce() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(enforceGroupForwardCard);
  }

  function bootGuard() {
    const initialCard = document.getElementById('groupForwardCard');
    if (initialCard) cachedCardHtml = initialCard.outerHTML;
    enforceGroupForwardCard();

    const observer = new MutationObserver(() => scheduleEnforce());
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden']
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootGuard);
  } else {
    bootGuard();
  }
})();
