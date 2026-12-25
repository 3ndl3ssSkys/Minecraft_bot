'use strict'

/**
 * acquire.js — "get me <item>": the next concrete step toward having exactly that item.
 *
 * Mines the block that drops it (the exact kind asked for: cherry logs means cherry logs), gets a pickaxe first when
 * the block needs one, crafts it (making/collecting the ingredients first, only recipes it knows), smelts it (input,
 * fuel and a furnace first), or hunts the animal that drops it. Anything else (trading, bosses...) returns null and
 * the model decides.
 */

const { SMELTING, lootSources } = require('./knowledge')

/** Animal and monster drops it can hunt for (only mobs it would fight anyway: never pets or villagers). */
const MOB_DROPS = {
  beef: ['cow', 'mooshroom'], leather: ['cow', 'mooshroom'], porkchop: ['pig'], chicken: ['chicken'], feather: ['chicken'],
  mutton: ['sheep'], white_wool: ['sheep'], rabbit: ['rabbit'], rabbit_hide: ['rabbit'], cod: ['cod'], salmon: ['salmon'],
  string: ['spider', 'cave_spider'], spider_eye: ['spider'], bone: ['skeleton', 'stray', 'bogged', 'parched'], arrow: ['skeleton', 'stray', 'bogged', 'parched'], breeze_rod: ['breeze'],
  gunpowder: ['creeper'], rotten_flesh: ['zombie', 'husk', 'drowned'], ender_pearl: ['enderman'], slime_ball: ['slime']
}
const BURNS = { coal: 8, charcoal: 8, coal_block: 80, blaze_rod: 12, lava_bucket: 100, dried_kelp_block: 20 } // items cooked per piece
const FUEL = /^(coal|charcoal|coal_block|.*_log|.*_planks|.*_wood|.*_stem|stick|blaze_rod|lava_bucket|dried_kelp_block)$/

const TIER_ORDER = ['wooden', 'stone', 'copper', 'iron', 'golden', 'diamond', 'netherite']
const COMPRESSED = /_(block|nugget)$/

/**
 * @param {{ item: string, count: number, inv: object, near: object, registry: object, knows: (n: string) => boolean,
 *   mobs?: Array<{ id: number, name: string, distance?: number }>, depth?: number }} o
 * @returns {{ name: string, args: object, why: string }|{ unknown: string }|null}
 */
