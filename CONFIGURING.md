# Configuring the bot

How to set **goals, feelings, personality, how it thinks, chat, reactions, requests, fighting and reflexes**. For installing everything, see [SETUP.md](SETUP.md); for what each feature does in depth, see [README.md](README.md).

**Contents**
1. [Where settings live](#where-settings-live)
2. [Goals](#goals)
3. [Feelings](#feelings)
4. [Personality](#personality)
5. [Skill level and how it thinks](#skill-level-and-how-it-thinks)
6. [Chat and reactions](#chat-and-reactions)
7. [Requests, obedience, trust and liking](#requests-obedience-trust-and-liking)
8. [How it plays with you](#how-it-plays-with-you) (companion, server, manhunt, pvp...)
9. [Fighting](#fighting)
10. [Reflexes and dying on purpose](#reflexes-and-dying-on-purpose)
11. [Example config](#example-config)

---

## Where settings live

There are four places to set things. A later one overrides an earlier one:

| Where | What it's for | How |
| --- | --- | --- |
| `config.json` | The defaults for everything | Leave it as it is: updates change this file. |
| `config.local.json` | **Your** settings, in the same shape | Written by `npm run setup`; add anything else by hand, then restart the bot. Git never touches it. You only need the keys you change. |
| `personalities/<name>.json` | Who it is: voice, likes, temperament | `"personality": "<name>"` in `config.local.json`, or `!persona <name>` in game. |
| Environment variables | Quick overrides when starting it | `MC_HOST`, `MC_USERNAME`, `BOT_PERSONALITY`, `BOT_INTELLIGENCE`, `BOT_CHAT_MODE`, `OLLAMA_MODEL`, `LLM_FAST_MODEL`, `LLM_API_KEY`… |
| In game, as an owner | Changing things while it plays | `!goal`, `!emotion`, `!mind`, `!iq`, `!set <key> <value>` … These are saved in `data/brain.json` and **win over `config.json`** until you `!set <key> reset` or `!settings reset`. |

**Who can use commands:**
- **Owners:** your in-game names in `behavior.owners`. They can use everything.
- **Admins:** `behavior.admins`, or `!admin add <name>`. They can use most commands.
- **The terminal** running the bot counts as an owner: type `!goals` there.
- **Everyone else:** typing `!stop` is just chat to the bot.

Every snippet below goes inside `config.local.json`, e.g. `{ "goals": { ... }, "emotions": { ... } }` (create it with `npm run setup`). Restart the bot after editing it.

---

## Goals

The bot always has something it's working toward, on four levels:

```
overall goal ─── "become the best builder on the server"
  long-term goals ─── "build a castle on the hill", "get full diamond armor"
    current goal ─── "gather 64 cobblestone"
      steps ─── [x] craft a stone pickaxe  [>] find a cave  [ ] mine cobblestone
```

**How it behaves with them:**
- **Each decision** aims at the current step, and reports how it's going: step done, goal done, stuck, or "changed my mind".
- **Something urgent** (a creeper, hunger, nightfall, a friend asking for help) becomes a *detour*. Once that's dealt with, it goes back to the goal.
- **Planning:** every few minutes, and whenever a goal is finished or stuck, it steps back and revises the whole plan. This is a slow, low-priority call that never holds up playing. Each level is aimed at the one above it.

### Three ways to use goals

**1. Let it decide everything** (the default): leave the goals empty. It makes up an overall goal from its personality's `ambitions` and likes, picks long-term goals, and works out the steps, then changes them as it plays.
```json
"goals": { "selfDirected": true }
```

**2. Give it a direction, let it fill in the rest:**
```json
"goals": {
  "overarching": "become the best builder on the server",
  "longTerm": ["build a castle on the hill", "start a wheat and carrot farm"],
  "current": "gather 64 cobblestone"
}
```
Goals you set are kept until they're done, or until you change them. It still adds its own goals and steps around them.

**3. Only what you give it:** it plans steps toward your goals, but makes up no new ones of its own.
```json
"goals": { "longTerm": ["beat the ender dragon"], "selfDirected": false }
```

### All goal options

| Key | Default | Meaning |
| --- | --- | --- |
| `goals.overarching` | `""` | The point of it all. Empty = it makes one up (if `selfDirected`). |
| `goals.longTerm` | `[]` | Big goals that serve it (up to 4 active). |
| `goals.current` | `""` | What to start with. (`behavior.startingGoal` still works as the old name.) |
| `goals.selfDirected` | `true` | Make up its own goals and steps where none are set, and change them as it goes. |
| `goals.keepSetGoals` | `true` | Goals from `config.json` or an owner can't be replaced by the bot; something urgent only puts them on hold. |
| `goals.plan` | `true` | Step back now and then and revise the whole plan (an extra LLM call every few minutes). |
| `goals.replanMinutes` | `10` | How often it reviews the plan anyway (`0` = only when a goal finishes or gets stuck). |

Goals in your config are applied when the bot starts, **if you changed them** since the last run. If you didn't, it carries on with the plan as it had evolved, which is saved in `data/brain.json`.

### Goal commands (in game or in the terminal)

| Command | What it does |
| --- | --- |
| `!goals` | Show the whole tree: overall, long-term (numbered), current goal, steps. |
| `!goal` | Show the current goal (and any detour). |
| `!goal gather 64 cobblestone` | Set the current goal. |
| `!goal clear` | Clear the current goal (it will pick or plan a new one). |
| `!goal life become the best builder on the server` | Set the overall goal (`!goal life clear` to clear it). |
| `!goal add build a castle on the hill` | Add a long-term goal. |
| `!goal done` / `!goal drop` | Mark the current goal finished, or give it up. |
| `!goal done 2` / `!goal drop 2` | The same for long-term goal #2 (numbers from `!goals`). |
| `!goal steps craft a pickaxe; find a cave; mine stone` | Set the steps for the current goal (separate them with `;`). |
| `!goal replan` | Make it rethink its plans now. |

Only **owners** set goals directly. An admin's or player's `!goal …` is treated as a *request*, and the bot judges it like any other ask. Players can also ask in normal chat ("can you build a bridge?"). Those requests become **tasks**, which come before its own goals.

Live switches: `!set goals.selfDirected false`, `!set goals.plan false`, `!set goals.replanMinutes 20`, `!set goals.keepSetGoals false`.

---

## Feelings

It has six core feelings: **joy, anger, fear, sadness, boredom, surprise**. Things that happen push them up: getting hit, gifts, insults, dying, winning, being bored, its own reading of the moment. They fade back to the personality's resting mood. The strongest one becomes a label like "annoyed (6/10), mostly because Steve hit you". That label colours how it talks, whether it does favours, and whether it fights or runs.

### In `config.json`

```json
"emotions": {
  "enabled": true,
  "volatility": 1.0,
  "decayPerMinute": 0.2,
  "lock": null,
  "lockIntensity": 6
}
```

| Key | Meaning |
| --- | --- |
| `volatility` | How strongly events move it: `0` stoic, `1` normal, `2`+ dramatic. |
| `decayPerMinute` | How fast it calms back down to its resting mood. |
| `lock` | Force one feeling permanently, e.g. `"annoyed"` for a grumpy bot. `null` = feelings move freely. |
| `lockIntensity` | How strong the locked feeling is (1-10). |
| `enabled` | `false` = no feelings at all (flat and neutral). |

### In the personality file (who it is underneath)

```json
"baselineMood": "happy",
"temperament": { "joy": 0.45, "anger": 0.03, "fear": 0.1, "sadness": 0.05, "boredom": 0.1, "surprise": 0 },
"sensitivity": { "anger": 0.8, "joy": 1.2 }
```

- **`temperament`:** the resting level of each feeling (0-1), where it returns when nothing is happening.
- **`sensitivity`:** multiplies how strongly each feeling reacts. A shy bot might have `"fear": 1.6`; a calm one `"anger": 0.5`.
- **`baselineMood`:** the label it starts with.

### In game

| Command | What it does |
| --- | --- |
| `!emotion` | How it feels right now and why. |
| `!emotion angry 8` | Make it feel that way now (then it fades naturally). |
| `!emotion lock happy 7` / `!emotion unlock` | Hold a feeling until unlocked. |
| `!emotion volatility 0.5` / `!emotion decay 0.4` | Change how it reacts and calms down. |

Feeling names it understands: happy, excited, calm, curious, bored, focused, proud, amused, annoyed, frustrated, angry, scared, nervous, sad, tired, surprised, confused, determined.

---

## Personality

A personality is a JSON file in `personalities/`. The presets are `friendly`, `grumpy-miner`, `shy-explorer` and `hype-builder`. To make your own:

1. Copy `personalities/friendly.json` to `personalities/mybot.json`.
2. Edit it.
3. Set `"personality": "mybot"` in `config.local.json`, or type `!persona mybot` in game.

You can also put the whole object inline: `"personality": { "name": "...", ... }`.

| Field | What it does |
| --- | --- |
| `name`, `nicknames` | What it calls itself, and names it answers to. |
| `description`, `traits` | Who it is, in a sentence and a few words. |
| `speakingStyle`, `language`, `lowercase`, `catchphrases`, `quirks` | How it types. |
| `likes`, `dislikes`, `chatTopics` | What it enjoys, avoids and talks about. Liking also affects who it likes ("chemistry"). |
| `ambitions` | What it dreams of. Used to make up its overall and long-term goals when you don't set them. |
| `baselineMood`, `temperament`, `sensitivity` | Feelings (above). |
| `forgiveness` | How quickly it forgives (0-1). Also how easily it accepts a truce. |
| `trustSensitivity` | How much bad behaviour hurts trust. |
| `fightOrFlight` | Below 0.5 tends to run, above tends to fight. |
| `helpfulness`, `generosity` | How willing it is to do favours and give things away. |
| `patience` | How long it keeps at a task for someone before handing over what it has. |
| `forgetfulness` | How likely it is to forget a task (0 = never). |
| `violence` | How willing it is to fight someone *for* another player. |
| `restlessness` | How much it fidgets and does parkour while thinking. |
| `refusalStyle`, `fallbackRefusals` | How it says no, like a person ("ah not rn, maybe after this?"). |
| `admitsBeingBot` | If someone sincerely asks, whether it admits being an AI. |
| `reactions` | Per-event overrides for this personality (same format as `reactions.events`). |

---

## Skill level and how it thinks

```json
"intelligence": { "level": "mediocre", "learn": true, "learnRate": 1 },
"mind": {
  "thinkLike": "a careful hardcore player",
  "playstyle": "builder",
  "priorities": { "survival": 1, "social": 1, "building": 1.5, "exploring": 1, "combat": 0.5, "gathering": 1 },
  "riskTolerance": 0.3,
  "curiosity": 0.7,
  "instructions": ["always carry a water bucket", "never go to the Nether at night"]
}
```

- **`intelligence.level`:**
  - the levels are `beginning`, `simple`, `mediocre`, `complicated`, `advanced`, `elite`, `master` and `impossible` (`elite` was called `hardcore` before; the old name still works);
  - it sets what it knows, how well it fights, moves and builds, and which saves its reflexes know;
  - with `learn` on it improves with practice. A beginner can eventually pass a master, slowly.
  - in game: `!iq master`, `!iq learn off`.
- **`mind.thinkLike`:** a free-text role model ("a speedrunner", "a cautious farmer").
- **`mind.playstyle`:** one of `balanced`, `survivalist`, `builder`, `explorer`, `fighter`, `helper`, `trader` or `miner`.
- **`priorities`:** above 1 matters more, below 1 less, 0 not at all.
- **`riskTolerance`** and **`curiosity`:** 0-1. `riskTolerance` also sets how much of its health it will bet on a fight it wants (threat.js): 0.2 backs off from anything close, 0.9 takes on a group of zombies with a stone sword.
- **`instructions`:** standing rules it always follows.
- **`mind.hardcore`:** `auto` (default), `on` or `off`. One life: it plays so that it never dies, at whatever level it has. `auto` turns it on in hardcore worlds only.
  - It risks next to nothing, keeps food and health up, gets a shield, armour and a water bucket early, digs stairs and never straight down, fights only what it clearly beats and leaves early, digs in at dusk without a bed.
  - A death ends the run. It remembers how long each run lasted and what ended it.
  - In game: `!hardcore on`, `!hardcore off`, `!hardcore` (shows the run).
  - This is not the old level name: the level once called `hardcore` is `elite`.
- **`mind.understanding`:** `true` (default). It reads its surroundings all the time while it acts: the ground ahead, what kind of place this is, what the hour means, and what would follow from breaking, placing or using something. Lines starting with `~` in the console are these thoughts; `!thoughts` shows them in game. `false` turns the whole layer off.
- **`mind.takeChances`:** `true` (default). Ore it can mine, showing within ten blocks, is taken on the way.
- **In game:** `!mind like a speedrunner`, `!mind style explorer`, `!mind risk 0.2`, `!mind curious 0.9`, `!mind add always sleep at night`, `!mind clear`.

**How player-like it moves and handles things** (all on by default, in `behavior`):

```json
"behavior": { "smoothTurning": true, "sprintJump": true, "menuTime": true, "nightShelter": true }
```

- **`smoothTurning`:** it turns its head over a few ticks instead of snapping, faster at higher skill.
- **`sprintJump`:** at Complicated level and up it sprint-jumps along long straight paths; lower levels walk.
- **`menuTime`:** crafting, furnaces, chests and armor take menu time, about 2 s for a beginner and a blink for a master.
- **`nightShelter`:** at dusk it heads home to its bed, or digs in if it has none.
- **`humanKeys`:** walk paths with WASD like a person (the camera leads, W+A/D around corners). Off = exact bot steering.
- **`aimProfile`:** aim like you. Record yourself playing (`npm run record`), run `npm run analyze-motion`, then `npm run set -- behavior.aimProfile data/training/motion/profile.json`. It turns at your measured speed and accuracy instead of its level's (TRAINING.md).
- **`pvpProfile`:** fight like a recorded player. Record some fights (`npm run record`, or a Replay Mod recording with `npm run record -- --replay "<file>.mcpr"`), run `npm run analyze-pvp`, then `npm run set -- behavior.pvpProfile data/training/motion/pvp.json`. It then holds a strafe as long, stands still as often, goes for critical hits as often and resets its sprint as often as the measured player (you by default; `npm run analyze-pvp -- --like opponents` or `--like <name>` for someone else). It needs at least 10 measured hits, and it never adds a trick the bot's level doesn't have yet (TRAINING.md).

**How long it may think** (`loop.thinking`):

```json
"loop": { "thinking": { "enabled": true, "quickMs": 1500, "fullMs": 12000, "calmQuick": "auto", "fastEnoughMs": 3000, "fullEverySeconds": 90 } }
```

- In danger with an urgent option, or when there's only one sensible thing to do: no model, it acts at once.
- Something urgent with a choice: the small model picks an option number with a tiny prompt, within `quickMs` (0 = never ask, take the best option).
- Calm and nothing new: a quick pick from the options (`calmQuick`). `"auto"` does this only when full decisions on your PC take longer than `fastEnoughMs`; `true` always; `false` never. The model can answer "think it over" to get a full decision.
- Calm with something new (chat, a changed goal, failures, a task, or `fullEverySeconds` since the last one): the full decision; after `fullMs` the best option goes ahead and the answer is used right after it (0 = always wait).
- `enabled: false` = always the full decision, no deadline (the old behaviour).

**Voice** (`voice`; the page is `/voice` on the viewer):

```json
"voice": { "stt": "browser", "tts": "browser", "browserVoice": "", "rate": 1, "wakeWords": [], "requireWakeWord": true, "conversationSeconds": 30 }
```

- **`stt` / `tts`:** `browser` (no install), or `server` with `sttUrl` (Whisper, OpenAI-compatible) and `ttsUrl` (Kokoro or Piper, OpenAI-compatible), plus `ttsVoice`.
- **`browserVoice`:** part of a voice's name ("Guy", "Aria"). The page also has a picker.
- **`wakeWords`:** extra names it answers to (its name and nicknames always work). `requireWakeWord: false` answers everything you say.

**Public servers** (`network`, `chat.publicChat`):
- **`network.public`:** `auto` (detects minigame networks) / `true` / `false`.
- **`network.acceptInvites`:** follow its owners' party, friend and teleport invites by itself.
- **`network.inviteVia`:** `auto` (Java: the clickable or named command, menus if that fails; Bedrock: menus), `chat`, or `menu`.
- **`network.discoverCommands`:** after joining, ask the server which commands exist (like typing "/" and looking at the list). On by default; the flying-squid test server crashes on it, so test configs turn it off.
- **`chat.publicChat`:** `auto` = no public chat on networks; `true`/`false` to force it.

**In-game voice chat** (`svc`, Simple Voice Chat):
- **`enabled`:** `auto` (join when the server has the mod) / `true` / `false`.
- **`preferForOwner`:** talk to you in voice chat when you're in earshot.
- **`answerOthers`:** answer other players who talk to it by name.
- **`compatibilityVersion`:** 21 (mod 2.6/2.7); raise it for a newer release that refuses it.
- **Needs** `voice.stt`/`voice.tts` `"server"` (`npm run voice-server`).

**PvP** (`pvp.sparStopHealth`): where a friendly spar outside an arena stops (6 = 3 hearts). `network.pvpGames: false` stops it fighting by itself in PvP minigames.

**Research** (`research`): `enabled`, `minLevel` (6 = master, 7 = impossible), `autoMinigames`, `maxPages`, `searxngUrl`, `braveKey`.

**Server manners** (`etiquette`):

```json
"etiquette": { "enabled": true, "serverType": "auto", "lawfulness": null }
```

- **`serverType`:** `auto`, `community`, `smp` or `anarchy`. On anarchy servers there are no rules.
- **`lawfulness`:** 0 (anarchist) to 1 (follows every rule). Leave `null` to take it from the personality (`"lawfulness": 0.75` by default; the `anarchist` preset is 0.05).
- **In game:** `!rules`, `!rules forget 2`, `!rules clear`.

### Which model does the thinking

```json
"llm": { "provider": "ollama", "model": "qwen3:4b-instruct", "think": false, "effort": "", "spendLimitUsd": 0 }
```

- **`provider`:** `ollama` (a model on your PC), `anthropic` (the Claude API) or `openai` (other hosted APIs). Reflexes, movement and fighting are code and don't change with it; plans, decisions and chat do.
- **`model`:** the model's name there: `qwen3:4b-instruct`, `claude-haiku-5-5`, ...
- **`think`:** `false` = answer straight away (fastest). `null` = the model's own default.
- **`effort`** (Claude only): `low`, `medium`, `high`, `xhigh` or `max`. Empty = the model's default (`medium` on Haiku 5.5). `low` is the quickest and cheapest.
- **`spendLimitUsd`** (Claude only): the bot adds up an estimate of what its requests cost and stops asking the model when the total reaches this many dollars. `0` = no limit. The total is in `data/api-spend.json`; delete that file to start counting again.
- The Claude key is read from the `ANTHROPIC_API_KEY` variable (`setx ANTHROPIC_API_KEY <your key>`, then a new Command Prompt). Don't put it in a config file.
- Switching is one command each way: `npm run set -- llm.provider anthropic` or `npm run set -- llm.provider ollama` (and `llm.model` to match). README → "Which model, and making it fast" has the details and the prices.

---

## Chat and reactions

```json
"chat": {
  "mode": "both",
  "respondTo": "mentions",
  "whitelist": [],
  "ignore": [],
  "typingCharsPerSecond": 9,
  "unprompted": { "intervalSeconds": 90, "chance": 0.35 }
}
```

| Key | Meaning |
| --- | --- |
| `mode` | `silent` (never talks) · `respond` (only answers) · `unprompted` (only starts conversations and reacts) · `both`. In game: `!mode respond`. |
| `respondTo` | `mentions` (when its name is said or it's whispered to) · `everyone` (also joins in sometimes, `unaddressedReplyChance`) · `whitelist` (only `whitelist` players). |
| `ignore` | Players it never answers. |
| `typingCharsPerSecond`, `stopToType` | It stands still and "types" at this speed; in danger it types 1-3 words or answers later. |
| `urgent` | `true`: "stop!", "wait", "behind you!", "run", "help im dying" and "come here now" are acted on at once and answered after. `false`: they are read like any other message. |
| `unprompted.intervalSeconds` / `chance` | How often it starts small talk. |

**No emojis:** it types like a player. The prompts forbid emojis, and anything a model slips in is removed before sending (text faces like `:)` stay).

**Chat and what it does are linked.** Every reply sees what just happened: a fight it started or stopped, a truce, a clutch save, a death, a finished goal. So when it says "fine, truce", it really has stopped. A request in chat ("get me 10 logs") becomes a task, which it may accept, put off, half-do or refuse, in character.

### Reactions to events

Each game event can trigger a reaction:

```json
"reactions": {
  "enabled": true,
  "gestures": true,
  "globalCooldownSec": 6,
  "events": {
    "death":   { "enabled": true, "chance": 1, "cooldownSec": 10, "style": "llm", "templates": ["noooo", "ugh. died."] },
    "hurt":    { "chance": 0.25, "style": "template", "templates": ["ow!", "hey!"] },
    "clutch":  { "chance": 0.6, "templates": ["that was close", "clutch"] },
    "truce":   { "style": "llm", "templates": ["fine. truce"] },
    "playerJoined": { "templates": ["hey {player}!", "welcome back {player}"] }
  }
}
```

- **`style`:**
  - `template`: picks one of `templates`, which is instant;
  - `llm`: writes one in character, using the templates as examples;
  - `gesture`: waves or nods instead of talking.
- **`chance` and `cooldownSec`:** keep it from overdoing it. `perTarget: true` puts the cooldown per player.
- **Placeholders:** `{player}`, `{mob}`, `{item}`, `{level}`, `{name}`, `{promise}`, `{victim}`.
- **Events:** spawn, playerJoined, playerLeft, playerNearby, death, hurt, lowHealth, hungry, playerDied, killedMob, hostileNearby, toolBroke, nightfall, daybreak, rainStart, levelUp, itemPickup, attackedByPlayer, killedByPlayer, gift, promiseKept, promiseBroken, harmNearby, crouchGreeting, wonFight, lostFight, taskDone, taskPartial, taskAbandoned, buildDone, clutch, truce.
- **In game:** `!reactions off` / `!reactions on`.

---

## Requests, obedience, trust and liking

**Requests:** when someone asks for something, it judges it like a person would.
- Favours depend mostly on how much it **likes** them.
- Fights depend on grudges, friendships, promises and whether it could win.

**Obedience** adds on top: `chance = its own willingness + (1 − willingness) × obedience`.

```json
"obedience": {
  "levels": { "owner": 0.5, "admin": 0.3, "trusted": 0.15, "player": 0 },
  "players": { "Steve": 0.8 },
  "whoCanInstruct": "everyone",
  "overrideConscience": false
},
"judgment": { "ownerLoyalty": 0.3, "forgetting": true, "requestedFights": true }
```
In game: `!obey`, `!obey Steve 0.8`, `!obey player 0.2`, `!obey who trusted`, `!obey conscience on`.

**Trust** (is this person safe?) starts at `trust.initial` (75). It drops for hits, kills, hurting pets or players nearby, and broken promises. It recovers slowly, and with gifts, kept promises and apologies. All the amounts are in `trust.penalties` and `trust.rewards`.

**Liking** (do I enjoy them?) starts at `affinity.initial` (50; owners `ownerInitial` 75). It grows with good chemistry and time together, and drops if they're boring, bossy or rude.

- **In game:** `!trust` lists everyone; `!trust Steve` shows the relationship; `!trust Steve 60` or `!trust Steve reset` sets it; `!forget Steve` starts over.

---

## How it plays with you

Set it with `npm run play` (asks, saves, starts), or by hand:

```json
"play": {
  "mode": "server",
  "manhunt": { "role": "hunter", "target": "YourName", "team": "", "headStartMinutes": 10, "lives": 0, "timeLimitMinutes": 0 },
  "pvp": { "opponents": [], "firstTo": 3, "until": "low", "countdown": 3, "kit": "" },
  "rival": { "players": [], "attack": "ready" },
  "server": { "base": "auto", "shareChests": true },
  "trade": { "enabled": true, "ask": true },
  "buildTogether": true
}
```

- **`mode`:** `own`, `companion`, `server`, `neutral`, `rival`, `manhunt` or `pvp`. What each does: [README](README.md#how-it-plays-with-you-play).
- **`manhunt`:** `role` is `hunter`, or `runner` when the bot is the one hunted (`target` is then who hunts it). `target` and `team` take one name or several (`"Sam, Alex"`); `team` is who is on the bot's side. `target` empty means the first owner. `lives` 0 means the bot may die as often as it takes. `timeLimitMinutes` 0 means no limit; otherwise the target wins by lasting that long after the head start.
- **`pvp`:** `opponents` empty means anyone may duel it in this mode. `until` is `low` (a round stops at 3 hearts, nobody loses their things) or `death`. `kit` is the kit to pick in a duels plugin's menu.
- **`rival`:** `attack` is `ready` (when it is geared and likes its chances), `sight` (whenever it sees them) or `never`.
- **`server`:** `base` is `own`, `join` (with you or the group) or `auto` (its own, unless asked to live with someone). `shareChests` turns the labelled chests on or off.

- **`trade`:** `enabled` lets it trade with players by chat; `ask` lets it offer a trade itself when it can't find something.
- **`buildTogether`:** "lets build a tower together" is talked over and built side by side. `false` treats it like any other request.

| Mode | Sets, unless you chose it yourself |
| --- | --- |
| `companion` | likes its owner more (85), follows owner requests more (0.6), talks a bit more |
| `server` | playstyle helper, likes everyone a little more (55) |
| `neutral` | everyone starts at 50, no owner obedience or loyalty, pvp defensive |
| `rival` | owner starts at 45, no owner obedience or loyalty, playstyle fighter |
| `manhunt` | no owner obedience or loyalty while it lasts, playstyle fighter |
| `pvp` | playstyle fighter, sparring on |

- **One session only:** `npm start -- --mode pvp --opponents Sam,Alex --first-to 5`.
- **In game:** `!play rival`. That holds over a restart, until you change `play.mode` in your settings or run `npm run play` again.
- `behavior.protectedPlayers` and `pvp.mode: "never"` still win: no hunt, duel or rivalry gets past them.
- With `mind.hardcore` on, a hunt gives the bot one life and duels always stop at low health.
- **Answer pace:** `chat.pace: false` makes every answer take the usual time.

## Fighting

```json
"pvp": { "mode": "defensive", "allowSparring": true, "neverAttackOwners": true, "rethinkSeconds": 6 },
"behavior": { "protectedPlayers": ["MyFriend"], "selfDefense": true }
```

- **`mode`:**
  - `never`: always runs;
  - `defensive`: fights players who attack it;
  - `always`: may pick fights.
- **`rethinkSeconds`:** reflexes start fights instantly, but during a fight with a player, every N seconds the AI decides whether to **keep going, stop or run**. The fight continues while it thinks. `0` = let fights run their course.
- **Talking it out of a fight:** players can say "sorry", "stop" or "truce". It decides on the spot from liking, trust, forgiveness and whether they're still swinging (`reflexes.truce`).
- **`protectedPlayers`:** never attacked, no matter what.
- **Its own weapon (`behavior.mainWeapon`):** `auto` (default), `sword`, `axe`, `mace`, `trident` or `spear`.
  - `auto` reads its personality: "a spear main" or "fights with an axe" there makes that its weapon. With nothing said it fights with the best sword or axe, like most players.
  - Only a **spear main** makes spears and fights with one first. Any other bot leaves spears alone, unless it's a good fighter who knows what they're for (then it uses one it happens to have next to its real weapon, and charges with it from a horse).
  - Example: `npm run set -- behavior.mainWeapon spear`, or in game `!set behavior.mainWeapon spear`.
  - **Trying a spear out:** a curious bot (`mind.curiosity` above about 0.5, or traits like curious, adventurous, creative) may decide on its own to make a spear and learn it. It starts clumsy, gets better with every hit, and ends up either giving it up or making it its weapon. Low curiosity: it almost never does. Setting `mainWeapon` to anything but `auto` keeps its weapon fixed.

---

## Reflexes and dying on purpose

Falls, lava, drowning and being hit are handled instantly in code, at its skill level (see the README's Reflexes section).

```json
"reflexes": { "enabled": true, "falls": true, "hazards": true, "hitReactions": true, "reactionMs": null, "learnSaves": true, "truce": true },
"behavior": { "allowRespawnOnPurpose": true, "respawnCommand": "" }
```

- **`reactionMs`:** a fixed reaction time instead of the skill-based one (≈420 ms beginner → ≈70 ms impossible).
- **`learnSaves`:** it works out new saves from bad falls and from what players tell it ("use a water bucket when you fall").
- **Dying on purpose:** the AI can decide to die to respawn when it makes sense: hopelessly stuck, trapped, or lost far from home with nothing valuable on it.
  - It uses `respawnCommand` (e.g. `"/kill"`, if the server allows it), otherwise lava or a big drop nearby. The reflexes stand down while it does.
  - Never on hardcore worlds, at most once every 10 minutes.
  - `allowRespawnOnPurpose: false` turns it off.

---

## Moving and behaving like a person

All of these are on by default. Turn one off if it gets in the way, in `config.local.json` or in game with `!set`:

```json
"behavior": { "naturalStops": true, "straightPaths": true, "lively": true, "imprecise": true, "swimming": "auto", "pushedByOthers": true, "closeDoors": true, "hotbar": true, "craftByHand": true, "crawling": true, "menuTime": true, "watchWhileBusy": true },
"senses": { "fieldOfView": true }
```

| Setting | On | Off |
| --- | --- | --- |
| `behavior.naturalStops` | slides to a stop where it arrives | stops dead on the middle of the block |
| `behavior.straightPaths` | straight lines across open ground | block-to-block routes |
| `behavior.lively` | looks around while walking, shifts about while standing | head on the route, still when standing |
| `behavior.imprecise` | a hand's accuracy: headings drift a little and get corrected, it turns before it sets off, the crosshair wanders while it digs, clicks land near the middle of a face | exact lines, exact middles, frozen while digging |
| `behavior.pushedByOthers` | players and creatures push it | it walks through them |
| `behavior.closeDoors` | closes doors behind it (most of the time at home and in villages) | leaves them open |
| `behavior.hotbar` | switching items takes a key press, or an inventory visit | instant |
| `behavior.vanillaClient` | sends what the real game sends each tick, pauses between blocks, slows down while eating, stands still in menus | the library's own behaviour |
| `behavior.aimedHits` | a hit needs the crosshair on the target | every attack counts, wherever it looks |
| `behavior.craftByHand` | clicks ingredients into the grid and waits for the result | Mineflayer's instant craft first |
| `behavior.rememberTrail` | keeps the way it walked and goes back along it | forgets its path; it still remembers places |
| `behavior.crawling` | drops into a crawl when there is no room to stand (a trapdoor closed on it, a one-block tunnel) | always 1.8 blocks tall: no 1x1 tunnels |
| `behavior.menuTime` | menus take time, more for beginners | no waiting in menus |
| `behavior.watchWhileBusy` | notices a monster coming while it works | reacts between actions or when hit |
| `senses.fieldOfView` | sees only what is on its screen | sees all around |

- `behavior.hotbarHabit` (default `"auto"`): how it switches hotbar slots. `"auto"` picks a habit from the bot's name and keeps it; `"keys"` = number keys only, `"wheel"` = the mouse wheel, `"mixed"` = keys for slots 1–4 and the wheel for 5–9.
  - Example: `npm run set -- behavior.hotbarHabit keys`.
- `behavior.swimming` (default `"auto"`): how it crosses water.
  - `"auto"`: by level. A Beginner paddles with its head out; everyone else swims with its head under, sprinting, and comes up for air.
  - `"swim"`: always swims. `"paddle"`: never puts its head under to travel (it still dives to mine).
  - `"off"`: the old behaviour: it holds jump and floats across, and never dives.
  - Example: `npm run set -- behavior.swimming paddle`, or in game `!set behavior.swimming paddle`.
- `behavior.pathfinding.placeCost` (default 6): how many steps placing a block is worth when planning a route. Lower = it bridges and pillars more readily; higher = it walks around more.
- `behavior.pathfinding.entityCost` (default 4): how much it avoids routing through creatures.
- Example: `npm run set -- behavior.closeDoors false`, or in game `!set behavior.closeDoors false`.

---

## Example config

A builder with a direction, a personality, steady feelings and no PvP:

```json
{
  "server": { "host": "friend.example.net", "port": 25565, "username": "Wanderer" },
  "personality": "hype-builder",
  "intelligence": { "level": "advanced" },
  "goals": {
    "overarching": "build the coolest base on the server",
    "longTerm": ["build a castle on the hill", "start a wheat and carrot farm"],
    "selfDirected": true
  },
  "emotions": { "volatility": 0.7, "decayPerMinute": 0.3 },
  "mind": { "playstyle": "builder", "riskTolerance": 0.3, "instructions": ["sleep when it gets dark"] },
  "chat": { "mode": "both", "respondTo": "mentions" },
  "pvp": { "mode": "never" },
  "behavior": { "owners": ["EndlessSkys"] }
}
```
