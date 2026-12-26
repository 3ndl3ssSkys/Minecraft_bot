# Minecraft LLM Bot

A Minecraft Java Edition player that plays on its own and talks like a real person. It's built on **Mineflayer**, and its decisions come from a local LLM through **Ollama** (`qwen3:4b-instruct` fits a 6 GB card fully). Nothing goes to the cloud unless you ask it to.

> **New here?** On Windows, start with [START-HERE.md](START-HERE.md): exact commands, step by step, from an empty PC to the bot walking around your own test server.

## What it does

**Plays the game**
- **Survival:** explores, mines (strip mining at the right depths), crafts, smelts, farms food, builds shelters, sleeps, and keeps its gear and hotbar in order like a regular player.
- **Builds:** designs its own buildings from reusable pieces, fitted to the terrain and different every time.
- **Fights:** bows with ballistics, axe and sword combos, maces, potions, totems, pearls, mob tactics. Spears only for a bot that mains them, knows their tricks, or got curious and is teaching itself one, like real players. Plays PvP with you for fun (stops at 3 hearts and says gg), and plays PvP minigames with team awareness.
- **Moves like a person on mouse and keyboard:** human camera flicks and WASD, sprint-jumping, real parkour. Its skill shows: a Beginner fumbles, a Master is smooth.
- **Travels and finishes the game:** steers boats and its own saddled horse, builds a nether portal, mines ancient debris, follows eyes of ender to the stronghold, opens the end portal and fights the dragon.
- **Never stands around thinking:** while the model works on a decision, the body gets on with the best thing to do and only changes course if the answer says so.
- **Reflexes without the LLM**, 20 times a second: fall saves (water, blocks, boats, pearls, and clutches at higher levels), lava, drowning (surface, bubble columns, a door for air, a bucket), getting hit.

**Thinks for itself**
- **Goals on four levels** (overall → long-term → current → steps), set by you or made up by itself.
- **Its own judgment about requests:** it weighs who's asking and what it would rather do. It may do part of a job, forget one, or say no like a person would. Owners can add obedience on top.
- **Feelings, trust** (is this player safe?) and **liking** (do I enjoy them?), which change with what happens.
- **Common sense:** it won't craft a fourth crafting table, downgrade its tools, eat when full, or retry the same failure forever. It also picks up its stations before it leaves.
- **Memory:** long-term memories, chat history per player, lessons from mistakes, a mental map (home, bed, deaths, what it placed, where it saw trees, ores, water, animals and villages).
- **It reads the game while it plays:** what follows from breaking a block (lava behind it, a drop under its feet, gravel overhead), what kind of place it has walked into (a monster room, a mineshaft, a fortress), what the hour and its hunger mean, what is worth a few steps. All the time, while it moves, at its own knowledge level.
- **One life, if you want:** `mind.hardcore` makes it play to never die, at any level. A death ends the run.
- **An intelligence level** from Beginner to Impossible. Beginners learn as they play and can end up better than a Master.
- **Realistic senses:** it sees only what's in line of sight, hears footsteps and mining, gets suspicious and investigates. It needs F3 knowledge to use coordinates.
- **Expert-only knowledge:** at the top levels it understands redstone (simulates, optimises, designs and builds circuits), recognises farms and other contraptions, and can read up online (wiki and guides) on minigames, designs and strategies.

