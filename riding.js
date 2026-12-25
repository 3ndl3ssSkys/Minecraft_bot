'use strict'

/**
 * riding.js — steering boats and horses.
 *
 * In the game the rider's own client moves the vehicle: it works out the boat's or the horse's motion and tells the
 * server where it now is. The client library doesn't do that (it can only sit), so this file does:
 *
 *   boatStep / steedStep   one game tick of motion, with the game's own numbers (a boat tops out at 8 blocks/s on
 *                          water; a horse runs at its own speed, steps up one block and falls)
 *   findPath               A* over water cells (boat) or ground (horse); partial when the place is out of sight
 *   Rider.go(target)       plans, steers, and sends what a client sends each tick (look, keys, paddles, position)
 *
 * Actions: rideTo (a boat it's in, one next to it, or one it carries, put on the water and picked up after; or its own
 * saddled horse, donkey, mule or camel), and a dismount that works on 1.21.3+ (the library's presses the wrong key).
 * gotoGoal uses beforeWalking(): mounted and going far, it rides there; otherwise it gets off first.
 */

const { Vec3 } = require('vec3')

const BOAT = /(^|_)(boat|raft)$/
const STEED = /^(horse|donkey|mule|camel|camel_husk|skeleton_horse|zombie_horse)$/
/** Mounts that float with a rider on them (the game's can_float_while_ridden list, from 1.21.11). */
const FLOATERS = /^(horse|zombie_horse|mule|donkey|camel|camel_husk)$/
const FLOAT_DEPTH = 0.4 // how deep a floating mount's feet ride under the surface
const WATER_TOP = 8 / 9
const WATER = /^(water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/
const HAZARD = /^(lava|magma_block|cactus|campfire|soul_campfire|fire|soul_fire|sweet_berry_bush|powder_snow|wither_rose)$/
const BOAT_HALF = 0.6875
const BOAT_HEIGHT = 0.5625
const STEED_HALF = 0.7
const STEED_HEIGHT = 2.5 // the horse and the rider's head
const HORSE_SIZE = { half: STEED_HALF, height: STEED_HEIGHT }
/** The footprint of what it rides: a camel is 1.7 wide and taller than a horse. */
const steedSize = (entity, bot = null) => {
  const size = /^camel/.test(String(entity?.name || '')) ? { half: 0.85, height: 3 } : { ...HORSE_SIZE }
  let modern = false
  try { modern = Boolean(bot?.registry?.isNewerOrEqualTo?.('1.21.11')) } catch { modern = false }
  size.floats = modern && FLOATERS.test(String(entity?.name || ''))
  return size
}

const rad = (deg) => (deg * Math.PI) / 180
const wrap = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
/** The game's yaw (degrees) that faces along (dx, dz). */
const yawTo = (dx, dz) => (Math.atan2(-dx, dz) * 180) / Math.PI

function vehicleKind (e) {
  const n = String(e?.name || '')
  return BOAT.test(n) ? 'boat' : STEED.test(n) ? 'steed' : null
}

/** The collision boxes of a block as [x0, y0, z0, x1, y1, z1] in block-local numbers. */
function boxesOf (b) {
  if (!b || b.boundingBox !== 'block') return []
  return b.shapes && b.shapes.length ? b.shapes : [[0, 0, 0, 1, 1, 1]]
}

/** Does a box around (x, z) from y to y + height hit anything solid? */
function collides (blockAt, x, y, z, half, height) {
  const x0 = x - half; const x1 = x + half; const z0 = z - half; const z1 = z + half
  const y0 = y + 0.001; const y1 = y + height
  for (let bx = Math.floor(x0); bx <= Math.floor(x1); bx++) {
    for (let bz = Math.floor(z0); bz <= Math.floor(z1); bz++) {
      for (let by = Math.floor(y0) - 1; by <= Math.floor(y1); by++) {
        for (const s of boxesOf(blockAt(new Vec3(bx, by, bz)))) {
          if (bx + s[3] > x0 && bx + s[0] < x1 && bz + s[5] > z0 && bz + s[2] < z1 && by + s[4] > y0 && by + s[1] < y1) return true
        }
      }
    }
  }
  return false
}

/** The highest floor under a footprint that can be stood on from y (at most `step` up, `down` below), or null. */
function supportTop (blockAt, x, y, z, half, { step = 1, down = 6 } = {}) {
  const x0 = x - half; const x1 = x + half; const z0 = z - half; const z1 = z + half
  let best = null
  for (let bx = Math.floor(x0); bx <= Math.floor(x1); bx++) {
    for (let bz = Math.floor(z0); bz <= Math.floor(z1); bz++) {
      for (let by = Math.floor(y + step); by >= Math.floor(y - down); by--) {
        let top = null
        for (const s of boxesOf(blockAt(new Vec3(bx, by, bz)))) {
          if (bx + s[3] > x0 && bx + s[0] < x1 && bz + s[5] > z0 && bz + s[2] < z1) {
            const t = by + s[4]
            if (t <= y + step + 0.001 && (top === null || t > top)) top = t
          }
        }
        if (top !== null) { if (best === null || top > best) best = top; break }
      }
    }
  }
  return best
}

/**
 * Where a floating mount's feet ride in the column (x, z) near height y: under the top of water at least two blocks
 * deep, or null (no water there, or shallow enough to wade).
 */
function swimLevel (blockAt, x, z, y) {
  const wet = (yy) => { const b = blockAt(new Vec3(x, yy, z)); return Boolean(b && WATER.test(b.name)) }
  for (let yy = Math.floor(y) + 1; yy >= Math.floor(y) - 4; yy--) {
    if (!wet(yy)) continue
    if (wet(yy + 1)) return null // under water here: not somewhere to plan from
    return wet(yy - 1) ? yy + WATER_TOP - FLOAT_DEPTH : null
  }
  return null
}

// ---------------------------------------------------------------------------
// One tick of motion
// ---------------------------------------------------------------------------

/**
 * A boat's tick. s: { x, z, vx, vz, yaw, spin }; input: { forward, back, left, right }; friction 0.9 on water
 * (the game uses the block's slipperiness on land and ice). Returns the same object, moved.
 */
function boatStep (s, input = {}, friction = 0.9) {
  s.vx *= friction; s.vz *= friction; s.spin *= friction
  let f = 0
  if (input.left) s.spin -= 1
  if (input.right) s.spin += 1
  if (Boolean(input.left) !== Boolean(input.right) && !input.forward && !input.back) f += 0.005
  s.yaw += s.spin
  if (input.forward) f += 0.04
  if (input.back) f -= 0.005
  s.vx += -Math.sin(rad(s.yaw)) * f
  s.vz += Math.cos(rad(s.yaw)) * f
  s.x += s.vx; s.z += s.vz
  return s
}

/** Which keys a boat driver holds to get to (tx, tz). `stopAt`: how close is close enough. */
function boatKeys (s, tx, tz, stopAt = 2) {
  const dx = tx - s.x; const dz = tz - s.z
  const dist = Math.hypot(dx, dz)
  const speed = Math.hypot(s.vx, s.vz)
  // Where the bow will point once the spin dies down: start straightening before it's there.
  const diff = wrap(yawTo(dx, dz) - (s.yaw + s.spin * 5))
  const now = wrap(yawTo(dx, dz) - s.yaw)
  return {
    left: diff < -3,
    right: diff > 3,
    forward: Math.abs(now) < 50 && dist - stopAt > speed * 9, // it glides about nine times its speed
    back: false
  }
}

/**
 * A horse's tick on flat ground: turns toward `wantYaw` (the rider's look), speeds up by the game's ground friction.
 * s: { x, z, yaw, v }. Returns the step it wants to take { dx, dz }; the caller checks the ground (moveSteed).
 */
function steedStep (s, wantYaw, throttle, maxSpeed, swim = false) {
  s.yaw += clamp(wrap(wantYaw - s.yaw), -25, 25)
  // Afloat it is the water that sets the pace, whatever the horse: drag 0.8 and the small push anything gets in water.
  if (swim) s.v = s.v * 0.8 + 0.02 * 0.98 * clamp(throttle, 0, 1)
  else s.v = s.v * 0.546 + maxSpeed * 0.454 * clamp(throttle, 0, 1)
  return { dx: -Math.sin(rad(s.yaw)) * s.v, dz: Math.cos(rad(s.yaw)) * s.v }
}

/**
 * Apply a horse's step against the world: steps up to one block, falls with gravity, stops at walls (sliding along
 * one axis if it can). s: { x, y, z, vy, onGround }. Returns false when it couldn't move at all.
 */
function moveSteed (blockAt, s, dx, dz, size = HORSE_SIZE) {
  const tryTo = (nx, nz) => {
    const g = supportTop(blockAt, nx, s.y, nz, size.half)
    const ny = g !== null && g > s.y && (s.onGround || s.swim) ? g : s.y
    if (collides(blockAt, nx, ny, nz, size.half, size.height)) return false
    s.x = nx; s.z = nz; s.y = ny
    return true
  }
  const moved = tryTo(s.x + dx, s.z + dz) || (Math.abs(dx) > 1e-4 && tryTo(s.x + dx, s.z)) || (Math.abs(dz) > 1e-4 && tryTo(s.x, s.z + dz))
  const g = supportTop(blockAt, s.x, s.y, s.z, size.half, { step: 0 })
  const afloat = size.floats ? swimLevel(blockAt, Math.floor(s.x), Math.floor(s.z), s.y) : null
  if (afloat !== null && (g === null || g < afloat) && s.y <= afloat + 0.5) {
    // Deep water under a mount that floats: it rides with its back out, drawn to that level.
    s.y += clamp(afloat - s.y, -0.12, 0.06)
    s.vy = 0; s.onGround = false; s.swim = true
    return moved
  }
  s.swim = false
  if (g === null || g < s.y - 0.001) {
    s.vy = ((s.vy || 0) - 0.08) * 0.98
    const ny = s.y + s.vy
    if (g !== null && ny <= g) { s.y = g; s.vy = 0; s.onGround = true } else { s.y = ny; s.onGround = false }
  } else { s.vy = 0; s.onGround = true }
  return moved
}

/** A horse's top speed in blocks per tick from its movement speed attribute (0.225 is an average horse). */
function steedSpeed (entity) {
  const a = entity?.attributes || {}
  const attr = a['minecraft:movement_speed'] || a['minecraft:generic.movement_speed'] || a['generic.movement_speed'] || a['generic.movementSpeed']
  const base = Number(attr?.value)
  return (Number.isFinite(base) && base > 0 ? base : entity?.name === 'camel' ? 0.09 : 0.225) * 2.108
}

// ---------------------------------------------------------------------------
// Where it can go
// ---------------------------------------------------------------------------

/** stand(x, z, y) for a boat: the water cell at that level, with room for the hull on all four sides. */
function waterStand (blockAt) {
  const at = (x, y, z) => blockAt(new Vec3(x, y, z))
  const open = (x, y, z) => {
    const b = at(x, y, z); const up = at(x, y + 1, z)
    return Boolean(b && up && WATER.test(b.name) && !WATER.test(up.name) && (up.boundingBox !== 'block' || up.name === 'lily_pad'))
  }
  return (x, z, y) => (open(x, y, z) && open(x + 1, y, z) && open(x - 1, y, z) && open(x, y, z + 1) && open(x, y, z - 1) ? { y } : null)
}

/**
 * stand(x, z, y) for a horse in the middle of that column: the floor under its whole body (it is 1.4 blocks wide, so
 * it rests on the highest block it overlaps), with room for it and the rider, and nothing harmful to step in.
 * The same footprint the mover uses, so a route the planner finds is one the horse fits through: that keeps it one
 * block clear of walls and trunks.
 */
function landStand (blockAt, size = HORSE_SIZE) {
  return (x, z, y) => {
    const cx = x + 0.5; const cz = z + 0.5
    const top = supportTop(blockAt, cx, y, cz, size.half, { step: 1, down: 4 })
    const afloat = size.floats ? swimLevel(blockAt, x, z, y) : null
    if (afloat !== null && (top === null || top < afloat)) { // deep water, and a mount that floats: it swims it, slowly
      return collides(blockAt, cx, afloat, cz, size.half, size.height) ? null : { y: afloat, cost: 3, swim: true }
    }
    if (top === null) return null
    if (collides(blockAt, cx, top, cz, size.half, size.height)) return null
    let wet = false
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const yy of [Math.ceil(top) - 1, Math.floor(top + 0.01)]) {
          const b = blockAt(new Vec3(x + dx, yy, z + dz))
          if (!b) return null // not loaded: unknown ground
          if (HAZARD.test(b.name)) return null
          if (!dx && !dz && WATER.test(b.name)) wet = true
        }
      }
    }
    const chest = blockAt(new Vec3(x, Math.floor(top + 1.01), z))
    if (chest && WATER.test(chest.name)) return null // deep water: a mount that sinks throws its rider there
    return { y: top, cost: wet ? 2 : 0 }
  }
}

