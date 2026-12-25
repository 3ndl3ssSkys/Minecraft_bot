'use strict'

/**
 * steps.js — the step the route library can't see how to take.
 *
 * To walk to the next point of a route the library runs a handful of key patterns through the physics, straight at the
 * point and for one second at most, and when none of them gets there it lets go of the keys and stands still until it
 * gives the route up 3.5 seconds later. On a real server that was every few blocks in caves: a drop of three off a
 * ledge (it runs past the landing), a step up round a corner (the way there is along one side and then in), a step up
 * from a standstill against the wall (slower than a second). A player does all of these without a thought.
 *
 * Here, when the feet have been kept still or a step makes no headway, more ways are tried in the same physics: letting
 * go and pressing back in the air so a drop ends on its landing, going round by either side, jumping a little later,
 * with a run. The first that arrives is played out key by key. A step nothing gets it over counts as a wall for a
 * minute, so the next route goes another way.
 */

const STILL = 4 // ticks the feet are kept still before it takes over
const NO_HEADWAY = 16 // ticks of pressing on without getting closer
const LONGEST = 50 // ticks one step may take
const SLICE_MS = 12 // of trying ways, per tick

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const near = (p, n) => Math.abs(p.x - n.x) <= 0.35 && Math.abs(p.z - n.z) <= 0.35 && Math.abs(p.y - n.y) < 1
const mid = (v) => Math.floor(v) + 0.5

/** The ways worth trying from here to that point, the plainest first: { via, jumpAt, sprint, slow }. */
function waysTo (from, node) {
  const up = node.y - from.y
  const vias = [null]
  if (Math.floor(from.x) !== Math.floor(node.x) && Math.floor(from.z) !== Math.floor(node.z)) {
    vias.push({ x: node.x, z: mid(from.z) }, { x: mid(from.x), z: node.z })
  } else if (Math.hypot(from.x - mid(from.x), from.z - mid(from.z)) > 0.12) vias.push({ x: mid(from.x), z: mid(from.z) }) // off the middle: line up first
  const out = []
  if (up <= 0.6) for (const slow of [false, true]) for (const via of vias) out.push({ via, jumpAt: null, sprint: false, slow })
  if (up > -0.6 && up <= 1.3) {
    for (const sprint of [false, true]) for (const via of vias) for (const jumpAt of [0, 2, 4, 6, 8, 11, 14]) out.push({ via, jumpAt, sprint, slow: false })
  }
  return out
}

/** The keys for this tick of a way: aim at the point (or the corner before it), let go in time, press back in the air. */
function keysFor (way, t, me, node, memo) {
  if (way.via && !memo.round && flat(me.pos, way.via) < 0.22) memo.round = true
  const aim = way.via && !memo.round ? way.via : node
  const dx = aim.x - me.pos.x; const dz = aim.z - me.pos.z
  const d = Math.hypot(dx, dz)
  const v = d > 0.01 ? (me.vel.x * dx + me.vel.z * dz) / d : 0 // speed toward it
  const glide = v * (me.onGround ? 1.2 : 7) // how far it still slides or flies with the keys up
  const forward = d > 0.06 && glide < d && !(way.slow && me.onGround && v > 0.06)
  return {
    yaw: d > 0.06 ? Math.atan2(-dx, -dz) : null,
    forward,
    back: !forward && !me.onGround && glide > d + 0.12,
    jump: way.jumpAt !== null && t >= way.jumpAt && t < way.jumpAt + 3,
    sprint: way.sprint && forward
  }
}

/** Does this way end up standing there? Runs the bot's own physics; → the ticks it takes, or 0. */
function tryWay (bot, way, node, PlayerState, world) {
  const ctl = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false }
  const st = new PlayerState(bot, ctl)
  const memo = {}
  const low = Math.min(node.y, st.pos.y) - 1.2
  for (let t = 0; t < LONGEST; t++) {
    const k = keysFor(way, t, st, node, memo)
    if (k.yaw !== null) st.yaw = k.yaw
    ctl.forward = k.forward; ctl.back = k.back; ctl.jump = k.jump; ctl.sprint = k.sprint
    st.control = ctl
    bot.physics.simulatePlayer(st, world)
    if (st.isInLava || st.pos.y < low) return 0
    if (st.onGround && near(st.pos, node) && Math.abs(st.pos.y - node.y) < 0.6) return t + 1
  }
  return 0
}

/**
 * @param {object} o
 *   enabled()   may it take the keys now
 *   onStep(s)   told about each step it takes over: { from, to, way, ticks } (for the log)
 * → bot._steps { stats, impossible (steps nothing got it over: attachSteps leaves them out) }
 */
