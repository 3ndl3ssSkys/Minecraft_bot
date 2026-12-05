'use strict'

/**
 * natural.js — the small things about a body that a watching player notices when they're missing.
 *
 *   stops     The pathfinder ends every walk by zeroing its speed and snapping to the middle of the block
 *             (its fullStop). A person lets go of the keys and slides the last quarter block. Here an arrival keeps
 *             its momentum and its position; lining up to dig or place still stops hard, as careful players do.
 *   routes    The pathfinder walks from block centre to block centre, so a trip across a field is a staircase of
 *             straight and diagonal bits. smoothPath turns open stretches into straight lines at any angle, with
 *             waypoints a block apart so everything that reads the path (sprint, stuck checks, the camera) still works.
 *             Only where the whole body stays over solid, harmless floor: never beside a drop, lava or a doorway.
 *   bodies    Entities push each other in Minecraft: stand in a crowd and you get shuffled. The physics library
 *             leaves that out, so the bot walked through people and couldn't be nudged. installBodies adds the
 *             game's own push (0.05 blocks a tick, along the line between the two).
 *   doors     Players close the door behind them at home and in someone's village. Doors the pathfinder opened are
 *             closed again after walking through, with a look back (how often is the caller's choice).
 */

const { Vec3 } = require('vec3')

const HAZARD_IN = /^(lava|water|bubble_column|fire|soul_fire|cobweb|sweet_berry_bush|wither_rose|powder_snow|cactus|tripwire|nether_portal|end_portal|end_gateway)$|pressure_plate$/
const HAZARD_FLOOR = /^(magma_block|campfire|soul_campfire|cactus|slime_block|honey_block)$|ice$/
const BODY = 0.3 // half the player's width
const GROUND_SLIDE = 1.2 // blocks travelled per block/tick of speed after the keys are let go on normal ground (0.546 / (1 − 0.546))

function blockAt (bot, x, y, z) {
  try { return bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z))) } catch { return null }
}
const fullCube = (b) => Boolean(b && b.boundingBox === 'block' && (!b.shapes || (b.shapes.length === 1 && b.shapes[0][0] === 0 && b.shapes[0][1] === 0 && b.shapes[0][2] === 0 && b.shapes[0][3] === 1 && b.shapes[0][4] === 1 && b.shapes[0][5] === 1)))
const open = (b) => Boolean(b && b.boundingBox === 'empty' && !HAZARD_IN.test(b.name))

/** May a body stand in this column at feet level y: solid harmless floor, nothing at feet and head height? */
function cellOk (bot, cx, y, cz, movements = null) {
  const floor = blockAt(bot, cx, y - 1, cz)
  if (!fullCube(floor) || HAZARD_FLOOR.test(floor.name)) return false
  const feet = blockAt(bot, cx, y, cz)
  const head = blockAt(bot, cx, y + 1, cz)
  if (!open(feet) || !open(head)) return false
  if (movements) {
    if (movements.blocksToAvoid?.has(feet.type) || movements.blocksToAvoid?.has(floor.type) || movements.blocksToAvoid?.has(head.type)) return false
    for (const fn of movements.exclusionAreasStep || []) { try { if (fn(feet) > 0) return false } catch { return false } }
  }
  return true
}

/** Can the whole body walk the straight line a → b at feet level y (with a little room to spare)? */
function clearLine (bot, a, b, y, movements = null, cache = new Map()) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz)
  const steps = Math.max(1, Math.ceil(len / 0.2))
  const r = BODY + 0.08
  for (let s = 0; s <= steps; s++) {
    const x = a.x + dx * s / steps
    const z = a.z + dz * s / steps
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      for (let cz = Math.floor(z - r); cz <= Math.floor(z + r); cz++) {
        const key = `${cx},${cz}`
        let ok = cache.get(key)
        if (ok === undefined) { ok = cellOk(bot, cx, y, cz, movements); cache.set(key, ok) }
        if (!ok) return false
      }
    }
  }
  return true
}

const plain = (n) => Boolean(n) && !n.parkour && !(n.toBreak && n.toBreak.length) && !(n.toPlace && n.toPlace.length)
const copyNode = (n, x, z) => Object.assign(Object.create(Object.getPrototypeOf(n)), n, { x, z, toBreak: [], toPlace: [], parkour: false })

/**
 * Straighten a pathfinder path in place. From where the bot stands, then from each corner that stays, it looks
 * for the farthest node it could walk straight to, and replaces the grid steps in between by points along that
 * line, about a block apart. Nodes that dig, place or jump stay exactly as they were, and so does everything on
 * another level. → how many stretches were straightened.
 */
