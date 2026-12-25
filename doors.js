'use strict'

/**
 * doors.js — going through doors and gates like a person.
 *
 * The route library knows fence gates only, and trips over those (it opens one and then tries to place a block that
 * isn't there). A door it digs through, or goes round: on a real server the bot planned a tunnel under the wall of a
 * house with a perfectly good door in it. Here:
 *
 *   attachDoors    wooden and copper doors and gates count as passable, straight through only, and are never dug up
 *   fixPath        the route's point in a doorway lies in the middle of the gap beside the open door
 *   installDoorways  walks up, clicks the door open a couple of blocks before it, waits if it isn't open yet, and
 *                  gives a door up that stays shut (locked, protected): then the route goes another way
 *
 * Closing it again is natural.js (installDoors), which sees the click that opened it.
 */

const { Vec3 } = require('vec3')

const DOOR = /^(?!iron_)\w*_(door|fence_gate)$/
const ON = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }
/** The side of its cell an open door stands on, by where it faces and its hinge. */
const LEFT_OPEN = { north: 'west', south: 'east', west: 'south', east: 'north' }
const OTHER = { north: 'south', south: 'north', west: 'east', east: 'west' }
const REACH = 2.6 // from here a player clicks it, still walking

const cell = (p) => new Vec3(Math.floor(p.x), Math.floor(p.y + 0.01), Math.floor(p.z))

/** The door or gate in this cell: { pos (its lower half), gate, open, axis: 'x'|'z', lower, side } or null. */
function doorAt (bot, x, y, z) {
  let b
  try { b = bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z)), false) } catch { return null }
  if (!b || !DOOR.test(b.name)) return null
  let p = {}
  try { p = b.getProperties() || {} } catch { /* an old version's upper half */ }
  const gate = /_fence_gate$/.test(b.name)
  const lower = gate || p.half !== 'upper'
  const facing = String(p.facing)
  const open = String(p.open) === 'true'
  const slab = gate ? null : p.hinge === 'right' ? OTHER[LEFT_OPEN[facing]] : LEFT_OPEN[facing]
  return { pos: new Vec3(Math.floor(x), Math.floor(y) - (lower ? 0 : 1), Math.floor(z)), name: b.name, gate, lower, open, axis: /north|south/.test(facing) ? 'z' : 'x', slab, block: b }
}

/** Teach a Movements object about doors. `shut(pos)`: one that wouldn't open just now (a wall, for a while). */
function attachDoors (movements, { enabled = () => true, shut = () => false } = {}) {
  if (!movements || movements._doors) return movements
  const bot = movements.bot
  const ids = new Set()
  for (const b of bot.registry.blocksArray) if (DOOR.test(b.name)) ids.add(b.id)
  movements.openable = new Set() // its own way with gates: see above
  const getBlock = movements.getBlock.bind(movements)
  let met = false // was a door looked at while this node's moves were worked out?
  const passable = (b) => enabled() && movements.canOpenDoors && !shut(b.position)
  movements.getBlock = function (pos, dx, dy, dz) {
    const b = getBlock(pos, dx, dy, dz)
    if (!b.position || !ids.has(b.type)) return b
    met = true
    if (!passable(b)) return b
    b.safe = true
    b.physical = false
    b.replaceable = false
    b.height = pos.y + dy
    return b
  }
  const isDoor = (x, y, z) => { const b = bot.blockAt(new Vec3(x, y, z), false); return Boolean(b && ids.has(b.type)) }
  const getNeighbors = movements.getNeighbors.bind(movements)
  movements.getNeighbors = function (node) {
    met = false
    const out = getNeighbors(node)
    const own = doorAt(bot, node.x, node.y, node.z)
    if (!met && !own) return out
    const along = (d, m) => (d.axis === 'x' ? m.z === node.z : m.x === node.x)
    return out.filter((m) => {
      // Nobody digs a door up to get past it, or builds in one.
      if ((m.toBreak || []).some((p) => isDoor(p.x, p.y, p.z))) return false
      if ((m.toPlace || []).some((p) => isDoor(p.x, p.y, p.z) || isDoor(p.x + (p.dx || 0), p.y + (p.dy || 0), p.z + (p.dz || 0)))) return false
      const d = doorAt(bot, m.x, m.y, m.z)
      if (d && !d.lower) return false // standing in the upper half
      const moved = m.x !== node.x || m.z !== node.z
      if (moved && own && !along(own, m)) return false
      if (moved && d && !along(d, m)) return false
      if (d && !d.open) m.cost += 1
      return true
    })
  }
  movements._doors = true
  return movements
}