function nextAcquireStep (o) {
  const { item, count, inv, near, registry, knows } = o
  const depth = o.depth || 0
  const def = registry.itemsByName[item]
  if (!def || depth > 4) return null
  const have = inv[item] || 0
  if (have >= count) return null
  const need = count - have
  const recipes = registry.recipes[def.id] || []
  const blocks = registry.blocksArray.filter((b) => Array.isArray(b.drops) && b.drops.includes(def.id))
  // The loot tables know a few more (seeds from short grass, which the block list leaves out).
  for (const n of lootSources(registry, item)) { const b = registry.blocksByName[n]; if (b && !blocks.includes(b)) blocks.push(b) }
  // Berries come off the bush (the data lists no drop for it): breaking a grown bush leaves them on the ground.
  if (item === 'sweet_berries' && registry.blocksByName.sweet_berry_bush && !blocks.includes(registry.blocksByName.sweet_berry_bush)) blocks.push(registry.blocksByName.sweet_berry_bush)
  // A block that drops it but isn't just its placed form: a torch on a wall, a potted flower, a wall sign are
  // someone's things, not a source (it once planned to "mine a wall_torch for a torch").
  const placed = (b) => b.name === item || b.name.replace(/(^|_)wall_/, '$1') === item || /^potted_/.test(b.name) || /_candle_cake$|^candle_cake$/.test(b.name)
  // Crafted blocks (a campfire, a furnace, a chest) are someone's things too: never a source while there's another
  // way to get it (crafting, smelting, an animal). It once planned to break a campfire for charcoal.
  const crafted = (b) => (registry.recipes[registry.itemsByName[b.name]?.id] || []).length > 0
  const otherWay = recipes.length > 0 || Boolean(SMELTING[item]) || Boolean(MOB_DROPS[item])
  // (An ender chest drops obsidian. Nobody gets obsidian that way.)
  // Nor is a field or a path (they drop dirt): someone tilled that.
  const worked = (b) => /^(farmland|grass_path|dirt_path)$/.test(b.name)
  const naturalBlocks = blocks.filter((b) => !placed(b) && !crafted(b) && !worked(b))
  const preferCraft = recipes.length > 0 && blocks.every((b) => placed(b) || crafted(b))

  // 0. An animal that drops it right here: that's how a player gets it (wool from the sheep, not from string).
  const kinds0 = MOB_DROPS[item]
  const prey0 = kinds0 && (o.mobs || []).filter((m) => kinds0.includes(m.name)).sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0]
  if (prey0 && !naturalBlocks.length) {
    if (/_wool$/.test(item) && inv.shears > 0) return { name: 'useItem', args: { itemName: 'shears', target: String(prey0.id) }, why: `shearing a sheep for ${item}`, then: 'collectDrops' }
    return { name: 'attackTarget', args: { entityId: prey0.id, maxSeconds: 20 }, why: `hunting a ${prey0.name} for ${item}`, then: 'collectDrops' }
  }

  // 0b. Craftable from what it carries already (sticks from its planks, not from a dead bush): craft it.
  // Can this recipe be made from what it carries, the way craftItem does it: planks from logs of that wood, sticks
  // from any planks or logs? Played through on a copy of the pockets, so the same wood is never counted twice and
  // planks of two woods don't add up to one recipe (the game would mix them; the crafting code can't).
  const ingredientsHeld = (r) => {
    const flat = (r.ingredients || r.inShape.flat()).filter((x) => x != null && x !== -1)
    const crafts = Math.ceil(need / r.result.count)
    const ing = {}
    for (const x of flat) { const n = registry.items[x.id ?? x]?.name; ing[n] = (ing[n] || 0) + crafts }
    const have = { ...inv }
    const logOf = (planks) => [planks.replace(/_planks$/, '_log'), planks.replace(/_planks$/, '_stem')].find((n) => have[n] > 0)
    for (const [n, q] of Object.entries(ing)) {
      if (!/_planks$/.test(n)) continue
      while ((have[n] || 0) < q && logOf(n)) { have[logOf(n)]--; have[n] = (have[n] || 0) + 4 }
      if ((have[n] || 0) < q) return false
      have[n] -= q
    }
    for (const [n, q] of Object.entries(ing)) {
      if (/_planks$/.test(n)) continue
      if (n === 'stick') {
        while ((have.stick || 0) < q) {
          const pl = Object.keys(have).find((k) => /_planks$/.test(k) && have[k] >= 2)
          if (pl) { have[pl] -= 2; have.stick = (have.stick || 0) + 4; continue }
          const log = Object.keys(have).find((k) => /(_log|_stem)$/.test(k) && !k.startsWith('stripped_') && have[k] > 0)
          if (!log) return false
          have[log]--
          const k = log.replace(/(_log|_stem)$/, '_planks')
          have[k] = (have[k] || 0) + 4
        }
      }
      if ((have[n] || 0) < q) return false
      have[n] -= q
    }
    return true
  }
  if (recipes.length && knows(item) && recipes.some(ingredientsHeld)) return { name: 'craftItem', args: { itemName: item, count: Math.ceil(need / (recipes.find(ingredientsHeld).result.count || 1)) }, why: `crafting ${item}` }
  // 0c. Mostly an animal's (wool, leather, feathers, meat) and none in sight: go and find one, rather than craft
  // a substitute out of something even harder to get (wool from string).
  if (kinds0 && !naturalBlocks.length && !prey0 && !/^string$/.test(item)) return { name: 'explore', args: { distance: 40 }, why: `looking for a ${kinds0[0]} (for ${item})`, seeks: kinds0[0] }

  // 1. Mine it (when it is not simply a craftable block).
  // Otherwise the block of the same name itself (sand, a log, gravel), but never a wall/pot variant or a crafted block.
  const variant = (b) => b.name !== item && placed(b)
  const mineable = naturalBlocks.length ? naturalBlocks : (preferCraft ? [] : blocks.filter((b) => !variant(b) && !(otherWay && crafted(b))))
  if (mineable.length) {
    const b = mineable.find((x) => near[x.name]) || mineable.find((x) => x.name === item) || mineable[0]
    if (b.harvestTools && Object.keys(b.harvestTools).length) {
      const ids = Object.keys(b.harvestTools).map(Number)
      const holds = Object.entries(inv).some(([n, c]) => c > 0 && ids.includes(registry.itemsByName[n]?.id))
      if (!holds) {
        const names = ids.map((i) => registry.items[i]?.name).filter(Boolean)
        const cheapest = TIER_ORDER.map((t) => names.find((n) => n.startsWith(`${t}_`))).find(Boolean) || names[0]
        const sub = nextAcquireStep({ ...o, item: cheapest, count: 1, depth: depth + 1 })
        return sub && !sub.unknown ? { ...sub, why: `${sub.why} (needed to get ${item})` } : sub
      }
    }
    return { name: 'mineBlock', args: { blockType: b.name, count: Math.min(16, need), maxDistance: 48, exact: true }, why: `mining ${b.name} for ${item}` }
  }

  // 2. Craft it (unless the only recipes go through blocks/nuggets of it and it can be smelted: iron ingots).
  const ingredientsOf = (r) => (r.ingredients || r.inShape.flat()).filter((x) => x != null && x !== -1).map((x) => registry.items[x]?.name)
  const viaCompressed = (r) => ingredientsOf(r).some((n) => COMPRESSED.test(n || '') && !(inv[n] > 0))
  const craftable = recipes.length && !(SMELTING[item] && recipes.every(viaCompressed))
  if (craftable) {
    if (!knows(item)) return { unknown: item }
    let best = null
    for (const r of recipes) {
      const ing = {}
      const flat = r.ingredients || r.inShape.flat().filter((x) => x != null && x !== -1)
      for (const x of flat) { const n = registry.items[x].name; ing[n] = (ing[n] || 0) + 1 }
      if (Object.keys(ing).some((n) => COMPRESSED.test(n) && !(inv[n] > 0))) continue // not via 9 ingots in a block and back
      const crafts = Math.ceil(need / r.result.count)
      const missing = Object.entries(ing).map(([n, q]) => [n, q * crafts - (inv[n] || 0)]).filter(([, m]) => m > 0)
      // What's missing, weighed by how hard it is to get:
      //   planks and sticks are nearly free with wood in the pockets;
      //   the same kind of thing it's making (re-dyeing a bed it doesn't have) is the wrong recipe altogether;
      //   among equals, the ordinary material (cobblestone) beats the exotic variant (blackstone, deepslate...).
      const woodEq = Object.entries(inv).reduce((a, [k, c]) => a + (/_log$/.test(k) ? c * 4 : /_planks$/.test(k) ? c : 0), 0)
      const kind = (n) => (n.match(/_(bed|wool|carpet|banner|concrete_powder|concrete|terracotta|glass|glass_pane|candle|shulker_box)$/) || [])[1]
      // Coal with none in sight means digging for it; charcoal only needs the logs it carries and a furnace.
      const coalSeen = Boolean(near.coal_ore || near.deepslate_coal_ore)
      const logsHeld = Object.entries(inv).reduce((a, [k, c]) => a + (/_log$/.test(k) ? c : 0), 0)
      const weight = (n, m) => ((/_planks$/.test(n) || n === 'stick') && woodEq >= m ? 0.2 : kind(n) && kind(n) === kind(item) ? 10 : /_dye$/.test(n) ? 2 : n === 'coal' && !coalSeen ? 1.6 : n === 'charcoal' ? (logsHeld >= m ? 1.2 : 2) : 1)
      const total = missing.reduce((a, [n, m]) => a + m * weight(n, m), 0) + (Object.keys(ing).some((n) => /deepslate|blackstone|crimson|warped|mangrove|cherry|bamboo|pale/.test(n)) ? 0.5 : 0)
      if (!best || total < best.total) best = { r, ing, crafts, missing, total }
    }
    if (!best) return null
    let wood = 0 // planks short, in planks
    for (const [n, m] of best.missing) {
      if (/_planks$/.test(n)) { wood += m; continue }
      if (n === 'stick') { wood += Math.ceil(m / 4) * 2; continue }
      return nextAcquireStep({ ...o, item: n, count: (inv[n] || 0) + m, depth: depth + 1 })
    }
    // Only wood is short. craftItem makes planks and sticks itself, if the wood is there (of one kind for planks:
    // a few oak and a few birch planks don't make a shield here): otherwise more logs first.
    if (wood > 0 && !recipes.some(ingredientsHeld)) return { name: 'mineBlock', args: { blockType: 'log', count: Math.min(8, Math.ceil(wood / 4) + 1), maxDistance: 48 }, why: `wood for ${item}` }
    return { name: 'craftItem', args: { itemName: item, count: best.crafts }, why: `crafting ${item}` }
  }

  // 3. Smelt it (ores → ingots, raw meat → cooked, logs → charcoal, sand → glass...).
  const sources = SMELTING[item]
  if (sources) {
    const inputs = sources.flatMap((x) => x === 'any log' ? Object.keys(inv).filter((n) => /_log$/.test(n)).concat(['oak_log']) : [x])
      .filter((n) => registry.itemsByName[n])
    const input = inputs.find((n) => (inv[n] || 0) >= need) || inputs.find((n) => inv[n] > 0) || inputs[0]
    if (!input) return null
    if ((inv[input] || 0) < need) {
      const sub = nextAcquireStep({ ...o, item: input, count: need, depth: depth + 1 })
      // forSmelt: more of this is wanted for the furnace (obtainMove looks in the furnace first when one is still cooking).
      return sub && !sub.unknown ? { ...sub, why: `${sub.why} (to smelt into ${item})`, forSmelt: sub.forSmelt || input, smeltCount: sub.smeltCount || need } : sub
    }
    if (!near.furnace && !near.smoker && !near.blast_furnace && !(inv.furnace > 0)) {
      const sub = nextAcquireStep({ ...o, item: 'furnace', count: 1, depth: depth + 1 })
      return sub && !sub.unknown ? { ...sub, why: `${sub.why} (a furnace to make ${item})` } : sub
    }
    // Enough to burn for all of it (two sticks cook one item): else the fire dies halfway.
    const burns = Object.entries(inv).reduce((s, [n, c]) => s + (FUEL.test(n) ? Math.max(0, c - (n === input ? need : 0)) * (BURNS[n] || (n === 'stick' ? 0.5 : 1.5)) : 0), 0)
    if (burns < need) return { name: 'mineBlock', args: { blockType: near.coal_ore ? 'coal_ore' : 'log', count: near.coal_ore ? 3 : Math.max(3, Math.min(8, Math.ceil((need - burns) / 1.5))), maxDistance: 48 }, why: `fuel to smelt ${item}` }
    return { name: 'smeltItem', args: { itemName: input, count: need, waitSeconds: Math.min(60, 10 * need + 3) }, why: `smelting ${input} into ${item}` }
  }

  // 4. Hunt the animal that drops it.
  const kinds = MOB_DROPS[item]
  if (kinds) {
    const prey = (o.mobs || []).filter((m) => kinds.includes(m.name)).sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0]
    if (prey && /_wool$/.test(item) && inv.shears > 0) return { name: 'useItem', args: { itemName: 'shears', target: String(prey.id) }, why: `shearing a sheep for ${item}`, then: 'collectDrops' }
    if (prey) return { name: 'attackTarget', args: { entityId: prey.id, maxSeconds: 20 }, why: `hunting a ${prey.name} for ${item}`, then: 'collectDrops' }
    return { name: 'explore', args: { distance: 40 }, why: `looking for a ${kinds[0]} (for ${item})`, seeks: kinds[0] }
  }
  return null
}