/** Can it get from one cell to the next? (a horse climbs one block and drops three) */
const landLink = (a, b) => b.y - a.y <= 1.001 && a.y - b.y <= 3.5
const waterLink = (a, b) => a.y === b.y

/**
 * The cell to plan from: its own, or when that one is too close to a bank or a wall for the planner (a boat just put
 * down sits right at the edge of such a cell), the nearest one beside it that will do.
 */
function startCell (pos, cell, stand) {
  if (stand(cell.x, cell.z, cell.y)) return cell
  const off = (c) => Math.hypot(c.x + 0.5 - pos.x, c.z + 0.5 - pos.z)
  const beside = []
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) beside.push({ x: cell.x + dx, z: cell.z + dz, y: cell.y })
  return beside.filter((c) => stand(c.x, c.z, c.y)).sort((a, b) => off(a) - off(b))[0] || cell
}

/**
 * A* over columns. start: { x, z, y } (cell), goal: { x, z } (a point). Returns { path: [{ x, z, y }], reached },
 * the path ending at the cell closest to the goal when it can't be reached (out of sight, or blocked), or null.
 */
function findPath ({ start, goal, near = 2, stand, link = () => true, maxNodes = 5000, radius = 96 }) {
  const s0 = stand(start.x, start.z, start.y)
  if (!s0) return null
  const key = (x, z) => `${x},${z}`
  const h = (x, z) => { const dx = Math.abs(goal.x - x - 0.5); const dz = Math.abs(goal.z - z - 0.5); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz) }
  const first = { x: start.x, z: start.z, y: s0.y, g: 0, f: h(start.x, start.z), prev: null }
  const seen = new Map([[key(first.x, first.z), first]])
  const heap = [first]
  const push = (n) => { heap.push(n); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].f <= heap[i].f) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p } }
  const pop = () => {
    const top = heap[0]; const last = heap.pop()
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        const l = 2 * i + 1; const r = l + 1; let m = i
        if (l < heap.length && heap[l].f < heap[m].f) m = l
        if (r < heap.length && heap[r].f < heap[m].f) m = r
        if (m === i) break
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m
      }
    }
    return top
  }
  const cache = new Map()
  const at = (x, z, y) => { const k = `${x},${z},${Math.round(y)}`; if (!cache.has(k)) cache.set(k, stand(x, z, y)); return cache.get(k) }
  let best = first
  let expanded = 0
  const build = (n, reached) => { const path = []; for (let c = n; c; c = c.prev) path.unshift({ x: c.x, z: c.z, y: c.y }); return { path, reached } }
  while (heap.length && expanded < maxNodes) {
    const cur = pop()
    if (cur.done) continue
    cur.done = true
    expanded++
    if (Math.hypot(cur.x + 0.5 - goal.x, cur.z + 0.5 - goal.z) <= near) return build(cur, true)
    if (h(cur.x, cur.z) < h(best.x, best.z)) best = cur
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = cur.x + dx; const nz = cur.z + dz
      if (Math.abs(nx - start.x) > radius || Math.abs(nz - start.z) > radius) continue
      const st = at(nx, nz, cur.y)
      if (!st || !link(cur, st)) continue
      if (dx && dz) { // no cutting corners
        const a = at(cur.x + dx, cur.z, cur.y); const b = at(cur.x, cur.z + dz, cur.y)
        if (!a || !b || !link(cur, a) || !link(cur, b)) continue
      }
      const g = cur.g + (dx && dz ? 1.414 : 1) + (st.cost || 0) + Math.abs(st.y - cur.y) * 0.5
      const k = key(nx, nz)
      const old = seen.get(k)
      if (old && old.g <= g) continue
      const n = { x: nx, z: nz, y: st.y, g, f: g + h(nx, nz), prev: cur }
      seen.set(k, n)
      push(n)
    }
  }
  return build(best, false)
}

