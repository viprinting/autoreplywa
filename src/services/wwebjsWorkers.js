const dbStore = require('../../database');
const { sessions, broadcastRuntimeState } = require('../state');
const {
  isWithinBroadcastSafeHours,
  applyStoreVariables,
  renderSpintax
} = require('../utils/helpers');
const { sendBotText, sendBotMedia } = require('./wwebjsMessaging');

function isBotAllowedInProcess(botId) {
  const id = String(botId || '').trim();
  if (!id) return false;
  const onlyList = String(process.env.ONLY_BOT_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (onlyList.length > 0 && !onlyList.includes(id)) return false;
  const excludeList = String(process.env.EXCLUDE_BOT_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (excludeList.length > 0 && excludeList.includes(id)) return false;
  return true;
}

async function processBroadcastTick() {
  if (typeof dbStore.getNextPendingBroadcastItem !== 'function') return;
  for (const [botId, session] of sessions.entries()) {
    if (!isBotAllowedInProcess(botId)) continue;
    if (session?.status !== 'connected' || !session?.client) continue;
    const cfg = dbStore.getAccountConfig(botId) || {};
    const job = dbStore.getNextPendingBroadcastItem(botId);
    if (!job) continue;
    if (!job.ignore_safe_hours && !isWithinBroadcastSafeHours()) continue;

    const rt = broadcastRuntimeState.get(job.broadcast_id) || { sentInBatch: 0, nextAllowedAt: 0 };
    if (Date.now() < rt.nextAllowedAt) continue;

    const renderedText = renderSpintax(job.message_template, { name: job.recipient_name, phone: job.recipient_phone }, cfg);
    try {
      if (job.media_url) {
        await sendBotMedia(botId, job.recipient_phone, { mediaUrl: job.media_url, caption: renderedText }, { cfg, skipFooter: true });
      } else {
        await sendBotText(botId, job.recipient_phone, renderedText, { cfg, skipFooter: true });
      }
      dbStore.markBroadcastItemResult(job.item_id, 'sent', '');
      rt.nextAllowedAt = Date.now() + 10000;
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
    if (session?.status !== 'connected' || !session?.client) continue;
    const cfg = dbStore.getAccountConfig(botId) || {};
    const finalMsg = applyStoreVariables(item.message, cfg);
    try {
      if (item.media_url) {
        await sendBotMedia(botId, item.target_jid, { mediaUrl: item.media_url, caption: finalMsg }, { cfg, skipFooter: true });
      } else {
        await sendBotText(botId, item.target_jid, finalMsg, { cfg, skipFooter: true });
      }
      dbStore.markScheduledMessageSent(item.id, 'sent', '');
    } catch (err) {
      dbStore.markScheduledMessageSent(item.id, 'failed', err.message || 'Gagal kirim');
    }
  }
}

module.exports = {
  isBotAllowedInProcess,
  processBroadcastTick,
  processScheduledMessagesTick
};
