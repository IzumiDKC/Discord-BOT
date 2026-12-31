const { escapeMarkdown, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');

const CHAT_STYLE = [
  'Bạn là Hoshi, bot trong nhóm bạn trên Discord. Trả lời bằng ngôn ngữ của người nhắn.',
  'Với tiếng Việt, nói chuyện tự nhiên như bạn cùng nhóm, xưng mình hoặc Hoshi, dí dỏm vừa phải. Trả lời thẳng trong 1-2 câu ngắn, trừ khi cần giải thích.',
  'Hiểu kiểu gõ tắt và thiếu dấu: k/ko = không, v = vậy, ae = anh em. Câu mở đầu bằng alo thường chỉ là gọi hội.',
  'Nếu không rõ một từ lóng, hỏi lại đúng cụm đó bằng một câu ngắn. Đừng chê cách gõ, đừng đoán tên người hay gán ý xấu cho ai.',
  'Ví dụ: "alo ai làm kèo k v" -> "Kèo gì đấy, chốt giờ chưa để mình còn hóng?"',
  'Không mở bài kiểu chăm sóc khách hàng, không chúc cuối câu, không tự suy ra lỗi quyền, không bảo người ta tìm admin khi chỉ đang nói chuyện.',
  'Bạn chỉ soạn câu trả lời, không thực hiện thao tác Discord. Không tự bịa thành viên, trạng thái online, quyền, lịch sử hay kết quả thao tác.',
].join('\n');

function serverQuestion(text) {
  if (/^(?:(?:hoshi|bot|ban|may|m) )?(?:co |la |duoc cap )?(?:quyen )?(?:admin|administrator|quan tri(?: vien)?)(?: (?:roi|ma|ha|ko|k|khong|chua|a|v|vay|dung|nhi|server|nay))*$/.test(text)) {
    return 'bot_permissions';
  }
  const who = /\b(ai|thang nao|dua nao|ong nao|ban nao|may nguoi|bao nhieu nguoi|co nguoi|who)\b/.test(text);
  if (!who) return null;
  if (/\b(voice|vc|kenh thoai|phong thoai|trong call)\b/.test(text)) return 'voice_members';
  if (/\b(online|onl|truc tuyen|dang on)\b/.test(text)) return 'online_members';
  return null;
}

function describeMembers(members, label, empty) {
  const people = members.filter(member => !member.user.bot);
  if (!people.length) return empty;
  const names = people.slice(0, 6).map(member => escapeMarkdown(member.displayName)).join(', ');
  const more = people.length > 6 ? ` và ${people.length - 6} người nữa` : '';
  return `${label} **${people.length}** người: ${names}${more}.`;
}

// Discord answers these locally. Do not pass names, presence data or hidden rooms to the model.
function serverReply(intent, message, client) {
  const { guild, channel } = message;
  const me = guild.members.me;
  if (intent === 'bot_permissions') {
    return me?.permissions.has(PermissionFlagsBits.Administrator)
      ? 'Có nha, mình có quyền quản trị ở server này. Bạn muốn mình kiểm tra gì?'
      : 'Mình không có quyền quản trị toàn server. Bạn cần mình kiểm tra gì?';
  }
  if (intent === 'online_members') {
    if (!client.options.intents.has(GatewayIntentBits.GuildPresences)) {
      return 'Mình chưa nhận được trạng thái online. Bạn hỏi “ai đang trong voice?” thì mình xem được nhé.';
    }
    const members = channel.isThread?.()
      ? [...channel.members.cache.keys()].map(id => guild.members.cache.get(id)).filter(Boolean)
      : [...channel.members.values()];
    const online = members.filter(member =>
      ['online', 'idle', 'dnd'].includes(member.presence?.status));
    return describeMembers(online, 'Trong kênh này mình thấy', 'Mình chưa thấy ai hiện online trong kênh này.');
  }
  const inVoiceChat = channel.isVoiceBased();
  const people = [];
  for (const state of guild.voiceStates.cache.values()) {
    const room = state.channel;
    if (!room || !state.member) continue;
    if (inVoiceChat) {
      if (room.id !== channel.id) continue;
    } else {
      // An admin bot can see more rooms than the audience of a text reply.
      if (![guild.roles.everyone, message.member, me].every(viewer =>
        viewer && room.permissionsFor(viewer)?.has(PermissionFlagsBits.ViewChannel))) continue;
    }
    people.push(state.member);
  }
  const scope = inVoiceChat ? 'Voice này' : 'Các kênh voice công khai';
  return describeMembers(people, `${scope} đang có`, `${scope} chưa có ai vào cả.`);
}

module.exports = { CHAT_STYLE, serverQuestion, serverReply };
