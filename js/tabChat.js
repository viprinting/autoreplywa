// ============================================================================
// TAB 1: RIWAYAT CHAT, ANTREAN BANTUAN ADMIN, & BUKTI TRANSFER
// ============================================================================

function injectTabChatStyles() {
  if (document.getElementById('tabChatEnhancedStyles')) return;
  const style = document.createElement('style');
  style.id = 'tabChatEnhancedStyles';
  style.textContent = `
    .chat-thread-wrapper {
      position: relative;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      overflow: hidden;
      background: #efeae2;
      margin-top: 8px;
    }
    .chat-thread-scroll {
      display: flex !important;
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 8px !important;
      max-height: 430px;
      min-height: 140px;
      overflow-y: auto;
      padding: 14px 12px;
      background: #efeae2;
    }
    .msg-bubble {
      display: flex !important;
      flex-direction: column !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      flex: 0 0 auto !important;
      width: fit-content;
      max-width: 78%;
      padding: 8px 12px !important;
      border-radius: 10px;
      font-size: 0.86rem;
      line-height: 1.45;
      color: #1e293b;
      word-break: break-word;
      white-space: pre-wrap;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
    }
    .msg-bubble.in {
      align-self: flex-start !important;
      background: #ffffff !important;
      border: 1px solid #e2e8f0;
      border-top-left-radius: 2px;
    }
    .msg-bubble.out {
      align-self: flex-end !important;
      background: #dcf8c6 !important;
      border: 1px solid #bbf7d0;
      border-top-right-radius: 2px;
    }
    .msg-bubble.out.is-admin-note {
      background: #e0f2fe !important;
      border-color: #bae6fd;
    }
    .msg-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 0.72rem;
      color: #64748b;
      margin-bottom: 4px;
      white-space: nowrap;
    }
    .log-type-badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.07);
      color: #334155;
      font-size: 0.68rem;
      font-weight: 600;
    }
    .msg-unanswered-tag {
      display: inline-block;
      margin-top: 4px;
      font-size: 0.72rem;
      color: #b45309;
      background: #fef3c7;
      padding: 2px 7px;
      border-radius: 6px;
      width: fit-content;
    }
    .chat-scroll-bottom-btn {
      position: absolute;
      right: 14px;
      bottom: 12px;
      z-index: 5;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 0.75rem;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
    }
    .inline-reply-row {
      display: flex;
      gap: 8px;
      margin-top: 8px;
      align-items: center;
    }
    .inline-reply-row input {
      flex: 1;
      min-width: 0;
    }
    .transfer-card-grid {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
      flex-wrap: wrap;
    }
    .transfer-proof-preview-box {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      width: 118px;
      min-height: 118px;
      border: 1.5px solid #cbd5e1;
      border-radius: 10px;
      background: #f8fafc;
      overflow: hidden;
      cursor: zoom-in;
      flex-shrink: 0;
      transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
    }
    .transfer-proof-preview-box:hover {
      transform: translateY(-1px);
      border-color: #0284c7;
      box-shadow: 0 4px 12px rgba(2, 132, 199, 0.16);
    }
    .transfer-proof-preview-box img.transfer-thumb {
      width: 118px !important;
      height: 118px !important;
      max-width: none !important;
      max-height: none !important;
      object-fit: cover;
      display: block;
      margin: 0 !important;
      border: none !important;
      border-radius: 0 !important;
    }
    .transfer-proof-zoom-badge {
      position: absolute;
      bottom: 4px;
      right: 4px;
      background: rgba(15, 23, 42, 0.76);
      color: #ffffff;
      font-size: 0.66rem;
      padding: 2px 6px;
      border-radius: 6px;
      pointer-events: none;
    }
    .transfer-proof-fallback {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 10px 8px;
      gap: 4px;
      color: #475569;
      font-size: 0.72rem;
      line-height: 1.3;
    }
    .transfer-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(15, 23, 42, 0.84);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
    }
    .transfer-modal-dialog {
      background: #ffffff;
      border-radius: 12px;
      max-width: 94vw;
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.4);
    }
    .transfer-modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      border-bottom: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .transfer-modal-body {
      padding: 12px;
      background: #0f172a;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }
    .transfer-modal-body img {
      max-width: 88vw;
      max-height: 76vh;
      object-fit: contain;
      border-radius: 6px;
    }
  `;
  document.head.appendChild(style);
}

function renderDeliveryCheckIcon(rawStatus) {
  const st = String(rawStatus || 'sent').trim().toLowerCase();
  if (st === 'read' || st === 'played' || st === '4' || st === '5') {
    return `<span title="Sudah dibaca" style="display:inline-flex;align-items:center;color:#0284c7;margin-left:3px;vertical-align:middle;"><svg width="15" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.8 2"/><path d="M6.2 6.2L8.8 9L14.8 2"/></svg></span>`;
  }
  if (st === 'delivered' || st === '3') {
    return `<span title="Terkirim ke perangkat penerima" style="display:inline-flex;align-items:center;color:#64748b;margin-left:3px;vertical-align:middle;"><svg width="15" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.8 2"/><path d="M6.2 6.2L8.8 9L14.8 2"/></svg></span>`;
  }
  return `<span title="Terkirim" style="display:inline-flex;align-items:center;color:#64748b;margin-left:3px;vertical-align:middle;"><svg width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.5 2"/></svg></span>`;
}

function formatChatTime(rawTs) {
  if (!rawTs) return '';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return String(rawTs);
  return (
    d.toLocaleString('id-ID', {
      timeZone: 'Asia/Makassar',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' WITA'
  );
}

function normalizePhoneLabel(rawVal) {
  return String(rawVal || '')
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@lid$/i, '')
    .replace(/@g\.us$/i, '')
    .trim();
}

function getContactGroupKey(row) {
  const j = String((row && row.sender_jid) || '').trim();
  const d = normalizePhoneLabel((row && row.sender_number) || '').replace(/\D/g, '');
  if (d.startsWith('62') && d.length >= 10 && d.length <= 15) return d;
  if (!j.endsWith('@lid') && d.length >= 8 && d.length <= 15) return d;
  return j || d || 'unknown';
}

function stripMediaTags(t) {
  return String(t || '')
    .replace(/\[IMG:[^\]]+\]/g, '[Gambar] ')
    .replace(/\[FILE:[^\]|]+(?:\|([^\]]+))?\]/g, (_, n) => `${n || 'File'} `)
    .replace(/\s+/g, ' ')
    .trim();
}

