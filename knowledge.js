'use strict'

/**
 * knowledge.js — what an experienced player knows about Minecraft.
 *
 * Two sources:
 *   1. Hand-written know-how (progression, ore levels, combat items, brewing,
 *      the Nether/End, farming, dangers...). Relevant facts are picked by
 *      keyword for each decision prompt.
 *   2. The game's own data (minecraft-data for the server's version): recipes,
 *      block and mob loot, food values, durability, harvest tools — used to
 *      answer "how do I get X?" and "what is X good for?" precisely.
 */

const { RENAMED, about } = require('./itemsense')

const FACTS = [
  // Redstone and game mechanics (technical players)
  ['redstone basics dust torch lever lamp signal', 'Redstone: dust carries a signal 15 blocks (it weakens by 1 per block); a repeater restores it to 15 and delays 1-4 ticks; a redstone torch is ON unless the block it hangs on is powered (that makes it an inverter).', 3],
  ['redstone gates and or not nor nand circuit logic', 'Logic gates: OR = two dust lines merged; NOT = a torch on the side of a powered block; NOR = OR into a torch; AND = torches on top of both input blocks joined by dust, read by a third torch. inspectRedstone tells you what a circuit does; buildCircuit builds and tests one.', 5],
  ['redstone clock repeater comparator subtract pulse observer', 'Clocks and timing: a torch feeding back into its own block through a repeater blinks (period 2 x (1 + delay) ticks). Comparators compare (rear >= side) or subtract (rear - side). Observers send a 1-tick pulse when the block in front of them changes.', 5],
  ['redstone efficiency compact cheaper circuit optimize', 'Good redstone is small, cheap and fast: drop parts that change nothing, use dust instead of repeaters when the signal reaches anyway, keep delays short. Two circuits are equal if they give the same output for every input.', 6],
  ['farm iron golem villager zombie mechanic', 'Iron farms: villagers who slept recently panic at a zombie and summon iron golems, which fall into lava and drop iron. Never kill the zombie or villagers in someone\'s farm.', 4],
  ['farm observer piston sugar cane kelp bamboo automatic', 'Observer farms: an observer sees a crop grow and fires a piston that breaks it; hoppers collect. Kelp into a smoker array makes dried kelp blocks, a free fuel.', 4],
  ['mob farm spawner grinder xp water stream', 'Mob farms: dark spawning floors or a spawner, water streams to one spot, a drop or magma to weaken them; finish them yourself for XP and looting.', 5],
  ['trading hall villager cure discount librarian mending', 'Trading halls: a workstation fixes a villager\'s job; curing a zombie villager (weakness potion + golden apple) gives lasting discounts; reroll a librarian by breaking its lectern before trading.', 5],
  ['exploit duplication tnt duper zero tick bug patched', 'Exploits: TNT duplication and similar bugs give free resources, but many servers ban them; zero-tick farms were patched in 1.16. Check the server rules before using or copying an exploit.', 7],
  ['ice boat travel nether highway blue packed ice', 'Ice roads: boats on packed ice reach about 40 blocks/s, on blue ice over 70; in the Nether each block is 8 Overworld blocks.', 4],
  // Progression & tools
  ['progress start wood tools early', 'Early game: punch logs → planks (1 log = 4) → sticks → crafting table → wooden pickaxe → mine stone → stone tools → furnace (8 cobblestone).', 0],
  ['tools tier pickaxe harvest', 'Tool tiers: wood < stone < iron < diamond < netherite. Stone needs a wooden pickaxe; Iron ore needs a stone pickaxe; diamond, gold, redstone and emerald ore need iron; obsidian and ancient debris need diamond.', 1],
  ["netherite upgrade smithing scrap ingot template", "Netherite: smelt ancient debris into scrap; 4 scrap + 4 gold ingots = 1 ingot. At a smithing table a netherite upgrade template (bastion chests; 7 diamonds and a netherrack copy one) plus an ingot turns a diamond tool or armor piece into netherite, keeping its enchantments. Netherite items do not burn and float on lava.", 5],
  ['durability repair mending anvil', 'Repair tools by combining two of the same in a crafting grid, or with an anvil and materials. Mending (librarian villager trade or fishing/loot) repairs with XP.', 3],
  // Ores (1.18+)
  ['diamond ore y level mining', 'Diamonds: more the deeper you go, most just above the bedrock (around y -59, deepslate layer). Branch-mine there, 2 blocks between tunnels. Never dig straight down.', 2],
  ['iron ore y level', 'Iron: very common around y 15 and in mountains (high up, y 80+). Also in caves; raw iron smelts into iron ingots.', 2],
  ['gold ore y level badlands', 'Gold: around y -16, and plentiful at any height in badlands. Nether gold ore drops nuggets. Piglins barter for gold and don\'t attack if you wear gold armor.', 3],
  ['coal ore copper lapis redstone emerald', 'Coal: common high up (y 95). Copper: around y 48. Lapis: around y 0. Redstone: deep, y -59. Emerald: only in mountains, most of it high up near the peaks.', 3],
  ["ancient debris netherite nether mining bed tnt level netherrack", "Ancient debris: Nether only, most between y 8 and 24 with the peak at 16, so tunnel with your feet at y 15 (stripMine debris). It never touches air, so caves show none: dig 1x2 tunnels with side branches every 3 blocks, or blast. Beds explode in the Nether (put one at the tunnel's end, step back behind a block, use it) and TNT every 4 blocks works; debris survives explosions. Needs a diamond pickaxe. 1 to 3 per vein.", 5],
  // Food & farming
  ['crafting table furnace anvil station shared public use placed someone village spawn', "Crafting tables, stonecutters, anvils, grindstones and enchanting tables hold nothing: whoever put one down, anyone can use it, and one standing at spawn, by a path or in a village is there for exactly that. Use the one that's there instead of making another. A furnace, smoker or brewing stand is free to use when it's empty; if something is cooking in it, that's someone's batch: leave it and use another or your own. Remember where you put your own.", 0],
  ['hide shelter wall in box burrow hole night monsters zombies skeletons chased unarmed tree leaves', "When running doesn't shake them and you can't win: shut yourself in. Dig three blocks straight down and put a block over your head; or put blocks around and over yourself where you stand; or dig two blocks into a hillside and close it behind you; or pillar up beside a tree and stand on the trunk inside the leaves. Nothing reaches you there (spiders climb, so not the tree for them). Use the quiet to think, and wait for daylight if you have no weapon.", 1],
  ['blocks pillar bridge scaffold escape pit stuck dig place dirt cobblestone', "Spare dirt or cobblestone is the quick way out of most trouble: pillar up out of a pit (jump, block under your feet), bridge a gap, step up a cliff. Placing a block takes a moment; digging through stone by hand takes many seconds. Blocks you are saving for a build stay in your pockets, unless something is after you: then they go down.", 1],
  ['food hunger best', 'Good food: golden carrots (best saturation), steak and cooked porkchop, bread (3 wheat), baked potatoes. Cook raw meat in a furnace or smoker. Rotten flesh can give hunger.', 1],
  ['farm farming wheat crops seeds water', 'Farming: till dirt/grass with a hoe within 4 blocks of water, plant seeds (from breaking grass), bone meal speeds growth. Light keeps it growing at night.', 2],
  ['animals breeding cows sheep chickens pigs', 'Breed cows/sheep with wheat, pigs with carrots/potatoes/beetroot, chickens with seeds. Sheep give wool (shears keep the sheep alive). Cows give leather and milk.', 2],
  // Crafting essentials
  ['bed sleep night', 'Bed: 3 wool + 3 planks. Sleeping skips the night and sets your spawn. Beds explode in the Nether and the End.', 1],
  ['f3 coordinates debug screen', 'F3 opens the debug screen: your exact coordinates (X Y Z), the direction you face, the biome and the light level. Write down coordinates of your base so you can find it again.', 1],
  ['torch light mobs spawn', 'Torches: coal/charcoal + stick (4 torches). Hostile mobs spawn at light level 0, so lighting an area stops spawns. Charcoal comes from smelting logs.', 1],
  ['chest storage barrel shulker', 'Storage: chest (8 planks), barrel (6 planks + 2 slabs). Shulker boxes (2 shulker shells from End cities + chest) keep items when broken.', 1],
  ['glass sand smelt window', 'Glass: smelt sand. 6 glass → 16 glass panes. Use glass for windows; panes are cheaper.', 2],
  ['bucket water lava iron', 'Bucket: 3 iron ingots. Water buckets put out fire, make infinite water (2 sources), and break falls if placed just before landing (MLG). Lava is fuel for 100 items.', 2],
  ['furnace smelting fuel', 'Fuel: coal or charcoal = 8 items, a log or planks = 1.5, stick = 0.5, blaze rod = 12, lava bucket = 100. Smokers cook food 2× faster, blast furnaces smelt ores 2× faster.', 2],
  ['brewing potions stand nether wart', 'Brewing: brewing stand (blaze rod + 3 cobblestone), fuel with blaze powder. Water bottle + nether wart = awkward potion, then add an ingredient. Redstone extends, glowstone strengthens, gunpowder makes it splash, dragon\'s breath lingering.', 4],
  ['potion ingredients healing strength regeneration', 'Potion ingredients: glistering melon → healing, ghast tear → regeneration, blaze powder → strength, sugar → swiftness, magma cream → fire resistance, golden carrot → night vision, pufferfish → water breathing, spider eye → poison, phantom membrane → slow falling. Fermented spider eye corrupts (healing→harming, swiftness→slowness).', 4],
  ['enchanting table bookshelves lapis', 'Enchanting table: book + 2 diamonds + 4 obsidian. Place 15 bookshelves one block away for level-30 enchants. Costs lapis and XP levels.', 3],
  ['villager trading emerald', 'Villagers trade for emeralds. Librarians can sell Mending and other enchanted books; farmers buy crops. Protect villages from raids and zombies.', 4],
  // Nether & End
  ['nether portal obsidian flint', 'Nether portal: obsidian frame 4×5 (corners optional, so 10 obsidian), light it with flint and steel. Obsidian forms when water touches a lava source.', 3],
  ['nether dangers ghast fortress blaze', 'Nether: no water, beds explode, ghasts shoot fireballs (hit them back), lava everywhere. Fortresses have blazes (blaze rods) and wither skeletons (skulls). Bring fire resistance.', 3],
  ['end eye ender stronghold dragon', 'The End: eye of ender = ender pearl + blaze powder. Throw eyes to find the stronghold, fill the portal frame. Fight the dragon: destroy end crystals first, bring a bow, blocks, water bucket, slow falling.', 4],
  // Combat items
  ['combat crit critical sword axe cooldown', 'Combat (1.9+): wait for the attack cooldown — swords ~0.6s, axes ~1s. Hitting while falling (jump-hit) is a critical: 1.5× damage. Sprint-hitting knocks back further; releasing W briefly resets sprint.', 3],
  ['shield block axe disable', 'Shields block most melee and arrows from the front. An axe hit disables a raised shield for 5 seconds — swap to an axe when an enemy blocks, then back to the sword.', 3],
  ['mace wind charge smash breeze', 'Mace: damage grows with fall distance (smash attack) and the hit cancels your fall damage. Throw a wind charge at your feet to launch yourself, swap to the mace and hit on the way down. Wind charges come from breezes in trial chambers; the mace from a heavy core + breeze rod.', 5],
  ['bow crossbow arrows aim', 'Bow: full draw takes 1 second; arrows drop over distance, so aim higher for far targets and lead moving ones. Crossbows load slowly but hit harder and can fire fireworks. Endermen dodge arrows, breezes deflect them.', 2],
  ['totem undying offhand', 'Totem of undying (from evokers in woodland mansions/raids): hold it in a hand (usually off-hand) and it saves you from death once, with regeneration and absorption.', 4],
  ['golden apple gapple absorption', 'Golden apple (8 gold ingots + apple): absorption and regeneration — eat mid-fight after backing off. Enchanted golden apples (loot only) are much stronger.', 3],
  ['ender pearl teleport escape', 'Ender pearls (from endermen) teleport you where they land, costing a little health. Great for escaping a fight or crossing gaps.', 3],
  ['potion combat splash undead', 'Splash potions: throw at your feet to heal, or at enemies (harming, poison, weakness, slowness). Undead mobs are healed by harming and hurt by healing; poison does not affect them.', 4],
  ['cobweb trap slow', 'Cobwebs slow anything inside to a crawl — placing one at an attacker\'s feet buys time. Swords and shears break them fast.', 5],
  // Mobs
  ['creeper explode', 'Creepers hiss and explode about 1.5s after getting close. Hit them and back off; shields block the blast. Cats scare them away.', 0],
  ['skeleton ranged mobs', 'Skeletons and pillagers shoot: close the distance behind a shield, zig-zag, or use cover.', 1],
  ['enderman look eyes', 'Endermen get angry if you look at their eyes. Fight them under a 2-block-high ceiling or near water; they teleport away from arrows.', 1],
  ['slime split magma', 'Slimes and magma cubes split into smaller ones when killed — keep fighting until they are all gone. Slimes drop slimeballs (slime blocks, sticky pistons, leads).', 2],
  ['warden deep dark sculk', 'Wardens (deep dark, ancient cities) are nearly unbeatable: stay quiet, crouch, avoid sculk shriekers, and run if one appears.', 3],
  ['phantom insomnia sleep', 'Phantoms spawn if you haven\'t slept for 3+ nights. Sleep regularly; their membranes make slow falling potions and repair elytra.', 3],
  // Survival & dangers
  ['danger lava gravel falling', 'Dangers: never dig straight down or up into gravel/sand; lava hides under blocks deep down; carry a water bucket. Falling more than 3 blocks hurts.', 1],
  ['night shelter first', 'First night: build a small shelter or dig into a hill and block the entrance, light it up, or sleep in a bed.', 0],
  ["piglin gold armor chest anger hopper soul fire crimson", "Piglin rules: wear one gold armor piece or they attack (armor only, not golden tools). They also turn on you when you open or break any chest (ender chest and copper chest too), barrel or shulker box, or mine gold blocks, raw gold blocks, gilded blackstone or any gold ore where they can see it. A hopper under a chest empties it without angering them. They run from soul fire (soul torches, lanterns, campfires) and from zombified piglins.", 4],
  // Building
  ['building materials house', 'Building: logs make good frames, planks/stone bricks good walls, glass windows, full blocks or stairs for roofs. Light the inside. Stone and deepslate resist creeper blasts better than wood.', 1],
  ['terrain flatten foundation', 'Building on uneven ground: flatten small bumps, fill gaps under the floor with a stone foundation, or put the build on log stilts over steep slopes and water. Digging into a hillside makes a strong, hidden base.', 3],
  // Travel
  ['travel boat horse elytra', 'Travel: boats are fast on water and very fast on ice; horses need a saddle; elytra (End cities) + firework rockets let you fly.', 2],
  ['redstone basics', 'Redstone: dust carries power 15 blocks, repeaters extend and delay, levers/buttons/pressure plates are inputs, pistons push blocks, hoppers move items.', 3],
  // Master: everything the game teaches normal players
  ['spawn slab glass light mobs', 'Mobs can\'t spawn on slabs, glass, leaves, carpet or in any block light (1.18+). Blaze and silverfish spawners keep working up to light level 11; a zombie, skeleton or spider spawner is stopped by a single torch on it.', 6],
  ['fall damage water slime hay powder', 'Fall damage is cancelled by landing in water, on slime blocks, powder snow, cobwebs, scaffolding or in a boat; hay bales cut it by 80%.', 6],
  ['speed travel sprint jump ice', 'Fastest travel on foot is sprint-jumping; boats on packed/blue ice are faster than anything except elytra.', 6],
  ['respawn anchor nether glowstone', 'Respawn anchors (crying obsidian + glowstone) set your spawn in the Nether; using one in the Overworld explodes.', 6],
  ['loot structures chest dungeon mineshaft', 'Loot chests: dungeons (with a spawner), mineshafts (minecart chests), desert/jungle temples, shipwrecks, buried treasure, strongholds, bastions, end cities, trial chambers (vaults need trial keys).', 6],
  // Impossible: niche mechanics
  ['sound hear footsteps wall invisible', 'Sounds reach you from about 16 blocks, even through walls, with exact positions: footsteps, mining and chests opening give away hidden or invisible players.', 7],
  ['invisible armor particles arrows', 'Invisible players still show armor and held items, potion swirls, arrows stuck in them, and step/sprint particles; they make normal footstep sounds.', 7],
  ['tracking entity wall render', 'The server sends you players and mobs within about 48 blocks even behind walls — you know where they are before you can see them.', 7],
  ['triangulate eye ender stronghold', 'Stronghold triangulation: throw an eye of ender, note its direction, move 100+ blocks sideways and throw again; the stronghold is where the two lines cross.', 7],
  ['pearl stasis chamber', 'Ender pearl stasis: a pearl held in a bubble column stays in flight; breaking the column later teleports you there from far away.', 7],
  ['slime chunk spawn', 'Slime chunks: 1 in 10 chunks spawns slimes below y 40 in any light; swamps also spawn them at night.', 7],
  ['nether roof bedrock travel', 'The Nether roof above the bedrock ceiling is flat and mob-free — fast and safe for long trips (1 Nether block = 8 Overworld blocks).', 7],
  // The Nether in full, air under water, doors, and other things players pick up (researched; version notes say so)
  ["nether fortress brick blaze wither skeleton wart structure bridge", "Nether fortress: dark red nether-brick bridges and halls, often spanning lava. The only place blazes (blaze rods; up to two fenced spawner platforms) and wither skeletons (skulls, coal) spawn. Nether wart grows on soul sand beside the stairs: take both. Chests: diamonds, gold, saddles, obsidian, flint and steel.", 3],
  ["bastion remnant blackstone gilded piglin structure treasure loot", "Bastion remnants: huge blackstone ruins full of piglins, four kinds told by shape: a bridge, hoglin stables, housing units (nether wart in the courtyard) and a treasure room (a pile of gold blocks over lava, the best chests, a magma cube spawner). Loot: gold blocks, netherite upgrade templates, ancient debris, diamond gear, the Pigstep disc. Gilded blackstone sometimes drops gold nuggets. None in basalt deltas.", 4],
  ["piglin brute bastion axe guard", "Piglin brutes guard bastions: they attack on sight whatever you wear, never barter, have 50 health and hit very hard with a golden axe. They do not respawn: shoot them from range or from up a 3-block pillar before you loot.", 4],
  ["piglin barter gold ingot ender pearl trade", "Bartering: drop a gold ingot by an adult piglin (or use it on one); about six seconds later it throws something back: ender pearls (roughly 1 barter in 46, 2-4 pearls), fire resistance potions, obsidian, crying obsidian, Soul Speed books and boots, string, leather, quartz, gravel, blackstone, iron nuggets, spectral arrows, fire charges, soul sand, now and then a dried ghast. Count on about 16 ingots per lot of pearls. Keep the gold armor on.", 4],
  ["zombified piglin neutral nugget anger sweep", "Zombified piglins leave you alone until you hit one; then every one nearby comes for you and they stay angry for a while even if you run. Careful with sweeping sword hits near a group. They drop gold nuggets and rotten flesh.", 3],
  ["ghast fireball deflect tear cobblestone portal", "Ghasts shoot explosive fireballs from up to 64 blocks. Hit or shoot a fireball and it flies back; their own fireball kills them in one hit. Netherrack breaks and burns under the blast; cobblestone and stone bricks hold, so bridge and shelter with those. A ghast can blow your portal out: carry flint and steel. Ghast tears brew regeneration.", 3],
  ["hoglin crimson forest warped fungus porkchop nylium", "Hoglins (crimson forests) charge on sight, hit hard and throw you into the air. They keep away from warped fungus (planted or in a pot), nether portals and respawn anchors, so one fungus holds them off. They are the Nether's meat: porkchops and leather. Piglins hunt them.", 4],
  ["warped forest enderman pearl safe nylium stem vine", "Warped forests (blue-green) are the safest Nether biome: only endermen spawn there, which also makes them the best place to hunt ender pearls. Warped and crimson stems are wood that never burns. Twisting vines can be climbed, and placed upward like a ladder; weeping vines hang down and climb too.", 4],
  ["soul sand valley skeleton ghast fossil soil speed torch", "Soul sand valleys: open ground with many skeletons and ghasts and no cover, and soul sand slows you (Soul Speed boots turn that into a boost). Bone-block fossils stand here. Soul soil or soul sand with a stick and coal makes soul torches; soul fire burns twice as hard as normal fire.", 4],
  ["basalt delta magma cube cream blackstone", "Basalt deltas: jagged basalt and blackstone with lava in every gap and swarms of magma cubes (magma cream, for fire resistance potions). Slow, dangerous walking: bridge across instead. Blackstone works like cobblestone for tools and furnaces. No bastions generate here.", 4],
  ["nether wastes netherrack biome sea lava level", "Nether wastes (plain netherrack): quartz and nether gold ore in the walls, glowstone on the ceilings, zombified piglins, piglins, ghasts and magma cubes. Lava seas fill everything below about y 31. Netherrack burns forever once lit.", 3],
  ["quartz ore nether experience level mining", "Nether quartz ore: any pickaxe, everywhere in netherrack, and it gives a lot of experience, so it is the quick way to levels for enchanting (Fortune gives more). Quartz makes comparators, observers and daylight sensors.", 3],
  ["nether gold ore nugget mining piglin", "Nether gold ore: any pickaxe, drops 2-6 gold nuggets (9 make an ingot; Fortune gives more; Silk Touch then smelting gives a whole ingot). Mining it where piglins can see makes them attack.", 3],
  ["glowstone dust ceiling mining pillar", "Glowstone hangs from Nether ceilings: pillar or bridge up to it with cobblestone and watch for ghasts while you are up there. A block drops 2-4 dust (4 dust make a block; Silk Touch keeps the block). Dust strengthens potions and makes spectral arrows and respawn anchors.", 3],
  ["nether wart farm soul sand brewing grow", "Nether wart only comes from fortresses (beside the stairs) and bastion housing courtyards. It grows on soul sand in any light and any dimension, without water; break it fully grown for 2-4. Almost every potion starts with it, so plant some at home.", 4],
  ["nether lava hidden pocket netherrack fire dig resistance", "Lava in the Nether flows as fast and as far as water does in the Overworld, and single lava blocks hide inside netherrack at every height. Never dig straight up or down, keep a block in hand to plug a leak, and stand back from the block you break. A fire resistance potion makes lava harmless for 3 or 8 minutes.", 3],
  ["nether water bucket bed clock compass map evaporate", "What does not work in the Nether: water (a bucket just steams away, so no water clutch and nothing to put yourself out with; a cauldron still holds it), beds (they explode), clocks, compasses and maps. A powder snow bucket still breaks a fall there. Written-down coordinates and a lodestone compass do work.", 3],
  ["nether portal link coordinates eight distance pair", "Portals and distance: one block in the Nether is eight in the Overworld. A portal sends you to the nearest portal around the matching spot (Overworld x and z divided by 8) and builds a new one if none is near; to make two portals pair up, build the Nether one at exactly those divided coordinates.", 5],
  ["strider lava saddle warped fungus stick ride", "Striders walk on lava. With a saddle and a warped fungus on a stick you ride one across lava seas; on land they shiver and slow down. They drop string.", 5],
  ["ruined portal crying obsidian gold chest structure", "Ruined portals (Overworld and Nether): a broken obsidian frame with a chest (gold gear, golden apples, obsidian, flint and steel, fire charges) and often a gold block. Swap the crying obsidian and the gaps for real obsidian and it lights like any portal.", 3],
  ["nether fossil bone block valley structure meal", "Nether fossils: giant bone-block skeletons in soul sand valleys. Each bone block crafts into 9 bone meal. On 1.21.6 and later a dried ghast can sit beside one.", 4],
  ["happy ghast dried harness ghastling fly mount", "Happy ghasts (1.21.6 and later): a dried ghast (beside Nether fossils, from bartering, or crafted from soul sand and 8 ghast tears) left standing in water for about 20 minutes hatches a ghastling; snowballs help it grow. Grown up and wearing a harness it is a flying mount four players can stand on.", 5],
  ["wither skeleton skull fortress ceiling effect", "Wither skeletons: their hit gives the wither effect (hearts turn black and drain). They are too tall for a 2-block-high gap: fight from inside one and they cannot get at you. A skull drops about 1 time in 40 (more with Looting); three skulls on a T of four soul sand summon the Wither.", 5],
  ["nether structure grid find fortress bastion search", "Finding Nether structures: fortresses and bastions share one grid, roughly one of them every 400 to 450 blocks, bastions a little more often. Found a bastion? The next fortress is likely one grid step along x or z. Fortress bridges show from far across lava seas and soul sand valleys; travel along one axis and note what you pass.", 6],
  ["nether trip prepare pack gear portal first", "Packing for the Nether: one gold armor piece, a bow and arrows (ghasts, blazes), a stack or two of cobblestone (ghast-proof bridges and walls), plenty of food (there is almost none there), flint and steel, a shield, and fire resistance potions if you have them. Note your portal's coordinates the moment you arrive.", 3],
  ["magma block bubble column sneak frost walker", "Magma blocks burn whatever stands on them unless it sneaks or wears Frost Walker. Under water they make a bubble column that pulls down; soul sand under water makes one that lifts.", 4],
  ["nether mushroom fungus stew huge shroomlight food", "Food in the Nether: hoglins, and mushroom stew (a red and a brown mushroom in a bowl; both grow anywhere there). Bone meal on a fungus standing on its own kind of nylium grows a huge fungus, the Nether's tree, with shroomlights in it.", 4],
  ["lodestone compass nether end navigate", "Lodestone (chiseled stone bricks around an ingot: iron since 1.21, netherite before): use a compass on it and that compass points to it in any dimension. It is the only compass that works in the Nether and the End.", 5],
  ["piglin hoglin overworld zombify zoglin baby", "Piglins and hoglins taken into the Overworld turn into zombified piglins and zoglins after 15 seconds. Baby piglins never attack; they just pick up gold.", 5],
  ["nether spawn proof slab base bridge", "Spawn-proofing in the Nether: light does not stop most Nether mobs, so floor a base or a bridge with bottom slabs, glass, buttons or carpet. Ghasts need a big open space to appear, so low ceilings keep them out.", 6],
  ["basalt generator blue ice soul soil", "Basalt generator: lava flowing over soul soil with blue ice beside it turns to basalt, endlessly.", 6],
  ["gold farm zombified piglin magma roof portal", "Gold farms: zombified piglins spawn readily on magma blocks and in big portal frames; funnel them to a kill chamber for gold and experience. The classic design sits on the Nether roof, where nothing else spawns.", 7],
  ["underwater air breath drown bubble dive", "Under water you have 15 seconds of air, then you take damage every second. Get your head into air: the surface or a cave pocket. The air bar refills within a couple of seconds.", 1],
  ["swim swimming water lake river ocean cross sprint", "Swimming: sprint with your head under water and you swim, about twice as fast as paddling with your head out, and you go where you look (down to dive, up to rise). You can't sprint-swim when hunger is 3 drumsticks or less. Hold jump to float, sneak to sink faster. A boat is faster still across open water.", 1],
  ["underwater mining mine dig slow bottom floating", "Mining with your head under water is 5 times slower, and 5 times slower again while you float instead of standing on the bottom: stand on the floor to dig down there. Aqua Affinity on the helmet takes away the under-water part. What you break floats up to the surface.", 2],
  ["dive diving deep underwater air plan surface shipwreck ruin", "Diving for something: breathe at the surface first, swim straight down to it, and turn back while you still have air for the way up (count the depth: about a second per 3 blocks). Doors, bubble columns and an empty bucket give air down there if you know the tricks.", 2],
  ["underwater air door pocket bubble column bucket breath", "Air without a potion: put a door on the sea floor and stand in it (a door never fills with water); stand in a bubble column (soul sand or magma under water) and your air refills; use an empty bucket on the water at your face for a quick breath.", 3],
  ["underwater respiration turtle shell helmet conduit aqua affinity", "Diving gear: Respiration on a helmet adds 15 seconds of air per level; a turtle shell helmet (5 scutes, dropped when baby turtles grow up) gives 10 free seconds each dive; a conduit (a heart of the sea and 8 nautilus shells, framed in prismarine) lets you breathe, see and mine fast near it; Aqua Affinity mines at full speed under water.", 4],
  ["nautilus mount underwater ride breath", "On 1.21.11 and later a tamed nautilus is an underwater mount, and riding one is said to keep your air from running out: watch the air bar the first time rather than trust it.", 5],
  ["door climb jump trick bug top", "Door climbing (an old trick, reported as a bug for 1.7.9 up to the 1.9 snapshots and marked Won't Fix): jump at a closed door and you can catch the top of its lower half, then jump again to get on top of the door, 2 blocks up. Unconfirmed on this version: try it somewhere safe before counting on it.", 6],
  ["trapdoor ladder climb shaft hatch", "An open trapdoor directly above a ladder climbs like the ladder itself, so a trapdoor can cap a ladder shaft and still let you through.", 4],
  ["door zombie break iron villager water flow", "Doors: zombies can break wooden doors on Hard difficulty; iron doors only open with redstone (a button or lever). Villagers open doors, most monsters cannot. A door, sign or fence gate in a 1-wide gap stops water and lava flowing through.", 2],
  ["hunger saturation heal sprint food bar", "Hunger: you only heal with the food bar at 9 drumsticks or more, and fast only when it is full with saturation left. At 3 drumsticks or less you cannot sprint. Sprinting and jumping burn food fastest. Steak, porkchops and golden carrots fill you for longest.", 3],
  ["fortune silk touch looting enchant ore drop", "Fortune multiplies what ores drop (not ancient debris, and not ore taken with Silk Touch); Silk Touch takes the block itself (ore, glass, ice, an ender chest); Looting raises mob drops. Fortune and Silk Touch cannot be on the same tool.", 3],
  ["water lava obsidian cobblestone stone cross lake", "Water on a lava source makes obsidian; water on flowing lava makes cobblestone; lava flowing down onto water makes stone. To cross a lava lake in the Overworld, pour water at its edge and walk on what forms.", 2],
  ["dripstone lava cauldron infinite fuel", "Endless lava: a lava source above a block with pointed dripstone hanging under it slowly fills a cauldron below. Bucket it out for furnace fuel (100 items each).", 5],
  ["powder snow leather boots freeze bucket fall", "Powder snow swallows and freezes you unless you wear leather boots (then you walk on it). A bucket of it breaks a fall like water does, and it works in the Nether, where water does not.", 4],
  ["scaffolding bamboo climb build down", "Scaffolding (bamboo and string): climb inside it by jumping, come down by sneaking; break the bottom one and the whole stack drops as items. The quickest way to build high and get down safely.", 3],
  ["riptide trident rain elytra launch", "A Riptide trident launches you when you throw it standing in water or rain; with an elytra that is flight without rockets while it rains.", 5],
  ["ender chest silk touch safe valuables death", "An ender chest opens the same 27 slots wherever you find one, and only for you: what is in it survives your death. It needs a Silk Touch pickaxe to pick up whole (otherwise it gives 8 obsidian).", 4],
  ["sleep bed monster near spawn point", "You can only sleep at night or in a thunderstorm, and not with a monster within 8 blocks. Using a bed sets your spawn even when you cannot sleep; if the bed is gone or blocked you come back at the world spawn.", 2],
  ["villager breed bed food carrot bread", "Villagers breed when there are more beds than villagers and they have food: 12 carrots, potatoes or beetroots, or 3 bread each. Throw it at them.", 4],
  ["end city shulker elytra gateway chorus levitation", "End cities are on the outer islands, through the small gateway that appears once the dragon is dead (throw an ender pearl into it). Shulkers shoot levitation: a water bucket or slow falling saves the drop. The ship beside a city holds the elytra. Chorus fruit teleports you a few blocks when eaten.", 5],
  ["end void bridge enderman pumpkin platform water", "In the End: never look endermen in the eyes (a carved pumpkin on your head hides it), bridge with sneak held because the void kills, and stand in water when endermen are after you, they cannot touch it. You arrive on an obsidian platform that can be off the main island: bridge across.", 5],
  ["boat steer row paddle travel water ride", "Boats: both paddles forward, steer by turning; they go about 8 blocks a second on water and far faster on ice, and landing in one cancels a fall. rideTo steers one for you; a boat you carry can be put on the water and picked up again.", 2],
  ["horse saddle ride tame speed jump", "Horses: get on with an empty hand until one stops throwing you off, then put a saddle on it to steer. They step up full blocks without jumping and are much faster than walking; in versions before 1.21.11 a horse in deep water throws you off; since then it swims with you on it. rideTo rides your own.", 3],
  // Fighting, as players actually do it (checked against the game as of 26.1; tier = how experienced a player knows it)
  ['attack cooldown sword axe charge damage swing', 'Attack cooldown: a swing does full damage only when the meter is full again (swords about 0.6 s, axes about 1 s). Spam-clicking hits for a fraction. A full sword swing while standing also sweeps the mobs next to the target.', 1],
  ['critical hit crit jump falling sword fight', 'Critical hits: hit while falling (jump, swing on the way down; not sprinting, not in water, not on a ladder) for 150% damage.', 2],
  ['shield block axe disable arrows fight', 'Shields block everything from the front, arrows too, a quarter second after raising. An axe hit on a raised shield knocks it out for 5 seconds: carry an axe against shield users, and lower yours when they pull one out.', 2],
  ['sprint reset wtap knockback combo pvp fight', 'Sprint resetting (w-tap): let go of forward for an instant between hits (or tap back, or flick your shield) so every hit is a fresh sprint hit with extra knockback. They get pushed out of their reach while staying in yours: that is a combo.', 3],
  ['strafe circle aim pvp fight', 'Strafe in a fight: circle and switch direction. A moving target makes them miss and their hits land late.', 3],
  ['retreat push low health fight decide pvp', 'Low health alone is no reason to run. Count hits: if they go down in fewer hits than you, finish it. If not, break away (a pearl, a corner, blocks, water), heal and come back. Run for good only when you cannot win AND can get away; cornered, turn and fight.', 3],
  ['golden apple totem heal fight absorption pvp', 'Healing mid-fight: a golden apple gives 2 extra hearts and regeneration, but eating takes 1.6 s, so eat before 3 hearts and with distance or cover. A totem of undying in a hand saves you once; put the next one in straight after it pops.', 3],
  ['ender pearl escape fight cooldown teleport', 'Ender pearls in a fight: 1 second cooldown and 5 damage on landing. Throw one past an enemy to close in, or away to get out; thrown while falling it saves you if it lands first.', 3],
  ['bow crossbow arrows range fight shield', 'Ranged fights: a bow needs a full 1 s draw; a crossbow can be loaded ahead and fired at once. Shields stop arrows, so shoot when theirs is down or from the side, and close in on archers behind your own.', 3],
  ['knockback jump reset high ground pvp hit', 'Jump as you get hit (a jump reset) and the knockback throws you less far, so you can hit straight back. Take the high ground: crits land easier from above and you get knocked back less.', 4],
  ['bluff feint bait fake retreat pvp mind', 'Mind games: never show you are low (no straight-line panic running, no saying so). Fake a retreat and turn on the chaser, who sprints into your hit. Switching to a bow or pearl makes them hesitate.', 4],
  ['hit trade reach timing pvp crit', 'Timing beats clicking: swing when the meter is full and they are just entering reach (about 3 blocks). Trading hit for hit only favours whoever has more health and armor, so break the rhythm with a shield, a crit or distance.', 4],
  ['mace smash wind charge density breach fall', 'Mace: the hit grows with the fall before it (about +4 damage per block for the first 3 blocks, +2 for the next 5, +1 after) and a smash that lands cancels your fall damage. Wind charge at your feet to launch, hit on the way down. Density adds damage per block fallen, Breach ignores part of their armor, Wind Burst bounces you up again.', 4],
  ['spear jab charge lunge mount ride', 'Spears (1.21.11 and later): the jab is a quick long-reach poke; holding use readies a charge that hits harder the faster you move (sprinting, falling, riding, gliding). The Lunge enchantment (from the enchanting table, up to III) throws you forward on a jab and costs hunger; it does nothing from the saddle. A fast charge knocks riders off their mounts; 26.1 made the speed needed for that stricter.', 4],
  ['spear weapon main craft worth sword horse', "Hardly anyone bothers making a spear: the jab hits softer than a sword and on foot the charge only stings. It is a specialist's weapon. A spear main lives on its reach and footwork; everyone else who carries one knows exactly why: a charge from a galloping horse or a dive does huge damage, and it is a swap tool next to a real weapon.", 3],
  ['spear horse mounted lance charge camel ride', 'A spear from the saddle: lower it (hold use), keep the point on them and ride straight through at a gallop, then out the other side and around for another pass. The damage comes from the closing speed, so never stand still next to them on a horse. Horses and camels both work.', 5],
  ['spear reach swap lunge swap attribute swapping mace', "Spear swaps (attribute swapping with a spear, a bug players use): a reach swap lands another weapon's hit from the spear's longer reach; a lunge swap uses the Lunge enchantment's leap without waiting out the spear's slow recovery. It is what spear and mace players build on. Unsupported by Mojang and patched on many servers.", 6],
  ['cobweb lava bucket flint water trap pvp dirty', 'Dirty tricks that work: a cobweb under their feet stops them dead; lava or flint and steel at their feet burns them; your own water bucket puts you out. Knock people toward drops, lava and cactus.', 4],
  ['potion strength swiftness splash buff pvp harming', 'Potions decide even fights: strength (+3 damage per level) and swiftness before it starts; splash harming or poison on them, weakness on someone stronger. Harming heals undead and healing hurts them.', 4],
  ['blaze fortress wither skeleton ghast piglin nether fight', 'Nether fights: blazes fire three fireballs then pause (snowballs hurt them; fire resistance makes them harmless); wither skeletons need 3 blocks of height, so fight them from a 2-high tunnel; ghast fireballs can be hit back; piglins leave you alone while you wear any gold.', 4],
  ['stun slam axe mace shield pvp', 'Stun slam: against a raised shield, land an axe hit first (the shield is out for 5 s) and the mace smash right behind it in the same fall. Without the axe hit the shield eats the smash.', 5],
  ['end crystal respawn anchor bed explosion pvp', 'Explosives PvP: end crystals on obsidian or bedrock explode when hit; a charged respawn anchor explodes when used in the Overworld or the End; beds explode in the Nether and the End. Be lower than the blast or behind a block, with a totem in hand.', 6],
  ['elytra mace dive firework pvp', 'Elytra and mace: glide up, dive and smash; the whole fall counts. Fireworks boost the glide; flying into the ground or a wall at speed hurts.', 6],
  ['attribute swap breach swapping hotbar bug pvp', "Attribute swapping (a bug players use): attack and switch hotbar slot in the same instant, and the hit gets one item's attributes with the other's enchantments: a sword's damage with a Breach mace's armor piercing, an axe's shield break with a mace smash. Works on 26.1. Mojang removed it in a 26.2 pre-release and put it back days later as unsupported, so it can go at any update; many servers patch it or call it cheating: check the rules.", 6],
  ['dragon end crystal bed one cycle perch', 'Ender dragon: destroy the tower crystals first, they heal it (arrows or snowballs pop them). When it perches on the portal hit the head; beds set off under it there do huge damage (a one-cycle kill).', 6],
  // Bugs and quirks of the game that experienced players know and use
  ['creeper skeleton zombie spider enderman habits mob fight', 'Mob habits: a creeper starts its fuse within 3 blocks and stops if you get past 7 or out of its sight; skeletons back off and strafe, so close in behind a shield; endermen cannot follow you under a 2-high ceiling and hate water; spiders ignore you in daylight until hit; baby zombies are fast, fight them from a block up.', 2],
  ['boat minecart mob transport villager trap fall', "Boats and minecarts: any mob that walks into one sits in it and can't get out. That is how villagers and animals are moved (a boat works on land too), and a zombie in a boat can't reach you. Landing in a boat cancels fall damage.", 3],
  ['fall damage landing hay slime water cobweb soft', 'Soft landings: water of any depth, slime blocks, hay bales (80% less), honey blocks, cobwebs, sweet berry bushes, powder snow, a boat, or a ladder or vine you grab on the way down.', 3],
  ['enchanting bookshelves level thirty lapis table', 'Enchanting: 15 bookshelves one block away from the table (nothing in between) give level 30 options. Each of the three options costs 1 to 3 lapis and that many levels.', 3],
  ['ghost block desync lag rubber band', 'Ghost blocks: a block you broke or placed that the server never agreed to. It looks real and you rubber-band off it. Click it or place against it to make the server correct it; never trust a bridge block that reappeared.', 4],
  ['crawl trapdoor one block gap squeeze', 'Crawling: close a trapdoor on your head (or have a piston push a block onto it) and you drop into a 1-block-high crawl, to get through 1-high gaps.', 4],
  ['anvil too expensive prior work repair mending', 'Anvil costs: every time an item goes through an anvil its next cost doubles, and at 40 levels it says "Too Expensive". Combine books with each other first and apply once; use Mending rather than repairing.', 4],
  ['bubble column elevator soul sand magma water', 'Bubble elevators: soul sand under a column of water sources lifts you and items fast; magma pulls down. Kelp grown up the column turns flowing water into sources.', 4],
  ['quasi connectivity piston bud redstone bug', 'Quasi-connectivity (a Java bug kept as a feature): pistons, droppers and dispensers count as powered when the block ABOVE them would be, but only notice on a block update. It is how BUD switches and many compact doors work, and why a piston sometimes stays stuck out.', 5],
  ['villager cure discount zombie trade golden apple', 'Curing a zombie villager (splash weakness, then a golden apple) gives permanent discounts, but since 1.20.2 only the first cure counts: curing the same villager again adds nothing.', 5],
  ['raid bad omen ominous bottle farm captain', 'Bad Omen comes from drinking an ominous bottle (raid captains drop them), not from the kill itself, so a raid only starts when someone who drank one walks into a village. Old raid farms built on killing captains no longer trigger by themselves.', 5],
  ['mob spawn light level despawn farm afk rules', 'Spawning rules: hostile mobs need light level 0 (since 1.18), spawn 24 to 128 blocks from a player and despawn beyond 128. A farm works best when every other dark spot within 128 blocks is lit, or with the player high above it.', 5],
  ['ice boat road blue fast travel', 'Ice boat roads: a boat on blue ice goes about 70 blocks a second, the fastest travel on the ground. Packed ice is slower but cheap.', 5],
  ['ender pearl chunk loader stasis chamber bubble', 'Ender pearls keep the chunk they are in loaded (since 1.21.2) while the thrower is online. A pearl held in a bubble column, a stasis chamber, is a chunk loader, and breaking the column teleports you there from anywhere.', 6],
  ['nether portal chunk loader items farm', 'Portal chunk loaders: anything passing through a nether portal loads a 3x3 of chunks on the other side for 15 seconds, so an item looping through keeps a farm running while you are far away.', 6],
  ['tnt duper duplication slime coral flying machine bug', 'TNT duping: a slime-block piston contraption with coral fans drops lit TNT and keeps the block. Mojang has left it in Java on purpose, so tunnel bores and world eaters use it. Paper servers often switch it off.', 6],
  ['carpet rail duper duplication piston slime bug', 'Carpet and rail dupers: pushing carpets or rails with slime-block pistons in a certain layout duplicates them (free furnace fuel and rails). It works in vanilla Java, is patched on Paper, and is banned on many servers.', 6],
  ['bedrock break piston headless bug ceiling', 'Bedrock breaking: timing a piston retraction with an explosion leaves a headless piston that deletes the bedrock in front of it. Players use it to get onto the Nether roof or into the void. It has worked in Java for years and needs exact timing.', 7],
  ['sand gravel duper end portal gravity duplication bug', 'Sand dupers: falling blocks pushed through an End portal at the right moment duplicated (sand, gravel, concrete powder, anvils, the dragon egg). They still work in vanilla 26.1; Paper servers switch them off by default, like TNT, carpet and rail duping. Designs change between versions: test in a spare world first. Most servers ban duping.', 7],
  // --- checked against the 26.1 game data (HISTORY.md §49) ---
  ['copper pickaxe tools armor tier golden gold weak', 'Copper tools and armor (1.21.9 and later) sit between stone and iron: a copper pickaxe mines what a stone one does, a little faster, and lasts 190 uses. Golden tools are the fastest but mine only what wood does and break almost at once: never count a golden pickaxe as better than iron.', 2],
  ['saddle lead name tag craft recipe leather string nugget', 'Craftable now: a saddle is 3 leather and an iron ingot, two leads are 5 string (no slimeball), and from 26.1 a name tag is paper and a metal nugget. No need to hunt chests for them any more.', 3],
  ['golden dandelion baby mob nugget wandering trader', 'Golden dandelion (26.1): a dandelion with 8 gold nuggets around it; the wandering trader sells one for 2 emeralds. It is meant for baby mobs (26.1 gave them their own looks); players say it keeps one from growing up.', 5],
  ['locator bar players direction sneak hide pumpkin head', "The locator bar (1.21.6 and later) shows which way other players are, where the experience bar is. You drop off other people's bars while you sneak, are invisible, or wear a mob head or a carved pumpkin: that is how to stay hidden.", 3],
  ['copper golem chest sort shelf stripped log storage', 'Copper golems (1.21.9 and later): a copper block with a carved pumpkin on it. One carries items from a copper chest to the ordinary chests around it that already hold that item, so things left in a copper chest get moved. Shelves (made from stripped logs) hold three items on show.', 5],
  ['nautilus pufferfish tame ride underwater armor', 'Nautiluses (1.21.11 and later) are tamed with pufferfish and ridden under water with a saddle: you keep your breath on one. Ocean chests can hold armor for them. Zombie nautiluses carry drowned riders.', 5],
  ['fishing treasure junk open water odds mending', 'Fishing without enchantments: 85% fish, 10% junk, 5% treasure (name tag, saddle, enchanted bow or rod, an enchanted book that can be Mending, nautilus shell). Treasure only bites in open water: 5x4x5 of clear water around the bobber.', 4],
  ['cleric ender pearl cartographer map trial chamber villager trade librarian', 'Useful trades: clerics sell ender pearls for 5 emeralds at the higher levels; cartographers sell maps to trial chambers; any librarian can still offer Mending. Master librarians no longer sell name tags.', 5],
  ['fortress bastion grid distance find nether portal link search', 'Finding Nether structures: the Nether is divided into cells of 432 blocks with one structure in each, a bastion a little more often than a fortress, and never a bastion in a basalt delta. Portals link to one within 128 blocks in the Overworld and 16 in the Nether, so build the far side yourself to choose where you come out.', 5],
  ['eye of ender break stronghold staircase throw dig', 'Eyes of ender break on about one throw in five: bring spares (12 fill a portal with no luck). The eye points at a corner of the stronghold, not at its stairs: when it dives, dig down a few blocks to the side and expect to search a little.', 4],
  ['heavy core mace breeze rod ominous vault trial key wind burst', 'The mace is a heavy core on a breeze rod. Breeze rods come from breezes in trial chambers; the heavy core only from ominous vaults (about 1 in 13 of them), which also hold the Wind Burst books. Ominous vaults need ominous trial keys: drink an ominous bottle before the fight.', 6],
  ['swift sneak soul speed wind burst loot only enchantment lunge table', 'Enchantments the table never gives: Swift Sneak (ancient city chests, about 1 in 4), Soul Speed (bastions and bartering) and Wind Burst (ominous vaults). Everything else, the spear\'s Lunge included, comes from the table, librarians and loot. Every buried treasure chest holds a heart of the sea.', 6],
  ['lead leash snap distance horse boat', 'Leads stretch before they snap: an animal on one follows up to about 12 blocks away (1.21.6 and later), and a boat can be put on a lead too.', 4],
  ['slime swamp moon night patrol pillager days', 'Swamp slimes spawn at night between about y 51 and 69, most at full moon and none at new moon. Pillager patrols only start after five days in a world.', 6],
  ['critical hit sprint knockback release crit rule', 'A critical hit and a sprint hit exclude each other: while the sprint key is held the hit knocks back further but is never a critical. Let go of sprint (or tap back) before the falling swing when you want the damage.', 4],
  ['pointed dripstone stalagmite fall lava land hurt', 'Pointed dripstone under a fall is the worst landing there is: it counts as a longer fall and doubles the damage. Lava does not break a fall the way water does: shallow lava over rock still hurts like the ground, then burns.', 4],
  ['tnt explosion distance safe creeper blast radius', 'Blast distances: lit TNT hurts out to about 7 or 8 blocks, a creeper to about 5 or 6 (a charged one about twice as far). A shield held toward the blast takes all of it.', 3],
  ['swim tread water jump hold surface bob float', 'In water, holding jump brings you to the top and keeps you bobbing there with most of your body out. To swim fast, get your head under and sprint; at a bank, swim against it holding jump and you hop out.', 1],
  ['version 26.1 numbering year tiny takeover java 25', 'Version names: after 1.21.11 Java versions are numbered by year. 26.1 is the first of 2026 (new baby mob looks, the golden dandelion, craftable name tags); 26.2 and 26.3 followed. Servers on 26.1 need Java 25.', 6],
  // How players dig, and when they pick which way (mining.js keeps these next to the rules that use them).
  ...require('./mining').NOTES
]

