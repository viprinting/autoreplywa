/* SUPPLIER_CONTACTS_UI_STAGE4_CLEAN_LIGHT */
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
    modalOpen: false,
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

  function injectStyles() {
    if (document.getElementById('sup-contacts-ui-styles')) return;
    const style = document.createElement('style');
    style.id = 'sup-contacts-ui-styles';
    style.textContent = `
      .sup-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.52);
        backdrop-filter: blur(2px);
        z-index: 100000;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        box-sizing: border-box;
      }
      .sup-modal-dialog {
        width: 100%;
        max-width: 920px;
        max-height: 88vh;
        display: flex;
        flex-direction: column;
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        box-shadow: 0 24px 50px rgba(15, 23, 42, 0.22);
        overflow: hidden;
        font-family: inherit;
      }
      .sup-modal-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 18px 22px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
      }
      .sup-modal-body {
        padding: 20px 22px;
        overflow-y: auto;
        flex: 1;
      }
      .sup-title {
        font-size: 16.5px;
        font-weight: 700;
        color: #0f172a;
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0;
      }
      .sup-subtitle {
        font-size: 12px;
        color: #64748b;
        margin: 3px 0 0 0;
      }
      .sup-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
      }
      .sup-badge-count {
        background: #dcfce7;
        color: #15803d;
        border: 1px solid #bbf7d0;
      }
      .sup-badge-pending {
        background: #fef3c7;
        color: #b45309;
        border: 1px solid #fde68a;
      }
      .sup-badge-pembelian {
        background: #ecfdf5;
        color: #047857;
        border: 1px solid #a7f3d0;
      }
      .sup-badge-operasional {
        background: #eff6ff;
        color: #1d4ed8;
        border: 1px solid #bfdbfe;
      }
      .sup-badge-umum {
        background: #f1f5f9;
        color: #475569;
        border: 1px solid #cbd5e1;
      }
      .sup-btn {
        border: 1px solid transparent;
        border-radius: 8px;
        padding: 7px 13px;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .sup-btn-primary {
        background: #10b981;
        color: #ffffff;
      }
      .sup-btn-primary:hover {
        background: #059669;
      }
      .sup-btn-secondary {
        background: #ffffff;
        color: #334155;
        border-color: #cbd5e1;
      }
      .sup-btn-secondary:hover {
        background: #f1f5f9;
      }
      .sup-btn-danger {
        background: #fef2f2;
        color: #dc2626;
        border-color: #fecaca;
      }
      .sup-btn-danger:hover {
        background: #fee2e2;
      }
      .sup-btn-sm {
        padding: 5px 10px;
        font-size: 12px;
      }
      .sup-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-bottom: 14px;
      }
      .sup-input, .sup-select {
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        padding: 8px 12px;
        font-size: 13px;
        outline: none;
        box-sizing: border-box;
      }
      .sup-input:focus, .sup-select:focus {
        border-color: #10b981;
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.14);
      }
      .sup-pending-box {
        background: #fffbeb;
        border: 1px solid #fde68a;
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 16px;
      }
      .sup-pending-item {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        border-radius: 9px;
        background: #ffffff;
        border: 1px solid #fef3c7;
        margin-top: 8px;
      }
      .sup-form-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        padding: 14px;
        border-radius: 12px;
        margin-bottom: 16px;
      }
      .sup-table-wrap {
        width: 100%;
        overflow-x: auto;
        border: 1px solid #e2e8f0;
        border-radius: 10px;
      }
      .sup-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
        background: #ffffff;
      }
      .sup-table th {
        background: #f8fafc;
        color: #475569;
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        text-align: left;
        padding: 10px 12px;
        border-bottom: 1px solid #e2e8f0;
        white-space: nowrap;
      }
      .sup-table td {
        padding: 10px 12px;
        border-bottom: 1px solid #f1f5f9;
        color: #1e293b;
        vertical-align: middle;
      }
      .sup-table tbody tr:hover {
        background: #f8fafc;
      }
      .sup-floating-trigger {
        position: fixed;
        bottom: 18px;
        left: 18px;
        z-index: 9990;
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #cbd5e1;
        border-radius: 999px;
        padding: 8px 15px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
        display: inline-flex;
        align-items: center;
        gap: 8px;
        transition: transform 0.12s ease, box-shadow 0.15s ease;
      }
      .sup-floating-trigger:hover {
        background: #f8fafc;
        border-color: #10b981;
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.18);
      }
    `;
    document.head.appendChild(style);
  }

  function renderModalContent() {
    const pendingCount = state.pending.length;
    const isFormOpen = Boolean(state.editingItem);

    const pendingHtml = pendingCount > 0
      ? `
        <div class="sup-pending-box">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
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
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
                  <input
                    type="text"
                    class="sup-input sup-pending-name"
                    value="${escapeHtml(item.proposed_name || '')}"
                    placeholder="Nama Kontak Supplier"
                    style="min-width:170px;padding:6px 10px;"
                  />
                  <select class="sup-select sup-pending-cat" style="padding:6px 10px;">
                    <option value="PEMBELIAN" ${cat === 'PEMBELIAN' ? 'selected' : ''}>PEMBELIAN</option>
                    <option value="OPERASIONAL" ${cat === 'OPERASIONAL' ? 'selected' : ''}>OPERASIONAL</option>
                    <option value="UMUM" ${cat === 'UMUM' ? 'selected' : ''}>UMUM</option>
                  </select>
                  <button type="button" class="sup-btn sup-btn-primary sup-btn-sm" data-action="approve-pending" data-id="${item.id}">
                    ✓ Simpan
                  </button>
                  <button type="button" class="sup-btn sup-btn-danger sup-btn-sm" data-action="reject-pending" data-id="${item.id}">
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
            <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:4px;">Nama Supplier / Toko *</label>
            <input type="text" name="name" class="sup-input" style="width:100%;" required
              placeholder="Contoh: Toko Kertas Jaya"
              value="${escapeHtml(state.editingItem?.name || '')}" />
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:4px;">Nomor WhatsApp *</label>
            <input type="text" name="phone" class="sup-input" style="width:100%;" required
              placeholder="Contoh: 081234567890"
              value="${escapeHtml(state.editingItem?.phone || '')}" />
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:4px;">Kategori</label>
            <select name="category" class="sup-select" style="width:100%;">
              <option value="PEMBELIAN" ${(state.editingItem?.category || 'PEMBELIAN') === 'PEMBELIAN' ? 'selected' : ''}>PEMBELIAN (Bahan / Stok)</option>
              <option value="OPERASIONAL" ${state.editingItem?.category === 'OPERASIONAL' ? 'selected' : ''}>OPERASIONAL (Listrik / Servis / Biaya)</option>
              <option value="UMUM" ${state.editingItem?.category === 'UMUM' ? 'selected' : ''}>UMUM</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:11.5px;font-weight:600;color:#475569;margin-bottom:4px;">Catatan (Opsional)</label>
            <input type="text" name="notes" class="sup-input" style="width:100%;"
              placeholder="Misal: Kertas Art Paper, Tinta, dll"
              value="${escapeHtml(state.editingItem?.notes || '')}" />
          </div>
          <div style="grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-top:4px;border-top:1px solid #e2e8f0;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:#334155;cursor:pointer;">
              <input type="checkbox" name="syncGoogle" checked />
              Sinkronkan ke Google Contacts (jika terhubung)
            </label>
            <div style="display:flex;gap:8px;">
              <button type="button" class="sup-btn sup-btn-secondary sup-btn-sm" data-action="cancel-edit">Batal</button>
              <button type="submit" class="sup-btn sup-btn-primary sup-btn-sm">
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
                  <button type="button" class="sup-btn sup-btn-secondary sup-btn-sm" data-action="edit-supplier" data-id="${sup.id}">
                    ✏️ Edit
                  </button>
                  <button type="button" class="sup-btn sup-btn-danger sup-btn-sm" data-action="delete-supplier" data-id="${sup.id}" data-name="${escapeHtml(sup.name)}">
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
      <div class="sup-modal-header">
        <div>
          <h3 class="sup-title">
            📇 Kontak Supplier & Toko
            <span class="sup-badge sup-badge-count">${state.suppliers.length} Tersimpan</span>
            ${pendingCount > 0 ? `<span class="sup-badge sup-badge-pending">${pendingCount} Menunggu Konfirmasi</span>` : ''}
          </h3>
          <p class="sup-subtitle">Daftar nomor WhatsApp supplier pembelian bahan & operasional terpisah dari kontak pelanggan</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <button type="button" class="sup-btn sup-btn-primary sup-btn-sm" data-action="open-add">
            ➕ Tambah Supplier
          </button>
          <button type="button" class="sup-btn sup-btn-secondary sup-btn-sm" data-action="refresh">
            🔄 Refresh
          </button>
          <button type="button" class="sup-btn sup-btn-secondary sup-btn-sm" data-action="close-modal">
            ✕ Tutup
          </button>
        </div>
      </div>

      <div class="sup-modal-body">
        ${pendingHtml}
        ${formHtml}

        <div class="sup-toolbar">
          <input
            type="text"
            class="sup-input"
            data-role="search-input"
            placeholder="Cari nama supplier, nomor WA, atau catatan..."
            value="${escapeHtml(state.search)}"
            style="flex:1;min-width:220px;"
          />
          <select class="sup-select" data-role="category-filter" style="min-width:170px;">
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

  function bindModalEvents(dialog) {
    if (!dialog || dialog._supBound) return;
    dialog._supBound = true;

    dialog.addEventListener('click', async (e) => {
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
      if (action === 'close-modal') {
        state.modalOpen = false;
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

    dialog.addEventListener('submit', async (e) => {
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
    dialog.addEventListener('input', (e) => {
      if (e.target.matches('[data-role="search-input"]')) {
        state.search = e.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadSupplierData(), 280);
      }
    });

    dialog.addEventListener('change', (e) => {
      if (e.target.matches('[data-role="category-filter"]')) {
        state.category = e.target.value;
        loadSupplierData();
      }
    });
  }

  function renderAll() {
    if (isBasicUiMode() && !state.modalOpen) {
      const oldTrigger = document.getElementById('sup-floating-trigger');
      if (oldTrigger) oldTrigger.remove();
      return;
    }
    injectStyles();

    // Pastikan kartu lama yang sempat masuk ke modal lain dihapus bersih
    const strayCard = document.getElementById('sup-contacts-inline-card');
    if (strayCard) strayCard.remove();

    // Tombol akses cepat di pojok kiri bawah
    let trigger = document.getElementById('sup-floating-trigger');
    if (!trigger) {
      trigger = document.createElement('button');
      trigger.id = 'sup-floating-trigger';
      trigger.type = 'button';
      trigger.className = 'sup-floating-trigger';
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.modalOpen = true;
        renderAll();
        loadSupplierData();
      });
      document.body.appendChild(trigger);
    }

    const pCount = state.pending.length;
    trigger.innerHTML = `
      <span>📇 Kontak Supplier (${state.suppliers.length})</span>
      ${pCount > 0 ? `<span class="sup-badge sup-badge-pending">${pCount} Pending</span>` : ''}
    `;

    // Modal khusus Kontak Supplier
    let modalWrap = document.getElementById('sup-contacts-modal-wrap');
    if (state.modalOpen) {
      if (!modalWrap) {
        modalWrap = document.createElement('div');
        modalWrap.id = 'sup-contacts-modal-wrap';
        modalWrap.className = 'sup-modal-backdrop';
        modalWrap.addEventListener('click', (e) => {
          if (e.target === modalWrap) {
            state.modalOpen = false;
            state.editingItem = null;
            renderAll();
          }
        });
        document.body.appendChild(modalWrap);
      }
      modalWrap.innerHTML = `<div class="sup-modal-dialog">${renderModalContent()}</div>`;
      bindModalEvents(modalWrap.firstElementChild);
    } else if (modalWrap) {
      modalWrap.remove();
    }
  }

  async function loadSupplierData() {
    if (isBasicUiMode() && !state.modalOpen) return;
    state.loading = true;
    if (state.modalOpen) renderAll();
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

  function init() {
    renderAll();
    loadSupplierData();

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.modalOpen) {
        state.modalOpen = false;
        state.editingItem = null;
        renderAll();
      }
    });

    document.addEventListener('change', (e) => {
      if (e.target && e.target.matches('#accountSelect, #botIdSelect, #activeBotSelect, #botSelector, #selectBotId, select[name="botId"]')) {
        loadSupplierData();
      }
    });

    window.addEventListener('wa:ui-mode-changed', (ev) => {
      const nextMode = ev && ev.detail ? ev.detail.mode : '';
      renderAll();
      if (nextMode !== 'basic') {
        loadSupplierData();
      }
    });

    setInterval(() => {
      if (!document.hidden && !state.editingItem && (!isBasicUiMode() || state.modalOpen)) {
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
