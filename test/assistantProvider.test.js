const test = require('node:test');
const assert = require('node:assert/strict');
const { assistantEnabled, assistantStatus, requestAssistant } = require('../src/utils/aiAssistant');
const command = require('../src/commands/utility/assistant');

test.beforeEach(t => {
  const original = process.env;
  process.env = {
    ...original,
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_MODEL: '',
    OPENAI_API_KEY: 'test-openai-key',
    MENTION_AI_ENABLED: 'true',
  };
  t.after(() => { process.env = original; });
});

const prompt = { instructions: 'Be concise', input: 'Test', maxOutputTokens: 170 };

test('Gemini sends only its own header, caps input and reports the returned model version', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
    assert.equal(options.headers['x-goog-api-key'], 'test-gemini-key');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body);
    assert.equal(body.contents[0].parts[0].text.length, 12000);
    assert.equal(body.systemInstruction.parts[0].text, 'Be concise');
    assert.equal(body.generationConfig.maxOutputTokens, 170);
    return Response.json({
      candidates: [{ content: { parts: [
        { thought: true, text: 'hidden' }, { text: 'hello ' }, { text: 'there' },
      ] } }],
      modelVersion: 'gemini-3.1-flash-lite-001',
    });
  });
  assert.equal(assistantEnabled(), true);
  assert.equal(await requestAssistant({ ...prompt, input: 'a'.repeat(13000) }), 'hello there');
  assert.equal(assistantStatus('guild').lastModel, 'gemini-3.1-flash-lite-001');
  process.env.GEMINI_MODEL = 'gemini-custom';
  assert.equal(assistantStatus('guild').lastModel, null);
});

test('missing key, invalid provider or invalid Gemini model never falls back to OpenAI', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  delete process.env.GEMINI_API_KEY;
  assert.equal(assistantEnabled(), false);
  await assert.rejects(requestAssistant(prompt), /disabled/);
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  process.env.GEMINI_MODEL = 'gemini-unsafe/path';
  await assert.rejects(requestAssistant(prompt), /Invalid GEMINI_MODEL/);
  process.env.AI_PROVIDER = 'unknown';
  await assert.rejects(requestAssistant(prompt), /disabled/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('quota and blocked responses expose neither response bodies nor key material', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('private details', { status: 429 }));
  await assert.rejects(requestAssistant(prompt), { message: 'AI request failed (HTTP 429).' });
  fetch.mock.mockImplementation(async () => Response.json({ candidates: [] }));
  await assert.rejects(requestAssistant(prompt), /empty response/);
  assert.equal(fetch.mock.callCount(), 2);
});

test('assistant status is private and works without making an API request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network'); });
  assert.ok(command.data.toJSON().options.some(o => o.name === 'status'));
  const reply = await command.execute({
    guildId: 'guild',
    options: { getSubcommand: () => 'status', getSubcommandGroup: () => null },
    reply: async payload => payload,
  }, {});
  assert.equal(reply.ephemeral, true);
  assert.match(reply.content, /gemini-3\.1-flash-lite/);
  assert.match(reply.content, /0\/60/);
  assert.doesNotMatch(reply.content, /test-gemini-key|test-openai-key/);
  assert.equal(fetch.mock.callCount(), 0);
});
