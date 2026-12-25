'use strict'

/**
 * understand.js — making sense of the world the way a player does, all the time, without stopping to do it.
 *
 * Four things, all pure (no bot needed; the tests run them on made-up worlds):
 *   1. the game's rules as cause and effect: ifBroken / ifPlaced / ifUsed / standing say what follows from breaking this
 *      block, putting that one here, using this thing, or stepping there (falling blocks, liquids, what hangs on what,
 *      drops and tools, falls, traps, creatures that take offence);
 *   2. reading a place from what is in sight: readScene (a dungeon, a mineshaft, a village, a temple, a fortress,
 *      an ancient city, someone's base ...) with what follows from being there;
 *   3. conditions: what the hour, the weather, the depth, the body and the dimension mean right now;
 *   4. chances: things worth a few steps that it passes on the way (ore it can mine, water for an empty bucket).
 *
 * Everything carries the knowledge level a player needs to know it (0 Beginning .. 7 Impossible). What it doesn't know
 * yet it can still learn the hard way: Mind.surprise marks a rule as learned once it has seen it happen.
 *
 * Mind is the part that keeps going: observe(view) is called twice a second whatever the body is doing, turns what is
 * new into thoughts (a line each, said once), and reading() is what it currently makes of the place, for decisions and
 * for talking. beforeDig / review are the last look before an action.
 */

const AIR = /^(air|cave_air|void_air)$/
const FALLS = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|anvil|chipped_anvil|damaged_anvil|dragon_egg|\w+_concrete_powder)$/
const WATERY = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/
const NEEDS_FLOOR = /^(torch|soul_torch|redstone_torch|redstone_wire|repeater|comparator|rail|powered_rail|detector_rail|activator_rail|\w+_door|\w+_sapling|\w+_carpet|\w+_pressure_plate|\w+_sign|\w+_banner|wheat|carrots|potatoes|beetroots|nether_wart|sugar_cane|cactus|bamboo|bamboo_sapling|dandelion|poppy|blue_orchid|allium|azure_bluet|\w+_tulip|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|torchflower|short_grass|grass|tall_grass|fern|large_fern|dead_bush|brown_mushroom|red_mushroom|snow|lever|flower_pot|potted_\w+|lantern|soul_lantern|cake|\w*candle|sea_pickle|sweet_berry_bush|pumpkin_stem|melon_stem|attached_pumpkin_stem|attached_melon_stem|amethyst_cluster|\w+_amethyst_bud|tripwire|crimson_fungus|warped_fungus|crimson_roots|warped_roots|nether_sprouts|pink_petals|moss_carpet)$/
const HANGS = /^(pointed_dripstone|hanging_roots|spore_blossom|cave_vines|cave_vines_plant|weeping_vines|weeping_vines_plant|vine|glow_lichen)$/
const COLUMN = /^(sugar_cane|cactus|bamboo|kelp|kelp_plant)$/
const FLAMMABLE = /(_planks|_log|_wood|_leaves|_wool|_fence|_stairs|_slab|bookshelf|_carpet|hay_block|_bed)$|^(tnt|crafting_table|chest|barrel)$/
const WASHES_OFF = /^(torch|wall_torch|soul_torch|redstone_torch|redstone_wall_torch|redstone_wire|repeater|comparator|rail|powered_rail|detector_rail|activator_rail|wheat|carrots|potatoes|beetroots|\w+_carpet|snow|lever|\w+_button|tripwire|cobweb|\w+_sapling|dandelion|poppy|short_grass|grass)$/
const PIGLIN_GOLD = /^(gold_block|raw_gold_block|gilded_blackstone|nether_gold_ore|gold_ore|deepslate_gold_ore|bell)$/
const CONTAINER = /^(chest|trapped_chest|barrel|ender_chest|\w*shulker_box)$/
const SOIL = /^(dirt|grass_block|podzol|coarse_dirt|rooted_dirt|farmland|moss_block|mud|muddy_mangrove_roots|mycelium)$/
const ORE = /(^|_)(coal|iron|copper|gold|redstone|lapis|diamond|emerald)_ore$|^(nether_quartz_ore|nether_gold_ore|ancient_debris)$/

const isAir = (b) => !b || AIR.test(b.name)
const isLava = (b) => Boolean(b && b.name === 'lava')
const isWater = (b) => Boolean(b && WATERY.test(b.name))
const nice = (n) => String(n || '').replace(/_/g, ' ')
const an = (n) => (/^[aeiou]/.test(n) ? `an ${n}` : `a ${n}`)
/** "a 7-block", "an 11-block". */
const aN = (n) => (/^(8|11|18|8\d)$/.test(String(n)) ? `an ${n}` : `a ${n}`)
const SIDES = [[1, 0, 0, 'side'], [-1, 0, 0, 'side'], [0, 0, 1, 'side'], [0, 0, -1, 'side']]

/** A world to ask about: at(x, y, z) → { name, solid } or null where nothing is loaded; props(x, y, z) → block state. */
function worldOf (bot) {
  const Vec3 = require('vec3')
  return {
    at (x, y, z) {
      const b = bot.blockAt(new Vec3(x, y, z), false)
      return b ? { name: b.name, solid: b.boundingBox === 'block' } : null
    },
    props (x, y, z) {
      const b = bot.blockAt(new Vec3(x, y, z), false)
      try { return b?.getProperties?.() || null } catch { return null }
    },
    minY: bot.game?.minY ?? -64
  }
}

/** A world from a table, for tests and thought experiments: { 'x,y,z': name }, everything else is `fill` (air). */
function fakeWorld (cells = {}, { fill = 'air', minY = -64, props = {} } = {}) {
  const soft = (n) => AIR.test(n) || WATERY.test(n) || n === 'lava' || NEEDS_FLOOR.test(n) || HANGS.test(n) || /^(wall_torch|ladder|fire|soul_fire|cobweb|powder_snow|\w+_button|\w+_wall_sign|tripwire_hook|nether_portal|end_portal|sculk_vein|lily_pad)$/.test(n)
  return {
    cells,
    at (x, y, z) { if (y < minY) return null; const name = cells[`${x},${y},${z}`] ?? fill; return { name, solid: !soft(name) } },
    props (x, y, z) { return props[`${x},${y},${z}`] || null },
    minY
  }
}

/**
 * What is under a cell: how many open cells before something stops a fall, and what that is.
 * @returns {{ depth: number, lands: 'solid'|'lava'|'water'|'void'|'unknown', on: string|null }}
 */
function dropBelow (world, x, y, z, max = 48) {
  for (let i = 0; i < max; i++) {
    const cy = y - i
    if (cy < (world.minY ?? -64)) return { depth: i, lands: 'void', on: null }
    const b = world.at(x, cy, z)
    if (!b) return { depth: i, lands: 'unknown', on: null }
    if (isLava(b)) return { depth: i, lands: 'lava', on: 'lava' }
    if (isWater(b)) return { depth: i, lands: 'water', on: b.name }
    if (b.name === 'cobweb' || b.name === 'powder_snow') return { depth: i, lands: 'solid', on: b.name }
    if (b.solid) return { depth: i, lands: 'solid', on: b.name }
    if (b.name === 'pointed_dripstone') return { depth: i, lands: 'solid', on: b.name }
  }
  return { depth: max, lands: 'unknown', on: null }
}

/** Health lost falling this many blocks and landing on that (the game: one point per block past the third). */
function fallDamage (blocks, on = '') {
  let d = Math.max(0, Math.ceil(blocks) - 3)
  if (on === 'pointed_dripstone') d = Math.max(0, Math.ceil(blocks) * 2 - 2) // a stalagmite: twice the fall
  else if (/^(hay_block)$/.test(on)) d *= 0.2
  else if (/_bed$/.test(on)) d *= 0.5
  else if (/^(slime_block|cobweb|powder_snow|honey_block)$/.test(on)) d = on === 'honey_block' ? d * 0.2 : 0
  return Math.round(d)
}

const hearts = (points) => (points >= 2 ? `${Math.round(points / 2 * 10) / 10} hearts` : 'half a heart')

/** Can a player tell this liquid is there? In the open yes; right above a block it drips through; lava close by is heard by those who listen. */
function evident (world, c, dir, ctx) {
  if (ctx.realistic === false || dir === 'up') return true
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
    const b = world.at(c.x + dx, c.y + dy, c.z + dz)
    if (b && !b.solid && !isLava(b) && !isWater(b)) return true
  }
  return Boolean(ctx.hears)
}

/**
 * What follows from breaking the block at pos.
 * @param {{ me?: {x,y,z}, health?: number, dim?: string, harvest?: (name: string) => boolean|undefined, needs?: (name: string) => string,
 *   silk?: boolean, near?: (mob: string, r: number) => number, shriekers?: number, realistic?: boolean, hears?: boolean }} ctx
 * @returns {Array<{ id: string, level: 'deadly'|'bad'|'note', tier: number, text: string, fix?: string }>}
 */
