'use strict'

/**
 * natural.js — the small things about a body that a watching player notices when they're missing.
 *
 *   stops     The pathfinder ends every walk by zeroing its speed and snapping to the middle of the block
 *             (its fullStop). A person lets go of the keys and slides the last quarter block. Here an arrival keeps
 *             its momentum and its position, and so does walking up to something to dig or a door to open; only
 *             putting a block down still stops hard on the spot the planner counted on.
 *   routes    The pathfinder walks from block centre to block centre, so a trip across a field is a staircase of
 *             straight and diagonal bits. smoothPath turns open stretches into straight lines at any angle, with
 *             waypoints a block apart so everything that reads the path (sprint, stuck checks, the camera) still works.
 *             Only where the whole body stays over solid, harmless floor: never over a drop, lava or a doorway.
 *             Floors that aren't full blocks count when they can be walked without a jump (paths, farmland, slabs,
 *             carpets, soul sand: steps of up to 0.6), and so does open water, for swimming straight across.
 *   keys      Two layers that disagree about a key within one tick (the pathfinder lets go of sprint, the keyboard
 *             layer presses it again) sent the server a stop and a start twenty times a second. installKeys sends
 *             only what the key ends the tick as.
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
const WATER = /^(water|kelp|kelp_plant|seagrass|tall_seagrass)$/
const fullCube = (b) => Boolean(b && b.boundingBox === 'block' && (!b.shapes || (b.shapes.length === 1 && b.shapes[0][0] === 0 && b.shapes[0][1] === 0 && b.shapes[0][2] === 0 && b.shapes[0][3] === 1 && b.shapes[0][4] === 1 && b.shapes[0][5] === 1)))
const open = (b) => Boolean(b && b.boundingBox === 'empty' && !HAZARD_IN.test(b.name))

/**
 * How high a block's top stands in its cell, where a whole body can rest on it: { lo, hi } (0-1), or null when it
 * isn't something to stand on. Stairs give both of their steps; posts, walls and fences give null.
 */
function tops (b) {
  if (!b || b.boundingBox !== 'block') return null
  const sh = b.shapes
  if (!sh || !sh.length) return { lo: 1, hi: 1 }
  let hi = 0
  let lo = null
  for (const s of sh) {
    hi = Math.max(hi, s[4])
    if (s[0] <= 0.001 && s[2] <= 0.001 && s[3] >= 0.999 && s[5] >= 0.999) lo = Math.max(lo ?? 0, s[4]) // covers the whole cell
  }
  if (lo === null || hi > 1.001) return null
  return { lo, hi }
}

/**
 * Where a body stands in this column at node level y: { lo, hi } as heights in the world, or null when it can't.
 * On land: a floor it can rest on (a full block, or a path, farmland, slab or stair top no more than 0.6 lower),
 * maybe something low in the feet cell (a carpet, a bottom slab, thin snow), and room for the head. `wet` is the
 * rule for swimming along the surface instead: water at y, air above, nothing nasty below.
 */
function standAt (bot, cx, y, cz, movements = null, wet = false) {
  const floor = blockAt(bot, cx, y - 1, cz)
  const feet = blockAt(bot, cx, y, cz)
  const head = blockAt(bot, cx, y + 1, cz)
  if (!floor || !feet || !head) return null
  let at
  if (wet) {
    if (!WATER.test(feet.name) || !open(head) || /magma|bubble_column|lava/.test(floor.name)) return null
    at = { lo: y, hi: y }
  } else {
    if (HAZARD_FLOOR.test(floor.name) || !open(head)) return null
    if (open(feet)) {
      const t = tops(floor)
      if (!t || t.lo < 0.4) return null
      at = { lo: y - 1 + t.lo, hi: y - 1 + t.hi }
    } else {
      const t = tops(feet) // something low to step onto
      if (!t || t.hi > 0.6 || HAZARD_IN.test(feet.name) || HAZARD_FLOOR.test(feet.name) || floor.boundingBox !== 'block') return null
      at = { lo: y + t.lo, hi: y + t.hi }
      if (t.hi > 0.2) { const over = blockAt(bot, cx, y + 2, cz); if (!over || over.boundingBox === 'block') return null }
    }
  }
  if (movements) {
    if (movements.blocksToAvoid?.has(feet.type) || movements.blocksToAvoid?.has(floor.type) || movements.blocksToAvoid?.has(head.type)) return null
    for (const fn of movements.exclusionAreasStep || []) { try { if (fn(feet) > 0) return null } catch { return null } }
  }
  return at
}