function renderTextWithMediaTags(t) {
  const q = String.fromCharCode(34);
  const s = String(t || '');
  const rx = /\[(IMG|FILE):([^\]|<>\s]+)(?:\|([^\]]+))?\]/g;
  let out = '';
  let last = 0;
  let m;

  while ((m = rx.exec(s)) !== null) {
    const pre = s.slice(last, m.index).trim();
    if (pre) out += `<div>${escapeHtml(pre)}</div>`;
    const fullMediaUrl = resolveMediaFullUrl(m[2]);
    if (m[1] === 'FILE') {
      out += `<div class=${q}msg-media-wrap${q}><a href=${q}${escapeHtml(fullMediaUrl)}${q} target=${q}_blank${q} rel=${q}noopener noreferrer${q} class=${q}msg-media-link${q}>${escapeHtml(m[3] || 'Unduh Lampiran')}</a></div>`;
    } else {
      out += `<div class=${q}msg-media-wrap${q}><img src=${q}${escapeHtml(fullMediaUrl)}${q} alt=${q}Gambar${q} class=${q}msg-media-img${q} style=${q}cursor:zoom-in;max-width:230px;border-radius:8px${q} onclick=${q}window.open(this.src)${q} /></div>`;
    }
    last = m.index + m[0].length;
  }

  const tail = s.slice(last).trim();
  if (tail) out += `<div>${escapeHtml(tail)}</div>`;
  return out;
}

function syncTabChatSidebarBadges({ chatCount, queueCount, transferCount } = {}) {
  const applyCount = (selectors, val) => {
    if (typeof val !== 'number') return;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) el.textContent = String(val);
    }
  };
  applyCount(['#chatHistoryCountBadge', '#navChatHistoryCount', '[data-nav-count="chat"]'], chatCount);
  applyCount(['#adminQueueCountBadge', '#navAdminQueueCount', '[data-nav-count="queue"]'], queueCount);
  applyCount(['#heldTransfersCountBadge', '#navHeldTransfersCount', '[data-nav-count="transfer"]'], transferCount);
}

// ============================================================================
// ANTREAN BANTUAN ADMIN
// ============================================================================
function renderAdminQueue() {
  const state = window.AppState;
  const listEl = document.getElementById('adminQueueList');
  const btnAll = document.getElementById('btnReleaseAllQueue');
  const activeBadge = document.getElementById('adminAssistActiveBadge');
  const queueNotice = document.getElementById('adminQueuePausedNotice');
  if (!listEl) return;

  const nowQueueMs = Date.now();
  const queue = Array.isArray(state.adminQueueCache)
    ? state.adminQueueCache.filter(
        (item) => item && (item.needs_reply !== false || Number(item.paused_until || 0) > nowQueueMs)
      )
    : [];

  syncTabChatSidebarBadges({ queueCount: queue.length });

  if (btnAll) {
    btnAll.classList.toggle('hidden', queue.length === 0);
    if (queue.length === 0) btnAll.style.setProperty('display', 'none', 'important');
    else btnAll.style.removeProperty('display');
  }
  if (queueNotice) {
    queueNotice.classList.toggle('hidden', queue.length === 0);
    if (queue.length === 0) queueNotice.style.setProperty('display', 'none', 'important');
    else queueNotice.style.removeProperty('display');
  }
  if (activeBadge) {
    activeBadge.classList.toggle('hidden', queue.length === 0);
    if (queue.length === 0) activeBadge.style.setProperty('display', 'none', 'important');
    else activeBadge.style.removeProperty('display');
  }
  if (typeof window.renderFeatureSidebar === 'function') {
    window.renderFeatureSidebar();
  }

  if (queue.length === 0) {
    listEl.innerHTML = `<div style="font-size: 0.85rem; color: #64748b;">Tidak ada pelanggan yang menunggu balasan admin.</div>`;
    return;
  }

  listEl.innerHTML = queue
    .map((item) => {
      const jid = item.jid || '';
      const phone = item.display_number || item.phone || normalizePhoneLabel(jid);
      const name = item.name || phone || 'Pelanggan';
      const unread = Number(item.unread_count || 1);
      const lastMsg = item.message_text || '(Menunggu respon admin)';
      const pausedUntil = item.paused_until ? ` • Jeda s/d ${formatChatTime(item.paused_until)}` : '';
      const safeJidAttr = escapeHtml(jid).replace(/'/g, '&#39;');
      const safePhoneAttr = escapeHtml(phone).replace(/'/g, '&#39;');

      return `
        <div class="queue-item">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(name)}</strong>
              <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(phone)})</span>
              <span class="sync-pill ai" style="margin-left: 6px;">${unread} pesan baru</span>
              <span style="font-size: 0.76rem; color: #92400e;">${escapeHtml(pausedUntil)}</span>
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" class="sm" onclick="openChatFromQueue('${safeJidAttr}', '${safePhoneAttr}')">
                💬 Buka & Balas Chat
              </button>
              <button type="button" class="success sm" onclick="releaseAdminTakeover('${safeJidAttr}')">
                🤖 Aktifkan Bot Kembali
              </button>
            </div>
          </div>
          <div style="font-size: 0.84rem; color: #334155; margin-top: 6px; background: #f8fafc; padding: 8px 10px; border-radius: 6px;">
            ${escapeHtml(lastMsg)}
          </div>
        </div>
      `;
    })
    .join('');
}

async function openChatFromQueue(jid, phone) {
  if (typeof window.focusFeatureCard === 'function') {
    window.focusFeatureCard('chatHistoryCard', 'tab-chat');
  } else {
    const historyNavBtn =
      document.querySelector('[data-chat-subtab="history"]') ||
      Array.from(document.querySelectorAll('button, .nav-item, .subtab-btn')).find((el) =>
        /riwayat\s+chat/i.test(el.textContent || '')
      );
    if (historyNavBtn && typeof historyNavBtn.click === 'function') {
      historyNavBtn.click();
    }
  }

  const searchInput = document.getElementById('chatSearchInput');
  if (searchInput) searchInput.value = '';
  const filterSelect = document.getElementById('chatFilterSelect');
  if (filterSelect) filterSelect.value = 'all';

  const groupKey = getContactGroupKey({ sender_jid: jid, sender_number: phone });
  if (window.AppState.openChatJid !== groupKey) {
    await toggleContactChat(groupKey);
  } else {
    renderGroupedWhatsAppView({ forceScrollBottom: true });
  }

  requestAnimationFrame(() => {
    const inputEl = document.querySelector('[data-active-reply-input="1"]');
    if (inputEl) inputEl.focus();
  });
}

async function pauseAdminTakeover(jid) {
  if (!jid) return;
  try {
    try {
      await apiFetch('/api/queue/pause', {
        method: 'POST',
        body: JSON.stringify({
          bot_id: window.AppState.ACTIVE_BOT_ID,
          jid,
          minutes: 60
        })
      });
    } catch (e) {
      if (String(e.message || '').includes('404')) {
        await apiFetch('/api/queue/takeover', {
          method: 'POST',
          body: JSON.stringify({
            bot_id: window.AppState.ACTIVE_BOT_ID,
            jid,
            paused: true
          })
        });
      } else {
        throw e;
      }
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal menjeda bot untuk pelanggan ini: ${err.message}`);
  }
}

async function releaseAdminTakeover(jid) {
  if (!jid) return;
  try {
    await apiFetch('/api/queue/resume', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        jid
      })
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal melepas antrean admin: ${err.message}`);
  }
}

async function releaseAllAdminTakeovers() {
  if (!window.confirm('Aktifkan kembali balasan otomatis bot untuk semua pelanggan di antrean?')) return;
  try {
    await apiFetch('/api/queue/resume', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        all: true
      })
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal melepas semua antrean: ${err.message}`);
  }
}

// ============================================================================
// VERIFIKASI BUKTI TRANSFER
// ============================================================================
function formatTransferNominalLabel(rawNominal) {
  if (rawNominal === null || rawNominal === undefined || rawNominal === '') {
    return 'Nominal belum terbaca';
  }
  const num = Number(rawNominal);
  if (Number.isFinite(num) && num > 0) {
    return `Rp ${num.toLocaleString('id-ID')}`;
  }
  return String(rawNominal);
}

function closeTransferProofModal() {
  const modal = document.getElementById('transferProofPreviewModal');
  if (modal) modal.remove();
}

function openTransferProofModal(imageUrl, title = 'Bukti Transfer', subtitle = '') {
  if (!imageUrl) return;
  injectTabChatStyles();
  closeTransferProofModal();

  const overlay = document.createElement('div');
  overlay.id = 'transferProofPreviewModal';
  overlay.className = 'transfer-modal-backdrop';
  overlay.onclick = (e) => {
    if (e.target === overlay) closeTransferProofModal();
  };

  overlay.innerHTML = `
    <div class="transfer-modal-dialog">
      <div class="transfer-modal-header">
        <div>
          <strong style="font-size: 0.92rem; color: #0f172a;">${escapeHtml(title)}</strong>
          ${subtitle ? `<div style="font-size: 0.78rem; color: #64748b;">${escapeHtml(subtitle)}</div>` : ''}
        </div>
        <div style="display: flex; gap: 8px; align-items: center;">
          <a href="${escapeHtml(imageUrl)}" target="_blank" rel="noopener noreferrer" class="secondary sm" style="text-decoration: none; padding: 5px 10px; border-radius: 6px; border: 1px solid #cbd5e1; font-size: 0.78rem; color: #1e293b; background: #ffffff;">
            ↗️ Buka Tab Baru
          </a>
          <button type="button" class="danger sm" onclick="closeTransferProofModal()">✕ Tutup</button>
        </div>
      </div>
      <div class="transfer-modal-body">
        <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(title)}" />
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTransferProofModal();
});