function ifBroken (world, pos, ctx = {}) {
  const out = []
  const add = (id, level, tier, text, fix) => { out.push({ id, level, tier, text, ...(fix ? { fix } : {}) }) }
  const b = world.at(pos.x, pos.y, pos.z)
  if (isAir(b)) return out
  const name = b.name
  const me = ctx.me || null
  const feet = me ? { x: Math.floor(me.x), y: Math.floor(me.y + 0.01), z: Math.floor(me.z) } : null
  const sameColumn = Boolean(feet && feet.x === pos.x && feet.z === pos.z)
  const standing = sameColumn && (pos.y === feet.y - 1 || pos.y === feet.y)
  const health = ctx.health ?? 20
  const nether = /nether/.test(ctx.dim || '')
  const flat = me ? Math.hypot(pos.x + 0.5 - me.x, pos.z + 0.5 - me.z) : Infinity
  const inReach = Boolean(feet && flat <= 3.5 && feet.y <= pos.y + 1)

  // 1. The block it stands on: what is under it?
  if (standing) {
    const d = dropBelow(world, pos.x, pos.y - 1, pos.z)
    const fall = d.depth + 1
    if (d.lands === 'lava') add('dig_down', 'deadly', 1, fall <= 1 ? 'there is lava right under the block you stand on' : `under the block you stand on is ${aN(fall)}-block drop into lava`, 'dig beside yourself, never the block you stand on')
    else if (d.lands === 'void') add('dig_down', 'deadly', 1, 'under the block you stand on there is nothing at all', 'leave it')
    else if (d.lands === 'unknown') { if (d.depth >= 3) add('dig_down', 'bad', 1, "under the block you stand on is a drop you can't see the bottom of", 'dig beside yourself and look first') } else if (d.lands === 'water') { if (fall >= 4) add('dig_down', 'note', 2, `under the block you stand on is ${aN(fall)}-block drop into water: no harm, but a climb back`) } else {
      const dmg = fallDamage(fall, d.on)
      if (dmg >= health) add('dig_down', 'deadly', 1, `under the block you stand on is ${aN(fall)}-block drop${d.on === 'pointed_dripstone' ? ' onto pointed dripstone' : ''}: that kills`, 'dig beside yourself, never the block you stand on')
      else if (dmg >= 4) add('dig_down', 'bad', 1, `under the block you stand on is ${aN(fall)}-block drop${d.on === 'pointed_dripstone' ? ' onto pointed dripstone' : ''} (about ${hearts(dmg)})`, 'dig beside yourself and step down')
      else if (dmg > 0) add('dig_down', 'note', 1, `under the block you stand on is ${aN(fall)}-block drop (${hearts(dmg)})`)
    }
  }

  // 2 and 3. Liquid touching it: opened, it comes through.
  const up = { x: pos.x, y: pos.y + 1, z: pos.z }
  const around = [[0, 1, 0, 'up'], ...SIDES]
  let lava = null
  let water = null
  for (const [dx, dy, dz, dir] of around) {
    const c = { x: pos.x + dx, y: pos.y + dy, z: pos.z + dz }
    const n = world.at(c.x, c.y, c.z)
    if (isLava(n) && !lava && evident(world, c, dir, ctx)) lava = dir
    if (isWater(n) && !water && evident(world, c, dir, ctx)) water = dir
  }
  if (lava) add('lava_flow', inReach ? 'deadly' : 'bad', 1, `lava ${lava === 'up' ? 'above' : 'behind'} that ${nice(name)}: open it and the lava comes ${inReach ? 'at you' : 'out'}`, 'put a block against the lava first, or leave it')
  if (water && !nether) add('water_flow', inReach && lava !== null ? 'bad' : 'note', 1, `water ${water === 'up' ? 'above' : 'behind'} that ${nice(name)}: open it and it floods in (it pushes you about and washes torches off, it doesn't hurt)`)
  const under = world.at(pos.x, pos.y - 1, pos.z)
  if (isLava(under) && !standing && ORE.test(name)) add('lava_under', 'bad', 2, `lava under that ${nice(name)}: what it drops falls in and burns`, 'put a block under it first, or stand so the drop comes to you')

  // 4. Things that fall.
  const above = world.at(up.x, up.y, up.z)
  if (above && FALLS.test(above.name)) {
    let h = 0
    while (h < 24) { const c = world.at(pos.x, pos.y + 1 + h, pos.z); if (!c || !FALLS.test(c.name)) break; h++ }
    const overhead = sameColumn && pos.y >= feet.y + 1
    if (overhead && h >= 2) add('gravity', 'bad', 1, `${h} blocks of ${nice(above.name)} sit on that: they come down on your head and bury you`, 'step out from under it first')
    else add('gravity', 'note', 1, `the ${nice(above.name)} above it falls into the gap${h > 1 ? ` (${h} blocks)` : ''}`)
  }

  // 5. What hangs on it.
  if (above && NEEDS_FLOOR.test(above.name)) {
    if (COLUMN.test(above.name)) add('support', 'note', 1, `the ${nice(above.name)} standing on it breaks all the way up`)
    else if (/_door$/.test(above.name)) add('support', 'note', 1, 'the door standing on it comes off')
    else add('support', 'note', 1, `the ${nice(above.name)} on it pops off`)
  }
  if (under && HANGS.test(under.name)) {
    const hitsMe = under.name === 'pointed_dripstone' && feet && feet.x === pos.x && feet.z === pos.z && feet.y < pos.y
    if (under.name === 'pointed_dripstone') add('support', hitsMe ? 'bad' : 'note', 2, `the stalactite hanging from it falls${hitsMe ? ' on you' : ''}: it hurts whatever is below`)
    else add('support', 'note', 2, `the ${nice(under.name)} hanging from it comes off`)
  }
  if (name === 'obsidian' && [...SIDES, [0, 1, 0], [0, -1, 0]].some(([dx, dy, dz]) => world.at(pos.x + dx, pos.y + dy, pos.z + dz)?.name === 'nether_portal')) {
    add('portal_frame', 'bad', 1, `that obsidian is the frame of a lit portal: break it and the portal goes out${nether ? " (and it's your way home)" : ''}`, 'leave the frame alone')
  }

  // 6. What comes out of it.
  const can = ctx.harvest ? ctx.harvest(name) : undefined
  if (can === false) add('wrong_tool', 'bad', 1, `${nice(name)} drops nothing mined like this${ctx.needs ? `: it needs ${ctx.needs(name)}` : ''}`, 'get the right tool first')
  if (name === 'spawner' || name === 'trial_spawner') add('no_drop', 'bad', 2, 'a spawner never drops, not even with silk touch: broken is gone. Lit up it is harmless, and later it is a monster farm', 'torches on and around it instead')
  else if (name === 'budding_amethyst') add('no_drop', 'bad', 2, 'budding amethyst never drops: it is what grows the crystals. Break the clusters on it, not the block', 'take the clusters')
  else if (/^suspicious_(sand|gravel)$/.test(name)) add('no_drop', 'bad', 4, `${nice(name)} holds something: breaking it loses it. It wants a brush`, 'brush it')
  else if (name === 'ice' && !ctx.silk) add('no_drop', 'note', 2, nether ? 'ice just vanishes here' : 'ice turns to water when broken (silk touch keeps it)')
  else if (/glass/.test(name) && !ctx.silk) add('no_drop', 'note', 1, 'glass drops nothing without silk touch')
  else if (name === 'glowstone' && !ctx.silk) add('no_drop', 'note', 2, 'glowstone breaks into dust, not the block')
  else if (name === 'ender_chest' && !ctx.silk) add('no_drop', 'note', 3, 'an ender chest breaks into 8 obsidian without silk touch')
  else if (name === 'bookshelf' && !ctx.silk) add('no_drop', 'note', 2, 'a bookshelf breaks into 3 books')
  else if (/^(bee_nest|beehive)$/.test(name)) {
    let calm = false
    for (let i = 1; i <= 5 && !calm; i++) calm = /campfire/.test(world.at(pos.x, pos.y - i, pos.z)?.name || '')
    if (!calm) add('bees', 'bad', 3, 'bees come out angry when their nest is broken (a campfire under it keeps them calm, silk touch keeps them in)', 'a campfire under it first')
  }
  const piglins = ctx.near ? (ctx.near('piglin', 16) || 0) + (ctx.near('piglin_brute', 16) || 0) : 0
  if (piglins > 0 && (PIGLIN_GOLD.test(name) || CONTAINER.test(name))) add('piglin_gold', 'bad', 3, `piglins are watching: break ${CONTAINER.test(name) ? 'a chest' : 'gold'} in front of them and they all attack, gold armor or not`, 'not while they can see it')
  if ((ctx.shriekers || 0) > 0 && !/^sculk/.test(name)) add('sculk', 'bad', 4, 'a sculk sensor hears blocks breaking and sets off the shrieker: a few alarms bring the warden', 'not here, or wool between you and the sensor')
  const props = world.props?.(pos.x, pos.y, pos.z)
  const RIPE = { wheat: 7, carrots: 7, potatoes: 7, beetroots: 3, nether_wart: 3 }
  if (RIPE[name] !== undefined && props && Number(props.age) < RIPE[name]) add('unripe', 'note', 1, `that ${nice(name)} isn't ripe: broken now it gives back only what was planted`)
  return out
}

/**
 * What follows from putting this item down at pos.
 * @param {{ me?, dim?, near?: (mob, r) => number, home?: boolean }} ctx
 */
