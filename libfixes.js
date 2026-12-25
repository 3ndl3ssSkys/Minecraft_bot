'use strict'

/**
 * libfixes.js — gaps in the client library that only a real, recent server shows. Loaded before
 * mineflayer (index.js, first line), because it hands out its item class to every part of it.
 *
 *   tool speeds    From 1.20.5 on, every ore, copper, the metal blocks and obsidian are filed under
 *                  "incorrect_for_wooden_tool", for which it only knows the wooden tools: iron ore took 4.5 s with a
 *                  stone pickaxe instead of 1.2, obsidian over a minute. They are pickaxe blocks.
 *   enchantments   From 1.20.5 on they come as an item component, and `item.enchants` returned that raw ({ enchantments:
 *                  [{ id, level }] }) where everything expects [{ name, lvl }]: no enchantment was ever seen, and with an
 *                  enchanted tool in the hand every dig threw "enchantments.concat is not a function".
 *   sounds         On most versions since 1.19 its list starts at 1 where the game's starts at 0: every sound was heard as
 *                  the one before it (footsteps on stone as a pressure plate). Checked against the lists the server
 *                  prints itself (test/tools/README.md).
 *   getting off    it never noticed that a rider had left a boat or a horse (watchPassengers).
 *   blocks         Every look at a block built all of it (quickBlocks).
 *   light          Read back to front (trueLight).
 *   boats          its physics fell through them (solidBoats).
 */

/** Tool speeds for the blocks filed by the tool they need, and the sounds in their right places. */
function repairRegistry (registry) {
  const sounds = registry?.sounds
  if (sounds && !sounds[0] && sounds[1]) registry.sounds = Object.fromEntries(Object.values(sounds).map((s) => [s.id - 1, { ...s, id: s.id - 1 }]))
  const m = registry?.materials
  const pick = m?.['mineable/pickaxe']
  const iron = registry?.itemsByName?.iron_pickaxe?.id
  if (!pick || iron === undefined) return registry
  for (const k of ['incorrect_for_wooden_tool', 'incorrect_for_stone_tool', 'incorrect_for_iron_tool', 'incorrect_for_diamond_tool']) {
    if (!m[k]?.[iron]) m[k] = pick // (it holds the wooden tools only)
  }
  return registry
}

/** A component's enchantments as [{ name, lvl }]. */
function enchantsOf (registry, data) {
  const list = Array.isArray(data) ? data : data?.enchantments || data?.levels || []
  return list.map((e) => {
    if (typeof e?.name === 'string') return { name: e.name, lvl: e.lvl ?? e.level ?? 1 }
    const id = typeof e?.id === 'string' ? e.id.replace(/^minecraft:/, '') : registry.enchantments?.[e?.id]?.name
    return { name: id || null, lvl: e?.level ?? e?.lvl ?? 1 }
  })
}

/** The library's item class with an `enchants` that reads components too. */
function repairItem (Item, registry) {
  const old = Object.getOwnPropertyDescriptor(Item.prototype, 'enchants')
  if (!old?.get) return Item
  Object.defineProperty(Item.prototype, 'enchants', {
    configurable: true,
    set: old.set,
    get () {
      if (!this.componentMap) return old.get.call(this)
      const c = (this.name === 'enchanted_book' && this.componentMap.get('stored_enchantments')) || this.componentMap.get('enchantments')
      return c ? enchantsOf(registry, c.data) : []
    }
  })
  return Item
}

/**
 * Getting off. The server sends who sits in a vehicle now; the library only reads that list for who got on, so on
 * recent versions it never learned that anyone (the bot itself included) had got off: after one ride it stood on the
 * shore with its physics switched off, still "in the boat".
 */
function watchPassengers (bot) {
  bot._client.on('set_passengers', ({ entityId, passengers }) => {
    const vehicle = bot.entities[entityId]
    if (!vehicle) return
    const off = (vehicle.passengers || []).filter((p) => p && !passengers.includes(p.id))
    vehicle.passengers = (vehicle.passengers || []).filter((p) => p && passengers.includes(p.id))
    for (const p of off) if (p.vehicle === vehicle) p.vehicle = null
    if (bot.vehicle === vehicle && !passengers.includes(bot.entity?.id)) {
      bot.vehicle = null
      bot.emit('dismount', vehicle)
    }
  })
}

const HULL = /(^|_)(boat|raft)$/
const HULL_HALF = 0.6875
const HULL_HEIGHT = 0.5625

