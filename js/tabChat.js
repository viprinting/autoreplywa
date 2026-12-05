function normalizePhoneLabel(rawVal) {
  return String(rawVal || '')
    .replace(/@s\.whatsapp\.net$/i, '')
    .replace(/@lid$/i, '')
    .replace(/@g\.us$/i, '')
    .trim();
}

function renderAdminQueue() {
  const state = window.AppState;
  const listEl = document.getElementById('adminQueueList');
  const btnAll = document.getElementById('btnReleaseAllQueue');
  const activeBadge = document.getElementById('adminAssistActiveBadge');
  if (!listEl) return;

  const queue = Array.isArray(state.adminQueueCache)
    ? state.adminQueueCache.filter((item) => item && item.needs_reply !== false)
    : [];

  if (btnAll) btnAll.classList.toggle('hidden', queue.length === 0);
  if (activeBadge) activeBadge.classList.toggle('hidden', queue.length === 0);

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

      return `
        <div class="queue-item">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(name)}</strong>
              <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(phone)})</span>
              <span class="sync-pill ai" style="margin-left: 6px;">${unread} pesan baru</span>
              <span style="font-size: 0.76rem; color: #92400e;">${escapeHtml(pausedUntil)}</span>
            </div>
            <button type="button" class="success sm" onclick="releaseAdminTakeover('${escapeHtml(jid)}')">
              🤖 Aktifkan Bot Kembali
            </button>
          </div>
          <div style="font-size: 0.84rem; color: #334155; margin-top: 6px; background: #f8fafc; padding: 8px 10px; border-radius: 6px;">
            ${escapeHtml(lastMsg)}
          </div>
        </div>
      `;
    })
    .join('');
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

function renderHeldTransfers() {
  const state = window.AppState;
  const listEl = document.getElementById('heldTransfersList');
  if (!listEl) return;

  const transfers = Array.isArray(state.pendingTransfersCache) ? state.pendingTransfersCache : [];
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
      const nominal = tr.detected_nominal || 'Nominal belum terbaca';
      const method = tr.bank_or_method || tr.matched_account_label || 'Transfer';
      const note = tr.incoming_text || '';
      const mediaFull = resolveMediaFullUrl(tr.media_url);

      return `
        <div class="queue-item">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(senderName)}</strong>
              <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(senderNum)})</span>
              <div style="margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap;">
                <span class="sync-pill ok">💰 ${escapeHtml(nominal)}</span>
                <span class="sync-pill ai">🏦 ${escapeHtml(method)}</span>
              </div>
              ${note ? `<div style="font-size: 0.83rem; color: #334155; margin-top: 6px;">"${escapeHtml(note)}"</div>` : ''}
              ${
                mediaFull
                  ? `<a href="${escapeHtml(mediaFull)}" target="_blank" rel="noopener noreferrer">
                      <img src="${escapeHtml(mediaFull)}" alt="Bukti Transfer" class="transfer-thumb" />
                    </a>`
                  : ''
              }
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button
                type="button"
                class="success sm"
                onclick="approvePendingTransfer('${escapeHtml(id)}', '${escapeHtml(senderJid)}', '${escapeHtml(senderName)}', '${escapeHtml(nominal)}')"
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



async function sendManualChatReply(toJid, inputId) {
  const inputEl = document.getElementById(inputId);
  if (!inputEl) return;
  const text = inputEl.value.trim();
  if (!text) return;

  inputEl.disabled = true;
  try {
    await apiFetch(`/api/accounts/${encodeURIComponent(window.AppState.ACTIVE_BOT_ID)}/send`, {
      method: 'POST',
      body: JSON.stringify({
        to: toJid,
        message: text,
        skipFooter: true
      })
    });
    inputEl.value = '';
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal mengirim pesan manual: ${err.message}`);
  } finally {
    inputEl.disabled = false;
    inputEl.focus();
  }
}

async function triggerChatHistorySync() {
  const badge = document.getElementById('chatSyncStatusBadge');
  if (badge) {
    badge.className = 'sync-pill ai';
    badge.textContent = 'Menyinkronkan...';
  }
  try {
    await apiFetch('/api/sync-history', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID
      })
    });
    if (badge) {
      badge.className = 'sync-pill ok';
      badge.textContent = 'Tersinkron';
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    if (badge) {
      badge.className = 'sync-pill danger';
      badge.textContent = 'Gagal Sync';
    }
    alert(`Gagal menyinkronkan riwayat WA: ${err.message}`);
  }
}

