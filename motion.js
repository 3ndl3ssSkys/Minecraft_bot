'use strict'

/**
 * motion.js — moving like a player of its level, on top of the pathfinder.
 *
 *   sprint-jumping  experienced players sprint-jump down long straight flat stretches (it's faster); beginners
 *                   just walk (sprinting itself is unlocked by skill elsewhere). Only on a straight, flat path with
 *                   headroom, never in water, never hungry, never through a group of people or along a drop. Whether
 *                   it bounces down a stretch is decided per stretch (more often for better players, always when in
 *                   a hurry). Nodes flown over mid-jump are dropped from the path, or the pathfinder would turn
 *                   back for them.
 *   ender eyes      players who know endermen never look one in the face: a look that would land on an enderman's
 *                   head is lowered to its feet (see adjustLook, used by look.js).
 */

const { Vec3 } = require('vec3')

/**
 * Next nodes form a straight, flat line ahead, at the bot's level, with nothing to dig or place. The line may run
 * at any angle (natural.js straightens paths): every step has to point the way the whole stretch does.
 */
function straightFlat (path, pos, n = 4) {
  if (!path || path.length < n) return false
  const y = Math.floor(pos.y + 0.01)
  const nodes = path.slice(0, n)
  if (nodes.some((p) => Math.floor(p.y) !== y || (p.toBreak && p.toBreak.length) || (p.toPlace && p.toPlace.length) || p.parkour)) return false
  const lx = nodes.at(-1).x - nodes[0].x
  const lz = nodes.at(-1).z - nodes[0].z
  const line = Math.hypot(lx, lz)
  if (line < n - 2) return false
  for (let i = 1; i < nodes.length; i++) {
    const dx = nodes[i].x - nodes[i - 1].x
    const dz = nodes[i].z - nodes[i - 1].z
    const step = Math.hypot(dx, dz)
    if (step < 0.3 || (dx * lx + dz * lz) / (step * line) < 0.985) return false // a bend (over 10 degrees off the line)
  }
  // heading roughly along the line (not about to turn)
  const tx = nodes.at(-1).x - pos.x
  const tz = nodes.at(-1).z - pos.z
  const len = Math.hypot(tx, tz)
  if (len < 3) return false
  return (tx * lx + tz * lz) / (len * line) > 0.93
}

/** A drop of two or more right beside one of the next few nodes: no place to bounce along. */
function ledgeAhead (bot, path, n = 4) {
  for (const p of path.slice(0, n)) {
    const x = Math.floor(p.x)
    const y = Math.floor(p.y)
    const z = Math.floor(p.z)
    for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const b1 = bot.blockAt(new Vec3(x + ox, y - 1, z + oz))
      const b2 = bot.blockAt(new Vec3(x + ox, y - 2, z + oz))
      if (b1 && b2 && b1.boundingBox === 'empty' && b2.boundingBox === 'empty') return true
    }
  }
  return false
}

/** Nodes behind it now (flown over mid-jump): safe to drop. */
function passedNodes (path, pos, sideMax = 0.6) {
  let n = 0
  while (path.length - n > 1) {
    const a = path[n]
    const b = path[n + 1]
    if ((a.toBreak && a.toBreak.length) || (a.toPlace && a.toPlace.length)) break
    const dx = b.x - a.x
    const dz = b.z - a.z
    const len = Math.hypot(dx, dz) || 1
    const ahead = ((pos.x - a.x) * dx + (pos.z - a.z) * dz) / len // how far past node a, along the path
    const side = Math.abs((pos.x - a.x) * dz - (pos.z - a.z) * dx) / len
    if (ahead > 0.2 && side < sideMax && Math.abs(pos.y - a.y) < 2 && !(b.toBreak && b.toBreak.length) && !(b.toPlace && b.toPlace.length) && !a.parkour && !b.parkour && (sideMax >= 0.6 || Math.floor(a.y) === Math.floor(b.y))) n++
    else break
  }
  return n
}

/**
 * @param {object} o
 *   canSprintJump()  it knows how and may (skill, setting)
 *   chance()         0..1: how likely it bounces down a given straight stretch. Decided once per stretch, so the
 *                    same player sometimes does and sometimes just runs.
 *   hurry()          running from something or racing: always, and on shorter stretches
 *   crowded()        people right around it: nobody bunny-hops through a group
 */
/** With Speed II or more, running is faster than sprint-jumping (every hop spends ticks in the air's slower push). */
function fastOnFoot (bot) {
  try {
    const id = bot.registry?.effectsByName?.Speed?.id ?? 1
    const fx = bot.entity?.effects?.[id]
    return Boolean(fx) && (fx.amplifier ?? 0) >= 1
  } catch { return false }
}

/** Is it level with the first node or past it, up to 1.5 blocks to the side, on plain level ground? */
function wideOf (path, pos) {
  const a = path[0]
  const b = path[1]
  const plain = (n) => !(n.toBreak && n.toBreak.length) && !(n.toPlace && n.toPlace.length) && !n.parkour
  if (!plain(a) || !plain(b) || Math.floor(a.y) !== Math.floor(b.y) || Math.abs(pos.y - a.y) > 0.6) return false
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz) || 1
  const ahead = ((pos.x - a.x) * dx + (pos.z - a.z) * dz) / len
  const side = Math.abs((pos.x - a.x) * dz - (pos.z - a.z) * dx) / len
  return ahead > -0.05 && side < 1.5 // level with it or past it
}

