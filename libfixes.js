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

let done = false
/** Hand the repaired item class to everyone who asks the library for one from now on. */
function install () {
  if (done) return
  done = true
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

module.exports = { install, watchPassengers, solidBoats, withHulls, repairRegistry, repairItem, enchantsOf, bestTool }
