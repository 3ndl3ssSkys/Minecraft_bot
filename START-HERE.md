# Start here (Windows)

One path, in order, from "I installed Ollama, Node.js and Git" to "the bot is playing". Every step says what you should see. Do them in a **Command Prompt** (Start → type `cmd` → Enter).

When this works, [SETUP.md](SETUP.md) has everything else (friends' servers, Bedrock, running it 24/7), and [CONFIGURING.md](CONFIGURING.md) has goals, feelings and personality.

---

## Step 1 — Download the bot

```bat
cd %USERPROFILE%
```
```bat
git clone -b claude/confident-meitner-1ita5a https://github.com/3ndl3ssSkys/Minecraft_bot.git
```
If GitHub asks you to sign in, do it in the browser window that opens. You should end up with a new folder, `Minecraft_bot`.

```bat
cd Minecraft_bot
```
```bat
npm install
```
That takes a minute and ends with something like `added 92 packages`.
- **Warnings** about `uuid` being deprecated or "moderate severity vulnerabilities" are normal: they come from the Minecraft libraries.
- **Don't run `npm audit fix --force`.** It swaps in versions that break the bot.

> **Every bot command runs inside this folder.** If you open a new Command Prompt later, first type `cd %USERPROFILE%\Minecraft_bot`.
> The error `Could not read package.json` means you're not in that folder.
> **Already downloaded it earlier?** Get the latest version with `git pull`.

---

## Step 2 — Run setup

Make sure Ollama is running (the llama icon by the clock), then:

```bat
npm run setup
```

It asks a few questions. Type plain words, without the `[brackets]`; press Enter alone to keep what's in brackets.

| Question | What to answer |
| --- | --- |
| Your Minecraft name | Your own name, so the bot takes `!commands` from you. |
| Server address | `localhost` for the test server in step 4. |
| The bot's name | Whatever it should be called in game, e.g. `Wanderer`. |
| Personality | A preset (`friendly`, `grumpy-miner`, `hype-builder`, `shy-explorer`), or describe one in a few words, e.g. `friendly, a bit cautious, loves exploring`. |
| How good a player | One of the listed levels, e.g. `complicated`. |
| Model for decisions | **`qwen3:4b-instruct`** for a 6 GB card: it fits entirely on the card. (`qwen2.5:7b` is a bit smarter but usually doesn't quite fit; step 3 shows how to check.) |
| Small model for chat | Press Enter to skip for now. |

**Then it does the fiddly parts for you:**
- **Ollama settings for a 6 GB card:** it lists three, says what each one does, and asks `Set them now? [Y]`. Press Enter. (To type them yourself instead, the `setx` commands are in [SETUP.md step 4](SETUP.md#4-download-the-ai-model-and-set-up-ollama).)
  - `OLLAMA_FLASH_ATTENTION=1`: a faster way to run the model that also uses less memory.
  - `OLLAMA_KV_CACHE_TYPE=q8_0`: the model's working memory takes half the space, so more of the model fits on the card.
  - `OLLAMA_KEEP_ALIVE=24h`: the model stays loaded, so the bot never waits for it to load again.
- **Downloads the model** if you don't have it yet (it asks first).
- **Tests the model:** it checks that the model answers straight away.
  - Some versions "think out loud" for a long time before every answer, even with that switched off, like plain `qwen3:4b`. Setup spots that and offers the normal version instead.

Your answers go into `config.local.json` in the bot folder. Run `npm run setup` again any time to change them.

---

## Step 3 — Restart Ollama, and check the model is on the graphics card

Ollama only reads its settings when it starts:
1. Right-click the llama icon by the clock → **Quit Ollama**.
2. Start → **Ollama** to open it again.
3. **Close the Command Prompt and open a new one,** then `cd %USERPROFILE%\Minecraft_bot` again.

Now load the model once and look at where it runs (use the model you chose in setup):
```bat
ollama run qwen3:4b-instruct "say hi in five words"
```
```bat
ollama ps
```
Check two columns:

**`UNTIL` should say about 24 hours from now.** If it says "4 minutes", Ollama didn't pick up the settings: quit it again (check Task Manager for a leftover `ollama.exe`), or sign out of Windows and back in.

**`PROCESSOR` should say 100% GPU:**
- **Something like `18%/82% CPU/GPU`:** the model is a little too big for the card. Windows uses part of the card's memory for your screen, and the part on the CPU makes every answer several times slower. Run `npm run setup` again and pick a smaller model (`qwen3:4b-instruct`, or `qwen2.5:3b`).
- **Mostly or all CPU, even for a small model:** update the NVIDIA driver (nvidia.com or GeForce Experience), restart the PC, and check again.

Typing to the model with `ollama run` is only a test. You don't need to chat with it: the bot talks to Ollama by itself.

---

## Step 4 — A server to test on

The bot joins as an **offline account**, so it doesn't need a Minecraft account of its own. Normal servers (and singleplayer "Open to LAN") check accounts with Microsoft, so they refuse it. For a first test, run a small server of your own on this PC, which takes about 5 minutes:

1. **Install Java:** https://adoptium.net → *Temurin 25 (LTS)* → Windows installer, default options. (Minecraft 26.1 needs Java 25; for a 1.21 server Java 21 is enough.)
2. **Make a folder,** e.g. `C:\mcserver`.
3. **Download the official Minecraft server** (the plain "vanilla" one from Mojang):
   - The bot plays on versions **up to 26.1**. The download page at https://www.minecraft.net/download/server always has the newest version, which may be newer than that.
   - To get 26.1 exactly: open the Minecraft Launcher → *Installations* → *New installation* → pick version **26.1** → click **Server** next to the version. That downloads `server.jar`.
   - Put `server.jar` in your folder.
   - (Paper from https://papermc.io/downloads/paper works too, if you'd rather. The bot treats both the same.)
4. **Start it once.** In a new Command Prompt:
   ```bat
   cd C:\mcserver
   ```
   ```bat
   java -Xmx4G -jar server.jar nogui
   ```
   It stops quickly and asks you to accept the EULA.
5. **Accept the EULA:** open `C:\mcserver\eula.txt` in Notepad, change `eula=false` to `eula=true`, and save.
6. **Allow offline accounts:** open `C:\mcserver\server.properties`, change `online-mode=true` to `online-mode=false`, and save.
   - This is fine for **your own fresh test world**.
   - Never do this on a server where other people already have saves: it changes everyone's player IDs. For friends' servers, see SETUP.md step 6D.
7. **Start it again** with the same `java` command. When it says `Done`, it's ready. Leave this window open.

You can join it yourself from your normal Minecraft: Multiplayer → Direct Connection → `localhost`.

---

## Step 5 — Check everything

Back in the bot's Command Prompt (in the `Minecraft_bot` folder):
```bat
npm run doctor
```
You want green ✓ marks for Node, the config, Ollama, the model, and the server ("localhost:25565 answers"). It also times the model on your card, e.g. `≈ 5.0s per decision`, and checks it fits in VRAM.

**The timing step can take a minute or two, so let it finish.** Pressing Ctrl+C stops it, and Command Prompt then asks `Terminate batch job (Y/N)?` (that's normal; answer Y).

**Anything with a red ✗ comes with a hint.** The common ones:

| It says | Fix |
| --- | --- |
| Can't reach Ollama | Start Ollama from the Start menu. |
| Model isn't downloaded | `ollama pull qwen2.5:7b` (or whatever name you gave in setup). |
| Only part of the model is on the GPU | Step 3 (restart Ollama after setup), or pick a smaller model with `npm run setup`. |
| The server doesn't answer | Is the server window from step 4 still running and showing `Done`? |

---

## Step 6 — Start the bot

```bat
npm start
```

You'll see it connect, then lines like:
```
Spawned in overworld at (12, 64, -8)
MIND [curious 5/10] Nobody's around. I'll punch a tree to get started.
▶ mineBlock({"blockType":"oak_log","count":4})
```
- **`MIND`:** what it's thinking.
- **`▶`:** what it does.
- **`CHAT`:** what it says.

**Talk to it:**
- **In game:** join the server and say `hey Wanderer` (its name) in chat.
- **Commands:** as its owner, `!status`, `!goals`, `!stop`, `!help`.
- **From the bot's window:** type a message to make it talk, or a `!command`.

**Stop it** with **Ctrl+C** in its window. It saves what it learned first.

**Something looked wrong?** Everything the window showed is also in a log file. This opens the folder with the newest one:

```bat
npm run log
```

Send that file. The model, the level and the settings are at the top of it, and keys and passwords are blacked out.

---

## What next

| You want to… | Go to |
| --- | --- |
| Make it faster (smaller models, a fast chat model) | README → "Which model, and making it fast" |
| Set its goals, feelings, personality | [CONFIGURING.md](CONFIGURING.md) |
| Watch what it sees, its inventory and coordinates, change its feelings and goals, point things out to it, and talk to it from a browser | `npm run viewer` instead of `npm start`, then open http://localhost:3007 (README → "Watch it in a browser") |
| Talk to it out loud while you play (it answers by voice, and explains things while showing them) | `npm run viewer`, then open http://localhost:3007/voice (SETUP.md → "Talking to it out loud" for using it from your gaming PC) |
| Choose how it plays with you: companion, server member, manhunt, duels... | `npm run play` instead of `npm start` (README → "How it plays with you") |
| Join a friend's server | [SETUP.md](SETUP.md) step 2 (which route fits) and step 6 |
| Keep it running all the time | SETUP.md step 11 (`scripts\start-bot.bat` restarts it if it crashes) |
| Get updates | `git pull`, then `npm install` (your `config.local.json` is never touched) |

## Optional: Claude instead of the model on your PC

With credits on the Claude API, the bot can think with Claude Haiku 5.5 instead of Ollama (quicker and smarter than a small local model; it costs a little per hour). You make an API key yourself in the Claude Console ([API keys](https://platform.claude.com/keys/api-keys)); it works for every Claude model. Then, in a Command Prompt:

```bash
setx ANTHROPIC_API_KEY <your key>
```

Open a new Command Prompt, go to the bot folder, and:

```bash
npm run set -- llm.provider anthropic
```
```bash
npm run set -- llm.model claude-haiku-5-5
```
```bash
npm run set -- llm.think false
```
```bash
npm run set -- llm.effort low
```
```bash
npm run set -- llm.spendLimitUsd 20
```
```bash
npm run doctor
```

The doctor checks the key and times two small requests. `npm start` then plays with Claude; the log says what each decision read and wrote, and what it has cost so far. To go back: `npm run set -- llm.provider ollama` and `npm run set -- llm.model qwen3:4b-instruct`. Never paste the key into a chat, a config file or a screenshot.

## If something goes wrong

| Problem | Fix |
| --- | --- |
| `Connection error: connect ECONNREFUSED` and "Nothing is running at localhost:25565" | The Minecraft server isn't running (yet). Start it (step 4); the bot keeps retrying and joins once it's up. |
| `Disconnected: socketClosed` straight after "Connecting to localhost:25565" | The server is up but closed the connection during login. Get the latest bot (`git pull`): an earlier version sent a voice-chat packet too early. If it still happens, check the server window for an error at that moment. |
| `Could not read …config.local.json (line …, column …)` | The file has a typo there (usually a missing or extra comma or quote). Fix it in Notepad, or delete the line and use `npm run set -- <setting> <value>` instead. |
| A setting you added does nothing | Look at the bot's first lines: `Config: "…" isn't a setting; did you mean …?` means it's in the wrong place. `npm run set -- <setting> <value>` puts it in the right one. |
| `Could not read package.json` | You're not in the bot folder: `cd %USERPROFILE%\Minecraft_bot` |
| `'git' / 'node' / 'ollama' is not recognized` | Close the Command Prompt and open a new one (installers only take effect in new windows). |
| Answers are very slow | Each decision logs `Thought for … s (read … new tokens, wrote …)`. `ollama ps` while the bot runs must say 100% GPU (step 3). If the log says chat replies wipe the cache, run `ollama pull qwen3:1.7b`, `npm run set -- llm.fastModel qwen3:1.7b` and `setx OLLAMA_MAX_LOADED_MODELS 2`, then restart Ollama and the bot. The bot's start-up lines then include "chat model qwen3:1.7b". If it says the model "keeps thinking", run `npm run setup` and take the model it offers. |
| `Failed to verify username` | That server checks Microsoft accounts. Use the test server from step 4, or see SETUP.md step 2 for other servers. |
| `Kicked: You are not white-listed` | On your test server, type `whitelist add Wanderer` in the server window. |
| It doesn't answer in chat | Say its name in the message. |
