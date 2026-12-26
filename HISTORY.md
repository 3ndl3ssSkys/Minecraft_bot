# Project history — the conversation so far

Everything EndlessSkys asked for while building this bot, in order, with what was done and decided each time. It's written so a new session (human or AI) can pick up exactly where this one stopped.

- **Design rules and gotchas:** [CLAUDE.md](CLAUDE.md), which is auto-loaded by Claude Code.
- **Setup and settings:** [START-HERE.md](START-HERE.md), [SETUP.md](SETUP.md) and [CONFIGURING.md](CONFIGURING.md).

The user is **EndlessSkys** (or Endless). Never use their real first name, even though it appears in the Windows paths they paste.

---

## 1. The original build

**Asked for:** `index.js`, `actions.js` and `package.json` for a Mineflayer + mineflayer-pathfinder bot driven by a local Ollama (Qwen 2.5), including:
- environment parsing into JSON every ~2 s;
- a tool API (move, mine, place, chat, equip, attack);
- a throttled reasoning loop that outputs a thought, an emotion and a tool;
- robust error handling;
- personalization, chat modes (respond only / unprompted / both) and reactions to game events.

**Done:** the perception → LLM (JSON schema) → one action → memory loop, a priority LLM queue, a chat manager with rate limits, personality presets, configurable event reactions, and owner `!commands`.

## 2. Minecraft 26.3, complex mechanics, learning, trust

**Asked for:**
- Minecraft 26.3 support;
- complex mechanics, plus learning PvP, movement and how to read players;
- changeable command settings (emotion, response, chance to follow instructions), controlled by owners or admins;
- a realistic player.

**Trust:**
- it starts high;
- it drops for kills, malicious hits (repeated weapon hits, hitting it while low), harming pets or players nearby, and broken promises;
- emotions change dynamically;
- refusals must sound like a person, not a bot.

**Done:**
- Versions: Mineflayer tops out at 26.1, so against a 26.3 server it connects as 26.1 (`viaFallback`), which needs ViaBackwards or ViaProxy.
- Learning: a combat-style bandit, danger zones and LLM-written lessons.
- Trust: incidents in `social.js`.
- Settings: in-game `!set` and `!emotion`.
- Voice: the `HUMAN_VOICE` rule, refusal styles and a robot-speak regex guard.

## 3. Compliance depends on the task

**Asked for:** resource favours depend on how much it *likes* the player, not how kind they've been. Kill requests: does it want to, and does it clash with a friend or an earlier commitment? It can forget tasks, or only partly do them. Compliance isn't really an admin thing.

**Done:**
- `tasks.js`: appraisal by task kind, tasks with a patience budget, partial hand-over, forgetting and recall.
- Trust (safety) and affinity (liking) are kept separate.

## 4. Obedience for everyone; advanced PvP; knowledge; building; pacing

**Asked for:**
- **Obedience:** keep the admin obedience controls, but everyone gets an obedience level.
- **PvP:** mace + wind charge (also slimes and other entities), bow combined with other weapons, axe + sword combos, potions and golden apples used tactically.
- **Knowledge:** good knowledge of items.
- **Building:** unique buildings that fit the terrain.
- **Pacing:** useful busy work while the LLM thinks (chests, gathering, parkour); a short pause while typing; only 1–3 words when it's in danger.

**Done:**
- Obedience: `chance = own + (1 − own) × obedience`.
- `combat.js`: ballistics, mace, potions, totems, pearls, cobwebs and per-mob tactics.
- `knowledge.js`: tiered facts and game-data lookups.
- `building.js`: terrain-aware designs.
- Pacing: busy work, stop-to-type, danger-shortened chat.

## 5. Intelligence levels, senses, chests, signs, Bedrock, friends' servers

**Asked for:**
- **Eight levels:** Beginning (learns along the way) … Impossible (niche mechanics), plus a configurable mind.
- **Senses:** sounds and particles in near line of sight, so invisibility works (but not right in front of it); suspicion that known nearby players damp, and investigations.
- **Mace:** only Hardcore, Master and Impossible; *good* mace only Master and Impossible.
- **Skill curve:** concave — each level is better, with diminishing gains.
- **Chests:** tell looted, someone's, community and unlooted chests apart.
- **Signs:** read them.
- **Accounts:** Bedrock accounts, because the user's Java account is their own.
- **Friends' servers:** join without the friends setting anything up.

**Done:**
- `intelligence.js` (`skillAt`), `senses.js`, `containers.js`.
- The Bedrock route through ViaProxy needs Geyser + Floodgate on the server.

## 6. ViaProxy with Bedrock; name tags

**Asked for:** how to set up ViaProxy with a Bedrock account, and name tags recognised and used.

**Done:**
- Setup steps for ViaProxy.
- Name tags follow vanilla rules: they show through walls unless the player sneaks.

## 7. Geyser without Floodgate; the server PC; hardware

**Asked for:** Geyser without Floodgate; how to set everything up on the server PC; whether a GTX 1660 Super with 32 GB of RAM can handle it.

**Done:**
- Geyser without Floodgate can't work with a Bedrock-only account: that's server authentication, and we don't bypass it.
- The hardware notes were written then.
- Later clarification: nobody plays Minecraft on that PC, and the bot is headless, so it needs no GPU.

## 8. Knowledge in the repo; start-to-finish setup

**Asked for:** keep all the knowledge in the repo, and write setup instructions from start to finish.

**Done:** `CLAUDE.md`, `SETUP.md`, a test suite and live-test tools.

## 9. The host offers a plugin, as long as no saves are touched

**Done:**
- Geyser + Floodgate gives Bedrock players their own UUIDs.
- **Never** plain `online-mode=false`: it changes everyone's UUIDs.

## 10. Java first, Bedrock as a backup; no account needed

**Asked for:** Java, because it allows more (mods, a more skilled bot), with Bedrock kept as a backup. Then: the Java route must not require an account; it should use an offline account unless a real Microsoft login is configured.

**Done:**
- Login: `server.auth: "auto"` (offline unless `username` is an email; it drops to offline if sign-in fails).
- Backup: `server.fallback` switches to a backup profile. It never switches back by itself, because that could kick the user.
- Mods: modded-server detection. Mineflayer is a vanilla client.
- For the host: SETUP 6D (FastLogin, keeping premium UUIDs).

## 11. Fast reactions, and which AI

**Asked for:**
- **Reacting fast:** quick, realistic reactions to danger: falls, attacks, lava, drowning, traps.
- **Fall saves by level:**
  - Beginner learns them and can end up past Master;
  - Advanced knows them but sometimes fails;
  - Master knows the complex ones (boat, vine/ladder, mace on an entity, riding);
  - Impossible does insane saves (crouch-clutch, pearl into a wall).
- **Getting hit:** a punch makes it startle and look around (finding the attacker faster at higher levels); a vicious attack makes it draw a weapon and fight back, and it can be talked down.
- **No 2–4 s waits** for these.
- **Models:** which AI is best, local first (6 GB) with options for better cards and hosted ones.

**Done:**
- `reflexes.js`: every physics tick, no LLM, with human reaction delays.
- The LLM wait can be interrupted.
- A fast chat lane (`fastModel`) and OpenAI-compatible providers.
- A model guide in the README.

## 12. Chat linked to actions; stopping fights; dying on purpose; goals; how to configure

**Asked for:**
- **Chat and reactions:** are they still linked?
- **Stopping and dying:** can it still decide to stop attacking, and choose to kill itself?
- **Goals:** a goal hierarchy (overarching → encompassing → goals → subgoals), set or made up as it goes.
- **Docs:** how to set goals, emotions and the rest.

**Done:**
- Chat replies see the last 90 s of events.
- Mid-fight rethinking (`pvp.rethinkSeconds`).
- A `respawn` action (never on hardcore; reflexes stand down).
- `goals.js`.
- `CONFIGURING.md`.

The user also asked about a claim from Google that Qwen 1.7B gives sub-300 ms responses. **The answer given:** reactions are code, so model speed doesn't matter for them. Prompt reading dominates, so sub-300 ms isn't realistic for decisions. 1.7B is fine for chat but weak for decisions; use 4B for decisions plus 1.7B for chat.

## 13. First real setup on the user's PC (Windows)

**The user's experience:**
- They had installed Ollama, Node.js (26) and Git, and pulled `qwen2.5:7b`.
- `npm install` failed because they ran it in their user folder before cloning.
- They found the instructions unclear.

**Done:**
- `START-HERE.md`: one Windows path with exact commands and what to expect at each step.
- `npm run setup`: a questionnaire that writes **`config.local.json`**. That's the user's own settings file, gitignored and merged over `config.json`.
- A `--debug` flag, because the old `VAR=1` npm script syntax fails on Windows.

**What the user's first runs showed, and the fixes:**

| Seen | Meaning | Fixed |
| --- | --- | --- |
| `qwen2.5:7b` at `18%/82% CPU/GPU` | The 7B model doesn't fully fit on the 6 GB card (Windows uses some VRAM for the screen). | Recommend a 4B model. |
| A blank `Connection error:` | Node 26 reports "nothing listening" as an `AggregateError` with an empty message. | `errText()`, plus a "start the server first" hint. |
| Setup ignored a described personality and `[complicated]` | The wizard only took exact preset names. | Brackets stripped, levels matched loosely, custom personalities from a description (`base` key). |
| The doctor seemed to hang, and was Ctrl+C'd | The timing step is slow on this card. | It now says to wait. |
| Plain `qwen3:4b` reasoned for pages, even with `--think=false`, and ended with `</think>` | A thinking-only version. | Use **`qwen3:4b-instruct`**. Setup tests for this, the doctor warns, and the bot strips the reasoning. |
| The user had to type `setx` by hand | The Ollama settings weren't in setup. | Setup explains and applies them (asks first); SETUP.md step 4 has the manual commands with explanations. |
| `qwen3:4b-instruct` answered "Hello! Nice to meet you! 😊" | Small models add emojis anyway. | **No emojis, ever** (user request): stripped from all outgoing chat. |
| `ollama ps` showed "4 minutes from now" after the `setx` | The settings weren't active yet: Ollama hadn't fully restarted. | The docs say how to check (`UNTIL` ≈ 24 h). |
| Doctor: reads **209 tokens/s**, writes 53 tokens/s, 100% GPU (3.6 GB, 8k context); estimate ≈ 14.8 s per decision | The GTX 1660 Super is slow at *reading* prompts, and the fixed decision prompt was ~3,400 tokens. | A **compact decision prompt** (`llm.compactPrompt`, auto for models up to 8B): ~1,540 tokens with the same rules and all tools. The doctor now times real decisions (cold, warm, after a chat reply) instead of estimating, and suggests a separate chat model if chat replies push the decision prompt out of Ollama's cache. |

**The user's answers in setup:**
- owner `EndlessSkys`;
- bot `TheBestWanderer`;
- server `localhost:25565`;
- level `complicated`;
- personality "friendly, slightly cautious, fun PvE, enjoys exploring";
- model `qwen3:4b-instruct`.

**Verdict given:** `qwen3:4b-instruct` alone is enough on that card. Optionally add `qwen3:1.7b` as the chat model later.

## 14. Next request (not built yet): long-term memory and separate bot saves

**Asked for** (the last request, saved for the next session because credits ran low):
- It should pull from chat history for context when there is any.
- It should save **valuable long-term memories** and keep other memories as well, even while learning is switched off.
- It keeps learning unless its save is reset or a different bot save is chosen. **Multiple separate AI players**, each with its own memories.

**Suggested design** (start here):
1. **Bot profiles** — `bot.profile` in config, or `--profile <name>` on the command line:
   - each profile's state lives in `data/profiles/<name>/brain.json`;
   - `npm run setup` asks which profile to use, or makes a new one;
   - reset = delete or rename that folder (`!forget all` could do it for owners).
   - Today there's one file, `learning.file: data/brain.json`. `loadConfig` can rewrite it from the profile. `Learning`/`Store` in `learning.js` already save everything there.
