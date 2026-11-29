'use strict'

/**
 * itemsense.js — what a thing is and what it's for, for every block and item in the game version being played.
 *
 * minecraft-data knows every name, recipe, drop, food value, light level and tool for the version, but not what a
 * block does or what an item is used for, and a small model's own training stops before most 1.20+ content. So:
 *   roleOf(registry, name)   what kind of thing it is and what it does (container, a villager's workstation, redstone,
 *                            light, climbable, falls, hurts, crop, ore, tool, armor, dye, template...), from patterns
 *                            plus the game's own data (light level, food, durability);
 *   fuelOf(name)             items it smelts in a furnace;
 *   usedIn(registry, name)   what it can be crafted into (the game's recipes, reversed);
 *   NEWER                    written facts for content a 2024 model may not know (trial chambers, the mace, the crafter,
 *                            the creaking, happy ghasts, the copper golem...). Each one is tied to an item, and is only
 *                            ever said when that item exists in this version: nothing about things this version lacks.
 *   about(registry, name)    one line combining all of it;
 *   unfamiliar(...)          lines for the prompt about the unusual things in its pockets and in sight.
 */

// Blocks whose loot table still uses an older name in minecraft-data (renamed in the game since).
const RENAMED = { grass: 'short_grass', chain: 'iron_chain' }

/** A villager's job block. */
const WORKSTATIONS = {
  composter: 'farmer', lectern: 'librarian', blast_furnace: 'armorer', smoker: 'butcher', cartography_table: 'cartographer',
  brewing_stand: 'cleric', barrel: 'fisherman', fletching_table: 'fletcher', cauldron: 'leatherworker', stonecutter: 'mason',
  loom: 'shepherd', smithing_table: 'toolsmith', grindstone: 'weaponsmith'
}