function installSteps (bot, { enabled = () => true, onStep = () => {} } = {}) {
  let PlayerState
  try { ({ PlayerState } = require('prismarine-physics')) } catch { return null }
  const stats = { taken: 0, given: 0 }
  const impossible = new Map() // 'from>to' → until when
  const world = { getBlock: (p) => bot.blockAt(p, false) }
  let path = null
  let goal = null // the point it is trying to get to: { key, best, still, since }
  let trying = null // { ways, i }
  let doing = null // { way, t, memo, node, left }
  const cellKey = (p) => `${Math.floor(p.x)},${Math.floor(p.y + 0.01)},${Math.floor(p.z)}`

  bot.on('path_update', (r) => { path = r.path })
  bot.on('goal_updated', () => { path = null; goal = null; trying = null })

  const release = () => {
    doing = null
    for (const c of ['forward', 'back', 'jump', 'sprint']) bot.setControlState(c, false)
  }
  const play = (e) => {
    const k = keysFor(doing.way, doing.t++, { pos: e.position, vel: e.velocity, onGround: e.onGround }, doing.node, doing.memo)
    bot._exactUntil = Date.now() + 120 // eyes on its feet: no eased turns while it does this
    if (k.yaw !== null) bot.look(k.yaw, -0.35, true)
    for (const c of ['left', 'right', 'sneak']) if (bot.getControlState(c)) bot.setControlState(c, false)
    for (const c of ['forward', 'back', 'jump', 'sprint']) bot.setControlState(c, k[c])
  }

  bot.on('physicsTick', () => {
    const e = bot.entity
    const node = path && path[0]
    if (!e || !enabled() || !node || bot.vehicle || !bot.pathfinder?.isMoving?.() || e.isInWater || e.isInLava || bot._swim?.state?.swimming) { goal = null; trying = null; doing = null; return }
    if (doing) {
      const there = near(e.position, doing.node)
      if (cellKey(node) !== cellKey(doing.node) || there || doing.t > doing.left) {
        if (!there && doing.t > doing.left) release()
        doing = null; goal = null
        return
      }
      play(e)
      return
    }
    const busy = node.toBreak?.length || node.toPlace?.length || node.parkour || bot.pathfinder.isMining() || bot.pathfinder.isBuilding() || bot._inMenu || bot.currentWindow
    if (busy || flat(e.position, node) > 2.3 || node.y - e.position.y > 1.3) { goal = null; trying = null; return }
    const key = cellKey(node)
    const away = flat(e.position, node) + Math.abs(node.y - e.position.y) * 0.5
    if (!goal || goal.key !== key) { goal = { key, best: away, still: 0, none: 0 }; trying = null }
    if (away < goal.best - 0.08) { goal.best = away; goal.none = 0 } else goal.none++
    goal.still = bot.getControlState('forward') || bot.getControlState('jump') ? 0 : goal.still + 1
    if (!trying) {
      if (goal.still < STILL && goal.none < NO_HEADWAY) return
      if (!e.onGround) return
      trying = { ways: waysTo(e.position, node), i: 0 }
    }
    // Stand still while it looks for a way: the physics it tries them in starts from here.
    for (const c of ['forward', 'back', 'left', 'right', 'jump', 'sprint']) bot.setControlState(c, false)
    if (!e.onGround || Math.hypot(e.velocity.x, e.velocity.z) > 0.02) return
    const until = performance.now() + SLICE_MS
    while (trying.i < trying.ways.length && performance.now() < until) {
      const way = trying.ways[trying.i++]
      const ticks = tryWay(bot, way, node, PlayerState, world)
      if (!ticks) continue
      doing = { way, t: 0, memo: {}, node: { x: node.x, y: node.y, z: node.z }, left: ticks + 8 }
      trying = null
      stats.taken++
      onStep({ from: e.position.clone(), to: doing.node, way, ticks, kept: goal?.still, none: goal?.none })
      play(e)
      return
    }
    if (trying.i < trying.ways.length) return
    trying = null
    goal = null
    stats.given++
    impossible.set(`${cellKey(e.position)}>${key}`, Date.now() + 60000)
    if (bot.pathfinder.movements) bot.pathfinder.setMovements(bot.pathfinder.movements) // plans again, without that step
  })
  bot._steps = { stats, impossible }
  return bot._steps
}

/** Leave out the steps that turned out to be impossible. */
function attachSteps (movements) {
  if (!movements || movements._steps) return movements
  const bot = movements.bot
  const getNeighbors = movements.getNeighbors.bind(movements)
  movements.getNeighbors = function (node) {
    const out = getNeighbors(node)
    const no = bot._steps?.impossible
    if (!no || !no.size) return out
    const from = `${node.x},${node.y},${node.z}>`
    return out.filter((m) => {
      const until = no.get(`${from}${m.x},${m.y},${m.z}`)
      if (!until || m.toBreak?.length || m.toPlace?.length) return true
      if (until < Date.now()) { no.delete(`${from}${m.x},${m.y},${m.z}`); return true }
      return false
    })
  }
  movements._steps = true
  return movements
}

module.exports = { installSteps, attachSteps, waysTo, keysFor, tryWay }
