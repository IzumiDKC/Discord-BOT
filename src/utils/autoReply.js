const { EmbedBuilder } = require('discord.js');
const { trackTitle } = require('./musicPresence');
const { serverQuestion, serverReply } = require('./hoshiChat');

const COOLDOWN_MS = 8_000;
const cooldowns = new Map();

function normalizeText(value) {
  return String(value || '')
    .replace(/[đĐ]/g, match => match === 'Đ' ? 'D' : 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/<@!?\d+>/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// null means ordinary conversation; an empty string is a direct call without a question.
function botCall(message, client) {
  const user = client.user || message.client?.user;
  const text = message.content?.trim() || '';
  if (!text) return null;
  if (user?.id && (message.mentions?.users?.has?.(user.id)
    || message.mentions?.repliedUser?.id === user.id
    || text.includes(`<@${user.id}>`) || text.includes(`<@!${user.id}>`))) {
    return text.replaceAll(`<@${user.id}>`, '').replaceAll(`<@!${user.id}>`, '').trim();
  }
  const normal = normalizeText(text);
  if (/^m(?: |$)/.test(normal)) return text;
  for (const name of [message.guild?.members?.me?.displayName, user?.username]) {
    const alias = normalizeText(name);
    if (!alias) continue;
    if (normal === alias) return '';
    if (normal === `${alias} oi` || normal.startsWith(`${alias} oi `)) {
      return text.replace(/^.*?\s(?:ơi|oi)(?=$|[\s,!:?.])[,!:?.\s]*/iu, '');
    }
  }
  return null;
}

function detectIntent(content, addressed = false) {
  const normalized = normalizeText(content);
  const wordCount = normalized ? normalized.split(' ').length : 0;
  const prefixed = normalized === 'm' || normalized.startsWith('m ');
  const command = prefixed ? normalized.slice(1).trim() : '';

  if (prefixed) {
    if (!command || /^(help|h|tro giup|huong dan)$/.test(command)) return 'help';
    if (/^(now|np|status|dang phat)$/.test(command)) return 'now_playing';
    if (/^(queue|q|hang cho)$/.test(command)) return 'queue';
    if (/^(play|p|music|nhac)$/.test(command)) return 'music_help';
    if (/^(controls?|c|skip|pause|resume|stop|volume|loop|shuffle)$/.test(command)) return 'controls';
    if (/^(hi|hello|chao|xin chao)$/.test(command)) return 'greeting';
    if (/^(who|info|ban la ai)$/.test(command)) return 'identity';
    if (/^(thanks?|thank you|cam on)$/.test(command)) return 'thanks';
  }

  if (/\b(dang phat bai gi|bai gi dang phat|nhac gi day|now playing|what is playing|what s playing)\b/.test(normalized)) return 'now_playing';
  if (/\b(hang cho|danh sach nhac|music queue|queue nhac|con bao nhieu bai)\b/.test(normalized)) return 'queue';
  if (/\b(cach phat nhac|mo nhac|phat nhac|lenh nhac|play music|music help)\b/.test(normalized)) return 'music_help';
  if (/\b(skip|bo qua|pause|tam dung|resume|tiep tuc|volume|am luong|loop|lap lai|shuffle|xao tron)\b/.test(normalized) && addressed) return 'controls';
  if (/\b(bot lam gi|lam duoc gi|huong dan|tro giup|help|danh sach lenh|lenh gi)\b/.test(normalized) && (addressed || wordCount <= 3)) return 'help';
  if (/\b(ten gi|ban la ai|m la ai|who are you)\b/.test(normalized) && addressed) return 'identity';
  if (/^(xin chao|chao|hello|hi|hey|alo)$/.test(normalized)) return 'greeting';
  if (/\b(cam on|thanks|thank you|tks)\b/.test(normalized) && addressed) return 'thanks';
  return addressed ? 'fallback' : null;
}

function currentQueue(message, client) {
  return message.guildId ? client.player?.nodes?.get(message.guildId) : null;
}

function responseFor(intent, message, client) {
  const queue = currentQueue(message, client);
  const current = queue?.currentTrack;
  const label = current?.url ? `[${trackTitle(current)}](${current.url})` : trackTitle(current);

  switch (intent) {
    case 'now_playing':
      return current
        ? {
            title: '🎵 Đang phát',
            description: `**${label}**\nCòn **${queue.tracks.size} bài** trong hàng chờ • âm lượng **${queue.node.volume}%**.`,
          }
        : { title: '🌙 Đang yên tĩnh', description: 'Hiện chưa có nhạc. Vào voice rồi dùng `/play` nhé.' };
    case 'queue':
      return current
        ? { title: '📜 Hàng chờ', description: `Đang phát **${trackTitle(current)}**, phía sau còn **${queue.tracks.size} bài**. Dùng \`/music queue\` để xem chi tiết.` }
        : { title: '📭 Hàng chờ trống', description: 'Dùng `/play query:<tên bài hoặc link>` để bắt đầu.' };
    case 'music_help':
      return {
        title: '🎧 Phát nhạc',
        description: 'Vào một kênh voice rồi dùng `/play`. Mình nhận **tên bài**, link **YouTube**, **Spotify album/playlist** và **SoundCloud**.\n\nĐiều khiển bằng `/music` hoặc các nút dưới thẻ Now Playing.',
      };
    case 'controls':
      return {
        title: '🎛️ Điều khiển nhạc',
        description: '`/music skip` • `/music pause` • `/music resume`\n`/music volume` • `/music loop` • `/music shuffle` • `/music stop`',
      };
    case 'help':
      return {
        title: '✨ Mình có thể giúp gì?',
        description: '**Cú pháp nhanh:** `m now` • `m queue` • `m play` • `m controls`\n\n🎵 `/play` và `/music` — phát, xếp hàng và điều khiển nhạc\n🎮 `/team` — tìm đồng đội chơi game\n🎫 `/ticket` — hỗ trợ ticket\n📡 `/ping` — kiểm tra độ trễ\nℹ️ `/info` — thông tin bot',
      };
    case 'identity':
      return { title: client.user?.username || 'Hoshi', description: 'Mình là bot âm nhạc và tiện ích của server. Gõ `m help` hoặc mention mình khi cần nhé.' };
    default:
      return null;
  }
}

function createAutoReply(message, client, now = Date.now(), call = botCall(message, client)) {
  if (!message.content || message.author.bot || message.webhookId) return null;

  const normalized = normalizeText(call ?? message.content);
  const serverIntent = call !== null && message.guild && serverQuestion(normalized);
  const intent = serverIntent || (call !== null && (!normalized || normalized === 'oi')
    ? 'greeting' : detectIntent(normalized, call !== null));
  if (!intent) return null;

  const cooldownKey = `${message.guildId || 'dm'}:${message.author.id}`;
  const lastReply = cooldowns.get(cooldownKey) || 0;
  if (now - lastReply < COOLDOWN_MS) return null;
  if (cooldowns.size >= 500) {
    for (const [k, ts] of cooldowns) {
      if (now - ts >= COOLDOWN_MS) cooldowns.delete(k);
    }
    if (cooldowns.size >= 500) cooldowns.delete(cooldowns.keys().next().value);
  }
  cooldowns.set(cooldownKey, now);

  const plain = content => ({
    intent, payload: { content, allowedMentions: { parse: [], repliedUser: false } },
  });
  if (serverIntent) return plain(serverReply(serverIntent, message, client));
  if (intent === 'greeting') return plain(`Ơi, ${message.member?.displayName || message.author.username} gọi mình hả?`);
  if (intent === 'thanks') return plain('Có gì đâu, cứ gọi mình nhé!');
  const faq = intent === 'fallback' && message.guildId
    ? Object.values(client.musicLibrary?.faq?.(message.guildId) || {})
      .find(entry => normalizeText(entry.question) === normalized)
    : null;
  if (intent === 'fallback' && !faq) return plain('Mình chưa bắt được ý, nói rõ hơn chút được không?');
  const response = faq ? { title: 'FAQ', description: faq.answer } : responseFor(intent, message, client);
  if (!response) return null;

  return {
    intent: faq ? 'faq' : intent,
    payload: {
      embeds: [new EmbedBuilder()
        .setColor(0xF2A6C6)
        .setTitle(response.title)
        .setDescription(response.description)
        .setFooter({ text: `${client.user?.username || 'Hoshi'} • m help | m now | m queue` })],
      allowedMentions: { repliedUser: false, parse: [] },
    },
  };
}

function resetCooldowns() {
  cooldowns.clear();
}

module.exports = {
  botCall,
  COOLDOWN_MS,
  createAutoReply,
  detectIntent,
  normalizeText,
  resetCooldowns,
};