/** [pattern, what it does] for blocks: first match wins (specific before general). */
const BLOCK_ROLES = [
  [/(^|_)copper_chest$/, () => 'storage (27 slots) that copper golems sort from'],
  [/^(chest|trapped_chest|barrel|ender_chest)$/, (n) => n === 'ender_chest' ? 'a storage chest whose contents are the same everywhere, and only yours' : n === 'trapped_chest' ? 'a chest that sends a redstone signal when opened' : 'storage (27 slots)'],
  [/shulker_box$/, () => 'portable storage: keeps its items when broken'],
  [/^(hopper)$/, () => 'moves items into the container it points at, and picks up items dropped on top'],
  [/^(dropper|dispenser)$/, (n) => n === 'dispenser' ? 'shoots or uses its items when powered (arrows, water, fire charges)' : 'drops an item when powered'],
  [/^crafter$/, () => 'an automatic crafting block (redstone)'],
  [/^crafting_table$/, () => 'the 3x3 crafting grid'],
  [/^(furnace)$/, () => 'smelts ores and cooks food (needs fuel)'],
  [/^(enchanting_table)$/, () => 'enchants tools and armor with levels and lapis; bookshelves around it give stronger enchantments'],
  [/^(anvil|chipped_anvil|damaged_anvil)$/, () => 'repairs and renames items, combines enchantments (costs levels); falls like sand'],
  [/^beacon$/, () => 'gives everyone nearby a power (speed, haste, strength...) when built on a pyramid of iron/gold/diamond/emerald blocks'],
  [/^conduit$/, () => 'underwater: gives water breathing and night vision in a prismarine frame'],
  [/^(respawn_anchor)$/, () => 'charge with glowstone to set your spawn in the Nether (explodes in the Overworld)'],
  [/^lodestone$/, () => 'use a compass on it and the compass points here'],
  [/_bed$/, () => 'sleep through the night and set your spawn (explodes in the Nether and the End)'],
  [/^(spawner)$/, () => 'keeps spawning mobs in the dark nearby: light it up or break it (a mob farm if kept)'],
  [/^trial_spawner$/, () => 'trial chamber spawner: fights in waves, then drops loot and a trial key'],
  [/^vault$/, () => 'trial chamber vault: open it with a trial key for loot (once per player)'],
  [/^(bell)$/, () => 'the centre of a village; ringing it warns villagers of raids'],
  [/^(note_block)$/, () => 'plays a note when powered or hit; the block under it sets the instrument'],
  [/^jukebox$/, () => 'plays music discs'],
  [/_sign$/, () => 'a sign: someone wrote something on it (readSigns)'],
  [/^(redstone_wire|redstone)$/, () => 'redstone dust: carries a signal 15 blocks'],
  [/^(repeater)$/, () => 'redstone repeater: boosts and delays a signal (1-4 ticks)'],
  [/^(comparator)$/, () => 'redstone comparator: compares or subtracts signals, reads how full a container is'],
  [/^observer$/, () => 'sends a pulse when the block in front of it changes'],
  [/^(piston|sticky_piston)$/, (n) => n === 'sticky_piston' ? 'pushes a block when powered and pulls it back' : 'pushes blocks when powered'],
  [/^(lever)$/, () => 'a switch: on or off'],
  [/_button$/, () => 'a short redstone pulse when pressed'],
  [/_pressure_plate$/, () => 'a redstone signal while something stands on it'],
  [/^(tripwire_hook|tripwire)$/, () => 'part of a tripwire: a signal when someone walks through (often a trap)'],
  [/^daylight_detector$/, () => 'a redstone signal by daylight (or at night, inverted)'],
  [/^(target)$/, () => 'a redstone signal when hit by an arrow or trident'],
  [/^(sculk_sensor|calibrated_sculk_sensor)$/, () => 'senses vibrations (footsteps, blocks) and sends a signal'],
  [/^sculk_shrieker$/, () => 'shrieks at nearby noise; a few shrieks in the deep dark summon the warden'],
  [/^copper_bulb$|_copper_bulb$/, () => 'a light that toggles on and off with each redstone pulse'],
  [/^redstone_lamp$/, () => 'a light that is on while powered'],
  [/^tnt$/, () => 'explodes when lit or powered'],
  [/_door$/, (n) => n === 'iron_door' ? 'a door only redstone opens' : 'a door'],
  [/_trapdoor$/, () => 'a trapdoor'],
  [/_fence_gate$/, () => 'a gate in a fence'],
  [/^(ladder|vine|weeping_vines|twisting_vines|cave_vines|scaffolding)$/, (n) => n === 'scaffolding' ? 'climb up by jumping, down by sneaking; breaks all at once' : 'climbable'],
  [/^(magma_block)$/, () => 'hurts you to stand on (not while sneaking)'],
  [/^(campfire|soul_campfire)$/, () => 'cooks food placed on it without fuel, and hurts to stand in; calms bees'],
  [/^(sweet_berry_bush)$/, () => 'berries to eat; scratches you when you walk through'],
  [/^(cactus)$/, () => 'hurts to touch'],
  [/^(wither_rose)$/, () => 'gives Wither when touched'],
  [/^(powder_snow)$/, () => 'you sink in and freeze (leather boots let you walk on it)'],
  [/^pointed_dripstone$/, () => 'a stalactite or stalagmite: hurts when you fall on one, drips water or lava'],
  [/^(lava|fire|soul_fire)$/, () => 'burns you'],
  [/^(cobweb)$/, () => 'slows anything inside it (a sword or shears cuts it fast)'],
  [/^(honey_block)$/, () => 'sticky: slows you and cancels most fall damage'],
  [/^(slime_block)$/, () => 'bouncy: cancels fall damage; moved by pistons it pulls blocks with it'],
  [/^(hay_block)$/, () => 'cuts fall damage a lot; feeds horses and llamas'],
  [/^(bee_nest|beehive)$/, () => 'bees live here: shears get honeycomb, a bottle gets honey (campfire underneath keeps them calm)'],
  [/^(suspicious_sand|suspicious_gravel)$/, () => 'hides an item: use a brush on it instead of breaking it'],
  [/^(budding_amethyst)$/, () => 'grows amethyst crystals (it can\'t be picked up, even with silk touch)'],
  [/^creaking_heart$/, () => 'in pale oak trees: spawns a creaking at night, which only dies when this heart is broken'],
  [/^(nether_portal)$/, () => 'a portal to the Nether'],
  [/^(end_portal_frame)$/, () => 'part of the End portal: needs an eye of ender in every frame'],
  [/^(end_portal|end_gateway)$/, () => 'a portal (the End)'],
  [/^(farmland)$/, () => 'tilled soil for crops (dries out without water within 4 blocks)'],
  [/^(composter)$/, () => 'turns plants into bone meal'],
  [/^(wheat|carrots|potatoes|beetroots|nether_wart|melon_stem|pumpkin_stem|torchflower_crop|pitcher_crop)$/, () => 'a crop: harvest when fully grown, replant'],
  [/_sapling$|^(mangrove_propagule|azalea|flowering_azalea|bamboo_sapling)$/, () => 'plant on dirt or grass to grow a tree'],
  [/_ore$|^ancient_debris$/, (n) => `an ore: mine it for ${n === 'ancient_debris' ? 'netherite scrap (smelt it)' : n.replace(/^(deepslate_|nether_)/, '').replace(/_ore$/, '')}`],
  [/_log$|_stem$|_wood$|_hyphae$/, () => 'wood: planks, sticks, charcoal'],
  [/_leaves$/, (n) => /^(oak|dark_oak)_/.test(n) ? 'leaves: saplings, sticks and sometimes apples' : 'leaves: drop saplings and sticks'],
  [/^(obsidian|crying_obsidian)$/, (n) => n === 'obsidian' ? 'blast-proof; frames nether portals; needs a diamond pickaxe' : 'makes respawn anchors; needs a diamond pickaxe'],
  [/^(sand|red_sand|gravel|concrete_powder|.*_concrete_powder|dragon_egg)$/, (n) => n === 'gravel' ? 'falls when nothing is under it; drops flint sometimes' : 'falls when nothing is under it'],
  [/^(water|bubble_column)$/, () => 'water: breaks falls, puts out fire'],
  [/^(ice|packed_ice|blue_ice)$/, () => 'slippery: boats and you slide fast on it'],
  [/^(glass|tinted_glass|.*_stained_glass)$/, () => 'see-through block'],
  [/^(bookshelf|chiseled_bookshelf)$/, (n) => n === 'chiseled_bookshelf' ? 'holds 6 books' : 'powers an enchanting table (up to 15 around it)'],
  [/^(cauldron|water_cauldron|lava_cauldron|powder_snow_cauldron)$/, () => 'holds water, lava or powder snow; washes dye off leather; a leatherworker\'s workstation'],
  [/^(flower_pot|decorated_pot)$/, (n) => n === 'decorated_pot' ? 'a decorative pot made from bricks and pottery sherds' : 'holds a plant'],
  [/^(grass_block|dirt|coarse_dirt|podzol|rooted_dirt|mycelium|dirt_path|mud|moss_block)$/, (n) => n === 'mud' ? 'ground; dries into clay over pointed dripstone' : n === 'moss_block' ? 'ground; bone meal spreads moss and plants' : 'ground: a hoe tills it for crops (coarse and rooted dirt first turn to dirt)'],
  [/^(bedrock|barrier)$/, () => 'unbreakable'],
  [/^(soul_sand|soul_soil)$/, (n) => n === 'soul_sand' ? 'slows you; nether wart grows on it; makes bubble columns that push up' : 'Nether ground; fire on it burns blue'],
  [/^(tuff|calcite|dripstone_block|amethyst_block|deepslate|basalt|blackstone|end_stone|netherrack|clay|terracotta)$/, () => 'natural stone or ground: a building block'],
  [/^(torch|wall_torch|lantern|soul_torch|soul_lantern|glowstone|sea_lantern|shroomlight|jack_o_lantern|froglight|.*_froglight|copper_torch|copper_lantern)$/, () => 'a light: stops monsters spawning around it']
]

