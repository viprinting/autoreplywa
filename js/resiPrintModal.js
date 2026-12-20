// ============================================================================
// MODAL CETAK RESI OTOMATIS (2-TAHAP KONFIRMASI) — AUTOREPLYWA
// ============================================================================
(function () {
  const LS_PRINTER_ID = 'arw_resi_printer_id';
  const state = {
    open: false,
    step: 'select', // select | confirm
    items: [],
    agents: [],
    jobs: [],
    ttlHours: 48,
    selectedIds: new Set(),
    filterMode: 'all', // all | unprinted | ready | expired | missing
    search: '',
    forceReprint: false,
    printerId: 'printer-packing-1',
    loading: false,
    submitting: false,
    pollTimer: null
  };

  function esc(v) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(v);
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function fmtBytes(n) {
    const num = Number(n || 0);
    if (!num) return '';
    if (num < 1024) return num + ' B';
    if (num < 1024 * 1024) return (num / 1024).toFixed(0) + ' KB';
    return (num / (1024 * 1024)).toFixed(2) + ' MB';
  }

  async function req(url, options = {}) {
    if (typeof window.apiFetch === 'function') {
      const res = await window.apiFetch(url, options);
      if (res && typeof res.json === 'function') return await res.json();
      return res;
    }
    throw new Error('Fungsi apiFetch tidak tersedia.');
  }

  function toast(msg, isErr = false) {
    const el = document.getElementById('rpToast');
    if (!el) return;
    el.textContent = msg;
    el.style.background = isErr ? '#dc2626' : '#0f766e';
    el.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.style.display = 'none'; }, 3600);
  }

  function injectStyles() {
    if (document.getElementById('rpModalStyle')) return;
    const s = document.createElement('style');
    s.id = 'rpModalStyle';
    s.textContent = [
      '#rpNavBtn{margin-left:auto;background:#0f766e;color:#fff;border:none;border-radius:10px;padding:7px 12px;font-weight:700;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;}',
      '#rpNavBtn:hover{background:#0d9488;}',
      '#rpOverlay{position:fixed;inset:0;background:rgba(15,23,42,.72);z-index:9999;display:none;align-items:center;justify-content:center;padding:12px;backdrop-filter:blur(2px);}',
      '#rpOverlay.open{display:flex;}',
      '#rpCard{background:#fff;color:#0f172a;width:100%;max-width:980px;max-height:92vh;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:system-ui,-apple-system,sans-serif;}',
      '.rp-head{padding:14px 18px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:space-between;gap:10px;}',
      '.rp-body{padding:14px 18px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:12px;}',
      '.rp-foot{padding:12px 18px;border-top:1px solid #e2e8f0;background:#f8fafc;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;}',
      '.rp-btn{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:9px;padding:7px 11px;font-size:12px;font-weight:700;cursor:pointer;}',
      '.rp-btn:hover{background:#f1f5f9;}',
      '.rp-btn.primary{background:#0f766e;border-color:#0f766e;color:#fff;}',
      '.rp-btn.primary:hover{background:#0d9488;}',
      '.rp-btn.danger{background:#fee2e2;border-color:#fca5a5;color:#991b1b;}',
      '.rp-btn.active{background:#0f172a;border-color:#0f172a;color:#fff;}',
      '.rp-btn:disabled{opacity:.5;cursor:not-allowed;}',
      '.rp-badge{display:inline-block;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:800;}',
      '.rp-ok{background:#dcfce7;color:#166534;}',
      '.rp-warn{background:#fef3c7;color:#92400e;}',
      '.rp-err{background:#fee2e2;color:#991b1b;}',
      '.rp-info{background:#e0f2fe;color:#075985;}',
      '.rp-tbl{width:100%;border-collapse:collapse;font-size:12px;}',
      '.rp-tbl th,.rp-tbl td{border-bottom:1px solid #e2e8f0;padding:8px 7px;text-align:left;vertical-align:top;}',
      '.rp-tbl th{background:#f8fafc;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#475569;position:sticky;top:0;z-index:1;}',
      '.rp-row-box{border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;background:#f8fafc;}',
      '#rpToast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:10010;display:none;color:#fff;padding:10px 16px;border-radius:10px;font-size:12px;font-weight:700;box-shadow:0 10px 25px rgba(0,0,0,.3);}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function mountUi() {
    injectStyles();
    const tabNav = document.querySelector('.tab-nav');
    if (tabNav && !document.getElementById('rpNavBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'rpNavBtn';
      btn.innerHTML = '&#128424; Cetak Resi';
      btn.title = 'Cetak otomatis semua resi pending via Print Agent (Supabase 48 jam)';
      btn.onclick = () => window.openResiPrintModal();
      tabNav.appendChild(btn);
    }

    if (!document.getElementById('rpOverlay')) {
      const ov = document.createElement('div');
      ov.id = 'rpOverlay';
      ov.innerHTML = [
        '<div id="rpCard" role="dialog" aria-modal="true" aria-label="Cetak Resi Otomatis">',
        '  <div class="rp-head">',
        '    <div>',
        '      <div style="font-size:15px;font-weight:900;">&#128424; Cetak Resi Pending Otomatis</div>',
        '      <div id="rpHeadSub" style="font-size:11px;color:#cbd5e1;margin-top:2px;">Arsip permanen di server lokal &bull; file Supabase terhapus otomatis setelah 48 jam</div>',
        '    </div>',
        '    <button type="button" class="rp-btn" onclick="window.closeResiPrintModal()">Tutup</button>',
        '  </div>',
        '  <div id="rpBody" class="rp-body"></div>',
        '  <div id="rpFoot" class="rp-foot"></div>',
        '</div>',
        '<input type="file" id="rpHiddenFile" accept="application/pdf,image/jpeg,image/png,image/webp" style="display:none;">'
      ].join('\n');
      ov.addEventListener('click', (e) => {
        if (e.target === ov) window.closeResiPrintModal();
      });
      document.body.appendChild(ov);
    }

    if (!document.getElementById('rpToast')) {
      const t = document.createElement('div');
      t.id = 'rpToast';
      document.body.appendChild(t);
    }

    try {
      const saved = localStorage.getItem(LS_PRINTER_ID);
      if (saved) state.printerId = saved;
    } catch (_) {}
  }

  function filteredItems() {
    const q = state.search.trim().toUpperCase();
    return state.items.filter((it) => {
      if (state.filterMode === 'unprinted' && it.print_count > 0) return false;
      if (state.filterMode === 'ready' && it.file_state !== 'READY') return false;
      if (state.filterMode === 'expired' && it.file_state !== 'EXPIRED_LOCAL_OK') return false;
      if (state.filterMode === 'missing' && it.file_state !== 'MISSING') return false;
      if (q) {
        const hay = `${it.no_pesanan} ${it.no_resi} ${it.sender} ${it.platform}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function fileBadge(it) {
    if (it.file_state === 'READY') {
      return `<span class="rp-badge rp-ok">Siap di Supabase</span><div style="font-size:10px;color:#64748b;">s/d ${esc(fmtDate(it.storage_expires_at))}</div>`;
    }
    if (it.file_state === 'EXPIRED_LOCAL_OK') {
      return `<span class="rp-badge rp-warn">Kedaluwarsa (&gt;${state.ttlHours}j)</span><div style="font-size:10px;color:#64748b;">Ada di lokal (auto-upload)</div>`;
    }
    return `<span class="rp-badge rp-err">File Belum Ada</span>`;
  }

  function printBadge(it) {
    if (it.print_count > 0) {
      return `<span class="rp-badge rp-info">Dicetak ${it.print_count}x</span><div style="font-size:10px;color:#64748b;">${esc(fmtDate(it.last_printed_at))}</div>`;
    }
    return `<span class="rp-badge rp-warn">Belum Dicetak</span>`;
  }

  function agentStatusHtml() {
    const active = state.agents.find((a) => a.printer_id === state.printerId) || null;
    if (!active) {
      return `<span class="rp-badge rp-warn">Agent ${esc(state.printerId)} belum pernah terdeteksi</span>`;
    }
    if (active.is_online) {
      return `<span class="rp-badge rp-ok">● ONLINE: ${esc(active.agent_name || active.printer_id)}${active.dry_run ? ' (DRY RUN)' : ''}</span> <span style="font-size:11px;color:#64748b;">Printer: ${esc(active.printer_name || 'Default Windows')}</span>`;
    }
    return `<span class="rp-badge rp-err">● OFFLINE: ${esc(active.agent_name || active.printer_id)}</span> <span style="font-size:11px;color:#64748b;">Terakhir: ${esc(fmtDate(active.last_seen_at))}</span>`;
  }

  function renderSelectStep(body, foot) {
    const rows = filteredItems();
    const sumReady = state.items.filter((x) => x.file_state === 'READY').length;
    const sumExp = state.items.filter((x) => x.file_state === 'EXPIRED_LOCAL_OK').length;
    const sumMiss = state.items.filter((x) => x.file_state === 'MISSING').length;
    const sumUnp = state.items.filter((x) => x.print_count === 0).length;

    const jobHtml = state.jobs.length
      ? state.jobs.slice(0, 4).map((j) => {
          const badgeCls = j.status === 'DONE' ? 'rp-ok' : (j.status === 'FAILED' ? 'rp-err' : (j.status === 'PRINTING' || j.status === 'QUEUED' ? 'rp-info' : 'rp-warn'));
          const cancelBtn = j.status === 'QUEUED'
            ? `<button type="button" class="rp-btn danger" style="padding:2px 7px;font-size:10px;" onclick="window._rpCancelJob(${j.id})">Batalkan</button>`
            : '';
          return `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;padding:6px 0;border-bottom:1px dashed #cbd5e1;font-size:11px;">
            <div><b>Job #${j.id}</b> &bull; <span class="rp-badge ${badgeCls}">${esc(j.status)}</span> &bull; Target: <code>${esc(j.printer_id)}</code> &bull; ${j.printed_items}/${j.total_items} tercetak${j.skipped_items ? `, ${j.skipped_items} dilewati` : ''}${j.failed_items ? `, ${j.failed_items} gagal` : ''}</div>
            <div style="display:flex;align-items:center;gap:6px;"><span style="color:#64748b;">${esc(fmtDate(j.created_at))}</span>${cancelBtn}</div>
          </div>`;
        }).join('')
      : '<div style="font-size:11px;color:#64748b;">Belum ada riwayat cetak otomatis.</div>';

    body.innerHTML = [
      `<div class="rp-row-box" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">`,
      `  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">${agentStatusHtml()}</div>`,
      `  <div style="display:flex;align-items:center;gap:6px;font-size:11px;">`,
      `    <label for="rpPrinterId"><b>Printer ID:</b></label>`,
      `    <input id="rpPrinterId" type="text" value="${esc(state.printerId)}" onchange="window._rpSetPrinterId(this.value)" style="width:150px;padding:5px 8px;border:1px solid #cbd5e1;border-radius:8px;font-family:monospace;font-size:11px;">`,
      `    <button type="button" class="rp-btn" onclick="window._rpRefresh()" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Memuat...' : 'Refresh'}</button>`,
      `  </div>`,
      `</div>`,
      `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;">`,
      `  <div style="display:flex;flex-wrap:wrap;gap:5px;">`,
      `    <button type="button" class="rp-btn ${state.filterMode === 'all' ? 'active' : ''}" onclick="window._rpSetFilter('all')">Semua (${state.items.length})</button>`,
      `    <button type="button" class="rp-btn ${state.filterMode === 'unprinted' ? 'active' : ''}" onclick="window._rpSetFilter('unprinted')">Belum Dicetak (${sumUnp})</button>`,
      `    <button type="button" class="rp-btn ${state.filterMode === 'ready' ? 'active' : ''}" onclick="window._rpSetFilter('ready')">Siap Supabase (${sumReady})</button>`,
      `    <button type="button" class="rp-btn ${state.filterMode === 'expired' ? 'active' : ''}" onclick="window._rpSetFilter('expired')">Lewat ${state.ttlHours}j (${sumExp})</button>`,
      `    <button type="button" class="rp-btn ${state.filterMode === 'missing' ? 'active' : ''}" onclick="window._rpSetFilter('missing')">Tanpa File (${sumMiss})</button>`,
      `  </div>`,
      `  <input type="text" placeholder="Cari no. resi / pesanan / pengirim..." value="${esc(state.search)}" oninput="window._rpSetSearch(this.value)" style="min-width:210px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;">`,
      `</div>`,
      `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">`,
      `  <button type="button" class="rp-btn" onclick="window._rpSelectPreset('unprinted_available')">Pilih Semua Belum Dicetak</button>`,
      `  <button type="button" class="rp-btn" onclick="window._rpSelectPreset('all_available')">Pilih Semua yang Ada File</button>`,
      `  <button type="button" class="rp-btn" onclick="window._rpSelectPreset('none')">Kosongkan Pilihan</button>`,
      `  <button type="button" class="rp-btn" onclick="window._rpCleanup()">Bersihkan File Supabase &gt;${state.ttlHours}j</button>`,
      `  <label style="margin-left:auto;font-size:11px;display:inline-flex;align-items:center;gap:5px;cursor:pointer;">`,
      `    <input type="checkbox" ${state.forceReprint ? 'checked' : ''} onchange="window._rpToggleForce(this.checked)"> Izinkan cetak ulang`,
      `  </label>`,
      `</div>`,
      `<div style="border:1px solid #e2e8f0;border-radius:12px;overflow:auto;max-height:310px;">`,
      `  <table class="rp-tbl">`,
      `    <thead><tr>`,
      `      <th style="width:32px;">Pilih</th>`,
      `      <th>No. Pesanan &amp; Resi</th>`,
      `      <th>Pengirim / Platform</th>`,
      `      <th>Status File</th>`,
      `      <th>Status Cetak</th>`,
      `      <th>Aksi</th>`,
      `    </tr></thead>`,
      `    <tbody>`,
      rows.length ? rows.map((it) => {
        const checked = state.selectedIds.has(it.id);
        const canSelect = it.file_state !== 'MISSING';
        return `<tr style="${checked ? 'background:#f0fdfa;' : ''}">
          <td><input type="checkbox" ${checked ? 'checked' : ''} ${canSelect ? '' : 'disabled'} onchange="window._rpToggleItem(${it.id}, this.checked)"></td>
          <td><div style="font-weight:800;font-family:monospace;">${esc(it.no_pesanan || '-')}</div><div style="font-size:11px;color:#334155;font-family:monospace;">Resi: ${esc(it.no_resi || '-')}</div><div style="font-size:10px;color:#64748b;">${esc(fmtDate(it.created_at))}${it.file_size ? ' &bull; ' + fmtBytes(it.file_size) : ''}</div></td>
          <td><div style="font-weight:700;">${esc(it.sender)}</div><div style="font-size:10px;color:#64748b;">${esc(it.platform)}</div></td>
          <td>${fileBadge(it)}</td>
          <td>${printBadge(it)}</td>
          <td>
            <div style="display:flex;flex-direction:column;gap:4px;">
              <button type="button" class="rp-btn" style="padding:3px 7px;font-size:10px;" onclick="window._rpPickUpload(${it.id})">${it.file_state === 'MISSING' ? 'Upload File' : 'Ganti File'}</button>
              ${it.has_local_file ? `<button type="button" class="rp-btn" style="padding:3px 7px;font-size:10px;" onclick="window._rpPreview(${it.id})">Lihat</button>` : ''}
            </div>
          </td>
        </tr>`;
      }).join('') : `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:24px;">${state.loading ? 'Memuat daftar resi pending...' : 'Tidak ada resi pending sesuai filter.'}</td></tr>`,
      `    </tbody>`,
      `  </table>`,
      `</div>`,
      `<div class="rp-row-box">`,
      `  <div style="font-size:11px;font-weight:800;margin-bottom:4px;">Riwayat &amp; Progres Antrean Cetak Terbaru</div>`,
      `  ${jobHtml}`,
      `</div>`
    ].join('\n');

    const selCount = state.selectedIds.size;
    foot.innerHTML = [
      `<div style="font-size:12px;">Terpilih: <b>${selCount}</b> resi &bull; Target printer: <code>${esc(state.printerId)}</code></div>`,
      `<div style="display:flex;gap:8px;">`,
      `  <button type="button" class="rp-btn" onclick="window._rpPrepareSelected()" ${selCount === 0 ? 'disabled' : ''}>Siapkan File di Supabase</button>`,
      `  <button type="button" class="rp-btn primary" onclick="window._rpGoConfirm()" ${selCount === 0 ? 'disabled' : ''}>Lanjut Konfirmasi Cetak (${selCount}) &rarr;</button>`,
      `</div>`
    ].join('\n');
  }

  function renderConfirmStep(body, foot) {
    const selected = state.items.filter((it) => state.selectedIds.has(it.id));
    const reupCount = selected.filter((it) => it.file_state === 'EXPIRED_LOCAL_OK').length;
    const reprintCount = selected.filter((it) => it.print_count > 0).length;
    const activeAgent = state.agents.find((a) => a.printer_id === state.printerId);

    body.innerHTML = [
      `<div class="rp-row-box" style="background:#f0fdfa;border-color:#99f6e4;">`,
      `  <div style="font-size:14px;font-weight:900;color:#115e59;">Konfirmasi Akhir Sebelum Cetak Otomatis</div>`,
      `  <div style="font-size:12px;color:#0f172a;margin-top:4px;">Total <b>${selected.length} resi</b> akan dikirim ke antrean printer <code>${esc(state.printerId)}</code>.</div>`,
      reupCount > 0 ? `<div style="font-size:11px;color:#92400e;margin-top:4px;">&bull; ${reupCount} file resi sudah kedaluwarsa di Supabase dan akan otomatis diunggah ulang dari arsip lokal server.</div>` : '',
      reprintCount > 0 ? `<div style="font-size:11px;color:#1e40af;margin-top:4px;">&bull; ${reprintCount} resi sudah pernah dicetak (${state.forceReprint ? 'akan dicetak ulang' : 'akan dilewati karena Cetak Ulang belum dicentang'}).</div>` : '',
      (!activeAgent || !activeAgent.is_online) ? `<div style="font-size:11px;color:#991b1b;font-weight:700;margin-top:4px;">&#9888; Print Agent <code>${esc(state.printerId)}</code> sedang OFFLINE. Job tetap disimpan dalam antrean dan otomatis dicetak begitu laptop cetak online.</div>` : '',
      `</div>`,
      `<div style="border:1px solid #e2e8f0;border-radius:12px;overflow:auto;max-height:360px;">`,
      `  <table class="rp-tbl">`,
      `    <thead><tr><th style="width:36px;">#</th><th>No. Pesanan</th><th>No. Resi</th><th>Pengirim</th><th>File</th><th>Status Cetak</th></tr></thead>`,
      `    <tbody>`,
      selected.map((it, i) => `<tr>
        <td>${i + 1}</td>
        <td style="font-family:monospace;font-weight:800;">${esc(it.no_pesanan || '-')}</td>
        <td style="font-family:monospace;">${esc(it.no_resi || '-')}</td>
        <td>${esc(it.sender)}</td>
        <td>${fileBadge(it)}</td>
        <td>${printBadge(it)}</td>
      </tr>`).join(''),
      `    </tbody>`,
      `  </table>`,
      `</div>`
    ].join('\n');

    foot.innerHTML = [
      `<button type="button" class="rp-btn" onclick="window._rpBackSelect()" ${state.submitting ? 'disabled' : ''}>&larr; Kembali Ubah Daftar</button>`,
      `<button type="button" class="rp-btn primary" onclick="window._rpSubmitJob()" ${state.submitting ? 'disabled' : ''}>${state.submitting ? 'Mengirim ke Antrean...' : 'Ya, Cetak ' + selected.length + ' Resi Sekarang'}</button>`
    ].join('\n');
  }

  function render() {
    const body = document.getElementById('rpBody');
    const foot = document.getElementById('rpFoot');
    if (!body || !foot) return;
    if (state.step === 'confirm') renderConfirmStep(body, foot);
    else renderSelectStep(body, foot);
  }

  async function refreshAll(silent = false) {
    if (!silent) { state.loading = true; render(); }
    try {
      const [pRes, jRes] = await Promise.all([
        req('/api/resi-print/pending'),
        req('/api/resi-print/jobs?limit=10')
      ]);
      if (!pRes || !pRes.ok) throw new Error(pRes?.error || 'Gagal memuat daftar resi pending.');
      state.items = Array.isArray(pRes.items) ? pRes.items : [];
      state.agents = Array.isArray(pRes.agents) ? pRes.agents : [];
      state.ttlHours = Number(pRes.ttl_hours || 48) || 48;
      if (jRes && jRes.ok && Array.isArray(jRes.jobs)) state.jobs = jRes.jobs;

      // Buang ID yang sudah tidak pending
      const validSet = new Set(state.items.map((x) => x.id));
      state.selectedIds.forEach((id) => { if (!validSet.has(id)) state.selectedIds.delete(id); });

      const navBtn = document.getElementById('rpNavBtn');
      if (navBtn) {
        const unp = state.items.filter((x) => x.print_count === 0).length;
        navBtn.innerHTML = unp > 0 ? `&#128424; Cetak Resi (${unp})` : '&#128424; Cetak Resi';
      }
    } catch (err) {
      if (!silent) toast(err.message || 'Gagal memuat data cetak resi.', true);
    } finally {
      state.loading = false;
      if (state.open) render();
      managePoll();
    }
  }

  function managePoll() {
    clearTimeout(state.pollTimer);
    if (!state.open) return;
    const hasActiveJob = state.jobs.some((j) => j.status === 'QUEUED' || j.status === 'PRINTING');
    if (hasActiveJob) {
      state.pollTimer = setTimeout(() => refreshAll(true), 3000);
    }
  }

  window.openResiPrintModal = async function () {
    mountUi();
    state.open = true;
    state.step = 'select';
    document.getElementById('rpOverlay').classList.add('open');
    await refreshAll(false);
  };

  window.closeResiPrintModal = function () {
    state.open = false;
    clearTimeout(state.pollTimer);
    const ov = document.getElementById('rpOverlay');
    if (ov) ov.classList.remove('open');
  };

  window._rpRefresh = () => refreshAll(false);
  window._rpSetFilter = (m) => { state.filterMode = m; render(); };
  window._rpSetSearch = (v) => { state.search = String(v || ''); render(); };
  window._rpSetPrinterId = (v) => {
    const clean = String(v || '').trim().replace(/[^a-zA-Z0-9._-]/g, '-') || 'printer-packing-1';
    state.printerId = clean;
    try { localStorage.setItem(LS_PRINTER_ID, clean); } catch (_) {}
    render();
  };
  window._rpToggleForce = (c) => { state.forceReprint = Boolean(c); };
  window._rpToggleItem = (id, c) => {
    if (c) state.selectedIds.add(id); else state.selectedIds.delete(id);
    render();
  };
  window._rpSelectPreset = (mode) => {
    state.selectedIds.clear();
    if (mode === 'unprinted_available') {
      state.items.forEach((it) => { if (it.print_count === 0 && it.file_state !== 'MISSING') state.selectedIds.add(it.id); });
    } else if (mode === 'all_available') {
      state.items.forEach((it) => { if (it.file_state !== 'MISSING') state.selectedIds.add(it.id); });
    }
    render();
  };
  window._rpGoConfirm = () => {
    if (!state.selectedIds.size) return;
    state.step = 'confirm';
    render();
  };
  window._rpBackSelect = () => { state.step = 'select'; render(); };

  window._rpPrepareSelected = async () => {
    const ids = Array.from(state.selectedIds);
    if (!ids.length) return;
    toast('Mengunggah ulang file terpilih ke Supabase...');
    try {
      const r = await req('/api/resi-print/prepare', {
        method: 'POST',
        body: JSON.stringify({ resi_log_ids: ids })
      });
      if (!r.ok) throw new Error(r.error || 'Gagal menyiapkan file.');
      toast(`Siap: ${r.prepared.length} file${r.failed.length ? `, gagal: ${r.failed.length}` : ''}.`, r.failed.length > 0);
      await refreshAll(true);
    } catch (err) {
      toast(err.message, true);
    }
  };

  window._rpSubmitJob = async () => {
    const ids = Array.from(state.selectedIds);
    if (!ids.length || state.submitting) return;
    state.submitting = true;
    render();
    try {
      const botId = window.AppState?.ACTIVE_BOT_ID || '';
      const r = await req('/api/resi-print/jobs', {
        method: 'POST',
        body: JSON.stringify({
          resi_log_ids: ids,
          printer_id: state.printerId,
          force_reprint: state.forceReprint,
          requested_by: 'autoreplywa',
          bot_id: botId
        })
      });
      if (!r.ok) throw new Error(r.error || 'Gagal membuat antrean cetak.');
      state.selectedIds.clear();
      state.step = 'select';
      toast(`Job #${r.job.id} dibuat (${r.items.length} resi masuk antrean${r.skipped?.length ? `, ${r.skipped.length} dilewati` : ''}).`);
      await refreshAll(true);
    } catch (err) {
      toast(err.message, true);
    } finally {
      state.submitting = false;
      render();
    }
  };

  window._rpCancelJob = async (jobId) => {
    try {
      const r = await req(`/api/resi-print/jobs/${jobId}/cancel`, { method: 'POST' });
      if (!r.ok) throw new Error(r.error || 'Gagal membatalkan job.');
      toast(`Job #${jobId} dibatalkan.`);
      await refreshAll(true);
    } catch (err) {
      toast(err.message, true);
    }
  };

  window._rpCleanup = async () => {
    toast('Membersihkan file Supabase yang lebih dari ' + state.ttlHours + ' jam...');
    try {
      const r = await req('/api/resi-print/cleanup', { method: 'POST' });
      if (!r.ok) throw new Error(r.error || 'Gagal membersihkan file.');
      toast(`Berhasil menghapus ${r.removed} file lama dari Supabase. Arsip lokal tetap aman.`);
      await refreshAll(true);
    } catch (err) {
      toast(err.message, true);
    }
  };

  window._rpPickUpload = (resiLogId) => {
    const inp = document.getElementById('rpHiddenFile');
    if (!inp) return;
    inp.value = '';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      if (f.size > 15 * 1024 * 1024) {
        toast('Ukuran file maksimal 15 MB.', true);
        return;
      }
      toast('Mengarsipkan & mengunggah ' + f.name + '...');
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const r = await req('/api/resi-print/upload-manual', {
            method: 'POST',
            body: JSON.stringify({
              resi_log_id: resiLogId,
              file_name: f.name,
              mime_type: f.type || 'application/pdf',
              base64: String(reader.result || ''),
              bot_id: window.AppState?.ACTIVE_BOT_ID || ''
            })
          });
          if (!r.ok) throw new Error(r.error || 'Gagal mengunggah file.');
          toast('File resi tersimpan di arsip lokal & Supabase (48 jam).');
          await refreshAll(true);
        } catch (err) {
          toast(err.message, true);
        }
      };
      reader.readAsDataURL(f);
    };
    inp.click();
  };

  window._rpPreview = async (resiLogId) => {
    try {
      const res = await window.apiFetch(`/api/resi-print/local-file/${resiLogId}`);
      if (!res || !res.ok) throw new Error('File lokal tidak ditemukan.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast(err.message || 'Gagal membuka file lokal.', true);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountUi);
  } else {
    mountUi();
  }
})();