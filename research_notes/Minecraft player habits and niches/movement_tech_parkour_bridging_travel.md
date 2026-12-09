# Movement technique in Minecraft Java 26.1: parkour, bridging, placing while moving, travel and mounts

Read this first (how these notes were made, and how far to trust them):

- **Access.** Only GitHub could be fetched from this session. `mcpk.wiki`, `minecraft.wiki`, its mirrors, `minecraft.net`, `feedback.minecraft.net`, `hypixel.net`, `patchbot.io` and `g-portal.com` did not resolve. The web-search budget for the turn ran out before the last six searches (1.21.11 mount/water changelog, strider and pig speeds, elytra stall numbers, scaffolding/dripleaf/powder snow, clutches, crawling), so those topics are thin and are listed under Gaps.
- **Three grades of source**, marked on every line:
  - **[P] primary, opened in full:** (a) a GitHub mirror of the Minecraft Parkour Wiki physics pages (`Leg0shii/ParkourCalculatorMod/docs/reference/mcpk`, source pages last edited 2021-2026, constants are for 1.8 with 1.9+/1.14/1.15 differences noted); (b) the vanilla 26.1 data pack and item components as mirrored by `misode/mcmeta` (tags `26.1-data`, `26.1-summary`); (c) the bot's own `minecraft-data` 26.1 tables (block collision shapes, entity sizes, attribute defaults) and `prismarine-physics`.
  - **[D] search digest:** a search engine's summary of a page that could not be opened (Minecraft Wiki pages, Hypixel forum threads, guides). Numbers are as the digest gave them; wording may be off.
  - **[C] computed here** from the [P] formulas with a 20-line tick simulation. The simulation reproduces the wiki's 4.317 / 5.612 / 7.127 m/s and 1.295 m/s exactly, and the parkour wiki's 4.32 m longest flat jump to within 0.02 m, so it is trusted to about 0.02 block.
- **Confidence** is given as high / medium / low. "26.1: yes" means confirmed from 26.1 data; "26.1: assumed" means the mechanic has not changed in any changelog seen, but was not confirmed for 26.1.
- **Jump naming.** Parkour players name a jump by the air gap ("4b" = 4 air blocks). The bot's `parkour.js` names it by landing block (`d` = gap + 1). Both are given where it matters. A player's box is 0.6 wide, so the centre has to travel (gap - 0.6) blocks.
- **Bot-value verdicts** (matches / differs / could not verify) are collected at the end of each section under "Bot values".

## Parkour: jump distances, timing, strafing, special blocks, who makes which jump; is sprint-jumping for travel common and does it pay

### Takeaway
A sprint-jump from a run-up of two blocks or more clears a 4-air-block gap on the flat (4.23 max), chained sprint-jumps reach 4.88 (4.94 with 45° strafe), and nothing reaches a 5-block flat gap without Speed, ice or a drop; onto a block one higher the limit is a 3-block gap (4 is impossible). Sprint-jumping for travel is really 27% faster (7.127 vs 5.612 m/s) and costs less hunger per block than plain sprinting on the flat, but with Speed II it is slower than running.

### Cited Findings

Core numbers (1.8 formulas, unchanged in 1.9+ except thresholds; 26.1: assumed; confidence high)
- Base acceleration per tick: walking 0.1, sprinting 0.13, sneaking 0.03; multiplied by 0.2 in the air. Ground friction 0.6 x 0.91 = 0.546 per tick, air 0.91. Sprint-jump adds 0.2 along the facing on the take-off tick. Gravity 0.08, vertical drag 0.98, jump velocity 0.42. [P] — [mcpk mirror: movement formulas](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md)
- Jump height by tick (1.9+): 0.42, 0.7532, 1.0013, 1.1661, 1.2492, **1.2522** (peak, tick 6-7), 1.1768, 1.0244, 0.7967, 0.4952, 0.1213. In 1.8 the peak is 1.2492; the 1.9 change is the momentum threshold going from 0.005 to 0.003. [P] — [mcpk mirror: tiers](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md)
- Jump duration (ticks from jumping to landing): flat 12, +0.5 block 10, +1 block 9, under a 3-block ceiling 11, under a 2-block ceiling 3, under a trapdoor ceiling (1.8125) 2. Holding jump re-jumps after a 10-tick cooldown unless the key was released. [P] — [mcpk mirror: movement formulas](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md)
- Max ground speeds: walking 0.215 b/tick, sprinting 0.280 b/tick; Speed adds 20% per level, Slowness removes 15% per level, on ground only (they multiply, not add). Past Slowness VII the player cannot move. [P] — [mcpk mirror: status effects](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md)
- Longest jump per height class with flat momentum, 45° strafe and the best angle (centre travel): +1.17 to +1.25: 2.686 m; +1.02 to +1.17: 3.021; **+0.79 to +1.02 (a normal "+1"): 3.352**; +0.48 to +0.79: 3.679; +0.11 to +0.48: 4.002; **flat (-0.34 to +0.10): 4.3227**; -0.34 to -0.86: 4.640; **-0.86 to -1.45 (a 1-block drop): 4.955**; -1.45 to -2.10: 5.268; -2.10 to -2.81 : 5.578. Add 0.6 for the air gap. Distance formula for a gap of dx by dz blocks: sqrt(max(0, dx-0.6)^2 + max(0, dz-0.6)^2). [P] — [mcpk mirror: longest jumps](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md)
- Jumps of different height can be equally hard: +0.5 and +0.75 of the same length are the same jump, because the player is at 0.7532 on that tick either way. [P] — [mcpk mirror: tiers](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md)

Max air gap by how the jump is started (computed here; confidence high for the model, see header)

| Landing height | Standing walk-jump | Standing sprint-jump | Walking run-up | Sprint run-up, no jump before | After chained sprint-jumps | Same with 45° strafe |
| --- | --- | --- | --- | --- | --- | --- |
| +1 block | 1.59 | 2.73 | 2.09 | 3.37 | 3.93 | 3.98 |
| +0.5 | 1.74 | 2.97 | 2.27 | 3.66 | 4.25 | 4.30 |
| flat | 2.06 | 3.48 | 2.64 | **4.23** | **4.88** | 4.94 |
| -1 block | 2.39 | 3.99 | 3.02 | 4.80 | 5.49 | 5.57 |
| -2 blocks | 2.75 | 4.51 | 3.41 | 5.37 | 6.10 | 6.19 |
| -3 blocks | 3.12 | 5.04 | 3.81 | 5.94 | 6.71 | 6.80 |

