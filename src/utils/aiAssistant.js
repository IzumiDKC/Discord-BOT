const DEFAULT_OPENAI_MODEL = 'gpt-5.6-luna';
const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const COOLDOWN_MS = 30_000;
const DAILY_REQUEST_LIMIT = 60;
const recentCalls = new Map();
const activeGuilds = new Set();
const dailyCalls = new Map();
let lastResponse;

function configuration() {
  const provider = (process.env.AI_PROVIDER ?? 'openai').trim().toLowerCase();
  if (provider === 'gemini') {
    return {
      provider,
      model: process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      key: process.env.GEMINI_API_KEY?.trim(),
    };
  }
  if (provider === 'openai') {
    return {
      provider,
      model: process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
      key: process.env.OPENAI_API_KEY?.trim(),
    };
  }
  return { provider: 'invalid' };
}

function assistantEnabled() {
  return Boolean(configuration().key);
}

function assistantStatus(guildId) {
  const { provider, model, key } = configuration();
  const usage = dailyCalls.get(guildId);
  const today = new Date().toISOString().slice(0, 10);
  const matching = lastResponse?.provider === provider && lastResponse.model === model;
  const safeModel = value => value && value !== key && /^[a-z0-9._:-]{1,100}$/i.test(value) ? value : null;
  return {
    provider,
    configured: Boolean(key),
    model: safeModel(model),
    lastModel: matching ? safeModel(lastResponse.version) : null,
    mentions: Boolean(key) && process.env.MENTION_AI_ENABLED === 'true',
    used: usage?.day === today ? usage.count : 0,
    limit: DAILY_REQUEST_LIMIT,
  };
}

function outputText(response) {
  return (response.output || [])
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text)
    .join('\n')
    .trim();
}

function geminiText(response) {
  return (response.candidates?.[0]?.content?.parts || [])
    .filter(part => !part.thought && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
    .trim();
}

async function requestAssistant({ instructions, input, maxOutputTokens = 400 }) {
  const { provider, model, key } = configuration();
  if (!key) throw new Error('AI is disabled. Check the provider and its API key.');
  const gemini = provider === 'gemini';
  if (gemini && !/^gemini-[a-z0-9.-]+$/i.test(model)) throw new Error('Invalid GEMINI_MODEL.');
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : 'https://api.openai.com/v1/responses';
  const question = input.slice(0, 12_000);
  const body = gemini
    ? {
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: 'user', parts: [{ text: question }] }],
      generationConfig: { maxOutputTokens },
    }
    : {
      model,
      ...(process.env.OPENAI_MODEL ? {} : { reasoning: { effort: 'none' } }),
      instructions,
      input: question,
      max_output_tokens: maxOutputTokens,
      store: false,
    };
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(gemini ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`AI request failed (HTTP ${response.status}).`);
  const result = await response.json().catch(() => { throw new Error('Invalid AI response.'); });
  const text = gemini ? geminiText(result) : outputText(result);
  if (!text) throw new Error('AI returned an empty response.');
  lastResponse = { provider, model, version: gemini ? result.modelVersion : result.model };
  return text;
}

async function limitedRequest(guildId, userId, request) {
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const usage = dailyCalls.get(guildId);
  if (activeGuilds.has(guildId)) throw new Error('Another AI request is already running in this server.');
  if (usage?.day === day && usage.count >= DAILY_REQUEST_LIMIT) {
    throw new Error('This server has reached its daily AI limit. Try again tomorrow (UTC).');
  }
  if (now - (recentCalls.get(key) || 0) < COOLDOWN_MS) {
    throw new Error('Please wait 30 seconds before another AI request.');
  }
  if (recentCalls.size >= 500) {
    for (const [k, ts] of recentCalls) {
      if (now - ts >= COOLDOWN_MS) recentCalls.delete(k);
    }
  }
  if (dailyCalls.size >= 200) {
    for (const [gId, info] of dailyCalls) {
      if (info.day !== day) dailyCalls.delete(gId);
    }
  }
  recentCalls.set(key, now);
  dailyCalls.set(guildId, { day, count: usage?.day === day ? usage.count + 1 : 1 });
  activeGuilds.add(guildId);
  try {
    return await request();
  } finally {
    activeGuilds.delete(guildId);
  }
}

function parseMusicIntent(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('Could not understand the music request. Try /play or /music.');
  const intent = JSON.parse(match[0]);
  if (!['play', 'skip', 'pause', 'resume', 'queue'].includes(intent.action)) {
    throw new Error('Unsupported music action.');
  }
  if (intent.action === 'play' && (typeof intent.query !== 'string' || !intent.query.trim() || intent.query.length > 200)) {
    throw new Error('Could not identify a song or keyword.');
  }
  return { action: intent.action, query: intent.action === 'play' ? intent.query.trim() : null };
}

function formatFaq(faq) {
  return Object.values(faq).map(entry => `Q: ${entry.question}\nA: ${entry.answer}`).join('\n\n').slice(0, 8000);
}

async function readTicketMessages(channel, limit = 50) {
  const messages = await channel.messages.fetch({ limit });
  return [...messages.values()]
    .reverse()
    .filter(message => !message.author.bot && message.content?.trim())
    .map(message => `${message.author.username}: ${message.content.slice(0, 500)}`)
    .join('\n')
    .slice(0, 12_000);
}

module.exports = {
  assistantEnabled,
  assistantStatus,
  formatFaq,
  limitedRequest,
  outputText,
  parseMusicIntent,
  readTicketMessages,
  requestAssistant,
};
