const {
  MODEL_LIST_CACHE_TTL_MS,
  providerModelListCache
} = require('../state');
const {
  uniqueModelIds,
  isLikelyTextModel
} = require('../utils/helpers');

const DEFAULT_PROVIDER_ENDPOINTS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1'
};

const DEFAULT_FALLBACK_MODELS = {
  gemini: ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash'],
  groq: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openai: ['gpt-4o-mini', 'gpt-4o'],
  openrouter: ['openrouter/free'],
  custom: ['gpt-4o-mini']
};

const UI_MODEL_ALIASES = {
  'gemini-3.0-flash': 'gemini-3.8-flash'
};

function normalizeModelId(rawModel) {
  const clean = String(rawModel || '').trim().replace(/^models\//i, '');
  return UI_MODEL_ALIASES[clean] || clean;
}

function parseModelList(rawModels, fallbackList = []) {
  const parsed = String(rawModels || '')
    .split(/[,;\n]+/)
    .map((m) => normalizeModelId(m))
    .filter(Boolean);
  return uniqueModelIds([...parsed, ...fallbackList]);
}

function detectProviderFromKeyOrModel(explicitProvider, rawModel, genericKey) {
  const explicit = String(explicitProvider || '').toLowerCase().trim();
  if (explicit && ['gemini', 'groq', 'openrouter', 'openai', 'custom'].includes(explicit)) {
    return explicit;
  }

  const key = String(genericKey || '').trim();
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-')) return 'openai';

  const model = normalizeModelId(rawModel);
  if (/^openai\/gpt-oss-/i.test(model)) return 'groq';
  if (model.includes('/')) return 'openrouter';
  if (/^gemini-/i.test(model)) return 'gemini';
  if (/^(llama|mixtral|gemma|deepseek|qwen)/i.test(model)) return 'groq';
  if (/^(gpt-|o1|o3|o4)/i.test(model)) return 'openai';

  return 'gemini';
}

async function fetchAvailableModelsForProvider(provider, apiKey, customBaseUrl = '') {
  const prov = String(provider || 'gemini').toLowerCase().trim();
  const key = String(apiKey || '').trim();
  const baseUrl = String(customBaseUrl || DEFAULT_PROVIDER_ENDPOINTS[prov] || '')
    .trim()
    .replace(/\/+$/, '');

  if (!key) {
    return DEFAULT_FALLBACK_MODELS[prov] || [];
  }

  const cacheKey = `${prov}:${baseUrl}:${key.slice(0, 10)}`;
  const cached = providerModelListCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < MODEL_LIST_CACHE_TTL_MS) {
    return cached.ids;
  }

  try {
    let ids = [];

    if (prov === 'gemini') {
      const url = `${baseUrl || DEFAULT_PROVIDER_ENDPOINTS.gemini}/models?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const json = await res.json();
        const models = Array.isArray(json.models) ? json.models : [];
        ids = models
          .filter(
            (m) =>
              Array.isArray(m.supportedGenerationMethods) &&
              m.supportedGenerationMethods.includes('generateContent')
          )
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter((id) => isLikelyTextModel(id) && !/embedding|aqa|imagen|veo/i.test(id));
      }
    } else {
      const targetUrl = `${baseUrl}/models`;
      const res = await fetch(targetUrl, {
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(10000)
      });
      if (res.ok) {
        const json = await res.json();
        const rows = Array.isArray(json.data) ? json.data : [];
        ids = rows
          .map((m) => String(m.id || '').trim())
          .filter((id) => id && isLikelyTextModel(id));
      }
    }

    const cleaned = uniqueModelIds(ids);
    if (cleaned.length > 0) {
      providerModelListCache.set(cacheKey, { fetchedAt: Date.now(), ids: cleaned });
      return cleaned;
    }
  } catch (_) {}

  return DEFAULT_FALLBACK_MODELS[prov] || [];
}

async function callGeminiSingleModel({
  apiKey,
  model,
  systemPrompt,
  historyMessages = [],
  userText = '',
  imageAttachment = null,
  pdfAttachment = null,
  temperature = 0.4,
  maxTokens = 900
}) {
  const endpoint = `${DEFAULT_PROVIDER_ENDPOINTS.gemini}/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  for (const msg of historyMessages) {
    const role = msg.role === 'assistant' ? 'model' : 'user';
    const text = String(msg.content || '').trim();
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }

  const currentParts = [];
  if (userText) {
    currentParts.push({ text: userText });
  }
  if (imageAttachment?.base64) {
    currentParts.push({
      inline_data: {
        mime_type: imageAttachment.mimeType || 'image/jpeg',
        data: imageAttachment.base64
      }
    });
    if (!userText) {
      currentParts.push({ text: 'Tolong jelaskan isi gambar atau dokumen yang dikirimkan ini.' });
    }
  }
  if (pdfAttachment?.base64) {
    currentParts.push({
      inline_data: {
        mime_type: pdfAttachment.mimeType || 'application/pdf',
        data: pdfAttachment.base64
      }
    });
    if (pdfAttachment.extractedText) {
      currentParts.push({
        text: `[TEKS EKSTRAKSI DARI PDF "${pdfAttachment.fileName}"]:\n${pdfAttachment.extractedText}`
      });
    }
    if (!userText) {
      currentParts.push({
        text: `Tolong baca seluruh isi file PDF "${pdfAttachment.fileName}" ini dan cocokkan daftar mutasi di dalamnya dengan data transaksi transfer yang tersedia.`
      });
    }
  }

  contents.push({ role: 'user', parts: currentParts });

  const payload = {
    system_instruction: {
      parts: [{ text: systemPrompt }]
    },
    contents,
    generationConfig: {
      temperature: Number(temperature) || 0.4,
      maxOutputTokens: Number(maxTokens) || 900
    }
  };

  const timeoutMs = pdfAttachment?.base64 ? 60000 : 25000;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini (${model}): ${errMsg}`);
  }

  const reply = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('')
    .trim();

  if (!reply) {
    throw new Error(`Gemini (${model}): Respons kosong`);
  }
  return reply;
}

async function callOpenAICompatibleSingleModel({
  baseUrl,
  apiKey,
  model,
  systemPrompt,
  historyMessages = [],
  userText = '',
  imageAttachment = null,
  pdfAttachment = null,
  temperature = 0.4,
  maxTokens = 900,
  extraHeaders = {}
}) {
  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const messages = [{ role: 'system', content: systemPrompt }];

  for (const msg of historyMessages) {
    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    const text = String(msg.content || '').trim();
    if (!text) continue;
    messages.push({ role, content: text });
  }

  let effectiveUserText = String(userText || '').trim();
  if (pdfAttachment) {
    const pdfBody = pdfAttachment.extractedText
      ? `[ISI FILE PDF "${pdfAttachment.fileName}"]:\n${pdfAttachment.extractedText}`
      : `[File PDF "${pdfAttachment.fileName}" terlampir, namun teks tidak dapat diekstrak langsung tanpa OCR gambar]`;
    effectiveUserText = [effectiveUserText, pdfBody].filter(Boolean).join('\n\n');
  }

  if (imageAttachment?.base64) {
    const mime = imageAttachment.mimeType || 'image/jpeg';
    const contentParts = [
      {
        type: 'text',
        text: effectiveUserText || 'Tolong jelaskan isi gambar atau bukti transaksi ini.'
      },
      {
        type: 'image_url',
        image_url: {
          url: `data:${mime};base64,${imageAttachment.base64}`
        }
      }
    ];
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: effectiveUserText });
  }

  const requestBody = {
    model,
    messages,
    temperature: Number(temperature) || 0.4,
    max_tokens: Number(maxTokens) || 900
  };
  if (/gpt-oss/i.test(model)) {
    requestBody.reasoning_effort = 'low';
  }

  const timeoutMs = pdfAttachment ? 55000 : 35000;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`OpenAI-Compat (${model}): ${errMsg}`);
  }

  const reply = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!reply) {
    throw new Error(`OpenAI-Compat (${model}): Respons kosong`);
  }
  return reply;
}

module.exports = {
  DEFAULT_PROVIDER_ENDPOINTS,
  DEFAULT_FALLBACK_MODELS,
  normalizeModelId,
  parseModelList,
  detectProviderFromKeyOrModel,
  fetchAvailableModelsForProvider,
  callGeminiSingleModel,
  callOpenAICompatibleSingleModel
};
