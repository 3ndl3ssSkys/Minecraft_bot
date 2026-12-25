'use strict'

/**
 * swim.js — swimming the way players do it.
 *
 * The physics library only knows wading: forward at 2 blocks a second, hold jump to float. And the pathfinder steers
 * through water by holding jump, so the bot crossed every lake bobbing along with its head out, like someone who
 * has never found the sprint key. Players swim: head under, sprint, and the body lies flat and goes where they look.
 *
 *   rules     Since 1.13 a player who sprints with their eyes under water is swimming. The rules, added here on top of
 *             the library's plain water movement: horizontal drag 0.9 instead of 0.8 (about twice the speed), no
 *             sinking, and the vertical speed follows the look direction (down at once, up only while there is water
 *             overhead or jump is held). Sneak sinks. Sprinting in water with the head out isn't possible.
 *   surface   Along a route through water it dips under, sprints, and rides just under the surface looking slightly
 *             up. When the air bar has gone down a way it kicks up (jump) so its face breaks the surface for a few
 *             ticks, still swimming, and goes on; if the air runs low all the same it lifts its head out and paddles
 *             until it has its breath back. At the bank it holds jump and climbs out. Beginners keep paddling.
 *   treading  In water with nothing to do it holds jump, like anyone waiting in a lake.
 *   diving    The pathfinder never goes under water. planDive finds a way through the water itself (a small 3D
 *             search), diveTo swims it, and air decides how far: it turns back while there is enough to reach the top.
 *
 *   banks     The route planner only leaves water where the shore is shallow: from deep water a bank level with the
 *             surface looks two blocks high to it, so a pool, a canal or a river between cliffs had no way out and
 *             no way across. The game does let a player out there (swim at the edge, hold jump). waterMoves adds
 *             the two steps the planner lacks: up to the top of the water, and out onto a block level with it.
 *
 *   the top   The library counts the body as out of the water once its feet are within 0.4 of the surface, and falls
 *             from there as through air. The game keeps the water's drag and the lift of the jump key until the
 *             feet leave it. waterBand turns such a tick back into a water tick, so holding jump bobs the way it
 *             does in the game (feet from about 0.45 under to 0.2 over the surface, most of the body out).
 *   boots     Depth Strider is read from the item the way each version stores it (the library only reads the old
 *             format, so on new versions it saw none), with the game's numbers.
 *
 *             The library moves the body before anything here runs, so the boots' extra push for the next tick is
 *             put into the speed ahead of time (`lead`) and taken out again when the water ends.
 *   shallows  Water stands as high as its level says (a thin flow is a ninth of a block). Standing on something tall
 *             inside a water block (a sunk chest), where the library sees no water, is walked with the water's drag.
 *
 * Limits: its body stays 1.8 tall for collisions here (a swimming player is 0.6), so it can't use one-block gaps.
 */

const { Vec3 } = require('vec3')

const DEG = Math.PI / 180
const wrap = (a) => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI
const WATER_PLANTS = /^(kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/
const SURFACE = 0.888 // how high the water stands in its top block
const RIDE = 0.1 // feet this far above the top water block's floor: the highest a swimmer rides (no water at y + 0.9)
const EYE_DIP = 0.111 // the game tests for water this far below the eyes
const EYES = 1.62
const SWIM_EYES = 0.4

function blockAt (bot, x, y, z) {
  try { return bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z))) } catch { return null }
}
function isWater (b) {
  if (!b) return false
  if (b.name === 'water' || WATER_PLANTS.test(b.name)) return true
  try { const w = b.getProperties?.().waterlogged; return w === true || w === 'true' } catch { return false }
}
const waterAt = (bot, x, y, z) => isWater(blockAt(bot, x, y, z))
const solid = (b) => Boolean(b && b.boundingBox === 'block')

/** How high the water stands in a block (0-1): 8/9 for still water, less by a ninth per flow level, full when falling. */
function waterHeight (b) {
  if (!b || b.name !== 'water') return SURFACE
  let level = 0
  try { level = Number(b.getProperties?.().level ?? b.metadata) || 0 } catch { level = 0 }
  return level >= 8 ? 1 : (8 - level) / 9
}

/** Is this point under water (inside a water block, and below the surface when it is the top one)? */
function submerged (bot, x, y, z) {
  const b = blockAt(bot, x, y, z)
  if (!isWater(b)) return false
  return waterAt(bot, x, y + 1, z) || y - Math.floor(y) < waterHeight(b)
}

/**
 * A tick the library walked as on dry ground while the feet stood in water: the water's drag and its small push
 * instead of the ground's. `dir` is the unit direction of the keys, `speed` the movement speed the library used.
 */
function wadeTick (vel, { dir = null, speed = 0.1, slip = 0.546 } = {}) {
  const dx = dir ? dir.x * 0.98 : 0; const dz = dir ? dir.z * 0.98 : 0
  vel.x = (vel.x / slip - dx * speed + dx * 0.02) * 0.8
  vel.z = (vel.z / slip - dz * speed + dz * 0.02) * 0.8
  return vel
}

