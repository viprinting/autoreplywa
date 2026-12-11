const dbStore = require('../../database');
const {
  sessions,
  startingSessions,
  broadcastRuntimeState
} = require('../state');
const {
  isWithinBroadcastSafeHours,
  applyStoreVariables,
  renderSpintax
} = require('../utils/helpers');
const {
  isBotAllowedInProcess,
  getBotRetryState
} = require('./baileysHelpers');
const {
  sendBotText,
  sendBotMedia
} = require('./baileysMessaging');

async function processBroadcastTick() {
  if (typeof dbStore.getNextPendingBroadcastItem !== 'function') return;

  for (const [botId, session] of sessions.entries()) {
    if (!isBotAllowedInProcess(botId)) continue;
    if (session?.status !== 'connected' || !session?.sock) continue;

    const cfg = dbStore.getAccountConfig(botId) || {};
    const job = dbStore.getNextPendingBroadcastItem(botId);
    if (!job) continue;

    if (!job.ignore_safe_hours && !isWithinBroadcastSafeHours()) {
      continue;
    }

    const rt = broadcastRuntimeState.get(job.broadcast_id) || {
      sentInBatch: 0,
      nextAllowedAt: 0
    };

    if (Date.now() < rt.nextAllowedAt) continue;

    const renderedText = renderSpintax(
      job.message_template,
      { name: job.recipient_name, phone: job.recipient_phone },
      cfg
    );

    try {
      if (job.media_url) {
        await sendBotMedia(
          botId,
          job.recipient_phone,
          { mediaUrl: job.media_url, caption: renderedText },
          { cfg, skipFooter: true, targetLabel: job.recipient_name || job.recipient_phone }
        );
      } else {
        await sendBotText(botId, job.recipient_phone, renderedText, {
          cfg,
          skipFooter: true,
          targetLabel: job.recipient_name || job.recipient_phone
        });
      }

      dbStore.markBroadcastItemResult(job.item_id, 'sent', '');

      const minDelaySec = Math.max(4, Number(job.min_delay_sec || 8));
      const maxDelaySec = Math.max(minDelaySec + 2, Number(job.max_delay_sec || 18));
      const batchSize = Math.max(5, Number(job.batch_size || 15));
      const batchPauseSec = Math.max(30, Number(job.batch_pause_sec || 120));

      rt.sentInBatch += 1;
      let waitMs =
        (minDelaySec + Math.floor(Math.random() * (maxDelaySec - minDelaySec + 1))) * 1000;

      if (rt.sentInBatch >= batchSize) {
        rt.sentInBatch = 0;
        waitMs += batchPauseSec * 1000;
      }

      rt.nextAllowedAt = Date.now() + waitMs;
      broadcastRuntimeState.set(job.broadcast_id, rt);
    } catch (err) {
      dbStore.markBroadcastItemResult(job.item_id, 'failed', err.message || 'Gagal kirim');
      rt.nextAllowedAt = Date.now() + 10000;
      broadcastRuntimeState.set(job.broadcast_id, rt);
    }
  }
}

async function processScheduledMessagesTick() {
  if (typeof dbStore.getDueScheduledMessages !== 'function') return;

  const dueList = dbStore.getDueScheduledMessages() || [];
  for (const item of dueList) {
    const botId = item.account_id;
    if (!isBotAllowedInProcess(botId)) continue;
    const session = sessions.get(botId);
    if (session?.status !== 'connected' || !session?.sock) continue;

    const cfg = dbStore.getAccountConfig(botId) || {};
    const finalMsg = applyStoreVariables(item.message, cfg);

    try {
      if (item.media_url) {
        await sendBotMedia(
          botId,
          item.target_jid,
          { mediaUrl: item.media_url, caption: finalMsg },
          { cfg, skipFooter: true }
        );
      } else {
        await sendBotText(botId, item.target_jid, finalMsg, { cfg, skipFooter: true });
      }
      dbStore.markScheduledMessageSent(item.id, 'sent', '');
    } catch (err) {
      dbStore.markScheduledMessageSent(item.id, 'failed', err.message || 'Gagal kirim');
    }
  }
}

