// [AUTHED-CHAT-FETCH-HELPER]
async function _authedChatFetch(url, options = {}, botIdHint = '') {
  const urlStr = String(url || '').trim();
  const pathMatch = urlStr.match(/\/api\/accounts\/([^/?]+)/);
  const queryMatch = urlStr.match(/[?&](?:bot_id|botId)=([^&]+)/);
  const targetBotId = String(
    botIdHint ||
    (pathMatch ? decodeURIComponent(pathMatch[1]) : '') ||
    (queryMatch ? decodeURIComponent(queryMatch[1]) : '') ||
    window.AppState?.ACTIVE_BOT_ID ||
    'bot_utama'
  ).trim();

  let secret = typeof window.getAccountServerSecret === 'function'
    ? window.getAccountServerSecret(targetBotId)
    : (window.AppState?.SERVER_SECRET || '');

  if (!secret && typeof window.autoFetchServerSecret === 'function') {
    secret = await window.autoFetchServerSecret();
  }
  if (!secret && typeof window.ensureServerSecret === 'function') {
    secret = window.ensureServerSecret();
  }

  const targetEngine = typeof window.getAccountWaEngine === 'function'
    ? window.getAccountWaEngine(targetBotId)
    : 'wwebjs';

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (secret) {
    headers['x-api-secret'] = secret;
    headers['x-api-key'] = secret;
    headers['Authorization'] = `Bearer ${secret}`;
  }
  headers['x-wa-engine'] = targetEngine;
  headers['x-target-port'] = targetEngine === 'wwebjs' ? '3001' : '3000';

  if (/^https?:\/\//i.test(urlStr)) {
    return window.fetch(urlStr, { ...options, headers });
  }

  const finalEndpoint = typeof window.appendBotQuery === 'function'
    ? window.appendBotQuery(urlStr, targetBotId)
    : urlStr;

  const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const wwebjsBase = targetEngine === 'wwebjs'
    ? (typeof window.getWwebjsServerUrl === 'function'
        ? window.getWwebjsServerUrl()
        : (isLocalHost ? 'http://localhost:3001' : ''))
    : '';
  const mainBase = (typeof window.getAccountServerUrl === 'function'
    ? window.getAccountServerUrl(targetBotId)
    : '') || window.AppState?.SERVER_URL || (isLocalHost ? window.location.origin : '');

  const candidateBases = [];
  const rawBases = targetEngine === 'wwebjs'
    ? [wwebjsBase, mainBase, isLocalHost ? window.location.origin : '']
    : [mainBase, isLocalHost ? window.location.origin : ''];

  for (const b of rawBases) {
    const cleanB = String(b || '').trim().replace(/\/+$/, '');
    if (cleanB && !candidateBases.includes(cleanB)) {
      candidateBases.push(cleanB);
    }
  }
  if (candidateBases.length === 0) {
    candidateBases.push(window.location.origin);
  }

  let lastResponse = null;
  let lastError = null;
  for (let i = 0; i < candidateBases.length; i++) {
    try {
      const res = await window.fetch(`${candidateBases[i]}${finalEndpoint}`, {
        ...options,
        headers
      });
      lastResponse = res;
      if (res.ok || i === candidateBases.length - 1) {
        return res;
      }
    } catch (err) {
      lastError = err;
      if (i === candidateBases.length - 1) throw err;
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError || new Error('Gagal terhubung ke server WhatsApp.');
}
// ============================================================================
// TAB 1: RIWAYAT CHAT (WHATSAPP STYLE DESKTOP & MOBILE), ANTREAN, & TRANSFER
// ============================================================================

function injectTabChatStyles() {
  if (document.getElementById('tabChatEnhancedStyles')) return;
  const style = document.createElement('style');
  style.id = 'tabChatEnhancedStyles';
  style.textContent = `
    /* Bilah pintas cepat di atas tab-chat (sangat membantu di mode Basic & HP) */
    .basic-chat-subnav {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      padding: 6px 8px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
    }
    .basic-subnav-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #334155;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .basic-subnav-btn:hover {
      background: #f1f5f9;
    }
    .basic-subnav-btn.active {
      background: #008069;
      border-color: #008069;
      color: #ffffff;
    }
    .basic-subnav-btn.active .sync-pill {
      background: rgba(255, 255, 255, 0.22);
      color: #ffffff;
      border-color: transparent;
    }

    /* Sembunyikan filter grid lama karena sudah menyatu di sidebar WhatsApp */
    #chatHistoryCard > .form-grid {
      display: none !important;
    }
    #chatHistoryCard {
      padding: 12px !important;
    }

    /* Kerangka Utama WhatsApp Split-Pane (Tinggi Dinamis Viewport) */
    .wa-shell {
      display: flex;
      width: 100%;
      height: var(--wa-shell-height, calc(100dvh - 185px));
      max-height: var(--wa-shell-height, calc(100dvh - 185px));
      min-height: 360px;
      border: 1px solid #d1d7db;
      border-radius: 12px;
      overflow: hidden;
      background: #ffffff;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
    }

    /* Panel Kiri: Daftar Percakapan WhatsApp */
    .wa-sidebar {
      width: 345px;
      min-width: 290px;
      max-width: 380px;
      height: 100%;
      min-height: 0;
      display: flex;
      flex-direction: column;
      border-right: 1px solid #e9edef;
      background: #ffffff;
      flex-shrink: 0;
      overflow: hidden;
    }
    .wa-sidebar-top {
      padding: 10px 12px;
      background: #f0f2f5;
      border-bottom: 1px solid #e9edef;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .wa-search-box {
      position: relative;
      display: flex;
      align-items: center;
      background: #ffffff;
      border: 1px solid #dfe5e7;
      border-radius: 8px;
      padding: 0 10px;
      height: 36px;
    }
    .wa-search-box:focus-within {
      border-color: #00a884;
    }
    .wa-search-box input {
      border: none !important;
      outline: none !important;
      background: transparent !important;
      box-shadow: none !important;
      width: 100%;
      font-size: 0.84rem !important;
      padding: 4px 6px !important;
      color: #111b21;
    }
    .wa-filter-chips {
      display: flex;
      gap: 5px;
      overflow-x: auto;
      scrollbar-width: none;
      padding-bottom: 1px;
    }
    .wa-filter-chips::-webkit-scrollbar {
      display: none;
    }
    .wa-chip {
      flex: 0 0 auto;
      padding: 4px 10px;
      border-radius: 999px;
      border: none;
      background: #e9edef;
      color: #54656f;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .wa-chip:hover {
      background: #dfe5e7;
    }
    .wa-chip.active {
      background: #d9fdd3;
      color: #008069;
    }

    .wa-chat-list-items {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior-y: contain;
      -webkit-overflow-scrolling: touch;
      background: #ffffff;
    }
    .wa-chat-row {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 11px 14px;
      border-bottom: 1px solid #f0f2f5;
      cursor: pointer;
      transition: background 0.12s ease;
      user-select: none;
    }
    .wa-chat-row:hover {
      background: #f5f6f6;
    }
    .wa-chat-row.is-active {
      background: #f0f2f5;
    }
    .wa-avatar {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 0.92rem;
      color: #ffffff;
      flex-shrink: 0;
      letter-spacing: 0.3px;
    }
    .wa-avatar.sm {
      width: 38px;
      height: 38px;
      font-size: 0.84rem;
    }
    .wa-chat-row-body {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .wa-chat-row-top {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }
    .wa-chat-name {
      font-size: 0.92rem;
      font-weight: 600;
      color: #111b21;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wa-chat-time {
      font-size: 0.71rem;
      color: #667781;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .wa-chat-row.has-waiting .wa-chat-time {
      color: #00a884;
      font-weight: 600;
    }
    .wa-chat-row-bottom {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .wa-chat-preview {
      font-size: 0.8rem;
      color: #667781;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 1;
      min-width: 0;
    }
    .wa-badge-takeover {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 999px;
      background: #25d366;
      color: #ffffff;
      font-size: 0.67rem;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .wa-badge-count {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 999px;
      background: #e9edef;
      color: #54656f;
      font-size: 0.67rem;
      font-weight: 600;
      flex-shrink: 0;
    }

    /* Panel Kanan: Ruang Percakapan WhatsApp */
    .wa-main-pane {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      background: #efeae2;
      position: relative;
    }
    .wa-empty-state {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 28px;
      background: #f0f2f5;
      color: #54656f;
      border-bottom: 5px solid #00a884;
    }
    .wa-chat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: #f0f2f5;
      border-bottom: 1px solid #d1d7db;
      flex-shrink: 0;
      z-index: 2;
    }
    .wa-header-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }
    .wa-back-btn {
      display: none;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: #3b4a54;
      font-size: 1.15rem;
      font-weight: 700;
      cursor: pointer;
      flex-shrink: 0;
      padding: 0;
    }
    .wa-back-btn:hover {
      background: rgba(11, 20, 26, 0.08);
    }
    .wa-header-info {
      min-width: 0;
      flex: 1;
    }
    .wa-header-title {
      font-size: 0.95rem;
      font-weight: 700;
      color: #111b21;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wa-header-sub {
      font-size: 0.75rem;
      color: #667781;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wa-header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    /* Area Gelembung Pesan (Wallpaper Khas WhatsApp) */
    .wa-thread-container {
      position: relative;
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background-color: #efeae2;
      background-image: radial-gradient(rgba(11, 20, 26, 0.045) 1px, transparent 0);
      background-size: 18px 18px;
    }
    .chat-thread-scroll {
      flex: 1;
      display: flex !important;
      flex-direction: column !important;
      align-items: stretch !important;
      gap: 6px !important;
      overflow-y: auto;
      padding: 14px 18px;
      max-height: none !important;
      min-height: 0 !important;
      background: transparent !important;
    }
    .wa-date-divider {
      align-self: center;
      background: rgba(255, 255, 255, 0.92);
      color: #54656f;
      font-size: 0.72rem;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 8px;
      margin: 6px 0;
      box-shadow: 0 1px 1px rgba(11, 20, 26, 0.08);
      text-transform: capitalize;
    }
    .msg-bubble {
      display: flex !important;
      flex-direction: column !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      flex: 0 0 auto !important;
      width: fit-content;
      max-width: 74%;
      padding: 7px 11px 6px !important;
      border-radius: 9px;
      font-size: 0.87rem;
      line-height: 1.42;
      color: #111b21;
      word-break: break-word;
      white-space: pre-wrap;
      box-shadow: 0 1px 0.5px rgba(11, 20, 26, 0.13);
      position: relative;
    }
    .msg-bubble.in {
      align-self: flex-start !important;
      background: #ffffff !important;
      border: none !important;
      border-top-left-radius: 2px;
    }
    .msg-bubble.out {
      align-self: flex-end !important;
      background: #d9fdd3 !important;
      border: none !important;
      border-top-right-radius: 2px;
    }
    .msg-bubble.out.is-admin-note {
      background: #e0f2fe !important;
    }
    .msg-sender-tag {
      font-size: 0.71rem;
      font-weight: 700;
      color: #008069;
      margin-bottom: 2px;
    }
    .msg-bubble.out.is-admin-note .msg-sender-tag {
      color: #0369a1;
    }
    .msg-footer-meta {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 4px;
      font-size: 0.68rem;
      color: #667781;
      margin-top: 3px;
      line-height: 1;
    }
    .log-type-badge {
      display: inline-block;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(11, 20, 26, 0.06);
      color: #54656f;
      font-size: 0.64rem;
      font-weight: 600;
    }
    .msg-unanswered-tag {
      display: inline-block;
      margin-top: 4px;
      font-size: 0.7rem;
      color: #92400e;
      background: #fef3c7;
      padding: 2px 7px;
      border-radius: 6px;
      width: fit-content;
    }
    .chat-scroll-bottom-btn {
      position: absolute;
      right: 16px;
      bottom: 14px;
      z-index: 6;
      width: 38px;
      height: 38px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #54656f;
      font-size: 1rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 8px rgba(11, 20, 26, 0.18);
      cursor: pointer;
    }
    .chat-scroll-bottom-btn.hidden {
      display: none !important;
    }

    /* Bilah Ketik Pesan Bawah (WhatsApp Composer) */
    .wa-composer-bar {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      padding: 8px 12px;
      background: #f0f2f5;
      border-top: 1px solid #d1d7db;
      flex-shrink: 0;
    }
    .wa-composer-input-wrap {
      flex: 1;
      min-width: 0;
      background: #ffffff;
      border-radius: 20px;
      padding: 7px 14px;
      border: 1px solid #dfe5e7;
      display: flex;
      align-items: center;
    }
    .wa-composer-input-wrap:focus-within {
      border-color: #00a884;
    }
    .wa-composer-textarea {
      width: 100% !important;
      border: none !important;
      outline: none !important;
      background: transparent !important;
      box-shadow: none !important;
      resize: none !important;
      font-family: inherit !important;
      font-size: 0.9rem !important;
      line-height: 1.38 !important;
      max-height: 110px !important;
      min-height: 22px !important;
      padding: 0 !important;
      margin: 0 !important;
      color: #111b21 !important;
      overflow-y: auto;
    }
    .wa-send-btn {
      width: 42px;
      height: 42px;
      min-width: 42px;
      border-radius: 50% !important;
      border: none !important;
      background: #00a884 !important;
      color: #ffffff !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0 !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
      transition: background 0.15s ease, transform 0.1s ease;
    }
    .wa-send-btn:hover {
      background: #008f72 !important;
    }
    .wa-send-btn:active {
      transform: scale(0.95);
    }
    .wa-send-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    /* Mode Tampilan Layar Penuh Mobile (Persis Aplikasi WhatsApp di HP) */
    @media (max-width: 768px) {
      #chatHistoryCard {
        padding: 6px !important;
      }
      .wa-shell {
        height: var(--wa-shell-height, calc(100dvh - 145px));
        min-height: 300px;
        max-height: var(--wa-shell-height, calc(100dvh - 145px));
        border-radius: 10px;
      }
      .wa-sidebar {
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        border-right: none;
      }
      .wa-shell.has-open-chat .wa-sidebar {
        display: none !important;
      }
      .wa-shell:not(.has-open-chat) .wa-main-pane {
        display: none !important;
      }
      .wa-shell.has-open-chat .wa-main-pane {
        display: flex !important;
        width: 100% !important;
      }
      .wa-back-btn {
        display: inline-flex !important;
      }
      .chat-thread-scroll {
        padding: 10px 10px !important;
      }
      .msg-bubble {
        max-width: 86% !important;
        font-size: 0.88rem !important;
      }
      .wa-header-actions button {
        padding: 5px 8px !important;
        font-size: 0.74rem !important;
      }
    }

    /* Bukti Transfer Cards & Modal */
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

  if (!document.getElementById('tab-chat-media-preview-style')) {
    const mStyle = document.createElement('style');
    mStyle.id = 'tab-chat-media-preview-style';
    mStyle.textContent = `
      .msg-media-wrap {
        margin-top: 5px;
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-width: 100%;
      }
      .msg-media-img-box {
        position: relative;
        border-radius: 8px;
        overflow: hidden;
        border: 1px solid rgba(15, 23, 42, 0.12);
        background: #f8fafc;
        max-width: 265px;
      }
      .msg-media-img {
        display: block;
        width: 100%;
        max-width: 265px;
        max-height: 280px;
        object-fit: cover;
        cursor: zoom-in;
        margin: 0 !important;
        border: none !important;
        border-radius: 0 !important;
      }
      .msg-media-video-box {
        border-radius: 8px;
        overflow: hidden;
        background: #0f172a;
        border: 1px solid rgba(15, 23, 42, 0.16);
        max-width: 285px;
      }
      .msg-media-video {
        display: block;
        width: 100%;
        max-width: 285px;
        max-height: 260px;
        background: #000000;
        outline: none;
      }
      .msg-media-audio {
        width: 245px;
        max-width: 100%;
        height: 36px;
        border-radius: 8px;
      }
      .msg-media-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 4px 7px;
        border-radius: 6px;
        background: rgba(15, 23, 42, 0.055);
        font-size: 0.73rem;
        color: #334155;
        max-width: 285px;
      }
      .msg-bubble.out .msg-media-actions {
        background: rgba(0, 128, 105, 0.09);
      }
      .msg-media-filename {
        flex: 1;
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-weight: 500;
      }
      .msg-media-dl-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        min-height: 24px;
        border-radius: 6px;
        border: 1px solid rgba(2, 132, 199, 0.28);
        background: #ffffff;
        color: #0284c7;
        font-size: 0.71rem;
        font-weight: 700;
        text-decoration: none;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.14s ease, color 0.14s ease;
      }
      .msg-media-dl-btn:hover {
        background: #e0f2fe;
        color: #0369a1;
      }
      .msg-doc-card {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px 10px;
        border-radius: 9px;
        background: rgba(15, 23, 42, 0.055);
        border: 1px solid rgba(15, 23, 42, 0.11);
        min-width: 215px;
        max-width: 295px;
        cursor: pointer;
        transition: background 0.15s ease;
      }
      .msg-bubble.out .msg-doc-card {
        background: rgba(0, 128, 105, 0.09);
        border-color: rgba(0, 128, 105, 0.2);
      }
      .msg-doc-card:hover {
        background: rgba(15, 23, 42, 0.09);
      }
      .msg-doc-icon {
        width: 38px;
        height: 42px;
        border-radius: 7px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        font-size: 0.63rem;
        font-weight: 800;
        letter-spacing: 0.03em;
        flex-shrink: 0;
        background: #e2e8f0;
        color: #334155;
        border: 1px solid rgba(15, 23, 42, 0.08);
      }
      .msg-doc-icon.is-pdf { background: #fee2e2; color: #dc2626; border-color: #fecaca; }
      .msg-doc-icon.is-doc { background: #dbeafe; color: #1d4ed8; border-color: #bfdbfe; }
      .msg-doc-icon.is-xls { background: #dcfce7; color: #15803d; border-color: #bbf7d0; }
      .msg-doc-icon.is-design { background: #f3e8ff; color: #7e22ce; border-color: #e9d5ff; }
      .msg-doc-icon.is-zip { background: #fef3c7; color: #b45309; border-color: #fde68a; }
      .msg-doc-info {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .msg-doc-name {
        font-size: 0.8rem;
        font-weight: 700;
        color: #0f172a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .msg-doc-meta {
        font-size: 0.69rem;
        color: #64748b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .msg-doc-dl-btn {
        width: 34px;
        height: 34px;
        min-height: 34px;
        padding: 0;
        border-radius: 50%;
        border: 1px solid rgba(15, 23, 42, 0.15);
        background: #ffffff;
        color: #008069;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        text-decoration: none;
        cursor: pointer;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
        transition: transform 0.12s ease, background 0.14s ease;
      }
      .msg-doc-dl-btn:hover {
        background: #d9fdd3;
        transform: scale(1.05);
      }
      @media (max-width: 768px) {
        .msg-media-img-box,
        .msg-media-img,
        .msg-media-video-box,
        .msg-media-video,
        .msg-media-actions,
        .msg-doc-card {
          max-width: 100% !important;
        }
      }
    `;
    document.head.appendChild(mStyle);
  }
}

function renderDeliveryCheckIcon(rawStatus) {
  const st = String(rawStatus || 'sent').trim().toLowerCase();
  if (st === 'read' || st === 'played' || st === '4' || st === '5') {
    return `<span title="Sudah dibaca" style="display:inline-flex;align-items:center;color:#53bdeb;margin-left:2px;"><svg width="15" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.8 2"/><path d="M6.2 6.2L8.8 9L14.8 2"/></svg></span>`;
  }
  if (st === 'delivered' || st === '3') {
    return `<span title="Terkirim ke perangkat penerima" style="display:inline-flex;align-items:center;color:#667781;margin-left:2px;"><svg width="15" height="11" viewBox="0 0 16 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.8 2"/><path d="M6.2 6.2L8.8 9L14.8 2"/></svg></span>`;
  }
  return `<span title="Terkirim" style="display:inline-flex;align-items:center;color:#667781;margin-left:2px;"><svg width="12" height="11" viewBox="0 0 12 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5.8L4.6 9L10.5 2"/></svg></span>`;
}

const __FMT_WITA_FULL = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit'
});
const __FMT_WITA_TIME = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar',
  hour: '2-digit',
  minute: '2-digit'
});
const __FMT_WITA_DAY_KEY = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});
const __FMT_WITA_SHORT_DATE = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar',
  day: '2-digit',
  month: '2-digit',
  year: '2-digit'
});
const __FMT_WITA_DIVIDER = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar',
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