/** [pattern, what it's for] for items (not blocks). */
const ITEM_ROLES = [
  [/_pickaxe$/, (n) => `mines stone and ores (${n.split('_')[0]} tier)`],
  [/_axe$/, (n) => `chops wood fast; a heavy weapon that disables shields (${n.split('_')[0]})`],
  [/_shovel$/, () => 'digs dirt, sand, gravel and snow fast; makes paths'],
  [/_hoe$/, () => 'tills dirt into farmland; breaks leaves and hay fast'],
  [/_sword$/, () => 'a weapon (fast hits, sweep attack)'],
  [/_spear$/, () => 'a long-reach weapon: a charge while running or riding hits hardest'],
  [/_helmet$|_chestplate$|_leggings$|_boots$/, () => 'armor'],
  [/^(turtle_helmet)$/, () => 'armor that lets you breathe a bit longer underwater'],
  [/^mace$/, () => 'a heavy weapon'],
  [/^(bow|crossbow)$/, (n) => n === 'bow' ? 'a ranged weapon (needs arrows)' : 'a ranged weapon that stays loaded (arrows or fireworks)'],
  [/^(shield)$/, () => 'blocks hits and arrows (hold in the off-hand)'],
  [/^(arrow|spectral_arrow)$/, () => 'ammo for bows and crossbows'],
  [/(^|_)bundle$/, () => 'holds a mix of items in one slot'],
  [/(^|_)harness$/, () => 'put it on a happy ghast to ride it'],
  [/_nautilus_armor$/, () => 'armor for a nautilus you ride underwater'],
  [/^saddle$/, () => 'ride horses, pigs and striders (and steer pigs with a carrot on a stick)'],
  [/^lead$/, () => 'lead animals around, or tie them to a fence'],
  [/^name_tag$/, () => 'names a mob (rename it at an anvil first): named mobs never despawn'],
  [/^totem_of_undying$/, () => 'held in a hand, it saves you from one death (from evokers in mansions and raids)'],
  [/^(clock|spyglass|compass|recovery_compass)$/, (n) => ({ clock: 'shows the time of day', spyglass: 'zooms in to see far', compass: 'points to world spawn, or to a lodestone' })[n] || 'points to where you last died'],
  [/^(map|filled_map|empty_map)$/, () => 'a map of the area (use it to fill it in)'],
  [/^(fire_charge)$/, () => 'lights fires and portals; a dispenser shoots it as a fireball'],
  [/^(firework_rocket|firework_star)$/, (n) => n === 'firework_star' ? 'gives fireworks their colour and shape' : 'boosts elytra flight; crossbows shoot it'],
  [/^(phantom_membrane)$/, () => 'repairs elytra; brews slow falling potions'],
  [/^(fermented_spider_eye)$/, () => 'brewing: turns a potion\'s effect bad (weakness, harming, slowness, invisibility from night vision)'],
  [/^(glistering_melon_slice|rabbit_foot|blaze_powder|ghast_tear|magma_cream|sugar|golden_carrot|pufferfish|turtle_scute|nether_wart)$/, (n) => `brewing: ${{ glistering_melon_slice: 'healing', rabbit_foot: 'leaping', blaze_powder: 'strength (and fuel for the brewing stand)', ghast_tear: 'regeneration', magma_cream: 'fire resistance', sugar: 'swiftness', golden_carrot: 'night vision (and the best food)', pufferfish: 'water breathing', turtle_scute: 'the turtle master', nether_wart: 'the base of almost every potion (awkward potion)' }[n]}`],
  [/^(dragon_breath)$/, () => 'brewing: turns splash potions into lingering ones'],
  [/^(end_crystal)$/, () => 'heals the ender dragon; explodes when hit; four on the exit portal bring the dragon back'],
  [/^(writable_book|written_book)$/, (n) => n === 'writable_book' ? 'a book you can write in' : 'a book someone wrote'],
  [/^(painting|item_frame|glow_item_frame|armor_stand)$/, () => 'decoration'],
  [/^(knowledge_book|debug_stick)$/, () => 'a creative/admin item'],
  [/^resin_brick$/, () => 'smelted resin: makes resin brick blocks'],
  [/_horse_armor$|^wolf_armor$/, (n) => n === 'wolf_armor' ? 'armor for your tamed wolf (from armadillo scutes)' : 'armor for a horse'],
  [/_dye$/, () => 'colours wool, glass, terracotta, beds, banners, leather armor, sheep'],
  [/_spawn_egg$/, () => 'creative mode only: spawns a mob'],
  [/^music_disc_|^disc_fragment/, () => 'music for a jukebox'],
  [/_smithing_template$/, (n) => n === 'netherite_upgrade_smithing_template' ? 'upgrades diamond gear to netherite at a smithing table' : 'adds an armor trim at a smithing table (copy it with 7 diamonds)'],
  [/_pottery_sherd$/, () => 'from brushing suspicious blocks: decorates a pot'],
  [/_banner_pattern$/, () => 'a pattern for banners at a loom'],
  [/^raw_(iron|gold|copper)$/, (n) => `smelt it into ${n.replace('raw_', '')} ingots`],
  [/_ingot$|_nugget$/, (n) => /nugget/.test(n) ? `nine make an ${n.replace('_nugget', '')} ingot` : 'crafting material for tools, armor and blocks'],
  [/_seeds$|^(carrot|potato|pitcher_pod|nether_wart)$/, () => 'plant it on farmland (nether wart on soul sand) to grow more'],
  [/_boat$|_raft$|_chest_boat$|_chest_raft$/, () => 'a boat: fast on water and ice, and it can save you from a fall'],
  [/_minecart$|^minecart$/, () => 'rides on rails'],
  [/^(potion|splash_potion|lingering_potion|tipped_arrow)$/, () => 'a potion: its effect is in its name'],
  [/^enchanted_book$/, () => 'adds its enchantment to an item at an anvil'],
  [/^experience_bottle$/, () => 'throw it for experience'],
  [/^(goat_horn)$/, () => 'blow it to make a sound heard far away'],
  [/^(bucket|water_bucket|lava_bucket|milk_bucket|powder_snow_bucket|.*_bucket)$/, (n) => n === 'bucket' ? 'picks up water, lava or milk' : /fish|axolotl|tadpole/.test(n) ? 'carries a creature in water' : `holds ${n.replace('_bucket', '').replace('_', ' ')}`]
]