/** May a body stand in this column at feet level y: harmless floor, room at feet and head height? */
function cellOk (bot, cx, y, cz, movements = null, wet = false) {
  return Boolean(standAt(bot, cx, y, cz, movements, wet))
}

const STEP = 0.6 // what the game walks up without a jump

/**
 * Can the whole body walk the straight line a → b at node level y? `margin` is the room to spare on each side
 * (wider for a walker that doesn't hold its line exactly), `wet` the swimming rule (default: is b in water?).
 * Every cell under the body must hold it, and no step up along the way may be higher than the game climbs itself.
 */
function clearLine (bot, a, b, y, movements = null, cache = new Map(), { margin = 0.08, wet = null } = {}) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz)
  const steps = Math.max(1, Math.ceil(len / 0.2))
  const r = BODY + margin
  if (wet === null) wet = WATER.test(blockAt(bot, b.x, y, b.z)?.name || '')
  let lastLo = null
  for (let s = 0; s <= steps; s++) {
    const x = a.x + dx * s / steps
    const z = a.z + dz * s / steps
    let lo = -Infinity
    let hi = -Infinity
    for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
      for (let cz = Math.floor(z - r); cz <= Math.floor(z + r); cz++) {
        const key = `${cx},${cz},${wet ? 1 : 0}`
        let at = cache.get(key)
        if (at === undefined) { at = standAt(bot, cx, y, cz, movements, wet); cache.set(key, at) }
        if (!at) return false
        lo = Math.max(lo, at.lo)
        hi = Math.max(hi, at.hi)
      }
    }
    if (lastLo !== null && hi - lastLo > STEP + 0.001) return false
    lastLo = lo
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
    // The level the planner would call this spot: a node's own, and for the bot the cell its feet are in (half a
    // block is added, so a path or a slab under it gives the cell above; in water, the top of the water).
    let y = onGrid ? Math.floor(anchor.y + 0.01) : Math.floor(anchor.y + 0.51)
    let wet = WATER.test(blockAt(bot, anchor.x, y, anchor.z)?.name || '')
    if (!onGrid && !wet && WATER.test(blockAt(bot, anchor.x, y - 1, anchor.z)?.name || '') && bot.entity.isInWater) { wet = true; y-- }
    if (wet && !onGrid) for (let k = 0; k < 3 && WATER.test(blockAt(bot, anchor.x, y + 1, anchor.z)?.name || ''); k++) y++
    if (cacheY !== y) { cache.clear(); cacheY = y }
    let best = -1
    if (!onGrid || plain(anchor)) {
      for (let j = i; j < path.length && j - i < maxSeg; j++) {
        const n = path[j]
        if (!plain(n) || Math.floor(n.y + 0.01) !== y) break
        if (WATER.test(blockAt(bot, n.x, y, n.z)?.name || '') !== wet) break // a line stays on land or in the water
        if (j > i && clearLine(bot, anchor, n, y, movements, cache, { wet })) best = j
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
  const stats = { kept: 0, hard: 0, soft: 0 }
  let doorNode = null // the node whose door it is walking up to
  bot.on('path_update', (r) => { path = r?.path || null })
  // Walking up to something to dig, or a door to open, needs no parade halt: a person is still moving when the
  // first swing lands. Putting a block down is different (the planner counted on the exact spot), and so is a jump.
  const softWork = (node) => {
    if (!node || node.parkour) return false
    const places = node.toPlace || []
    if (places.some((p) => !p.useOne)) return false
    if (bot.pathfinder?.isBuilding?.()) return node === doorNode // the door itself has left the list by now
    doorNode = places.length ? node : null
    return true
  }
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
    const next = path && path.length ? path[0] : null
    const working = bot.pathfinder?.isMining?.() || bot.pathfinder?.isBuilding?.() || (next && !plain(next))
    if (working && !softWork(next)) { stats.hard++; return }
    if (e.isInWater && !e.isInLava) {
      // In water nothing stops dead either: it drifts the last bit (the water does the braking).
      const end = blockAt(bot, b.x + b.vx * 4, e.position.y + 0.4, b.z + b.vz * 4)
      if (!end || !WATER.test(end.name)) { stats.hard++; return }
    } else if (!e.onGround || !safeToSlide(bot, b, Math.floor(e.position.y + 0.51))) { stats.hard++; return }
    e.velocity.x = b.vx
    e.velocity.z = b.vz
    e.position.x = b.x
    e.position.z = b.z
    if (working) stats.soft++; else stats.kept++
  })
  bot._naturalStop = { stats }
  return bot._naturalStop
}