function formatChatTime(rawTs) {
  if (!rawTs) return '';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return String(rawTs);
  return __FMT_WITA_FULL.format(d) + ' WITA';
}

function formatWaBubbleClock(rawTs) {
  if (!rawTs) return '';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return '';
  return __FMT_WITA_TIME.format(d);
}

function formatWaListTimestamp(rawTs) {
  if (!rawTs) return '';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const dKey = __FMT_WITA_DAY_KEY.format(d);
  if (dKey === __FMT_WITA_DAY_KEY.format(now)) {
    return __FMT_WITA_TIME.format(d);
  }
  const yesterday = new Date(now.getTime() - 86400000);
  if (dKey === __FMT_WITA_DAY_KEY.format(yesterday)) {
    return 'Kemarin';
  }
  return __FMT_WITA_SHORT_DATE.format(d);
}

function formatWaDateDivider(rawTs) {
  if (!rawTs) return '';
  const d = new Date(rawTs);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const dKey = __FMT_WITA_DAY_KEY.format(d);
  if (dKey === __FMT_WITA_DAY_KEY.format(now)) return 'Hari Ini';
  const yesterday = new Date(now.getTime() - 86400000);
  if (dKey === __FMT_WITA_DAY_KEY.format(yesterday)) return 'Kemarin';
  return __FMT_WITA_DIVIDER.format(d);
}

function getWaAvatarColor(seedStr) {
  const palette = ['#00a884', '#0284c7', '#7c3aed', '#d97706', '#059669', '#db2777', '#2563eb', '#0d9488'];
  const s = String(seedStr || 'wa');
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return palette[h % palette.length];
}

function getWaInitials(name, fallbackNum) {
  const clean = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (clean && !/^\d+$/.test(clean)) {
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }
  const digits = String(fallbackNum || clean || '').replace(/\D/g, '');
  return digits ? digits.slice(-2) : 'WA';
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
  let d = normalizePhoneLabel((row && row.sender_number) || '').replace(/\D/g, '');
  if (d.startsWith('0') && d.length >= 9 && d.length <= 15) {
    d = `62${d.slice(1)}`;
  }
  if (d.startsWith('62') && d.length >= 10 && d.length <= 15) return d;
  if (!j.endsWith('@lid') && d.length >= 8 && d.length <= 15) return d;
  return j || d || 'unknown';
}

function getActiveChatTunnelBaseUrl() {
  const state = window.AppState || {};
  const botId = String(state.ACTIVE_BOT_ID || 'bot_utama').trim();
  const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  const candidates = [
    typeof window.getAccountServerUrl === 'function' ? window.getAccountServerUrl(botId) : '',
    typeof window.getWwebjsServerUrl === 'function' ? window.getWwebjsServerUrl() : '',
    state.SERVER_URL || '',
    isLocalHost ? window.location.origin : ''
  ];

  for (const raw of candidates) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(clean)) {
      return clean;
    }
  }
  return '';
}

function getChatMediaCandidates(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return [];
  if (/^(data:|blob:)/i.test(raw)) return [raw];

  const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const activeTunnel = getActiveChatTunnelBaseUrl();
  const list = [];
  const pushUnique = (u) => {
    const clean = String(u || '').trim();
    if (clean && !list.includes(clean)) list.push(clean);
  };

  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const isUploadPath = /^\/uploads\//i.test(parsed.pathname);
      const isTunnelOrLocal =
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        /\.trycloudflare\.com$/i.test(parsed.hostname);

      if (activeTunnel && isUploadPath && (isTunnelOrLocal || !isLocalHost)) {
        pushUnique(`${activeTunnel}${parsed.pathname}${parsed.search}`);
      }
      pushUnique(raw);
    } catch (_) {
      pushUnique(raw);
    }
  } else {
    const relPath = raw.startsWith('/') ? raw : `/${raw}`;
    if (activeTunnel) {
      pushUnique(`${activeTunnel}${relPath}`);
    }
    if (typeof window.resolveMediaFullUrl === 'function') {
      pushUnique(window.resolveMediaFullUrl(raw));
    }
    pushUnique(`${window.location.origin}${relPath}`);
  }

  if (typeof window.getMediaCandidateUrls === 'function') {
    for (const u of window.getMediaCandidateUrls(raw)) {
      pushUnique(u);
    }
  }

  return list;
}

function resolveChatMediaUrl(rawUrl) {
  const candidates = getChatMediaCandidates(rawUrl);
  return candidates[0] || String(rawUrl || '').trim();
}

function inferChatMediaFilename(rawUrl, explicitName, fallbackKind = 'file') {
  const cleanExplicit = String(explicitName || '').trim();
  if (cleanExplicit) return cleanExplicit;
  const raw = String(rawUrl || '').trim().split('?')[0].split('#')[0];
  const base = raw.split('/').pop() || '';
  if (base && base.includes('.')) {
    try {
      return decodeURIComponent(base);
    } catch (_) {
      return base;
    }
  }
  const extMap = { image: 'jpg', video: 'mp4', audio: 'ogg', document: 'pdf' };
  return `lampiran-${fallbackKind}.${extMap[fallbackKind] || 'bin'}`;
}

async function downloadChatMediaFile(event, url, filename, btnEl) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  const targetUrl = resolveChatMediaUrl(url);
  if (!targetUrl) return false;

  const cleanName = inferChatMediaFilename(targetUrl, filename, 'file');
  const origHtml = btnEl ? btnEl.innerHTML : '';
  if (btnEl) {
    btnEl.style.pointerEvents = 'none';
    btnEl.innerHTML = '⏳';
  }

  try {
    const res = await window.fetch(targetUrl, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = cleanName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    if (btnEl) btnEl.innerHTML = '✅';
  } catch (_) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    const dlUrl = /^https?:\/\//i.test(targetUrl) ? `${targetUrl}${sep}download=1` : targetUrl;
    window.open(dlUrl, '_blank', 'noopener,noreferrer');
    if (btnEl) btnEl.innerHTML = '↗️';
  } finally {
    if (btnEl) {
      setTimeout(() => {
        btnEl.innerHTML = origHtml;
        btnEl.style.pointerEvents = '';
      }, 1200);
    }
  }
  return false;
}

function handleChatMediaImgError(imgEl) {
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
    return;
  }

  const box = imgEl.closest('.msg-media-img-box');
  if (box) {
    const directUrl = imgEl.src || '';
    box.innerHTML = `
      <div style="padding:12px;text-align:center;font-size:0.76rem;color:#475569;">
        <div style="font-size:1.3rem;margin-bottom:4px;">🖼️</div>
        <div>Pratinjau gambar tidak dapat dimuat</div>
        ${directUrl ? `<a href="${escapeHtml(directUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;font-weight:600;">Buka Tautan Asli</a>` : ''}
      </div>
    `;
  }
}

function classifyChatMediaKind(row) {
  const rawUrl = String(row?.media_url || '').trim().split('?')[0].toLowerCase();
  const rawType = String(row?.media_type || '').trim().toLowerCase();
  const rawMime = String(row?.media_mimetype || '').trim().toLowerCase();
  const rawName = String(row?.media_filename || '').trim().toLowerCase();
  const target = `${rawName} ${rawUrl}`;

  if (
    rawType === 'image' ||
    rawType === 'sticker' ||
    rawType.startsWith('image') ||
    rawMime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|bmp|svg)$/.test(target)
  ) {
    return 'image';
  }
  if (
    rawType === 'video' ||
    rawType.startsWith('video') ||
    rawMime.startsWith('video/') ||
    /\.(mp4|webm|mov|mkv|avi|3gp)$/.test(target)
  ) {
    return 'video';
  }
  if (
    rawType === 'audio' ||
    rawType === 'ptt' ||
    rawType.startsWith('audio') ||
    rawMime.startsWith('audio/') ||
    /\.(mp3|ogg|opus|wav|m4a|aac)$/.test(target)
  ) {
    return 'audio';
  }
  return 'document';
}

function isRawMediaPlaceholderLine(line) {
  return /^\s*\[(?:media(?:\s*:[^\]]*)?|gambar|foto|image|video|dokumen(?:\s*:[^\]]*)?|audio|pesan\s*suara|sticker)\]\s*$/i.test(String(line || '').trim());
}

function stripRedundantMediaPlaceholder(rawText, hasMediaRendered) {
  const src = String(rawText || '').trim();
  if (!src) return '';
  if (!hasMediaRendered) return src;
  const cleanedLines = src
    .split(/\r?\n/)
    .filter((line) => !isRawMediaPlaceholderLine(line));
  return cleanedLines.join('\n').trim();
}

function formatChatMediaPreviewLabel(row) {
  const txt = stripMediaTags(row?.reply || row?.incoming || '');
  const isGenericPlaceholder = isRawMediaPlaceholderLine(txt);
  const rawUrl = String(row?.media_url || '').trim();
  if (!rawUrl) return isGenericPlaceholder ? '📎 Lampiran media' : txt;

  const kind = classifyChatMediaKind(row);
  const fname = String(row?.media_filename || '').trim();
  const cleanCaption = isGenericPlaceholder ? '' : txt;
  if (kind === 'image') return cleanCaption ? `📷 ${cleanCaption}` : `📷 Foto${fname ? ` (${fname})` : ''}`;
  if (kind === 'video') return cleanCaption ? `🎥 ${cleanCaption}` : `🎥 Video${fname ? ` (${fname})` : ''}`;
  if (kind === 'audio') return cleanCaption ? `🎵 ${cleanCaption}` : '🎵 Pesan Suara / Audio';
  return cleanCaption ? `📄 ${fname || 'Dokumen'} — ${cleanCaption}` : `📄 ${fname || 'Dokumen'}`;
}

function stripMediaTags(t) {
  return String(t || '')
    .replace(/\[IMG:[^\]]+\]/g, '📷 Gambar ')
    .replace(/\[MEDIA:[^\]|]+(?:\|([^\]]+))?\]/g, (_, n) => `📎 ${n || 'Media'} `)
    .replace(/\[VIDEO:[^\]|]+(?:\|([^\]]+))?\]/g, (_, n) => `🎥 ${n || 'Video'} `)
    .replace(/\[AUDIO:[^\]|]+(?:\|([^\]]+))?\]/g, (_, n) => `🎵 ${n || 'Audio'} `)
    .replace(/\[(?:FILE|DOC):[^\]|]+(?:\|([^\]]+))?\]/g, (_, n) => `📄 ${n || 'Dokumen'} `)
    .replace(/\s+/g, ' ')
    .trim();
}

