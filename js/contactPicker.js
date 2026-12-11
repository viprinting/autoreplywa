// ============================================================================
// MODAL PEMILIH KONTAK WA, SINKRONISASI PERANGKAT, & PREVIEW NOMOR DIKECUALIKAN
// ============================================================================
function normalizeWaDigits(raw) {
  let digits = String(raw || '')
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@lid$/i, '')
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

function resolveContactTargetField(targetType) {
  if (targetType === 'admin') {
    return document.getElementById('adminNumbersInput');
  }
  if (targetType === 'excluded') {
    return document.getElementById('excludedNumbersInput');
  }
  return null;
}

function parseExistingTargetNumbers(fieldEl) {
  if (!fieldEl) return [];
  const unique = new Set();
  String(fieldEl.value || '')
    .split(/[\n,;]+/)
    .forEach((item) => {
      const norm = normalizeWaDigits(item);
      if (norm.length >= 8) unique.add(norm);
    });
  return Array.from(unique);
}

function buildContactLookupMapForBot(botId) {
  const state = window.AppState;
  const map = new Map();

  // 1. Dari cache rawLogsCache (fallback awal sebelum API kontak dimuat)
  (state.rawLogsCache || []).forEach((row) => {
    const phone = normalizeWaDigits(row.sender_number || row.sender_jid);
    const name = String(row.sender_name || '').trim();
    if (phone && name && !name.startsWith('+')) {
      map.set(phone, { phone, name, source: 'chat_history' });
    }
  });

  // 2. Dari cache kontak tersinkronisasi (waContactsCache) - prioritas tertinggi
  const cachedContacts = Array.isArray(state.waContactsCache?.[botId])
    ? state.waContactsCache[botId]
    : [];
  for (const c of cachedContacts) {
    const phone = normalizeWaDigits(c.phone);
    if (!phone) continue;
    map.set(phone, {
      phone,
      name: String(c.name || `+${phone}`).trim(),
      source: c.source || 'contacts'
    });
  }

  return map;
}

async function loadWaContactsForPicker(forceRefresh = false) {
  const state = window.AppState;
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const listEl = document.getElementById('waContactPickerList');

  if (!forceRefresh && Array.isArray(state.waContactsCache[botId])) {
    renderWaContactPickerList();
    renderExcludedNumbersPreview();
    return;
  }

  if (listEl) {
    listEl.innerHTML = `<div style="padding: 18px; text-align: center; color: #64748b; font-size: 0.85rem;">⏳ Mengambil daftar seluruh kontak WhatsApp...</div>`;
  }

  try {
    const res = await apiFetch(`/api/contacts?bot_id=${encodeURIComponent(botId)}`);
    const contacts = Array.isArray(res?.contacts) ? res.contacts : [];
    state.waContactsCache[botId] = contacts;
    if (botId === (state.ACTIVE_BOT_ID || 'bot_utama')) {
      state.contactsCache = contacts;
    }
    state.contactsCount = contacts.length;

    const contactPill = document.getElementById('contactCountPill');
    if (contactPill) {
      contactPill.textContent = `${contacts.length} Kontak`;
    }
  } catch (_) {
    const fallbackMap = new Map();
    (state.rawLogsCache || []).forEach((row) => {
      const phone = normalizeWaDigits(row.sender_number || row.sender_jid);
      if (phone && phone.length >= 8 && !fallbackMap.has(phone)) {
        fallbackMap.set(phone, {
          phone,
          name: String(row.sender_name || `+${phone}`).trim(),
          source: 'cache'
        });
      }
    });
    state.waContactsCache[botId] = Array.from(fallbackMap.values());
  }

  renderWaContactPickerList();
  renderExcludedNumbersPreview();
}

async function syncDeviceContacts(fromModal = false) {
  const state = window.AppState;
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const listEl = document.getElementById('waContactPickerList');
  const modalBtn = document.getElementById('btnSyncDeviceContactsModal');

  if (modalBtn) {
    modalBtn.disabled = true;
    modalBtn.textContent = '⏳ Menyinkronkan...';
  }
  if (fromModal && listEl) {
    listEl.innerHTML = `<div style="padding: 18px; text-align: center; color: #0284c7; font-size: 0.85rem;">🔄 Menyinkronkan kontak dari perangkat WhatsApp...</div>`;
  }

  try {
    const res = await apiFetch('/api/contacts/sync', {
      method: 'POST',
      timeoutMs: 25000,
      body: JSON.stringify({ bot_id: botId })
    });

    const contacts = Array.isArray(res?.contacts) ? res.contacts : [];
    state.waContactsCache[botId] = contacts;
    state.contactsCount = contacts.length;

    const contactPill = document.getElementById('contactCountPill');
    if (contactPill) {
      contactPill.textContent = `${contacts.length} Kontak`;
    }

    renderWaContactPickerList();
    renderExcludedNumbersPreview();

    if (!fromModal) {
      const statusNote = res?.connected
        ? `Berhasil menyinkronkan ${contacts.length} kontak dari perangkat WhatsApp.`
        : `WhatsApp belum terhubung, menampilkan ${contacts.length} kontak tersimpan di database lokal.`;
      alert(statusNote);
    }
  } catch (err) {
    alert(`Gagal menyinkronkan kontak perangkat: ${err.message}`);
  } finally {
    if (modalBtn) {
      modalBtn.disabled = false;
      modalBtn.textContent = '🔄 Sync Perangkat';
    }
  }
}

