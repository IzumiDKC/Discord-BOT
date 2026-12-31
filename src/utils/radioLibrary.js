const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Track } = require('discord-player');

const MAX_BYTES = 25 * 1024 * 1024;
const AUDIO = /\.(mp3|wav|ogg|flac)$/i;
const tracks = new WeakMap();

function audioHeader(bytes, ext) {
  const tag = bytes.toString('ascii', 0, 4);
  if (ext === '.mp3') return tag.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (ext === '.wav') return tag === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
  return ext === '.ogg' ? tag === 'OggS' : tag === 'fLaC';
}

class RadioLibrary {
  constructor(root = path.join(__dirname, '..', '..', 'data', 'radio')) {
    this.root = root;
  }

  folder(guildId, mood) {
    if (!/^\d+$/.test(guildId) || !/^[a-z]+$/.test(mood)) throw new Error('Invalid radio folder');
    return path.join(this.root, guildId, mood);
  }

  async files(guildId, mood) {
    const folder = this.folder(guildId, mood);
    try {
      const entries = await fsp.readdir(folder, { withFileTypes: true });
      return entries.filter(file => file.isFile() && AUDIO.test(file.name))
        .map(file => path.join(folder, file.name));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async add(guildId, mood, attachment, download = fetch) {
    const url = new URL(attachment.url);
    if (url.origin !== 'https://cdn.discordapp.com' || !url.pathname.startsWith('/attachments/')
        || !/^\d+$/.test(attachment.id) || !AUDIO.test(attachment.name) || attachment.size > MAX_BYTES) {
      throw new Error('Expected an audio attachment of at most 25 MiB.');
    }
    const ext = path.extname(attachment.name).toLowerCase();
    const title = path.parse(attachment.name).name.replace(/[^\p{L}\p{M}\d -]/gu, ' ').trim().slice(0, 48);
    const folder = this.folder(guildId, mood);
    const file = path.join(folder, `${attachment.id}-${title || 'Radio'}${ext}`);
    await fsp.mkdir(folder, { recursive: true });
    const temp = file + '.part';
    const handle = await fsp.open(temp, 'wx', 0o600);
    try {
      const response = await download(url, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
      if (!response.ok || !response.body) throw new Error('Download failed.');
      let size = 0;
      const header = Buffer.alloc(12);
      await pipeline(response.body, async function* limit(body) {
        for await (const chunk of body) {
          if (size < header.length) header.set(chunk.subarray(0, header.length - size), size);
          size += chunk.length;
          if (size > MAX_BYTES) throw new Error('File too large.');
          yield chunk;
        }
      }, handle.createWriteStream());
      if (size !== attachment.size || !audioHeader(header, ext)) throw new Error('Invalid audio file.');
      await fsp.rename(temp, file);
    } finally {
      await handle.close();
      await fsp.rm(temp, { force: true });
    }
  }
}

function radioTrack(player, requester, mood, file) {
  const title = path.parse(file).name.replace(/^\d+-/, '');
  const track = new Track(player, {
    title, cleanTitle: title, source: 'radio', author: 'Radio', requestedBy: requester,
    metadata: { mood },
  });
  tracks.set(track, file);
  return track;
}

// Only locally constructed tracks can open a file, never a path from chat or metadata.
function radioStream(track, signal) {
  const file = tracks.get(track);
  if (!file) throw new Error('Unknown radio track.');
  return fs.createReadStream(file, { signal });
}

module.exports = { RadioLibrary, radioTrack, radioStream };