/** Meat it can cook, best first: [cooked, animal, raw]. */
const MEATS = [['cooked_beef', 'cow', 'beef'], ['cooked_porkchop', 'pig', 'porkchop'], ['cooked_mutton', 'sheep', 'mutton'], ['cooked_chicken', 'chicken', 'chicken'], ['cooked_rabbit', 'rabbit', 'rabbit']]
const BAD_FOOD = /^(rotten_flesh|spider_eye|poisonous_potato|pufferfish)$/

/**
 * "Get food": what to go for right now. Raw meat it already carries gets cooked first, then the best animal in
 * sight, then berries or melons growing here. With nothing around: beef, which means a look around for cows.
 */
function foodTarget (mobs = [], { near = {}, inv = {} } = {}) {
  const carried = MEATS.find(([, , raw]) => inv[raw] > 0)
  if (carried) return carried[0]
  const seen = new Set((mobs || []).map((m) => m.name))
  const animal = MEATS.find(([, mob]) => seen.has(mob))
  if (animal) return animal[0]
  if (near.sweet_berry_bush) return 'sweet_berries'
  if (near.melon) return 'melon_slice'
  return MEATS[0][0]
}

/** Food that's ready to eat (raw meat isn't: it still goes through the furnace). */
function readyFood (inv, registry) {
  const raw = new Set(MEATS.map((m) => m[2]))
  return Object.entries(inv).filter(([n, c]) => c > 0 && registry.foodsByName?.[n] && !raw.has(n) && !BAD_FOOD.test(n)).reduce((a, [, c]) => a + c, 0)
}

