# Test tools

Unit tests run without Minecraft or Ollama:

```bash
npm test
```

These tools are for **live** checks against a local test server.

| File | What it is |
| --- | --- |
| `mock-ollama.js` | A stand-in for Ollama. It replays decisions from a JSON script (entries may carry `goal`, `subgoal`, `goalStatus`), gives canned chat answers, a fixed plan for the planner, and fight check-ins that stop when the opponent said sorry. It returns realistic timing fields and logs every prompt to `mock-ollama.log`. `DELAY_MS` makes it slow. |
| `mock-ollama.js` as the Claude API | The same stand-in also answers `POST /v1/messages` and `GET /v1/models/<id>`: set `"llm": { "provider": "anthropic", "url": "http://localhost:11499", "apiKey": "mock-key", "model": "claude-haiku-5-5" }`. It reports the system prompt as read from the cache after the first time. Nothing reaches the real API. |
| `test-server.js` | A throwaway local server (flying-squid): superflat world, everyone is op. A third argument `stone` puts 30 blocks of stone under the grass (`node test/tools/test-server.js 25565 1.16.5 stone`; the ground is then at y 32). |
| `test-player.js` | A second player, "Tester", with modes `idle`, `sneak`, `dig`, `chat`, `chase` and `say` (`LINES="yo|@walk 20|1v1 me"`, `GAP` in ms between lines). |
| `harness.js` | Drives the real Agent through the scenarios `typing`, `sight`, `hearing`, `nametags`, `fall` (`LEVEL=mediocre` etc.), `startle`, `place`, `craft`, `flee`, `hide` (`METHOD=burrow` etc.), `scaffold` (`CASE=`), `stations`, `camera`, `dig`, `mind` (`LEVEL=`), `mine` (`WAY=`, `LAYOUT=`, `ORE=`, `MINUTES=`, `COUNT=`, `BACK=1`, `TIMES=1`, `TRAPDOORS=1`), `cave` (server with `stone`; `WATER=wade\|dive\|none`, `DROP=1`, `LEAD=1` leads a second player out, `CTRACE=1` prints every tick) and `zoo` (`MOBS=zombie,cow`, `WAIT=90`). Tick-by-tick traces: `HTRACE=1` (hide), `FTRACE=1` (flee), `TRACE=<label>` / `TRACE2=<label>` (camera). |
| `cave.js` | The cave both `harness.js cave` and `vanilla.js cave` dig: stairs, a corner, a ladder shaft, water in the floor, a room. |
| `vanilla.js` | The real Agent on Mojang's own server, checked against the server's data instead of the bot's word: chests, signs, crafting, furnace, bed, cave, swimming, doors, fights, hunting animals that run (`hunt`), hiding, farming, riding, portal, enchanting, brewing, trading, leading someone out. See below. |

## Running a scenario

1. Install the test server (it is not a dependency of the bot):
   ```bash
   npm install --no-save flying-squid@1.12.0
   ```
2. Write a config that points at the test server, e.g. `test-config.json`:
   ```json
   { "server": { "host": "localhost", "port": 25599, "username": "Typer", "version": "1.16.5", "reconnect": false },
     "llm": { "url": "http://localhost:11499/api/chat" }, "learning": { "file": "test-brain.json" } }
   ```
3. Start these, each in its own terminal, in this order:
   ```bash
   node test/tools/test-server.js 1.16.5 25599
   ```
   ```bash
   node test/tools/mock-ollama.js
   ```
   ```bash
   node test/tools/harness.js nametags test-config.json
   ```
   Then, about 5 seconds after the harness starts:
   ```bash
   node test/tools/test-player.js 25599 1.16.5 idle
   ```

To run the whole bot with scripted decisions instead:

```bash
node test/tools/mock-ollama.js my-script.json
```
```bash
node index.js test-config.json
```

Here `my-script.json` is a list of actions like `[{ "name": "mineBlock", "args": { "blockType": "dirt", "count": 2 } }]`.

## Expected results (as of the last run)

