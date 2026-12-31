const { PermissionFlagsBits } = require('discord.js');
const { normalizeText } = require('./autoReply');
const { musicNodeOptions } = require('./musicRequest');
const { getAudioPreset } = require('./musicAudio');
const { RadioLibrary, radioTrack } = require('./radioLibrary');

const RADIO_CHANNEL_ID = process.env.RADIO_CHANNEL_ID || '1588185471895347290';
const MOODS = {
  sleep: /\b(buon ngu|de ngu|di ngu|mat ngu|sleep|ngu ngon)\b/,
  focus: /\b(tap trung|hoc bai|on thi|lam viec|focus|study)\b/,
  sad: /\b(buon|chan|co don|that tinh|tam trang|nho nguoi yeu|sad)\b/,
  energy: /\b(quay|sung|soi dong|nang luong|edm|gym|energy)\b/,
  happy: /\b(vui|hanh phuc|phan khoi|happy)\b/,
  chill: /\b(chill|lo fi|lofi|thu gian|met|stress|nhe nhang|binh yen)\b/,
};
const MOOD_LIST = Object.keys(MOODS).join(', ');
const PERSONAL = /^(?:(?:hom nay|gio|dang|minh|toi|tui|tao|to|em|hoi|rat|can|muon|thay|cam thay) )+/;

function radioIntent(content, addressed = false) {
  const text = normalizeText(content).replace(/^m /, '');
  if (/^(?:tat radio|dung radio|radio (?:off|stop|tat|dung))$/.test(text)) return { action: 'stop' };
  if (/^(?:radio|radio status|radio info|radio mood)$/.test(text)) return { action: 'status' };
  const add = /^radio (?:add|them)(?: |$)/.test(text);
  if (!add && /\b(khong|dung|khoi|chang|het|chua|not|no)\b/.test(text.replace(/ duoc khong$/, ''))) return null;
  const explicit = addressed || /\b(radio|mo nhac|phat nhac|bat nhac|nghe nhac|doi mood)\b/.test(text);
  const phrase = explicit ? text : text.replace(PERSONAL, '');
  const mood = Object.keys(MOODS).find(key => {
    const match = MOODS[key].exec(phrase);
    return match && (explicit || match.index === 0);
  });
  if (add) return { action: 'add', mood };
  if (!mood) return /^(?:radio |mo radio|bat radio)/.test(text) ? { action: 'status' } : null;
  return { action: 'play', mood, explicit };
}

function listeners(channel) {
  return channel.members.some(member => !member.user.bot);
}

class MoodRadio {
  constructor(client, library = new RadioLibrary()) {
    this.client = client;
    this.library = library;
    this.session = null;
    this.pending = null;
    this.nextAuto = 0;
    this.manualOff = false;
  }

  turnOff(guildId) {
    if (this.stop(guildId)) this.manualOff = true;
  }

  stop(guildId, endTrack = false) {
    const cancelling = this.pending?.guildId === guildId;
    if (cancelling) this.pending = null;
    if (this.session?.channel.guild.id !== guildId) return cancelling;
    this.session = null;
    const queue = this.client.player.nodes.get(guildId);
    if (endTrack && queue?.currentTrack?.source === 'radio') {
      if (queue.isEmpty()) queue.delete();
      else queue.node.skip();
    }
    return true;
  }

  voiceChanged(oldState, newState) {
    if (!this.session || oldState.channelId !== RADIO_CHANNEL_ID || newState.channelId === RADIO_CHANNEL_ID) return;
    if (oldState.id === this.client.user.id || !listeners(this.session.channel)) {
      this.stop(oldState.guild.id, true);
    }
  }