function ifPlaced (world, pos, item, ctx = {}) {
  const out = []
  const add = (id, level, tier, text, fix) => { out.push({ id, level, tier, text, ...(fix ? { fix } : {}) }) }
  const nether = /nether/.test(ctx.dim || '')
  const here = world.at(pos.x, pos.y, pos.z)
  const below = world.at(pos.x, pos.y - 1, pos.z)
  const me = ctx.me || null
  const feet = me ? { x: Math.floor(me.x), y: Math.floor(me.y + 0.01), z: Math.floor(me.z) } : null
  const flat = me ? Math.hypot(pos.x + 0.5 - me.x, pos.z + 0.5 - me.z) : Infinity
  const scan = (r, dyLo, dyHi, test) => {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (let dy = dyLo; dy <= dyHi; dy++) { const b = world.at(pos.x + dx, pos.y + dy, pos.z + dz); if (b && test(b.name)) return b.name }
    return null
  }
  if (FALLS.test(item) && below && !below.solid) {
    const d = dropBelow(world, pos.x, pos.y - 1, pos.z)
    add('gravity', 'note', 1, `${nice(item)} doesn't stay in the air: it falls${d.depth ? ` ${d.depth} block${d.depth > 1 ? 's' : ''}` : ''}${d.lands === 'lava' ? ' into lava' : ''}`)
  }
  if (item === 'water_bucket' || item === 'water') {
    if (nether) add('water_nether', 'bad', 1, 'water boils away the moment it is poured in the Nether', "don't waste the bucket")
    else {
      const l = scan(1, -1, 1, (n) => n === 'lava')
      if (l) add('water_lava', 'note', 2, 'water onto still lava makes obsidian; onto flowing lava, cobblestone')
      const w = scan(4, -2, 0, (n) => WASHES_OFF.test(n))
      if (w) add('washes', 'note', 2, `the water spreads and washes off the ${nice(w)} near it`)
    }
  }
  if (item === 'lava_bucket' || item === 'lava') {
    if (feet && flat <= 3.5 && feet.y <= pos.y) add('lava_self', 'deadly', 0, 'lava poured there runs to where you stand', 'from above and further off, or not at all')
    const f = scan(3, -1, 2, (n) => FLAMMABLE.test(n))
    if (f) add('lava_fire', 'bad', 1, `lava sets the ${nice(f)} near it on fire, and fire spreads`, 'not near anything that burns')
  }
  if (NEEDS_FLOOR.test(item) || /^(torch|soul_torch|redstone_torch)$/.test(item)) {
    const wall = /torch$/.test(item) && SIDES.some(([dx, , dz]) => world.at(pos.x + dx, pos.y, pos.z + dz)?.solid)
    if (!(below && below.solid) && !wall) add('no_support', 'bad', 0, `nothing there to hold ${an(nice(item))}`, 'against a solid block')
    if (isWater(here) && /torch|redstone|rail|carpet/.test(item)) add('washes', 'bad', 1, `water washes ${an(nice(item))} straight off`)
  }
  if (/_bed$/.test(item) && (nether || /end/.test(ctx.dim || ''))) add('bed_explodes', 'note', 1, 'a bed can be put down here, but lying in it blows it up')
  // Things that grow only where they belong.
  const floor = below?.name || ''
  const plant = (ok, why) => { if (!ok) add('wont_grow', 'bad', 1, why, 'somewhere it can grow') }
  if (/_sapling$|^(azalea|flowering_azalea)$/.test(item)) plant(SOIL.test(floor), `${an(nice(item))} only goes on dirt or grass`)
  else if (/^(wheat_seeds|carrot|potato|beetroot_seeds|melon_seeds|pumpkin_seeds|torchflower_seeds|pitcher_pod)$/.test(item)) plant(floor === 'farmland', `${nice(item)} only go on tilled soil (a hoe on dirt, water within four blocks)`)
  else if (item === 'nether_wart') plant(floor === 'soul_sand', 'nether wart only grows on soul sand')
  else if (item === 'sugar_cane') plant(/^(dirt|grass_block|sand|red_sand|podzol|mud|moss_block|coarse_dirt)$/.test(floor) && SIDES.some(([dx, , dz]) => { const s = world.at(pos.x + dx, pos.y - 1, pos.z + dz); return isWater(s) || s?.name === 'frosted_ice' }), 'sugar cane only stands on dirt or sand with water right beside that block')
  else if (item === 'cactus') plant(/^(sand|red_sand|suspicious_sand)$/.test(floor) && SIDES.every(([dx, , dz]) => !world.at(pos.x + dx, pos.y, pos.z + dz)?.solid), 'a cactus only stands on sand with nothing touching its sides')
  else if (/^(kelp|seagrass|sea_pickle)$/.test(item) && item !== 'sea_pickle') plant(isWater(here), `${nice(item)} only grows under water`)
  return out
}

/** Creatures that answer a hit together, or that it should think twice about hitting. */
const TOUCHY = {
  zombified_piglin: ['bad', 2, 'hit one zombified piglin and every one in sight comes for you'],
  piglin: ['bad', 2, 'hit one piglin and the rest join in'],
  wolf: ['bad', 1, 'hit a wolf and the whole pack turns on you'],
  bee: ['bad', 2, 'hit a bee and the hive comes out: poison from each'],
  iron_golem: ['deadly', 1, 'an iron golem hits back for up to ten hearts and throws you in the air'],
  enderman: ['bad', 1, 'an enderman hits hard and teleports behind you once it is angry (water and a two-high roof stop it)'],
  villager: ['bad', 1, "hurting a villager brings the iron golem and worse prices from the whole village"],
  polar_bear: ['bad', 2, 'a polar bear with a cub near attacks whoever comes close, and hits hard'],
  llama: ['note', 2, 'a llama spits back, and so does its whole caravan'],
  dolphin: ['note', 2, 'hurt one dolphin and the pod attacks'],
  panda: ['note', 3, 'pandas hit back'],
  warden: ['deadly', 4, 'the warden kills in two hits through any armor: nobody fights it, they leave'],
  wither: ['deadly', 4, 'the wither needs a plan: good armor, a bow, a place underground'],
  elder_guardian: ['bad', 3, 'an elder guardian: its curse stops you mining, its spikes hurt whoever hits it']
}

/**
 * What follows from using a thing: lying in a bed, eating, throwing a pearl, opening a chest, hitting a creature.
 * @param {{ item?: string, block?: string, mob?: string }} what
 * @param {{ dim?, time?, thundering?, health?, monstersNear?: number, near?: (mob, r) => number, edge?: boolean }} ctx
 */
function ifUsed (what, ctx = {}) {
  const out = []
  const add = (id, level, tier, text, fix) => { out.push({ id, level, tier, text, ...(fix ? { fix } : {}) }) }
  const dim = String(ctx.dim || 'overworld')
  const nether = /nether/.test(dim)
  const end = /end/.test(dim)
  const t = ctx.time ?? 6000
  const health = ctx.health ?? 20
  const block = what.block || ''
  const item = what.item || ''
  if (/_bed$/.test(block) || (what.sleep && !block)) {
    if (nether || end) add('bed_explodes', 'deadly', 1, `a bed blows up when you lie in it in ${nether ? 'the Nether' : 'the End'}: stronger than TNT, and it sets fire to everything`, 'never sleep here')
    else if (!ctx.thundering && !(t >= 12542 && t <= 23459)) add('bed_day', 'note', 0, 'you can only sleep at night or in a thunderstorm (the bed still sets your spawn point)')
    else if ((ctx.monstersNear || 0) > 0) add('bed_monsters', 'note', 1, "you can't sleep with monsters this close: deal with them or wall them out first")
  }
  if (block === 'respawn_anchor' && !nether) add('anchor_explodes', 'deadly', 4, 'a charged respawn anchor blows up when used anywhere but the Nether', "don't touch it here")
  if (CONTAINER.test(block)) {
    const piglins = ctx.near ? (ctx.near('piglin', 16) || 0) + (ctx.near('piglin_brute', 16) || 0) : 0
    if (piglins > 0) add('piglin_gold', 'bad', 3, 'piglins attack anyone who opens a chest in front of them', 'not while they can see it')
    if (block === 'trapped_chest') add('trap', 'note', 3, 'a trapped chest sends a redstone signal when opened: look what it is wired to first')
  }
  const EAT = {
    rotten_flesh: ['note', 0, 'rotten flesh fills you but usually leaves you hungrier for half a minute: only when there is nothing else'],
    spider_eye: ['bad', 1, 'a spider eye poisons you (two hearts)'],
    pufferfish: ['bad', 1, 'pufferfish is poison, hunger and nausea in one'],
    poisonous_potato: ['note', 1, 'a poisonous potato may poison you'],
    chicken: ['note', 1, 'raw chicken can leave you hungrier: cook it'],
    suspicious_stew: ['note', 2, 'suspicious stew does whatever the flower in it does: blindness, poison, or something good'],
    chorus_fruit: [ctx.edge ? 'bad' : 'note', 3, `chorus fruit throws you a few blocks in a random direction${ctx.edge ? ': not next to a drop' : ''}`],
    milk_bucket: ['note', 2, 'milk clears every effect on you, the good ones too'],
    honey_bottle: ['note', 3, 'honey cures poison']
  }
  if (EAT[item]) add(`eat_${item}`, ...EAT[item])
  if (item === 'ender_pearl') add('pearl', health <= 5 ? 'deadly' : 'note', 2, `an ender pearl costs two and a half hearts where you land${health <= 5 ? ': more than you have left' : ''}`, 'heal first')
  if (what.mob && TOUCHY[what.mob]) {
    const [level, tier, text] = TOUCHY[what.mob]
    add(`hit_${what.mob}`, level, tier, text, 'leave it be')
  }
  return out
}