/** Smelting results players care about. */
const SMELTING = {
  iron_ingot: ['raw_iron', 'iron_ore', 'deepslate_iron_ore'], gold_ingot: ['raw_gold', 'gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'],
  copper_ingot: ['raw_copper', 'copper_ore'], glass: ['sand', 'red_sand'], stone: ['cobblestone'], smooth_stone: ['stone'],
  charcoal: ['any log'], brick: ['clay_ball'], netherite_scrap: ['ancient_debris'], cooked_beef: ['beef'], cooked_porkchop: ['porkchop'],
  cooked_chicken: ['chicken'], cooked_mutton: ['mutton'], cooked_rabbit: ['rabbit'], cooked_cod: ['cod'], cooked_salmon: ['salmon'], baked_potato: ['potato'],
  dried_kelp: ['kelp'], terracotta: ['clay'], green_dye: ['cactus'], deepslate: ['cobbled_deepslate'], sponge: ['wet_sponge'], lime_dye: ['sea_pickle']
}

/** How to use an item, for the useItem action and for prompts. */
const USES = {
  ender_pearl: 'throw it where you want to teleport', wind_charge: 'throw at your feet to launch up (mace smash), or at enemies to knock them back',
  water_bucket: 'place to put out fire, break a fall, or make water', lava_bucket: 'fuel (100 items) or a dangerous trap', bucket: 'pick up water, lava or milk',
  milk_bucket: 'drink to clear all potion effects', flint_and_steel: 'light a nether portal or set fire', fire_charge: 'light a portal or throw fire',
  bone_meal: 'use on crops, saplings or grass to make them grow', shears: 'shear sheep for wool, collect leaves, break cobwebs fast',
  name_tag: 'rename a mob so it never despawns', lead: 'lead animals around', saddle: 'ride horses, pigs or striders',
  totem_of_undying: 'hold in the off-hand: saves you from one death', shield: 'hold in the off-hand and block', golden_apple: 'eat for absorption + regeneration',
  enchanted_golden_apple: 'eat for strong absorption, regeneration, resistance and fire resistance', firework_rocket: 'boost elytra flight or fire from a crossbow',
  potion: 'drink', splash_potion: 'throw — at your feet to buff/heal yourself, at enemies to harm them', lingering_potion: 'throw to leave a lingering cloud',
  snowball: 'throw to knock back', egg: 'throw (can hatch a chicken)', ender_eye: 'throw to find a stronghold, or fill an end portal frame', trident: 'melee or throw it',
  compass: 'points to world spawn (or a lodestone)', clock: 'shows the time of day', map: 'maps the area', spyglass: 'zoom in', fishing_rod: 'fish, or pull mobs',
  cobweb: 'place to trap/slow enemies', hay_block: 'feed horses or break falls', slime_block: 'bouncy blocks: cancel fall damage'
}