/**
 * Boats are solid: players stand on them and bump into them. The library's physics know blocks only, so next to its own
 * boat the bot sank into the hull and the server put it back, tick after tick. The cells a boat reaches into get its box.
 */
function solidBoats (bot) {
  const physics = bot.physics
  if (!physics?.simulatePlayer) return
  const simulate = physics.simulatePlayer.bind(physics)
  physics.simulatePlayer = (state, world) => {
    if (bot.vehicle) return simulate(state, world)
    const me = state.pos
    const boats = Object.values(bot.entities).filter((e) => HULL.test(e.name || '') && e.position && Math.abs(e.position.x - me.x) < 3 && Math.abs(e.position.z - me.z) < 3 && Math.abs(e.position.y - me.y) < 4)
    return simulate(state, boats.length ? withHulls(world, boats) : world)
  }
}

/** The same world with these boats in it. */
function withHulls (world, boats) {
  return {
    ...world,
    getBlock (pos) {
      const block = world.getBlock(pos)
      if (!block?.position) return block
      const { x, y, z } = block.position
      const extra = []
      for (const { position: p } of boats) {
        const box = [Math.max(p.x - HULL_HALF - x, 0), Math.max(p.y - y, 0), Math.max(p.z - HULL_HALF - z, 0), Math.min(p.x + HULL_HALF - x, 1), Math.min(p.y + HULL_HEIGHT - y, 1), Math.min(p.z + HULL_HALF - z, 1)]
        if (box[0] < box[3] && box[1] < box[4] && box[2] < box[5]) extra.push(box)
      }
      if (!extra.length) return block
      return Object.create(block, { shapes: { value: [...(block.shapes || []), ...extra] } })
    }
  }
}

/**
 * Blocks that cost little to look at. The library builds a whole block for every look: its properties, its biome, its
 * light, what a chest there holds. Planning one route takes hundreds of thousands of looks, and all of that was a
 * third of the bot's time while it played. Here all blocks of one state share one, and light, biome and contents are
 * worked out when somebody asks for them.
 */
function quickBlocks (Chunk, Block) {
  const P = Chunk?.prototype
  if (!P?.getBlock || P._quick || !['getBlockStateId', 'getBiome', 'getBlockLight', 'getSkyLight', 'getBlockEntity'].every((k) => typeof P[k] === 'function')) return Chunk
  const at = (b) => ({ x: b._x, y: b._y, z: b._z })
  const late = (name, read) => ({
    configurable: true,
    enumerable: true,
    get () { return read(this._chunk, at(this)) },
    set (value) { Object.defineProperty(this, name, { value, writable: true, configurable: true, enumerable: true }) }
  })
  const parts = {
    light: late('light', (c, p) => c.getBlockLight(p)),
    skyLight: late('skyLight', (c, p) => c.getSkyLight(p)),
    biome: late('biome', (c, p) => Block.fromStateId(0, c.getBiome(p)).biome),
    entity: late('entity', (c, p) => c.getBlockEntity(p))
  }
  const states = new Map()
  P.getBlock = function (pos) {
    const id = this.getBlockStateId(pos)
    let kind = states.get(id)
    if (!kind) states.set(id, kind = Object.create(Block.fromStateId(id, 0), parts))
    const b = Object.create(kind)
    b._chunk = this; b._x = pos.x; b._y = pos.y; b._z = pos.z
    b.position = null
    return b
  }
  P._quick = true
  return Chunk
}

const turned = (w) => ((w << 24) | ((w & 0xff00) << 8) | ((w >>> 8) & 0xff00) | (w >>> 24)) >>> 0

/**
 * Light where it belongs. Two things are off in the library since 1.14:
 *
 *   - Light comes as plain bytes, and it reads them as 8-byte numbers, back to front: the light of x 0 landed at x 14,
 *     of 3 at 13... One column in five of a real world's surface read as pitch dark (checked against the server).
 *   - The server leaves out the pieces (16 blocks high) it has nothing to say about. The game then takes the sky light
 *     from the bottom of the next piece up, or full daylight when there is none; the library read 0.
 */
