const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  EmbedBuilder,
} = require('discord.js');
const { QueueRepeatMode } = require('discord-player');
const { playbackSourceLabel } = require('./smartMusicBridge');
const { platformLabel } = require('./musicSource');
const { trackTitle, truncate } = require('./musicPresence');
const { AUDIO_PRESETS, getAudioPreset } = require('./musicAudio');

const COLORS = {
  danger: 0xED4245,
  neutral: 0x5865F2,
  spotify: 0x1DB954,
  soundcloud: 0xFF5500,
  success: 0x57F287,
  youtube: 0xFF0033,
};

function sourceColor(source) {
  return COLORS[source] || COLORS.neutral;
}

function sourceIcon(source) {
  return {
    apple_music: '🍎',
    direct: '🔗',
    soundcloud: '☁️',
    spotify: '🟢',
    youtube: '🔴',
  }[source] || '🎵';
}

function requesterLabel(track) {
  const user = track?.requestedBy;
  return user?.id ? `<@${user.id}>` : user?.username || 'Không rõ';
}

function queueSize(queue) {
  return queue?.tracks?.size ?? queue?.tracks?.toArray?.().length ?? 0;
}

function musicControls() {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music:pause-resume')
      .setEmoji('⏯️')
      .setLabel('Pause / Resume')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music:skip')
      .setEmoji('⏭️')
      .setLabel('Skip')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music:queue')
      .setEmoji('📜')
      .setLabel('Queue')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music:stop')
      .setEmoji('⏹️')
      .setLabel('Stop')
      .setStyle(ButtonStyle.Danger),
  )];
}

function progressLine(queue) {
  if (queue?.currentTrack?.source === 'radio') return `Radio • **${queue.currentTrack.metadata.mood}**`;
  const timestamp = queue?.node?.getTimestamp?.();
  const bar = queue?.node?.createProgressBar?.({ length: 16, indicator: '●', leftChar: '▬', rightChar: '▬' });
  if (!timestamp) return '`Live / không rõ thời lượng`';
  return `${bar || '▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬'}\n\`${timestamp.current.label} / ${timestamp.total.label}\``;
}

function nowPlayingEmbed(queue, track) {
  const source = track?.source || 'unknown';
  const audioTrack = track?.bridgedTrack || track;
  return new EmbedBuilder()
    .setColor(COLORS.success)
    .setAuthor({ name: 'NOW PLAYING  •  hoshi ♡' })
    .setTitle(truncate(trackTitle(track), 250))
    .setURL(track.url || null)
    .setDescription(progressLine(queue))
    .addFields(
      { name: '🎧 Yêu cầu bởi', value: requesterLabel(track), inline: true },
      { name: '🔊 Âm lượng', value: `\`${queue.node.volume}%\``, inline: true },
      { name: '📜 Tiếp theo', value: `\`${queueSize(queue)} bài\``, inline: true },
      { name: 'Audio source', value: audioTrack?.url ? `[${playbackSourceLabel(track)}](${audioTrack.url})` : playbackSourceLabel(track), inline: false },
    )
    .setFooter({ text: `${sourceIcon(source)} ${playbackSourceLabel(track)}  •  /music để điều khiển` })
    .setThumbnail(track.thumbnail || null)
    .setTimestamp();
}

function alternativesMenu(sessionId, candidates) {
  return [new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`music:alternative:${sessionId}`)
      .setPlaceholder('Choose the correct audio version')
      .addOptions(candidates.map((track, index) => ({
        label: truncate(track.cleanTitle || track.title || 'Unknown', 100),
        description: truncate(`${track.author || 'Unknown artist'} • ${track.duration || 'Unknown length'}`, 100),
        value: String(index),
      })))
  )];
}

function addedToQueueEmbed({
  collection,
  notice,
  playbackDescription,
  requester,
  resolvedInput,
  shouldShuffle,
  track,
  trackCount,
}) {
  const isCollection = Boolean(collection);
  const source = resolvedInput.platform;
  const itemTitle = isCollection ? collection.title : trackTitle(track);
  const itemUrl = isCollection ? collection.url : track.url;
  const typeLabel = isCollection
    ? collection.type === 'album' ? 'ALBUM ĐÃ THÊM' : 'PLAYLIST ĐÃ THÊM'
    : 'ĐÃ THÊM VÀO HÀNG CHỜ';

  return new EmbedBuilder()
    .setColor(sourceColor(source))
    .setAuthor({ name: `${sourceIcon(source)} ${typeLabel}${shouldShuffle ? '  •  SHUFFLED' : ''}` })
    .setTitle(truncate(itemTitle, 250))
    .setURL(itemUrl)
    .setDescription(notice ? `> ${notice}` : `> ${playbackDescription}`)
    .addFields(
      {
        name: isCollection ? '🎼 Số bài' : '⏱️ Thời lượng',
        value: isCollection ? `\`${trackCount}\`` : `\`${track.duration || 'Không rõ'}\``,
        inline: true,
      },
      { name: '🌐 Nguồn', value: `\`${platformLabel(source)}\``, inline: true },
      { name: '👤 Người thêm', value: `<@${requester.id}>`, inline: true },
    )
    .setFooter({ text: shouldShuffle ? 'Thứ tự đã được xáo trộn' : 'hoshi ♡ • âm lượng mặc định 55%' })
    .setThumbnail((isCollection ? collection.thumbnail : track.thumbnail) || null)
    .setTimestamp();
}