/**
 * Keys the way a keyboard sends them: what a key is at the end of a tick, not every change of mind on the way.
 * Mineflayer writes a packet the moment sprint or sneak changes, so two layers that disagree within one tick (the
 * pathfinder lets go of sprint, the keyboard layer presses it again; in water the other way round) told the server
 * stop-start twenty times a second. Here those two keys are held back until the tick's handlers are done, and only
 * a real change goes out. Reading a key gives what was asked for last.
 */
function installKeys (bot) {
  if (bot._keys) return bot._keys
  const setRaw = bot.setControlState.bind(bot)
  const getRaw = bot.getControlState.bind(bot)
  const pending = new Map()
  const stats = { asked: 0, sent: 0 }
  let queued = false
  const flush = () => {
    queued = false
    for (const [k, v] of pending) {
      try { if (getRaw(k) !== v) { stats.sent++; setRaw(k, v) } } catch { /* disconnected */ }
    }
    pending.clear()
  }
  bot.setControlState = function (control, state) {
    if (control !== 'sprint' && control !== 'sneak') return setRaw(control, state)
    if (typeof state !== 'boolean') return setRaw(control, state) // let it complain as it always did
    stats.asked++
    pending.set(control, state)
    if (!queued) { queued = true; queueMicrotask(flush) }
  }
  bot.getControlState = function (control) {
    return pending.has(control) ? pending.get(control) : getRaw(control)
  }
  bot._keys = { stats, flush, raw: setRaw }
  return bot._keys
}

/** Where on a face (0-1 on each axis of the block) a click lands: near the middle, never the exact middle. */
function clickPoint (face, rnd = Math.random) {
  const g = () => Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd())
  const flat = () => Math.max(0.15, Math.min(0.85, 0.5 + g() * 0.14))
  return {
    x: face.x ? 0.5 + 0.5 * Math.sign(face.x) : flat(),
    // On a side face the height decides which half a slab or stair lands in: stay in the lower half, where the
    // exact middle counted too.
    y: face.y ? 0.5 + 0.5 * Math.sign(face.y) : 0.2 + rnd() * 0.28,
    z: face.z ? 0.5 + 0.5 * Math.sign(face.z) : flat()
  }
}

