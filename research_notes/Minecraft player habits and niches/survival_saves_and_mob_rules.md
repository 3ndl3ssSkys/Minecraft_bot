# Survival saves, hazard escapes and mob rules in Minecraft Java 26.1

How to read these notes

- **Version pin.** "26.1 data" = the vanilla data pack and reports of Java 26.1 (release 2026-03-24, data version 4786) as mirrored by misode/mcmeta. "26.1.2 code" = unmodified vanilla lines that appear as context (or as removed `-` lines) in PaperMC's patch files for 26.1.2. Both are primary evidence for 26.1.x. "Wiki" = minecraft.wiki read through search digests only (the site does not resolve from this session), so wiki facts are not pinned to 26.1 unless the digest said so.
- **Confidence.** High = seen in 26.1 data or 26.1.2 code. Medium = wiki digest or Mojang changelog. Low = secondary guide, bug report, or a single digest.
- **Level** (beginner / average / experienced / expert / technical) is my assessment of who typically knows the trick. No survey data was found for any of them (see Gaps).
- **Research limits.** The session's web-search budget ran out after about 24 searches; minecraft.wiki, minecraft.fandom.com and mojira.dev do not resolve. Everything I could not source is in a Gaps list, marked "from memory" where I give a value anyway. Nothing in a Gaps list should be treated as verified.
- Health numbers are in health points (2 = one heart). 20 ticks = 1 second.

## Fall damage: formula, landing blocks, saves, and which the bot gets right

### Takeaway
Every landing rule the bot uses is confirmed for 26.1 except two: lava does not cancel a fall (it only halves the fall distance per tick spent in it), and landing on a pointed dripstone tip is missing (26.1.2: fall distance + 2.5, damage ×2). Boats did not stop negating fall damage in Java: the opposite happened, 1.21.2 removed the old bug where certain heights broke the boat and hurt the rider, so the boat clutch is reliable at every height in 26.1.

### Cited Findings

Formula and reductions