/**
 * Depth Strider's two numbers for a tick in water: the drag and the push of the keys. `lib` gives what the physics
 * library does with a level it saw (its push goes toward 0.7, the game's toward the movement speed).
 */
function striderTerms (level, { onGround = false, swimming = false, speed = 0.1, lib = false } = {}) {
  const e = Math.min(Math.max(level, 0), 3) / 3 * (onGround ? 1 : 0.5)
  const f = swimming && !lib ? 0.9 : 0.8
  return { drag: f + (0.546 - f) * e, push: 0.02 + ((lib ? 0.7 : speed) - 0.02) * e }
}

/** The underside of the lowest solid block over a body with its feet here, when it is less than 2.45 up; else null. */
function roofOver (bot, pos) {
  let low = null
  for (const dx of [-0.29, 0.29]) {
    for (const dz of [-0.29, 0.29]) {
      for (let y = Math.floor(pos.y + 1.79); y <= Math.floor(pos.y + 2.45); y++) {
        if (solid(blockAt(bot, pos.x + dx, y, pos.z + dz)) && y >= pos.y + 1.79) { low = low === null ? y : Math.min(low, y); break }
      }
    }
  }
  return low
}

/** The y of the top water block above (or at) a point, or null when the point isn't in water. */
function topWater (bot, x, y, z, max = 48) {
  let cy = Math.floor(y)
  // (A body bobbing at the surface has the point half a block up its legs just over the water: look below too.)
  if (!waterAt(bot, x, cy, z)) { if (waterAt(bot, x, cy + 1, z)) cy++; else if (waterAt(bot, x, cy - 1, z)) cy--; else return null }
  for (let i = 0; i < max && waterAt(bot, x, cy + 1, z); i++) cy++
  return cy
}

/**
 * A tick the library ran as air while the feet were still in water, turned into the water tick the game runs there:
 * drag 0.8, the water's slight sinking instead of gravity, and the lift of a held jump key.
 */
function waterBand (vel, { gravity = 0.08, airDrag = 0.98, waterGravity = 0.005, jump = false } = {}) {
  const before = vel.y / airDrag + gravity
  vel.y = (before + (jump ? 0.04 : 0)) * 0.8 - waterGravity
  vel.x *= 0.8 / 0.91
  vel.z *= 0.8 / 0.91
  return vel
}

/**
 * Depth Strider for a tick the library ran without it: the drag drawn toward the ground's and the push toward
 * walking speed, by a third per level (half that with the feet off the bottom).
 * `dir` is the unit direction the keys push in (x, z), `speed` the movement speed attribute (0.1, sprinting 0.13).
 */
function striderTick (vel, { level = 0, onGround = false, dir = null, speed = 0.1 } = {}) {
  const e = Math.min(Math.max(level, 0), 3) / 3 * (onGround ? 1 : 0.5)
  if (!(e > 0)) return vel
  const drag = 0.8 + (0.546 - 0.8) * e
  const push = (speed - 0.02) * e * 0.98
  vel.x = (vel.x / 0.8 + (dir ? dir.x * push : 0)) * drag
  vel.z = (vel.z / 0.8 + (dir ? dir.z * push : 0)) * drag
  return vel
}

/** Depth Strider on its boots (0-3). */
function strider (bot) {
  try {
    const boots = bot.inventory?.slots?.[8]
    const e = (boots?.enchants || []).find((x) => x.name === 'depth_strider')
    return Math.min(3, e?.lvl || 0)
  } catch { return 0 }
}

/**
 * The swimming rules for one tick, applied to the speed the library left after its plain water tick:
 * the lighter drag, no sinking, and the vertical speed drawn toward the look direction.
 */
function swimPhysics (vel, { pitch = 0, jump = false, waterAbove = true, onGround = false, striderLevel = 0, dolphin = false, gravity = 0.005, drag = true } = {}) {
  if (!dolphin && drag) {
    const s = Math.min(striderLevel, 3) * (onGround ? 1 : 0.5) / 3
    const wade = 0.8 + (0.546 - 0.8) * s
    const swim = 0.9 + (0.546 - 0.9) * s
    vel.x *= swim / wade
    vel.z *= swim / wade
  }
  vel.y += gravity
  const d = Math.sin(pitch)
  if (d <= 0 || jump || waterAbove) vel.y += (d - vel.y) * (d < -0.2 ? 0.085 : 0.06)
  return vel
}

/** Units of air (of 20) a climb of `depth` blocks to the surface costs, with a little in hand. */
function airNeeded (depth) {
  return Math.min(19, Math.ceil((Math.max(0, depth) / 3 + 1.5) / 0.75) + 2)
}

/**
 * A way through water from `from` to the first cell `isEnd` accepts: cell positions (feet), or null.
 * A cell is swimmable when it is water with no solid block right above it (the body here is two cells tall); air
 * right above the water counts too, so a route may run along the surface.
 */
