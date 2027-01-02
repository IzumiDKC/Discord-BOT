const test = require('node:test');
const assert = require('node:assert/strict');
const { Player, Playlist, QueryType } = require('discord-player');
const { YoutubeiExtractor } = require('discord-player-youtubei');
const youtubeDl = require('youtube-dl-exec');
const play = require('../src/commands/music/play');
const messages = require('../src/events/messageCreate');
const { extractYoutubeVideoId } = require('../src/utils/musicSource');

const seed = 'QQ0MyUtR9Ms';
const next = 'abc123xyz00';
const last = 'xyz123abc00';
const url = 'https://www.youtube.com/watch?v=' + seed + '&list=RD' + seed + '&start_radio=1';

async function request(t, { ids, entries = [], chat = false, shuffle = false }) {
  const queued = [];
  const voice = { guild: { id: 'guild' }, isVoiceBased: () => true };
  const queue = {
    channel: voice,
    tasksQueue: { acquire: () => ({ getTask: async () => {} }), release() {} },
    isPlaying: () => true,
    setMetadata() {},
    addTrack(item) { queued.push(...(item instanceof Playlist ? item.tracks : [item])); },
  };

  // Exercise the actual Mix extractor and Player.play queue logic, without voice or network.
  const fallback = t.mock.method(youtubeDl, 'exec', () => {
    const child = Promise.resolve({ stdout: JSON.stringify({ title: 'Fallback', entries }) });
    child.once = (event, listener) => { if (event === 'close') queueMicrotask(listener); };
    return child;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network request'); });
  const extractor = {
    options: {},
    innerTube: {
      getInfo: async () => ids.length ? ({
        playlist: {
          title: 'Mix',
          contents: ids.map(id => ({
            video_id: id, title: id, thumbnail: [{ url: 'https://example.com/cover.png' }],
          })),
        },
      }) : {},
      getBasicInfo: async id => ({ basic_info: { id, title: id } }),
    },
  };
  let searchError;
  const player = {
    client: { channels: { resolve: c => c }, users: { resolve: u => u } },
    options: {},
    nodes: { get: () => queue, create: () => queue },
    extractors: { resolve: () => extractor },
    play: Player.prototype.play,
    async search(query, options) {
      if (typeof query !== 'string') return Player.prototype.search.call(this, query, options);
      try {
        assert.equal(query, url);
        assert.equal(options.searchEngine, QueryType.YOUTUBE_PLAYLIST);
        return await YoutubeiExtractor.prototype.handle.call(extractor, query, {
          type: options.searchEngine, requestedBy: options.requestedBy,
        });
      } catch (error) {
        searchError = error;
        throw error;
      }
    },
  };
  extractor.context = { player };
  const client = { player, user: { id: 'bot', username: 'hoshi' } };
  const member = { voice: { channel: voice } };
  const user = { id: 'requester' };
  let embed;
  const reply = async payload => { embed = payload.embeds[0].toJSON(); };
  if (chat) {
    await messages.execute({
      content: url, author: user, member, guildId: voice.guild.id,
      channelId: process.env.MUSIC_REQUEST_CHANNEL_ID || '1299428445469675561', reply,
    }, client);
  } else {
    await play.execute({
      user, member, options: { getString: () => url, getBoolean: () => shuffle },
      deferReply: async () => {}, editReply: reply,
    }, client);
  }
  if (ids.length) assert.ifError(searchError);
  assert.equal(fetch.mock.callCount(), 0);
  return { ids: queued.map(track => extractYoutubeVideoId(track.url)), embed, calls: fallback.mock.calls };
}

test('music chat queues the entire Mix once, selected video first', async t => {
  const result = await request(t, { ids: [next, seed, next, last], chat: true });
  assert.deepEqual(result.ids, [seed, next, last]);
  assert.equal(result.calls.length, 0);
  assert.match(result.embed.description, /3 .*YouTube Mix/);
  assert.equal(result.embed.url, url);
});

test('/play retries a one-item Mix via playlist metadata and skips missing and duplicate entries', async t => {
  const result = await request(t, { ids: [seed], entries: [null, { id: next }, { id: seed }, { id: next }] });
  assert.deepEqual(result.ids, [seed, next]);
  assert.equal(result.calls.length, 1);
  const [query, flags] = result.calls[0].arguments;
  assert.equal(query, url);
  assert.equal(flags.flatPlaylist, true);
  assert.equal(flags.skipDownload, true);
  assert.match(result.embed.description, /2 .*YouTube Mix/);
});

test('/play keeps the selected video when it is absent from the Mix, including when shuffled', async t => {
  const result = await request(t, { ids: [next, last], shuffle: true });
  assert.deepEqual(result.ids.sort(), [seed, next, last].sort());
  assert.equal(result.calls.length, 0);
});

test('a missing Mix still queues the selected video with an explicit one-item notice', async t => {
  const result = await request(t, { ids: [] });
  assert.deepEqual(result.ids, [seed]);
  assert.match(result.embed.description, /1 .*Mix/);
});