async function syncDeviceContactsForAccount(botId) {
  const cleanBotId = String(botId || dbStore.DEFAULT_BOT_ID || 'bot_utama').trim();
  const rt = sessions.get(cleanBotId);
  if (!rt || !rt.sock || rt.status !== 'connected') {
    return { ok: false, connected: false, syncedCount: 0, message: 'Sesi WhatsApp belum terhubung.' };
  }

  const sock = rt.sock;
  let flushedFromMemory = 0;

  const storeContacts = sock.store?.contacts || sock.contacts || rt.contacts;
  if (storeContacts && typeof storeContacts === 'object') {
    const list =
      storeContacts instanceof Map
        ? Array.from(storeContacts.values())
        : Object.values(storeContacts);
    if (list.length > 0 && typeof dbStore.upsertSyncedContacts === 'function') {
      flushedFromMemory = dbStore.upsertSyncedContacts(cleanBotId, list);
    }
  }

  try {
    const { ALL_WA_PATCH_NAMES } = require('@whiskeysockets/baileys');
    if (typeof sock.resyncAppState === 'function' && Array.isArray(ALL_WA_PATCH_NAMES)) {
      await sock.resyncAppState(ALL_WA_PATCH_NAMES, true);
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch (err) {
    console.warn(`[CONTACTS_SYNC][${cleanBotId}] resyncAppState dilewati:`, err.message);
  }

  return {
    ok: true,
    connected: true,
    flushedFromMemory,
    message: 'Sinkronisasi kontak perangkat WhatsApp selesai.'
  };
}

function startBaileysWatchdog(startAccountSessionFn) {
  if (global.__waWatchdog) return;
  global.__waWatchdog = true;

  let watchdogRunning = false;
  setInterval(async () => {
    if (watchdogRunning) return;
    watchdogRunning = true;
    try {
      for (const a of dbStore.listAccounts() || []) {
        if (!isBotAllowedInProcess(a.id)) continue;
        const rState = getBotRetryState(a.id);
        if (
          a.enabled === 0 ||
          a.status === 'logged_out' ||
          a.status === 'qr_expired' ||
          rState.stoppedDueToQrTimeout ||
          rState.stoppedDueToMaxRetry ||
          startingSessions.has(a.id)
        ) {
          continue;
        }

        const s = sessions.get(a.id);
        if (!s || !['connected', 'connecting', 'qr', 'qr_expired', 'logged_out'].includes(s.status)) {
          startAccountSessionFn(a.id, { resetRetry: true }).catch(() => {});
          continue;
        }

        if (s.status === 'connecting' && s.connectingSince && Date.now() - s.connectingSince > 65000) {
          console.warn(`[WATCHDOG][${a.id}] Sesi macet di status connecting > 65 detik, mengulang koneksi...`);
          startAccountSessionFn(a.id).catch(() => {});
          continue;
        }

        if (s.status === 'connected' && s.sock) {
          const wsState = s.sock.ws?.readyState;
          if (wsState !== undefined && wsState !== 1) {
            console.warn(`[WATCHDOG][${a.id}] WebSocket tidak OPEN (readyState=${wsState}), memulihkan sesi...`);
            startAccountSessionFn(a.id).catch(() => {});
            continue;
          }

          const now = Date.now();
          if (now - (s.lastEventAt || 0) > 2 * 60 * 1000 && now - (s.lastPingAt || 0) > 90 * 1000) {
            s.lastPingAt = now;
            try {
              await s.sock.query(
                {
                  tag: 'iq',
                  attrs: { to: '@s.whatsapp.net', type: 'get', xmlns: 'w:p' },
                  content: []
                },
                8000
              );
              s.lastEventAt = Date.now();
            } catch (pingErr) {
              console.warn(`[WATCHDOG][${a.id}] Server WA tidak merespons IQ ping (${pingErr.message}), memulihkan sesi...`);
              startAccountSessionFn(a.id, { resetRetry: true }).catch(() => {});
            }
          }
        }
      }
    } catch (_) {
    } finally {
      watchdogRunning = false;
    }
  }, 60000);
}

module.exports = {
  processBroadcastTick,
  processScheduledMessagesTick,
  syncDeviceContactsForAccount,
  startBaileysWatchdog
};