function smoothPath (bot, path, { maxSeg = 24, movements = bot.pathfinder?.movements || null } = {}) {
  if (!path || path.length < 2 || !bot.entity) return 0
  let changed = 0
  let anchor = bot.entity.position
  let onGrid = false // the bot itself may be anywhere; later anchors are nodes
  let i = 0
  const cache = new Map()
  let cacheY = null
  while (i < path.length - 1) {
    const y = Math.floor(anchor.y + 0.01)
    if (cacheY !== y) { cache.clear(); cacheY = y }
    let best = -1
    if (!onGrid || plain(anchor)) {
      for (let j = i; j < path.length && j - i < maxSeg; j++) {
        const n = path[j]
        if (!plain(n) || Math.floor(n.y + 0.01) !== y) break
        if (j > i && clearLine(bot, anchor, n, y, movements, cache)) best = j
      }
    }
    if (best > i) {
      const end = path[best]
      const dx = end.x - anchor.x
      const dz = end.z - anchor.z
      const between = Math.max(0, Math.round(Math.hypot(dx, dz)) - 1)
      const pts = []
      for (let s = 1; s <= between; s++) pts.push(copyNode(path[i], anchor.x + dx * s / (between + 1), anchor.z + dz * s / (between + 1)))
      path.splice(i, best - i, ...pts)
      changed++
      i += pts.length
    }
    anchor = path[i]
    onGrid = true
    i++
  }
  return changed
}

/** Where a slide from (x, z) at speed (vx, vz) ends, and whether the body is fine all the way there. */
function safeToSlide (bot, from, y) {
  const speed = Math.hypot(from.vx, from.vz)
  if (speed < 0.02) return true
  const under = blockAt(bot, from.x, y - 1, from.z)
  if (!under || HAZARD_FLOOR.test(under.name)) return false // ice, slime: the slide is long; magma: don't linger
  const end = { x: from.x + from.vx * GROUND_SLIDE, z: from.z + from.vz * GROUND_SLIDE }
  for (const [ox, oz] of [[BODY, BODY], [BODY, -BODY], [-BODY, BODY], [-BODY, -BODY]]) {
    const floor = blockAt(bot, end.x + ox, y - 1, end.z + oz)
    if (!floor || floor.boundingBox !== 'block' || HAZARD_FLOOR.test(floor.name)) return false
    const feet = blockAt(bot, end.x + ox, y, end.z + oz)
    if (feet && HAZARD_IN.test(feet.name)) return false
  }
  return true
}

/**
 * Arrivals keep their momentum. The pathfinder's fullStop() clears the keys, zeroes the speed and may snap the
 * position; it runs inside the pathfinder's own tick handler, so this (a later handler in the same tick, before the
 * position goes to the server) puts speed and position back when the walk simply ended. Stops to dig or place stay
 * as the library makes them. Must be installed after the pathfinder plugin.
 */
function installNaturalStop (bot, { enabled = () => true } = {}) {
  if (bot._naturalStop) return bot._naturalStop
  let path = null
  let inTick = false
  let before = null
  const stats = { kept: 0, hard: 0 }
  bot.on('path_update', (r) => { path = r?.path || null })
  bot.prependListener('physicsTick', () => { inTick = true; before = null })
  const clear = bot.clearControlStates.bind(bot)
  bot.clearControlStates = function () {
    const e = bot.entity
    if (inTick && e) before = { vx: e.velocity.x, vz: e.velocity.z, x: e.position.x, z: e.position.z }
    return clear()
  }
  bot.on('physicsTick', () => {
    inTick = false
    const b = before
    before = null
    const e = bot.entity
    if (!b || !e || !enabled()) return
    if (e.velocity.x !== 0 || e.velocity.z !== 0) return // the keys were cleared, but nothing stopped it dead
    const moved = e.position.x !== b.x || e.position.z !== b.z
    if (!moved && !b.vx && !b.vz) return
    const working = bot.pathfinder?.isMining?.() || bot.pathfinder?.isBuilding?.() || (path && path.length && !plain(path[0]))
    if (working || !e.onGround || !safeToSlide(bot, b, Math.floor(e.position.y + 0.01))) { stats.hard++; return }
    e.velocity.x = b.vx
    e.velocity.z = b.vz
    e.position.x = b.x
    e.position.z = b.z
    stats.kept++
  })
  bot._naturalStop = { stats }
  return bot._naturalStop
}

/** Straighten every path the pathfinder plans (see smoothPath). */
function installSmoothPaths (bot, { enabled = () => true } = {}) {
  if (bot._smoothPaths) return bot._smoothPaths
  const stats = { paths: 0, straightened: 0 }
  bot.on('path_update', (r) => {
    if (!r?.path?.length || !enabled()) return
    try {
      stats.paths++
      stats.straightened += smoothPath(bot, r.path)
    } catch { /* the grid path stands */ }
  })
  bot._smoothPaths = { stats }
  return bot._smoothPaths
}

const PUSHABLE = /^(player|mob|animal|hostile|passive|water_creature|ambient|living)$/i

