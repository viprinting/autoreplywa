/* SUPPLIER_CONTACTS_UI_TAB_PAGE */
(function () {
  'use strict';

  if (window.__SUPPLIER_CONTACTS_UI_LOADED__) return;
  window.__SUPPLIER_CONTACTS_UI_LOADED__ = true;

  const state = {
    suppliers: [],
    pending: [],
    search: '',
    category: 'ALL',
    loading: false,
    tabActive: false,
    editingItem: null
  };

  function isBasicUiMode() {
    try {
      return (
        document.documentElement.classList.contains('ui-mode-basic') ||
        (document.body && document.body.classList.contains('ui-mode-basic')) ||
        localStorage.getItem('wa_dashboard_ui_mode_v1') === 'basic'
      );
    } catch (_) {
      return false;
    }
  }

  function getActiveBotId() {
    if (window.AppState && window.AppState.ACTIVE_BOT_ID) return String(window.AppState.ACTIVE_BOT_ID).trim();
    const selectors = [
      '#accountSelect',
      '#botIdSelect',
      '#activeBotSelect',
      '#botSelector',
      '#selectBotId',
      'select[name="botId"]',
      '[data-active-bot-id]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const val = el.value || el.getAttribute('data-active-bot-id');
        if (val && String(val).trim()) return String(val).trim();
      }
    }
    const globalCandidates = [
      window.currentBotId,
      window.activeBotId,
      window.selectedBotId,
      localStorage.getItem('activeBotId'),
      localStorage.getItem('selectedBotId'),
      localStorage.getItem('botId')
    ];
    for (const cand of globalCandidates) {
      if (cand && String(cand).trim()) return String(cand).trim();
    }
    return 'bot_utama';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateShort(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function showToast(message, isError = false) {
    if (typeof window.showToast === 'function') {
      try {
        window.showToast(message, isError ? 'error' : 'success');
        return;
      } catch (_) {}
    }
    let toast = document.getElementById('sup-toast-box');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'sup-toast-box';
      toast.style.cssText = [
        'position:fixed',
        'bottom:22px',
        'right:22px',
        'z-index:100010',
        'padding:11px 16px',
        'border-radius:10px',
        'font-size:13px',
        'font-weight:600',
        'color:#ffffff',
        'box-shadow:0 10px 25px rgba(15,23,42,0.2)',
        'transition:opacity 0.2s ease',
        'max-width:360px'
      ].join(';');
      document.body.appendChild(toast);
    }
    toast.style.background = isError ? '#dc2626' : '#059669';
    toast.textContent = message;
    toast.style.opacity = '1';
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.opacity = '0';
    }, 3200);
  }

  function resolveBackendBaseUrl() {
    if (typeof window.getWwebjsServerUrl === 'function') {
      try {
        const u = window.getWwebjsServerUrl();
        if (u && /^https?:\/\//i.test(u)) return u.replace(/\/+$/, '');
      } catch (_) {}
    }
    if (typeof window.getApiBaseUrl === 'function') {
      try {
        const u = window.getApiBaseUrl();
        if (u && /^https?:\/\//i.test(u)) return u.replace(/\/+$/, '');
      } catch (_) {}
    }
    const candidates = [
      window.API_BASE_URL,
      window.SERVER_URL,
      window.backendUrl,
      localStorage.getItem('wwebjsServerUrl'),
      localStorage.getItem('serverUrl'),
      localStorage.getItem('apiBaseUrl'),
      localStorage.getItem('backendUrl')
    ];
    for (const c of candidates) {
      if (c && /^https?:\/\//i.test(String(c).trim())) {
        return String(c).trim().replace(/\/+$/, '');
      }
    }
    return '';
  }

  function resolveApiSecret() {
    const secrets = [
      window.API_SECRET,
      window.apiSecret,
      localStorage.getItem('apiSecret'),
      localStorage.getItem('API_SECRET'),
      localStorage.getItem('wa_api_secret')
    ];
    for (const s of secrets) {
      if (s && String(s).trim()) return String(s).trim();
    }
    return '';
  }

  async function apiRequest(url, options = {}) {
    const botId = getActiveBotId();
    const sep = url.includes('?') ? '&' : '?';
    const pathWithBot = url.includes('botId=')
      ? url
      : `${url}${sep}botId=${encodeURIComponent(botId)}`;

    const baseUrl = resolveBackendBaseUrl();
    const fullUrl = /^https?:\/\//i.test(pathWithBot)
      ? pathWithBot
      : `${baseUrl}${pathWithBot}`;

    const apiSecret = resolveApiSecret();
    const headers = Object.assign(
      {
        'Content-Type': 'application/json',
        'x-bot-id': botId,
        'x-wa-engine': 'wwebjs'
      },
      apiSecret ? { 'x-api-secret': apiSecret, Authorization: `Bearer ${apiSecret}` } : {},
      options.headers || {}
    );

    const resp = await fetch(fullUrl, Object.assign({}, options, { headers }));
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  function cleanupLegacyElements() {
    ['sup-floating-trigger', 'sup-contacts-modal-wrap', 'sup-contacts-inline-card', 'sup-contacts-ui-styles'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
  }

  function ensureTabMounts() {
    const tabNav = document.querySelector('.tab-nav');
    if (tabNav && !document.getElementById('tabBtnSupplier')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'tabBtnSupplier';
      btn.className = 'tab-btn';
      btn.setAttribute('data-tab', 'tab-supplier');
      btn.innerHTML = `
        <span>📇 Kontak Supplier</span>
        <span id="supTabPendingBadge" class="sup-tab-badge hidden">0</span>
      `;
      tabNav.appendChild(btn);
    }

    const existingTabContent = document.querySelector('.tab-content');
    const mainHost = existingTabContent
      ? existingTabContent.parentElement
      : document.querySelector('.dashboard-grid > main') || document.querySelector('.container');

    if (mainHost && !document.getElementById('tab-supplier')) {
      const section = document.createElement('div');
      section.id = 'tab-supplier';
      section.className = 'tab-content hidden';
      mainHost.appendChild(section);
    }
  }

  function updateTabBadge() {
    const badge = document.getElementById('supTabPendingBadge');
    if (!badge) return;
    const pCount = state.pending.length;
    if (pCount > 0) {
      badge.textContent = `${pCount} Pending`;
      badge.classList.remove('hidden');
    } else {
      badge.textContent = '0';
      badge.classList.add('hidden');
    }
  }

  function isSupplierTabAllowed() {
    if (isBasicUiMode()) return false;
    const activeTab = window.AppState && window.AppState.ACTIVE_TAB;
    if (activeTab && activeTab !== 'tab-supplier' && activeTab !== 'supplier') {
      return false;
    }
    const otherVisible = document.querySelector('.tab-content:not(#tab-supplier):not(.hidden)');
    if (otherVisible) return false;
    return state.tabActive === true;
  }

  function activateSupplierTab() {
    if (isBasicUiMode()) {
      deactivateSupplierTab();
      return;
    }
    ensureTabMounts();
    state.tabActive = true;
    window.AppState = window.AppState || {};
    window.AppState.ACTIVE_TAB = 'tab-supplier';

    document.querySelectorAll('.tab-nav .tab-btn').forEach((btn) => {
      const t = btn.getAttribute('data-tab');
      const match = t === 'tab-supplier' || t === 'supplier';
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-selected', match ? 'true' : 'false');
    });

    document.querySelectorAll('.tab-content').forEach((pane) => {
      if (pane.id === 'tab-supplier') {
        pane.classList.remove('hidden');
        pane.classList.add('active');
      } else {
        pane.classList.add('hidden');
        pane.classList.remove('active');
      }
    });

    const sidebarList = document.getElementById('featureSidebarList');
    if (sidebarList) {
      sidebarList.innerHTML = `
        <button type="button" class="sidebar-feature-btn active" data-feature="supplier-list">
          <span>📇 Daftar & Antrean Supplier</span>
        </button>
      `;
    }

    if (typeof window.updateFonnteProUi === 'function') {
      window.updateFonnteProUi();
    }

    renderAll();
    loadSupplierData();
  }

  function deactivateSupplierTab() {
    state.tabActive = false;
    state.editingItem = null;
    const btn = document.getElementById('tabBtnSupplier');
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-selected', 'false');
    }
    const pane = document.getElementById('tab-supplier');
    if (pane) {
      pane.classList.add('hidden');
      pane.classList.remove('active');
    }
  }

  function renderPageContent() {
    const pendingCount = state.pending.length;
    const isFormOpen = Boolean(state.editingItem);

    const pendingHtml = pendingCount > 0
      ? `
        <div class="sup-pending-box">
          <div class="sup-pending-head">
            <strong style="font-size:13.5px;color:#b45309;">
              ⏳ Antrean Konfirmasi Kontak Supplier (${pendingCount})
            </strong>
            <span style="font-size:11.5px;color:#78350f;">Nomor pengirim nota baru menunggu persetujuan disimpan</span>
          </div>
          ${state.pending.map((item) => {
            const cat = String(item.category || 'PEMBELIAN').toUpperCase();
            return `
              <div class="sup-pending-item" data-pending-id="${item.id}">
                <div style="flex:1;min-width:210px;">
                  <div style="font-weight:700;font-size:13px;color:#0f172a;">
                    #${escapeHtml(item.confirm_code)} • +${escapeHtml(item.phone)}
                    ${item.nota_queue_id ? `<span style="font-size:11px;color:#64748b;font-weight:500;">(Ref Nota #${escapeHtml(item.nota_queue_id)})</span>` : ''}
                  </div>
                  <div style="font-size:12px;color:#475569;margin-top:2px;">
                    Nota: <b>${escapeHtml(item.nota_supplier_name || '-')}</b> • Profil WA: <b>${escapeHtml(item.wa_push_name || '-')}</b>
                  </div>
                </div>
                <div class="sup-pending-actions">
                  <input
                    type="text"
                    class="sup-input sup-pending-name"
                    value="${escapeHtml(item.proposed_name || '')}"
                    placeholder="Nama Kontak Supplier"
                  />
                  <select class="sup-select sup-pending-cat">
                    <option value="PEMBELIAN" ${cat === 'PEMBELIAN' ? 'selected' : ''}>PEMBELIAN</option>
                    <option value="OPERASIONAL" ${cat === 'OPERASIONAL' ? 'selected' : ''}>OPERASIONAL</option>
                    <option value="UMUM" ${cat === 'UMUM' ? 'selected' : ''}>UMUM</option>
                  </select>
                  <button type="button" class="success sm" data-action="approve-pending" data-id="${item.id}">
                    ✓ Simpan
                  </button>
                  <button type="button" class="danger sm" data-action="reject-pending" data-id="${item.id}">
                    ✕ Abaikan
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `
      : '';

    const formHtml = isFormOpen
      ? `
        <form class="sup-form-grid" id="sup-editor-form">
          <div>
            <label>Nama Supplier / Toko *</label>
            <input type="text" name="name" required
              placeholder="Contoh: Toko Kertas Jaya"
              value="${escapeHtml(state.editingItem?.name || '')}" />
          </div>
          <div>
            <label>Nomor WhatsApp *</label>
            <input type="text" name="phone" required
              placeholder="Contoh: 081234567890"
              value="${escapeHtml(state.editingItem?.phone || '')}" />
          </div>
          <div>
            <label>Kategori</label>
            <select name="category">
              <option value="PEMBELIAN" ${(state.editingItem?.category || 'PEMBELIAN') === 'PEMBELIAN' ? 'selected' : ''}>PEMBELIAN (Bahan / Stok)</option>
              <option value="OPERASIONAL" ${state.editingItem?.category === 'OPERASIONAL' ? 'selected' : ''}>OPERASIONAL (Listrik / Servis / Biaya)</option>
              <option value="UMUM" ${state.editingItem?.category === 'UMUM' ? 'selected' : ''}>UMUM</option>
            </select>
          </div>
          <div>
            <label>Catatan (Opsional)</label>
            <input type="text" name="notes"
              placeholder="Misal: Kertas Art Paper, Tinta, dll"
              value="${escapeHtml(state.editingItem?.notes || '')}" />
          </div>
          <div class="sup-form-footer">
            <label class="sup-checkbox-label">
              <input type="checkbox" name="syncGoogle" checked />
              Sinkronkan ke Google Contacts (jika terhubung)
            </label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="secondary sm" data-action="cancel-edit">Batal</button>
              <button type="submit" class="success sm">
                ${state.editingItem?.id ? '💾 Simpan Perubahan' : '➕ Simpan Kontak Supplier'}
              </button>
            </div>
          </div>
        </form>
      `
      : '';

    const rowsHtml = state.suppliers.length
      ? state.suppliers.map((sup) => {
          const cat = String(sup.category || 'PEMBELIAN').toUpperCase();
          const badgeClass =
            cat === 'OPERASIONAL'
              ? 'sup-badge-operasional'
              : cat === 'UMUM'
                ? 'sup-badge-umum'
                : 'sup-badge-pembelian';
          return `
            <tr>
              <td>
                <div style="font-weight:700;color:#0f172a;">${escapeHtml(sup.name)}</div>
                ${sup.notes ? `<div style="font-size:11.5px;color:#64748b;margin-top:2px;">${escapeHtml(sup.notes)}</div>` : ''}
              </td>
              <td style="white-space:nowrap;">
                <a href="https://wa.me/${encodeURIComponent(sup.phone)}" target="_blank" rel="noopener"
                   style="color:#0284c7;text-decoration:none;font-weight:600;">
                  +${escapeHtml(sup.phone)}
                </a>
              </td>
              <td><span class="sup-badge ${badgeClass}">${escapeHtml(cat)}</span></td>
              <td style="white-space:nowrap;">
                ${sup.google_synced
                  ? '<span style="color:#059669;font-weight:600;font-size:12px;">✓ Google Contacts</span>'
                  : '<span style="color:#64748b;font-size:12px;">Database Lokal</span>'}
              </td>
              <td style="font-size:12px;color:#64748b;white-space:nowrap;">${formatDateShort(sup.last_nota_at || sup.updated_at)}</td>
              <td style="white-space:nowrap;">
                <div style="display:flex;gap:6px;">
                  <button type="button" class="secondary sm" data-action="edit-supplier" data-id="${sup.id}">
                    ✏️ Edit
                  </button>
                  <button type="button" class="danger sm" data-action="delete-supplier" data-id="${sup.id}" data-name="${escapeHtml(sup.name)}">
                    🗑️
                  </button>
                </div>
              </td>
            </tr>
          `;
        }).join('')
      : `
        <tr>
          <td colspan="6" style="text-align:center;padding:28px;color:#64748b;">
            ${state.loading ? 'Memuat daftar kontak supplier...' : 'Belum ada kontak supplier yang tersimpan.'}
          </td>
        </tr>
      `;

    return `
      <div class="card" id="supplierContactsCard">
        <div class="card-header">
          <div>
            <h3 class="sup-title">
              📇 Kontak Supplier & Toko
              <span class="sup-badge sup-badge-count">${state.suppliers.length} Tersimpan</span>
              ${pendingCount > 0 ? `<span class="sup-badge sup-badge-pending">${pendingCount} Menunggu Konfirmasi</span>` : ''}
            </h3>
            <p class="sup-subtitle">Daftar nomor WhatsApp supplier pembelian bahan & operasional terpisah dari kontak pelanggan</p>
          </div>
          <div class="header-actions-group">
            <button type="button" class="success sm" data-action="open-add">
              ➕ Tambah Supplier
            </button>
            <button type="button" class="secondary sm" data-action="refresh">
              🔄 Refresh
            </button>
          </div>
        </div>

        ${pendingHtml}
        ${formHtml}

        <div class="sup-toolbar">
          <input
            type="text"
            class="sup-search-input"
            data-role="search-input"
            placeholder="Cari nama supplier, nomor WA, atau catatan..."
            value="${escapeHtml(state.search)}"
          />
          <select class="sup-category-select" data-role="category-filter">
            <option value="ALL" ${state.category === 'ALL' ? 'selected' : ''}>Semua Kategori</option>
            <option value="PEMBELIAN" ${state.category === 'PEMBELIAN' ? 'selected' : ''}>PEMBELIAN</option>
            <option value="OPERASIONAL" ${state.category === 'OPERASIONAL' ? 'selected' : ''}>OPERASIONAL</option>
            <option value="UMUM" ${state.category === 'UMUM' ? 'selected' : ''}>UMUM</option>
          </select>
        </div>

        <div class="sup-table-wrap">
          <table class="sup-table">
            <thead>
              <tr>
                <th>Nama Supplier</th>
                <th>Nomor WA</th>
                <th>Kategori</th>
                <th>Sinkronisasi</th>
                <th>Nota Terakhir</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function bindTabEvents(container) {
    if (!container || container._supBound) return;
    container._supBound = true;

    container.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');

      if (action === 'refresh') {
        await loadSupplierData();
        return;
      }
      if (action === 'open-add') {
        state.editingItem = { name: '', phone: '', category: 'PEMBELIAN', notes: '' };
        renderAll();
        return;
      }
      if (action === 'cancel-edit') {
        state.editingItem = null;
        renderAll();
        return;
      }
      if (action === 'edit-supplier') {
        const found = state.suppliers.find((s) => String(s.id) === String(id));
        if (found) {
          state.editingItem = Object.assign({}, found);
          renderAll();
        }
        return;
      }
      if (action === 'delete-supplier') {
        const name = btn.getAttribute('data-name') || id;
        if (!window.confirm(`Hapus kontak supplier "${name}"?`)) return;
        try {
          await apiRequest(`/api/supplier-contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
          showToast('Kontak supplier berhasil dihapus.');
          await loadSupplierData();
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }
      if (action === 'approve-pending') {
        const row = btn.closest('.sup-pending-item');
        const customName = row?.querySelector('.sup-pending-name')?.value?.trim() || '';
        const customCategory = row?.querySelector('.sup-pending-cat')?.value || 'PEMBELIAN';
        btn.disabled = true;
        try {
          await apiRequest(`/api/supplier-contacts/pending/${encodeURIComponent(id)}/resolve`, {
            method: 'POST',
            body: JSON.stringify({ action: 'approve', customName, customCategory })
          });
          showToast(`Supplier "${customName || 'baru'}" berhasil disimpan!`);
          await loadSupplierData();
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, true);
        }
        return;
      }
      if (action === 'reject-pending') {
        btn.disabled = true;
        try {
          await apiRequest(`/api/supplier-contacts/pending/${encodeURIComponent(id)}/resolve`, {
            method: 'POST',
            body: JSON.stringify({ action: 'reject' })
          });
          showToast('Permintaan simpan supplier diabaikan.');
          await loadSupplierData();
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, true);
        }
      }
    });

    container.addEventListener('submit', async (e) => {
      const form = e.target.closest('form');
      if (!form) return;
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        name: String(fd.get('name') || '').trim(),
        phone: String(fd.get('phone') || '').trim(),
        category: String(fd.get('category') || 'PEMBELIAN').trim(),
        notes: String(fd.get('notes') || '').trim(),
        syncGoogle: Boolean(fd.get('syncGoogle'))
      };
      try {
        if (state.editingItem && state.editingItem.id) {
          await apiRequest(`/api/supplier-contacts/${encodeURIComponent(state.editingItem.id)}`, {
            method: 'PUT',
            body: JSON.stringify(payload)
          });
          showToast('Kontak supplier berhasil diperbarui.');
        } else {
          await apiRequest('/api/supplier-contacts', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          showToast('Kontak supplier baru berhasil ditambahkan.');
        }
        state.editingItem = null;
        await loadSupplierData();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    let searchTimer = null;
    container.addEventListener('input', (e) => {
      if (e.target.matches('[data-role="search-input"]')) {
        state.search = e.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadSupplierData(), 280);
      }
    });

    container.addEventListener('change', (e) => {
      if (e.target.matches('[data-role="category-filter"]')) {
        state.category = e.target.value;
        loadSupplierData();
      }
    });
  }

  function renderAll() {
    cleanupLegacyElements();
    ensureTabMounts();
    updateTabBadge();

    const pane = document.getElementById('tab-supplier');
    if (!pane) return;

    if (!isSupplierTabAllowed()) {
      if (state.tabActive || !pane.classList.contains('hidden')) {
        deactivateSupplierTab();
      }
      return;
    }

    pane.classList.remove('hidden');
    pane.classList.add('active');
    pane.innerHTML = renderPageContent();
    bindTabEvents(pane);
  }

  async function loadSupplierData() {
    state.loading = true;
    if (isSupplierTabAllowed()) renderAll();
    try {
      const qs = new URLSearchParams();
      if (state.search) qs.set('search', state.search);
      if (state.category && state.category !== 'ALL') qs.set('category', state.category);
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';
      const data = await apiRequest(`/api/supplier-contacts${queryStr}`);
      state.suppliers = Array.isArray(data.suppliers) ? data.suppliers : [];
      state.pending = Array.isArray(data.pending) ? data.pending : [];
    } catch (err) {
      console.warn('[SUPPLIER_UI] Gagal memuat data supplier:', err.message);
    } finally {
      state.loading = false;
      renderAll();
    }
  }

  function observeOtherTabs() {
    if (typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      if (!state.tabActive) return;
      const otherVisible = document.querySelector('.tab-content:not(#tab-supplier):not(.hidden)');
      if (otherVisible || isBasicUiMode()) {
        deactivateSupplierTab();
      }
    });
    document.querySelectorAll('.tab-content').forEach((el) => {
      if (el.id !== 'tab-supplier') {
        obs.observe(el, { attributes: true, attributeFilter: ['class'] });
      }
    });
  }

  function hookTabNavigation() {
    document.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('.tab-nav .tab-btn');
      if (tabBtn) {
        const targetTab = tabBtn.getAttribute('data-tab');
        if (targetTab === 'tab-supplier' || targetTab === 'supplier') {
          e.preventDefault();
          e.stopPropagation();
          activateSupplierTab();
        } else if (state.tabActive) {
          deactivateSupplierTab();
        }
        return;
      }

      const fnBtn = e.target.closest('.fonnte-nav-item');
      if (fnBtn) {
        const fnTab = fnBtn.getAttribute('data-fn-tab');
        if (fnTab === 'tab-supplier' || fnTab === 'supplier') {
          e.preventDefault();
          e.stopPropagation();
          activateSupplierTab();
        } else if (state.tabActive) {
          deactivateSupplierTab();
        }
      }
    }, true);

    if (typeof window.switchTab === 'function' && !window.switchTab._supWrapped) {
      const origSwitchTab = window.switchTab;
      const wrapped = function (tabName) {
        if (tabName === 'tab-supplier' || tabName === 'supplier') {
          activateSupplierTab();
          return;
        }
        if (state.tabActive) {
          deactivateSupplierTab();
        }
        return origSwitchTab.apply(this, arguments);
      };
      wrapped._supWrapped = true;
      window.switchTab = wrapped;
    }

    if (typeof window.focusFeatureCard === 'function' && !window.focusFeatureCard._supWrapped) {
      const origFocus = window.focusFeatureCard;
      const wrappedFocus = function (targetId, tabId) {
        const targetEl = targetId ? document.getElementById(targetId) : null;
        const resolvedTab = tabId || (targetEl && targetEl.closest('.tab-content') ? targetEl.closest('.tab-content').id : '');
        if (resolvedTab && resolvedTab !== 'tab-supplier' && resolvedTab !== 'supplier' && state.tabActive) {
          deactivateSupplierTab();
        }
        return origFocus.apply(this, arguments);
      };
      wrappedFocus._supWrapped = true;
      window.focusFeatureCard = wrappedFocus;
    }

    if (typeof window.syncTabFeatureCards === 'function' && !window.syncTabFeatureCards._supWrapped) {
      const origSyncCards = window.syncTabFeatureCards;
      const wrappedSyncCards = function (targetId, explicitTab) {
        const resolvedTab = explicitTab || (window.AppState && window.AppState.ACTIVE_TAB) || '';
        if (resolvedTab && resolvedTab !== 'tab-supplier' && resolvedTab !== 'supplier' && state.tabActive) {
          deactivateSupplierTab();
        }
        return origSyncCards.apply(this, arguments);
      };
      wrappedSyncCards._supWrapped = true;
      window.syncTabFeatureCards = wrappedSyncCards;
    }

    window.openSupplierContactsTab = activateSupplierTab;
    window.deactivateSupplierTab = deactivateSupplierTab;
  }

  function init() {
    deactivateSupplierTab();
    renderAll();
    hookTabNavigation();
    observeOtherTabs();
    loadSupplierData();

    document.addEventListener('change', (e) => {
      if (e.target && e.target.matches('#accountSelect, #botIdSelect, #activeBotSelect, #botSelector, #selectBotId, select[name="botId"]')) {
        loadSupplierData();
      }
    });

    window.addEventListener('wa:ui-mode-changed', (ev) => {
      const nextMode = ev && ev.detail ? ev.detail.mode : '';
      if (nextMode === 'basic') {
        deactivateSupplierTab();
      }
      renderAll();
    });

    setInterval(() => {
      if (!document.hidden && !state.editingItem && !isBasicUiMode()) {
        loadSupplierData();
      }
    }, 30000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();