/** "A bed": a colour it has three wool of, else white (most sheep are). */
function bedTarget (inv) {
  const wool = Object.entries(inv).filter(([n, c]) => /_wool$/.test(n) && c >= 3).sort((a, b) => b[1] - a[1])[0]
  return wool ? wool[0].replace(/_wool$/, '_bed') : 'white_bed'
}

/**
 * Things that lie under the ground. With none in sight a player digs for them; walking the surface hoping to see
 * some is how the bot used to spend its first hour.
 */
const DIG = [
  [/^(stone|cobblestone|deepslate|cobbled_deepslate)$/, 'stone'],
  [/^(deepslate_)?coal_ore$/, 'coal'], [/^(deepslate_)?iron_ore$/, 'iron'], [/^(deepslate_)?copper_ore$/, 'copper'],
  [/^(deepslate_)?gold_ore$/, 'gold'], [/^(deepslate_)?redstone_ore$/, 'redstone'], [/^(deepslate_)?lapis_ore$/, 'lapis'],
  [/^(deepslate_)?diamond_ore$/, 'diamond'], [/^(deepslate_)?emerald_ore$/, 'emerald']
]
function digFor (blockType) {
  const hit = DIG.find(([re]) => re.test(String(blockType || '')))
  return hit ? hit[1] : null
}