function renderTextWithMediaTags(t) {
  const s = String(t || '');
  const rx = /\[(IMG|MEDIA|VIDEO|AUDIO|FILE|DOC):([^\]|<>\s]+)(?:\|([^\]]+))?\]/g;
  let out = '';
  let last = 0;
  let m;

  while ((m = rx.exec(s)) !== null) {
    const pre = s.slice(last, m.index).trim();
    if (pre) out += `<div>${escapeHtml(pre)}</div>`;
    const tagType = m[1];
    const tagUrl = m[2];
    const tagName = m[3] || '';
    const kindMap = { IMG: 'image', MEDIA: 'document', VIDEO: 'video', AUDIO: 'audio', FILE: 'document', DOC: 'document' };
    out += buildMediaAttachmentHtml({
      media_url: tagUrl,
      media_type: kindMap[tagType] || 'document',
      media_filename: tagName
    });
    last = m.index + m[0].length;
  }

  const tail = s.slice(last).trim();
  if (tail) out += `<div>${escapeHtml(tail)}</div>`;
  return out;
}

function ensureBasicChatSubnavBar(chatCount, queueCount, transferCount) {
  const tabChat = document.getElementById('tab-chat');
  if (!tabChat) return;
  let bar = document.getElementById('basicChatSubnavBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'basicChatSubnavBar';
    bar.className = 'basic-chat-subnav';
    tabChat.prepend(bar);
  }
  const state = window.AppState || {};
  const cCount = typeof chatCount === 'number' ? chatCount : Number(state._lastChatCountBadge || 0);
  const qCount = typeof queueCount === 'number' ? queueCount : Number(state._lastQueueCountBadge || 0);
  const tCount = typeof transferCount === 'number' ? transferCount : Number(state._lastTransferCountBadge || 0);
  const activeCard = state.activeFeatureByTab?.['tab-chat'] || 'chatHistoryCard';

  const iconChat = `<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-3 11H7v-2h10v2zm0-3H7V8h10v2z"/></svg>`;
  const iconQueue = `<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;
  const iconTransfer = `<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M19.5 3.5L18 2l-1.5 1.5L15 2l-1.5 1.5L12 2l-1.5 1.5L9 2 7.5 3.5 6 2v14H3v3c0 1.66 1.34 3 3 3h12c1.66 0 3-1.34 3-3V2l-1.5 1.5zM15 13H9v-2h6v2zm0-4H9V7h6v2z"/></svg>`;
  const iconSetting = `<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>`;

  bar.innerHTML = `
    <button type="button" class="basic-subnav-btn ${activeCard === 'chatHistoryCard' ? 'active' : ''}" onclick="focusFeatureCard('chatHistoryCard', 'tab-chat')">
      <span class="wa-nav-icon-wrap">
        ${iconChat}
        <span class="wa-nav-badge ${cCount <= 0 ? 'is-empty' : ''}">${cCount}</span>
      </span>
      <span class="wa-nav-label">Chat</span>
    </button>
    <button type="button" class="basic-subnav-btn ${activeCard === 'adminQueueCard' ? 'active' : ''}" onclick="focusFeatureCard('adminQueueCard', 'tab-chat')">
      <span class="wa-nav-icon-wrap">
        ${iconQueue}
        <span class="wa-nav-badge is-warn ${qCount <= 0 ? 'is-empty' : ''}">${qCount}</span>
      </span>
      <span class="wa-nav-label">Antrean</span>
    </button>
    <button type="button" class="basic-subnav-btn ${activeCard === 'heldTransfersCard' ? 'active' : ''}" onclick="focusFeatureCard('heldTransfersCard', 'tab-chat')">
      <span class="wa-nav-icon-wrap">
        ${iconTransfer}
        <span class="wa-nav-badge is-warn ${tCount <= 0 ? 'is-empty' : ''}">${tCount}</span>
      </span>
      <span class="wa-nav-label">Transfer</span>
    </button>
    <button type="button" class="basic-subnav-btn basic-only-subnav ${activeCard === 'basicSettingsCard' ? 'active' : ''}" onclick="focusFeatureCard('basicSettingsCard', 'tab-chat')">
      <span class="wa-nav-icon-wrap">
        ${iconSetting}
      </span>
      <span class="wa-nav-label">Setting</span>
    </button>
  `;
}

function refreshBasicChatSubnavBar() {
  ensureBasicChatSubnavBar();
}
window.refreshBasicChatSubnavBar = refreshBasicChatSubnavBar;

