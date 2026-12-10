(function () {
  if (window.__waCopyRulesModalInstalled) return;
  window.__waCopyRulesModalInstalled = true;

  function resolveServerBaseUrl() {
    const candidates = [
      typeof window.SERVER_URL === 'string' ? window.SERVER_URL : '',
      typeof window.API_BASE_URL === 'string' ? window.API_BASE_URL : '',
      window.DASHBOARD_CONFIG && window.DASHBOARD_CONFIG.serverUrl,
      localStorage.getItem('wa_server_url'),
      localStorage.getItem('serverUrl'),
      localStorage.getItem('SERVER_URL')
    ];
    for (const c of candidates) {
      const clean = String(c || '').trim().replace(/\/+$/, '');
      if (clean && /^https?:\/\//i.test(clean)) return clean;
    }
    return '';
  }

  function getApiHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    const sec =
      (typeof window.API_SECRET === 'string' && window.API_SECRET) ||
      localStorage.getItem('wa_api_secret') ||
      localStorage.getItem('apiSecret') ||
      localStorage.getItem('API_SECRET') ||
      '';
    if (sec) headers['x-api-secret'] = String(sec).trim();
    return headers;
  }

  async function callApi(urlPath, options = {}) {
    if (typeof window.apiFetch === 'function') {
      const res = await window.apiFetch(urlPath, options);
      if (res && typeof res.json === 'function') return res.json();
      return res;
    }
    const base = resolveServerBaseUrl();
    const res = await fetch(base + urlPath, {
      ...options,
      headers: { ...getApiHeaders(), ...(options.headers || {}) }
    });
    return res.json();
  }

  function getAccountsFromDomOrState() {
    if (Array.isArray(window.accountsList) && window.accountsList.length > 0) {
      return window.accountsList;
    }
    const sel = document.getElementById('accountSelect');
    if (sel && sel.options && sel.options.length > 0) {
      return Array.from(sel.options).map((opt) => ({
        id: opt.value,
        name: opt.textContent.trim()
      }));
    }
    return [{ id: 'bot_utama', name: 'Akun Utama (bot_utama)' }];
  }

  function getCurrentActiveBotId() {
    const sel = document.getElementById('accountSelect');
    if (sel && sel.value) return String(sel.value).trim();
    return (
      localStorage.getItem('selectedBotId') ||
      localStorage.getItem('activeBotId') ||
      'bot_utama'
    );
  }

  function ensureModalDom() {
    let overlay = document.getElementById('waCopyRulesModalOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'waCopyRulesModalOverlay';
    overlay.style.cssText =
      'display:none;position:fixed;inset:0;background:rgba(15,23,42,0.58);z-index:99999;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';

    overlay.innerHTML = `
      <div style="background:#ffffff;color:#0f172a;width:100%;max-width:480px;border-radius:14px;box-shadow:0 20px 45px rgba(0,0,0,0.25);overflow:hidden;">
        <div style="padding:16px 20px;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:space-between;">
          <div style="font-weight:700;font-size:15.5px;">📋 Salin Pengaturan Auto-Reply Antar Bot</div>
          <button type="button" id="waCopyRulesCloseBtn" style="background:transparent;border:none;color:#fff;font-size:22px;cursor:pointer;line-height:1;">&times;</button>
        </div>

        <div style="padding:18px 20px;">
          <div style="margin-bottom:12px;">
            <label for="copyRulesSourceSelect" style="display:block;font-size:12.5px;font-weight:700;color:#334155;margin-bottom:5px;">
              1. Bot Sumber (Asal Pengaturan)
            </label>
            <select id="copyRulesSourceSelect" style="width:100%;padding:9px 10px;border:1.5px solid #cbd5e1;border-radius:8px;font-size:13.5px;background:#f8fafc;"></select>
          </div>

          <div style="margin-bottom:12px;">
            <label for="copyRulesTargetSelect" style="display:block;font-size:12.5px;font-weight:700;color:#334155;margin-bottom:5px;">
              2. Bot Tujuan (Penerima Salinan)
            </label>
            <select id="copyRulesTargetSelect" style="width:100%;padding:9px 10px;border:1.5px solid #cbd5e1;border-radius:8px;font-size:13.5px;background:#f8fafc;"></select>
          </div>

          <div style="margin-bottom:12px;">
            <label for="copyRulesModeSelect" style="display:block;font-size:12.5px;font-weight:700;color:#334155;margin-bottom:5px;">
              3. Metode Penyalinan Aturan
            </label>
            <select id="copyRulesModeSelect" style="width:100%;padding:9px 10px;border:1.5px solid #cbd5e1;border-radius:8px;font-size:13.5px;background:#f8fafc;">
              <option value="replace">Timpa Semua (Hapus aturan lama di bot tujuan &amp; samakan persis)</option>
              <option value="merge">Gabungkan (Pertahankan aturan lama &amp; tambah yang belum ada)</option>
            </select>
          </div>

          <label style="display:flex;align-items:flex-start;gap:8px;padding:10px 12px;background:#f1f5f9;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:14px;cursor:pointer;">
            <input type="checkbox" id="copyRulesIncludeConfigChk" checked style="margin-top:3px;" />
            <span style="font-size:12.5px;color:#334155;line-height:1.4;">
              <strong>Ikut salin pengaturan pendukung Auto-Reply</strong><br/>
              <span style="color:#64748b;">(Footer Bot, Target Pengirim, Pesan Luar Jam Kerja, Kebijakan Admin Assist &amp; Opsi Menu)</span>
            </span>
          </label>

          <div id="copyRulesStatusBox" style="display:none;padding:10px 12px;border-radius:8px;font-size:12.5px;margin-bottom:12px;"></div>

          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" id="waCopyRulesCancelBtn" class="secondary sm">Batal</button>
            <button type="button" id="waCopyRulesSubmitBtn" class="success sm">📋 Salin Sekarang</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => { overlay.style.display = 'none'; };
    document.getElementById('waCopyRulesCloseBtn').onclick = closeModal;
    document.getElementById('waCopyRulesCancelBtn').onclick = closeModal;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });

    document.getElementById('copyRulesSourceSelect').addEventListener('change', () => {
      populateTargetOptions();
    });

    document.getElementById('waCopyRulesSubmitBtn').addEventListener('click', executeCopyAutoReply);

    return overlay;
  }

  let cachedAccounts = [];

  function populateTargetOptions() {
    const srcSel = document.getElementById('copyRulesSourceSelect');
    const tgtSel = document.getElementById('copyRulesTargetSelect');
    if (!srcSel || !tgtSel) return;

    const sourceId = srcSel.value;
    const activeBotId = getCurrentActiveBotId();
    const otherBots = cachedAccounts.filter((a) => a.id !== sourceId);

    tgtSel.innerHTML = '';
    if (otherBots.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- Belum ada bot lain (buat akun baru dahulu) --';
      tgtSel.appendChild(opt);
      return;
    }

    if (otherBots.length > 1) {
      const optAll = document.createElement('option');
      optAll.value = '__all__';
      optAll.textContent = '🌐 Semua Bot Lainnya (' + otherBots.length + ' bot)';
      tgtSel.appendChild(optAll);
    }

    for (const bot of otherBots) {
      const opt = document.createElement('option');
      opt.value = bot.id;
      opt.textContent = (bot.name || bot.id) + ' (' + bot.id + ')';
      tgtSel.appendChild(opt);
    }

    // Jika user sedang membuka bot tujuan (selain bot_utama), otomatis pilih bot tersebut
    if (activeBotId && activeBotId !== sourceId && otherBots.some((b) => b.id === activeBotId)) {
      tgtSel.value = activeBotId;
    } else if (otherBots.length === 1) {
      tgtSel.value = otherBots[0].id;
    }
  }

  function showCopyStatus(msg, isError = false) {
    const box = document.getElementById('copyRulesStatusBox');
    if (!box) return;
    box.style.display = 'block';
    box.style.background = isError ? '#fef2f2' : '#ecfdf5';
    box.style.color = isError ? '#b91c1c' : '#065f46';
    box.style.border = isError ? '1px solid #fecaca' : '1px solid #a7f3d0';
    box.innerHTML = msg;
  }

  async function executeCopyAutoReply() {
    const srcSel = document.getElementById('copyRulesSourceSelect');
    const tgtSel = document.getElementById('copyRulesTargetSelect');
    const modeSel = document.getElementById('copyRulesModeSelect');
    const incChk = document.getElementById('copyRulesIncludeConfigChk');
    const submitBtn = document.getElementById('waCopyRulesSubmitBtn');

    const sourceBotId = srcSel ? srcSel.value : 'bot_utama';
    const targetBotId = tgtSel ? tgtSel.value : '';
    const mode = modeSel ? modeSel.value : 'replace';
    const includeConfig = incChk ? incChk.checked : true;

    if (!targetBotId) {
      showCopyStatus('Tidak ada bot tujuan yang dipilih.', true);
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '⏳ Menyalin...';
    }

    try {
      const data = await callApi('/api/rules/copy', {
        method: 'POST',
        body: JSON.stringify({
          source_bot_id: sourceBotId,
          target_bot_ids: [targetBotId],
          mode,
          include_config: includeConfig
        })
      });

      if (!data || !data.ok) {
        throw new Error((data && data.error) || 'Gagal menyalin pengaturan auto-reply.');
      }

      const lines = (data.results || []).map((r) => {
        return (
          '• <strong>' + r.name + '</strong>: <strong>' + r.copied + '</strong> aturan disalin' +
          (r.skipped > 0 ? ' (' + r.skipped + ' duplikat dilewati)' : '')
        );
      });

      showCopyStatus(
        '✅ <strong>Berhasil disalin dari ' + data.source_name + '!</strong><br/>' + lines.join('<br/>'),
        false
      );

      if (typeof window.pollState === 'function') {
        await window.pollState(true);
      }
      if (typeof window.loadRules === 'function') {
        await window.loadRules();
      }
    } catch (err) {
      showCopyStatus('❌ ' + err.message, true);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '📋 Salin Sekarang';
      }
    }
  }

  window.openCopyAutoReplyModal = async function () {
    const overlay = ensureModalDom();
    const box = document.getElementById('copyRulesStatusBox');
    if (box) box.style.display = 'none';
    overlay.style.display = 'flex';

    cachedAccounts = getAccountsFromDomOrState();
    try {
      const st = await callApi('/api/state', { method: 'GET' });
      if (st && Array.isArray(st.accounts) && st.accounts.length > 0) {
        cachedAccounts = st.accounts;
      }
    } catch (_) {}

    const srcSel = document.getElementById('copyRulesSourceSelect');
    if (srcSel) {
      srcSel.innerHTML = '';
      for (const acc of cachedAccounts) {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = (acc.name || acc.id) + ' (' + acc.id + ')';
        srcSel.appendChild(opt);
      }
      if (cachedAccounts.some((a) => a.id === 'bot_utama')) {
        srcSel.value = 'bot_utama';
      }
    }

    populateTargetOptions();
  };
})();