/** A new job of getting something. "food" and "bed" stay open: what exactly is decided step by step. */
function newJob (item, count = 1, { anyWood = false, now = Date.now() } = {}) {
  const flex = item === 'food' ? 'food' : item === 'bed' ? 'bed' : null
  return { item, flex, count, anyWood, fails: 0, explores: 0, looks: 0, digs: 0, steps: 0, at: now, then: null, smelt: null }
}

/** How much of what the job is after it has. */
function haveOf (o, inv, registry, worn = []) {
  // What it has put on counts: armor and the shield leave the pockets the moment they're worn.
  const on = worn.filter((n) => n === o.item).length
  if (on && !o.flex && !o.anyWood) return (inv[o.item] || 0) + on
  if (o.anyWood) return Object.entries(inv).filter(([n]) => /(_log|_stem)$/.test(n) && !n.startsWith('stripped_')).reduce((a, [, c]) => a + c, 0)
  if (o.flex === 'food') return readyFood(inv, registry)
  if (o.flex === 'bed') return Object.entries(inv).filter(([n]) => /_bed$/.test(n)).reduce((a, [, c]) => a + c, 0)
  return inv[o.item] || 0
}

/**
 * The next move of a job (Brain.obtainStep runs it; scripts/progress-sim.js plays it on a made-up world).
 * @param {object} o  the job (newJob); onResult keeps its counters
 * @param {{ inv: object, near: object, registry: object, knows: Function, mobs?: Array, can?: (action: string) => boolean,
 *   goBack?: (name: string) => object|null, underground?: boolean, worn?: string[] (item names it has on), now?: number }} c
 * @returns {{ stop: string, ok?: boolean }|{ unknown: string }|{ step: { name, args, why, then? } }}
 */