/**
 * Drops the data library has no table for: its block and mob loot for 26.1 are the 1.20 files, so everything added
 * since is missing. Only what could be checked against the 26.1 game data (HISTORY.md §49, §50), and only used when
 * the version has both the source and the item.
 */
const NEWER_LOOT = {
  blocks: { creaking_heart: ['resin_clump'], pale_oak_leaves: ['pale_oak_sapling', 'stick'] },
  mobs: {
    breeze: [['breeze_rod', 1]],
    bogged: [['bone', 1], ['arrow', 1]],
    parched: [['bone', 1], ['arrow', 1]],
    camel_husk: [['rotten_flesh', 1]],
    zombie_nautilus: [['rotten_flesh', 1]]
  }
}

/** Cached reverse loot tables per registry version. */
const cache = new WeakMap()

function index (registry) {
  if (cache.has(registry)) return cache.get(registry)
  const fromBlocks = {}
  const fromMobs = {}
  for (const [raw, data] of Object.entries(registry.blockLoot || {})) {
    // minecraft-data's loot tables keep some old block names (grass → short_grass, chain → iron_chain).
    const block = !registry.blocksByName[raw] && registry.blocksByName[RENAMED[raw]] ? RENAMED[raw] : raw
    for (const drop of data.drops || []) {
      if (drop.silkTouch || drop.item === block || drop.item === raw) continue
      ;(fromBlocks[drop.item] ||= []).push(block)
    }
  }
  for (const [mob, data] of Object.entries(registry.entityLoot || {})) {
    for (const drop of data.drops || []) (fromMobs[drop.item] ||= []).push({ mob, chance: drop.dropChance })
  }
  for (const [block, items] of Object.entries(NEWER_LOOT.blocks)) {
    if (!registry.blocksByName?.[block] || registry.blockLoot?.[block]) continue
    for (const item of items) if (registry.itemsByName?.[item] && !(fromBlocks[item] || []).includes(block)) (fromBlocks[item] ||= []).push(block)
  }
  for (const [mob, drops] of Object.entries(NEWER_LOOT.mobs)) {
    if (!registry.entitiesByName?.[mob] || registry.entityLoot?.[mob]) continue
    for (const [item, chance] of drops) if (registry.itemsByName?.[item]) (fromMobs[item] ||= []).push({ mob, chance })
  }
  const out = { fromBlocks, fromMobs }
  cache.set(registry, out)
  return out
}