// ============================================================================
// TAB 1: RIWAYAT CHAT, ANTREAN BANTUAN ADMIN, & BUKTI TRANSFER
// ============================================================================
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
  const jid = String(row?.sender_jid || '').trim();
  if (jid) return jid;
  const num = normalizePhoneLabel(row?.sender_number || '');
  return num || 'unknown';
}

function renderAdminQueue() {
  const state = window.AppState;
  const listEl = document.getElementById('adminQueueList');
  const btnAll = document.getElementById('btnReleaseAllQueue');
  const activeBadge = document.getElementById('adminAssistActiveBadge');
  if (!listEl) return;

  const queue = Array.isArray(state.adminQueueCache)
    ? state.adminQueueCache.filter((item) => item && item.needs_reply !== false)
    : [];

  if (btnAll) btnAll.classList.toggle('hidden', queue.length === 0);
  if (activeBadge) activeBadge.classList.toggle('hidden', queue.length === 0);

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

      return `
        <div class="queue-item">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(name)}</strong>
              <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(phone)})</span>
              <span class="sync-pill ai" style="margin-left: 6px;">${unread} pesan baru</span>
              <span style="font-size: 0.76rem; color: #92400e;">${escapeHtml(pausedUntil)}</span>
            </div>
            <button type="button" class="success sm" onclick="releaseAdminTakeover('${escapeHtml(jid)}')">
              🤖 Aktifkan Bot Kembali
            </button>
          </div>
          <div style="font-size: 0.84rem; color: #334155; margin-top: 6px; background: #f8fafc; padding: 8px 10px; border-radius: 6px;">
            ${escapeHtml(lastMsg)}
          </div>
        </div>
      `;
    })
    .join('');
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

