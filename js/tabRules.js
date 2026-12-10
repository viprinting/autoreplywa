// ============================================================================
// TAB 2: ATURAN AUTO-REPLY & PENERUSAN GRUP WHATSAPP
// ============================================================================
function normalizeRuleFields(rule = {}) {
  const legacyKw = String(rule.keywords || '').trim();
  const legacyType = String(rule.match_type || 'contains').trim().toLowerCase();

  let exactKw = String(rule.exact_keywords || '').trim();
  let containsKw = String(rule.contains_keywords || '').trim();

  if (!exactKw && !containsKw && legacyKw) {
    if (legacyType === 'exact') {
      exactKw = legacyKw;
    } else {
      containsKw = legacyKw;
    }
  }

  const isDefault = Number(rule.is_default) === 1 || rule.is_default === true;
  const isActive = rule.is_active === undefined ? true : Number(rule.is_active) !== 0 && rule.is_active !== false;
  const pauseBot = Number(rule.pause_bot) === 1 || rule.pause_bot === true;
  const followupKeywords = String(rule.followup_keywords || '').trim();
  const followupReply = String(rule.followup_reply || '').trim();
  const expectsFollowup =
    rule.expects_followup !== undefined
      ? Number(rule.expects_followup) === 1 || rule.expects_followup === true
      : Boolean(followupKeywords);
  const followupPauseBot =
    rule.followup_pause_bot !== undefined
      ? Number(rule.followup_pause_bot) === 1 || rule.followup_pause_bot === true
      : true;

  return {
    ...rule,
    exact_keywords: exactKw,
    contains_keywords: containsKw,
    is_default: isDefault,
    is_active: isActive,
    pause_bot: pauseBot,
    expects_followup: expectsFollowup,
    followup_keywords: followupKeywords,
    followup_reply: followupReply,
    followup_pause_bot: followupPauseBot,
    target_role: ['all', 'customer', 'admin'].includes(rule.target_role) ? rule.target_role : 'all',
    sort_order: Number(rule.sort_order ?? 10)
  };
}