function handleTransferThumbError(imgEl) {
  if (!imgEl) return;
  let fallbacks = [];
  try {
    fallbacks = JSON.parse(imgEl.getAttribute('data-fallbacks') || '[]');
  } catch (_) {}

  const idx = Number(imgEl.getAttribute('data-fallback-idx') || '0');
  if (idx < fallbacks.length) {
    const nextUrl = fallbacks[idx];
    imgEl.setAttribute('data-fallback-idx', String(idx + 1));
    imgEl.src = nextUrl;
    const box = imgEl.closest('.transfer-proof-preview-box');
    if (box) box.setAttribute('data-preview-url', nextUrl);
    return;
  }

  const box = imgEl.closest('.transfer-proof-preview-box');
  if (box) {
    const directUrl = box.getAttribute('data-preview-url') || imgEl.src || '';
    box.style.cursor = directUrl ? 'pointer' : 'default';
    box.innerHTML = `
      <div class="transfer-proof-fallback">
        <span style="font-size: 1.35rem;">🖼️</span>
        <span>Preview tidak tersedia</span>
        ${directUrl ? `<span style="color:#0284c7;text-decoration:underline;">Buka link</span>` : ''}
      </div>
    `;
  }
}

function renderHeldTransfers() {
  injectTabChatStyles();
  const state = window.AppState;
  const listEl = document.getElementById('heldTransfersList');
  if (!listEl) return;

  const transfers = Array.isArray(state.pendingTransfersCache) ? state.pendingTransfersCache : [];
  syncTabChatSidebarBadges({ transferCount: transfers.length });

  if (transfers.length === 0) {
    listEl.innerHTML = `<div style="font-size: 0.85rem; color: #64748b;">Belum ada bukti transfer yang menunggu verifikasi.</div>`;
    return;
  }

  listEl.innerHTML = transfers
    .map((tr) => {
      const id = tr.id;
      const senderJid = tr.sender_jid || (tr.sender_number ? `${tr.sender_number}@s.whatsapp.net` : '');
      const senderNum = tr.sender_number || normalizePhoneLabel(senderJid);
      const senderName = tr.sender_name || senderNum || 'Pelanggan';
      const nominalLabel = formatTransferNominalLabel(tr.detected_nominal);
      const method = tr.bank_or_method || tr.matched_account_label || 'Transfer';
      const recipientInfo = [tr.recipient_name, tr.recipient_account].filter(Boolean).join(' • ');
      const timeLabel = formatChatTime(tr.created_at || tr.proof_time_ms);
      const note = tr.incoming_text || '';
      const rawMediaUrl = String(tr.media_url || '').trim();
      const mediaType = String(tr.media_type || '').toLowerCase().trim();
      const isPdfOrDoc =
        mediaType === 'document' ||
        /\.pdf(\?.*)?$/i.test(rawMediaUrl) ||
        /\.pdf$/i.test(String(tr.media_filename || ''));

      const candidates = typeof window.getMediaCandidateUrls === 'function'
        ? window.getMediaCandidateUrls(rawMediaUrl, id)
        : (rawMediaUrl ? [resolveMediaFullUrl(rawMediaUrl)] : []);
      const primaryMediaUrl = candidates[0] || '';
      const fallbackJsonAttr = escapeHtml(JSON.stringify(candidates.slice(1)));

      const safeSenderJid = escapeHtml(senderJid).replace(/'/g, '&#39;');
      const safeSenderName = escapeHtml(senderName).replace(/'/g, '&#39;');
      const safeNominal = escapeHtml(nominalLabel).replace(/'/g, '&#39;');
      const safeSubTitle = escapeHtml(`${nominalLabel} • ${method}${timeLabel ? ` • ${timeLabel}` : ''}`).replace(/'/g, '&#39;');

      let previewHtml = '';
      if (primaryMediaUrl && isPdfOrDoc) {
        previewHtml = `
          <a
            href="${escapeHtml(primaryMediaUrl)}"
            target="_blank"
            rel="noopener noreferrer"
            class="transfer-proof-preview-box"
            style="text-decoration: none;"
            title="Klik untuk membuka dokumen PDF bukti transfer"
          >
            <div class="transfer-proof-fallback">
              <span style="font-size: 1.5rem;">📄</span>
              <strong>Dokumen PDF</strong>
              <span style="color:#0284c7;">Buka File</span>
            </div>
          </a>
        `;
      } else if (primaryMediaUrl) {
        previewHtml = `
          <div
            class="transfer-proof-preview-box"
            data-preview-url="${escapeHtml(primaryMediaUrl)}"
            title="Klik untuk memperbesar gambar bukti transfer"
            onclick="const u = this.getAttribute('data-preview-url'); if (u) openTransferProofModal(u, 'Bukti Transfer — ${safeSenderName}', '${safeSubTitle}');"
          >
            <img
              src="${escapeHtml(primaryMediaUrl)}"
              alt="Bukti Transfer ${escapeHtml(senderName)}"
              class="transfer-thumb"
              data-fallbacks="${fallbackJsonAttr}"
              data-fallback-idx="0"
              onerror="handleTransferThumbError(this)"
            />
            <span class="transfer-proof-zoom-badge">🔍 Perbesar</span>
          </div>
        `;
      } else {
        previewHtml = `
          <div class="transfer-proof-preview-box" style="cursor: default;">
            <div class="transfer-proof-fallback">
              <span style="font-size: 1.3rem;">🧾</span>
              <span>Tanpa lampiran gambar</span>
            </div>
          </div>
        `;
      }

      return `
        <div class="queue-item">
          <div class="transfer-card-grid">
            <div style="display: flex; gap: 12px; align-items: flex-start; flex: 1; min-width: 240px;">
              ${previewHtml}
              <div style="min-width: 0; flex: 1;">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong>${escapeHtml(senderName)}</strong>
                  <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(senderNum)})</span>
                  ${timeLabel ? `<span style="font-size: 0.74rem; color: #64748b;">• ${escapeHtml(timeLabel)}</span>` : ''}
                </div>
                <div style="margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap;">
                  <span class="sync-pill ok">💰 ${escapeHtml(nominalLabel)}</span>
                  <span class="sync-pill ai">🏦 ${escapeHtml(method)}</span>
                  ${recipientInfo ? `<span class="sync-pill">📌 ${escapeHtml(recipientInfo)}</span>` : ''}
                </div>
                ${
                  note
                    ? `<div style="font-size: 0.83rem; color: #334155; margin-top: 8px; background: #f8fafc; padding: 6px 9px; border-radius: 6px; border: 1px solid #e2e8f0;">"${escapeHtml(note)}"</div>`
                    : ''
                }
              </div>
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
              <button
                type="button"
                class="success sm"
                onclick="approvePendingTransfer('${escapeHtml(id)}', '${safeSenderJid}', '${safeSenderName}', '${safeNominal}')"
              >
                ✅ Konfirmasi Sah
              </button>
              <button type="button" class="danger sm" onclick="rejectPendingTransfer('${escapeHtml(id)}')">
                🗑️ Abaikan / Hapus
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

async function approvePendingTransfer(id, senderJid, senderName, nominal) {
  const defaultMsg = `Halo Kak ${senderName}, pembayaran/bukti transfer (${nominal}) telah kami terima dan terverifikasi. Pesanan segera kami proses ya Kak. Terima kasih!`;
  const customMsg = window.prompt('Pesan konfirmasi yang akan dikirim ke pelanggan:', defaultMsg);
  if (customMsg === null) return;

  try {
    if (senderJid && customMsg.trim()) {
      await apiFetch(`/api/accounts/${encodeURIComponent(window.AppState.ACTIVE_BOT_ID)}/send`, {
        method: 'POST',
        body: JSON.stringify({
          to: senderJid,
          message: customMsg.trim(),
          skipFooter: false
        })
      });
    }
    await apiFetch(`/api/pending-transfers/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal memverifikasi bukti transfer: ${err.message}`);
  }
}

async function rejectPendingTransfer(id) {
  if (!window.confirm('Hapus bukti transfer ini dari daftar verifikasi?')) return;
  try {
    await apiFetch(`/api/pending-transfers/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal menghapus bukti transfer: ${err.message}`);
  }
}

// ============================================================================
// RIWAYAT CHAT PER KONTAK (ACCORDION + SCROLL + BALAS MANUAL)
// ============================================================================
function updateScrollBottomButtonVisibility(threadEl) {
  if (!threadEl) return;
  const distFromBottom = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight;
  const isScrolledUp = distFromBottom > 60;
  window.AppState.chatUserScrolledUp = isScrolledUp;

  const wrapper = threadEl.closest('.chat-thread-wrapper');
  const btn = wrapper ? wrapper.querySelector('.chat-scroll-bottom-btn') : null;
  if (btn) {
    btn.classList.toggle('hidden', !isScrolledUp);
  }
}

function handleChatThreadScroll(threadEl) {
  updateScrollBottomButtonVisibility(threadEl);
}

function scrollOpenChatToBottom(jid, smooth = false) {
  const targetJid = String(jid || window.AppState?.openChatJid || '').trim();
  if (!targetJid) return;

  window.AppState.chatUserScrolledUp = false;
  requestAnimationFrame(() => {
    const threadEl = document.querySelector(`[data-chat-thread="${CSS.escape(targetJid)}"]`);
    if (!threadEl) return;

    if (smooth && typeof threadEl.scrollTo === 'function') {
      threadEl.scrollTo({ top: threadEl.scrollHeight, behavior: 'smooth' });
    } else {
      threadEl.scrollTop = threadEl.scrollHeight;
    }

    const wrapper = threadEl.closest('.chat-thread-wrapper');
    const btn = wrapper ? wrapper.querySelector('.chat-scroll-bottom-btn') : null;
    if (btn) btn.classList.add('hidden');
  });
}

function mergeConversationLogs(memoryRows, serverRows) {
  const byKey = new Map();
  const pushRow = (r) => {
    if (!r) return;
    const key = r.id
      ? `id:${r.id}`
      : r.message_id
        ? `mid:${r.message_id}`
        : `ts:${r.incoming_at || r.created_at}:${r.incoming}:${r.reply}`;
    byKey.set(key, r);
  };
  (Array.isArray(serverRows) ? serverRows : []).forEach(pushRow);
  (Array.isArray(memoryRows) ? memoryRows : []).forEach(pushRow);

  return Array.from(byKey.values()).sort((a, b) => {
    const ta = String(a.incoming_at || a.created_at || '');
    const tb = String(b.incoming_at || b.created_at || '');
    const cmp = ta.localeCompare(tb);
    if (cmp !== 0) return cmp;
    return Number(a.id || 0) - Number(b.id || 0);
  });
}

async function fetchConversationMessagesFromApi(groupKeyOrJid, forceRefresh = false) {
  const state = window.AppState;
  const cleanKey = String(groupKeyOrJid || '').trim();
  if (!cleanKey) return;

  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const cacheKey = `${botId}::${cleanKey}`;
  if (!forceRefresh && Array.isArray(state.conversationCache[cacheKey])) {
    return;
  }

  const apiJid = cleanKey.includes('@') ? cleanKey : `${cleanKey}@s.whatsapp.net`;
  const keepBottomOnLoad = !state.chatUserScrolledUp;

  const hasCachedMsgs = Array.isArray(state.conversationCache[cacheKey]) && state.conversationCache[cacheKey].length > 0;
  state.loadingChatJid = hasCachedMsgs ? '' : cleanKey;
  if (!hasCachedMsgs && state.openChatJid === cleanKey) {
    renderGroupedWhatsAppView({ forceScrollBottom: keepBottomOnLoad });
  }

  try {
    const res = await apiFetch(
      `/api/conversations/${encodeURIComponent(apiJid)}?bot_id=${encodeURIComponent(botId)}&limit=300`
    );
    const messages = Array.isArray(res?.messages) ? res.messages : [];
    state.conversationCache[cacheKey] = messages;
  } catch (_) {
    // Fallback tetap menggunakan data dari rawLogsCache
  } finally {
    if (state.loadingChatJid === cleanKey) {
      state.loadingChatJid = '';
    }
    if (state.openChatJid === cleanKey) {
      const shouldStickBottom = !state.chatUserScrolledUp;
      renderGroupedWhatsAppView({ forceScrollBottom: shouldStickBottom });
    }
  }
}

async function toggleContactChat(groupKeyOrJid) {
  const state = window.AppState;
  const targetKey = String(groupKeyOrJid || '').trim();

  if (!targetKey || state.openChatJid === targetKey) {
    state.openChatJid = '';
    state.loadingChatJid = '';
    state.chatUserScrolledUp = false;
    renderGroupedWhatsAppView();
    return;
  }

  state.openChatJid = targetKey;
  state.openChatBotId = state.ACTIVE_BOT_ID || 'bot_utama';
  state.chatUserScrolledUp = false;

  renderGroupedWhatsAppView({ forceScrollBottom: true });
  await fetchConversationMessagesFromApi(targetKey, true);
}

function buildMediaAttachmentHtml(row) {
  const rawUrl = String(row?.media_url || '').trim();
  if (!rawUrl) return '';

  const fullUrl = resolveMediaFullUrl(rawUrl);
  const mediaType = String(row?.media_type || '').trim();
  const mediaFilename = String(row?.media_filename || '').trim();
  const isImage =
    mediaType.toLowerCase().startsWith('image') ||
    /\.(jpg|jpeg|png|webp|gif)(\?.*)?$/i.test(rawUrl);

  const label = mediaFilename || (isImage ? 'Gambar Lampiran' : 'Lampiran File');
  const typeBadge = mediaType ? ` <span class="media-type-tag">${escapeHtml(mediaType)}</span>` : '';

  if (isImage) {
    return `
      <div class="msg-media-wrap">
        <a href="${escapeHtml(fullUrl)}" target="_blank" rel="noopener noreferrer">
          <img src="${escapeHtml(fullUrl)}" alt="${escapeHtml(label)}" class="msg-media-img" />
        </a>
        <div class="msg-media-caption">🖼️ ${escapeHtml(label)}${typeBadge}</div>
      </div>
    `;
  }

  return `
    <div class="msg-media-wrap">
      <a href="${escapeHtml(fullUrl)}" target="_blank" rel="noopener noreferrer" class="msg-media-link">
        📎 ${escapeHtml(label)}${typeBadge}
      </a>
    </div>
  `;
}

function renderContactBubblesHtml(rows, senderName) {
  const sorted = [...rows].sort((a, b) => {
    const ta = String(a.incoming_at || a.created_at || '');
    const tb = String(b.incoming_at || b.created_at || '');
    const cmp = ta.localeCompare(tb);
    if (cmp !== 0) return cmp;
    return Number(a.id || 0) - Number(b.id || 0);
  });

  const parts = [];
  const seenOutBubbles = [];

  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    const inText = String(m.incoming || '').trim();
    const outText = String(m.reply || '')
      .replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '')
      .trim();
    const inTime = formatChatTime(m.incoming_at || m.created_at);
    const outTime = formatChatTime(m.created_at || m.incoming_at);
    const logType = String(m.log_type || 'bot_reply').trim();

    const isAdminReplyBubble =
      logType === 'admin_reply' ||
      String(m.provider || '').trim().toLowerCase() === 'admin' ||
      String(m.model || '').trim().toLowerCase() === 'dashboard' ||
      Boolean(m.is_admin);
    const mediaHtml = buildMediaAttachmentHtml(m);
    const hasLaterReply = sorted.slice(i + 1).some((later) =>
      Boolean(
        String(later?.reply || '')
          .replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '')
          .trim()
      )
    );
    const isUnanswered = (!outText && !hasLaterReply) || (logType === 'unanswered' && !hasLaterReply);

    // 1. Pesan masuk dari pelanggan (bubble kiri)
    if (inText || (!outText && mediaHtml)) {
      parts.push(`
        <div class="msg-bubble in">
          <div class="msg-meta">
            <span>👤 ${escapeHtml(senderName)}</span>
            <span>${escapeHtml(inTime)}</span>
          </div>
          ${inText ? renderTextWithMediaTags(inText) : ''}
          ${mediaHtml}
          ${isUnanswered ? `<span class="msg-unanswered-tag">⏳ Menunggu balasan</span>` : ''}
        </div>
      `);
    }

    // 2. Balasan dari bot / admin (bubble kanan)
    if (outText) {
      const isAdminSender =
        isAdminReplyBubble ||
        /^admin/i.test(logType) ||
        String(m.provider || '').trim().toLowerCase() === 'admin';
      const normOut = outText.replace(/\s+/g, ' ').trim();
      const outMs = new Date(m.created_at || m.incoming_at || 0).getTime() || 0;
      if (!isAdminSender && seenOutBubbles.some((s) => s.norm === normOut && Math.abs(outMs - s.ts) < 180000)) continue;
      if (!isAdminSender) seenOutBubbles.push({ norm: normOut, ts: outMs });

      const senderLabel = isAdminSender ? '👨‍💼 Admin' : '🤖 Balasan';
      const badgeLabel = isAdminSender && logType === 'bot_reply' ? 'admin_reply' : logType;

      parts.push(`
        <div class="msg-bubble out ${isAdminSender ? 'is-admin-note' : ''}">
          <div class="msg-meta">
            <span>${senderLabel} <span class="log-type-badge">${escapeHtml(badgeLabel)}</span></span>
            <span style="display:inline-flex;align-items:center;">${escapeHtml(outTime)}${renderDeliveryCheckIcon(m.delivery_status)}</span>
          </div>
          ${renderTextWithMediaTags(outText)}
          ${!inText ? mediaHtml : ''}
        </div>
      `);
    }
  }

  if (parts.length === 0) {
    return `<div style="font-size: 0.83rem; color: #64748b; text-align: center; padding: 12px;">Belum ada isi pesan untuk kontak ini.</div>`;
  }
  return parts.join('');
}

function isGenericSenderLabel(rawName, cleanNum) {
  const n = String(rawName || '').trim();
  if (!n) return true;
  const low = n.toLowerCase();
  if (low === 'admin' || low === 'pelanggan' || low === 'kak' || low === 'customer' || low === 'unknown') return true;
  if (n.startsWith('+') || (cleanNum && n === cleanNum)) return true;
  const activeAcc = (window.AppState?.accountsCache || []).find(
    (a) => a && a.id === (window.AppState?.ACTIVE_BOT_ID || 'bot_utama')
  );
  const ownName = String(activeAcc?.name || activeAcc?.account_name || '').trim().toLowerCase();
  if (ownName && low === ownName) return true;
  return false;
}

function renderGroupedWhatsAppView(options = {}) {
  injectTabChatStyles();

  const state = window.AppState;
  const container = document.getElementById('groupedChatList');
  if (!container) return;

  const currentBotId = state.ACTIVE_BOT_ID || 'bot_utama';
  if (state.openChatBotId && state.openChatBotId !== currentBotId) {
    state.openChatJid = '';
    state.openChatBotId = currentBotId;
    state.chatUserScrolledUp = false;
  }

  let prevScrollTop = null;
  let prevScrollHeight = 0;
  let wasNearBottom = !state.chatUserScrolledUp;
  let draftInputValue = '';
  let draftHadFocus = false;

  if (state.openChatJid) {
    const existingThread = container.querySelector(`[data-chat-thread="${CSS.escape(state.openChatJid)}"]`);
    if (existingThread) {
      prevScrollTop = existingThread.scrollTop;
      prevScrollHeight = existingThread.scrollHeight;
      const distFromBottom = existingThread.scrollHeight - existingThread.scrollTop - existingThread.clientHeight;
      wasNearBottom = distFromBottom <= 60;
      state.chatUserScrolledUp = !wasNearBottom;
    }
    const existingInput = container.querySelector('[data-active-reply-input="1"]');
    if (existingInput && !state.suppressReplyDraftRestore) {
      draftInputValue = existingInput.value;
      draftHadFocus = document.activeElement === existingInput;
    }
  }

  const logs = Array.isArray(state.rawLogsCache) ? state.rawLogsCache : [];
  const searchVal = (document.getElementById('chatSearchInput')?.value || '').trim().toLowerCase();
  const filterVal = document.getElementById('chatFilterSelect')?.value || 'all';
  const nowChatMs = Date.now();
  const queueKeys = new Set(
    (state.adminQueueCache || [])
      .filter((q) => q && (q.needs_reply !== false || Number(q.paused_until || 0) > nowChatMs))
      .flatMap((q) => [
        String(q.jid || '').trim(),
        normalizePhoneLabel(q.jid),
        normalizePhoneLabel(q.phone)
      ].filter(Boolean))
  );

  if (logs.length === 0) {
    syncTabChatSidebarBadges({ chatCount: 0 });
    container.innerHTML = `<div style="font-size: 0.85rem; color: #64748b;">Belum ada riwayat chat untuk akun ini.</div>`;
    return;
  }

  const contactNameMap = new Map();
  (Array.isArray(state.contactsCache) ? state.contactsCache : []).forEach((c) => {
    if (!c) return;
    const cName = String(c.name || c.push_name || c.notify || '').trim();
    const cNum = normalizePhoneLabel(c.phone || c.number || c.jid || '');
    const cJid = String(c.jid || '').trim();
    if (cName && !isGenericSenderLabel(cName, cNum)) {
      if (cNum) contactNameMap.set(cNum, cName);
      const cLid = normalizePhoneLabel(c.lid || '');
      if (cLid) contactNameMap.set(cLid, cName);
      if (cJid) contactNameMap.set(cJid, cName);
    }
  });

  const groupMap = new Map();
  logs.forEach((row) => {
    const groupKey = getContactGroupKey(row);
    const cleanNum = normalizePhoneLabel(row.sender_number || row.sender_jid || groupKey);
    const rawName = String(row.sender_name || '').trim();

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        groupKey,
        senderJid: String(row.sender_jid || '').trim(),
        senderNumber: cleanNum,
        senderName:
          (!isGenericSenderLabel(rawName, cleanNum) ? rawName : '') ||
          contactNameMap.get(groupKey) ||
          contactNameMap.get(cleanNum) ||
          cleanNum ||
          groupKey,
        items: [],
        lastTs: String(row.created_at || row.incoming_at || ''),
        lastPreview: stripMediaTags(row.incoming || row.reply || '')
      });
    }

    const grp = groupMap.get(groupKey);
    if (rawName && !isGenericSenderLabel(rawName, cleanNum) && isGenericSenderLabel(grp.senderName, cleanNum)) {
      grp.senderName = rawName;
    }
    grp.items.push(row);

    const rowTs = String(row.created_at || row.incoming_at || '');
    if (rowTs && rowTs >= grp.lastTs) {
      grp.lastTs = rowTs;
      grp.lastPreview = stripMediaTags(row.incoming || row.reply || '');
    }
  });

  syncTabChatSidebarBadges({ chatCount: groupMap.size });

  const groups = Array.from(groupMap.values())
    .filter((grp) => {
      const isWaitingAdmin =
        queueKeys.has(grp.groupKey) ||
        queueKeys.has(grp.senderNumber) ||
        grp.items.some((i) => Number(i.handed_over) === 1);

      if (filterVal === 'waiting_admin' && !isWaitingAdmin) return false;
      if (filterVal === 'in' && !grp.items.some((i) => String(i.incoming || '').trim())) return false;
      if (filterVal === 'out' && !grp.items.some((i) => String(i.reply || '').trim())) return false;

      if (searchVal) {
        const cacheKey = `${currentBotId}::${grp.groupKey}`;
        const cachedRows = state.conversationCache?.[cacheKey] || [];
        const allItems = mergeConversationLogs(grp.items, cachedRows);
        const hay = [
          grp.groupKey,
          grp.senderNumber,
          grp.senderName,
          ...allItems.map((i) => `${i.incoming || ''} ${i.reply || ''}`)
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchVal)) return false;
      }
      return true;
    })
    .sort((a, b) => String(b.lastTs).localeCompare(String(a.lastTs)));

  if (groups.length === 0) {
    container.innerHTML = `<div style="font-size: 0.85rem; color: #64748b;">Tidak ada percakapan yang cocok dengan filter pencarian.</div>`;
    return;
  }

  if (state.openChatJid) {
    const existingOpenThread = container.querySelector(`[data-chat-thread="${CSS.escape(state.openChatJid)}"]`);
    const openGrp = groups.find((g) => g.groupKey === state.openChatJid);
    if (existingOpenThread && openGrp) {
      const cardEl = existingOpenThread.closest('.chat-group-item');
      const cacheKey = `${currentBotId}::${openGrp.groupKey}`;
      const cachedRows = state.conversationCache?.[cacheKey] || [];
      const mergedRows = mergeConversationLogs(openGrp.items, cachedRows);

      try {
        const nextBubblesHtml = renderContactBubblesHtml(mergedRows, openGrp.senderName);
        if (existingOpenThread.innerHTML !== nextBubblesHtml) {
          existingOpenThread.innerHTML = nextBubblesHtml;
        }
      } catch (_) {}

      if (cardEl) {
        const countBadge = cardEl.querySelector('.chat-group-header .sync-pill');
        if (countBadge) countBadge.textContent = `${mergedRows.length} pesan`;
        const previewEl = cardEl.querySelector('.chat-contact-preview');
        if (previewEl) previewEl.textContent = openGrp.lastPreview || '(Lampiran media)';
      }

      if (options.forceScrollBottom) {
        existingOpenThread.scrollTop = existingOpenThread.scrollHeight;
        state.chatUserScrolledUp = false;
      } else if (prevScrollTop !== null && !wasNearBottom) {
        const addedTopHeight = prevScrollTop === 0 ? Math.max(0, existingOpenThread.scrollHeight - prevScrollHeight) : 0;
        existingOpenThread.scrollTop = prevScrollTop + addedTopHeight;
      } else {
        existingOpenThread.scrollTop = existingOpenThread.scrollHeight;
      }
      updateScrollBottomButtonVisibility(existingOpenThread);
      return;
    }
  }

  container.innerHTML = groups
    .slice(0, 60)
    .map((grp, idx) => {
      const isOpen = state.openChatJid === grp.groupKey;
      const isLoading = state.loadingChatJid === grp.groupKey;
      const isWaiting = queueKeys.has(grp.groupKey) || queueKeys.has(grp.senderNumber);
      const targetJid =
        grp.senderJid || (grp.senderNumber.includes('@') ? grp.senderNumber : `${grp.senderNumber}@s.whatsapp.net`);
      const cacheKey = `${currentBotId}::${grp.groupKey}`;
      const cachedRows = state.conversationCache?.[cacheKey] || [];
      const mergedRows = mergeConversationLogs(grp.items, cachedRows);

      if (isGenericSenderLabel(grp.senderName, grp.senderNumber)) {
        const fromCached = mergedRows.find((r) => r && !isGenericSenderLabel(r.sender_name, grp.senderNumber));
        if (fromCached) grp.senderName = String(fromCached.sender_name).trim();
      }

      const totalLogsCount = mergedRows.length;
      const replyInputId = `manualReplyInput_${idx}`;
      const safeGroupKeyAttr = escapeHtml(grp.groupKey).replace(/'/g, '&#39;');
      const safeTargetJidAttr = escapeHtml(targetJid).replace(/'/g, '&#39;');

      return `
        <div class="chat-group-item ${isOpen ? 'is-open' : ''}">
          <div
            class="chat-group-header clickable"
            role="button"
            tabindex="0"
            aria-expanded="${isOpen ? 'true' : 'false'}"
            onclick="toggleContactChat('${safeGroupKeyAttr}')"
            onkeydown="if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleContactChat('${safeGroupKeyAttr}'); }"
          >
            <div style="min-width: 0; flex: 1;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <strong>${escapeHtml(grp.senderName)}</strong>
                ${
                  grp.senderNumber && grp.senderName !== grp.senderNumber
                    ? `<span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(grp.senderNumber)})</span>`
                    : ''
                }
                <span class="sync-pill">${totalLogsCount} pesan</span>
                ${isWaiting ? `<span class="sync-pill ai">🙋 Antrean Admin</span>` : ''}
              </div>
              <div class="chat-contact-preview">${escapeHtml(grp.lastPreview || '(Lampiran media)')}</div>
            </div>

            <div style="display: flex; gap: 8px; align-items: center; flex-shrink: 0;">
              <span style="font-size: 0.76rem; color: #64748b;">${escapeHtml(formatChatTime(grp.lastTs))}</span>
              ${
                isWaiting
                  ? `<button type="button" class="secondary sm" onclick="event.stopPropagation(); releaseAdminTakeover('${safeTargetJidAttr}')">🤖 Lepas Takeover</button>`
                  : `<button type="button" class="secondary sm" onclick="event.stopPropagation(); pauseAdminTakeover('${safeTargetJidAttr}')">⏸️ Jeda Bot</button>`
              }
              <span class="chat-accordion-chevron">${isOpen ? '▲ Tutup' : '▼ Buka Chat'}</span>
            </div>
          </div>

          ${
            isOpen
              ? `
                <div class="chat-accordion-panel">
                  ${
                    isLoading
                      ? `<div style="font-size: 0.76rem; color: #0284c7; margin-bottom: 6px;">⏳ Memuat riwayat lengkap dari database...</div>`
                      : ''
                  }
                  <div class="chat-thread-wrapper">
                    <div
                      class="chat-thread-scroll"
                      data-chat-thread="${escapeHtml(grp.groupKey)}"
                      onscroll="handleChatThreadScroll(this)"
                    >
                      ${(() => {
                        try {
                          return renderContactBubblesHtml(mergedRows, grp.senderName);
                        } catch (e) {
                          return `<div style="color:#dc2626;padding:8px">Gagal merender pesan: ${escapeHtml(e.message)}</div>`;
                        }
                      })()}
                    </div>
                    <button
                      type="button"
                      class="chat-scroll-bottom-btn ${state.chatUserScrolledUp ? '' : 'hidden'}"
                      title="Gulir langsung ke pesan paling bawah"
                      onclick="scrollOpenChatToBottom('${safeGroupKeyAttr}', true)"
                    >
                      ⬇️ Ke Bawah
                    </button>
                  </div>

                  <div class="inline-reply-row">
                    <input
                      type="text"
                      id="${replyInputId}"
                      data-active-reply-input="1"
                      placeholder="Ketik balasan manual langsung ke ${escapeHtml(grp.senderName)}..."
                      onkeydown="if (event.key === 'Enter') sendManualChatReply('${safeTargetJidAttr}', '${replyInputId}')"
                    />
                    <button type="button" class="sm" onclick="sendManualChatReply('${safeTargetJidAttr}', '${replyInputId}')">
                      📤 Kirim
                    </button>
                  </div>
                </div>
              `
              : ''
          }
        </div>
      `;
    })
    .join('');

  if (state.openChatJid) {
    const newThread = container.querySelector(`[data-chat-thread="${CSS.escape(state.openChatJid)}"]`);
    if (newThread) {
      if (options.forceScrollBottom) {
        newThread.scrollTop = newThread.scrollHeight;
        state.chatUserScrolledUp = false;
      } else if (prevScrollTop !== null && !wasNearBottom) {
        const addedTopHeight = prevScrollTop === 0 ? Math.max(0, newThread.scrollHeight - prevScrollHeight) : 0;
        newThread.scrollTop = prevScrollTop + addedTopHeight;
      } else {
        newThread.scrollTop = newThread.scrollHeight;
      }
      updateScrollBottomButtonVisibility(newThread);
    }

    const newInput = container.querySelector('[data-active-reply-input="1"]');
    if (newInput && draftInputValue) {
      newInput.value = draftInputValue;
      if (draftHadFocus) {
        newInput.focus();
      }
    }
  }
}

async function sendManualChatReply(toJid, inputId) {
  if (window.AppState?.isSendingManualReply) return;
  const activeEl = document.activeElement && document.activeElement.matches('[data-active-reply-input="1"]')
    ? document.activeElement
    : null;
  const initialInput = activeEl || document.getElementById(inputId) || document.querySelector('[data-active-reply-input="1"]');
  if (!initialInput) return;

  const text = String(initialInput.value || '').trim();
  if (!text) return;

  const clearAndToggleInputs = (val, disabled) => {
    const targets = new Set([
      initialInput,
      document.getElementById(inputId),
      ...document.querySelectorAll('[data-active-reply-input="1"]')
    ]);
    targets.forEach((el) => {
      if (!el) return;
      if (typeof val === 'string') {
        el.value = val;
        el.defaultValue = val;
        el.setAttribute('value', val);
      }
      if (typeof disabled === 'boolean') {
        el.disabled = disabled;
      }
    });
  };

  if (window.AppState) {
    window.AppState.suppressReplyDraftRestore = true;
    window.AppState.isSendingManualReply = true;
  }
  clearAndToggleInputs('', true);

  let sendFailed = false;
  try {
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(window.AppState.ACTIVE_BOT_ID)}/send`, {
      method: 'POST',
      body: JSON.stringify({
        to: toJid,
        message: text,
        skipFooter: true
      })
    });

    clearAndToggleInputs('', false);

    if (res && res.log && window.AppState) {
      if (!Array.isArray(window.AppState.rawLogsCache)) {
        window.AppState.rawLogsCache = [];
      }
      const exists = window.AppState.rawLogsCache.some(
        (x) => x && x.id && res.log.id && String(x.id) === String(res.log.id)
      );
      if (!exists) {
        window.AppState.rawLogsCache.unshift(res.log);
      }
      if (window.AppState.openChatJid) {
        const botId = window.AppState.ACTIVE_BOT_ID || 'bot_utama';
        const cacheKey = `${botId}::${window.AppState.openChatJid}`;
        if (Array.isArray(window.AppState.conversationCache?.[cacheKey])) {
          window.AppState.conversationCache[cacheKey].push(res.log);
        }
      }
      renderGroupedWhatsAppView({ forceScrollBottom: true });
    }

    setTimeout(() => {
      if (typeof window.pollState === 'function' && !window.AppState?.isSendingManualReply) {
        window.pollState(false).catch(() => {});
      }
    }, 1500);
  } catch (err) {
    sendFailed = true;
    clearAndToggleInputs(text, false);
    alert(`Gagal mengirim pesan manual: ${err.message}`);
  } finally {
    if (window.AppState) {
      window.AppState.suppressReplyDraftRestore = false;
      window.AppState.isSendingManualReply = false;
    }
    const finalVal = sendFailed ? text : '';
    clearAndToggleInputs(finalVal, false);
    requestAnimationFrame(() => {
      const liveInput = document.querySelector('[data-active-reply-input="1"]') || document.getElementById(inputId);
      if (liveInput) {
        liveInput.disabled = false;
        liveInput.value = finalVal;
        liveInput.focus();
      }
    });
  }
}

// ============================================================================
// SINKRONISASI RIWAYAT CHAT WHATSAPP + PROGRESS BAR
// ============================================================================
let __chatSyncPollTimer = null;

function ensureChatSyncProgressBox() {
  let box = document.getElementById('chatSyncProgressBox');
  if (box) return box;
  const card = document.getElementById('chatHistoryCard');
  if (!card) return null;
  const hdr = card.querySelector('.card-header');
  box = document.createElement('div');
  box.id = 'chatSyncProgressBox';
  box.className = 'chat-sync-progress-box hidden';
  box.innerHTML =
    '<div class="chat-sync-progress-head"><span id="chatSyncProgressStage">Menyiapkan sinkronisasi...</span><span id="chatSyncProgressPercent">0%</span></div>' +
    '<div class="chat-sync-progress-track"><div id="chatSyncProgressFill" class="chat-sync-progress-fill"></div></div>';
  if (hdr && hdr.nextSibling) card.insertBefore(box, hdr.nextSibling);
  else card.prepend(box);
  return box;
}

function renderChatSyncProgress(p) {
  const box = ensureChatSyncProgressBox();
  const badge = document.getElementById('chatSyncStatusBadge');
  if (!box || !p) return;
  const pct = Math.max(0, Math.min(100, Number(p.percent || 0)));
  const isDone = !p.syncing && pct >= 100;
  const extra =
    p.syncedMessages || p.syncedMedia
      ? ` • +${p.syncedMessages || 0} chat, +${p.syncedMedia || 0} media`
      : '';

  if (p.syncing || pct > 0) {
    box.classList.remove('hidden');
    box.classList.toggle('is-done', isDone);
    const st = document.getElementById('chatSyncProgressStage');
    const pc = document.getElementById('chatSyncProgressPercent');
    const fl = document.getElementById('chatSyncProgressFill');
    if (st) st.textContent = (p.stage || (isDone ? 'Sinkronisasi selesai' : 'Menyinkronkan...')) + extra;
    if (pc) pc.textContent = `${pct}%`;
    if (fl) fl.style.width = `${pct}%`;
  }
  if (badge) {
    if (p.syncing) {
      badge.className = 'sync-pill ai';
      badge.textContent = `Sinkron ${pct}%...`;
    } else if (pct >= 100) {
      badge.className = 'sync-pill ok';
      badge.textContent = 'Tersinkron (100%)';
    }
  }
}

function startChatSyncProgressPolling() {
  if (__chatSyncPollTimer) clearInterval(__chatSyncPollTimer);
  let lastCount = -1;
  __chatSyncPollTimer = setInterval(async () => {
    try {
      const botId = (window.AppState && window.AppState.ACTIVE_BOT_ID) || 'bot_utama';
      const res = await apiFetch(`/api/sync-history?status=1&bot_id=${encodeURIComponent(botId)}`);
      const p = res && res.progress;
      if (!p) return;
      renderChatSyncProgress(p);
      const curCount = (p.syncedMessages || 0) + (p.syncedMedia || 0);
      if (curCount !== lastCount && curCount > 0) {
        lastCount = curCount;
        if (typeof window.pollState === 'function') await window.pollState(false);
      }
      if (!p.syncing) {
        clearInterval(__chatSyncPollTimer);
        __chatSyncPollTimer = null;
        if (typeof window.pollState === 'function') await window.pollState(false);
        if (window.AppState && window.AppState.openChatJid) {
          await fetchConversationMessagesFromApi(window.AppState.openChatJid, true);
        }
        setTimeout(() => {
          const b = document.getElementById('chatSyncProgressBox');
          if (b && b.classList.contains('is-done')) b.classList.add('hidden');
        }, 5000);
      }
    } catch (_) {
      clearInterval(__chatSyncPollTimer);
      __chatSyncPollTimer = null;
    }
  }, 900);
}

async function triggerChatHistorySync() {
  renderChatSyncProgress({ syncing: true, percent: 5, stage: 'Memulai sinkronisasi riwayat WA...' });
  try {
    const res = await apiFetch('/api/sync-history', {
      method: 'POST',
      body: JSON.stringify({ bot_id: window.AppState.ACTIVE_BOT_ID })
    });
    if (res && res.progress) renderChatSyncProgress(res.progress);
    startChatSyncProgressPolling();
  } catch (err) {
    const badge = document.getElementById('chatSyncStatusBadge');
    if (badge) {
      badge.className = 'sync-pill danger';
      badge.textContent = 'Gagal Sync';
    }
    alert(`Gagal menyinkronkan riwayat WA: ${err.message}`);
  }
}

window.renderAdminQueue = renderAdminQueue;
window.openChatFromQueue = openChatFromQueue;
window.pauseAdminTakeover = pauseAdminTakeover;
window.releaseAdminTakeover = releaseAdminTakeover;
window.releaseAllAdminTakeovers = releaseAllAdminTakeovers;
window.renderHeldTransfers = renderHeldTransfers;
window.openTransferProofModal = openTransferProofModal;
window.closeTransferProofModal = closeTransferProofModal;
window.handleTransferThumbError = handleTransferThumbError;
window.approvePendingTransfer = approvePendingTransfer;
window.rejectPendingTransfer = rejectPendingTransfer;
window.toggleContactChat = toggleContactChat;
window.renderGroupedWhatsAppView = renderGroupedWhatsAppView;
window.sendManualChatReply = sendManualChatReply;
window.triggerChatHistorySync = triggerChatHistorySync;
window.handleChatThreadScroll = handleChatThreadScroll;
window.scrollOpenChatToBottom = scrollOpenChatToBottom;