/**
 * Wood to take down a mine, while there are trees to take it from: enough for sticks, a crafting table and a little
 * to burn (two logs' worth). Once per job. Trees in sight are chopped; from knowledge 4 it also walks back to trees
 * it remembers. Null when it carries enough or there is none to be had.
 */
function woodBefore (o, c) {
  if (o.wooded) return null
  const inv = c.inv || {}
  const sum = (re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, n]) => a + (Number(n) || 0), 0)
  const worth = sum(/_(log|stem|wood|hyphae)$/) * 4 + sum(/_planks$/) + (inv.stick || 0) / 2 + (inv.crafting_table ? 4 : 0) + ((inv.coal || 0) + (inv.charcoal || 0) > 0 ? 2 : 0)
  if (worth >= 8) return null
  const tree = Object.keys(c.near || {}).find((n) => /_(log|stem)$/.test(n) && !/^stripped_/.test(n))
  if (tree) {
    o.wooded = true
    return { name: 'mineBlock', args: { blockType: tree, count: Math.max(1, Math.ceil((8 - worth) / 4)) }, why: 'wood for sticks, a table and the furnace before going down: there are no trees underground' }
  }
  if ((c.tier ?? 0) >= 4 && !o.woodTrip && (o.digs || 0) <= 1) { // from the top, not back up from the bottom of the mine
    o.woodTrip = true
    const back = c.goBack?.('oak_log')
    if (back) return { ...back, why: 'back to the trees for wood before going down' }
  }
  return null
}

// Lives or grows up in the open, never in the rock around a mine.
const ABOVE = /^(sheep|cow|mooshroom|pig|chicken|rabbit|horse|donkey|wolf|cat|bee)$|^logs?$|_(log|stem|leaves|sapling|wool|bed|tulip|bush|orchid|daisy)$|^(red_)?sand$|^(clay|sugar_cane|cactus|pumpkin|melon|wheat|carrots|potatoes|beetroots|short_grass|tall_grass|grass|fern|bamboo|vine|dandelion|poppy|allium|cornflower|lily_of_the_valley|sunflower|beef|porkchop|mutton|leather|feather|egg|trees|a village|cows|pigs|chickens|animals|pumpkins|melons|sugar cane|horses|wolves)$/

/**
 * About to look around for sheep or trees at the bottom of a mine: up first (the way it came), then look. At most
 * twice per job: a way up it can't find is no reason to look nowhere at all.
 */
function upFirst (job, step, underground) {
  if (!underground || step?.name !== 'explore' || !ABOVE.test(String(step.seeks || '')) || (job.ups || 0) >= 2) return step
  job.ups = (job.ups || 0) + 1
  return { name: 'goBackTo', args: { place: 'surface' }, why: `${step.why}: not down here, so up first` }
}

function obtainMove (o, c) {
  const move = nextMove(o, c)
  if (!move.step || !c.underground || c.can?.('goBackTo') === false) return move
  const step = upFirst(o, move.step, c.underground)
  if (step === move.step) return move
  o.explores = Math.max(0, o.explores - 1) // it hasn't looked anywhere yet
  return { step }
}

