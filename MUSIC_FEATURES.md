# Music and assistant features

After pulling the branch and installing dependencies, run `npm run deploy` once to register the new slash commands, then `pm2 restart discordbot --update-env`.

- `/play` and music channel messages: a YouTube Mix link (`list=RD...` or `UL...`) queues the available Mix entries once, starting with the selected video unless shuffled. This is a snapshot, not continuous radio; it can differ from your personal Mix. The fallback playlist lookup requests up to 100 entries. For one video, send just `https://www.youtube.com/watch?v=VIDEO_ID`.
- `/music alternatives`: choose another YouTube audio version for the current song. Only the user who opened the menu can select, and they must be in the bot's voice channel.
- `/library favorite`, `favorites`, `unfavorite`: manage your favorite songs.
- `/library save`, `playlists`, `load`, `delete`: manage personal playlists. A playlist stores up to 25 songs.
- `/library history`: see recently played songs in this server.
- `/library resume`: manually restore the queue saved before a restart. The bot never auto-joins voice on startup.
- `/dj start mood:<text>`, `stop`, `status`: keep playing fresh music for a mood. Smart DJ stops after three failed searches. `/music stop` also turns it off.
- `/assistant faq add`, `remove`, `list`: save official server FAQ answers. Adding or removing requires **Manage Server**.
- `/assistant ask`, `music`: ask a question grounded in the saved FAQ or give a natural-language music request.
- `/assistant summarize`, `triage`: analyze up to 50 recent user messages in a ticket channel. These commands require **Manage Channels**.

The library is stored in `data/music-library.json` and ignored by Git. Back up this file before replacing the VPS or its disk. Restarting the bot does not enable Smart DJ again automatically.

## AI provider

Choose one provider in the bot's private `.env`. For Gemini, create a fresh key in [Google AI Studio](https://aistudio.google.com/apikey). Never post the key in chat, add it to Git or reuse a key that was shared. Fill in the empty value only on the host.

```dotenv
AI_PROVIDER=gemini
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_API_KEY=
MENTION_AI_ENABLED=true
```

Existing installations default to `AI_PROVIDER=openai`, using `OPENAI_API_KEY` and optionally `OPENAI_MODEL` (default: `gpt-5.6-luna`). A missing key disables AI. No requests fall back to the other provider.

After updating the code, run `npm run deploy` once to register `/assistant status`, then `pm2 restart discordbot --update-env`. The private status response shows the configured model, the version reported by the last successful API response since startup, and this server's local request count. Status never calls the API. "Configured" means a key is present, not that it is valid. Use `/assistant ask` with a non-sensitive question to test it, then check status again.

AI calls are limited to explicit `/assistant` commands unless the mention option below is enabled. Questions, FAQs and any staff-requested ticket summaries or triage are processed by the selected provider. Do not submit private data. [Gemini free-tier data use and pricing](https://ai.google.dev/gemini-api/docs/pricing) differ from paid plans.

AI calls have a 30-second per-user cooldown, one concurrent call per server, and an in-memory limit of 60 requests per server per UTC day. Restarting the bot resets that in-memory limit. Provider quotas and billing are separate.

## Bot calls and mood radio

Try `@Hoshi có quyền admin không?`, `@Hoshi ai trong voice?` or `@Hoshi ai onl?`. Hoshi answers these locally, without sending a roster to the AI provider. A voice chat shows its own room. Elsewhere the voice list is limited to public rooms visible to the caller and bot. Presence answers use cached members of the current channel only and exclude bots and offline/invisible accounts. Counts may be incomplete. Enable Presence Intent in the Discord Developer Portal before setting `DISCORD_PRESENCE_ENABLED=true` and restarting. This is optional and independent of Administrator permissions.

Mention the bot, reply to a bot message, type its display name followed by "ơi", or use `m help`. Calls take priority over song requests. Greetings, controls, queue questions and exact FAQ matches work locally. Optionally set `MENTION_AI_ENABLED=true` with an API key and an available model to send an unrecognized, addressed question (up to 1,000 characters, no chat history) to the assistant. Answers are public in the original channel.

Radio reads **text in the voice channel**, not microphone audio. Default: `1588185471895347290`, override with `RADIO_CHANNEL_ID`. Enable Message Content Intent and grant View Channel, Send Messages, Embed Links, Connect and Speak. This feature needs a working FFmpeg binary, no new slash commands.

1. In that voice chat, a member with Manage Server attaches one authorized MP3, WAV, OGG or FLAC (up to 25 MiB) with the message `radio add chill`. Repeat for each track. Alternatively put files under `data/radio/<guild-id>/<mood>/` on the host. The library starts empty. It is ignored by Git; back it up separately.
2. Join that voice channel. Type `radio chill` or describe your mood: "mình mệt quá" (chill), "cần tập trung" (focus), "hôm nay hơi buồn" (sad), "quẩy lên" (energy), "vui quá" (happy), "buồn ngủ" (sleep). Matching is local and accent-insensitive. Implicit changes are limited to one per minute. Use `radio status` to check the selected mood.
3. Radio rotates local tracks after queued requests finish. Mood changes apply to the next radio track. Smart DJ and radio are mutually exclusive. Radio stops when nobody is listening; it does not auto-join on startup. `radio stop` stops radio but preserves manual requests. To re-enable automatic mood detection after a manual stop, explicitly request a mood again.

Run `node --test test/moodRadio.test.js` for offline tests. Set `FFMPEG_BIN` to a working executable to also decode the test WAV.

## Community cards and rewards

Install the updated dependencies (`npm install`), register commands with `npm run deploy`, then restart the bot (`pm2 restart discordbot --update-env`). The image renderer uses `sharp` and will fall back to text for team and welcome cards if an image cannot be generated.

- `/team create` now posts a live image poster with avatar slots and a READY state when full. Join/leave/cancel buttons still work; members earn one-time XP for hosting or joining each team.
- `/profile [user]` shows a shareable level card with activity, equipped title and frame, and earned badges.
- `/daily` grants XP once per Vietnam calendar day, with streak bonuses. `/quests` shows badge challenges; `/cosmetic frame` and `/cosmetic title` equip unlocked styles.
- `/season board` shows this week's leaderboard and `/season recap` shows last week's card. Staff can use `/season set channel:#recaps` to post a recap automatically once a new week begins, or `/season off` to stop. Empty weeks are skipped. Team activity, daily claims, and up to two hours of voice participation per day contribute XP. Voice time is credited on leaving a voice channel after at least ten minutes; an interrupted bot process cannot credit an unfinished session.
- Staff with **Manage Server** can use `/welcome set channel:#welcome`, `/welcome preview`, and `/welcome off`. Use `/welcome role_add role:<role>` for up to five self-select roles, `/welcome role_remove` to remove one, and `/welcome roles` to inspect them. The bot needs **Manage Roles** and its highest role must be above each offered role. Privileged and managed roles are blocked.

Community progress and welcome settings are stored in `data/community.json` (ignored by Git). Back this file up with the other `data/` files before replacing the VPS. All current cards are generated locally; no image or activity data is sent to an AI service.

On Linux x64/arm64, the bot uses the standalone `yt-dlp_linux` release in `data/bin/` instead of the Python-dependent zipimport build. This avoids breaking playback when yt-dlp raises its minimum Python version. The extractor updates this binary when the bot starts and periodically afterward. Keep outbound access to GitHub releases available, or provide a compatible binary via `YOUTUBE_DL_DIR` and `YOUTUBE_DL_FILENAME`.
