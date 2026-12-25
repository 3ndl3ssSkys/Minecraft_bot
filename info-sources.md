# Information sources

Every outside source this project has drawn on, with a short note on what was taken from it. Kept so that a claim in the code, the knowledge notes or the docs can be traced back and re-checked.

**How to read it**

- **Reached how:** most game facts came through web searches, which return a digest of each page. `minecraft.wiki`, `huggingface.co`, `ollama.com` and `mctrainer.club` can't be opened directly from the cloud sessions this was built in, so those pages were read as search digests, not in full. Pages on `raw.githubusercontent.com` and GitHub were read directly.
- **Confidence:** a search digest can be wrong or out of date. Where a fact mattered and could not be confirmed, the bot's note says so, or the code checks itself and falls back (the spear jab, door climbing, attribute swapping).
- **Older work:** for the first part of the project only the sources named in [HISTORY.md](HISTORY.md) are known; where no link was recorded, the entry says so rather than guess one.
- **Keeping it current:** when a new source is used, add it here in the same change.

## Game versions and official notes

| Source | What was used |
| --- | --- |
| [Minecraft Java Edition 26.1 (minecraft.net)](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-1) | What changed in 26.1, the version the bot's library tops out at and the user's server runs. |
| [Java Edition 26.1 (Minecraft Wiki)](https://minecraft.wiki/w/Java_Edition_26.1) and [development versions](https://minecraft.wiki/w/Java_Edition_26.1/Development_versions) | Combat-related changes in 26.1, including the stricter speed needed for a spear charge to dismount a rider. |
| [Minecraft Java Edition 1.21.11, Mounts of Mayhem (release notes)](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem) | Spears: the jab, the charge, the Lunge enchantment, reach and attack speeds; the nautilus. |
| [Snapshot 25w43a (minecraft.net)](https://www.minecraft.net/en-us/article/minecraft-snapshot-25w43a) | First details of the spear's two attacks. |
| [Snapshot 24w37a (minecraft.net)](https://www.minecraft.net/en-us/article/minecraft-snapshot-24w37a) | Ender pearls loading chunks while the thrower is online (1.21.2). |
| [Minecraft server download (minecraft.net)](https://www.minecraft.net/download/server) | Linked in START-HERE as where the official server comes from. |

## Fighting technique and PvP

| Source | What was used |
| --- | --- |
| [Tutorial: PvP, Java Edition (Minecraft Wiki)](https://minecraft.wiki/w/Tutorial:PvP_(Java_Edition)) | Crits, sprint resets (w-taps), combos, shield play: the technique notes by level. |
| [Blocking (Minecraft Wiki)](https://minecraft.wiki/w/Blocking) | An axe hit disables a shield for 5 seconds (100 ticks). |
| [Shield disabling guide (MCTrainer)](https://mctrainer.club/guides/shield-disabling) | The axe-then-mace "stun slam" against a raised shield. |
| [Attribute swapping guide (MCTrainer)](https://mctrainer.club/guides/attribute-swapping) | What attribute swapping is and that it is treated as an exploit. |
| [Tutorial: Attribute swapping (Minecraft Wiki)](https://minecraft.wiki/w/Tutorial:Attribute_swapping) | One item's attributes with another's enchantments for a single hit; reach swaps and lunge swaps with a spear; removed in 26.2 pre-release 2 and put back in pre-release 3. |
| [Attribute swapping still works in Minecraft 26.3 (Gamermarkt)](https://www.gamermarkt.com/blog/minecraft-attribute-swapping-exploit-fix-explained/) | The dates of the removal and the revert, Mojang calling it unsupported, and that it still works after 26.2. |
| [Attribute Swap Fixer (Modrinth)](https://modrinth.com/plugin/attribute-swap-fixer?version=1.21.11) and [Attribute Swap Unpatched (Modrinth)](https://modrinth.com/mod/attribute-swap-unpatched) | That servers patch the trick out, and that others restore it: the "check the rules first" part of the note. |
| [Revert attribute swapping changes](https://feedback.minecraft.net/hc/en-us/community/posts/46289008937357-Revert-attribute-swapping-changes) and [Fix attribute swapping](https://feedback.minecraft.net/hc/en-us/community/posts/44911670831629-Fix-Attribute-Swapping) (Mojang feedback site) | Players' own descriptions of why they use spears: lunge swaps, reach, speed-based damage. Opinion, not documentation. |

## Play modes, manhunts and duel servers

| Source | What was used |
| --- | --- |
| [MCPVP rules](https://mcpvp.club/rules), [privacy](https://mcpvp.club/privacy) and [terms of the older mcpvp.com](https://www.mcpvp.com/terms) | Macros, autoclickers and external programs are forbidden and the anticheat bans by itself: why the bot refuses to fight there. |
| [MCPVP on Discord](https://discord.com/servers/mcpvpclub-1477487779498692722) and [its topic page](https://discord.com/topics/1498592223451807824) | What the network offers: duels, queues, tiers, kits. |
| [PvP+ (mod)](https://modrinth.com/mod/pvp-plus-mcpvp-style), [PvP+ (plugin)](https://modrinth.com/plugin/pvp-plus-plugin), [MCRPVP](https://modrinth.com/plugin/mcrpvp), [PVP Tiers](https://modrinth.com/plugin/pvp-tiers), [ZonePractice Pro](https://modrinth.com/plugin/zonepractice-pro) | How duel plugins in that style work: `/duel <player>`, accept or deny, a kit menu, queues. |
| [MinecraftManhunt (GitHub)](https://github.com/ericyoondotcom/MinecraftManhunt), [Hunters vs Runners](https://modrinth.com/mod/hunters-vs-runners), [Manhunt, Vanilla](https://www.curseforge.com/minecraft/data-packs/manhunt-vanilla), [Speedrunner vs Hunter](https://www.curseforge.com/minecraft-bedrock/addons/speedrunner-vs-hunter), [Manhunt rules](https://dev.curseforge.com/projects/manhunt/pages/rules) | The usual rules: hunters respawn and carry a tracking compass, the runner has one life and wins by killing the dragon, a head start. |

## Spears

| Source | What was used |
| --- | --- |
| [Spear (Minecraft Wiki)](https://minecraft.wiki/w/Spear) and [Spear (Minecraft Fandom)](https://minecraft.fandom.com/wiki/Spear) | Jab reach (2 to 4.5 blocks), charge damage from closing speed, tiers. |
| [Spear guide (PCGamesN)](https://www.pcgamesn.com/minecraft/spear) | How the charge and Lunge are used in play. |
| [Spear weapon guide (minecraft-guides.com)](https://www.minecraft-guides.com/vanilla/weapons/spear/) | Mounted charges from a horse, camel or nautilus; netherite spear numbers (5 jab damage, 1.2× charge). |
| [Backported Spears (Modrinth)](https://modrinth.com/mod/backported-spears) | A description of the 1.21.11 behaviour it copies: swaps bypass the spear's minimum attack charge; a fast charge knocks riders off. A mod page, so second-hand. |
| EndlessSkys (the project's owner), in conversation | That very few players craft a spear at all: only a spear main, or someone who knows the swaps or the mounted charge, uses one. This set who uses spears in `spear.js`. |

| EndlessSkys, in conversation | That a bot could get curious, make a spear and want to learn it. This became the learner role and the practice model (`spear.Practice`). The numbers in it (hits per stage, the chance of getting curious, when it gives up) are this project's own choices, not from a source. |

## The spear's network packet

| Source | What was used |
| --- | --- |
| [minecraft-data 1.21.11 proto.yml](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/1.21.11/proto.yml) and [26.1 proto.yml](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/proto.yml) | The shape of `block_dig` (player action), `player_input`, `vehicle_move`, `steer_boat` and `client_command`. |
| [ServerboundPlayerActionPacket.Action (NeoForge javadoc)](https://nekoyue.github.io/ForgeJavaDocs-NG/javadoc/1.21.x-neoforge/net/minecraft/network/protocol/game/ServerboundPlayerActionPacket.Action.html) | The list of player actions up to swap-hands (6). The "stab" action after it (7) is not on that page: it is from memory and unconfirmed. |
| [azalea s_player_action.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-protocol/src/packets/game/s_player_action.rs) and [s_player_input.rs](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-protocol/src/packets/game/s_player_input.rs) | A second client's view of the same two packets, to cross-check field order and the input flags (shift to dismount). |

## Bugs, glitches and technical mechanics

| Source | What was used |
| --- | --- |
| [Tutorial: Block and item duplication (Minecraft Wiki)](https://minecraft.wiki/w/Tutorial:Block_and_item_duplication) and [the Fandom copy](https://minecraft.fandom.com/wiki/Tutorials/Block_and_item_duplication) | Which dupers exist (TNT, carpet, rail, string, gravity blocks) and which are patched where. |
| [Gravity Duplication Return (Modrinth)](https://modrinth.com/mod/gravity-duplication-return) | Evidence that sand duping was removed from recent versions (a mod "restores" it); the note tells the bot to test first. |
| [Tutorial: Breaking bedrock (Minecraft Wiki)](https://minecraft.wiki/w/Tutorial:Breaking_bedrock) | That bedrock can be broken with pistons and TNT timing. |
| [Tutorial: Chunk loader (Minecraft Wiki)](https://minecraft.wiki/w/Tutorial:Chunk_loader) | Portals load a 3×3 of chunks for 15 seconds. |
| [Ender Pearl (Minecraft Wiki)](https://minecraft.wiki/w/Ender_Pearl) | Pearl chunk loading and stasis chambers. |
| [MC-54255](https://bugs.mojang.com/browse/MC-54255) (Mojang bug tracker) | Door climbing: standing on a closed door's lower half and jumping to climb it. Listed for 1.7.9 through the 1.9 snapshots, marked Won't Fix. Nothing found says it works on 26.1, so the note tells the bot to try it somewhere safe. |
| [MC-174100](https://bugs-legacy.mojang.com/browse/MC-174100) (Mojang bug tracker) | An open trapdoor above a ladder climbs like the ladder (hardcoded in the game, not a block tag). |
| [Door (Minecraft Fandom)](https://minecraft.fandom.com/wiki/Door) | Doors hold an air pocket under water; background on door behaviour. |

## Air under water

| Source | What was used |
| --- | --- |
| [How to breathe underwater (CurseForge blog)](https://blog.curseforge.com/how-to-breathe-underwater-in-minecraft/) | Doors, bubble columns, Respiration, turtle shells, conduits. |
| [How to breathe underwater (Prima Games)](https://primagames.com/tips/how-to-breathe-underwater-in-minecraft) | The same list, cross-checked; the empty-bucket trick. |
| [Breathing underwater without potions (Fiction Horizon)](https://fictionhorizon.com/heres-how-to-breathe-underwater-in-minecraft-without-potions/) | Non-solid blocks (signs, ladders, doors) holding air. |
| [How to get air underwater (Sportskeeda)](https://www.sportskeeda.com/minecraft/how-get-air-underwater-minecraft) | Soul-sand bubble columns refilling the air bar. |

## The Nether

| Source | What was used |
| --- | --- |
| [Best level for ancient debris (CurseForge blog)](https://blog.curseforge.com/what-is-the-best-level-for-ancient-debris-in-minecraft/) | Y 15 as the best level; bed and TNT mining. |
| [Netherite ore distribution (minecraftmaps.com)](https://www.minecraftmaps.com/tools/ore-distribution/netherite) | The main batch between y 8 and 24, peaking at 16. `stripMine` stands at 15. |
| [Where to find ancient debris (Shockbyte)](https://shockbyte.com/blog/where-to-find-ancient-debris-in-minecraft) | Debris never generates exposed to air. |
| [All types of bastion remnants (Sportskeeda)](https://www.sportskeeda.com/minecraft/all-types-bastion-remnants-structures-minecraft) and [Bastion remnants (Zap-Hosting)](https://zap-hosting.com/en/blog/bastion-remnants-in-minecraft) | The four bastion types (bridge, hoglin stable, housing units, treasure room) and what each holds. |
| [Loot odds (minecraftmaps.com)](https://www.minecraftmaps.com/tools/loot-odds) | The piglin bartering table (ender pearls, fire resistance, obsidian and the rest). |
| [Piglin (Tynker)](https://www.tynker.com/minecraft/mobs/view/piglin/) | Gold armor, and what angers piglins. |
| [MC-172351](https://bugs-legacy.mojang.com/browse/MC-172351) (Mojang bug tracker) and related piglin reports | Piglin anger details: opening chests and mining gold angers them; a plain hopper under a chest doesn't. |
| [Where to find a dried ghast (Sportskeeda)](https://www.sportskeeda.com/minecraft/where-find-dried-ghast-minecraft) and [Dried ghast blocks (BisectHosting)](https://www.bisecthosting.com/blog/minecraft-dried-ghast-blocks-locations-trading-how-to-get) | Dried ghasts by fossils in soul sand valleys, from bartering or crafting; about 20 minutes in water. |
| [Happy ghast (PC Gamer)](https://www.pcgamer.com/games/survival-crafting/minecraft-happy-ghast) | The happy ghast and its harness (1.21.6 and later). |
| [Defeating a Nether fortress (Minecraft Fandom)](https://minecraft.fandom.com/wiki/Tutorials/Defeating_a_Nether_fortress) | Fortress layout, blaze spawners, nether wart rooms, how to fight there. |
| [Which mobs spawn in a Nether fortress (Sportskeeda)](https://sportskeeda.com/minecraft/which-mobs-can-spawn-minecraft-nether-fortress) | Fortress spawn list, wither skeletons. |

## Mining patterns

Used for mining.js (which patterns exist, the spacing between side tunnels, the trapdoor and water ways into a 1x1 tunnel). The numbers here are community rules of thumb, not measurements of ours.

| Source | What was used |
| --- | --- |
| [Mining efficiently in Minecraft (dummies.com)](https://dummies.com/games/mining-efficiently-in-minecraft) | Staircase and branch mining as the standard patterns; never digging straight down. |
| [Most Efficient Branch Mining Technique (Seegras blog)](https://seegras.discordia.ch/Blog/?p=945) | Spacing between side tunnels: 2 blocks between sees everything, 3 digs less for nearly the same ore. |
| [A community document on mining methods](https://docs.google.com/document/d/1qudAuIZ3fghZeDAlrDYd_6F0csL0_HcARDO1LPu5Dfs/export?format=pdf), search digest only | Branch mining, poke holes and their ore-per-block comparisons. |
| [5 best mining methods (Sportskeeda)](https://www.sportskeeda.com/minecraft/5-best-mining-methods-minecraft) | Strip, branch and poke-hole mining side by side. |
| [Minecraft crawl guide (Sportskeeda)](https://www.sportskeeda.com/minecraft/minecraft-crawl-guide-bedrock-java-edition) and [How to crawl in Minecraft (Beebom)](https://beebom.com/how-crawl-minecraft) | Getting into a crawl with a trapdoor (or by swimming into a one-block gap), and 1x1 tunnels dug from a crawl. |
| The 2x1 shaft, the spiral staircase, how a body picks its pose (1.8 / 1.5 / 0.6 high), from memory and from the user's description | Not checked against the game's source; the crawl was only run against the test server with the trapdoor's result played in. |

## Human aim and movement

Used for `look.js` (mouse movement by level) and `scripts/analyze-motion.js`.

| Source | What was used |
| --- | --- |
| Meyer and colleagues' stochastic optimised-submovement model (no link recorded) | A flick is a primary movement plus corrections; endpoint scatter grows with speed and distance; corrections go either way; undershoot is more common downward and on small targets. |
| Fitts's law (standard result; no link recorded) | Movement time from distance and target size, per submovement; the fit used to turn a recording into an aim skill. |
| [arXiv 2002.11596](https://arxiv.org/abs/2002.11596) and [arXiv 2110.00443](https://arxiv.org/abs/2110.00443) | Bell-shaped (minimum-jerk) speed profiles, landing short, then a corrective submovement. |
| A paper from ACC 2008 on undershoot (title and link not recorded) | That primary movements usually undershoot. |
| An eye-tracking study of experienced versus non-FPS players (no link recorded) | Experts usually reach a target in one movement, others need extra corrections; players look at the screen centre most of the time. |
| Mouse sensitivity surveys of competitive players (no link recorded) | About 35 to 60 cm per full turn, so a 180° turn needs a lift of the mouse: the swipe-and-lift above a level-dependent angle. |
| Anti-cheat documentation and discussions: Grim, TruthfulAC, VoidAC (no links recorded) | Rotations are checked against a real sensitivity step; Mineflayer already rounds to 0.15°. |
| EndlessSkys' own recorded play (`npm run record`) | Meant as the reference for aim speed and accuracy (`behavior.aimProfile`). Not yet recorded. |

### Body movement (`natural.js`, `motion.js`, `hands.js`, `crafting.js`, the field of view in `senses.js`)

| Source | What was used |
| --- | --- |
| The game's own entity code (`Entity.push`), from memory; no link, not re-checked against the 26.1 code | How two bodies push each other apart: along the line between them, 0.05 blocks per tick scaled by the overlap. |
| [mineflayer-pathfinder](https://github.com/PrismarineJS/mineflayer-pathfinder) source (`index.js`, `lib/movements.js`), read from `node_modules` | `fullStop` (zero velocity and a snap to the block centre) and when it runs; `placeCost`, `entityCost`, exclusion areas; the node arrival window. |
| [prismarine-windows](https://github.com/PrismarineJS/prismarine-windows) and Mineflayer's `inventory.js` and `craft.js`, read from `node_modules` | Which window clicks Mineflayer predicts correctly, that a cursor correction from the server is dropped, and that `bot.craft` writes the result slot itself. This decided which clicks `crafting.js` uses. |
| String pulling (path smoothing) and pure-pursuit steering, standard techniques; no link | Straightening grid routes into any-angle lines, and steering the feet toward a point further along the route. |
| The game's default field of view (70, up to 110 "Quake Pro") on a 16:9 screen, from memory; worked out by hand | About 51° to each side at 70 and more at higher settings: the 59 to 66° view cone. |
| This project's own measurements on flying-squid 1.16.5 | Distance walked against the straight line, speed tick by tick at arrival, movement during a wait, time per hotbar switch (README, "Moving like a person"). |
| No source | Click and key timings (hotbar key 0.07 to 0.19 s, inventory visit 0.45 to 1.25 s, 3 to 10 menu clicks a second), how often it glances, fidgets or closes a door. These are estimates of ordinary play, to be replaced by EndlessSkys' own recordings (`npm run record`). |

### Swimming and hand accuracy (`swim.js`, and the imprecision in `look.js`, `natural.js`, `hands.js`, `combat.js`)

| Source | What was used |
| --- | --- |
| [azalea](https://github.com/azalea-rs/azalea) source, read directly: [`azalea-physics/src/travel.rs`](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs), `fluids.rs`, `azalea-client/src/plugins/movement.rs` | Water movement as the game does it: drag 0.8 in water and 0.9 while swimming, no fluid gravity while swimming, when sprinting in water starts and stops. |
| prismarine-physics, read from `node_modules` | What the bot's own physics does in water: the 0.04 lift per tick while jump is held, the 0.3 push out of the water when it bumps a bank with room above. It has no swimming and no sinking on sneak; `swim.js` adds both. |
| [mineflayer-pathfinder](https://github.com/PrismarineJS/mineflayer-pathfinder) (`index.js`, `lib/movements.js`, `lib/move.js`) and Mineflayer (`physics.js`, `generic_place.js`, `inventory.js`), read from `node_modules` | In water the pathfinder holds forward and jump and lets go of sprint every tick; it starts a route in the cell below the surface and can't climb a bank that is level with the water; every sprint or sneak change is a packet at once; a block is clicked on its exact middle. |
| [Swim (a Minecraft Wiki mirror)](https://wiki.ronlab.site/content/minecraftwiki_en_all_maxi_2025-11/Swim) and [Swimming (minecraft-archive.fandom.com)](https://minecraft-archive.fandom.com/wiki/Swimming), search digests only | Swimming needs sprint and a head under water; it can't start when too hungry to sprint. The wiki's speed (about 5.6 blocks a second) is higher than what our physics gives (about 3.9); not resolved, and the measured value is what the docs state. |
| Mojang bug reports [MC-248861](https://bugs-legacy.mojang.com/browse/MC-248861), [MC-261018](https://bugs-legacy.mojang.com/browse/MC-261018), [MC-128772](https://bugs-legacy.mojang.com/browse/MC-128772), search digests only | How swimming starts and ends at the surface and in shallow water. |
| [TrueCraft: Entity Movement And Physics](https://github.com/ddevault/TrueCraft/wiki/Entity-Movement-And-Physics), search digest only | Cross-check of drag and gravity values (old versions). |
| [Aqua Affinity (ExitLag)](https://www.exitlag.com/blog/aqua-affinity-minecraft/), [Respiration vs Aqua Affinity (Sportskeeda)](https://sportskeeda.com/minecraft/minecraft-respiration-vs-aqua-affinity-how-different-two-minecraft-enchantments), [Aqua Affinity (Beebom)](https://beebom.com/aqua-affinity-enchantment-minecraft-explained/amp/), [CurseForge blog](https://blog.curseforge.com/how-to-breathe-underwater-in-minecraft/), [MineRank](https://www.minerank.com/blog/breathe-underwater-minecraft), search digests only | 15 seconds of air, air coming back quickly at the surface, mining five times slower with the head under water and five times slower again while floating (one of these disagrees on what Aqua Affinity removes; the knowledge notes say only what they agree on). |
| From memory, not checked against the 26.1 code | How fast the swim direction follows the look (0.085 down, 0.06 up), sinking 0.04 a tick on sneak, how deep the body rides, and whether a player sprint-swimming at the surface breathes (the bot reads the real air bar instead of assuming). |
| This project's own measurements: prismarine-physics 1.21.4 on a made-up pool, and flying-squid 1.16.5 | Swim and paddle times, the air bar over 150 blocks, distance off the line with and without loose headings, head movement while digging, key packets asked for and sent. |
| No source | How far a heading drifts before it is corrected, the beat before the first swing, how the crosshair wanders, where on a face a click lands, how often the wheel is used and overshoots, look-alike slips, strafe hold times. Estimates of ordinary play, to be replaced by EndlessSkys' own recordings (`npm run record`). |

## The research pass on real players and 26.1 (HISTORY.md §49)

The full list, with what each source said and how sure it is, is in [the report](reports/Minecraft%20player%20habits%20and%20niches.md) and the notes under `research_notes/Minecraft player habits and niches/`. These are the sources the code changes rest on.

| Source | What was used |
| --- | --- |
| Vanilla 26.1 code, read through the context lines of mod-loader patches: [NeoForge 26.1.x `LivingEntity.java.patch`](https://raw.githubusercontent.com/neoforged/NeoForge/26.1.x/patches/net/minecraft/world/entity/LivingEntity.java.patch) and [Paper 26.1.2 `LivingEntity.java.patch`](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch) (and their neighbours) | Water movement (drag 0.8 / 0.9, the lift of jump while in water, the hop at a bank), Depth Strider's terms, that a sprinting hit is not a critical hit, the 5-tick pause between dug blocks, the item-use slowdown (0.2), lava halving the fall distance, pointed dripstone's fall rule, that Paper switches the duplication bugs off and vanilla keeps the sand one. |
| [azalea](https://github.com/azalea-rs/azalea) ([`travel.rs`](https://raw.githubusercontent.com/azalea-rs/azalea/main/azalea-physics/src/travel.rs), its client movement plugin) and [Botcraft `PhysicsManager.cpp`](https://raw.githubusercontent.com/adepierre/Botcraft/master/botcraft/src/Game/Physics/PhysicsManager.cpp) | The order of a client tick (key packet, sprint action, the tick's actions, one movement packet, tick end), when the game refuses sprint, the eyes-in-water test 0.111 below the eyes. |
| [Grim 2.0](https://github.com/GrimAnticheat/Grim) ([`PlayerBaseTick.java`](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/predictionengine/PlayerBaseTick.java), [`PacketEntitySelf.java`](https://raw.githubusercontent.com/GrimAnticheat/Grim/2.0/common/src/main/java/ac/grim/grimac/utils/data/packetentity/PacketEntitySelf.java)) and [Sonar](https://github.com/jonesdevelopment/sonar/blob/main/common/src/main/java/xyz/jonesdev/sonar/common/verification/VehicleHandler.java) | What a server-side check expects of an ordinary client: `tick_end` every tick, the full key packet, movement that matches the game's own physics, a hit ray that reaches the target. Used only to behave like the normal game client, never to get around a check. |
| The 26.1 data pack: [misode/mcmeta, `26.1-data` and `26.1-summary`](https://github.com/misode/mcmeta) (for example [item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)), [Misode's version changelogs](https://misode.github.io/versions/?id=26.1&tab=changelog), and `minecraft-data` `pc/26.1` | Weapon speeds (copper axe, hoes by material), tool tiers (gold like wood, copper like stone), ore heights (diamonds), recipes (saddle, lead, name tag, golden dandelion), the barter table, piglin-guarded blocks, loot odds (heavy core, Swift Sneak, heart of the sea), fishing odds, trades, enchantment lists (Lunge from the table), structure spacing, undead mobs. |
| Mojang's changelogs, as search digests: [26.1](https://feedback.minecraft.net/hc/en-us/articles/44551668333837-Minecraft-Java-Edition-26-1), [1.21.11](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem), [1.21.9](https://feedback.minecraft.net/hc/en-us/articles/39966147272589-Minecraft-Java-Edition-1-21-9-The-Copper-Age), [1.21.6](https://feedback.minecraft.net/hc/en-us/articles/37432144057997-Minecraft-Java-Edition-1-21-6-Chase-the-Skies), [1.21.2](https://feedback.minecraft.net/hc/en-us/articles/31261174284557-Minecraft-Java-Edition-1-21-2-Bundles-of-Bravery), and [the 26.1 article](https://www.minecraft.net/en-us/article/minecraft-java-edition-26-1) | What each version added: `tick_end` and `player_input` (1.21.2), the locator bar, craftable saddles and the 12-block lead (1.21.6), copper tools, golems, chests and shelves (1.21.9), spears, nautiluses, floating ridden horses (1.21.11), baby mob looks, the golden dandelion, craftable name tags (26.1). |
| The parkour community's physics reference, mirrored in [ParkourCalculatorMod's docs](https://github.com/Leg0shii/ParkourCalculatorMod/blob/main/docs/reference/mcpk/05-status-effects-tiers-jumps.md) | Jump heights per tick, that sprint-jumping is slower than running with Speed II, block heights and slipperiness. Its jump distances were checked on prismarine-physics before use (the flat 4-block gap did not hold from a plain run-up). |
| Player polls on the Hypixel forums: [scroll wheel or number keys](https://hypixel.net/threads/poll-do-you-use-scroll-wheel-or-number-keys.3901374/), [hotbar vs scroll wheel](https://hypixel.net/threads/hotbar-vs-scrollwheel.1437806/), [number keys or scroll](https://hypixel.net/threads/poll-number-keys-etc-or-scroll.2818308/), [what FOV do you use](https://hypixel.net/threads/what-fov-do-you-use.3024150/); search digests only | That hotbar switching is a personal habit (keys, wheel or both), not chosen by distance; that most practised players raise the FOV above 70. Small polls: the shares in `hands.habitFor` are rounded from them. |
| Reaction-time figures: [a study of reaction time in games (WPI)](https://web.cs.wpi.edu/~claypool/papers/reaction-time/paper.pdf) and web reaction tests quoted in the notes (median about 273 ms); search digests | The floor of about 180 ms for every level below Impossible (`intelligence.reactionAt`). |
| Click-speed write-ups ([DEV: good CPS score](https://dev.to/hammadbutt/what-is-a-good-cps-score-click-speed-breakdown-for-gamers-32h3)) | Ordinary clicking tops out around six or seven a second: the cap on separate crafting clicks. |
| Recorded-play datasets, known but not opened: [VPT](https://arxiv.org/pdf/2206.11795), [BEDD / BASALT](https://arxiv.org/html/2312.02405v1) | Nothing yet. They are where measured turn, glance and key data would come from. |
| This project's own tests on prismarine-physics | The surface band (where the library stops counting water early), swim and paddle times, the treading bob, and the 24 failed flat 4-block jumps. |
| No source found | How players glance, fidget, slip on hotbar keys, pause before digging, strafe and judge fights. Those values remain estimates. |

## Recording other players (HISTORY.md §50)

| Source | What was used |
| --- | --- |
| Replay Mod forum threads on the recording file: [thread 609](https://replaymod.com/forum/thread/609), [thread 2086](https://replaymod.com/forum/thread/2086), [thread 2212](https://replaymod.com/forum/thread/2212), and the [ReplayStudio wiki](https://github.com/ReplayMod/ReplayStudio/wiki) | The `.mcpr` form read and written by `scripts/watch.js`: a zip with `metaData.json` and `recording.tmcpr`, each record a time in ms, a length and one packet. Not yet checked against a file from the mod itself. |
| [Replay Mod overview (9minecraft wiki page)](https://www.9minecraft.net/replay-mod/wiki/) and [ServerReplay on Modrinth](https://modrinth.com/mod/server-replay) | That a replay records the packets the game receives, so it works on any server from the player's own game; server-side recording exists too. |
| [Flashback on Modrinth](https://modrinth.com/mod/flashback) | That it supports 26.1 and has its own file format (not read here). |
| This project's own tests on prismarine-physics | The tick windows for a flat 4-block gap (one tick from a plain run, 2–3 with a hop), Depth Strider walking speeds, the floating pace of a ridden horse. |
| Vanilla 26.1 code through the NeoForge and Paper patches listed above, and the 26.1 data pack (misode/mcmeta) | Depth Strider's terms, water height by level, which mounts float while ridden, the spear's damage, knockback and dismount windows, the drops in `knowledge.NEWER_LOOT`. |

## The Claude API as the bot's model (HISTORY.md §51)

| Source | What was used |
| --- | --- |
| [Claude API pricing](https://platform.claude.com/docs/en/about-claude/pricing) (read December 2026) | Haiku 5.5: $0.10 per million input tokens and $0.50 per million output for prompts up to 100K tokens (five times that above), cache writes 1.25×, cache reads a tenth; the other models' prices in `claude.js` `PRICES`; that Haiku has no fast mode. |
| [OpenAI SDK compatibility](https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk) | Why `provider: "openai"` can't be used for Claude: a temperature below 1 and `response_format: json_object` are refused for current models, thinking can't be turned off, effort is ignored, nothing is cached. |
| [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) | `cache_control` on the system block, the order a cache prefix is built in, the minimum cacheable length, `cache_read_input_tokens` to check it works. |
| The Claude API reference notes for Haiku 5.5 (model migration, structured outputs, thinking and effort) | Thinking on by default and `thinking: disabled` allowed at effort high or below; effort levels and the `medium` default; no temperature; refusals as `stop_reason: "refusal"`; what a JSON schema may contain (`additionalProperties: false`, no number or length limits). |
| [`@anthropic-ai/sdk`](https://github.com/anthropics/anthropic-sdk-typescript) 1.20.0, read from the installed package | `messages.create` options (`signal`, `timeout`, `maxRetries`), the error classes, `models.retrieve`, where the key is read from. |
| This project's own stand-in for the API (`test/claude.test.js`, `test/tools/mock-ollama.js`) | That the route works end to end with the real bot. No real request has been sent to the Claude API from here. |

## Models and training

| Source | What was used |
| --- | --- |
| [Ollama](https://ollama.com), its [model library](https://ollama.com/library) and API docs | Model names and sizes (`qwen3:4b-instruct`, `qwen3:1.7b`), `keep_alive`, `think: false`, JSON-schema `format`, the timing fields, `/api/ps`, the `OLLAMA_*` settings. |
| EndlessSkys' own PC (`ollama ps`, logs, the doctor) | What actually fits on the GTX 1660 Super and how fast it runs. This overrode every published number. |
| [Andy-3.6 model card](https://huggingface.co/Sweaterdog/Andy-3.6/blob/main/README.md), [Andy-3.6-small](https://huggingface.co/Sweaterdog/Andy-3.6-small), [Andy-3.6 on Ollama](https://ollama.com/Sweaterdog/Andy-3.6) | Base model (a 7B Qwen2 distill), reasoning out loud, about 22k Mindcraft prompts, Apache-2.0. |
| [Andy-4 model card](https://huggingface.co/Sweaterdog/Andy-4), [Andy-4 on Ollama](https://ollama.com/Sweaterdog/Andy-4), [Andy-4-micro](https://huggingface.co/Sweaterdog/Andy-4-micro), [Andy-4-tiny](https://huggingface.co/Sweaterdog/Andy-4-tiny), [Andy-4-base](https://huggingface.co/Sweaterdog/Andy-4-base) | Sizes and VRAM needs, the published datasets, training on one RTX 3090, no published benchmarks. Led to "use their data, not their weights". |
| [Mindcraft](https://github.com/kolbytn/mindcraft) | The `!command(args)` format those models speak, translated in `mindcraft.js`. |
| [OpenMOSS/MOSS-ZETA](https://github.com/OpenMOSS/MOSS-ZETA), its [harness README](https://github.com/OpenMOSS/MOSS-ZETA/blob/main/harness/README.md), [OpenMOSS](https://github.com/OpenMOSS) | A GTA V-only screen-to-gamepad agent, about 5 actions a second on an 8×H200 node, weights separate. Nothing adopted. |
| [A post about its 4,000 hours of GTA V recordings](https://x.com/jauneclaude/status/2126279675697914258) | The size of its training data. |
| [Unsloth](https://github.com/unslothai/unsloth) | The fine-tuning recipe in `training/finetune_qwen3_colab.ipynb` (4-bit load, LoRA, training on answers only, GGUF export). Written from its API; not yet run. |

## Voice

| Source | What was used |
| --- | --- |
| [henkelmax/simple-voice-chat](https://github.com/henkelmax/simple-voice-chat) (source, branch 1.21.5) | The whole protocol in `svc.js`: the plugin-channel handshake, the encrypted UDP packets and their ids, compatibility version 21. |
| [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (and its model release files) | The local text-to-speech in `scripts/voice-server.py`; the fp32 model is the one to use. |
| faster-whisper (project benchmark; no link recorded) | Expected speech-recognition speed: the small int8 model at about 7.6× real time on an i7-12700K. |

## Servers, proxies and accounts

| Source | What was used |
| --- | --- |
| [ViaProxy](https://github.com/ViaVersion/ViaProxy) | Joining newer or Bedrock servers through a proxy; its default bind; supported versions. |
| [ViaBedrock](https://github.com/RaphiMC/ViaBedrock#features) | What the Bedrock route can't do (block breaking, inventories, mob sounds); form menus marked as very early. |
| [Geyser and Floodgate](https://geysermc.org) | Bedrock players on Java servers, their own UUIDs, name prefixes. |
| [FastLogin](https://www.spigotmc.org/resources/fastlogin.14153/), [AuthMe Reloaded](https://www.spigotmc.org/resources/authmereloaded.6269/), [ProtocolLib](https://www.spigotmc.org/resources/protocollib.1997/) | Letting an offline bot onto an online-mode server while every premium player keeps their UUID (SETUP.md 6D). |
| [Paper downloads](https://papermc.io/downloads/paper), [Adoptium](https://adoptium.net), [Node.js](https://nodejs.org), [Git](https://git-scm.com), [Python](https://www.python.org/downloads/) | Linked in the setup guides as where to download things. |
| EndlessSkys' own server and logs | The whitelist's case-sensitive offline UUIDs, duplicate chat lines on 26.1, crafting that the server didn't complete, and that the server is vanilla. |

## Code and data read directly

These ship with the project (`node_modules`) and were read as the source of truth for how things behave.

| Source | What was used |
| --- | --- |
| Mineflayer and mineflayer-pathfinder (source) | Everything about the client: events, physics timing, how paths are walked, the bugs worked around (dismount key, credits answer, crafting without waiting for the server). |
| minecraft-data | Items, blocks, recipes, loot tables, food values, protocol definitions per version. Every "what is this item for" note and every recipe comes from here. |
| prismarine-physics | The movement engine the parkour and jump tests run on. |
| prismarine-viewer | The older browser view, its camera tweens (the jitter fix) and shipped textures. |
| [misode/mcmeta](https://github.com/misode/mcmeta) (a public mirror of the game's own files, per version) | What the browser view draws blocks from: block state files, models, the texture picture, animation timings, biome colours and colour maps, dimension settings. Fetched onto the user's PC at the first viewer start; nothing of it is in this repository. |
| [Mojang/bedrock-samples](https://github.com/Mojang/bedrock-samples) (tag `v1.26.70.3`) | The creature models and textures the browser view draws (Mojang's published sample resource pack). Fetched onto the user's PC; `web/mob-index.json` only lists which file each creature uses. |
| The game's rendering rules, from memory | The light map, corner shadows, how a block picks one of several looks, chest/bed/sign/hanging sign/pot/bell shapes, biome colour blending. Not checked against the game's source here; differences are possible. |
| Mojang's `server.jar` for 26.1 and 26.1.2 ([version list](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json), [download page](https://www.minecraft.net/download/server)) | The real server the checks in `test/tools/vanilla.js` run on, and its own lists of blocks, items and sounds (`--reports`), which showed where the client library's data is wrong. Not in the repository. |
| [Ollama's image](https://hub.docker.com/r/ollama/ollama) and [Docker's Qwen3 models](https://hub.docker.com/r/ai/qwen3) on Docker Hub | Where the model program and the Qwen3 files came from for the runs with a real model on the cloud machine. The user's own copies come from Ollama. |
| flying-squid | The test server, and its long list of differences from a real one (test/tools/README.md). |

## What the running bot looks up itself

Only Master and Impossible bots, with `research.enabled` (see `research.js`): [DuckDuckGo's HTML search](https://html.duckduckgo.com/html/) (or SearXNG or Brave if configured) and the [Minecraft Wiki API](https://minecraft.wiki/api.php). What it finds is saved in its own notes, not here.