function renderHeldTransfers() {
  const state = window.AppState;
  const listEl = document.getElementById('heldTransfersList');
  if (!listEl) return;

  const transfers = Array.isArray(state.pendingTransfersCache) ? state.pendingTransfersCache : [];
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
      const nominal = tr.detected_nominal || 'Nominal belum terbaca';
      const method = tr.bank_or_method || tr.matched_account_label || 'Transfer';
      const note = tr.incoming_text || '';
      const mediaFull = resolveMediaFullUrl(tr.media_url);

      return `
        <div class="queue-item">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(senderName)}</strong>
              <span style="font-size: 0.8rem; color: #64748b;">(${escapeHtml(senderNum)})</span>
              <div style="margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap;">
                <span class="sync-pill ok">💰 ${escapeHtml(nominal)}</span>
                <span class="sync-pill ai">🏦 ${escapeHtml(method)}</span>
              </div>
              ${note ? `<div style="font-size: 0.83rem; color: #334155; margin-top: 6px;">"${escapeHtml(note)}"</div>` : ''}
              ${
                mediaFull
                  ? `<a href="${escapeHtml(mediaFull)}" target="_blank" rel="noopener noreferrer">
                      <img src="${escapeHtml(mediaFull)}" alt="Bukti Transfer" class="transfer-thumb" />
                    </a>`
                  : ''
              }
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button
                type="button"
                class="success sm"
                onclick="approvePendingTransfer('${escapeHtml(id)}', '${escapeHtml(senderJid)}', '${escapeHtml(senderName)}', '${escapeHtml(nominal)}')"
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

async function fetchConversationMessagesFromApi(jid, forceRefresh = false) {
  const state = window.AppState;
  const cleanJid = String(jid || '').trim();
  if (!cleanJid) return;

  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const cacheKey = `${botId}::${cleanJid}`;
  if (!forceRefresh && Array.isArray(state.conversationCache[cacheKey])) {
    return;
  }

  state.loadingChatJid = cleanJid;
  if (state.openChatJid === cleanJid) {
    renderGroupedWhatsAppView();
  }

  try {
    const res = await apiFetch(
      `/api/conversations/${encodeURIComponent(cleanJid.includes('@')?cleanJid:cleanJid+'@s.whatsapp.net')}?bot_id=${encodeURIComponent(botId)}&limit=300`
    );
    const messages = Array.isArray(res?.messages) ? res.messages : [];
    state.conversationCache[cacheKey] = messages;
  } catch (_) {
    // Fallback tetap menggunakan data yang ada di rawLogsCache
  } finally {
    if (state.loadingChatJid === cleanJid) {
      state.loadingChatJid = '';
    }
    if (state.openChatJid === cleanJid) {
      // Hanya gulir ke bawah jika pengguna belum menggulir ke atas selama proses memuat
      const shouldStickBottom = !state.chatUserScrolledUp;
      renderGroupedWhatsAppView({ forceScrollBottom: shouldStickBottom });
    }
  }
}

async function toggleContactChat(jid) {
  const state = window.AppState;
  const targetJid = String(jid || '').trim();

  // Jika kontak yang sama diklik kembali -> tutup panel riwayat chat
  if (!targetJid || state.openChatJid === targetJid) {
    state.openChatJid = '';
    state.loadingChatJid = '';
    state.chatUserScrolledUp = false;
    renderGroupedWhatsAppView();
    return;
  }

  // Buka kontak baru, reset status scroll ke bawah, dan tutup kontak sebelumnya
  state.openChatJid = targetJid;
  state.openChatBotId = state.ACTIVE_BOT_ID || 'bot_utama';
  state.chatUserScrolledUp = false;

  // Render langsung dari memori dan gulir ke pesan terbaru saat pertama dibuka
  renderGroupedWhatsAppView({ forceScrollBottom: true });

  // Ambil riwayat lengkap per kontak dari server
  await fetchConversationMessagesFromApi(targetJid, true);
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

async function fetchConversationMessagesFromApi(jid, forceRefresh = false) {
  const state = window.AppState;
  const cleanJid = String(jid || '').trim();
  if (!cleanJid) return;

  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const cacheKey = `${botId}::${cleanJid}`;
  if (!forceRefresh && Array.isArray(state.conversationCache[cacheKey])) {
    return;
  }

  state.loadingChatJid = cleanJid;
  if (state.openChatJid === cleanJid) {
    renderGroupedWhatsAppView({ preserveScroll: true });
  }

  try {
    const res = await apiFetch(
      `/api/conversations/${encodeURIComponent(cleanJid)}?bot_id=${encodeURIComponent(botId)}&limit=300`
    );
    const messages = Array.isArray(res?.messages) ? res.messages : [];
    state.conversationCache[cacheKey] = messages;
  } catch (_) {
    // Fallback tetap menggunakan data yang ada di rawLogsCache
  } finally {
    if (state.loadingChatJid === cleanJid) {
      state.loadingChatJid = '';
    }
    if (state.openChatJid === cleanJid) {
      renderGroupedWhatsAppView({ preserveScroll: false });
      scrollOpenChatToBottom(cleanJid);
    }
  }
}

async function toggleContactChat(jid) {
  const state = window.AppState;
  const targetJid = String(jid || '').trim();

  // Jika kontak yang sama diklik kembali -> tutup panel riwayat chat
  if (!targetJid || state.openChatJid === targetJid) {
    state.openChatJid = '';
    state.loadingChatJid = '';
    renderGroupedWhatsAppView({ preserveScroll: true });
    return;
  }

  // Buka kontak baru dan otomatis tutup kontak sebelumnya
  state.openChatJid = targetJid;
  state.openChatBotId = state.ACTIVE_BOT_ID || 'bot_utama';

  // Render langsung dari memori agar terbuka instan tanpa jeda
  renderGroupedWhatsAppView({ preserveScroll: false });
  scrollOpenChatToBottom(targetJid);

  // Ambil riwayat lengkap per kontak dari server
  await fetchConversationMessagesFromApi(targetJid, true);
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
  for (const m of sorted) {
    const inText = String(m.incoming || '').trim();
    const outText = String(m.reply || '').replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '').trim();
    const inTime = formatChatTime(m.incoming_at || m.created_at);
    const outTime = formatChatTime(m.created_at || m.incoming_at);
    const logType = String(m.log_type || 'bot_reply').trim();
    const mediaHtml = buildMediaAttachmentHtml(m);

    // 1. Pesan masuk dari pelanggan (bubble kiri)
    if (inText || (!outText && mediaHtml)) {
      parts.push(`
        <div class="msg-bubble in">
          <div class="msg-meta">
            <span>👤 ${escapeHtml(senderName)}</span>
            <span>${escapeHtml(inTime)}</span>
          </div>
          ${inText ? `${renderTextWithMediaTags(inText)}` : ''}
          ${mediaHtml}
        </div>
      `);
    }

    // 2. Balasan dari bot / admin (bubble kanan)
    if (outText) {
      const normOut = outText.replace(/\s+/g, ' ').trim();
      const outMs = new Date(m.created_at || m.incoming_at || 0).getTime() || 0;
      if (seenOutBubbles.some((s) => s.norm === normOut && Math.abs(outMs - s.ts) < 180000)) continue;
      seenOutBubbles.push({ norm: normOut, ts: outMs });
      parts.push(`
        <div class="msg-bubble out">
          <div class="msg-meta">
            <span>🤖 Balasan <span class="log-type-badge">${escapeHtml(logType)}</span></span>
            <span>${escapeHtml(outTime)}</span>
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
  const activeAcc = (window.AppState?.accountsCache || []).find((a) => a && a.id === (window.AppState?.ACTIVE_BOT_ID || 'bot_utama'));
  const ownName = String(activeAcc?.name || activeAcc?.account_name || '').trim().toLowerCase();
  if (ownName && low === ownName) return true;
  return false;
}