function planDive (bot, from, target, isEnd, { maxNodes = 6000, maxDist = 32 } = {}) {
  const cache = new Map()
  const key = (x, y, z) => `${x},${y},${z}`
  const free = (x, y, z) => {
    const k = key(x, y, z)
    let v = cache.get(k)
    if (v === undefined) {
      const b = blockAt(bot, x, y, z)
      const up = blockAt(bot, x, y + 1, z)
      v = Boolean(b && isWater(b) && !solid(b) && up && !solid(up) && !/lava|magma/.test(up.name) && !/lava/.test(b.name))
      cache.set(k, v)
    }
    return v
  }
  const sx = Math.floor(from.x); let sy = Math.floor(from.y); const sz = Math.floor(from.z)
  if (!free(sx, sy, sz)) { if (free(sx, sy - 1, sz)) sy--; else if (free(sx, sy + 1, sz)) sy++; else return null }
  const h = (x, y, z) => Math.hypot(x + 0.5 - target.x, y + 0.5 - target.y, z + 0.5 - target.z)
  const open = [{ x: sx, y: sy, z: sz, g: 0, f: h(sx, sy, sz), prev: null }]
  const seen = new Map([[key(sx, sy, sz), 0]])
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1]]
  let n = 0
  while (open.length && n++ < maxNodes) {
    let bi = 0
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i
    const cur = open.splice(bi, 1)[0]
    if (isEnd(cur)) {
      const out = []
      for (let c = cur; c; c = c.prev) out.unshift(new Vec3(c.x, c.y, c.z))
      return out
    }
    for (const [dx, dy, dz] of DIRS) {
      const x = cur.x + dx; const y = cur.y + dy; const z = cur.z + dz
      if (Math.abs(x - sx) > maxDist || Math.abs(y - sy) > maxDist || Math.abs(z - sz) > maxDist) continue
      if (!free(x, y, z)) continue
      if (dx && dz && (!free(cur.x + dx, y, cur.z) || !free(cur.x, y, cur.z + dz))) continue // no squeezing past corners
      const g = cur.g + (dx && dz ? 1.414 : 1)
      const k = key(x, y, z)
      if (seen.has(k) && seen.get(k) <= g) continue
      seen.set(k, g)
      open.push({ x, y, z, g, f: g + h(x, y, z), prev: cur })
    }
  }
  return null
}

/**
 * The moves out of water the planner lacks, for a node whose feet cell is water. `m` is the pathfinder's Movements
 * (getBlock(node, dx, dy, dz) → { liquid, safe, physical, height, position }), `make(x, y, z, cost)` builds a move.
 * → the moves to add: straight up while there is water above; from the top cell, onto a neighbouring block whose
 * top is level with that cell's top (never higher), with room for the body on it and over the water.
 */
function waterMoves (m, node, have = [], make = (x, y, z, cost) => ({ x, y, z, cost })) {
  const here = m.getBlock(node, 0, 0, 0)
  if (!here || !here.liquid || /lava/.test(here.name || '')) return []
  const up = m.getBlock(node, 0, 1, 0)
  const up2 = m.getBlock(node, 0, 2, 0)
  if (!up?.safe || !up2?.safe) return []
  const step = Number.isFinite(m.liquidCost) ? m.liquidCost : 1
  if (up.liquid) {
    // Up a waterfall is slow, its air runs out on the way, and it washes off: a few blocks at most.
    if ([1, 2, 3].every((i) => { const b = m.getBlock(node, 0, i, 0); return b?.name === 'water' && b.metadata >= 8 })) return []
    return /lava/.test(up.name || '') ? [] : [make(node.x, node.y + 1, node.z, 1 + step)]
  }
  const out = []
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const bank = m.getBlock(node, dx, 0, dz)
    if (!bank?.physical || bank.height - node.y > 1.001) continue
    const feet = m.getBlock(node, dx, 1, dz)
    const head = m.getBlock(node, dx, 2, dz)
    if (!feet?.safe || !head?.safe || feet.liquid || !feet.position) continue
    const p = feet.position
    if (have.some((n) => n.x === p.x && n.y === p.y && n.z === p.z && !(n.toBreak && n.toBreak.length) && !(n.toPlace && n.toPlace.length))) continue
    let extra = 0
    try { extra = m.exclusionStep ? m.exclusionStep(feet) : 0 } catch { extra = 0 }
    if (extra > 100) continue
    out.push(make(p.x, p.y, p.z, 2 + step + extra))
  }
  return out
}

/** Teach a Movements object the water moves (see waterMoves). `Move` is mineflayer-pathfinder's move class. */
function attachMoves (movements, Move, { enabled = () => true } = {}) {
  if (!movements || movements._waterMoves) return movements
  const base = movements.getNeighbors.bind(movements)
  movements.getNeighbors = function (node) {
    const out = base(node)
    try {
      if (enabled()) for (const mv of waterMoves(movements, node, out, (x, y, z, cost) => new Move(x, y, z, node.remainingBlocks, cost))) out.push(mv)
    } catch { /* the library's own moves stand */ }
    return out
  }
  movements._waterMoves = true
  return movements
}