// ---------------------------------------------------------------------------
// The rider
// ---------------------------------------------------------------------------

class RideError extends Error {
  constructor (code, message) { super(message); this.code = code; this.name = 'ActionError' }
}

/** Get off, in a way the server understands on every version. Returns true once it's off. */
async function getOff (bot, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  if (!bot.vehicle) return true
  const modern = (() => { try { return bot.supportFeature('newPlayerInputPacket') } catch { return false } })()
  const keys = (shift) => bot._client.write('player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift, sprint: false } })
  bot._gettingOff = true // the key stays down until it is out: installIdleRiding would let go of it a moment later
  try {
    for (let i = 0; i < 40 && bot.vehicle; i++) {
      // The server looks at the key once a tick, and only while it is down.
      if (i % 4 === 0) { if (modern) keys(true); else if (i % 20 === 0) bot.dismount() }
      await sleep(50)
    }
    if (modern) keys(false)
  } finally { bot._gettingOff = false }
  return !bot.vehicle
}

class Rider {
  constructor (bot, { log = null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    this.bot = bot
    this.log = log
    this.sleep = sleep
  }

  kind () { return vehicleKind(this.bot.vehicle) }

  /** Is it the one steering? (the first one in a boat; a horse has one rider) */
  drives () {
    const v = this.bot.vehicle
    if (!v) return false
    const first = (v.passengers || [])[0]
    return !first || first === this.bot.entity || first.id === this.bot.entity.id
  }

  /**
   * What steering needs, shared by go() and charge(): the vehicle's state as the game sees it, send(keys, pitch)
   * (what a client sends each tick), the server's corrections (fixes) and stop() to let go of the listener.
   */
  _session (vehicle, kind) {
    const bot = this.bot
    const blockAt = (p) => bot.blockAt(p)
    const boat = kind === 'boat'
    const modern = (() => { try { return bot.supportFeature('newPlayerInputPacket') } catch { return true } })()
    const s = {
      x: vehicle.position.x, y: vehicle.position.y, z: vehicle.position.z,
      yaw: Number.isFinite(vehicle.yaw) ? wrap(180 - (vehicle.yaw * 180) / Math.PI) : 0,
      vx: 0, vz: 0, spin: 0, v: 0, vy: 0, onGround: true
    }
    const seat = bot.entity.position.y - vehicle.position.y
    const fixes = []
    const onFix = (p) => { // the server didn't accept a move: it says where the vehicle really is
      s.x = p.x; s.y = p.y; s.z = p.z; s.vx = 0; s.vz = 0; s.v = 0; s.vy = 0; s.spin = 0
      if (Number.isFinite(p.yaw)) s.yaw = wrap(p.yaw)
      fixes.push(Date.now())
    }
    bot._client.on('vehicle_move', onFix)
    let lastKeys = ''
    bot._riding = (bot._riding || 0) + 1 // the idle layer (installIdleRiding) stands down while something steers
    const send = (keys, pitch = 0) => {
      const k = `${keys.forward}|${keys.back}|${keys.left}|${keys.right}`
      bot._client.write('look', { yaw: s.yaw, pitch, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } })
      if (k !== lastKeys) {
        lastKeys = k
        if (modern) bot._client.write('player_input', { inputs: { forward: Boolean(keys.forward), backward: Boolean(keys.back), left: Boolean(keys.left), right: Boolean(keys.right), jump: false, shift: false, sprint: false } })
        else bot._client.write('steer_vehicle', { sideways: keys.left ? 1 : keys.right ? -1 : 0, forward: keys.forward ? 1 : keys.back ? -1 : 0, jump: 0 })
      }
      if (boat) {
        const l = Boolean((keys.right && !keys.left) || keys.forward); const r = Boolean((keys.left && !keys.right) || keys.forward)
        bot._client.write('steer_boat', { leftPaddle: l, rightPaddle: r }) // the game sends the paddles every tick
      }
      bot._client.write('vehicle_move', { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: 0, onGround: boat ? false : s.onGround })
      bot._vanilla?.endTick(true) // the client ends every tick, mounted or not (Mineflayer's own ticks stop while riding)
      // Keep the library's picture of the world in step, so everything else (senses, distances) stays right.
      const old = bot.entity.position.clone()
      vehicle.position.set(s.x, s.y, s.z)
      vehicle.yaw = Math.PI - rad(s.yaw)
      bot.entity.position.set(s.x, s.y + seat, s.z)
      bot.entity.yaw = Math.PI - rad(s.yaw)
      bot.entity.velocity?.set?.(0, 0, 0)
      bot.emit('move', old)
    }
    let stopped = false
    const stop = () => { bot._client.removeListener('vehicle_move', onFix); if (!stopped) { stopped = true; bot._riding = Math.max(0, (bot._riding || 1) - 1) } }
    return { s, send, fixes, stop, blockAt, boat, seat }
  }

  /**
   * Steer what it's riding to target { x, z }. Resolves { arrived, distance }: arrived false means it got as close
   * as the water (or the ground) lets it. Throws RideError: NOT_RIDING, NOT_DRIVER, NO_CONTROL, STUCK, THROWN, TIMEOUT.
   */
  async go (target, { near = 3, signal = null, timeoutMs = 180000, isPaused = null } = {}) {
    const bot = this.bot
    const vehicle = bot.vehicle
    const kind = this.kind()
    if (!kind) throw new RideError('NOT_RIDING', vehicle ? `You can't steer a ${String(vehicle.name).replace(/_/g, ' ')}.` : 'You are not riding anything.')
    if (!this.drives()) throw new RideError('NOT_DRIVER', 'Someone else is steering: you are the passenger.')
    const { s, send, fixes, stop, blockAt, boat } = this._session(vehicle, kind)
    const idle = { forward: false, back: false, left: false, right: false }
    const size = steedSize(vehicle, bot)
    const stand = boat ? waterStand(blockAt) : landStand(blockAt, size)
    const link = boat ? waterLink : landLink
    const cellOf = () => {
      if (!boat) return { x: Math.floor(s.x), z: Math.floor(s.z), y: s.y }
      const y = Math.floor(s.y)
      const here = blockAt(new Vec3(Math.floor(s.x), y, Math.floor(s.z)))
      return { x: Math.floor(s.x), z: Math.floor(s.z), y: here && WATER.test(here.name) ? y : y - 1 }
    }
    const started = Date.now()
    const maxSpeed = boat ? 0 : steedSpeed(vehicle) * 0.9
    let path = null; let idx = 0; let partial = false; let planAt = 0; let stuck = 0
    let best = Infinity; let bestAt = Date.now()
    const dist = () => Math.hypot(target.x - s.x, target.z - s.z)
    let arrived = false
    try {
      while (true) {
        if (signal?.aborted) { const e = new Error('aborted'); e.code = 'ABORTED'; throw e }
        if (!bot.vehicle) throw new RideError('THROWN', boat ? 'You are out of the boat (it broke or you were pushed out).' : 'It threw you off.')
        const now = Date.now()
        if (dist() <= near) { arrived = true; break }
        if (now - started > timeoutMs) throw new RideError('TIMEOUT', `Didn't get there in ${Math.round(timeoutMs / 1000)} s (still ${Math.round(dist())} blocks away).`)
        while (fixes.length && now - fixes[0] > 5000) fixes.shift()
        if (fixes.length >= 12) throw new RideError('NO_CONTROL', boat ? 'The server keeps pulling the boat back: you are not the one steering it.' : 'It does not answer the reins: it needs a saddle (and to be tamed) to be steered.')
        if (isPaused?.()) { send(idle); await this.sleep(50); continue }
        if (!path || idx >= path.length || stuck > 20 || (partial && now - planAt > 4000)) {
          const plan = findPath({ start: startCell(s, cellOf(), stand), goal: target, near: Math.max(1.5, near - 0.5), stand, link })
          planAt = now; stuck = 0
          if (!plan || plan.path.length < 2) {
            if (plan && !plan.reached && dist() <= near + 6) break // as close as it gets
            throw new RideError('STUCK', boat ? 'No open water to steer through from here.' : 'No way through for a horse from here.')
          }
          path = plan.path; idx = 1; partial = !plan.reached
        }
        // The next point to aim at: a little ahead on the path when the way there is clear.
        const reach = boat ? 1.6 : 0.9
        while (idx < path.length - 1 && Math.hypot(path[idx].x + 0.5 - s.x, path[idx].z + 0.5 - s.z) < reach) idx++
        const end = idx === path.length - 1
        if (end && Math.hypot(path[idx].x + 0.5 - s.x, path[idx].z + 0.5 - s.z) < reach) {
          if (!partial) { arrived = dist() <= near + 1; break }
          // The end of what it could see: look again from here. The same end twice is the end of the water (or road).
          const last = `${path[idx].x},${path[idx].z}`
          if (last === s.lastEnd) break
          s.lastEnd = last
          path = null; continue
        }
        const wp = path[idx]
        const tx = wp.x + 0.5; const tz = wp.z + 0.5
        let keys
        const before = { x: s.x, z: s.z }
        if (boat) {
          keys = boatKeys(s, tx, tz, end && !partial ? near : 0)
          const next = boatStep({ ...s }, keys)
          if (collides(blockAt, next.x, s.y, next.z, BOAT_HALF, BOAT_HEIGHT)) { s.vx = 0; s.vz = 0; s.spin = next.spin; s.yaw = next.yaw; stuck += 4 } else Object.assign(s, next)
        } else {
          const want = yawTo(tx - s.x, tz - s.z)
          const off = Math.abs(wrap(want - s.yaw))
          const remaining = dist()
          const step = steedStep(s, want, off > 70 ? 0.25 : remaining < 4 ? 0.5 : 1, maxSpeed, s.swim)
          keys = { forward: true, back: false, left: false, right: false }
          if (!moveSteed(blockAt, s, step.dx, step.dz, size)) { s.v = 0; stuck += 4 }
        }
        if (Math.hypot(s.x - before.x, s.z - before.z) < 0.01) stuck++
        else stuck = Math.max(0, stuck - 1)
        send(keys)
        const d = dist()
        if (d < best - 0.5) { best = d; bestAt = now }
        // Up against the shore at the end of the water nearest to where it is going: this is as far as a boat gets.
        const last = path[path.length - 1]
        if (partial && now - bestAt > 2000 && Math.hypot(last.x + 0.5 - s.x, last.z + 0.5 - s.z) < 3) break
        if (now - bestAt > 20000) throw new RideError('STUCK', `Not getting any closer (still ${Math.round(d)} blocks away).`)
        await this.sleep(50)
      }
      // Let it run out instead of stopping dead.
      for (let i = 0; i < 40 && bot.vehicle; i++) {
        if (boat) {
          const next = boatStep({ ...s }, idle)
          if (collides(blockAt, next.x, s.y, next.z, BOAT_HALF, BOAT_HEIGHT)) break
          Object.assign(s, next)
          if (Math.hypot(s.vx, s.vz) < 0.03) break
        } else {
          const step = steedStep(s, s.yaw, 0, maxSpeed, s.swim)
          if (s.v < 0.02 || !moveSteed(blockAt, s, step.dx, step.dz, size)) break
        }
        send(idle)
        await this.sleep(50)
      }
    } finally {
      stop()
      if (bot.vehicle) { try { send(idle) } catch { /* the connection went */ } }
    }
    return { arrived, distance: Math.round(dist()) }
  }

  /**
   * A lance pass on a horse: straight at `entity` at a gallop, through, and out the other side (so the next pass
   * has a run-up), looking down the spear at them on the way in. It doesn't plan a route: it stops when the ground
   * ahead is no place for a horse. Resolves { passed, closest, blocked }. Throws RideError like go().
   */
  async charge (entity, { signal = null, maxMs = 8000, runOut = 9, onTick = null } = {}) {
    const bot = this.bot
    const vehicle = bot.vehicle
    if (this.kind() !== 'steed') throw new RideError('NOT_RIDING', 'A lance pass needs a horse under you.')
    if (!this.drives()) throw new RideError('NOT_DRIVER', 'Someone else is steering: you are the passenger.')
    const { s, send, fixes, stop, blockAt, seat } = this._session(vehicle, 'steed')
    const size = steedSize(vehicle, bot)
    const stand = landStand(blockAt, size)
    const maxSpeed = steedSpeed(vehicle)
    const keys = { forward: true, back: false, left: false, right: false }
    const started = Date.now()
    let closest = Infinity; let out = null; let jammed = 0; let blocked = false
    try {
      while (Date.now() - started < maxMs) {
        if (signal?.aborted) { const e = new Error('aborted'); e.code = 'ABORTED'; throw e }
        if (!bot.vehicle) throw new RideError('THROWN', 'It threw you off.')
        const now = Date.now()
        while (fixes.length && now - fixes[0] > 5000) fixes.shift()
        if (fixes.length >= 12) throw new RideError('NO_CONTROL', 'It does not answer the reins: it needs a saddle (and to be yours).')
        if (!entity?.position || entity.isValid === false) break
        const dx = entity.position.x - s.x; const dz = entity.position.z - s.z
        const d = Math.hypot(dx, dz)
        closest = Math.min(closest, d)
        if (!out && (d < 1.6 || (closest < 3 && d > closest + 1))) out = { x: s.x, z: s.z } // through: now ride on
        if (out && Math.hypot(s.x - out.x, s.z - out.z) >= runOut) break
        const want = out ? s.yaw : yawTo(dx, dz)
        const step = steedStep(s, want, 1, maxSpeed, s.swim)
        // Two blocks ahead has to be ground a horse can stand on (no drop, lava, cactus or wall): else pull up.
        const ax = s.x - Math.sin(rad(s.yaw)) * 2; const az = s.z + Math.cos(rad(s.yaw)) * 2
        if (!stand(Math.floor(ax), Math.floor(az), s.y)) { blocked = true; break }
        if (!moveSteed(blockAt, s, step.dx, step.dz, size)) { s.v = 0; if (++jammed > 8) { blocked = true; break } } else jammed = 0
        const eyeY = s.y + seat + 1.62
        const chest = entity.position.y + (entity.height || 1.8) * 0.6
        const pitch = out ? 0 : clamp((Math.atan2(eyeY - chest, Math.max(d, 0.5)) * 180) / Math.PI, -30, 60)
        send(keys, pitch)
        onTick?.({ d, speed: Math.abs(s.v) * 20, out: Boolean(out) })
        await this.sleep(50)
      }
    } finally {
      stop()
      if (bot.vehicle) { try { send({ forward: false, back: false, left: false, right: false }) } catch { /* the connection went */ } }
    }
    return { passed: Boolean(out), closest, blocked }
  }
}

/**
 * Mounted and not steering. The game's client goes on sending every tick while it rides: its look, the paddles (in a
 * boat) and, when it is the one in control, where the vehicle is, falling included (a boat or a horse in the air is
 * moved by its rider's client). Mineflayer stops its physics while mounted and sends nothing, so a vehicle dropped
 * with the bot in it would hang in the air and a server that watches for these packets sees none.
 * Stands down while a Rider is steering, and for a mount the server moves itself (an unsaddled horse).
 */
function installIdleRiding (bot, { enabled = () => true, intervalMs = 50 } = {}) {
  const stats = { ticks: 0, moves: 0, fell: 0 }
  let timer = null; let st = null
  const blockAt = (p) => bot.blockAt(p)
  const onFix = (p) => { if (st) { st.x = p.x; st.y = p.y; st.z = p.z; st.vy = 0 } }
  const stop = () => { if (timer) clearInterval(timer); timer = null; st = null; try { bot._client.removeListener('vehicle_move', onFix) } catch { /* gone */ } }
  const tick = () => {
    const v = bot.vehicle
    if (!v || !bot.entity || !v.position) return stop()
    let on = true
    try { on = enabled() !== false } catch { on = true }
    if (!on || bot._riding > 0) { st = null; return }
    try {
      const kind = vehicleKind(v)
      const first = (v.passengers || [])[0]
      const drives = Boolean(kind) && (!first || first === bot.entity || first.id === bot.entity.id)
      if (!st || st.id !== v.id) {
        st = { id: v.id, x: v.position.x, y: v.position.y, z: v.position.z, vy: 0, onGround: true, passive: false, seat: bot.entity.position.y - v.position.y }
        let modern = true
        try { modern = bot.supportFeature('newPlayerInputPacket') } catch { modern = true }
        if (bot._gettingOff) { /* the sneak key is down */ } else if (modern) bot._client.write('player_input', { inputs: { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false } })
        else bot._client.write('steer_vehicle', { sideways: 0, forward: 0, jump: 0 })
      }
      // The server moving it on its own (not ours to steer): only the look goes out.
      if (Math.hypot(v.position.x - st.x, v.position.z - st.z) > 0.5 || Math.abs(v.position.y - st.y) > 1.5) st.passive = true
      const yaw = wrap(180 - (bot.entity.yaw * 180) / Math.PI)
      const pitch = -((bot.entity.pitch || 0) * 180) / Math.PI
      bot._client.write('look', { yaw, pitch, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } })
      if (drives && !st.passive) {
        const before = st.y
        if (kind === 'boat') {
          bot._client.write('steer_boat', { leftPaddle: false, rightPaddle: false })
          const here = blockAt(new Vec3(Math.floor(st.x), Math.floor(st.y), Math.floor(st.z)))
          const floor = supportTop(blockAt, st.x, st.y, st.z, BOAT_HALF, { step: 0, down: 2 })
          if ((here && WATER.test(here.name)) || (floor !== null && floor >= st.y - 0.001)) st.vy = 0
          else { // in the air: the game's boat falls 0.04 faster each tick
            st.vy -= 0.04
            st.y = floor !== null && st.y + st.vy <= floor ? floor : st.y + st.vy
          }
        } else {
          moveSteed(blockAt, st, 0, 0, steedSize(v, bot))
        }
        if (st.y !== before) { stats.fell++; v.position.set(st.x, st.y, st.z); bot.entity.position.set(st.x, st.y + st.seat, st.z) }
        bot._client.write('vehicle_move', { x: st.x, y: st.y, z: st.z, yaw: Number.isFinite(v.yaw) ? wrap(180 - (v.yaw * 180) / Math.PI) : yaw, pitch: 0, onGround: kind === 'boat' ? false : st.onGround })
        stats.moves++
      }
      bot._vanilla?.endTick(true)
      stats.ticks++
    } catch { /* never break the connection over an idle packet */ }
  }
  const start = () => {
    if (timer) return
    st = null
    try { bot._client.on('vehicle_move', onFix) } catch { /* no client yet */ }
    timer = setInterval(tick, intervalMs)
    timer.unref?.()
  }
  bot.on('mount', start)
  bot.on('dismount', stop)
  bot.on('end', stop)
  bot._idleRiding = { stats, tick, start, stop, state: () => st }
  return bot._idleRiding
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** The point a pathfinder goal is about, if it has one that stays put. */
function goalPoint (goal) {
  if (!goal) return null
  if (goal.entity?.position) return { x: goal.entity.position.x, z: goal.entity.position.z, moving: true }
  return Number.isFinite(goal.x) && Number.isFinite(goal.z) ? { x: goal.x + 0.5, z: goal.z + 0.5 } : null
}

/**
 * Called by gotoGoal when it's sitting on something: far from a fixed goal and steering, it rides there; then, unless
 * that was enough, it gets off so the walking can start.
 */
async function beforeWalking (ctx, goal) {
  const { bot } = ctx
  if (!bot.vehicle) return
  const rider = new Rider(bot, { log: ctx.log })
  const p = goalPoint(goal)
  if (p && !p.moving && rider.kind() && rider.drives() && Math.hypot(p.x - bot.entity.position.x, p.z - bot.entity.position.z) > 12) {
    try { await rider.go(p, { near: 3, signal: ctx.signal, isPaused: ctx.isPaused }) } catch (err) {
      if (err.code === 'ABORTED') throw err
      ctx.log?.debug?.(`riding there failed: ${err.message}`)
    }
    if (goal.isEnd?.(bot.entity.position.floored())) return
  }
  await getOff(bot)
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted, collectNearbyDrops } = h
  const near = (bot, pred, max) => Object.values(bot.entities).filter((e) => e !== bot.entity && e.position && e.position.distanceTo(bot.entity.position) < max && pred(e))
    .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
  const waitFor = async (fn, ms) => { for (let t = 0; t < ms; t += 50) { if (fn()) return true; await sleep(50) } return Boolean(fn()) }

  /** A spot on the water where the whole hull (1.4 wide) is clear of the bank: the server refuses it anywhere else. */
  function hullSpot (bot, reach = 4.3) {
    const eye = bot.entity.position.offset(0, bot.entity.eyeHeight || 1.62, 0)
    const at = (x, y, z) => bot.blockAt(new Vec3(Math.floor(x), y, Math.floor(z)))
    const clear = (x, y, z) => {
      for (const dx of [-0.72, 0, 0.72]) {
        for (const dz of [-0.72, 0, 0.72]) {
          const b = at(x + dx, y, z + dz); const up = at(x + dx, y + 1, z + dz)
          if (!b || !up || b.boundingBox === 'block' || (up.boundingBox === 'block' && up.name !== 'lily_pad')) return false
        }
      }
      return WATER.test(at(x, y, z)?.name || '') && !WATER.test(at(x, y + 1, z)?.name || '')
    }
    let best = null
    for (let y = Math.floor(eye.y) - 4; y <= Math.floor(eye.y); y++) {
      for (let x = Math.floor(eye.x) - 4; x <= eye.x + 4; x += 0.5) {
        for (let z = Math.floor(eye.z) - 4; z <= eye.z + 4; z += 0.5) {
          const p = new Vec3(x, y + 0.885, z)
          const d = p.distanceTo(eye)
          if (d > reach || (best && d >= best.d) || Math.hypot(x - eye.x, z - eye.z) < 1.1 || !clear(x, y, z)) continue
          best = { p, d }
        }
      }
    }
    return best?.p || null
  }

  /** Put the boat it carries on water within reach (walking to water first). Returns the boat entity. */
  async function launchBoat (ctx, item) {
    const { bot } = ctx
    const water = bot.registry.blocksByName.water?.id
    const find = (max) => bot.findBlocks({ matching: water, maxDistance: max, count: 60 })
      .filter((p) => { const up = bot.blockAt(p.offset(0, 1, 0)); return up && up.boundingBox === 'empty' && !WATER.test(up.name) && waterStand((q) => bot.blockAt(q))(p.x, p.z, p.y) })
      .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0]
    let spot = find(5)
    if (!spot) {
      const far = find(48)
      if (!far) throw new ActionError('NO_WATER', 'No open water within 48 blocks to put the boat on.')
      await gotoGoal(ctx, new goals.GoalNear(far.x, far.y, far.z, 3), { timeoutMs: 60000, label: 'the water' })
      spot = find(5)
      if (!spot) throw new ActionError('NO_WATER', 'Got to the shore but the water here is too tight for a boat.')
    }
    let aim = hullSpot(bot)
    if (!aim) { // the water it can reach is too close to the bank: right up to the edge
      await gotoGoal(ctx, new goals.GoalNear(spot.x, spot.y + 1, spot.z, 1), { timeoutMs: 10000, label: 'the water' }).catch((e) => { if (e.code === 'ABORTED') throw e })
      aim = hullSpot(bot) || spot.offset(0.5, 0.9, 0.5)
    }
    await bot.equip(item, 'hand')
    const have = new Set(Object.keys(bot.entities))
    let boat = null
    for (let i = 0; i < 2 && !boat; i++) {
      // The server looks along the line of sight at the moment of the click: the look has to be there first.
      bot._exactUntil = Date.now() + 500
      await bot.lookAt(aim, true)
      await sleep(120)
      bot.activateItem()
      await waitFor(() => { boat = Object.values(bot.entities).find((e) => !have.has(String(e.id)) && BOAT.test(e.name || '') && e.position.distanceTo(aim) < 6); return boat }, 1200)
    }
    if (!boat) throw new ActionError('FAILED', 'The boat did not go onto the water (something is in the way, or it is too far).')
    return boat
  }

  ACTIONS.rideTo = {
    description: 'Travel by boat or on horseback, steering it yourself. Fast over water: a boat you are in, one next to you, or one you carry (put on the water, picked up again after). Fast over land: a horse, donkey, mule or camel you tamed, with a saddle on. Where: x and z, a place you know ("home", "the village"), or a player.',
    maxMs: () => 720000, // the ride itself has its own limit, by distance (at most 10 minutes)
    params: { x: 'number, optional', z: 'number, optional', place: 'optional: a place you know', playerName: 'optional: go to this player', by: 'optional: boat | horse' },
    async run (ctx, args) {
      const { bot } = ctx
      const me = bot.entity.position
      let target = null
      let label = 'there'
      if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.z)) && args.x !== '' && args.z !== '') target = { x: Number(args.x) + 0.5, z: Number(args.z) + 0.5 }
      const who = argString(args, 'playerName', { def: '' })
      if (!target && who) {
        const e = Object.values(bot.players).find((p) => p.username.toLowerCase() === who.toLowerCase())?.entity
        if (!e) throw new ActionError('NOT_FOUND', `You can't see ${who} from here.`)
        target = { x: e.position.x, z: e.position.z }; label = who
      }
      const place = argString(args, 'place', { def: '' })
      if (!target && place) {
        const p = ctx.places?.resolve?.(place, me, ctx.dimension())
        if (!p) throw new ActionError('NOT_FOUND', `You don't know a place called "${place}".`)
        target = { x: p.x + 0.5, z: p.z + 0.5 }; label = p.label
      }
      if (!target) throw new ActionError('INVALID_ARGS', 'Say where: x and z, a place you know, or a player.')
      const by = argString(args, 'by', { def: '' }).toLowerCase()
      const rider = new Rider(bot, { log: ctx.log })
      let launched = null
      if (bot.vehicle && !rider.kind()) await getOff(bot, sleep)
      if (!bot.vehicle) {
        const steed = by !== 'boat' && near(bot, (e) => STEED.test(e.name || '') && !(e.passengers || []).length && ctx.places?.isPet?.(e), 24)
        const boatItem = bot.inventory.items().find((i) => BOAT.test(i.name))
        const freeBoat = by !== 'horse' && near(bot, (e) => BOAT.test(e.name || '') && !(e.passengers || []).length, 8)
        if (steed && (by === 'horse' || (!freeBoat && !boatItem))) {
          await gotoGoal(ctx, new goals.GoalFollow(steed, 2), { timeoutMs: 20000, label: `your ${steed.name}` }).catch((e) => { if (e.code === 'ABORTED') throw e })
          const saddle = findInventoryItem(bot, 'saddle')
          if (saddle) { // 1.21.5+: a click with the saddle puts it on
            await bot.equip(saddle, 'hand')
            await bot.lookAt(steed.position.offset(0, 1, 0), true)
            await bot.activateEntity(steed).catch(() => {})
            await sleep(300)
          }
          if (!bot.vehicle) { if (bot.heldItem) await bot.unequip('hand').catch(() => {}); bot.mount(steed) }
        } else if (freeBoat) {
          await gotoGoal(ctx, new goals.GoalFollow(freeBoat, 2), { timeoutMs: 20000, label: 'the boat' }).catch((e) => { if (e.code === 'ABORTED') throw e })
          bot.mount(freeBoat)
        } else if (boatItem && by !== 'horse') {
          launched = await launchBoat(ctx, boatItem)
          bot.mount(launched)
        } else {
          throw new ActionError('NOTHING_TO_RIDE', by === 'horse' ? 'No horse of yours nearby (tameAnimal one first; it needs a saddle).' : 'Nothing to ride here: carry a boat (5 planks) for water, or tame a horse and saddle it.')
        }
        if (!await waitFor(() => bot.vehicle, 2500)) throw new ActionError('FAILED', "Couldn't get on.")
      }
      throwIfAborted(ctx)
      const kind = rider.kind()
      const from = Math.round(Math.hypot(target.x - me.x, target.z - me.z))
      let res
      try {
        res = await rider.go(target, { near: 3, signal: ctx.signal, isPaused: ctx.isPaused, timeoutMs: Math.min(600000, 30000 + from * 600) })
      } catch (err) {
        if (err.code === 'ABORTED') throw err
        throw new ActionError(err.code || 'FAILED', err.message)
      }
      if (kind === 'boat') {
        const boat = bot.vehicle
        await getOff(bot, sleep)
        await sleep(400)
        if (launched && boat && bot.entities[boat.id]) { // its own boat: take it along
          for (let i = 0; i < 16 && bot.entities[boat.id]; i++) {
            throwIfAborted(ctx)
            await bot.lookAt(boat.position.offset(0, 0.3, 0), true).catch(() => {})
            if (i === 0) await bot._human?.settle?.()
            bot.attack(boat); await sleep(250)
          }
          await collectNearbyDrops?.(ctx, bot.entity.position, 5, 5000).catch(() => {})
        }
      }
      // The shore is close to where it is going: the rest on foot, like anyone.
      if (kind === 'boat' && !res.arrived && res.distance <= 40) {
        const p = bot.entity.position
        const foot = await gotoGoal(ctx, new goals.GoalNearXZ(target.x, target.z, 3), { timeoutMs: 20000 + Math.hypot(target.x - p.x, target.z - p.z) * 500, label }).then(() => true, (e) => { if (e.code === 'ABORTED') throw e; return false })
        if (foot) return `Travelled ${from} blocks to ${label}: by boat, and the last ${res.distance} on foot.`
      }
      const what = kind === 'boat' ? 'by boat' : `on your ${String(bot.vehicle?.name || 'horse').replace(/_/g, ' ')}`
      return res.arrived
        ? `Travelled ${from} blocks ${what} to ${label}.${kind === 'steed' ? ' You are still mounted (dismount gets off).' : ''}`
        : `Went ${what} as far as ${kind === 'boat' ? 'the water goes' : 'it could'}: ${label} is still ${res.distance} blocks away${kind === 'boat' ? ', on foot from here' : ''}.`
    }
  }

  // The library's dismount presses jump on 1.21.3+, which doesn't get anyone off anything: use the sneak key.
  ACTIONS.dismount = {
    description: 'Get off whatever you are riding.',
    params: {},
    async run (ctx) {
      if (!ctx.bot.vehicle) return 'You are not riding anything.'
      return await getOff(ctx.bot, sleep) ? 'Got off.' : 'Still on it: it would not let you off.'
    }
  }

  SHORT.rideTo = 'travel by boat (over water) or on your saddled horse, steering it (x, z | place | playerName)'
  SHORT.dismount = 'get off what you are riding'
}

module.exports = { install, Rider, RideError, findPath, startCell, waterStand, landStand, landLink, waterLink, boatStep, boatKeys, steedStep, moveSteed, steedSpeed, collides, supportTop, vehicleKind, getOff, beforeWalking, goalPoint, BOAT, STEED, steedSize, swimLevel, installIdleRiding, FLOATERS }
