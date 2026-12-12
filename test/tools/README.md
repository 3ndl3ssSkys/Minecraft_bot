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
| `test-server.js` | A throwaway local server (flying-squid): superflat world, everyone is op. |
| `test-player.js` | A second player, "Tester", with modes `idle`, `sneak`, `dig` and `chat`. |
| `harness.js` | Drives the real Agent through the scenarios `typing`, `sight`, `hearing`, `nametags`, `fall` (`LEVEL=mediocre` etc.) and `startle`. |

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
- **Teleport timing:** `/tp` lands a moment late, so scripts that depend on positions should wait after teleporting.