/**
 * @param {object} bot
 * @param {object} o
 *   enabled()  swimming on (behavior.swimming)
 *   style()    'swim' (dips under and sprints) or 'paddle' (holds jump with its head out, like a beginner)
 *   busy()     true while something else has the body (a reflex): no treading, no steering
 */
function installSwimming (bot, o = {}) {
  if (bot._swim) return bot._swim
  const enabled = o.enabled || (() => true)
  const style = o.style || (() => 'swim')
  const busy = o.busy || (() => false)
  const st = { swimming: false, treading: false, diving: false, dipping: 0, ticks: 0, intent: null, gaspUntil: 0, cameUpAt: 0, surfacing: null }
  const stats = { swimTicks: 0, dips: 0, treadTicks: 0, dives: 0, gasps: 0, cameUp: 0, bandTicks: 0, wadeTicks: 0, striderTicks: 0, duckTicks: 0 }
  const modern = () => { try { return !bot.registry?.isOlderThan || !bot.registry.isOlderThan('1.13') } catch { return true } }
  const canSprint = () => (bot.food ?? 20) > 6
  const eyesUnder = () => { const p = bot.entity.position; return submerged(bot, p.x, p.y + (st.swimming ? SWIM_EYES : EYES) - EYE_DIP, p.z) }
  /** In water as the game counts it: the library's own test, or feet still in the water near the surface. */
  const wet = () => Boolean(bot.entity && (bot.entity.isInWater || st.band || st.wading))
  /** Room for the body with its feet at this point: nothing solid and no liquid in its box. */
  const roomAt = (x, y, z) => {
    for (const dx of [-0.3, 0.3]) {
      for (const dz of [-0.3, 0.3]) {
        for (const dy of [0, 0.9, 1.79]) {
          const b = blockAt(bot, x + dx, y + dy, z + dz)
          if (!b || solid(b) || /lava/.test(b.name)) return false
          if (isWater(b) && submerged(bot, x + dx, y + dy, z + dz)) return false
        }
      }
    }
    return true
  }
  /** The direction the movement keys push in (unit, world x/z), or null with none held. */
  const keyDir = () => {
    const f = (bot.getControlState('forward') ? 1 : 0) - (bot.getControlState('back') ? 1 : 0)
    const s = (bot.getControlState('right') ? 1 : 0) - (bot.getControlState('left') ? 1 : 0)
    const len = Math.hypot(f, s)
    if (len < 0.01) return null
    const yaw = Math.PI - bot.entity.yaw
    return { x: -(s * Math.cos(yaw) + f * Math.sin(yaw)) / len, z: (f * Math.cos(yaw) - s * Math.sin(yaw)) / len }
  }
  // A key let go in the same tick it was pressed must not still count as pressed (Mineflayer queues a jump on press).
  const set = (k, v) => { if (bot.getControlState(k) !== v) bot.setControlState(k, v); if (k === 'jump' && !v) bot.jumpQueued = false }

  /**
   * Pushed against a bank under a low ceiling (a flooded tunnel): the game's hop out of the water needs room for the
   * body 0.6 higher, which it hasn't got while bobbing at the top. Down a little first, then the hop happens.
   */
  const duck = () => {
    const e = bot.entity
    st.ducking = false
    if (e.isCollidedHorizontally && !e.onGround && bot.getControlState('forward') && !st.swimming && !st.diving && e.velocity.y < 0.15) {
      const roof = roofOver(bot, e.position)
      if (roof !== null && e.position.y + 2.4 > roof - 0.01 && roof - 2.45 > Math.floor(e.position.y) - 0.01) {
        set('jump', false)
        set('sneak', true)
        st.ducking = true
        stats.duckTicks++
      }
    }
    if (st.ducked && !st.ducking) set('sneak', false)
    st.ducked = st.ducking
  }

  bot.on('physicsTick', () => {
    const e = bot.entity
    if (!e) return
    st.ticks++
    const on = safe(enabled) !== false && modern() && !bot.vehicle
    let inWater = Boolean(e.isInWater) && !e.isInLava
    // The boots' push put in ahead of time for a water tick that didn't come: take it out again.
    if (st.lead && !inWater) {
      const k = e.onGround ? 0.546 : 0.91
      e.velocity.x -= st.lead.x * k; e.velocity.z -= st.lead.z * k
      st.lead = null
    }
    st.wading = false
    // Feet still in the water, though the library has stopped counting it: the game's water tick (see waterBand).
    st.band = on && !inWater && !e.isInLava && !e.onGround && !e.elytraFlying && submerged(bot, e.position.x, e.position.y + 0.001, e.position.z)
    if (st.band) {
      waterBand(e.velocity, { gravity: bot.physics?.gravity ?? 0.08, waterGravity: bot.physics?.waterGravity ?? 0.005, jump: !st.ducked && bot.getControlState('jump') })
      if (st.ducked) e.velocity.y -= 0.04 // (the keys as they were held in this tick, not what was pressed since)
      // The game's hop at a bank: pushed against something with room for the body 0.6 higher, out of any liquid.
      if (e.isCollidedHorizontally && roomAt(e.position.x + e.velocity.x, e.position.y + 0.6 + e.velocity.y, e.position.z + e.velocity.z)) e.velocity.y = bot.physics?.outOfLiquidImpulse ?? 0.3
      stats.bandTicks++
      inWater = true
    } else if (on && !inWater && !e.isInLava && e.onGround && !e.elytraFlying && submerged(bot, e.position.x, e.position.y + 0.001, e.position.z)) {
      // Standing on something tall inside a water block: the library walked this tick as on dry ground.
      wadeTick(e.velocity, { dir: keyDir(), speed: (bot.getControlState('sprint') ? 0.13 : 0.1) * (bot.getControlState('sneak') ? 0.3 : 1) })
      if (bot.getControlState('sprint')) safe(() => bot.setControlState('sprint', false))
      stats.wadeTicks++
      st.wading = true
    }
    if (!on || !inWater) {
      st.outTicks = (st.outTicks || 0) + 1
      // The top of a bob lifts the feet clear for a tick or two: the key stays down, as a player's finger does.
      if (st.treading && (!on || st.outTicks > 8 || e.onGround)) { st.treading = false; safe(() => bot.setControlState('jump', false)) }
      if (st.ducked) { if (on && st.outTicks <= 8) duck(); else { st.ducked = false; set('sneak', false) } }
      // A kick that carries it clear of the water for a moment doesn't end the swim (for the game it is still
      // touching the water); a few ticks later it is back in.
      if (on && st.swimming && st.outTicks <= 8 && !e.onGround && !e.isInLava && bot.getControlState('forward')) {
        const mine = st.intent && st.ticks - st.intent.tick <= 1 ? st.intent : null
        if (mine) for (const k of ['sprint', 'jump', 'sneak', 'forward']) if (k in mine) set(k, mine[k])
        return
      }
      st.swimming = false
      st.dipping = 0
      return
    }
    st.outTicks = 0
    // What route() asked for this tick stands, whoever touched the keys after it (the pathfinder lets go of sprint
    // and holds jump in water every tick, and listeners run in the order they were added).
    const mine = st.intent && st.ticks - st.intent.tick <= 1 ? st.intent : null
    if (mine) for (const k of ['sprint', 'jump', 'sneak', 'forward']) if (k in mine) set(k, mine[k])
    const sprint = bot.getControlState('sprint')
    const under = eyesUnder()
    // The game's own rule: sprinting with the eyes under water starts it; it lasts while sprinting in water.
    st.swimming = sprint && bot.getControlState('forward') && canSprint() && (st.swimming || under)
    if (sprint && !st.swimming) safe(() => bot.setControlState('sprint', false)) // no sprinting with the head out
    // Sneak sinks (the library leaves that out).
    if (bot.getControlState('sneak') && !e.onGround && !(st.band && st.ducked)) e.velocity.y -= 0.04
    // Depth Strider with the game's numbers, whatever the library made of it (it reads only the old item format,
    // and pushes toward the wrong speed where it does read it).
    const level = st.band ? 0 : strider(bot)
    if (level > 0) {
      const speed = bot.getControlState('sprint') ? 0.13 : 0.1
      const libLevel = bot.inventory?.slots?.[8]?.nbt ? level : 0
      const lib = striderTerms(libLevel, { onGround: e.onGround, lib: true })
      const real = striderTerms(level, { onGround: e.onGround, swimming: st.swimming, speed })
      e.velocity.x *= real.drag / lib.drag
      e.velocity.z *= real.drag / lib.drag
      // The library moves the body before this runs: the push it will leave out next tick goes in now.
      const dir = keyDir()
      const mag = 0.98 * (bot.getControlState('sneak') ? 0.3 : 1) * (real.push - lib.push)
      st.lead = dir ? { x: dir.x * mag, z: dir.z * mag } : null
      if (st.lead) { e.velocity.x += st.lead.x; e.velocity.z += st.lead.z }
      stats.striderTicks++
    } else if (st.lead) {
      e.velocity.x -= st.lead.x * 0.8; e.velocity.z -= st.lead.z * 0.8
      st.lead = null
    }
    if (st.swimming) {
      stats.swimTicks++
      swimPhysics(e.velocity, {
        pitch: e.pitch,
        jump: bot.getControlState('jump'),
        waterAbove: waterAt(bot, e.position.x, e.position.y + 0.9, e.position.z),
        onGround: e.onGround,
        striderLevel: 0,
        drag: !(level > 0), // with the boots the drag is already the game's
        dolphin: Boolean(e.effects && Object.values(e.effects).some((x) => x && x.id === 30)),
        gravity: bot.physics?.waterGravity ?? 0.005
      })
    }
    // Down on purpose (digging, looking into a chest): the air bar decides when that ends.
    if (st.diving && !st.following && !st.surfacing && Number.isFinite(bot.oxygenLevel) && st.ticks % 5 === 0) {
      const p = e.position
      const top = topWater(bot, p.x, p.y + 0.5, p.z)
      if (submerged(bot, p.x, p.y + 1.62, p.z) && bot.oxygenLevel <= airNeeded(top === null ? 0 : top + 1 - p.y)) comeUp()
    }
    duck()
    // Treading water: nothing is steering it, so it keeps its head up like anyone waiting in a lake.
    const steered = mine || st.diving || safe(busy) || bot.pathfinder?.isMoving?.() || bot.getControlState('forward') || bot.getControlState('back')
    // Knee-deep (one block of water over solid ground), or standing with its head out: nothing to tread.
    const topHere = topWater(bot, e.position.x, e.position.y + 0.5, e.position.z)
    const standing = (topHere !== null && solid(blockAt(bot, e.position.x, topHere - 1, e.position.z))) ||
      (e.onGround && !submerged(bot, e.position.x, e.position.y + 1.62, e.position.z))
    if (!steered && standing) {
      if (st.treading) { st.treading = false; set('jump', false) }
    } else if (!steered) {
      // What everyone does: hold the jump key. The game lifts it until its feet are near the surface and lets it
      // bob there, most of the body out of the water.
      st.treading = true
      stats.treadTicks++
      set('jump', true)
    } else if (st.treading) {
      st.treading = false
      if (!bot.pathfinder?.isMoving?.()) set('jump', false)
    }
  })

  /**
   * Keys and pitch for following a route through water (look.js turns the camera's yaw as on land).
   * → { pitch, handled }: handled false means "paddle": the pathfinder's own jump-and-forward stands.
   * `next` is the node it is heading for, `after` the one behind it.
   */
  function route (next, after = null) {
    const r = steer(next, after)
    if (r.handled) { const yaw = alongWall(next); if (yaw !== null) r.yaw = yaw }
    st.intent = r.handled ? { tick: st.ticks, sprint: bot.getControlState('sprint'), jump: bot.getControlState('jump'), sneak: bot.getControlState('sneak'), forward: true } : null
    return r
  }
  /**
   * Swimming at a point round the corner of a rock: straight at it, most of the stroke goes into the wall and a
   * current can cancel the rest (it stayed on one spot for a minute that way). Along the wall first, then round.
   */
  function alongWall (next) {
    const e = bot.entity
    if (!next || !e) { st.along = null; return null }
    const d = { x: next.x - e.position.x, z: next.z - e.position.z }
    if (e.isCollidedHorizontally && !st.along) {
      const held = Math.abs(e.velocity.x) < 1e-6 ? 'x' : Math.abs(e.velocity.z) < 1e-6 ? 'z' : null
      const free = held === 'x' ? 'z' : 'x'
      // Only when it really pushes against that side, and the way along it leads nearer.
      if (held && Math.abs(e.velocity[free]) >= 1e-6 && Math.abs(d[held]) > 0.2 && Math.abs(d[free]) > 0.12) st.along = { free, sign: Math.sign(d[free]), until: st.ticks + 40 }
    }
    const a = st.along
    if (!a) return null
    if (st.ticks > a.until || d[a.free] * a.sign < 0.08) { st.along = null; return null }
    return a.free === 'x' ? -a.sign * Math.PI / 2 : a.sign > 0 ? Math.PI : 0
  }
  function steer (next, after) {
    const e = bot.entity
    if (safe(enabled) === false || !modern() || safe(style) !== 'swim' || !e || e.isInLava) return { handled: false }
    if (!e.isInWater && !st.band) {
      // Mid-kick, just clear of the water: keep swimming.
      if (!st.swimming || e.onGround) return { handled: false }
      set('sneak', false); set('forward', true); set('sprint', true); set('jump', false)
      return { handled: true, pitch: 0 }
    }
    const p = e.position
    const top = topWater(bot, p.x, p.y + 0.5, p.z)
    if (top === null) return { handled: false }
    // Short of breath: head out of the water until the air is back (the pathfinder's paddle does that).
    const air = Number.isFinite(bot.oxygenLevel) ? bot.oxygenLevel : 20
    if (air <= 8 && Date.now() > st.gaspUntil) { st.gaspUntil = Date.now() + 6000; stats.gasps++ }
    if (Date.now() < st.gaspUntil) {
      if (air >= 19) st.gaspUntil = 0
      else { st.dipping = 0; set('sneak', false); set('sprint', false); set('forward', true); set('jump', true); return { handled: true, pitch: 0 } }
    }
    const nodeWet = (n) => Boolean(n) && (waterAt(bot, n.x, n.y, n.z) || waterAt(bot, n.x, n.y - 1, n.z) && !solid(blockAt(bot, n.x, n.y - 1, n.z)))
    const close = next ? Math.hypot(next.x - p.x, next.z - p.z) : 9
    // The bank: the way on is land (or a step up out of the water). Jump, and the push at the edge lifts it out.
    const leaving = (next && !nodeWet(next) && close < 2.2) || (next && nodeWet(next) && after && !nodeWet(after) && close < 0.9)
    const shallow = solid(blockAt(bot, p.x, top - 1, p.z)) // one deep: it is wading, feet on the bottom
    if (leaving || shallow) {
      st.dipping = 0
      set('sneak', false)
      set('forward', true)
      set('jump', Boolean(leaving || e.isCollidedHorizontally)) // wading is just walking; a ledge or the bank takes a jump
      if (st.swimming) set('sprint', true)
      return { handled: true, pitch: (leaving ? 6 : -4) * DEG }
    }
    set('forward', true)
    if (!st.swimming) {
      // Head under first: let go of jump, sink (sneak hurries it), then sprint.
      const under = eyesUnder()
      set('jump', false)
      if (!under) {
        // Sneak only until the sinking it has will carry the eyes under: holding it longer drops it a block too deep.
        const soon = submerged(bot, p.x, p.y + 1.62 + e.velocity.y * 4, p.z)
        if (!st.dipping) stats.dips++
        st.dipping++
        set('sneak', st.dipping > 2 && !soon)
        set('sprint', false)
        return { handled: true, pitch: -12 * DEG }
      }
      st.dipping = 0
      if (!canSprint()) { set('sneak', false); set('jump', true); return { handled: true, pitch: 0 } } // too hungry to swim: paddle
      set('sneak', false)
      set('sprint', true)
      return { handled: true, pitch: 14 * DEG } // already levelling out: the swim starts next tick
    }
    set('sneak', false)
    set('sprint', true)
    // Riding just under the surface: a little up-look brings it to the top and the game holds it there. With the
    // air bar a third down it kicks up for a breath: jump lifts the face out for a few ticks without ending the swim.
    const ride = top + RIDE
    const low = ride - p.y
    if (air <= 13) st.breath = true
    if (air >= 17) st.breath = false
    set('jump', Boolean(st.breath) && low < 0.6)
    return { handled: true, pitch: Math.max(-20, Math.min(22, 4 + low * 30)) * DEG }
  }

  /** Out of air down there: drop what it is doing and go up. Whoever was digging finds `cameUpAt` set. */
  function comeUp () {
    if (st.surfacing) return st.surfacing
    stats.cameUp++
    st.cameUpAt = Date.now()
    safe(() => bot.stopDigging())
    st.surfacing = surface({}).catch(() => false).then((ok) => { st.surfacing = null; return ok })
    return st.surfacing
  }

  /** At the top: wait until the air bar is (nearly) full again. */
  async function breathe ({ signal = null, timeoutMs = 9000 } = {}) {
    if (st.surfacing) await st.surfacing
    const e = bot.entity
    if (wet() && submerged(bot, e.position.x, e.position.y + 1.62, e.position.z)) await surface({ signal })
    const until = Date.now() + timeoutMs
    while (Number.isFinite(bot.oxygenLevel) && bot.oxygenLevel < 18 && Date.now() < until && !signal?.aborted) await tick()
    return true
  }

  /** Come up for air: straight up where it can, else along a planned way to the nearest surface. */
  async function surface ({ signal = null, timeoutMs = 20000 } = {}) {
    const e = bot.entity
    if (!wet()) return true
    st.diving = true
    const until = Date.now() + timeoutMs
    try {
      let path = null
      const p0 = e.position
      const top0 = topWater(bot, p0.x, p0.y + 0.5, p0.z)
      if (top0 === null || solid(blockAt(bot, p0.x, top0 + 1, p0.z))) {
        path = planDive(bot, p0, p0.offset(0, 24, 0), (c) => !waterAt(bot, c.x, c.y + 1, c.z) && !solid(blockAt(bot, c.x, c.y + 1, c.z)))
      }
      if (path) await follow(path, { signal, until, air: false })
      while (Date.now() < until && !signal?.aborted && wet() && submerged(bot, bot.entity.position.x, bot.entity.position.y + 1.62, bot.entity.position.z)) {
        set('sneak', false); set('sprint', false); set('forward', false); set('jump', true)
        await tick()
      }
      return !submerged(bot, bot.entity.position.x, bot.entity.position.y + 1.62, bot.entity.position.z)
    } finally {
      st.diving = false
      for (const k of ['forward', 'sprint', 'sneak']) safe(() => bot.setControlState(k, false))
    }
  }

  const tick = () => new Promise((resolve) => { const t = setTimeout(done, 120); function done () { clearTimeout(t); bot.removeListener('physicsTick', done); resolve() } bot.once('physicsTick', done) })
  const lookRaw = (yaw, pitch) => { const raw = bot._human?.raw || bot.look; return Promise.resolve(raw.call(bot, yaw, pitch, true)).catch(() => {}) }

  /** Swim along cell waypoints. → 'done' | 'air' (turned back for air) | 'stuck' | 'aborted'. */
  async function follow (cells, { signal = null, until = Date.now() + 30000, air = true, skill = 0.5 } = {}) {
    let i = 0
    let stuckAt = Date.now()
    let last = bot.entity.position.clone()
    st.following = true
    try { return await run() } finally { st.following = false }
    async function run () {
    while (i < cells.length) {
      if (signal?.aborted) return 'aborted'
      if (Date.now() > until) return 'stuck'
      const e = bot.entity
      if (!e) return 'aborted'
      const p = e.position
      if (air && Number.isFinite(bot.oxygenLevel)) {
        const top = topWater(bot, p.x, p.y + 0.5, p.z)
        const depth = top === null ? 0 : top + 1 - p.y
        if (bot.oxygenLevel <= airNeeded(depth) && submerged(bot, p.x, p.y + 1.62, p.z)) return 'air'
      }
      const c = cells[i]
      const tx = c.x + 0.5; const ty = c.y + 0.1; const tz = c.z + 0.5
      const dx = tx - p.x; const dy = ty - p.y; const dz = tz - p.z
      const flat = Math.hypot(dx, dz)
      if (flat < 0.5 && Math.abs(dy) < 0.6) { i++; continue }
      // Passed it on the way to the next one: don't turn back for it.
      if (i < cells.length - 1 && Math.hypot(cells[i + 1].x + 0.5 - p.x, cells[i + 1].y + 0.1 - p.y, cells[i + 1].z + 0.5 - p.z) < Math.hypot(cells[i + 1].x - c.x, cells[i + 1].y - c.y, cells[i + 1].z - c.z) * 0.8) { i++; continue }
      const yawTo = flat > 0.15 ? Math.atan2(-dx, -dz) : e.yaw
      const turn = wrap(yawTo - e.yaw)
      const yaw = e.yaw + Math.sign(turn) * Math.min(Math.abs(turn), (12 + 24 * skill) * DEG)
      if (flat < 0.45) { // less than what counts as there, or it hangs in the ring between the two
        // Straight up or down: let go of forward (and so of the swim), and sink or rise on the spot.
        set('forward', false); set('sprint', false)
        set('sneak', dy < -0.2); set('jump', dy > 0.2)
        await lookRaw(yaw, e.pitch + ((dy < 0 ? -50 : 30) * DEG - e.pitch) * 0.2)
      } else {
        const want = Math.max(-80 * DEG, Math.min(80 * DEG, Math.atan2(dy, flat) * 1.5))
        set('sneak', false)
        set('forward', Math.abs(turn) < 70 * DEG)
        const under = eyesUnder()
        if (st.swimming || under) { set('sprint', canSprint()); set('jump', false) } else { set('sprint', false); set('jump', dy > 0.3) }
        await lookRaw(yaw, e.pitch + (want - e.pitch) * 0.3)
      }
      await tick()
      if (bot.entity.position.distanceTo(last) > 0.4) { last = bot.entity.position.clone(); stuckAt = Date.now() }
      if (Date.now() - stuckAt > 2500) return 'stuck'
    }
    return 'done'
    }
  }

  /**
   * Dive to where `isEnd(cell)` holds (cells are feet positions in water), near `target`.
   * → { ok, why } with why: 'arrived' | 'no way' | 'air' | 'stuck' | 'aborted' | 'not in water'.
   * It stays down afterwards (st.diving) until release() or surface(): the caller has work to do there.
   */
  async function diveTo (target, isEnd, { signal = null, timeoutMs = 25000, skill = 0.5, maxDist = 32, maxNodes = 6000 } = {}) {
    const e = bot.entity
    if (!wet()) return { ok: false, why: 'not in water' }
    const cells = planDive(bot, e.position, target, isEnd, { maxDist, maxNodes })
    if (!cells) return { ok: false, why: 'no way' }
    // Enough air for the trip down and back up? If not, breathe first.
    if (Number.isFinite(bot.oxygenLevel) && bot.oxygenLevel < 14 && !submerged(bot, e.position.x, e.position.y + 1.62, e.position.z)) {
      const t0 = Date.now()
      while (bot.oxygenLevel < 18 && Date.now() - t0 < 6000 && !signal?.aborted) await tick()
    }
    st.diving = true
    stats.dives++
    const r = await follow(cells, { signal, until: Date.now() + timeoutMs, skill })
    for (const k of ['forward', 'sprint', 'sneak', 'jump']) safe(() => bot.setControlState(k, false))
    if (r === 'done') return { ok: true, why: 'arrived', cells: cells.length }
    st.diving = false
    if (r === 'air') { st.cameUpAt = Date.now(); await surface({ signal }); return { ok: false, why: 'air' } }
    return { ok: false, why: r }
  }

  bot._swim = {
    state: st,
    stats,
    route,
    diveTo,
    surface,
    breathe,
    comeUp,
    release: () => { st.diving = false },
    isSwimming: () => st.swimming,
    wet,
    stayDown: (on) => { st.diving = Boolean(on) }
  }
  return bot._swim
}

function safe (fn) { try { return fn() } catch { return false } }

module.exports = { installSwimming, roofOver, waterMoves, attachMoves, swimPhysics, planDive, airNeeded, submerged, topWater, isWater, waterAt, strider, SURFACE, RIDE, waterBand, striderTick, EYE_DIP, waterHeight, wadeTick, striderTerms }