function nextMove (o, c) {
  const { inv, registry } = c
  const now = c.now ?? Date.now()
  const can = c.can || (() => true)
  if (o.flex === 'food') o.item = foodTarget(c.mobs, { near: c.near, inv })
  if (o.flex === 'bed') o.item = bedTarget(inv)
  const what = o.flex || o.item
  const have = haveOf(o, inv, registry, c.worn || [])
  if (have >= o.count) return { stop: `You got what you set out to get: ${have} ${what}.`, ok: true }
  if (o.steps >= 80 || now - o.at > 25 * 60000) return { stop: `You gave up on getting ${what} for now: it was taking too long.` }
  if (o.then) { const name = o.then; o.then = null; return { step: { name, args: { radius: 10 }, why: 'picking up what dropped' } } }
  const pend = o.pending
  // None in sight, and it's something that lies under the ground: back to where it saw some, else dig for it.
  const ore = pend?.name === 'mineBlock' && o.lastCode === 'NOT_FOUND' ? digFor(pend.args?.blockType) : null
  if (o.fails >= 1 && ore && can('stripMine')) {
    o.fails = 0
    const back = c.goBack?.(pend.args.blockType)
    if (back) return { step: back }
    // Someone new to the game doesn't know that ore is under their feet wherever they stand: they go looking for
    // some to be seen (a cliff, a cave mouth) before it occurs to them to dig. Stone is another matter.
    const looks = ore === 'stone' ? 0 : [3, 2][c.tier ?? 7] || 0
    if ((o.oreLooks || 0) < looks) {
      o.oreLooks = (o.oreLooks || 0) + 1
      return { step: { name: 'explore', args: { distance: 40 }, why: `looking for ${ore} ore showing somewhere (a cliff, a cave)` } }
    }
    // The last dig came out in a cave, with drops on every side: ore shows in cave walls, so it looks round there first.
    if (o.cave && can('explore') && (o.caves || 0) < 5) {
      o.cave = false
      o.caves = (o.caves || 0) + 1
      return { step: { name: 'explore', args: { distance: 24 }, why: `a cave: looking round it for ${ore}` } }
    }
    if (++o.digs > 6) return { stop: `You dug for ${ore} for a long while and found none.` }
    // Someone who has been down a mine before takes wood along: sticks, a table and something to burn are all up here.
    const wood = ore !== 'stone' && (c.tier ?? 0) >= 3 ? woodBefore(o, c) : null
    if (wood) { o.digs--; return { step: wood } }
    // An ore dig ends when it has what the job needs (stripMine's count), not when its minutes run out.
    const args = ore === 'stone'
      ? { ore, count: Math.max(4, Math.min(16, Number(pend.args.count) || 8)), minutes: 2 }
      : { ore, minutes: (c.tier ?? 0) >= 4 ? 3 : 2, count: Math.max(1, Math.min(32, Number(pend.args.count) || 3)) }
    return { step: { name: 'stripMine', args, why: ore === 'stone' ? 'no stone in sight: digging down to it' : `no ${ore} ore in sight: digging down for some` } }
  }
  // None in sight: looking a second time from the same spot finds no more.
  const none = o.lastCode === 'NOT_FOUND' && pend?.name === 'mineBlock'
  if (o.fails >= (none ? 1 : 2)) {
    o.fails = 0
    // The crafting itself went wrong twice: another place won't help with that.
    if (o.lastCode === 'CRAFT_FAILED') return { stop: `You couldn't make ${what} just now: ${o.lastError}` }
    // Like a player: first back to where it saw some (the forest it walked past), then a look somewhere new.
    const back = c.goBack?.(pend?.args?.blockType || o.item)
    if (back) return { step: back }
    if (++o.explores > (none ? 5 : 3)) return { stop: `You couldn't get ${what}: ${o.lastError || 'nothing worked'}.` }
    return { step: { name: 'explore', args: { distance: 40 }, why: `looking somewhere else (for ${what})`, seeks: pend?.args?.blockType || o.item } }
  }
  const count = o.flex ? (inv[o.item] || 0) + (o.count - have) : o.count
  const step = nextAcquireStep({ item: o.item, count, inv, near: c.near, registry, knows: c.knows, mobs: c.mobs })
  // Some of it lies in a chest it knows and may take from: walking there beats digging up more.
  const chest = c.chest && can('takeItems') && (o.chests || []).length < 5 ? c.chest(inStore(o, step, count - (inv[o.item] || 0), c), (o.chests ||= [])) : null
  if (chest) return { step: chest }
  if (!step) return { stop: `You don't know how to get ${what} by yourself.` }
  if (step.unknown) return { unknown: step.unknown }
  // About to fetch more of what it just put in a furnace: what's still cooking there comes first (one look per load).
  // Only then: this used to fire for any job with a smelting step in it, and sent the bot back to an empty furnace.
  if (o.smelt && !o.smelt.looked && now - o.smelt.at < 180000 && step.forSmelt === o.smelt.input) {
    o.smelt.looked = true
    return { step: { name: 'smeltItem', args: { itemName: o.smelt.input, count: step.smeltCount || 1, waitSeconds: 30 }, why: `collecting what's in the furnace (${o.smelt.input.replace(/_/g, ' ')})` } }
  }
  // A look around for an animal that isn't here can go on all day: after five in a row, leave it for later.
  if (step.name === 'explore') {
    if (++o.looks > 5) return { stop: `You looked all over and found nothing to get ${what} from around here.` }
  } else o.looks = 0
  return { step }
}

