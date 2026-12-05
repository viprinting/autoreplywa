// ============================================================================
// TAB 5: KAMPANYE BROADCAST WHATSAPP & KONTROL ANTRIAN
// ============================================================================
function toggleBcManualNumbers() {
  const targetVal = document.getElementById('bcTargetSelect')?.value || 'all_contacts';
  const wrap = document.getElementById('bcManualNumbersWrapper');
  if (wrap) {
    wrap.classList.toggle('hidden', targetVal !== 'manual_numbers');
  }
}

function renderBroadcastList() {
  const container = document.getElementById('broadcastListContainer');
  if (!container) return;

  const list = Array.isArray(window.AppState.bcCampaignsCache)
    ? window.AppState.bcCampaignsCache
    : [];

  if (list.length === 0) {
    container.innerHTML = `<div style="font-size: 0.85rem; color: #64748b;">Belum ada riwayat broadcast.</div>`;
    return;
  }

  container.innerHTML = list
    .map((bc) => {
      const status = String(bc.status || 'pending');
      const total = Number(bc.total_recipients ?? bc.total_count ?? 0);
      const sent = Number(bc.sent_count || 0);
      const failed = Number(bc.failed_count || 0);
      const note = bc.current_note || '';
      const isRunning = status === 'running' || status === 'processing';
      const isPaused = status === 'paused';

      const pillClass =
        status === 'completed'
          ? 'ok'
          : isRunning || isPaused
            ? 'ai'
            : status === 'failed'
              ? 'danger'
              : '';

      return `
        <div class="bc-item">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
            <div>
              <strong>${escapeHtml(bc.title || `Broadcast #${bc.id}`)}</strong>
              <span class="sync-pill ${pillClass}" style="margin-left: 6px;">${escapeHtml(status.toUpperCase())}</span>
              <div style="font-size: 0.82rem; color: #475569; margin-top: 4px;">
                Terkirim: <strong>${sent}</strong> / ${total} penerima
                ${failed > 0 ? ` • <span style="color: #dc2626;">Gagal: ${failed}</span>` : ''}
              </div>
              ${note ? `<div style="font-size: 0.78rem; color: #0284c7; margin-top: 3px;">ℹ️ ${escapeHtml(note)}</div>` : ''}
            </div>

            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              ${
                isRunning
                  ? `<button type="button" class="warn sm" onclick="toggleBroadcastStatus('${escapeHtml(bc.id)}', 'paused')">⏸️ Jeda</button>`
                  : isPaused
                    ? `<button type="button" class="success sm" onclick="toggleBroadcastStatus('${escapeHtml(bc.id)}', 'running')">▶️ Lanjutkan</button>`
                    : ''
              }
              <button type="button" class="danger sm" onclick="deleteBroadcastCampaign('${escapeHtml(bc.id)}')">🗑️ Hapus</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

async function createBroadcastCampaign() {
  const title = document.getElementById('bcTitleInput').value.trim() || 'Broadcast Promo';
  const targetMode = document.getElementById('bcTargetSelect').value;
  const rawMessage = document.getElementById('bcMessageInput').value.trim();
  const mediaUrl = document.getElementById('bcMediaUrlInput').value.trim();

  if (!rawMessage) {
    alert('Isi pesan broadcast wajib diisi.');
    return;
  }

  let recipients = [];
  try {
    if (targetMode === 'manual_numbers') {
      const rawNums = document.getElementById('bcManualNumbersInput').value;
      recipients = rawNums
        .split(/[\n,;]+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((entry) => {
          const [numPart, namePart] = entry.split('|').map((s) => s.trim());
          let cleanPhone = (numPart || '').replace(/[^\d]/g, '');
          if (cleanPhone.startsWith('0')) cleanPhone = `62${cleanPhone.slice(1)}`;
          return {
            phone: cleanPhone,
            name: namePart || 'Kak'
          };
        })
        .filter((r) => r.phone.length >= 8);
    } else {
      const contactsRes = await apiFetch('/api/contacts');
      const contacts = Array.isArray(contactsRes)
        ? contactsRes
        : Array.isArray(contactsRes?.contacts)
          ? contactsRes.contacts
          : [];
      const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

      recipients = contacts
        .filter((c) => {
          const phone = String(c.phone || c.number || c.jid || '').replace(/[^\d]/g, '');
          if (phone.length < 8) return false;
          if (targetMode === 'recent_30d') {
            const ts = new Date(c.last_interaction || c.updated_at || c.created_at || 0).getTime();
            return !Number.isNaN(ts) && ts >= cutoffMs;
          }
          return true;
        })
        .map((c) => ({
          phone: String(c.phone || c.number || c.jid || '').replace(/[^\d]/g, ''),
          name: c.name || c.push_name || 'Kak'
        }));
    }

    if (recipients.length === 0) {
      alert('Daftar penerima kosong. Pastikan ada kontak tersimpan atau isi nomor manual.');
      return;
    }

    const minDelaySec = Math.max(5, Number(document.getElementById('bcMinDelaySecInput').value || 15));
    const maxDelaySec = Math.max(
      minDelaySec,
      Number(document.getElementById('bcMaxDelaySecInput').value || 35)
    );
    const batchSize = Math.max(1, Number(document.getElementById('bcBatchSizeInput').value || 15));
    const batchPauseMin = Math.max(1, Number(document.getElementById('bcBatchPauseMinInput').value || 5));
    const safeHoursOnly = document.getElementById('bcSafeHoursCheckbox').checked ? 1 : 0;

    // Ganti variabel toko sekarang, tetap pertahankan {{name}} untuk personalisasi per penerima
    const messageTemplate = applyStoreVariables(rawMessage);

    await apiFetch('/api/broadcasts', {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        title,
        message: messageTemplate,
        media_url: mediaUrl,
        recipients,
        min_delay_ms: minDelaySec * 1000,
        max_delay_ms: maxDelaySec * 1000,
        batch_size: batchSize,
        batch_pause_ms: batchPauseMin * 60 * 1000,
        safe_hours_only: safeHoursOnly
      })
    });

    document.getElementById('bcTitleInput').value = '';
    document.getElementById('bcMessageInput').value = '';
    document.getElementById('bcMediaUrlInput').value = '';
    const fileEl = document.getElementById('bcMediaFileInput');
    if (fileEl) fileEl.value = '';

    alert(`Kampanye broadcast "${title}" berhasil dijadwalkan untuk ${recipients.length} penerima.`);
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal membuat broadcast: ${err.message}`);
  }
}

async function toggleBroadcastStatus(id, nextStatus) {
  try {
    await apiFetch(`/api/broadcasts/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({
        bot_id: window.AppState.ACTIVE_BOT_ID,
        status: nextStatus
      })
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal mengubah status broadcast: ${err.message}`);
  }
}

async function deleteBroadcastCampaign(id) {
  if (!window.confirm('Hapus riwayat kampanye broadcast ini?')) return;
  try {
    await apiFetch(`/api/broadcasts/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    if (typeof window.pollState === 'function') {
      await window.pollState(false);
    }
  } catch (err) {
    alert(`Gagal menghapus broadcast: ${err.message}`);
  }
}

window.toggleBcManualNumbers = toggleBcManualNumbers;
window.renderBroadcastList = renderBroadcastList;
window.createBroadcastCampaign = createBroadcastCampaign;
window.toggleBroadcastStatus = toggleBroadcastStatus;
window.deleteBroadcastCampaign = deleteBroadcastCampaign;