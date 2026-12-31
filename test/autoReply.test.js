const test = require('node:test');
const assert = require('node:assert/strict');
const { GatewayIntentBits, PermissionFlagsBits } = require('discord.js');
const {
  createAutoReply,
  detectIntent,
  normalizeText,
  resetCooldowns,
} = require('../src/utils/autoReply');

function mockMessage(content, overrides = {}) {
  return {
    content,
    author: { bot: false, id: 'user-1', username: 'Dien' },
    client: { user: { id: 'bot-1' } },
    guildId: 'guild-1',
    member: { displayName: 'Dien' },
    mentions: { users: { has: () => false } },
    ...overrides,
  };
}

function mockClient(currentTrack = null) {
  const queue = currentTrack ? {
    currentTrack,
    node: { volume: 55 },
    tracks: { size: 3 },
  } : null;
  return { player: { nodes: { get: () => queue } } };
}

test.beforeEach(resetCooldowns);

test('normalizes Vietnamese text and matches whole intents', () => {
  assert.equal(normalizeText('  Đang phát bài gì vậy?  '), 'dang phat bai gi vay');
  assert.equal(detectIntent('đang phát bài gì vậy', false), 'now_playing');
  assert.equal(detectIntent('this should not greet', false), null);
  assert.equal(detectIntent('high quality music', false), null);
});

test('only responds to a short standalone greeting', () => {
  assert.equal(detectIntent('xin chào', false), 'greeting');
  assert.equal(detectIntent('hi', false), 'greeting');
  assert.equal(detectIntent('hi mọi người hôm nay khỏe không', false), null);
});

test('requires addressing the bot for vague controls and fallback', () => {
  assert.equal(detectIntent('skip đi', false), null);
  assert.equal(detectIntent('m skip', true), 'controls');
  assert.equal(detectIntent('m oi', true), 'fallback');
});

test('supports short m commands and no longer treats Momoka as a keyword', () => {
  const client = mockClient();

  assert.equal(createAutoReply(mockMessage('m'), client, 10_000).intent, 'help');
  resetCooldowns();
  assert.equal(createAutoReply(mockMessage('m np'), client, 10_000).intent, 'now_playing');
  resetCooldowns();
  assert.equal(createAutoReply(mockMessage('m q'), client, 10_000).intent, 'queue');
  resetCooldowns();
  assert.equal(createAutoReply(mockMessage('m controls'), client, 10_000).intent, 'controls');
  resetCooldowns();
  assert.equal(createAutoReply(mockMessage('momoka skip đi'), client, 10_000), null);
});

test('uses live queue context for now-playing questions', () => {
  const message = mockMessage('đang phát bài gì?');
  const client = mockClient({ title: 'Shape of You', url: 'https://example.com/shape' });
  const reply = createAutoReply(message, client, 10_000);
  const embed = reply.payload.embeds[0].toJSON();

  assert.equal(reply.intent, 'now_playing');
  assert.match(embed.description, /Shape of You/);
  assert.match(embed.description, /3 bài/);
});

test('applies per-user cooldown to prevent chat spam', () => {
  const message = mockMessage('hello');
  const client = mockClient();

  assert.ok(createAutoReply(message, client, 10_000));
  assert.equal(createAutoReply(message, client, 11_000), null);
  assert.ok(createAutoReply(message, client, 19_000));
});

function serverChat() {
  const me = { permissions: { has: permission => permission === PermissionFlagsBits.Administrator } };
  const guild = { members: { me }, roles: { everyone: {} }, voiceStates: { cache: new Map() } };
  const channel = { id: 'here', isVoiceBased: () => false, members: new Map() };
  const client = { options: { intents: new Set([GatewayIntentBits.GuildPresences]) } };
  function ask(text) {
    resetCooldowns();
    const message = mockMessage(text, { guild, channel, mentions: { users: { has: () => true } } });
    return createAutoReply(message, client);
  }
  return { guild, channel, client, ask };
}

test('small talk is not treated as an administrator or member lookup', () => {
  const { ask, guild } = serverChat();
  assert.equal(ask('alo thằng nào ac pnep k v').intent, 'fallback');
  assert.equal(ask('admin là gì').intent, 'fallback');
  assert.match(ask('quyền quản trị rồi mà?').payload.content, /mình có quyền/);
  guild.members.me.permissions.has = () => false;
  assert.match(ask('bot có quyền admin k').payload.content, /không có quyền/);
});

test('presence replies only include visible channel members with known active status', () => {
  const { channel, guild, client, ask } = serverChat();
  for (const [name, status] of [['An', 'online'], ['Bo', 'idle'], ['Vy', 'dnd'], ['X', 'offline'], ['Y', null], ['Bot', 'online']]) {
    channel.members.set(name, { displayName: name, user: { bot: name === 'Bot' }, presence: { status } });
  }
  const { payload } = ask('alo thằng nào onl k v');
  assert.match(payload.content, /An, Bo, Vy\.$/);
  assert.deepEqual(payload.allowedMentions, { parse: [], repliedUser: false });
  guild.members.cache = channel.members;
  channel.isThread = () => true;
  channel.members = { cache: new Map([['Bo', {}], ['unknown', {}]]) };
  assert.match(ask('ai đang online?').payload.content, /1\*\* người: Bo\.$/);
  client.options.intents.clear();
  assert.match(ask('ai online?').payload.content, /chưa nhận/);
});

test('admin status never exposes a private room to a public channel', () => {
  const { guild, channel, ask } = serverChat();
  for (const [id, name] of [['here', 'An'], ['public', 'Bo'], ['private', 'Hidden']]) {
    guild.voiceStates.cache.set(id, {
      member: { displayName: name, user: { bot: false } },
      channel: { id, permissionsFor: viewer => ({ has: flag => flag === PermissionFlagsBits.ViewChannel
        && (id !== 'private' || viewer === guild.members.me) }) },
    });
  }
  assert.match(ask('ai đang trong voice?').payload.content, /An, Bo\.$/);
  channel.isVoiceBased = () => true;
  assert.match(ask('có ai trong voice ko?').payload.content, /1\*\* người: An\.$/);
});