| Scenario | Result |
| --- | --- |
| typing | Walking at ~5.6 blocks/s, then a ~6 s plateau while a long message is typed, then it continues. |
| sight | Seen in the open → "last seen" right after the wall goes up → not perceived after 20 s. |
| hearing | After the Tester is forgotten, a chest opening behind the wall → suspicion "high" and an investigation at that spot. If the Tester was just seen going behind the wall, it stays low (known players damp suspicion). |
| nametags | Identified in the open → "name tag through wall" while standing → "last seen" then gone when sneaking → not perceived when invisible. |
| fall | Teleported 25 blocks up with slime blocks: Mediocre places a slime block on the landing spot and bounces (no damage); Beginner just falls. flying-squid deals no fall damage, so health always stays 20. |
| startle | Punched from behind: Beginner turns roughly toward the Tester (~70° off) and looks around; Advanced and Impossible face the Tester within 0.2 s. A serious hit puts the sword in hand. |
| flee | Chased by the Tester (walked by `/tp`, 4 blocks a second): 18–20 s, 76–84 blocks, all of it in one direction, the chaser 16 blocks behind. The old retreat: 58 blocks, direction of travel turned 323°. |
| hide | On a dirt platform with 24 dirt: burrow 4.8 s, box 5.6 s, wall 6.7 s, tree 5.2–5.8 s; shut on all sides, `stayHidden`, then `comeOut` with its blocks back. |
| scaffold | A 4-high wall in the way: no blocks 11.6 s (digs), spare blocks 3.0 s (places 4), saved blocks 10.6 s (places none), saved but hunted 2.5 s (places 3). |
| stations | Its own table and a furnace it passed are remembered; from 44 blocks away it walks back to the table instead of making another. The craft itself fails here (no table windows). |
| camera | A straight walk, a walk with a corner, digging six blocks, standing: degrees turned, separate movements, quick reversals, ticks over 25°. |
| dig | On the `stone` test world: `mineBlock stone` fails (it is buried, nothing in sight), `stripMine stone` digs down and comes back with cobblestone (6 in 28.6 s). Crafting the pickaxe after it fails here (no table windows). |
| mind | On the `stone` test world, level Advanced. A hand-built monster room, iron ore beside the route, a pit with lava at the end of it, a stone block with lava behind it. Standing 2.5 s after joining: the monster room named, the ore noticed. Walking 11 blocks at 3.1 blocks/s: "Careful: a 9-block drop into lava" while moving. The ore taken as a chance (`Mined 1/1 iron_ore`). The stone left alone: `mineBlock` fails with the reason and what to do instead. Lava poured at its feet: refused. Then `mind.hardcore on`: risk 0.5 → 0.15, drops it walks off 4 → 3, dying on purpose refused, a death (the event played in) recorded as run 1 failed after 37 minutes, run 2 begun after the respawn. `LEVEL=beginning` shows what a Beginner doesn't know. |
| mine | On the `stone` test world with an iron pickaxe, one `stripMine` call with the pattern asked for: staircase 9 levels in 24 s; spiral 9 levels (two steps, a turn); 2x1 shaft 11 levels then tunnel in 42 s, `BACK=1` up from y 21 to y 30 in 6.5 s; branch 65 blocks in 80 s; poke 44–57 blocks in 60 s; crawl (level `master`, `TRAPDOORS=1`) 35 blocks of 1x1 tunnel in 47 s. `TIMES=1` logs every dig (gap, on the ground or not, the game's dig time). |
| zoo | Ten creatures summoned in a row in front of the bot, for looking at them in the viewer. flying-squid puts summoned creatures a few blocks up in the air and they don't move. |

## flying-squid quirks (what it can't test)

flying-squid is a partial server, so some things need a real server.

- **Player visibility:** a player only sees players who join **after** them. Start the Tester after the bot.
- **The superflat world is 3 blocks deep** (top block at y = 4): water can be made with `/setblock x y z water` (block names, not numbers), but a real dive can't be tested.
- **No PvP damage, no item tossing:** fights run, but outcomes, gifts and hand-overs can't be tested.
- **No sneak or invisibility metadata, and no block-break world events or sounds.** The harness plays the vanilla packets itself where needed.
- **On 1.21.4:**
  - `/tp` crashes the connection;
  - other players' entities are never sent;
  - inventories get corrupted when items move between slots;
  - `/give` of the same item twice concatenates counts as text ("64" + "64" = 6464).
  
  Use 1.16.5 for live tests unless you specifically need 1.21 items (mace, wind charges); `/give` and block placement do work on 1.21.4.
- **Item counts are text:** `/give` keeps the count as a string, so a pickup or a second give appends to it ("16" + 1 = "161"), and over 127 the server throws while placing a block (the item goes, no block appears). `test-server.js` turns counts into numbers.
- **`/summon <mob>` works** (the mob has no AI). **A `/tp` of ~60 blocks** lands outside the loaded chunks: walk there instead.
- **Teleport timing:** `/tp` lands a moment late, so scripts that depend on positions should wait after teleporting.
- **Trapdoors:** it places every trapdoor the same way whatever half of the block was clicked, and doesn't open them. The `mine` scenario's `TRAPDOORS=1` puts the block state a vanilla server would give in with `/setblock` (lower half, facing by the clicked face, open after a click).

## Checking against the real server

flying-squid opens no containers and corrects no moves, so chests, crafting, beds and movement need the real thing:

```bash
node test/tools/vanilla.js --jar C:\path\to\server.jar --eula
```

- The jar is Mojang's `server.jar` (minecraft.net/download/server). `--eula` writes `eula=true`, which means you accept their EULA. It needs the Java version that release asks for (26.1: Java 25).
- It makes its own throwaway world in a temporary folder, on port 25590. It never touches your own server or saves.
- `team` (a hunt with a teammate), `runner` (the bot is hunted), `barter` (a trade, a wrong item, someone who never pays), `together` (a cabin planned by chat and built with someone, about four minutes, run it alone), `chatter` (what one chat line and one look at its options cost), `laying` (seconds per block for a 5x5 cabin with everything in its pockets, with the slowest steps), `rooftop` (down off a roof to the last block at its foot).
- `--normal --seed 7` makes a natural world instead of a flat one, for the checks that need terrain: `cavern` (into the deepest cave near by and out again), `light` (what it reads as sky light against the open sky), `alone` (left to itself for `--secs 180`, with `--llm <url>` or without a model).
- `STOOD STILL for up to N s` behind a check means that one piece of work held up the whole bot for that long: a mistake, even when the check passes.
- `--trace` prints where it stood, what it looked at, which keys it held and what the route planner said, five times a second. `--llm-timeout 400000` gives a model on a slow processor time to answer.
- The server jar can also print its own lists (blocks, items, sounds): `java -DbundlerMainClass=net.minecraft.data.Main -jar server.jar --reports`. That is how the sound list and tool rules in `libfixes.js` were checked.
- `--only chest,craft` runs some of the checks, `--list` names them, `--level mediocre` picks the knowledge level, `--verbose` and `--log` show the bot's and the server's lines.
- Every line says what the bot reported, how long it took, and how often the server put the bot back.
