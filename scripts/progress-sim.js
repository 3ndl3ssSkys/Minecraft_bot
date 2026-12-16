'use strict'

/**
 * scripts/progress-sim.js — how far does the bot's own planning get, and where does it get stuck?
 *
 * Plays the planning code (the strategy.js menu, the acquire.js jobs, the basics.js ladder) on a made-up world,
 * with no server and no model, and times the milestones of a survival start: wooden pickaxe ... diamond pickaxe.
 * The "model" is a chooser over the menu: `first` always takes the top option, `noisy` takes a random one three
 * times in ten (a small model on a bad day).
 *
 *   npm run progress                         every knowledge level, every kind of country, 20 worlds each
 *   npm run progress -- --tier 4 --biome plains --seeds 50 --minutes 240 --chooser noisy --verbose
 *   npm run progress -- --table "iron pickaxe"      (one line per knowledge level; --recipes known leaves recipe knowledge out)
 *
 * The world is areas the size of what it can see. Each has what its kind of country usually shows (trees, bare
 * stone, ore in a cliff, animals) and runs out as it is used; `explore` walks to the next one. Under the ground
 * (`stripMine`) there is always stone, and ore by chance. Recipes, drops and tools are the game's own data. What
 * it does not have: monsters, falls, pathfinding, a server. It finds planning that stalls, not bodies that do.
 */

const { options } = require('../strategy')
const { newJob, obtainMove, obtainResult, foodTarget, bedTarget } = require('../acquire')
const { Autopilot } = require('../basics')
const { SMELTING } = require('../knowledge')
const { NEEDS, DEPTHS, mineDepth } = require('../skills')
const { materialRank, MATERIAL_RANK } = require('../util')
const mining = require('../mining')
const { SIMPLE: KNOWN_BASIC, MEDIOCRE: KNOWN_TOOLS } = require('../recipes')
const prep = require('../prep')

const BIOMES = {
  forest: { log: 1, stone: 0.25, coal_ore: 0.12, iron_ore: 0.04, cow: 0.3, sheep: 0.3, pig: 0.35, chicken: 0.3, short_grass: 0.9, sand: 0.15, gravel: 0.2, sweet_berry_bush: 0.04 },
  plains: { log: 0.35, stone: 0.08, coal_ore: 0.03, iron_ore: 0.01, cow: 0.5, sheep: 0.5, pig: 0.4, chicken: 0.4, short_grass: 1, sand: 0.1, gravel: 0.1 },
  hills: { log: 0.6, stone: 1, coal_ore: 0.7, iron_ore: 0.3, copper_ore: 0.3, cow: 0.15, sheep: 0.3, pig: 0.1, chicken: 0.1, short_grass: 0.5, gravel: 0.4 },
  taiga: { log: 1, stone: 0.3, coal_ore: 0.15, iron_ore: 0.05, cow: 0.05, sheep: 0.2, pig: 0.1, chicken: 0.15, short_grass: 0.4, sweet_berry_bush: 0.6, gravel: 0.2 },
  desert: { log: 0.04, stone: 0.3, coal_ore: 0.1, iron_ore: 0.04, cow: 0, sheep: 0, pig: 0, chicken: 0, rabbit: 0.2, short_grass: 0, sand: 1 }
}
const WOODS = { forest: ['oak_log', 'birch_log'], plains: ['oak_log'], hills: ['spruce_log', 'oak_log'], taiga: ['spruce_log'], desert: ['acacia_log'] }
const AMOUNT = { log: [8, 40], stone: [30, 200], coal_ore: [3, 12], iron_ore: [2, 6], copper_ore: [4, 10], short_grass: [10, 40], sand: [20, 100], gravel: [8, 30], sweet_berry_bush: [3, 8] }
const HERD = { cow: [2, 4], sheep: [2, 4], pig: [2, 4], chicken: [2, 5], rabbit: [1, 3] }
const LOOT = { cow: { beef: [1, 3], leather: [0, 2] }, sheep: { mutton: [1, 2] }, pig: { porkchop: [1, 3] }, chicken: { chicken: [1, 1], feather: [0, 2] }, rabbit: { rabbit: [0, 1], rabbit_hide: [0, 1] } }
/** Under the ground: the chance one stretch of tunnel turns the ore up, and how much. */
const VEINS = { coal: [0.8, 'coal', 4, 9], iron: [0.75, 'raw_iron', 3, 6], copper: [0.7, 'raw_copper', 6, 14], gold: [0.35, 'raw_gold', 2, 4], redstone: [0.6, 'redstone', 8, 16], lapis: [0.35, 'lapis_lazuli', 4, 8], diamond: [0.4, 'diamond', 1, 4], emerald: [0.1, 'emerald', 1, 1] }
const FUEL = { coal: 8, charcoal: 8, coal_block: 80, stick: 0.5 }
const MILESTONES = [
  ['wooden pickaxe', (w) => w.pick() >= 0], ['stone pickaxe', (w) => w.pick() >= 1], ['sword', (w) => w.has(/_sword$/)],
  ['6 food', (w) => w.foodReady() >= 6], ['bed', (w) => w.has(/_bed$/) || w.bedKnown], ['iron pickaxe', (w) => w.pick() >= 2],
  ['16 torches', (w) => (w.inv.torch || 0) >= 16 || w.torched], ['iron sword', (w) => w.has(/^(iron|diamond)_sword$/)], ['shield', (w) => w.has(/^shield$/) || w.equipped.offHand === 'shield'],
  ['iron armor', (w) => ['head', 'torso', 'legs', 'feet'].every((s) => w.equipped[s])], ['bucket', (w) => w.has(/bucket$/)],
  ['diamonds', (w) => (w.inv.diamond || 0) >= 3 || w.pick() >= 4], ['diamond pickaxe', (w) => w.pick() >= 4]
]