/** The route's points in doorways: on the floor, in the middle of the gap an open door leaves. In place; → how many. */
function fixPath (bot, path) {
  let n = 0
  for (const p of path || []) {
    if ((p.toBreak && p.toBreak.length) || (p.toPlace && p.toPlace.length)) break
    const cx = Math.floor(p.x); const cz = Math.floor(p.z)
    // The library "stands" a point on top of what is in its cell: for a door a block up.
    let d = doorAt(bot, cx, p.y + 0.01, cz)
    if (!d || !d.lower) d = doorAt(bot, cx, p.y - 0.99, cz) || d
    if (!d || p.y - d.pos.y > 1.6) continue
    const [ox, oz] = d.slab ? ON[d.slab] || [0, 0] : [0, 0]
    p.x = cx + 0.5 - ox * 0.094
    p.y = d.pos.y
    p.z = cz + 0.5 - oz * 0.094
    n++
  }
  return n
}

/**
 * @param {object} o
 *   enabled()   doors are used (behavior.pathfinding.openDoors)
 *   onStuck(d)  a door that wouldn't open
 */
function installDoorways (bot, { enabled = () => true, onStuck = null, log = null } = {}) {
  if (bot._doorways) return bot._doorways
  const state = { stats: { opened: 0, waited: 0, stuck: 0 }, stuck: new Map() }
  let path = null
  let at = null // the door it is dealing with: { key, tries, since }
  const key = (p) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`
  state.shut = (p) => {
    for (const k of [key(p), key({ x: p.x, y: p.y - 1, z: p.z })]) {
      const until = state.stuck.get(k)
      if (until && until > Date.now()) return true
      if (until) state.stuck.delete(k)
    }
    return false
  }
  bot.on('path_update', (r) => { path = r?.path || null; if (path && enabled()) fixPath(bot, path) })
  bot.on('path_reset', () => { path = null })
  bot.on('path_stop', () => { path = null })
  bot.on('physicsTick', () => {
    const me = bot.entity?.position
    if (!me || !path?.length || !enabled() || bot.vehicle || !bot.pathfinder?.isMoving?.()) return
    let d = null
    // The doorway it is standing in may have shut on it; else the next one along the route.
    for (const p of [me, ...path.slice(0, 4)]) {
      const c = cell(p)
      const x = doorAt(bot, c.x, c.y, c.z)
      if (x && !x.open && !state.shut(x.pos)) { d = x; break }
    }
    if (!d) { at = null; return }
    const dist = Math.hypot(d.pos.x + 0.5 - me.x, d.pos.z + 0.5 - me.z)
    if (dist > REACH || Math.abs(d.pos.y - me.y) > 1.6) return
    if (dist < 1.15 && dist > 0.45) { // right at it and still shut: wait for it
      bot.setControlState('forward', false); bot.setControlState('jump', false); bot.setControlState('sprint', false)
      state.stats.waited++
    }
    const k = key(d.pos)
    if (at?.key !== k) at = { key: k, tries: 0, since: 0 }
    if (Date.now() - at.since < 700) return
    if (at.tries >= 4) { // locked, or not theirs to open: a wall from now on, for a while
      state.stuck.set(k, Date.now() + 120000)
      state.stats.stuck++
      at = null
      log?.debug?.(`the ${d.name.replace(/_/g, ' ')} doesn't open`)
      try { onStuck?.(d) } catch { /* fine */ }
      return
    }
    at.tries++
    at.since = Date.now()
    const block = bot.blockAt(d.pos)
    if (!block) return
    Promise.resolve(bot.activateBlock(block)).then(() => { state.stats.opened++ }).catch(() => {})
  })
  bot._doorways = state
  return state
}

module.exports = { installDoorways, attachDoors, fixPath, doorAt, DOOR }