/** Blocks a plain click uses instead of placing against them. Whoever wants a block on top of one holds shift. */
const USED_BY_CLICK = /furnace$|smoker$|_table$|chest$|barrel$|shulker_box$|_door$|trapdoor$|fence_gate$|_button$|^lever$|anvil$|_bed$|hopper$|dropper$|dispenser$|crafter$|brewing_stand$|^loom$|^stonecutter$|^grindstone$|^lectern$|^beacon$|^repeater$|^comparator$|daylight_detector$|note_block$|jukebox$|^composter$|cauldron$|campfire$|^bell$|cake$|flower_pot$|^potted_|beehive$|bee_nest$|sign$|decorated_pot$|bookshelf$|_shelf$|respawn_anchor$|^dragon_egg$/

/**
 * Clicks land where a hand puts them. Mineflayer clicks the exact middle of the face (placing) or of the block
 * (using it) every single time; no mouse does that twice. Here each click without a point of its own gets one near
 * the middle of the face, and the look goes there with it.
 */
function installClicks (bot, { enabled = () => true } = {}) {
  if (bot._clicks) return bot._clicks
  const stats = { placed: 0, used: 0 }
  if (typeof bot._genericPlace === 'function') {
    const place = bot._genericPlace.bind(bot)
    // Is its own body in the cell the block would go into? The server refuses such a block without a word, and
    // Mineflayer then waits five seconds for an answer.
    const inCell = (c) => {
      const p = bot.entity?.position
      if (!p) return false
      return p.x + 0.3 > c.x && p.x - 0.3 < c.x + 1 && p.z + 0.3 > c.z && p.z - 0.3 < c.z + 1 && p.y + 1.8 > c.y && p.y < c.y + 1
    }
    const clearOf = async (c) => {
      const end = Date.now() + 700
      while (inCell(c) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 15))
    }
    // Shift down before the click, and the server told so: Mineflayer never does, and the route planner's own press
    // reaches the server after the click. Up a shaft from on top of its own furnace every block opened the furnace
    // instead, and with that window open its keys were dead: it stood there for three minutes.
    const shifted = async (ref, go) => {
      if (!ref?.name || !USED_BY_CLICK.test(ref.name)) return go()
      if (bot.currentWindow) { try { bot.closeWindow(bot.currentWindow) } catch { /* gone already */ } }
      const held = bot.getControlState?.('sneak')
      stats.shifted = (stats.shifted || 0) + 1
      bot.setControlState('sneak', true)
      bot._keys?.flush?.()
      bot._vanilla?.sendInput?.()
      try { return await go() } finally { if (!held) bot.setControlState('sneak', false) }
    }
    bot._genericPlace = function (ref, face, options = {}) { return shifted(ref, () => placeIt(ref, face, options)) }
    const placeIt = async (ref, face, options) => {
      // A block placed from a jump (a pillar, a tower on a route) has a window of a few ticks: click once the feet
      // are out of the cell, and without an eased look, or it goes out after they are back in it.
      if (bot.entity && ref?.position && face && (!bot.entity.onGround || inCell(ref.position.plus(face)))) {
        stats.timed = (stats.timed || 0) + 1
        await clearOf(ref.position.plus(face))
        bot._exactUntil = Date.now() + 400
      }
      if (!enabled() || !face || options.delta || options.half) return place(ref, face, options)
      stats.placed++
      const c = clickPoint(face)
      return place(ref, face, { ...options, delta: new Vec3(c.x, c.y, c.z) })
    }
  }
  if (typeof bot.activateBlock === 'function') {
    const use = bot.activateBlock.bind(bot)
    bot.activateBlock = function (block, direction, cursorPos, ...rest) {
      if (!enabled() || cursorPos || !block) return use(block, direction, cursorPos, ...rest)
      stats.used++
      const c = clickPoint(direction || { x: 0, y: 1, z: 0 })
      return use(block, direction, new Vec3(c.x, c.y, c.z), ...rest)
    }
  }
  bot._clicks = { stats }
  return bot._clicks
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

module.exports = { smoothPath, clearLine, cellOk, standAt, tops, installKeys, installClicks, clickPoint, safeToSlide, pushFrom, installNaturalStop, installSmoothPaths, installBodies, installDoors, DOOR }
