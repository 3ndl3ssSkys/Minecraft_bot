# How PC players control Minecraft Java Edition (mouse and keyboard), by skill level

Method note (read first). Every page fetch failed from this session (arxiv.org, ar5iv.labs.arxiv.org, web.cs.wpi.edu, www.frontiersin.org and hypixel.net do not resolve), so **all findings below come from web-search digests of the pages, not from reading the pages themselves**. Numbers quoted from a digest are marked with the page they were attributed to; where the digest did not say which of several pages a number came from, that is said. Confidence labels: **[measured]** = a study or dataset; **[poll]** = a small self-selected forum poll; **[official]** = Mojang notes or game data; **[guide]** = tutorial or blog opinion (weak); **[vendor]** = a plugin or product page describing itself (weak). Anything not sourced is under Inferences or Gaps. Verdicts on the bot's values are in the Inferences block of each question and collected in the last section.

Two corrections to the brief, both sourced below: (1) **Auto-jump has been OFF by default in Java since 1.19.4** (it is not on by default in the present game); (2) since 1.21.9 Java has a "Sprint Window" control that lets players turn double-tap sprint off.

## 1. Camera and feet together: turn first or move first; turn times; straight lines

### Takeaway
No measured data was found on whether Minecraft (or FPS) players turn before stepping, on how long a 90° or 180° turn takes, or on how straight they walk. The nearest evidence is aim research (skilled players react sooner, move the mouse faster and fire earlier in the movement) and anti-cheat rules (perfectly even turning is a non-human mark).