**Gets along with people**
- **A good guest:** no griefing of player builds, it respects private chests, and it follows reasonable server rules ("don't kill the villagers", "no building near spawn"). It leaves iron-farm zombies, pets and farms alone. The `anarchist` personality ignores rules.
- **Public networks:** reads scoreboards and menus, uses lobby items and menus, accepts your party invites, joins you, and stays quiet in public chat.
- **Plays the role you pick before it joins:** companion, helpful server member with its own life, neutral, rival, manhunt hunter or duel partner ([more](#how-it-plays-with-you-play)).
- **Lives with others:** labelled chests to take or borrow from, its own house or a room at yours, a base with the group. It remembers who lives where, who died where, and what it promised you for later.
- **Reads slang** and answers fast or takes its time, depending on the question.
- **Voice:** talk to it while you play and it answers out loud, through a browser page or **in game with Simple Voice Chat**. It can explain things while showing them ("show me how to make a furnace"). Speech can be fully local (Whisper + Kokoro).
- **A browser viewer:** see what it sees, its inventory and feelings; change its goals and tasks; circle things on screen to point them out.
- **Never** emojis, robot-speak or "As an AI…".

## Using it

On Windows, in Command Prompt, inside the bot folder:

1. **Set it up once** with `npm run setup`. It asks a few questions: your Minecraft name, the server, the bot's name, personality and level, and the model. It writes them to `config.local.json`. It also downloads and tests the model.
2. **Check everything** with `npm run doctor`. It checks Ollama, the model's speed (this step takes a minute) and the server.
3. **Start it**:

   | Command | What it does |
   | --- | --- |
   | `npm start` | the bot on its own |
   | `npm run play` | asks how it should play this time (companion, server, manhunt, pvp...), then starts it |
   | `npm run viewer` | the bot plus the browser page at http://localhost:3007: its view, inventory, feelings, goals, chat, pointing. The voice page is at http://localhost:3007/voice. |
   | `npm run voice-server` | optional, in a second window: local speech recognition and voice (Whisper + Kokoro, needs Python) |
   | `scripts\start-bot.bat` | keeps it running and restarts it if it crashes |

4. **Talk to it in game** like a person ("can you get me some iron?", "come here", "don't break that"). Say its name if other people are around. Owner commands start with `!`: `!status`, `!stop`, `!resume`, `!goal <text>`, `!goals`, `!emotion`, `!tasks`, `!set <setting> <value>`, `!help`. The full list is in [Commands](#commands).

To update it, run `git pull` and then `npm install`. Your `config.local.json` and the bot's memories in `data/` are never touched.

## Configuring it

- **`config.local.json`** holds your settings. `npm run setup` writes it, and you can edit it by hand. Anything in it overrides the defaults in `config.json` (don't edit that one; it's regenerated). Every option and its default is listed in `DEFAULT_CONFIG` at the top of `index.js`.
- **Without editing JSON:** `npm run set -- llm.fastModel qwen3:1.7b` writes one setting into `config.local.json` (it makes the section if it's missing and checks the name). `npm run set -- llm.fastModel` shows the current value; `--remove` goes back to the default. When the bot starts, it warns about any setting in your files it doesn't know, with a guess ("fastModel" isn't a setting; did you mean llm.fastModel?). It also says where a broken file is broken (line and column).
- **In game**, `!set <key> <value>` changes many settings live, and they're remembered until `!settings reset` ([Live settings](#commands)).
- **[CONFIGURING.md](CONFIGURING.md)** explains, with examples:
  - goals, feelings and personality (or the presets in `personalities/`: friendly, grumpy-miner, hype-builder, shy-explorer, anarchist);
  - intelligence level, chat style and reactions;
  - fighting and PvP, reflexes;
  - rules and manners, voice, voice chat, public networks and research.
- **Several bots or several servers**: `--profile <name>` gives a bot its own memories (`data/profiles/<name>/`), and `--server <name>` picks a server from `servers` in the config.

Environment variables also override the config, which is handy for scripts:
- connection: `MC_HOST`, `MC_PORT`, `MC_USERNAME`, `MC_AUTH`, `MC_VERSION`, `MC_PASSWORD`, `BOT_SERVER` (profile name);
- model: `OLLAMA_URL`, `OLLAMA_MODEL`;
- bot: `BOT_PERSONALITY`, `BOT_CHAT_MODE`, `BOT_INTELLIGENCE`;
- `BOT_DEBUG=1` for verbose logs.

## The other documents

| Document | For |
| --- | --- |
| [START-HERE.md](START-HERE.md) | first setup on Windows, with exact commands |
| [SETUP.md](SETUP.md) | everything else: hardware and models, friends' servers, online-mode servers (FastLogin), Bedrock accounts, running it all the time, voice from another PC |
| [CONFIGURING.md](CONFIGURING.md) | making the bot yours |
| this README | how each part works, every command and option, troubleshooting |
| [TRAINING.md](TRAINING.md) | getting a good, fast model: recording your own play, fine-tuning a small model, thinking time by situation |
| [HISTORY.md](HISTORY.md) | how it was built, request by request |
| [info-sources.md](info-sources.md) | every outside source used, and what was taken from each |
| [CLAUDE.md](CLAUDE.md) | design notes and lessons learned, for whoever works on the code |

```
Perception (every 2s) ──► state + feelings + relationships + memories ──► LLM ──► {thought, emotion, goal, action}
        ▲                                                                              │
        └──────── result fed back into the next prompt ◄──── ActionExecutor (one action at a time)
Reflexes (every tick, no LLM): falls, lava, drowning, hits
```

## Running it on your server computer

The bot runs alongside Ollama on any PC that can reach the Minecraft server; it can be the same machine as the server. The bot draws nothing on screen, so it needs no graphics card itself; the GPU is for the LLM.

### Windows

1. Install:
   - [Node.js 22 LTS](https://nodejs.org);
   - [Git](https://git-scm.com);
   - [Ollama](https://ollama.com/download);
   - an up-to-date NVIDIA driver.
2. Download the model (`npm run setup` can do this for you and sets it in `config.local.json`):
   ```bash
   ollama pull qwen3:4b-instruct
   ```
3. Recommended for 6 GB graphics cards: in **System Properties → Environment Variables**, add these user variables, then quit Ollama from the tray and start it again.
   - `OLLAMA_FLASH_ATTENTION` = `1`
   - `OLLAMA_KV_CACHE_TYPE` = `q8_0` (halves the memory the context uses)
   - `OLLAMA_KEEP_ALIVE` = `24h` (keeps the model loaded between calls)
4. Get the bot:
   ```bash
   git clone -b claude/confident-meitner-1ita5a https://github.com/3ndl3ssSkys/Minecraft_bot.git
   ```
   ```bash
   cd Minecraft_bot
   ```
   ```bash
   npm install
   ```
5. Edit `config.json`:
   - `server` — use `127.0.0.1` if the Minecraft server runs on this same PC;
   - `behavior.owners` — your in-game name;
   - `personality` and `intelligence.level`;
   - any `servers` profiles.
6. Check everything (`--probe-login` also tells you whether the server is online- or offline-mode):
   ```bash
   npm run doctor -- --probe-login
   ```
7. Start it once by hand: `npm start` (or `node index.js --server <profile>`). If it uses a Microsoft account, it prints a code to enter at microsoft.com/link, and the sign-in is remembered in `data/auth`.
8. Keep it running: `scripts\start-bot.bat` (add `--server <profile>` if needed) restarts it after a crash. To start it with Windows:
   - open **Task Scheduler → Create Task**;
   - choose "Run whether user is logged on or not" and the trigger "At startup";
   - set the action to `scripts\start-bot.bat`, with "Start in" set to the `Minecraft_bot` folder.
   
   If you use ViaProxy, start it the same way, before the bot.

### Linux

1. Install Ollama, which also installs a service:
   ```bash
   curl -fsSL https://ollama.com/install.sh | sh
   ```
   Install Node.js 22 and git with your package manager or NodeSource, then pull the model (or let `npm run setup` do it):
   ```bash
   ollama pull qwen3:4b-instruct
   ```
2. For the same 6 GB settings, add them to Ollama's service:
   ```bash
   sudo systemctl edit ollama
   ```
   Add these lines:
   ```
   [Service]
   Environment="OLLAMA_FLASH_ATTENTION=1" "OLLAMA_KV_CACHE_TYPE=q8_0" "OLLAMA_KEEP_ALIVE=24h"
   ```
3. Clone and install as above (for example into `/opt/Minecraft_bot`), edit `config.json`, run `npm run doctor`, and start it once with `npm start` for the Microsoft sign-in.
4. Run it as a service. Install `scripts/minecraft-bot.service` (edit the user, folder and `--server` profile in it first):
   ```bash
   sudo cp scripts/minecraft-bot.service /etc/systemd/system/
   ```
   ```bash
   sudo systemctl daemon-reload
   ```
   ```bash
   sudo systemctl enable --now minecraft-bot
   ```
   Follow the logs with:
   ```bash
   journalctl -u minecraft-bot -f
   ```

**Updating:** run `git pull`, then `npm install`. Everything the bot has learned (relationships, lessons, chests, skills) is in `data/brain.json`; back that file up.

### Hardware (e.g. a GTX 1660 Super with 32 GB of RAM)

| Part | Needs | On a 1660 Super (6 GB VRAM) + 32 GB RAM |
| --- | --- | --- |
| LLM (`qwen2.5:7b`) | ≈ 4.7 GB for the model + ≈ 0.5-1 GB for an 8k context | Fits, but only just. With flash attention and the `q8_0` context cache it fits comfortably. Expect roughly 4-8 s per decision and 2-5 s per chat reply (`npm run doctor` measures your real numbers). |
| LLM (`qwen2.5:3b`) | ≈ 2 GB | Fits easily and runs about twice as fast; it's less clever. Use it if a Minecraft client shares the GPU. |
| Minecraft **server** | CPU + 4-8 GB RAM (no GPU) | Fine: e.g. `java -Xmx6G -jar server.jar nogui` |
| Bot (Node.js) | ≈ 0.3-0.5 GB RAM, light CPU | Fine |
| ViaProxy (Bedrock route) | ≈ 0.5 GB RAM | Fine |
| Minecraft **client** on the same PC | 1-2 GB VRAM | This is what squeezes the GPU. The 7B model then spills partly onto the CPU and gets several times slower — use `qwen2.5:3b`, or play on another PC. |

32 GB of RAM is plenty for all of it together. On a dedicated server PC (Minecraft server + bot + Ollama, no game client), the 1660 Super runs the 7B model well. The bot keeps busy (gathering, checking chests, parkour) while the model thinks, so a few seconds per decision looks like a player thinking rather than lag. If `npm run doctor` says the model is only partly on the GPU, the fixes are:
- the Ollama variables above;
- `llm.numCtx: 6144`;
- closing other GPU programs;
- the 3B model.

### Which model, and making it fast

**How the speed works:**
- **Danger never waits for the model** (see [Reflexes](#reflexes-reflexes)).
- **While it thinks, it keeps playing** (busy work).
- **Chat gets its own lane** with `llm.fastModel`: a small model answers chat while the big one plans, so a reply never sits behind a 4-second decision. That also keeps the big model's prompt cache warm: Ollama reuses the unchanged start of the decision prompt instead of re-reading ~3,400 tokens every time.
- **A compact decision prompt** (`llm.compactPrompt`, on automatically for models up to 8B): the same rules and tools in ~1,500 tokens instead of ~3,300. A GTX 1660 Super reads only ~200 tokens/s, so this alone saves ~9 s whenever the prompt isn't cached.
- **Settings:**
  - `llm.maxTokens` caps rambling;
  - `llm.keepAlive: "24h"` stops reloads;
  - `llm.think: false` turns off the slow "thinking" step of models like Qwen3.

**Speed settings that matter most (in `config.local.json`):** `{ "llm": { "model": "qwen3:4b-instruct", "think": false, "compactPrompt": true, "maxTokens": 300, "fastModel": "qwen3:1.7b" } }`. A 7B model with the full prompt and no fast model takes 15-20 s per decision. Run `ollama pull qwen3:4b-instruct` and `ollama pull qwen3:1.7b`, set `OLLAMA_MAX_LOADED_MODELS=2`, and `npm run set -- llm.fastModel qwen3:1.7b`. Not plain `qwen3:4b`: in Ollama that's a thinking-only version that reasons for pages before every answer.

**Smarter and faster on a small model:** set `llm.fastModel` (`qwen3:1.7b`) and `OLLAMA_MAX_LOADED_MODELS=2` so chat never waits for a decision (without it, a chat reply now cancels a running decision and the decision restarts after). The decision prompt asks for fewer tokens, the model can promise up to 2 follow-up actions that run without asking again (`next`), a fresh goal is kept for 2 minutes, and its previous thought is fed back to it. A 4B model cannot know real-world events: for that use a hosted model as `fastModel` (see below).

**Parkour skill (`parkour` domain, raised by practice):** beginning = basic 1-gap hops; simple = cleaner, plus a 2-block jump forward onto a block one higher; mediocre = 2-3 block jumps with sprint jumps, 2 (sometimes 3) onto a higher block; complicated = up to 4 block jumps, up to 3 onto a higher block, ceiling hopping, timed sprint jumps; advanced = sometimes 5 (with a drop) and sometimes 4 onto a higher block, odd-height blocks; elite = reliable, diagonals; master = every standard jump; impossible = Speed potions and perfect execution. A jump only gains 1 block of height, so "vertical" always means a forward jump onto a block one higher.

**Recipes by level:** the `knowledge` skill decides what it knows how to craft: beginning knows none (it experiments in the crafting grid or asks players), simple knows planks/sticks/table, mediocre adds wooden and stone tools and common blocks, complicated and above know everything. Whatever it works out is saved. To watch a beginner learn, set `intelligence.level` to `beginning`. "Get me <item>" now plans that exact item (cherry logs means cherry logs).

**Memory and saves:** `memory.*` in config; `node index.js --profile alex` keeps a separate bot save in `data/profiles/alex/`.

**On a GTX 1660 Super (6 GB):**

| Setup | VRAM | What to expect |
| --- | --- | --- |
| `qwen2.5:7b` alone (the default) | ≈ 5.5 GB | Good decisions, 4–8 s each; chat replies wait when a decision is running. |
| **`qwen3:4b-instruct` + `fastModel: "qwen3:1.7b"`, `think: false`** (recommended) | ≈ 4.5 GB together | Both lanes on the GPU: roughly 2–4 s decisions and about a second for chat. Measured: `qwen3:4b-instruct`-sized models sit 100% on a 1660 Super under Windows, `qwen2.5:7b` only ~80%. |
| `qwen2.5:3b` + `fastModel: "qwen2.5:1.5b"` | ≈ 3.5 GB | The fastest; a bit simpler in its choices. |

These are estimates: `npm run doctor` measures both lanes on your card. Pull the models with `ollama pull`. For two models at once, set `OLLAMA_MAX_LOADED_MODELS=2` alongside the other Ollama variables in SETUP.md step 4.

**Bigger cards:**

| VRAM | Main model | Chat model |
| --- | --- | --- |
| 8 GB (RTX 3060 Ti, 4060, 3070) | `qwen3:8b` or `qwen2.5:7b` | `qwen3:1.7b` |
| 12 GB (RTX 3060 12 GB, 4070) | `qwen3:14b` or `gemma3:12b` | `qwen3:4b-instruct` |
| 16 GB (RTX 4060 Ti 16 GB, 4070 Ti Super, 4080, 5070 Ti) | `gpt-oss:20b` or `qwen3:14b` | `qwen3:4b-instruct` |
| 24 GB+ (RTX 3090, 4090, 5090) | `qwen3:30b-a3b` (fast: only 3B active), `qwen3:32b`, `gemma3:27b` | `qwen3:4b-instruct` |

**Thinking-only versions:** some models think out loud before every answer and can't be switched off. Plain `qwen3:4b` is one; it ends its answers with `</think>`. In the bot that means slow decisions, so use the `-instruct` version. `npm run setup` tests a model for this, the doctor warns about it, and the bot strips the reasoning and logs a warning if it happens anyway.

New open models come out all the time, so check [ollama.com/library](https://ollama.com/library) for newer ones in these sizes. Compare them with the doctor (`OLLAMA_MODEL=<name> npm run doctor`). The model has to follow a JSON format and stay in character, and the Qwen and Gemma families are good at both.

**Not on your PC:**
- **Ollama cloud models** (tags ending in `-cloud`, after `ollama signin`) work with no other change.
- **Any OpenAI-compatible API** works with `"provider": "openai"`, the full `.../v1/chat/completions` URL, and `apiKey` (or the `LLM_API_KEY` environment variable):
  - fast open-model hosts: Groq, Cerebras;
  - OpenRouter (almost any model);
  - OpenAI's small models.

  Hosted models usually answer in well under a second.
- **The Claude API** works with `"provider": "anthropic"` (for example Claude Haiku 5.5, which is cheap and quick):
  ```json
  "llm": { "provider": "anthropic", "model": "claude-haiku-5-5", "think": false, "effort": "low", "spendLimitUsd": 20 }
  ```
  - **The key never goes in a file.** Create one in the Claude Console ([API keys](https://platform.claude.com/keys/api-keys)), run `setx ANTHROPIC_API_KEY <your key>` in a Command Prompt, and open a new window. One key works for every Claude model; the bot asks for the model by name.
  - **The fastest setting** is `think: false` (answer straight away) with `effort: "low"`. Haiku has no separate fast mode; these two are what make it quick.
  - **Cost:** Haiku 5.5 is $0.10 per million tokens read and $0.50 per million written (December 2026). The bot's long instructions are read from a cache at a tenth of that. A decision comes to a few hundredths of a cent, so an hour of play is some tens of cents by estimate. The real count is in the log: every decision says what it read and wrote, and every ten minutes (and when it stops) a line like `Claude API: 412 answers, … about $0.11 this session and $1.90 since …`. The total is kept in `data/api-spend.json`, and `llm.spendLimitUsd` stops the model calls when the estimate reaches that many dollars.
  - Chat replies and decisions run side by side on the same model, so `fastModel` isn't needed.
  - As with any hosted model, what the bot sees and the chat around it (other players' lines too) are sent to the provider.
  - **Not through `"provider": "openai"`:** at Anthropic's OpenAI-compatible address the current Claude models refuse the temperature and JSON mode this bot sends, thinking can't be turned off, and nothing is cached.
  - Back to your own PC: `npm run set -- llm.provider ollama` and `npm run set -- llm.model qwen3:4b-instruct`.
- **Watch the bill:** decisions send ~5,000 tokens every few seconds, which is millions of tokens per hour of play. The cheap split is **decisions on your GPU, chat on a hosted model**:
  ```json
  "llm": { "model": "qwen3:4b-instruct", "think": false,
           "fastModel": "<hosted model>", "fastProvider": "openai",
           "fastUrl": "https://api.groq.com/openai/v1/chat/completions", "fastApiKey": "..." }
  ```
  Chat is a few hundred tokens a message.

## Minecraft 26.3 and other newer versions

Mineflayer currently supports Minecraft up to **26.1**. Neither the released packages nor PrismarineJS's development branch have 26.2 or 26.3 support yet. Mineflayer refuses to connect to anything newer. The bot handles this for you:

1. Before connecting, it pings the server. If the server is newer than Mineflayer supports, it connects using the newest supported protocol (26.1) instead of failing (`server.viaFallback`, on by default).
2. The server has to accept a 26.1 client. Pick one of these options:
   - **Paper / Spigot / Fabric server:** install **ViaVersion** and a **ViaBackwards** release that supports 26.3. Players on newer clients are unaffected.
   - **Vanilla server, or no plugins allowed:** run **[ViaProxy](https://github.com/ViaVersion/ViaProxy)** on the bot's machine. Set its target server to your server and the target version to 26.3, then point `server.host`/`server.port` at ViaProxy's listening address.
3. When PrismarineJS adds native support, run this, and the bot will connect natively from then on:
   ```bash
   npm run update-mc
   ```

You can also pin a version with `"server": { "version": "26.1" }`. If you're kicked for "outdated client", the log tells you which of the above you need.

## Files

| File | Purpose |
| --- | --- |
| `index.js` | Config, perception, the LLM client (Ollama or OpenAI-compatible, with a fast chat lane), the decision loop, chat, reactions, commands, reconnects |
| `actions.js` | The tool API the LLM can call (including the PvP combat engine), plus the `ActionExecutor` |
| `emotions.js` | The emotion engine: six core feelings with decay, temperament and behaviour modifiers |
| `social.js` | Per-player trust and liking, intent reading, promises, body language |
| `tasks.js` | Judging requests by task type (plus obedience levels), and running them: progress, patience, partial hand-overs, forgetting |
| `combat.js` | The fight engine: weapons, projectiles, potions and consumables, per-mob tactics |
| `reflexes.js` | The fast layer (every tick, no LLM): fall prediction and clutches, lava/fire/drowning/TNT escapes, flinching and drawing a weapon when hit |
| `escape.js` / `hide.js` / `scaffold.js` | Running away in one direction; shutting itself in (dig down, box in, into a wall, up a tree); which carried blocks a route may put down |
| `viewmodels.js` | Repairs for the older browser view's mob models (stretched zombies and sheep, invisible villagers and horses) |
| `viewworld.js`, `web/view-app.js`, `web/view-mesher.js` | The browser view's own renderer: the game's block files turned into ready shapes, chunk columns with their light, and the page that draws them |
| `viewassets.js`, `web/view-entities.js` | Creatures in the browser view, from the game's own models |
| `mining.js` / `pose.js` | The ways players dig (staircase, spiral, 2x1 shaft, tunnel, branch mine, poke holes, 1x1 crawl tunnel) with when to pick which; the crawl pose the game gives a body with no room to stand |
| `scripts/progress-sim.js` | `npm run progress`: plays the bot's planning on made-up worlds (no server, no model) and reports how far and how fast it gets at each knowledge level (`-- --table "iron pickaxe"` prints one milestone for every level and kind of country) |
| `knowledge.js` | Minecraft know-how: facts, item descriptions, "how do I get X" from recipes/loot data |
| `building.js` | Building designer: terrain reading, site choice, pieces, unique designs, support-aware ordering |
| `intelligence.js` | Skill levels, the skill curve, ability unlocks, learning |
| `senses.js` | Sight (line of sight, invisibility), hearing, particles, suspicion |
| `containers.js` | Chest classification, contents memory, signs |
| `util.js` | Small shared helpers |
| `doctor.js` | `npm run doctor`: checks Node, config, Ollama (with a speed/VRAM benchmark) and the server |
| `observe.js` | The compact description of a moment that a fine-tuned model reads, and that every training example (the bot's, the code's, yours) is written in |
| `scripts/record.js` | `npm run record`: plays you through to your server and records your decisions and movement as training data, and what every player around you does; `--replay` reads a Replay Mod recording instead |
| `scripts/watch.js` / `scripts/analyze-pvp.js` | Everyone in view written down 20 times a second; `npm run analyze-pvp`: fights as numbers for you, opponents and teammates, and a style the bot can copy (`behavior.pvpProfile`) |
| `requests.js` / `activity.js` / `experience.js` / `chatcontext.js` | Requests → actions; what players are doing; learning from outcomes and requests; the facts behind every reply |
| `fightjudge.js` | Reading a fight: push while hurt, back off to heal, leave, or fight when cornered |
| `nether.js` / `stations.js` / `animals.js` / `guide.js` | Nether portals; brewing and the anvil; taming and mounting; leading a player somewhere |
| `riding.js` | Steering boats and horses: the vehicle's motion simulated on the bot's side, a route over water or land, the packets a player's game sends |
| `ender.js` | The End: eyes of ender to the stronghold, the portal frame, the dragon fight, home through the fountain |
| `spear.js` | Spears (1.21.11+): who uses one at all (a spear main, or someone who knows its tricks), and when to jab, charge or lunge |
| `natural.js` | Moving like a person: straight lines across open ground (and over paths, farmland, carpets, slabs and water), sliding to a stop, being pushed by others, closing doors behind it, clicks that land near the middle of a face, sprint and sneak keys sent once a tick |
| `hands.js` | Changing what it holds takes a hotbar key or the wheel, or opening the inventory for things in the backpack; armour and the off hand take time too; now and then the wrong thing is picked first |
| `swim.js` | Swimming: head under and sprinting across water, coming up for air, treading water, diving to mine on the bottom, climbing out at a bank |
| `crafting.js` | Crafting by hand: ingredients clicked into the grid one by one, taking only what the server shows |
| `modes.js` / `scripts/play.js` | The play modes, what each sets, start flags, `npm run play` |
| `manhunt.js` / `duel.js` | The hunt (head start, leads, lives, endings); duels with rounds and a score, duel plugins |
| `trail.js` / `handiwork.js` / `recall.js` | The way it walked; who built or dug what; picking the few memories that fit the moment |
| `household.js` / `landmarks.js` / `standing.js` | Shared chests and living together; places and deaths in words; requests for later |
| `barter.js` / `joint.js` | Trading with players by chat; a building planned with someone and built side by side |
| `logfile.js` / `scripts/log.js` | The log file of each session; `npm run log` finds the newest one |
| `web/watch.html`, `web/hud.js` | The view-only page, and the hearts, food and hotbar both pages draw |
| `slang.js` | Player shorthand as plain English, joking or not, how long an answer may take |
| `together.js` | Wires all of these to the bot |
| `trading.js` | Villager trading (read offers, buy, sell) and enchanting at a table |
| `prep.js` | What a player of its level brings on a trip (food, torches, a fresh pickaxe, blocks) |
| `farming.js` | Crop fields (seeds from grass, tilling by water, planting), harvesting and replanting its own fields, breeding animals |
| `itemsense.js` | What every block and item in the version is and does, fuel values, what it crafts into, notes on newer content |
| `mindcraft.js` | Reads answers from models trained for Mindcraft (like the Andy models): "!collectBlocks(...)" becomes this bot's own action |
| `scripts/compare-models.js` | `npm run compare-models -- <model> <model> ...`: the same knowledge questions, situations and recorded decisions for each model, plus speed |
| `scripts/analyze-motion.js` | `npm run analyze-motion`: your aim, clicking and movement as numbers; the bot can aim like you (`behavior.aimProfile`) |
| `scripts/` | `start-bot.bat` / `start-bot.sh` (auto-restart), a systemd service file, `regen-config.js` |
| `test/` | `npm test` unit suites; `test/tools/` live-test tools (mock Ollama, test server, test player, scenario harness) |
| `SETUP.md` / `CLAUDE.md` | step-by-step setup guide / design notes and lessons learned |
| `learning.js` | Combat-style learning, danger zones, LLM-written lessons, and persistence |
| `config.json` | All settings (every key has a default in code, so you can delete the ones you don't change) |
| `personalities/*.json` | Presets: `friendly`, `grumpy-miner`, `shy-explorer`, `hype-builder` |
| `data/brain.json` | Created at runtime: relationships, feelings, tasks, combat stats, lessons, danger zones, admins, in-game settings |

## How it thinks

1. **Perceive.** Every 2s the bot builds a JSON snapshot. It includes:
   - its position, health, hunger and equipment (with durability), plus its inventory;
   - nearby entities, with ids. Players also get their trust and liking scores, relationship, role, whether they're armed or hostile, and how they seem;
   - notable blocks, the block it's looking at, time and weather;
   - its goal, feelings, the task it's doing for someone (with progress and remaining patience), tasks it said it would do later, and nearby danger zones;
   - recent actions with results, events and chat.
2. **Decide.** The snapshot goes to Ollama together with a summary of the people online and what it has learned, plus **a short menu of good options** worked out in code (`strategy.js`). A small model picks well from a few sensible choices but plans poorly from scratch, so the menu holds the 3–5 best concrete actions, with their arguments filled in:
   - **Urgent first:** a fight worth taking or one to get away from (threat.js), eating when hungry, cooking raw food, getting food when there's none, a bed or a shelter at dusk and at night, a torch in a dark cave, and storing or dropping junk when the inventory is full.
   - **Then the next steps of a player's progression:** tools → food → a bed → an iron pickaxe → torches → an iron sword → a shield → iron armor → a bucket → diamonds → a diamond pickaxe → a base. These are limited by what this player knows, so a beginner doesn't think of shields yet, and only what isn't done yet.
   - **Then its current goal,** when the step it's on names something to get.

   It answers with the number of one (`"choose": 2`) and the action runs as listed, or `0` and its own action. When its own answer is unusable (an action that doesn't exist, or standing around with nothing to wait for), the best option is taken instead.

   The item-getter behind most of these (`obtainItem`, acquire.js) plans the way a player does:
   - wool from the sheep in sight (or it goes looking for sheep), not from string;
   - a bed from wool and planks, not by re-dyeing a bed it doesn't have;
   - torches from coal or charcoal, never by breaking someone's wall torch or campfire;
   - sticks from its own planks. A JSON schema forces a reply like:
   ```json
   {"thought": "Steve killed me last time and he's got a sword out. Not going near him.", "emotion": "nervous",
    "emotionIntensity": 7, "goal": "mine iron away from spawn", "action": {"name": "explore", "args": {"direction": "east"}}}
   ```
3. **Act.** Exactly one action runs to completion or failure. The result goes into the next prompt.
4. **Throttle.** Decisions are at least `loop.minLlmIntervalMs` apart. Every LLM request goes through one priority queue, so only one is ever in flight. The order is: chat replies, then reactions, then decisions, then small talk, then reflection.

**Reflexes** run without the LLM: fight-or-flight against attacking players, keeping away from armed enemies, fighting back against mobs, fleeing creepers, and eating when hungry.

### Common sense, habits and a mental map

A small model forgets what it carries and repeats itself, so some things are checked in code before any action runs (`commonsense.js`). It won't:
- craft or fetch a second crafting table, furnace, bed, shield or other "one is enough" item (unless a player's task or a goal someone set asks for one);
- craft a tool it already has at least as good (a wooden pickaxe next to an iron one), unless the old one is nearly broken;
- craft armor no better than what it has;
- try the same failing action a third time;
- craft the same thing over and over;
- gather wood, stone or dirt when it already carries far more than it needs;
- eat on a full stomach, sleep in the daytime, or place a second furnace right next to the first;
- throw away valuables on its own.

The model is told why ("you already carry 3 crafting tables, and one is all anyone needs…"), and the prompt lists its stations and best tools.

**Habits** it does without asking the model (`habits.js`):
- puts on better armor and a shield;
- makes a new pickaxe, sword or axe before the old one breaks (Simple level and up; beginners let tools break);
- tosses junk when its pockets are full;
- keeps a tidy hotbar (sword, pickaxe, axe, shovel, blocks, torches, bucket, food; Advanced and up);
- lights dark tunnels;
- climbs out when stuck;
- heads home to its bed at dusk;
- runs back for its things after dying (not after lava or the void).

**Getting ready and coming home** (`prep.js`, the strategy menu), like a player between trips:
- **Before setting off** (a mining run, getting iron or diamonds, a long walk): it gets what a player of its level would bring first, and then goes.
  - Food, from Simple level up.
  - Torches for underground.
  - A fresh pickaxe when the only one is about to break (Mediocre and up).
  - A stack of blocks to pillar or bridge with (Complicated and up).
  
  Beginners just run in. It doesn't prepare twice in 10 minutes, nor in danger or while doing something for someone.
- **Back home:**
  - When its pockets are full far from home, it takes the loot back.
  - At dusk with its bed far away, it goes home instead of trying to sleep where it stands.
  - At home with a bag full of stuff, it puts it in its own chest and keeps its tools, armor, food and torches.
- **Its own chests only:** it fills a chest it placed, a shared one, or an unknown one at its home. Never someone's private chest, or a dungeon or village chest out in the world. With none around, it puts down the chest it's carrying.
- **Raw ore in its pockets** gets smelted (a furnace and fuel come with it if needed).

**Mental map** (`places.js`, saved): home, its bed, where it died, the blocks it placed, and every crafting table, furnace, anvil and the like it has placed or seen. It walks back to one it knows instead of making another, uses ones that others put down for everyone, and leaves a furnace alone while someone's things are in it. When it's about to leave an area (exploring, a long walk), it first goes back for the crafting table, furnace or bed it set down there, unless that's home or a furnace is still cooking. Whether it remembers each block depends on skill: a Beginner often forgets its crafting table, a Master never does. `pickUpBlock` does the same on request.

It also remembers **where it saw useful things**: trees, each kind of ore, water, lava, sand, clay, gravel, obsidian, sugar cane, pumpkins, melons, cows, sheep, pigs, chickens and villages. Only what it really saw counts. Nearby sightings are merged into one place, and they fade after a few hours.
- When it needs wood and none is in sight, it goes back to the forest it walked past before wandering off somewhere new.
- A place it goes back to and finds empty is forgotten.
- The same goes for searches ("find cows").

**Who put what where** (`handiwork.js`, `landmarks.js`, saved): what it placed and dug, and what it saw other players place and dig.
- Blocks by the same person, close together, count as one piece of work: "Sam built a house (51 oak planks, 42 spruce slabs, 15 glass)", "you dug a tunnel".
- Chests, beds, signs, doors and tables are kept one by one, with whose they are. Something it only came across has no owner, and it says so.
- It only knows what it saw. When it sees something get broken, it forgets it.
- Ask it: "who built that", "whose chest is this", "what have you dug", "where is my furnace".

**Finding its way back** (`trail.js`, `goBackTo`): it keeps the way it walked, as a small map of paths rather than every step.
- "go home", "get out of the cave", "go back the way you came", "go back to the village", "go to sam's house" walk there along the way it knows. "take me home" and "lead me out" bring you along.
- Below ground it follows the tunnels it came through, and starts digging its way up only when that fails. In the open it takes a shorter way when there is one.
- A drop it fell down doesn't count as a way back up. A teleport or a portal doesn't count as a path.
- It answers "where have you been" and "which way did we come".
- Turn it off with `behavior.rememberTrail`.

**Only what fits the moment** (`recall.js`): it may remember hundreds of places, but the model gets at most five short lines about them.
- Code picks them: what the job, the step, hunger, nightfall, a full bag or your question asks for, nearest first. A chest counts by what is in it.
- One more line has the names of other places it knows. It can go to any of them, or think back about one (`recall`).
- On a well-filled memory that is about 90 tokens for each decision, down from about 340. Picking them takes a millisecond or two at most.
- When it needs something that lies in a chest it may take from, it fetches it before gathering more.

**Moving and handling items like a player of its level:**
- Experienced players (parkour level 3+) sprint-jump along straight, flat stretches; beginners just walk (`behavior.sprintJump`).
- It never looks an enderman in the eyes once it knows about them.
- Crafting, furnaces, chests and putting on armor take menu time: about 2 s for a beginner, a fraction of a second for a master (`behavior.menuTime`).
- It turns its head smoothly (`behavior.smoothTurning`).

### Mouse and keyboard like a person (`look.js`)

How it looks around and walks is modelled on how people use a mouse and WASD:
- **Flicks:** a look at something new takes as long as Fitts's law predicts, so farther turns take longer and better players are quicker. The turn speeds up and then slows down (a minimum-jerk curve). It usually lands slightly short (sometimes a bit past) and makes a small correction, and the path bends slightly instead of being a perfect line.
- **Mouse steps:** turns come in Minecraft's own mouse steps (0.15°, the default sensitivity). A resting hand doesn't jitter.
- **Fights:** the crosshair tracks the target smoothly, always a little behind, and closer behind for better players.
- **Walking a path:**
  - The camera eases toward where it's going, a few steps ahead, looking a little down at the ground (beginners look down more).
  - The movement keys make up the difference: W, W+A, A, S+A, S, S+D, D or W+D, whichever heads closest to the next step. Players curve around corners with W+A/D while the mouse catches up.
  - Keys don't flicker, and sprinting starts a moment after walking does.
  - On narrow ledges, parkour jumps and blocks to dig it lines up exactly instead.
- **Instant:** reflex saves (clutches) stay instant: that's muscle memory.
- **Settings:** `behavior.humanKeys` and `behavior.smoothTurning`.

**Aiming by level** (the optimised-submovement model of aimed movements; FPS eye-tracking studies show experts land a target in one movement where others need corrections):
- **Reaction:** a big turn to something new starts after a reaction, about 0.15 s for a master and 0.3 s for a beginner.
- **Swipes:** a turn bigger than one hand sweep comes in swipes with a lift between. Good players use a low sensitivity (a 180 is two swipes), beginners a high one.
- **Landing:** the first movement's landing error grows with its size and shrinks with skill. It's usually a little short, sometimes past.
- **Corrections:** beginners need about two corrections, masters land in about one. The last tick always settles exactly, because mining and placing need it.
- **Tracking in fights:** it follows where the target was a moment ago, about 220 ms behind for a beginner and 60 ms for a master. When it falls behind it catches up in one quick move, and the crosshair wanders a little. Measured at 90°/s: about 22° behind for a beginner, 6° for a master.
- **Idle:** standing around, it glances at people and creatures nearby now and then, or along the horizon.

### Moving like a person (`natural.js`, `motion.js`, `hands.js`, `crafting.js`, `swim.js`)

What other players see of its body, beyond the mouse and the keys:

| What | How it behaves now | Setting |
| --- | --- | --- |
| **Arriving** | It lets go of the keys and slides to a stop over a few ticks, wherever on the block that happens to be. Before, it stopped dead and snapped to the exact middle of the block. The same now holds before it digs a block in its way or opens a door. On a ledge, next to lava, before placing a block and before a parkour jump it still lines up exactly. | `behavior.naturalStops` |
| **Routes** | Across open ground it walks a straight line at any angle, also over dirt paths, farmland, soul sand, carpets and slabs (anything it can step onto without jumping), and across open water. Before, routes went block to block in a zigzag. Around walls, pits, lava and cactus, and on stairs, the careful block route stays. | `behavior.straightPaths` |
| **Heading** | Where there is room, it doesn't walk the line exactly: it holds a direction, drifts a few degrees off, and corrects when it notices (sooner and smaller for better players). In narrow places and near edges it walks exactly. Measured on 20-block trips: up to 0.15 to 0.55 blocks off the line, against 0.15 to 0.21 with this off. | `behavior.imprecise` |
| **Setting off** | When the way to go is far off to the side or behind it, a newer player turns its head first and then starts walking (from about 60° off); a practised one is already moving on A, S or D while the mouse comes round, and only waits when the way is nearly behind (about 140°). Before, it started walking at once and curved while the camera came round. | `behavior.imprecise` |
| **Digging** | Before the first swing after walking up, there is a short beat (longer for beginners). While it digs, the crosshair wanders over the block, and now and then it takes a step to the side and back. Before, it stood frozen with the crosshair on the exact middle. | `behavior.imprecise` |
| **Clicks** | Placing a block or using one, the click lands near the middle of the face, never on the exact middle (which is what Mineflayer sends). | `behavior.imprecise` |
| **Strafing in a fight** | Side steps are held for uneven times, sometimes repeated to the same side, with short pauses (more of them for beginners). Before, it changed sides at an even beat. | |
| **Head while walking** | Every 4 to 11 seconds it glances at a person or creature nearby, or off to the side, while its feet keep the route (the keys make up for where the head points). | `behavior.lively` |
| **People** | It looks at whoever speaks to it, also in the middle of walking or waiting. Following someone, it faces them when it has caught up; walking up to someone, it ends looking at them. | |
| **Standing** | It doesn't stand like a statue: a step and back (only where the ground is safe), a crouch, a flick through the hotbar, an arm swing, every 9 to 28 seconds. While it waits for a furnace, a route or the person it follows, its head still moves. | `behavior.lively` |
| **Sprint-jumping** | Chosen per stretch, not on every short straight: it needs a long clear line, is likelier the better it is at parkour, and it doesn't hop next to people or along a ledge. In a hurry (running away, low health) it always does. | `behavior.sprintJump` |
| **Bodies** | Players and creatures push it, as they push any player, and its routes go around them. Before, it walked straight through people. | `behavior.pushedByOthers` |
| **Doors** | It closes the doors and gates it opened once it is through, with a look back: almost always at home and in someone's village or base, more often at night, otherwise about one time in three. | `behavior.closeDoors` |
| **Ditches** | Placing a block to get across counts like six steps now, so it walks around a small gap instead of bridging it. | `behavior.pathfinding.placeCost` |
| **Changing items** | Something on the hotbar is one number key (about 0.1 to 0.2 s) or a turn of the wheel, which passes every slot on the way and sometimes rolls one too far. Something in the backpack means opening the inventory (about half a second for an expert, about two for a beginner). Armour and the off hand take that kind of time too. Beginners sometimes pick the wrong thing first: the key next to the right one, or something that looks like it (the axe for the pickaxe). Reflex saves stay instant. | `behavior.hotbar` |
| **Looking up from work** | While it mines, crafts or walks, a monster it has noticed gets dealt with before it lands a hit. Before, it only reacted between actions or once it was hurt. | `behavior.watchWhileBusy` |
| **Field of view** | It only sees what is on its screen. See [Senses](#senses-senses). | `senses.fieldOfView` |

**The game client's habits** (`vanilla.js`, `behavior.vanillaClient`): the library the bot is built on leaves out several things the real game does every tick. The bot now does them, so to a server it looks like an ordinary client:

| What | How | Setting |
| --- | --- | --- |
| **Tick end and keys** | It tells the server each tick has ended and which of the seven movement keys are down, as the game has done since 1.21.2. | `behavior.vanillaClient` |
| **Digging** | The arm swings every tick while it digs, and there is the game's short pause (0.3 s) between one block and the next. | `behavior.vanillaClient` |
| **Eating and blocking** | It walks at a fifth of its speed while it eats, drinks, blocks or draws a bow, and can't sprint at 6 food or less. | `behavior.vanillaClient` |
| **Menus** | It stands still while a chest or its inventory is open, and closes the inventory when it is done. | `behavior.vanillaClient` |
| **Hits** | A hit only counts when the crosshair is on the target and in reach. Otherwise the click is a swing at the air, as it is for a player. | `behavior.aimedHits` |
| **Number keys or wheel** | Each bot has its own habit, fixed by its name: number keys, the mouse wheel, or keys for slots 1–4 and the wheel for 5–9. | `behavior.hotbarHabit` |

This came out of a research pass on how PC players actually play and on 26.1 ([the report](reports/Minecraft%20player%20habits%20and%20niches.md)). None of it has met a real server yet.

**Swimming** (`swim.js`, `behavior.swimming`): in water deep enough it does what players do. It ducks its head under, sprints, and swims along just below the surface, steering with where it looks; when the air bar runs down it kicks up for a breath, and it climbs out at the bank.
- **Speed**, measured in the physics test: a 31-block pool in 9 s swimming against 15.8 s paddling with its head out (the game's own paddling speed); 150 blocks in 37.5 s, and the air bar never went under two thirds.
- **Who swims:** everyone but a Beginner, who paddles with its head out. It can't sprint-swim when it is too hungry to sprint (as in the game).
- **Waiting in water:** it holds jump, as players do, and bobs at the surface with most of its body out. In knee-deep water it just walks.
- **Diving:** to mine a block under water it swims down to it, stays down while it works, and comes up when the air bar says it is time, with a few bubbles to spare; then it goes down again for the same block (twice at most).
- **Getting out:** the route planner could not leave a pool with sheer sides ("no path"). It now knows two more moves: straight up through water, and from the top of the water onto the bank.
- **Its limits:** it doesn't fit through one-block gaps under water (a real swimmer does); walking to a coordinate that is under water and picking up sunken items don't dive; a real dive has only run in the physics test (the test server's world is three blocks deep).

### Mining patterns

It digs the way players do, and picks the pattern by what it knows (`mining.js`). Each `stripMine` result says which one it used and why, so it can also tell you in chat.

| Pattern | Known from | What it does | When it picks it |
| --- | --- | --- | --- |
| Staircase | Beginning | one block forward and one down, three blocks a level | the default: it can walk back out and never drops into anything |
| Straight down | Beginning, as a mistake | digs the block it stands on | a Beginner does this about one time in three on a deep dig; from Simple up it knows not to (the block under you may be a cave roof or lava) |
| Spiral staircase | Simple | two steps, turn, around a pillar | a mine within 24 blocks of its home: the way in stays one spot that is easy to find again |
| 2x1 shaft | Mediocre | stands on the line between two blocks, digs one, looks under it, digs the other | 20 or more levels down: two blocks a level instead of three, and it sees what is under one block before the other lets it down. It comes back up by pillaring on the cobblestone. Not in the Nether, not with full pockets |
| Tunnel | Beginning | a straight 2-high tunnel | coal, iron, copper: big veins that any tunnel runs into |
| Branch mine | Mediocre | a corridor with side tunnels, 2 blocks of rock between them (3 from Advanced) | diamonds, redstone, lapis, gold: ores that hide |
| Poke holes | Advanced | from a corridor, one-block holes at head height as far as the arm reaches, both sides, every third block | nearly the rock a branch mine shows for a third of the digging |
| 1x1 crawl tunnel | Elite | puts a trapdoor on the lower half of the block ahead at head height, opens it, steps under and closes it, then crawls and digs one block ahead | long digs for rare ores: half the digging and pickaxe wear. Needs a wooden trapdoor (it makes one first if it carries the wood) and 1.14 or later |

- **Ask for one:** "dig a spiral staircase down", "do a 2x1 shaft", "branch mine for diamonds", "use poke holes". If it doesn't know the pattern at its level it says so and digs the way it knows.
- **Teach one:** explain it in chat ("stand in the middle of two blocks and mine one side then the other") and it keeps it, whatever its level.
- **Crawling** (`behavior.crawling`, default on): with no room to stand or crouch, its body drops to a 0.6-block crawl at sneaking speed and gets up again when there is room, as the game does for a player.
- **Iron first:** from Complicated up it goes for the iron pickaxe before a bed, and from Advanced before stocking up on food too, taking a few logs along and digging at once. Lower levels see to food and a bed first and look around for ore showing before they think of digging. With a pickaxe and no bed, the higher levels spend the night mining underground.
- The water way into a 1x1 tunnel (sprint-swimming in) is something it knows about but doesn't do yet.

**Crafting by hand** (`crafting.js`, `behavior.craftByHand`): it opens the grid (its own 2x2 or a crafting table), picks an ingredient up and clicks it into its cells one at a time, at a pace that fits its level (a beginner about three clicks a second, an expert up to ten). Then it waits for the server to show what comes out, takes it, puts it away, and repeats.
- It takes nothing unless the result is the item it wanted, and it always leaves the grid and the cursor empty.
- A whole stack of one ingredient (logs into planks) goes in with one click, and what wasn't needed comes back at the end.
- If the clicks make nothing, Mineflayer's instant craft is tried for the rest, and the result is checked against the real inventory either way.
- Why this is better than before: Mineflayer's own craft puts everything in within one tick and takes the result without waiting for the server. On the vanilla 26.1 server that left ingredients lying in the grid with nothing made. Other players can't see inside the window; what they see is how long it stands at the table, and a server sees clicks at a human rate.

**Measured on the local test server** (flying-squid 1.16.5, flat ground):

| | Before | Now |
| --- | --- | --- |
| A 17.7-block diagonal | 20.3 blocks walked, up to 1.2 off the straight line | 17.8 blocks walked, at most 0.4 off |
| Speed at arrival, tick by tick | 0.15, then 0 | 0.15, 0.08, 0.05, 0.03, 0.01… |
| 30 seconds of waiting | nothing moves | the head moves, one small step and back, a flick through the hotbar |
| A hotbar switch | the same tick | 0.08 to 0.14 s |

Only the walking, stopping, standing and hotbar numbers above were measured live. Doors, pushing, the field of view, crafting by hand and backpack switches are covered by tests with stand-ins, and nothing here has run on a real vanilla server yet.

### Server manners and rules (`etiquette.js`, `etiquette`)

- **Rules people give it:** "don't kill my cows", "stop mining here", "no pvp" and "always close the door" become standing rules. It also reads rules from signs ("no griefing", "keep out") and from server announcements.
  - It decides whether to keep each one, like a person: its owner always; staff and signs unless it's an anarchist; ordinary players when the rule protects their own stuff, or when it likes them and the request is reasonable. Never someone hostile.
  - Kept rules are checked before every action. If what it's doing breaks one, it stops.
  - `!rules` lists them, `!rules forget <n>` and `!rules clear` remove them.
- **Understanding without being told:** it leaves alone:
  - mobs kept in player-made boxes or pens (the zombie in an iron farm, cows in a pen);
  - named mobs, pets, mobs in boats or minecarts;
  - villagers and golems.

  It won't dig, burn or loot inside someone's town or base (an area with lots of player-made blocks, not its own home). Signs naming a place (town hall, spawn, shop) mark it as public.
- **How law-abiding it is:** the personality's `lawfulness` (0 anarchist .. 1 by the book; default 0.75), or `etiquette.lawfulness`.
  - `etiquette.serverType`: `auto` (anarchy if the server's address says so), `community`, `smp` or `anarchy`.
  - The `anarchist` personality preset ignores all of it, except its owner.

### Redstone and game mechanics (`redstone.js`, `mechanics.js`, `tech.js`)

Experienced bots understand redstone and the contraptions players build.

**By knowledge level:**
- **2+:** recognises simple things (cobblestone generators, water sources).
- **3–4:** names farms and machines.
- **5+:** explains which mechanic each one uses and what it gives.
- **Master (6):** also judges how efficient they are and how to improve them, and can design, improve and build circuits.
- **Impossible (7):** also spots exploits (TNT duplication and the like) and warns that servers often ban them.

**What it can do:**
- **Simulate:** a redstone simulator (dust, torches, repeaters, comparators, observers, levers, buttons, lamps, pistons, in redstone ticks) works out what a circuit does: its truth table, timing, clock period or memory.
- **`inspectRedstone`:** reads the circuit around it out of the world and says what it computes, how fast, and what it costs. It also finds a cheaper circuit that does exactly the same job, testing every input combination, and lists the contraptions nearby.
- **`designCircuit` / `buildCircuit`:** NOT, OR, NOR, AND, NAND and a clock, or `copy` (with `improve: true`) to rebuild the circuit it just inspected in its cheaper form.
  - Building aims each part so the game gives it the right facing, checks it, and fixes wrong ones.
  - Then it tests the circuit by flipping the levers and comparing the real lamp with the simulation.
- **Recognises:** cobblestone generators, infinite water, observer crop farms (sugar cane, bamboo, kelp, pumpkin, melon, cactus), auto-smelters, item sorters, iron farms, trading halls, mob farms, chicken cookers, bubble elevators, ice-boat roads, piston doors, flying machines and TNT duplicators.

**Limits:**
- The simulator is logic-level: no quasi-connectivity, update order, container signal strength or moving blocks.
- It builds only the circuits it knows; farms it recognises and explains but doesn't build from a template.

## Intelligence (`intelligence`)

Set `intelligence.level` (or use `!iq <level>`). Every level is better than the one below, but the gains shrink as you go up. The skill curve is concave: a step from Elite to Master changes far less than one from Beginning to Simple.

| Level | Skill | Plays like | Notable abilities |
| --- | --- | --- | --- |
| `beginning` | 0.08 | never played; knows only the basics, figures things out, makes newbie mistakes | spam-clicks, misses swings, aims badly; learns fastest |
| `simple` | 0.41 | has played a little | crits, bows, golden apples, sprinting |
| `mediocre` | 0.63 | an average casual player | strafing, shields, parkour, drinking potions, basic mob tactics |
| `complicated` | 0.78 | a decent player | w-taps, axe vs shield, totem swaps, chasing split slimes |
| `advanced` | 0.87 | an experienced survival player | axe/sword combos, throwing potions (undead-aware), buffs, pearl escapes |
| `elite` | 0.93 | an elite player: near-optimal play, PvP mechanics, speedrun-style routes | cobwebs, water clutches, tracking by sound, **mace PvP (sloppy)** |
| `master` | 0.97 | knows everything the game gives normal players | **good mace PvP**, all knowledge |
| `impossible` | 1.00 | exploits niche mechanics; can do almost anything | tracks entities through walls, niche-mechanic knowledge, near-perfect reactions and aim |

`elite` was called `hardcore` until December 2026. A config that still says `hardcore` loads as `elite` (the bot says so once at start). The name changed because hardcore means playing on one life, which is a way of playing and not a measure of what someone knows; on a hardcore **world** the bot is still told it has one life (see Game modes).

What skill changes:
- **Combat:** reaction time (≈390ms → 60ms), aim error (±13° → 0°), missed swings, cooldown discipline, crit frequency, and which tactics it knows.
- **Mace PvP:** only for Elite and up; good mace PvP only for Master and Impossible. Elite's wind-charge launch drifts and it swings early; Master steers onto the target and waits for full falling speed. These are tied to the configured level, so practice doesn't unlock them.
- **Knowledge:** a Beginner doesn't know how to make a shield or that diamonds need an iron pickaxe; Master knows every recipe, drop chance and block stat; Impossible adds niche mechanics (sound tracking, eye-of-ender triangulation, pearl stasis, slime chunks...).
- **Building:** a Beginner builds a box with a flat roof and no windows. Each level adds roofs, windows, overhangs, porches and chimneys, up to elaborate designs.
- **Movement:** parkour and sprinting are skills too.
- **Senses:** how much it notices.

**Learning** (`intelligence.learn`, on by default) raises skill per area (combat, building, survival, knowledge, senses) with experience, along the same diminishing curve. A Beginner can grow to around Advanced (it never reaches mace PvP); a Master barely improves; Impossible can't. It also **learns facts**:
- from dying ("lava hides under blocks…");
- from its own lessons;
- from **players telling it things in chat** ("use a wind charge under you then smash with the mace").

`learnRate` scales experience gained, `maxLearnedLevels` overrides how far it can grow, and `!iq` shows current levels per area.

`intelligence.allowXray` (off by default, Impossible only) lets it read ores and chests through walls from loaded chunk data. Most servers treat that as cheating, so only turn it on where that's OK.

## How it thinks (`mind`)

On top of personality, you can shape how it reasons:

```json
"mind": {
  "thinkLike": "a careful speedrunner",
  "playstyle": "builder",
  "priorities": { "survival": 1, "social": 2, "building": 2, "exploring": 1, "combat": 0.5, "gathering": 1 },
  "riskTolerance": 0.3,
  "curiosity": 0.8,
  "instructions": ["never go into the Nether without fire resistance", "always share food with friends"],
  "decisionTemperature": 0.6
}
```

- `playstyle`: `balanced`, `survivalist`, `builder`, `explorer`, `fighter`, `helper`, `trader` or `miner`.
- `priorities`: 0 means it doesn't care, 2 means it matters a lot.
- `curiosity` also controls how readily it investigates odd noises.

In game (owner): `!mind like a medieval knight`, `!mind style explorer`, `!mind risk 0.2`, `!mind add <rule>`, `!mind clear`.

### Understanding the game while it plays (`understand.js`, `mind.understanding`)

Twice a second, whatever it is doing, it reads where it is. It never stops to do this.

- **The ground ahead:** lava, fire, a drop (how deep, onto what), powder snow, berry bushes, magma, a pressure plate with TNT under it. Along the way it is moving, up to three blocks, and beside it.
- **The place:** thirty kinds, told from the rare blocks it can see and the biome: a monster room, a mineshaft, a stronghold, a Nether fortress, a bastion, an ancient city, a village, temples, a geode, someone else's base... each with what follows from it ("torches on and around the cage stop it").
- **The moment:** a minute of daylight left and no bed, sunrise coming, a thunderstorm, the lava level deep down, too hungry to heal, a pickaxe about to break.
- **Chances:** ore showing within ten blocks that its pickaxe can mine. It takes it between actions when nothing is after it (`mind.takeChances`).
- **Before it acts:** breaking a block with lava behind it, the block under its own feet over a cave, sleeping in the Nether, pouring lava where it stands, hitting an iron golem. What would kill it, it doesn't do, and it says why and what to do instead. A careful bot also stops at what would only hurt.

Each of these is a rule with a knowledge level. A Beginner doesn't know that a bed explodes in the Nether; it finds out, and then it knows for good.

What it makes of things is one line each in the console (starting with `~`), goes to the model with every decision, and into its chat replies. `!thoughts` shows the latest.

It only knows what a player could tell. Lava sealed inside rock isn't known about until it shows, drips from above or (from Complicated up) is heard.

### One life (`mind.hardcore`)

```json
"mind": { "hardcore": "on" }
```

`auto` (the default) turns it on in hardcore worlds; `on` plays that way anywhere; `off` never. In game: `!hardcore on`, `!hardcore off`, `!hardcore` (the run so far).

It is a way of playing, not a skill level: a Beginner on one life is a careful Beginner.

- It will risk next to nothing (`riskTolerance` counts as 0.15 at most).
- **Food and health first:** food in its pockets before iron, eating early when hurt, shield, armour and a water bucket straight after the iron pickaxe.
- **Fights:** it fights what it clearly beats, backs off to heal at half health, leaves a fight it isn't winning while leaving is easy, and never swords a creeper. Hurt, with a monster about, it shuts itself in or gets clear.
- **Digging and moving:** stairs down, never straight down; no drop that costs health; only jumps it all but never misses.
- **Nights:** it digs in at dusk when it has no bed.
- **The Nether:** only in full armour with a shield and food.
- **A totem** goes into its off hand. Dying on purpose is off.
- **A death fails the run.** How long it lasted and what ended it is kept, and it knows about its earlier runs. On a normal world the next run starts after it respawns; in a hardcore world it can only watch.

## Senses (`senses`)

- **Sight** (`realisticSight`): it only perceives entities it has line of sight to (glass and leaves don't block), or ones right next to it. Things it loses sight of are remembered for 20 seconds ("last seen…").
  - **Field of view** (`fieldOfView`): it sees what is on its screen, about 60° to each side and 40° up and down, a little wider for sharper players. Something behind its back has to be heard, bump into it, or have been seen a moment ago (it keeps track of that for 4 to 10 seconds, then it's only a memory of where it was). A noise it can't see the source of (a groan, footsteps, a bowstring, a door) turns its head, and so does knowing something is behind it. Off = it sees all around, as before.
  - **Invisibility works**, unless the invisible player's armor or held item shows, their potion swirls are visible close in front of it, or they're bumping into it.
  - **Any part counts:** a block is seen if any part of a face it's turned towards is in view (the top of a chest over a low wall, a log behind a gap in the leaves), anywhere within range, not only what it looks straight at. A creature is seen if its head, middle, feet or either side shows (a zombie's legs under a leaf canopy). Barely visible things far away are easier to miss for weaker players.
  - It only knows about ores and other blocks it has actually seen. A block sealed in rock with no open side is unknown to it (mineBlock skips it; stripMine digs to find ores).
  - **Seeing isn't reaching** (`reach.js`): to place, open, use or mine something it needs a clear line from its eyes to a face of it, like a crosshair. It never places a table through leaves or opens a chest through a wall. It walks to where it can see the spot, punches through leaves and grass when they're in the way of something it's mining, and otherwise says what's blocking it.
  - Impossible tracks every entity the server sends, even through walls.
  - Players' name tags also show through walls unless they sneak (see [Name tags](#name-tags)).
- **Hearing** (`hearing`): every sound the server sends (about 16 blocks, through walls) is sorted into mob noises, footsteps, chests/barrels/doors opening, blocks breaking or being placed, combat (bows, crits, shields, splash potions), anvils, spawners, and the **creeper hiss**. A hiss makes it back away even if it can't see the creeper. World-wide sounds (a wither spawning, the dragon dying) are noticed too.
- **Particles** (`particles`): crits, mining dust, cracks spreading on a block, smoke, portal particles, hearts and potion splashes — when close, roughly in front of it, and in line of sight.
- **Suspicion:** a player-type sound or particle with no visible source (footsteps, a chest opening, mining) makes it suspicious.
  - Knowing other players are around greatly reduces that. If someone just walked behind a wall, a chest opening back there barely registers.
  - Past `suspicionThreshold` it gets nervous and **goes to investigate** (more likely when curious).
  - Tested live: with nobody known nearby, a chest opening behind a wall pushed suspicion to "high" and set an investigation at that spot. With a player who had just gone behind the wall, the same sound stayed below the threshold.

`!senses` shows what it has heard and noticed recently.

### Sizing up creatures (`threat.js`)

For every creature it perceives, it works out two things and a verdict, the way a player glances at a mob and knows whether to swing or back off:

- **Danger:** how much of its health it would expect to lose killing it, from the creature's damage, attack speed and health against its own weapon (a pickaxe or a shovel counts when it has no sword; even fists do a little), armour, shield, health, totem and skill. Several at once add up: they all hit while it kills them one by one. A creeper is judged by its blast (a bow makes it safe), and a warden is never worth it.
- **Worth:** what a fight gets it:
  - drops it wants (for its task or what it's getting), food when it's hungry or out of food;
  - ending a threat that will chase it anyway, protecting a friend nearby, getting back at what hit it.
  - Fights it would only start are not worth it: neutral mobs it would provoke (endermen, piglins when it wears gold, iron golems, wolves), animals it doesn't need, babies, and anything protected (pets, named mobs, farm mobs: "leave").
- **Verdict:** fight, hunt, avoid (keep away), flee (get out now), leave, or ignore. Braver personalities (`mind.riskTolerance`), anger and fear move the line.

The verdicts go into the decision prompt (`status.threats`, e.g. `zombie 4m: danger some, worth fighting (it will come for you anyway) → fight`). The instant reactions use them too:
- it deals with a zombie it can easily take before the first hit;
- it keeps away from one it can't (bare hands, low health);
- it gets out when there are too many;
- danger in chat (short replies) is about real danger, so one zombie against full iron isn't an emergency.

Only creatures it actually perceives count, never ones hidden behind a wall.

## Name tags

The bot knows who a player is from their **name tag**, following vanilla rules:
- **Readable:** in line of sight within 64 blocks.
- **Through walls:** yes, unless the player is **sneaking**. The bot then knows they're there ("name tag through wall") without seeing them.
- **Never:** for invisible players, or when scoreboard team settings hide tags.
- **Unknown players:** a player it can see but can't read (invisible with armor showing, too far, tag hidden) is listed as **"unknown player"**, with no relationship info, because it can't know who that is. Once identified, it keeps the name while they stay in view.
- **Ranks:** team prefixes and suffixes ("[Admin] Steve") and tab-list display names show up as `nameTag`, which helps it work out who's staff or which team someone is on.
- **Mobs:** named mobs and pets show their names (always-visible tags within 32 blocks, others only when it looks right at them up close). Tamed animals show their collar (`tamed`). Only Impossible knows a pet's owner, from the data the server sends.

Tested live: identified in the open → through the wall while standing → hidden once they sneak (remembered briefly, then gone) → not perceived when invisible.

## Chests and signs

**Signs** within view are read automatically (`status.signs`), and `readSigns` reads all signs nearby.

**Chests:** `inspectContainer`, `storeItems` and `takeItems` classify every chest and remember its contents:

| Kind | How it tells |
| --- | --- |
| **your own** | it placed it |
| **community** | a sign says community/free/shared/public/"take what you need", or several different players use it |
| **someone's private chest** | a sign naming them or saying "keep out"/"private"; inside a build (placed blocks all around); tidy full stacks; one regular user |
| **unlooted loot chest** | part of a natural structure (dungeon spawner, mineshaft rails/cobwebs, temple, village, stronghold, bastion, fortress, end city, ancient city, trial chamber, shipwreck, buried treasure) and still full of typical loot |
| **looted loot chest** | a structure chest that's empty or picked over |

- It notices changes since its last look ("missing since you last looked: 8 diamond"). If its own chest is raided, it remembers who it heard opening it, and that player loses trust.
- It **won't take from other players' private chests** (`behavior.respectPrivateChests`). The exceptions are chests belonging to its owners, or the player it's fetching for.

`!chests` lists what it knows about nearby chests.

## Feelings (`emotions`)

The bot has six core feelings: joy, anger, fear, sadness, boredom and surprise. Events push them up, and they decay back to the personality's **temperament** at `emotions.decayPerMinute`.

Many things move them:
- getting hit, dying, low health, hunger, nightfall
- gifts, kind words, insults, broken or kept promises
- winning or losing fights, success or failure streaks, idling
- the LLM's own report of how it feels

The dominant feeling becomes a label ("annoyed (6/10), also a bit scared — mostly because Steve hit you") that appears in every prompt. It also changes behaviour:
- Anger and sadness make it less willing to do favours.
- Happiness makes it chattier; sadness and fear make it quieter.
- Anger versus fear tips fight-or-flight.

| Setting | Meaning |
| --- | --- |
| `emotions.volatility` | 0 = stoic, 1 = normal, 2+ = dramatic |
| `emotions.decayPerMinute` | how fast it calms down |
| `emotions.lock` | force a feeling (e.g. `"angry"`), or `null` |
| personality `temperament` / `sensitivity` | resting feelings, and per-feeling multipliers (e.g. a shy preset has `fear: 1.6`) |

## Trust and relationships (`trust`)

Every player starts at `trust.initial` (75/100, fairly high). Trust changes with **what they do**:

| Lowers trust | Raises trust |
| --- | --- |
| Hitting the bot: a fist hit costs less than a weapon hit; a single punch from a friend is treated as horseplay | Gifts (tossing items it picks up), scaled by value |
| **Repeated hits** (3+ in 20s) | **Keeping a promise** |
| Hitting it **while it's nearly dead** | Helping it fight a mob or an attacker |
| **Killing it** (more each time) | Apologising (less effective each time: "you said that last time") |
| Hurting players, pets (wolves, cats, horses…) or villagers near it, scaled by how much it likes the victim | Kind messages, crouch-greetings |
| Killing a player near it | Time: it slowly forgives, scaled by personality `forgiveness` |
| **Breaking a promise** ("I'll bring you iron" and never doing it) | |
| Threats and insults (the LLM rates each message) | |

Harsh incidents also mark the player **hostile** for a while (`trust.hostileMemoryMinutes`). Hostile players get ignored sometimes (`trust.ignoreHostileChance`), and their requests are refused. The bot keeps its distance from them when they're armed and may fight back.

**Promises** are pulled from chat by the LLM. The kinds are `give_item`, `come`, `stop_attacking`, `help` and `other`. Each has a deadline:
- *Gift promises* are checked against what that player actually tosses.
- *Come* promises are checked against where they are.
- *Stop attacking* promises are broken by the next hit.
- *Help* and *other* promises can't be verified. When they expire, the penalty is softer.

**Reading people:**
- From chat, the LLM tags each player's emotion and intent (friendly, joking, rude, threatening, apologetic, manipulative…).
- From body language, it notices crouch-spam greetings, someone approaching armed, someone following it around, and someone staring at it.
- These impressions are shown next to the player in every prompt.

On 1.20+ servers the server reports exactly who caused each hit. On older versions the bot infers the attacker from nearby arm swings.

Trust tiers: close friend (92+), trusted friend (80+), friendly (60+), unsure (45+), wary (20+), enemy.

### Liking (`affinity`)

Trust is about **safety**; liking is about **chemistry**. Someone can be perfectly polite and still dull, and a rude-but-funny friend can be well liked. Strangers start at 50 ("no strong feelings"), and owners start at 75.

| Raises liking | Lowers liking |
| --- | --- |
| Messages *this personality* enjoys: funny, interesting, shared interests (the LLM rates `likeImpact`) | Boring, needy, bossy or annoying messages |
| Time spent near each other without trouble (`affinity.perMinuteTogether`) | **Constantly asking for things** (more than 3 requests in 30 min) |
| Doing things together: finishing a task for them, a kept promise, a first apology | Attacking it, killing it, attacking its friends, broken promises |
| Gifts — a little; gifts don't buy friendship | Asking it to kill one of its friends |

Liking tiers: best friend (85+), good friend (70+), likes them (57+), no strong feelings (43+), doesn't really like them (28+), can't stand them.

## Requests (`judgment`)

Every request starts with the bot's own judgment (obedience levels, below, can add to it). When someone asks for something, the bot first works out *what* they're asking. The LLM classifies the request (kind, item, amount, target, effort, risk), and the bot makes its own estimate of the work: "a stack of diamonds" is huge, "10 logs" is small. Then it decides how it feels about **that particular request**:

| Kind of request | What mostly decides it |
| --- | --- |
| Favours: gather, craft, give, come, follow, protect, build | **How much it likes the person**, then how much work it is, how risky, its mood, whether it's busy with someone else's task, and whether it needs to eat or heal first. Trust only matters when it's low ("I don't trust you"). Giving away valuable items also depends on `generosity`. |
| "Go kill X" | **Whether it wants to**. It weighs: a grudge against X (they hurt or killed it, attacked its friends, are hostile); friendship with X (it refuses to kill friends, and *the person who asked* loses trust and liking for suggesting it); conflicts with earlier promises (it won't attack someone it promised to protect or is doing a job for); whether it would win (if outmatched it says "later"); its `violence` trait; whether it trusts the asker; and `pvp.mode` / `protectedPlayers` / `neverAttackOwners`. |
| Duels with the asker ("1v1 me") | Liking and mood |

The outcome is one of:
- **do it** — it drops what it's doing (if the job isn't for someone else);
- **do part of it** — "I can grab you 20 or so", for big jobs;
- **later** — the task goes on its queue;
- **no**.

**Directions from owners and admins** that the code knows how to do itself are never lost to a misread. "mine down", "look for iron", "go find diamonds" and "staircase down" become a task even when the model takes them for small talk. The task first gets the pickaxe that ore needs, then runs `stripMine`: a staircase down to the best depth, then tunnels. A follow-up like "staircase instead" or "look for iron while you're at it" updates the task it's on. Being told what to do, or how to do it, is never counted as rude from someone in charge (only real insults are), and from others it costs at most a little trust.

Only after deciding does the LLM write the reply, in character, from the decision and its reason. Refusals follow the personality's `refusalStyle` and mood: friendly "ah not rn, maybe after this?", grumpy "do it yourself kid", shy "um... sorry, i cant", hype "NAH im busy cooking". Assistant-speak ("I'm unable to assist…") is caught and replaced before it's sent.

**Working on tasks:**
- Accepted requests become tasks with progress. For item jobs, progress is measured from its inventory, and the hand-over (walking over and tossing the items) happens automatically when it has enough. *Come* and *follow* complete when done, and fights complete when won.
- Each task gets a **patience budget**: the estimated time × how much it likes the person × the personality's `patience`. When patience runs out, or it decides it would rather do something else, or its own needs come first, it **wraps up**: it hands over what it has ("got you 4, that's all i had time for") or says it gave up.
- **Forgetting:** "later" tasks slowly fade. They fade faster for people it likes less, when it has a lot on its plate, after dying and after fights, and with a more forgetful personality. A forgotten task disappears from its mind until the player brings it up; then it remembers ("oh shoot, i totally forgot") and puts it back on the list.
- A newer request from the same person replaces their older one. Someone it likes a lot more can bump a job it hasn't really started yet.

| Setting | Default | Meaning |
| --- | --- | --- |
| `judgment.ownerLoyalty` | 0.3 | extra willingness for owners (still not automatic) |
| `judgment.randomness` | 0.12 | human unpredictability |
| `judgment.maxQueuedTasks` | 4 | more "later" promises than this, and the oldest slip |
| `judgment.forgetting` | true | allow forgetting |
| `judgment.requestedFights` | true | consider kill requests at all |
| personality `helpfulness`, `patience`, `forgetfulness`, `violence`, `generosity` | | per-character temperament for all of the above |

### Obedience levels (`obedience`)

On top of its own willingness, owners and admins can set how obedient it is, for every role or for single players:

```
chance = own willingness + (1 − own willingness) × obedience level
```

At `0` it's purely its own call. At `1` it does whatever it physically can. Hard limits still apply: offline targets, `protectedPlayers`, `pvp.mode: never`, and hostile requesters. Its conscience (not killing friends, keeping its own promises) also holds, unless `overrideConscience` is on and the level is 0.9 or higher.

| Setting | Default | Meaning |
| --- | --- | --- |
| `obedience.levels.owner` / `admin` / `trusted` / `player` | 0.5 / 0.3 / 0.15 / 0 | per role ("trusted" = trust ≥ 80 or liking ≥ 70) |
| `obedience.players` | `{}` | per-player levels, e.g. `{ "steve": 0.8 }` — set with `!obey Steve 0.8` |
| `obedience.whoCanInstruct` | `everyone` | who may ask at all; others only get favours (lower chance, no obedience) |
| `obedience.overrideConscience` | false | let very high obedience override loyalty and promises |

## Watch it in a browser (`viewer`, off by default)

Start it with `npm run viewer` (or `npm start -- --viewer`), or type `!viewer on` in game. Then open **http://localhost:3007**. The page fits the window (no scrolling):
- **Its view:** first person, live, at Minecraft's normal field of view (70; a slider changes it).
  - **Smooth:** the camera glides between the positions and head turns the bot reports, instead of jumping in steps (the **Smooth** button).
  - **Like the game** (the **Sky & hand** button), all from Minecraft's own textures:
    - the sky by time of day, with sunrise and sunset colours;
    - the sun, the moon in its current phase, stars, drifting clouds;
    - fog at the edge of the view, rain or snow when it's outside;
    - darker nights and caves; blue fog under water, orange in lava, red in the Nether;
    - Steve's arm or the item or block it holds, with the swing and the equip dip;
    - cracks on the block it's breaking;
    - the vignette, the pumpkin blur, the camera tilting when it's hit, and "You died!".
  - **View bobbing** while walking, as in the game (the **Bobbing** button), and lower eyes when sneaking.
  - **Drawn from the game's own files** (`viewer.engine: "game"`, the default): blocks, their light and their colours come from the block files of the exact version the bot is on (26.1 included), not from a look-alike:
    - every block state with its own model, turned and chosen as the game does (random rotations and variants included);
    - the game's light: block light and sky light per block, the light map with its warm torch tone and night dimming, soft corner shadows;
    - grass, leaves and water coloured by biome, blended at the borders; animated water, lava, fire, portals and sea lanterns;
    - things the game draws from code: chests, beds, signs with their text, hanging signs, banners (the cloth colour), heads, shulker boxes, decorated pots, bells, end portals;
    - the first start fetches those files once (a few MB, into the save folder next to the bot's memory; `viewer.gameFiles: false` turns that off). Without them, or with `npm run set -- viewer.engine classic`, the older view is used, where blocks newer than 1.21.4 look like the nearest older block.
- **The game's HUD:** hearts, food, the XP bar and the hotbar with the selected slot, drawn with Minecraft's own textures. In the corner, like F3: coordinates, facing, dimension, game mode, day and time, what it's doing and its goal. You always see the coordinates; the page says when the bot itself can't.
- **Chat like the game's:** the last few lines fade out over the view. **T** (or the Chat button) opens the whole history to scroll through, filtered by chat, thoughts or actions, with the message box:
  - **Talk to it:** a message from you as its owner.
  - **!command:** any owner command (**/** opens it in this mode).
  - **Make it say:** it says your text in game chat.
- **Side panel** (the **Panel** button hides it for a full-screen view):
  - **Inventory:** Minecraft's inventory screen with item icons, armor, off-hand, the crafting grid, counts and durability bars; hover for names.
  - **Feelings:** how it feels now and the six feelings underneath, its last thought, and buttons to set a feeling (with a strength, and a lock to keep it).
  - **Goals & tasks:** the overall goal, long-term goals, the current goal and its steps, goals waiting for later, and players' tasks. Add, edit, finish, drop or reorder them; call off a task; or ask it to do something (it decides, like a person).
- **Point things out:** **Point** (P) and click something in the view, or **Circle** (C) and draw around things, then add a note if you like ("mine these", "stay away from that"). It works out exactly which blocks and creatures you meant from its own copy of the world, outlines them in the view, remembers them for a few minutes, and gets your note as if you had said it while pointing.

**Creatures in the view:** every creature of the game is drawn from its own model and texture, with babies, sheep colours, a walking swing, shadows and name tags; players with their armour and what they hold; and dropped items, arrows and thrown things, boats and minecarts, item frames, paintings, armour stands and end crystals. The models come from Mojang's published sample pack and are fetched once into the save folder like the block files; until they are there (or offline) the older models are shown (`viewmodels.js` repairs the worst of those: zombies, sheep, villagers, horses).

**What is still not like the game** (the view is close, not identical):
- no particles (smoke, flames on torches, breaking dust, rain splashes);
- animations of things inside blocks are missing or still: the enchanting table's book, chest lids, bells, the end portal's moving stars (one still layer), banner patterns, a decorated pot's sherds, text on hanging signs, conduits, dragon heads, copper golem statues;
- creatures walk with a simple swing: no attack, eating or special animations (a creeper doesn't swell, a chest boat's lid stays shut);
- the hand and held item are simpler than the game's;
- worlds older than 1.13 use the older view;
- it has been checked against screenshots of made-up scenes and a test server, not side by side with a real 26.1 game. Tell us what you see that is off.

**Always behind a key:** with no `viewer.password`, the bot makes one up the first time (kept in `data/viewer-key.txt`) and prints the full link with it, `http://127.0.0.1:3007/?key=…`. Use that link. A tunnel or port forward (playit, ngrok, a router) reaches the viewer from your own PC, so without the key anyone with the address could give the bot owner commands. Share the plain view at most, never the key.

**A link for watching only, without a key** (off by default): `!viewer watch` turns it on for this session, `!viewer watch off` turns it off, `npm run set -- viewer.watch true` keeps it on. It prints a link ending in `/watch` that shows the view with hearts, food, hotbar and what it is doing, and nothing else.
- **It can't be used to control anything:** no chat, commands, inventory, thoughts, goals or feelings. Those still need the key.
- **No exact coordinates** are shown or sent. What the bot sees is visible, though: name tags, signs, a base. Someone who knows the world can recognise a place.
- **In a manhunt or duel the other side could watch it too.** Turn it off for those.
- At most eight people at a time. It is served by the same address as the viewer, so it goes through a tunnel like playit the same way; share the `/watch` link, not the one with `?key=`.

It only listens on your PC. To watch from another device, set `viewer.host` to `"0.0.0.0"` **and** a `viewer.password`, then open `http://<pc>:3007/?key=<password>`. `viewer.viewDistance` (chunks, default 4) controls how much the browser draws.

## Talking to it out loud (`voice`)

Start it with `npm run viewer` and open **`/voice`** (e.g. http://localhost:3007/voice) on the PC you play on, or on a phone with earbuds. Press Start and leave it open.
- **Hands-free:** say its name ("hey Wanderer, come here"). For 30 seconds after that, or after it speaks, follow-ups need no name, like a conversation. Push-to-talk works on the page itself (the button, or V).
- **Its answers are spoken** on that page, never typed in game chat. Its replies to its owner go to voice whenever a voice page is open.
- **"Show me how…", "explain…", "how do I make…":** (what can be shown; "how do I find diamonds" is simply answered) it explains in a few spoken steps and does each one in the game as it says it (`explainAndShow`). It looks at what it's talking about and outlines it in the viewer, and the next line only starts when the step is done.
- **Engines:**
  - **Browser (default):** Chrome or Edge recognition (your audio goes to Google or Microsoft) and the PC's voices. Nothing to install.
  - **Local (recommended):** `npm run voice-server` runs Whisper (faster-whisper) and Kokoro on the bot's PC, on the CPU so the graphics card stays free for Ollama (SETUP.md → "Fully local speech"). Set `voice.stt`/`voice.tts` to `"server"` with the URLs.
  - Any other OpenAI-compatible server works too: `/v1/audio/transcriptions` (whisper.cpp's server, speaches) and `/v1/audio/speech` (Kokoro-FastAPI, openedai-speech).
  - The page records 16 kHz WAV, so servers don't need ffmpeg. Long answers are spoken sentence by sentence, so the first sentence plays while the next is being made.
- **From another PC:** browsers only allow the microphone on https or on the same PC. Set `viewer.host` to `"0.0.0.0"`, a `viewer.password`, and `viewer.https: true`, then open `https://<bot-pc>:3007/voice?key=<password>`. Click through the certificate warning once (it's the bot's own certificate).
- **In-game voice chat** (Simple Voice Chat, PlasmoVoice) isn't supported: there's no Node client for Simple Voice Chat, and public servers rarely have it.

## In-game voice chat (Simple Voice Chat, `svc`)

On servers with the Simple Voice Chat mod or plugin, the bot joins voice chat by itself and talks and listens like a player with a microphone.
- **Speaking:** its words are spoken through Kokoro (the local voice server) and sent as proximity voice. People near it hear it in game.
- **Hearing:** what players say near it goes through Whisper. It answers when someone says its name, or keeps talking with whoever is already talking with it, in voice. People talking to each other are left alone.
- **You:** when you're close enough to hear it in game, it talks to you there instead of in chat or on the voice page (`svc.preferForOwner`).
- **"Show me how…" by voice** works here too: it explains in voice chat while doing it.
- **Needs:** the voice server (`npm run voice-server`), with `voice.stt` and `voice.tts` set to `"server"`. Nothing to install on the Minecraft server beyond the mod it already has.
- **How:** it implements the mod's own protocol (version 21, the 2.6/2.7 releases): the secret over the Minecraft connection, then encrypted UDP with Opus audio. If a server runs a newer release that refuses it, raise `svc.compatibilityVersion`.
- **Tested** against a fake voice server written from the mod's source code. Not yet on a real server.

## Public servers and minigame networks (`network`)

- **What it notices:** when it's on a minigame network (sidebar scoreboard, named hotbar items like "Game Selector", a store link in the tab list, lots of players).
- **What it reads:** the sidebar, boss bars, titles, the action bar, the named hotbar items and any open menu, plus the commands the server offers (tab completion). All of this goes into its view of the game (`state.server`).
- **Actions:**
  - `useHotbarItem` (open the game selector), `readMenu`, `clickMenu` ("Bed Wars", "Solo", or a slot);
  - `serverCommand`: player commands only (/play, /hub, /party, /friend, /tpa...). Never admin ones.
  - `joinOwner`: walk to you if you're here, or ask you to invite it.
- **`navigateMenus`:** gets somewhere through the menus by itself: "play Treasure Wars solo", "accept EndlessSkys's party invite", "create a party", "go to the hub".
  - It picks the hotbar item that fits (game selector, party/friends menu...) and reads each menu.
  - It clicks the entry that matches best and goes deeper, or backs out and tries another item when an entry leads nowhere.
  - It reports the path it took: "Game Selector → Treasure Wars → Solo".
- **Following you:** party, friend and teleport invites **from its owners** are accepted by themselves:
  - **Java:** it uses the clickable [ACCEPT] or the command the message names, falling back to the menus if the server doesn't know the command.
  - **Bedrock (The Hive), where chat can't be clicked:** it accepts through the menus (`network.inviteVia`: `auto`, `chat` or `menu`).
- **Server notices:** "game starts in 10 seconds", your team, the queue, rewards. They go into its view of the game, so it knows what's happening on servers whose chat is just notifications.
- **Quiet in public:** on a network it doesn't talk in public chat (`chat.publicChat: "auto"`). It talks to you privately, or out loud on the voice page.
- **Limits:**
  - **Accounts:** public servers check accounts, so the bot needs its own Microsoft account with Minecraft (an offline account can't join), and many networks forbid bots, which can get its account banned.
  - **Bedrock networks:** The Hive is Bedrock-only and would go through the Bedrock route. That route can't break blocks or use inventories, and its menu support is early.
  - **Minigames:** the model is slow for fast PvP minigames; its reflexes fight, but it won't play like a skilled player.

## How it plays with you (`play`)

Choose before it joins: `npm run play` asks a few questions, saves the answers and starts the bot. `npm run setup` asks the same.

| Mode | What it is |
| --- | --- |
| `own` (default) | Its own life, as before. |
| `companion` | Plays with you: stays around, helps you first, its own things second. |
| `server` | Part of the group: helps out and shares, and keeps its own base, gear and goals. |
| `neutral` | On nobody's side. Owner orders are requests like anyone's. |
| `rival` | Competes with you, and fights you when it is geared and likes its chances. |
| `manhunt` | Hunts one player after a head start. |
| `pvp` | Duels you or your friends, with rounds and a score. |

- **For one session:** `npm start -- --mode manhunt --target <player> --after 10` (also `--lives`, `--with a,b`, `--role runner`, `--opponents a,b`, `--first-to`).
- **In game:** `!play <mode>`, `!hunt <player> [more players] [with <teammate>] [minutes]`, `!hunt you [minutes]`, `!duel <player> [first to]`, `!share`, `!requests`.
- A mode changes a handful of settings (how it treats its owner, its playstyle). A setting you chose yourself is never changed. Details: [CONFIGURING.md](CONFIGURING.md#how-it-plays-with-you).

### Manhunt (`manhunt.js`)

- **Head start:** starts when the target is in the world and only counts while they are online. The bot uses it to gear up and says when time is running out. It does not touch the target before that, unless it is attacked.
- **Finding them:** from what a player could know. Where it last saw them and which way they ran, what they said in chat, the locator bar (a direction and roughly how far), a tracking compass from a plugin, their base, where they died. It never uses the exact position the server's locator data carries.
- **After a death** it gears up again first (a weapon and food, five minutes at most) and comes back, unless its lives are used up.
- **It ends** when the target dies, when they beat the dragon, at the time limit, when the bot's lives run out, or when the target or an owner calls it off.
- **"stop" pauses it at once** and it asks whether you want the hunt off or a break. "i give up" ends it.
- A player can also ask: "lets do a manhunt, 5 min head start". Nobody is hunted who didn't ask for it or say yes: with others named, it asks them first.
- **Teams:** several runners, several hunters. "lets do a manhunt, me and Kim vs you and Lee", or `!hunt Alex Kim with Lee 10`. It never hits a teammate, whispers them where it saw a runner ("alex by the river, going north"), and goes to where a teammate calls one out.
- **The other way round:** "can we hunt you" or `!hunt you 10`. It gets the head start, keeps away from the hunters, eats and gets its gear on the way, fights when it is cornered or likes its chances, and wins by lasting the time or beating the dragon. "swap" after a round changes sides.

### Duels (`duel.js`)

- "1v1 me", "wanna 1s", "fight me first to 5", "bo3" start one. It lines up, counts down 3 2 1 go, fights the round, keeps the score, and heals up between rounds. "rematch" plays the same rules again.
- **Rounds stop at 3 hearts** unless `play.pvp.until` (or the challenge) says to the death.
- Hits in a duel or a hunt cost no trust and leave no grudge.
- **Servers with a duels plugin** (`/duel <player>`, accept links, a kit menu): it uses the plugin's own command, accepts requests and picks the kit in `play.pvp.kit`.
- **Not on mcpvp.club or networks like it.** Their rules forbid automated clients and their anticheat bans by itself, so the bot warns you and refuses to fight there. Use your own server or a friend's, with a plugin in that style if you like.

### Living with others (`household.js`, `landmarks.js`, `standing.js`)

- **Labelled chests:** a FREE chest with what it has too much of, and a BORROW chest with spare tools. Each gets a sign. It never puts in its best tools, diamonds or what it needs itself, and it never treats someone taking from them as theft.
- **Where it lives:** its own base by default. "you can live with me" and "lets make a base together" make it move in (it brings a bed) or join the group's base, when it likes you well enough. "move out" and it does.
- **It remembers places in words:** named places ("lets call this rocky point"), who lives where, where it or someone else died ("right by the village", "about 60 blocks north of your base"), where it put its chest or table. With F3 knowledge it adds coordinates.
- **Requests for later:** "when you get iron make me a sword", "remind me in 20 min", "let me know if you see a village", "keep the chest stocked with bread", "every night close the door". It keeps them over a restart and does them when the moment comes. Whether it says yes depends on how it feels about you and how big the job is. "nvm" takes the last one back, also when it is already on it.
- **Someone it can't stand** gets a short no that fits what they did, sometimes with what would put it right ("give my stuff back first"). It calls out what smells like a trap, and doesn't say where it is or what it carries.

### Trading with you (`barter.js`, `play.trade`)

- **Say what you want:** "5 iron for a diamond?", "anyone got string? ill give bread", "what do you want for the saddle". It weighs the offer by what things take to get, what it needs right now, how many it has to spare and how much it likes you, then takes it, names another price, or says no.
- **The swap:** it walks over and both sides throw. It throws first for people it trusts or for small things; otherwise you do. Something wrong or too little thrown is noticed and said; the wrong thing comes back.
- **Not paying is remembered:** it waits, reminds you once, then trusts you less and says so next time. Paying later puts it right.
- **It asks too:** when it can't find something it needs and someone it gets on with is close by, it offers a trade.
- Off with `npm run set -- play.trade.enabled false`; only its own asking with `play.trade.ask false`.

### Building something together (`joint.js`, `play.buildTogether`)

- **Start it:** "lets build a house together", "wanna make a tower by the lake with me", "help me build a storage room here".
- **Talk it over:** it looks at the spot and answers with a real plan and what it takes ("a 7x7 spruce house with a pointy roof? 130 spruce planks, 24 logs and 50 cobble"). Change what you like: "bigger", "9x7", "birch walls and a stone roof", "flat roof", "no chimney", "taller", "over there" (where you look), "next to my house", "actually make it a tower".
- **Who gets what:** "ill get the wood, you do the stone". It gets its share and asks for yours when that is what is missing. Meanwhile it builds what goes without it, and gets it itself when nothing comes.
- **Then "go".** It builds; you can place blocks too, and fitting ones of yours stay. "how much is left" gets an answer, "make the rest birch" changes the rest, "stop" pauses, "continue" goes on, "forget the house" ends it. It carries on after a restart.
- **What it can't do yet:** more than one floor, basements, pools, balconies. It says so. How big and fancy it gets depends on its building level.

### Slang and pace (`slang.js`, `chat.pace`)

- Player shorthand ("wya", "tryna", "ngl", "kys lol jk") is read as plain English by the rules, and explained to the model. It recognises joking and trash talk, so they don't cost trust.
- A quick question gets a quick answer. A real question ("should we build by the mountain or the river first") gets more time, the main model instead of the fast one, and a "hm let me think" if it takes a while.

## PvP for fun

- **Friendly spars:** "1v1 me", "let's pvp". It always takes its owner up on it (others depending on how it likes them).
  - On a normal server it fights for real (its combat skills, by level) but stops when either side drops to 3 hearts, says "gg", and nobody loses their stuff.
  - "to the death" (or an arena) fights it out. `pvp.sparStopHealth` sets where it stops.
- **PvP minigames:** duels, SkyWars, Bed Wars, The Bridge, sumo, FFA, UHC, Treasure Wars... It recognises them from the scoreboard, boss bars and titles, but not in the lobby or while waiting in the cage.
  - Once the game is on, it goes after the nearest enemy it can see, including you if you're on the other side.
  - It never attacks a teammate (read from the scoreboard teams and name colours).
  - Server PvP rules don't stop it inside the game.
  - The model still decides the rest: objectives, loot, bridging, beds. Master and Impossible bots also read up on the minigame (below).

## Reading up online (`research`, Master and Impossible only)

The best bots look things up like a dedicated player reading the wiki and guides:
- **Lookups:** how a server's minigame works, good redstone designs, building ideas, strategies.
- **Sources:** DuckDuckGo (no key needed; or your own SearXNG with `research.searxngUrl`, or Brave Search with `research.braveKey`) and the Minecraft Wiki's API.
- **What it keeps:** it reads the top pages and keeps a few short practical notes, with sources. They're saved, and the ones that fit what it's doing go into its decisions from then on.
- **How:** the `research` action, plus the first time it plays a minigame on a network it reads up on it by itself (`research.autoMinigames`).
- **Queries** only contain the topic (and a public server's address for its minigames), never anything about you.
- **Only for Master and Impossible**, by configured level (`research.minLevel`); `research.enabled: false` turns it off.
- **Limit:** a redstone design or a build it reads about becomes notes for the model. Building it in code still only works for the designs it knows (see Redstone).

## Game modes and coordinates

**Game modes:** it reads the game mode and plays accordingly.
- **Creative:** no reflexes or survival routines; `obtainItem` takes things straight from the creative inventory; it builds freely.
- **Adventure:** no breaking or placing blocks, and no digging while walking.
- **Spectator:** it only looks, follows and talks.
- **Hardcore:** it's told it has one life, and it never dies on purpose.

**Turning:** it turns its head over a few ticks like a person (faster at higher skill), instead of snapping. Walking a path, fighting, reflexes and aimed placements stay instant. `behavior.smoothTurning: false` turns this off.

**Coordinates (F3):** it only knows its own coordinates if it knows the F3 screen.
- **Simple and up** know it from the start. **Beginners** learn it when someone tells them ("press f3 to see your coords").
- **Servers can hide them:** when a server hides F3 coordinates (`reducedDebugInfo`), it doesn't see them, however smart it is.
- **Without F3** it thinks in "6 east, 2 down" from itself, and its actions take `dx, dy, dz`.
- **Override:** `perception.coordinates: true/false`.

## Goals (`goals`)

It always knows what it's working toward, on four levels:
- an **overall goal** ("become the best builder on the server");
- a few **long-term goals** that serve it ("build a castle on the hill");
- the **current goal** ("gather 64 cobblestone");
- the **steps** for that ("craft a stone pickaxe → find a cave → mine cobblestone").

**Where goals come from:**
- **Set** in your config (`config.local.json`) or by an owner in chat (`!goal`). Set goals stay until they're done or an owner changes them.
- **Made up by the bot** from its personality, ambitions and situation, if `goals.selfDirected` is on. It changes its own goals as it goes.

**How it works toward them:**
- Every decision aims at the current step, and reports progress: step done, goal done, stuck, or "changed my mind".
- Something urgent becomes a **detour** (eat, flee, help someone) and the plan waits, so it comes back to what it was doing.
- A detour that lasts a few minutes means it really did change its mind (its own goals only).
- Now and then, and whenever a goal finishes or gets stuck, a low-priority planning call steps back and revises the whole tree. It never blocks playing.

All of it is saved in `data/brain.json` and shows in every decision prompt. **How to set it:** [CONFIGURING.md → Goals](CONFIGURING.md#goals).

### Getting away, and shutting itself in (`escape.js`, `hide.js`, `scaffold.js`)

**Running away** is one decision, kept: it picks the way out that leads away from everything after it, over open, dry ground, and runs that line in stretches of up to 14 blocks until the threat is far behind or out of sight. It only picks again when something turns up ahead. A zombie is never a reason to panic (it can be out-walked), and a pickaxe or a shovel counts as something to fight with.

**When running doesn't shake them** and it can't win, it shuts itself in, the way players do on a bad night. Which ways it knows goes by its survival level, or by being told in chat ("just dig down and put a block over your head"):
- dig three blocks down and put a block over its head;
- put blocks around and over itself where it stands;
- dig two blocks into a hillside or cave wall and close it behind itself;
- pillar up beside a tree, go down through the leaves and stand on the trunk inside the crown (not against spiders).

Shut in, nothing reaches it, so it takes the time to think things over once, and then only does quiet things (eat, craft in its pockets, talk) until it's quiet outside or morning. Then it opens up and takes its blocks back.

**Blocks to get past things.** With cheap blocks to spare it builds up and over instead of digging through, which is faster. Blocks that a build, a request or an errand is waiting for are left alone, unless it is in real trouble: then any block goes down.

## Reflexes (`reflexes`)

The LLM is far too slow for danger: even a fast model takes most of a second, and on a 6 GB card a decision takes seconds. So falls, lava and getting hit never go through it. `reflexes.js` checks the body **20 times a second** and acts after a human reaction time (≈420 ms for a Beginner, ≈70 ms for Impossible). It stops the current action, and the LLM hears about it afterwards ("you fell 22 blocks and water-bucket clutched").

**Falls.** Every tick it simulates the fall (gravity, drag, what's below). That gives where it will land, how many ticks it has, and the damage, counting Feather Falling, Protection, jump boost, slow falling, and soft landings like water, slime, hay, beds and powder snow. If the fall will hurt, it scores every save it knows and has the items for. The score is the chance of pulling it off × the damage it prevents, minus what it costs. Then it does the best one:

| Save | Known from | Notes |
| --- | --- | --- |
| Steer onto water / slime / hay | Simple | air-strafes toward it; shallow water from very high up doesn't count |
| Block against the edge it slipped off | Mediocre | lands one to three blocks down instead of at the bottom |
| Slime block / cobweb / hay bale | Mediocre | placed on the landing spot (hay only takes 80% off) |
| Water bucket | Complicated | not in the Nether; scoops the water back up |
| Totem to the off-hand | Complicated | when the fall would kill and nothing else is sure |
| Ender pearl at the ground | Advanced | costs the pearl's 5 damage |
| Elytra | Advanced | opens it and glides, keeping the descent slow enough that the game resets the fall |
| Powder snow bucket, slow falling | Advanced | |
| Crouch at the edge against knockback | Elite | so a hit can't push it off a ledge |
| Ladder / vine on a wall, scaffolding | Master | caught on the way down |
| Boat clutch | Master | places a boat, gets in before landing, breaks it after |
| Mace smash on a mob below | Master | a mace hit resets fall damage; never a player or someone's pet |
| Jump onto a mount or a cart | Master | |
| Crouch-clutch | Impossible | a block under its feet the instant it slips, with no reaction delay |
| Wall / ledge pearl | Impossible | pearls into a wall or onto a ledge low down; works over lava or the void |
| Frame-perfect timing | Impossible | no penalty for windows under a tick (falls from 50+ blocks) |

**How well it does them** comes from survival skill and practice. A Complicated player water-clutches a 20-block fall ~90% of the time and an Advanced one ~97%. An Advanced player who has learned the boat clutch only lands it ~60% of the time, a Master ~87%. Very long falls leave less than a tick with the ground in reach, so they're hard for everyone except Impossible. A miss is acted out like a real fumble: the click comes a moment too late.

**Learning saves.** A Beginner knows none of these. After a fall that hurts, it may realise what would have helped, if it was carrying the item and the trick isn't far beyond it. A player can also teach it in chat ("place a water bucket right before you land"). With enough practice a Beginner keeps growing past the Advanced level and can end up better than a Master, but it takes a long time. Learned saves and practice are saved in `data/brain.json`.

**Other dangers:**
- **Lava:** pours water if it can, then jumps and sprints to the nearest cool block; drinks fire resistance if it's stuck.
- **Fire:** water bucket, or the nearest water.
- **Drowning:** sharper players react to the air bar sooner. It swims straight up if there's air, otherwise to the nearest surface. With no way up in reach it uses what players use: a water breathing potion, a bubble column nearby (it stays in it while the air comes back), a door placed on the floor for a pocket of air (from the middle levels up), and as a last resort an empty bucket on the water at its face (higher levels). Beginners can work these out after nearly drowning, or be told in chat.
- **Suffocation:** digs out, or moves.
- **Lit TNT:** runs.
- The pathfinder avoids tripwires, magma, berry bushes, powder snow, campfires, cactus and wither roses.

**Getting hit:**
- **One punch:** it flinches, stops for a moment and turns toward the hit. Sharp players look straight at the attacker. A Beginner turns roughly the right way and then looks around ("where did that come from?").
- **A real attack** (a weapon, repeated hits, or someone it already distrusts): weapon in hand and shield to the off-hand. The fight-or-flight decision follows at once, even if the LLM is in the middle of thinking (that answer is thrown away).
- **Talking it down:** a player can talk it out of a fight ("ok ok sorry, truce"). It decides on the spot, from how much it likes and trusts them, its forgiveness, how hard they hit it, and whether they're still swinging. Someone who breaks a truce won't get another one easily.
- **The mind still decides:** reflexes start fights fast, but every `pvp.rethinkSeconds` (6) during a fight with a player, the LLM is asked whether to keep going, stop or run. The fight carries on while it thinks, so it doesn't lag. It can stop because they apologised, it's pointless, or they're a friend, and it can say something while doing it.
- **Chat and actions stay in step:** what just happened (fights, saves, truces, goal changes, deaths) goes into every chat reply. So when it says "fine, truce", it really has stopped, and it can tell people how it survived that fall.

| Option | Default | |
| --- | --- | --- |
| `reflexes.enabled` / `falls` / `hazards` / `hitReactions` / `truce` | `true` | switch parts off (all settable in game with `!set`) |
| `reflexes.reactionMs` | `null` | a fixed reaction time instead of the skill-based one (about 0.4 s for a beginner, 0.18 s for a master, 0.07 s for Impossible). It holds for the flinch and for fighting back or running |
| `reflexes.learnSaves` | `true` | learn saves from experience and chat |

## Combat and learning (`pvp`, `learning`)

`attackTarget` hands the fight to `combat.js`, which runs about 20 updates per second and uses whatever the bot carries:

| Tactic | What it does |
| --- | --- |
| **Melee** | Crits (hit while falling), sprint-reset w-taps, strafing, shield blocking between swings, and each weapon's 1.9+ cooldown (item swaps reset it). |
| **Axe + sword** | An axe hit knocks a raised shield down for 5 seconds; the `comboAxe` style opens with a heavy axe crit and follows with quick sword hits. Blocking is read from the target's metadata. |
| **Bow / crossbow** | Real projectile physics (gravity + drag, simulated per tick), leading moving targets. Shoots at range, then switches to melee when they close in. Crossbows load and fire. |
| **Mace** | Throws a wind charge at its feet to launch upward, swaps to the mace mid-air and smashes on the way down. Also drops onto targets from high ground. |
| **Potions** | Drinks strength/swiftness (and fire resistance against fire mobs) before serious fights. Throws splash harming/poison/weakness/slowness at enemies. Healing hurts undead and harming heals them, so it picks accordingly. |
| **Staying alive** | At low health: totem into the off-hand, splash or drink healing, golden apples (backing off to eat), regeneration, fire resistance or water when burning. Water-bucket clutch when falling hard, any time. |
| **Utility** | A cobweb at a close attacker's feet, and an ender pearl away from a fight it's losing. |
| **Mob tactics** | Creepers: hit and run (or shoot). Skeletons and pillagers: shield up and close in. Slimes and magma cubes: keeps going until every split piece is dead. Breezes and endermen: no arrows. Witches: rush. Phantoms: wait for the swoop. Wardens: run. |

It **learns which style works**. The styles are `aggressive`, `balanced`, `cautious`, `hitAndRun`, plus `comboAxe` (with an axe and sword), `ranged` (with a bow or crossbow and arrows) and `mace` (with a mace and wind charges). Only styles its current kit supports are considered. Stats are tracked per opponent (each mob type, each player, and players as a group). An epsilon-greedy bandit picks the best-known style and sometimes experiments (`learning.epsilon`). Retreat thresholds adapt: it backs off earlier against things that beat it, and stays in longer against things it beats easily.

It also learns:
- **Danger zones**: places where it died to lava, falls or drowning, or got stuck. The pathfinder routes around them, and they show up in the prompt.
- **Movement**: repeated fall damage while moving switches risky parkour off for 20 minutes.
- **Lessons**: after deaths, lost fights, fights with players and failure streaks, the LLM writes a one-line lesson ("Tester attacks without warning; keep distance when he has a sword out"). Lessons are deduplicated, reinforced when repeated, and shown in every decision prompt.

PvP rules (`pvp.mode`):
- `never`: it won't fight players.
- `defensive` (default): it fights only players who attack it or are hostile.
- `always`: it can fight anyone.

Players can ask for a duel ("1v1 me"), and `allowSparring` lets the bot accept. `neverAttackOwners` and `behavior.protectedPlayers` always apply.

Everything is saved to `data/brain.json` every 30s and on shutdown, so relationships and experience carry across sessions.

## Knowledge (`knowledge.js`)

The bot knows Minecraft the way an experienced player does:
- **Know-how:** 192 hand-written notes on progression, tool tiers, ore heights (1.18+), food and farming, brewing ingredients, enchanting, villagers, the Nether and the End, combat items, mob behaviour, dangers and building. The most relevant few are added to each decision prompt based on its goal, task, inventory and surroundings.
- **Game data:** precise answers from the server version's own data — recipes ("6 planks (any wood) + 1 iron_ingot → shield"), smelting, which blocks drop an item and the minimum tool, mob drops, stack size, durability, food value and blast resistance.
- **What every thing is and does** (`itemsense.js`): something useful for every block and item in the version it plays (checked for 1.16.5, 1.20.4, 1.21.4 and 26.1):
  - what it is and does: containers, each villager's workstation, redstone parts, lights, climbable, falling and harmful blocks, crops, ores, tools, armor, dyes, templates, potion ingredients;
  - how much it smelts as fuel;
  - what it can be crafted into (the game's recipes, reversed).
  
  Newer content a small model doesn't know has written notes: trial chambers and vaults, the mace and breeze, the crafter and copper bulb, archaeology, the creaking, happy ghasts, the copper golem, spears. Each note is tied to its item or creature and only used when the version has it, so it never talks about things that aren't in its game.
  
  Each decision lists the unusual things it carries or sees. A player who wouldn't know yet (by knowledge level) reads "you don't know what this is for yet".
- **The Nether in full:** all four structures (fortresses, the four kinds of bastion, ruined portals, fossils), the five biomes and what lives in each, every ore and resource and how to get it (quartz, nether gold, glowstone, nether wart, ancient debris at y 15 by tunnelling or blasting with beds or TNT), and what to watch for: piglins and gold armor, what angers them and the hopper trick, bartering, brutes, hoglins and warped fungus, ghast fireballs, hidden lava, no water, exploding beds, portal pairing at 1:8, striders, lodestones, happy ghasts. Notes that depend on the version say so.
- **Small things players know:** how to get air under water without a potion, hunger and healing, Fortune and Silk Touch, crossing lava with water, powder snow, scaffolding, ender chests, villager breeding, the End's outer islands. Tricks that could not be confirmed for 26.1 come with a warning, e.g. climbing a door by closing it on yourself (an old bug, listed for 1.7 to 1.9): "try it somewhere safe first".
- **The `knowledge` action:** the LLM can look anything up instantly ("how do i make a bucket", "brewing", "mace"). Running out of building materials also tells it how to get them.

## Understanding, learning and doing what's asked

**Replies with context** (`chatcontext.js`): every chat reply gets a facts sheet.
- Where it is (coordinates only if it knows them).
- What it remembers that fits your message: places, who built what, what is in which chest.
- Where the speaker is, what they hold and what they're doing.
- Everything it carries.
- What it's doing and planning, and for whom.
- What it can and can't do.

On top of that, every item, block or creature the message names is looked up ("how do you make a beacon", "seen any creepers?") in the game data and its own notes, limited to what its knowledge level allows. It's told to answer from those facts with real numbers and places, and to say "no idea" rather than make something up.

**A truth check on what it says** (`chatcontext.groundingIssues`): before a reply goes out, it's checked against the facts.
- **What counts as untrue:** claiming to carry something it doesn't, or far more than it has ("i have 5 diamonds" with none); coordinates it can't know; flying or teleporting.
- **What happens:** it writes the reply again with the corrections. If the second try is still wrong, the untrue sentence is cut.
- **Its own things:** asked where its table is or whether it has iron, the facts say outright what it carries, what is in its chests and what stands where.
- **Left alone:** questions, "i don't have…", "if i had…" and ordinary phrases ("got it", "i have to go").

**Asking when a request is too vague** (`requests.missing` / `fillIn`): "can you get me some stuff", "go fight" or "build something" get a question back ("what do you need?", "who?", "build what?") instead of a guess. Your next message within 90 seconds is taken as the answer, and "like 20 cobblestone" completes the request. "nvm" drops it.

**"Why did you do that?"**: the facts for a reply include its last few actions, whether they worked, and the reason it had.

**What players are doing** (`activity.js`):
- **What it reads:** mining, chopping, building with a block, tilling, planting, harvesting, fighting, running away, coming over, walking off, sneaking, standing around.
- **The evidence:** blocks that break or appear next to someone who's swinging, what they hold, how they move, who they hit.
- **Where it shows up:** each player in its view of the moment carries a `doing` line, and so do its replies ("nice wall", "need a hand?").
- **"Help me":** that means helping with what they're doing: mining the same block, chopping, farming, or fetching more of what they build with.

**Requests that become real actions** (`requests.js`): besides gathering, crafting, giving, coming, following, fighting and protecting, it turns requests into its own actions:
- build a house, base or tower (plan first, then build);
- make a farm, plant, harvest, breed animals;
- go to coordinates, go home, find something;
- strip mine for an ore, light an area up, sleep, put things away, drop things;
- fish, bridge, pillar up, dig in for the night;
- show someone how to do something, emote.

Anything else is handed to the small model to pick one of its actions.

**Learning** (`experience.js`, saved with the bot):
- **Outcomes:** every action's result is filed with the situation: above ground or underground, day or night, which pickaxe. Decisions see "mineBlock iron_ore (underground, night, wooden pickaxe): failed 3 of 3 times (NO_SUITABLE_TOOL)", or what reliably works.
- **Requests:** a request the model worked out, once done successfully, is remembered, and the next one like it is done straight away. One that keeps failing is forgotten.
- **New things:** the first time it sees a creature or block, it notes what it knows about it (or that it has no idea), gets curious, and thinks that moment through properly.

## Reading a fight, and bluffing (`fightjudge.js`)

The old rule was "run at 7 health". Now it reads the fight twice a second from what the fight is showing: the damage going each way, how long each side lasts at that rate, and what it can still fall back on (a totem, golden apples, healing potions, food).

- **Push while hurt** when the other one goes down first ("3 hearts, but they're one hit from dead"), or when it has a totem or an apple to use.
- **Back off, heal, come back** (a tactical retreat, not running away): it breaks away, eats the best thing it has once there's room, and goes back in. From Advanced level, if the other player stays glued to its back, it turns on them instead.
- **Leave early** when it's simply outmatched, before it's too hurt to get away (Complicated level and up).
- **Fight when cornered:** if it can't outrun what's chasing it and has no pearl, it turns and fights.
- **Nerve** comes from `mind.riskTolerance`: the same close fight, a bold bot stays in and a careful one leaves.
- **By level:** Beginners don't read fights at all and panic at low health; the better the player, the less it misjudges who's winning.
- **Afterwards** it knows what it did ("backed off to heal once and went back in", "kept pushing while low because the fight could still be won"), and the mid-fight check-in sees the same read.

**Truth and bluffing:** with friends and strangers it tells the truth, and its replies are checked against the facts. With an enemy (someone marked hostile, someone it's fighting, or someone who hit it in the last minute; not a sparring partner) it plays like a player: it never gives away its health, gear or base, sounds confident when hurt, and may taunt or bluff. The truth check is off for enemies.

**What it knows about fighting and the game's quirks** (`knowledge.js`, 111 notes, each with the level a player needs to know it):
- **Level 1–2:** attack cooldown, crits, shields and axes, mob habits.
- **Level 3–4:**
  - sprint resetting (w-tap), strafing, counting hits before running, healing mid-fight, pearls, bows;
  - jump resets and high ground, feints, hit timing;
  - mace numbers, spears (including the 26.1 change), dirty tricks, potions, Nether mobs.
- **Level 5–6:**
  - stun slams, crystal and anchor PvP, elytra-mace dives, the ender dragon;
  - attribute swapping (works up to 26.1, changed in 26.2, often patched or banned on servers).
- **Bugs and quirks:**
  - boats trapping mobs, soft landings, ghost blocks, crawling, anvil costs, bubble elevators;
  - quasi-connectivity, villager cure discounts (once since 1.20.2), ominous bottles, spawning rules, ice boat roads;
  - pearl and portal chunk loaders, TNT and carpet dupers (with the server-rules warning);
  - bedrock breaking and sand dupers (top level only).

## The Nether, brewing, the anvil, pets (`nether.js`, `stations.js`, `animals.js`)

- **`buildNetherPortal`:** 10 obsidian in a 4x5 frame on a flat free spot next to it, corners from any cheap block, lit with flint and steel. It says what's missing otherwise.
- **`enterPortal`:** walks into the nearest portal (or one it remembers) and waits for the other side; it works both ways. Portals are on its mental map.
- **By itself:** fully geared (a diamond pickaxe, at the highest knowledge levels), its menu goes: obsidian → flint and steel → build the portal → go through. In the Nether: look for a fortress for blaze rods, leave when hurt or starving, come back with 6 rods.
- **`brewPotion`:** an effect by name (healing, swiftness, strength, fire resistance, regeneration, night vision, water breathing, leaping, slow falling, poison, weakness), with `long`, `strong` or `splash`. It knows the stages (nether wart, the ingredient, the modifier) and that blaze powder is the fuel, and lists what's missing.
- **`useAnvil`:** repair or combine an item with another of its kind, its material or an enchanted book, and/or rename it.
- **`tameAnimal`:** a wolf with bones, a cat with raw fish, a parrot with seeds, or a horse, donkey, mule or llama by getting on until it accepts. Never someone else's pet.
- **`mountUp` / `dismount`:** get in a boat or minecart or on an animal (the seat next to a friend, say). To travel with it itself, see the next section.
- **In the Nether:**
  - It gets golden boots before the first trip and wears one gold piece the whole time it is there (piglins attack anyone without gold); back home the better armor goes on again.
  - With the highest knowledge levels and a diamond pickaxe it stays for **ancient debris**: `stripMine` with `ore: "debris"` tunnels at y 15 (also `quartz` and Nether `gold`).
  - Tools and armor aren't on its list while it is there: those come from Overworld ores.
  - It remembers where it saw fortresses, bastions, ruined portals, fossils, glowstone, nether wart, warped and crimson forests, piglins, hoglins, endermen and striders.

## Boats and horses (`riding.js`)

The game moves a boat or a horse on the rider's own computer and tells the server where it went; the bot's client library doesn't do that part, so this file does: it simulates the vehicle tick by tick with the game's numbers and sends the same packets a player's game sends.

- **`rideTo`:** where to (x and z, a place it knows, or a player), and optionally `by: boat` or `by: horse`.
  - **Boat:** one it is sitting in, a free one within 8 blocks, or one it carries: it puts it on the water, gets in, and picks it up again at the other end. It finds a route through open water (round islands, not across them), paddles at a boat's real speed, and lets it glide to a stop.
  - **Horse, donkey, mule, camel:** only its own (one it tamed), with a saddle, which it puts on if it carries one. It routes over land with the horse's real width, steps up single blocks, avoids lava, cactus, deep water and gaps too narrow for a horse.
  - It ends as near as the water or the ground allows and says how far is left.
- **While riding,** walking somewhere far away uses the ride; anything close, or anything that needs hands, makes it get off first. It gets off before a fight.
- **It notices when it isn't in control:** a passenger seat, or a horse without a saddle. The server keeps putting the vehicle back, and after a few of those it stops and says why.
- **Requests:** "sail to the village", "take the boat home", "ride over to me", "ride your horse to 120 -40".
- **Not covered:** minecarts (rails decide), pigs and striders, jumping a horse over gaps, boats on ice roads, flying a happy ghast.
- **Tested** on a simulated lake and hillside (speed never above the vehicle's, never through land or walls, the right keys and packets). **Not yet tried on a real server**: the first trips on yours will show whether the server accepts every move.

## The End (`ender.js`)

For the top knowledge levels, as steps on its own menu once it has been to the Nether:

1. **Eyes of ender:** ender pearls (endermen; it also knows piglins barter them) and blaze powder, 12 for the frame and two to throw.
2. **`findStronghold`:** throws an eye, watches which way it flies, walks up to 200 blocks that way and throws again. Two throws from different places cross at the stronghold, so the second leg goes straight there. When the eye dives into the ground it digs down to the stone bricks. One shortcut, said plainly: once inside, it goes to the portal room directly instead of searching the corridors.
3. **`activateEndPortal`:** counts the empty frames (so it stops collecting eyes it doesn't need) and fills them.
4. **Kit for the dragon:** a bow, a stack of arrows, blocks, a chestplate, a sword, a water bucket, a dozen food.
5. **`enterEndPortal`**, then **`fightDragon`** a couple of minutes at a time: eats when hurt, steps out of dragon's breath, shoots the crystals off the towers, climbs to the two caged ones and breaks the bars, then arrows while the dragon flies and the sword on its head when it perches.
6. **Home:** it answers the credits and steps into the fountain.

"find the stronghold", "open the end portal", "let's kill the dragon" start the same actions on request. **Tested** in parts only (reading an eye's flight, crossing two throws, what's missing, the menu order). The stronghold search and the dragon fight have **never run against a real game**: the test server has no End.

## Spears (`spear.js`)

On versions that have them (1.21.11 and later, so 26.1). Hardly anyone makes a spear, and neither does the bot, unless it has a reason:

| Who | What it does with a spear |
| --- | --- |
| **A spear main** (it chose the spear as its weapon) | Makes one instead of a sword and upgrades it (stone, iron, diamond). Fights with it first, keeps people on the end of it, opens with a charge on foot, lunges. It is two levels ahead of others with it, because that is what it practises. |
| **Someone who knows its tricks** (top knowledge levels, or told in chat, and a good fighter) | Doesn't make one. If it has one, it uses it next to its real weapon: a poke from outside sword reach, a lunge to close the gap, a charge when diving onto someone, lance passes from a horse. |
| **Someone trying one out** (it got curious, see below) | Makes one stone or iron spear once it has a sword and a pickaxe, and practises on monsters it can take. Jabs only at first and misses a lot; pokes from range after 20 hits, the charge and the lunge after 50, a run-up and the saddle after 100. Puts it away in the middle of a fight that is going badly. |
| **Everyone else** | Leaves it alone and fights with a sword or axe. Jabs with it only when it is the only weapon it has. |

- **How it becomes a spear main:** say so in its personality when you set it up ("a spear main", "fights with a lance"), or set `behavior.mainWeapon` to `spear` (in game: `!set behavior.mainWeapon spear`). The same setting takes `sword`, `axe`, `mace` or `trident` to put that weapon first.
- **Trying one out of curiosity:** a bot that likes new things can decide to make a spear and learn it.
  - **How it starts:** every ten minutes of play there is a small chance it gets the itch: about 1% for an incurious bot, 10 to 20% for a curious one (`mind.curiosity`, traits like curious, adventurous or creative, a fighter's playstyle). Seeing a player carry a spear, hearing one talked up in chat, or learning its tricks raises that. "Make a spear and see what it's like" then appears among its options. A spear it finds or is given may be kept to try as well.
  - **Practice:** it only practises when it's healthy (7 hearts or more), on monsters, and on players only in a friendly spar until it has 50 hits. Below 5 hearts the spear goes away and its real weapon comes out.
  - **How it ends:** every fight moves how much it likes the spear. Clean wins raise it; putting it away, losing or running lower it. After three fights it can't stand it gives up ("not for me") and doesn't think about spears again for three hours. With 50 or more hits and a real liking for it, the spear becomes its weapon and it is a spear main from then on (unless you set `behavior.mainWeapon`). All of this is saved.
  - **It knows it:** its hints and its chat facts say where it stands ("trying out a spear, 14 hits in, getting the hang of it"), so it can talk about it truthfully.
- **Lance passes:** on its own saddled horse, with a spear, a main or an expert doesn't get off for the fight straight away. It lowers the spear, rides straight at the target at a gallop looking down the spear, through and out the other side, turns and comes again (up to five passes). It pulls up before a drop, lava or a wall, and gets down to finish on foot.
- **Jab:** from 2 to 4.5 blocks. **Charge:** the game works the damage out from the closing speed, so it is for dives, horses and (for a main) a run-up of 7 blocks or more. **Lunge** (the enchantment): a jab from further out, when it isn't hungry.
- **What it knows but doesn't do:** attribute swapping with a spear (reach swaps, lunge swaps). The notes explain it, and knowing it is part of why an expert carries a spear at all. The same-tick swap itself isn't built: I couldn't confirm the exact order of the two packets from here, and a wrong guess would just waste hits.
- **Could not be confirmed:** how the game sends a jab (a "stab" action, written from memory of the 1.21.11 protocol). If four jabs in a row hit nothing, it stops using the jab for that fight and attacks normally with the spear instead. The lance pass has only run on a simulated field.

## Watching, talking, and showing the way

- **Learning by watching:** seeing a player mine, chop, farm, build or fight gives a little practice in that skill and sometimes a fact that fits. It also notes where the ore or trees they worked were. "Watch me" or "let me show you" makes it follow and study, which teaches more.
- **Conversations that carry over:** when a chat goes quiet, it keeps one line about what was said and anything left open ("he's going to show me his castle"). Next time, that's in front of it.
- **Its own questions:** now and then, by curiosity, it asks a nearby player about what they're building or mining, about an item they hold that it doesn't know, or about something left open last time.
- **Directions:** "where's the village?" gets "about 424 blocks north-east", from itself and from where you stand. It gives coordinates only if it knows them.
- **`guidePlayer`:** "take me to your base" (or the village, trees, the portal, coordinates): it walks ahead in short legs, looks back and waits for you, and stops politely if you don't follow.

## Villager trading and enchanting (`trading.js`)

- **`tradeWithVillager`:** it walks up to a villager or wandering trader and reads the offers.
  - `want: "list"` reports what's offered, and it remembers that.
  - An item name buys it when someone nearby sells it and it can pay, as many as asked or as many as it can afford.
  - `want: "emerald"` sells them what they buy.
  - It says why when it can't: sold out, or "it costs 1 emerald and you have 0".
- **`enchantItem`:** puts the item and lapis in a nearby enchanting table and takes the best of the three options it has the levels and lapis for (or the `slot` asked for).
  - "pickaxe" means its best plain pickaxe.
  - It says what's missing: no table, no lapis, or not enough levels (with what each option needs).
- **By itself:** with lapis, 5+ levels and a table close by, enchanting its best plain tool is on its menu (from Complicated knowledge up). After the diamond pickaxe the menu goes on to a diamond sword and armor as diamonds come in, more diamonds, and an enchanting table.
- **Requests:** "buy some bread from the villager", "sell your wheat to the farmer", "enchant your pickaxe".

## Farming (`farming.js`)

Food that keeps coming, like a player's first farm:
- **`plantCrops`:** a field next to water.
  - No seeds: it punches grass for them first.
  - No water nearby: it pours its water bucket into a hole in the middle, or plants dry, which grows slower.
  - It tills with its hoe and plants wheat, carrots, potatoes or beetroot.
  - The field goes on its mental map, and an old bare field is replanted first.
- **`harvestCrops`:** only ripe crops, and only on its own fields (or one its owner sends it to with `anyField`). It breaks them, picks the harvest up and replants. With nothing ripe it uses bone meal if it has some.
- **`breedAnimals`:** feeds two adults their food for a baby: wheat for cows, sheep and goats, carrots, potatoes or beetroot for pigs, seeds for chickens, carrots for rabbits. Not pets, named animals or animals in someone's pen, and each animal waits the game's 5 minutes before it can breed again.
- **When it farms by itself:** a wheat field is on the menu once it has an iron pickaxe and torches and is short of food (a hoe first if it has none). Harvesting comes up when it's back near its field after 20 minutes, and breeding when there's a pair, their food and little else to eat.

## Building (`building.js`)

`planBuilding` takes the bot's own **concept** ("cozy spruce cabin with a porch by the lake") and a purpose: house, shelter, storage, workshop, lookout or hut.
- **Reading the land:** it reads a heightmap around itself and picks a site, scoring flatness, water, trees, distance and danger zones. It never builds over anyone else's blocks.
- **Fitting the terrain:**
  - small bumps → **flattened**;
  - moderate slopes → **cut-and-fill terrace** with a stone foundation;
  - steep ground or water → **stilts** with steps down to the ground;
  - hillside burrows → **dug into the hill**, with earth over the roof.
  
  A one-block apron around the build is smoothed, and trees in the way are cleared.
- **Unique designs:** the design combines familiar construction pieces:
  - log-frame corners, walls, windows in a rhythm, a door on the most open side;
  - gable, hip, A-frame or flat roofs (stepped two blocks thick so every block is supported), with overhangs;
  - chimney, porch with fence posts, battlements, a lookout ladder;
  - furniture that fits the purpose (bed, chests, crafting table, furnaces, torches).
  
  A seeded generator varies the style, proportions, roof, window rhythm, door side, overhang, extras and accent materials using the concept, the site and the bot's name. It names the result too ("Wanderer's Hillside Cabin").
- **Order:** floor, corner posts, walls, roof. Within each it goes round to the nearest next block, digs a few ahead before switching back to its planks, and hops off a roof it can't walk down from.
- **Materials:** chosen from what it has, falling back to similar blocks (any planks, any logs, stone-like blocks) when it runs low.
- **Building it:** `build` places a few dozen blocks per call, supports first, digging out whatever is in the way. If materials run out it says exactly what's missing and how to get it. Plans are saved, so a build continues after a restart. `!build` shows progress.

## Natural pacing

- **It keeps at what it decided** (`routines.js`), so the model isn't asked again after every block:
  - When the step it's on names an amount ("chop 20 logs", "mine 8 cobblestone") and it starts mining or crafting toward it, getting all of it becomes one routine (any kind of log counts for wood).
  - When it sets off to find something ("find trees", "look for a village", "find cows"), it keeps exploring until that's in sight.
  - When it goes strip mining, it keeps tunnelling until ore turns up.
  - It thinks again when the routine is done or stuck, or something happens: danger, a request, the plan changing.
- **Thinking while moving:** while an action runs, it already works out the next one (`loop.prethink`) and uses that answer if nothing changed meanwhile. Busy work fills the rest.
- **As long as the moment allows** (`loop.thinking`):
  - **No time (code, instantly):** danger with an urgent option (a fight worth taking, running away, eating) or something urgent with only one sensible answer: done at once, no model.
  - **A split second (`quickMs`, 1.5 s by default):** something urgent with a real choice: the small model gets a tiny prompt (health, food, threats, the last thing that happened, the numbered options) and answers with one number; if it's late, the best option goes ahead.
  - **Calm:** the full decision when something is new (someone talked, the goal changed or ended, things keep failing, a task for someone, a quick pick went wrong, or 90 s since it last thought things over), or when the model is fast anyway (under `fastEnoughMs`, 3 s, measured on your PC). Otherwise a quick pick from the options with the short description of the moment, where the last choice, "none of these: think it over", sends it to the full decision. Past `fullMs` (12 s) a full decision stops holding things up: the best option goes ahead, and the late answer is used right after it if nothing changed.
  - **Options that keep failing** (a wooden pickaxe with no trees anywhere) drop down the menu, and off it after 3 failures in 5 minutes.
  - While it thinks, a monster walking up or a player starting a fight is checked 5 times a second and answered by reflex right away.
- **Fast to re-read:** the decision prompt puts what changes slowly first and what changes every second last, so Ollama reuses most of it from its cache. In a test, the reusable share of the state went from 8% to about half.

- **While it thinks, it acts:**
  - The moment a decision is asked for, the body starts on the best option that is safe to start and to drop again: mining toward the pickaxe it needs, crafting, eating, lighting up, collecting drops, exploring. An option like "get a stone pickaxe" starts with its first real step and carries on with the next (logs, then planks, then the table).
  - When the answer is what it is already doing, it just carries on and nothing runs twice. When the answer is something else, it drops the work and does that.
  - When what it needs isn't around, it goes looking once instead of standing. A step that fails isn't hammered on.
  - The pause between two model calls (`loop.minLlmIntervalMs`) is spent the same way: the body never waits for it.
  - It never starts a fight, a build or a trade this way, and not in danger (then the reflexes have the body). With nothing at all to do it takes a look around, then wanders off a little (not when asked to stay, or sheltering at night).
  - Measured with a model that takes 5 s per decision: moving within the same second it joined, and no idle gaps between actions.
- **Typing:** it stops moving while it types, like a player with the chat box open (`chat.typingCharsPerSecond`, default 9; `chat.stopToType`). In testing, a walking bot stood still for the ~6 seconds a long message took, then carried on.
- **Urgent messages first** (`chat.urgent`, on by default): "stop!", "wait", "behind you!", "creeper!", "run", "help im dying" and "come here now" don't wait for the model. It acts within about half a second (its level's reaction time plus a glance at the line) and types afterwards.
  - "Stop" from an owner, or from whoever it is doing a job for, also drops the job. It doesn't stop halfway out of danger.
  - Everything else, "come here" without any hurry included, gets a person's normal second or two.
- **Plain orders** ("follow me", "can you get me some wood", "gimme 5 bread", "mine 10 coal", "wanna go mining with me?") are understood by rule, so a small model can't mistake them for something else. How it answers, and whether it wants to, is still up to it.
  - "Get me X" is a hand-over when it carries enough, else it fetches it. "Go mining with me" means together: it goes along and digs or chops beside you.
  - Anything with more in it ("follow me and bring a pickaxe") goes to the model.
- **One conversation at a time:** what you write while it is still working out an answer is read together afterwards, instead of getting answers that are two lines late.
- **Out of sight:** asked to come, follow or bring something by someone it can't see, it goes to where it last saw them. If it doesn't know, it asks, and takes "im at 120 64 -30" or "at the village" as the answer (coordinates only if it knows about F3). "nvm" calls it off; after five minutes without an answer it lets it go and says so.
- **In danger** (fighting, almost dead, just hit, something hostile right next to it):
  - Messages are cut to a few words and typed in under a second ("hey whats up").
  - Replies are often **postponed** until it's safe, then answered with a short "sorry, was fighting" (`chat.danger.postponeChance`). Urgent messages like "help" or "behind you" are answered right away.
  - It doesn't do small talk.

## Actions (tools)

| Action | Args |
| --- | --- |
| `moveToBlock` | `x, y, z, range?` |
| `goBackTo` | `place, minutes?, x?, y?, z?`: a place it remembers by name, `surface` (the way out) or `back`, along the way it knows |
| `moveToPlayer` / `followPlayer` | `playerName, range? / durationSeconds?` |
| `explore` | `distance?, direction?` |
| `plantCrops` / `harvestCrops` / `breedAnimals` | `crop?, size? / radius?, anyField? / animal?` |
| `tradeWithVillager` / `enchantItem` | `want, count? / itemName, slot?` |
| `buildNetherPortal` / `enterPortal` | — |
| `brewPotion` / `useAnvil` | `effect, modifier? / itemName, withItem?, name?` |
| `tameAnimal` / `mountUp` / `dismount` | `animal / target? / —` |
| `rideTo` | `x?, z?, place?, playerName?, by?`: travel by boat or on its own saddled horse, steering it |
| `findStronghold` / `activateEndPortal` / `enterEndPortal` / `fightDragon` | —: the road to the End, one leg or a couple of minutes per call |
| `guidePlayer` | `playerName, place` |
| `mineBlock` | `blockType, count?, maxDistance?`: finds the block, paths to it, equips the best tool, mines it, collects the drops |
| `placeBlock` | `blockType, x, y, z` |
| `craftItem` | `itemName, count?`: uses a nearby crafting table automatically |
| `smeltItem` | `itemName, count?, waitSeconds?`: furnace, smoker or blast furnace; adds fuel and collects output |
| `storeItems` / `takeItems` | `itemNames` ("all" keeps tools, armor and some food) / `itemName, count?` with a chest or barrel |
| `sleepInBed` | — |
| `activateBlock` | `x, y, z`: doors, gates, trapdoors, levers, buttons, bells |
| `fish` | `seconds?` |
| `giveItem` | `playerName, itemName, count?`: walks over and tosses the items |
| `equipItem` | `itemName, destination?` |
| `attackTarget` | `entityId, maxSeconds?, style?, sparring?` — style: aggressive, balanced, cautious, hitAndRun, comboAxe, ranged, mace |
| `retreat` | `entityId, distance?` |
| `eatFood` | `foodName?` |
| `shelter` | — get through the night: sleeps in a bed (places a carried one), otherwise digs in two blocks, covers its head, waits for morning and climbs out. Done by itself at nightfall unless it's a skilled, armed player (`behavior.nightShelter`). |
| `pillarUp` | `height?` — jump-place blocks under itself. Done by itself when surrounded by zombies and hurt. |
| `climbOut` | `maxHeight?` — out of a pit or hole: pillars up with blocks, or digs a staircase without. Done by itself after two failed moves while walled in. |
| `bridge` | `direction, length?` — crosses a gap crouched, placing blocks in front. |
| `stripMine` | `ore?, minutes?, count?, way?, layout?` — goes to the best depth for the ore (1.18+ or older worlds; in the Nether `debris` at y 15, `quartz`, `gold`) by the way down it picks (`staircase`, `spiral`, `shaft`, `straight`), then works the level by a layout (`tunnel`, `branch`, `poke`, `crawl`); avoids lava and water, mines ores it uncovers, places torches, stops at `count`; continues in the same direction next time. Its result says which pattern it used and why. See [Mining patterns](#mining-patterns). |
| `placeTorch` | — lights up where it is. Done by itself in dark tunnels when it carries torches. |
| `dropItems` | `itemNames, keep?` — throw items on the ground (`"junk"` = rotten flesh, seeds, dirt, gravel...; valuables only when named exactly). `collectDrops` also throws out a stack of junk by itself when the inventory is full and something better is lying there. |
| `obtainItem` | `itemName, count?` — get any item by doing the whole chain itself: wood, the tools it needs, mining with the right pickaxe, crafting, smelting (furnace and fuel included) and hunting. `"food"` = a cooked meat the animals around give. One model decision, then every step runs at full speed without asking the model again; it looks elsewhere when something isn't found and gives up after a few tries. |
| `collectDrops` | `radius?, itemName?, everything?` — picks up what's worth having: valuables, what its goal or task needs, useful things, its own items where it died. Leaves things another player dropped for themselves or lost when they died, junk, and anything next to a monster or in lava (`pickup.js`). Each item in `nearbyEntities` shows `pickUp: take/leave` with the reason. |
| `chatMessage` | `text` |
| `useItem` | `itemName, target?` ("self", "feet", entity id, "x,y,z"): drink or eat, throw (splash potions, pearls, wind charges, snowballs), place buckets, use on blocks or entities (bone meal, flint and steel, shears, name tags, leads) |
| `knowledge` | `topic` — instant lookup of items, recipes and how-tos |
| `recall` | `about`: everything it remembers about one thing, person or place |
| `inspectContainer` | `x?, y?, z?` — open a chest/barrel and remember its contents |
| `parkour` | `seconds?` — hop around nearby blocks |
| `planBuilding` | `purpose, concept, size?` — design a building fitted to the terrain |
| `build` | `maxBlocks?` — continue building the plan |
| `cancelBuilding` | — |
| `emote` | `gesture`: wave, jump, nod, shake_head, crouch, spin, look_around |
| `wait` | `seconds` |
| `respawn` | `reason` — die on purpose to respawn (stuck, trapped, lost with nothing valuable). Uses `behavior.respawnCommand` if set, otherwise lava or a big drop nearby; the reflexes stand down while it does. Never on hardcore worlds, at most once per 10 minutes, off with `behavior.allowRespawnOnPurpose: false`. |

Every action has its arguments checked, a timeout scaled to distance, and a global hard timeout. Every action can be cancelled.

Pathfinding failures come back as `NO_PATH`, `PATH_TIMEOUT`, `STUCK`, `PATH_INTERRUPTED` or `TOO_FAR`. Nearly broken tools are swapped for another tool, blocks that need a proper tool are refused, and tool breaks are reported.

Use `behavior.enabledActions` / `disabledActions` to limit the tool list.

## Personalization

### Personality

Set `"personality"` to a preset name from `personalities/`, or write one inline. Beyond the description and speaking style, these fields shape its inner life:

```json
"temperament": { "joy": 0.15, "anger": 0.25, "fear": 0.05, "sadness": 0.1, "boredom": 0.15, "surprise": 0 },
"helpfulness": 0.35,
"patience": 0.8,
"forgetfulness": 0.15,
"violence": 0.5,
"generosity": 0.25,
"sensitivity": { "anger": 1.5, "fear": 0.6 },
"forgiveness": 0.2,
"trustSensitivity": 1.4,
"fightOrFlight": 0.75,
"refusalStyle": "blunt and sarcastic — \"do it yourself, kid\", \"no.\"",
"fallbackRefusals": ["no.", "do it yourself kid"]
```

`fightOrFlight` ranges from 0 (always runs) to 1 (always fights back). Mood, health and gear (yours vs theirs) also factor in. A preset's `reactions` block overrides reaction settings per event. Switch presets live with `!persona <name>`.

### Chat modes (`chat.mode`)

| Mode | Replies when spoken to | Unprompted messages | Event reactions |
| --- | --- | --- | --- |
| `silent` | no | no | no (gestures still play) |
| `respond` | **yes** | no | only if `chat.reactionsInRespondMode` is true |
| `unprompted` | no | **yes** | yes |
| `both` | **yes** | **yes** | yes |

Other options:
- `respondTo`: `mentions`, `everyone` or `whitelist`.
- `ignore`: players it never replies to.
- `replyDelayMs` and `typingCharsPerSecond`: human-like delays.
- `minSecondsBetweenMessages` and `maxMessagesPerMinute`: anti-spam limits.
- `unprompted.*`: the small-talk timer. It is scaled by mood, so a happy bot chats more.
- `goalChangeInterrupts`: an accepted request interrupts the current action.
- `urgent`: act on "stop!", "behind you!", "help" and the like at once, before answering (default `true`; `!set chat.urgent false` turns it off).

### Event reactions (`reactions.events`)

```json
"playerJoined": { "enabled": true, "chance": 0.7, "cooldownSec": 15, "perTarget": true, "style": "template",
                  "templates": ["hey {player}!"], "templatesWary": ["oh. {player}."] }
```

`style` can be:
- `template`;
- `llm` — written in character, with the bot's feelings and its relationship with that player;
- `gesture`;
- `silent`.

`templatesWary` is used for players it doesn't trust, and friendly gestures are skipped for them.

Events:
- **General:** `spawn`, `playerJoined`, `playerLeft`, `playerNearby`, `death`, `hurt`, `lowHealth`, `hungry`, `playerDied`, `killedMob`, `hostileNearby`, `toolBroke`, `nightfall`, `daybreak`, `rainStart`, `levelUp`, `itemPickup`.
- **Social:** `attackedByPlayer`, `killedByPlayer`, `gift`, `promiseKept`, `promiseBroken`, `harmNearby`, `crouchGreeting`, `wonFight`, `lostFight`.

Placeholders: `{player} {mob} {item} {level} {health} {food} {cause} {victim} {promise} {name}`.

## Commands

Roles:
- **Owners** (`behavior.owners`) can use everything.
- **Admins** (`behavior.admins`, or added in game with `!admin add`) can use most commands.
- The terminal running the bot counts as an owner.

When anyone else types `!stop`, it's treated as normal chat, so the bot just answers them like a person would. Per-command roles are set in `commands.permissions`.

| Command | Role | |
| --- | --- | --- |
| `!status`, `!help` | admin | health, food, action, goal, feeling |
| `!stop` `!pause` `!resume` | admin | control the brain |
| `!come` `!follow` `!goal <text\|clear>` | admin | from an **owner**: done directly. From an **admin**: treated as a request and judged like any other. |
| `!goals`, `!goal life\|add\|done\|drop\|steps\|replan …` | admin (setting: owner) | the whole goal tree, and changing any level of it — see [CONFIGURING.md](CONFIGURING.md#goals) |
| `!mode <silent\|respond\|unprompted\|both>` | admin | chat mode |
| `!emotion` | admin | `!emotion` (show) · `!emotion angry 8` (set) · `!emotion lock happy` · `!emotion unlock` · `!emotion volatility 0.5` |
| `!trust [player] [0-100\|reset]` | admin | view a relationship (trust, liking, history), or set trust; no player = list |
| `!tasks [clear]` | admin | what it's doing for whom, what it said it'd do later, and what it forgot |
| `!iq [level\|learn on/off]` | owner | show or set the intelligence level (per-area levels shown) |
| `!mind [like\|style\|risk\|curious\|add\|clear …]` | owner | how it thinks |
| `!hardcore [on\|off\|auto]` | owner | play on one life; without a word: the run so far and how earlier ones ended |
| `!play [mode]` | owner | how it plays with you: own, companion, server, neutral, rival, manhunt, pvp |
| `!hunt [player...] [with player...] [minutes] \| you [minutes] \| off` | owner | start or end a manhunt, with teams, or with the bot as the one hunted; without a word: how it stands |
| `!viewer [on\|off\|watch\|watch off]` | owner | the browser view; `watch`: a view-only link without a key |
| `!duel [player] [first to] \| off` | admin | challenge someone; without a word: the score |
| `!share [borrow]` | admin | put out (or restock) the FREE or BORROW chest |
| `!requests [drop <id> \| clear]` | admin | what it promised for later |
| `!thoughts` | admin | what it makes of where it is right now |
| `!chests`, `!senses` | admin | what it knows about nearby chests; what it heard and noticed |
| `!obey` | admin | `!obey` (show) · `!obey player 0.2` · `!obey trusted 0.4` · `!obey Steve 0.8` / `!obey Steve reset` · owner-only: `!obey owner …`, `!obey admin …`, `!obey who <everyone\|trusted\|admins\|owners\|nobody>`, `!obey conscience on\|off` |
| `!build [cancel]` | admin | current building plan, progress and missing materials |
| `!set <key> <value\|reset>` / `!get <key>` / `!settings [reset]` | admin | change settings live (see below) |
| `!lessons`, `!reactions on\|off` | admin | |
| `!admin add\|remove <player>` | owner | |
| `!persona <name>`, `!forget <player>`, `!save` | owner | |

**Live settings** (`!set`) persist in `data/brain.json` and override `config.json` until reset:
- **Chat:** `chat.mode`, `chat.respondTo`, `chat.unaddressedReplyChance`, `chat.unprompted.chance`, `chat.unprompted.intervalSeconds`, `chat.reactionsInRespondMode`, `chat.goalChangeInterrupts`
- **Reactions:** `reactions.enabled`, `reactions.gestures`
- **Obedience:** `obedience.levels.owner/admin/trusted/player`, `obedience.whoCanInstruct`, `obedience.overrideConscience`
- **Pacing:** `chat.stopToType`, `busyWork.enabled`
- **Intelligence & mind:** `intelligence.level`, `intelligence.learn`, `intelligence.learnRate`, `intelligence.allowXray`, `mind.thinkLike`, `mind.playstyle`, `mind.riskTolerance`, `mind.curiosity`, `mind.hardcore`, `mind.understanding`, `mind.takeChances`
- **Senses & manners:** `senses.realisticSight`, `senses.hearing`, `senses.particles`, `senses.investigate`, `senses.suspicionThreshold`, `behavior.respectPrivateChests`, `behavior.noGrief`
- **Emotions:** `emotions.enabled`, `emotions.volatility`, `emotions.decayPerMinute`, `emotions.lock`, `emotions.lockIntensity`
- **Trust:** `trust.enabled`, `trust.initial`, `trust.recoveryPerHour`, `trust.ignoreHostileChance`
- **PvP:** `pvp.mode`, `pvp.allowSparring`, `pvp.neverAttackOwners`
- **Learning:** `learning.reflect`, `learning.epsilon`

Keys under `trust.`, `pvp.`, `learning.`, `intelligence.` and `mind.`, plus the owner/admin obedience levels, `whoCanInstruct` and the conscience override, are owner-only (`commands.ownerOnlySettings`).

## The log file (`logging`)

Everything the bot's window shows is also saved to a file, one per start, in `data/logs` (or `data/profiles/<name>/logs`). `npm run log` prints where the newest one is and opens its folder; `npm run log -- --last 40` shows its last lines.
- **It starts with what matters for finding a problem:** model, level, server version, the settings you changed. A `SUM` line every ten minutes and at the end says what it did, how often things failed and how long it thought.
- **"Everything stood still for N s"** in it means the bot itself froze for that long. Send that log.
- **Safe to send:** keys, passwords and the viewer key are blacked out, and so is the name in your Windows user folder. Chat and player names are in it, so look through it before you post it in public.
- `logging.file: false` turns it off. `logging.keepFiles` (10) and `logging.maxFileMb` (20) keep it from growing.

## Safety switches

- `pvp.mode` defaults to `defensive`. `protectedPlayers` are never attacked, and owners aren't either unless they ask for a spar.
- LLM chat output is sanitized: no leading `/` (no server commands), no control characters or `§` codes, and no assistant-speak.
- The pathfinder never digs through chests, barrels, furnaces or crafting tables.
- `behavior.maxTravelDistance` limits how far a single move can go.

## Accounts and joining servers

**Java is the main route, and it needs no account.** `server.auth` defaults to `"auto"`:
- a player name as `username` → an **offline account** (the same thing as a PrismLauncher offline account);
- a Microsoft email as `username` → it signs in with that **Java account** (once, in a browser; the token is cached in `data/auth`);
- if that sign-in fails → it plays as the offline account instead (`server.offlineName`, default: the part of the email before the `@`).

`"offline"` or `"microsoft"` force one of them.

| Server type | What the bot needs |
| --- | --- |
| **Offline-mode** (`online-mode=false`, often with a login plugin) | Nothing: the default offline account. Set `server.password` and it answers `/register` and `/login` prompts automatically (AuthMe, nLogin, ...). |
| **Online-mode, with FastLogin** installed by the host | The offline account + `server.password`. FastLogin keeps paid players on their own UUIDs, so their saves stay; see SETUP.md 6D. |
| **Normal (online-mode) Java server** | Its own Java account (email as `username`), or the Bedrock route below. |
| **Realms** | A Java account invited to the Realm: `"realm": "Realm name"`. |

- **Your own Java account** works, but one account can only be online once. If you log in while the bot is on, it's kicked with "logged in from another location". It then **stops reconnecting** (or switches to its `fallback` route), so it never kicks you back off. Use it when you aren't playing.
- **Bedrock accounts can't sign into Java servers directly.** Mineflayer only speaks the Java protocol. The route that works is through ViaProxy and a server running Geyser + Floodgate — see [Using a Bedrock account (ViaProxy)](#using-a-bedrock-account-viaproxy).
- PrismLauncher "offline" accounts are just offline mode: they only work on offline-mode servers.
- Note: Minecraft for PC has been sold as "Java & Bedrock Edition" since 2022 — if you bought it on PC since then, you already own Java (on your own account, which you're using).

### Backup route (`server.fallback`)

Keep Java as the main route and a Bedrock (or any other) profile as a backup: set `server.fallback` to the name of a `servers` profile. The bot switches to it when the server refuses the offline account, when a forced Microsoft sign-in fails, or when someone logs in with the same Java account (then it keeps playing as the backup account instead of kicking you). It never switches back by itself; restart to try the main route again. `npm run doctor` checks that the backup answers. Example in SETUP.md 6C.

### Modded servers

The bot is a vanilla Java client: it can't load mods. It joins servers whose mods are **server-side** (Fabric with Lithium and the like, Paper plugins, datapacks), and it can't join Forge/NeoForge modpacks that need the mods on the player's side. When a server's ping lists Forge/NeoForge mods, the bot and the doctor warn about it. If it's kicked for missing mods, it says so and stops retrying.

### Using a Bedrock account (ViaProxy)

**What has to be true:**
- The friend's Java server runs **[GeyserMC](https://geysermc.org) + Floodgate**. Many servers with Bedrock players already do.
  - Geyser lets Bedrock players connect; Floodgate lets them in **without** a Java account.
  - With Geyser alone (`auth-type: online`), Bedrock players must sign into a Java account, so this route doesn't help there.
- You know the server's **Bedrock port**: Geyser's default is `19132`, over UDP. Ask your friend.

**How it fits together:** the bot (Java) → ViaProxy on your PC, signed into your Bedrock account → the friend's Geyser port → their Java server.

**Steps:**
1. Install a current **Java** (21 or newer; if ViaProxy refuses to start, update Java).
2. Download the latest **ViaProxy** jar from [GitHub Releases](https://github.com/ViaVersion/ViaProxy/releases/latest) and put it in its own folder; it stores its settings there.
3. Run it (double-click, or `java -jar ViaProxy-<version>.jar`). A window opens.
4. **Accounts tab** → **Add Bedrock account** → sign in with the Microsoft account that owns Bedrock, using the code it shows, in your browser.
5. **General tab:**
   - **Server address**: `friend.example.net:19132` (their Geyser port).
   - **Server version**: the **Bedrock** entry in the version list.
   - **Minecraft account**: select the Bedrock account you added.
   - Leave **Proxy online mode** off.
6. Click **Start**. ViaProxy listens on `0.0.0.0:25568` by default (the bind address).
7. Add a server profile for the bot:
   ```json
   "servers": {
     "friend-bedrock": {
       "host": "127.0.0.1", "port": 25568,
       "auth": "offline", "username": "Wanderer",
       "version": "1.21.4",
       "platform": "bedrock"
     }
   }
   ```
   `auth: offline` is right here: the bot connects to ViaProxy without signing in, and ViaProxy uses your Bedrock account for the real server. The bot's `username` is ignored.
8. Start the bot:
   ```bash
   node index.js --server friend-bedrock
   ```

**In game**, the bot shows up under your **Bedrock gamertag with Floodgate's prefix** (default `.`), e.g. `.YourGamertag`. Floodgate gives Bedrock players their own identity, so you should be able to stay on with your Java account at the same time. The bot understands `.`/`*`-prefixed names in chat and recognises its own name with or without the prefix.

**Running ViaProxy without the window**, once the account is added in the GUI:
```bash
java -jar ViaProxy-<version>.jar config viaproxy.yml
```
Then in `viaproxy.yml` set:
- `target-address` and `target-version` (the Bedrock version);
- `auth-method: account` and `minecraft-account-index: 0` (the first account in the GUI list).

**Limits of this route:** ViaProxy's Bedrock translation (ViaBedrock) is still a work in progress. It can't break blocks or use inventories (chests, crafting tables, furnaces) yet, and mob sounds aren't translated. With `"platform": "bedrock"` the bot knows this: mining, crafting, smelting, chests and building are removed from its actions and it doesn't dig while pathfinding. It can still explore, chat, follow, fight, use items and place blocks.

I couldn't test this route here (it needs a real Geyser server and a Bedrock account), so expect some rough edges. The ViaBedrock feature list is at https://github.com/RaphiMC/ViaBedrock#features.

**Tip:** ViaProxy also joins **Java servers up to 26.3** with a Java account (Accounts → Add Microsoft account, target version auto-detect). That's an alternative to ViaBackwards for new server versions.

### Geyser without Floodgate

This depends on how the server's Geyser is set up (`auth-type` in Geyser's config):

| Geyser `auth-type` | What it means | What to do |
| --- | --- | --- |
| `floodgate` | Bedrock accounts are allowed in as themselves | The ViaProxy route above works. |
| `online` (the default without Floodgate) | Every Bedrock player must **also sign in with a Java account** (Geyser asks for a microsoft.com/link code) | A Bedrock-only account can't get in. This is the server's login check, and the bot can't (and shouldn't) get around it. If you have a Java account for the bot, skip Bedrock entirely and connect directly with `"auth": "microsoft"` — it's simpler and every feature works. |
| `offline` | The Java server runs in offline mode | Skip Geyser and ViaProxy: connect the bot straight to the Java port with `"auth": "offline"`. Every feature works, including mining, chests and building. |

If the bot is kicked with a Geyser message about Java accounts, it says so in the log and stops retrying. `npm run doctor -- --probe-login` tells you whether a server is online- or offline-mode. **On your own server**, installing [Floodgate](https://geysermc.org/download?project=floodgate) next to Geyser is free and is what makes the Bedrock-account route possible.

### Joining friends' servers

Without them setting anything up:
- Put each server in `servers` and pick one with `--server`:
  ```json
  "servers": {
    "sam": { "host": "sam.example.net", "port": 25565, "username": "botaccount@example.com" },
    "lan": { "host": "192.168.1.20", "port": 25565, "username": "Wanderer", "password": "s3cret" }
  }
  ```
  ```bash
  node index.js --server sam
  ```
- **Versions:** detected automatically. Newer than Mineflayer supports → it connects as the newest supported version (needs ViaBackwards/ViaProxy, see above).
- **Resource packs:** accepted (`server.resourcePack`).
- **Chat:** plugin chat formats ("[Member] Steve: hi", "Steve » hi", "Steve -> me: psst") are understood. Add your own regexes with named groups `user`/`msg` in `server.chatPatterns`.
- **Kicks:** a whitelist or ban stops reconnects; spam kicks back off harder.
- **Manners:** it's a good guest by default.
  - `behavior.noGrief`: it won't mine or path through other players' builds.
  - `respectPrivateChests`: it doesn't take from private chests.
  - It reads signs and chat for rules and follows them.
  - It chats within rate limits.
- If a server has a whitelist, the bot's name has to be on it like anyone else's.

## Troubleshooting

- **`Disconnected: socketClosed` right after "Connecting…"**, with no kick message: the server closed the connection during login. If the server is running and other clients can join, update the bot (`git pull`). The update that added Simple Voice Chat (18 November 2026) sent a packet before the handshake, and real servers drop that. Otherwise check `server.version` (leave it empty to auto-detect) and that the port is the Minecraft server's, not a proxy's.
- **`ECONNREFUSED` / "Nothing is running at …"**: the server isn't up yet or the port is wrong. The bot keeps retrying.
- **"Cannot reach Ollama"**: start it with `ollama serve`, or set `llm.url` / `OLLAMA_URL`.
- **"Server version … is not supported" / "Outdated client"**: see [Minecraft 26.3 and other newer versions](#minecraft-263-and-other-newer-versions).
- **Slow decisions**: every decision logs `Thought for 4.1 s (read 820 new tokens, wrote 95 at 45/s)`.
  - **Many tokens read each time**, with "the cache was wiped by a chat reply": chat replies on the same model push the decision prompt out of Ollama's cache. Set `llm.fastModel` to `qwen3:1.7b` (with `OLLAMA_MAX_LOADED_MODELS=2`), or set `OLLAMA_NUM_PARALLEL=2`. The bot says so once in the log when it sees this happening.
  - **A low writing speed** (under ~15/s), or "reads prompts at only … tokens/s": the model is partly on the CPU (`ollama ps` must say 100% GPU).
  - **Two models that don't both fit** keep pushing each other out of the graphics card. After two reloads the bot stops using the chat model and says so; `npm run set -- llm.fastModel ""` makes that permanent.
  - **"had to load the model again"**: something pushed the model out of the graphics card.
  - Otherwise use a smaller model, lower `llm.numCtx`, or raise `loop.minLlmIntervalMs`.
- **Kicked for spam**: raise `chat.minSecondsBetweenMessages` and lower `chat.maxMessagesPerMinute`.
- **Builds stall** with "missing materials": give it the materials, or let it gather them. `!build` shows what's left, and `!build cancel` drops the plan.
- **Online-mode servers** ("Failed to verify username"): the offline account was refused. Use a Java account email as `username`, ask the host about FastLogin (SETUP.md 6D), or set a Bedrock `server.fallback`.
- **Start relationships over**: stop the bot and delete `data/brain.json`, or use `!forget <player>` / `!trust <player> reset`.