/**
 * Newer content a small model may not know about, keyed by the item it's about: only said when that item exists in
 * this version (minecraft-data's list), so there's never a word about things the version doesn't have.
 * [item, text, knowledge tier needed]
 */
const NEWER = [
  ['trial_key', 'Trial keys drop from trial spawners in trial chambers (copper-and-tuff rooms underground); each opens a vault once for loot. Ominous trial keys open ominous vaults.', 2],
  ['ominous_trial_key', 'Ominous trial keys come from ominous trial spawners (a trial chamber entered with Trial Omen) and open ominous vaults, which can hold heavy cores and enchanted gear.', 4],
  ['ominous_bottle', 'Ominous bottles drop from raid captains: drinking one gives Bad Omen; entering a village with it starts a raid, entering a trial chamber turns it ominous (harder, better loot).', 3],
  ['breeze_rod', 'Breeze rods drop from breezes (wind mobs in trial chambers). One rod crafts 4 wind charges; one rod plus a heavy core crafts a mace.', 2],
  ['heavy_core', 'Heavy core: rare loot from ominous vaults; with a breeze rod it crafts a mace.', 4],
  ['mace', 'Mace: hits harder the further you fell before the hit (a smash), and the hit cancels your fall damage. Density adds fall damage, Breach goes through armor, Wind Burst bounces you back up.', 3],
  ['wind_charge', 'Wind charges: throw one at your feet to jump high (or to break a fall), at a mob to knock it away; they also push buttons, levers and doors.', 2],
  ['crafter', 'Crafter: an automatic crafting block. Lock the slots you don\'t use, fill it with a hopper, and each redstone pulse crafts once and drops the result.', 4],
  ['copper_bulb', 'Copper bulbs toggle on and off with each redstone pulse (a light and a memory in one); waxed ones stay as they are.', 4],
  ['armadillo_scute', 'Armadillo scutes: brush an armadillo (savannas, badlands) to get one; 6 make wolf armor for a tamed wolf.', 2],
  ['brush', 'Brush: use it on suspicious sand or gravel (desert wells and temples, ocean and trail ruins) to dig out loot and pottery sherds; also gets scutes from armadillos.', 2],
  ['sniffer_egg', 'Sniffer eggs come from brushing suspicious sand in warm ocean ruins; one hatches into a sniffer that digs up ancient seeds (torchflowers, pitcher plants).', 3],
  ['bundle', 'Bundle: holds a mix of items in one slot (one stack\'s worth); right-click to put items in or take them out.', 1],
  ['recovery_compass', 'Recovery compass (a compass + 8 echo shards from ancient cities): points to where you last died.', 3],
  ['echo_shard', 'Echo shards: only in ancient city chests (deep dark, near the warden); 8 and a compass make a recovery compass.', 3],
  ['creaking_heart', 'Pale gardens (1.21.4+): at night a creaking heart in a pale oak tree spawns a creaking. It only moves while nobody looks at it and can\'t be hurt: follow the trail to its heart and break that. Hitting the creaking grows resin on the heart.', 2],
  ['resin_clump', 'Resin clumps grow on a creaking heart when its creaking is hit; smelt them into resin bricks.', 3],
  ['pale_oak_log', 'Pale oak: the grey wood of pale gardens, where creakings roam at night.', 1],
  ['dried_ghast', 'Dried ghast: put it in water and after a while it comes alive as a ghastling, which grows into a happy ghast; a harness on it lets you (and up to 3 friends) fly it.', 2],
  ['harness', 'Harness: put it on a happy ghast to ride and steer it through the sky.', 2],
  ['copper_chest', 'Copper golems (a copper block with a carved pumpkin on top) take items out of copper chests and sort them into ordinary chests nearby.', 3],
  ['copper_sword', 'Copper tools and armor sit between stone and iron: a step up when there\'s copper but no iron yet.', 1],
  ['blue_egg', 'Blue and brown eggs come from cold and warm chickens; thrown, they hatch the same kind.', 2],
  ['trident', 'Tridents only drop from drowned that hold one: a melee weapon you can throw; Loyalty brings it back, Riptide launches you in rain or water, Channeling calls lightning.', 3]
]