function syncTabChatSidebarBadges({ chatCount, queueCount, transferCount } = {}) {
  const state = window.AppState || {};
  if (typeof chatCount === 'number') state._lastChatCountBadge = chatCount;
  if (typeof queueCount === 'number') state._lastQueueCountBadge = queueCount;
  if (typeof transferCount === 'number') state._lastTransferCountBadge = transferCount;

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

  ensureBasicChatSubnavBar(
    Number(state._lastChatCountBadge || 0),
    Number(state._lastQueueCountBadge || 0),
    Number(state._lastTransferCountBadge || 0)
  );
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
  }
  window.AppState.chatFilterStatus = 'all';
  const searchInput = document.getElementById('chatSearchInput');
  if (searchInput) searchInput.value = '';

  const groupKey = getContactGroupKey({ sender_jid: jid, sender_number: phone });
  await selectWhatsAppChat(groupKey, true);

  requestAnimationFrame(() => {
    const inputEl = document.getElementById('waManualReplyComposer');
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
          <a href="${escapeHtml(imageUrl)}" download class="secondary sm" style="text-decoration: none; padding: 5px 10px; border-radius: 6px; border: 1px solid #cbd5e1; font-size: 0.78rem; color: #0284c7; background: #ffffff; font-weight: 700;" onclick="return downloadChatMediaFile(event, this.href, '', this)">
            ⬇️ Unduh
          </a>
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
// RIWAYAT CHAT WHATSAPP (SPLIT-PANE DESKTOP & FULLSCREEN MOBILE APP)
// ============================================================================
function updateScrollBottomButtonVisibility(threadEl) {
  if (!threadEl) return;
  const distFromBottom = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight;
  const isScrolledUp = distFromBottom > 60;
  window.AppState.chatUserScrolledUp = isScrolledUp;

  const container = threadEl.closest('.wa-thread-container');
  const btn = container ? container.querySelector('.chat-scroll-bottom-btn') : null;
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

    const container = threadEl.closest('.wa-thread-container');
    const btn = container ? container.querySelector('.chat-scroll-bottom-btn') : null;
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

function computeConversationSignature(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) return '0';
  const first = list[0] || {};
  const last = list[list.length - 1] || {};
  let revokedCount = 0;
  let quotedCount = 0;
  let mediaCount = 0;
  for (let i = 0; i < list.length; i++) {
    if (Number(list[i]?.is_revoked || 0) === 1) revokedCount++;
    if (list[i]?.quoted_text || list[i]?.quoted_message_id) quotedCount++;
    if (list[i]?.media_url) mediaCount++;
  }
  return [
    list.length,
    first.id || first.message_id || '',
    last.id || last.message_id || '',
    last.delivery_status || '',
    revokedCount,
    quotedCount,
    mediaCount,
    String(last.reply || '').length,
    String(last.incoming || '').length
  ].join('|');
}

function setThreadLoadingBannerVisible(chatKey, visible) {
  if (!chatKey) return;
  const threadEl = document.querySelector(`[data-chat-thread="${CSS.escape(chatKey)}"]`);
  const wrap = threadEl ? threadEl.closest('.wa-thread-container') : null;
  if (!wrap) return;
  let banner = wrap.querySelector('.wa-thread-loading-banner');
  if (visible) {
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'wa-thread-loading-banner';
      banner.style.cssText = 'background:#e0f2fe;color:#0369a1;font-size:0.75rem;padding:4px 12px;text-align:center;flex-shrink:0;';
      banner.textContent = '⏳ Memuat riwayat lengkap...';
      wrap.prepend(banner);
    }
  } else if (banner) {
    banner.remove();
  }
}

async function fetchConversationMessagesFromApi(groupKeyOrJid, forceRefresh = false) {
  const state = window.AppState;
  const cleanKey = String(groupKeyOrJid || '').trim();
  if (!cleanKey) return;

  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const cacheKey = `${botId}::${cleanKey}`;
  const prevRows = Array.isArray(state.conversationCache[cacheKey]) ? state.conversationCache[cacheKey] : null;
  if (!forceRefresh && prevRows) {
    return;
  }

  if (state._convFetchAbort && state._convFetchKey && state._convFetchKey !== cleanKey) {
    try { state._convFetchAbort.abort(); } catch (_) {}
  }
  const abortCtrl = new AbortController();
  state._convFetchAbort = abortCtrl;
  state._convFetchKey = cleanKey;

  const apiJid = cleanKey.includes('@') ? cleanKey : `${cleanKey}@s.whatsapp.net`;
  const hasCachedMsgs = Boolean(prevRows && prevRows.length > 0);
  state.loadingChatJid = hasCachedMsgs ? '' : cleanKey;
  if (!hasCachedMsgs && state.openChatJid === cleanKey) {
    setThreadLoadingBannerVisible(cleanKey, true);
  }

  try {
    const res = await apiFetch(
      `/api/conversations/${encodeURIComponent(apiJid)}?bot_id=${encodeURIComponent(botId)}&limit=120`,
      { signal: abortCtrl.signal, timeoutMs: 12000 }
    );
    const messages = Array.isArray(res?.messages) ? res.messages : [];
    const prevSig = computeConversationSignature(prevRows);
    const nextSig = computeConversationSignature(messages);
    state.conversationCache[cacheKey] = messages;

    if (state.openChatJid === cleanKey && prevSig !== nextSig) {
      const shouldStickBottom = !state.chatUserScrolledUp;
      renderGroupedWhatsAppView({ forceScrollBottom: shouldStickBottom });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  } finally {
    if (state._convFetchAbort === abortCtrl) {
      state._convFetchAbort = null;
      state._convFetchKey = '';
    }
    if (state.loadingChatJid === cleanKey) {
      state.loadingChatJid = '';
    }
    if (state.openChatJid === cleanKey) {
      setThreadLoadingBannerVisible(cleanKey, false);
    }
  }
}

async function selectWhatsAppChat(groupKeyOrJid, forceScroll = true) {
  const state = window.AppState;
  const targetKey = String(groupKeyOrJid || '').trim();
  if (!targetKey) return;

  if (state.openChatJid && state.openChatJid !== targetKey) { state.replyingToMessage = null; }
  if (typeof closeWaMessageContextMenu === 'function') closeWaMessageContextMenu();
  state.openChatJid = targetKey;
  state.openChatBotId = state.ACTIVE_BOT_ID || 'bot_utama';
  state.chatUserScrolledUp = false;

  renderGroupedWhatsAppView({ forceScrollBottom: forceScroll });
  await fetchConversationMessagesFromApi(targetKey, true);
}

function closeActiveWhatsAppChat() {
  const state = window.AppState;
  state.openChatJid = '';
  state.loadingChatJid = '';
  state.chatUserScrolledUp = false;
  state.replyingToMessage = null;
  if (typeof closeWaMessageContextMenu === 'function') closeWaMessageContextMenu();
  renderGroupedWhatsAppView();
}

async function toggleContactChat(groupKeyOrJid) {
  const state = window.AppState;
  const targetKey = String(groupKeyOrJid || '').trim();
  if (!targetKey || state.openChatJid === targetKey) {
    closeActiveWhatsAppChat();
    return;
  }
  await selectWhatsAppChat(targetKey, true);
}

function setWaChatFilter(nextFilter) {
  window.AppState.chatFilterStatus = String(nextFilter || 'all');
  const sel = document.getElementById('chatFilterSelect');
  if (sel) sel.value = window.AppState.chatFilterStatus;
  renderGroupedWhatsAppView();
}

function buildMediaAttachmentHtml(row, embeddedText = '') {
  const rawUrl = String(row?.media_url || '').trim();
  if (!rawUrl) return '';
  if (embeddedText && embeddedText.includes(rawUrl)) return '';

  const candidates = getChatMediaCandidates(rawUrl);
  const fullUrl = candidates[0] || resolveChatMediaUrl(rawUrl);
  const fallbacksAttr = escapeHtml(JSON.stringify(candidates.slice(1)));
  const kind = classifyChatMediaKind(row);
  const filename = inferChatMediaFilename(rawUrl, row?.media_filename, kind);
  const mimetype = String(row?.media_mimetype || '').trim();
  const safeFilenameAttr = escapeHtml(filename).replace(/'/g, '&#39;');
  const safeFullUrlAttr = escapeHtml(fullUrl);
  const dlIconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;

  if (kind === 'image') {
    return `
      <div class="msg-media-wrap is-image">
        <div class="msg-media-img-box">
          <img
            src="${safeFullUrlAttr}"
            alt="${escapeHtml(filename)}"
            class="msg-media-img"
            loading="lazy"
            data-fallbacks="${fallbacksAttr}"
            data-fallback-idx="0"
            onerror="handleChatMediaImgError(this)"
            onclick="event.stopPropagation(); openTransferProofModal(this.src, '${safeFilenameAttr}')"
          />
        </div>
        <div class="msg-media-actions">
          <span class="msg-media-filename" title="${escapeHtml(filename)}">🖼️ ${escapeHtml(filename)}</span>
          <a
            href="${safeFullUrlAttr}"
            download="${escapeHtml(filename)}"
            class="msg-media-dl-btn"
            title="Unduh gambar"
            onclick="return downloadChatMediaFile(event, this.href, '${safeFilenameAttr}', this)"
          >
            ${dlIconSvg}<span>Unduh</span>
          </a>
        </div>
      </div>
    `;
  }

  if (kind === 'video') {
    const videoType = mimetype && mimetype.startsWith('video/') ? mimetype : 'video/mp4';
    return `
      <div class="msg-media-wrap is-video">
        <div class="msg-media-video-box">
          <video class="msg-media-video" controls preload="metadata" playsinline onclick="event.stopPropagation()">
            <source src="${safeFullUrlAttr}" type="${escapeHtml(videoType)}" />
            Browser Anda tidak mendukung pemutar video HTML5.
          </video>
        </div>
        <div class="msg-media-actions">
          <span class="msg-media-filename" title="${escapeHtml(filename)}">🎥 ${escapeHtml(filename)}</span>
          <a
            href="${safeFullUrlAttr}"
            download="${escapeHtml(filename)}"
            class="msg-media-dl-btn"
            title="Unduh video"
            onclick="return downloadChatMediaFile(event, this.href, '${safeFilenameAttr}', this)"
          >
            ${dlIconSvg}<span>Unduh</span>
          </a>
        </div>
      </div>
    `;
  }

  if (kind === 'audio') {
    return `
      <div class="msg-media-wrap is-audio">
        <audio class="msg-media-audio" controls preload="metadata" src="${safeFullUrlAttr}" onclick="event.stopPropagation()"></audio>
        <div class="msg-media-actions">
          <span class="msg-media-filename" title="${escapeHtml(filename)}">🎵 ${escapeHtml(filename)}</span>
          <a
            href="${safeFullUrlAttr}"
            download="${escapeHtml(filename)}"
            class="msg-media-dl-btn"
            title="Unduh audio"
            onclick="return downloadChatMediaFile(event, this.href, '${safeFilenameAttr}', this)"
          >
            ${dlIconSvg}<span>Unduh</span>
          </a>
        </div>
      </div>
    `;
  }

  const extMatch = filename.match(/\.([a-z0-9]{1,6})$/i);
  const ext = extMatch ? extMatch[1].toUpperCase() : 'FILE';
  let badgeClass = '';
  if (ext === 'PDF') badgeClass = 'is-pdf';
  else if (['DOC', 'DOCX', 'RTF', 'TXT'].includes(ext)) badgeClass = 'is-doc';
  else if (['XLS', 'XLSX', 'CSV'].includes(ext)) badgeClass = 'is-xls';
  else if (['CDR', 'AI', 'EPS', 'PSD', 'SVG'].includes(ext)) badgeClass = 'is-design';
  else if (['ZIP', 'RAR', '7Z'].includes(ext)) badgeClass = 'is-zip';

  const metaSub = mimetype ? `${ext} • ${mimetype}` : `Dokumen ${ext}`;

  return `
    <div class="msg-media-wrap is-document">
      <div class="msg-doc-card" onclick="event.stopPropagation(); window.open('${safeFullUrlAttr.replace(/'/g, '&#39;')}', '_blank', 'noopener,noreferrer')" title="Klik untuk membuka pratinjau dokumen">
        <div class="msg-doc-icon ${badgeClass}">${escapeHtml(ext)}</div>
        <div class="msg-doc-info">
          <div class="msg-doc-name" title="${escapeHtml(filename)}">${escapeHtml(filename)}</div>
          <div class="msg-doc-meta">${escapeHtml(metaSub)}</div>
        </div>
        <a
          href="${safeFullUrlAttr}"
          download="${escapeHtml(filename)}"
          class="msg-doc-dl-btn"
          title="Unduh ${escapeHtml(filename)}"
          onclick="return downloadChatMediaFile(event, this.href, '${safeFilenameAttr}', this)"
        >
          ${dlIconSvg}
        </a>
      </div>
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
  const seenIncomingMediaIds = new Set();
  const seenIncomingMediaFingerprints = [];
  let lastDateLabel = '';

  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i];
    const logId = Number(m.id || 0);
    const rawInText = String(m.incoming || '').trim();
    const rawOutText = String(m.reply || '')
      .replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '')
      .trim();
    const rawInTs = m.incoming_at || m.created_at;
    const rawOutTs = m.created_at || m.incoming_at;
    const inClock = formatWaBubbleClock(rawInTs);
    const outClock = formatWaBubbleClock(rawOutTs);
    const dateLabel = formatWaDateDivider(rawInTs || rawOutTs);

    if (dateLabel && dateLabel !== lastDateLabel) {
      lastDateLabel = dateLabel;
      parts.push(`<div class="wa-date-divider">${escapeHtml(dateLabel)}</div>`);
    }

    const logType = String(m.log_type || 'bot_reply').trim();
    const providerLow = String(m.provider || '').trim().toLowerCase();
    const isAdminReplyBubble =
      logType === 'admin_reply' ||
      logType === 'admin_history' ||
      providerLow === 'admin' ||
      providerLow === 'wwebjs_admin' ||
      String(m.model || '').trim().toLowerCase() === 'dashboard' ||
      Boolean(m.is_admin);
    const isRevoked = Number(m.is_revoked || 0) === 1;
    const isForwarded = Number(m.is_forwarded || 0) === 1 || logType === 'forwarded_msg';
    const quotedMsgId = String(m.quoted_message_id || '').trim();
    const quotedSender = String(m.quoted_sender || '').trim();
    const quotedText = String(m.quoted_text || '').trim();

    const buildQuotedBoxHtml = () => {
      if (!quotedText && !quotedMsgId) return '';
      const qSenderLabel = quotedSender || 'Pesan Kutipan';
      const qPreview = stripMediaTags(quotedText) || '(Pesan media)';
      const safeQId = escapeHtml(quotedMsgId).replace(/'/g, '&#39;');
      return `
        <div class="wa-quoted-box" onclick="event.stopPropagation(); scrollToQuotedMessage('${safeQId}')" title="Klik untuk melompat ke pesan yang dikutip">
          <div class="wa-quoted-sender">${escapeHtml(qSenderLabel)}</div>
          <div class="wa-quoted-text">${escapeHtml(qPreview)}</div>
        </div>
      `;
    };

    const mediaHtml = buildMediaAttachmentHtml(m, `${rawInText}\n${rawOutText}`);
    const hasEmbeddedInMedia = /\[(?:IMG|MEDIA|VIDEO|AUDIO|FILE|DOC):/i.test(rawInText);
    const hasEmbeddedOutMedia = /\[(?:IMG|MEDIA|VIDEO|AUDIO|FILE|DOC):/i.test(rawOutText);
    const inText = stripRedundantMediaPlaceholder(rawInText, Boolean(mediaHtml || hasEmbeddedInMedia));
    const outText = stripRedundantMediaPlaceholder(rawOutText, Boolean(mediaHtml || hasEmbeddedOutMedia));

    const isOutgoingMediaOnly =
      !inText &&
      !outText &&
      Boolean(mediaHtml) &&
      (
        Boolean(m.from_me) ||
        isAdminReplyBubble ||
        ['bot_reply', 'broadcast', 'manual_reply', 'forwarded_msg'].includes(logType)
      );

    const mediaUrlAttr = escapeHtml(String(m.media_url || ''));
    const mediaTypeAttr = escapeHtml(String(m.media_type || ''));
    const mediaFileAttr = escapeHtml(String(m.media_filename || ''));
    const inWaId = String((!outText && !isOutgoingMediaOnly ? (m.wa_message_id || m.message_id) : m.message_id) || '').trim();
    const outWaId = String(m.wa_message_id || m.reply_message_id || m.message_id || '').trim();

    const normInWaId = inWaId.replace(/^(?:true|false)_[^_]+_/i, '').trim();
    const isIncomingMediaCandidate = Boolean(
      !isOutgoingMediaOnly &&
      (mediaHtml || hasEmbeddedInMedia || String(m.media_url || '').trim() || isRawMediaPlaceholderLine(rawInText))
    );
    const inTsMs = new Date(rawInTs || 0).getTime() || 0;
    const inMediaKind = classifyChatMediaKind(m);
    const inMediaUrlClean = String(m.media_url || '').trim();

    let skipDuplicateIncomingMedia = false;
    if (isIncomingMediaCandidate) {
      if (normInWaId && seenIncomingMediaIds.has(normInWaId)) {
        skipDuplicateIncomingMedia = true;
      } else if (
        inTsMs > 0 &&
        seenIncomingMediaFingerprints.some(
          (fp) =>
            Math.abs(inTsMs - fp.tsMs) < 5000 &&
            ((inMediaUrlClean && fp.mediaUrl === inMediaUrlClean) || fp.kind === inMediaKind)
        )
      ) {
        skipDuplicateIncomingMedia = true;
      } else {
        if (normInWaId) seenIncomingMediaIds.add(normInWaId);
        seenIncomingMediaFingerprints.push({
          tsMs: inTsMs,
          mediaUrl: inMediaUrlClean,
          kind: inMediaKind
        });
      }
    }

    const hasLaterReply = sorted.slice(i + 1).some((later) =>
      Boolean(
        String(later?.reply || '')
          .replace(/\[(?:ALIHKAN_ADMIN|TERUSKAN_KE_ADMIN)(?:\s*:[^\]]*)?\]/gi, '')
          .trim()
      )
    );
    const isUnanswered = (!outText && !isOutgoingMediaOnly && !hasLaterReply) || (logType === 'unanswered' && !hasLaterReply);

    // 1. Pesan masuk dari pelanggan (bubble kiri putih khas WA)
    if (!skipDuplicateIncomingMedia && (inText || (!outText && !isOutgoingMediaOnly && mediaHtml))) {
      const inRevoked = !outText && isRevoked;
      parts.push(`
        <div
          class="msg-bubble in ${inRevoked ? 'wa-bubble-revoked' : ''}"
          data-log-id="${logId}"
          data-wa-msg-id="${escapeHtml(inWaId)}"
          data-direction="in"
          data-sender-name="${escapeHtml(senderName || 'Pelanggan')}"
          data-msg-text="${escapeHtml(inText)}"
          data-media-url="${mediaUrlAttr}"
          data-media-type="${mediaTypeAttr}"
          data-media-filename="${mediaFileAttr}"
          data-msg-time="${escapeHtml(String(rawInTs || ''))}"
          data-is-revoked="${inRevoked ? '1' : '0'}"
          oncontextmenu="openWaMessageContextMenu(event, this)"
        >
          ${!inRevoked ? `<button type="button" class="wa-msg-action-trigger" title="Opsi pesan" onclick="openWaMessageContextMenu(event, this.closest('.msg-bubble'))">&#9662;</button>` : ''}
          ${
            inRevoked
              ? `<div class="wa-revoked-notice">&#128683; Pesan ini telah dihapus</div>`
              : `
                ${isForwarded && !outText ? `<div class="wa-forwarded-badge">&#8618; Diteruskan</div>` : ''}
                ${!outText ? buildQuotedBoxHtml() : ''}
                ${inText ? renderTextWithMediaTags(inText) : ''}
                ${mediaHtml}
                ${isUnanswered ? `<span class="msg-unanswered-tag">&#9203; Menunggu balasan</span>` : ''}
              `
          }
          <div class="msg-footer-meta">
            <span>${escapeHtml(inClock)}</span>
          </div>
        </div>
      `);
    }

    // 2. Balasan / media keluar dari bot atau admin (bubble kanan hijau/biru khas WA)
    if (outText || isOutgoingMediaOnly) {
      const isAdminSender =
        isAdminReplyBubble ||
        /^admin/i.test(logType) ||
        providerLow === 'admin' ||
        Boolean(m.from_me);
      const normOut = outText.replace(/\s+/g, ' ').trim();
      const outMs = new Date(rawOutTs || 0).getTime() || 0;
      if (normOut && !isAdminSender && seenOutBubbles.some((s) => s.norm === normOut && Math.abs(outMs - s.ts) < 180000)) continue;
      if (normOut && !isAdminSender) seenOutBubbles.push({ norm: normOut, ts: outMs });

      const senderLabel = isAdminSender ? '&#128104;&#8205;&#128188; Admin' : '&#129302; Bot AI';
      const badgeLabel = isAdminSender && logType === 'bot_reply' ? 'admin' : logType;

      parts.push(`
        <div
          class="msg-bubble out ${isAdminSender ? 'is-admin-note' : ''} ${isRevoked ? 'wa-bubble-revoked' : ''}"
          data-log-id="${logId}"
          data-wa-msg-id="${escapeHtml(outWaId)}"
          data-direction="out"
          data-sender-name="${escapeHtml(isAdminSender ? 'Admin' : 'Bot AI')}"
          data-msg-text="${escapeHtml(outText)}"
          data-media-url="${!inText ? mediaUrlAttr : ''}"
          data-media-type="${!inText ? mediaTypeAttr : ''}"
          data-media-filename="${!inText ? mediaFileAttr : ''}"
          data-msg-time="${escapeHtml(String(rawOutTs || ''))}"
          data-delivery-status="${escapeHtml(String(m.delivery_status || 'sent'))}"
          data-is-revoked="${isRevoked ? '1' : '0'}"
          oncontextmenu="openWaMessageContextMenu(event, this)"
        >
          ${!isRevoked ? `<button type="button" class="wa-msg-action-trigger" title="Opsi pesan" onclick="openWaMessageContextMenu(event, this.closest('.msg-bubble'))">&#9662;</button>` : ''}
          ${
            isRevoked
              ? `<div class="wa-revoked-notice">&#128683; Pesan ini telah ditarik</div>`
              : `
                <div class="msg-sender-tag">${senderLabel} <span class="log-type-badge">${escapeHtml(badgeLabel)}</span></div>
                ${isForwarded ? `<div class="wa-forwarded-badge">&#8618; Diteruskan</div>` : ''}
                ${buildQuotedBoxHtml()}
                ${outText ? renderTextWithMediaTags(outText) : ''}
                ${!inText ? mediaHtml : ''}
              `
          }
          <div class="msg-footer-meta">
            <span>${escapeHtml(outClock)}</span>
            ${!isRevoked ? renderDeliveryCheckIcon(m.delivery_status) : ''}
          </div>
        </div>
      `);
    }
  }

  if (parts.length === 0) {
    return `<div style="font-size: 0.83rem; color: #54656f; text-align: center; padding: 18px; background: rgba(255,255,255,0.85); border-radius: 10px; align-self: center; margin-top: 20px;">Belum ada isi pesan untuk kontak ini.</div>`;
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

function autoResizeWaComposer(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(110, Math.max(22, el.scrollHeight)) + 'px';
}

function handleWaComposerKeydown(e, targetJid) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendManualChatReply(targetJid, 'waManualReplyComposer');
  }
}

function getCachedDeviceContacts(botId) {
  const state = window.AppState || {};
  const id = String(botId || state.ACTIVE_BOT_ID || 'bot_utama').trim();
  if (Array.isArray(state.waContactsCache?.[id])) return state.waContactsCache[id];
  if (Array.isArray(state.contactsCache)) return state.contactsCache;
  return [];
}

function ensureAutoDeviceContactsLoaded(botId, force = false) {
  const state = window.AppState;
  if (!state) return;
  const id = String(botId || state.ACTIVE_BOT_ID || 'bot_utama').trim();
  state.waContactsCache = state.waContactsCache || {};
  state._contactsLastFetchedAt = state._contactsLastFetchedAt || {};
  state._contactsFetchingByBot = state._contactsFetchingByBot || {};

  if (state._contactsFetchingByBot[id]) return;
  const lastAt = Number(state._contactsLastFetchedAt[id] || 0);
  const hasCache = Array.isArray(state.waContactsCache[id]);
  if (!force && hasCache && Date.now() - lastAt < 30000) return;

  state._contactsFetchingByBot[id] = true;
  apiFetch(`/api/contacts?bot_id=${encodeURIComponent(id)}`)
    .then(async (res) => {
      let contacts = Array.isArray(res?.contacts) ? res.contacts : [];
      // [AUTO-SYNC DISABLED] Auto-trigger POST /api/contacts/sync dinonaktifkan

      state.waContactsCache[id] = contacts;
      if (id === (state.ACTIVE_BOT_ID || 'bot_utama')) {
        state.contactsCache = contacts;
        state.contactsCount = contacts.length;
      }
      state._contactsLastFetchedAt[id] = Date.now();

      const contactPill = document.getElementById('contactCountPill');
      if (contactPill) {
        contactPill.textContent = `${contacts.length} Kontak`;
      }
      if (typeof window.renderExcludedNumbersPreview === 'function') {
        window.renderExcludedNumbersPreview();
      }
      renderGroupedWhatsAppView();
    })
    .catch(() => {})
    .finally(() => {
      state._contactsFetchingByBot[id] = false;
    });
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
  // [AUTO-SYNC DISABLED] Pemicu otomatis history & kontak saat status connected dinonaktifkan
  const currentWaStatus = String(state.latestBotConfig?.status || '');
  state.lastKnownWaStatusByBot = state.lastKnownWaStatusByBot || {};
  if (currentWaStatus) {
    state.lastKnownWaStatusByBot[currentBotId] = currentWaStatus;
  }
  ensureAutoDeviceContactsLoaded(currentBotId, false);

  let prevScrollTop = null;
  let prevScrollHeight = 0;
  let wasNearBottom = !state.chatUserScrolledUp;

  if (state.openChatJid) {
    const existingThread = container.querySelector(`[data-chat-thread="${CSS.escape(state.openChatJid)}"]`);
    if (existingThread) {
      prevScrollTop = existingThread.scrollTop;
      prevScrollHeight = existingThread.scrollHeight;
      const distFromBottom = existingThread.scrollHeight - existingThread.scrollTop - existingThread.clientHeight;
      wasNearBottom = distFromBottom <= 60;
      state.chatUserScrolledUp = !wasNearBottom;
    }
  }

  const logs = Array.isArray(state.rawLogsCache) ? state.rawLogsCache : [];
  const searchInputEl = document.getElementById('chatSearchInput');
  const searchVal = (searchInputEl?.value || '').trim().toLowerCase();
  const filterVal = String(state.chatFilterStatus || 'all');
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

  const deviceContacts = getCachedDeviceContacts(currentBotId);
  const contactsMemoKey = `${currentBotId}::${deviceContacts.length}::${deviceContacts[0]?.phone || ''}::${deviceContacts[deviceContacts.length - 1]?.phone || ''}`;
  let contactNameMap;
  let allSortedDeviceContacts;
  if (state._memoDeviceIndex && state._memoDeviceIndex.key === contactsMemoKey) {
    contactNameMap = state._memoDeviceIndex.contactNameMap;
    allSortedDeviceContacts = state._memoDeviceIndex.allSortedDeviceContacts;
  } else {
    contactNameMap = new Map();
    const parsedContacts = [];
    const seenDevicePhones = new Set();
    deviceContacts.forEach((c) => {
      if (!c) return;
      const cName = String(c.name || c.push_name || c.notify || '').trim();
      const cNum = normalizePhoneLabel(c.phone || c.number || c.jid || '').replace(/\D/g, '');
      const cJid = String(c.jid || '').trim();
      if (cName && !isGenericSenderLabel(cName, cNum)) {
        if (cNum) {
          contactNameMap.set(cNum, cName);
          if (cNum.startsWith('62')) {
            contactNameMap.set(`0${cNum.slice(2)}`, cName);
          }
        }
        const cLid = normalizePhoneLabel(c.lid || '');
        if (cLid) contactNameMap.set(cLid, cName);
        if (cJid) contactNameMap.set(cJid, cName);
      }
      if (cNum && cNum.length >= 8 && !seenDevicePhones.has(cNum)) {
        seenDevicePhones.add(cNum);
        const displayName = !isGenericSenderLabel(cName, cNum) ? cName : `+${cNum}`;
        parsedContacts.push({
          phone: cNum,
          jid: cJid || `${cNum}@s.whatsapp.net`,
          name: displayName,
          nameLower: displayName.toLowerCase(),
          altZeroPhone: cNum.startsWith('62') ? `0${cNum.slice(2)}` : '',
          source: c.source || 'device_contact'
        });
      }
    });
    parsedContacts.sort((a, b) => {
      const aNamed = !a.name.startsWith('+');
      const bNamed = !b.name.startsWith('+');
      if (aNamed !== bNamed) return aNamed ? -1 : 1;
      return a.name.localeCompare(b.name, 'id-ID', { sensitivity: 'base' });
    });
    allSortedDeviceContacts = parsedContacts;
    state._memoDeviceIndex = { key: contactsMemoKey, contactNameMap, allSortedDeviceContacts };
  }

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
        lastPreview: formatChatMediaPreviewLabel(row),
        lastIsOutgoing: !String(row.incoming || '').trim() && Boolean(String(row.reply || '').trim()),
        lastDeliveryStatus: row.delivery_status || 'sent'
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
      const outTxt = String(row.reply || '').trim();
      const inTxt = String(row.incoming || '').trim();
      grp.lastPreview = formatChatMediaPreviewLabel(row);
      grp.lastIsOutgoing = Boolean(outTxt);
      grp.lastDeliveryStatus = row.delivery_status || 'sent';
    }
  });

  syncTabChatSidebarBadges({ chatCount: groupMap.size });

  const allSortedGroups = Array.from(groupMap.values()).sort((a, b) =>
    String(b.lastTs).localeCompare(String(a.lastTs))
  );

  const filteredGroups = allSortedGroups.filter((grp) => {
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
  });

  const searchDigits = searchVal.replace(/\D/g, '');
  const extraDeviceContacts = [];
  for (const c of allSortedDeviceContacts) {
    if (filterVal !== 'contacts' && groupMap.has(c.phone)) continue;
    if (searchVal) {
      const matchName = c.nameLower.includes(searchVal);
      const matchPhone =
        c.phone.includes(searchVal) ||
        (searchDigits && c.phone.includes(searchDigits)) ||
        (c.altZeroPhone && c.altZeroPhone.includes(searchVal));
      if (!matchName && !matchPhone) continue;
    }
    extraDeviceContacts.push(c);
  }

  const renderChatListHtml = () => {
    if (filteredGroups.length === 0 && extraDeviceContacts.length === 0) {
      return `
        <div style="padding: 28px 16px; text-align: center; color: #667781; font-size: 0.84rem;">
          ${logs.length === 0 && deviceContacts.length === 0
            ? 'Belum ada riwayat chat atau kontak perangkat.<br/>Buka tab <b>⚙️ Setting</b> untuk menyinkronkan percakapan.'
            : 'Tidak ada percakapan atau kontak yang cocok dengan pencarian.'}
        </div>
      `;
    }

    const activeChatRowsHtml = (filterVal === 'contacts' ? [] : filteredGroups)
      .slice(0, 120)
      .map((grp) => {
        const isOpen = state.openChatJid === grp.groupKey;
        const isWaiting = queueKeys.has(grp.groupKey) || queueKeys.has(grp.senderNumber);
        const cacheKey = `${currentBotId}::${grp.groupKey}`;
        const cachedRows = state.conversationCache?.[cacheKey] || [];
        const mergedRows = mergeConversationLogs(grp.items, cachedRows);

        if (isGenericSenderLabel(grp.senderName, grp.senderNumber)) {
          const fromCached = mergedRows.find((r) => r && !isGenericSenderLabel(r.sender_name, grp.senderNumber));
          if (fromCached) grp.senderName = String(fromCached.sender_name).trim();
        }

        const avatarBg = getWaAvatarColor(grp.groupKey);
        const initials = getWaInitials(grp.senderName, grp.senderNumber);
        const safeGroupKeyAttr = escapeHtml(grp.groupKey).replace(/'/g, '&#39;');
        const checkPrefix = grp.lastIsOutgoing ? renderDeliveryCheckIcon(grp.lastDeliveryStatus) : '';

        return `
          <div
            class="wa-chat-row ${isOpen ? 'is-active' : ''} ${isWaiting ? 'has-waiting' : ''}"
            data-chat-key="${safeGroupKeyAttr}"
            role="button"
            tabindex="0"
            onkeydown="if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectWhatsAppChat('${safeGroupKeyAttr}', true); }"
          >
            <div class="wa-avatar" style="background: ${avatarBg};">${escapeHtml(initials)}</div>
            <div class="wa-chat-row-body">
              <div class="wa-chat-row-top">
                <span class="wa-chat-name">${escapeHtml(grp.senderName)}</span>
                <span class="wa-chat-time">${escapeHtml(formatWaListTimestamp(grp.lastTs))}</span>
              </div>
              <div class="wa-chat-row-bottom">
                <div class="wa-chat-preview">
                  ${checkPrefix} ${escapeHtml(grp.lastPreview || '(Lampiran media)')}
                </div>
                ${
                  isWaiting
                    ? `<span class="wa-badge-takeover">Admin</span>`
                    : `<span class="wa-badge-count">${mergedRows.length}</span>`
                }
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    let deviceContactsHtml = '';
    if (extraDeviceContacts.length > 0) {
      const displayLimit = searchVal ? 120 : 80;
      const shownContacts = extraDeviceContacts.slice(0, displayLimit);
      const sectionHeader = `
        <div style="padding: 7px 14px; background: #f8fafc; border-top: 1px solid #e9edef; border-bottom: 1px solid #e9edef; font-size: 0.72rem; font-weight: 700; color: #008069; display: flex; justify-content: space-between; align-items: center;">
          <span>📇 KONTAK PERANGKAT (${extraDeviceContacts.length})</span>
          <span style="font-weight: 500; color: #64748b;">Klik untuk chat</span>
        </div>
      `;
      const rowsHtml = shownContacts
        .map((c) => {
          const isOpen = state.openChatJid === c.phone;
          const avatarBg = getWaAvatarColor(c.phone);
          const initials = getWaInitials(c.name, c.phone);
          const safePhoneAttr = escapeHtml(c.phone).replace(/'/g, '&#39;');
          return `
            <div
              class="wa-chat-row ${isOpen ? 'is-active' : ''}"
              data-chat-key="${safePhoneAttr}"
              role="button"
              tabindex="0"
              onkeydown="if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectWhatsAppChat('${safePhoneAttr}', true); }"
            >
              <div class="wa-avatar" style="background: ${avatarBg};">${escapeHtml(initials)}</div>
              <div class="wa-chat-row-body">
                <div class="wa-chat-row-top">
                  <span class="wa-chat-name">${escapeHtml(c.name)}</span>
                  <span class="wa-badge-count">Kontak</span>
                </div>
                <div class="wa-chat-row-bottom">
                  <div class="wa-chat-preview">+${escapeHtml(c.phone)}</div>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
      const moreNote =
        extraDeviceContacts.length > displayLimit
          ? `<div style="padding: 8px 14px; font-size: 0.74rem; color: #64748b; text-align: center; background: #f8fafc;">Ketik nama/nomor di kolom cari untuk menyaring ${extraDeviceContacts.length - displayLimit} kontak lainnya...</div>`
          : '';
      deviceContactsHtml = sectionHeader + rowsHtml + moreNote;
    }

    return activeChatRowsHtml + deviceContactsHtml;
  };

  let activeGrp = state.openChatJid
    ? allSortedGroups.find((g) => g.groupKey === state.openChatJid) || null
    : null;

  if (!activeGrp && state.openChatJid) {
    const cleanOpen = normalizePhoneLabel(state.openChatJid);
    const matchedContact = deviceContacts.find((c) => {
      const p = normalizePhoneLabel(c?.phone || c?.number || c?.jid || '');
      return p && (p === cleanOpen || String(c?.jid || '').trim() === state.openChatJid);
    });
    if (matchedContact || cleanOpen) {
      const fallbackNum = cleanOpen || state.openChatJid;
      const fallbackName =
        (matchedContact && !isGenericSenderLabel(matchedContact.name, fallbackNum)
          ? String(matchedContact.name).trim()
          : '') ||
        contactNameMap.get(fallbackNum) ||
        fallbackNum;
      activeGrp = {
        groupKey: fallbackNum,
        senderJid:
          matchedContact?.jid ||
          (fallbackNum.includes('@') ? fallbackNum : `${fallbackNum}@s.whatsapp.net`),
        senderNumber: fallbackNum,
        senderName: fallbackName,
        items: [],
        lastTs: '',
        lastPreview: '',
        lastIsOutgoing: false,
        lastDeliveryStatus: 'sent'
      };
    }
  }

  const renderMainPaneHtml = () => {
    if (!activeGrp) {
      return `
        <div class="wa-empty-state">
          <div style="font-size: 3rem; margin-bottom: 10px;">💬</div>
          <h4 style="margin: 0 0 6px; color: #111b21; font-size: 1.08rem;">WhatsApp Web &amp; Kontrol Admin</h4>
          <p style="margin: 0 0 14px; font-size: 0.85rem; max-width: 380px; line-height: 1.5;">
            Pilih kontak di sebelah kiri untuk membaca seluruh riwayat percakapan, mengambil alih balasan AI, atau mengirim pesan langsung.
          </p>
          <button type="button" class="secondary sm" onclick="if (typeof getDashboardUiMode === 'function' && getDashboardUiMode() === 'basic') { focusFeatureCard('basicSettingsCard', 'tab-chat'); } else { triggerChatHistorySync(); }">
            ⚙️ Pengaturan &amp; Sync Chat
          </button>
        </div>
      `;
    }

    const isLoading = state.loadingChatJid === activeGrp.groupKey;
    if (typeof syncWaReplyBannerUI === 'function') { syncWaReplyBannerUI(); }
    const isWaiting = queueKeys.has(activeGrp.groupKey) || queueKeys.has(activeGrp.senderNumber);
    const targetJid =
      activeGrp.senderJid ||
      (activeGrp.senderNumber.includes('@') ? activeGrp.senderNumber : `${activeGrp.senderNumber}@s.whatsapp.net`);
    const cacheKey = `${currentBotId}::${activeGrp.groupKey}`;
    const cachedRows = state.conversationCache?.[cacheKey] || [];
    const mergedRows = mergeConversationLogs(activeGrp.items, cachedRows);

    if (isGenericSenderLabel(activeGrp.senderName, activeGrp.senderNumber)) {
      const fromCached = mergedRows.find((r) => r && !isGenericSenderLabel(r.sender_name, activeGrp.senderNumber));
      if (fromCached) activeGrp.senderName = String(fromCached.sender_name).trim();
    }

    const avatarBg = getWaAvatarColor(activeGrp.groupKey);
    const initials = getWaInitials(activeGrp.senderName, activeGrp.senderNumber);
    const safeGroupKeyAttr = escapeHtml(activeGrp.groupKey).replace(/'/g, '&#39;');
    const safeTargetJidAttr = escapeHtml(targetJid).replace(/'/g, '&#39;');

    return `
      <div class="wa-chat-header">
        <div class="wa-header-left">
          <button type="button" class="wa-back-btn" title="Kembali ke daftar chat" onclick="closeActiveWhatsAppChat()">←</button>
          <div class="wa-avatar sm" style="background: ${avatarBg};">${escapeHtml(initials)}</div>
          <div class="wa-header-info">
            <div class="wa-header-title">${escapeHtml(activeGrp.senderName)}</div>
            <div class="wa-header-sub">
              ${escapeHtml(activeGrp.senderNumber)} • ${isWaiting ? '🛡️ Mode Admin (Bot Dijeda)' : '🤖 Bot Auto-Reply Aktif'}
            </div>
          </div>
        </div>
        <div class="wa-header-actions">
          <button
            type="button"
            class="secondary sm"
            title="Muat ulang pesan terbaru dari database & WA"
            onclick="fetchConversationMessagesFromApi('${safeGroupKeyAttr}', true)"
          >
            🔄
          </button>
          ${
            isWaiting
              ? `<button type="button" class="success sm" onclick="releaseAdminTakeover('${safeTargetJidAttr}')">🤖 Aktifkan Bot</button>`
              : `<button type="button" class="secondary sm" onclick="pauseAdminTakeover('${safeTargetJidAttr}')">⏸️ Ambil Alih</button>`
          }
        </div>
      </div>

      <div class="wa-thread-container">
        ${
          isLoading
            ? `<div style="background:#e0f2fe;color:#0369a1;font-size:0.75rem;padding:5px 12px;text-align:center;">⏳ Memuat riwayat lengkap dari database...</div>`
            : ''
        }
        <div
          class="chat-thread-scroll"
          data-chat-thread="${escapeHtml(activeGrp.groupKey)}"
          onscroll="handleChatThreadScroll(this)"
        >
          ${(() => {
            try {
              return renderContactBubblesHtml(mergedRows, activeGrp.senderName);
            } catch (e) {
              return `<div style="color:#dc2626;padding:8px">Gagal merender pesan: ${escapeHtml(e.message)}</div>`;
            }
          })()}
        </div>
        <button
          type="button"
          class="chat-scroll-bottom-btn ${state.chatUserScrolledUp ? '' : 'hidden'}"
          title="Gulir ke pesan terbaru"
          onclick="scrollOpenChatToBottom('${safeGroupKeyAttr}', true)"
        >
          ⬇️
        </button>
      </div>

      <div id="waReplyBannerSlot">${typeof renderWaReplyBannerHtml === 'function' ? renderWaReplyBannerHtml() : ''}</div>

      <div class="wa-composer-bar">
        <div class="wa-composer-input-wrap">
          <textarea
            id="waManualReplyComposer"
            data-active-reply-input="1"
            class="wa-composer-textarea"
            rows="1"
            placeholder="Ketik pesan ke ${escapeHtml(activeGrp.senderName)}..."
            oninput="autoResizeWaComposer(this)"
            onkeydown="handleWaComposerKeydown(event, '${safeTargetJidAttr}')"
          ></textarea>
        </div>
        <button
          type="button"
          id="waManualSendBtn"
          class="wa-send-btn"
          title="Kirim pesan"
          onclick="sendManualChatReply('${safeTargetJidAttr}', 'waManualReplyComposer')"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
        </button>
      </div>
    `;
  };

  const bindChatListDelegation = (listEl) => {
    if (!listEl || listEl.dataset.delegatedBound === '1') return;
    listEl.dataset.delegatedBound = '1';
    let pointerResetTimer = null;

    listEl.addEventListener('pointerdown', () => {
      window.AppState._isPointerDownOnChatList = true;
      if (pointerResetTimer) clearTimeout(pointerResetTimer);
      pointerResetTimer = setTimeout(() => {
        window.AppState._isPointerDownOnChatList = false;
      }, 1500);
    }, { passive: true });

    const clearPointerFlag = () => {
      window.AppState._isPointerDownOnChatList = false;
      if (pointerResetTimer) {
        clearTimeout(pointerResetTimer);
        pointerResetTimer = null;
      }
    };
    listEl.addEventListener('pointerup', clearPointerFlag, { passive: true });
    listEl.addEventListener('pointercancel', clearPointerFlag, { passive: true });

    listEl.addEventListener('click', (e) => {
      clearPointerFlag();
      const row = e.target.closest('.wa-chat-row[data-chat-key]');
      if (!row) return;
      const key = row.getAttribute('data-chat-key');
      if (key) {
        selectWhatsAppChat(key, true);
      }
    });
  };

  const activeAccObj = (state.accountsCache || []).find((a) => a && a.id === currentBotId);
  const activeAccLabel = activeAccObj?.name || activeAccObj?.account_name || state.latestBotConfig?.account_name || currentBotId;
  const statusDot = currentWaStatus === 'connected' ? '🟢' : (currentWaStatus === 'qr' || currentWaStatus === 'qr_ready') ? '🟡' : '⚪';
  const waitingTotalCount = allSortedGroups.filter((g) => queueKeys.has(g.groupKey) || queueKeys.has(g.senderNumber) || g.items.some((i) => Number(i.handed_over) === 1)).length;

  const buildSidebarSignature = () => {
    const topGroups = filteredGroups.slice(0, 120).map((g) => {
      const waitFlag = (queueKeys.has(g.groupKey) || queueKeys.has(g.senderNumber)) ? '1' : '0';
      return `${g.groupKey}:${g.senderName}:${g.lastTs}:${g.lastPreview}:${g.items.length}:${waitFlag}`;
    }).join(';');
    const topContacts = extraDeviceContacts.slice(0, searchVal ? 120 : 80).map((c) => `${c.phone}:${c.name}`).join(';');
    return `${currentBotId}|${state.openChatJid || ''}|${filterVal}|${searchVal}|${extraDeviceContacts.length}|${topGroups}|${topContacts}`;
  };

  // Jika .wa-shell sudah terpasang, perbarui bagian dalam secara in-place (anti-kedip & menjaga fokus ketikan)
  const existingShell = container.querySelector('.wa-shell');
  if (existingShell) {
    existingShell.classList.toggle('has-open-chat', Boolean(activeGrp));

    const brandAccEl = existingShell.querySelector('#waBrandAccountLabel');
    if (brandAccEl) {
      brandAccEl.textContent = `${statusDot} ${activeAccLabel}`;
    }
    const clearBtnEl = existingShell.querySelector('#waSearchClearBtn');
    if (clearBtnEl) {
      clearBtnEl.classList.toggle('hidden', !searchVal);
    }
    const unreadChipCountEl = existingShell.querySelector('#waChipUnreadCount');
    if (unreadChipCountEl) {
      unreadChipCountEl.textContent = waitingTotalCount > 0 ? ` ${waitingTotalCount}` : '';
    }
    existingShell.querySelectorAll('.wa-chip[data-wa-filter]').forEach((chip) => {
      chip.classList.toggle('active', chip.getAttribute('data-wa-filter') === filterVal);
    });

    const listBox = existingShell.querySelector('.wa-chat-list-items');
    if (listBox) {
      bindChatListDelegation(listBox);
      if (!state._isPointerDownOnChatList) {
        const nextListSig = buildSidebarSignature();
        if (listBox.getAttribute('data-list-sig') !== nextListSig) {
          listBox.setAttribute('data-list-sig', nextListSig);
          listBox.innerHTML = renderChatListHtml();
        }
      }
    }

    const mainPane = existingShell.querySelector('.wa-main-pane');
    if (mainPane) {
      const renderedKey = mainPane.getAttribute('data-open-key') || '';
      const nextKey = activeGrp ? activeGrp.groupKey : '';

      if (renderedKey !== nextKey) {
        mainPane.setAttribute('data-open-key', nextKey);
        mainPane.innerHTML = renderMainPaneHtml();
        const freshThread = mainPane.querySelector(`[data-chat-thread="${CSS.escape(nextKey)}"]`);
        if (freshThread && activeGrp) {
          const ck = `${currentBotId}::${activeGrp.groupKey}`;
          const mRows = mergeConversationLogs(activeGrp.items, state.conversationCache?.[ck] || []);
          freshThread.setAttribute('data-thread-sig', computeConversationSignature(mRows));
        }
      } else if (activeGrp) {
        // Perbarui bubble pesan & status header tanpa menyentuh textarea composer
        const threadEl = mainPane.querySelector(`[data-chat-thread="${CSS.escape(activeGrp.groupKey)}"]`);
        const cacheKey = `${currentBotId}::${activeGrp.groupKey}`;
        const cachedRows = state.conversationCache?.[cacheKey] || [];
        const mergedRows = mergeConversationLogs(activeGrp.items, cachedRows);

        if (threadEl) {
          const nextThreadSig = computeConversationSignature(mergedRows);
          if (threadEl.getAttribute('data-thread-sig') !== nextThreadSig) {
            threadEl.setAttribute('data-thread-sig', nextThreadSig);
            threadEl.innerHTML = renderContactBubblesHtml(mergedRows, activeGrp.senderName);
          }
        }

        if (typeof syncWaReplyBannerUI === 'function') { syncWaReplyBannerUI(); }
        const isWaiting = queueKeys.has(activeGrp.groupKey) || queueKeys.has(activeGrp.senderNumber);
        const subEl = mainPane.querySelector('.wa-header-sub');
        if (subEl) {
          subEl.textContent = `${activeGrp.senderNumber} • ${isWaiting ? '🛡️ Mode Admin (Bot Dijeda)' : '🤖 Bot Auto-Reply Aktif'}`;
        }
      }

      if (activeGrp) {
        const threadEl = mainPane.querySelector(`[data-chat-thread="${CSS.escape(activeGrp.groupKey)}"]`);
        if (threadEl) {
          if (options.forceScrollBottom) {
            threadEl.scrollTop = threadEl.scrollHeight;
            state.chatUserScrolledUp = false;
          } else if (prevScrollTop !== null && !wasNearBottom) {
            const addedTop = prevScrollTop === 0 ? Math.max(0, threadEl.scrollHeight - prevScrollHeight) : 0;
            threadEl.scrollTop = prevScrollTop + addedTop;
          } else {
            threadEl.scrollTop = threadEl.scrollHeight;
          }
          updateScrollBottomButtonVisibility(threadEl);
        }
      }
    }
    if (typeof window.syncWaShellViewportHeight === 'function') {
      requestAnimationFrame(window.syncWaShellViewportHeight);
    }
    return;
  }

  // Render awal kerangka .wa-shell
  const currentSearchVal = searchInputEl ? searchInputEl.value : '';
  container.innerHTML = `
    <div class="wa-shell ${activeGrp ? 'has-open-chat' : ''}">
      <aside class="wa-sidebar">
        <div class="wa-sidebar-top">
          <div class="wa-brand-header">
            <div class="wa-brand-title-wrap">
              <span class="wa-brand-logo">WhatsApp</span>
              <span id="waBrandAccountLabel" class="wa-brand-acc-pill" title="Akun WhatsApp Aktif">${escapeHtml(`${statusDot} ${activeAccLabel}`)}</span>
            </div>
            <div class="wa-brand-actions">
              <button type="button" class="wa-icon-btn wa-mobile-only-btn" title="Pengaturan &amp; Sync Chat" onclick="focusFeatureCard('basicSettingsCard', 'tab-chat')">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>
              </button>
            </div>
          </div>

          <div class="wa-search-box">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#54656f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input
              type="text"
              id="chatSearchInput"
              value="${escapeHtml(currentSearchVal)}"
              placeholder="Cari atau mulai chat baru..."
              oninput="renderGroupedWhatsAppView()"
            />
            <button
              type="button"
              id="waSearchClearBtn"
              class="wa-search-clear-btn ${currentSearchVal ? '' : 'hidden'}"
              title="Bersihkan pencarian"
              onclick="const inp=document.getElementById('chatSearchInput'); if(inp){inp.value='';} renderGroupedWhatsAppView();"
            >✕</button>
          </div>

          <div class="wa-filter-chips">
            <button type="button" class="wa-chip ${filterVal === 'all' ? 'active' : ''}" data-wa-filter="all" onclick="setWaChatFilter('all')">Semua</button>
            <button type="button" class="wa-chip ${filterVal === 'waiting_admin' ? 'active' : ''}" data-wa-filter="waiting_admin" onclick="setWaChatFilter('waiting_admin')">Belum dibaca<span id="waChipUnreadCount">${waitingTotalCount > 0 ? ` ${waitingTotalCount}` : ''}</span></button>
            <button type="button" class="wa-chip ${filterVal === 'in' ? 'active' : ''}" data-wa-filter="in" onclick="setWaChatFilter('in')">Masuk</button>
            <button type="button" class="wa-chip ${filterVal === 'contacts' ? 'active' : ''}" data-wa-filter="contacts" onclick="setWaChatFilter('contacts')">Kontak</button>
          </div>
        </div>

        <div class="wa-chat-list-items">
          ${renderChatListHtml()}
        </div>

        <button
          type="button"
          class="wa-mobile-fab"
          title="Mulai chat baru dari kontak"
          onclick="setWaChatFilter(window.AppState?.chatFilterStatus === 'contacts' ? 'all' : 'contacts'); const inp=document.getElementById('chatSearchInput'); if(inp){inp.focus();}"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14l4-4h12c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 8h-3v3h-2v-3H9V9h3V6h2v3h3v2z"/></svg>
        </button>
      </aside>

      <section class="wa-main-pane" data-open-key="${activeGrp ? escapeHtml(activeGrp.groupKey) : ''}">
        ${renderMainPaneHtml()}
      </section>
    </div>
  `;

  const initialListBox = container.querySelector('.wa-chat-list-items');
  if (initialListBox) {
    bindChatListDelegation(initialListBox);
    initialListBox.setAttribute('data-list-sig', buildSidebarSignature());
  }

  if (activeGrp) {
    const newThread = container.querySelector(`[data-chat-thread="${CSS.escape(activeGrp.groupKey)}"]`);
    if (newThread) {
      const ck = `${currentBotId}::${activeGrp.groupKey}`;
      const mRows = mergeConversationLogs(activeGrp.items, state.conversationCache?.[ck] || []);
      newThread.setAttribute('data-thread-sig', computeConversationSignature(mRows));
      newThread.scrollTop = newThread.scrollHeight;
      updateScrollBottomButtonVisibility(newThread);
    }
  }
  if (typeof window.syncWaShellViewportHeight === 'function') {
    requestAnimationFrame(window.syncWaShellViewportHeight);
  }
}

async function sendManualChatReply(toJid, inputId) {
  if (window.AppState?.isSendingManualReply) return;
  const inputEl = document.getElementById(inputId) || document.getElementById('waManualReplyComposer');
  const sendBtn = document.getElementById('waManualSendBtn');
  if (!inputEl) return;

  const text = String(inputEl.value || '').trim();
  if (!text) return;

  const activeQuote = window.AppState?.replyingToMessage ? { ...window.AppState.replyingToMessage } : null;

  if (window.AppState) {
    window.AppState.suppressReplyDraftRestore = true;
    window.AppState.isSendingManualReply = true;
    window.AppState.replyingToMessage = null;
  }
  if (typeof syncWaReplyBannerUI === 'function') {
    syncWaReplyBannerUI();
  }

  inputEl.value = '';
  autoResizeWaComposer(inputEl);
  inputEl.disabled = true;
  if (sendBtn) sendBtn.disabled = true;

  let sendFailed = false;
  try {
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(window.AppState.ACTIVE_BOT_ID)}/send`, {
      method: 'POST',
      body: JSON.stringify({
        to: toJid,
        message: text,
        skipFooter: true,
        quotedMessageId: activeQuote?.waMessageId || '',
        quotedText: activeQuote?.text || '',
        quotedSender: activeQuote?.senderName || '',
        quotedFromMe: activeQuote ? activeQuote.direction === 'out' : false
      })
    });

    if (res && res.log && window.AppState) {
      if (activeQuote) {
        if (!res.log.quoted_message_id && activeQuote.waMessageId) res.log.quoted_message_id = activeQuote.waMessageId;
        if (!res.log.quoted_sender && activeQuote.senderName) res.log.quoted_sender = activeQuote.senderName;
        if (!res.log.quoted_text && activeQuote.text) res.log.quoted_text = activeQuote.text;
      }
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
    }, 1200);
  } catch (err) {
    sendFailed = true;
    inputEl.value = text;
    autoResizeWaComposer(inputEl);
    if (activeQuote && window.AppState) {
      window.AppState.replyingToMessage = activeQuote;
      if (typeof syncWaReplyBannerUI === 'function') syncWaReplyBannerUI();
    }
    alert(`Gagal mengirim pesan manual: ${err.message}`);
  } finally {
    if (window.AppState) {
      window.AppState.suppressReplyDraftRestore = false;
      window.AppState.isSendingManualReply = false;
    }
    inputEl.disabled = false;
    if (sendBtn) sendBtn.disabled = false;
    if (!sendFailed) {
      inputEl.value = '';
      autoResizeWaComposer(inputEl);
    }
    inputEl.focus();
  }
}

// Sinkronisasi berkala percakapan aktif setiap 6 detik agar balasan dari HP / sync langsung masuk
setInterval(() => {
  if (document.hidden) return;
  const st = window.AppState;
  if (!st || !st.openChatJid || st.isSendingManualReply || st.loadingChatJid) return;
  const activeTab = st.ACTIVE_TAB || localStorage.getItem(window.ACTIVE_TAB_KEY) || 'tab-chat';
  if (activeTab !== 'tab-chat') return;
  fetchConversationMessagesFromApi(st.openChatJid, true).catch(() => {});
}, 6000);

// ============================================================================
// SINKRONISASI RIWAYAT CHAT WHATSAPP + PROGRESS BAR
// ============================================================================
let __chatSyncPollTimer = null;

function ensureChatSyncProgressBox() {
  let box = document.getElementById('chatSyncProgressBox');
  if (box) return box;
  const settingSyncCard = document.getElementById('settingChatSyncCard');
  if (settingSyncCard) {
    box = document.createElement('div');
    box.id = 'chatSyncProgressBox';
    box.className = 'chat-sync-progress-box hidden';
    box.style.marginTop = '10px';
    box.style.marginBottom = '0';
    box.innerHTML =
      '<div class="chat-sync-progress-head"><span id="chatSyncProgressStage">Menyiapkan sinkronisasi...</span><span id="chatSyncProgressPercent">0%</span></div>' +
      '<div class="chat-sync-progress-track"><div id="chatSyncProgressFill" class="chat-sync-progress-fill"></div></div>';
    settingSyncCard.appendChild(box);
    return box;
  }
  const card = document.getElementById('chatHistoryCard');
  if (!card) return null;
  box = document.createElement('div');
  box.id = 'chatSyncProgressBox';
  box.className = 'chat-sync-progress-box hidden';
  box.innerHTML =
    '<div class="chat-sync-progress-head"><span id="chatSyncProgressStage">Menyiapkan sinkronisasi...</span><span id="chatSyncProgressPercent">0%</span></div>' +
    '<div class="chat-sync-progress-track"><div id="chatSyncProgressFill" class="chat-sync-progress-fill"></div></div>';
  card.prepend(box);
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
  if (typeof window.openChatSyncModal === 'function') {
    window.openChatSyncModal();
    return;
  }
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
window.selectWhatsAppChat = selectWhatsAppChat;
window.closeActiveWhatsAppChat = closeActiveWhatsAppChat;
window.toggleContactChat = toggleContactChat;
window.setWaChatFilter = setWaChatFilter;
window.autoResizeWaComposer = autoResizeWaComposer;
window.handleWaComposerKeydown = handleWaComposerKeydown;
window.fetchConversationMessagesFromApi = fetchConversationMessagesFromApi;
window.renderGroupedWhatsAppView = renderGroupedWhatsAppView;
window.sendManualChatReply = sendManualChatReply;
window.triggerChatHistorySync = triggerChatHistorySync;
window.handleChatThreadScroll = handleChatThreadScroll;
window.scrollOpenChatToBottom = scrollOpenChatToBottom;
window.downloadChatMediaFile = downloadChatMediaFile;
window.handleChatMediaImgError = handleChatMediaImgError;
window.resolveChatMediaUrl = resolveChatMediaUrl;

/* === WA_VIEWPORT_HEIGHT_SYNC_V1 === */
function syncWaShellViewportHeight() {
  const shell = document.querySelector('#tab-chat .wa-shell') || document.querySelector('#groupedChatList .wa-shell');
  const tabChat = document.getElementById('tab-chat');
  const isMobile = window.innerWidth <= 768;
  const isBasicMode = document.documentElement.classList.contains('ui-mode-basic');
  const hasOpenChat = Boolean(shell && shell.classList.contains('has-open-chat'));
  const isChatVisible = Boolean(
    tabChat &&
    !tabChat.classList.contains('hidden') &&
    shell &&
    shell.offsetParent !== null
  );

  document.documentElement.classList.toggle('wa-chat-view-active', isChatVisible);
  document.documentElement.classList.toggle('wa-mobile-thread-open', Boolean(isMobile && hasOpenChat && isChatVisible));

  if (!isChatVisible || !shell) {
    document.documentElement.style.removeProperty('--wa-shell-height');
    return;
  }

  const viewportH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const topOffset = Math.max(0, Math.round(shell.getBoundingClientRect().top));

  let bottomOffset = 0;
  if (isMobile && isBasicMode && !hasOpenChat) {
    const subnav = document.getElementById('basicChatSubnavBar');
    if (subnav && subnav.offsetParent !== null) {
      bottomOffset = Math.round(subnav.getBoundingClientRect().height);
    }
  }

  const targetHeight = Math.max(260, Math.floor(viewportH - topOffset - bottomOffset));
  const pxVal = `${targetHeight}px`;
  document.documentElement.style.setProperty('--wa-shell-height', pxVal);
  shell.style.setProperty('height', pxVal, 'important');
  shell.style.setProperty('max-height', pxVal, 'important');
  shell.style.setProperty('min-height', '260px', 'important');
}

window.syncWaShellViewportHeight = syncWaShellViewportHeight;

(function initWaViewportListeners() {
  if (window.__WA_VIEWPORT_SYNC_BOUND__) return;
  window.__WA_VIEWPORT_SYNC_BOUND__ = true;

  const scheduleSync = () => {
    requestAnimationFrame(syncWaShellViewportHeight);
  };

  window.addEventListener('resize', scheduleSync, { passive: true });
  window.addEventListener('orientationchange', scheduleSync, { passive: true });
  window.addEventListener('load', scheduleSync);
  window.addEventListener('wa:ui-mode-changed', scheduleSync);

  const watchTabVisibility = () => {
    const tabChat = document.getElementById('tab-chat');
    const groupedList = document.getElementById('groupedChatList');
    if (typeof MutationObserver === 'undefined') return;

    if (tabChat) {
      new MutationObserver(scheduleSync).observe(tabChat, {
        attributes: true,
        attributeFilter: ['class']
      });
    }
    if (groupedList) {
      new MutationObserver(scheduleSync).observe(groupedList, {
        childList: true
      });
    }
    scheduleSync();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', watchTabVisibility);
  } else {
    watchTabVisibility();
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      scheduleSync();
      const st = window.AppState;
      if (st && st.openChatJid && !st.chatUserScrolledUp) {
        scrollOpenChatToBottom(st.openChatJid, false);
      }
    }, { passive: true });
  }
})();
// === DEDUP_CONTACTS_UI_PATCH ===
(function () {
  if (typeof window === 'undefined' || window.__dedupContactsUiInstalled) return;
  window.__dedupContactsUiInstalled = true;

  function normDigits(raw) {
    let s = String(raw || '').trim();
    if (!s || s.includes('@g.us') || s.includes('@broadcast')) return '';
    const isLid = s.toLowerCase().endsWith('@lid');
    s = s.replace(/@(s\.whatsapp\.net|c\.us|lid)$/i, '');
    let d = s.replace(/\D/g, '');
    if (!isLid && d.startsWith('08') && d.length >= 10 && d.length <= 14) {
      d = '62' + d.slice(1);
    }
    return d;
  }

  function isLidId(raw, digits) {
    if (String(raw || '').toLowerCase().endsWith('@lid')) return true;
    const d = digits || normDigits(raw);
    return Boolean(d && d.length >= 14 && !d.startsWith('628'));
  }

  function hasValidName(name, digits) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    const cleanDigits = clean.replace(/\D/g, '');
    if (cleanDigits && cleanDigits === digits) return false;
    if (/^\+?\d[\d\s\-().]{6,}$/.test(clean)) return false;
    return true;
  }

  window.__dedupWaContactArray = function (arr) {
    if (!Array.isArray(arr)) return arr;
    const byPhone = new Map();
    const lids = [];
    const others = [];

    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rawJid = String(item.jid || item.chatId || item.id || item.phone || '').trim();
      if (rawJid.includes('@g.us') || rawJid.includes('@broadcast')) {
        others.push(item);
        continue;
      }
      const digits = normDigits(rawJid || item.phone);
      if (!digits) {
        others.push(item);
        continue;
      }
      if (isLidId(rawJid, digits)) {
        lids.push({ item, digits });
        continue;
      }
      if (!byPhone.has(digits)) {
        byPhone.set(digits, item);
      } else {
        const prev = byPhone.get(digits);
        const prevName = prev.name || prev.pushname || '';
        const currName = item.name || item.pushname || '';
        if (!hasValidName(prevName, digits) && hasValidName(currName, digits)) {
          byPhone.set(digits, Object.assign({}, prev, item));
        }
      }
    }

    const nameToPhone = new Map();
    for (const [digits, contact] of byPhone.entries()) {
      const nm = contact.name || contact.pushname || '';
      if (hasValidName(nm, digits)) {
        const k = nm.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!nameToPhone.has(k)) nameToPhone.set(k, digits);
      }
    }

    const keptLids = new Map();
    for (const { item, digits } of lids) {
      const nm = item.name || item.pushname || '';
      if (!hasValidName(nm, digits)) continue;
      const k = nm.trim().toLowerCase().replace(/\s+/g, ' ');
      if (nameToPhone.has(k)) continue;
      if (!keptLids.has(k)) keptLids.set(k, item);
    }

    return [...others, ...byPhone.values(), ...keptLids.values()];
  };

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      const res = await origFetch(input, init);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (/\/api\/(contacts|state)(\?|$)/i.test(url)) {
          const cloned = res.clone();
          const data = await cloned.json();
          let mutated = false;
          if (Array.isArray(data)) {
            const deduped = window.__dedupWaContactArray(data);
            return new Response(JSON.stringify(deduped), {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers
            });
          }
          if (data && typeof data === 'object') {
            if (Array.isArray(data.contacts)) {
              data.contacts = window.__dedupWaContactArray(data.contacts);
              mutated = true;
            }
            if (Array.isArray(data.deviceContacts)) {
              data.deviceContacts = window.__dedupWaContactArray(data.deviceContacts);
              mutated = true;
            }
            if (Array.isArray(data.recentLogs)) {
              data.recentLogs = window.__dedupWaContactArray(data.recentLogs);
              mutated = true;
            }
            if (mutated) {
              return new Response(JSON.stringify(data), {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers
              });
            }
          }
        }
      } catch (_e) {}
      return res;
    };
  }
})();

/* === WA_RESIZE_OBSERVER_SYNC_V1 === */
(function () {
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (typeof window.syncWaShellViewportHeight === 'function') {
        window.syncWaShellViewportHeight();
      }
    });
    if (document.body) ro.observe(document.body);
  }
  setTimeout(() => {
    if (typeof window.syncWaShellViewportHeight === 'function') {
      window.syncWaShellViewportHeight();
    }
  }, 150);
})();

/* === WA_MSG_ACTIONS_UI_V1 === */
function renderWaReplyBannerHtml() {
  const q = window.AppState?.replyingToMessage;
  if (!q) return '';
  const senderTitle = q.senderName || (q.direction === 'out' ? 'Anda' : 'Pelanggan');
  const previewText = stripMediaTags(q.text) || (q.mediaFilename ? `\uD83D\uDCCE ${q.mediaFilename}` : '\uD83D\uDCF7 Media');
  return `
    <div id="waReplyPreviewBanner" class="wa-reply-banner">
      <div class="wa-reply-banner-body">
        <div class="wa-reply-banner-title">&#8617; Membalas ${escapeHtml(senderTitle)}</div>
        <div class="wa-reply-banner-text">${escapeHtml(previewText)}</div>
      </div>
      <button type="button" class="wa-reply-banner-close" title="Batal balas kutip" onclick="cancelWaReplyQuote()">&#10005;</button>
    </div>
  `;
}

function syncWaReplyBannerUI() {
  const slot = document.getElementById('waReplyBannerSlot');
  if (!slot) return;
  slot.innerHTML = renderWaReplyBannerHtml();
}

function startWaReplyQuote(payload) {
  if (!payload || !window.AppState) return;
  window.AppState.replyingToMessage = {
    logId: Number(payload.logId || 0),
    waMessageId: String(payload.waMessageId || '').trim(),
    direction: String(payload.direction || 'in'),
    senderName: String(payload.senderName || (payload.direction === 'out' ? 'Anda' : 'Pelanggan')).trim(),
    text: String(payload.text || '').trim(),
    mediaUrl: String(payload.mediaUrl || '').trim(),
    mediaFilename: String(payload.mediaFilename || '').trim()
  };
  syncWaReplyBannerUI();
  requestAnimationFrame(() => {
    const inp = document.getElementById('waManualReplyComposer');
    if (inp) inp.focus();
  });
}

function cancelWaReplyQuote() {
  if (window.AppState) {
    window.AppState.replyingToMessage = null;
  }
  syncWaReplyBannerUI();
}

function scrollToQuotedMessage(waMsgId) {
  const cleanId = String(waMsgId || '').trim();
  if (!cleanId) return;
  const openKey = String(window.AppState?.openChatJid || '').trim();
  const scope = openKey
    ? document.querySelector(`[data-chat-thread="${CSS.escape(openKey)}"]`)
    : document;
  if (!scope) return;

  const targetBubble = scope.querySelector(`.msg-bubble[data-wa-msg-id="${CSS.escape(cleanId)}"]`);
  if (!targetBubble) return;

  targetBubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
  targetBubble.classList.remove('wa-msg-highlight');
  void targetBubble.offsetWidth;
  targetBubble.classList.add('wa-msg-highlight');
}

function extractBubbleMessagePayload(bubbleEl) {
  if (!bubbleEl) return null;
  const openKey = String(window.AppState?.openChatJid || '').trim();
  const sourceJid = openKey
    ? (openKey.includes('@') ? openKey : `${openKey}@s.whatsapp.net`)
    : '';
  return {
    logId: Number(bubbleEl.getAttribute('data-log-id') || 0),
    waMessageId: String(bubbleEl.getAttribute('data-wa-msg-id') || '').trim(),
    direction: String(bubbleEl.getAttribute('data-direction') || 'in').trim(),
    senderName: String(bubbleEl.getAttribute('data-sender-name') || '').trim(),
    text: String(bubbleEl.getAttribute('data-msg-text') || '').trim(),
    mediaUrl: String(bubbleEl.getAttribute('data-media-url') || '').trim(),
    mediaType: String(bubbleEl.getAttribute('data-media-type') || '').trim(),
    mediaFilename: String(bubbleEl.getAttribute('data-media-filename') || '').trim(),
    msgTime: String(bubbleEl.getAttribute('data-msg-time') || '').trim(),
    deliveryStatus: String(bubbleEl.getAttribute('data-delivery-status') || '').trim(),
    isRevoked: bubbleEl.getAttribute('data-is-revoked') === '1',
    sourceJid
  };
}

function closeWaMessageContextMenu() {
  const existing = document.getElementById('waMsgContextMenu');
  if (existing) existing.remove();
  document.querySelectorAll('.wa-msg-action-trigger.active').forEach((btn) => {
    btn.classList.remove('active');
  });
}

function openWaMessageContextMenu(event, bubbleEl) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  closeWaMessageContextMenu();

  const payload = extractBubbleMessagePayload(bubbleEl);
  if (!payload) return;

  window.AppState.activeMessageMenuData = payload;
  const triggerBtn = bubbleEl.querySelector('.wa-msg-action-trigger');
  if (triggerBtn) triggerBtn.classList.add('active');

  const menu = document.createElement('div');
  menu.id = 'waMsgContextMenu';
  menu.className = 'wa-msg-context-menu';
  menu.onclick = (e) => e.stopPropagation();

  const canRecall = payload.direction === 'out' && !payload.isRevoked && Boolean(payload.waMessageId || payload.logId > 0);
  const hasCopyableText = Boolean(payload.text && !payload.isRevoked);

  const itemsHtml = [];
  if (!payload.isRevoked) {
    itemsHtml.push(`
      <button type="button" class="wa-msg-ctx-item" data-ctx-action="reply">
        <span>&#8617;</span><span>Balas Kutip</span>
      </button>
    `);
    itemsHtml.push(`
      <button type="button" class="wa-msg-ctx-item" data-ctx-action="forward">
        <span>&#8618;</span><span>Teruskan Pesan</span>
      </button>
    `);
  }
  if (hasCopyableText) {
    itemsHtml.push(`
      <button type="button" class="wa-msg-ctx-item" data-ctx-action="copy">
        <span>&#128203;</span><span>Salin Teks</span>
      </button>
    `);
  }
  itemsHtml.push(`
    <button type="button" class="wa-msg-ctx-item" data-ctx-action="info">
      <span>&#8505;</span><span>Info Pesan</span>
    </button>
  `);
  if (canRecall) {
    itemsHtml.push(`<div class="wa-msg-ctx-divider"></div>`);
    itemsHtml.push(`
      <button type="button" class="wa-msg-ctx-item danger" data-ctx-action="recall">
        <span>&#128465;</span><span>Tarik Pesan</span>
      </button>
    `);
  }

  menu.innerHTML = itemsHtml.join('');
  document.body.appendChild(menu);

  const rect = event?.currentTarget?.getBoundingClientRect ? event.currentTarget.getBoundingClientRect() : null;
  const clickX = Number(event?.clientX) || (rect ? rect.right : 120);
  const clickY = Number(event?.clientY) || (rect ? rect.bottom : 120);
  const menuW = 212;
  const menuH = menu.offsetHeight || 195;
  const left = Math.max(10, Math.min(clickX, window.innerWidth - menuW - 12));
  const top = Math.max(10, Math.min(clickY, window.innerHeight - menuH - 12));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu.querySelectorAll('[data-ctx-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.getAttribute('data-ctx-action');
      const data = window.AppState?.activeMessageMenuData;
      closeWaMessageContextMenu();
      if (!data) return;

      if (act === 'reply') {
        startWaReplyQuote(data);
      } else if (act === 'forward') {
        openWaForwardModal(data);
      } else if (act === 'copy') {
        try {
          await navigator.clipboard.writeText(data.text);
        } catch (_) {}
      } else if (act === 'info') {
        openWaMessageInfoModal(data);
      } else if (act === 'recall') {
        await revokeWaChatMessage(data);
      }
    });
  });
}

function closeWaActionModal() {
  const modal = document.getElementById('waMessageActionModal');
  if (modal) modal.remove();
}

function collectForwardTargetCandidates() {
  const state = window.AppState || {};
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const targetMap = new Map();

  for (const row of Array.isArray(state.rawLogsCache) ? state.rawLogsCache : []) {
    if (!row) continue;
    const rawJid = String(row.sender_jid || '').trim();
    if (rawJid === 'status@broadcast' || rawJid.endsWith('@newsletter')) continue;
    const digits = normalizePhoneLabel(row.sender_number || rawJid).replace(/\D/g, '');
    const key = rawJid.endsWith('@g.us') ? rawJid : (digits || rawJid);
    if (!key) continue;
    const name = String(row.sender_name || '').trim();
    if (!targetMap.has(key)) {
      targetMap.set(key, {
        target: rawJid || (digits ? `${digits}@s.whatsapp.net` : key),
        name: !isGenericSenderLabel(name, digits) ? name : (digits ? `+${digits}` : key),
        sub: rawJid.endsWith('@g.us') ? 'Grup WhatsApp' : (digits ? `+${digits}` : rawJid),
        kind: rawJid.endsWith('@g.us') ? 'group' : 'chat'
      });
    }
  }

  for (const c of getCachedDeviceContacts(botId)) {
    if (!c) continue;
    const digits = normalizePhoneLabel(c.phone || c.number || c.jid || '').replace(/\D/g, '');
    if (!digits || digits.length < 8) continue;
    const cName = String(c.name || c.push_name || c.notify || '').trim();
    if (!targetMap.has(digits)) {
      targetMap.set(digits, {
        target: String(c.jid || `${digits}@s.whatsapp.net`).trim(),
        name: !isGenericSenderLabel(cName, digits) ? cName : `+${digits}`,
        sub: `+${digits}`,
        kind: 'contact'
      });
    }
  }

  for (const g of Array.isArray(state.waGroupsCache) ? state.waGroupsCache : []) {
    const gjid = String(g?.jid || g?.group_jid || g?.id || '').trim();
    if (!gjid) continue;
    const subj = String(g?.subject || g?.name || gjid).trim();
    targetMap.set(gjid, {
      target: gjid,
      name: subj,
      sub: 'Grup WhatsApp',
      kind: 'group'
    });
  }

  return Array.from(targetMap.values());
}

async function openWaForwardModal(payload) {
  if (!payload) return;
  closeWaActionModal();

  const state = window.AppState || {};
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';
  const selectedTargets = new Set();

  const overlay = document.createElement('div');
  overlay.id = 'waMessageActionModal';
  overlay.className = 'wa-action-modal-overlay';
  overlay.onclick = (e) => {
    if (e.target === overlay) closeWaActionModal();
  };

  const previewText = stripMediaTags(payload.text) || (payload.mediaFilename ? `\uD83D\uDCCE ${payload.mediaFilename}` : '\uD83D\uDCF7 Lampiran Media');

  overlay.innerHTML = `
    <div class="wa-action-modal-card">
      <div class="wa-action-modal-header">
        <h3>&#8618; Teruskan Pesan</h3>
        <button type="button" class="wa-reply-banner-close" onclick="closeWaActionModal()">&#10005;</button>
      </div>
      <div class="wa-action-modal-body">
        <div class="wa-forward-preview-box">${escapeHtml(previewText)}</div>
        <input
          type="text"
          id="waForwardSearchInput"
          class="wa-forward-search-input"
          placeholder="Cari nama kontak, nomor WA, atau grup..."
        />
        <div id="waForwardTargetList" class="wa-forward-target-list"></div>
      </div>
      <div class="wa-action-modal-footer">
        <span id="waForwardSelectedCount" style="font-size: 12.5px; color: #94a3b8;">0 tujuan dipilih</span>
        <div style="display: flex; gap: 8px;">
          <button type="button" class="secondary sm" onclick="closeWaActionModal()">Batal</button>
          <button type="button" id="waForwardSubmitBtn" class="success sm" disabled>&#8618; Teruskan</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const listEl = overlay.querySelector('#waForwardTargetList');
  const searchEl = overlay.querySelector('#waForwardSearchInput');
  const countEl = overlay.querySelector('#waForwardSelectedCount');
  const submitBtn = overlay.querySelector('#waForwardSubmitBtn');

  const updateFooter = () => {
    countEl.textContent = `${selectedTargets.size} tujuan dipilih`;
    submitBtn.disabled = selectedTargets.size === 0;
  };

  const renderTargetList = () => {
    const q = String(searchEl.value || '').trim().toLowerCase();
    const candidates = collectForwardTargetCandidates().filter((item) => {
      if (!q) return true;
      return `${item.name} ${item.sub} ${item.target}`.toLowerCase().includes(q);
    });

    if (candidates.length === 0) {
      listEl.innerHTML = `<div style="padding: 16px; text-align: center; font-size: 12.5px; color: #94a3b8;">Tidak ada kontak atau grup yang cocok.</div>`;
      return;
    }

    listEl.innerHTML = candidates.slice(0, 120).map((item) => {
      const checked = selectedTargets.has(item.target);
      const badgeIcon = item.kind === 'group' ? '&#128101;' : '&#128100;';
      return `
        <label class="wa-forward-target-item ${checked ? 'selected' : ''}" data-fwd-target="${escapeHtml(item.target)}">
          <input type="checkbox" ${checked ? 'checked' : ''} style="width:16px;height:16px;accent-color:#10b981;flex-shrink:0;" />
          <div class="wa-forward-target-meta">
            <span class="wa-forward-target-name">${badgeIcon} ${escapeHtml(item.name)}</span>
            <span class="wa-forward-target-sub">${escapeHtml(item.sub)}</span>
          </div>
        </label>
      `;
    }).join('');

    listEl.querySelectorAll('.wa-forward-target-item').forEach((row) => {
      const tgt = row.getAttribute('data-fwd-target');
      const cb = row.querySelector('input[type="checkbox"]');
      cb.addEventListener('change', () => {
        if (cb.checked) selectedTargets.add(tgt);
        else selectedTargets.delete(tgt);
        row.classList.toggle('selected', cb.checked);
        updateFooter();
      });
    });
  };

  searchEl.addEventListener('input', renderTargetList);
  renderTargetList();
  searchEl.focus();

  if (!Array.isArray(state.waGroupsCache) || state.waGroupsCache.length === 0) {
    apiFetch(`/api/accounts/${encodeURIComponent(botId)}/groups`)
      .then((res) => {
        if (Array.isArray(res?.groups)) {
          state.waGroupsCache = res.groups;
          if (document.getElementById('waMessageActionModal')) renderTargetList();
        }
      })
      .catch(() => {});
  }

  submitBtn.addEventListener('click', async () => {
    if (selectedTargets.size === 0) return;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '&#9203; Mengirim...';
    try {
      const res = await apiFetch(`/api/accounts/${encodeURIComponent(botId)}/forward-message`, {
        method: 'POST',
        body: JSON.stringify({
          targets: Array.from(selectedTargets),
          logId: payload.logId || 0,
          sourceMessageId: payload.waMessageId || '',
          sourceJid: payload.sourceJid || '',
          text: payload.text || '',
          mediaUrl: payload.mediaUrl || '',
          mediaType: payload.mediaType || '',
          fileName: payload.mediaFilename || ''
        })
      });

      if (Array.isArray(res?.results) && window.AppState) {
        for (const item of res.results) {
          if (item?.log) {
            window.AppState.rawLogsCache.unshift(item.log);
          }
        }
      }
      closeWaActionModal();
      renderGroupedWhatsAppView();
      if (typeof window.pollState === 'function') {
        window.pollState(false).catch(() => {});
      }
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '&#8618; Teruskan';
      alert(`Gagal meneruskan pesan: ${err.message}`);
    }
  });
}

async function revokeWaChatMessage(payload) {
  if (!payload) return;
  if (!window.confirm('Tarik pesan ini untuk semua orang di WhatsApp?')) return;

  const state = window.AppState || {};
  const botId = state.ACTIVE_BOT_ID || 'bot_utama';

  try {
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(botId)}/revoke-message`, {
      method: 'POST',
      body: JSON.stringify({
        logId: payload.logId || 0,
        messageId: payload.waMessageId || '',
        targetJid: payload.sourceJid || ''
      })
    });

    if (!res?.ok) {
      throw new Error(res?.error || 'Gagal menarik pesan.');
    }

    const markRowRevoked = (row) => {
      if (!row) return;
      const sameLogId = payload.logId > 0 && Number(row.id) === Number(payload.logId);
      const sameWaId =
        payload.waMessageId &&
        [row.wa_message_id, row.reply_message_id, row.message_id]
          .map((x) => String(x || '').trim())
          .includes(payload.waMessageId);
      if (sameLogId || sameWaId) {
        row.is_revoked = 1;
        row.revoked_at = new Date().toISOString();
      }
    };

    (Array.isArray(state.rawLogsCache) ? state.rawLogsCache : []).forEach(markRowRevoked);
    Object.values(state.conversationCache || {}).forEach((list) => {
      if (Array.isArray(list)) list.forEach(markRowRevoked);
    });

    renderGroupedWhatsAppView();
  } catch (err) {
    alert(`Gagal menarik pesan: ${err.message}`);
  }
}

function openWaMessageInfoModal(payload) {
  if (!payload) return;
  closeWaActionModal();

  const statusMap = {
    pending: 'Menunggu terkirim',
    sent: 'Terkirim ke server WA',
    delivered: 'Tersampaikan ke perangkat',
    read: 'Sudah dibaca (Biru)',
    played: 'Diputar'
  };
  const statusLabel = payload.direction === 'in'
    ? 'Pesan Masuk'
    : (statusMap[String(payload.deliveryStatus || 'sent').toLowerCase()] || payload.deliveryStatus || 'Terkirim');

  const overlay = document.createElement('div');
  overlay.id = 'waMessageActionModal';
  overlay.className = 'wa-action-modal-overlay';
  overlay.onclick = (e) => {
    if (e.target === overlay) closeWaActionModal();
  };

  overlay.innerHTML = `
    <div class="wa-action-modal-card">
      <div class="wa-action-modal-header">
        <h3>&#8505; Informasi Pesan</h3>
        <button type="button" class="wa-reply-banner-close" onclick="closeWaActionModal()">&#10005;</button>
      </div>
      <div class="wa-action-modal-body">
        <div class="wa-msg-info-grid">
          <div class="wa-msg-info-label">Pengirim</div>
          <div class="wa-msg-info-val">${escapeHtml(payload.senderName || (payload.direction === 'out' ? 'Admin / Bot' : 'Pelanggan'))}</div>
          <div class="wa-msg-info-label">Waktu</div>
          <div class="wa-msg-info-val">${escapeHtml(formatChatTime(payload.msgTime) || '-')}</div>
          <div class="wa-msg-info-label">Status</div>
          <div class="wa-msg-info-val">${payload.isRevoked ? '&#128683; Ditarik (Dihapus untuk semua)' : escapeHtml(statusLabel)}</div>
          <div class="wa-msg-info-label">ID Pesan WA</div>
          <div class="wa-msg-info-val" style="font-family:monospace;font-size:12px;">${escapeHtml(payload.waMessageId || '-')}</div>
        </div>
      </div>
      <div class="wa-action-modal-footer" style="justify-content:flex-end;">
        <button type="button" class="secondary sm" onclick="closeWaActionModal()">Tutup</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
}

if (!window.__WA_MSG_ACTIONS_BOUND__) {
  window.__WA_MSG_ACTIONS_BOUND__ = true;
  document.addEventListener('click', () => closeWaMessageContextMenu());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeWaMessageContextMenu();
      closeWaActionModal();
      if (window.AppState?.replyingToMessage) {
        cancelWaReplyQuote();
      }
    }
  });
}

