(function () {
  if (window.__waChatSyncModalInstalled) return;
  window.__waChatSyncModalInstalled = true;

  let pollTimer = null;

  function detectActiveBotId() {
    const selectors = ['#accountSelect', '#botSelect', '#activeBotId', 'select[name="bot_id"]', '[data-active-bot-id]'];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const val = el.value || el.getAttribute('data-active-bot-id');
        if (val && val !== '__unassigned__') return String(val).trim();
      }
    }
    return (
      localStorage.getItem('selectedBotId') ||
      localStorage.getItem('activeBotId') ||
      localStorage.getItem('wa_bot_id') ||
      'bot_utama'
    );
  }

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

  async function requestSyncApi(pathWithQuery, options = {}) {
    if (typeof window.apiFetch === 'function') {
      const res = await window.apiFetch(pathWithQuery, options);
      if (res && typeof res.json === 'function') return res.json();
      return res;
    }
    const base = resolveServerBaseUrl();
    const res = await fetch(base + pathWithQuery, {
      ...options,
      headers: { ...getApiHeaders(), ...(options.headers || {}) }
    });
    return res.json();
  }

  function ensureModalDom() {
    let wrap = document.getElementById('waChatSyncModalOverlay');
    if (wrap) return wrap;

    wrap = document.createElement('div');
    wrap.id = 'waChatSyncModalOverlay';
    wrap.style.cssText =
      'display:none;position:fixed;inset:0;background:rgba(15,23,42,0.58);z-index:99999;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';

    wrap.innerHTML = `
      <div style="background:#ffffff;color:#0f172a;width:100%;max-width:440px;border-radius:14px;box-shadow:0 20px 45px rgba(0,0,0,0.25);overflow:hidden;">
        <div style="padding:16px 20px;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:space-between;">
          <div style="font-weight:700;font-size:16px;">🔄 Sinkronisasi Riwayat Chat WA</div>
          <button type="button" id="waChatSyncCloseBtn" style="background:transparent;border:none;color:#fff;font-size:22px;cursor:pointer;line-height:1;">&times;</button>
        </div>
        <div style="padding:18px 20px;">
          <div style="font-size:13px;color:#475569;margin-bottom:12px;">
            Pilih rentang waktu riwayat chat WhatsApp yang ingin disinkronkan:
          </div>
          <div style="display:grid;gap:10px;margin-bottom:16px;">
            <button type="button" data-sync-range="7d" class="wa-sync-opt-btn" style="text-align:left;padding:12px 14px;border:1.5px solid #cbd5e1;border-radius:10px;background:#f8fafc;cursor:pointer;">
              <div style="font-weight:700;font-size:14px;color:#0f172a;">7 Hari yang Lalu</div>
              <div style="font-size:12px;color:#64748b;">Tarik pesan chat dalam 7 hari terakhir (cepat)</div>
            </button>
            <button type="button" data-sync-range="30d" class="wa-sync-opt-btn" style="text-align:left;padding:12px 14px;border:1.5px solid #cbd5e1;border-radius:10px;background:#f8fafc;cursor:pointer;">
              <div style="font-weight:700;font-size:14px;color:#0f172a;">1 Bulan</div>
              <div style="font-size:12px;color:#64748b;">Tarik pesan chat dalam 30 hari terakhir</div>
            </button>
            <button type="button" data-sync-range="all" class="wa-sync-opt-btn" style="text-align:left;padding:12px 14px;border:1.5px solid #cbd5e1;border-radius:10px;background:#f8fafc;cursor:pointer;">
              <div style="font-weight:700;font-size:14px;color:#0f172a;">Semua</div>
              <div style="font-size:12px;color:#64748b;">Tarik seluruh riwayat percakapan yang tersedia</div>
            </button>
          </div>

          <div id="waChatSyncProgressBox" style="background:#f1f5f9;border-radius:10px;padding:14px;border:1px solid #e2e8f0;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span id="waChatSyncPhaseText" style="font-size:12.5px;font-weight:600;color:#334155;">Siap sinkronisasi</span>
              <span id="waChatSyncPercentText" style="font-size:16px;font-weight:800;color:#0f766e;">0%</span>
            </div>
            <div style="width:100%;height:10px;background:#cbd5e1;border-radius:999px;overflow:hidden;">
              <div id="waChatSyncProgressBar" style="width:0%;height:100%;background:linear-gradient(90deg,#0d9488,#10b981);transition:width 0.3s ease;"></div>
            </div>
            <div id="waChatSyncStatsText" style="margin-top:8px;font-size:11.5px;color:#64748b;">
              Pilih salah satu rentang waktu di atas untuk memulai.
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(wrap);

    document.getElementById('waChatSyncCloseBtn').onclick = () => {
      wrap.style.display = 'none';
    };
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap) wrap.style.display = 'none';
    });

    wrap.querySelectorAll('.wa-sync-opt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const range = btn.getAttribute('data-sync-range');
        startChatHistorySync(range);
      });
    });

    return wrap;
  }

  function renderProgress(prog) {
    if (!prog) return;
    const pct = Math.max(0, Math.min(100, Number(prog.percent || 0)));
    const bar = document.getElementById('waChatSyncProgressBar');
    const pctEl = document.getElementById('waChatSyncPercentText');
    const phaseEl = document.getElementById('waChatSyncPhaseText');
    const statsEl = document.getElementById('waChatSyncStatsText');
    const headerBadge = document.getElementById('chatSyncStatusBadge');

    if (bar) bar.style.width = pct + '%';
    if (pctEl) pctEl.textContent = pct + '%';
    if (phaseEl) phaseEl.textContent = prog.phase || 'Memproses...';
    if (statsEl) {
      statsEl.textContent =
        'Rentang: ' + (prog.rangeLabel || '-') +
        ' | Chat: ' + (prog.processedChats || 0) + '/' + (prog.totalChats || 0) +
        ' | Pesan Baru: ' + (prog.insertedMessages || 0);
    }
    if (headerBadge) {
      if (prog.status === 'running') {
        headerBadge.textContent = 'Sync ' + pct + '%';
      } else if (prog.status === 'completed') {
        headerBadge.textContent = 'Selesai 100%';
      } else if (prog.status === 'error') {
        headerBadge.textContent = 'Gagal (' + pct + '%)';
      }
    }
  }

  async function pollProgress(botId) {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        const data = await requestSyncApi('/api/sync-history?bot_id=' + encodeURIComponent(botId) + '&status=1', {
          method: 'GET'
        });
        if (data && data.progress) {
          renderProgress(data.progress);
          if (data.progress.status === 'completed' || data.progress.status === 'error') {
            clearInterval(pollTimer);
            pollTimer = null;
            if (data.progress.status === 'completed' && typeof window.pollState === 'function') {
              window.pollState(true);
            }
          }
        }
      } catch (_) {}
    }, 1000);
  }

  async function startChatHistorySync(range) {
    const botId = detectActiveBotId();
    renderProgress({
      status: 'running',
      percent: 5,
      phase: 'Memulai sinkronisasi...',
      rangeLabel: range === '7d' ? '7 Hari yang Lalu' : range === '30d' ? '1 Bulan' : 'Semua',
      processedChats: 0,
      totalChats: 0,
      insertedMessages: 0
    });

    try {
      const data = await requestSyncApi('/api/sync-history', {
        method: 'POST',
        body: JSON.stringify({ bot_id: botId, range })
      });
      if (data && data.progress) {
        renderProgress(data.progress);
      }
      pollProgress(botId);
    } catch (err) {
      renderProgress({
        status: 'error',
        percent: 0,
        phase: 'Gagal memulai sinkronisasi: ' + err.message,
        rangeLabel: range
      });
    }
  }

  
  async function triggerAutoBackgroundHistorySync(explicitBotId, range = '7d') {
    const state = (window.AppState = window.AppState || {});
    const botId = String(explicitBotId || detectActiveBotId() || 'bot_utama').trim();
    if (!botId || state.isAutoSyncingHistory) return;

    state.lastAutoSyncAtByBot = state.lastAutoSyncAtByBot || {};
    const now = Date.now();
    const lastRun = Number(state.lastAutoSyncAtByBot[botId] || 0);
    if (now - lastRun < 60000) return;

    state.lastAutoSyncAtByBot[botId] = now;
    state.isAutoSyncingHistory = true;

    const headerBadge = document.getElementById('chatSyncStatusBadge');
    if (headerBadge) {
      headerBadge.className = 'sync-pill ai';
      headerBadge.textContent = '🔄 Sinkron Otomatis...';
    }

    try {
      await requestSyncApi('/api/sync-history', {
        method: 'POST',
        body: JSON.stringify({ bot_id: botId, range, auto: true })
      });
      setTimeout(async () => {
        try {
          if (typeof window.pollState === 'function') {
            await window.pollState(false);
          }
          if (window.AppState && window.AppState.openChatJid && typeof window.fetchConversationMessagesFromApi === 'function') {
            await window.fetchConversationMessagesFromApi(window.AppState.openChatJid, true);
          }
          if (headerBadge) {
            headerBadge.className = 'sync-pill ok';
            headerBadge.textContent = '✓ Tersinkron';
          }
        } catch (_) {}
      }, 2500);
    } catch (_) {
      if (headerBadge) {
        headerBadge.className = 'sync-pill';
        headerBadge.textContent = 'Siap';
      }
    } finally {
      state.isAutoSyncingHistory = false;
    }
  }

  window.triggerAutoBackgroundHistorySync = triggerAutoBackgroundHistorySync;

  window.openChatSyncModal = function () {
    const modal = ensureModalDom();
    modal.style.display = 'flex';
    const botId = detectActiveBotId();
    requestSyncApi('/api/sync-history?bot_id=' + encodeURIComponent(botId) + '&status=1', { method: 'GET' })
      .then((d) => {
        if (d && d.progress) {
          renderProgress(d.progress);
          if (d.progress.status === 'running') pollProgress(botId);
        }
      })
      .catch(() => {});
  };

  // Timpa fungsi bawaan tabChat.js agar tombol "🔄 Sync Riwayat WA" langsung membuka modal pilihan
  window.triggerChatHistorySync = window.openChatSyncModal;

  document.addEventListener(
    'click',
    function (e) {
      const target = e.target && e.target.closest('button, a');
      if (!target || target.closest('#waChatSyncModalOverlay')) return;
      const txt = String(target.textContent || '').trim().toLowerCase();
      const onclickAttr = String(target.getAttribute('onclick') || '').toLowerCase();
      if (
        (txt.includes('sync') && (txt.includes('riwayat') || txt.includes('chat'))) ||
        (txt.includes('sinkron') && (txt.includes('riwayat') || txt.includes('chat'))) ||
        onclickAttr.includes('triggerchathistorysync') ||
        onclickAttr.includes('synchistory')
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.openChatSyncModal();
      }
    },
    true
  );
})();