function rng (seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

class World {
  constructor ({ registry, biome = 'forest', seed = 1, tier = 4 }) {
    this.registry = registry
    this.biome = biome
    this.tier = tier
    this.rnd = rng(seed)
    this.inv = {}
    this.equipped = {}
    this.clock = 0 // seconds
    this.dayStart = 1000 // ticks
    this.food = 20
    this.hungerAt = 0
    this.under = false
    this.mine = null // { startY, ore }
    this.bedKnown = false
    this.homeKnown = false
    this.farm = null
    this.torched = false
    this.ground = {}
    this.nextId = 1
    this.areas = 0
    this.counts = {}
    this.newArea()
  }

  int (a, b) { return a + Math.floor(this.rnd() * (b - a + 1)) }
  has (re) { return Object.keys(this.inv).some((n) => re.test(n) && this.inv[n] > 0) }
  pick () { return Math.max(-1, ...Object.keys(this.inv).filter((n) => n.endsWith('_pickaxe') && this.inv[n] > 0).map((n) => materialRank(n))) }
  give (name, n) { if (n > 0) this.inv[name] = (this.inv[name] || 0) + n }
  take (name, n) { this.inv[name] -= n; if (this.inv[name] <= 0) delete this.inv[name] }
  timeOfDay () { return Math.floor(this.dayStart + this.clock * 20) % 24000 }
  foodReady () { return Object.entries(this.inv).filter(([n]) => this.registry.foodsByName[n] && !/^(beef|porkchop|mutton|chicken|rabbit|cod|salmon|potato|rotten_flesh|spider_eye|poisonous_potato|pufferfish)$/.test(n)).reduce((a, [, c]) => a + c, 0) }

  newArea () {
    const b = BIOMES[this.biome]
    this.areas++
    this.under = false
    this.mine = null
    this.blocks = {}
    this.herd = []
    for (const [name, p] of Object.entries(b)) {
      // The first place it stands always has what this country is made of (a forest has trees).
      if (this.rnd() >= p && !(this.areas === 1 && p >= 0.9)) continue
      if (HERD[name]) { for (let i = this.int(...HERD[name]); i > 0; i--) this.herd.push({ id: this.nextId++, name, distance: this.int(4, 30) }) } else if (name === 'log') { const kind = WOODS[this.biome][this.int(0, WOODS[this.biome].length - 1)]; this.blocks[kind] = this.int(...AMOUNT.log) } else this.blocks[name] = this.int(...(AMOUNT[name] || [5, 20]))
    }
    this.placed = {}
  }

  near () {
    const out = { grass_block: { distance: 2 }, dirt: { distance: 2 } }
    if (this.under) for (const n of ['stone', 'cobblestone']) out[n] = { distance: 2 }
    for (const [n, c] of Object.entries(this.blocks)) if (c > 0 && (!this.under || /_ore$|stone/.test(n))) out[n] = { distance: 12 }
    return out
  }

  mobs () { return this.under ? [] : this.herd.map((m) => ({ ...m })) }

  layout () { return this.under ? (this.lit ? 'underground, in a tunnel' : 'underground, in a tunnel, dark') : 'outdoors, open ground' }

  view () {
    const stacks = Object.entries(this.inv).reduce((a, [n, c]) => a + Math.ceil(c / (this.registry.itemsByName[n]?.stackSize || 64)), 0)
    return {
      inv: { ...this.inv }, equipped: { ...this.equipped }, health: 20, food: this.food, time: this.timeOfDay(), dim: 'overworld', layout: this.layout(),
      tier: this.tier, freeSlots: 36 - stacks, bedKnown: this.bedKnown, homeKnown: this.homeKnown, chestKnown: false, threat: null,
      farm: this.farm ? { crop: 'wheat', distance: 12, sinceMin: Math.floor((this.clock - this.farm.at) / 60) } : null,
      home: this.homeKnown ? { x: 0, y: 64, z: 0, distance: 10 } : null, bedDistance: this.bedKnown ? 8 : null
    }
  }

  spend (seconds) {
    this.clock += seconds
    while (this.clock - this.hungerAt > 100) { this.hungerAt += 100; this.food = Math.max(0, this.food - 1) }
    if (this.food === 0) this.counts.starved = (this.counts.starved || 0) + 1
  }

  /** Armor and the shield go on by themselves (habits.js does that in the bot). */
  chores () {
    const slots = { helmet: 'head', chestplate: 'torso', leggings: 'legs', boots: 'feet' }
    for (const n of Object.keys(this.inv)) {
      const piece = n.match(/^(iron|diamond|golden|leather|chainmail)_(helmet|chestplate|leggings|boots)$/)
      if (piece && !this.equipped[slots[piece[2]]]) { this.equipped[slots[piece[2]]] = n; this.take(n, 1) }
      if (n === 'shield' && !this.equipped.offHand) { this.equipped.offHand = 'shield'; this.take(n, 1) }
    }
  }

  act (name, args = {}) {
    this.counts[name] = (this.counts[name] || 0) + 1
    const fail = (code, message) => ({ ok: false, code, message })
    const ok = (message = 'done') => ({ ok: true, message })
    const fn = this[`do_${name}`]
    if (!fn) { this.spend(20); return ok('(not played out here)') }
    const r = fn.call(this, args, ok, fail)
    this.chores()
    return r
  }

  /** A walk to the next stretch of country; one walk in eight ends in a different kind of country. */
  do_explore (a, ok) {
    this.spend(45)
    if (this.rnd() < 0.125) { const kinds = Object.keys(BIOMES).filter((b) => b !== this.biome); this.biome = kinds[this.int(0, kinds.length - 1)] }
    this.newArea()
    return ok()
  }

  do_mineBlock ({ blockType, count = 1 }, ok, fail) {
    const reg = this.registry
    const names = blockType === 'log' ? Object.keys(this.blocks).filter((n) => /_log$/.test(n)) : [blockType, `deepslate_${blockType}`]
    let found = names.find((n) => this.blocks[n] > 0 && (!this.under || /_ore$|stone/.test(n)))
    if (!found && this.under && /^(stone|cobblestone)$/.test(blockType)) found = 'stone'
    if (!found) { this.spend(3); return fail('NOT_FOUND', `No ${blockType} in sight.`) }
    const def = reg.blocksByName[found]
    if (def.harvestTools && !Object.keys(def.harvestTools).some((id) => this.inv[reg.items[id]?.name] > 0)) { this.spend(1); return fail('NO_SUITABLE_TOOL', `${blockType} needs a better tool.`) }
    const n = Math.min(count, found === 'stone' && this.under ? count : this.blocks[found])
    if (this.blocks[found]) this.blocks[found] -= n
    const drop = found === 'short_grass' ? 'wheat_seeds' : found === 'sweet_berry_bush' ? 'sweet_berries' : found === 'gravel' ? 'gravel' : reg.items[def.drops?.[0]]?.name
    if (!drop) { this.spend(2); return fail('MINING_FAILED', 'nothing dropped') }
    this.give(drop, found === 'short_grass' ? Math.ceil(n / 4) : found === 'sweet_berry_bush' ? n * 2 : n)
    this.spend(8 + n * (/_log$/.test(found) && !this.has(/_axe$/) ? 3.2 : /stone|_ore/.test(found) ? 1.6 : 0.8))
    return ok()
  }

  /** craftItem as the bot's does it: planks and sticks from any wood it carries, a table made when the recipe needs one. */
  do_craftItem ({ itemName, count = 1 }, ok, fail) {
    const reg = this.registry
    const def = reg.itemsByName[itemName]
    if (!def) return fail('UNKNOWN_ITEM', itemName)
    const tryMake = (inv, name, crafts, depth = 0) => {
      const recipes = reg.recipes[reg.itemsByName[name].id] || []
      for (const r of recipes) {
        const trial = { ...inv }
        const flat = (r.ingredients || r.inShape.flat()).filter((x) => x != null && x !== -1)
        const ing = {}
        for (const x of flat) { const n = reg.items[x.id ?? x].name; ing[n] = (ing[n] || 0) + crafts }
        let good = true
        for (const [n, q] of Object.entries(ing)) {
          while ((trial[n] || 0) < q && depth < 3) {
            // Only what craftItem makes by itself: planks from a log, sticks from planks.
            if (/_planks$/.test(n)) { const log = n.replace(/_planks$/, '_log'); if (!(trial[log] > 0)) break; trial[log]--; trial[n] = (trial[n] || 0) + 4 } else if (n === 'stick') { const made = makeAny(trial, 2); if (!made) break; trial.stick = (trial.stick || 0) + 4 } else break
          }
          if ((trial[n] || 0) < q) { good = false; break }
          trial[n] -= q
        }
        if (!good) continue
        const big = r.inShape ? (r.inShape.length > 2 || r.inShape[0].length > 2) : flat.length > 4
        if (big && !(trial.crafting_table > 0) && !this.placed.crafting_table) {
          if (!makeAny(trial, 4)) continue
          trial.crafting_table = 1
        }
        trial[name] = (trial[name] || 0) + r.result.count * crafts
        return trial
      }
      return null
    }
    // n planks of any one kind, made from logs when short.
    const makeAny = (trial, n) => {
      for (;;) {
        const pl = Object.keys(trial).find((k) => /_planks$/.test(k) && trial[k] >= n)
        if (pl) { trial[pl] -= n; return true }
        const log = Object.keys(trial).find((k) => /_log$/.test(k) && trial[k] > 0)
        if (!log) return false
        trial[log]--
        const k = log.replace(/_log$/, '_planks')
        trial[k] = (trial[k] || 0) + 4
      }
    }
    const next = tryMake(this.inv, itemName, Math.max(1, Math.floor(count)))
    this.spend(6)
    if (!next) return fail('MISSING_INGREDIENTS', `Not enough to craft ${itemName}.`)
    for (const k of Object.keys(next)) if (!(next[k] > 0)) delete next[k]
    this.inv = next
    return ok()
  }

  do_smeltItem ({ itemName, count = 1 }, ok, fail) {
    const out = Object.keys(SMELTING).find((o) => SMELTING[o].includes(itemName) || (SMELTING[o].includes('any log') && /_log$/.test(itemName)))
    if (!out) return fail('INVALID_ARGS', `${itemName} can't be smelted`)
    if (!(this.inv.furnace > 0) && !this.placed.furnace) return fail('NO_FURNACE', 'no furnace')
    const n = Math.min(count, this.inv[itemName] || 0)
    if (n <= 0) return fail('MISSING_ITEM', `no ${itemName}`)
    let need = n
    const burn = (name, each) => { while (need > 0 && (this.inv[name] || 0) > (name === itemName ? n : 0)) { this.take(name, 1); need -= each } }
    for (const [name, each] of Object.entries(FUEL)) burn(name, each)
    for (const name of Object.keys(this.inv)) if (/_planks$|_log$/.test(name)) burn(name, 1.5)
    if (need >= n) { this.spend(4); return fail('NO_FUEL', 'nothing to burn') }
    const done = Math.max(1, Math.min(n, Math.round(n - Math.max(0, need))))
    this.take(itemName, done)
    this.give(out, done)
    this.spend(6 + 10 * done)
    return ok()
  }

  do_attackTarget ({ entityId }, ok, fail) {
    const i = this.herd.findIndex((m) => m.id === entityId)
    if (i < 0 || this.under) { this.spend(2); return fail('NOT_FOUND', 'no such animal here') }
    const [m] = this.herd.splice(i, 1)
    for (const [item, [a, b]] of Object.entries(LOOT[m.name] || {})) this.ground[item] = (this.ground[item] || 0) + this.int(a, b)
    if (m.name === 'sheep') { const c = this.rnd() < 0.82 ? 'white_wool' : this.rnd() < 0.5 ? 'gray_wool' : 'black_wool'; this.ground[c] = (this.ground[c] || 0) + 1 }
    this.spend(12)
    return ok()
  }

  do_collectDrops (a, ok, fail) {
    if (!Object.keys(this.ground).length) { this.spend(2); return fail('NOT_FOUND', 'nothing to pick up') }
    for (const [n, c] of Object.entries(this.ground)) this.give(n, c)
    this.ground = {}
    this.spend(5)
    return ok()
  }

  /**
   * A dig, block by block (mining.js says how it gets down and works the level, and what each block costs). Each
   * block dug has a chance of showing a vein: VEINS gives the chance over about a hundred blocks at the ore's best
   * level, half of that elsewhere. With a count it stops when it has gained that many, like the real skill.
   */
  do_stripMine ({ ore = 'diamond', minutes = 3, count }, ok, fail) {
    if (!NEEDS[ore]) return fail('INVALID_ARGS', ore)
    if (this.pick() < (MATERIAL_RANK[NEEDS[ore]] ?? 0)) { this.spend(1); return fail('NO_SUITABLE_TOOL', `${ore} needs a ${NEEDS[ore]} pickaxe`) }
    const wasUnder = this.under
    this.under = true
    this.lit = false
    const blockSec = mining.digSecondsFor(this.pick()) + 0.45 // the game's pause between blocks, and bringing the crosshair over
    if (ore === 'stone') { const n = count ?? 8; this.give('cobblestone', n); this.spend(6 * (3 * blockSec + 0.75) + n * blockSec); return ok() }
    if (!this.mine || this.mine.ore !== ore) this.mine = { ore, startY: 68, y: wasUnder && this.mine ? this.mine.y : 68, plan: null }
    const m = this.mine
    const best = DEPTHS.modern[ore]
    const target = mineDepth({ ore, best, startY: m.startY, tier: this.tier })
    if (!m.plan) m.plan = mining.choose({ tier: this.tier, ore, minutes, depth: Math.max(0, m.y - target), blocks: this.inv.cobblestone || 0, rnd: this.rnd(), trapdoor: this.has(/_trapdoor$/), canCrawl: true })
    const way = mining.WAYS[m.plan.way]
    const lay = mining.LAYOUTS[m.plan.layout]
    const [p, item, a, b] = VEINS[ore]
    const rate = -Math.log(1 - Math.min(0.95, p)) / 100 // veins per block dug, at the best level
    const had = this.inv[item] || 0
    let left = minutes * 60
    let dug = 0
    this.counts.digs = (this.counts.digs || 0) + 1
    while (left > 0 && !(count != null && (this.inv[item] || 0) - had >= count)) {
      const down = m.y > target
      const n = down ? way.dug : lay.dug
      const cost = n * blockSec + (down ? (m.plan.way === 'shaft' || m.plan.way === 'straight' ? 0.45 : 0.75) : m.plan.layout === 'crawl' ? 0.8 : 0.5)
      // New rock looked at for the digging: a tunnel shows 3 blocks for each one dug, poke holes and a crawl 4,
      // a shaft a little less than stairs.
      const shown = down ? (m.plan.way === 'shaft' ? 0.85 : m.plan.way === 'straight' ? 0.7 : 1) : (lay.seen / lay.dug) / 3
      const right = Math.abs(m.y - best) <= 12 || ore === 'coal' || ore === 'copper'
      if (down) m.y--
      dug += n
      left -= cost
      if (this.rnd() < 1 - Math.exp(-rate * (right ? 1 : 0.5) * n * shown)) { const got = this.int(a, b); this.give(item, got); left -= got * (blockSec + 0.4) }
      // Whatever else shows in the walls.
      if (ore !== 'coal' && this.rnd() < 0.0043 * n) this.give('coal', this.int(2, 6))
      if (ore !== 'iron' && m.y < 60 && this.pick() >= 1 && this.rnd() < 0.0029 * n) this.give('raw_iron', this.int(1, 4))
    }
    this.give('cobblestone', Math.min(dug, 48))
    this.counts.dug = (this.counts.dug || 0) + dug
    this.spend(minutes * 60 - left)
    return ok()
  }

  do_eatFood (a, ok, fail) {
    const best = Object.keys(this.inv).filter((n) => this.registry.foodsByName[n] && !/rotten_flesh|spider_eye|poisonous_potato|pufferfish/.test(n)).sort((x, y) => this.registry.foodsByName[y].foodPoints - this.registry.foodsByName[x].foodPoints)[0]
    if (!best) return fail('NO_FOOD', 'nothing to eat')
    this.take(best, 1)
    this.food = Math.min(20, this.food + this.registry.foodsByName[best].foodPoints)
    this.spend(3)
    return ok()
  }

  morning () { const t = this.timeOfDay(); this.clock += ((24000 - t) % 24000) / 20; this.hungerAt = this.clock }
  do_shelter (a, ok) { this.counts.nightsDugIn = (this.counts.nightsDugIn || 0) + 1; this.morning(); return ok() }
  do_sleepInBed (a, ok, fail) { if (!this.has(/_bed$/) && !this.bedKnown) return fail('NO_BED', 'no bed'); this.bedKnown = true; this.counts.nightsSlept = (this.counts.nightsSlept || 0) + 1; this.morning(); return ok() }
  do_placeTorch (a, ok, fail) { if (!(this.inv.torch > 0)) return fail('MISSING_ITEM', 'no torch'); this.take('torch', 1); this.lit = true; this.torched = true; return ok() }
  do_planBuilding (a, ok) { this.homeKnown = true; this.spend(600); return ok() }
  do_plantCrops (a, ok, fail) { if (!this.has(/_hoe$/)) return fail('NO_TOOL', 'no hoe'); this.farm = { at: this.clock }; this.spend(240); return ok() }
  do_harvestCrops (a, ok) { this.give('wheat', 9); this.give('bread', 3); this.take('wheat', 9); if (this.farm) this.farm.at = this.clock; this.spend(90); return ok() }
  do_dropItems (a, ok) { for (const n of ['dirt', 'gravel', 'andesite', 'diorite', 'granite', 'cobbled_deepslate', 'tuff', 'wheat_seeds', 'rabbit_hide', 'feather']) delete this.inv[n]; if (this.inv.cobblestone > 64) this.inv.cobblestone = 64; this.spend(8); return ok() }
  do_moveToBlock (a, ok) { this.spend(30); this.under = false; return ok() }
}

/** One made-up life: what it reached and when (minutes), where its jobs ended, what it spent its time on. */
function play ({ registry, tier = 4, biome = 'forest', seed = 1, minutes = 180, chooser = 'first', verbose = false, recipes = 'level' }) {
  const w = new World({ registry, biome, seed, tier })
  const pickRnd = rng(seed * 7919 + 13)
  const auto = new Autopilot()
  const reached = {}
  const stops = []
  const fails = new Map()
  const failed = (id) => (fails.get(id) || []).filter((t) => w.clock - t < 300).length
  const note = (id, good) => { if (!id) return; if (good) fails.delete(id); else fails.set(id, [...(fails.get(id) || []).filter((t) => w.clock - t < 300), w.clock]) }
  const say = (...a) => { if (verbose) console.log(`  [${(w.clock / 60).toFixed(1)} min]`, ...a) }
  let job = null
  // Which recipes it knows to begin with, by knowledge (recipes.js): none, the wood basics, tools and a furnace, all.
  const learned = new Set()
  const knows = (item) => recipes === 'known' || tier >= 3 || learned.has(item) || (tier >= 2 ? KNOWN_TOOLS.test(item) : tier >= 1 ? KNOWN_BASIC.test(item) : false)
  // A recipe it doesn't know (recipes.js): it tries things in the grid until it has it (Brain.helpStep).
  const workOut = (item) => {
    const tries = tier >= 2 ? w.int(3, 9) : tier >= 1 ? w.int(6, 18) : w.int(10, 30) // educated guesses, or at random
    w.spend(tries * 3)
    learned.add(item)
    w.counts.workedOut = (w.counts.workedOut || 0) + 1
    say(`works out how to make ${item} (${tries} tries)`)
  }
  const prepAt = {}
  const jobFor = (opt) => {
    const name = opt.action.args.itemName
    const j = newJob(name, opt.action.args.count || 1, { now: w.clock * 1000 })
    j.item = name === 'food' ? foodTarget(w.mobs(), { near: w.near(), inv: w.inv }) : name === 'bed' ? bedTarget(w.inv) : name
    j.option = opt.id
    return j
  }
  let swordTried = false
  let steps = 0
  let idle = 0
  const mark = () => { for (const [name, test] of MILESTONES) if (reached[name] === undefined && test(w)) { reached[name] = +(w.clock / 60).toFixed(1); say(`== ${name}`) } }
  while (w.clock < minutes * 60 && steps++ < 4000 && reached['diamond pickaxe'] === undefined) {
    mark()
    const now = w.clock * 1000
    if (job) {
      const move = obtainMove(job, { inv: w.inv, near: w.near(), registry, knows, mobs: w.mobs(), worn: Object.values(w.equipped), now, tier })
      if (move.unknown && recipes !== 'known') { workOut(move.unknown); continue }
      if (move.stop || move.unknown) {
        say(move.stop || `doesn't know ${move.unknown}`)
        if (!move.ok) stops.push(String(move.stop || `unknown ${move.unknown}`).replace(/\d+/g, 'N'))
        note(job.option, Boolean(move.ok))
        // A trip that waited for this kit (Brain.prepareFirst) goes ahead now, kit or not.
        const after = job.after
        job = null
        if (after) { if (after.action.name === 'obtainItem') job = jobFor(after) ; else { const r = w.act(after.action.name, after.action.args); say(`then: ${after.id} → ${after.action.name} → ${r.ok ? 'ok' : r.code}`); note(after.id, r.ok) } }
        continue
      }
      job.steps++
      job.pending = move.step
      const r = w.act(move.step.name, move.step.args)
      say(`${move.step.name} ${JSON.stringify(move.step.args)} (${move.step.why}) → ${r.ok ? 'ok' : r.code}`)
      obtainResult(job, move.step, r, w.clock * 1000)
      continue
    }
    const a = auto.step({ inventory: w.inv, nearbyBlocks: w.near() }, now)
    if (a) {
      // The ladder's crafts need their recipes like any other (and what goes into them: planks, sticks, a table).
      if (a.name === 'craftItem' && recipes !== 'known') for (const item of ['oak_planks', 'stick', 'crafting_table', a.args.itemName]) if (!knows(item)) workOut(item)
      const r = w.act(a.name, a.args)
      say(`ladder: ${a.name} ${JSON.stringify(a.args)} → ${r.ok ? 'ok' : r.code}`)
      auto.onResult({ source: 'auto', action: a }, r, w.clock * 1000)
      continue
    }
    if (!swordTried && !w.has(/_sword$/) && w.pick() >= 1) { swordTried = true; job = newJob('stone_sword', 1, { now }); continue }
    const v = w.view()
    v.skip = new Set([...fails.keys()].filter((id) => failed(id) >= 3))
    const opts = options(v).filter((o) => failed(o.id) < 3).map((o, i) => ({ o, i, f: failed(o.id) })).sort((x, y) => (x.f > 0) - (y.f > 0) || x.i - y.i).map((x) => x.o)
    if (!opts.length) { idle++; w.act('explore', { distance: 32 }); say('nothing on the menu: a look around'); continue }
    const opt = chooser === 'noisy' && pickRnd() < 0.3 ? opts[Math.floor(pickRnd() * opts.length)] : opts[0]
    // What a player of this knowledge gets together before a trip (Brain.prepareFirst → prep.js): one thing, and not
    // again for ten minutes per kind of trip.
    const trip = prep.tripOf(opt.action, { inv: w.inv })
    if (trip && w.clock - (prepAt[trip] ?? -1e9) >= 600) {
      const need = prep.missingKit(trip, { inv: w.inv, tier, quick: prep.firstIron(opt.action, { tier, pickRank: w.pick() }), food: w.food, rare: prep.rareDig(opt.action) })[0]
      if (need) {
        prepAt[trip] = w.clock
        job = jobFor({ id: null, action: { name: 'obtainItem', args: { itemName: need.item, count: need.count } } })
        job.after = opt
        say(`before going: ${need.why}`)
        continue
      }
    }
    if (opt.action.name === 'obtainItem') {
      job = jobFor(opt)
      say(`menu: ${opt.id} → get ${job.count} ${job.item}`)
      continue
    }
    const r = w.act(opt.action.name, opt.action.args)
    say(`menu: ${opt.id} → ${opt.action.name} → ${r.ok ? 'ok' : r.code}`)
    note(opt.id, r.ok)
  }
  mark()
  return { reached, stops, counts: w.counts, idle, minutes: +(w.clock / 60).toFixed(1), areas: w.areas, inv: w.inv }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null }

/** Many lives of one kind: per milestone how many got there and the median minute, and the commonest dead ends. */
function survey ({ registry, tier, biome, seeds = 20, minutes = 180, chooser = 'first', recipes = 'level' }) {
  const runs = []
  for (let s = 1; s <= seeds; s++) runs.push(play({ registry, tier, biome, seed: s * 101 + tier * 7, minutes, chooser, recipes }))
  const rows = MILESTONES.map(([name]) => { const t = runs.map((r) => r.reached[name]).filter((x) => x !== undefined); return { name, share: t.length / runs.length, median: median(t) } })
  const stops = {}
  for (const r of runs) for (const s of r.stops) stops[s] = (stops[s] || 0) + 1
  return { rows, stops: Object.entries(stops).sort((a, b) => b[1] - a[1]).slice(0, 6), explores: median(runs.map((r) => r.counts.explore || 0)), starved: runs.filter((r) => r.counts.starved).length, runs }
}

function main () {
  const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def }
  const registry = require('prismarine-registry')(arg('version', '1.21.4'))
  const tiers = arg('tier') !== undefined ? [Number(arg('tier'))] : [0, 1, 2, 4, 6]
  const biomes = arg('biome') ? [arg('biome')] : Object.keys(BIOMES)
  const seeds = Number(arg('seeds', 20))
  const minutes = Number(arg('minutes', 180))
  const chooser = arg('chooser', 'first')
  const recipes = arg('recipes', 'level') // 'known': everyone knows every recipe (the planning alone)
  // --table "iron pickaxe": one line per knowledge level, the median minute in each kind of country.
  const table = arg('table')
  if (table) {
    const all = arg('tier') !== undefined ? tiers : [0, 1, 2, 3, 4, 5, 6, 7]
    console.log(`${table}: median minute it is reached (${seeds} worlds each, chooser ${chooser}, recipes ${recipes}); "-" = under half got there in ${minutes} min`)
    console.log(`  knowledge  ${biomes.map((b) => b.padStart(7)).join(' ')}`)
    for (const tier of all) {
      const cells = biomes.map((biome) => { const r = survey({ registry, tier, biome, seeds, minutes, chooser, recipes }).rows.find((x) => x.name === table); return (r && r.share >= 0.5 ? String(r.median) : '-').padStart(7) })
      console.log(`  ${String(tier).padStart(9)}  ${cells.join(' ')}`)
    }
    return
  }
  if (process.argv.includes('--verbose')) { console.log(play({ registry, tier: tiers[0], biome: biomes[0], seed: Number(arg('seed', 1)), minutes, chooser, recipes, verbose: true })); return }
  for (const tier of tiers) {
    for (const biome of biomes) {
      const s = survey({ registry, tier, biome, seeds, minutes, chooser, recipes })
      console.log(`\nknowledge ${tier}, ${biome} (${seeds} worlds, ${minutes} min, chooser ${chooser}) — walks to new country: ${s.explores}, went hungry in ${s.starved}`)
      console.log('  ' + s.rows.filter((r) => r.share > 0).map((r) => `${r.name} ${Math.round(r.share * 100)}%${r.median !== null ? ` @${r.median}` : ''}`).join(' | '))
      for (const [text, n] of s.stops) console.log(`    ${n}× ${text}`)
    }
  }
}

if (require.main === module) main()

module.exports = { World, play, survey, MILESTONES, BIOMES }