// Last resort for blocks: what shape of building material it is.
const SHAPES = [[/_stairs$/, 'stairs'], [/_slab$/, 'a slab (half block)'], [/_wall$/, 'a wall piece'], [/_fence$/, 'a fence (mobs can\'t jump it)'], [/_carpet$/, 'a carpet'], [/_pane$|_bars$/, 'a thin pane'], [/_button$|_pressure_plate$/, 'redstone input']]

/** Newer or tricky creatures, by entity name: only said when this version has the creature. [name, text, tier] */
const NEWER_MOBS = [
  ['breeze', 'Breeze: a trial chamber mob that hops around and shoots wind charges (they knock you back); its rods make wind charges and maces.', 2],
  ['bogged', 'Bogged: a mossy skeleton from swamps and trial chambers; its arrows poison.', 2],
  ['creaking', 'Creaking: it can\'t be hurt and only moves while nobody looks at it; break its creaking heart (in a pale oak nearby) to kill it.', 2],
  ['armadillo', 'Armadillo: harmless, rolls up when scared; brush it for scutes (6 make wolf armor).', 2],
  ['happy_ghast', 'Happy ghast: a friendly ghast; put a harness on it to fly it (it carries up to 4 players).', 2],
  ['copper_golem', 'Copper golem: sorts items from copper chests into the chests around them.', 3],
  ['allay', 'Allay: give it an item and it collects more of the same for you (a note block it hears is where it drops them).', 3],
  ['sniffer', 'Sniffer: digs up ancient seeds (torchflower, pitcher pod).', 3],
  ['camel', 'Camel: two can ride; it\'s tall enough that zombies can\'t reach the riders, and it dashes.', 2],
  ['warden', 'Warden: nearly unbeatable; it\'s blind and hunts by sound and smell: crouch, stay quiet, and leave.', 1],
  ['piglin', 'Piglins: wear at least one piece of gold armor or they attack; they trade gold ingots for things (bartering).', 2],
  ['enderman', 'Endermen: don\'t look them in the eyes (a carved pumpkin on your head stops that); they hate water.', 1]
]