function renderExcludedNumbersPreview() {
  const container = document.getElementById('excludedNumbersVisualList');
  const inputEl = document.getElementById('excludedNumbersInput');
  if (!container || !inputEl) return;

  const state = window.AppState;
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';

  // Muat daftar kontak di latar belakang jika belum ada di cache agar nama kontak otomatis muncul
  if (!Array.isArray(state.waContactsCache[botId]) && !state._loadingContactsBg) {
    state._loadingContactsBg = true;
    loadWaContactsForPicker(false).finally(() => {
      state._loadingContactsBg = false;
    });
  }

  const numbers = parseExistingTargetNumbers(inputEl);
  if (numbers.length === 0) {
    container.innerHTML = `<div style="font-size: 0.82rem; color: #64748b;">Belum ada nomor yang dikecualikan.</div>`;
    return;
  }

  const lookupMap = buildContactLookupMapForBot(botId);

  container.innerHTML = numbers
    .map((phone) => {
      const info = lookupMap.get(phone);
      const rawName = info ? String(info.name || '').trim() : '';
      const hasRealName = rawName && !rawName.startsWith('+') && rawName !== phone;
      const displayName = hasRealName ? rawName : 'Kontak Belum Bernama';
      const safePhoneAttr = escapeHtml(phone).replace(/'/g, '&#39;');

      return `
        <div class="excluded-contact-chip">
          <div style="min-width: 0; flex: 1;">
            <div style="font-weight: 600; font-size: 0.86rem; color: ${hasRealName ? '#0f172a' : '#64748b'}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
              ${escapeHtml(displayName)}
            </div>
            <div style="font-size: 0.78rem; color: #475569;">+${escapeHtml(phone)}</div>
          </div>
          <button
            type="button"
            class="danger sm"
            title="Hapus ${escapeHtml(displayName)} (+${escapeHtml(phone)})"
            onclick="removeExcludedNumber('${safePhoneAttr}')"
          >
            ✕
          </button>
        </div>
      `;
    })
    .join('');
}

function removeExcludedNumber(phoneToRemove) {
  const inputEl = document.getElementById('excludedNumbersInput');
  if (!inputEl) return;

  const target = normalizeWaDigits(phoneToRemove);
  const remaining = parseExistingTargetNumbers(inputEl).filter((num) => num !== target);

  inputEl.value = remaining.join('\n');
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  inputEl.dispatchEvent(new Event('change', { bubbles: true }));
}

async function openWaContactPicker(targetType) {
  const state = window.AppState;
  const modal = document.getElementById('waContactPickerModal');
  const titleEl = document.getElementById('waContactPickerTitle');
  const subEl = document.getElementById('waContactPickerSubtitle');
  const searchEl = document.getElementById('waContactPickerSearch');

  if (!modal) return;

  state.contactPickerTarget = targetType;
  state.contactPickerSelected = [];

  if (titleEl && subEl) {
    if (targetType === 'admin') {
      titleEl.textContent = '📇 Pilih Kontak untuk Nomor WA Admin';
      subEl.textContent = 'Centang kontak WhatsApp yang akan diberi akses Admin Bot.';
    } else {
      titleEl.textContent = '📇 Pilih Kontak Dikecualikan Auto-Reply';
      subEl.textContent = 'Centang kontak WhatsApp yang tidak akan dibalas otomatis oleh bot.';
    }
  }

  if (searchEl) searchEl.value = '';
  modal.classList.remove('hidden');

  await loadWaContactsForPicker(false);
  if (searchEl) searchEl.focus();
}

function closeWaContactPicker() {
  const modal = document.getElementById('waContactPickerModal');
  if (modal) modal.classList.add('hidden');
}

function getFilteredPickerContacts() {
  const state = window.AppState;
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const allContacts = Array.isArray(state.waContactsCache[botId]) ? state.waContactsCache[botId] : [];
  const rawQuery = (document.getElementById('waContactPickerSearch')?.value || '').trim().toLowerCase();
  if (!rawQuery) return allContacts;

  const queryDigits = normalizeWaDigits(rawQuery);
  return allContacts.filter((c) => {
    const nameMatch = String(c.name || '').toLowerCase().includes(rawQuery);
    const phoneMatch =
      String(c.phone || '').includes(rawQuery) ||
      (queryDigits && String(c.phone || '').includes(queryDigits));
    return nameMatch || phoneMatch;
  });
}

function toggleSinglePickerContact(phone, isChecked) {
  const state = window.AppState;
  const cleanPhone = normalizeWaDigits(phone);
  if (!cleanPhone) return;

  const selectedSet = new Set(state.contactPickerSelected || []);
  if (isChecked) {
    selectedSet.add(cleanPhone);
  } else {
    selectedSet.delete(cleanPhone);
  }
  state.contactPickerSelected = Array.from(selectedSet);
  updateWaContactPickerCounter();
}

function toggleSelectAllFilteredContacts(selectAll) {
  const state = window.AppState;
  const filtered = getFilteredPickerContacts();
  const selectedSet = new Set(state.contactPickerSelected || []);

  for (const c of filtered) {
    const p = normalizeWaDigits(c.phone);
    if (!p) continue;
    if (selectAll) {
      selectedSet.add(p);
    } else {
      selectedSet.delete(p);
    }
  }

  state.contactPickerSelected = Array.from(selectedSet);
  renderWaContactPickerList();
}

function updateWaContactPickerCounter() {
  const badge = document.getElementById('waContactPickerSelectedBadge');
  const count = (window.AppState.contactPickerSelected || []).length;
  if (badge) {
    badge.textContent = `${count} kontak dipilih`;
  }
}

function renderWaContactPickerList() {
  const state = window.AppState;
  const listEl = document.getElementById('waContactPickerList');
  const countInfoEl = document.getElementById('waContactPickerCountInfo');
  if (!listEl) return;

  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const totalAll = (state.waContactsCache[botId] || []).length;
  const filtered = getFilteredPickerContacts();
  const selectedSet = new Set(state.contactPickerSelected || []);

  const targetField = resolveContactTargetField(state.contactPickerTarget);
  const existingSet = new Set(parseExistingTargetNumbers(targetField));

  if (countInfoEl) {
    countInfoEl.textContent = `Menampilkan ${filtered.length} dari ${totalAll} kontak WA`;
  }
  updateWaContactPickerCounter();

  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="padding: 18px; text-align: center; color: #64748b; font-size: 0.85rem;">Tidak ada kontak WhatsApp yang cocok dengan pencarian. Klik "🔄 Sync Perangkat" jika kontak baru saja ditambahkan di HP.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((c) => {
      const phone = normalizeWaDigits(c.phone);
      const name = String(c.name || `+${phone}`);
      const isChecked = selectedSet.has(phone);
      const alreadyAdded = existingSet.has(phone);
      const isDevice = c.source === 'device_contact' || c.source === 'contacts';
      const safePhoneAttr = escapeHtml(phone).replace(/'/g, '&#39;');

      return `
        <label class="wa-contact-row ${isChecked ? 'is-selected' : ''}">
          <input
            type="checkbox"
            ${isChecked ? 'checked' : ''}
            onchange="toggleSinglePickerContact('${safePhoneAttr}', this.checked)"
          />
          <div style="min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center; gap: 6px;">
              <span style="font-weight: 600; font-size: 0.88rem; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                ${escapeHtml(name)}
              </span>
              ${isDevice ? `<span class="sync-pill ok" style="font-size: 0.68rem;">📱 HP</span>` : ''}
            </div>
            <div style="font-size: 0.78rem; color: #64748b;">+${escapeHtml(phone)}</div>
          </div>
          ${alreadyAdded ? `<span class="sync-pill ok">✓ Sudah di daftar</span>` : ''}
        </label>
      `;
    })
    .join('');
}

function applySelectedWaContacts() {
  const state = window.AppState;
  const targetField = resolveContactTargetField(state.contactPickerTarget);
  if (!targetField) {
    alert('Kolom input target tidak ditemukan di halaman.');
    return;
  }

  const existingNumbers = parseExistingTargetNumbers(targetField);
  const newlySelected = (state.contactPickerSelected || []).map((n) => normalizeWaDigits(n)).filter(Boolean);
  const mergedUnique = Array.from(new Set([...existingNumbers, ...newlySelected]));

  targetField.value =
    state.contactPickerTarget === 'excluded'
      ? mergedUnique.join('\n')
      : mergedUnique.join(', ');

  targetField.dispatchEvent(new Event('input', { bubbles: true }));
  targetField.dispatchEvent(new Event('change', { bubbles: true }));

  closeWaContactPicker();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modal = document.getElementById('waContactPickerModal');
    if (modal && !modal.classList.contains('hidden')) {
      closeWaContactPicker();
    }
  }
});

window.loadWaContactsForPicker = loadWaContactsForPicker;
window.syncDeviceContacts = syncDeviceContacts;
window.renderExcludedNumbersPreview = renderExcludedNumbersPreview;
window.removeExcludedNumber = removeExcludedNumber;
window.openWaContactPicker = openWaContactPicker;
window.closeWaContactPicker = closeWaContactPicker;
window.toggleSinglePickerContact = toggleSinglePickerContact;
window.toggleSelectAllFilteredContacts = toggleSelectAllFilteredContacts;
window.renderWaContactPickerList = renderWaContactPickerList;
window.applySelectedWaContacts = applySelectedWaContacts;