/** The game's push between two overlapping bodies, as the change to this one's speed: { x, z } or null. */
function pushFrom (me, other, myWidth = 0.6, myHeight = 1.8) {
  const ow = other.width ?? 0.6
  const oh = other.height ?? 1.8
  const dx = other.position.x - me.x
  const dz = other.position.z - me.z
  const reach = (myWidth + ow) / 2
  if (Math.abs(dx) >= reach || Math.abs(dz) >= reach) return null
  if (other.position.y >= me.y + myHeight || other.position.y + oh <= me.y) return null
  let d = Math.max(Math.abs(dx), Math.abs(dz))
  if (d < 0.01) return null
  d = Math.sqrt(d)
  const scale = Math.min(1, 1 / d) * 0.05 / d
  return { x: -dx * scale, z: -dz * scale }
}

/** Other players and creatures push it, as they push any player. Not while riding. */
function installBodies (bot, { enabled = () => true } = {}) {
  if (bot._bodies) return bot._bodies
  const stats = { pushes: 0 }
  bot.on('physicsTick', () => {
    const e = bot.entity
    if (!e || bot.vehicle || !enabled()) return
    for (const o of Object.values(bot.entities)) {
      if (o === e || !o.position || o.vehicle) continue
      if (o.type !== 'player' && !PUSHABLE.test(String(o.type || '')) && !PUSHABLE.test(String(o.kind || ''))) continue
      if (/^(armor_stand|item|experience_orb|arrow|marker)$/.test(String(o.name || ''))) continue
      if (Math.abs(o.position.x - e.position.x) > 2 || Math.abs(o.position.z - e.position.z) > 2) continue
      const p = pushFrom(e.position, o)
      if (!p) continue
      e.velocity.x += p.x
      e.velocity.z += p.z
      stats.pushes++
    }
  })
  bot._bodies = { stats }
  return bot._bodies
}

const DOOR = /^(?!iron_).*_(door|fence_gate)$/

/**
 * Closing doors behind it. A door or gate the pathfinder opens (it calls bot.activateBlock while walking) is
 * remembered; once the bot is through and a couple of blocks on, `shouldClose(block)` decides, and if yes it looks
 * back (`glance`), clicks it shut and walks on. A door someone else opened before stays as it was.
 */
function installDoors (bot, { enabled = () => true, shouldClose = () => true, glance = null, log = null } = {}) {
  if (bot._doors) return bot._doors
  const opened = [] // { pos, at, near (it got close after opening), closing }
  const stats = { opened: 0, closed: 0 }
  const activate = bot.activateBlock.bind(bot)
  let ours = false
  bot.activateBlock = function (block, ...rest) {
    try {
      if (!ours && block && DOOR.test(block.name) && enabled() && bot.pathfinder?.isMoving?.()) {
        const wasOpen = String(block.getProperties?.().open) === 'true'
        if (!wasOpen && !opened.some((d) => d.pos.equals(block.position))) { opened.push({ pos: block.position.clone(), at: Date.now(), near: false, closing: false }); stats.opened++ }
      }
    } catch { /* just open it */ }
    return activate(block, ...rest)
  }
  let tick = 0
  bot.on('physicsTick', () => {
    if (++tick % 4 || !opened.length || !bot.entity) return
    const me = bot.entity.position
    for (let i = opened.length - 1; i >= 0; i--) {
      const d = opened[i]
      const dist = Math.hypot(d.pos.x + 0.5 - me.x, d.pos.z + 0.5 - me.z)
      if (Date.now() - d.at > 20000 || dist > 6) { opened.splice(i, 1); continue }
      if (dist < 0.9) d.near = true
      if (!d.near || d.closing || dist < 1.7 || dist > 3.8) continue
      const block = blockAt(bot, d.pos.x, d.pos.y, d.pos.z)
      if (!block || !DOOR.test(block.name) || String(block.getProperties?.().open) !== 'true') { opened.splice(i, 1); continue }
      let yes = false
      try { yes = Boolean(shouldClose(block)) } catch { yes = false }
      if (!yes) { opened.splice(i, 1); continue }
      d.closing = true
      const centre = d.pos.offset(0.5, 0.6, 0.5)
      Promise.resolve(glance ? glance(centre, 700) : bot.lookAt(centre))
        .then(() => new Promise((resolve) => setTimeout(resolve, 180)))
        .then(() => {
          const b = blockAt(bot, d.pos.x, d.pos.y, d.pos.z)
          if (!b || String(b.getProperties?.().open) !== 'true' || !bot.entity || bot.entity.position.distanceTo(centre) > 4.4) return
          ours = true
          return Promise.resolve(activate(b)).then(() => { stats.closed++; log?.debug?.('closed the door behind it') }).finally(() => { ours = false })
        })
        .catch(() => { ours = false })
        .finally(() => { const k = opened.indexOf(d); if (k >= 0) opened.splice(k, 1) })
    }
  })
  bot._doors = { stats, opened }
  return bot._doors
}

module.exports = { smoothPath, clearLine, cellOk, safeToSlide, pushFrom, installNaturalStop, installSmoothPaths, installBodies, installDoors, DOOR }