function renderGroupedWhatsAppView(options = {}) {
  const state = window.AppState;
  const container = document.getElementById('groupedChatList');
  if (!container) return;

  // Reset openChatJid hanya jika akun bot aktif berpindah
  const currentBotId = state.ACTIVE_BOT_ID || 'bot_utama';
  if (state.openChatBotId && state.openChatBotId !== currentBotId) {
    state.openChatJid = '';
    state.openChatBotId = currentBotId;
    state.chatUserScrolledUp = false;
  }

  // Simpan posisi scroll & teks draf balasan sebelum DOM dirender ulang oleh pollState()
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
    if (existingInput) {
      draftInputValue = existingInput.value;
      draftHadFocus = document.activeElement === existingInput;
    }
  }

  const logs = Array.isArray(state.rawLogsCache) ? state.rawLogsCache : [];
  const searchVal = (document.getElementById('chatSearchInput')?.value || '').trim().toLowerCase();
  const filterVal = document.getElementById('chatFilterSelect')?.value || 'all';
  const queueKeys = new Set(
    (state.adminQueueCache || [])
      .filter((q) => q && q.needs_reply !== false)
      .flatMap((q) => [String(q.jid || '').trim(), normalizePhoneLabel(q.jid || q.phone)].filter(Boolean))
  );

  if (logs.length === 0) {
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
      if (cNum) contactNameMap.set(cNum, cName); const cLid = normalizePhoneLabel(c.lid || ''); if (cLid) contactNameMap.set(cLid, cName);
      if (cJid) contactNameMap.set(cJid, cName);
    }
  });

  // Kelompokkan log berdasarkan sender_jid (atau sender_number jika sender_jid kosong)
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
        senderName: (!isGenericSenderLabel(rawName, cleanNum) ? rawName : '') || contactNameMap.get(groupKey) || contactNameMap.get(cleanNum) || cleanNum || groupKey,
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

  container.innerHTML = groups
    .slice(0, 60)
    .map((grp, idx) => {
      const isOpen = state.openChatJid === grp.groupKey;
      const isLoading = state.loadingChatJid === grp.groupKey;
      const isWaiting = queueKeys.has(grp.groupKey) || queueKeys.has(grp.senderNumber);
      const targetJid = grp.senderJid || (grp.senderNumber.includes('@') ? grp.senderNumber : `${grp.senderNumber}@s.whatsapp.net`);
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
                  : ''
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
                      ${(()=>{try{return renderContactBubblesHtml(mergedRows, grp.senderName);}catch(e){return '<div style=color:#dc2626;padding:8px>Gagal merender pesan: '+escapeHtml(e.message)+'</div>';}})()}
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

  // Pulihkan posisi scroll & draf balasan pada panel chat yang sedang terbuka
  if (state.openChatJid) {
    const newThread = container.querySelector(`[data-chat-thread="${CSS.escape(state.openChatJid)}"]`);
    if (newThread) {
      if (options.forceScrollBottom) {
        newThread.scrollTop = newThread.scrollHeight;
        state.chatUserScrolledUp = false;
      } else if (prevScrollTop !== null && !wasNearBottom) {
        // Pertahankan posisi baca pengguna; jika ada pesan lama dimuat di atas, sesuaikan selisih tingginya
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
  const inputEl = document.getElementById(inputId);
  if (!inputEl) return;
  const text = inputEl.value.trim();
  if (!text) return;

  inputEl.disabled = true;
  try {
    await apiFetch(`/api/accounts/${encodeURIComponent(window.AppState.ACTIVE_BOT_ID)}/send`, {
      method: 'POST',
      body: JSON.stringify({
        to: toJid,
        message: text,
        skipFooter: true
      })
    });
    inputEl.value = '';
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
    if (window.AppState.openChatJid) {
      await fetchConversationMessagesFromApi(window.AppState.openChatJid, true);
    }
  } catch (err) {
    alert(`Gagal mengirim pesan manual: ${err.message}`);
  } finally {
    inputEl.disabled = false;
    inputEl.focus();
  }
}

async function triggerChatHistorySync() {
  const badge = document.getElementById('chatSyncStatusBadge');
  if (badge) {
    badge.className = 'sync-pill ai';
    badge.textContent = 'Menyinkronkan...';
  }
  try {
    await apiFetch('/api/sync-history', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID
      })
    });
    if (badge) {
      badge.className = 'sync-pill ok';
      badge.textContent = 'Tersinkron';
    }
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
    if (window.AppState.openChatJid) {
      await fetchConversationMessagesFromApi(window.AppState.openChatJid, true);
    }
  } catch (err) {
    if (badge) {
      badge.className = 'sync-pill danger';
      badge.textContent = 'Gagal Sync';
    }
    alert(`Gagal menyinkronkan riwayat WA: ${err.message}`);
  }
}

window.renderAdminQueue = renderAdminQueue;
window.releaseAdminTakeover = releaseAdminTakeover;
window.releaseAllAdminTakeovers = releaseAllAdminTakeovers;
window.renderHeldTransfers = renderHeldTransfers;
window.approvePendingTransfer = approvePendingTransfer;
window.rejectPendingTransfer = rejectPendingTransfer;
window.toggleContactChat = toggleContactChat;
window.renderGroupedWhatsAppView = renderGroupedWhatsAppView;
window.sendManualChatReply = sendManualChatReply;
window.triggerChatHistorySync = triggerChatHistorySync;
window.handleChatThreadScroll = handleChatThreadScroll;
window.scrollOpenChatToBottom = scrollOpenChatToBottom;
function getContactGroupKey(row){const j=String(row&&row.sender_jid||'').trim(),d=normalizePhoneLabel(row&&row.sender_number||'').replace(/\D/g,'');if(d.startsWith('62')&&d.length>=10&&d.length<=15)return d;if(!j.endsWith('@lid')&&d.length>=8&&d.length<=15)return d;return j||d||'unknown';}
function stripMediaTags(t){return String(t||'').replace(/\[IMG:[^\]]+\]/g,'[Gambar] ').replace(/\[FILE:[^\]|]+(?:\|([^\]]+))?\]/g,(_,n)=>(n||'File')+' ').replace(/\s+/g,' ').trim();}
function renderTextWithMediaTags(t){const q=String.fromCharCode(34),s=String(t||''),rx=/\[(IMG|FILE):(\/chat-media\/[^\]|<>\s]+)(?:\|([^\]]+))?\]/g;let out='',last=0,m;while((m=rx.exec(s))!==null){const pre=s.slice(last,m.index).trim();if(pre)out+='<div>'+escapeHtml(pre)+'</div>';if(m[1]==='FILE'){out+='<div class='+q+'msg-media-wrap'+q+'><a href='+q+escapeHtml(m[2])+q+' target='+q+'_blank'+q+' rel='+q+'noopener noreferrer'+q+' class='+q+'msg-media-link'+q+'>'+escapeHtml(m[3]||'Unduh Lampiran')+'</a></div>';}else{out+='<div class='+q+'msg-media-wrap'+q+'><img src='+q+escapeHtml(m[2])+q+' alt='+q+'Gambar'+q+' class='+q+'msg-media-img'+q+' style='+q+'cursor:zoom-in;max-width:230px;border-radius:8px'+q+' onclick='+q+'window.open(this.src)'+q+' /></div>';}last=m.index+m[0].length;}const tail=s.slice(last).trim();if(tail)out+='<div>'+escapeHtml(tail)+'</div>';return out;}

