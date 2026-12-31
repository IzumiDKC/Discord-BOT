const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { buffer } = require('node:stream/consumers');
const { spawnSync } = require('node:child_process');
const { MoodRadio, RADIO_CHANNEL_ID, radioIntent } = require('../src/utils/moodRadio');
const { RadioLibrary, radioTrack, radioStream } = require('../src/utils/radioLibrary');
const { botCall, resetCooldowns } = require('../src/utils/autoReply');
const { smartMusicBridge } = require('../src/utils/smartMusicBridge');
const { shutdownMusicResources } = require('../src/utils/musicResources');
const { nowPlayingEmbed } = require('../src/utils/musicUi');
const messages = require('../src/events/messageCreate');

test.beforeEach(resetCooldowns);

function fixture() {
  const plays = [];
  const replies = [];
  const author = { id: '10', username: 'guest', bot: false };
  const member = { voice: { channelId: RADIO_CHANNEL_ID }, user: author };
  const guild = { id: '100', members: { me: { voice: {}, displayName: 'hoshi' } } };
  const channel = { guild, id: RADIO_CHANNEL_ID, members: [member], send: async msg => replies.push(msg) };
  guild.channels = { cache: new Map([[channel.id, channel]]) };
  const message = {
    author, member, guildId: guild.id, guild, channelId: channel.id, channel,
    reply: async msg => replies.push(msg),
  };
  const queue = {
    guild, channel, currentTrack: null, tracks: { size: 0 },
    isEmpty() { return !this.tracks.size; },
    delete() { this.deleted = true; this.currentTrack = null; },
    node: { volume: 55, skip() { queue.skipped = true; } },
  };
  const client = {
    user: { id: '789', username: 'hoshi' },
    smartDj: { status: () => null },
    player: {
      nodes: { get: () => plays.length ? queue : undefined },
      play: async (voice, track, options) => {
        assert.equal(voice, channel);
        plays.push({ track, options });
        queue.currentTrack = track;
      },
    },
  };
  const library = { files: async (_, mood) => [mood + '1.mp3', mood + '2.mp3'] };
  const radio = client.moodRadio = new MoodRadio(client, library);
  const chat = (content, overrides) => messages.execute({ ...message, content, ...overrides }, client);
  return { client, radio, queue, library, channel, message, guild, plays, replies, chat };
}

test('Vietnamese moods, explicit controls and negative statements', () => {
  for (const [text, mood] of [
    ['Hôm nay mình hơi buồn', 'sad'], ['mình buồn ngủ quá', 'sleep'],
    ['cần tập trung', 'focus'], ['radio edm', 'energy'], ['vui quá', 'happy'], ['mệt quá', 'chill'],
  ]) assert.equal(radioIntent(text)?.mood, mood, text);
  assert.equal(radioIntent('mình không buồn'), null);
  assert.equal(radioIntent('đừng mở nhạc chill', true), null);
  assert.equal(radioIntent('đoạn phim đó buồn quá'), null);
  assert.equal(radioIntent('tắt radio').action, 'stop');
});

test('calls beat keyword search; ignores bots, webhooks and unaddressed chatter', async () => {
  const { message, client, chat, plays, replies } = fixture();
  const channelId = '1299428445469675561';
  assert.equal(botCall({ ...message, content: 'Hoshi ơi, ai đây?' }, client), 'ai đây?');
  assert.equal(botCall({ ...message, content: 'hi', mentions: { repliedUser: { id: '789' } } }, client), 'hi');
  await chat('hello', { channelId: 'other' });
  await chat('<@789>', { author: { bot: true } });
  await chat('radio chill', { webhookId: '1' });
  await chat('<@!789>', { channelId });
  await chat('<@789> hi', { channelId });
  assert.equal(replies.length, 1);
  assert.match(replies[0].embeds[0].data.title, /guest/);
  assert.equal(plays.length, 0);
});

test('local FAQ answers direct questions without an AI request', async () => {
  const { client, chat, replies } = fixture();
  client.musicLibrary = { faq: () => ({ q: { question: 'Lịch họp?', answer: 'Thứ ba' } }) };
  await chat('Hoshi ơi, lich hop?', { channelId: 'other' });
  assert.equal(replies[0].embeds[0].data.description, 'Thứ ba');
  assert.deepEqual(replies[0].allowedMentions.parse, []);
});

test('AI is opt-in and only receives an addressed question, not surrounding chat', async t => {
  const { chat, replies } = fixture();
  const requests = [];
  for (const key of ['AI_PROVIDER', 'OPENAI_API_KEY', 'MENTION_AI_ENABLED']) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  process.env.AI_PROVIDER = 'openai';
  process.env.OPENAI_API_KEY = 'test-only';
  delete process.env.MENTION_AI_ENABLED;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({ output: [{ content: [{ type: 'output_text', text: 'Đã rõ.' }] }] });
  });
  await chat('<@789> câu hỏi riêng');
  assert.equal(requests.length, 0);
  resetCooldowns();
  process.env.MENTION_AI_ENABLED = 'true';
  await chat('không gửi lời này');
  await chat('<@789> hai cộng hai bằng mấy?');
  assert.deepEqual(requests.map(r => r.input), ['hai cộng hai bằng mấy?']);
  assert.equal(replies.at(-1).content, 'Đã rõ.');
  assert.deepEqual(replies.at(-1).allowedMentions.parse, []);
});