  async handle(message, call) {
    const inRadio = message.channelId === RADIO_CHANNEL_ID;
    if (!inRadio && (call === null || !/\bradio\b/.test(normalizeText(call)))) return false;
    const intent = radioIntent(call ?? message.content, call !== null);
    if (!intent) return false;
    const send = async content => {
      await message.reply({ content, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    };
    if (!inRadio) {
      if (!message.guild?.channels.cache.has(RADIO_CHANNEL_ID)) return false;
      return send(`Bạn vào <#${RADIO_CHANNEL_ID}> rồi nhắn mood ngay trong chat của kênh voice nhé.`);
    }
    const { action, mood } = intent;
    const { channel, guildId } = message;
    if (action === 'add') {
      if (!message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
        return send('Chỉ người có quyền Quản lý máy chủ mới được thêm nhạc.');
      }
      const attachment = message.attachments?.first();
      if (!mood || !attachment) return send(`Gửi kèm một tệp và ghi \`radio add chill\`. Mood: ${MOOD_LIST}.`);
      try {
        await this.library.add(guildId, mood, attachment);
        this.nextAuto = 0;
        return send(`Đã thêm một bài vào radio **${mood}**.`);
      } catch {
        return send('Không lưu được tệp. Hãy gửi MP3, WAV, OGG hoặc FLAC hợp lệ, tối đa 25 MiB.');
      }
    }
    if (action === 'status') {
      const status = this.session ? `Mood: **${this.session.mood}**.` : 'Radio đang tắt.';
      return send(`${status} Nhắn \`radio chill\` để bật, \`radio stop\` để tắt. Mood: ${MOOD_LIST}.`);
    }
    if (message.member?.voice?.channelId !== RADIO_CHANNEL_ID) {
      return intent.explicit || action === 'stop' ? send('Bạn cần vào kênh voice này trước nhé.') : true;
    }
    if (action === 'stop') {
      this.stop(guildId, true);
      this.manualOff = true;
      return send('Đã tắt radio. Nhắn `radio chill` hoặc gọi mình kèm mood để bật lại.');
    }
    if (!intent.explicit && (this.manualOff || Date.now() < this.nextAuto || mood === this.session?.mood)) return true;
    if (this.pending || this.session?.busy) return intent.explicit ? send('Radio đang chuyển bài, thử lại sau vài giây nhé.') : true;
    const request = { guildId };
    this.pending = request;
    this.nextAuto = Date.now() + 60_000;
    try {
      const files = await this.library.files(guildId, mood);
      if (this.pending !== request) return true;
      if (!files.length) {
        return send(`Radio **${mood}** chưa có bài. Quản trị viên có thể gửi tệp nhạc kèm \`radio add ${mood}\` ngay tại đây.`);
      }
      const queue = this.client.player.nodes.get(guildId);
      const botChannel = channel.guild.members.me?.voice?.channelId;
      if ((botChannel && botChannel !== channel.id) || (queue?.channel && queue.channel.id !== channel.id)) {
        return send('Mình đang ở kênh voice khác. Hãy kết thúc phiên đó trước nhé.');
      }
      if (this.client.smartDj.status(guildId)) return send('Smart DJ đang bật. Dùng `/dj stop` trước khi mở radio.');
      if (message.member.voice.channelId !== channel.id || !listeners(channel)) return true;
      if (this.session?.mood === mood) return send(`Radio **${mood}** đã bật.`);
      this.manualOff = false;
      this.session = { channel, mood, requester: message.author, files, recent: [] };
      if (queue && (queue.currentTrack || !queue.isEmpty())) {
        return send(`Radio **${mood}** sẽ phát sau hàng chờ hiện tại.`);
      }
      if (await this.refill(channel.guild)) return send(`Đã bật radio **${mood}**. Nhắn \`radio stop\` để tắt.`);
      return true;
    } catch (error) {
      console.warn('[Radio]', error.message);
      return send('Không mở được thư viện radio.');
    } finally {
      if (this.pending === request) this.pending = null;
    }
  }

  async refill(guild) {
    const state = this.session;
    if (!state || guild.id !== state.channel.guild.id) return false;
    const queue = this.client.player.nodes.get(guild.id);
    if (state.busy || queue?.currentTrack || (queue && !queue.isEmpty())) return false;
    const botChannel = guild.members.me?.voice?.channelId;
    if (!listeners(state.channel) || (queue?.channel && queue.channel.id !== state.channel.id)
        || (botChannel && botChannel !== state.channel.id)) {
      this.stop(guild.id);
      return false;
    }
    state.busy = true;
    try {
      // Guard against broken or very short files triggering a fast refill loop.
      const now = Date.now();
      state.recent = state.recent.filter(time => now - time < 10_000);
      if (state.recent.length >= 3) throw new Error('Too many radio restarts.');
      state.recent.push(now);
      if (!state.files.length) state.files = await this.library.files(guild.id, state.mood);
      if (this.session !== state || queue?.currentTrack || (queue && !queue.isEmpty())) return false;
      if (!state.files.length) throw new Error('No audio files.');
      const choices = state.files.length > 1 ? state.files.filter(file => file !== state.last) : state.files;
      const file = choices[Math.floor(Math.random() * choices.length)];
      state.files.splice(state.files.indexOf(file), 1);
      state.last = file;
      const track = radioTrack(this.client.player, state.requester, state.mood, file);
      await this.client.player.play(state.channel, track, {
        requestedBy: state.requester,
        nodeOptions: musicNodeOptions(state.channel, state.requester, getAudioPreset(queue)),
      });
      if (this.session !== state) {
        const current = this.client.player.nodes.get(guild.id);
        if (current?.currentTrack === track) {
          if (current.isEmpty()) current.delete();
          else current.node.skip();
        }
        return false;
      }
      return true;
    } catch (error) {
      if (this.session === state) {
        this.stop(guild.id);
        console.warn('[Radio]', error.message);
        await state.channel.send('Radio đã dừng. Kiểm tra tệp âm thanh và quyền vào voice, rồi thử lại.').catch(() => {});
      }
      return false;
    } finally {
      state.busy = false;
    }
  }
}

module.exports = { MoodRadio, RADIO_CHANNEL_ID, radioIntent };