/**
 * What it is to step into a cell (feet there): the floor, what is in the cell, what is beside it, the drop if there is
 * no floor.
 * @param {{ health?, sneaking?, boots?: string, dim? }} ctx
 */
function standing (world, cell, ctx = {}) {
  const out = []
  const add = (id, level, tier, text, fix) => { out.push({ id, level, tier, text, ...(fix ? { fix } : {}) }) }
  const here = world.at(cell.x, cell.y, cell.z)
  const floor = world.at(cell.x, cell.y - 1, cell.z)
  const health = ctx.health ?? 20
  const hn = here?.name || 'air'
  const fn = floor?.name || ''
  if (isLava(here)) { add('lava', 'deadly', 0, 'that is lava', 'around it'); return out }
  if (/^(fire|soul_fire)$/.test(hn)) add('fire', 'bad', 0, 'that is fire', 'around it')
  if (hn === 'powder_snow' || fn === 'powder_snow') add('powder_snow', /leather_boots/.test(ctx.boots || '') ? 'note' : 'bad', 3, 'powder snow looks like snow, but you sink in and freeze (leather boots walk on it)', 'around it')
  if (hn === 'sweet_berry_bush') add('berry_bush', 'note', 1, 'a berry bush pricks and slows whoever walks through it')
  if (hn === 'wither_rose') add('wither_rose', 'bad', 3, 'a wither rose withers whoever touches it', 'around it')
  if (hn === 'cobweb') add('cobweb', 'note', 1, 'a cobweb holds you almost still (a sword or shears cut it)')
  if (/_pressure_plate$/.test(hn)) {
    let tnt = false
    for (let dx = -1; dx <= 1 && !tnt; dx++) for (let dz = -1; dz <= 1 && !tnt; dz++) for (let dy = -3; dy <= -1 && !tnt; dy++) tnt = world.at(cell.x + dx, cell.y + dy, cell.z + dz)?.name === 'tnt'
    if (tnt) add('plate_tnt', 'deadly', 2, 'a pressure plate with TNT under it: a trap', 'break the plate from the side, never step on it')
    else add('plate', 'note', 2, 'a pressure plate: stepping on it switches whatever it is wired to')
  }
  if (hn === 'tripwire') add('tripwire', 'bad', 2, 'a tripwire across the way: it fires whatever its hooks are wired to (arrows, in a jungle temple)', 'cut the string with shears, or break the hooks')
  if (/^sculk_(sensor|shrieker)$/.test(hn) || /^sculk_shrieker$/.test(fn)) add('sculk', 'bad', 4, 'a sculk shrieker: set it off a few times and the warden comes', 'sneak, and keep off it')
  if (fn === 'magma_block' && !ctx.sneaking) add('magma', 'bad', 2, 'a magma block burns whoever walks on it (sneaking across is safe)', 'sneak across')
  if (/campfire/.test(fn)) add('campfire', 'bad', 1, 'a lit campfire burns whoever stands on it', 'around it')
  if (fn === 'farmland') add('trample', 'note', 1, 'jumping on tilled soil turns it back to dirt and kills the crop')
  if (fn === 'turtle_egg') add('trample', 'note', 3, 'turtle eggs break under your feet')
  if (/^(cactus)$/.test(hn) || SIDES.some(([dx, , dz]) => world.at(cell.x + dx, cell.y, cell.z + dz)?.name === 'cactus')) add('cactus', 'note', 0, 'a cactus pricks whoever touches it')
  if (SIDES.some(([dx, , dz]) => isLava(world.at(cell.x + dx, cell.y, cell.z + dz)) || isLava(world.at(cell.x + dx, cell.y - 1, cell.z + dz)))) add('lava_edge', 'bad', 1, 'lava right beside the way: one slip, one push, and you are in it', 'a block further from the edge')
  if (floor && !floor.solid && !isWater(floor) && !isWater(here) && !/^(ladder|vine|scaffolding|twisting_vines|twisting_vines_plant)$/.test(hn)) {
    const d = dropBelow(world, cell.x, cell.y - 1, cell.z)
    const fall = d.depth
    if (d.lands === 'lava') add('drop', 'deadly', 0, `${aN(fall)}-block drop into lava`, 'not that way')
    else if (d.lands === 'void') add('drop', 'deadly', 0, 'the edge of the world: nothing below', 'back from the edge, sneaking')
    else if (d.lands === 'solid') {
      const dmg = fallDamage(fall, d.on)
      if (dmg >= health) add('drop', 'deadly', 0, `${aN(fall)}-block drop${d.on === 'pointed_dripstone' ? ' onto pointed dripstone' : ''}: that kills`, 'not that way')
      else if (dmg >= 4) add('drop', 'bad', 0, `${aN(fall)}-block drop (about ${hearts(dmg)})`, 'find a way down')
    } else if (d.lands === 'unknown' && fall >= 6) add('drop', 'bad', 0, "a drop you can't see the bottom of", 'look first')
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a place
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Kinds of place, told by what is in sight. need(c, x) says how sure (0 = not this): c(nameOrRegex) counts blocks,
 * x = { dim, underground, biome, mobs: { name: count }, own }. tier = the knowledge to recognise it; `so` = what follows,
 * each with the knowledge to know that. built = someone or something made it (worth a second look even unrecognised).
 */
const SCENES = [
  { kind: 'dungeon', tier: 1, built: true, need: (c) => (c('spawner') ? (c('mossy_cobblestone') >= 2 ? 3 : 1) : 0), text: 'a monster room: the cage in the middle makes monsters while you are near and it is dark',
    so: [[1, 'torches on and around the cage stop it; the chests here have loot'], [3, "don't break the cage: lit it is harmless, and it is a monster farm for later"], [2, 'a zombie or skeleton cage is manageable, a spider one comes at you up the walls']] },
  { kind: 'mineshaft', tier: 1, built: true, need: (c, x) => (c('rail') >= 2 && (c(/^(dark_)?oak_(fence|planks)$/) >= 4 || c('cobweb') >= 2) && x.dim !== 'nether' && !c('bell') ? 2 : 0), text: 'an abandoned mineshaft',
    so: [[1, 'chest minecarts along the rails hold loot, and the planks, fences and rails are free for the taking'], [2, 'cobwebs mean cave spiders: small, poisonous, from a cage wrapped in webs. A sword or shears cut webs fast'], [3, 'the tunnels all look the same: torches on one side only, to find the way back']] },
  { kind: 'portal_room', tier: 3, built: true, need: (c) => (c('end_portal_frame') ? 4 : 0), text: "the stronghold's portal room: the frame takes twelve eyes of ender",
    so: [[3, 'the cage by the stairs makes silverfish: light it or break it before working on the frame'], [4, "don't mine the stone bricks around: some hide silverfish, and one hurt calls the rest"]] },
  { kind: 'stronghold', tier: 3, built: true, need: (c, x) => (x.underground && c(/^(stone_bricks|mossy_stone_bricks|cracked_stone_bricks)$/) >= 16 && c(/^(iron_bars|iron_door|\w+_button)$/) >= 1 && x.dim === 'overworld' ? 2 : 0), text: 'a stronghold: corridors of stone brick, somewhere in it the portal to the End',
    so: [[3, 'libraries here have books and chests; the portal room has lava and a silverfish cage'], [4, 'some of these bricks are infested: silverfish come out when mined']] },
  { kind: 'fortress', tier: 2, built: true, need: (c, x) => (x.dim === 'nether' && c(/^nether_brick/) >= 12 ? 3 : 0), text: 'a nether fortress',
    so: [[2, 'blazes come from cages on the open platforms: their rods are what brewing and the End need. Cover, a shield, and get close between volleys'], [3, 'wither skeletons are two and a half blocks tall: a two-high doorway stops them, and their hit withers'], [3, 'nether wart grows in the soul sand by the stairs: take it, it is the base of every potion']] },
  { kind: 'bastion', tier: 4, built: true, need: (c, x) => (x.dim === 'nether' && c(/^polished_blackstone/) >= 8 && (c('gilded_blackstone') || c('gold_block') || (x.mobs.piglin_brute || 0) > 0) ? 3 : 0), text: 'a bastion: piglins live here',
    so: [[4, 'piglin brutes attack on sight, gold or no gold, and hit harder than anything else in the Nether'], [4, 'opening a chest or mining gold here turns every piglin on you'], [5, 'the treasure room at the bottom has the netherite scrap: over lava, with a magma cube cage']] },
  { kind: 'ancient_city', tier: 4, built: true, need: (c, x) => (c('sculk_shrieker') || c('reinforced_deepslate') || c('sculk') >= 6 || c('sculk_sensor') || /deep_dark/.test(x.biome) ? (c('reinforced_deepslate') || c(/^deepslate_(tiles|bricks)$/) >= 8 ? 4 : 3) : 0), text: 'the deep dark: sculk everywhere, and it listens',
    unknown: 'a dark growth covers everything here, and it reacts when you move',
    so: [[4, 'shriekers call the warden after a few alarms. It is blind, hears every step, and kills through any armor: sneak everywhere, never run, never mine near a sensor'], [4, 'wool deadens sound: carpets to walk on, a block of it in front of a sensor'], [4, 'if it comes: away, thirty blocks and more, and wait. Nobody fights it'], [5, 'the chests are worth it: enchanted books (swift sneak), echo shards, diamond gear']] },
  { kind: 'trial_chamber', tier: 4, built: true, need: (c) => (c('trial_spawner') || c('vault') ? 4 : c(/^tuff_bricks$|^chiseled_tuff/) >= 10 && c(/copper_bulb|copper_grate|chiseled_copper/) >= 2 ? 2 : 0), text: 'a trial chamber',
    so: [[4, 'each trial spawner sends a set number of monsters and then pays out keys and loot: fight in the open, one spawner at a time'], [4, 'a vault opens once for each player, with a trial key'], [5, 'the breeze jumps about and blows you back: hit it when it lands, its wind charges only knock you around']] },
  { kind: 'desert_temple', tier: 2, built: true, need: (c) => (c('chiseled_sandstone') >= 2 && c('orange_terracotta') >= 4 && !c('bell') ? 3 : 0), text: 'a desert temple',
    so: [[2, 'under the blue block in the floor is a shaft with four chests, and a pressure plate on nine TNT in the middle: dig down at the edge, never jump in, break the plate first'], [3, 'the TNT is worth taking once the plate is gone']] },
  { kind: 'jungle_temple', tier: 2, built: true, need: (c) => (c('mossy_cobblestone') >= 8 && (c(/^tripwire(_hook)?$/) || c('dispenser') || (c('lever') && c('sticky_piston'))) ? 3 : 0), text: 'a jungle temple',
    so: [[2, 'tripwires across the corridors fire arrows from dispensers: cut the string or break the hooks, and take the arrows out of the dispensers'], [3, 'the three levers by the stairs open a hidden chest; breaking through the wall behind them is quicker']] },
  { kind: 'village', tier: 0, built: true, need: (c, x) => (c('bell') || (x.mobs.villager || 0) >= 2 || (c(/^(dirt_path|grass_path)$/) >= 6 && c(/_door$/) >= 1) ? 2 : 0), text: 'a village',
    so: [[0, 'villagers trade things for emeralds'], [1, 'a bed here is a place to sleep; hay bales are bread (nine wheat each); what you take from a field, replant'], [1, "hit a villager and the iron golem comes for you, and every price goes up"], [2, 'zombies come for the villagers at night: doors shut and torches keep the village alive'], [3, 'the block a villager works at decides what it sells: a lectern makes a librarian (enchanted books), a composter a farmer (emeralds for crops)'], [3, "the smith's chest (by the lava and furnaces) has iron gear, sometimes diamonds"], [4, 'walk in with Bad Omen (from a patrol captain) and a raid starts']] },
  { kind: 'outpost', tier: 2, built: true, need: (c, x) => ((x.mobs.pillager || 0) >= 2 ? 3 : 0), text: 'pillagers: an outpost or a patrol',
    so: [[2, 'crossbows from a distance: a shield up on the way in, or stay out of their sight'], [3, 'the one carrying the banner is the captain: killing it leaves an ominous bottle (Bad Omen), which starts a raid in a village'], [3, 'the tower has a chest at the top; cages beside it sometimes hold an iron golem or allays']] },
  { kind: 'monument', tier: 3, built: true, need: (c) => (c(/prismarine/) >= 10 || c('sea_lantern') >= 2 ? 3 : 0), text: 'an ocean monument',
    so: [[3, "guardians' beams can't be dodged, only broken by putting a block between: and the three elder guardians curse you so you can't mine your way in"], [3, 'milk clears the curse; doors and conduits make air and sight under water'], [4, 'gold blocks sit inside the dark prismarine core, sponges in some rooms']] },
  { kind: 'igloo', tier: 3, built: true, need: (c) => (c('snow_block') >= 12 && (c(/_carpet$/) || c(/_bed$/)) && c('furnace') ? 2 : 0), text: 'an igloo',
    so: [[3, 'look under the carpet: half of them have a trapdoor down to a cellar with a golden apple and a potion (for curing the zombie villager there)']] },
  { kind: 'witch_hut', tier: 2, built: true, need: (c, x) => ((x.mobs.witch || 0) > 0 && /swamp/.test(x.biome) ? 2 : 0), text: "a witch's hut",
    so: [[2, 'a witch throws poison and harm and drinks healing: hit hard without pause, or keep well away'], [4, 'only witches spawn in and around the hut, day or night']] },
  { kind: 'mansion', tier: 4, built: true, need: (c, x) => (c('dark_oak_planks') >= 16 && ((x.mobs.vindicator || 0) + (x.mobs.evoker || 0) > 0 || c(/_carpet$/) >= 6) ? 2 : 0), text: 'a woodland mansion',
    so: [[4, 'evokers drop the totem of undying: their fangs come up the floor at you and their vexes fly through walls, so kill the evoker first'], [4, 'vindicators run at you with axes: a shield and a doorway']] },
  { kind: 'ruined_portal', tier: 2, built: true, need: (c, x) => (c('crying_obsidian') || (x.dim === 'overworld' && c('obsidian') >= 4 && c(/^(magma_block|gold_block)$/) >= 1 && !c('nether_portal')) ? 2 : 0), text: 'a ruined portal',
    so: [[2, 'the chest by it has gold things, sometimes obsidian and a flint and steel'], [3, 'the frame can be finished: count the missing obsidian (crying obsidian does not count) and it is a way into the Nether without a diamond pickaxe'], [2, 'a gold block on top is nine ingots for free']] },
  { kind: 'end_city', tier: 5, built: true, need: (c, x) => (x.dim === 'end' && (c(/^purpur/) >= 8 || c('end_rod')) ? 3 : 0), text: 'an end city',
    so: [[5, "a shulker's shot lifts you into the air and drops you when it wears off: stay under a roof, or carry water"], [5, 'a ship beside the city holds the elytra']] },
  { kind: 'geode', tier: 2, need: (c) => (c(/amethyst/) >= 3 || (c('calcite') >= 4 && c('smooth_basalt') >= 4) ? 2 : 0), text: 'an amethyst geode',
    so: [[2, 'the big crystals give shards (a spyglass, tinted glass); the blocks they grow on never drop, so leave those and come back']] },
  { kind: 'lush_cave', tier: 1, need: (c, x) => (/lush_caves/.test(x.biome) || (x.underground && (c(/^cave_vines/) || c('moss_block') >= 6 || c(/dripleaf|azalea/) >= 2)) ? 2 : 0), text: 'a lush cave',
    so: [[1, 'the glowing berries on the vines are food, and they light the place'], [2, 'clay under the water; axolotls in the pools'], [3, 'a big dripleaf tips over a second after you stand on it']] },
  { kind: 'dripstone_cave', tier: 1, need: (c, x) => (/dripstone_caves/.test(x.biome) || c('pointed_dripstone') >= 6 ? 2 : 0), text: 'a dripstone cave',
    so: [[1, 'a fall onto a pointed stalagmite hurts twice as much, and the ones hanging above come down when what holds them goes'], [3, 'plenty of copper in these, and a stalactite over a cauldron fills it slowly']] },
  { kind: 'mushroom_fields', tier: 3, need: (c, x) => (/mushroom/.test(x.biome) ? 2 : 0), text: 'mushroom fields',
    unknown: 'purple-grey ground with giant mushrooms',
    so: [[3, 'no monster ever spawns here, above ground or below: the safest place in the world to live'], [3, 'a bowl on a mooshroom is stew, as often as you like']] },
  { kind: 'soul_valley', tier: 2, need: (c, x) => (/soul_sand_valley/.test(x.biome) ? 2 : 0), text: 'a soul sand valley',
    so: [[2, 'skeletons and ghasts all over, and the sand slows every step: the worst part of the Nether to cross'], [3, 'the blue fire here burns twice as hot']] },
  { kind: 'crimson_forest', tier: 2, need: (c, x) => (/crimson_forest/.test(x.biome) ? 2 : 0), text: 'a crimson forest',
    so: [[2, 'hoglins: they charge and toss you in the air. They are food, and they keep away from warped fungus'], [2, 'piglins live here: a piece of gold armor on, and no mining gold in front of them']] },
  { kind: 'warped_forest', tier: 2, need: (c, x) => (/warped_forest/.test(x.biome) ? 2 : 0), text: 'a warped forest',
    so: [[3, "only endermen spawn here: the safest part of the Nether, as long as you don't look them in the face"], [3, 'pearls for the taking, if you fight them from under a two-high roof']] },
  { kind: 'basalt_deltas', tier: 2, need: (c, x) => (/basalt_deltas/.test(x.biome) ? 2 : 0), text: 'basalt deltas',
    so: [[2, 'holes down to lava everywhere and magma cubes hopping between them: slow, and bridge the gaps']] },
  { kind: 'end_island', tier: 3, need: (c, x) => (x.dim === 'end' ? 1 : 0), text: 'the End: an island in nothing',
    so: [[3, 'over the edge is the void: no sprinting near it, sneak when bridging'], [3, "endermen everywhere: eyes on their feet, never their face"]] },
  { kind: 'base', tier: 0, built: true, need: (c, x) => (c('crafting_table') && c(/^(furnace|blast_furnace|smoker)$/) && c(/^(chest|barrel)$/) && (c(/torch$/) >= 2 || c(/_door$/) || c(/_bed$/)) ? 1 : 0), text: "someone's base",
    so: [[0, "what is in the chests is theirs, and so is the place"], [2, 'whoever lives here may be back any moment: worth knowing who']] },
  { kind: 'field', tier: 0, built: true, need: (c) => (c('farmland') >= 4 ? 1 : 0), text: 'a planted field',
    so: [[1, 'someone tilled and planted this: ripe crops are food, and what gets taken gets replanted'], [1, 'jumping on the soil ruins it']] },
  { kind: 'lava_pool', tier: 0, need: (c, x) => (c('lava') >= 4 && x.dim === 'overworld' ? 1 : 0), text: 'lava',
    so: [[0, "anything dropped in is gone, and so are you: two blocks back from the edge"], [2, 'a bucket of it burns a hundred things in a furnace'], [2, 'water poured on the still surface turns it to obsidian, which only a diamond pickaxe mines'], [4, 'with a bucket of water and a bucket to carry lava, this is a nether portal without mining any obsidian']] }
]

/**
 * The blocks that tell places apart: what a look around has to count (only kinds it can see one of). Common ground
 * (stone, sand, netherrack) is left out on purpose; those places are told by their biome.
 */
const SCENE_BLOCKS = /^(spawner|trial_spawner|vault|mossy_cobblestone|rail|(dark_)?oak_(fence|planks)|cobweb|end_portal_frame|(mossy_|cracked_)?stone_bricks|iron_bars|iron_door|nether_brick\w*|polished_blackstone\w*|gilded_blackstone|gold_block|sculk\w*|reinforced_deepslate|deepslate_(tiles|bricks)|tuff_bricks|chiseled_tuff\w*|\w*copper_bulb|\w*copper_grate|\w*chiseled_copper|chiseled_sandstone|orange_terracotta|tnt|tripwire|tripwire_hook|dispenser|lever|sticky_piston|bell|dirt_path|grass_path|\w+_door|\w*prismarine\w*|sea_lantern|snow_block|\w+_carpet|\w+_bed|furnace|blast_furnace|smoker|dark_oak_planks|crying_obsidian|obsidian|magma_block|nether_portal|purpur\w*|end_rod|\w*amethyst\w*|calcite|smooth_basalt|cave_vines\w*|moss_block|\w*dripleaf\w*|\w*azalea|pointed_dripstone|crafting_table|chest|barrel|torch|wall_torch|farmland|\w+_button)$/

/** The words for one kind of place. */
function sceneOf (kind) { return SCENES.find((s) => s.kind === kind) || null }

/**
 * What kind of place this is, from block counts in sight ({ name: count }).
 * @param {{ dim?, underground?, biome?, mobs?: Record<string, number>, own?: boolean }} x
 * @returns {Array<{ kind, score, tier, built, text, unknown?, so: Array<[number, string]> }>} best first
 */
function readScene (counts = {}, x = {}) {
  const names = Object.keys(counts)
  const c = (q) => (typeof q === 'string' ? counts[q] || 0 : names.reduce((a, n) => a + (q.test(n) ? counts[n] : 0), 0))
  const ctx = { dim: String(x.dim || 'overworld').replace('minecraft:', '').replace(/^the_/, ''), underground: Boolean(x.underground), mobs: x.mobs || {}, own: Boolean(x.own), biome: String(x.biome || '') }
  const out = []
  for (const s of SCENES) {
    let score = 0
    try { score = Number(s.need(c, ctx)) || 0 } catch { score = 0 }
    if (score <= 0) continue
    if (s.kind === 'base' && ctx.own) continue // its own place: it knows
    if (s.kind === 'base' && out.some((o) => o.kind === 'village')) continue
    out.push({ kind: s.kind, score, tier: s.tier, built: Boolean(s.built), text: s.text, unknown: s.unknown, so: s.so })
  }
  return out.sort((a, b) => b.score - a.score)
}

// ---------------------------------------------------------------------------------------------------------------------
// Conditions: what the hour, the weather, the depth and the body mean right now
// ---------------------------------------------------------------------------------------------------------------------

const BIOMES = [
  [/desert/, 1, 'desert: little wood and no animals to speak of, cactus that pricks, husks that the sun does not burn. Villages, temples and wells show from far off'],
  [/badlands|mesa/, 2, 'badlands: gold right up to the surface here, and mineshafts open to the sky'],
  [/jungle/, 2, 'jungle: melons and cocoa, bamboo for scaffolding and fuel, parrots; the undergrowth hides drops and creepers'],
  [/swamp/, 2, 'swamp: slimes at night (most at full moon), witch huts, lily pads to walk on, clay in the shallows'],
  [/dark_forest/, 2, 'dark forest: the canopy is so thick that monsters live through the day under it'],
  [/snowy|frozen|ice_spikes|grove|jagged|frozen_peaks/, 2, 'snow country: strays (skeletons whose arrows slow you), powder snow you sink into, little food'],
  [/taiga/, 1, 'taiga: berry bushes are food (and prick), wolves take bones, foxes steal what lies around'],
  [/ocean|beach/, 1, 'by the sea: fish, kelp to dry and burn, wrecks and ruins on the bottom; drowned come out of the water at night'],
  [/savanna/, 1, 'savanna: acacia, horses and llamas, villages and outposts both like it here'],
  [/plains|meadow/, 1, 'open grassland: animals, horses, villages; nothing to hide behind at night'],
  [/cherry/, 2, 'cherry grove: bees, and pink wood'],
  [/mangrove/, 2, 'mangrove swamp: mud, roots to climb over, frogs'],
  [/pale_garden/, 5, 'pale garden: at night the creaking walks when nobody looks at it. It cannot be killed: break the heart in the pale oak it belongs to'],
  [/stony_peaks|windswept|mountain/, 2, 'mountains: emeralds and iron in the open rock, goats that knock you off ledges'],
  [/forest|birch/, 0, 'woods: wood for everything, apples from oak leaves, shade where monsters outlast the morning']
]

const EFFECTS = {
  poison: [2, "poisoned: it can't kill, it stops at half a heart, but anything else then can"],
  wither: [3, 'withering: this one does kill. Milk stops it'],
  mining_fatigue: [3, 'mining fatigue: an elder guardian is near (an ocean monument). Milk clears it for a moment'],
  bad_omen: [3, 'Bad Omen: walk into a village like this and a raid starts'],
  raid_omen: [3, 'a raid is about to start here'],
  darkness: [4, 'the dark pulsing in: a warden is close, or about to be'],
  levitation: [5, 'floating up: when it wears off you fall the whole way. Get under a roof'],
  hunger: [1, 'food poisoning: the hunger bar drains faster for a while'],
  weakness: [2, 'weakened: your hits do far less'],
  slowness: [2, 'slowed: you cannot outrun anything like this'],
  blindness: [2, 'blinded: you cannot sprint or see far'],
  fire_resistance: [2, 'fire resistance: fire and lava cannot hurt you while it lasts'],
  water_breathing: [2, 'water breathing: no need to come up for air while it lasts'],
  slow_falling: [3, 'slow falling: no fall can hurt you while it lasts'],
  regeneration: [1, 'regenerating: health is coming back fast'],
  absorption: [2, 'extra yellow hearts: they go first'],
  hero_of_the_village: [3, 'hero of the village: the villagers sell cheaper and throw gifts']
}

/**
 * What the moment means.
 * @param {object} v time, raining, thundering, dim, y, underground, dark, outdoors, health, food, effects: string[],
 *   biome, tool: { name, uses } (uses left), bedKnown, bedHeld, armor (points), inWater, digging, difficulty
 * @returns {Array<{ id, tier, weight, text, every?: number }>} weight 1 (aside) .. 5 (act on it)
 */
function conditions (v = {}) {
  const out = []
  const add = (id, tier, weight, text, every) => { out.push({ id, tier, weight, text, ...(every ? { every } : {}) }) }
  const dim = String(v.dim || 'overworld').replace('minecraft:', '').replace(/^the_/, '')
  const t = v.time ?? 6000
  const mins = (ticks) => { const m = ticks / 1200; return m < 1 ? 'under a minute' : `about ${Math.round(m)} minute${Math.round(m) === 1 ? '' : 's'}` }
  const noBed = !v.bedKnown && !v.bedHeld
  if (dim === 'overworld') {
    if (t >= 10500 && t < 12542) add('sunset', 0, noBed ? 4 : 2, `${mins(12542 - t)} of daylight left${noBed ? ', and no bed: wool from three sheep and three planks make one, otherwise a hole to shut yourself in' : ''}`, 240000)
    else if (t >= 13000 && t < 22300) add('night', 0, v.outdoors ? 3 : 1, `night: monsters spawn wherever it is dark, and sunrise is ${mins(23000 - t)} off${v.outdoors && noBed ? '. Out in the open with no bed' : ''}`, 300000)
    else if (t >= 22300 && t < 23500) add('sunrise', 1, 2, `the sun comes up in ${mins(23460 - t)}: zombies and skeletons burn in it (not under trees, in water, or with a helmet on); creepers stay, and spiders calm down`, 600000)
    if (v.thundering) add('thunder', 2, 3, 'a thunderstorm: dark enough for monsters in the middle of the day, and a bed works right now', 300000)
    else if (v.raining) add('rain', 2, 1, 'rain: the undead do not burn while it rains, fish bite faster, and fire goes out', 600000)
    const y = v.y
    if (Number.isFinite(y)) {
      if (y <= -50) add('deep', 3, 2, 'near the bottom of the world: below y -54 the caves are full of lava instead of air, and this is where diamonds are thickest', 900000)
      else if (y < 0) add('deepslate', 2, 1, 'down in the deepslate: slower to mine than stone, and this is diamond and redstone depth', 900000)
    }
  } else if (dim === 'nether') {
    add('nether', 1, 2, 'the Nether: water boils away, beds blow up, compasses and clocks spin. Lava flows fast and far here, and every block of distance counts for eight at home', 1800000)
    if (Number.isFinite(v.y) && v.y < 34) add('lava_sea', 3, 2, 'at the level of the lava sea (y 31): anything opened down here may be the sea', 900000)
  } else if (dim === 'end') add('end', 3, 2, 'the End: the void all around, endermen everywhere, and no way home but through the dragon (or dying)', 1800000)
  if (v.underground && v.dark) add('dark', 1, 2, 'dark down here: monsters spawn in the dark at any hour, and one torch every dozen blocks stops it', 240000)
  // The body.
  const food = v.food ?? 20
  const health = v.health ?? 20
  if (food <= 0) add('starving', 0, 5, 'starving: health drains until you eat', 60000)
  else if (food <= 6) add('no_sprint', 0, 4, 'too hungry to sprint: nothing can be outrun like this', 120000)
  else if (health < 20 && food < 18) add('no_regen', 1, health <= 10 ? 4 : 2, 'health only comes back with the hunger bar nearly full (nine of ten): eat to heal', 120000)
  else if (health < 14 && food >= 18) add('regen', 2, 1, `healing: roughly ${Math.round((20 - health) * (food >= 20 ? 0.5 : 4))} seconds to full, as long as the food lasts`, 120000)
  for (const e of v.effects || []) if (EFFECTS[e]) add(`effect_${e}`, EFFECTS[e][0], /poison|wither|darkness|levitation|bad_omen|mining_fatigue/.test(e) ? 4 : 2, EFFECTS[e][1], 120000)
  if (v.tool && Number.isFinite(v.tool.uses) && v.tool.uses <= 12 && /_(pickaxe|axe|shovel|sword|hoe)$/.test(v.tool.name || '')) add('tool_worn', 0, 3, `the ${nice(v.tool.name)} has about ${v.tool.uses} uses left`, 90000)
  if (v.inWater && v.digging) add('wet_dig', 2, 2, 'mining while floating is five times slower: feet on the bottom first', 180000)
  if (v.biome) { const b = BIOMES.find(([re]) => re.test(v.biome)); if (b) add(`biome_${v.biome}`, b[1], 1, b[2], 3600000) }
  if (v.difficulty === 'hard') add('hard', 2, 1, 'hard difficulty: zombies break wooden doors down, and hunger can kill', 3600000)
  else if (v.difficulty === 'peaceful') add('peaceful', 1, 1, 'peaceful: no monsters at all, and health comes back by itself', 3600000)
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Chances: things worth a few steps
// ---------------------------------------------------------------------------------------------------------------------

/** Ore by what it gives, the pickaxe it needs (rank: 0 wood .. 4 diamond) and how much is plenty. */
/** The pickaxe an ore needs to give anything (ranks as in util.materialRank: stone 1, iron 2, diamond 4). */
const ORE_RANK = [[/ancient_debris/, 4], [/^nether_/, 0], [/(diamond|emerald|redstone|gold)_ore$/, 2], [/(iron|copper|lapis)_ore$/, 1]]
const ORE_WORTH = [
  [/(^|_)diamond_ore$/, 'diamond', 2, 5, 0, 64],
  [/^ancient_debris$/, 'ancient_debris', 4, 5, 5, 16],
  [/(^|_)emerald_ore$/, 'emerald', 2, 4, 1, 64],
  [/(^|_)iron_ore$/, 'raw_iron', 1, 4, 0, 32],
  [/(^|_)gold_ore$/, 'raw_gold', 2, 3, 2, 16],
  [/(^|_)coal_ore$/, 'coal', 0, 3, 0, 24],
  [/(^|_)lapis_ore$/, 'lapis_lazuli', 1, 2, 3, 24],
  [/(^|_)redstone_ore$/, 'redstone', 2, 2, 3, 32],
  [/^nether_quartz_ore$/, 'quartz', 0, 2, 3, 32]
]

/**
 * Does it take this ore while digging past it? Never one its pickaxe gets nothing out of (a diamond under a stone
 * pickaxe is gone for good), and not more of a common one than it has a use for. A beginner takes every ore it sees.
 * @param {string} name the ore's block name
 * @param {object} v { inv, pickRank, tier, wanted?: is it what it came for, slack?: times the usual amount }
 */
function takesOre (name, { inv = {}, pickRank = -1, tier = 7, wanted = false, slack = 1 } = {}) {
  if (pickRank < (ORE_RANK.find(([re]) => re.test(name))?.[1] ?? 0)) return false
  const row = ORE_WORTH.find(([re]) => re.test(name))
  if (wanted || tier < 2) return true
  const gives = row ? row[1] : /copper/.test(name) ? 'raw_copper' : null
  if (!gives) return true
  const plenty = (row ? row[5] : 16) * slack
  return (inv[gives] || 0) + (gives === 'coal' ? (inv.charcoal || 0) : 0) + (gives === 'raw_iron' ? (inv.iron_ingot || 0) : 0) + (gives === 'raw_gold' ? (inv.gold_ingot || 0) : 0) < plenty
}

/**
 * What is worth stopping for among the things in sight.
 * @param {object} v blocks ({ name: { count, nearest: {x,y,z}, distance, visible } }), inv, pickRank (-1 none), tier,
 *   freeSlots, me, mobs?: { name: count }, maxDistance?
 * @returns {Array<{ key, weight, text, action: { name, args }, pos }>} best first
 */
function chances (v = {}) {
  const out = []
  const inv = v.inv || {}
  const tier = v.tier ?? 0
  const maxD = v.maxDistance ?? 10
  if ((v.freeSlots ?? 36) < 1) return out
  for (const [name, b] of Object.entries(v.blocks || {})) {
    if (!b || b.visible === false || !b.nearest || (b.distance ?? 99) > maxD) continue
    if (v.me && Math.abs(b.nearest.y - v.me.y) > 5) continue
    const row = ORE_WORTH.find(([re]) => re.test(name))
    if (!row) continue
    const [, gives, needRank, weight, needTier, plenty] = row
    if (tier < needTier || (v.pickRank ?? -1) < needRank) continue
    const have = (inv[gives] || 0) + (gives === 'raw_iron' ? (inv.iron_ingot || 0) : 0) + (gives === 'raw_gold' ? (inv.gold_ingot || 0) : 0) + (gives === 'coal' ? (inv.charcoal || 0) : 0)
    if (have >= plenty) continue
    if (gives === 'raw_gold' && /nether/.test(name)) continue
    out.push({
      key: `ore:${name}:${b.nearest.x},${b.nearest.y},${b.nearest.z}`,
      weight,
      text: `${nice(name)} right there, ${Math.round(b.distance ?? 0) > 1 ? `${Math.round(b.distance)} blocks off` : 'beside it'}: taking it while passing`,
      action: { name: 'mineBlock', args: { blockType: name, count: Math.min(8, b.count || 1), maxDistance: Math.max(8, Math.ceil((b.distance ?? 4) + 4)) } },
      pos: b.nearest
    })
  }
  return out.sort((a, b) => b.weight - a.weight)
}

// ---------------------------------------------------------------------------------------------------------------------
// The mind that keeps going
// ---------------------------------------------------------------------------------------------------------------------

const RANK = { deadly: 3, bad: 2, note: 1 }

/**
 * Keeps reading while the body works. Nothing here waits or blocks: observe() is a few hundred block reads.
 *   new Mind({ tier: () => 0..7, learned: Set<string>, careful: () => boolean, say: (thought) => void })
 * Thoughts: { at, kind: 'place'|'danger'|'rule'|'moment'|'chance'|'learned', weight 1..5, text }.
 */
class Mind {
  constructor (opts = {}) {
    this.tier = opts.tier || (() => 0)
    this.learned = opts.learned || new Set()
    this.careful = opts.careful || (() => false)
    this.say = opts.say || (() => {})
    this.now = opts.now || (() => Date.now())
    this.onLearn = opts.onLearn || (() => {})
    this.stream = [] // the last thoughts, oldest first
    this.said = new Map() // key -> when it was last thought
    this.scenes = [] // what it makes of the place right now
    this.footing = [] // hazards on the way right now
    this.moment = [] // conditions that hold right now
    this.open = [] // chances in sight right now
    this.unknownNear = [] // rules at work around it that it doesn't know yet (learned when they bite)
    this.stats = { observed: 0, thoughts: 0, learned: 0 }
  }

  /** Does it know this rule? By level, or because it has seen it happen. */
  knows (ins) { return this.tier() >= (ins.tier ?? 0) || this.learned.has(ins.id) }

  /** Think something, once (again only after `every` ms). Returns the thought if it was new. */
  think (key, kind, weight, text, every = 600000) {
    const now = this.now()
    const last = this.said.get(key)
    if (last !== undefined && now - last < every) return null
    this.said.set(key, now)
    if (this.said.size > 400) for (const [k, at] of this.said) { if (now - at > 3600000) this.said.delete(k) }
    const th = { at: now, kind, weight, text }
    this.stream.push(th)
    if (this.stream.length > 40) this.stream.shift()
    this.stats.thoughts++
    try { this.say(th) } catch { /* a listener's problem */ }
    return th
  }

  /**
   * One look around. view: { world, me: {x,y,z}, heading?: {x,z}, health, dim, sneaking, boots,
   *   scene?: { counts, underground, biome, mobs, own } (when a wider look was taken this time),
   *   moment?: (see conditions), chance?: (see chances), cell?: 'x,y,z' area key }
   * @returns {Array} the thoughts that were new
   */
  observe (view = {}) {
    this.stats.observed++
    const fresh = []
    const push = (th) => { if (th) fresh.push(th) }
    const careful = this.careful()
    // 1. The ground ahead and around: what a step would mean.
    if (view.world && view.me) {
      const feet = { x: Math.floor(view.me.x), y: Math.floor(view.me.y + 0.01), z: Math.floor(view.me.z) }
      const cells = []
      const h = view.heading
      if (h && Math.hypot(h.x, h.z) > 0.3) {
        for (let i = 1; i <= 3; i++) {
          const c = { x: Math.floor(view.me.x + h.x * i), y: feet.y, z: Math.floor(view.me.z + h.z * i) }
          if (view.world.at(c.x, c.y, c.z)?.solid) break // a wall: what is behind it isn't a step away
          cells.push(c)
        }
      }
      for (const [dx, , dz] of SIDES) cells.push({ x: feet.x + dx, y: feet.y, z: feet.z + dz })
      const seen = new Set()
      const footing = []
      const unknown = []
      for (const c of cells) {
        const k = `${c.x},${c.y},${c.z}`
        if (seen.has(k) || (c.x === feet.x && c.z === feet.z)) continue
        seen.add(k)
        const here = view.world.at(c.x, c.y, c.z)
        if (here?.solid) continue // a wall, not a step
        for (const ins of standing(view.world, c, { health: view.health, sneaking: view.sneaking, boots: view.boots, dim: view.dim })) {
          if (ins.level === 'note' && !careful) continue
          if (!this.knows(ins)) { unknown.push(ins); continue }
          footing.push({ ...ins, cell: c })
          // Said once for each kind of danger, not at every ledge on the way down a mountain. (`reading` always has it.)
          push(this.think(`foot:${ins.id}:${ins.level}`, 'danger', ins.level === 'deadly' ? 4 : 3, `Careful: ${ins.text}.`, 30000))
        }
      }
      this.footing = footing.sort((a, b) => RANK[b.level] - RANK[a.level]).slice(0, 3)
      this.unknownNear = unknown
    }
    // 2. The place.
    if (view.scene) {
      const tier = this.tier()
      const area = view.cell || ''
      const found = readScene(view.scene.counts, { dim: view.dim, underground: view.scene.underground, biome: view.scene.biome, mobs: view.scene.mobs, own: view.scene.own })
      const scenes = []
      for (const s of found.slice(0, 2)) {
        const known = tier >= s.tier || this.learned.has(`scene:${s.kind}`)
        if (!known) {
          if (s.built || s.unknown) { scenes.push({ kind: s.kind, known: false, text: s.unknown || 'something built here that you have never seen the like of', so: [] }); push(this.think(`scene?:${s.kind}:${area}`, 'place', 3, `${cap(s.unknown || 'Something was built here, and you have no idea what it is')}.`, 1800000)) }
          continue
        }
        const so = s.so.filter(([t]) => tier >= t).map(([, text]) => text)
        scenes.push({ kind: s.kind, known: true, text: s.text, so })
        push(this.think(`scene:${s.kind}:${area}`, 'place', s.built ? 3 : 2, `This is ${s.text}.`, 1800000))
        // What follows comes to mind one thing at a time, while it carries on.
        const next = so.find((text) => !this.said.has(`so:${s.kind}:${text.slice(0, 24)}`))
        if (next) push(this.think(`so:${s.kind}:${next.slice(0, 24)}`, 'rule', 2, `${cap(next)}.`, 3600000))
      }
      this.scenes = scenes
    }
    // 3. The moment.
    if (view.moment) {
      const all = conditions(view.moment).filter((c) => this.knows(c))
      this.moment = all.sort((a, b) => b.weight - a.weight).slice(0, 4)
      for (const c of all) push(this.think(`now:${c.id}`, 'moment', c.weight, `${cap(c.text)}.`, c.every || 300000))
    }
    // 4. Chances.
    if (view.chance) {
      this.open = chances({ ...view.chance, tier: this.tier() }).slice(0, 3)
      for (const c of this.open.slice(0, 1)) push(this.think(`chance:${c.key}`, 'chance', c.weight, `${cap(c.text)}.`, 300000))
    }
    return fresh
  }

  /** What it makes of where it is, as short lines (most pressing first) for a decision or a reply. */
  reading (max = 6) {
    const out = []
    for (const f of this.footing) out.push(`${f.level === 'deadly' ? 'deadly' : 'careful'}: ${f.text}`)
    for (const s of this.scenes) out.push(s.known ? `this is ${s.text}` : s.text)
    for (const m of this.moment.filter((x) => x.weight >= 3)) out.push(m.text)
    for (const s of this.scenes) for (const text of s.so.slice(0, 2)) out.push(text)
    for (const c of this.open.slice(0, 1)) out.push(c.text)
    for (const m of this.moment.filter((x) => x.weight < 3).slice(0, 2)) out.push(m.text)
    return [...new Set(out)].slice(0, max)
  }

  /** The last thoughts, newest last. */
  recent (n = 5, maxAgeMs = 180000) { const now = this.now(); return this.stream.filter((t) => now - t.at <= maxAgeMs).slice(-n) }

  /**
   * The last look before breaking a block: what it knows will follow, and whether that stops it.
   * A careful player (one life, or simply cautious) stops at anything bad; the rest only at what kills.
   * @returns {{ stop: boolean, level: string|null, why: string, fix: string, known: Array, unknown: Array }}
   */
  beforeDig (world, pos, ctx = {}) {
    const all = ifBroken(world, pos, { ...ctx, hears: ctx.hears ?? this.tier() >= 3 })
    const known = all.filter((i) => this.knows(i)).sort((a, b) => RANK[b.level] - RANK[a.level])
    const unknown = all.filter((i) => !this.knows(i) && i.level !== 'note')
    const worst = known[0]
    const stop = Boolean(worst && (worst.level === 'deadly' || (worst.level === 'bad' && (this.careful() || worst.id === 'wrong_tool' || worst.id === 'no_drop'))))
    return { stop, level: worst?.level || null, why: worst?.text || '', fix: worst?.fix || '', known, unknown }
  }

  /** The same for putting something down or using something. */
  beforePlace (world, pos, item, ctx = {}) { return this.verdict(ifPlaced(world, pos, item, ctx)) }
  beforeUse (what, ctx = {}) { return this.verdict(ifUsed(what, ctx)) }

  verdict (all) {
    const known = all.filter((i) => this.knows(i)).sort((a, b) => RANK[b.level] - RANK[a.level])
    const unknown = all.filter((i) => !this.knows(i) && i.level !== 'note')
    const worst = known[0]
    const stop = Boolean(worst && (worst.level === 'deadly' || (worst.level === 'bad' && this.careful())))
    return { stop, level: worst?.level || null, why: worst?.text || '', fix: worst?.fix || '', known, unknown }
  }

  /**
   * It happened, and it hadn't seen it coming: now it knows. Called with the rules that were at work (the `unknown`
   * of a verdict once the thing was done, or what was around when it got hurt).
   */
  surprise (list = []) {
    const out = []
    for (const ins of list) {
      if (!ins?.id || this.learned.has(ins.id) || this.tier() >= (ins.tier ?? 0)) continue
      this.learned.add(ins.id)
      this.stats.learned++
      out.push(this.think(`learned:${ins.id}`, 'learned', 4, `So that is how that works: ${ins.text}.`, 0))
      try { this.onLearn(ins) } catch { /* saving is someone else's job */ }
    }
    return out.filter(Boolean)
  }

  /** Hurt just now: whatever was at work around it that it didn't understand, it understands now. */
  onHurt () { return this.surprise(this.unknownNear) }
}

const cap = (s) => { const t = String(s || ''); return t.charAt(0).toUpperCase() + t.slice(1) }

module.exports = {
  Mind, worldOf, fakeWorld, dropBelow, fallDamage, ifBroken, ifPlaced, ifUsed, standing, readScene, sceneOf, conditions, chances,
  SCENES, SCENE_BLOCKS, TOUCHY, EFFECTS, BIOMES, ORE_WORTH, takesOre, FALLS, NEEDS_FLOOR
}