/** A straight walk from where it stands to the node, with the body's width, over ground that holds it. */
function walkable (bot, pos, node) {
  try {
    return require('./natural').clearLine(bot, { x: pos.x, z: pos.z }, { x: node.x, z: node.z }, Math.floor(node.y), bot.pathfinder?.movements || null, new Map(), { margin: 0.1 })
  } catch { return false }
}

function installMotion (bot, { canSprintJump = () => false, chance = () => 1, hurry = () => false, crowded = () => false } = {}) {
  if (bot._motion) return bot._motion
  let path = null
  let jumping = false
  let stretch = null // { jump } for the straight stretch it is on; null between stretches
  let offStraight = 0
  bot.on('path_update', (r) => { path = r?.path || null })
  bot.on('goal_reached', () => { path = null; stretch = null })
  bot.on('path_reset', () => { path = null })
  bot.on('path_stop', () => { path = null; stretch = null })
  bot.on('physicsTick', () => {
    const e = bot.entity
    if (!e || !path || !path.length || !bot.pathfinder?.isMoving?.()) { jumping = false; return }
    if (!e.onGround) { // in the air: drop the nodes flown over, or the pathfinder turns back for them
      if (jumping) { const n = passedNodes(path, e.position); if (n) path.splice(0, n) }
      return
    }
    // On the ground too: walking toward a point a few steps on (look.js) can pass a node just outside the
    // pathfinder's 0.35 window. Behind it is behind it.
    { const n = passedNodes(path, e.position, 0.5); if (n) path.splice(0, n) }
    // Passed wider than that (it cut a corner, or was looking elsewhere as it set off): the point is still behind
    // it. When it can walk straight on to the one after, going back for it is the little spin nobody makes.
    for (let i = 0; i < 3 && path.length > 1 && wideOf(path, e.position) && walkable(bot, e.position, path[1]); i++) path.splice(0, 1)
    // On the ground: jump again if the next stretch is straight and flat. (The pathfinder sets jump itself every
    // tick, so there is nothing to release: when this says no, its own choice stands.)
    const rushed = safely(hurry)
    const able = canSprintJump() && bot.getControlState('sprint') && bot.getControlState('forward') && !e.isInWater && !bot._swim?.state?.band && !e.isInLava &&
      (bot.food ?? 20) > 6 && !fastOnFoot(bot) && straightFlat(path, e.position, rushed ? 4 : 6) && facing(e, path, rushed ? 4 : 6) && headroom(bot, path)
    if (!able) {
      jumping = false
      if (++offStraight > 12) stretch = null // the stretch is over: the next one is a new choice
      return
    }
    offStraight = 0
    if (!stretch) stretch = { jump: rushed || Math.random() < Math.max(0, Math.min(1, Number(safely(chance)) || 0)) }
    jumping = (stretch.jump || rushed) && !safely(crowded) && !ledgeAhead(bot, path)
    if (jumping) bot.setControlState('jump', true)
  })
  bot._motion = { straightFlat, passedNodes }
  return bot._motion
}

function safely (fn) { try { return fn() } catch { return false } }

/** Is it looking down the stretch (within 15 degrees)? A jump goes where the body faces: turn first, then bounce. */
function facing (e, path, n) {
  const last = path[Math.min(n, path.length) - 1]
  const yaw = Math.atan2(-(last.x - e.position.x), -(last.z - e.position.z))
  const off = Math.abs(((e.yaw - yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI)
  return off < 15 * Math.PI / 180
}

function headroom (bot, path) {
  for (const p of path.slice(0, 3)) {
    const b = bot.blockAt(new Vec3(Math.floor(p.x), Math.floor(p.y) + 2, Math.floor(p.z)))
    if (b && b.boundingBox !== 'empty') return false
  }
  return true
}

/**
 * Would looking along (yaw, pitch) from eye meet an enderman's eyes? Then look at its feet instead.
 * Returns [yaw, pitch] (unchanged when it's safe).
 */
function adjustLook (bot, yaw, pitch) {
  const e = bot.entity
  if (!e) return [yaw, pitch]
  const eye = e.position.offset(0, e.eyeHeight ?? 1.62, 0)
  const dir = new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch))
  for (const m of Object.values(bot.entities)) {
    if (m.name !== 'enderman' || !m.position) continue
    const head = m.position.offset(0, 2.55, 0)
    const to = head.minus(eye)
    const d = to.norm()
    if (d > 64 || d < 0.5) continue
    const dot = (to.x * dir.x + to.y * dir.y + to.z * dir.z) / d
    if (dot > 1 - 0.035 / d - 0.004) { // about Minecraft's own test, with a little margin
      const feet = m.position.minus(eye)
      return [yaw, Math.min(pitch, Math.atan2(feet.y, Math.hypot(feet.x, feet.z)))]
    }
  }
  return [yaw, pitch]
}

module.exports = { installMotion, straightFlat, passedNodes, wideOf, adjustLook, ledgeAhead, fastOnFoot }