/** Lowercase words with a crude plural strip, so "diamonds" matches "diamond". */
function words (s) {
  return new Set((String(s || '').toLowerCase().replace(/_/g, ' ').match(/[a-z]+/g) || []).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)))
}

const TOOL_TIER = ['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite']
const genericName = (n) => n.endsWith('_planks') ? 'planks (any wood)' : /_log$|_stem$/.test(n) ? 'logs (any wood)' : n.endsWith('_wool') ? 'wool (any color)' : n

/** Pick the most relevant know-how for a context (goal, task, inventory, surroundings). */
/** Can the bot know this fact? (its tier, or it learned it) */
const knows = (opts, keys, tier) => opts.tier === undefined || tier <= opts.tier || Boolean(opts.known?.has(keys))

function relevantFacts (context, limit = 5, opts = {}) {
  const ctx = words(context)
  if (!ctx.size) return []
  return FACTS
    .filter(([keys, , tier]) => knows(opts, keys, tier))
    .map(([keys, text]) => {
      let score = 0
      for (const k of words(keys)) if (ctx.has(k)) score += 2
      for (const w of words(text)) if (w.length > 4 && ctx.has(w)) score += 0.3
      return { text, score }
    })
    .filter((f) => f.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((f) => f.text)
}

/** Recipe ingredients as "3 oak_planks + 2 stick" (first known recipe). */
function recipeText (registry, itemName) {
  const item = registry.itemsByName[itemName]
  const recipes = item && registry.recipes?.[item.id]
  if (!recipes?.length) return null
  const r = recipes[0]
  const counts = {}
  const add = (id) => {
    if (id === null || id === undefined) return
    const iid = Array.isArray(id) ? id[0] : typeof id === 'object' ? id.id : id
    const name = registry.items[iid]?.name
    // "any planks" — unless the result is itself a wood type (oak_planks really needs oak logs).
    const label = name.split('_')[0] === itemName.split('_')[0] ? name : genericName(name)
    if (name) counts[label] = (counts[label] || 0) + 1
  }
  if (r.inShape) for (const row of r.inShape) for (const id of row) add(id)
  if (r.ingredients) for (const id of r.ingredients) add(id)
  const makes = r.result?.count || 1
  const needsTable = r.inShape ? (r.inShape.length > 2 || r.inShape.some((row) => row.length > 2)) : (r.ingredients?.length || 0) > 4
  return `${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(' + ')} → ${makes} ${itemName}${needsTable ? ' (crafting table)' : ''}`
}

/** Recipes even a beginner knows. */
const COMMON = /^(\w+_planks|stick|crafting_table|wooden_\w+|stone_(pickaxe|axe|shovel|sword|hoe)|torch|furnace|chest|\w+_bed|bread|ladder|\w+_door)$/

/**
 * "How do I get X?" from recipes, smelting, block drops and mob drops.
 * opts.tier limits detail to what a player of that level would know;
 * opts.learnedItems lets it know recipes it has worked out itself.
 */
function howToObtain (registry, rawName, opts = {}) {
  const name = String(rawName || '').toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
  const { fromBlocks, fromMobs } = index(registry)
  const tier = opts.tier ?? 7
  const learned = opts.learnedItems?.has(name)
  const ways = []
  const recipe = (tier >= 2 || learned || COMMON.test(name)) ? recipeText(registry, name) : null
  if (recipe) ways.push(`craft: ${recipe}`)
  if (SMELTING[name] && (tier >= 2 || learned)) ways.push(`smelt: ${SMELTING[name].slice(0, 3).join(' / ')}`)
  const blocks = fromBlocks[name]
  if (blocks?.length && tier < 2) ways.push(`maybe from mining ${blocks.filter((x) => !/^(infested_|potted_)/.test(x))[0]}`)
  else if (blocks?.length) {
    const b = blocks.filter((x) => !/^(infested_|potted_)/.test(x)).slice(0, 4)
    const tool = (() => {
      const bl = registry.blocksByName[b[0]]
      if (!bl?.harvestTools) return ''
      const tools = Object.keys(bl.harvestTools).map((id) => registry.items[id]?.name).filter(Boolean)
      const lowest = tools.sort((a, b) => TOOL_TIER.indexOf(a.split('_')[0]) - TOOL_TIER.indexOf(b.split('_')[0]))[0]
      return lowest ? ` (needs ${/^[aeiou]/.test(lowest) ? 'an' : 'a'} ${lowest} or better)` : ''
    })()
    ways.push(`mine: ${b.join(', ')}${tool}`)
  }
  const mobs = fromMobs[name]
  if (mobs?.length && tier >= 3) {
    const list = mobs.sort((a, b) => b.chance - a.chance).slice(0, 4)
    ways.push(`kill: ${list.map((m) => tier >= 6 ? `${m.mob} (${Math.round(m.chance * 100)}%)` : m.mob).join(', ')}`)
  }
  if (registry.blocksByName[name] && !blocks && !recipe) ways.push(`mine it directly (${name})`)
  return ways
}

/** A short, practical description of an item or block. */
function describeItem (registry, rawName, opts = {}) {
  const name = String(rawName || '').toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
  const item = registry.itemsByName[name]
  const block = registry.blocksByName[name]
  if (!item && !block) return null
  const parts = []
  if (item) parts.push(`stacks to ${item.stackSize}`)
  if (item?.maxDurability) parts.push(`${item.maxDurability} durability`)
  const food = registry.foodsByName?.[name]
  if (food) parts.push(`food ${food.foodPoints} (saturation ${food.saturation})`)
  const tier = opts.tier ?? 7
  if (block && tier >= 6) parts.push(`block, hardness ${block.hardness ?? '?'}${block.resistance !== undefined ? `, blast resistance ${block.resistance}` : ''}`)
  if (USES[name] && tier >= 1) parts.push(`use: ${USES[name]}`)
  const what = about(registry, name, { tier }) // what it is and does, fuel, what it crafts into (itemsense.js)
  if (what) parts.push(what.replace(/^[^:]+:\s*/, '').replace(/\.$/, ''))
  const ways = howToObtain(registry, name, opts)
  if (!ways.length && tier < 2) parts.push("you don't know how to get it yet")
  if (ways.length) parts.push(`get it — ${ways.join('; ')}`)
  return `${name} — ${parts.join(', ')}`
}

/** Answer a topic: item info if it names an item/block, plus relevant facts. */
function lookup (registry, topic, opts = {}) {
  const t = String(topic || '').toLowerCase()
  const out = []
  const direct = describeItem(registry, t, opts)
  if (direct) out.push(direct)
  else {
    // Find item names mentioned in the topic ("how do i make a bucket")
    for (const w of t.replace(/[^a-z_ ]/g, ' ').split(/\s+/)) {
      if (w.length < 3) continue
      const d = describeItem(registry, w, opts)
      if (d) { out.push(d); break }
    }
  }
  out.push(...relevantFacts(t, 3, opts))
  if (out.length) return out.join('\n')
  return opts.tier !== undefined && opts.tier < 6
    ? `You don't really know about "${topic}" yet. You could experiment, look around, or ask another player.`
    : `No specific knowledge about "${topic}".`
}

/**
 * Learning facts from experience or from being told. Returns the facts it
 * picked up (keys + text). `chance` is how likely each match sticks.
 */
function learnFrom (text, opts = {}, chance = 0.5) {
  const ctx = words(text)
  if (ctx.size < 2) return []
  const learned = []
  for (const [keys, factText, tier] of FACTS) {
    if (knows(opts, keys, tier)) continue
    let score = 0
    for (const k of words(keys)) if (ctx.has(k)) score += 2
    for (const w of words(factText)) if (w.length > 4 && ctx.has(w)) score += 0.5
    if (score >= 4 && Math.random() < chance) learned.push({ keys, text: factText, tier })
  }
  return learned.slice(0, 2)
}

/** Blocks that drop it per the loot tables (with current block names): what acquire.js mines for things like seeds. */
// Growing crops and bushes aren't a source to mine: they're someone's field (harvesting is farming.js's job).
const CROP_BLOCK = /^(wheat|carrots|potatoes|beetroots|nether_wart|\w+_stem|attached_\w+_stem|torchflower_crop|pitcher_crop|cocoa|sweet_berry_bush|cave_vines\w*)$/
function lootSources (registry, itemName) { return [...new Set(index(registry).fromBlocks[itemName] || [])].filter((b) => !CROP_BLOCK.test(b)) }

module.exports = { FACTS, USES, SMELTING, relevantFacts, howToObtain, describeItem, recipeText, lookup, learnFrom, lootSources, NEWER_LOOT }