- Default `safe_fall_distance` is 3.0 (range −1024..1024), `fall_damage_multiplier` 1.0 (0..100), `gravity` 0.08, `block_interaction_range` 4.5, `entity_interaction_range` 3.0 in 26.1. High — [minecraft-data 26.1 attributes](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/attributes.json) (read from the bot's installed copy of the package)
- Fall damage depends on the change in Y, not on speed; most mobs take about 1 point per block beyond their safe fall distance. Medium — [Wiki: Damage](https://minecraft.wiki/w/Damage)
- Fall damage, ender pearl damage and stalagmite damage all ignore armor points (tag `bypasses_armor` holds `fall`, `ender_pearl`, `stalagmite`, also `drown`, `in_wall`, `on_fire`, `freeze`, `starve`, `sonic_boom`, `magic`, `wither`, `out_of_world`). High — [26.1 bypasses_armor tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_armor.json)
- Feather Falling gives 3 protection points per level against the `is_fall` damage types (`fall`, `ender_pearl`, `stalagmite`); Protection gives 1 per level against everything that does not bypass invulnerability. So Feather Falling also cuts pearl damage and dripstone landings. High — [26.1 feather_falling](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/feather_falling.json), [26.1 protection](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/protection.json), [26.1 is_fall tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/is_fall.json)
- Mobs that never take fall damage in 26.1: iron golem, snow golem, copper golem, shulker, allay, bat, bee, blaze, cat, chicken, ghast, happy ghast, phantom, magma cube, ocelot, parrot, wither, breeze. High — [26.1 fall_damage_immune tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/fall_damage_immune.json)
- A creative-style flying ability (`mayfly`) skips fall damage entirely; fall damage has its own game rule, `fall_damage`. High — [26.1.2 code: Player](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch), [26.1 commands report](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/commands/data.json)

Landing blocks and things that reset the fall

| Thing | Rule and numbers | Level (my assessment) | 26.1 | Confidence, source |
| --- | --- | --- | --- | --- |
| Water | Any depth cancels the fall, as long as the water is touched before the ground | beginner | works | Medium — [Wiki: Damage](https://minecraft.wiki/w/Damage) |
| Slime block | No fall damage, sneaking or not; sneaking only stops the bounce. The sneaking behaviour changed in Java 1.21.2 | average | works | Medium — [Wiki: Slime Block](https://minecraft.wiki/w/Slime_Block) |
| Hay bale | Damage cut to 20% (80% off). The "hay bale clutch" is "not absolute" from big heights | average | works | Medium — [Wiki: Hay Bale](https://minecraft.wiki/w/Hay_Bale), [Wiki: Tutorial Breaking a fall](https://minecraft.wiki/w/Tutorial:Breaking_a_fall) |
| Honey block | 80% off | experienced | works | Medium — [Wiki: Honey Block](https://minecraft.wiki/w/Honey_Block) |
| Cobweb, sweet berry bush | In the block tag `fall_damage_resetting` | average (web), experienced (bush) | works | High — [26.1 fall_damage_resetting tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/fall_damage_resetting.json) |
| Ladder, vine, scaffolding, weeping vines, twisting vines, cave vines (all with their `_plant` forms) | The `climbable` tag, which is included in `fall_damage_resetting`: being inside one resets the fall | experienced | works | High — [26.1 climbable tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/climbable.json) |
| Powder snow | Entering it while falling resets the fall (the block slows the entity with `makeStuckInBlock(0.9, 1.5, 0.9)`) | experienced | works | Medium — [Wiki translation of Damage](https://minecraft.wiki/w/Minecraft_Wiki:Projects/Romanian_translation/Daune), [26.1.2 code: PowderSnowBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/PowderSnowBlock.java.patch) |
| Lava | Does NOT cancel: `if (isInLava()) fallDistance *= 0.5` each tick in lava. A Reddit case reported by Sportskeeda: a player with fire resistance died of fall damage landing in a lava pool | average | works as described | High for the code, Low for the anecdote — [26.1.2 code: Entity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch), [Sportskeeda](https://www.sportskeeda.com/minecraft/news-minecraft-redditor-sparks-debate-taking-fall-damage-despite-jumping-lava) |
| Pointed dripstone tip (stalagmite) | `causeFallDamage(fallDistance + 2.5, 2.0F, stalagmite)`: 2.5 blocks are added to the fall and the result is doubled. Feather Falling applies (it is an `is_fall` type) | average (that it hurts), technical (numbers) | works | High — [26.1.2 code: PointedDripstoneBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/PointedDripstoneBlock.java.patch) |
| Falling stalactite | 6 damage per block fallen in Java, capped at 40 (20 hearts); Bedrock is much weaker. Falling blocks default to a 40 cap; `falling_stalactite`, `falling_anvil`, `falling_block` damage the helmet | experienced | works | Low/Medium for 6 per block ([Sportskeeda guide](https://www.sportskeeda.com/minecraft/minecraft-pointed-dripstone-guide-generation-get-uses), [MCPE-119542](https://bugs.mojang.com/browse/MCPE-119542)); High for the cap and helmet ([26.1.2 code: FallingBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/item/FallingBlockEntity.java.patch), [26.1 damages_helmet tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/damages_helmet.json)) |
| Farmland | Landing on it tramples it with chance `fallDistance − 0.5` (only for entities bigger than about 0.512 blocks³) | experienced | works | High — [26.1.2 code: FarmlandBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/FarmlandBlock.java.patch) |

Vehicles and mounts

- Java: boats "completely nullify fall damage for themselves and any players/mobs inside". Before 1.21.2, falls of exactly 12, 13, 49, 51, 111, 114, 198, 202, 310 or 315 blocks destroyed the boat and hurt the rider (MC-119369); 1.21.2 fixed it, and snapshot 24w37a removed the last of the old boat-breaking code. So in 26.1 the boat clutch has no bad heights. Medium — [Wiki: Boat](https://minecraft.wiki/w/Boat), [Wiki: Java Edition 1.21.2](https://minecraft.wiki/w/Java_Edition_1.21.2), [MC-119369](https://bugs.mojang.com/browse/MC-119369)
- One Java bug report says a boat clutch right after a wind-charge launch still deals fall damage (I could not open the report to see its resolution). Low — [search result set incl. MC-273214 / MC-272947](https://bugs.mojang.com/browse/MC-273214)
- Bedrock is unclear: one report titled "Boats no longer negate fall damage" was fixed in 1.20.40, another says players are immune in boats "just like in Java" (Works As Intended). I found nothing saying Bedrock removed the mechanic. Low — [MCPE-182459](https://bugs.mojang.com/browse/MCPE-182459), [MCPE-152753](https://bugs.mojang.com/browse/MCPE-152753)
- If a mount is immune to fall damage, nothing is passed on to its passengers. Happy ghasts and ghasts are immune by tag. Medium — [Wiki: Riding](https://minecraft.wiki/w/Riding), [26.1 fall_damage_immune tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/fall_damage_immune.json)
- The `fall_damage_multiplier` and `safe_fall_distance` attributes do not work properly on horses, donkeys, mules, llamas and camels (they use their own fall rule). Medium — [MC-270117](https://bugs.mojang.com/browse/MC-270117), [MC-270116](https://bugs.mojang.com/browse/MC-270116)

Items and tricks

| Trick | Rule and numbers | Level (my assessment) | 26.1 | Confidence, source |
| --- | --- | --- | --- | --- |
| Water bucket ("MLG") | Water of any depth counts if touched before the ground. Fails on slabs in some cases. A bug report notes the clutch "does depend on height" (placement can fail at extreme speeds). Reach for placing is 4.5 blocks | experienced; reliable only for expert | works; not in the Nether (water evaporates there) | Medium — [Wiki: Damage](https://minecraft.wiki/w/Damage), [Pro Game Guides](https://progameguides.com/minecraft/how-to-water-bucket-clutch-in-minecraft/), [MC-279013](https://bugs-legacy.mojang.com/browse/MC-279013), [26.1 the_nether dimension type](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json) |
| Powder snow bucket | Same idea; the evaporation check is only for water (`WATER_EVAPORATES && content.is(WATER)`), so it works in the Nether | expert | works | High for the Nether part — [26.1.2 code: BucketItem](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/BucketItem.java.patch) |
| Ender pearl thrown down | On landing: `resetFallDistance()` then 5.0 damage of type `ender_pearl` (a fall type, so Feather Falling reduces it; armor does not). 1 s cooldown. 5% chance of an endermite | experienced | works | High — [26.1.2 code: ThrownEnderpearl](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownEnderpearl.java.patch), [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) |
| Wind charge under the feet | A player launched by a player- or dispenser-fired wind charge only accumulates fall damage below the Y level where the burst hit (Java 1.21; broken in 1.21-pre1, fixed in pre4). 0.5 s cooldown. Wind Burst (the mace enchantment) does not negate fall damage | experienced | works | Medium — [Wiki: Wind Charge](https://minecraft.wiki/w/Wind_Charge), [Wiki: Java Edition 1.21](https://minecraft.wiki/w/Java_Edition_1.21), [Wiki: Wind Burst](https://minecraft.wiki/w/Wind_Burst) |
| Mace smash on a mob | A smash needs a fall of at least 1.5 blocks; a smash that lands sets vertical speed to 0.01 and ignores fall damage from that impulse | expert | works | High for the code, Low for 1.5 — [26.1.2 code: MaceItem](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/MaceItem.java.patch), [Sportskeeda](https://sportskeeda.com/minecraft/minecraft-1-21-mace-weapon-s-risk-reward-mechanic-explained) |
| Totem of undying | On a death it clears all effects, then gives Regeneration II for 45 s, Absorption II for 5 s and Fire Resistance for 40 s | average | works | High — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) |
| Chorus fruit | 1.6 s to eat, 1 s cooldown, random teleport; can always be eaten | experienced | teleport works; fall reset not verified | High for timings — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json) |
| Riptide trident | Launches with `push` and a 20-tick spin attack; no fall reset is visible in the code context I could read | expert | launch works; fall reset not verified | Low — [26.1.2 code: TridentItem](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/item/TridentItem.java.patch) |
| Holding the place button | Speedrun forum posts: holding the button works for ladder, water bucket and hay bale clutches; spamming too early fails (Bedrock category) | experienced | Bedrock source; Java unverified | Low — [speedrun.com thread](https://www.speedrun.com/mcbe/forums/j0dd4) |

Who pulls a water clutch off

- A Planet Minecraft tutorial says "many players still are unable to" water-bucket clutch; no numbers. Low — [Planet Minecraft](https://www.planetminecraft.com/blog/how-to-actually-water-bucket-clutch/)
- A mod exists purely to land water clutches for the player "with natural, human-like timing", which shows the trick is not routine for ordinary players. Low — [Modrinth project](https://modrinth.com/project/RIZyD6HA)

Bot-value verdicts (reflexes.js, knowledge.js)

| Bot value | Verdict | Basis |
| --- | --- | --- |
| Safe fall distance 3, multiplier 1 | matches | 26.1 attributes |
| `Math.ceil(distance − 3 − jumpBoost)` | could not verify the rounding or the jump-boost term | not visible in any source I could read (see Gaps) |
| Feather Falling 3 per level, Protection 1 per level | matches | 26.1 enchantment data |
| EPF cap 20, 4% each | could not verify this session | not in the data files |
| Pearl residual 5, reduced by the fall-armor factor | matches | 26.1.2 code + `is_fall` tag |
| Slime 0, hay 0.2, honey 0.2 | matches | wiki |
| Bed 0.5 | could not verify | no source reached |
| PASS_THROUGH = 0 damage for water, cobweb, sweet berry bush, ladder, vine, scaffolding, twisting/weeping/cave vines, powder snow | matches | 26.1 tags, wiki |
| PASS_THROUGH = 0 damage for lava | differs | lava halves the fall distance per tick, it does not reset it |
| No rule for pointed dripstone | differs (missing) | +2.5 blocks and ×2 in 26.1.2 |
| `PLACE_HEIGHT` 2.8 "4.5 from the eyes" | matches | reach 4.5 − eye height 1.62 = 2.88 |
| Clutch window about 1.7 ticks at a 20-block fall | could not verify (arithmetic only; consistent with reach 4.5) | no measurement found |
| Boat clutch cancels the fall | matches, and safer than before 1.21.2 | wiki |
| Mace on a mob cancels the fall | matches | 26.1.2 code |
| Mounting a horse or minecart mid-fall saves you | could not verify | only the general wiki Riding rule was reachable |
| Totem as a last resort | matches | 26.1 item components |
| Powder snow bucket works in the Nether, water does not | matches | 26.1.2 BucketItem, dimension data |
| Success chance by skill; "how often good players fail" | could not verify | no data found |

### Inferences
- A one-block-deep lava pool gives one or two ticks of halving, so roughly a quarter to a half of a long fall still counts. The bot should treat lava as "halves per tick" and never as a soft landing.
- Landing on a stalagmite tip from h blocks costs about 2 × (h − 0.5) before enchantments: a 3-block fall, harmless on stone, costs about 5. Worth a `landingFactor` entry, and a reason to keep `pointed_dripstone` in the pathfinder's avoid list.
- With reach 4.5 the water must be placed in the last 2.88 blocks of the fall. At about 1.6 blocks per tick that is under two ticks; with a 50 ms server tick and normal latency the click has to be sent before the block is "really" in reach. This is why the trick is unreliable for most people and why speedrun advice is to hold the button down. A bot that succeeds every time at Advanced level would look inhuman; the existing `× 0.65` under 1.2 ticks and `× 0.3` under 0.8 ticks are a reasonable shape.
- Since 1.21.2 the boat clutch is the most forgiving save a player can carry (no source block to aim at, any height). Rating it harder than the water bucket (bot: level 6, need 0.84) reflects that fewer players know it, not that it is harder to execute.
- Sweet berry bushes, cobwebs and all vines are data-driven in 26.1 (a block tag), so a server data pack can change them. The bot can trust them on vanilla.
- My level assessments: beginner knows water; average knows slime, hay, "do not jump on dripstone", totems; experienced does the water bucket in calm conditions, ladders/vines, pearls, wind charges; expert adds boat, powder snow bucket, mace, clutching under pressure; technical knows the numbers (tags, +2.5 ×2, the 1.21.2 boat fix).

### Gaps
- Exact rounding of fall damage in 26.1 (ceil vs floor) and how Jump Boost enters it: not visible in any reachable source. From memory, unverified: Jump Boost adds 1 block of safe fall per level, and the rounding changed when fall distance became double precision around 1.21.5.
- Bed landing (50%) and the mob version of the fall formula for horses and camels: not reached. From memory, unverified: beds halve the damage and bounce.
- Elytra deploy, slow falling, levitation, chorus fruit and riptide fall resets: not confirmed in any source I could read.
- Bubble columns as a landing: not separately confirmed (they are water blocks).
- Twisting-vine and ladder "clutch" timing, the crouch-at-the-edge behaviour and the wall-pearl trick: no source reached.
- Whether mounting a standing horse, pig, strider or camel mid-fall resets the rider's fall in 26.1: only the wiki's general Riding rule was reachable.
- Real success rates for the water clutch by player level, and how often good players fail: no data found. The searches returned tutorials and bug reports only.
- When the dripstone constant changed from the older documented +2 to +2.5.

## Lava and fire

### Takeaway
Lava hits for 4 each half second and re-arms 15 seconds of burning every tick you are in it, so the burn afterwards is the bigger killer; fire blocks arm 8 seconds. In the Nether a water bucket does nothing, so the real escapes are fire resistance, blocks, a pearl, a powder snow bucket or a water cauldron.

### Cited Findings
- `lavaHurt()` deals 4.0 damage of type `lava`; `lavaIgnite()` calls `igniteForSeconds(15)` every tick in lava. High — [26.1.2 code: Entity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch)
- Lava damage lands as 4 every half second (two hearts each half second); an older bug report's code snippet shows the same 15 s and 4.0. Medium — [Sportskeeda](https://www.sportskeeda.com/esports/how-find-lava-minecraft), [MC-192136](https://bugs.mojang.com/browse/MC-192136)
- Standing in a fire block: 1 heart per half second; burning after leaving: half a heart to a heart per second depending on the source's wording ("1 per second" outside the fire block). Medium — [Fandom wiki: Fire](https://minecraft.fandom.com/wiki/Fire) (search digest)
- Fire blocks set 8 s of burning (`igniteForSeconds(8)`), lightning also 8 s. High — [26.1.2 code: BaseFireBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/BaseFireBlock.java.patch), [26.1.2 code: Entity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch)
- Fire-type damage in 26.1: `in_fire`, `campfire`, `on_fire`, `lava`, `hot_floor`, fireballs. `on_fire` ignores armor; lava, in_fire, hot_floor, campfire, cactus, berry bush, lightning, falling anvils and stalactites cannot be blocked with a shield. High — [26.1 is_fire tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/is_fire.json), [26.1 bypasses_shield tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_shield.json)
- There is a `burning_time` attribute (default 1.0) that scales how long an entity burns. High — [minecraft-data 26.1 attributes](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/attributes.json)
- A water cauldron puts a burning entity out and loses a level. High — [26.1.2 code: LayeredCauldronBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/LayeredCauldronBlock.java.patch)
- Powder snow puts a burning entity out; the block is destroyed when a burning entity enters it. High — [26.1.2 code: PowderSnowBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/PowderSnowBlock.java.patch)
- Nether rules in 26.1 data: `water_evaporates: true`, `fast_lava: true`, beds explode, respawn anchors work. High — [26.1 the_nether dimension type](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json)
- A totem gives 40 s of Fire Resistance when it pops, which is what gets a player out of lava after a "death". High — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Piglins barter fire resistance potions (drinkable weight 8, splash weight 8, of 469) and the Nether trade is the usual source. High — [26.1 piglin_bartering loot table](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/loot_table/gameplay/piglin_bartering.json)
- General guides list fire resistance and "water above yourself" as lava escapes, and note that water is not available in the Nether. Low — [Sportskeeda: survive lava](https://sportskeeda.com/minecraft/top-5-ways-survive-lava-minecraft)
- A 2025 snapshot (25w09a) fixed entities burning from lava their hitbox was not actually touching. Low — [Sportskeeda on 25w09a](https://sportskeeda.com/minecraft/mojang-fixes-glaring-issue-lava-latest-minecraft-snapshot-25w09a)

Bot-value verdicts

| Bot value | Verdict | Basis |
| --- | --- | --- |
| Pour water on lava / on self, never in the Nether | matches | water evaporates in the Nether (26.1 data) |
| Fire resistance lets you swim out | matches | damage types are fire types; totem data |
| `damage += 14` for landing in lava without fire resistance | could not verify (a heuristic) | lava is 4 per half second plus up to 15 s of burning |
| `HOT` = lava, magma, fire, soul fire, campfire | matches | 26.1 `is_fire` and `burn_from_stepping` tags |

### Inferences
- In lava without fire resistance a player loses 8 a second from the lava and then burns for up to 15 s at roughly 1 a second: about 3 seconds in lava plus the burn kills an unarmored player from full health. Getting out fast matters more than anything else, then water, a cauldron, powder snow or rain to stop the burn.
- What players do in Nether lava, by level (my assessment, no source): beginners swim and die; average players hold jump and swim to the nearest bank; experienced players place blocks under or beside themselves while swimming and drink fire resistance; experts pearl out or carry a fire resistance potion on the hotbar for bastions and lava lakes. A powder snow bucket placed at the bank also works because only water evaporates.
- The bot's lava reflex could add: a carried water cauldron is useless mid-swim, but standing in rain or a filled cauldron ends the burn afterwards.

### Gaps
- Exact burn damage per second and the invulnerability-frame arithmetic for lava in 26.1: only secondary sources reached.
- Whether rain puts players out in 26.1 and how fast: not reached (from memory, unverified: yes, immediately).
- Soul fire and soul campfire doing double damage: not reached.
- Speedrun-community advice for lava (MCSR): the search returned only general guides.
- Swimming speed in lava and whether jumping out works as in water: not reached.

## Drowning and air tricks

### Takeaway
The door trick is confirmed for 26.1 by the block data: doors and fence gates still cannot hold water, while signs, ladders and trapdoors can and therefore give no air. Bubble columns give air back over both magma and soul sand. The empty-bucket trick could not be confirmed for 26.1 and at best yields a fraction of the bar per use.

### Cited Findings
- Maximum air is 300 ticks (15 s). High — [26.1.2 code: Entity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch)
- Damage starts at an air value of −20, so the first hit comes at about 16 s; drowning then deals 2 per second and air resets to 0 after each hit. Medium — [Wiki: Damage](https://minecraft.wiki/w/Damage), [Wiki: Water](https://minecraft.wiki/w/Water)
- Air comes back when the player is no longer submerged OR is in a bubble column, at 1 bubble every 4 ticks (0.2 s), so a full bar takes about 2 s. Medium — [Wiki: Damage](https://minecraft.wiki/w/Damage)
- Both kinds of bubble column exist as tags: magma block drags down, soul sand pushes up. High — [26.1 drag_down tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/enables_bubble_column_drag_down.json), [26.1 push_up tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/enables_bubble_column_push_up.json)
- The turtle shell's Water Breathing does not recharge inside a bubble column. Medium — [Wiki: Turtle Shell](https://minecraft.wiki/w/Turtle_Shell)
- Block states in 26.1: NOT waterloggable — every door (oak, iron, copper), fence gates, torches, banners, beds, pressure plates, buttons, levers, sugar cane, carpets, cake, bells, hoppers, anvils, brewing stands, enchanting tables, lecterns, composters, grindstones, stonecutters. Waterloggable — signs (standing, wall, hanging), ladders, trapdoors, scaffolding, fences, glass panes, iron bars, slabs, stairs, chests, lanterns, campfires, candles, rails, conduits, leaves, shelves, decorated pots. High — [26.1 block states report](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/blocks/data.json)
- Guides describe a door placed under water in Java as an instant two-block air pocket; forum posts say doors stack and the air does not run out; Bedrock doors flood. Low — [Sportskeeda: air pockets](https://www.sportskeeda.com/minecraft/how-make-air-pockets-minecraft), [Minecraft feedback post](https://feedback.minecraft.net/hc/en-us/community/posts/26643571173517-Doors-on-ocean-floors)
- A (duplicate) Java bug report describes the air bubbles flickering inside a "bucket-made air pocket", so the bucket pocket was a known thing in the 1.13 era. Low — [MC-127133](https://bugs-legacy.mojang.com/browse/MC-127133)
- Respiration adds 1 to the `oxygen_bonus` attribute per level (max III); the wiki gives 16 s of air without it and 32 s on average with Respiration I. High for the attribute, Medium for the times — [26.1 respiration](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/respiration.json), [Wiki: Respiration](https://minecraft.wiki/w/Respiration)
- Sponge: absorbs by a breadth-first search to depth 6, at most 65 blocks. High — [26.1.2 code: SpongeBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/SpongeBlock.java.patch)
- Conduit: Conduit Power is re-applied for 260 ticks at a time; range is 16 blocks per 7 frame blocks; it hits hostile mobs for 4 magic damage. High — [26.1.2 code: ConduitBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/entity/ConduitBlockEntity.java.patch)
- 1.21.11 added the nautilus mount and the Breath of the Nautilus effect, which "pauses player oxygen consumption (but does not replenish oxygen)"; a tamed nautilus is tamed and bred with pufferfish (item or bucket) with a 1 in 3 chance per feed. High for 1 in 3 and the item tag, Medium for the effect — [Minecraft 1.21.11 changelog](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem), [26.1.2 code: AbstractNautilus](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/nautilus/AbstractNautilus.java.patch), [26.1 nautilus_taming_items](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/nautilus_taming_items.json)
- Mobs that breathe under water in 26.1: all undead, axolotl, frog, guardians, turtle, squid, fish, tadpole, armor stand, copper golem, nautilus. Drowning has its own game rule `drowning_damage`. High — [26.1 can_breathe_under_water tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/can_breathe_under_water.json), [26.1 commands report](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/commands/data.json)

Air tricks, one by one

| Trick | Works in Java 26.1? | Level (my assessment) | Confidence, source |
| --- | --- | --- | --- |
| Door on the sea floor, stand in it | Yes: doors cannot be waterlogged, so the eye block is not water and air regenerates | experienced | High (block data) + Low (guides) — sources above |
| Fence gate at head height | Yes by the same block rule | experienced | High (block data) |
| Banner, sugar cane, pressure plate, bed, cake and other non-waterloggable blocks at head height | Yes by the same rule (they displace the water block) | technical | High (block data); behaviour in play not observed |
| Sign | No: signs are waterloggable (the old trick died with 1.13-style waterlogging) | — | High (block data) |
| Ladder | No: waterloggable | — | High (block data) |
| Trapdoor | No: waterloggable | — | High (block data) |
| Torch | Not confirmed: a torch is not waterloggable but does not survive in water; whether placing one gives a usable tick of air in 26.1 was not verified | — | Low |
| Soul sand bubble column | Yes, air regenerates and it lifts you | average | Medium (wiki) + High (tags) |
| Magma bubble column | Yes, air regenerates, but it drags you down onto the magma, which burns unless you sneak | experienced | Medium (wiki) + High (tags, MagmaBlock code) |
| Empty bucket on the water at your face | Could not verify for 26.1 | expert | Low (MC-127133 only) |
| Place a block at head height and break it | Could not verify | expert | none found |
| Sponge | Yes, removes up to 65 water blocks | average | High (code) |
| Conduit | Yes | experienced | High (code) |
| Turtle shell, Respiration, water breathing potion | Yes | average | High/Medium (data, wiki) |
| Riding a nautilus (1.21.11+) | Pauses air loss, does not refill | experienced | Medium (changelog) |

Bot-value verdicts

| Bot value | Verdict | Basis |
| --- | --- | --- |
| Step 1: water breathing potion | matches | standard; effect list in 26.1 |
| Step 2: bubble column within 6 blocks, "over magma or soul sand" | matches; prefer soul sand | wiki + tags; magma drags down and burns |
| Step 3: a door on the floor (mid levels) | matches for Java 26.1 | doors not waterloggable in the 26.1 block report |
| Step 4: empty bucket at the face (high levels) | could not verify | only an old duplicate bug report mentions bucket air pockets |
| Step 5: nearest air | matches | wiki |
| knowledge.js: "15 seconds of air, then damage every second", "refills within a couple of seconds" | matches | 300 ticks, 2 per second, 1 bubble per 4 ticks |
| knowledge.js: "Respiration adds 15 seconds per level" | matches | wiki: 16 s to 32 s with level I |
| knowledge.js: nautilus "is said to keep your air from running out" | matches, can be firmer: it pauses air loss and does not refill | 1.21.11 changelog |

### Inferences
- The bot's door step is sound, but it should stand so that its eyes are in the door's upper half and stay until the bar is full (about 2 s by the wiki's rate).
- The bucket trick removes one source block; with sources on both sides the block refills at the next water flow tick (5 ticks, from memory). That is at most one bubble or so per scoop. It is a last-moment stall, which is how the bot already uses it (air ≤ 2 and no air within 8 blocks). Keep it rated as a high-level trick and expect it to fail often.
- A cheaper mid-level alternative the bot does not use: a fence gate or a banner at head height works exactly like the door and is more often in a pocket.
- In a magma column the bot should hold sneak (magma only burns entities that are not "stepping carefully") or leave as soon as the bar is back.

### Gaps
- No source reached that states, for 26.1 specifically, that standing in a door block regenerates air; the conclusion rests on the block data plus the wiki's "no longer submerged" rule.
- The air regeneration rate: the wiki digest says 1 bubble per 4 ticks; my memory of the code is +4 air per tick (3.75 s for a full bar). Unresolved.
- Empty bucket, place-and-break, torch: no confirmation for 26.1.
- Turtle shell duration (from memory, unverified: 10 s of Water Breathing on entering water).
- How many players know the door trick versus the bubble column: no data.

## Other hazards: suffocation, damaging blocks, freezing, sculk and the warden, explosions, the void

### Takeaway
Most block hazards deal 1 per hit and have one simple counter each (sneak on magma, any leather piece against freezing, wool against sculk). Explosions hurt out to twice their power in blocks, so the safe distance from TNT is 8 blocks and from a creeper 6, and the bot's 7-block TNT trigger is slightly short.

### Cited Findings
- Magma block: 1 damage of type `hot_floor` per step unless the entity is "stepping carefully" (sneaking). Frost Walker grants immunity to the `burn_from_stepping` types, which in 26.1 are `hot_floor` and `campfire`. High — [26.1.2 code: MagmaBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/MagmaBlock.java.patch), [26.1 frost_walker](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/enchantment/frost_walker.json), [26.1 burn_from_stepping tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/burn_from_stepping.json)
- Cactus: 1 damage on contact. High — [26.1.2 code: CactusBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/CactusBlock.java.patch)
- Sweet berry bush: slows to (0.8, 0.75, 0.8) of movement and deals 1 damage only while the entity moves (≥ 0.003 per tick horizontally) and the bush is past age 0; foxes and bees are exempt. High — [26.1.2 code: SweetBerryBushBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/SweetBerryBushBlock.java.patch)
- Wither rose: applies the Wither effect to living things inside it, not on Peaceful. High — [26.1.2 code: WitherRoseBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/WitherRoseBlock.java.patch)
- Campfire: damages living entities standing in it while lit. High — [26.1.2 code: CampfireBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/CampfireBlock.java.patch)
- Powder snow freezing: wearing ANY leather armor piece (boots, leggings, chestplate, helmet; leather horse armor for horses) makes the wearer freeze-immune. Strays, polar bears, snow golems and the wither never freeze; striders, blazes and magma cubes take extra freeze damage; rabbits, endermites, silverfish and foxes walk on top. Freeze damage ignores armor and has a game rule `freeze_damage`. High — [26.1 freeze_immune_wearables](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/freeze_immune_wearables.json), [26.1 freeze_immune_entity_types](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/freeze_immune_entity_types.json), [26.1 freeze_hurts_extra_types](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/freeze_hurts_extra_types.json), [26.1 powder_snow_walkable_mobs](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/powder_snow_walkable_mobs.json)
- Suffocation (`in_wall`), cramming, starvation, the void, magic, wither and dragon breath all ignore armor; the void and `/kill` also ignore Resistance. High — [26.1 bypasses_armor tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_armor.json), [26.1 bypasses_resistance tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_resistance.json)
- Sand and gravel: a falling block has `FallHurtAmount` 0 by default (cap 40), so a cave-in does not hurt on impact; the danger is suffocating inside it. High — [26.1.2 code: FallingBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/item/FallingBlockEntity.java.patch)
- Sculk: wool and wool carpets dampen vibrations (item and block tag `dampens_vibrations`), and wool blocks occlude vibration signals between a source and a sensor. High — [26.1 dampens_vibrations (block)](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/dampens_vibrations.json), [26.1 occludes_vibration_signals](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/occludes_vibration_signals.json)
- Sculk shrieker: a warden is summoned when the warning level reaches 4. Game rule `spawn_wardens`. High — [26.1.2 code: SculkShriekerBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/entity/SculkShriekerBlockEntity.java.patch), [26.1 commands report](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/commands/data.json)
- Warden: applies Darkness for 260 ticks (13 s) to players around it. It is 2.9 blocks tall and 0.9 wide. High — [26.1.2 code: Warden](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/warden/Warden.java.patch), [minecraft-data 26.1 entities](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/entities.json)
- Sonic boom in 26.1 data: ignores armor, ignores enchantments, and therefore ignores shields (`bypasses_shield` includes everything that bypasses armor); its damage does not scale with difficulty ("scaling: always" applies to player-caused scaling only); witches resist it. High — [26.1 sonic_boom damage type](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/damage_type/sonic_boom.json), [26.1 bypasses_enchantments tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_enchantments.json), [26.1 bypasses_shield tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/bypasses_shield.json)
- Sonic boom numbers from the Bedrock behaviour reference: 10 damage, 15 blocks horizontal and 20 vertical range. The old wiki's conditions: at least 10 s since the warden noticed or switched target, 5 s since its last attack, target in range; only Resistance reduces the damage; the melee hit disables a shield for 5 s. Medium/Low (Bedrock reference and an old wiki digest) — [Microsoft Bedrock reference](https://learn.microsoft.com/zh-cn/minecraft/creator/reference/content/entityreference/examples/entitygoals/minecraftbehavior_sonic_boom), [Fandom wiki: Warden](https://minecraft.fandom.com/wiki/Warden)
- Explosion powers in 26.1.2: creeper 3 (charged ×2 = 6), fuse 30 ticks; TNT 4 with an 80-tick fuse; end crystal 6; bed in the wrong dimension 5 with fire; respawn anchor in the wrong dimension 5 with fire; the wither's spawn blast 7. High — [Creeper](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/Creeper.java.patch), [PrimedTnt](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/item/PrimedTnt.java.patch), [EndCrystal](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/boss/enderdragon/EndCrystal.java.patch), [BedBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/BedBlock.java.patch), [RespawnAnchorBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/RespawnAnchorBlock.java.patch), [WitherBoss](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/boss/wither/WitherBoss.java.patch)
- Explosions affect entities out to twice the power (`dist = distance / doubleRadius; if dist > 1, skip`), scaled by how exposed the entity is (`getSeenPercent`). High — [26.1.2 code: ServerExplosion](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/ServerExplosion.java.patch)
- A regular creeper does at most 43 on Normal at point-blank; a shield blocks it completely; a solid block between you and the creeper's feet cuts the exposure. Medium — [Wiki: Creeper](https://minecraft.wiki/w/Creeper), [Wiki: Explosion](https://minecraft.wiki/w/Explosion)
- Beds: the Overworld's bed rule is "can sleep when dark, can always set spawn"; the Nether's and the End's are "never, never, explodes". Respawn anchors work only in the Nether. High — [26.1 overworld](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/overworld.json), [26.1 the_nether](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json), [26.1 the_end](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_end.json)
- Phantoms in 26.1.2: a spawn attempt every 60 to 119 s; only when it is dark (sky darkening ≥ 5) or the dimension has no skylight; the player must be at or above sea level under open sky; the test is `random.nextInt(ticksSinceRest) >= 72000`, so nothing before 72 000 ticks (3 game days) and a rising chance after; they appear 20 to 34 blocks above, within 10 blocks sideways, in groups of 1 to (2 on Easy, 3 on Normal, 4 on Hard). Game rule `spawn_phantoms`. They burn in daylight. High — [26.1.2 code: PhantomSpawner](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/levelgen/PhantomSpawner.java.patch), [26.1 burn_in_daylight tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/burn_in_daylight.json)
- Lightning sets what it strikes on fire for 8 s; a struck pig becomes a persistent zombified piglin. High — [26.1.2 code: Entity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Entity.java.patch), [26.1.2 code: Pig](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/pig/Pig.java.patch)

Bot-value verdicts

| Bot value | Verdict | Basis |
| --- | --- | --- |
| Run from lit TNT within 7 blocks | differs slightly | TNT power 4 reaches entities out to 8 blocks |
| Pathfinder avoid list: tripwire, magma, berry bush, powder snow, campfire, wither rose, fire, cactus, pointed dripstone | matches | each is a damaging or trapping block in 26.1 |
| knowledge.js: magma burns "unless it sneaks or wears Frost Walker" | matches | 26.1.2 code, enchantment data |
| knowledge.js: powder snow "freezes you unless you wear leather boots (then you walk on it)" | differs in detail | any leather piece stops the freezing; walking on top is a separate boots rule that I could not verify |
| knowledge.js: wardens, "stay quiet, crouch, avoid shriekers" | matches as far as verified | shrieker level 4; wool dampens; sneaking itself not verified |
| knowledge.js: beds explode in the Nether and the End; respawn anchor explodes in the Overworld | matches (and the anchor also explodes in the End) | 26.1 dimension data |
| knowledge.js: creeper 1.5 s fuse, shields block the blast | matches | 26.1.2 code, wiki |
| knowledge.js: phantoms after 3+ nights without sleep | matches | 72 000 ticks in 26.1.2 code |

### Inferences
- Safe distances from the centre of a blast (twice the power): creeper 6, TNT 8, bed or anchor 10, charged creeper and end crystal 12, wither spawn 14. Damage falls off steeply with distance and with cover, so one solid block of cover is worth more than two blocks of distance.
- Frost Walker also protecting against campfires in 26.1 is a data detail few players know (technical level).
- A sonic boom cannot be blocked, armored against or enchanted against; the only defences are distance (beyond about 15 blocks horizontally), breaking line of contact by leaving, or Resistance. A bot should never "fight it out" with a warden behind a shield.
- At exactly 3 days without sleep the phantom chance is still 0 and it climbs with time awake: at 6 days each attempt succeeds half the time. Sleeping once resets it.

### Gaps
- Sneaking not triggering sculk sensors and shriekers, and the sensor ranges: not confirmed in a reachable source (from memory, unverified: sneaking makes no vibrations; sensor range 8, calibrated 16).
- Java sonic boom damage and range (the cited numbers are Bedrock's), the warden's sniffing and anger thresholds.
- Suffocation, void, cactus-tick and freeze damage rates; time to freeze (from memory, unverified: 7 s to fully freeze, then 1 every 2 s).
- Anvil damage per block (from memory, unverified: 2 per block, cap 40).
- Lightning damage (from memory, unverified: 5).
- Leather boots letting you walk on powder snow: not reached.
- Cats scaring phantoms: not reached.

## Mob rules players rely on

### Takeaway
The core rules in the bot's notes hold in 26.1 (light level 0, 128-block despawn, creeper 3/7 blocks and 1.5 s, one-time cure discount since 1.20.2, Bad Omen from a bottle since 1.21), and 26.1 moved several of them into data, which gives exact numbers: swamp slime chance by moon phase, patrols only after 5 game days, a 1 in 47 pearl barter. Things to update: the piglin "guarded" list grew (ender chests, trapped chests, copper chests, raw gold blocks), leads snap at 12 blocks since 1.21.6, and horses are tagged to float while ridden.

### Cited Findings

Spawning and despawning

- Overworld monsters: `monster_spawn_block_light_limit` 0 and sky-light test uniform 0 to 7. Nether: block light limit 15, light level 7. End: block light limit 0, light level 15. High — [26.1 overworld](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/overworld.json), [26.1 the_nether](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json), [26.1 the_end](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_end.json)
- Mob caps (the server defaults that mirror vanilla): monsters 70, animals 10, ambient 15, water animals 5, water ambient 20, underground water creatures 5, axolotls 5; the cap scales with loaded chunks (`limit × spawnableChunks / MAGIC_NUMBER`). High for the scaling line, Medium for the numbers (Paper's default config) — [Paper 26.1.2 bukkit.yml](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/src/main/resources/configurations/bukkit.yml), [26.1.2 code: NaturalSpawner](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/NaturalSpawner.java.patch)
- Despawning: instantly beyond the category's despawn distance; inside it but beyond the no-despawn distance, a mob that has been idle for more than 600 ticks (30 s) has a 1 in 800 chance per tick; closer than that the idle timer resets. Mobs with `PersistenceRequired` or a custom persistence reason never despawn. High — [26.1.2 code: Mob](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Mob.java.patch)
- The distances are 128 blocks (instant) and 32 blocks (random); the random chance works out to about 2.47% per second. A name tag stops despawning; in Java so does being in a boat. Most passive mobs never despawn in Java. Medium — [Sportskeeda: despawning](https://www.sportskeeda.com/minecraft/how-mob-despawning-work-minecraft), [Wiki: Passive mobs](https://minecraft.wiki/w/Passive_mobs)
- Rails are the only blocks tagged to prevent spawning inside them. High — [26.1 prevent_mob_spawning_inside](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/prevent_mob_spawning_inside.json)

Common monsters

- Creeper: fuse 30 ticks, power 3, charged doubles the power; it starts within 3 blocks and cancels when the player is more than 7 blocks away, on any difficulty. High / Medium — [26.1.2 code: Creeper](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/Creeper.java.patch), [Wiki: Creeper](https://minecraft.wiki/w/Creeper)
- Skeleton accuracy: arrows fly at speed 1.6 with inaccuracy `14 − 4 × difficulty` (10 on Easy, 6 on Normal, 2 on Hard). High — [26.1.2 code: AbstractSkeleton](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/skeleton/AbstractSkeleton.java.patch)
- Sun-burning mobs: skeleton, stray, wither skeleton, bogged, zombie, zombie horse, zombie villager, drowned, zombie nautilus, phantom (not husks). Burning is on from tick 23460 to tick 12542 of the day. High — [26.1 burn_in_daylight tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/burn_in_daylight.json), [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json)
- Zombies: a villager killed by a zombie becomes a zombie villager never on Easy, half the time on Normal, always on Hard. Reinforcements only spawn where no player is within 7 blocks. Door breaking is gated by a difficulty check. Baby zombies give 2.5× experience. High — [26.1.2 code: Zombie](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/zombie/Zombie.java.patch), [26.1.2 code: BreakDoorGoal](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/ai/goal/BreakDoorGoal.java.patch)
- Doors mobs can use: all wooden doors and all copper doors (tag `mob_interactable_doors`), not iron. High — [26.1 mob_interactable_doors](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/mob_interactable_doors.json)
- Village sieges are rolled at tick 18000 (midnight). High — [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json)
- Endermen: 2.9 blocks tall. The stare test is skipped for players wearing "gaze disguise equipment", which is the carved pumpkin only. They take 1 drowning-type damage while in water or rain, teleport away (up to 64 tries) when hit by a projectile, and teleport when a staring player is within 4 blocks. Blocks they can pick up are a tag (dirt, sand, gravel, flowers, mushrooms, TNT, cactus, clay, pumpkins, melons, nylium, fungi, roots). High — [minecraft-data 26.1 entities](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/entities.json), [26.1.2 code: EnderMan](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/EnderMan.java.patch), [26.1 gaze_disguise_equipment](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/gaze_disguise_equipment.json), [26.1.2 code: LivingEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/LivingEntity.java.patch), [26.1 enderman_holdable](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/enderman_holdable.json)
- Endermites: 5% per pearl landing (when monster spawning is on); they vanish after 2400 ticks (2 minutes). High — [ThrownEnderpearl](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownEnderpearl.java.patch), [Endermite](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/Endermite.java.patch)
- Slimes on the surface of swamps: the chance follows the moon — 0.5 at full moon, 0.375, 0.25, 0.125, 0 at new moon, and back up. Swamps also list bogged (weight 30) and witches among their monsters. High — [26.1 moon timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/moon.json), [26.1 swamp biome](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/worldgen/biome/swamp.json)
- Silverfish spawners need no player within 5 blocks for the spawn check. High — [26.1.2 code: Silverfish](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/Silverfish.java.patch)
- The creaking: a creaking heart spawns its creaking when a player is within 32 blocks, and it is active from tick 12600 to 23401 (night). 2.7 blocks tall. High — [CreakingHeartBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/entity/CreakingHeartBlockEntity.java.patch), [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json)
- Breezes deflect projectiles (the only mob so tagged) and take no fall damage. High — [26.1 deflects_projectiles](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/deflects_projectiles.json)
- Witches take reduced damage from magic, indirect magic, sonic booms and thorns. High — [26.1 witch_resistant_to](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/damage_type/witch_resistant_to.json)

Illagers and raids

- Since 1.21, killing a raid captain outside a raid no longer gives Bad Omen; the captain drops an ominous bottle (five levels, stacks to 64, Bad Omen for 1 h 40 min when drunk; also in trial vaults). Medium — [Minecraft: ominous bottle](https://www.minecraft.net/en-us/article/ominous-bottle), [Bedrock preview 1.21.0.20 notes](https://www.minecraft.net/fi-fi/article/minecraft-preview-1-21-0-20)
- 26.1 has a `RaidOmen` effect next to Bad Omen and Trial Omen; a raid times out after 48 000 ticks (40 minutes); raids cannot start in the Nether; raiders are evoker, pillager, ravager, vindicator, illusioner, witch. High — [minecraft-data 26.1 effects](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/effects.json), [26.1.2 code: Raid](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/raid/Raid.java.patch), [26.1 the_nether](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json), [26.1 raiders tag](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/raiders.json)
- Pillager patrols: none for the first 120 000 ticks (5 game days); then an attempt every 12 000 to 13 199 ticks, in daylight only, with a 1 in 5 chance, 24 to 48 blocks from a random player. Game rule `spawn_patrols`. High — [26.1 early_game timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/early_game.json), [26.1.2 code: PatrolSpawner](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/levelgen/PatrolSpawner.java.patch)
- Evokers always drop one totem of undying; their fangs deal 6 magic damage. High — [26.1 evoker loot table](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/loot_table/entities/evoker.json), [26.1.2 code: EvokerFangs](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/EvokerFangs.java.patch)

The Nether

- Piglins are calmed only by golden helmet, chestplate, leggings or boots (`piglin_safe_armor`); golden horse or nautilus armor is "loved" but not safe. High — [26.1 piglin_safe_armor](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/piglin_safe_armor.json)
- Blocks piglins guard in 26.1: gold blocks, raw gold blocks, gilded blackstone, gold ores, chests, trapped chests, ender chests, barrels, shulker boxes, and copper chests. High — [26.1 guarded_by_piglins](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/guarded_by_piglins.json)
- Piglins flee soul fire, soul torches (both forms), soul lanterns and soul campfires; hoglins flee warped fungus (planted or potted), nether portals and respawn anchors. High — [26.1 piglin_repellents](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/piglin_repellents.json), [26.1 hoglin_repellents](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/hoglin_repellents.json)
- Items piglins love (they stop to pick up and admire): gold ingots, blocks, ores, raw gold, bells, clocks, golden carrots, glistering melon, golden apples, all golden tools and armor, the golden spear, golden nautilus armor, the golden dandelion. Baby piglins ignore leather. High — [26.1 piglin_loved](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/piglin_loved.json), [26.1 ignored_by_piglin_babies](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/ignored_by_piglin_babies.json)
- Bartering table in 26.1 (total weight 469): ender pearls 10 (2 to 4) = 2.13% or 1 in 46.9; fire resistance potion 8 and splash 8; water bottle 10; Soul Speed iron boots 8; Soul Speed book 5; iron nuggets 10 (10 to 36); dried ghast 10; string 20 (3 to 9); quartz 20 (5 to 12); and weight 40 each for obsidian (1), crying obsidian (1 to 3), fire charge (1), leather (2 to 4), soul sand (2 to 8), nether bricks (2 to 8), spectral arrows (6 to 12), gravel (8 to 16), blackstone (8 to 16). High — [26.1 piglin_bartering](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/loot_table/gameplay/piglin_bartering.json)
- Piglins do not zombify in the Nether (`piglins_zombify: false`); Overworld nether portals can spawn zombified piglins; a converted hoglin gets Nausea. High — [26.1 the_nether](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json), [26.1 overworld](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/overworld.json), [26.1.2 code: Hoglin](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/hoglin/Hoglin.java.patch)
- Wither skeletons: skull chance 2.5% when killed by a player, +1% per Looting level (3.5% at Looting I); 2.4 blocks tall and 0.7 wide. High — [26.1 wither_skeleton loot table](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/loot_table/entities/wither_skeleton.json), [minecraft-data 26.1 entities](https://raw.githubusercontent.com/PrismarineJS/minecraft-data/master/data/pc/26.1/entities.json)
- Ghasts: a large fireball returned by a player is special-cased as the ghast's damage source (the one-hit kill). High — [26.1.2 code: Ghast](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/Ghast.java.patch)
- Striders are warmed only by lava; their food is warped fungus. High — [26.1 strider_warm_blocks](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/block/strider_warm_blocks.json), [26.1 strider_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/strider_food.json)

Oceans and the End

- Elder guardians give Mining Fatigue III for 6000 ticks (5 minutes) to players within 50 blocks, checked every 1200 ticks. High — [26.1.2 code: ElderGuardian](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/monster/ElderGuardian.java.patch)
- Shulker bullets give Levitation for 200 ticks (10 s). High — [26.1.2 code: ShulkerBullet](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/projectile/ShulkerBullet.java.patch)
- Axolotls always attack drowned, guardians and elder guardians, and hunt fish, squid and tadpoles. High — [26.1 axolotl_always_hostiles](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/axolotl_always_hostiles.json), [26.1 axolotl_hunt_targets](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/axolotl_hunt_targets.json)

Villagers, golems, traders

- Villagers restock at most twice a day (`missedUpdates = 2 − numberOfRestocksToday`). High — [26.1.2 code: Villager](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/npc/villager/Villager.java.patch)
- Daily schedule: work from tick 2000, meet at 9000, idle at 11000, rest at 12000; babies play at 3000 and 10000. High — [26.1 villager_schedule timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/villager_schedule.json)
- Golem summoning: enough nearby villagers must agree they want a golem; the spawn is tried within 8 blocks sideways and 6 vertically. High — [26.1.2 code: Villager](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/npc/villager/Villager.java.patch)
- Breeding: the child starts at age −24000 (20 minutes to grow) and the parents get a 6000-tick (5-minute) cooldown. Villagers pick up bread, wheat, beetroot and plantable seeds. High — [26.1.2 code: VillagerMakeLove](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/ai/behavior/VillagerMakeLove.java.patch), [26.1 villager_picks_up](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/villager_picks_up.json)
- Curing: since snapshot 23w31a (1.20.2) "there is no longer a bonus discount for reinfecting and curing the same villager multiple times" (MC-181190). The same snapshot lowered wandering trader prices and raised their stock. Medium — [Minecraft snapshot 23w31a](https://feedback.minecraft.net/hc/en-us/articles/18619031671821-Minecraft-Java-Edition-Snapshot-23w31a), [MC-181190](https://bugs-legacy.mojang.com/browse/MC-181190)
- Wandering trader: checked every 1200 ticks with a day-long delay; the spawn chance starts at 25% and rises by 25 points per failed day up to 75%. Game rule `spawn_wandering_traders`. High — [26.1.2 code: WanderingTraderSpawner](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/npc/wanderingtrader/WanderingTraderSpawner.java.patch)

Animals: taming, breeding, leads

- Breeding: love mode lasts 600 ticks (30 s); both parents then wait 6000 ticks (5 minutes). High — [26.1.2 code: Animal](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/Animal.java.patch)
- Breeding and feeding items in 26.1 (item tags): cow, sheep, goat — wheat; pig — carrot, potato, beetroot; chicken and parrot — wheat, melon, pumpkin, beetroot and torchflower seeds, pitcher pods; horse — wheat, sugar, hay bale, apple, carrot, golden carrot, golden apple (tempted only by the golden ones); llama — wheat, hay bale; wolf — any meat incl. rotten flesh, raw and cooked cod and salmon, tropical fish, pufferfish, rabbit stew; cat and ocelot — cod, salmon; fox — sweet berries, glow berries; panda — bamboo; rabbit — carrot, golden carrot, dandelion; turtle — seagrass; bee — flowers; frog — slime ball; axolotl — bucket of tropical fish; strider — warped fungus; hoglin — crimson fungus; camel — cactus; armadillo — spider eye; sniffer — torchflower seeds; nautilus — fish; happy ghast — snowball; zombie horse — red mushroom. High — [26.1 item tags, e.g. wolf_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/wolf_food.json), [horse_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/horse_food.json), [zombie_horse_food](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/item/zombie_horse_food.json)
- Taming odds: wolf 1 in 3 per bone (a tamed wolf has 40 health; wolf armor absorbs damage); cat 1 in 3 per fish; parrot 1 in 10 per seed, and a cookie poisons it (Poison for 900 ticks); nautilus 1 in 3 per pufferfish; horses are tamed when `random(maxTemper 100) < temper`, with food adding 5 or 10 temper. High — [Wolf](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/wolf/Wolf.java.patch), [Cat](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/feline/Cat.java.patch), [Parrot](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/parrot/Parrot.java.patch), [AbstractNautilus](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/nautilus/AbstractNautilus.java.patch), [RunAroundLikeCrazyGoal](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/ai/goal/RunAroundLikeCrazyGoal.java.patch), [AbstractHorse](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/animal/equine/AbstractHorse.java.patch)
- Cats: the chance of a morning gift when the owner wakes is 0.7. Bees stay in the hive from tick 12542 to 23460; an angry release is skipped when the hive is sedated (the campfire rule). High — [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json), [26.1.2 code: BeehiveBlockEntity](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/entity/BeehiveBlockEntity.java.patch)
- Turtle eggs hatch almost only at night: chance 1.0 from tick 21062 to 21905, otherwise 0.002. High — [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json)
- Leads: the snap distance is 12 blocks in 26.1.2. Snapshot 25w16a (for 1.21.6) changed it from 10 to 12, gave the happy ghast a 10-block roaming length and a 16-block snap, and allowed boats and large mobs to be leashed to a happy ghast with four leads. 1.21.6 also changed the lead recipe (five string per a guide). Shears cutting any leash is confirmed for Bedrock only. High for 12, Medium for the rest — [26.1.2 code: Leashable](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/Leashable.java.patch), [Minecraft snapshot 25w16a](https://www.minecraft.net/article/minecraft-snapshot-25w16a), [Minecraft 1.21.6 changelog](https://feedback.minecraft.net/hc/en-us/articles/37432144057997-Minecraft-Java-Edition-1-21-6-Chase-the-Skies), [Sportskeeda: 1.21.6 notes](https://www.sportskeeda.com/minecraft/minecraft-1-21-6-update-patch-notes-happy-ghast-locator-bar-new-music-disc)
- Mounts and water in 26.1 tags: horse, zombie horse, mule, donkey, camel and camel husk "can float while ridden"; riders are thrown off under water from camel, chicken, donkey, happy ghast, horse, llama, mule, pig, ravager, spider, strider, trader llama, zombie horse. High — [26.1 can_float_while_ridden](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/can_float_while_ridden.json), [26.1 dismounts_underwater](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/tags/entity_type/dismounts_underwater.json)
- 1.21.11 ("Mounts of Mayhem", 2025-12-09) added the nautilus and zombie nautilus (hostile only when a hostile mob rides it; spawns with a trident drowned), nautilus armor, and the spear. Medium — [Minecraft 1.21.11 changelog](https://feedback.minecraft.net/hc/en-us/articles/41809981427213-Minecraft-Java-Edition-1-21-11-Mounts-of-Mayhem)

Bot-value verdicts (knowledge.js notes)

| Note in knowledge.js | Verdict | Basis |
| --- | --- | --- |
| Hostile mobs need light level 0 (since 1.18) | matches | 26.1 Overworld block-light limit 0 |
| Spawn 24 to 128 blocks from a player, despawn beyond 128 | 128 matches; 24 could not verify | 26.1.2 Mob code + secondary; 24 not reached |
| Creeper: fuse within 3 blocks, stops past 7, about 1.5 s | matches | 26.1.2 code, wiki |
| Endermen cannot follow under a 2-high ceiling, hate water | matches | height 2.9; water damage in code |
| Carved pumpkin hides your gaze | matches | 26.1 tag |
| Wither skeletons too tall for a 2-high gap; skull about 1 in 40 | matches | height 2.4; 2.5% |
| Ghast fireballs can be hit back and kill it | matches | 26.1.2 code |
| Piglin rules: gold armor; anger on chests, barrels, shulker boxes, gold blocks, gilded blackstone, nether gold ore | matches but incomplete | 26.1 also guards ender chests, trapped chests, copper chests, raw gold blocks, all gold ores |
| Piglins run from soul fire; hoglins avoid warped fungus, portals, anchors | matches | 26.1 tags |
| Bartering: pearls "roughly 1 barter in 46" | matches (1 in 46.9 since the dried ghast entry) | 26.1 loot table |
| Curing discount counts once since 1.20.2 | matches | Mojang notes |
| Bad Omen from an ominous bottle | matches | Mojang article |
| Villagers breed with beds and food | could not verify the food amounts | only the pickup tag and cooldowns reached |
| "A horse in water throws you off when it gets deep" | could not verify; likely outdated | 26.1 tags list horses as able to float while ridden and as dismounting only under water |
| Slime chunks, swamps "at night" | swamp part matches and can be firmer (moon phase) ; slime chunks could not verify | 26.1 moon timeline |
| Cats scare creepers | could not verify | not reached |

### Inferences
- Because swamp slime spawning is 0.5 at full moon and 0 at new moon, "hunt slimes at night in a swamp" should be "…around the full moon"; it is pointless at new moon.
- No patrols before day 5 is a rule a new-world bot can rely on: an early pillager group means an outpost is near, not a patrol.
- Skeleton spread shrinks from 10 to 2 between Easy and Hard, so zig-zagging works far better on Easy; on Hard a shield or cover is the answer.
- The enderman's 2.9 height and the wither skeleton's 2.4 mean a 2-block-high tunnel stops both, while a zombie (1.95) walks in. The bot's "fight from a 2-high gap" advice is right for exactly those two.
- Opening an ender chest near piglins angers them in 26.1. The bot's "hopper under a chest" trick still avoids the trigger because nothing guarded is opened or broken.
- With a 12-block snap, a led animal survives sprint-jumping and short drops that broke 10-block leads before 1.21.6.
- My level assessments: beginner — creepers explode, zombies burn; average — endermen and eye contact, gold armor for piglins, breeding foods; experienced — 3/7-block creeper fuse, 2-high tunnels, soul fire and warped fungus, cure discounts, ominous bottles; expert — spawn-proofing and despawn distances, bartering odds; technical — mob caps, moon-phase slime rates, patrol timers, exact tags.

### Gaps
- The 24-block minimum spawn distance, pack spawning, and the exact per-category despawn distances in vanilla code: not reached (the 128/32 figures come from a secondary article and Paper's defaults).
- Zombie reinforcement chance and which difficulties allow door breaking (from memory, unverified: Hard only for both).
- Zombie villager cure time (from memory, unverified: 3 to 5 minutes, faster near iron bars and beds), the size of the cure discount, gossip values.
- Villager food thresholds for breeding (the note's 12 carrots or 3 bread), bed and workstation claiming, trading-hall tricks, panic rules for golem spawning.
- Spiders turning neutral in light, baby zombie rates, drowned trident rates, witches' potion use, vindicator "Johnny", illusioners, ravager stun, vexes' lifetime, blaze and magma cube specifics, silverfish calling others, shulker teleport rules, endermen in the End, snow golems, iron golem anger at players, dolphins, pandas, goats' ramming, allays, sniffers, frogs, armadillo scute rules, camels' dash: nothing reached beyond the tags listed above.
- Cats and ocelots scaring creepers, parrots imitating mobs, foxes: not reached.
- Raid mechanics beyond the timeout (waves by difficulty, Raid Omen duration, Hero of the Village discounts).
- Slime chunks (1 in 10, below y 40): not reached.
- Horse behaviour in deep water in 26.1 beyond what the two tags imply; when the floating tag was added.
- Whether shears cut leads in Java 26.1; the exact 26.1 lead recipe.
- How many players know each rule: no data.

## Sleep

### Takeaway
In 26.1 the bed rule is data: the Overworld allows sleeping "when dark" and setting the spawn at any time; the Nether and the End explode the bed. Night-linked rules switch at tick 12542 and back at 23460. The "no monsters nearby" distance could not be checked.

### Cited Findings
- Overworld `bed_rule`: `can_sleep: when_dark`, `can_set_spawn: always`. Nether and End: `can_sleep: never`, `can_set_spawn: never`, `explodes: true`. High — [26.1 overworld](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/overworld.json), [26.1 the_nether](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_nether.json), [26.1 the_end](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_end.json)
- The bed code reads that rule: if it explodes, the player gets an explosion of power 5 with fire; otherwise it checks `canSleep` and sets the respawn point when `canSetSpawn` is true, before deciding whether sleep is possible. High — [26.1.2 code: BedBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/BedBlock.java.patch), [26.1.2 code: ServerPlayer](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/server/level/ServerPlayer.java.patch)
- Day markers in 26.1: day 1000, noon 6000, night 13000, midnight 18000, wake-up 0. Monsters stop burning at 12542 and burn again from 23460; bees are in from 12542 to 23460. High — [26.1 day timeline](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/timeline/day.json)
- Respawn anchors work only in the Nether (`respawn_anchor_works: true` there, false in the Overworld and the End) and explode with power 5 and fire elsewhere. High — [26.1 dimension types](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/dimension_type/the_end.json), [26.1.2 code: RespawnAnchorBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/RespawnAnchorBlock.java.patch)
- Game rules in 26.1 use snake_case names: `players_sleeping_percentage`, `spawn_phantoms`, `advance_time`, `advance_weather`, `respawn_radius`. High — [26.1 commands report](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/commands/data.json)
- Phantoms key off the "time since rest" statistic and need 72 000 ticks without rest (details in the hazards section). High — [26.1.2 code: PhantomSpawner](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/levelgen/PhantomSpawner.java.patch)
- An occupied bed kicks a villager out when a player uses it. High — [26.1.2 code: BedBlock](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/level/block/BedBlock.java.patch)

Bot-value verdicts

| Note in knowledge.js | Verdict | Basis |
| --- | --- | --- |
| Sleep only at night or in a thunderstorm | matches for "when dark"; the thunderstorm part could not be verified | 26.1 bed rule |
| Not with a monster within 8 blocks | could not verify | the check is not in any reachable context |
| Using a bed sets your spawn even when you cannot sleep | matches | `can_set_spawn: always` |
| Beds explode in the Nether and the End | matches | 26.1 bed rule |
| Phantoms after 3+ nights | matches | 72 000 ticks |

### Inferences
- A bot can set its spawn at a village bed at noon without sleeping, which is the habit experienced players have on arriving somewhere new.
- The practical sleep window lines up with the 12542 and 23460 switches used for monsters burning and bees; the bot's "sleep at dusk" timing should use about 12542, not 13000.

### Gaps
- The exact tick window of "when dark" in clear weather and rain, and sleeping during thunderstorms (from memory, unverified: 12542 to 23459 clear, 12010 to 23991 in rain, any time in a thunderstorm).
- The monster check (from memory, unverified: 8 blocks horizontally, 5 vertically) and which mobs count.
- The default of `players_sleeping_percentage` (from memory, unverified: 100) and the 5-second (100-tick) sleep time.
- Whether lying down without the night skipping resets the phantom timer.

## Hunger

### Takeaway
All the exhaustion and regeneration numbers are confirmed in 26.1.2 code and the food values in 26.1 data. Sprint-jumping costs 0.2 per jump plus 0.1 per block; healing costs 6 exhaustion per point, which is why food with high saturation is what matters.

### Cited Findings
- Exhaustion per action in 26.1.2: sprinting 0.1 per block; swimming, walking under water and walking on water 0.01 per block; walking and sneaking 0; a jump 0.05; a sprint-jump 0.2; an attack that lands 0.1. High — [26.1.2 code: ServerPlayer](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/server/level/ServerPlayer.java.patch), [26.1.2 code: Player](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/entity/player/Player.java.patch)
- Taking damage costs the damage type's own exhaustion: 0.1 for lava, fire, cactus, hot floor, campfire, lightning, anvils, stalactites, berry bushes, mace smashes and bad respawn points; 0.0 for fall, ender pearl, drowning, starving, freezing, suffocation, wither, the void, sonic boom, stalagmite, flying into a wall and burning (`on_fire`). High — [26.1 damage types, e.g. fall](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/damage_type/fall.json), [lava](https://raw.githubusercontent.com/misode/mcmeta/26.1-data/data/minecraft/damage_type/lava.json)
- When exhaustion passes its threshold, saturation drops by 1; with no saturation left, the food level drops by 1 (never on Peaceful). The threshold is 4.0. High for the drop, Low for 4.0 — [26.1.2 code: FoodData](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/food/FoodData.java.patch), [Modrinth mod page quoting FoodData](https://modrinth.com/mod/fullbelly)
- Fast healing: with a full food bar and saturation above 0, every `HEALTH_TICK_COUNT_SATURATED` ticks the player heals `min(saturation, 6) / 6` health and pays that much exhaustion (up to 6). Slow healing: at the heal level or above, 1 health per `HEALTH_TICK_COUNT` ticks for 6 exhaustion. Starving: at food 0, 1 damage per the same interval, stopping at 10 health on Easy and 1 health on Normal, never stopping on Hard. Game rule `natural_health_regeneration`. High — [26.1.2 code: FoodData](https://raw.githubusercontent.com/PaperMC/Paper/ver/26.1.2/paper-server/patches/sources/net/minecraft/world/food/FoodData.java.patch)
- The wiki's table agrees: sprint 0.1 per metre, jump 0.05, sprint-jump 0.2, attack 0.1, regeneration 6.0 per health point, and natural regeneration needs a food level of 18 or more. Medium — [Wiki: Food, hunger and saturation](https://minecraft.wiki/w/Food%23Hunger_and_saturation), [Wiki: Tutorial Hunger management](https://minecraft.wiki/w/Tutorial%3AHunger_management), [Wiki: Starving](https://minecraft.wiki/w/Starving)
- Food values in 26.1 (food points / saturation): rabbit stew 10 / 12; steak and cooked porkchop 8 / 12.8; golden carrot 6 / 14.4; cooked mutton and cooked salmon 6 / 9.6; golden apple and enchanted golden apple 4 / 9.6 (always edible); cooked chicken, mushroom stew, beetroot soup, suspicious stew 6 / 7.2 (suspicious stew always edible); pumpkin pie 8 / 4.8; bread, baked potato, cooked cod, cooked rabbit 5 / 6; honey bottle 6 / 1.2 (always edible, cures poison); carrot 3 / 3.6; apple and chorus fruit 4 / 2.4; rotten flesh 4 / 0.8; raw beef, pork, rabbit 3 / 1.8; melon slice, raw chicken, raw mutton 2 / 1.2; cookie, berries, raw cod and salmon 2 / 0.4; dried kelp 1 / 0.6; potato 1 / 0.6. High — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)
- Eating takes 1.6 s for everything except dried kelp (0.8 s) and the honey bottle (2.0 s). High — [26.1 item components](https://raw.githubusercontent.com/misode/mcmeta/26.1-summary/item_components/data.json)

Bot-value verdicts

| Note in knowledge.js | Verdict | Basis |
| --- | --- | --- |
| Heal only at 9 drumsticks or more; fast only when full with saturation left | matches | 26.1.2 FoodData, wiki (18 points) |
| Sprinting and jumping burn food fastest | matches | 0.1 per block, 0.2 per sprint-jump |
| At 3 drumsticks or less you cannot sprint | could not verify this session | the sprint check is client-side and not in a reachable source |
| Golden carrots best saturation; steak and porkchops | matches | 14.4 and 12.8 in 26.1 data |
| A golden apple takes 1.6 s to eat | matches | 26.1 item components |
| Rotten flesh can give hunger | matches (it has an on-eat effect) | 26.1 item components |

### Inferences
- Healing one heart costs 12 exhaustion, which is 3 saturation points: a full steak (12.8 saturation) pays for about four hearts of fast healing. This is why players eat steak or golden carrots before a fight and not bread.
- Sprint-jumping 100 blocks (about 25 jumps) costs roughly 10 + 5 = 15 exhaustion, close to 4 food points; walking costs nothing. A bot that is low on food should walk, as careful players do.
- Fall, drowning and starvation damage cost no exhaustion, while lava and fire damage do, so burning also drains food.
- Dried kelp's 0.8 s is the fastest food, a small edge in a fight only when hunger, not health, is the problem.

### Gaps
- The constants behind the names (`HEALTH_TICK_COUNT_SATURATED`, `HEALTH_TICK_COUNT`, heal level 18): the values are from the wiki or memory (unverified: 10 ticks, 80 ticks), the names are from the code.
- The sprint cut-off at 6 food points: not in a reachable source this session.
- Suspicious stew effects per flower and their durations: not reached.
- Exhaustion from mining a block (from memory, unverified: 0.005 per block broken) and from Hunger the effect.