/**
 * What to look for in chests before a step: the thing itself, or what the step is after (iron ingots or raw iron before
 * mining iron ore). [{ want(item), count, far }]: far = how long a walk it is worth. Nothing for a step it can do on
 * the spot (crafting from its pockets, a tree right here).
 */
function inStore (o, step, missing, c) {
  const list = []
  const near = c.near || {}
  const seen = (b) => near[b] || (b === 'log' && Object.keys(near).some((n) => /_(log|stem)$/.test(n)))
  const here = step && (step.name === 'craftItem' || step.name === 'smeltItem' || (step.name === 'mineBlock' && seen(step.args?.blockType)))
  if (o.flex !== 'food' && o.flex !== 'bed') list.push({ want: (n) => n === o.item, count: Math.max(1, missing), far: step?.name === 'craftItem' ? 24 : here ? 32 : 128 })
  if (o.flex === 'food') list.push({ want: (n) => READY_FOOD.test(n), count: Math.max(1, o.count), far: 128 })
  if (here || !step) return list
  const name = String(step.args?.blockType || step.args?.ore || '')
  const count = Math.max(1, Number(step.args?.count) || 1)
  const metal = name.match(/(iron|gold|copper)(_ore)?$/)?.[1]
  if (metal) list.push({ want: (n) => n === `${metal}_ingot`, count, far: 128 }, { want: (n) => n === `raw_${metal}`, count, far: 128 })
  else if (/(^|_)(log|stem|wood)$/.test(name)) list.push({ want: (n) => /_(log|stem)$/.test(n), count, far: 96 }, { want: (n) => /_planks$/.test(n), count: count * 4, far: 96 })
  else if (/_ore$/.test(name)) list.push({ want: (n) => n === { lapis: 'lapis_lazuli' }[name.replace(/^deepslate_|_ore$/g, '')] || n === name.replace(/^deepslate_|_ore$/g, ''), count, far: 128 })
  else if (/^(stone|cobblestone)$/.test(name)) list.push({ want: (n) => n === 'cobblestone', count, far: 48 })
  else if (name) list.push({ want: (n) => n === name, count, far: 96 })
  return list
}
const READY_FOOD = /^(cooked_\w+|bread|baked_potato|apple|carrot|golden_carrot|melon_slice|sweet_berries|cookie|pumpkin_pie)$/

/** How a step of the job went. */
function obtainResult (o, action, result, now = Date.now()) {
  if (result.ok) {
    o.fails = 0
    o.lastCode = null
    if (o.pending?.then) o.then = o.pending.then
    if (action.name === 'stripMine') o.cave = /open drops all around/.test(result.message || '')
    if (action.name === 'smeltItem') o.smelt = { input: action.args.itemName, at: now }
  } else if (action.name === 'takeItems' && result.code !== 'ABORTED') {
    // That chest was a dead end; getting it the ordinary way hasn't failed yet.
    o.lastError = result.message
  } else if (result.code !== 'ABORTED') {
    o.fails++
    o.lastError = result.message
    o.lastCode = result.code
  }
}

module.exports = { nextAcquireStep, foodTarget, bedTarget, readyFood, digFor, newJob, haveOf, obtainMove, obtainResult, woodBefore, upFirst, MOB_DROPS, MEATS }