2. **Long-term memory store** (`memory.js`, saved under `memories` in brain.json):
   - entries `{ text, kind: event|person|place|fact|feeling, importance 1-10, people, at, lastRecalled }`;
   - write them from important memory events (deaths, gifts, truces, finished goals, promises, being taught), plus a low-priority LLM "what's worth remembering from the last few minutes?" call (like `learning.reflect`);
   - keep the most important and most recent, with decay;
   - **recall:** pick a few by keyword overlap with the current situation (who's nearby, the goal, what was said) and put them into the decision and chat prompts, like `knowledge.relevantFacts`;
   - keep it short, because the 1660 Super reads prompts slowly.
3. **Chat history:** keep a longer chat log per player (last ~50 lines, saved). Give the reply prompt that player's last few lines from earlier sessions as "earlier with <player>". Today `Memory.chat` holds only the last 30 lines of this session and isn't saved.
4. **"Keep memories even if learning is off":** `intelligence.learn: false` should stop *skill growth only*. Memories, relationships and chat history are always kept, unless `memory.enabled: false`.
5. Add tests and update CONFIGURING.md (a "Memory and bot saves" section), CLAUDE.md and this file.

## 15. First real play session

- **On the server:** the bot joined the user's Paper 26.1 test server (after the whitelist was sorted out: the offline UUID depends on the exact capitals in the name), planned goals and greeted.
- **Every action failed:** Ollama sorts JSON-schema keys alphabetically, so the model filled `action.args` before choosing `action.name` (always `{}`). Fixed: decisions now use plain JSON mode with a filled-in example.
- **It didn't reply to the user:** they didn't say its name. Now it also replies when nobody else is online, or when the speaker is close by.
- **Duplicate chat lines:** each line arrived twice on 26.1; now deduped.
- **Next:** the user runs it again (`git pull`, `npm start`) and pastes the log. Check that actions now have real arguments, then tune from what it does.

## 16. Review pass: log bias, circling, suggestions, chat, real parkour, speed, memory (done; needs live testing)

**Asked for (by the user):** the bot only mined logs, ran in circles ("parkour" was hopping in circles, not real gap jumps), turned suggestions into tasks/agree/reject at random, chatted badly ("gg"). Then: real parkour with a skill ladder per intelligence level (learning by repetition and by failing harder jumps), faster and smarter qwen3:4b (chat and decisions fighting over one model, changing its mind, poor retention), more aggression at higher skill with better gear, and finish section 14 (long-term memory, bot saves).

**Done (first patch, already delivered to the user, tests pass):**
- `index.js` DECISION_EXAMPLES (4 neutral examples, chosen by bot name) replace the single "oak_log" example; `Perception.hints` says when it has enough logs and what comes next; busy-work parkour rare and never twice in a row.
- `actions.js` explore keeps a heading and avoids its own trail (`pickExploreAngle`, `noteExplored`); old random hop action replaced by a short straight line (superseded below).
- `tasks.js` `alignment()` + `ChatResponder.answerAligned`: a request that matches the active task or current goal gets "already on it", no new task, no dice roll. Analysis prompt: suggestions are not requests.
- Chat: "gg" removed from friendly preset and wonFight templates, reaction/small-talk prompts see recent chat, stock phrases discouraged.

**Plan for this pass (tick when done):**
1. [x] `parkour.js`: tier table per level (beginning: basic 1-gap walk jumps; simple: better + a 2-block jump onto a block one higher; mediocre: 2-3 block jumps, sprint jumps (~90%), 2 (sometimes 3) onto a higher block; complicated: 4 block, up to 3 onto a higher block, ceiling ("head-hitter") hopping learned by spamming, timed sprint jumps; advanced: sometimes 5 block, odd-height blocks; hardcore: reliable, diagonals; master: every standard jump; impossible: angle-perfect boosts, speed potions). New intelligence domain `parkour`. Pathfinder `getMoveParkourForward` wrapped to filter by skill and add risk cost. Real jump executor (run-up, edge-timed jump, air steering) used by the `parkour` action and by busy work only when a real gap exists. Jump outcomes give XP (more for failing at harder jumps).
2. [x] Physics test: run the executor on prismarine-physics with a synthetic world (no server needed).
3. [x] Aggression: confidence from gear + skill vs opponent in `fightOrFlight` and in `attackTarget` (lower retreat health, switch to aggressive/comboAxe).
4. [x] Goal stickiness (`goals.onDecision`: no change of mind within ~2 min unless blocked), plan queue (`next` actions), lean decision output (no emotion/taskUpdate tokens in compact mode), preempt a decision for urgent chat when there is no fastModel, previous-thought line.
5. [x] Section 14: `memory.js` long-term memories, profiles (`--profile`, `data/profiles/<n>/brain.json`), persistent chat history, `intelligence.learn:false` stops only skill growth.
6. [x] Docs: CONFIGURING.md (fastModel, Ollama env), CLAUDE.md, this file; tests; cumulative patch `minecraft_bot_improvements.patch`.

**Built so far (this pass):** `parkour.js` (tiers, `findJumps`, `runJump`, `ParkourSkill`: pathfinder wrapper, jump learning, ceiling hopping, `practice`), `test/tools/simbot.js` (fake bot on the real prismarine-physics engine, no server), `test/parkour.test.js`, `test/aggression.test.js`, `test/plan.test.js`. Real-physics findings that shaped the tier table: flat sprint jump max is a 4-block jump, 5 needs a 1-block drop, a walking jump reaches 3, 4-block+1-up works with a full run-up, sprint-jumping a 1-gap hop up a block fails (walk it). `combat.js` got `gearPower/ownPower/opponentPower/boldness`; `fightOrFlight` and `attackTarget` use them (skilled + better gear = lower retreat health, aggressive/comboAxe styles). `goals.js` keeps a fresh goal for 2 min (`COMMIT_MS`). Brain has a follow-up plan (`next` field, `trackPlan/nextPlanned`), compact prompt has lean output (no emotion/taskUpdate), previous thought is fed back, `OllamaClient` cancels a running decision for an urgent chat reply when there is no fast model (`llm.preemptForChat`).

**Section 14 done:** `memory.js` (`LongTermMemory`: `remember` merges near-duplicates, `recall` by keyword/importance/recency, `noteChat/earlierWith`, `consolidate` = a low-priority LLM pass every 8 min), saved in brain.json under `memories`; `Memory.addEvent/addChat` feed it; recalled memories and earlier chats appear in the decision and chat prompts. Profiles: `node index.js --profile alex`, `BOT_PROFILE`, or `profile` in config → `data/profiles/<name>/brain.json`. `memory.enabled:false` keeps nothing; `intelligence.learn:false` only stops skill growth. Test: `test/memory.test.js`.

**Vertical jumps (clarified by the user):** standing on a block and jumping forward to a block ONE higher; the tier field `upD` is the longest such forward jump (simple 2, mediocre 2 (sometimes 3), complicated 3, advanced sometimes 4, hardcore 4). Not pillar/tower climbing; the pathfinder's tower setting is left as the config says.

**Round 2 (from the user's first live log, qwen2.5:7b, no fastModel):** (1) `craftItem` could not turn logs into planks and picked an arbitrary recipe (cherry planks) → now `craftIntermediates` makes planks/sticks from any wood (keeps the plank type it holds), places a carried table or makes one (`placeNearby`), and `describeMissing` names what is really missing. (2) `mineBlock "wood"` matched nothing (no block is called wood) → `LOG_WORDS` aliases = any log, and an `oak_log` request falls back to any log. (3) Mining stone by hand to leave a base: pathfinder `canOpenDoors` was off and digging was cheap → `pathfinding.openDoors: true`, `digCost: 4`. (4) Slow/basic decisions → `basics.js` Autopilot does the early ladder by rules (logs → wooden pickaxe → cobblestone → stone pickaxe; `behavior.autopilot`), explores elsewhere after a failed search, hands back to the model after 5 failures. The model itself was the 7B with a full prompt and no fast model: see README for the config.local.json that fixes speed. Test: `test/basics.test.js` (real recipe data). Known and not fixed: tasks that say "oak logs" count only oak in inventory; the bot sometimes defers an owner's easy request "not in the mood"; promise tracking blames the player for the bot's own promises.

**Round 3 (user request): recipe knowledge by level, and exact "get X".** `recipes.js` (`RecipeBook`): policy from the `knowledge` level (beginning knows nothing, simple: planks/sticks/table, mediocre: + wooden/stone tools, furnace, torch, chest, doors..., complicated and up: everything); learned recipes are saved (`brain.json` → `recipes`). Beginners discover recipes with the new `experimentCrafting` action (puts items into the 2x2 inventory grid or the 3x3 table grid through window clicks and reads the result slot; guesses get smarter with level: `insight`), or `askForHelp` (asks in chat; a player's answer is read by `ChatResponder.recipeAnswer`, checked against real item names and then TRIED in the grid). `craftItem` and `craftIntermediates` refuse recipes it doesn't know (`UNKNOWN_RECIPE`); the autopilot and the task planner turn that into ask/experiment (`Brain.helpStep`). `acquire.js` (`nextAcquireStep`): tasks "get X" are planned deterministically to the EXACT item (block that drops it, pickaxe first if needed, known recipes only); `mineBlock` never substitutes another wood while a task is active or `exact:true`. Test: `test/recipes.test.js` (simulated window on real recipe data). NOT verified on a live server: the window-click sequence of `tryLayout` (mirrors mineflayer's own craft clicks) and whether Paper sends the result slot quickly enough (`wait` 220 ms).

**Round 4 (user's logs):** (1) Tasks were "forgotten too long ago" after restarting: age was wall-clock; now `t.age` counts play minutes (forget after 180). Capacity `maxQueuedTasks` 4 → 12; `next()` ranks by salience, liking, urgent kinds, quick wins, waiting time. (2) Tasks that never finished: progress now also counts what was mined/crafted for the task (`t.made`), so a crafted-then-placed table counts; "craft/make X" is a craft task whatever kind the model said (`itemInText`); self-made placeables (table, furnace, chest...) finish without delivery. (3) Goal backlog in `goals.js` (`enqueue/pickNext/rebalance/score`, cap 12, saved): replaced goals are kept, the model can add `queue: [{goal, priority}]`, urgent survival goals and trusted askers' goals score higher, finishing a goal starts the best waiting one. (4) Promise misreads ("you need to place a table" blamed on the player): a promise now needs first-person wording in the player's own message. (5) Searching: `mineBlock` never searches under 16 blocks, widens to 64 once before NOT_FOUND, "cobblestone" also finds stone (`withDropSources`), exact mining only when a gather task asks for that very item (any task used to make it exact, which blocked crafting with other wood); skips mining when 16+ are already carried. (6) `describeMissing` says "planks (any wood)" (it said cherry_planks because of a tie) and lists what is carried. (7) Prompts: "thought under 20 words" (a 300-token cap truncated JSON), carried-items reminder every turn. (8) `askForHelp` chance: 0.3 base, +0.3 if a player with trust ≥70 is around, +0.35 when just starting. Open: "can't build anymore" (needs a log of the failing `build`), search for things not yet seen is still limited by chunk loading, and a task description like "give_item give_item" from a bad model parse.

**Ideas left:** deterministic block on mining more logs when hints say enough; more parkour moves (neo, wall jumps), hosted chat model for real-world knowledge.

**How to continue:** `git diff` shows everything uncommitted; `npm run check && npm test` must pass; smoke scripts used so far were throwaway (in /tmp), real tests belong in `test/`.

## 17. "Actually make it intelligent"; could we train a model?; items on the ground

**Asked for:**
- **Smarter:** make it actually intelligent.
- **Training:** could we train a Minecraft model that plays like a player, extremely fast?
- **Ground items:** it should recognise items on the ground and pick them up or leave them, depending on the item and the situation.

**Found:** another session (commits `bb8c319`, `34d01fc`, `88f93fe`) had added:
- parkour, long-term memory and bot profiles, aggression;
- an autopilot for the early game, recipe knowledge by level, and exact "get X" planning for tasks.

It also had a stray line that reset the autopilot after nearly every action. That's fixed.

**Done (commit `1cca776`):**
- **The planner learned smelting and hunting** (`acquire.js`): it plans iron ingots from an empty inventory (wood → wooden pickaxe → stone → stone pickaxe → iron ore → furnace → fuel → smelt), and cooked meat (hunt → collect → cook).
- **A new `obtainItem` skill:** one model decision ("get an iron pickaxe", "get food"), then the Brain runs every step without asking the model again, at full speed. Prompts and examples steer the model to use it.
- **The autopilot goes further:** after the stone pickaxe it gets a stone sword, and hunts and cooks when it has no food.
- **Smelting** places a carried furnace if none is nearby.
- **`pickup.js`:** take or leave ground items with a reason. The verdicts appear in `nearbyEntities`, `collectDrops` follows them, and busy work only goes for things worth taking.
- **`TRAINING.md`:**
  - training from scratch isn't realistic (VPT-scale);
  - a LoRA fine-tune of the 4B on recorded good decisions is;
  - `logging.trainingData` records the data.
- **Tests:** smelting and hunting plans (`test/recipes.test.js`), `test/pickup.test.js`.
- **Live (flying-squid + mock):** one `obtainItem` decision became a chain of planned steps with explore-and-retry. The test world has no trees, so it couldn't succeed there.

**Not verified yet:**
- the full `obtainItem` chain on a real server: crafting, furnace placement, smelting, hunting;
- gift-direction detection with real players.

**Ideas for the next skills:**
- night shelter;
- a bed from sheep;
- armor upgrades;
- torch-lit diamond mining at the right depth;
- farming.

## 18. Dropping items, surroundings, doors vs mining, reasonable builds, niche strategies

**Asked:** can it drop items, build reasonable constructions, understand the layout of its surroundings, use doors or mine out (and know what to mine out), and use niche strategies?

**State before:**
- **Dropping:** only `giveItem` (walks to a player and tosses).
- **Surroundings:** just the top 10 block counts.
- **Doors and digging:** the pathfinder already opened doors, avoided digging into liquids, and never broke player-built blocks (`noGrief`).
- **Building:** could plan a stone keep with glass windows on day one.
- **Niche strategies:** in code — clutches, lava, drowning, combat tactics per mob, parkour, truces, mace and pearls.

**Done:**
- `dropItems` (junk filter, valuables only by exact name).
- Making room: when full and something worth having is on the ground, it throws out junk first.
- `Perception.layout()`.
- Building picks practical materials and leaves the windows open until it has glass.

**Live:** `layout: outdoors` on flat ground; `dropItems junk` dropped the dirt and kept the diamonds. flying-squid refuses some tosses, so the rotten flesh stayed.

**Not done yet (situational strategies worth adding as code skills):**
- shelter for the night (dig in, or block yourself in);
- pillaring up away from mobs;
- lighting caves;
- bridging gaps;
- strip mining at the right depth for diamonds;
- getting out of a pit or hole on purpose;
- a bed from sheep.

## 19. All the situational skills, and "under a second"

**Asked:**
- **Skills:** build all the missing situational skills.
- **Speed:** the bot should move and decide in under a second.

**Done:**
- **`skills.js`:** `shelter` (bed, or dig in / cover / wait / climb out), `pillarUp`, `climbOut` (pillar or staircase), `bridge`, `stripMine` (version-aware ore depths, lava/water checks, ores it uncovers, torches, keeps its heading), `placeTorch`.
- **Beds:** `obtainItem bed` makes a bed from sheep, shearing them when it has shears. `sleepInBed` places a carried bed.
- **Automatic use:**
  - **night routine:** bed or shelter, unless skilled and armed;
  - **pillar escape:** when surrounded by zombies and hurt;
  - **torches:** in dark tunnels;
  - **climbing out:** when stuck and walled in.
- **Speed:** the next decision is thought up during the current action (`prethink`); shorter pauses between actions.

**Live (flying-squid):**
- **Shelter:** dug in, covered, saw it was daytime, opened up and climbed out.
- **Pre-thinking:** with a 2 s mock model, 0–1 s gaps between actions.
- **Pillar:** flying-squid never confirmed jump-placed blocks; capped and checked now, unverified on Paper.

**Not verified yet:** `pillarUp`, `bridge`, `stripMine` and night sleeping on a real server.

## 20. Viewer, F3 coordinates, game modes

**Asked:**
- **Viewer:** an optional view of what the bot sees, where you can also chat and give it commands, watch it play, see its inventory and see its coordinates.
- **F3:** it should only see its own coordinates if it knows the F3 key.
- **Game modes:** it should be smart in the different game modes, and move and interact like a real player.

**Done:**
- **The viewer:** `viewer.js` and `web/panel.html` (prismarine-viewer, optional dependency), with 26.x worlds translated to 1.21.4.
- **Coordinates:** F3-gated, with relative positions (`dx/dy/dz`) when it doesn't know them.
- **Game modes:** creative, adventure, spectator and hardcore are handled.

**Tests:** `test/viewer.test.js` checks the translation, including block properties.

**Live (flying-squid 1.21.4 + Chromium):**
- the panel loaded and the first-person view rendered;
- the HUD showed coordinates;
- the status and inventory updated live;
- `!status` sent from the panel came back in the feed.

**Not verified yet:**
- the viewer against the user's real 26.1 server (the translation is tested only in the unit test);
- creative and adventure play on a real server.

## 21. A better viewer page: game-like HUD and inventory, controls, pointing

**The user asked:** the field of view was too high and the page needed scrolling and was too small; the inventory should look like Minecraft's with icons; turning shouldn't be jittery; the chat shouldn't show everything but expand and scroll; from the page they want to see and change its emotion, its tasks and overall goal (add, change, delete), and to highlight or circle things on the screen to point them out to the bot ("or we could have an image detection model do that").

**Done:**
- **Layout:** the page is exactly one screen; each part scrolls inside itself; the side panel can be hidden. On narrow screens it stacks.
- **View:** `web/view-addon.js` loads before prismarine-viewer's own script (our own `/view/` index). It catches `window.THREE` as it's set, patches `PerspectiveCamera.updateProjectionMatrix` (FOV 70, configurable `viewer.fov` and a slider) and takes over `camera.rotation.set` so the camera eases toward each new yaw/pitch every frame. `__botView.snapshot()` gives the camera as drawn, for pointing.
- **HUD:** hearts, food, XP and hotbar from Minecraft's own sprites (prismarine-viewer ships 1.21.4 textures); F3-style text top-left.
- **Inventory:** Minecraft's `inventory.png` with slots at the real positions. `iconResolver` in viewer.js picks `items/<name>.png`, or builds a little 3D block from the block model's faces (up/north/east; parent chain, `#refs`, full-size elements like grass_block, slabs at half height, grass/leaf tints); the page draws it on a canvas. Items newer than the textures (or special-rendered ones: beds, shields) show their name.
- **Chat:** a few fading lines like the game (chat only); T opens the full history with a filter.
- **Feelings / goals / tasks:** `POST /control` (viewer.js `handleControl`) acts as the first owner: set or lock a feeling, set the overall goal, add/edit/finish/drop long-term goals, set/finish/drop the current goal, edit steps, queue/unqueue goals, replan, cancel a task (`TaskManager.cancel`, new), or ask for something (goes through the normal request judgment).
- **Pointing:** `pointing.js` casts rays from the camera through the click (or a grid inside the drawn outline) into the bot's own world (`bot.world.raycast`), and projects creatures onto the screen to see which are inside the circle. No image model is needed: the world data already says what every pixel shows, and a vision model would compete for the 6 GB card. `Agent.onPointedAt` keeps it in `state.pointedOut` for 3 minutes, adds a memory event, and a note arrives as the owner's words with "(pointing at …)". The view outlines what was meant for 20 s (prismarine-viewer `boxgrid` primitives). Coordinates only if it knows F3; otherwise "4 west, 3 north".
- **Turning in game:** `look.js` wraps `bot.look`: big non-forced turns take a few ticks (25–70°/tick by parkour skill, easing in). Instant while the pathfinder is moving, in reflexes, attacks and parkour, and for `force` looks. `behavior.smoothTurning`.

**Verified:** unit tests (`test/pointing.test.js`: camera math against Mineflayer's yaw/pitch, click on a block, click on a cow in front of a wall, circle a wall; icons; smooth turning). Live on flying-squid 1.21.4 with Chromium: page fits 1366×768 with no scrolling, the camera reports FOV 70, the inventory and hotbar render with icons, setting "angry" from the page changed its feelings, goals set from the page showed up in its goal tree, pointing and circling reached the bot.

**Not verified yet:** smooth turning against a real server (others watching it turn); the view addon on other browsers than Chromium.

## 22. "It keeps crafting crafting tables": common sense, picking things back up, all-round player behaviour

**The user said:** in the bot's output it kept trying to craft a crafting table while it had 3. It should pick up useful blocks it placed if it isn't coming back. "Please make sure it's smart… think about everything a hyper-realistic Minecraft player bot could ever need… act, play and move like a Minecraft player", by level.

**Likely cause of the table loop:**
- `craftItem` for a pickaxe places the carried table. If that placement isn't confirmed (a real server: lag, protection, a bad spot), it threw "placed a crafting table but cannot find it".
- The model read "crafting table" in the error and crafted another one.
- One of the decision examples was also literally "craft a crafting table", and small models copy examples.

**Done:**
- **The table loop itself:**
  - `placeNearby` now waits for the block update and tries up to 3 spots.
  - Its error says "You still carry N: don't make another".
  - The crafting-table example was replaced with a torches one.
- **`commonsense.js`:** a check before every non-reflex, non-owner-command action. It stops: "one is enough" items, tool downgrades and duplicates (unless nearly broken), armor no better than what it has, a third try of the same failure, crafting the same thing over and over, over-gathering, eating when full, sleeping in daytime, a second station next to the first, and dropping valuables.
  - A skipped action is recorded as a failed result with the reason, so the model learns from it.
  - "Wanted" means a player's task, a goal someone else set, a build that's short of it, or the current `obtainItem`. Its own goal text doesn't count, or a self-written "craft a crafting table" goal would justify the loop.
- **`places.js` (saved):** placed blocks, home (its bed or a build site), bed, the day it last slept (a phantom warning after 3 nights), and deaths. These go in the prompt as `places`.
  - `Brain.takeThingsFirst`: before explore, a far `moveToBlock`, or following someone far away, it picks up remembered stations within 24 blocks that aren't at home or still cooking. The original decision waits in `this.resume`.
  - Whether it remembers each block is rolled when it's placed: 0.35 + 0.1 × survival level.
  - New action `pickUpBlock`.
- **`habits.js`** (`Brain.choreStep`, each chore with a cooldown, and 5 min after a failure): armor, shield, replacing a tool about to break, junk when full, hotbar layout (new action `organizeHotbar`).
  - Also: a run back to the death spot (`moveToBlock`, then `collectDrops`), and heading home to its bed at dusk.
- **`motion.js`:**
  - Sprint-jumping on straight, flat path stretches at parkour level 3+. In the air it removes the path nodes it has passed; the pathfinder shares its path array, so it would otherwise turn back for them.
  - `adjustLook` (through `look.js`): never into an enderman's eyes (knowledge tier 1+, not while fighting one).
- **Menu time by level** (`ctx.uiPause`): crafting, furnace, chests, armor.

**Verified:**
- Unit tests: commonsense, places, habits, motion.
- On flying-squid 1.16.5:
  - the table was placed and remembered;
  - a third table was refused with the message;
  - exploring first picked the table back up (it came back to the inventory);
  - sprint-jumping: 30 blocks in 5.0–5.3 s with 82–87% in the air and no backtracking. Before the fix it took 11 s and turned back.
- The whole loop ran with the mock without errors. Armor equipping fails on flying-squid only (its inventory transactions are broken), so failed chores now back off.

**Not verified yet:** a real server (craft-table placement on Paper, pickup, armor equip, hotbar moves, death runs); real-model behaviour with the new hints.

## 23. Mouse and keyboard like a person; server rules and manners; redstone and game mechanics

**The user asked:**
- Camera and player movement like someone on a mouse and keyboard, researched.
- Following reasonable rules and requests on community servers (unless the bot is an anarchist).
- Understanding town halls and farms: don't break things or kill the trapped zombie in an iron farm.
- Then (mid-turn, after a worker restart): very high-level bots should understand redstone, build better and more efficient circuits, understand game mechanics players exploit, and copy or improve them.

**Research (what was found):**
- Anti-cheats (Grim, TruthfulAC, VoidAC) check that rotations are multiples of a real sensitivity step (GCD) and look for robotic aim. Mineflayer already rounds rotations to 0.15° (vanilla's default sensitivity: degrees per mouse count = 1.2·f³, f = 0.6·sensitivity + 0.2).
- Human pointing follows Fitts's law. Movements have a bell-shaped speed profile (minimum jerk), usually land short, and are followed by a corrective submovement (arXiv 2002.11596, 2110.00443; the ACC 2008 paper on undershoot).
- Eye tracking in FPS games: players fixate the screen centre most of the time.
- No measured peak flick speeds in °/s were found (only vendor estimates), so speeds are set by skill as reasonable ranges.
- mojira.dev was unreachable from the cloud session.

**Done:**
- **`look.js` rewritten** (`installHumanInput`):
  - Flicks use Fitts timing by skill, a minimum-jerk speed curve, under- or overshoot with a correction, and a slight curve.
  - Fights use smooth pursuit (`combat()`); reflexes stay instant (`precise()`).
  - Paths: the pathfinder's per-tick `look(yaw, 0)` is caught. The camera eases toward a look-ahead point with a walking pitch by skill (beginners look down more). The movement keys are chosen from 8 WASD combos relative to the camera, with hysteresis, and sprint starts a few ticks late.
  - Exact steering is kept for parkour nodes, dig/place nodes, ledges with drops beside them, and water.
  - With `humanKeys` off, the pathfinder looks are passed through raw. A bug where they turned into flicks made the bot unable to walk; fixed.
  - Live on flying-squid, WASD walking arrived as fast as exact steering (4.6–5.3 s for 25–30 blocks) using W, W+A and W+D, and the old 180° one-tick snaps were gone.
- **`etiquette.js`:**
  - Rules with authority (owner > admin/server/sign > trusted > player) and `lawfulness`; personality presets now include it, plus the new `anarchist` preset, and setup understands "anarchist" or "law-abiding".
  - The chat analysis gets a `rule` field, handled by `ChatResponder.handleRule`: keep or ignore it, stop the current action if it breaks the rule, and answer in character.
  - Rules are also read from signs (every 10 s) and from system messages.
  - `check()` runs in `Brain.commonSense` before commonsense.js; owner commands and owner tasks bypass it.
  - `protectedMob`: name tag, pet, villager or golem, in a vehicle, or `contained` (a flood fill of up to 40 cells, closed, with at least 2 player-made wall blocks; "iron farm" when villagers are near).
  - `builtUp`: 30+ player-made blocks within 10 and not its home or build, so no breaking, burning or taking there.
  - Protected mobs are left out of hunting (`mobsAround`) and out of the "too close" defence reflex. `state.rules` and `leaveAlone` on entities go in the prompt; `!rules`.
- **`redstone.js`:**
  - A logic-level simulator in redstone ticks covering dust (decay, steps, cut), strong and weak power, torches (1 tick, attachment), repeaters (delay), comparators (compare/subtract), observers (pulse), levers, buttons and outputs.
  - `analyze` gives the truth table, delay, clock period or latch; `optimize` greedily removes or swaps parts while every input case stays the same.
  - `DESIGNS`: NOT, OR, NOR, AND, NAND and a torch-repeater clock. Also `place` (rotation) and `readFromWorld`.
- **`mechanics.js`:** recognises 14 contraptions with the mechanic, benefit, rate and improvements, by knowledge level; exploits only at level 7.
- **`tech.js`:** actions `inspectRedstone` (4+), `designCircuit` and `buildCircuit` (6+, via `minKnowledge` in `availableTools`).
  - `buildCircuit` aims the camera so vanilla gives each part the right facing (repeaters: look the way the signal flows; observers: look where it should watch; pistons: look at the head side), clicks with `_genericPlace(forceLook: 'ignore')`, checks the facing, and digs and retries if it's wrong. It sets repeater delays and comparator mode by clicking.
  - Then it tests every input combination with real levers against the simulation.
- **Knowledge:** 10 redstone and mechanics facts (tiers 3–7).

**Verified:**
- Unit tests:
  - every design's truth table and timing; the clock's period by repeater delay; rotation;
  - a clumsy OR gate optimised from cost 11.25 to 4, and faster;
  - a backwards repeater detected;
  - a NOR gate built in a prismarine world, read back and recognised;
  - a cobblestone generator and a sugar cane farm recognised;
  - etiquette: authority and lawfulness, rules vs actions, an iron-farm zombie, a cow pen, villagers, a town, sign rules.
- Live on flying-squid: `designCircuit`, and `buildCircuit` placing dust and the lamp.

**Not verified:**
- Oriented placement (repeaters, wall torches, levers) and the in-world lever test. flying-squid derives facing from the player's position and doesn't place wall torches or levers, so this needs a real Paper server.
- Real-model rule extraction from chat.
- Contained-mob detection on real farms.
- WASD walking on real terrain.

## 24. Public servers like The Hive; talking to it by voice

**The user asked:**
- If the bot joined them on a public server like The Hive, could it navigate the server, use menus, join them and play?
- Could a TTS model let them talk to it while playing and hear it answer, since it shouldn't text in public chat?
- Could it explain things by voice in time with showing them in game?
- "Continue and finish everything."

**Research:**
- The Hive is Bedrock-only; its Java server closed on 15 April 2021.
- ViaBedrock lists Bedrock form GUIs among its features, but says it's very early and not for regular use.
- There's no Node client for Simple Voice Chat (only `mineflayer-plasmovoice` for PlasmoVoice). So voice goes through the browser page, not in-game voice chat.

**Done:**
- **`network.js`:**
  - Reading the network (`state.server`): sidebar lines (team prefixes via `displayName`), boss bars, the last title/subtitle and action bar, named hotbar items, the open menu, and commands from `bot.tabComplete('/')`.
  - Network detection by score: sidebar, named items, a store or discord link in the tab list, 30+ players, adventure mode.
  - Menus: `describeWindow` (skips unnamed glass panes) and `findSlot` (fuzzy match).
  - Commands: `allowed` = SAFE_COMMAND, or offered by the server and not DANGEROUS.
  - Owner invites are auto-accepted from system messages only, not lines in the owner's own chat format. It uses the clickEvent `run_command` or the command named in the text (owner name appended only when it follows), then `/tpaccept`, `/party accept <owner>` or `/friend accept <owner>`.
  - Actions `useHotbarItem`, `readMenu`, `clickMenu`, `serverCommand`, `joinOwner`. Menus show only when one is open; lobby tools only on networks.
  - `chat.publicChat: 'auto'`: no public chat on networks.
- **`voice.js`:**
  - Pages check in every 5 s (`/voice/hello`).
  - `say()` queues lines; the page plays them (speechSynthesis, or audio from `voice.ttsUrl`) and posts `/voice/done`; if it doesn't, a time estimate takes over.
  - `heard()`: wake words (its name, the personality name, nicknames, `voice.wakeWords`), a 30 s conversation window, push-to-talk always counts. "Show me / explain / how do I" queues `explainAndShow`; anything else goes to `responder.onMessage(owner, text, { whisper: true, voice: true })`.
  - `transcribe()` posts multipart to `voice.sttUrl`.
  - `ChatManager.deliver` speaks owner-directed lines (and would-be public lines) when a page is active.
- **Viewer:**
  - `viewer.https`: a self-signed cert (node-forge, an optional dependency) cached as `viewer-cert.json` next to the save, with the PC's IPs in the SAN.
  - Routes `/voice`, `/voice-client.js`, `/voice/settings|hello|heard|done|listen|audio/:id`.
  - A Voice button in the panel.
- **`web/voice-client.js`:**
  - Hands-free browser recognition (continuous, restarts on end, paused while speaking so it doesn't hear itself).
  - Whisper mode: a simple level-based voice detector with MediaRecorder.
  - Push-to-talk (button or V); voice picker.
- **`explain.js`:** `explainAndShow`. `Agent.planExplanation` (LLM: 2–6 steps of say/action/look, demo-safe actions only) → each step speaks while doing, looks and highlights, then waits for both. Typed owner messages with "show me…" also trigger it.

**Verified:**
- Unit tests: network (menu reading, slot finding, safe and dangerous commands, invites from the owner vs strangers vs the owner's own chat, network vs plain server); voice (wake words, conversation window, push-to-talk, show-me routing, queued speech waiting for the page, the TTS and STT request formats against a stub server, cleaning planned steps).
- Live on flying-squid + Chromium over https:
  - the page had a secure context and its status said it was listening;
  - "pass me the iron" was ignored and "hey Viewer, how are you doing?" was answered out loud ("hey!");
  - a two-step walkthrough spoke step 1, waited for its action (a slow torch placement on flying-squid), then spoke step 2.

**Not verified:** real speech recognition (headless Chromium has none) and Whisper/Kokoro servers; a real network (menus, invites, `/play`); the Bedrock route on The Hive; real-model walkthrough plans.

## 25. The Hive's menus; local Whisper and Kokoro

**The user said:**
- On The Hive, inventory items open menus where you join and create parties, invite, join games and lobbies. Chat only has notifications and can't be clicked on Bedrock.
- Keep the chat reading for Java, where clicking works.
- "You could use Kokoro TTS or other local models. Is Whisper local and fast?"

**Done:**
- **`navigateMenus`** (network.js): a goal → the hotbar item that fits (name match, plus hints: party/friend → social or profile items, lobby → hub selectors, else the game selector) → each menu read, the best-matching entry clicked (name ×2 + lore, with synonyms such as party/group/squad, accept/join/confirm, lobby/hub, solo/singles) → deeper, back out via "Back" entries, or close and try the next item. Up to 12 steps; reports the path.
  - On a fake Hive-style server in the tests: "play Treasure Wars solo" went Game Selector → Treasure Wars → Solo; "accept EndlessSkys's party invite" went Party & Friends → Invites (1) → EndlessSkys's party; an impossible goal failed cleanly.
- **Invites:**
  - The clickable or named command when there is one (Java).
  - On Bedrock, or with `inviteVia: 'menu'`: queue `navigateMenus("accept <owner>'s <kind> invite")`.
  - On Java with no command in the text: the usual `/party accept`, falling back to menus if the server replies "unknown command".
- **Server notices** (game starting, team, queue, rewards...) go into `state.server.notices`.
- **`scripts/voice-server.py`:** faster-whisper + kokoro-onnx behind OpenAI-compatible endpoints (stdlib server; Kokoro files auto-downloaded). `npm run voice-server`.
- **Speech:** Voice speaks sentence by sentence through a TTS server; the page plays parts in order (a queue) and records 16 kHz mono WAV itself (ScriptProcessor + resampling), so any Whisper server works without ffmpeg.

**Measured:**
- Kokoro fp32 on the cloud box (4 vCPU): a 1.2 s line in 0.46 s; 5.5 s of speech in 1.56 s (about 0.3 of real time). The int8 model was slower than real time there.
- Through the bot and a Chromium page: the first audio was ready in 1.5 s and played.
- The page's push-to-talk upload was RIFF WAV at 16 kHz, transcribed by a stub, and reached the bot as heard speech.
- Whisper itself couldn't be timed (Hugging Face blocked here). The faster-whisper project benchmark: small int8 transcribes 13 min in 1 min 42 s on an i7-12700K with 8 threads (about 7.6× real time); base is faster.

**Not verified:** a real Whisper model; The Hive itself (the Bedrock route through ViaBedrock, whether its form menus arrive as windows); real Java network menus.

## 26. Simple Voice Chat; PvP with the owner; online research

**The user asked:**
- Servers they play use Simple Voice Chat; the bot should talk in it.
- It should play PvP with them on Java servers for fun, with other minigames a bonus. It would have to learn them, or research online how they work on that server.
- Internet access for researching good builds, redstone designs and strategies, only for extremely high-level bots.

**Done:**
- **`svc.js`:** the protocol from henkelmax/simple-voice-chat (branch 1.21.5 on raw.githubusercontent; `voicechat_compatibility_version=21`).
  - **Handshake over plugin channels:** request_secret(int version) → secret (16-byte key, connection UUID, port, player UUID, codec byte, MTU, distance, keep-alive, groups, host string, recording flag); client_state(muted, disabled).
  - **UDP:** every packet is `0xFF`, then the connection UUID (client→server only), then a varint-length payload encrypted with AES-128-GCM (12-byte IV first, 16-byte tag last) whose first byte is the packet id.
  - **Packet ids:** 1 Mic (opus byteArray, long seq, bool whisper), 2 PlayerSound (channel, sender, data, seq, float distance, flags), 3 Group, 4 Location (plus 3 doubles), 5 Authenticate, 6 AuthAck(16-byte nonce), 7 Ping, 8 KeepAlive, 9 ConnectionCheck(nonce), 10 CheckAck.
  - **Codec:** Opus via `opusscript` (an optional dependency; WebAssembly, so no build tools on Windows).
  - **Routing:** `Voice.route` sends speech to voice chat when a player spoke to it there (30 s) or its owner is within voice distance (`svc.preferForOwner`); otherwise the voice page, otherwise typed chat. `ChatManager.deliver` and `explainAndShow` use it.
  - **Hearing:** utterances go to Whisper, then to `responder.onMessage` only when named or mid-conversation. Common Whisper noise on silence is dropped.
- **PvP:**
  - Its owner's spar requests are accepted 95% of the time.
  - `attackTarget` takes `game` and `until`. Outside arenas, sparring stops at `pvp.sparStopHealth` (`combat.fight` checks its own health and the target's metadata health: index 9 on 1.17+, 8 before), with outcomes `spar_won`/`spar_lost` and a "gg".
  - `Network.pvpGame()`: PvP game words in the sidebar, boss bars or title; survival mode; not lobby or countdown. `Network.teammate()`: same team object/name or name colour.
  - `Brain.gameStep` (right after reflexes) attacks the nearest visible non-teammate. `assertMayFightPlayer(…, game)` and `etiquette.check` allow it inside a game.
- **`research.js`:** described in the file table.

**Verified:**
- Unit tests:
  - svc: byte formats and crypto. Against a fake UDP voice server written from the mod's source: the handshake with the nonce, keep-alive echo, 1.00 s of a player's speech assembled as 16 kHz WAV, 0.5 s of speech sent as 25 Opus frames in about 600 ms with sequence numbers and the end packet.
  - pvp: game vs lobby vs countdown vs plain server; teammates.
  - research: a stub search page (ads, redirects), wiki, page text, the notes coming back in a Bed Wars context, no repeat lookups, the level gate.

**Not verified:** a real Simple Voice Chat server; real minigames; real web search (DuckDuckGo may rate-limit; use SearXNG if so).

## 27. The bot couldn't join after the voice chat update; a README that says what it is

**Asked:** "the bot didn't want to join the server this time, it couldn't connect to the local port 25565", and whether the notes on GitHub explain what the bot does, how to configure it and how to use it.

**What happened:**
- The log showed `Connecting to localhost:25565 as Wanderer` and then `Disconnected: socketClosed` again and again, with no kick message.
- The server (26.1, offline mode) was up.

**Cause:**
- The Simple Voice Chat client (§26) called `client.registerChannel('voicechat:secret', ..., true)` as soon as the bot was created.
- With `true`, minecraft-protocol writes a `minecraft:register` packet at once, so it went out before the handshake.
- A capture of the first bytes showed a stray `01 00` packet ahead of the handshake. A real server reads that as a broken handshake and closes the socket.
- flying-squid ignores it, which is why every live test still passed.

**Fix:**
- The channel is registered quietly, and announced with `writeChannel('minecraft:register', ...)` on `login`, in the play state.
- `test/svc.test.js` now fails if anything is written before login.
- Verified with the byte capture: the handshake is the first packet again.

**Docs:**
- The README opening was stale: it said Qwen 2.5 and told people to edit `config.json`. It also didn't mention the viewer, voice, voice chat, networks, manners, redstone or research.
- It now starts with "What it does" (grouped), "Using it" (setup, doctor, start commands, talking to it, `!` commands, updating), "Configuring it" (`config.local.json`, `!set`, CONFIGURING.md, profiles, environment variables) and a table of the other documents.
- Troubleshooting entries for `socketClosed` were added to the README and START-HERE.

## 28. Underground: what it can see and reach, sizing up mobs, owner directions, speed

**Asked (with a log from a real session underground on the local server):**
- It placed a crafting table on the other side of tree leaves, and interacts with things it can't see.
- It should recognise things that are in sight range, not only straight ahead.
- It should judge the danger and the reasons to fight for the creatures around it.
- It takes a long time to think.
- The log: obtainItem cobbled_deepslate repeated with "planning every step myself" and nothing happening; "mine down please", "look for iron", "staircase instead…" ignored; trust 79 → 76 "was rude to you"; mineBlock without a pickaxe failing after two minutes; a fourth crafting table "to make tools".

**Found:**
- **Block sight was broken:** the sight ray went to a block's centre and hit the block's own face, so beyond 3 blocks only leaves and glass ever counted as seen. Distant logs, ores, tables and signs were unknown unless it had been close.
- Placing, opening and using had no line-of-sight check at all.
- `obtainStep` refused to run while any task was active or while any hostile mob within 6 blocks existed, including ones behind walls. Underground that is nearly always, so the plan never ran and the model ordered it again.
- The chat analysis read the owner's directions as rude, so no task and no reply. Nothing caught that.
- The flying-squid test server crashes on the bot's tab-complete and then stops sending it chat, which hid chat problems in tests.

**Built:**
- **Sight:** `canSeeBlock` uses points on the faces turned towards it. `visibleShare` samples five points on a creature's body; partly visible counts. With realistic sight, mineBlock skips blocks sealed in rock.
- **`reach.js` (clicking like a crosshair):**
  - placing picks a support face it can see, else walks to one (GoalPlaceBlock with LOS), else NOT_IN_VIEW; `placeNearby` tries visible spots first;
  - opening, using and crafting tables go through `goNextTo` (GoalLookAtBlock) and click the visible face;
  - crafting puts down its own table when the nearest one can't be reached;
  - mining digs the visible face and punches through leaves or grass in the way.
- **`threat.js`:** danger (expected share of health lost, from mob stats against weapon, armour, shield, skill, totem and knockback) and worth (drops wanted, food, it'll chase anyway, protecting friends, revenge; minus provoking neutral mobs, unneeded animals, babies, protected mobs).
  - Verdicts per creature and for the group go into `status.threats`.
  - The reflexes use them: flee, deal early with one worth fighting, avoid. So does `dangerInfo`.
  - Only perceived mobs count.
- **Owner directions:**
  - `instructionFromText` turns mining directions into a task with a code plan (pickaxe for that ore first via acquire, then stripMine). Follow-ups refine the running task.
  - Directions without insults never cost trust or liking from owners and admins, and at most -1 trust from others.
  - The obtain guard no longer stalls on tasks, and its danger check is the real threat.
  - mineBlock fails at once without a harvesting tool and names the obtainItem to use. The crafting-table guard and hints name the next pickaxe to make.
- **Speed:**
  - Each decision logs `Thought for X s (read N new tokens, wrote M at T/s)`.
  - One-time warnings: chat replies wiping the cache (suggests fastModel or OLLAMA_NUM_PARALLEL), model reloads, a model on the CPU.
  - The state sent to the model drops empty fields, and the thought is under 12 words.
- `network.discoverCommands` (default on; test configs off).

**Tested:**
- Unit tests: `sight.test.js`, `threat.test.js`, `instructions.test.js`.
- Live on flying-squid 1.21.4:
  - the owner's three directions with the mock misreading them as rude gave a task "look for iron" with stripMine after a stone pickaxe, a reply, and unchanged trust;
  - a table asked for behind a leaf wall was placed after walking to a spot with a clear view.

**Then (screenshot from the viewer):**
- The 2x2 crafting grid held 4 + 4 birch planks and 3 birch logs, with nothing made: the bot "placed the logs in the crafting slot but didn't craft".
- Cause: Mineflayer's `bot.craft` never waits for the server. It writes the result into the output slot itself, takes it, and considers the grid empty. The server made nothing and kept the ingredients.
- Fix: `craftVerified` checks the real inventory afterwards, puts grid leftovers back, and crafts by hand when nothing came out (lay out the recipe, wait for the result the server shows, take it).
  - Grid items don't count as carried, so the grid is emptied 3 s after spawning, which clears what's stuck now.
  - Also fixed: the reachable-table fallback had landed in experimentCrafting, where it would crash; it's now in craftItem.
- Tested with `test/craft.test.js` (a fake inventory that behaves like a vanilla server). flying-squid can't do inventory clicks at all.

**Not verified:** real decision timings on the user's PC (the new log line will show them); stripMine and fights against real mobs on Paper; crafting on Paper 26.1 with the new check.

## 29. Faster, smarter, more like a player; which model; fine-tuning

**Asked:**
- "It still takes a really long time to think: how could we make it faster, smarter, and more accurate to a player?"
- "Can it still think while moving? What model would work best, and could we fine-tune it to be really good at Minecraft?"

**Found:** the model was asked after almost every action, because code only drove obtainItem, tasks and the autopilot. Each call costs a few seconds on the 1660 Super: reading the new state, writing about 90 tokens, plus the cache refill after chat replies. The user part of the prompt began with the bot's position and the time of day, which change every decision, so Ollama re-read nearly all of it (8% reusable).

**Built:**
- `routines.js` + `Brain.commit` / `seekStep`:
  - a mining or crafting decision toward a step's amount becomes one obtainItem routine for the whole amount;
  - exploring to find something keeps going until it's in sight;
  - strip mining keeps going until ore turns up.
  - The model is asked again only when the routine is done, stuck or interrupted.
  - Test: a 45 s search made 2 model calls instead of 13.
- `stableFirst`: people, lessons and know-how first, then the state ordered slow → fast-changing, with the time rounded to the hour and feelings last. Reusable share of the state: 8% → ~48%.
- `npm run training-set` (`scripts/training-set.js`): recorded decisions → `train.jsonl` for Unsloth (only decisions that worked; no repeats, waits or emojis).

**Answered:**
- Yes, it thinks while moving (prethink, busy work).
- `qwen3:4b-instruct` stays the best fit for 6 GB, with `qwen3:1.7b` as the fast chat model. Larger models spill onto the CPU; a hosted API through `llm.provider: "openai"` is the only way to get much faster.
- Fine-tuning: collect, then `npm run training-set`, then LoRA on a free Colab GPU (the 1660 is too small for 4B training with these prompt lengths), then GGUF, then Ollama. Optionally first distil from a big hosted model.

## 30. "It didn't get added": settings in config.local.json

**Asked:** "are you sure it should be in config.local.json? It didn't get added."

**Found:**
- The loading is right: `config.local.json` is merged over the defaults, `--viewer` included.
- But nothing caught the usual reasons a hand-made setting does nothing:
  - put on the wrong level (`fastModel` at the top instead of inside `llm`);
  - a misspelling;
  - Notepad's byte-order mark, which made the whole file unreadable;
  - the chat model never downloaded (setup asked for it but didn't pull it).
- The README's speed example still named plain `qwen3:4b` (the thinking-only version).

**Built:**
- `npm run set -- llm.fastModel qwen3:1.7b` (`scripts/set.js`): writes the setting into the right section, checks the name, shows or removes a value.
- At start, `Config: "fastModel" isn't a setting; did you mean llm.fastModel?` for any unknown key.
- `readJson` accepts the BOM and reports a broken file by line and column.
- Setup offers to download the chat model.
- Docs fixed (README, START-HERE troubleshooting).

## 31. A smooth viewport that looks like the game

**Asked:** "the viewport jitters around and isn't smooth. Get as many Minecraft assets in there to feel natural."

**Found:**
- prismarine-viewer starts a new 50 ms tween to the bot's position on every update (up to 20 a second, unevenly). The tweens overlap and fight, so the camera moved in stop-go steps.
- The turning was already smoothed, the position wasn't.
- The scene was a flat light-blue background with no fog, sun, weather, hand or day and night.

**Built (`web/view-addon.js`, fed by a new `/view/env` stream from `viewer.js`):**
- **Smooth camera:** the viewer's tweens only set a target; the drawn camera eases toward it at render time (`updateMatrixWorld` override).
  - Measured over 180 frames while walking: frames with no movement 10 → 0, step variation 105% → 41%.
  - Plus the game's view bobbing, lower eyes when sneaking, the hurt tilt and the death fall.
- **The world, from the textures prismarine-viewer ships:**
  - sky dome coloured by time of day, sunrise and sunset glow on the horizon;
  - sun and moon (correct phase, east to west), stars, a cloud layer at y 192 that drifts and fades out;
  - fog at the view's edge (blue under water, orange in lava, red in the Nether, purple in the End);
  - rain or snow when outside, light scaled by the sky and block light at the eyes, with a floor so nights stay readable.
- **First person:** Steve's arm (skin UVs), or the held item or block, with the swing (constant while digging) and the equip dip. Cracks (destroy stages) on the block being dug. Vignette, underwater tint, pumpkin blur, "You died!".
- **Panel:** **Sky & hand** and **Bobbing** buttons, remembered per browser.

**Tested:** live on flying-squid with headless Chromium, with screenshots at dusk, noon, night, empty hand, a held log, a pickaxe and a sword. The panel still fits 1366×768 and a phone with no scrolling.

**Not verified:** rain and snow and the under-water look (flying-squid has no weather or water here), cracks mid-dig on screen, and how it runs on the user's GPU.

## 32. Get going at once; why thinking was slow; the viewer behind a key; a model trained for this

**Asked:**
- After joining, it shouldn't wait minutes for a task or goal; it should start doing what it needs to.
- From a session: "standing still and thinking took a long time", with a 35.8 s decision in the log.
- The viewport lags when jumping, gets very dark underground, sometimes lags back and gets stuck, moves when the bot doesn't, and turns late.
- (Shared a public TCP-forward address of the viewer.)
- Should we train a model to decide extremely fast and understand Minecraft by level, moving, analysing, acting and building like a player?

**Found:**
- The 35.8 s decision read 3,852 tokens at ~125/s after an 8.7 s model reload. The chat model and the main model didn't both fit in 6 GB and kept pushing each other out; the reading speed means part of it ran on the CPU.
- At join, the early-game routine was off whenever someone had just spoken, or a mob was anywhere near; then everything waited on the model.
- Viewer:
  - a whole-scene light floor of 0.2 underground (the viewer has no per-block light);
  - bobbing from tiny position wobbles;
  - turn easing on top of the bot's own human head movement;
  - server corrections arriving as `forcedMove`, which the view didn't listen to.
- The viewer had no key unless a password was set, and a tunnel arrives from localhost, so anyone with the link had owner control.

**Built:**
- **Joining:**
  - for 3 minutes after joining, the routine runs regardless of chat and of mild danger;
  - a starting goal from the inventory;
  - idle waits replaced with something useful;
  - decisions preempt background planning;
  - models warmed up while connecting;
  - a smaller context for the chat model.
- **Speed:**
  - after 2 reloads the main model takes over chat (one warning);
  - a warning when prompts are read slowly, naming the cause;
  - `llm.numCtx` 6144, and a warning when a prompt nears it.
- **Viewer:**
  - position easing 45 ms, turning twice as fast;
  - bobbing from the bot's real velocity;
  - a cave light floor of 0.6;
  - `forcedMove`/`respawn` listened to, and a 0.5 s resend when stale;
  - always a key (`data/viewer-key.txt`, the link printed with it), with `/voice-client.js` left open so the panel still loads.
- **Trained-model path:**
  - `llm.trained` uses a ~480-token system prompt instead of ~2,600;
  - every recorded decision also stores that short prompt;
  - `npm run training-set -- --short` builds a fine-tuning file with it;
  - TRAINING.md explains the honest split: code for the hands, a trained small model for the head.

**Tested:**
- Unit tests.
- With the key: the panel works with it and answers 401 without it.
- The trained prompt measured at ~480 tokens with the mock.

**Not verified:** the user's PC (whether the fallback kicks in, and real timings) and the viewport fixes in their browser.

## 33. Mouse movement by level; a full guide to fine-tuning qwen3:1.7b

**Asked:**
- "Can it have good mouse movement like a keyboard player (on different levels)? Research that and implement it."
- "Guide me on how we could fine-tune a small qwen3:1.7b on a free Colab GPU and get it to be actually good (at different levels) almost identical to a player."

**Research used:**
- Meyer's stochastic optimised-submovement model:
  - primary endpoints scatter around the target with noise that grows with speed and distance;
  - corrections can go either way;
  - undershoot is more common downward and on small targets.
- An FPS eye-tracking study (experienced vs non-FPS players): experts usually reach a target in one movement, others need extra corrections.
- Catch-up saccades when pursuit falls behind.
- Sensitivity surveys: pros mostly ~35–60 cm/360, arm aiming, a 180 needing a lift.
- On 1.9+ combat, cooldown timing matters more than click speed (combat.js already times it by skill).

**Built:**
- `planFlick` rewritten as submovements:
  - a reaction hold before turns over 40°;
  - swipes with a lift;
  - a noisy primary movement;
  - 1–3 corrections by skill;
  - an exact settle.
- Tracking with a lag, catch-ups and wander; idle glances at players or mobs nearby.
- `test/look.test.js` (measured: corrections 2.1 beginner vs 1.3 master; tracking error at 90°/s 22° vs 6°).
- **Fine-tuning pipeline:**
  - the code's own decisions recorded as examples with the prompt the model would have seen (`decisionMessages` split out of `decide`);
  - levels recorded per example;
  - `training-set`: levels report, `--max-code` (default half), `--level`, shuffle, 5% test file;
  - `training/finetune_qwen3_colab.ipynb`;
  - `npm run eval-model` (valid / same action / same target / seconds per decision);
  - TRAINING.md has the step-by-step guide, with recording per level and distillation from a big model.

**Not verified:** the notebook on Colab (written from Unsloth's current API; cells compile), real fine-tune quality, and the new aim on a real server.

## 34. As smart as possible on a small model

**Asked:** "Currently the existing bot and model aren't too smart, make it as smart as physically possible."

**Reasoning:** on a 6 GB card the model can't get bigger, so the gain has to come from what it's asked. A small model chooses well among a few sensible options and plans badly from a long rulebook. Past stone tools and a sword, the code had no idea what a player does next, so the model was on its own.

**Found while building it** (acquire.js, the item-getter behind obtainItem and tasks):
- **Bed:** it went looking for skeletons. Re-dyeing a bed it doesn't have (bone meal plus a bed) counted as fewer missing items than wool plus planks.
- **Torch:** it planned to mine a `wall_torch`, someone's placed torch. With that fixed, charcoal came from breaking a campfire.
- **Wool:** it came from crafting string mined from cobwebs, with a sheep in sight.
- **Sticks:** it mined dead bushes for them while carrying wood.

**Built:**
- **`strategy.js`:** each decision gets a menu of up to 5 ready actions.
  - Urgent first: flee or fight by threat verdict, eat, cook, food, a bed or shelter at dusk and night, a torch in a dark cave, store or drop when full.
  - Then the next two progression milestones the bot knows about (by knowledge tier), from the first pickaxe to a diamond pickaxe and a base.
  - Then its current step's item.
  - The model answers `choose: n`, or 0 and its own action. Invalid actions and idle waits fall back to the best option.
- **acquire.js:**
  - placed forms and crafted blocks are never sources when there's another way;
  - an animal in sight comes first for its drops; with none in sight, it goes looking for one;
  - it crafts first when everything needed is carried;
  - recipes are weighed by how hard their missing items are.

**Tested:**
- `test/strategy.test.js`: the menus at each stage and the urgent cases, plus the item-planning fixes.
- Live with the mock: the prompt lists the options, and "choose 1" ran obtainItem wooden_pickaxe as a routine.

**Not verified:** how often the real qwen3 uses `choose`, and whether the menu makes its play visibly better in a real session.

## 35. A good model without good data; thinking time by situation; recording the user's play

**Asked:** the user can't train a model on data that isn't good, and the current model is slow and not smart. How to get a model that (A) makes realistic player decisions, (B) plays, moves and acts like a player, and (C) decides fast and changes how long it thinks, acting in under 300 ms for fights and live events.

**Answer given:** one model can't do all three on a 6 GB card. Split it like a player: hands are code at 20 Hz (reflexes, combat, look.js), quick picks are a tiny prompt to the small model, slow thinking is the full decision. Good data comes from the user's own play first, then a big teacher model, then the code's own decisions, all filtered by outcome.

**Built:**
- **Thinking time by situation** (`Brain.thinkingBudget`, `loop.thinking`):
  - **instant:** high danger with an urgent option, or only one sensible option: the best option, no model;
  - **quick:** an urgent option with a real choice: `Brain.quickChoice` sends a tiny prompt (~1 KB) to the fast lane (`llm.chat({ fast: true, maxTokens: 12, signal })`) for `{"choose": n}`, giving up after `quickMs` (1.5 s) and taking options[0];
  - **full:** calm: the normal decision; past `fullMs` (12 s) the best option runs and the late answer becomes `this.prethought`, used right after if nothing changed;
  - while thinking, `dangerLevel() === 'high'` is checked every 200 ms and a reflex interrupts.
  - `OllamaClient.chat` takes `fast`, `maxTokens` and `signal`; a given-up request leaves the queue, or is aborted without retrying.
- **`observe.js`:** one compact description of the moment (~250–500 tokens): health, food, place, time, layout, held and worn items, inventory, notable blocks in sight, creatures with ids, threats, goal and step, task, chat, recent events and actions, options.
  - Used as the user message in `llm.trained` mode.
  - Stored as `compact` with every recorded example.
  - `training-set --short` builds user messages from it.
  - `trainedPrompt()` is the shared short system prompt.
- **`npm run record` (scripts/record.js):** a TCP pass-through on port 25566 to the user's offline-mode server.
  - Bytes are forwarded untouched. Server→client bytes feed a silent minecraft-protocol client plus a mineflayer bot (physics off, writes dropped) for the world, inventory and health. Client→server packets are parsed with its own state machine (login → configuration → play).
  - Acts become the bot's actions: mineBlock (counted), placeBlock (rows of the same block count as one decision), craftItem (result-slot clicks plus the inventory gain), smeltItem, eatFood (use_item, then food going up), attackTarget, storeItems/takeItems (inventory diff when a chest closes), equipItem, useItem, fish, activateBlock (doors, levers), sleepInBed, dropItems, chatMessage, and explore (a long walk with nothing else).
  - Each decision is dated back to when the previous one ended, and the snapshot nearest that moment is used (one a second).
  - `goal: ...` in chat sets the goal annotation.
  - Decisions followed by dying within 15 s are marked bad.
  - Output: `data/training/demos/*.jsonl` and `data/training/motion/*.jsonl` (look/move at packet rate, keys from `player_input`, swings, hits with target positions, nearby players and hostiles every second).
- **`npm run analyze-motion`:** finds flicks (bursts of turning between stills), splits submovements at speed dips, fits Fitts' law on the primary movement, and turns the 60° turn time into an aim skill.
  - The skill comes from a calibration curve made by running the same analysis on look.js's own flicks at skills 0…1. On unseen synthetic flicks it recovers 0.9 → 0.92 and 0.15 → 0.18.
  - It also measures CPS, strafing while hitting, sprinting and jumps.
  - `behavior.aimProfile` feeds `aimSkill` to look.js.

**Gotcha:** minecraft-protocol's `createClient({ stream })` with an offline account emits `connect` before `setProtocol` is attached, so the client stays in the handshaking state. Emit `connect` again after creating it.

**Tested:**
- `test/thinking.test.js`: budgets, the quick pick, its deadline and interruption, the calm deadline and prethought.
- `test/llm.test.js`: fast lane, `num_predict`, giving up while queued or running.
- `test/record.test.js`: frames and compression, the handshake, aim recovery, the compact state, demos in the training set.
- Live on flying-squid 1.21.4: a scripted player through the recorder gave 3 decisions (mine 3 grass, a dirt row, a chat line) with the goal from chat, through the configuration state.
- Live with a 14 s mock: after 12 s it started obtainItem wooden_pickaxe instead of standing still.

**Not verified:** the recorder against Paper 26.1 and a real vanilla client; crafting, furnace and chest detection (flying-squid can't do windows); the quick lane's real speed on the 1660 Super.

## 36. Andy 3.6 and other Mindcraft models: beat them or build on them?

**Asked:** the user hasn't trained a model yet. There's a model called Andy 3.6 (and others): could we beat it in performance and reasoning, or use it and make it better for this bot?

**Found** (model cards on Hugging Face and Ollama; Hugging Face itself is blocked from the cloud session, so this came through search results):
- Andy-3.6: ~7B, Qwen2 / DeepSeek-R1-Distill-Qwen-7B, reasons out loud, ~22k curated Mindcraft prompts, Apache-2.0, Mindcraft only.
- Andy-4: 8B Llama 3.1, 4.9 GB Q4_K_M, 6–8 GB VRAM; trained on the published Andy-4-base and Andy-4-ft datasets, on one RTX 3090 for about three weeks.
- Andy-4-micro: 1.5B Qwen2.5. Andy-4-tiny: 360M SmolLM2.
- No published benchmarks.

**Answer given:**
- Their weights speak Mindcraft's command language and prompt.
- The 7–8B ones don't fit the 1660 Super, and 3.6 thinks before every answer.
- So build on their data, not their weights: fine-tune Qwen3 on our recordings plus their converted examples (check the dataset licences), then measure.

**Built:**
- `mindcraft.js` plus hooks in `parseJsonLoose` and `finishDecision`: an Andy model can run as `llm.model`, and its commands become our actions.
- `npm run compare-models`: the same knowledge, judgment and decision questions for every model, with speed and format rate.
- **Bug found while doing this:** the recorder's layout text didn't match the bot's ("Outdoors." vs "outdoors; blocked to the north…"). `Perception.layout` moved to `observe.layout`, and both use it now.

**Tested:**
- `test/mindcraft.test.js`: command parsing and mapping, commands inside JSON fields of a decision, the questions are deterministic with 4 distinct choices, game-data answers, lenient answer parsing.
- compare-models ran against a fake Ollama: a JSON model and a Mindcraft-text model; the unreachable-Ollama message.

**Not verified:** any real Andy model's output or scores; whether the Andy datasets convert cleanly to this bot's actions (not downloadable from here).

## 37. Faster: think in full only when something is new

**Asked:** "Continue making the most intelligent and realistic and fastest Minecraft bot you can, we won't use that other AI."

**Measured first** (a live decision prompt): the system rules are ~3,300 tokens (compact) or ~6,000 (full), plus ~1,100 of state. The rules are re-read whenever a chat reply or another prompt pushes them out of Ollama's cache. A quick option pick reads about 300.

**Built:**
- `Brain.whyThinkFull`: when calm, a full decision only for something new:
  - chat from someone since the last one;
  - no goal, or a changed goal;
  - two failures in a row;
  - a new task;
  - the quick pick before failed;
  - every option on the menu failing;
  - `fullEverySeconds` (90 s) since the last full decision.
  
  Otherwise a calm quick pick: the compact state and the options, with an extra last option, "none of these: think it over", which returns null and goes to the full decision.
- `loop.thinking.calmQuick: 'auto'`: calm quick picks only when the measured average full decision (`fullMsAvg`, an EMA over real decisions) is slower than `fastEnoughMs` (3 s). A fast model always thinks in full.
- **Options that keep failing:** `Brain.noteOption` / `optionFailedRecently`. `Agent.strategyOptions` moves failed options down and drops them after 3 failures in 5 minutes. obtainItem's option is judged when the job ends (obtainStep's `stop`), not when it starts.
- Quick picks are recorded as training examples too (source `quick`).
- `npm run setup` offers `OLLAMA_NUM_PARALLEL=2` when there's one model, so chat replies and quick picks don't evict the decision prompt (Ollama serves each request from the slot with the longest matching prefix).

**Tested:**
- `test/thinking.test.js`: the reasons, fast vs slow model, failing options, the way out of a calm pick.
- Live with a 4 s mock on flying-squid: one full decision on joining, then quick picks; "the goal changed" brought a full one.

- **Where it saw things** (`places.seen`):
  - Every perception tick it notes the visible trees, ores, water, lava, sand, clay, animals and villages, merged within 24 blocks.
  - When an obtainItem job can't find its block, or a search goes on, it goes back to the nearest remembered place 40+ blocks away before exploring: walking within 120 blocks, heading that way beyond.
  - A place it reaches and finds empty is forgotten.
  - "You remember seeing: …" is in state.places and in the compact state.
  - **Why:** the earlier live log showed it exploring at random for wood again and again.
  - **Tested:** `test/sightings.test.js`.

**Not verified:** how well the real small model uses "think it over"; the real speed on the user's PC; going back to a remembered forest on a real world (flying-squid's flat world has nothing to remember).

## 38. Farming, and knowing what everything is

**Asked:** "go ahead and add farming next. Also are you sure it's able to recognize every object in the version it is playing on and know what they do/can be used for?"

**Honest answer:**
- It recognised every block, item and creature by name (minecraft-data, up to 26.1), with recipes, drops, food values, stack sizes and tools.
- It didn't know what most things are *for*: only ~35 written uses, a partial smelting list, no workstation or redstone roles, nothing on 1.21+ content.
- **Found:** minecraft-data's loot tables use the old `grass` name, so seeds could never be found; on 26.1 also `chain`.

**Built:**
- **`farming.js`:**
  - `plantCrops`: seeds from grass, a field by water near where it started, bare farmland first, a water bucket into a hole when dry, till, plant, remember the field.
  - `harvestCrops`: its own fields only, ripe crops, replant, bone meal.
  - `breedAnimals`: food per animal, adults, not protected, a cooldown.
  - **Strategy:** `farm` comes after the iron pickaxe and torches when food < 12 (a hoe first); `harvest` when back near the field after 20 min; `breed`.
  - The field goes on the mental map (`places.farms`, shown in the prompt).
- **`itemsense.js`:**
  - a role for every block and item (patterns, workstations, game data: light, food, durability, shape), fuel values, reversed recipes;
  - notes on newer content tied to item and creature names: trial keys, vaults, ominous bottles, breeze, mace, wind charges, crafter, copper bulb, armadillo, brush, sniffer, bundle, recovery compass, creaking, resin, happy ghast and harness, copper golem and chests, copper tools, egg variants, spears;
  - every note is used only when the version has the thing and the knowledge tier allows.
  - Decisions get lines about the unusual things carried or seen. `knowledge` / `describeItem` include it.
- Loot renames are mapped, and acquire.js reads loot sources (never growing crops).

**Tested:**
- `test/farming.test.js`: a fake world with real game data. Seeds from grass, a hydrated field, harvest and replant, bone meal, someone else's field left alone, breeding.
- `test/itemsense.test.js`: nothing left unsaid for any item in 1.16.5, 1.20.4, 1.21.4 or 26.1; version and tier gating; fuel; reverse recipes; seeds from short grass.
- `test/strategy.test.js`: the farming options.
- Live on flying-squid 1.21.4: it left a field that wasn't its own, then harvested its own 4 ripe wheat. flying-squid can't till or plant, so planting is unit-tested only.
- **Bug caught live:** optional arguments must use `{ def }`.

**Not verified:** tilling and planting on Paper; breeding on a real server (flying-squid has no breeding); the 26.x notes against the real game.

## 39. Getting ready before trips, and coming home

**Asked:** "continue making it smarter and more realistic".

**Built** (what a player does between trips that the bot didn't):
- **`prep.js` + `Brain.prepareFirst`:** before a mining run or a long walk, the first missing piece of kit is fetched as an obtain job, and the trip waits (`obtain.after` → `resume`).
  - The kit depends on knowledge tier: nothing for beginners; food from tier 1, torches underground; a fresh pickaxe when the only one is nearly broken (tier 2); blocks to pillar or bridge with (tier 3).
  - Getting ingots from raw ore it carries isn't a trip; neither is walking home.
- **Strategy:**
  - `home`: pockets nearly full far from home; at dusk when the bed is more than 32 blocks away, instead of `sleep`, because `sleepInBed` only finds a bed nearby.
  - `stash`: at home, its clutter goes into its own chest; tools, armor, food, torches and stations are kept.
  - `smelt_<metal>`: 3+ raw ore → obtainItem ingots.
- **`storeItems`:**
  - **Bug found:** it filled the nearest chest within 32 blocks, which could be anyone's.
  - Now `ContainerIntel.storeScore` decides: its own, then shared ones, an unknown one only at its home, never private or out in the world. If none qualifies, it puts down a chest it carries.

**Tested:**
- `test/prep.test.js`: trips, kit by tier, home/stash/smelt/dusk options, chest scores, the prep wiring (a trip waits, no double prep, not in danger).
- Live on flying-squid 1.21.4: with a world chest 4 blocks away it placed its own chest instead. Opening it timed out: flying-squid can't open container windows.

**Not verified:** a whole prepared trip and stash on Paper.

## 40. MOSS-ZETA: would it play Minecraft better in real time?

**Asked:** "there is a new ai called MOSS zeta, would this be able to play minecraft better real time?"

**Found** (github.com/OpenMOSS/MOSS-ZETA and its deployment docs):
- A GTA V agent with two parts: a visual "Policy" initialised from Qwen3.5-9B that turns screenshots into gamepad actions, and an external "Brain" for task state (stage instruction, task memory, local reasoning).
- **Rate:** 200 ms control windows, about 5 actions a second.
- **Hardware:** the default deployment is one 8×H200 node.
- **Training:** about 4,000 hours of human GTA V play.
- **Availability:** the weights and compiled GPU extensions are separate assets, not in the repo. There's no Minecraft support.

**Answer given:** no, not for this bot or this PC.
- It can't run on a 6 GB card.
- It only knows GTA V.
- It sees pixels, where Mineflayer already gives the exact world state.
- This bot's reflexes already act 20 times a second in code.

Its split (a fast hands layer plus a slow brain with task memory) is the same design the bot already has (reflexes / quick picks / full decisions). Nothing adopted.

## 41. Understanding, learning, and doing almost anything that's asked

**Asked:** "continue making it smarter and more realistic. I want the bot to be able to do almost anything, and act accordingly and respond well WITH CONTEXT to most things, and not just stupid answers". Then: "it should respond well to new situations, actually learn, and be able to understand actions and context".

**Found:**
- Chat replies saw only a one-line status (8 inventory items), so questions like "where's your base", "got iron?" or "how do you make X?" got made-up answers.
- Only gather, craft, give, come, follow, attack and protect requests had code; "build me a house", "make a farm", "go to x y z" and the like became plan-less tasks left to the small model.
- Learning was limited to LLM lessons and the combat bandit.

**Built:**
- **`chatcontext.js`:** a facts sheet in every reply (where, time, places, the speaker's position, held item and activity, others' activities, the full inventory, what it's doing and planning, abilities), plus game-data knowledge for every item, block or creature the message names. The rules say to answer from facts and admit not knowing.
- **`activity.js`:** reads what players are doing from block changes, swings, held items, movement and hits. It shows up in perception (`doing`) and in replies; "help me" becomes helping with that activity.
- **`requests.js`:** rules turn ~25 kinds of requests into actions; the model picks for anything else. Plans can have a `first` step and run several times.
- **`experience.js`:**
  - outcome learning by situation, with advice in decisions;
  - learned request→action mappings (kept when they work, dropped when they fail);
  - first sightings noticed as new situations, which brings on a full decision.
- **Bug:** tasks.js rebuilt plans and dropped `runs`/`first`. Fixed.

**Tested:**
- `test/understanding.test.js`: request rules and picks, activity readings and help plans, outcome advice, learned requests, first sightings, mentions and facts.
- Live on flying-squid 1.16.5 (1.21.4 shows no other players):
  - a digging Tester read as "mining grass block (2 blocks)", both in perception and in the reply facts;
  - "help me with this" → mineBlock grass_block;
  - "build me a small house" → planBuilding then build;
  - "make a wheat farm by the water" → plantCrops.

**Not verified:** real Qwen replies with the facts sheet; the model's action pick and request learning against a real model; activity reading of building and farming on Paper.

## 42. Truthful replies, clarifying questions, trading and enchanting

**Asked:** "find more ways to continue making it smarter and more realistic".

**Found by looking for what a player does that it couldn't, and what still let a small model answer badly:**
- Even with the facts sheet, nothing stopped a reply from claiming things that aren't true.
- A vague request ("get me some stuff") became a task for a made-up item.
- "Why did you do that?" had nothing to answer from.
- There were no actions for villager trading or enchanting.
- The menu of options ended at the diamond pickaxe.

**Built:**
- **Truth check** (`chatcontext.groundingIssues`, `ChatResponder.grounded`): possession claims are checked against the inventory, with loose words like "iron", "wood" and "food" understood and counts compared; coordinates when it can't know them; flying and teleporting. One rewrite with the corrections, then `withoutClaims` cuts the sentence.
- **Clarifying questions** (`requests.missing`, `fillIn`, `ChatResponder.clarify`): item / target / what; the answer is merged and the request carries on with `clarified: true` so it never asks twice; "nvm" cancels; 90 s.
- **Recent actions with reasons** in the reply facts (`chatView().recent`).
- **`trading.js`:** `tradeWithVillager` and `enchantItem`. Strategy gets `enchant`, the diamond kit, `more_diamonds` and `enchanting_table`. requests.js has rules for buy / sell / list / enchant.

**Tested:**
- `test/trading.test.js`:
  - offers, trade choice and enchant choice;
  - both actions against a fake villager and table (buying, can't afford, sold out, nobody sells it, no table, no lapis, no levels, partial item names);
  - the truth check (4 untrue claims caught, 11 honest phrases left alone);
  - missing details and answers;
  - the chat wiring (a question is asked, the answer completes the request, an untrue reply is rewritten, a still-untrue rewrite is cut);
  - the new strategy options.
- A live run on flying-squid: boots and plays as before; experience is saved.

**Not verified:** trading and enchanting on a real server (flying-squid has no villagers or windows); the truth check and questions with real Qwen replies.

**Ideas not built yet, in rough order of value:**
- The Nether: building a portal, going through, what to do there (blaze rods, fortress); then the End.
- Brewing and the anvil (repairing, combining, naming).
- Riding and taming (horses, boats for travel, wolves and cats).
- Watching a player do something new and learning it (a recipe it saw crafted, a route it saw walked).
- Longer conversations: topics that carry over ("as I said earlier"), and asking its own questions out of curiosity.
- Maps and directions for other players ("the village is 300 blocks north-east of spawn").

## 43. The six ideas from §42, built

**Asked:** "yes build those".

**Built:**
- **The Nether** (`nether.js`): `buildNetherPortal` and `enterPortal`, with the strategy road there and back. The End is knowledge only.
- **Brewing and the anvil** (`stations.js`).
- **Taming and mounting** (`animals.js`). It can't steer vehicles: Mineflayer doesn't simulate them.
- **Learning by watching** (`Agent.learnFromWatching`): skill practice, facts, and where others mined; "watch me" makes it study.
- **Conversations:** `ChatResponder.noteConversation` / `summarize` keeps a line and an open thread in `social.profile().lastTalk` and long memory; `SmallTalk.curiousAbout` asks real questions.
- **Directions:** `places.resolve` / `directions`, `chatcontext.whereLines`, and the `guidePlayer` action.
- Request rules for all of it.

**Tested:** `test/world.test.js` with fakes: the frame order is always placeable, a site is found beside it, the portal is built, lit and gone through; brew plans and anvil pairs; taming a wolf, a pet that's someone's, mounting; place names, directions from two points, a guided walk and a player who stops following; the Nether options.

**Not verified:** any of it on a real server.

## 44. Act like a player: bluffing, judging a fight, and what veterans know

**Asked** (mid-work): there are times to tell the truth (usually) and times to bluff, as in a battle; sometimes you push even when you're low because you can still win or outlast them; it has to decide intelligently when to fight, when to retreat tactically, and what to do in a fight. This is 26.1 vanilla with a lot of fighting expertise to execute by skill level. It should also know the game's bugs by skill level: research them and put them in its knowledge.

**Built:**
- **`fightjudge.js`**, replacing the fixed "run at retreatHealth" in combat.js: push / reset / flee from observed damage rates, reserves, escape options, nerve (`mind.riskTolerance`) and skill (noise; beginners keep the panic rule). The reset is a real maneuver (run, eat, return), with a feint turn for good players. The read goes to the mid-fight check-in and the result text.
- **Bluffing:** `ChatResponder.isEnemy` (hostile, being fought, or hit it within a minute; not a spar). Enemies get the "you don't owe them the truth" rules in the reply and fight check-in prompts, and the truth check from §42 is skipped for them.
- **Knowledge:** 42 notes added (111 total), tiered.
  - 22 on fighting, including the count-hits-before-running rule, feints, stun slams, attribute swapping and spears.
  - 20 on bugs and quirks, including quasi-connectivity, dupers, chunk loaders and bedrock breaking.

**Research:** minecraft.wiki couldn't be opened from the cloud session, so facts were checked through web searches.
- **Confirmed:** axes disable shields for 5 s (100 ticks); attribute swapping works through 1.21.11 and was changed in 26.2; spears have a jab and a speed-based charge, Lunge costs hunger, and 26.1 made the dismount speed stricter; pearls load chunks since 1.21.2 while the thrower is online; portals load 3x3 chunks for 15 s; TNT duping is allowed in vanilla; carpet/rail duping is patched on Paper.
- **Unclear:** whether a sand duper works on 26.1 (a mod "restores" it, videos claim new designs). The note says to test first.
- **From general knowledge, not re-verified:** the mace fall numbers, crit rules, anvil costs, spawning rules.

**Tested:** `test/fightjudge.test.js`: 14 fight situations, armor, who is an enemy, and knowledge by level.

**Not verified:** a real fight with the judgment in the loop (flying-squid has no PvP damage); how well the real model bluffs.

## 45. Boats and horses, the End, spears, the Nether in full, and never standing still to think

**Asked,** in three messages:
1. "do the things you didn't build yet. Also its vanilla, not paper." The three things listed as not built after §43-44: steering boats and horses, the End, spears in the fight loop.
2. "does it know about being able to climb doors, or the many ways of how to survive underwater without a potion of water breathing?"
3. "it should know all structures in the nether, what exists there, how to find/mine each the best, and what to be aware of or know. It should know all niche mechanics. Make sure none of its thinking slows down its movement or actions, it can take small think breaks, but it should do something in that time and not nothing."

**The correction:** the user's test server is Mojang's vanilla 26.1 server, not Paper. START-HERE step 4 now uses the official `server.jar` (Paper as an alternative), CLAUDE.md says vanilla wherever it describes that server, and nothing may assume plugins there.

**Built:**
- **`riding.js` (steering):** the game moves a vehicle on the rider's side, and Mineflayer only sits. This simulates the boat (friction 0.9, +0.04 a tick, 8 blocks/s) and the horse (its speed attribute, 1.4 wide, steps up a block) tick by tick, plans a route over water or land, and sends what a client sends. `rideTo` takes a boat it's in, one beside it, or one it carries (placed, then picked up); or its own saddled horse, donkey, mule or camel. Walking far while mounted rides; anything close gets off first. It notices a passenger seat or a missing saddle by the server's corrections. Also a `dismount` that works: Mineflayer's sends the jump key on 1.21.3+.
- **`ender.js` (the End):** `findStronghold` (throw an eye, read its flight, walk, throw again; two throws cross at the stronghold; dig down where the eye dives), `activateEndPortal`, `enterEndPortal`, `fightDragon` (crystals, the caged ones, arrows, the perch), home through the fountain, and an answer to the credits (Mineflayer's is wrong on 26.1). Strategy rows for the road at knowledge tier 5: pearls, eyes, stronghold, portal, kit, the End.
- **`spear.js`:** jab from 2 to 4.5 blocks, charge with a run-up or from a fall, Lunge; with a sword too, the spear covers only the distance the sword can't. By level through `intelligence.js` unlocks.
- **The Nether:** one gold piece worn there (`habits.armorStep`), golden boots before the first trip, `stripMine` for ancient debris at y 15 (and quartz, Nether gold), a refusal for ores of the other dimension, more things remembered on the map, and Overworld gear rows left out while it's away.
- **Drowning:** besides swimming up and the potion: a bubble column nearby, a door placed for air (now from the middle levels), an empty bucket at its face (higher levels).
- **Knowledge:** 164 notes (was 111). Every Nether structure (fortress, the four bastions, ruined portals, fossils), the biomes, ores and the best way to each, mobs, piglin rules and bartering, lava, water, beds, portal pairing, striders, happy ghasts; air under water; hunger, Fortune, powder snow, scaffolding, ender chests, villagers, End cities, boats, horses.
- **Acting while thinking (`Brain.startMeanwhile`):** the moment a model call starts, the body starts the top option that is safe to start and drop, as its first real step, and chains up to 8 steps. The answer adopts that work, lets it finish, or aborts it. When the block it needs isn't around it explores once; a failed step isn't repeated through another option.

**Answers given:**
- **Door climbing:** it didn't know. It's an old trick (jumping at a closed door, you catch the top of its lower half and climb it; Mojang's tracker lists it for 1.7.9 up to the 1.9 snapshots, marked Won't Fix), and nothing found says it still works on 26.1. (§45 first described it as closing a door on yourself; the bug report says otherwise, corrected in §46.) The note tells the bot to try it somewhere safe, not to rely on it.
- **Air under water:** it knew the door pocket (Masters only) and the potion. Now it knows and uses bubble columns, doors and buckets, and knows about Respiration, turtle shells, conduits and that signs, ladders and the like hold air too.

**Research:** minecraft.wiki still can't be opened from the cloud session; facts came from web searches.
- **Confirmed by more than one source:** ancient debris peaks at y 15 (main batch 8 to 24), is never exposed to air, and beds or TNT are the fast way; the four bastion types; piglins and gold armor, chests and gold blocks angering them, hoppers not; dried ghasts from fossils in soul sand valleys, bartering or crafting; spears in 1.21.11 with jab, charge and Lunge.
- **Not confirmed:** how the jab is sent (written from memory of the 1.21.11 protocol, with a fallback); spear damage numbers by tier; door climbing on current versions; whether the nautilus gives air to its rider (the note says so with a caution).

**Tested:**
- `test/steering.test.js`: boat and horse motion against the game's numbers, routes round islands and walls, the packets, each way a ride can fail, getting off. It caught a real bug: the horse's route was planned narrower than the horse, so it jammed beside a wall.
- `test/endgame.test.js`: eye headings and triangulation, what's missing for the portal and the fight, the credits answer, spear choices, the Nether and End menu at each knowledge tier, gold armor, Nether ores, request phrases, knowledge coverage.
- `test/meanwhile.test.js`: starts within 40 ms of a model call, chains, adopts / keeps / aborts, a failing step, the explore fallback, not in danger, not over commands.
- Live on flying-squid 1.16.5 with a mock model that takes 5 s: no errors; in the second it joined it went for a log and then explored while the first answer was still on its way.

**Not verified:** anything here on a real server. flying-squid has no End, no boats that move, no spears, no drowning. The first vanilla sessions should try a boat trip, a spear jab and the air tricks, and the log will show which need fixing.

**Left out on purpose:** minecarts, pigs and striders, jumping a horse over gaps, ice-road boating, flying a happy ghast; the End after the dragon (gateway, cities, elytra); searching stronghold corridors like a person (it goes straight to the portal room once inside).

## 46. Who uses a spear; a sources file; how natural it moves

**Asked:**
1. "make sure to list all sources ever used somewhere in the github called "info-sources", make this md file with each of the sources, and a quick brief of what you used from them."
2. Only a bot that chooses to be a spear expert and main would main that weapon, unless it knew the advantages and how to attribute swap or properly use it on a horse. "Very few people I know even craft it at all."
3. "How natural does the bot's movement look like": walking, sprint jumping, navigation around blocks, avoiding obstacles, changes with players nearby, avoiding dangers or lack of awareness, camera movement, item switching.

**Built:**
- **`info-sources.md`:** every source by topic with what was used, how it was reached (most game facts through search digests, since the wiki can't be opened from the cloud session), and where a link was never recorded. Sources came from this session's record, the answers' source lists, and the research notes in this file. CLAUDE.md now says to add each new source there.
- **Spear roles (`spear.role`, `spear.abilities`):**
  - `main`: it chose the spear (`behavior.mainWeapon: spear`, `!set`, or a personality that says "a spear main" / "fights with a lance"). Makes spears instead of swords, fights with it first, charges on foot, two levels ahead with it.
  - `expert`: knows the tricks (knowledge tier 5+, or told about swaps or mounted charges in chat) and is a good fighter (combat level 4+). Doesn't make one; uses one it has next to its real weapon.
  - `none`: everyone else. A level-4 bot with a sword and a spear used to poke with the spear; now it leaves it alone.
- **`behavior.mainWeapon`** (auto / sword / axe / mace / trident / spear): that weapon comes first in the fight kit.
- **Mounted charge:** `Rider.charge` (straight at the target, looking down the spear, through and out the other side; stops before drops, lava and walls) and `combat.lancePasses` (up to five passes, then down to finish on foot).
- **Notes:** "hardly anyone makes a spear" (tier 3), the charge from the saddle (5), reach and lunge swaps (6); the attribute-swapping note corrected (works on 26.1; removed in a 26.2 pre-release and put back as unsupported).
- **Not built:** the same-tick attribute swap itself. The order of the two packets couldn't be confirmed from here.

**Correction to §45:** the door-climbing trick is jumping at a closed door and catching its lower half (MC-54255, 1.7.9 to the 1.9 snapshots, Won't Fix), not closing a door on yourself.

**How natural it moves** (read from the code by a separate review, the main claims then checked by hand; nothing was watched on a server):
- **Good:** the camera (reaction pause, undershoot and correction, tracking lag, glances), curving with W+A/D, sprint a beat late, standing still to type, late and fumbled fall saves, menu time for crafting and chests.
- **Two defects fixed:**
  - Mineflayer sends turns at no more than 172°/s, so every quick flick reached other players as one even sweep and clicks went out before the head arrived. The cap is lifted while look.js shapes the turn.
  - In a fight, aiming returns at once and the camera follows with a lag, so a splash potion "at its feet", a pearl, a bucket or a spear jab could go out pointing the old way. They now wait for the aim (`settle`).
- **Still open, most visible first:** the dead stop and snap to the block centre at every arrival; grid-shaped routes; a head that never leaves the path while walking; never facing the person it follows or who speaks to it mid-action; sprint-jumping every short straight, next to people and along ledges; walking through players and mobs; blind to mobs during an action yet all-seeing within 12 blocks at every level; items appearing in the hand in one tick from the backpack; standing like a statue when idle; doors left open and needless bridging. The list with code locations is in CLAUDE.md.

**Tested:** `test/endgame.test.js` (roles, abilities, personality wording, the kit order, strategy rows, notes), `test/steering.test.js` (a lance pass on a flat field, a cliff, lava, not on a horse), `test/look.test.js` (the turn cap, settling in a fight). Full suite passes.

**Not verified:** a mounted charge or any spear hit on a real server; what other players actually see of the turns now.

## 47. Learning the spear out of curiosity; moving like a person; crafting by hand

**Asked:**
1. "i mean it could be learning and trying new things and make a spear and want to learn how to use it..."
2. "make everything more natural, and i wonder if having it actually properly use crafting table/slots would be good"

**Built, spear:**
- A fourth role, **learner**. `spear.Practice` (saved): interest grows from seeing a player hold a spear, chat that talks spears up, and learning its tricks; every 10 minutes of play it rolls for an itch (`0.01 + 0.25·(curiosity − 0.3) + 0.06` for open traits `+ 0.05` for a fighter `+ 0.35·interest`). While it itches, strategy offers `try_spear` (a stone or iron spear, once it has a sword and a pickaxe). A spear that ends up in its pockets some other way may be kept to try too.
- What it can do comes from hits landed: 6 (less clumsy), 20 (pokes from range), 50 (charge, lunge), 100 (run-up, mounted). Extra misses at first (30%, 15%, 6%).
- It practises only when healthy (14+), on monsters, and on players only in spars until 50 hits; at 10 health or a jab that doesn't work, the spear goes away mid-fight.
- Each fight moves its liking. Three fights and a liking ≤ 0.2: it gives up, and stays off spears for 3 hours. 50+ hits and a liking ≥ 0.8: it takes to it, and `mainWeapon()` returns `spear` unless a weapon was set.
- Its hints and chat facts carry where it stands ("About you lately: …").

**Built, movement** (the ten giveaways from §46):
1. **Dead stop and snap:** `natural.installNaturalStop` gives velocity and position back after the pathfinder's `fullStop`, so it slides to rest. Kept hard before digging/placing nodes, on ledges and next to hazards.
2. **Grid routes:** `natural.smoothPath` straightens open-ground stretches into any-angle lines with a swept-body check.
3. **Head on the path:** glances while walking (the keys compensate), every 4–11 s.
4. **Never faces people:** a glance at the speaker even mid-action; `followPlayer` faces the player when caught up; `moveToPlayer` ends looking at them.
5. **Sprint-jumps:** chosen per stretch (parkour level, a long line, nobody within 5 blocks, no ledge, already facing down it).
6. **Walks through bodies:** the game's push formula each tick; `entityCost` 4.
7. **Awareness:** `senses.inView` (59–66° to each side, 43° up and down): behind its back it has to hear it, touch it or have just seen it ('behind me' for 4–10 s, then memory); unseen noises turn its head. `Brain.noticeDanger` runs the reflexes twice a second during actions.
8. **Item switching:** `hands.js` (hotbar key 70–190 ms, inventory visit 0.45–1.25 s, the neighbouring key by mistake for beginners).
9. **Statue idle:** fidgets (a safe step and back, sneak dips, a hotbar flick, an arm swing) and head movement while waiting.
10. **Doors and ditches:** doors closed behind it by place and time of day; `placeCost` 1 → 6.

**Built, crafting:** `crafting.js`. Answer given to the user: yes. Mineflayer's `bot.craft` already clicks slots, but all in one tick, and it writes the result itself without waiting for the server; that is how ingredients were left in the grid on vanilla 26.1. Now the bot lays the recipe out click by click at its level's pace, waits for the server's result, takes only the wanted item, and empties the grid. `bot.craft` is the fallback. Other players can't see window clicks; they see the time at the table.

**Found on the way:**
- Steering the feet at the look-ahead node first made sprint-jumping weave (30 blocks walked for 21): the camera swung to a node beside it. Fixed by skipping near nodes and a longer reach while hopping.
- `senses.perceive`'s 400 ms cache ignored the radius asked for.
- `hands.js` turned skill 0 into 0.5 (`Number(x) || 0.5`).

**Measured live** (flying-squid 1.16.5, flat world, brain paused, actions run directly):
- A 17.7-block diagonal: 20.3 blocks walked and up to 1.2 off the line before; 17.8 and at most 0.4 now. Three trips: 3 soft stops, 0 hard.
- Arrival speed per tick: 0.153 → 0 before; 0.153, 0.084, 0.046, 0.025, 0.014… now.
- Forced sprint-jumping: 20.4–22.8 blocks for 20.3–21.3 straight.
- Hotbar switches: 82–140 ms at level advanced.
- A 30 s wait: 44 head directions, 2 ticks forward and 2 back (0.43 from its spot, back on it at the end), one hotbar flick.

**Tested:** `test/natural.test.js`, `test/hands.test.js`, `test/craft.test.js`, `test/sight.test.js` (§9), `test/look.test.js`, `test/motion.test.js`, `test/endgame.test.js`. Full suite and `npm run check` pass.

**Not verified:** anything on a real vanilla server. Not run live at all: doors, pushing, the field of view, noticing danger mid-action, spear practice, crafting by hand (flying-squid answers no inventory clicks; it falls back to `bot.craft` there) and backpack switches. The push formula and the default field of view are from memory of the game.

## 48. The open movement points, swimming, and a hand's inaccuracy

**Asked:** "fix the still open ones too, make sure it knows how to properly swim, and give it more accurate player movement (inaccuracies, not perfect strafe, odd angles, movements while mining or before mining, and all inbetween or forgotten)."

**The five points left open in §47:**
1. **Hard stops before digging/placing:** soft now before a block it digs out of its way and before a door it opens (`natural.softWork`). Still exact before placing a block and before a parkour jump: a block placed from the wrong spot fails.
2. **No smoothing through water, on stairs, around hazards:** straight lines now cross anything it can step onto without jumping (`natural.tops`, a 0.6 step: dirt paths, farmland, soul sand, carpets, slabs) and open water (never over magma or a bubble column, never mixing land and water in one line). Stairs between levels and the cells next to hazards stay block routes.
3. **The curve at the start of a trip:** it turns first, then goes, when the way is more than 55° off (`look.js`, `turnFirst`).
4. **Only the neighbouring key by mistake:** now also something on the bar that looks like the right thing (`hands.lookOf`), and the wheel rolling one too far. A wrong item is still never taken out of the backpack by mistake; looking for it only takes longer sometimes.
5. **Armour and the off hand:** through `hands.js` with their own times (`wearTime`).

**Built, swimming** (`swim.js`, `behavior.swimming`):
- The physics library has no swimming, so the game's rules sit on top of it: swimming starts with sprint, forward and the eyes under water, has less drag (0.9), no sinking, and goes where it looks. Sneak sinks.
- Travel: one dip under, then just below the surface; a kick up for air when the bar is at 13 of 20 until 17; a longer breath with its head out below 8. A Beginner paddles; nobody sprint-swims while too hungry to sprint.
- Waiting: treading water with small kicks (the old way held jump and bobbed). Knee-deep water is walked.
- Diving: `diveTo` (a route through water cells, staying down), an air watchdog that stops the dig and surfaces when the bar is down to what the way up needs (`airNeeded`), `breathe`, then the same block again, twice at most. `mineBlock` and `goNextTo` dive when a block can only be reached from under water. The drowning reflex waits longer while it dives on purpose.
- Getting out: `waterMoves` gives the route planner two moves it lacked (up through water; from the top of the water onto a bank), because it could not leave a pool with sheer sides.

**Built, inaccuracy** (`behavior.imprecise`):
- Headings held and corrected past a dead-band or after a while, only where there is room on both sides (`look.js`, `roomyTo`).
- A beat before the first swing after walking up; the crosshair wandering over the block being dug; a step to the side and back now and then (idle modes `'work'` and `'aim'`).
- Clicks near the middle of a face, never on it (`natural.clickPoint`, `installClicks`).
- Strafing with uneven holds, repeats and pauses (`combat.strafeStep`).
- Sprint and sneak changes sent once a tick, the net change only (`natural.installKeys`): in water the pathfinder and the swimmer disagreed about sprint every tick, and each change was a packet.

**Found on the way:**
- The route planner starts a floating bot in the cell below the surface and treats a bank level with the water as too high, so a deep pool with sheer sides had no way out.
- Holding jump at the surface throws the body out of the water in prismarine-physics; that ended the swim every few ticks until breaths became single kicks.
- When a route ends short of its goal, the pathfinder calls `fullStop` every tick while it plans again (seen as about 50 "kept" stops in water). It froze the bot in place before; with sliding stops it drifts.
- Three knowledge notes on swimming, mining under water and diving (170 notes).

**Measured** (prismarine-physics 1.21.4, a made-up pool): 31 blocks in 186 ticks swimming, 278 paddling; 150 blocks in 882–886 ticks against 1297, air never under 13.3 of 20; about 0.196 blocks a tick while sprint-swimming; a dive to the bottom and back with 3 or more of 20 air left.

**Measured live** (flying-squid 1.16.5, level advanced, no server corrections in any run):
- 20-block trips: 0.15–0.55 off the line with loose headings, 0.15–0.21 without; 2–4 sprint packets a trip.
- Facing away from the target: head round at tick 15–17, first step at tick 17.
- Digging: 21 head directions in 42 dig ticks; 2–3 soft stops before digs in the way.
- A swim: 294 ticks in water, 155 of them sprint-swimming; keys asked 548 times, 18 packets sent; treading with the feet 0.03 to 0.47 under the top of the water; a stone block 3 deep mined from the surface; out again at a sheer bank.

**Tested:** `test/swim.test.js` (new), `test/natural.test.js`, `test/hands.test.js`. Full suite and `npm run check` pass.

**Not verified:** anything on a real vanilla server. Not run live at all: a real dive (the test world is 3 deep), wheel and look-alike switches, click points. The wiki's swim speed (about 5.6 blocks a second) is higher than the 3.9 our physics gives; unresolved.

**Still open:**
- The swimmer keeps a standing body (1.8 tall): no one-block gaps under water.
- `moveToBlock` to a spot under water and picking up sunken items don't dive.
- Stairs stay block steps; the planner often prefers getting out and walking around (water costs double).
- The first item change before a walk is waited for; a wrong item is never moved out of the backpack.

## 49. Deep research: is this what a PC player does, and the 26.1 niches

**The user:** "please do more deep research into minecraft. I want you to confirm everything you did is what a PC player would do (at every level of the bot/ai), and then research as many niches as you can for 26.1".

**How it was done:** eight research strands (how players control the game, movement and swimming physics, combat, saves and mob rules, movement tech, chat manners and what gives a bot away, version changes up to 26.1, progression and resources). Their notes are in `research_notes/Minecraft player habits and niches/`, and the report with every source is `reports/Minecraft player habits and niches.md` (its last section lists what was then changed, and one finding that failed a test). Seven strands were cut off once by a usage limit; six had saved complete notes and the eighth was finished afterwards.

**What the research could read:** the 26.1 game data (misode's `mcmeta`, `minecraft-data`), vanilla code through the context lines of NeoForge 26.1.x and Paper 26.1.2 patches, azalea, Grim 2.0 and Botcraft. minecraft.wiki, mcpk.wiki, arxiv and hypixel.net did not open: those are search digests only.

**Confirmed as matching the game** (no change): every swim constant and the 3.92 m/s swim speed (the "5.6" doubt from §48 was the land sprint), both under-water mining penalties, walking, sprinting, sneaking and sprint-jump speeds, the slide to a stop, reach, clicking anywhere on a face, attack cooldowns but two, every spear value and the stab action id, shield, mace and bow constants, boats, the fall rules but two, the door air pocket and bubble columns, hunger, the pushing between bodies (the code was right; this file's description of it was not), and the chat behaviour.

**The biggest difference was the client library, not the behaviour.** Mineflayer leaves out things the game client does every tick. New `vanilla.js` (`behavior.vanillaClient`) adds them where the version has the packets:
- `tick_end` after each tick's movement packet (the game has sent it since 1.21.2), also after `vehicle_move`.
- `player_input` with all seven keys, sent when they change (Mineflayer sends it for sneak only, with one field).
- An arm swing every tick while digging (Mineflayer swings every 350 ms) and the game's 300 ms pause between two blocks, none after an instant break.
- No sprinting at 6 food or with Blindness; a fifth of the speed while eating, drinking, blocking or drawing a bow (never with a spear).
- No walking while a screen is open, and `close_window` after an inventory visit (`hands.js`).
- `behavior.aimedHits`: an attack only goes out when the crosshair is on the target's box within reach; otherwise the click is a swing at the air.
- A jump off a honey block keeps half its height (the library had 0.4).

**Corrected in the bot** (each with tests):
- **Swimming:** treading water is holding jump. The library stops counting the body as in water once its feet are within about 0.3 of the surface and lets it fall as through air; `swim.waterBand` turns such a tick back into the game's water tick (drag, slight sinking, the lift of the jump key, the hop at a bank). So it bobs at the surface with most of its body out, and paddling has the game's speed. The eyes-under-water test is 0.111 below the eyes. Depth Strider is read on new versions (`striderTick`).
- **Combat:** the sprint key comes up for a critical hit (a sprinting hit is never one). Copper axe 1250 ms; hoes by material. A spear's damage per second no longer has 1 added. When stabs don't land, it changes weapon or turns to a hotbar slot without a spear before plain attacks (a 26.1 server ignores plain attacks with a spear in the hand). Parched, camel husk and zombie nautilus count as undead. The dragon's head is hit from within reach.
- **Falls and blasts:** lava is not a soft landing (fall damage by its depth, plus the burning); pointed dripstone under a fall counts 2.5 blocks longer and double; lit TNT is noticed within 8.5 blocks.
- **Hands and reactions:** number keys or the wheel is a habit per bot (`behavior.hotbarHabit`, `hands.habitFor(name)`: about 45% keys, 25% wheel, 30% keys for 1–4 and the wheel for 5–9). A beginner's inventory visit takes about 2 s. Crafting clicks top out at five to six a second. `intelligence.reactionAt`: no level below Impossible reacts in under 180 ms (median for people is about 270); Impossible keeps 70.
- **Moving:** turning before walking is a beginner's habit (`look.turnFirstOver`: about 60° off for a beginner, 140° for an expert). Idle hops on the spot. No sprint-jumping with Speed II (running is faster). A camel is planned 1.7 wide. The view cone widens with attention, from the default FOV of 70 to about 100.
- **Tool tiers:** `util.materialRank`: gold mines like wood and copper like stone, in skills.js, strategy.js, acquire.js, knowledge.js and index.js. Before, a golden pickaxe ranked above iron and a copper one counted as none.
- **Mining depth:** diamonds and redstone at y −59 (was −54).
- **Knowledge:** six notes corrected (diamond and emerald heights, the piglin rules, bartering, spawner light, sand dupers still working in vanilla 26.1, horses swimming since 1.21.11) and nineteen added from the 26.1 data: copper tools, the craftable saddle, lead and name tag, the golden dandelion, the locator bar, copper golems and shelves, nautiluses, fishing odds, useful trades, the Nether structure grid and portal search distances, eyes of ender, the mace's parts, loot-only enchantments, leads, swamp slimes and patrols, crits against sprint hits, dripstone and lava landings, blast distances, treading water, version names. 189 notes.

**One finding did not survive a test.** The research said a flat 4-block gap is an ordinary jump from a short run-up. On prismarine-physics every one of 24 attempts fell (the body is 0.05 short when it comes down). The jump needs momentum from a hop just before it. The bot's rule stands; the lead-in hop is not built.

**Measured** (prismarine-physics 1.21.4): a 31-block pool in 179 ticks swimming and 315 paddling (the game's wading speed gives 316); 150 blocks in 750 ticks with the air bar never under 13.2 of 20; treading with the feet from 0.30 under to 0.08 over the surface.

**Not found anywhere:** measured data on how players turn, glance, fidget, slip on hotbar keys, pause before digging, strafe, or decide in fights. Those values stay estimates. The user's own recordings (`npm run record`, `npm run analyze-motion`) are the way to get them; the VPT, BASALT and MineRL datasets were not opened.

**Not run:** anything on a real server. In particular: whether a vanilla 26.1 server is content with the new packets, hits with the crosshair check in a real fight, the new swimming at a real bank.

**Still open:**
- The lead-in hop for 4-block gaps.
- Water less than 0.4 deep is walked at land speed (the game slows it); the swimmer's body stays 1.8 tall; Depth Strider's push arrives a tick late (slower than the game, never faster).
- Loot lookups on 26.1 read the 1.20 loot tables that `minecraft-data` ships (no breeze rods, resin, heavy cores).
- Steeds are routed over land only (ridden horses float since 1.21.11); the mounted lance's speed gates for 26.1.
- A join test some servers run (Sonar's boat stage) while the bot sits in a vehicle as a passenger.
- The End credits: the research could not reproduce the cause given in the gotchas (`action` against `actionId` encode alike); check on a real server.

## 50. The open points from §49, and a recorder that watches everyone in the user's game

**The user:** "fix the still open ones too. Also, once those are done do you think it could join a server and play like a skilled player? Should we get something that can watch my game and save every movement about me and my opponent/s or teammates or anyone else to more accurately recreate PvP understanding or movement?"

**The open points from §49, fixed** (each with tests):
- **The flat 4-block gap.** §49 said it can't be jumped from a plain run-up. Looked at tick by tick, that was too strong: it works from the very last tick on the edge (a one-tick window), and with a hop along the run-up the window is two to three ticks. `parkour.js` now simulates the next ticks before pressing jump (`foresee`), hops on the run-up when there are three blocks of floor for it, and shifts its stride when no tick would work. Measured on prismarine-physics: Hardcore and Master land it every time, Complicated 23%; a 5-block gap with a 1-block drop 93% for Impossible. A flat 5-block gap and a 4-block gap up one stay impossible, as in the game.
- **Depth Strider on time.** The library moves the body before our code runs, so the extra push for the next tick is added ahead and taken back when the water ends (`swim.striderTerms`). Level 3 now walks under water at land speed (0.216 blocks a tick; it was about a third too slow), level 1 at 0.161, none at 0.098.
- **Shallow water.** Water has a height by its level (`swim.waterHeight`), and wading through it is slowed the way the game does it (`wadeTick`).
- **Mounts that float.** Ridden horses, donkeys, mules, camels (1.21.11 and later) are routed through water, floating 0.4 under the surface at the game's water pace (`riding.swimLevel`, `FLOATERS`). A river crossing on horseback is tested.
- **Sitting in a vehicle like the game's client.** `riding.installIdleRiding`: while mounted and not steering, it still sends what the game sends every tick (look, the paddle packet in a boat, the vehicle's position when it controls it, a boat falling when it is in the air). That is what a join check like Sonar's boat stage counts.
- **The lance.** The spear is lowered at the distance where its 26.1 damage window fits the closing speed (`spear.lowerAt`, `chargeAt`; damage needs 4.6 blocks a second, knockback 5.1; unseating speeds per tier).
- **26.1 drops.** `knowledge.NEWER_LOOT` adds what the data library's 1.20 loot tables lack and could be confirmed: breeze rods, bogged, parched, camel husk, zombie nautilus, resin from creaking hearts, pale oak leaves. Copper golem, nautilus and armadillo drops were left out as unconfirmed.
- **The End credits.** The cause in the old gotcha was wrong: `action` and `actionId` serialise to the same bytes on 26.1, so Mineflayer's own answer was never a bad packet. Ours stays as a harmless second answer. Whether a bot ever sticks in the credits has to be seen on a real server.

**The recorder** (the second question: yes, and it is built):
- `scripts/watch.js` has one `Tracker` that writes down everyone in view, 20 times a second: position, where they look, on the ground / sneaking / sprinting / using an item / swimming / gliding, arm swings, who was hurt and by whom (the server names the attacker on 1.20 and later), what each holds and wears, deaths, what gets thrown or shot and by whom, scoreboard teams, the user's own health and food. Creatures within 12 blocks too.
- Two ways to feed it:
  - `npm run record` (the pass-through from §35) now also records everyone around the user, into the same motion file. Offline-mode servers only: the user's own test server or a LAN fight.
  - `npm run record -- --replay "<file>.mcpr"` reads a Replay Mod recording. Replay Mod runs inside the user's own game, so this is the way for games on servers the pass-through can't sit in front of. `--keep-packets` makes the pass-through write such a file itself (`data/training/replays/`).
- `npm run analyze-pvp` (`scripts/analyze-pvp.js`) finds the fights in the recordings (pairs of fighters, split where nothing lands for 8 s) and gives numbers for the user, opponents, teammates (`--team A,B`, or the same scoreboard team) and each player by name: hits and hits taken, accuracy, clicks a second, reach, share of critical hits, share of hits made while sprinting (a sprint hit ends the sprint, so this measures sprint resets), how far the crosshair was off, combo lengths, how much of the time they strafe, how long they hold a side, jumps, blocking, spacing, how fast they answer a hit, weapons. It writes `data/training/motion/pvp.json`.
- `behavior.pvpProfile` makes the fight loop copy the measured style: how long a side is held and how often it stands still, the share of critical hits, how often the sprint is reset. `--like you|opponents|all|<name>` picks whose. What the bot's level can't do yet stays off (a beginner doesn't start doing critical hits because the recording has them).
- The key log now writes `c` for sneak and `s` for sprint (it wrote `s` for sneak, and `analyze-motion` read that as sprinting).

**Tested:** `test/watch.test.js` (the file form, the tracker on a fake bot, a made-up duel with known numbers, the fight loop copying a style). Live on flying-squid 1.16.5 with a second player moving and swinging: 391 move rows and 56 swings for them, identical through the pass-through and through the kept packet file read back.

**Not tested:** a file written by the real Replay Mod (the reader follows the published file form; the only files read so far were written by `--keep-packets`). Flashback, the other replay mod, uses its own format and isn't read. Real hits (flying-squid stops sending anything to a client after its first attack packet). Anything on a real server.

**The first question (could it join a server and play like a skilled player?)** was answered to the user as: not yet shown, and for PvP against practised players probably not yet. The mechanics are there and tested on a physics engine and a test server; nothing has met a real server or a real opponent; the timing of turns, strafes and fight decisions is estimated, which is exactly what the recorder is for; servers with movement-predicting anti-cheat may correct the home-made swimming and riding; and many public networks don't allow bots at all, which is theirs to decide.

**Still open:** the swimmer's body stays 1.8 tall (no one-block gaps under water); `moveToBlock` under water and picking up sunken items don't dive; stairs stay grid steps; the planner prefers land; the first equip before a walk is awaited; a wrong item is never moved out of the backpack. From the recorder: a learned movement model from many hours of recordings; reading Flashback files; using more of the measured numbers (spacing, combo timing, aim error) in the fight loop.

## 51. Thinking with the Claude API (Haiku) instead of the local model

**The user:** "Could I use my 100 dollars of API credits to use the AI instead? I could run haiku on its fastest setting", then "Wouldn't I have to generate a haiku API token" and "This will let me use either haiku or local right? (Or other connected). Haiku is faster and smarter than local as of now right?"

**Answer given:** yes. One API key from the Claude Console works for every model (it isn't a Haiku token); the user sets it themselves with `setx ANTHROPIC_API_KEY`, never in the chat or in a file. Local, Claude and other hosted APIs are one setting apart (`llm.provider`), and can be mixed. Smarter than a 4B local model: almost certainly. Faster: expected, but not measured, because no real request was sent from here.

**What was wrong before:** the README said Haiku works through `provider: "openai"`. It doesn't. At Anthropic's OpenAI-compatible address, current Claude models refuse the temperature (0.7) and the plain JSON mode the bot sends, thinking can't be turned off, effort is ignored and nothing is cached.

**Built:**
- **`claude.js`**, a native route through Anthropic's SDK (`llm.provider: "anthropic"`):
  - `llm.think: false` sends thinking off; `llm.effort` (new) sends the effort level. Together (`false` + `low`) they are Haiku's fastest setting; Haiku has no fast mode.
  - No temperature is sent (Claude refuses one).
  - The system prompt is marked for caching. It is the same from one decision to the next, so it is read at a tenth of the price. A kind of request whose system prompt never comes back from the cache stops being marked after five writes.
  - Small calls with a schema use structured outputs, with a copy of the schema the API accepts (`schemaFor`: every object closed, number and length limits moved into the description). Decisions stay plain JSON read by the bot's own parser.
  - A setting a model refuses (thinking off, effort, a schema) is left out from then on and said once.
  - A declined answer (`stop_reason: "refusal"`), a bad key, no credits, an unknown model and a rate limit each give one plain line. The SDK does the retries.
  - `Spend`: tokens and an estimate in dollars per answer (`PRICES`), a line every ten minutes and at shutdown, the total in `data/api-spend.json`, and `llm.spendLimitUsd` (new) to stop at a total.
- **The model client** (`OllamaClient` in index.js): `requestClaude`, `chatModel()` (with Claude, chat and decisions get a lane each on the same model, so a reply never waits behind a decision), a free check of the key and model at the start, a "Thought for … s (read …, … from cache; wrote …)" line per decision, and a warning when Claude is configured through the OpenAI-compatible address.
- **The doctor** checks the key and the model for free, then times two small real requests and says what they cost.
- `@anthropic-ai/sdk` is an optional dependency.

**Checked:**
- `test/claude.test.js` against a stand-in for the API on the same machine: the request for the fastest setting, the cached system block, the schema copy, an answer behind a thinking block, the three refused settings, a declined answer, a bad key, two lanes (a reply in 63 ms while a 500 ms decision ran), giving up at a deadline, the prices, the saved total, the spend limit.
- Live on flying-squid 1.16.5 with the stand-in (`test/tools/mock-ollama.js` now also answers as the Claude API): the real bot made 14 decisions in a minute, the 7,200-token system prompt was read from the cache from the second decision on, a second player's chat was answered and a request judged, and the bill was printed at shutdown.

**Cost, as estimated** (not measured on the real API): a decision reads about 8,600 tokens (about 7,200 of them cached) and writes 100–250, which is about $0.0003. The stand-in run priced out near 30 cents an hour. With $100 that is hundreds of hours.

**Not done:** no real request to the Claude API (there is no key here, and it would spend the user's money). So real speed, how well Haiku keeps to the bot's JSON and goal tree, and whether Haiku accepts every schema copy are unknown until the user runs it.

**Next for the user:** `git pull`, `npm install`, create a key, `setx ANTHROPIC_API_KEY <key>`, a new Command Prompt, the five `npm run set` lines in START-HERE.md, `npm run doctor`, `npm start`. Send the log.

## 52. The first long real session: spinning, hiding, blocks, stations, the camera, zombies in the viewer

**The user** (after running it for a while on the vanilla server): "The bot seems to like spinning in circles when panicked, I've run it for a while and it hasn't progressed past the starting point. Its camera movement doesn't feel like a player, it can't remember where it placed a crafting table or furnace or any interactive block, and it can't seem to use already placed items like those, or realize when something is meant to be used by people who need it. It won't often fight skeletons or zombies just because it doesn't have gear and it runs away and spins in water, it should have better movement and reactions. It should also be able to build to get out of situations faster instead of breaking blocks (if it doesn't need its blocks it uses them in any situation, but if it needs its blocks it will only use them if it's an emergency). It should learn to wall itself in to protect from danger and think for a bit: mining into a wall and placing blocks, building around itself, mining down 3 and placing a block above, or getting into a tree and mining 2 leaves down to stand on wood and hide. It should still be smarter, I think it's on advanced and still failing things. Zombies in the viewer are still bugged, skeletons look normal I think."

No log came with it, so the causes were found by reading the code and reproducing each thing on the test server.

**Why it spun, and what replaced it**
- Three causes, all in code:
  - `Agent.threat()` only counted a sword or an axe as a weapon, so with a pickaxe in its pockets every zombie read as "can't win" and the verdict was flee.
  - The old `retreat` asked the route planner for "anywhere 16 blocks from where the monster stood" (`GoalInvert(GoalFollow)`): a new direction on every call, also into water or toward other monsters, and met as soon as the monster had walked a few steps.
  - Reflex cooldowns were only set when a reflex action failed, so a successful short flee was followed by the next one five seconds later, some other way.
- **`escape.js`**: the push away from all threats together, 16 headings scored (away, open ground, dry, nothing coming that way, a bonus for the heading it is already on), legs of up to 14 blocks along that heading, re-read only at the end of a leg or when something appears ahead. Eyes stay ahead while it runs (a look over the shoulder cost it the sprint: about a block a second to the chaser).
- **`threat.js`**: a pickaxe or shovel is a weapon, fists are 2 damage a second; knockback spacing by skill; slow walkers that only hit up close (zombies) never call for a panic; an archer's shots on the walk in count.
- **`Brain.reflex`** escalates when it is still being chased (`chasedBy`): stand and fight what it can take, or shut itself in.

**Hiding (`hide.js`)**: the four ways the user listed. `burrow` (three down, a block over the head), `box` (blocks around and over itself), `wall` (two blocks into a hillside, closed behind it), `tree` (pillar up beside a trunk, through the leaves, onto the wood). Known by survival level (1, 1, 2, 3) or learned from chat. `survey` reads the spot, `choose` picks the quickest that fits what is after it (no tree against spiders). Once in, `bot._hidden`: reflexes stand down, it thinks once in full, only quiet actions are on offer (`HIDDEN_OK`, `stayHidden`, `comeOut`), and it stays in while monsters are near or it's night with nothing to fight with.

**Blocks to get out of trouble (`scaffold.js`)**: the user's rule. `policy` → which carried blocks a route may put down and what placing costs the planner: none carried → digs as before (cost 6); spare blocks → only kinds with spare, cost 2–4; blocks a build, a request or an errand is waiting for → not used; an emergency (a reflex, a retreat, hunted, health ≤ 8 with something near) → any block, cost 1.

**Stations (`places.js`)**: crafting tables, furnaces, smokers, blast furnaces, stonecutters, looms, smithing and cartography tables, grindstones, anvils, enchanting tables and brewing stands are remembered when it places one (its own) or sees one (someone's, free to use). `stationFor` in actions.js: one within 32 blocks, else it walks back to a known one (up to 40 blocks when it carries one or the makings, else 128) instead of making another; someone else's furnace with things in it is left alone (`FURNACE_IN_USE`). The prompt lists the nearest of each kind; common sense refuses a second table when a known one is within 40 (`KNOW_ONE`).

**Camera (`look.js`, `motion.js`)**: the walking camera chased its target with a proportional ease (full speed at once, a long tail) and jumped when the look-ahead point flickered for a tick. Now a critically damped spring (speeds up, then settles, no overshoot), a direction that jumps is only followed when it is still there on the next tick, route points the body is already level with are dropped (`motion.wideOf`), and the eyes stay down at the work between two blocks of the same job.

**Three faults found on the way** (each would have shown in live play):
- **Blocks placed from a jump went out late.** Mineflayer looks at the block before it clicks, and look.js turned that look into a 450 ms flick: the click arrived when the body was back in the cell, the server refused it without a word, and Mineflayer waited five seconds. Now such looks are instant (`bot._exactUntil`) and the click waits until the body is clear of the cell (`natural.installClicks`). A 4-high wall with spare blocks: 15.7 s → 2.9 s.
- **A side key stayed down when the route planner stopped the feet.** The planner releases forward when it sees no straight walk to its next point; the A or D key from the last step stayed pressed and carried the body off the route, where it stood until the walk was given up. Now the side keys go up with it, and a stop that lasts five ticks is walked through.
- **A pillar jump clipped the block beside its head** when the body stood a quarter block off-centre. It centres itself first (a short sneaked step).

**Viewer mobs (`viewmodels.js`)**: prismarine-viewer's model list is wrong in three ways. Zombies and husks are drawn for a 64x32 picture while the picture is 64x64 (only a smear at head height showed); sheep the other way round; villagers, zombie villagers, horses, donkeys, mules, llamas, cats, ocelots, foxes, rabbits, parrots and shulkers list their pictures per variant and drew nothing at all. The fixes are written into the page's script as it is served (the installed package is untouched); newer mobs borrow a relative's model (bogged → skeleton) or are a grey box instead of bright magenta.

**Measured** (flying-squid 1.16.5, level advanced, the chaser walked by `/tp`):
- Flee, old: 19 s, 58 blocks walked, direction of travel turned 323°, camera 1,859°. New, five runs: 18–20 s, 76–84 blocks, 100% in a straight line, chaser 16 blocks behind, camera 181–455°; with a lake ahead, 0% of the time in water.
- Hiding: burrow 4.8 s, box 5.6 s, wall 6.7 s, tree 5.2–5.8 s; each comes out again and takes its blocks back.
- Blocks: no blocks → up a 4-high wall in 11.6 s (dug 1); spare blocks → 3.0 s (placed 4); saved blocks → 10.6 s (placed 0); saved but hunted → 2.5 s (placed 3).
- Stations: its table and a furnace it walked past were both known; from 44 blocks away it walked back to its table instead of making another.
- Camera: a straight 40-block walk turns 86–220° in total, no single tick over 25°.
- Viewer: checked in Chromium, a row of mobs before and after.

**Not tested:** anything on a real vanilla server; a real fight with the new threat numbers (flying-squid deals no damage); crafting and smelting at a remembered station (flying-squid opens no such windows); hiding with real monsters outside.

**On "still smarter":** nothing was changed in how the model thinks. What failed in the session was code (the flee, the weapon check, the placements, the keys), and that is what was fixed. The log would show the rest.

**Next for the user:** `git pull`, `npm start`. Watch: a zombie at night with no sword (does it fight, or walk off in one direction), a skeleton, getting chased until it shuts itself in, a wall in its way with dirt in its pockets, crafting twice in the same area, zombies and villagers in the viewer. Then send the log file or the console output, and say which model and level it ran with.

## 53. The viewer drawn from the game's own files, and planning that gets somewhere

**The user:** "make sure the viewer is 100% accurate to base game minecraft. Make the bot as smart as possible (while keeping its knowledge/intelligence modes intact and reasonable)."

**Said up front:** 100% is not reachable from here (no copy of the game to compare with, and its rules were written from memory). What was built is a renderer that draws from the game's own files for the exact version, and a list of what is still different.

### The viewer

The old view was prismarine-viewer: it knows blocks up to 1.21.4 (26.1 was translated block by block to look-alikes), lights every block the same, has no biome colours beyond three presets, and its mob list is wrong for many creatures. So the view got its own renderer (`viewer.engine: "game"`, the default; `"classic"` brings the old one back).

- **Files:** `GameAssets` (viewworld.js) fetches the block state files, models, the texture picture, animation timings, biome and dimension files of the bot's exact version once from the public mcmeta mirror into `<save folder>/viewer-assets/java-<version>/` (`viewer.gameFiles`). Nothing of Mojang's is in the repository. Offline: the files prismarine-viewer ships, newer blocks as the nearest older one.
- **Blocks** (viewworld.js `buildPalette`, web/view-mesher.js in workers): every block state baked to quads with the model's turns, hidden faces, the game's face shading and smooth lighting, one of several looks picked by position as the game does, plant offsets, water and lava with their heights and flow.
- **Light** (web/view-app.js): block light and sky light per block from the chunk data, through the game's light map (warm block light, night dimming, the Nether's and End's own ambient light) by time of day.
- **Colour:** grass, leaves and water by biome from the game's colour maps (minecraft-data's tints are 0 for modern versions), blended across borders.
- **Drawn from code in the game, so written here:** chests, beds, signs with their text in the game's letters, banners (cloth colour), heads, shulker boxes, and in this pass hanging signs, decorated pots, the bell in its frame, end portals and gateways.
- **Creatures:** a fork agent built `viewassets.js` + `web/view-entities.js`: every creature from Mojang's published sample models (fetched once like the block files; `web/mob-index.json` names the files), players with armour and held items, dropped items, projectiles, vehicles, item frames, paintings, name tags, shadows. The agent ran out of its usage limit just before finishing; its work was checked on screen and taken over.

**Checked:** screenshots of hand-built scenes on 26.1 files (terrain in five biomes, a house, rows of awkward blocks, day and night, under water); 140 kinds of creatures drawn with none left as a box (two sheets looked at); the real viewer with the bot on flying-squid 1.16.5 and ten summoned creatures; `test/viewworld.test.js`, `test/viewassets.test.js`.

**Still not like the game:** particles; block animations (the enchanting table's book, chest lids, bells, moving portal stars, banner patterns, pot sherds, hanging sign text, conduits, dragon heads, copper golem statues); creature animations beyond walking; a simpler hand; worlds below 1.13 use the old view; swamp grass has one colour. **Not looked at on screen:** rain with the new renderer, a dimension change, Nether and End light, the outline of the looked-at block close up, the panel's HUD against the game, anything from a real 26.1 server.

### Smarter

Nothing can be measured about "smart" without something to measure, so `npm run progress` (scripts/progress-sim.js) plays the planning code (strategy.js options, acquire.js steps, basics.js) on made-up worlds with no server and no model, and times the milestones of a survival start per knowledge level and kind of country.

**What it showed, and the fixes:**
- With no stone or ore in sight the bot walked the surface until it gave up (realistic sight only finds blocks with an open side). Now it digs: `stripMine` takes `stone`, and a job whose block isn't in sight goes back to a remembered place or digs for it. How deep is knowledge (`skills.mineDepth`): the best level per ore from tier 2, a rough guess below.
- The furnace check fired for every job with a smelting step and sent it to an empty furnace, then exploring. Now one look per load.
- Armour and the shield it wears count as had.
- "food" and "bed" stay open until the moment (cook what it carries, the best animal in sight, berries; a bed in a colour it has three wool of).
- Wood is counted once and per kind; obsidian is not "from ender chests"; charcoal when no coal is in sight.
- Rows that failed three times are stepped over; the iron pickaxe row is tier 0.
- The job controller moved into acquire.js (`obtainMove`, `obtainResult`, `newJob`, `haveOf`) so the benchmark and the bot run the same code.

**Measured** (20 worlds each, 180 game minutes, first option always): knowledge 4 reaches a stone pickaxe in 0.4–4.4 min, an iron pickaxe in about 10–25 min, iron armour in about 58–68 min and a diamond pickaxe in about 75–88 min, in every kind of country, 100% of worlds. Before: the iron pickaxe at about 82–115 min, and a desert start never got past the sword. Knowledge 1 gets iron tools and armour but no shield, bucket or diamonds; knowledge 0 gets the iron pickaxe and food and nothing further. That is the levels kept intact: what it knows to go for is still gated by `knowledgeTier()`.

**Live** (flying-squid 1.16.5 with stone under the grass, harness `dig`): `mineBlock stone` fails (buried), `stripMine stone` brings 6 cobblestone in 28.6 s.

**Limits:** the benchmark has no monsters, falls, route finding or server, and no model chooses in it. Not planned yet: making obsidian (water on lava), sugar cane for an enchanting table. Nothing ran with a real model.

**Next for the user:** `git pull`, `npm install`, `npm start -- --viewer` (the first start fetches the game files, a few MB). Say what in the view is off, and send the console output of a session with the model and level it ran with.

## 54. Iron first, the ways players dig, crawling, and Hardcore becomes Elite

The user: "yes, build that" (iron right after the stone pickaxe from about Advanced up, digging at once, the bed and extra food after), "change the name of Hardcore to Elite, because Hardcore is a skill, where if it dies at all it fails (does not ever want to die, but its skilled at surviving and fighting), Elite is under Master in true knowledge. How good is the camera movement, and how does the bot act?", then "does it know common mining patters that players use? (staircase, 2x1 standing in the middle and going straight down mining one side at a time, straight down, strip mine, 1x1 strip mine using trapdoor or water to get into the hole, tunneling, etc) and why choose each?" and "Oh and spiral".

### Iron first

- **Order by knowledge** (strategy.js): from knowledge 3 the iron pickaxe comes before the bed, from 4 before the stack of food too. Real hunger and nightfall stay urgent.
- **Night without a bed** (`night_mine`): with a pickaxe and knowledge 3+, it goes underground and mines till morning instead of sitting in a hole.
- **The dig** (acquire.js `obtainMove`): knowledge 0 and 1 first look around for ore showing (3 and 2 looks); knowledge 3+ takes wood along first (`woodBefore`: sticks, a table and fuel are all up top); the dig is counted (`stripMine { ore, count }` stops when it has what the job needs).
- **The kit** (prep.js): before the first dig for iron, Advanced and up pack nothing (`firstIron`, `quick`), unless hungry with nothing to eat.
- **A bug found on the way:** Mineflayer's dig time is five times longer while not on the ground, and each staircase step started its first dig while still dropping onto the new step. A staircase level took about 5 s; with a wait for the landing it takes about 2.7 s.
- **The benchmark** (`npm run progress -- --table "iron pickaxe"`) now digs block by block with the pattern chosen, and counts the recipes a level has to work out. Median minute to the iron pickaxe over 30 made-up worlds, forest / plains / hills / taiga / desert:

| Knowledge | Before | Now |
| --- | --- | --- |
| 0 Beginning | 10–25 (it assumed every recipe known) | 24 / 24 / 25 / 25 / 31 |
| 1 Simple | | 27 / 30 / 27 / 27 / 34 |
| 2 Mediocre | | 23 / 24 / 22 / 14 / 28 |
| 3 Complicated | | 9 / 13 / 9 / 8 / 19 |
| 4 Advanced | 10.6–25.4 | 4.8 / 6.6 / 5.4 / 4.8 / 9.2 |
| 5 Elite | | 4.8 / 7.2 / 4.5 / 4.9 / 10.3 |
| 6 Master | | 4.9 / 6.9 / 4.2 / 4.5 / 11.9 |
| 7 Impossible | 15.7–23.3 | 4.4 / 6.1 / 4.4 / 4.3 / 9.5 |

  Diamond pickaxe: knowledge 2 in 69–81 min, 3–7 in 57–75 (was 75–88 at knowledge 4). Iron armour: 43–59 min from knowledge 3. These are estimates from a model with no monsters, falls or routes.

### The ways players dig (mining.js, skills.js `stripMine`)

| Pattern | Known from | What it is | Why pick it |
| --- | --- | --- | --- |
| staircase | 0 | one forward, one down, three blocks a level | walk back out, nothing needed, never drops into anything |
| straight down | 0 (as a mistake) | the block under its feet | a Beginner does it about a third of the time; from knowledge 1 it knows not to and says why |
| spiral | 1 | two steps, turn, around a pillar | a mine by the base (home within 24 blocks): one entrance that is easy to find again |
| 2x1 shaft | 2 | stands on the line between two blocks, digs one, looks under it, digs the other | a long way down (20+ levels): two blocks a level instead of three, and it sees what is under one before the other lets it down; back up by pillaring on the cobblestone |
| tunnel | 0 | a straight 2-high tunnel | common ore in big veins (coal, iron, copper): any tunnel runs into it |
| branch mine | 2 | a corridor with side tunnels, 2 blocks of rock between (3 from knowledge 4) | ores that hide (diamonds, redstone, lapis, gold) |
| poke holes | 4 | one-block holes at head height, 4 deep, both sides, every third block | nearly the rock a branch shows for a third of the digging |
| 1x1 crawl tunnel | 5 | a trapdoor on the lower half of the block ahead at head height, opened, stepped under, closed: it crawls and digs one block ahead | long digs for rare ores: half the digging and pickaxe wear; needs a wooden trapdoor and 1.14+ |

- `mining.choose` returns the way, the layout, the reason for each and the reason against the others; `stripMine` puts that line in its result ("How: a 2x1 shaft down (...), then a corridor with poke holes (...)"), so the model and chat replies can say why.
- **Asked for or explained in chat:** "dig a spiral staircase", "do a 2x1 shaft", "branch mine for diamonds" become `stripMine` with `way` / `layout` (requests.js, `instructionFromText`). A pattern it doesn't know by level, it says so; explained in chat ("stand in the middle of two blocks and mine one side then the other"), it is learnt (`places.tricks`, `mine:<name>`).
- **Safety in the shaft:** it must be standing on the line before the first block goes (otherwise that is digging straight down); water, lava or a drop under the first block ends the shaft and stairs take over.
- **Crawling** (pose.js, `behavior.crawling`): the game's rule (no room to stand or crouch → a 0.6-high body at sneaking speed, up again when there is room), which Mineflayer doesn't have.
- **The kit:** from Elite, a dig for something rare makes a trapdoor first when it carries the wood (`prep.rareDig`, `trapdoorFor`).
- **Knowledge:** 8 notes on digging by level (knowledge.js, now 200).
- **Not built:** the water way into a 1x1 tunnel (it knows of it, as a note).

**Live on flying-squid 1.16.5** (a stone world, iron pickaxe, harness `mine`): staircase 9 levels in 24 s (was 45 s); spiral 9 levels, two steps then a turn; 2x1 shaft 11 levels then tunnel in 42 s, and back up from y 21 to y 30 in 6.5 s; branch 65 blocks in 80 s with two 12-block side tunnels; poke 44–57 blocks in 60 s; crawl at Master with the test playing the trapdoor in: 35 blocks of 1x1 tunnel in 47 s. flying-squid can't place a trapdoor by the half clicked or open one, so that step is unverified against a real server.

### Hardcore becomes Elite

The sixth level is `elite` now (`intelligence.LEVELS`, label "Elite", under Master). `hardcore` in a config, in `!iq`, in `!set` or in a saved setting still means the same level (`intelligence.levelName`); the bot says so once at start. The game's hardcore mode (one life) keeps its name everywhere. The one-life way of playing the user described (never wants to die, skilled at surviving and fighting) is **offered, not built**.

### The two questions

- **Camera:** measured only on the 1.16.5 test server (§52: a straight 40-block walk turns 86–220° in all with no tick over 25°; a flee 181–455° where it was 1,859°). Nobody has watched it on the vanilla server since those changes.
- **How it acts:** known from the design and test runs; the user's long session (§52) is the only real observation, and it was before §52–54.

**Checked:** `npm test` (61 files; new `test/mining.test.js`: choices and reasons by level, chat, notes, the crawl on prismarine-physics, iron-first order, the counted dig, the kit, the benchmark's order of levels). **Not checked:** anything on the vanilla 26.1 server or with a real model; a real cave or lava under a shaft; the trapdoor step and crawl positions against a real server.

**Next for the user:** `git pull`, `npm install`, `npm start`. Watch the first ten minutes (does it go for iron), ask it to "dig a 2x1 shaft" or "branch mine for diamonds", and send the console output with the model and level.

## 55. One life (Hardcore), and understanding the game while it plays

The user: "yes, build the one-life Hardcore setting. make 100% sure that the bot can UNDERSTAND minecraft logic in any circumstance and actually analyze its surroundings (of course not taking any time to really sit around and wait unless it is waiting for something to cook or similar), it should be thinking all the time, figuring out thoughts and understanding while moving. This isn't limited to only the hardcore bot at all."

**Said plainly to the user:** "100% in any circumstance" can't be promised by anyone. What was built is a layer of the game's rules that runs all the time, for every bot, and that is honest about what it can't know (lava sealed in rock is not known about until it shows, drips or is heard).

### What was already there (audit)

The body already rarely stood still: `Brain.noIdle` replaces a pointless `wait`, `startMeanwhile` works on the top safe option while the model answers, `prethink` has the next decision ready, quick picks have a deadline. What was missing: it only looked at the world every 2 s and only at a fixed list of "interesting" blocks, nothing told it what follows from an action, and it walked past ore it could see.

### Understanding (`understand.js`, for every bot)

- **What follows from an action**, as rules with a knowledge level each (60 named rules, plus 9 foods, 14 creatures that answer a hit, 17 effects, 15 kinds of country):
  - **breaking a block** (`ifBroken`): the block it stands on over a drop, lava or the void; lava or water behind, above or under a block; gravel and sand overhead; what stands on or hangs from it; a portal frame; the wrong tool; blocks that drop nothing (spawner, budding amethyst, ice, glass...); a bee nest; gold in sight of piglins; sculk sensors near a shrieker; unripe crops;
  - **placing** (`ifPlaced`): sand with nothing under it, water in the Nether, water on lava, lava at its own feet or by wood, a bed in the Nether or the End, saplings and seeds where they won't grow;
  - **using** (`ifUsed`): sleeping in the Nether or the End, by day, with monsters near; a respawn anchor outside the Nether; foods with a catch; an ender pearl at low health; hitting creatures that bring friends (zombified piglins, wolves, bees, an iron golem, the warden...);
  - **standing** (`standing`): lava, fire, powder snow, berry bushes, wither roses, cobwebs, a pressure plate with TNT under it, tripwire, magma, farmland, cactus, an edge over lava, a drop (by depth against its health).
- **What kind of place this is** (`readScene`, 30 places): a monster room, a mineshaft, a stronghold and its portal room, a Nether fortress, a bastion, an ancient city, a trial chamber, desert and jungle temples, a village, an outpost, a monument, an igloo, a witch hut, a mansion, a ruined portal, an end city, a geode, lush and dripstone caves, the Nether's biomes, someone's base, a field, a lava pool. Each with what follows ("torches on and around the cage stop it"), by knowledge level. Told from rare, telling blocks it can see (`SCENE_BLOCKS`: 192 block kinds on 1.21.4, never bulk rock) plus the biome. A place it doesn't know is "something built here", and worth a full think.
- **What the moment means** (`conditions`): sunset with no bed, night, sunrise (what burns), thunder, rain, the bottom of the world, the Nether and the End, darkness underground, starving, no sprint, no healing on a half-empty stomach, effects, a tool about to break, digging in water, the biome.
- **What is worth a few steps** (`chances`): ore showing within 10 blocks that its pickaxe can mine and it isn't full of.
- **`Mind`** keeps all of it going. `Agent.mindTick` runs twice a second whatever the body does: the ground ahead along the way it is moving (it stops looking at a wall) and beside it; every 2 s the place, the moment and the chances. Each thing is thought once, as a line in the log (`~ ...`), in memory when it matters, and in `reading`: the state the model gets, the short trained prompt (`Reading:`), and the facts for chat replies ("What you make of where you are", "On your mind just now"). `!thoughts` shows them.
- **The last look** before it acts:
  - `mineBlock` asks `ctx.foresee.dig` from where it stands, right before the dig; a stop is `FORESEEN` with the reason and what to do instead. Everyone stops at what kills; a careful bot (one life, or `riskTolerance` ≤ 0.25) also at what hurts. Asked by a player, only what kills stops it.
  - `Brain.commonSense` asks `Agent.foresee` for `sleepInBed`, `placeBlock`, `useItem`, `activateBlock`, `attackTarget` and `respawn`.
- **Knowledge levels stay.** A rule above its level is not known: a Beginner lies down in a Nether bed. What it then lived through (`Mind.surprise`, also `onHurt` for what was beside it) is learned and saved (`understood`), with a "So that is how that works" thought.
- **Chances taken** (`Brain.chanceStep`, source `chance`, between `tasks` and `obtain` in the loop; `noticeChance` cuts an `explore` short for diamonds, emeralds or first iron): not in danger, not on an errand for a player, each spot once in ten minutes, never with lava behind it.
- Settings: `mind.understanding`, `mind.takeChances` (both on).

### One life (`mind.hardcore`: `auto` / `on` / `off`)

A way of playing at any knowledge level, not a level. `auto` is on in hardcore worlds. `!hardcore [on|off|auto]` (owner) sets it and shows the run.

- **A death fails the run** (`Agent.run`, `endRun`, `afterRespawn`, saved as `runs`): what ended it, minutes played, days; a new run after the respawn; in a hardcore world there is none (it is a spectator). The run and how earlier ones ended are in its prompt.
- **Risk** is `min(riskTolerance, 0.15)` wherever risk is read (`Agent.risk()`).
- **Creatures** (threat.js `ctx.oneLife`): the bar for "worth a fight" is a quarter lower; creepers are never fought with a sword.
- **Fights** (fightjudge.js `v.oneLife`): hurt counts from 11 health (8); a hurt fight is only finished when the other side dies with a wide margin (1.8); no "low, but this can still be won"; a totem is not a reason to stay; one more reset to heal; out of a fight it isn't clearly winning after 3 s while that is still easy. The retreat health of every style is 4 higher (cap 14), and no boldness bonus.
- **Reflexes:** flees from 10 health (6), eats at 17 food when hurt (health only returns at 18); danger levels read at 9 and 13 health.
- **The checklist** (strategy.js `v.oneLife`): food first (12, and 8 when out), then iron; right after the iron pickaxe the shield, the four armour pieces and the bucket, before torches, a field and a better sword; hurt with a monster about → shut itself in or get clear instead of fighting; digs in at dusk; mines the night only above 15 health with 4 food; the Nether only in full armour with a shield and 16 food; leaves it at 12 health.
- **Digging** (mining.js `v.careful`): stairs, never straight down, no shaft (a spiral by the base stays).
- **Moving:** no drop over 3 blocks on a route (`maxDropDown`), only jumps it makes 93% of the time.
- **Kit** (prep.js `v.careful`): food before any trip, at any knowledge. A totem goes into the off hand (`habits.totemStep`).
- **Dying on purpose** is refused (`respawn`).

### Checked

- `npm test` (62 files). New `test/understand.test.js`: every group of rules, places, the moment, chances, the mind (said once, a wall hides, levels, learning the hard way), and one life in threat, fight reading, the checklist, the way down, the kit, runs, the last look, a chance taken.
- **Live on flying-squid 1.16.5** (`harness.js mind`, level Advanced): standing 2.5 s after joining it had named a monster room and the iron ore 4 blocks off; walking 11 blocks at 3.1 blocks/s it thought "Careful: a 9-block drop into lava" before the edge; the ore was mined as a chance; the stone with lava behind it was left alone (`FORESEEN`, with "put a block against the lava first, or leave it"); pouring lava at its feet refused; with `mind.hardcore on`: risk 0.5 → 0.15, drops 4 → 3, a death recorded as run 1 failed after 37 minutes, run 2 begun after the respawn.
- **The same as a Beginner** (`LEVEL=beginning`): the monster room is "Something was built here, and you have no idea what it is"; it still sees the drop into lava; it breaks the stone with lava behind it and then thinks "So that is how that works: lava behind that stone: open it and the lava comes at you" (flying-squid's lava doesn't flow, so nothing hurt it).
- **The whole bot with the mock model**, 50 s, one life on: no errors; it dug a staircase for stone and thought "Dark down here..." at the bottom.
- **A bug the live run found:** `Brain.reflex` has no `agent` variable (the loop caught the error and carried on).

### Not checked

- Anything on the vanilla 26.1 server or with a real model: how a small model uses the `reading` lines; whether thoughts at this rate are too many or too few in real terrain.
- Real places: every signature was written from knowledge of what generates there and checked only on made-up block counts and one hand-built monster room.
- A chance arising inside the unattended loop (the step was called by the test harness).
- A real death on one life, and a real hardcore world (the death event was played into the bot).
- One life in a real fight.

**Sources:** none new; the rules are the game's own, written from memory. Anything in them that turns out wrong on 26.1 should be corrected in `understand.js`.

**Next for the user:** `git pull`, `npm install`, `npm start`. For one life: `npm run set -- mind.hardcore on`, or `!hardcore on` in game. Watch the `~` lines in the console, ask "what do you make of this place" in chat, try `!thoughts`. Send the console output with the model and level.

## 56. Quicker where it matters: urgent chat, honest answers, a human reaction to hits

**The user asked:** "is there anything you could still improve? Also how responsive is it". It was measured on flying-squid with a stand-in model (4.5 s a decision, 1.2 s a chat reply), and four things were offered. The answer: "fix 2 and 3, 1 might be ok unless its urgent, and 4 is probably ok but you could change it to look around first".

**So:**

1. **Only urgent chat is quicker** (`urgent.js`, `chat.urgent`). "stop!", "wait", "behind you!", "creeper!", "run", "help im dying", "come here now" are read by rule: the body acts after a reaction time plus a glance at the line, the words come after. Ordinary chat keeps its pace.
   - *stop / wait*: stops what it does and stands. "Stop" from an owner, or from the one whose job it is on, drops the job too. Not halfway out of danger. Someone it doesn't answer to can hold it up once in 45 s.
   - *a warning*: turns round and looks; what is there is up to the reflexes. A creeper that is named and really there is run from without looking first.
   - *run*: away from the nearest monster. *help*: goes for what is on them if it can win, says so if it can't, otherwise comes over.
   - "stop mining here" stops at once and is still read as a possible rule.
2. **No "yes" after giving up** (`whereabouts.js`, tasks.js, `actions.reachSight`). "Come here" from someone out of sight used to fail twice, get dropped, and then the "you'll do it" arrived. Now it goes to where it last saw them, and says so. When it doesn't know, it asks where they are, gets on with its own things, and takes "im at 120 64 -30" or "at the village" as the answer. "nvm" calls it off. After five minutes without an answer it lets it go and says it couldn't find them. If a request comes to nothing while the reply is still being thought up, the "sure" is never sent.
3. **A hit is answered after this level's reaction time** (`Brain.feelHit`). The flinch had one; fighting back or running came after 8-155 ms at every level. Both share one delay now.
4. **It looks around first**, then wanders off, when it has nothing to do while the model thinks. It used to stand on a "wait 4 s".

**Found on the way, and fixed:**

- `throwIfAborted(ctx)` never fired: the function wanted a signal, and 23 calls in farming, brewing, trading, guiding, the Nether and the End passed the ctx. Those loops could not be interrupted between steps.
- **Dropped decisions kept running.** Each question the bot stopped caring about stayed in the model's queue; up to four of them (18 s) stood in front of the next real one. A new decision now drops the older one (`Brain.asking`).
- **An accepted request waited for the thought it was having, and then for the action that thought came up with.** `onNewGoal` ends the thought now (`dropThought`).

**Measured on flying-squid 1.16.5, stand-in model:**

| | Before | Now |
| --- | --- | --- |
| Hit from behind → runs or fights, Beginner | 153 ms | 355-474 ms |
| the same, Complicated | 155 ms | 196-358 ms |
| the same, Impossible | 1 ms | 64-76 ms |
| "Typer stop!" → stops | about 3 s, through the model | 0.44-0.81 s |
| "Typer come here now" → sets off | 2.9 s ("come here") | 0.58-0.83 s |
| "Typer come here" → sets off | 2.9 s | 2.5-3.8 s (left as it was) |
| "im at x y z" after it asked → sets off | not possible | 1.6 s |
| Beginner, first 4 s after joining | stood still, first step 5.3 s | looks around (about 300°), first step 3.3-3.7 s |

The hits were played into the bot (flying-squid has no PvP damage). "Stop" was not measured before; the 3 s is what any request took.

### Tests

- `npm test` (63 files). New `test/responsive.test.js`: which lines are urgent and which are not, whereabouts, the reaction to hits (never early, never starved by hits that keep coming), look first then wander, the whole "come here" flow, urgent actions, one decision at a time.
- Changed on purpose: `test/meanwhile.test.js` expected it to stop after its look around; it wanders now.

### Not checked

- Anything on the vanilla 26.1 server or with a real model. Real reading and model times will differ.
- "help" and "run" with real monsters around (only with made-up ones in the unit test).
- The new reaction time in a real fight: low levels will take a little more damage than before.

**Next for the user:** `git pull`, `npm start`. Try "stop!", "behind you!", "come here now", and "come here" from far away. Send the console output with the model and the level.

## 57. Playing with (and against) people: modes, manhunts, duels, living together

**The user asked:** what more could make it the best Minecraft bot "socially, reactively, competitively, logically, best as a companion or as an enemy if you want to compete (or neutral)". It should understand intent and slang, answer fast or take its time depending on the question, and act properly on a server. Settings to choose before it joins: a manhunt after a set time in the world, server PvP ("use things like mcpvp") with them or friends, helping on a server while keeping its own agenda (food and resources, labelled things to borrow or take, its own house or a room at theirs, its own base unless the group builds one together). It should remember the landscape, its table and base, what it placed, and where it or someone else died by landmarks or coordinates; keep long-term requests and do them when it likes the person or the job is easy; and answer someone it hates intelligently.

**So:**

1. **Modes** (`modes.js`, `npm run play`, setup, start flags, `!play`): own, companion, server, neutral, rival, manhunt, pvp. A mode is a few settings plus a few prompt lines. What the user set stays.
2. **Manhunt** (`manhunt.js`): head start that only counts while the target is online, gearing up, tracking from what a player could know, lives, time limit, dragon, a break or an end by chat.
3. **Duels** (`duel.js`): challenge by chat, countdown, rounds and a score, healing between rounds, rematch, record per player, duel plugins (`/duel`, accept links, kit menus).
4. **Living with others** (`household.js`): FREE and BORROW chests with signs, stocked with what is over; moving in, a base with the group, moving out.
5. **Landmarks** (`landmarks.js`): named places, who lives where, deaths (its own and others'), placed things, all in words with coordinates when it knows F3.
6. **Requests for later** (`standing.js`): at a time, at night, when it has something, sees something, someone joins, keep a chest stocked; kept over a restart. A cold, specific answer for people it can't stand.
7. **Slang and pace** (`slang.js`): shorthand and contractions as whole words, joking and trash talk recognised, real questions get more time and the main model.

**MCPVP:** its rules forbid macros, autoclickers and external programs, and its anticheat bans by itself. So the bot warns and refuses to fight there. Duels are for their own server or a friend's, with a plugin in that style if they like.

**Found in the live runs, and fixed:**

- The countdown came out in one burst behind "bet, first to 2", and the first hit landed with it. It now waits for the line before it and counts by the second.
- "Defeated Tester" when Tester had only logged off. A player counts as beaten only when they died.
- The hunt went on searching for someone who had left the server.
- "bring me 5 dirt" on grassland looked for farmland. Fields and paths are never a source of dirt now.
- "nvm" didn't take back a job it was already doing.
- "don't" with its apostrophe was not read as "do not" (only "dont" was), and "it's over here" was not an answer to "where's your place?".
- Two countdown calls right after each other; places "0 blocks south".

**Live on flying-squid 1.16.5 with the stand-in model:** head start, "10 seconds", "times up", tracking and attack, "stop" → break or off, called off; a duel with the countdown on the second, a round won, the score asked; "you can live with me" → "its over here" → moves in; "when u get some dirt can u bring me 5" → kept → done when it had dirt; a job stopped by "nvm"; `!play rival` in game.

### Tests

- `npm test` (71 files). New: `modes`, `manhunt`, `duel`, `household`, `landmarks`, `standing`, `slang` and `together` (the glue, with a stand-in agent). `basics` checks where dirt comes from.
- `test/tools/test-player.js` has a `say` mode (LINES, GAP, `@walk`, `@wait`, commands).

### Not checked

- Anything on the vanilla 26.1 server or with a real model: all wording here came from fallback lines or the stand-in.
- Chests and signs (flying-squid opens no containers), the bed at someone's place, a real group base.
- The locator bar and a plugin's tracking compass against a real server; a real duels plugin; losing a duel; the dragon ending; a rival picking a fight.

**Next for the user:** `git pull`, `npm run play`, pick a mode, and send the console output with the model and the level.

## 58. Remembering who put what where, the way back, and only what matters

**The user asked:** "Can it remember things placed by other players, things it sees, and things it placed? And where to go to retrace it's approximate steps? It would need to be optimized so that ti doesn't get dumped with context and only pulls things it needs if it has them so it can think faster with good information."

**Before:** its own placed blocks (partly), stations, sightings and chest contents were kept. Blocks by other players were noticed for 30 seconds and forgotten. It kept no path at all, so "go back" was a straight route or a walk in that direction. And it did dump: up to 13 lines of places plus chest contents at every decision, needed or not.

**Built:**

1. **The trail** (`trail.js`): the way it walked as a graph. Straight stretches merge into two points, walking the same way again adds nothing, crossings join up. Falls count one way, teleports break it. `goBackTo` (home, surface, back, minutes ago, any known name or coordinates) walks along it in legs; `guidePlayer` leads people along it. Long walks of `moveToBlock`, stations and chests use it too when it's worth it.
2. **Who put what where** (`handiwork.js`, plus owners on `landmarks.things`): works grouped per person, single things with an owner (itself, a name, or unknown).
3. **Only what matters** (`recall.js`): code scores everything it knows against the job, step, options, hunger, night, full bag or the question, and gives at most 5 lines and 420 characters, plus one steady line of names. The `recall` action looks up the rest.
4. **Chests first** (`acquire.js` `inStore`, `Brain.fromChest`): what lies in a chest it may use is fetched before more is dug up.
5. **Orders by rule** (`requests.wayOrder`): "get out of the cave", "take me home", "go back the way you came" work even when the model reads them as small talk.

**Measured** (old and new code side by side on flying-squid with the same well-filled save, 5 decisions each, stand-in model):

| For each decision | Before | Now |
| --- | --- | --- |
| Memory in the prompt | about 340 tokens | about 93 |
| Prompt the model has to read again | about 829 tokens | about 551 |

- Token counts are estimated from characters. How many seconds that saves on the GTX 1660 Super is not measured.
- Picking from about 180 memories: 0.3 ms, 1.5–2 ms the first time.
- The trail: 8 hours of made-up wandering is about 1,100 points, 53 KB saved, 0.01 ms a step, 0.3 ms for a route.

**Live on flying-squid 1.16.5:** the Tester placed 8 planks and a chest; asked "whose chest is this" and "what did i build", the reply was given the right facts. Out of its own staircase in 5.9 s by the way it came, then back to where it had been in 9.5 s.

**Found and fixed on the way:**

- The client library reports a finished dig with the air that is left, so none of the bot's own digging was recorded.
- A goal in words ("get an iron pickaxe") didn't look into chests, only a running job did.
- A smoker was offered for smelting iron.
- "get out of the way" was read as getting off a horse, then as climbing out of a hole.
- "go to bed" would only have walked to the bed once it knew one.

### Tests

- `npm test` (73 files). New: `trail` and `recall` (who put what where, picking, chat questions, chests first, orders).
- `test/tools/test-player.js`: `@place <block> <count>` puts down a row.

### Not checked

- The vanilla 26.1 server and a real model: how well a real model uses `alsoRemember`, `goBackTo` and `recall`.
- Real caves, water and ladders on the trail; leading a real player out.
- Fetching from a chest (flying-squid opens no containers).

**Next for the user:** `git pull`, `npm start`. Place something in sight of it and ask "who built that". Take it into a cave and say "lead me out". Send the console output with the model and the level.

## 59. Testing what was never tested: caves, a real model, chests

**The user asked:** "test the untested ones too, like caves and chests"

### Caves with water and ladders (live on flying-squid 1.16.5)

A dug cave with stairs, a corner, a 7-block ladder shaft, water in the floor and a room (`test/tools/harness.js cave`).

| Leg | Before | Now |
| --- | --- | --- |
| Down the ladder shaft | 6.5–20 s, or stuck | 2.6–2.9 s |
| Through the water and out at the bank | stuck | 3.7–3.9 s |
| The way out, by its own trail | not reached | 11.5–11.6 s |
| Back in | not reached | 7.6–8.3 s |

- **Ladders** (`climb.js`, new): the route library puts its points inside the ladder block, where the body can't go, and one block too high. Points now lie beside the ladder; the bot lets go to slide down, jumps to climb, and steps off at the top.
- **Out of water under a low roof** (`swim.js`): hopping out needs headroom. In a tunnel it hit its head for ever. It now sinks a little first, then hops.
- **Leading a player out** works, and at the end it looks back and waits until they are there (`guide.js`).
- A tunnel flooded to the ceiling is still not walked through (the route planner doesn't plan under water); going back out from there works.

### A real model (`qwen3:4b-instruct`, the one on the user's PC)

Run on the cloud machine's processor, about 100 s an answer; the user's graphics card is far faster. The facts it was given were right, and what it did with them was not:

| The user's line | What went wrong | Now |
| --- | --- | --- |
| "got any iron" | "nah, i don't have any iron ingots yet", with 14 in its chest | "yes, i have 14 iron ingots in my chest at ..." |
| "can i have some iron" | refused: nothing in its pockets | "sure, i'll get some from my chest in a bit", and a task to do so |
| "where is your furnace" | read as a job; the reply was made up ("right there, just past the tree") | the real place |
| "whose chest is that" | gave its own chest 40 blocks away | it looks at what stands near the speaker; when it knows nothing there it says so or asks |
| "dont break my chest" | "got it", and forgot it | noted as a rule (`etiquette.ruleFromText`) |
| "ill bring you a diamond in 5 min" | taken as an order for later | a promise |

- **Shorter replies:** a small model fills in every field it is offered. `request`, `rule` and `promise` are now only on the form when the words could hold one (`analysisSchema`): 96 tokens instead of 214 for the same answer. On this machine's processor that was 21 s instead of 76–92 s (part of that is a better cached prompt).

### Found by letting it decide by itself

- It walked off to look for trees with 12 logs in its chest: the job says "any log", the chest check only knew exact kinds.
- After walking to a new place it refused to look for trees there, because that had "failed twice just now" at the old place (`commonsense.js`). It skipped every other place it came to.
- A failed craft sent it exploring; now it stops and says so. A pickaxe "in the off hand" goes in the hand.

### Mojang's own 26.1 server

`test/tools/vanilla.js` runs the real bot on Mojang's `server.jar` (the kind the user runs) and asks the server what is true: what lies in its bag, what the sign says, who is dead, how light it is. No plugins. A second player ("Tester") joins where one is needed.

**Works there now** (26.1; chest, crafting, furnace, bed, cave, doors, fights and hiding also on 26.1.2):

| Check | Result |
| --- | --- |
| Look into a chest, take things out, put things in | right counts on both sides |
| Label its own chest with a sign | the sign reads "Wanderers place, come in" |
| Craft by hand at a table, smelt, sleep in a bed, wear armour | yes; nothing left in the grid |
| A dug cave with stairs, a ladder shaft and water; out by its own trail | each leg 0.7–3.4 s |
| Lead a player out of it | 16–17 s, it waits at the end |
| Natural caves in 4 worlds, 16 to 49 blocks deep | down in 5–46 s, out in 4–21 s, health 20 |
| Through solid rock to a spot 24 down, and back up | 53–68 s down, 11–13 s up |
| Doors, hiding, building up, mining, farming, breeding, swimming and diving | yes |
| A zombie with a sword, with only a pickaxe, and a skeleton | won all three; no hit taken from the zombies |
| Boat, horse, Nether portal (built, lit, gone through), enchanting, anvil, brewing, trading, handing things over | yes |
| Moves the server refused ("put back") | none in the last runs |

**What was wrong, and is fixed.** Most of this could not show on the old test server:

| Seen | Cause | Now |
| --- | --- | --- |
| Iron ore took 4.5 s with a stone pickaxe, obsidian over a minute | the client library doesn't know the ore tool rules since 1.20.5 | 1.2 s (`libfixes.js`) |
| It heard a pressure plate at every footstep | the library's sound list is off by one | every sound is right |
| It saw no enchantment, and digging with an enchanted tool crashed | they moved to a new place in 1.20.5 | read, and counted in dig times |
| It thought it was dark in daylight | light read back to front since 1.14, missing pieces read as black | 289 of 289 columns right |
| It never noticed it had left a boat or a horse; it fell through boats | the library doesn't handle either | both fixed |
| It couldn't get through doors | the route library only opens fence gates | `doors.js` |
| A sign written over another sign, a torch in a sign's place | such blocks count as "empty" | that spot is taken |
| "No path" to a bed it stood near | a bed takes you only within 3 blocks | walks right up |
| It fought zombies at arm's length and got hit | no spacing | at sword's length by skill, back off while the arm recovers |
| It paced up and down in the mouth of a deep cave | the route library gives up on long ways with digging in mind | `scout.js` looks for a way on foot first, then walks it in legs |
| It stood still before some ledges for 3.5 s | the library tries four key patterns only | `steps.js` works the step out in its own physics |
| 4 logs took 33–38 s | whole blocks built at every look; planning toward falling drops | 22 s; less than half the computing |
| It made a second pickaxe and a second sword | it decided on pockets up to 2 s old | looks again after every action |
| It used up its only stone pickaxe down a mine and went on with a wooden one | a wooden one counted as a spare | stops, makes a new one there, goes on |
| Under water it left the drop lying, or "dug" from the surface after coming up for air | walking can't reach drops there; the library counts on when out of reach | swims to it; a breath first when the air won't do; no digging out of reach |
| On its own scaffolding four up, no way down | no fall over three blocks was allowed, ever | half a heart's fall when there is no other way (never on one life) |
| Looking for trees, it swam 200 blocks straight out to sea | "somewhere new" was all it asked of a direction | it looks round first: land over water, toward trees in sight (`outlook.js`); on the same world 3 logs after 48 s, before none in 240 s |
| It remarked on every ledge on the way down a mountain | one thought for each block | one for each kind of danger |
| Smelting stopped after one ingot, and it stood at a cold furnace saying it was "still working" | it put in one kind of fuel once and never looked at the fire again | it feeds the fire as long as something is left, fetches enough beforehand, and says when the fuel is gone (check `fuel`) |
| 18 s to reach a stone under a bit of dirt right beside it | the route planner counts only what is in view already | it digs plain ground aside first; five stones in 8–9 s |
| It went for iron ore in a cave 30 blocks below it that it had never seen | "in sight" meant "has an open side somewhere" | ore further than 6 blocks must be in view, or near where it saw that kind before; otherwise it digs for it |
| Two minutes at a waterfall down a cliff, short of air twice | routes went up falling water | not up more than two blocks of falling water; a rock face counts against a direction when it looks round |
| Its own chest lid made it suspicious | a real server sends your own noises back | knows its own |
| It hopped on the spot against a step for over a minute, up a plain slope | against a wall its edge can come out a hair inside it (−2.3 + 0.3 = −1.9999999999999998). The physics library then saw no wall and pushed it in; the server put it back every tick without a word | touching counts as touching, as in the game (`libfixes.js`, `touchingWalls`); the same walk takes 12–13 s, no move refused |
| It never got over a gap by laying blocks: it backed into the wall behind it until it gave up (35–38 s) | the route library asks for the same look every tick, and the eased camera started its turn over each time | a repeated look goes on with the turn, the feet wait for it (`look.js`); five blocks of missing floor in 5.8 s (check `gap`, which the old code fails) |
| Every other time, "no open water to steer through" with 60 blocks of it ahead | put down at the bank, the boat settles a hair over a block's edge, and that cell is too close to the bank to plan from | it plans from the nearest cell that will do (`riding.startCell`) |
| A three-minute dig ended as "interrupted (hard timeout)" and nothing it had done was reported | the general limit for one action is three minutes | long actions state their own (`maxMs`: digging, riding, leading, hiding) |
| 19 levels down in three minutes | each block in the 2x1 shaft swung the head half a turn, and only after the game's pause between blocks; one odd block below and it took stairs for the rest of the way; it dug out a whole coal seam (45) on the way to three iron | it stands a hair inside one block and looks down past the line, turns during the pause, goes back to the shaft after five stairs, takes the coal it has a use for: 2.0 s a level instead of 3.4 (stairs 2.8 instead of 3.6) |
| From y 17 it climbed 45 blocks back up for "iron it had seen" | everything within 3 blocks counted as seen, also ore sealed in the rock beside its shaft: a small X-ray, and nothing it could then find | near or not, a block needs a side in the open to be noticed |
| Took 3 of 8 coal, then 4 of 8, then 3 of 8 in separate goes; left the second ore under water | what wasn't in view at the first glance was struck off for the whole action | looked at anew after every block |
| Went back for ore it had taken itself | a sighting was only dropped on going back there | once no more of it lies open there the sighting goes too (`places.onTaken`) |
| Swam on the spot beside a rock for a minute | it steered straight at a point round the corner: the wall took most of the stroke and a current cancelled the rest | along the rock first, then round it (`swim.js` `alongWall`); same spot: 3 s |
| The way down ended with "Got carried away from the stone" | a floor that gave way under it counted as a failure of the whole dig | it goes on from where it landed |
| Looked for sheep and trees at the bottom of its mine | "explore" starts from where it stands | things that live or grow in the open: up first, the way it came (`acquire.upFirst`), and trees overhead count as somewhere to go back to |
| Buried under a gravel bank and died, digging its stairs | what stood on a cell it opened came down into it, and it walked in; the reflex dug one block of a whole column | it digs what falls until nothing more comes, leaves whole hillsides alone, and when buried steps out from under it first |
| "You're at the way out", at y 17 | the sky does show, 48 blocks up, from the bottom of its own shaft | outside, the sky shows a few steps away as well (`trail.openSky`), and out means out in the open |
| Came out in a cave and dug on at the same spot, for nothing | "no ore in sight" always meant digging | ore shows in cave walls: it looks round the cave first |
| Walked off without its crafting table (2 of 18 times) | one look for the drop, and the first try was the only one | up to three |
| Left an ore on the sea floor, about 1 dive in 5 | half a block off a waypoint counted neither as there nor as somewhere to steer to, so it hung in the water | that gap is closed (`swim.js` `follow`); a dive that hangs, or a dig it is carried off from, gets one more try |
| Gave up its way down right over a small cave ("open drops all around") | a step without a floor always meant turning away | a drop of three or less onto a safe floor it can see: down it hops (`skills.landingUnder`) |
| Stood at the bottom of its shaft for three minutes | its own furnace was the floor there: a block placed on top of a furnace without shift opens the furnace, and with that window open its keys are dead | shift goes down, and out to the server, before any click on something that opens (`natural.installClicks`); a window left open is closed before it walks (check `perch`) |
| Dropped a dig or a craft with nothing around (seen after leading someone out), and then never looked either | a noise to check out later, or a snack, counted as danger while it worked | it finishes first, then goes to look or eats; only danger or real hunger (6 or less) interrupts |
| No crafting table from on top of a two-block stump (4 tries, then it walked off) | it looked for ground one below its feet at most | two below is within reach too (check `stump`) |
| No crafting table at the bottom of a shaft ("server refused") | its own body stood across both cells | back into its own cell first |
| A stone pickaxe broke a diamond ore it passed (nothing drops) | the ores it passes were never checked against the pickaxe | `understand.takesOre` (every ore and pickaxe of 26.1 compared with the game's data: 133 of 133) |
| From the top of a tree, "can't reach" the logs right under it; then no room for the crafting table in the trunk's hole | a log wrapped in leaves can't be seen from anywhere; no free spot beside it | gets beside it, clears the leaves; digs one plain block out for the table (check `tree`) |

**Left to itself with the real model** (`qwen3:4b-instruct` on this machine's processor, natural terrain, 7 minutes): wooden pickaxe at 52 s, stone pickaxe at 105 s, then down to y 17: 111 cobblestone, 7 coal, 45 raw copper, 2 raw iron. No deaths, no moves refused. The model answered about every 40–90 s here, so most of what it did came from its own rules.

Another world, with the new way of looking for trees, 8 minutes: logs at 48 s, wooden pickaxe at 76 s, stone pickaxe at 172 s, 3 raw iron at 219 s, one ingot, then the cold furnace of the table above. No deaths.

**Left to itself on its own rules** (no model, natural terrain, 8 to 10 minutes, three worlds, in between the fixes above): a stone pickaxe after 1–3.5 minutes, and an iron pickaxe after

| World | Iron pickaxe at |
| --- | --- |
| 5 (forest) | 4 min 49 s, 8 min 40 s; not finished in one run of 8 minutes (it found its first iron at 7 min 38 s) |
| 99 (hills) | 5 min 24 s twice, 5 min 49 s, 8 min 44 s; not finished in two runs |
| 21 (bare mountains, few trees) | 4 min 32 s, 8 min 46 s; not finished in three runs, one of them with the only death, under the gravel |

That is 8 of 14 runs, and no deaths since the gravel was fixed. Seen once and not explained: a dig in the last run ended with "Digging aborted"; it went on with the next step at once. What the slower runs lost their time on is in the table above, and once on a walk back up for wood. The estimate of §54 for this level (4–7 minutes) holds when iron turns up on the way down.

### Not checked

- The user's own PC: the model's speed on its graphics card, the viewer against the real game, days of play.
- Cave passages flooded to the ceiling: it doesn't find those by itself and digs round them.
- The End, a stronghold, a real raid, a manhunt or duel with real people, a plugin server, Bedrock.

## 60. A first session, played through before the user plays theirs

The user: "anything else you could improve on and fix? I still haven't tested anything yet."

So the first session was played for them on the cloud machine: a fresh clone, `npm install`, `npm run setup`, a natural 26.1 world on Mojang's server, the real `qwen3:4b-instruct`, and a stand-in friend (owner, name EndlessSkys) who chats while it gets its first tools. Install and setup worked as written (18 s). The conversation and two moments of play did not.

### What went wrong and what it is now

| Seen | Why | Now |
| --- | --- | --- |
| "thanks, follow me" → it handed over a log | the small model read the line in the light of the request before it | a line that is nothing but an order is read by rule (`requests.clearOrder`): follow, come, give me / get me N of a thing, mine N of a thing, go mining with me |
| "can you get me some wood" → it crafted planks | the model picked item and kind | the same rule; "wood" is whatever wood it carries or sees; it hands over what it has, else fetches it |
| "do you wanna go mining with me?" → it dug a mine by itself | a rule for owners' directions saw "go mining" | goes along for a few minutes and digs or chops beside you when you do (`task.together`, `Agent.workBeside`) |
| "how do i find diamonds", "did you find any iron" → would have started digging (owners) | the same rule | questions, "im gonna ..." and invitations are not directions |
| "where did you put your crafting table?" → a made-up place | it carried the table, and nothing in its facts said so | the facts name the thing asked about: on it, in its chests, standing where (`chatcontext.thingFacts`); a made-up place for something in its pockets is caught before it is sent |
| Answers two or three lines behind | each line started its own reading and they queued up | one conversation at a time: lines that arrive while it works out an answer are read together afterwards; a plain order gets through at once |
| "how do i find diamonds" from its owner → silence | every "how do i" started a walkthrough; the model's plan ran into the answer limit, came back unreadable, and nothing was said | a lesson is for what can be shown (make, build, smelt, place, "show me how", "how does this work"); other questions get an answer in words; a lesson that comes to nothing does too |
| The lesson itself: made-up coordinates, 60 s | long steps with positions, no facts about the thing | 2 to 4 short steps from the game's own recipe data; only shows what it can make right then: 23 s on the same slow machine, "6 planks and 1 iron ingot" |
| "how did you do that", "show me your base" → a lesson | a loose rule | they are ordinary questions |
| "got it!" about a sheep, right after a request | a kill reaction that reads like a yes | other words, and none while someone waits for an answer |
| A cow ran off: 20 s, 4 hits | the fight loop let it come closer, as with a zombie; every new route began with a stop | an animal is run down in a straight line where the ground allows it, hits only with the crosshair on it: cow 6–7 s with a wooden pickaxe, sheep 6–7 s with fists, pig 2–5 s, chicken 3–4 s |
| The table "couldn't be put down" in its narrow dig, then a 123-block walk to some trees | no free spot beside it; that failure counted against every other place too | waits until it has landed, makes room, else steps to the nearest place with room (`actions.roomNear`); a refused spot no longer counts after a walk |

**Pace:** the user said ordinary requests may take their time (§56), so the human delay before an answer stays. What changed is that a plain order no longer waits for a model to say what it means.

**An old save:** a `brain.json` made by the version from before §52 loads in this one, with the old level name turned into `elite`.

**With the real model after the fixes:** wood handed over; "i have my crafting table with me"; follow; along to the mine; "got 14 iron ingots in my chest"; "go deep in the deepslate layer, around y -59. mine in branches, not straight down. need iron pickaxe".

**Tests:** `test/orders.test.js` is new, `test/voice.test.js` covers lessons, `test/tools/vanilla.js` has `hunt`. All 79 unit files pass; on the real server these were run again: hunt, fight, craft, stone, labels, bed, gap, hide, chest, stash, smelt, cave, wear, forget, gear, tree. `tree` failed once while the unit tests ran beside it: the check took a server too busy to answer for "none". It asks again now, and passed three times since.

### Not checked

- The refused table was not met again: natural spots gave a stone pickaxe both before and after the change (3 and 2 tries); the walk to a roomier spot is covered by a unit test only.
- Mining beside a real player.
- Everything §59 lists as not checked, above all the user's own PC.

## 61. A log file, a link for watching, team hunts, trading, and building together

EndlessSkys: "yes, add the log file. Can you also do all the things that you're waiting to do right now?" That was read as every offer still open: the log file, a viewer link without a key, team manhunts, trading through chat, and planning a build together.

### What was built

| | |
| --- | --- |
| **Log file** (`logfile.js`, `npm run log`) | Everything the window shows, one file per start in `data/logs`. Model, level, server version and changed settings at the top; a summary line every ten minutes and at the end. Keys, passwords, server addresses and the name in Windows user folders never reach the file. |
| **Watching without a key** (`viewer.watch`, `!viewer watch`) | Off by default. `/watch` shows the view, hearts, food, hotbar and what it is doing. No controls, no thoughts, no exact coordinates (positions sent to that page are shifted). At most eight watchers. |
| **Team manhunts** (`manhunt.js`) | Several runners, several hunters, call-outs between teammates, and the bot as the one hunted (it keeps away, gears up on the way, fights when cornered). `!hunt Alex Kim with Lee 10`, `!hunt you 10`, or by chat. Others named in a hunt are asked first. |
| **Trading by chat** (`barter.js`) | "5 iron for a diamond?" is weighed by what things take to get, its own needs, how many it has and how much it likes them. It haggles, swaps by hand, hands back what was thrown by mistake, remembers who still owes something, and asks for trades itself. |
| **Building together** (`joint.js`) | "lets build a tower together": a real plan with real numbers, changed by talking, shared out ("ill get the wood"), then built side by side, with pause, progress and a change of material half way. |

### Seen on Mojang's 26.1 server, and changed

- **A long chat line takes over nine seconds to type.** The other player had answered before the second line came out. Lines in trades and building talks are short now.
- **It stopped building when the first block missing was one the other player was bringing.** It now puts first what goes in without it (`building.bringForward`).
- **It crossed the building for every block.** The next block is the nearest one now: 4.0 → 1.4 blocks between two blocks on average. Corner posts go up one at a time instead of a round per layer. With everything in its pockets, a wall block takes 0.3 to 0.6 seconds (0.9 before).
- **It changed between shovel and planks for every floor block.** It digs a few ahead now.
- **It never came down from the roof.** With a stack of planks in its pockets the route planner kept weighing bridges in every direction and never said that there is no way. After half a second without a single step it now allows the drop that costs a heart or less.
- **It thanked someone for dirt it had dug up itself**, and trusted them more for it: dug items popping out next to a player counted as thrown by them. What comes out of a block that just went is nobody's gift now.
- **A burst of chat lines froze the whole bot for 21 seconds, and the server threw it out ("Timed out").** The new trading code worked out everything the bot could use for every line anyone wrote, and that included looking for an End portal in every chunk around, a search nothing used any more. A chat line costs 0.06 ms now (166 before), and each look at its options 22 ms (158 before), which every decision gains too. The bot now writes any standstill of more than 1.5 s to its log, and the server checks report them.
- "ill get the stone, you get the wood" also turned the house into a stone one. A line that shares out the work no longer changes the material.

### Checked

- **A whole house with a stand-in friend on Mojang's 26.1 server:** talked over in chat (smaller, flat roof, who gets the wood), the logs asked for and handed over, 113 blocks in 121 seconds; the server confirmed all 23 blocks it was asked about. A second run beside it finished too, with one spot skipped.
- On the same server: a trade (offered 3 iron for a diamond it asked for 8, and swapped in 7 s; the second time the other player never paid: trust 80 → 64), a hunt with a teammate, a hunt with the bot as the runner.
- **All 44 other server checks** were run again after these changes. Two did not pass at first: `portal` (it digs up a few blocks to stand on, and now and then the holes were just where the frame should go; it looks a few steps further now, and the check always has those holes) and `chatter` (28 ms on a busy machine against a limit of 25; the limit is 60 now). Both pass.
- New unit tests: `logfile`, `viewonly`, `barter`, `joint`; more in `manhunt`, `modes`, `together`.

### Not checked

- Real people in any of these: only stand-in players with set lines.
- Real model wording around them (the talks themselves are by rule and need no model).
- The watch page through a tunnel such as playit.
- Bigger houses than 7x6 together, or on sloped ground.

## Where it stands now

**Next for the user:**
0. To think with Claude Haiku instead of the local model (§51): `git pull`, `npm install`, then START-HERE.md → "Optional: Claude instead of the model on your PC". Everything below still applies; step 2 and 3's Ollama parts only matter for the local model.
1. `git pull`.
2. Restart Ollama so the `setx` settings apply.
3. `npm run doctor`, to see the new real timings with the compact prompt.
4. The local test server is the vanilla 26.1 one (START-HERE step 4: Java 25, Mojang's `server.jar`, EULA, `online-mode=false` on that fresh world only).
5. `npm start`, then join and talk to it. For §61, say "lets build a house together" and "3 iron for some bread?"; afterwards `npm run log` opens the folder with the log to send. For §59, ask it what is in a chest, ask for iron when its iron lies in a chest, take it down a cave and say "lead me out". For §58, place something in sight of it and ask "who built that", then say "lead me out" in a cave. For §57, start with `npm run play` instead and pick a mode. For §56, say "stop!", "behind you!", "come here now", and "come here" from out of sight. For §55, watch the `~` lines (what it makes of where it is) and try `!hardcore on`. For §54, watch the first ten minutes (from Advanced up it should go for iron right after the stone pickaxe), and ask it to "dig a 2x1 shaft", "dig a spiral staircase" or "branch mine for diamonds". For §52, watch it meet a zombie and a skeleton without a sword, get chased until it shuts itself in, get past a wall with dirt in its pockets, craft twice in one area, and look at zombies and villagers in the viewer (§53: the view now draws from the game's own files; say what looks off); then send the log and say which model and level it ran with. For §49, watch it tread water, fight (does it hit, does it crit), mine a row of blocks, and say what looks off. For §48, lead it across a lake and ask it to mine something under water; watch it set off, dig and strafe. For §47, watch how it moves: walk with it, stand next to it, talk to it while it works, walk into it, and let it craft at a table (nothing should be left in the grid). Things from §45 worth trying first: put it in a boat and ask it to sail somewhere; give it a spear and spar; ask it to stay under water.
6. Measure the models you have, with Andy-4-micro for comparison: `ollama pull sweaterdog/andy-4:micro-q8_0`, then `npm run compare-models -- qwen3:4b-instruct qwen3:1.7b sweaterdog/andy-4:micro-q8_0`.
7. For good training data: `npm run record -- --server localhost:25565 --level advanced`, join `localhost:25566`, play, say `goal: ...` in chat (TRAINING.md). Then `npm run analyze-motion`.
8. For fights (§50): record a few with a friend on the test server the same way, or with Replay Mod on other servers and `npm run record -- --replay "<file>.mcpr"`. Then `npm run analyze-pvp`, and `npm run set -- behavior.pvpProfile data/training/motion/pvp.json`.

**After that:**
- Watch real play and tune prompts from the real logs. Since §59 it has run on Mojang's own 26.1 server and with the real model, but only on the cloud machine: not yet a long session on the user's PC.
- Then the friend's server: FastLogin (SETUP 6D) or the Bedrock fallback.

**Open questions:**
- How much faster decisions are with the compact prompt on the 1660 Super. Expect roughly 4–8 s when cached, but that's unmeasured.
- Whether chat replies evict the decision prompt from Ollama's cache. The doctor checks this.
- How well a 4B model keeps to the goal tree and the JSON format in real play.

**Working rules:**
- Develop on branch `claude/confident-meitner-1ita5a`, commit and push; no PRs unless asked.
- The user's machine is Windows (Command Prompt).
- Keep CLAUDE.md, this file and the user docs up to date when things change.
