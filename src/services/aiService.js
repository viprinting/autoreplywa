const dbStore = require('../../database');
const { uniqueModelIds } = require('../utils/helpers');
const {
  DEFAULT_PROVIDER_ENDPOINTS,
  DEFAULT_FALLBACK_MODELS,
  parseModelList,
  detectProviderFromKeyOrModel,
  fetchAvailableModelsForProvider,
  callGeminiSingleModel,
  callOpenAICompatibleSingleModel
} = require('./aiProviders');
const { extractPdfPayload } = require('./aiPdfExtractor');
const { buildDynamicSystemPrompt } = require('./aiPromptBuilder');

async function generateAIReply(botId, cfg = {}, params = {}) {
  let {
    senderJid = '',
    senderName = 'Kak',
    senderNumber = '',
    userMessage = '',
    imageAttachment = null,
    pdfAttachment = null,
    isAdmin = false,
    isFirstGreeting = false,
    historyLimit = 10,
    referenceRulesText = ''
  } = params;

  try {
    const groupTfSvc = require('./groupTransferService');
    if (isAdmin) {
      if (pdfAttachment) {
        groupTfSvc.rememberAdminPdf(botId, senderJid, pdfAttachment, userMessage);
      }
      if (groupTfSvc.isGroupMatchRequest(userMessage)) {
        if (!pdfAttachment) {
          const cachedPdf = groupTfSvc.getLastAdminPdf(botId, senderJid);
          if (cachedPdf) pdfAttachment = cachedPdf;
        }
        const groupAugment = groupTfSvc.buildGroupReconciliationAugmentation(botId, userMessage, pdfAttachment);
        if (groupAugment) {
          referenceRulesText = [referenceRulesText, groupAugment.referenceBlock].filter(Boolean).join('\n\n');
          userMessage = groupAugment.enhancedUserMessage;
        }
      }
    }
  } catch (gtfAiErr) {
    console.warn('[groupTransferService] aiService warning:', gtfAiErr?.message || gtfAiErr);
  }

  const parsedPdf = pdfAttachment ? await extractPdfPayload(pdfAttachment) : null;
  const hasPdfAttachment = Boolean(parsedPdf?.base64);

  const effectiveHistoryLimit = isAdmin ? Math.min(Number(historyLimit) || 10, 8) : historyLimit;
  let historyRows = [];
  if (senderJid && typeof dbStore.getRecentConversationHistory === 'function') {
    historyRows = (
      dbStore.getRecentConversationHistory(botId, senderJid, effectiveHistoryLimit) || []
    ).map((h) => ({
      ...h,
      content: String(h.content || '').slice(0, isAdmin ? 1200 : 2000)
    }));
  }

  const recentUserMessages = historyRows
    .filter((h) => h.role === 'user')
    .map((h) => h.content);

  const effectiveCfg = { ...(cfg || {}), id: botId || cfg?.id || cfg?.bot_id };
  const systemPrompt = await buildDynamicSystemPrompt(effectiveCfg, {
    senderName,
    senderNumber,
    isAdmin,
    isFirstGreeting,
    userMessage,
    recentUserMessages,
    historyMessages: historyRows,
    referenceRulesText,
    hasPdfAttachment
  });

  const rawModel = String(cfg.ai_model || '').trim();
  const genericKey = String(cfg.ai_api_key || cfg.api_key || '').trim();
  const provider = detectProviderFromKeyOrModel(cfg.ai_provider, rawModel, genericKey);

  const wantsFullList =
    isAdmin &&
    /\b(?:semua|seluruh|lengkap|all|daftar|list|tampilkan|rekap|laporan|riwayat|mutasi|transaksi|rincian|detail|saldo|dompet|rekening|piutang|utang|dari\s+.+\s+sampai)\b/i.test(
      userMessage
    );
  const temperature = isAdmin ? 0.0 : (cfg.ai_temperature ?? 0.35);
  const baseMaxTokens = Number(cfg.ai_max_tokens) || 900;
  const maxTokens = wantsFullList
    ? Math.max(baseMaxTokens, 8192)
    : isAdmin
      ? Math.max(baseMaxTokens, 2500)
      : baseMaxTokens;

  const geminiKey = String(
    cfg.gemini_api_key ||
      (provider === 'gemini' ? genericKey : '') ||
      process.env.GEMINI_API_KEY ||
      ''
  ).trim();

  const groqKey = String(
    cfg.groq_api_key ||
      (provider === 'groq' ? genericKey : '') ||
      process.env.GROQ_API_KEY ||
      ''
  ).trim();

  const openrouterKey = String(
    cfg.openrouter_api_key ||
      (provider === 'openrouter' ? genericKey : '') ||
      process.env.OPENROUTER_API_KEY ||
      ''
  ).trim();

  const openaiKey = String(
    cfg.openai_api_key ||
      (provider === 'openai' ? genericKey : '') ||
      process.env.OPENAI_API_KEY ||
      ''
  ).trim();

  const openrouterHeaders = {
    'HTTP-Referer': cfg.store_website || 'https://muflihprint.vercel.app',
    'X-Title': cfg.store_name || 'WA Multi-Sender Bot'
  };

  const providerAttempts = [];
  const seenProviders = new Set();

  const addProviderAttempt = (provName) => {
    if (seenProviders.has(provName)) return;
    let entry = null;

    if (provName === 'gemini' && geminiKey) {
      entry = {
        provider: 'gemini',
        apiKey: geminiKey,
        models: parseModelList(
          provider === 'gemini' ? (cfg.gemini_models || cfg.ai_model) : cfg.gemini_models,
          DEFAULT_FALLBACK_MODELS.gemini
        )
      };
    } else if (provName === 'groq' && groqKey) {
      entry = {
        provider: 'groq',
        apiKey: groqKey,
        baseUrl: DEFAULT_PROVIDER_ENDPOINTS.groq,
        models: parseModelList(
          provider === 'groq' ? (cfg.groq_models || cfg.ai_model) : cfg.groq_models,
          DEFAULT_FALLBACK_MODELS.groq
        )
      };
    } else if (provName === 'openrouter' && openrouterKey) {
      entry = {
        provider: 'openrouter',
        apiKey: openrouterKey,
        baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openrouter,
        models: parseModelList(
          provider === 'openrouter' ? (cfg.openrouter_models || cfg.ai_model) : cfg.openrouter_models,
          DEFAULT_FALLBACK_MODELS.openrouter
        ),
        extraHeaders: openrouterHeaders
      };
    } else if (provName === 'openai' && openaiKey) {
      entry = {
        provider: 'openai',
        apiKey: openaiKey,
        baseUrl: DEFAULT_PROVIDER_ENDPOINTS.openai,
        models: parseModelList(
          provider === 'openai' ? (cfg.openai_models || cfg.ai_model) : cfg.openai_models,
          DEFAULT_FALLBACK_MODELS.openai
        )
      };
    } else if (provName === 'custom') {
      const key = String(cfg.custom_ai_api_key || genericKey || '').trim();
      const baseUrl = String(cfg.custom_ai_base_url || '').trim();
      if (key && baseUrl) {
        entry = {
          provider: 'custom',
          apiKey: key,
          baseUrl,
          models: parseModelList(cfg.custom_ai_models || cfg.ai_model, DEFAULT_FALLBACK_MODELS.custom)
        };
      }
    }

    if (entry) {
      seenProviders.add(provName);
      providerAttempts.push(entry);
    }
  };

  addProviderAttempt(provider);
  for (const fallbackProv of ['gemini', 'groq', 'openrouter', 'openai']) {
    addProviderAttempt(fallbackProv);
  }

  if (providerAttempts.length === 0) {
    const errMsg = 'API Key AI belum dikonfigurasi pada akun bot ini maupun file .env.';
    console.error(`[AI:${botId}] ${errMsg}`);
    return {
      ok: false,
      reply: '',
      error: errMsg
    };
  }

  if (hasPdfAttachment && geminiKey && provider !== 'gemini') {
    providerAttempts.sort((a, b) => (a.provider === 'gemini' ? -1 : b.provider === 'gemini' ? 1 : 0));
  }

  const errors = [];

  for (const attempt of providerAttempts) {
    let mergedModels = [...attempt.models];
    try {
      const liveModels = await fetchAvailableModelsForProvider(
        attempt.provider,
        attempt.apiKey,
        attempt.baseUrl || ''
      );
      if (Array.isArray(liveModels) && liveModels.length > 0) {
        const filteredLive =
          attempt.provider === 'openrouter'
            ? liveModels.filter((m) => m.endsWith(':free'))
            : liveModels;
        mergedModels = uniqueModelIds([...mergedModels, ...filteredLive]);
      }
    } catch (_) {}

    const candidateModels =
      imageAttachment?.base64 && !hasPdfAttachment && attempt.provider === 'groq'
        ? mergedModels.filter((m) => /vision|llama-4/i.test(m))
        : mergedModels;

    for (const model of candidateModels) {
      try {
        const replyText =
          attempt.provider === 'gemini'
            ? await callGeminiSingleModel({
                apiKey: attempt.apiKey,
                model,
                systemPrompt,
                historyMessages: historyRows,
                userText: userMessage,
                imageAttachment,
                pdfAttachment: parsedPdf,
                temperature,
                maxTokens
              })
            : await callOpenAICompatibleSingleModel({
                baseUrl: attempt.baseUrl,
                apiKey: attempt.apiKey,
                model,
                systemPrompt,
                historyMessages: historyRows,
                userText: userMessage,
                imageAttachment,
                pdfAttachment: parsedPdf,
                temperature,
                maxTokens,
                extraHeaders: attempt.extraHeaders || {}
              });

        return {
          ok: true,
          reply: replyText,
          provider: attempt.provider,
          model
        };
      } catch (err) {
        errors.push(err.message);
      }
    }
  }

  const combinedError = errors.join(' | ') || 'Semua model AI gagal merespons.';
  console.error(`[AI:${botId}] Gagal menghasilkan balasan: ${combinedError}`);

  return {
    ok: false,
    reply: '',
    error: combinedError
  };
}

module.exports = {
  DEFAULT_PROVIDER_ENDPOINTS,
  DEFAULT_FALLBACK_MODELS,
  parseModelList,
  fetchAvailableModelsForProvider,
  buildDynamicSystemPrompt,
  callGeminiSingleModel,
  callOpenAICompatibleSingleModel,
  generateAIReply
};