let __chatSyncPollTimer=null;function ensureChatSyncProgressBox(){let box=document.getElementById('chatSyncProgressBox');if(box)return box;const card=document.getElementById('chatHistoryCard');if(!card)return null;const hdr=card.querySelector('.card-header');box=document.createElement('div');box.id='chatSyncProgressBox';box.className='chat-sync-progress-box hidden';box.innerHTML='<div class=\'chat-sync-progress-head\'><span id=\'chatSyncProgressStage\'>Menyiapkan sinkronisasi...</span><span id=\'chatSyncProgressPercent\'>0%</span></div><div class=\'chat-sync-progress-track\'><div id=\'chatSyncProgressFill\' class=\'chat-sync-progress-fill\'></div></div>';if(hdr&&hdr.nextSibling)card.insertBefore(box,hdr.nextSibling);else card.prepend(box);return box;}function renderChatSyncProgress(p){const box=ensureChatSyncProgressBox();const badge=document.getElementById('chatSyncStatusBadge');if(!box||!p)return;const pct=Math.max(0,Math.min(100,Number(p.percent||0)));const isDone=!p.syncing&&pct>=100;const extra=(p.syncedMessages||p.syncedMedia)?(' • +'+(p.syncedMessages||0)+' chat, +'+(p.syncedMedia||0)+' media'):'';if(p.syncing||pct>0){box.classList.remove('hidden');box.classList.toggle('is-done',isDone);const st=document.getElementById('chatSyncProgressStage');const pc=document.getElementById('chatSyncProgressPercent');const fl=document.getElementById('chatSyncProgressFill');if(st)st.textContent=(p.stage||(isDone?'Sinkronisasi selesai':'Menyinkronkan...'))+extra;if(pc)pc.textContent=pct+'%';if(fl)fl.style.width=pct+'%';}if(badge){if(p.syncing){badge.className='sync-pill ai';badge.textContent='Sinkron '+pct+'%...';}else if(pct>=100){badge.className='sync-pill ok';badge.textContent='Tersinkron (100%)';}}}function startChatSyncProgressPolling(){if(__chatSyncPollTimer)clearInterval(__chatSyncPollTimer);let lastCount=-1;__chatSyncPollTimer=setInterval(async()=>{try{const botId=(window.AppState&&window.AppState.ACTIVE_BOT_ID)||'bot_utama';const res=await apiFetch('/api/sync-history?status=1&bot_id='+encodeURIComponent(botId));const p=res&&res.progress;if(!p)return;renderChatSyncProgress(p);const curCount=(p.syncedMessages||0)+(p.syncedMedia||0);if(curCount!==lastCount&&curCount>0){lastCount=curCount;if(typeof window.pollState==='function')await window.pollState(false);}if(!p.syncing){clearInterval(__chatSyncPollTimer);__chatSyncPollTimer=null;if(typeof window.pollState==='function')await window.pollState(false);if(window.AppState&&window.AppState.openChatJid)await fetchConversationMessagesFromApi(window.AppState.openChatJid,true);setTimeout(()=>{const b=document.getElementById('chatSyncProgressBox');if(b&&b.classList.contains('is-done'))b.classList.add('hidden');},5000);}}catch(_){clearInterval(__chatSyncPollTimer);__chatSyncPollTimer=null;}},900);}async function triggerChatHistorySync(){renderChatSyncProgress({syncing:true,percent:5,stage:'Memulai sinkronisasi riwayat WA...'});try{const res=await apiFetch('/api/sync-history',{method:'POST',body:JSON.stringify({bot_id:window.AppState.ACTIVE_BOT_ID})});if(res&&res.progress)renderChatSyncProgress(res.progress);startChatSyncProgressPolling();}catch(err){const badge=document.getElementById('chatSyncStatusBadge');if(badge){badge.className='sync-pill danger';badge.textContent='Gagal Sync';}alert('Gagal menyinkronkan riwayat WA: '+err.message);}}window.triggerChatHistorySync=triggerChatHistorySync;setTimeout(()=>{apiFetch('/api/sync-history?status=1&bot_id='+encodeURIComponent((window.AppState&&window.AppState.ACTIVE_BOT_ID)||'bot_utama')).then((r)=>{if(r&&r.progress&&r.progress.syncing){renderChatSyncProgress(r.progress);startChatSyncProgressPolling();}}).catch(()=>{});},1200);