test('only active listeners in the selected voice chat can start radio', async () => {
  const { chat, plays, guild, replies, client } = fixture();
  await chat('mình buồn quá', { channelId: 'other' });
  await chat('radio chill', { member: { voice: {} } });
  guild.members.me.voice.channelId = 'elsewhere';
  await chat('radio chill');
  guild.members.me.voice.channelId = null;
  client.smartDj.status = () => ({ mood: 'busy' });
  await chat('radio chill');
  assert.equal(plays.length, 0);
  assert.equal(replies.length, 3);
});

test('radio starts from empty, rotates, respects manual queue, stops on empty voice', async () => {
  const { chat, guild, channel, queue, radio, plays } = fixture();
  await chat('hôm nay mình hơi buồn');
  assert.equal(plays.length, 1);
  assert.equal(plays[0].track.metadata.mood, 'sad');
  assert.equal(plays[0].options.nodeOptions.onBeforeCreateStream, smartMusicBridge);
  assert.equal(plays[0].track.url, '');
  assert.ok(nowPlayingEmbed(queue, plays[0].track).toJSON().title);
  await chat('hôm nay vui quá');
  assert.equal(radio.session.mood, 'sad');
  queue.currentTrack = null;
  assert.ok(await radio.refill(guild));
  assert.notEqual(plays[0].track.title, plays[1].track.title);
  await chat('<@789> mở nhạc tập trung');
  assert.equal(plays.length, 2);
  queue.currentTrack = null;
  queue.tracks.size = 1;
  assert.equal(await radio.refill(guild), false);
  queue.tracks.size = 0;
  await radio.refill(guild);
  assert.equal(plays[2].track.metadata.mood, 'focus');
  channel.members = [{ user: { bot: true } }];
  radio.voiceChanged({ channelId: channel.id, guild }, { channelId: null });
  assert.equal(radio.session, null);
  assert.equal(queue.deleted, true);
});

test('missing audio gives setup guidance, never requests an external stream', async () => {
  const { chat, library, plays, replies } = fixture();
  library.files = async () => [];
  await chat('radio chill');
  assert.match(replies[0].content, /radio add chill/);
  assert.equal(plays.length, 0);
  await chat('radio add chill');
  assert.match(replies[1].content, /Quản lý/);
});

test('radio stop does not delete queued user requests', async () => {
  const { chat, queue, radio, guild } = fixture();
  await chat('radio happy');
  queue.tracks.size = 1;
  await chat('radio stop');
  assert.equal(queue.skipped, true);
  assert.equal(queue.deleted, undefined);
  assert.equal(await radio.refill(guild), false);
  radio.nextAuto = 0;
  await chat('mình buồn quá');
  assert.equal(radio.session, null);
  await chat('mở nhạc chill được không?');
  assert.equal(radio.session.mood, 'chill');
});

test('a stop during directory lookup cancels startup and simultaneous requests play only once', async () => {
  const { chat, library, radio, plays } = fixture();
  let finish;
  library.files = () => new Promise(resolve => { finish = resolve; });
  const pending = chat('radio chill');
  await chat('radio stop');
  finish(['first.mp3']);
  await pending;
  assert.equal(plays.length, 0);
  assert.equal(radio.session, null);
  const start = chat('radio focus');
  await chat('radio chill');
  finish(['second.mp3']);
  await start;
  assert.equal(plays.length, 1);
  assert.equal(plays[0].track.metadata.mood, 'focus');
});

test('only an explicit admin upload goes into the requested mood', async () => {
  const { chat, library, message } = fixture();
  const uploads = [];
  const file = { name: 'Local.ogg' };
  library.add = async (...args) => uploads.push(args);
  await chat('radio add chill', {
    member: { permissions: { has: () => true } },
    attachments: { first: () => file },
  });
  assert.deepEqual(uploads, [[message.guildId, 'chill', file]]);
});

function silentWav() {
  const wav = Buffer.alloc(44 + 1600);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

test('authorized attachment is scoped to its guild, streamed locally and cleaned up on failure', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'radio-'));
  t.after(async () => {
    await shutdownMusicResources();
    await fs.rm(root, { recursive: true, force: true });
    await assert.rejects(fs.stat(root), { code: 'ENOENT' });
  });
  const library = new RadioLibrary(root);
  const bytes = silentWav();
  const upload = { id: '1234', name: 'Demo.wav', size: bytes.length,
    url: 'https://cdn.discordapp.com/attachments/1/1234/Demo.wav' };
  await assert.rejects(library.add('100', 'chill', upload, async () => new Response('wrong')));
  assert.deepEqual(await fs.readdir(library.folder('100', 'chill')), []);
  await assert.rejects(library.add('100', 'chill', { ...upload, url: 'https://example.com/test.wav' }));
  await library.add('100', 'chill', upload, async () => new Response(bytes));
  const [file] = await library.files('100', 'chill');
  assert.deepEqual(await library.files('200', 'chill'), []);
  assert.throws(() => library.folder('100', '../private'));
  assert.throws(() => radioStream({ metadata: { file } }));
  const track = radioTrack({}, { id: '10' }, 'chill', file);
  const stream = await smartMusicBridge(track, null, {});
  const input = await buffer(stream);
  assert.deepEqual(input, bytes);
  // The unit suite also runs on hosts without a local FFmpeg installation.
  if (process.env.FFMPEG_BIN) {
    const pcm = spawnSync(process.env.FFMPEG_BIN, [
      '-loglevel', 'error', '-i', 'pipe:0', '-ar', '48000', '-ac', '2', '-f', 's16le', 'pipe:1',
    ], { input, timeout: 5000, windowsHide: true });
    assert.ifError(pcm.error);
    assert.equal(pcm.status, 0, pcm.stderr.toString());
    assert.equal(pcm.stdout.length, 4800 * 2 * 2);
  }
});