window.renderWaReplyBannerHtml = renderWaReplyBannerHtml;
window.syncWaReplyBannerUI = syncWaReplyBannerUI;
window.startWaReplyQuote = startWaReplyQuote;
window.cancelWaReplyQuote = cancelWaReplyQuote;
window.scrollToQuotedMessage = scrollToQuotedMessage;
window.openWaMessageContextMenu = openWaMessageContextMenu;
window.closeWaMessageContextMenu = closeWaMessageContextMenu;
window.openWaForwardModal = openWaForwardModal;
window.revokeWaChatMessage = revokeWaChatMessage;
window.openWaMessageInfoModal = openWaMessageInfoModal;
window.closeWaActionModal = closeWaActionModal;


/* === TAHAP4_TABCHAT_TELEGRAM_BADGE_HOOK === */
(function () {
  if (window.__TAHAP4_TABCHAT_HOOK_INSTALLED__) return;
  window.__TAHAP4_TABCHAT_HOOK_INSTALLED__ = true;

  const origRenderWaView = window.renderGroupedWhatsAppView;
  if (typeof origRenderWaView === 'function') {
    window.renderGroupedWhatsAppView = function wrappedRenderGroupedWhatsAppView() {
      const res = origRenderWaView.apply(this, arguments);
      const cfg = window.AppState?.latestBotConfig || {};
      if (typeof window.isAccountWaEnabled === 'function' && !window.isAccountWaEnabled(cfg)) {
        const brandAccEl = document.getElementById('waBrandAccountLabel');
        if (brandAccEl && !brandAccEl.textContent.includes('[Telegram Only]')) {
          const accName = cfg.account_name || cfg.store_name || window.AppState?.ACTIVE_BOT_ID || 'Akun';
          brandAccEl.textContent = `✈️ ${accName} [Telegram Only]`;
        }
      }
      return res;
    };
  }
})();