- [C] from — [mcpk mirror: movement formulas](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md). Gaps are edge to edge, jumping from the last possible point (centre 0.3 past the edge) and landing with the centre 0.3 short of the far edge, so real attempts lose up to 0.3-0.6.
- Run-up length barely matters after the first block: sprinting from rest, a jump after 0.32 m of run already clears 4.00, after 0.81 m 4.16, after 1.9 m 4.22 (limit 4.23). [C] from the same formulas.
- "1bm" (one block of run-up) 4b is "easily" done with force momentum (jump without sprint, press sprint 1 tick later, keep jump held); 1bm 3+1 and 1bm 4b are possible "with only running from the back" with tick-exact timing. [P] — [mcpk mirror: timings](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/06-timings-momentum-glitches.md)
- Guides agree that the 4-block jump is the hard standard jump of parkour maps and needs full sprint plus momentum (a jump before, or a run-up); a 5-block jump is "theoretically confirmed", "nearly pixel-perfect", recreated by few; anything longer needs ice, head-hitting or Punch bows. [D] — [Sportskeeda: 4-block jump](https://www.sportskeeda.com/minecraft/how-4-block-jump-minecraft-parkour); [Sportskeeda: 5-block jump](https://www.sportskeeda.com/minecraft/how-5-block-jump-minecraft-parkour). Medium confidence.
- A wiki mirror says the longest jump without effects or ice is "5 blocks by just sprinting". [D] — [Minecraft Wiki mirror: Jump](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Jump); contradicted by the parkour wiki's 4.3227 m flat limit (a 4.92-block gap) — [mcpk mirror](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md). The wiki figure probably counts a head-hitter or a drop; unresolved.
- Sprint timing is lenient: pressing sprint 1-2 ticks after jumping still makes a 4-block jump; a low ceiling shortens each jump but hitting the head gives momentum. [D] — [minr.org parkour guide](https://forums.minr.org/threads/bahnarlis-guide-to-parkour-on-minr.6236/). Medium.

45° strafe (specialist)
- Forward-only input is scaled by 0.98, strafing by 1.0, so turning 45° one way and strafing the other is 1/0.98 = about 2% faster. The turn must take less than a tick and be within about ±11.5°. Some jumps need it (1bm 4.375b). Sneaking diagonally is 0.98 x sqrt(2), about 41% faster than sneaking straight, "used for no-momentum jumps, and for bridging". [P] — [mcpk mirror: 45 strafe](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md)
- Rotation is copied once a tick at an uncontrollable moment (the "turn tick"), so smooth-turn jumps are partly luck; one mouse pixel is 0.15° at default sensitivity (300 px for 45°). [P] — [mcpk mirror: angles and mouse](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/02-angles-and-mouse.md)

Collisions, neos, head hitters, glitches
- Movement is resolved Y, then X, then Z each tick; a player can still jump one tick after running off an edge (why head-hitter timing works). Since 1.14 the horizontal order depends on which speed is larger, so corner-cutting jumps differ from 1.8. [P] — [mcpk mirror: collisions](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/03-collisions-and-stepping.md)
- Hitting a wall cancels momentum on that axis and stops sprinting. [P] — [mcpk mirror: movement formulas](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md)
- Neo (jumping around the end of a wall): a north-south neo equals a straight jump 1.2 longer and one height class harder; a triple neo equals a "4.2 + 0.25" jump; a 2bm triple neo is only possible facing east-west. [P] — [mcpk mirror: collisions](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/03-collisions-and-stepping.md)
- Head-hitter momentum: under a 2-block ceiling press jump every 3 ticks; with a trapdoor ceiling every 2 ticks (10 presses a second). Timings are named by tick: jam (0t), hh (1t), pessi hh, burst (sneak to the edge, release, jump 1 tick later; with 45° sneak a no-momentum 3+1 becomes possible). [P] — [mcpk mirror: timings](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/06-timings-momentum-glitches.md)
- Blips (landing above floor level at the end of a jump) and jump-cancels (staying at floor level at the start) come from step-assist being applied at the start and end of vertical motion. [P] — [mcpk mirror: stepping](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/03-collisions-and-stepping.md). Anvil/chest box manipulation was patched in 1.9. [P] — [mcpk mirror: glitches](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/06-timings-momentum-glitches.md)

Special blocks
- Slipperiness: default 0.6, slime 0.8, ice and packed ice 0.98, blue ice 0.989 (1.13+). Ground speed kept per tick is 0.91 x S; acceleration scales with (0.6/S)^3. Since 1.15 it is read 0.5 below the feet, not 1.0. [P] — [mcpk mirror: blocks and friction](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/04-blocks-and-friction.md)
- Soul sand multiplies horizontal velocity by 0.4 at the end of each tick; since 1.15 only on the inner surface (the outer 0.3 rim acts as a normal block), and also when standing less than 0.5 above it (through a slab or carpet). [P] — same page.
- Cobweb: horizontal speed 0.03185 b/tick sprinting on the ground (0.64 m/s), 0.00637 in the air; a jump reaches 0.021; falling is 0.00392 b/tick. One can stand next to a web if no more than 0.001 inside it. [P] — same page.
- Ladders and vines: climbing 0.1176 b/tick (2.35 m/s) when pushing into them; horizontal speed capped at 0.15 b/tick; fall speed capped at 0.15 b/tick (3 m/s); sneaking holds position. Ladder jumps: sneak at the end of the jump to catch it. 1.9 made the ladder 3 px thick; since 1.14 holding jump also climbs. [P] — same page; descent about 3 blocks/s confirmed [D] — [Minecraft Wiki mirror: Ladder](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Ladder)
- Slime bounces a falling player (velocity reversed) unless sneaking. [P] — [mcpk mirror: glitches](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/06-timings-momentum-glitches.md)
- Honey: jump height cut by about 85% (to about 3/16 block), also through blocks of half height or less on top; sliding down its side is slow and removes fall damage; slabs and stairs can still be walked up. [D] — [PC Gamer on honey blocks](https://pcgamer.com/minecrafts-new-honey-blocks-are-somehow-perfect-for-parkour); [MC-269734](https://bugs.mojang.com/browse/MC-269734). Medium.
- 26.1 collision heights (from the 26.1 block shape table): fences, walls and closed fence gates 1.5; trapdoor 0.1875 (lying) ; carpet 0.0625; slab 0.5; bed 0.5625; soul sand and mud 0.875; honey block 0.9375 (and inset 1 px); dirt path and farmland 0.9375; chest/ender chest/copper chest 0.875 (inset 1 px); enchanting table 0.75; end portal frame 0.8125; ladder 0.1875 thick. [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 `blockCollisionShapes`); 1.8 values agree — [mcpk mirror: blocks](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/04-blocks-and-friction.md)

Sprint-jumping for travel
- Sprint-jumping averages 7.127 m/s against about 5.6 m/s sprinting. [D] — [Minecraft Wiki mirror: Sprint](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Sprint). Reproduced exactly here: 4.276 m per 12-tick jump = 7.127 m/s; sprint 5.612; walk 4.317. [C]
- Exhaustion: sprinting 0.1 per metre, a jump 0.05, a jump while sprinting 0.2. Sprint-jumping is "a more hunger-efficient method of transportation on even ground than standard sprinting", because exhaustion for distance is only counted on the ground; it is best for flat or downhill travel, and uphill it "may be better not to sprint at all". [D] — [Minecraft Wiki: Hunger management](https://minecraft.wiki/w/Tutorial%3AHunger_management). High (two digests agree).
- Sprinting is impossible at a hunger bar of 6 or less, or with Blindness. [D] — [Minecraft Wiki mirror: Sprint](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Sprint)
- Speed does not affect airborne movement, so "for Speed II, [it is] generally slower to sprint-jump than to run"; with Slowness sprint-jumping gains. [P] — [mcpk mirror: status effects](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md). Computed: no effect 5.61 run vs 7.13 hop; Speed I 6.73 vs 7.39; Speed II 7.86 vs 7.64. [C]

### Inferences
- Per block on the flat, sprint-jumping costs about 0.2 / 4.28 = 0.047 exhaustion against 0.1 for sprinting: roughly half the hunger at 127% of the speed. The common belief that hopping "burns food" is true per second of jumping in place, not per block travelled.
- One hop only pays 0.26 m over plain sprinting (3.63 m in the first 12 ticks vs 3.37 m); the gain builds from the second hop. On a 6-block stretch the saving is about 0.1 s, so a minimum stretch length is sensible.
- Skill ladder (judgement, built from the margins above and the guides; no measured success rates exist in any source found):
  - **Beginner:** 1-gap and 2-gap walking or sprint jumps with a long run-up; +1 over a 1-gap; jumps early and loses 0.3-0.5 of reach; avoids fences, slabs and ladders.
  - **Average survival player:** 3-gap sprint jumps reliably (0.6 to 1.2 blocks of slack), 2-gap +1, sometimes the 4-gap (0.23 slack from a run-up, so it needs an edge take-off); sprint-jumps along roads; catches ladders by walking into them.
  - **Practised:** 4-gap reliably using a hop before the edge (0.9 slack), 3-gap +1 (0.37 slack from a run-up), diagonals, slab/fence/soul-sand heights, ladder catches with sneak, head-hitter rhythm in 2-high tunnels.
  - **Parkour specialist:** tick-named timings (hh, force momentum, burst), 45° strafe, neos up to triple, backward momentum, 1bm 4b, blips.
- A quad neo would equal a "5.2 + 0.25" straight jump (4.6 m of travel against a 4.00 m limit for that height class), so it is not possible with ordinary flat momentum. (Derived from the neo rule above; not stated by the source.)
- Carpet on a fence: the carpet's top is 1.0625 above the fence's base, under the 1.2522 jump, while the bare fence's 1.5 is over it; from a bottom slab (0.5) a jump reaches 1.75, enough for a 1.5-high fence or wall. From an enchanting table (0.75) the block one higher is a 1.25 rise: only possible in 1.9+ and only at the very peak, so effectively only to the adjacent block. From farmland/path (0.9375) a +1 block is a 1.0625 rise, one class harder than a normal +1 (reach 3.02 instead of 3.35).

### Bot values
- **Flat sprint reach "tops out at 4" (landing block 4 away = a 3-air-block gap), 4-gap only with head-hitter momentum (`tierChance`): differs.** Vanilla allows a 4-gap from a sprint run-up of about two blocks (reach 3.63 m vs 3.40 needed) and up to 4.88 after a hop. The bot's own take-off point (0.12 past the edge instead of 0.30) leaves it 0.05 of slack, which is why its physics test stopped at 3. For levels 4-6 the classic 4-block jump should be possible with a hop before the edge, without any ceiling.
- **Top tier "6 block jumps" (a 5-gap): matches** in effect: the formula gives 0 on the flat and needs a drop or a Speed potion; vanilla's flat limit is a 4.94 gap, and 5.5 with a 1-block drop.
- **Jumps onto a higher block, longest `upD` 4 (a 3-gap +1): matches** (limit 3.37 from a run-up, 3.98 with momentum; a 4-gap +1 is impossible). Only one block of height: matches (1.2522).
- **Walking jumps reach 3 (a 2-gap): matches** (limit 2.64).
- **A drop adds 1.0 to sprint reach: differs slightly** (real: about +0.57 for the first block, +0.57 for the next). It cancels against the flat reach being 1 too low for a 1-block drop.
- **Run-up penalty 0.4 per missing block under 3: differs.** Real loss: nothing beyond about 1 block of run-up, 0.75 block for a standing sprint-jump (which still clears a 3.48 gap). A human needs the run-up to time the jump, so the penalty is defensible as skill, not physics.
- **Diagonal distance `k*sqrt(2) - 0.6`: matches** the parkour wiki's formula within 0.07 block for k = 2 to 4.
- **Sprint-jump travel "7.1 vs 5.6 m/s": matches** (7.127 / 5.612). **Hunger cost: matches** the wiki numbers (0.2 per sprint-jump, 0.1 per sprinted metre), and the conclusion is in the bot's favour: hopping is cheaper per block.
- **Sprint-jumping only with food above 6: matches** the sprint rule.
- **"From parkour level 3 up, chosen per stretch, 6 straight nodes or 4 in a hurry": could not verify** (a habit, no data found). The numbers above support a minimum length. **Missing case: differs** — `motion.js` does not look at the Speed effect; with Speed II hopping is slower than running (7.64 vs 7.86 m/s) and should be skipped; with Speed I the gain shrinks to 10%.
- **`prismarine-physics` constants** (gravity 0.08, jump 0.42, air accel 0.02, sprint +30%, sneak 0.3, step 0.6, ladder cap 0.15, ladder climb 0.2 before gravity and drag = 0.1176, soul sand 0.4, 10-tick jump cooldown): **match** the parkour wiki. Honey factors (0.4 speed, 0.4 jump): could not verify.

### Gaps
- No measured success rates by skill level exist in anything found; the ladder above is judgement.
- No survey of how many ordinary players sprint-jump while travelling (the Reddit search returned nothing usable).
- Ice + trapdoor tunnel speeds, and slime/honey/bed bounce heights, were not found.
- Whether any jump physics changed between 1.21 and 26.1: no changelog seen says so, but the 26.1 changelog could not be opened.

## Bridging: methods, blocks per second, who uses which; how ordinary survival players cross a gap

### Takeaway
Safe sneak-bridging runs at 1.3 m/s straight and 1.8 m/s diagonally; the click-timed PvP methods run at 2.9 to 4.5 blocks/s, which is the backward walking speed (4.317 m/s) as a ceiling; only jump-based telly bridging goes faster. All speed figures are forum self-reports from 1.8.9 servers, and nothing found says how they behave in 26.1.

### Cited Findings
- Sneaking speed is about 1.3 m/s, and 1.8 m/s when two movement keys are held (diagonal). [D] — [Minecraft Wiki: Sneak](https://minecraft.wiki/w/Sneak). Computed 1.295 and 1.832 m/s. [C]. Sneaking never walks off an edge. [P] — [ParkourCalculatorMod glossary](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/CONTEXT.md)
- Mojang's own article calls the ninja technique "the easiest way to speed bridge": it relies on crouching stopping the fall at the edge; test it by crouching toward an edge. [D] — [minecraft.net: How to speed bridge](https://www.minecraft.net/en-us/article/how-speed-bridge-)
- Ninja/speed bridging: walk backwards, un-sneak and re-sneak briefly at each edge instead of holding sneak. Breezily: constantly walking backward, no sneaking. Angle bridging: no crouch, "the tiniest bit risky". Telly: "one of the most challenging bridging methods currently possible ... without extra modifications". [D] — [Sportskeeda: speed bridge](https://sportskeeda.com/minecraft/how-speed-bridge-minecraft); [Diamond Lobby](https://diamondlobby.com/minecraft/how-to-speed-bridge-in-minecraft/); [Badlion blog](https://www.badlion.net/minecraft-blog/how-speed-bridge-minecraft). Medium.
- Self-timed speeds (one forum poster's list): god bridge 4.52 blocks/s, derp 4.38, moonwalk 4.29, bleeple 3.77, breezily 3.39, double ninja 3.07, ninja 2.87; andromeda excluded as "too fast and nearly impossible to measure". [D] — [Hypixel forums: Bridge Speed Comparison](https://hypixel.net/threads/bridge-speed-comparison.1627413/). Low to medium (years old, personal timing, 1.8.9).
- Telly: "5-6 blocks per second" for a normal telly; another thread reports 50 blocks in 10.2 s (4.9 blocks/s). [D] — [Hypixel forums: How fast is telly bridging?](https://hypixel.net/threads/how-fast-is-telly-bridging.4173378/). Low.
- Andromeda uses 2 blocks per block of distance. Clicks: speed bridging about 3-4 clicks/s, breezily 2-3. A claim of 15 blocks/s for another method has no evidence. Posters disagree on what is fastest ("God Bridging is not the fastest"). [D] — [Hypixel forums: methods and ratings](https://hypixel.net/threads/bridging-methods-i-know-and-their-ratings-includes-cps-required-tips-on-mouses.4627584/); [Hypixel forums: God bridging is not the fastest](https://hypixel.net/threads/god-bridging-is-not-the-fastest-bridging-method.2609190/)
- Client mods that automate god and telly bridging exist for 1.21.1 to 1.21.11, which shows both still function on current versions; nothing found describes doing them by hand there. [D] — [CurseForge: God Bridge mod](https://www.curseforge.com/minecraft/mc-mods/god-bridge-mod)
- A quick-bridging method "is used by speedrunners and content creators". [D] — [PCGamesN](https://www.pcgamesn.com/minecraft/bridge)

### Inferences
- Methods that never sneak (breezily, moonwalk, god bridge) are bounded by backward/sideways walking at 4.317 m/s; the reported 4.3-4.5 blocks/s sit exactly there. Sprinting is forward-only, so only telly (sprint-jump forward, turn, place) can exceed it.
- Who uses which (judgement): ordinary survival players sneak at the edge, look down at the far side of the block under them and place (about 1 block/s with pauses, 1.3-1.8 at best); PvP minigame regulars ninja/speed-bridge (about 3 blocks/s); bridging specialists breezily, moonwalk, god bridge, telly. Nobody uses the fast methods over a ravine in survival unless they already play Bedwars: a mistake costs the items.
- In time alone, one sneak-bridged block costs 0.55-0.77 s, the same as walking 2.4 to 3.3 blocks.
- No source found describes how survival players choose between bridging, pillaring down and up, or walking round a ravine; from play experience: short gaps (up to about 6) are bridged sneaking, wide ravines are walked round or crossed where they narrow, and a water bucket or digging steps is used to go down.

### Bot values
- **"Placing a block to cross counts like six walking steps" (`placeCost` 6): differs** from pure time (about 3 steps for careful sneak-bridging) but is defensible as a preference: the extra 3 stand for the blocks spent and the risk. Could not verify as a habit.
- **`bridge` action (sneak forward 450 ms, look at the far face of the block underfoot, place, step, all sneaking): matches** the safe method Mojang describes, and its pace (about 1 block/s) matches a careful player. A practised bot level could hold a diagonal for 1.8 m/s.
- **Placements mid-jump capped at 0.7 s: could not verify as a game value** (it is a wait limit). For scale: a block can go under the feet while they are at least 1.0 up, ticks 3 to 8 of the jump (0.3 s wide), and a pillar cycle is 0.5 s; 0.7 s is longer than a whole cycle, so the cap never cuts a correct placement short.

### Gaps
- No blocks-per-second figure for plain sneak-bridging from any source (only the speed bound).
- Whether god/telly/moonwalk timings differ between 1.8.9 and 26.1 (placement rate, server checks): not found.
- "Stair-casing up" and "jump-bridging" speeds: nothing found.

## Towering and digging: pillar jumping, staircases, water elevators, scaffolding, ladders, vines, bubble columns, dripleaves, powder snow

### Takeaway
Pillar jumping averages 2 blocks/s, a ladder 2.35 up and 3 down, a soul-sand bubble column about 11 up and a magma column 4.9 down; scaffolding, twisting and weeping vines and cave vines all count as climbable in 26.1.

### Cited Findings
- Jumping "including climbing slopes and pillar jumping" averages 2.0 m/s; pillar jumping is also called nerd-poling. [D] — [Minecraft Wiki mirror: Transportation](https://fandom.reallyaweso.me/minecraft/wiki/Transportation). Medium.
- Ladder: 2.35 m/s up (0.1176 b/tick), about 3 m/s down, sneak to hold. [P] — [mcpk mirror: ladders](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/04-blocks-and-friction.md); [D] — [Craftdex: the ladder](https://craftdex.net/articles/the-ladder-and-vertical-climbing)
- Bubble columns, Java: about 11 blocks/s up (soul sand), 4.9 blocks/s down (magma). The column forms 20 ticks after the block is placed and ends 5 ticks after it is removed. [D] — [Minecraft Wiki mirror: Bubble Column](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Bubbles). High.
- Climbable blocks in 26.1: ladder, vine, scaffolding, weeping vines (+plant), twisting vines (+plant), cave vines (+plant). Blocks that reset fall distance: all climbables, sweet berry bush, cobweb. [P] — [26.1 tag: climbable](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/climbable.json); [26.1 tag: fall_damage_resetting](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/fall_damage_resetting.json)
- Leather armour pieces (boots, leggings, chestplate, helmet, leather horse armour) are the freeze-immune wearables in 26.1. Only rabbits, endermites, silverfish and foxes walk on powder snow by nature. [P] — [26.1 tag: freeze_immune_wearables](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/freeze_immune_wearables.json); [26.1 tag: powder_snow_walkable_mobs](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/powder_snow_walkable_mobs.json)
- 26.1 shapes: scaffolding has a full-height frame (top at 1.0) and no solid floor in the table; big dripleaf's leaf is a thin plate at 0.6875-0.9375 (or tilted, 0.8125); powder snow, vines, twisting vines and cave vines have no collision. [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 `blockCollisionShapes`)

### Inferences
- Pillar cycle: the feet are at least 1.0 above the old block from tick 3 to tick 8 of a jump, the player lands on the new block around tick 10, and the 10-tick jump cooldown lets a held jump key go again at once: 0.5 s per block, which is the wiki's 2 m/s.
- For any tower above about 10 blocks, a bubble column (11 m/s) beats ladders (2.35) and pillaring (2.0) by about five times; a ladder beats pillaring only slightly but costs no blocks to reuse.

### Gaps
- Scaffolding climb and descent speeds, the 6-block overhang rule, dripleaf tilt timing, twisting-vine climb speed, walking on powder snow with leather boots, and "never dig straight down" as a habit: the searches for these did not run (budget). From memory, unverified: scaffolding climbs with jump and descends with sneak; a big dripleaf tilts after about a second and drops the player; leather boots let a player walk on powder snow and sneaking sinks in.
- Staircase digging rates (depends on tool and block) were not researched.

## Clutches and item movement: water bucket, pearls, wind charges, mace, riptide, elytra, crawling

### Takeaway
What could be confirmed for 26.1: ender pearl cooldown 1.0 s, wind charge cooldown 0.5 s, Riptide launch strength 1.5 / 2.25 / 3.0, Wind Burst knockback 1.2 / 1.75 / 2.2, elytra glide about 10 blocks per block of height and about 33.5 blocks/s under a rocket. Clutch difficulty and crawling could not be researched.

### Cited Findings
- 26.1 use cooldowns: ender pearl 1.0 s, chorus fruit 1.0 s, wind charge 0.5 s (no other item has one). [P] — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.min.json)
- Ender pearl: 5 damage (2.5 hearts) on landing; projectile gravity 0.03, drag 0.99, terminal 2.97 b/tick. [D] — [Minecraft Wiki mirror: Ender Pearl](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Ender_pearl). The wiki's transportation tutorial covers stasis chambers. [D] — [Minecraft Wiki: Stasis chamber](https://minecraft.wiki/w/Stasis_chamber)
- Wind charge: 10-tick cooldown; fall damage is only counted for the distance fallen below the height where the charge was used. [D] — [Minecraft Wiki mirror: Wind Charge](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Wind_Charge); [Twinfinite](https://twinfinite.net/guides/how-to-get-wind-charge-in-minecraft/). High for the cooldown (also in 26.1 data).
- Wind charge heights (pre-release testing, sources disagree): on the ground about 2 blocks, at the top of a jump about 4, thrown down together with a jump about 8 ("up to nine" elsewhere); horizontally about 8, a dozen with a jump. [D] — [Sportskeeda: 1.21 for parkour](https://www.sportskeeda.com/minecraft/minecraft-1-21-seems-great-update-parkour-lovers). Low.
- Wind Burst (mace) in 26.1: fires after a hit when the attacker has fallen at least 1.5 blocks and is not gliding; an explosion of radius 3.5 with knockback multiplier 1.2 / 1.75 / 2.2 for levels I-III. [P] — [26.1 enchantment: wind_burst](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/wind_burst.json). Launch heights of about 7 / 14 / 21 blocks. [D] — [thespike.gg](https://www.thespike.gg/minecraft/enchantments/what-does-wind-burst-do-minecraft). Low for the heights.
- Riptide in 26.1: spin attack strength 1.5 + 0.75 per level above the first (1.5 / 2.25 / 3.0), max level III. [P] — [26.1 enchantment: riptide](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/riptide.json). Distances: 9 / 15 / 21 blocks in rain or standing in water, 7 / 11 / 15 under water; only usable in water or rain. [D] — [Sportskeeda: how Riptide works](https://www.sportskeeda.com/minecraft/how-riptide-enchantment-works-minecraft). Riptide with elytra reaches "excessive" speeds. [D] — [MC-147173](https://bugs.mojang.com/browse/MC-147173)
- Elytra: best glide about 10.06 blocks forward per block of height (looking at the horizon); a 15° dive gives about 3.73. A rocket accelerates the player to about 33.5 blocks/s along the look direction for about 2.5 s (about 84 blocks per rocket). Only rockets with a firework star hurt. Durability 432 (26.1 data), about 7 minutes of flight. [D] — [minecraftmaps.com elytra calculator](https://www.minecraftmaps.com/tools/elytra-flight-calculator); [Craftdex: rockets and elytra](https://craftdex.net/de/articles/the-firework-rocket-and-elytra-flight); [P] durability — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.min.json). Medium.
- Lunge (spear enchantment, 1.21.11+) in 26.1: a horizontal impulse of 0.458 per level, 4 exhaustion per level, not while riding, gliding or in water. [P] — [26.1 enchantment: lunge](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/lunge.json)
- Sneaking lowers the box to 1.5 blocks since 1.14; there are bug reports about jumping into 1.5-high gaps while sneaking. [D] — [Minecraft Wiki: Sneak](https://minecraft.wiki/w/Sneak)

### Inferences
- A Riptide III launch starts at 3.0 b/tick (60 m/s) and decays; with a rocket's 33.5 m/s as the other reference, riptide-elytra in rain is the fastest player-powered travel, but only in rain or from water.
- Lunge III costs 12 exhaustion (three hunger points) a use, so it is a combat dash, not a travel method.

### Gaps
- Water-bucket, boat, hay, slime, ladder, block and cobweb clutches (timing windows, who can do them), elytra stall and landing rules, crawling (trapdoor/piston/swim entry, speed) and one-block water tunnels: the searches did not run. The bot's own notes give a water-clutch window of about 1.7 ticks for a 20-block fall (`CLAUDE.md`); nothing here checks it.
- Ender pearl throw range and the best angle; pearl-clutch technique.
- Reliable wind charge jump heights for the release version.

## Water travel: boats, ice roads, dolphins, Depth Strider, riptide, swimming versus a boat

### Takeaway
A boat does 8 m/s on water, 40 on ice and 72.7 on blue ice, and the bot's boat constants reproduce all three; unenchanted swimming is far slower, Dolphin's Grace is about 9.8 m/s, and bubble columns sink or launch boats.

### Cited Findings
- Boat top speeds: water 8.0 blocks/s; ice, frosted ice and packed ice 40; blue ice 72.7 (72.73, Java); land 2.0. [D] — [Minecraft Wiki (Fandom): Boat](https://minecraft.fandom.com/wiki/Boat); [Craftdex: boats and ice travel](https://craftdex.net/articles/boats-with-chests-and-ice-travel). High (three digests agree). One Sportskeeda page says 57 on ice; treat as an error. — [Sportskeeda wiki: Boat](https://wiki.sportskeeda.com/minecraft/boat)
- Boats on any ice "can be controlled as easily as if they were in water". [D] — [Minecraft Wiki mirror: Transportation methods](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Tutorial%3ATransportation_methods)
- Boats "either sink instantly (downward bubble column) or fly (upward bubble column)". [D] — [MC-130734](https://bugs.mojang.com/browse/MC-130734). A boat over a soul-sand column can trap and suffocate a player (bug report). [D] — [MC-170366](https://bugs.mojang.com/browse/MC-170366)
- Dolphin's Grace: about 9.8 blocks/s sprint-swimming, granted within 9 blocks of a dolphin; with Depth Strider I / II / III 18.78 / 27.77 / 36.75 blocks/s. Dolphins follow boats but give boats no speed. [D] — [Sportskeeda: Dolphin's Grace](https://sportskeeda.com/minecraft/what-dolphin-s-grace-effect-minecraft). Medium.
- Depth Strider alone: 2.40 / 3.36 / 4.32 blocks/s for levels I-III (level III = land walking speed); normal swimming "about 34% of walking speed". [D] — [Sportskeeda: Depth Strider levels](https://sportskeeda.com/minecraft/different-levels-depth-strider-minecraft). Medium. In 26.1 it adds 1/3 water movement efficiency per level, max III. [P] — [26.1 enchantment: depth_strider](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/depth_strider.json)
- Conduit Power: sources conflict on whether it speeds swimming (one says it rivals Dolphin's Grace, a mod page lists only night vision, water breathing and haste). [D] — [Cyberpost](https://cyberpost.co/what-is-water-speed-in-minecraft/); contradicted by [Modrinth: dolphin essence](https://modrinth.com/mod/dolphin-essence). Unresolved.
- 26.1 boat size 1.375 x 0.5625 (bamboo raft the same). [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 entities)

### Inferences
- The three boat speeds all follow from one rule: +0.04 b/tick while holding forward and a per-tick friction equal to the surface's slipperiness (0.9 on water, 0.98 on ice, 0.989 on blue ice): 0.04/0.1 = 0.4 b/tick = 8 m/s; 0.04/0.02 = 2.0 = 40 m/s; 0.04/0.011 = 3.636 = 72.7 m/s.
- For a lake, a boat (8 m/s) beats unenchanted swimming by a wide margin; the bot's own swim speed (3.9 m/s, the wiki's sprint-swim about 5.6 m/s per `CLAUDE.md`) is half of it or less. A boat is worth placing for anything beyond a few dozen blocks.

### Bot values
- **Boat: friction 0.9, +0.04 per tick, 0.4 b/tick top = 8 m/s (`riding.js boatStep`): matches**; the same constants give the wiki's 40 and 72.7 m/s on ice.
- **"It glides about nine times its speed": matches** (0.9 / 0.1 = 9).
- **`BOAT_HALF` 0.6875, `BOAT_HEIGHT` 0.5625: match** the 26.1 entity size (1.375 x 0.5625).
- **Blue ice "about 72 m/s", ice 40: match.**

### Gaps
- Sprint-swimming speed (the 5.612 m/s figure), boats steered by keys only (turn rate), boats on soul sand as a block, and how players actually cross oceans (boat vs elytra vs Nether route): not found.

## Mounts in 26.1: horses, donkeys, pigs, striders, camels, undead horses, nautilus, happy ghast, minecarts; how the rider controls each

### Takeaway
26.1 data confirms which mobs take a saddle (including nautilus, zombie nautilus, camel husk, zombie and skeleton horse), that horses, zombie horses, mules, donkeys, camels and camel husks now float while ridden, that a nautilus is tamed with pufferfish and a happy ghast wears a harness; speeds and key controls for the new mounts come only from third-party guides.

### Cited Findings
- 26.1 tags. Saddle: horse, skeleton horse, zombie horse, donkey, mule, pig, strider, camel, camel husk, nautilus, zombie nautilus. Harness: happy ghast only. Horse armour: horse and zombie horse. Nautilus armour: nautilus and zombie nautilus. **Float while ridden: horse, zombie horse, mule, donkey, camel, camel husk** (not the skeleton horse). [P] — [26.1 tag: can_equip_saddle](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/can_equip_saddle.json); [26.1 tag: can_float_while_ridden](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/can_float_while_ridden.json); [26.1 tag: can_wear_horse_armor](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/can_wear_horse_armor.json)
- 26.1 foods and taming items: nautilus is tamed with pufferfish (or a pufferfish bucket) and fed fish; zombie horse food is red mushroom; camel cactus; camel husk rabbit's foot; strider warped fungus; pig carrot, potato, beetroot; happy ghast snowball (tempted also by harnesses); horses wheat, sugar, hay, apple, carrot, golden carrot, golden apple. [P] — [26.1 tag: nautilus_taming_items](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/nautilus_taming_items.json); [26.1 tag: zombie_horse_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/zombie_horse_food.json); [26.1 tag: happy_ghast_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/happy_ghast_food.json)
- 26.1 sizes (width x height): horse, mule, skeleton and zombie horse 1.3965 x 1.6; donkey 1.3965 x 1.5; camel and camel husk 1.7 x 2.375; pig 0.9 x 0.9; strider 0.9 x 1.7; nautilus 0.875 x 0.95; happy ghast 4 x 4; minecart 0.98 x 0.7. [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 entities)
- 1.21.11 "Mounts of Mayhem" (9 December 2025): nautilus tamed with pufferfish, then saddled; the rider gets Breath of the Nautilus (air stops running out, does not refill); zombie horses spawn at night ridden by a spear zombie, can be tamed, saddled and armoured, 25 health; "most existing mounts can now swim while being ridden"; camel husks, netherite horse armour and spears added. [D] — [CurseForge blog: Mounts of Mayhem](https://blog.curseforge.com/minecraft-mounts-of-mayhem/); [CurseForge blog: tame a nautilus](https://blog.curseforge.com/how-to-tame-a-nautilus-in-minecraft/); official notes (not opened) — [Mojang: Java 1.21.11](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem). The effect exists in 26.1 (`BreathOfTheNautilus`). [P] — local `minecraft-data` 26.1 effects.
- Nautilus controls and numbers (guides only): movement keys steer in the facing direction, jump dashes forward, holding jump charges a longer dash, shift dismounts; dash about 12 blocks; cooldown 2 s in several guides, 4 s in another (possibly Bedrock); "up to 6.5 m/s"; "slightly slower than a boat" without the dash. [D] — [4netplayers nautilus guide](https://www.4netplayers.com/en/blog/minecraft/minecraft-nautilus-guide/); [Playnews nautilus guide](https://www.playnews.gg/en/guides/minecraft-the-nautilus-the-forgotten-underwater-mount-from-mounts-of-mayhem-5-armors-32-blocks-of-wandering-and-a-4-second-cooldown); [minecraft-guides.com](https://www.minecraft-guides.com/vanilla/mobs/nautilus/). Low to medium; the cooldown conflict is unresolved.
- Happy ghast: a ridden one flies about 3.6 blocks/s level, 1.75 straight up, 3.5 diving (attributed to the Minecraft Wiki, measured in Java); "slower than walking"; Speed potions do nothing; `flying_speed` default 0.05; up to four riders with a harness. One mod page says 3.3 blocks/s. [D] — [space-node happy ghast guide](https://space-node.net/blog/minecraft-happy-ghast-guide-2026); [endgametools](https://endgametools.com/en/minecraft/news/minecraft-happy-ghast); [Modrinth: Better Happy Ghast Controls](https://modrinth.com/mod/better-happy-ghast-controls). Medium for speed.
- Happy ghast in 26.1 data: the harness is an equippable in the body slot allowed only on happy ghasts, can be sheared off; the ghast avoids sweet berry bushes, cactus, wither roses, magma, fire and pointed dripstone; it is immune to fall damage. [P] — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.min.json); [26.1 tag: happy_ghast_avoids](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/happy_ghast_avoids.json)
- Horses: movement speed attribute 0.1125-0.3375 (average 0.225), about 43.17 blocks/s per unit, i.e. about 4.86-14.57 blocks/s; another breakdown gives 4.74-14.23; an older mod page 4.8375-14.5. Jump strength 0.4-1.0: 0.5 clears 1 9/16 blocks, 1.0 clears about 5 1/4 (one guide says 5.9). Health 15-30. A wiki talk page disputes the jump formula and conversion. [D] — [Minecraft Wiki talk: Horse](https://minecraft.wiki/w/Special:TalkPage/Horse); [xgamingserver horse guide](https://xgamingserver.com/blog/minecraft-horse-taming-guide/); [CurseForge: HorseStatsVanilla](https://www.curseforge.com/minecraft/mc-mods/horsestatsvanilla/install). Medium; the three speed ranges differ by 2-3%.
- Donkeys and mules: sources conflict (fixed speed and jump for donkeys, about 7.5 blocks/s for mules in an old mod page; "same system as horses" in a newer one). [D] — [CurseForge: HorseStatsVanilla](https://www.curseforge.com/minecraft/mc-mods/horsestatsvanilla/install). Low.
- Camel dash: about 12 blocks forward and 1 up, cooldown about 2.75 s, cannot sprint right after; holding jump longer charges it. [D] — [mc-mod.net: camel dash](https://www.mc-mod.net/camel-dash-ability-cooldown-explained/). Low (SEO-grade source).
- Minecarts: powered rails push up to 8 blocks/s. [D] — [Sportskeeda wiki: powered rails](https://wiki.sportskeeda.com/minecraft/how-to-make-powered-rails-minecraft). The Minecart Improvements experiment (data pack, since 24w33a) adds a `minecartMaxSpeed` game rule. [D] — [Minecraft Wiki mirror: Minecart Improvements](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Minecart_Experiments)
- A saddled pig: "up to 4.19 m/s" in one source, "slightly over 2 blocks per second" per the wiki's Pig page; flagged as conflicting. [D] — [Minecraft Wiki mirror: Transportation](https://fandom.reallyaweso.me/minecraft/wiki/Transportation). Low.
- Spears while riding (26.1): using a spear does not slow the holder and allows sprinting; the charge needs at least 4.6 m/s relative speed to deal damage, 5.1 for knockback, 11.0 to dismount a rider. [P] — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.min.json)

### Inferences
- The horse conversion 43.17 blocks/s per attribute unit is the player formula: attribute x 0.98 / (1 - 0.546) = 2.1585 b/tick per unit (0.098 / 0.454 gives the player's 0.2158 b/tick walk). The ranges that differ (4.74-14.23, 4.8375-14.5) look like the same range with or without the 0.98 factor or rounding.
- Walking (4.317 m/s) is below the spear's 4.6 m/s damage threshold and sprinting (5.612) is above it: a spear charge on foot only counts while sprinting; an average horse (about 9.7 m/s) passes the knockback line but not the 11.0 dismount line, a fast horse does.
- A happy ghast (3.6 m/s) is slower than walking; it is a flying platform and ferry (four seats, no fall damage), not fast travel.
- Since 1.21.11 a ridden horse, donkey, mule or camel floats: rivers and lakes no longer force a detour or a dismount in 26.1. Skeleton horses are not in the tag (they keep their own under-water behaviour).

### Bot values
- **Horse top speed = attribute x 2.108 b/tick (`steedSpeed`): differs slightly** — the wiki's factor is 2.1585 (43.17 / 20), 2.3% higher. The bot rides a touch under the real top speed, which is the safe side for server checks.
- **`STEED_HALF` 0.7: matches** horses, donkeys, mules and undead horses (width 1.3965). **Differs for camels** (width 1.7, half 0.85, height 2.375): the same regex routes a camel with a horse's footprint.
- **`STEED_HEIGHT` 2.5 ("the horse and the rider's head"): could not verify** (horse 1.6 tall; the rider's seat height was not found).
- **Camel default speed 0.09, horse average 0.225: 0.225 matches**; 0.09 could not verify.
- **"Horse speed 4.8-14.5 m/s, jump 1.25-5 blocks": roughly matches** (4.74-14.57 depending on source; jump about 1.2 to 5.25).
- **Step up 1 block for a horse, ground friction 0.546 in `steedStep`: friction matches** the land formula; the horse's step height could not be verified.
- **Steeds planned over land only (`landStand`): differs from 26.1** in that these mounts can now be ridden across water; not wrong, but a route the game now allows is not used.
- **Dismount with shift: matches** for the nautilus per guides; the general rule and "horses jump by holding and releasing space" could not be verified from an opened source.

### Gaps
- Vanilla happy ghast key controls (does the look direction steer, is there a descend key, does it hold still when a player stands on top): only mod pages came back; the mods exist because vanilla lacks finer control, which suggests look-plus-forward steering with jump to rise. Unverified.
- Strider speed in lava, pig speed with a carrot on a stick, llama caravans and leads, camel walk/sprint speed, skeleton horse changes in 1.21.11, minecart experiment status and default speed in 26.1: not found (searches did not run).
- Which key packets the client sends for each mount in 26.1 (the bot's `player_input` / `vehicle_move` use) was not researched here.

## Sneaking, step-up and auto-jump

### Takeaway
Sneaking is 0.3 of walking speed (1.295 m/s, 1.83 diagonal) with a 1.5-block-tall box, Swift Sneak adds 0.15 per level up to 0.75 in 26.1, the step height attribute is 0.6, and auto-jump has been off by default in Java since 23w03a (1.19.4).

### Cited Findings
- 26.1 attribute defaults: `sneaking_speed` 0.3, `step_height` 0.6, `gravity` 0.08, `jump_strength` 0.42, `safe_fall_distance` 3. [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 attributes)
- Swift Sneak in 26.1: +0.15 sneaking speed, +0.15 per further level, max III, leggings (so 0.45 / 0.60 / 0.75 of walking speed). [P] — [26.1 enchantment: swift_sneak](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/swift_sneak.json); the wiki agrees (75% at III) [D] — [Minecraft Wiki mirror: Swift Sneak](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Swift_Sneak)
- Sneaking is about 1.3 m/s, 1.8 m/s diagonally; since 1.14 it lowers the hitbox to 1.5 blocks. [D] — [Minecraft Wiki: Sneak](https://minecraft.wiki/w/Sneak)
- Step-assist lifts the player over anything up to 0.6 high without a jump (carpets, slabs, beds); it only applies on the ground against a wall. [P] — [mcpk mirror: stepping](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/03-collisions-and-stepping.md)
- Sneaking on an edge does not reset speed, and sneaking prevents walking off block edges. [P] — [mcpk mirror: timings](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/06-timings-momentum-glitches.md)
- Auto-jump: added in 1.10 enabled by default; "now off by default" after snapshot 23w03a. [D] — [PC Gamer](https://pcgamer.com/minecrafts-most-annoying-feature-is-finally-turned-off-in-the-latest-update); [Minecraft Wiki mirror: Jump](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Jump). Medium.
- A sneaking player in a 1.5-high gap: jumping into such a gap while sneaking has open bug reports. [D] — [Minecraft Wiki: Sneak](https://minecraft.wiki/w/Sneak)

### Inferences
- A Java player on a fresh 26.1 install walks into a one-block step and stops; players press jump themselves. A bot that jumps at every step-up (as the pathfinder does) looks like a player with auto-jump off who times it well.
- A 1.5-high opening (under a top slab, a trapdoor ceiling) is passable sneaking but not standing; this is a real route option a careful planner could use.

### Bot values
- **Step-up 0.6 (`natural.js STEP`, `prismarine-physics stepHeight`): matches.**
- **Sneak factor 0.3: matches** (26.1 default). Swift Sneak is not modelled by `prismarine-physics` (fixed 0.3): differs only when the bot wears Swift Sneak leggings.

### Gaps
- Name tag hiding while sneaking and silence on sculk were not re-checked here (the bot's `CLAUDE.md` already records the name-tag rule).
- Crouch-jumping onto 1.5-high things: by the numbers a jump reaches 1.2522, so a 1.5-high fence needs a 0.25+ start (carpet, slab); no source addressed sneak-jumping specifically.

## Collision niches that change routes

### Takeaway
The 26.1 shape table confirms the heights that matter for routing: full-looking blocks that are lower (soul sand, mud, honey, path, farmland, chests, enchanting table), 1.5-high barriers (fences, walls, gates), and a list of things with no collision at all that still slow or hurt.

### Cited Findings
All [P] from the 26.1 block shape table — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 `blockCollisionShapes`); confidence high; 26.1: yes.
- **Lower than a block:** soul sand 0.875; mud 0.875; honey block 0.9375 and 1 px inset on each side; dirt path 0.9375; farmland 0.9375; cactus 0.9375 and inset; chest, ender chest, copper chest 0.875 and inset; copper golem statue 0.875; enchanting table 0.75; end portal frame 0.8125; bed 0.5625; stonecutter 0.5625; campfire 0.4375; sculk sensor and shrieker 0.5; daylight detector 0.375; cake 0.5; slab 0.5; dried ghast 0.625; conduit 0.6875; repeater 0.125; carpets and moss carpets 0.0625; lily pad 0.09375 (1.8: 0.015625); snow layers 0 to 0.875 in steps of 0.125 (one layer has no height).
- **Taller than a block:** fences, walls and closed fence gates 1.5; a vertical piston head up to 1.25.
- **Partial or hollow:** cauldron and composter (rim at 1.0, floor at 0.25 / 0.125); hopper (rim 1.0, bowl 0.6875); lectern (base 0.125, post 0.875); brewing stand (base 0.125, rod 0.875); anvil (full height, narrow); bamboo (a thin full-height post, off-centre); pointed dripstone (a thin post, 0.6875 or 1.0); scaffolding (frame only); big dripleaf (plate at 0.6875-0.9375); bell, grindstone, lantern, chains, iron bars and panes (thin).
- **No collision (walk through):** cobweb, sweet berry bush, powder snow, bubble column, cave vines, glow lichen, vines, twisting vines, small dripleaf, pressure plates, rails, leaf litter, wildflowers, firefly bush, cactus flower, bush, short dry grass, hanging roots, resin clump, a single snow layer.
- Soul sand slows to 0.4 of velocity per tick on its inner surface and through a slab or carpet above it. [P] — [mcpk mirror: soul sand](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/04-blocks-and-friction.md). Cobweb: 0.64 m/s sprinting. [P] — same page.
- Soul Speed in 26.1: adds 0.0405 movement speed (+0.0105 per further level) and full movement efficiency while on soul sand or soul soil (the tag has exactly those two blocks). [P] — [26.1 enchantment: soul_speed](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/soul_speed.json); [26.1 tag: soul_speed_blocks](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/soul_speed_blocks.json)
- Entities are slowed standing on soul sand or on a non-full block such as a slab or carpet directly above soul sand or honey. [D] — [MC-262690](https://bugs.mojang.com/browse/MC-262690)

### Inferences
- What a careful player avoids walking on or through (judgement from the mechanics): soul sand and mud (slow, and the 0.875 height makes the next block a 1.125 rise, still jumpable but a shorter-reach jump), honey (slow, almost no jump), cobweb (near stop), sweet berry bush (slow and damage), powder snow (sinks and freezes without leather boots), magma and campfires (damage), cactus (damage on touch; its box is inset so brushing past a corner hurts), pointed dripstone (damage when landed on), farmland (jumping on it tramples crops, so players walk or sneak across their own fields). Path blocks, carpets, snow layers and lily pads are harmless and are walked on freely.
- A chest (0.875) or enchanting table (0.75) can be stepped onto from a slab but not from the floor (over 0.6), and jumped onto from the floor; fences and walls cannot be jumped from the floor at all.
- Lily pads carry a player across water at walking speed; a row of them is a bridge the route planner could treat as floor.

### Bot values
- **Fences/walls 1.5, bottom slabs 0.5, step 0.6, chests 0.875, enchanting table 0.75: match** the 26.1 table.
- **`riding.js` and `parkour.js` hazard lists (lava, magma, cactus, campfire, fire, sweet berry, powder snow, wither rose, pointed dripstone, cobweb): match** the blocks a careful player avoids; the happy ghast's own 26.1 avoid list is the same set minus cobweb and powder snow.

### Gaps
- Speed on mud (the height is confirmed, the slowdown is not), farmland trampling rules (jump height, chance), cactus touch range, magma damage with sneaking or Frost Walker (26.1 Frost Walker grants immunity to burn-from-stepping damage, seen in the data but not searched further), campfire damage range, and berry-bush slowdown factor were not found.

## Doors and gates

### Takeaway
Iron doors open only by redstone (including pressure plates, which mobs can also trigger); on Hard, zombies with the door-breaking trait (5% in Java) break wooden doors; in 26.1 mobs can use wooden and copper doors.

### Cited Findings
- Wooden doors can be broken by all zombie variants except drowned, and by vindicators, on Hard; a zombie has a 5% (Java) / 10% (Bedrock) chance to spawn able to break doors. Iron doors open only with redstone power (button, circuit); any mob can open one by stepping on a pressure plate or tripwire. [D] — [Minecraft Wiki: Wooden Door](https://minecraft.wiki/w/Birch_door); [Minecraft Wiki (Fandom): Door](https://minecraft.fandom.com/wiki/Door). High.
- 26.1 doors mobs can interact with: all wooden doors and all copper doors (waxed or not, every oxidation stage); iron doors are not in the list. [P] — [26.1 tag: mob_interactable_doors](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/mob_interactable_doors.json)
- 26.1 shapes: doors are 0.1875 thick; an open fence gate has no collision, a closed one is 1.5 high; a lying trapdoor is 0.1875 thick, an open one stands against the block edge. [P] — local `/home/user/Minecraft_bot/node_modules/minecraft-data` (26.1 `blockCollisionShapes`)
- Hitting a wall stops sprinting. [P] — [mcpk mirror: movement formulas](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/01-movement-formulas.md)

### Inferences
- Opening a door mid-run costs nothing by itself (a right-click has no movement penalty), but a player who clicks late runs into the closed door, which cancels momentum and drops the sprint; that is the slowdown people feel. Opening from two or three blocks out avoids it.
- A copper door behaves like a wooden one for villagers and zombies in 26.1; only iron keeps mobs out without redstone.

### Bot values
- **Never closing iron doors behind it, doors opened by the pathfinder (`natural.installDoors`): consistent** with iron doors being redstone-only.

### Gaps
- Trapdoor tricks (crawl entry, trapdoor ceilings for head-hitter travel, trapdoor-on-ladder water stops) and pressure-plate door habits: not researched (budget).

## Speed effects and slowdowns: potions, Soul Speed, beacons, hunger, eating, shield and bow

### Takeaway
Speed is +20% per level on the ground only, Slowness -15% per level; in 26.1 the item-use slowdown is a data component (`use_effects`) that every item carries with default values and only spears override to "full speed, can sprint", which confirms that eating, drinking, blocking and drawing a bow slow the player and stop sprinting. The exact default multiplier could not be read from the data.

### Cited Findings
- Speed: +20% ground speed per level (max sprint 0.280 → 0.336 → 0.392 b/tick for none / I / II); Slowness: -15% per level, standstill at VII; the two multiply; neither affects air movement. [P] — [mcpk mirror: status effects](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md). "Each amplifier adds another 20% on Java". [D] — [craftmc.net: Speed](https://www.craftmc.net/effects/speed)
- Beacon: Speed I refreshes while in range; Speed II needs a level-4 pyramid. [D] — [Minecraft Wiki mirror: Speed](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Speed)
- Soul Speed: +40.5% / 51% / 61.5% on soul sand and soul soil for levels I-III. [D] — [Minecraft Wiki mirror: Soul Speed](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Soul_Speed); matches the 26.1 data (0.0405 + 0.0105 per level on a base of 0.1). [P] — [26.1 enchantment: soul_speed](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/soul_speed.json)
- Blocking, eating, drinking, drawing a bow or using an eye of ender slow the player. [D] — [Minecraft Wiki (Fandom): Walking](https://minecraft.fandom.com/wiki/Walking). The slowdown is applied while the use key is held. [D] — [MC-152728](https://bugs.mojang.com/browse/MC-152728). In 1.21.4-pre1 "there is almost no speed difference between sneaking only and sneaking and using items". [D] — [MC-278497](https://bugs.mojang.com/browse/MC-278497)
- 26.1: all 1,506 items carry a `use_effects` component; it is empty (defaults) for every item except the seven spears, which set `can_sprint: true`, `speed_multiplier: 1.0`, `interact_vibrations: false`. [P] — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.min.json)
- 26.1 consume times that differ from the default: dried kelp 0.8 s, honey bottle 2.0 s. Shield: 0.25 s before a raised shield blocks. [P] — same file.
- Sprinting needs a hunger bar above 6. [D] — [Minecraft Wiki mirror: Sprint](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Sprint)
- Cobweb: 0.64 m/s sprinting through it. [P] — [mcpk mirror: cobweb](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/04-blocks-and-friction.md)

### Inferences
- Because spears are the only items that state "speed multiplier 1.0, can sprint", the defaults must be a multiplier below 1 with no sprinting. The long-standing value is 0.2 of movement input (walking 4.317 → about 0.86 m/s; with sneaking on top, slower still); that number is from memory of the 1.21.11 component documentation, not from an opened source.
- Moving at full speed while eating, blocking or drawing a bow is what cheat clients call "NoSlow"; anti-cheat plugins on public servers look for exactly that.

### Bot values
- **Item-use slowdown: differs.** `prismarine-physics` has no such rule (it never reads `bot.usingHeldItem`), so the bot keeps full speed and sprint while eating (`bot.consume`), holding a shield up or drawing a bow (`combat.js`). A vanilla server does not correct it, but it is not how a player moves, and a friend's server with an anti-cheat plugin may flag it. Spears are the exception in 26.1 (full speed while charging), which the bot's lance passes already assume.
- **Sprint only with food above 6: matches.**

### Gaps
- The default `speed_multiplier` and `can_sprint` values in 26.1 (believed 0.2 and false), cobweb speed with shears or a sword in hand, and Slowness from being hit or from powder snow were not confirmed.
- Swiftness beacon ranges and how many players actually travel with Speed potions: not researched.