/** What a creature is, if it's one worth explaining and this version has it. */
function mobFact (registry, name, tier = 7) {
  const f = NEWER_MOBS.find(([n]) => n === name)
  return f && registry.entitiesByName?.[name] && f[2] <= tier ? f[1] : null
}

const BASIC = /^(dirt|grass_block|stone|cobblestone|deepslate|cobbled_deepslate|sand|gravel|andesite|diorite|granite|tuff|netherrack|\w+_planks|\w+_log|stick|crafting_table|furnace|chest|torch|wall_torch|coal|charcoal|iron_ingot|raw_iron|short_grass|tall_grass|water|air|cave_air|\w+_leaves|wooden_\w+|stone_(pickaxe|axe|shovel|sword|hoe)|bread|apple|beef|cooked_beef|porkchop|cooked_porkchop|wheat|wheat_seeds)$/

/** What kind of thing it is and what it does, or null. */
function roleOf (registry, name) {
  const n = String(name || '')
  const block = registry.blocksByName[n]
  const item = registry.itemsByName[n]
  const parts = []
  if (WORKSTATIONS[n]) parts.push(`a ${WORKSTATIONS[n]} villager's workstation`)
  for (const [re, say] of BLOCK_ROLES) if (block && re.test(n)) { parts.unshift(say(n)); break }
  if (!parts.length || !block) for (const [re, say] of ITEM_ROLES) if (re.test(n)) { parts.push(say(n)); break }
  const food = registry.foodsByName?.[n]
  if (food && !parts.length) parts.push(`food (${food.foodPoints} hunger)`)
  if (block && block.emitLight > 0 && !parts.some((p) => /light/.test(p))) parts.push(`gives light (${block.emitLight})`)
  if (!parts.length && item?.maxDurability) parts.push(`a tool or gear piece (${item.maxDurability} durability)`)
  if (!parts.length && block) {
    const shape = SHAPES.find(([re]) => re.test(n))
    if (shape) parts.push(`building: ${shape[1]}`)
    else if (block.boundingBox === 'block') parts.push(block.transparent ? 'a see-through block' : 'a building block')
    else if (block.boundingBox === 'empty') parts.push('decoration (you walk through it)')
  }
  return parts.length ? [...new Set(parts)].join('; ') : null
}