### Cited Findings
- [measured] A bioRxiv preprint on Aim Lab data (over 7,000 players) modelled each flick as a sigmoid and found that players with higher motor acuity had faster reaction times, higher peak mouse speeds and greater precision, and fired earlier in the movement ("swipiness"). Movement times in ms were not in the digest. — [Assessment of Human Expertise in First-Person Shooter Games](https://www.biorxiv.org/content/10.1101/2022.06.30.498231v1.full.pdf)
- [measured] A 2022 Frontiers in Human Neuroscience study of FPS aiming (mouse orientation sampled at 120 Hz) found movement kinematics changed with task demands and that performance pooled over two target sizes was poorly described by Fitts' law; it fitted only per target size. — [Frontiers in Human Neuroscience 2022](https://www.frontiersin.org/journals/human-neuroscience/articles/10.3389/fnhum.2022.979293/full)
- [measured] A 2023 study found high-skilled FPS players had faster reaction times than middle-skilled ones in a controlled setting. — [Investigating the gaze control ability of VALORANT players](https://arxiv.org/pdf/2310.15542)
- [guide, unsourced figure] A commercial flick-training site gives a total target-acquisition time of 360–520 ms for a flick. The digest flagged it as lacking a primary source. — [skilldrills flick drill](https://skilldrills.online/drills/fps/flick-shot-training)
- [vendor] Anti-cheat plugins flag: sustained identical rotation deltas ("constant-rotation streaks, humanly impossible"), aim that "snaps to a target and immediately stops moving", low-variance yaw/pitch changes around hits, and rotation steps that do not fit the grid a real mouse sensitivity produces (GCD analysis). — [TruthfulAC](https://modrinth.com/mod/truthfulac), [MX Anticheat](https://speedgot.ajg0702.us/resources/123341), [Aegis Anti-Cheat](https://modrinth.com/mod/aegis-anti-cheat)
- [vendor] Other checks look for duplicate look packets and for clients that wrap rotation modulo 360. — [VoidAC](https://modrinth.com/mod/voidac)
- [measured, other game] Trajectory-based bot detection in Quake 2 found human movement "more complicated and unpredictable" than bots, with 95%+ accuracy from 200 s or more of movement data. — [Behavioral-based cheating detection in online FPS](https://www.researchgate.net/publication/261497438_Behavioral-based_cheating_detection_in_online_first_person_shooters_using_machine_learning_techniques)
- [poll comment] A PvP forum poster calls double-tapping W to sprint a bad idea "because it wastes a second": players count sub-second start-up delays as a cost. — [Hypixel: What's the best sprint key?](https://hypixel.net/threads/whats-the-best-sprint-key.823714/)

### Inferences
- **Bot: turn first when > 55° off, keys held until within 35°, 0.75–0.85 s before the first step at "advanced". Verdict: no direct data; probably too slow and too tidy for an experienced player.** Reasoning (inference only): a simple reaction is about 250–350 ms (section 8) and the only flick figure found is 360–520 ms in total, so 0.75–0.85 s of standing still is about double what the aim figures suggest for a practised player, who can also press A, S or D at once and turn while already moving. A stand-turn-then-walk pattern fits a first-week player better. Suggested shape: beginners stop and turn (0.6–1.2 s); average players start a key within about 0.3 s and finish the turn while moving; experienced players press a side or back key in the same moment as the mouse starts. This is an inference, not a measurement.
- **90° and 180° turn times: no data found.** A 180° turn at low sensitivity can need a mouse lift, which the bot already models as a swipe.
- **Bot: holds a heading, re-aims after 2–7° of drift or 0.5–1.6 s, up to about 0.5 block off a 20-block line. Verdict: no data found.** The anti-cheat material supports the general idea (variance is human, constant deltas are not) but gives no magnitudes.
- A point for the bot the brief did not ask about: real mouse input reaches the server as rotation steps that are multiples of a sensitivity-dependent unit; plugins test for that grid. Rotations computed as free floats fail that test regardless of how human the curve looks. Worth checking in `look.js`.

### Gaps
- No telemetry or study on stop-turn-walk versus move-while-turning in Minecraft or any FPS was found.
- No measured 90°/180° turn durations by skill.
- No measurement of path straightness of human walking in Minecraft. The VPT and BASALT recordings (sections 12) contain exactly this at 20 Hz, but their per-action statistics could not be read from here.

## 2. Looking while walking

### Takeaway
No data found on glance frequency or resting crosshair height while walking.

### Cited Findings
- [measured] Human Minecraft recordings exist that would answer this: BASALT's demonstration set is 361 hours (26 million image-action pairs, 13,928 videos) of keyboard-and-mouse play. — [BEDD paper](https://arxiv.org/html/2312.02405v1)
- [measured] VPT records human play at 20 Hz with camera movement discretised into 11 foveated bins per axis (finer near zero), which implies most per-tick camera movements are small. — [VPT paper](https://arxiv.org/pdf/2206.11795)

### Inferences
- **Bot: a glance every 4–11 s. Verdict: no data found.** Nothing contradicts it.
- The foveated binning in VPT is a design choice made because small camera movements dominate human play; that is consistent with a camera that mostly makes small corrections with occasional large turns, which is what the bot does.

### Gaps
- Glance rate, glances at other players, time spent looking at the ground, and crosshair resting pitch: no source found. "Beginners look at their feet" appears in no source found here (it was searched for).

## 3. Idle behaviour

### Takeaway
No study or poll of what players do while waiting was found. The only evidence is indirect: the motions that anti-AFK tools imitate, and forum posts where players say they crouch "out of habit".

### Cited Findings
- [vendor] Anti-AFK mods offer jumping, sneaking, arm swinging and spinning as the motions that pass for presence; one jumps every 30 s by default. — [AntiAfk mod](https://modrinth.com/mod/antiafk), [consoleclient guide](https://consoleclient.com/articles/how-to-stop-getting-kicked-for-afk-in-minecraft/)
- [vendor] Server plugins now look for "rotation abuse (anti-AFK spinning)" and "repetitive macro movement". — [IdleGuard](https://www.spigotmc.org/resources/idleguard-paper-1-21-1.132588/)
- [forum] Players report crouching for no reason: "i crouch out of habit, no real reason". — [Hypixel: Why do people crouch when doing slayers?](https://hypixel.net/threads/why-do-people-crouch-when-doing-slayers.3266452/)
- [forum] Crouch-uncrouch in fights is a sprint reset, not a fidget (it keeps forward momentum, unlike W-tapping). — [Hypixel: Why do people crouch and uncrouch during fights?](https://hypixel.net/threads/why-do-people-crouch-and-uncrouch-during-fights.3804055/)

### Inferences
- **Bot: every 9–28 s a step and back, a crouch, a hotbar flick or an arm swing. Verdict: no data found on rates.** The set of motions matches what the sources name (jump, sneak, swing, spin). Jumping is the one the sources name first and the bot's list lacks it.
- Regular timing is itself a mark (plugins look for repetitive macro movement), so the wide 9–28 s spread is the right idea. Long stretches of doing nothing at all are also human (players go AFK), which the sources imply by the existence of AFK kicks.

### Gaps
- Frequency of each idle habit, by skill or by age: nothing found.

## 4. Hotbar and inventory handling

### Takeaway
Three small Hypixel polls put number-keys-only players at about 40–67%, wheel-only at about 26–42%, and "both" at about a third when offered. Replies describe a split by slot, not by distance: number keys for the first few slots, the wheel (or rebound keys) for slots 5–9. No timing data exists for a switch or an inventory visit.

### Cited Findings
- [poll, n = 38] Number keys 39.5% (15), both 34.2% (13), scroll wheel 26.3% (10). — [Hypixel: Do you use scroll wheel or number keys?](https://hypixel.net/threads/poll-do-you-use-scroll-wheel-or-number-keys.3901374/)
- [poll, n = 24] Number keys 58.3% (14), scroll 41.7% (10). — [Hypixel: Number keys, etc. or scroll?](https://hypixel.net/threads/poll-number-keys-etc-or-scroll.2818308/)
- [poll, n = 18] Hotbar keys 66.7% (12), scroll wheel 33.3% (6). — [Hypixel: Hotbar vs Scrollwheel](https://hypixel.net/threads/hotbar-vs-scrollwheel.1437806/)
- [poll comments] A common middle ground is number keys for the first few slots and the wheel for the rest; slots 5–9 are hard to reach on the number row; the wheel "makes it hard to accurately get to the slot". — same three threads
- [bug reports] Players report that after 1.13 "the amount I need to scroll to move 1 slot is almost random", and that wheel hotbar scrolling is hardcoded (cannot be rebound or turned off). The digest did not say which report each line came from. — [MC-134198](https://bugs.mojang.com/browse/MC-134198), [MC-99943](https://bugs-legacy.mojang.com/browse/MC-99943)
- [poll, other games] In a PC Gamer reader poll on weapon switching (not Minecraft), respondents split between keys for speed and precision and the wheel for ease; one said "I often hit the wrong one when I try to use the number keys". — [PC Gamer](https://www.pcgamer.com/which-is-better-switching-weapons-with-number-keys-or-the-scroll-wheel)
- [guide] Hovering an item and pressing 1–9 sends it to that hotbar slot, and "most players are unaware" of it; F swaps the off hand with the selected slot; double-click collects a stack; shift-click moves items between containers and is called one of the most important shortcuts. — [Sportskeeda: inventory shortcuts](https://sportskeeda.com/minecraft/5-best-minecraft-inventory-shortcuts-need-know), [Sportskeeda: complete list](https://sportskeeda.com/minecraft/complete-list-minecraft-inventory-shortcuts)
- [measured, coarse] From a fresh world, a proficient human takes a median of 50 s (about 970 actions at 20 Hz) to make a crafting table. That covers punching wood and crafting together, so it bounds inventory time loosely. — [VPT paper](https://cdn.openai.com/vpt/Paper.pdf)

### Inferences
- **Bot: wheel for a neighbouring slot 60%, 2 away 45%, 3 away 20%, further 5%. Verdict: off in structure.** The polls say the choice is mostly a per-player habit: roughly 40–55% never use the wheel, roughly 25–35% mostly use it, roughly a third mix. For the mixers the split is by which slot (keys for 1–4, wheel or rebinds for 5–9), not by how far away the slot is. Better: give each bot a fixed style (keys / wheel / both) drawn from those shares, and for "both" use keys for low slots and the wheel for high ones.
- **Bot: wheel overshoot 4–20%. Verdict: plausible, weakly supported.** Players complain the wheel is imprecise and that one notch is unreliable; no rate exists.
- **Bot: wrong neighbouring key up to 12% for a beginner. Verdict: no data.** The only evidence that wrong keys happen is one poll comment from other games.
- **Bot: hotbar switch 70–190 ms. Verdict: no data.** As pure finger time after the decision it is believable; as decision plus movement it is short against a 250–350 ms simple reaction (section 8).
- **Bot: open inventory, find, put on bar in 0.45 s (expert) to 1.25 s (beginner). Verdict: no data; the beginner end is probably too fast.** A beginner, by the guide's own claim, does not know the hover-and-number swap and drags items, and has to read the grid. Several seconds would not be surprising. This is an inference.
- Use of F, hover-number swaps, double-click: by the guide, these are expert tells; a beginner bot should not use them.

### Gaps
- No measurement of hotbar switch time, inventory open-find-move time, pick block use, Q use, or how many players know each shortcut. The "most players are unaware" line is a guide writer's opinion.

## 5. Crafting

### Takeaway
PC players have four ways to fill a grid: recipe book click, left-drag (splits a stack evenly), right-drag (one item per cell) and single right-clicks. Which share uses which, and how fast, is not measured anywhere found. Click-test data caps an ordinary person at about 4–7 clicks a second on one spot, so 10 separate clicks a second on different cells is above what the evidence supports.

### Cited Findings
- [guide] Holding left-click and dragging a stack over cells spreads it evenly; holding right-click and dragging places one item per cell. — [BisectHosting: crafting shortcuts](https://bisecthosting.com/blog/5-essential-crafting-shortcuts-for-minecraft)
- [guide/wiki] Clicking a recipe in the recipe book lays it out in the grid; shift-click fills for as many as the materials allow; shift-clicking the output crafts the maximum. — [Recipe book (wiki)](https://minecraft.wiki/w/Furnace_recipe_book), [BisectHosting](https://bisecthosting.com/blog/5-essential-crafting-shortcuts-for-minecraft)
- [forum] The recipe book has limits players work around by hand: recipes with unstackable items can only be made one at a time through it. — [Minecraft feedback: recipe queue](https://feedback.minecraft.net/hc/en-us/community/posts/20321579525901-Queue-for-crafting-book-recipes-containing-unstackable-items)
- [guide] Ordinary clicking in click tests: 4–7 clicks a second for an average person (one site reports a mean of 6.81). — [DEV: good CPS score](https://dev.to/hammadbutt/what-is-a-good-cps-score-click-speed-breakdown-for-gamers-32h3), [Redragon](https://redragonshop.com/blogs/community/how-to-click-faster-improve-cps)

### Inferences
- **Bot: picks a stack up and right-clicks one item into each cell, 3 clicks/s (beginner) to 10 clicks/s (expert), shift-clicks leftovers back. Verdict: the method is real but is one of four; 10 clicks/s is off.** Click tests measure flat-out clicking on one spot; moving the cursor to a new cell between clicks is slower. A human reaching 9 cells in under a second does it with a drag (one press, cursor swept over the cells), not with 9 clicks. Better: expert and top levels use right-drag or left-drag, or the recipe book plus shift-click on the result; cap separate clicks at about 5–6 a second; keep single right-clicks for beginner to average levels at 2–4 a second. Inference from click-rate data, not a measurement of crafting.
- Shift-clicking the result and leftovers is described by the guides as the standard shortcut, so that part is plausible for average players and up; a first-week player is more likely to drag the result out by hand (inference).

### Gaps
- No data on which crafting method each skill group uses or on clicks per second inside inventories. Speedrun material would be the place to look for the top end; none was retrieved.

## 6. Mining

### Takeaway
Guides agree on the shape of a mine (1 wide, 2 high, at Y −59 for diamonds, staircase down, never straight down) and disagree on branch spacing (2 or 3 blocks) and torches. Nothing was found on the fine motor side: standing still or walking while breaking, crosshair movement, pauses.

### Cited Findings
- [guide] Y −59 is named the best diamond level by several guides (one prefers −58 for less bedrock in the way). — [allthings.how diamond level guide](https://allthings.how/best-y-level-for-diamonds-in-minecraft-2026-guide/), [mc-mod.net branch mining level](https://www.mc-mod.net/?p=509050)
- [guide] The usual layout is a main tunnel 2 high and 1 wide with branches every 3 blocks; other guides say every 2 blocks. Sources favouring 3 argue that tighter spacing wastes time on overlap. — [dummies.com: mining efficiently](https://dummies.com/games/mining-efficiently-in-minecraft), [PC Gamer: master miner](https://www.pcgamer.com/how-to-become-a-master-miner-in-minecraft) (the digest did not attribute each spacing to a page)
- [guide] Torch advice varies: "a torch on each turn" in one guide, "every 4 blocks in the new tunnel" in another. — same group of guides
- [guide] A blog analysis argues tunnel efficiency falls with height, so the minimum walkable height of two blocks is best. — [Planet Minecraft: mining techniques](https://www.planetminecraft.com/blog/mining-techiquez/) or [mc-mod.net](https://www.mc-mod.net/?p=510682) (the digest said "a blog analysis" without naming the page)
- [guide] Guides list digging straight down among the top beginner errors ("falling into lava or a cave is a fast way to lose all your items") and advise staircases. — [TechTimes: mistakes new players should avoid](https://www.techtimes.com/articles/313291/20251211/mistakes-new-minecraft-players-should-avoid-essential-new-player-tips-survival-advice.htm), [mcseedview beginner guide](https://mcseedview.com/blog/minecraft-beginner-tips)
- [guide, conflict] One source says strip mining stopped being the best way to diamonds in 1.17 (large caves are better); a 1.19-era source says it is "still effective as ever". — [Pro Game Guides](https://progameguides.com/minecraft/how-to-strip-mine-in-minecraft/), [Prima Games](https://primagames.com/tips/is-strip-mining-still-good-in-minecraft-1-19-answered)

### Inferences
- **Bot: a 50–290 ms beat before the first swing; crosshair wandering up to ±0.3 block every 0.5–1.7 s; a side step and back every 3–10 s at 60%. Verdict: no data found for any of the three.**
- The step-and-back every 3–10 s is the one to doubt (inference): in a 1-wide tunnel there is no room to side-step, and nothing in any guide describes it. Holding the button and walking forward as blocks break is how tunnelling is normally described in play, but no source retrieved here says so.
- Layout values to check against `stripMine`: 1×2 tunnel, Y −59 (or −58), branches every 2–3 blocks, staircase entry.

### Gaps
- Standing still versus walking while mining, crosshair stability, pre-swing pauses: no source.
- No consistent torch spacing rule.

## 7. Clicking rates, button hold times, placing rates

### Takeaway
Ordinary clicking is 4–7 a second; jitter 9–14; butterfly 15–25; drag 25–50+ (all from click-test sites, weak but consistent). In 1.9+ combat a sword is ready every 0.625 s, so about 1.6 useful clicks a second; clicking faster is the classic beginner error. Bridging speed runs from 1.83 blocks a second (sneak) to about 4.6 (god bridge).

### Cited Findings
- [guide] Normal clicking 4–7 CPS (some say 6–8; one mean of 6.81). Jitter 9–14 (another source 8–12). Butterfly 15–25. Drag 25–50+, with claims of 100+. — [DEV: jitter vs butterfly vs regular](https://dev.to/hammadbutt/jitter-clicking-vs-butterfly-clicking-vs-regular-clicking-which-gets-the-highest-cps-2ha1), [DEV: good CPS score](https://dev.to/hammadbutt/what-is-a-good-cps-score-click-speed-breakdown-for-gamers-32h3), [Redragon](https://redragonshop.com/blogs/community/how-to-click-faster-improve-cps)
- [guide] Fast-click techniques are banned on many servers (the digest's wording was "both are banned on many game servers" in an article comparing butterfly and jitter clicking). — [DEV: butterfly vs jitter](https://dev.to/hammadbutt/butterfly-clicking-vs-jitter-clicking-which-cps-technique-is-better-for-gaming-d92)
- [official data via guide] Cooldown time = 1 / attack speed seconds (20 / attack speed ticks). Sword 1.6 → 0.625 s (12.5 ticks). Diamond, netherite and golden axes 1.0 → 1 s; wood, stone and copper axes 0.8 → 1.25 s. — [gamertagmythras combat guide](https://gamertagmythras.com/blog/minecraft/minecraft-combat-guide), [west-games attack speed calculator](https://west-games.com/minecraft-attack-speed-calculator/)
- [guide] Spam-clicking is "the most common pitfall" for new players in 1.9+ combat; swinging early still hits but deals less. — [gamertagmythras combat guide](https://gamertagmythras.com/blog/minecraft/minecraft-combat-guide)
- [guide] Bridging speeds: sneak bridging 1.83 blocks/s (the easiest); breezily 3.46; ninja 4.17 (theoretical, frame-perfect); god bridging about 4.6 (needs a 45° angle, a jump every 7–8 blocks); moonwalk about 4.375; telly 5.23–5.24 and needs 20+ CPS; "Andromeda" 6.72. — [Sportskeeda: speed bridge methods](https://www.sportskeeda.com/minecraft/minecraft-1-19-use-different-speed-bridge-methods), [Badlion: how to speed bridge](https://www.badlion.net/minecraft-blog/how-speed-bridge-minecraft), [bridging methods site](https://sites.google.com/view/minecraft-best-bridging-method/bridging-methods)
- [vendor] Autoclicker checks look at click-delay patterns ("GCD grid-locked click delays") and entropy: evenly spaced clicks are a non-human mark. — [TruthfulAC](https://modrinth.com/mod/truthfulac), [MX Anticheat](https://speedgot.ajg0702.us/resources/123341)
- [measured, different task] In a point-and-click planning study the average click-to-click interval was 905 ms (SD 460 ms). This is deliberate pointing, not rapid clicking. — [An Intermittent Click Planning Model](https://arxiv.org/pdf/1806.02973)

### Inferences
- By level in 1.9+ combat (inference from the cooldown and the "spam" finding): beginners click 4–7 a second regardless of the cooldown; average and better players click once per cooldown (about 1.6 a second with a sword, 1 with an axe) with human spread around it.
- Sneak bridging at about 1.8 blocks a second is the realistic ceiling for ordinary survival play; the faster methods are PvP-server skills.

### Gaps
- **Mouse button hold time (press to release): no source found.** A search for it returned only click intervals and reaction times.
- No measured block-placing rate for ordinary building.

## 8. Reaction time

### Takeaway
Simple visual reaction in web tests: median 273 ms, mean about 280–284 ms. Literature summary by group: non-gamer about 350 ms, average gamer about 300 ms, good gamer about 250 ms. The fastest single figure found for a top professional is 138 ms. A startle reflex shows in the neck muscles in under 120 ms, but that is a flinch, not a chosen action.

### Cited Findings
- [measured, self-selected] Human Benchmark: median 273 ms, average 284 ms; another paper cites about 280 ms over 81 million users. Input and display lag are included. — [Insider Gaming](https://insider-gaming.com/what-is-reaction-time-and-does-it-make-you-better-at-cs2-or-valorant/), [WPI reflex paper](https://web.cs.wpi.edu/~claypool/papers/reflex-qomex-25/paper.pdf)
- [literature summary] Good gamers about 250 ms, average gamers about 300 ms, non-gamers about 350 ms. — [WPI reaction-time paper](https://web.cs.wpi.edu/~claypool/papers/reaction-time/paper.pdf)
- [measured, n ≈ 150] A web study found mean click reaction about 350 ms for low-skill players and about 325 ms for high-skill players. — [WPI reaction-time paper](https://web.cs.wpi.edu/~claypool/papers/reaction-time/paper.pdf)
- [measured, secondary report] A University of Sheffield study of over 300 Counter-Strike players: experts (over 5,000 hours) reacted about 90 ms faster on average. — [MassivelyOP write-up](https://massivelyop.com/2026/11/08/for-science-studies-suggest-expert-competitive-gamers-have-an-edge-in-real-world-decision-making-speed/)
- [anecdote] A professional VALORANT player scored 138 ms on the Human Benchmark test. — [Insider Gaming](https://insider-gaming.com/what-is-reaction-time-and-does-it-make-you-better-at-cs2-or-valorant/)
- [measured, lab] Laboratory simple reactions: about 180 ms to visual stimuli and 140 ms or more to sounds. — PMC review (the digest listed [PMC2637008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2637008), [PMC2277177](https://pmc.ncbi.nlm.nih.gov/articles/PMC2277177) and [PMC2839417](https://pmc.ncbi.nlm.nih.gov/articles/PMC2839417) without saying which carried each figure)
- [measured, lab] A startle reflex is confirmed by muscle activity in the sternocleidomastoid under 120 ms; a prepared arm or wrist movement can be released by a startling sound in under 80 ms ("StartReact"). In a choice task needing a decision, startle did not speed the response and caused more errors (one study; another found an effect). — same PMC group
- [measured] Reaction time and movement both improve with FPS skill. — [Aim Lab preprint](https://www.biorxiv.org/content/10.1101/2022.06.30.498231v1.full.pdf), [VALORANT gaze study](https://arxiv.org/pdf/2310.15542)

### Inferences
- **Bot: 420 ms (beginner) down to 70 ms (Impossible). Verdict: the beginner end is plausible, the top human level must not go below about 150–180 ms, and 70 ms is correctly outside human range.** A human floor of about 140–180 ms holds for a prepared response to an expected signal; 138 ms is one professional's best-case test. Game events (a hit from behind, a creeper hiss, a fall) are unexpected and need a choice of response, so they sit above simple-test numbers: about 350–450 ms for a beginner fits the non-gamer 350 ms figure plus a choice; Master at about 180–220 ms is the defensible top.
- The under-80 ms StartReact figure only applies to a movement already prepared. For the bot that maps to one case: a clutch it is already set up for (bucket in hand, already falling and waiting for the moment). It does not justify a 70 ms response to a surprise for any human level.
- A startle flinch (camera jerk) within about 100–150 ms of being hit, followed by the real response after a normal reaction time, is physiologically reasonable for all levels (inference from the startle latencies).
- **Bot: fall saves known only from mid levels up. Verdict: no data; reasonable.** Nothing found measures who knows water-bucket clutches.

### Gaps
- No Minecraft-specific reaction measurements (creeper hiss, fall onset). No numeric two-choice versus four-choice (Hick's law) values were retrieved.

## 9. Sprinting, auto-jump, sneaking at edges

### Takeaway
On a PvP-leaning forum poll the sprint key (Ctrl 30%, R 21%, other rebinds) dominates; toggle sprint is 13% and double-tap W only 6%. Auto-jump is off by default since 1.19.4. Sprint-jumping is the fastest way on foot (7.13 against 5.61 blocks a second) and costs less hunger per block than plain sprinting.

### Cited Findings
- [poll] "What's the best sprint key?": Ctrl 29.9% (52 votes), R 20.7% (36), toggle sprint 12.6% (22), double-tap W 5.7% (10); the remaining votes went to other keys. — [Hypixel: What's the best sprint key?](https://hypixel.net/threads/whats-the-best-sprint-key.823714/)
- [forum] Replies in related threads: "auto sprint is what most people use, or holding ctrl"; some keep Ctrl+W and never use toggle. — [Hypixel: sprint key](https://hypixel.net/threads/sprint-key.4025308/), [Hypixel: Toggle Sprint good or bad?](https://hypixel.net/threads/toggle-sprint-good-or-bad.5888145/)
- [feedback site] A request to be able to turn off double-tap sprint has about 270 votes; commenters say double-tapping causes a stop-and-sprint stutter. — [Minecraft feedback: disable double tap to sprint](https://feedback.minecraft.net/hc/en-us/community/posts/360042918991/comments/4404549705357)
- [vendor] From 1.21.9, setting "Sprint Window" to 0 in Controls turns double-tap sprint off in vanilla. — [Modrinth: disable double tap to sprint](https://modrinth.com/mod/disable-double-tap-to-sprint)
- [official] "Auto-Jump is now off by default" in snapshot 23w03a (18 January 2023) and in the 1.19.4 release notes. It had been added in 1.10 (one guide says 1.9). — [minecraft.net 23w03a](https://minecraft.net/en-us/article/minecraft-snapshot-23w03a), [1.19.4 release notes](https://feedback.minecraft.net/hc/en-us/articles/13987663727757-Minecraft-Java-Edition-1-19-4), [PC Gamer](https://www.pcgamer.com/minecrafts-most-annoying-feature-is-finally-turned-off-in-the-latest-update/)
- [press] PC Gamer called auto-jump "Minecraft's most annoying feature"; Sportskeeda reported most players welcomed the default change. — [PC Gamer](https://www.pcgamer.com/minecrafts-most-annoying-feature-is-finally-turned-off-in-the-latest-update/), [Sportskeeda 23w03a notes](https://www.sportskeeda.com/minecraft/minecraft-snapshot-23w03a-patch-notes-everything-need-know)
- [wiki] Walking about 4.317 blocks/s, sprinting about 5.612, sprint-jumping an average 7.127. Sprint-jumping costs less exhaustion per block than sprinting because exhaustion accrues on the ground; a sprint-jump costs 0.2 exhaustion since 1.11 (was 0.8). — [Sprint (wiki mirror)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Sprint), [Jump (wiki mirror)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Jump)
- [guide] Sneaking stops a player walking off an edge and is the basis of the easiest bridging method. — [Sportskeeda: speed bridge methods](https://www.sportskeeda.com/minecraft/minecraft-1-19-use-different-speed-bridge-methods)

### Inferences
- For a 26.1 bot: assume auto-jump off for everyone except possibly a first-week player who turned it on or came from Bedrock; no data on the share who enable it.
- Double-tap W (a brief release of forward before the sprint starts) is a beginner-to-casual tell; experienced players hold or toggle a sprint key, so their sprint starts with the first step. The poll sample is PvP players, so double-tap is surely more common among casual survival players than 6% (inference; no data).
- Sprint-jumping on long flat stretches is rational for anyone who knows the numbers (faster and cheaper), so mid levels and up doing it most of the time on open ground is consistent with the data; no measurement of how much of travel it actually is.

### Gaps
- Share of travel spent sprint-jumping; share of players with auto-jump on; toggle sneak use; how often players sneak at edges outside bridging: no data.

## 10. Settings others can see: field of view, sensitivity

### Takeaway
On Hypixel polls only about 15% keep the default 70; the largest group uses 90–109 and about a fifth use 110 (Quake Pro). That is a PvP crowd; casual players were not polled. Sensitivity clusters at 50–79% in game, at 400–1200 DPI by anecdote.

### Cited Findings
- [poll, n ≈ 62, 2024] FOV: 90–109 43.5% (27), 110 Quake Pro 21.0% (13), 71–89 19.4% (12), 70 14.5% (9). — [Hypixel: What FOV do you use?](https://hypixel.net/threads/what-fov-do-you-use.5623004/) (the digest named the 2024 thread of this title; a second thread with the same title is [here](https://hypixel.net/threads/what-fov-do-you-use.3024150/))
- [poll, n = 39] 90 FOV 59.0% (23) against 70 FOV (16). — [Hypixel: 70 or 90?](https://hypixel.net/threads/which-fov-should-i-use-70-or-90.3847270/)
- [poll] Preferred FOV to watch: 80–90 37.9% (25), over 90 30.3% (20), 70–80 25.8% (17). — [Hypixel: What FOV do you prefer watching?](https://hypixel.net/threads/poll-what-fov-do-you-prefer-watching.698181/)
- [forum] In a recent thread members mostly named 80, 90 or 95, and several had moved down from Quake Pro. — [Hypixel: What FOV do you use, and why?](https://hypixel.net/threads/what-fov-do-you-use-and-why.6064638/page-2)
- [forum] Speedrunners switch FOV by task: one uses 30 for measuring, 110 for looking around, 80 normally; another 80 in the Overworld and Quake Pro in the Nether. — [speedrun.com: best speedrun FOV](https://www.speedrun.com/posts/3o5ap)
- [guide] Default 70, maximum 110. — [Sportskeeda: best FOV](https://sportskeeda.com/minecraft/what-best-fov-minecraft)
- [poll] In-game sensitivity: 37.1% in the 50–79% range, 18.1% in 100–119%. Anecdotes: 400 DPI at 60%, 800 DPI at 59%, 1200 DPI at 60%. — [Hypixel: (Poll) Sensitivity](https://hypixel.net/threads/poll-sensitivity.3919657/page-3), [Hypixel: what dpi and sensitivity](https://hypixel.net/threads/what-dpi-and-sensitivity-do-you-guys-use.3200283/page-2)

### Inferences
- FOV is not visible to other players directly, but it sets how wide the bot's `senses.inView` cone should be: 70 for a beginner (default), 80–100 for experienced players is consistent with the polls.
- Lower sensitivity means large turns need a mouse lift (a pause mid-turn), which is another reason a 180° turn is not one smooth movement for many players.

### Gaps
- No data for casual or survival-only players (all polls are from a minigame and PvP forum). Nothing on toggle sneak or toggle sprint shares beyond the 13% toggle-sprint poll line.

## 11. Beginner tells versus expert tells in survival

### Takeaway
Only guide-level lists were found (weak evidence, and they repeat each other). They agree on: digging straight down, being outside when night falls, no torches, ignoring hunger, no bed or spawn set, spam-clicking in combat, not knowing inventory shortcuts.

### Cited Findings
- [guide] Digging straight down is listed as a top error; mine at an angle or in staircases. — [TechTimes](https://www.techtimes.com/articles/313291/20251211/mistakes-new-minecraft-players-should-avoid-essential-new-player-tips-survival-advice.htm)
- [guide] Staying out too long on the first day (spending it on a large house), unlit shelters ("an unlit shelter still spawns mobs inside"), forgetting to set spawn with a bed, ignoring hunger ("drains whenever you sprint, jump, or fight"). — [mcseedview beginner guide](https://mcseedview.com/blog/minecraft-beginner-tips), [1337wiki first night guide](https://minecraft.1337wiki.com/minecraft-first-night-survival-guide/), [forgeguides first night](https://forgeguides.com/guides/minecraft-beginners-survival-guide-first-night/)
- [guide] Spam-clicking against the 1.9+ cooldown; treating an axe like a sword. — [gamertagmythras combat guide](https://gamertagmythras.com/blog/minecraft/minecraft-combat-guide)
- [guide] Not knowing hover-and-number swaps and other inventory shortcuts. — [Sportskeeda](https://sportskeeda.com/minecraft/5-best-minecraft-inventory-shortcuts-need-know)
- [poll comment] In a first-shelter poll thread a player describes the usual start: first log into a crafting table, then tools; the shelter "will always have a bed, furnace, crafting table, torches, and doors". — [Minecraft Forum: how you make your first house](https://www.minecraftforum.net/forums/minecraft-java-edition/survival-mode/2889676-poll-how-you-make-your-first-house)
- [measured] What a proficient human manages: a crafting table in a median 50 s from a fresh world; a diamond pickaxe "typically takes over 20 minutes (24,000 actions)". Contractors told to get a diamond pickaxe in 10 minutes reached the intermediate items in 57%, 15% and 12% of episodes (the digest was cut off before naming the items). — [VPT paper](https://cdn.openai.com/vpt/Paper.pdf), [MarkTechPost summary](https://www.marktechpost.com/2022/06/27/openai-introduces-video-pretraining-vpt-a-novel-semi-supervised-imitation-learning-technique/)

### Inferences
- Expert tells implied by the other sections: sprint key not double-tap; sprint-jumping on flats; one click per cooldown; number keys or rebinds; drag-crafting and shift-clicks; FOV above 70; 1×2 tunnels at the right level.
- The VPT timings are a usable pace check for a mid-to-high level bot: wood to crafting table in under a minute, diamond pickaxe in 20-odd minutes.

### Gaps
- "Looking at feet", getting lost, wasting tools, no shield, no sprint-jumping as beginner tells: searched for, no source found, not even a list. Treat them as folklore.

## 12. Swimming and crossing water

### Takeaway
A boat (about 8 blocks a second) is faster than any unenchanted swimming; plain surface swimming is about 2.2 blocks a second. The sprint-swim figure is uncertain: the digest gave "around 5.6" but tied it to the land-sprint description. No data on what players actually do at a lake.

### Cited Findings
- [guide] A boat on water moves at about 8 blocks/s, "almost double the swim speed of the player". — [mc-mod.net: boats versus swimming](https://www.mc-mod.net/?p=513478)
- [wiki mirror] Plain surface swimming without sprinting: 2.20 blocks/s; 1.81 blocks/s swimming downstream under water; sprint-swimming is possible at the surface while still breathing. — [Swim (wiki mirror)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Swim)
- [wiki mirror, low confidence] Sprint-swimming "around 5.6 blocks per second"; the same digest line quotes "30 percent faster than the normal walking speed", which is the land sprint wording, so the figure may have been carried over from the Sprint page. — [Swim (wiki mirror)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Swim), [Sprinting (archive)](https://minecraft-archive.fandom.com/wiki/Sprinting)
- [guide] Dolphin's Grace raises sprint-swimming to about boat speed; Depth Strider III restores full walking speed in water. — [Sportskeeda: Depth Strider vs boat](https://sportskeeda.com/minecraft/depth-strider-vs-boat-which-fastest-method-travel-water-minecraft)

### Inferences
- "Almost double the swim speed" with a boat at 8 puts ordinary swimming near 4 blocks a second, which agrees with the bot's 3.9 better than with 5.6. The two sources conflict; neither could be read in full.
- Surface sprint-swimming (breathing the whole way) being possible means a knowledgeable player has no reason to dive for a plain crossing; the bot's "head under and sprinting, breath kicks" pattern is one valid style, staying at the surface is the other. Which is commoner: no data.
- A beginner holding space and W at 2.2 blocks a second is the documented slow case and fits the bot's `paddle` style.

### Gaps
- No poll or measurement of boat use versus swimming, or of how beginners cross water. The exact 26.1 sprint-swim speed is unverified here.

## 13. Doors, torches, crafting table tidiness

### Takeaway
No poll or measurement found. Guides disagree on whether to carry a crafting table.

### Cited Findings
- [guide] One guide recommends carrying a crafting table in the hotbar at all times (four planks to replace, saves a trip home); the wiki's time-saving tips say to carry materials (logs, coal, iron) and craft when needed. — [1337wiki: crafting table](https://minecraft.1337wiki.com/crafting-table/), [Tutorials/Time-saving tips](https://minecraft.fandom.com/wiki/Tutorials/Time-saving_tips) (the digest did not attribute each line to a page)
- [guide] Pressure plates are the usual way a door closes behind a player ("especially useful to close your house's door behind you"). — [LevelSkip: how to build a door](https://levelskip.com/simulation/How-to-Build-a-Door-in-Minecraft) or [Everyday Tech](https://everydaytech.org/gaming/minecraft-sandbox-games/how-do-you-build-a-door-on-minecraft) (attribution not confirmed)

### Inferences
- **Bot: closes doors behind it, picks up its crafting table. Verdict: no data either way.** Since a table costs four planks, leaving it behind is at least as human as picking it up; a mix by personality is defensible.

### Gaps
- Whether players close doors by hand, how often torches are placed in ordinary play, table pickup rates: nothing found.

## 14. Human Minecraft datasets and what marks input as non-human

### Takeaway
The right datasets exist (VPT contractor recordings; BASALT's 361 hours) but their per-action statistics could not be read from this session. Anti-cheat plugins give the clearest list of non-human marks.

### Cited Findings
- [measured] VPT: human keyboard-and-mouse play recorded at 20 Hz; camera in 11 foveated bins per axis; with a GUI open the camera action moves the cursor; the inverse dynamics model was trained on 1,962 hours of contractor data (secondary summary) and reached 90.6% keypress and 97% mouse accuracy; data preferred from 1.16 on a computer with a mouse. — [VPT paper](https://arxiv.org/pdf/2206.11795), [NeurIPS supplement](https://proceedings.nips.cc/paper_files/paper/2022/file/9c7008aff45b5d8f0973b23e1a22ada0-Supplemental-Conference.pdf), [Analytics Vidhya summary](https://www.analyticsvidhya.com/blog/2022/07/openai-taught-rl-agent-how-to-play-minecraft-by-watching-videos/)
- [measured] BASALT (BEDD): 361 hours, 26 million image-action pairs, 13,928 videos, 651 GB; no-op frames were removed, "following VPT"; movement-action counts vary most in the FindCave task. — [BEDD paper](https://arxiv.org/html/2312.02405v1)
- [measured] MineRL-v0 logs every game tick (20/s): key presses, pitch and yaw changes, GUI interactions and crafting. — [MineRL 2019 competition paper](https://arxiv.org/pdf/1904.10079)
- [vendor] Non-human marks used by plugins: identical rotation deltas in a row; rotation steps off the mouse-sensitivity grid; snap-then-stop aim; low variance and low entropy in rotations and click timing; duplicate look packets; evenly spaced or grid-locked click delays. — [TruthfulAC](https://modrinth.com/mod/truthfulac), [MX Anticheat](https://speedgot.ajg0702.us/resources/123341), [Aegis Anti-Cheat](https://modrinth.com/mod/aegis-anti-cheat), [VoidAC](https://modrinth.com/mod/voidac)

### Inferences
- That no-op frames had to be removed from both datasets shows humans spend a real share of ticks pressing nothing; a bot that always has a key down is unlike them. The share itself was not retrieved.
- The bot's own recorder (`npm run record`) on the owner's play would give the turn-while-moving, glance-rate and path-straightness numbers that no public source provided.

### Gaps
- VPT appendix figures (null-action share, time in GUI, key frequencies, contractor skill and pay) and BEDD's per-task table were not retrievable.

## Verdicts on the bot's values, collected

### Takeaway
Of the bot values checked, the evidence found speaks against three (wheel use chosen by distance: small polls; 10 separate crafting clicks a second: click-test figures; any human level reacting under about 150 ms: reaction-time literature), and official notes contradict the brief's auto-jump premise. Reasoning from reaction and flick figures casts doubt on two more (the 0.75–0.85 s stationary turn at an advanced level, a 1.25 s beginner inventory visit). For most of the rest no human data was found.

### Cited Findings
- Sources are those cited in the sections named in each row.

### Inferences
| Bot value | Verdict | Better value or behaviour | Section |
| --- | --- | --- | --- |
| Turn first when > 55° off; 0.75–0.85 s before stepping at "advanced" | No direct data; likely off for experienced levels (inference) | Beginners stop and turn; average start a key within ~0.3 s; experienced press A/S/D at once and turn while moving | 1 |
| 90° / 180° turn time | No data found | — | 1 |
| Heading held, re-aim at 2–7° or 0.5–1.6 s, ≤ 0.5 block off in 20 | No data found | — | 1 |
| Glance every 4–11 s | No data found | — | 2 |
| Idle fidget every 9–28 s (step, crouch, hotbar flick, swing) | No data on rates; motion set plausible | Add jumping; allow long still spells | 3 |
| Hotbar switch 70–190 ms | No data; plausible as finger time only | — | 4 |
| Wheel by distance (60 / 45 / 20 / 5%) | Off in structure | Per-bot style: ~40–55% keys only, ~25–35% wheel, ~⅓ both; "both" = keys for slots 1–4, wheel for 5–9 | 4 |
| Wheel overshoot 4–20% | Plausible, weakly supported | — | 4 |
| Wrong neighbouring key ≤ 12% (beginner) | No data | — | 4 |
| Inventory visit 0.45 s expert – 1.25 s beginner | No data; beginner end probably too fast (inference) | Beginners drag items and do not use hover-number swaps | 4 |
| Crafting: right-click one per cell, 3–10 clicks/s | Method real but one of four; 10 clicks/s off | Experts drag (left or right) or use the recipe book + shift-click; separate clicks ≤ ~5–6/s | 5 |
| Pre-swing beat 50–290 ms; crosshair wander ±0.3; side step every 3–10 s | No data for any; the side step is doubtful in a 1-wide tunnel (inference) | — | 6 |
| Reaction 420 ms beginner → 70 ms Impossible | Beginner plausible; top human level should stay ≥ ~150–180 ms; 70 ms correctly superhuman | Master ~180–220 ms for surprises | 8 |
| Fall saves only from mid levels | No data; reasonable | — | 8 |
| Auto-jump "on by default" (brief's premise) | Off: wrong for the present game | Off by default since 1.19.4 | 9 |
| Swim speed 3.9 blocks/s | Conflicting sources (≈4 implied by one, 5.6 stated by another) | Verify on the vanilla server | 12 |
| Closes doors; picks up crafting table | No data | A mix by personality | 13 |

### Gaps
- Most motor-level habits (turning while moving, glances, idle rates, mining micro-movements, button hold times, inventory timings) have no published human measurements that could be found; the public datasets that contain them could not be opened from this session.