function trueLight (Chunk) {
  const P = Chunk?.prototype
  if (!P?.getSkyLight || P._sky) return Chunk
  for (const load of ['loadParsedLight', 'loadLight']) { // 1.17 and later, 1.14 to 1.16
    if (typeof P[load] !== 'function') continue
    const plain = P[load]
    P[load] = function (...args) {
      const had = new Set([...(this.skyLightSections || []), ...(this.blockLightSections || [])])
      const out = plain.apply(this, args)
      for (const s of [...(this.skyLightSections || []), ...(this.blockLightSections || [])]) {
        if (!s?.data || had.has(s)) continue
        const d = s.data
        for (let i = 0; i + 1 < d.length; i += 2) { const first = d[i + 1]; d[i + 1] = turned(d[i]); d[i] = turned(first) }
      }
      return out
    }
  }
  const read = P.getSkyLight
  P.getSkyLight = function (pos) {
    const s = this.skyLightSections
    if (!Array.isArray(s)) return read.call(this, pos)
    const base = this.minY ?? 0
    const i = Math.floor((pos.y - base) / 16) + 1
    if (s[i]) return read.call(this, pos)
    for (let k = Math.max(0, i + 1); k < s.length; k++) if (s[k]) return k >= s.length - 1 && !this.skyLightMask?.get?.(k) ? 15 : read.call(this, { x: pos.x, y: base + (k - 1) * 16, z: pos.z })
    return s.some(Boolean) ? 15 : 0 // no sky at all in the Nether
  }
  P._sky = true
  return Chunk
}

let done = false
/** Hand the repaired classes to everyone who asks the library for one from now on. */
/**
 * A body against a wall. Its edge is worked out as position + 0.3, and that sum is often a hair over: -2.3 + 0.3 is
 * -1.9999999999999998. The library then took the body for being inside the wall already, found nothing to stop it and
 * pushed it on into the block; the server put it back without a word, every tick, for as long as it kept pushing (and
 * the seam of a wall could hold it up in a fall). The game lets things touch within a ten-millionth of a block.
 */
const TOUCH = 1e-7
function touchingWalls (AABB) {
  const axes = { X: ['minX', 'maxX'], Y: ['minY', 'maxY'], Z: ['minZ', 'maxZ'] }
  for (const axis of ['X', 'Y', 'Z']) {
    const [lo, hi] = axes[axis]
    const [[aLo, aHi], [bLo, bHi]] = Object.keys(axes).filter((k) => k !== axis).map((k) => axes[k])
    AABB.prototype[`computeOffset${axis}`] = function (body, move) {
      if (body[aHi] - TOUCH <= this[aLo] || body[aLo] + TOUCH >= this[aHi] || body[bHi] - TOUCH <= this[bLo] || body[bLo] + TOUCH >= this[bHi]) return move
      if (move > 0) {
        const gap = this[lo] - body[hi]
        return gap >= -TOUCH ? Math.min(gap, move) : move
      }
      if (move < 0) {
        const gap = this[hi] - body[lo]
        return gap <= TOUCH ? Math.max(gap, move) : move
      }
      return move
    }
  }
}

function install () {
  touchingWalls(require('prismarine-physics/lib/aabb'))
  if (done) return
  done = true
  const chunkFile = require.resolve('prismarine-chunk')
  const chunkLoader = require('prismarine-chunk')
  require.cache[chunkFile].exports = Object.assign((version) => {
    const registry = typeof version === 'string' ? require('prismarine-registry')(version) : version
    const Chunk = chunkLoader(registry)
    try { return registry.type === 'bedrock' ? Chunk : quickBlocks(trueLight(Chunk), require('prismarine-block')(registry)) } catch { return Chunk }
  }, chunkLoader)
  const file = require.resolve('prismarine-item')
  const loader = require('prismarine-item')
  const repaired = (version) => {
    const registry = typeof version === 'string' ? require('prismarine-registry')(version) : version
    return repairItem(loader(registry), registry)
  }
  require.cache[file].exports = Object.assign(repaired, loader)
}

/**
 * The fastest tool it carries for a block. The route library's own choice looks for enchantments where old versions
 * kept them.
 */
function bestTool (bot, block) {
  const tools = bot.inventory.items()
  const effects = bot.entity?.effects
  let best = null
  let fastest = Number.MAX_VALUE
  for (const tool of tools) {
    let ms
    try { ms = block.digTime(tool.type, false, false, false, tool.enchants || [], effects) } catch { continue }
    if (ms < fastest) { fastest = ms; best = tool }
  }
  return best
}

module.exports = { install, quickBlocks, trueLight, watchPassengers, solidBoats, withHulls, touchingWalls, repairRegistry, repairItem, enchantsOf, bestTool }