/** How many items one of these smelts as furnace fuel, or 0. */
function fuelOf (name) {
  const n = String(name || '')
  if (n === 'lava_bucket') return 100
  if (n === 'coal_block') return 80
  if (n === 'dried_kelp_block') return 20
  if (n === 'blaze_rod') return 12
  if (/^(coal|charcoal)$/.test(n)) return 8
  if (/_boat$|_raft$/.test(n)) return 6
  if (/_log$|_wood$|_planks$|_stem$|_hyphae$/.test(n) && !/^(crimson|warped)/.test(n)) return 1.5
  if (/^(crafting_table|bookshelf|chest|trapped_chest|barrel|ladder|lectern|jukebox|note_block|fletching_table|cartography_table|smithing_table|loom|composter)$/.test(n)) return 1.5
  if (/^wooden_(pickaxe|axe|shovel|sword|hoe)$/.test(n) || /_fence$|_fence_gate$|_trapdoor$|_door$|_stairs$|_pressure_plate$/.test(n) && /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo)_/.test(n)) return n.endsWith('_door') ? 1 : 1.5
  if (/_slab$/.test(n) && /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo)_/.test(n)) return 0.75
  if (/^(stick|bowl|bow|crossbow|fishing_rod)$/.test(n) || /_sapling$|_wool$/.test(n)) return n === 'stick' || /_sapling$|_wool$|bowl/.test(n) ? 0.5 : 1.5
  if (/_carpet$/.test(n)) return 0.33
  if (/^(bamboo|scaffolding)$/.test(n)) return 0.25
  return 0
}