function musicRequestEmbed({ requester, resolvedInput, searchResult, shouldShuffle = false, track }) {
  const sourceName = platformLabel(resolvedInput.platform);
  const trackCount = searchResult?.playlist?.tracks?.length || searchResult?.tracks?.length || 1;
  let notice = null;
  if (resolvedInput.isMix) {
    notice = trackCount > 1
      ? `Đã thêm **${trackCount} bài** từ YouTube Mix. Danh sách có thể khác trên tài khoản của bạn.`
      : 'YouTube chỉ trả về 1 bài khả dụng cho Mix này. Thử gửi link playlist đã lưu.';
  }
  return addedToQueueEmbed({
    collection: searchResult?.playlist,
    notice,
    playbackDescription: resolvedInput.directAudio
      ? `Phát audio trực tiếp từ ${sourceName}`
      : `Danh mục ${sourceName}; từng bài được đối chiếu với audio YouTube phù hợp nhất`,
    requester,
    resolvedInput,
    shouldShuffle,
    track,
    trackCount,
  });
}

function loopLabel(queue) {
  return queue.repeatMode === QueueRepeatMode.TRACK ? 'Track' : 'Off';
}

function shuffleLabel(queue) {
  return queue.isShuffling ? 'On' : 'Off';
}

function trackLine(track, index) {
  const title = truncate(trackTitle(track).replace(/[\[\]]/g, ''), 60);
  const duration = track.duration || '??:??';
  return `\`${String(index + 1).padStart(2, '0')}\`  [${title}](${track.url})  \`${duration}\``;
}

function queueEmbed(queue) {
  const tracks = queue.tracks.toArray();
  const current = queue.currentTrack;
  const list = tracks.slice(0, 10).map(trackLine).join('\n') || '_Hàng chờ đang trống._';
  const source = current?.source || 'neutral';
  const preset = getAudioPreset(queue);
  const presetLabel = preset === AUDIO_PRESETS.BALANCED ? 'Balanced' : 'Natural';
  const pending = current && queue.metadata?.activeAudioPreset
    && queue.metadata.activeAudioPreset !== preset;

  return new EmbedBuilder()
    .setColor(sourceColor(source))
    .setAuthor({ name: 'hoshi ♡  •  QUEUE' })
    .setTitle(current ? truncate(trackTitle(current), 250) : 'Không có bài đang phát')
    .setURL(current?.url || null)
    .setDescription(current ? progressLine(queue) : '_Dùng `/play` để thêm nhạc._')
    .addFields(
      { name: '🔊 Volume', value: `\`${queue.node.volume}%\``, inline: true },
      { name: '🔁 Loop', value: `\`${loopLabel(queue)}\``, inline: true },
      { name: '🔀 Shuffle', value: `\`${shuffleLabel(queue)}\``, inline: true },
      { name: '🎚️ Sound', value: `\`${presetLabel}${pending ? ' (next track)' : ''}\``, inline: true },
      { name: `UP NEXT  •  ${tracks.length} TRACKS`, value: list, inline: false },
    )
    .setFooter({ text: tracks.length > 10 ? `Đang hiển thị 10/${tracks.length} bài` : 'hoshi ♡ • /music skip | pause | stop' })
    .setThumbnail(current?.thumbnail || null)
    .setTimestamp();
}

function statusEmbed(title, description, color = COLORS.neutral) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: 'hoshi ♡' })
    .setTimestamp();
}

module.exports = {
  COLORS,
  addedToQueueEmbed,
  alternativesMenu,
  musicRequestEmbed,
  musicControls,
  nowPlayingEmbed,
  progressLine,
  queueEmbed,
  requesterLabel,
  sourceColor,
  sourceIcon,
  statusEmbed,
};