function renderRulesList() {
  const state = window.AppState;
  const container = document.getElementById('rulesListContainer');
  if (!container) return;

  const query = (document.getElementById('rulesSearchInput')?.value || '').trim().toLowerCase();
  const rawRules = Array.isArray(state.currentRules) ? state.currentRules : [];
  const rules = rawRules.map(normalizeRuleFields);

  const filtered = rules.filter((r) => {
    if (!query) return true;
    const hay = [
      r.exact_keywords,
      r.contains_keywords,
      r.keywords || '',
      r.reply || '',
      r.followup_keywords,
      r.followup_reply,
      r.is_default ? 'default fallback' : ''
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(query);
  });

  if (filtered.length === 0) {
    container.innerHTML = '<div style="font-size: 0.85rem; color: #64748b;">Belum ada aturan auto-reply yang cocok.</div>';
    return;
  }

  container.innerHTML = filtered
    .map((rule) => {
      const targetRole =
        rule.target_role === 'admin'
          ? 'Khusus Admin'
          : rule.target_role === 'customer'
            ? 'Khusus Pelanggan'
            : 'Semua';
      const resolvedReply = applyStoreVariables(rule.reply || '');

      const typeBadges = [];
      if (rule.is_default) {
        typeBadges.push('<span class="sync-pill ai">⭐ Default / Fallback</span>');
      }
      if (rule.exact_keywords) {
        typeBadges.push('<span class="sync-pill">Exact</span>');
      }
      if (rule.contains_keywords) {
        typeBadges.push('<span class="sync-pill">Contains</span>');
      }
      if (!rule.is_default && !rule.exact_keywords && !rule.contains_keywords) {
        typeBadges.push('<span class="sync-pill danger">Tanpa Kata Kunci</span>');
      }

      let keywordBlockHtml = '';
      if (rule.is_default && !rule.exact_keywords && !rule.contains_keywords) {
        keywordBlockHtml =
          '<div style="font-weight: 700; margin-top: 6px; color: #0f172a;">Pemicu: <span style="color: #7c3aed;">Balasan Otomatis Default (jika tidak ada kata kunci yang cocok)</span></div>';
      } else {
        const lines = [];
        if (rule.exact_keywords) {
          lines.push(
            '<div style="margin-top: 4px;">🎯 <strong>Exact:</strong> <span style="color: #0284c7; font-weight: 600;">' +
              escapeHtml(rule.exact_keywords) +
              '</span></div>'
          );
        }
        if (rule.contains_keywords) {
          lines.push(
            '<div style="margin-top: 4px;">🔍 <strong>Contains:</strong> <span style="color: #0369a1; font-weight: 600;">' +
              escapeHtml(rule.contains_keywords) +
              '</span></div>'
          );
        }
        keywordBlockHtml = '<div style="font-size: 0.86rem; margin-top: 4px; color: #0f172a;">' + lines.join('') + '</div>';
      }

      return `
        <div class="rule-item" style="${rule.is_active ? '' : 'opacity: 0.68;'}">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
            <div style="flex: 1; min-width: 240px;">
              <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
                <span class="sync-pill ${rule.is_active ? 'ok' : 'danger'}">${rule.is_active ? 'AKTIF' : 'NONAKTIF'}</span>
                <span class="sync-pill">#${escapeHtml(rule.sort_order)}</span>
                ${typeBadges.join('')}
                <span class="sync-pill">${escapeHtml(targetRole)}</span>
                ${rule.pause_bot ? '<span class="sync-pill ai">🙋 Teruskan ke Admin</span>' : ''}
              </div>
              ${keywordBlockHtml}
            </div>

            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" class="secondary sm" onclick="editRule('${escapeHtml(rule.id)}')">✏️ Edit</button>
              <button type="button" class="secondary sm" onclick="toggleRuleActive('${escapeHtml(rule.id)}', ${!rule.is_active})">
                ${rule.is_active ? '⏸️ Nonaktifkan' : '▶️ Aktifkan'}
              </button>
              <button type="button" class="danger sm" onclick="deleteRule('${escapeHtml(rule.id)}')">🗑️</button>
            </div>
          </div>

          <div style="margin-top: 8px; font-size: 0.85rem; color: #334155; background: #f8fafc; padding: 9px 11px; border-radius: 8px; white-space: pre-wrap;">${escapeHtml(resolvedReply)}</div>

          ${
            rule.followup_keywords
              ? `<div style="margin-top: 6px; font-size: 0.78rem; color: #475569;">
                  ↪️ <strong>Follow-up (${escapeHtml(rule.followup_keywords)}):</strong> ${escapeHtml(applyStoreVariables(rule.followup_reply || ''))}
                  ${rule.followup_pause_bot ? ' <span class="sync-pill ai" style="font-size:0.7rem;">🙋 Teruskan ke Admin</span>' : ''}
                </div>`
              : ''
          }
          ${
            rule.media_url
              ? `<div style="margin-top: 6px; font-size: 0.78rem;">
                  📎 <a href="${escapeHtml(resolveMediaFullUrl(rule.media_url))}" target="_blank" rel="noopener noreferrer" style="color: #0284c7;">${escapeHtml(rule.media_url)}</a>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

function editRule(ruleId) {
  const rawRule = (window.AppState.currentRules || []).find((r) => String(r.id) === String(ruleId));
  if (!rawRule) return;
  const rule = normalizeRuleFields(rawRule);

  document.getElementById('ruleEditId').value = rule.id;
  document.getElementById('ruleFormTitle').textContent = `✏️ Edit Aturan Auto-Reply (#${rule.id})`;

  const exactEl = document.getElementById('ruleExactKeywordsInput');
  const containsEl = document.getElementById('ruleContainsKeywordsInput');
  const defaultEl = document.getElementById('ruleIsDefaultCheckbox');
  const followupPauseEl = document.getElementById('ruleFollowupPauseCheckbox');

  if (exactEl) exactEl.value = rule.exact_keywords;
  if (containsEl) containsEl.value = rule.contains_keywords;
  if (defaultEl) defaultEl.checked = rule.is_default;
  if (followupPauseEl) followupPauseEl.checked = rule.followup_pause_bot;

  // Kompatibilitas jika elemen lama masih ada
  const legacyKwEl = document.getElementById('ruleKeywordInput');
  if (legacyKwEl) legacyKwEl.value = rule.contains_keywords || rule.exact_keywords || '';

  document.getElementById('ruleTargetRoleSelect').value = rule.target_role || 'all';
  document.getElementById('rulePriorityInput').value = rule.sort_order ?? 10;
  document.getElementById('replyInput').value = rule.reply || '';
  document.getElementById('followupKeywordsInput').value = rule.followup_keywords || '';
  document.getElementById('followupReplyInput').value = rule.followup_reply || '';
  const mediaEl = document.getElementById('ruleMediaUrlInput');
  if (mediaEl) mediaEl.value = rule.media_url || '';
  document.getElementById('ruleActiveCheckbox').checked = rule.is_active;
  document.getElementById('ruleHandoverAdminCheckbox').checked = rule.pause_bot;

  refreshAllStoreLivePreviews();
  focusFeatureCard('ruleFormCard');
}

function resetRuleForm() {
  document.getElementById('ruleEditId').value = '';
  document.getElementById('ruleFormTitle').textContent = '➕ Tambah / Edit Aturan Auto-Reply';

  const exactEl = document.getElementById('ruleExactKeywordsInput');
  const containsEl = document.getElementById('ruleContainsKeywordsInput');
  const defaultEl = document.getElementById('ruleIsDefaultCheckbox');
  const followupPauseEl = document.getElementById('ruleFollowupPauseCheckbox');
  const legacyKwEl = document.getElementById('ruleKeywordInput');

  if (exactEl) exactEl.value = '';
  if (containsEl) containsEl.value = '';
  if (defaultEl) defaultEl.checked = false;
  if (followupPauseEl) followupPauseEl.checked = true;
  if (legacyKwEl) legacyKwEl.value = '';

  document.getElementById('ruleTargetRoleSelect').value = 'all';
  document.getElementById('rulePriorityInput').value = '10';
  document.getElementById('replyInput').value = '';
  document.getElementById('followupKeywordsInput').value = '';
  document.getElementById('followupReplyInput').value = '';
  const mediaEl = document.getElementById('ruleMediaUrlInput');
  if (mediaEl) mediaEl.value = '';
  const fileEl = document.getElementById('ruleMediaFileInput');
  if (fileEl) fileEl.value = '';
  document.getElementById('ruleActiveCheckbox').checked = true;
  document.getElementById('ruleHandoverAdminCheckbox').checked = false;
  refreshAllStoreLivePreviews();
}

async function saveRule() {
  const editId = document.getElementById('ruleEditId').value.trim();
  const exactKeywords = (document.getElementById('ruleExactKeywordsInput')?.value || '').trim();
  const containsKeywords = (document.getElementById('ruleContainsKeywordsInput')?.value || '').trim();
  const isDefault = Boolean(document.getElementById('ruleIsDefaultCheckbox')?.checked);
  const reply = document.getElementById('replyInput').value.trim();
  const followupKeywords = document.getElementById('followupKeywordsInput').value.trim();
  const followupReply = document.getElementById('followupReplyInput').value.trim();

  if (!reply) {
    alert('Balasan utama wajib diisi.');
    return;
  }

  if (!isDefault && !exactKeywords && !containsKeywords) {
    alert('Isi minimal salah satu Kata Kunci (Exact atau Contains), atau centang "Jadikan Balasan Default / Fallback".');
    return;
  }

  const rawPriority = String(document.getElementById('rulePriorityInput')?.value ?? '').trim();
  const sortOrder = rawPriority === '' ? 10 : Number(rawPriority);

  const payload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    exact_keywords: exactKeywords,
    contains_keywords: containsKeywords,
    is_default: isDefault ? 1 : 0,
    target_role: document.getElementById('ruleTargetRoleSelect').value,
    sort_order: Number.isFinite(sortOrder) ? sortOrder : 10,
    reply,
    expects_followup: followupKeywords ? 1 : 0,
    followup_keywords: followupKeywords,
    followup_reply: followupReply,
    followup_pause_bot: document.getElementById('ruleFollowupPauseCheckbox')?.checked ? 1 : 0,
    media_url: (document.getElementById('ruleMediaUrlInput')?.value || '').trim(),
    is_active: document.getElementById('ruleActiveCheckbox').checked ? 1 : 0,
    pause_bot: document.getElementById('ruleHandoverAdminCheckbox').checked ? 1 : 0
  };

  if (editId) {
    payload.id = editId;
  }

  try {
    if (editId) {
      try {
        await apiFetch(`/api/rules/${encodeURIComponent(editId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
      } catch (_) {
        await apiFetch('/api/rules', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }
    } else {
      await apiFetch('/api/rules', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    }

    resetRuleForm();
    if (typeof window.focusFeatureCard === 'function') {
      window.focusFeatureCard('rulesListCard', 'tab-rules');
    } else if (typeof selectSubFeature === 'function') {
      selectSubFeature('rulesListCard');
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal menyimpan aturan auto-reply: ${err.message}`);
  }
}

async function toggleRuleActive(ruleId, nextState) {
  const rawRule = (window.AppState.currentRules || []).find((r) => String(r.id) === String(ruleId));
  if (!rawRule) return;
  const rule = normalizeRuleFields(rawRule);

  const payload = {
    bot_id: window.AppState.ACTIVE_BOT_ID,
    target_role: rule.target_role,
    exact_keywords: rule.exact_keywords,
    contains_keywords: rule.contains_keywords,
    reply: rule.reply,
    is_default: rule.is_default ? 1 : 0,
    pause_bot: rule.pause_bot ? 1 : 0,
    expects_followup: rule.expects_followup ? 1 : 0,
    followup_keywords: rule.followup_keywords,
    followup_reply: rule.followup_reply,
    followup_pause_bot: rule.followup_pause_bot ? 1 : 0,
    sort_order: Number(rule.sort_order ?? 10),
    media_url: rule.media_url || '',
    is_active: nextState ? 1 : 0
  };

  try {
    try {
      await apiFetch(`/api/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
    } catch (_) {
      await apiFetch('/api/rules', {
        method: 'POST',
        body: JSON.stringify({ ...payload, id: ruleId })
      });
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal mengubah status aturan: ${err.message}`);
  }
}

async function deleteRule(ruleId) {
  if (!window.confirm('Hapus aturan auto-reply ini secara permanen?')) return;
  try {
    await apiFetch(`/api/rules/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE'
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal menghapus aturan: ${err.message}`);
  }
}

function exportRulesJson() {
  const rules = window.AppState.currentRules || [];
  const blob = new Blob([JSON.stringify(rules, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rules_${window.AppState.ACTIVE_BOT_ID}_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importRulesJson(event) {
  const file = event.target?.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rules) ? parsed.rules : [];
    if (rawList.length === 0) {
      alert('File JSON tidak berisi daftar aturan yang valid.');
      return;
    }

    const validItems = rawList
      .map((rawItem) => normalizeRuleFields(rawItem))
      .filter((item) => item.reply && (item.is_default || item.exact_keywords || item.contains_keywords));

    if (validItems.length === 0) {
      alert('Tidak ada aturan valid yang dapat diimpor dari file JSON tersebut.');
      return;
    }

    const activeBotId = window.AppState.ACTIVE_BOT_ID;
    const existingRules = Array.isArray(window.AppState.currentRules) ? [...window.AppState.currentRules] : [];

    if (existingRules.length > 0) {
      const ok = window.confirm(
        `Import ini akan MENGHAPUS ${existingRules.length} aturan auto-reply yang sudah ada pada akun ${activeBotId} dan menggantinya dengan ${validItems.length} aturan baru.\n\nLanjutkan?`
      );
      if (!ok) return;
    }

    let deletedCount = 0;
    for (const oldRule of existingRules) {
      if (oldRule?.id === undefined || oldRule?.id === null || oldRule?.id === '') continue;
      await apiFetch(`/api/rules/${encodeURIComponent(oldRule.id)}`, {
        method: 'DELETE'
      });
      deletedCount += 1;
    }

    let importedCount = 0;
    for (const item of validItems) {
      const createdRes = await apiFetch('/api/rules', {
        method: 'POST',
        body: JSON.stringify({
          bot_id: activeBotId,
          target_role: item.target_role,
          exact_keywords: item.exact_keywords,
          contains_keywords: item.contains_keywords,
          reply: item.reply,
          is_default: item.is_default ? 1 : 0,
          pause_bot: item.pause_bot ? 1 : 0,
          expects_followup: item.expects_followup ? 1 : 0,
          followup_keywords: item.followup_keywords,
          followup_reply: item.followup_reply,
          followup_pause_bot: item.followup_pause_bot ? 1 : 0,
          media_url: item.media_url || '',
          sort_order: Number(item.sort_order ?? 10),
          is_active: item.is_active ? 1 : 0
        })
      });

      const createdId = createdRes?.id ?? createdRes?.rule?.id ?? createdRes?.data?.id;
      if (createdId !== undefined && createdId !== null && (!item.is_active || item.media_url)) {
        try {
          await apiFetch(`/api/rules/${encodeURIComponent(createdId)}`, {
            method: 'PUT',
            body: JSON.stringify({
              bot_id: activeBotId,
              is_active: item.is_active ? 1 : 0,
              media_url: item.media_url || ''
            })
          });
        } catch (_) {}
      }

      importedCount += 1;
    }

    alert(
      `Import selesai untuk akun ${activeBotId}: ${deletedCount} aturan lama dihapus, ${importedCount} aturan baru berhasil dimasukkan.`
    );

    if (typeof window.focusFeatureCard === 'function') {
      window.focusFeatureCard('rulesListCard', 'tab-rules');
    } else if (typeof selectSubFeature === 'function') {
      selectSubFeature('rulesListCard');
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal mengimpor file JSON aturan: ${err.message}`);
  } finally {
    event.target.value = '';
  }
}