/** What it can be crafted into, by the game's recipes (cached per version). */
const reverse = new WeakMap()
function usedIn (registry, name, max = 6) {
  if (!reverse.has(registry)) {
    const map = {}
    for (const [resultId, recipes] of Object.entries(registry.recipes || {})) {
      const result = registry.items[resultId]?.name
      if (!result) continue
      for (const r of recipes) {
        const ids = new Set()
        for (const row of r.inShape || []) for (const c of row) if (c !== null && c !== undefined && c !== -1) ids.add(typeof c === 'object' ? c.id : c)
        for (const c of r.ingredients || []) if (c !== null && c !== undefined) ids.add(typeof c === 'object' ? c.id : c)
        for (const id of ids) {
          const n = registry.items[id]?.name
          if (n && n !== result) (map[n] ||= new Set()).add(result)
        }
      }
    }
    reverse.set(registry, map)
  }
  const all = [...(reverse.get(registry)[name] || [])]
  // Plain results first (an oak_planks recipe makes more sense to list than 16 coloured variants).
  const plain = all.filter((x) => !/^(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)_/.test(x))
  return [...plain, ...all.filter((x) => !plain.includes(x))].slice(0, max)
}

/** A written fact about a newer thing, only if this version has it and the player would know it. */
function newerFact (registry, name, tier = 7) {
  const f = NEWER.find(([item]) => item === name)
  if (!f || !(registry.itemsByName[f[0]] || registry.blocksByName[f[0]])) return null
  return f[2] <= tier ? f[1] : null
}

/** One line: what it is, what it's for, fuel, what it makes. */
function about (registry, name, opts = {}) {
  const n = String(name || '').toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
  if (!registry.itemsByName[n] && !registry.blocksByName[n]) return null
  const tier = opts.tier ?? 7
  const bits = []
  const role = roleOf(registry, n)
  if (role) bits.push(role)
  const fact = newerFact(registry, n, tier)
  if (fact) bits.push(fact)
  const fuel = fuelOf(n)
  if (fuel && tier >= 1) bits.push(`fuel for ${fuel} smelts`)
  const makes = tier >= 2 ? usedIn(registry, n, 5) : []
  if (makes.length) bits.push(`crafts into ${makes.join(', ')}`)
  return bits.length ? `${n.replace(/_/g, ' ')}: ${bits.map((b) => b.replace(/[.\s]+$/, '')).join('. ')}.` : null
}

/**
 * Lines for the prompt about the unusual things among `names` (carried, in sight): what each is for, newest first.
 * Common things every player knows are left out; a thing above its knowledge tier reads "you don't know what it's for".
 */
function unfamiliar (registry, names, opts = {}) {
  const tier = opts.tier ?? 7
  const max = opts.max ?? 3
  const out = []
  const seen = new Set()
  const list = [...names].filter((n) => n && !BASIC.test(n) && !seen.has(n) && seen.add(n))
  // Newer things first (a small model is least likely to know them), then things with a known role.
  const scored = list.map((n) => {
    const f = NEWER.find(([item]) => item === n && (registry.itemsByName[item] || registry.blocksByName[item]))
    return { n, s: f ? 2 : roleOf(registry, n) ? 1 : 0, f }
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)
  for (const { n, f } of scored) {
    if (out.length >= max) break
    if (f && f[2] > tier) { out.push(`${n.replace(/_/g, ' ')}: you don't know what this is for yet (ask, or try it)`); continue }
    const line = about(registry, n, { tier })
    if (line) out.push(line)
  }
  return out
}

/** Lines about the creatures in sight it may not know (newest first), at most max. */
function unfamiliarMobs (registry, names, opts = {}) {
  const tier = opts.tier ?? 7
  return [...new Set(names)].map((n) => mobFact(registry, n, tier)).filter(Boolean).slice(0, opts.max ?? 2)
}

module.exports = { mobFact, unfamiliarMobs, NEWER_MOBS, roleOf, fuelOf, usedIn, newerFact, about, unfamiliar, RENAMED, WORKSTATIONS, NEWER, BASIC }
