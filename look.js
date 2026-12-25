'use strict'

/**
 * look.js — mouse and keyboard, like a person: the camera and the movement keys behave the way they do for someone
 * playing with a mouse and WASD, not like a bot that sets its yaw and walks in exact straight lines.
 *
 * Mouse (every look goes through bot.look):
 *   - A look at something new is a flick: its duration follows Fitts's law (farther = longer, faster for better
 *     players), the speed has a smooth bell shape (minimum-jerk curve), the hand lands a little short (sometimes a bit
 *     past) and makes a small correction, and the path bends slightly instead of being a perfect line.
 *   - Rotation comes in Minecraft's own mouse steps (Mineflayer rounds every change to 0.15°, vanilla's default
 *     sensitivity), only while the mouse moves: a resting hand doesn't jitter.
 *   - Fights: the crosshair follows the target (smooth pursuit), always a little behind, faster for better players.
 *   - `force` looks (a reflex clutch, a precise placement) stay instant while `precise()` says so: muscle memory.
 *
 * Keyboard (while the pathfinder walks):
 *   - The pathfinder says where the next step is; the camera turns there smoothly, looking a few steps ahead and a
 *     little down at the ground (beginners look down more), and the movement keys make up the difference:
 *     W, W+A, A, S+A, S, S+D, D or W+D, whichever goes closest to the next step from where the camera points.
 *     Players curve around corners with W+A/D while the mouse catches up; they don't stop and spin.
 *   - Key combos don't flicker every tick, and sprint starts a moment after walking does (the double-tap/ctrl).
 *   - Narrow ledges, parkour jumps and blocks to dig or place switch back to exact steering: careful players line up.
 *   - The head is free while the feet walk: every few seconds it glances at someone nearby or off to the side
 *     (more often for better players), and any look asked for meanwhile (a speaker, a door to close: glance())
 *     turns the camera there while the keys keep the feet on the path. Past ~70° to the side that means A or D
 *     alone, so it drops out of the sprint, as a person does when looking over a shoulder.
 *
 * Standing (idle() says 'full' or 'head'):
 *   - Glances, as before. With 'full' (nothing to do) the body fidgets too, now and then: a step to the side and
 *     back, a dip of the knees, a flick through the hotbar, a swing at nothing. Never onto anything but solid,
 *     harmless floor.
 */

const { Vec3 } = require('vec3')
const { clearLine } = require('./natural')

const TAU = Math.PI * 2
const DEG = Math.PI / 180
const wrap = (a) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI
const minJerk = (t) => t * t * t * (10 - 15 * t + 6 * t * t) // 0..1 → 0..1, bell-shaped speed
const rand = (a, b) => a + Math.random() * (b - a)
const gauss = () => { let u = 0; let v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v) }

// Movement key combos and the direction each moves in, relative to the camera (left turns yaw up, right down).
const COMBOS = [
  { keys: { forward: true }, off: 0 },
  { keys: { forward: true, left: true }, off: 45 * DEG },
  { keys: { left: true }, off: 90 * DEG },
  { keys: { back: true, left: true }, off: 135 * DEG },
  { keys: { back: true }, off: 180 * DEG },
  { keys: { back: true, right: true }, off: -135 * DEG },
  { keys: { right: true }, off: -90 * DEG },
  { keys: { forward: true, right: true }, off: -45 * DEG }
]

/**
 * Fitts's law: how long a flick of `deg` degrees takes (seconds) for a player of skill 0..1, to a target `width`
 * degrees wide. Casual looking, not max-speed aiming: about 0.85 s for a beginner and 0.45 s for a master on 90°.
 */
function flickTime (deg, skill = 0.5, width = 4, hurry = 1) {
  const a = 0.12 - 0.05 * skill
  const b = 0.16 - 0.08 * skill
  return (a + b * Math.log2(1 + Math.abs(deg) / width)) * hurry
}

/**
 * Plan a flick: per-tick [yaw, pitch] points from (y0, p0) to (y1, p1), the way a hand on a mouse does it
 * (the stochastic optimised-submovement model of aimed movements, Meyer et al.):
 *   - a reaction before a big turn to something new (shorter for better players);
 *   - big turns in swipes with a lift between them: good players use a low sensitivity and aim with the arm
 *     (a 180 needs two swipes), beginners a high one with the wrist (one swipe, less accurate);
 *   - a primary movement whose landing error grows with its size (signal-dependent noise) and shrinks with skill,
 *     usually a little short, sometimes past;
 *   - corrective submovements until it's on target: masters usually land it in one, beginners need two or three;
 *   - a last tiny settle onto the exact spot (what it's mining or placing needs the exact aim).
 * @param {{ react?: boolean }} opt react: false for a look it saw coming (no reaction pause)
 */
function planFlick (y0, p0, y1, p1, skill = 0.5, hurry = 1, opt = {}) {
  const dy = wrap(y1 - y0)
  const dp = p1 - p0
  const deg = Math.hypot(dy, dp) / DEG
  const ticks = Math.max(1, Math.round(flickTime(deg, skill, 4, hurry) * 20))
  if (deg < 3 || ticks <= 2) { // a small adjustment: one smooth move
    return Array.from({ length: ticks }, (_, i) => { const s = minJerk((i + 1) / ticks); return [y0 + dy * s, p0 + dp * s] })
  }
  const pts = []
  let cy = y0
  let cp = p0
  const hold = (n) => { for (let i = 0; i < n; i++) pts.push([cy, cp]) }
  // One submovement from where the hand is to (ty, tp): bell-shaped speed, a slight bow.
  const move = (ty, tp, h) => {
    const my = wrap(ty - cy)
    const mp = tp - cp
    const d = Math.hypot(my, mp) / DEG
    const n = Math.max(1, Math.round(flickTime(d, skill, 4, h) * 20 * rand(0.9, 1.1)))
    const bend = gauss() * 0.03 * (1.3 - skill)
    const sy = cy
    const sp = cp
    for (let i = 1; i <= n; i++) {
      const t = i / n
      const s = minJerk(t)
      const side = Math.sin(Math.PI * t) * bend
      pts.push([sy + my * s - mp * side, sp + mp * s + my * side])
    }
    cy = sy + my
    cp = sp + mp
  }

  // Reaction: a big turn to something it didn't see coming starts a moment late.
  if (opt.react !== false && hurry >= 1 && deg > 40) hold(Math.round((0.3 - 0.16 * skill) * rand(0.8, 1.25) * 20 * 0.5))
  // Swipes: more than one hand-sweep's worth of turning needs a lift and re-place of the mouse in between.
  const sweep = (190 - 80 * skill) * DEG
  const swipes = Math.max(1, Math.ceil(Math.abs(dy) / sweep))
  for (let k = 1; k < swipes; k++) {
    move(y0 + dy * k / swipes * rand(0.92, 1.0), p0 + dp * k / swipes, hurry * 0.85)
    hold(Math.round(rand(1.5, 3))) // the lift
  }
  // Primary movement: the landing error grows with the distance (and shrinks with skill), usually a little short.
  const ry = wrap(y1 - cy)
  const rp = p1 - cp
  const amp = Math.hypot(ry, rp)
  const sd = (0.035 + 0.075 * (1 - skill)) * Math.min(1.6, hurry)
  const along = 1 - (0.02 + 0.03 * (1 - skill)) + gauss() * sd // mean slightly short; past the target sometimes
  const across = gauss() * sd * 0.45
  const ux = amp ? ry / amp : 0
  const uz = amp ? rp / amp : 0
  move(cy + ry * along - uz * across * amp, cp + rp * along + ux * across * amp, hurry)
  // Corrections: each one aimed at the target, with less noise, until it's close enough. Beginners need more.
  const tolerance = (0.6 + 2.2 * (1 - skill)) * DEG
  const maxCorr = 1 + Math.round(2 * (1 - skill))
  for (let c = 0; c < maxCorr; c++) {
    const ey = wrap(y1 - cy)
    const ep = p1 - cp
    const err = Math.hypot(ey, ep)
    if (err < tolerance) break
    if (skill < 0.5) hold(1) // seeing the miss takes a moment
    const n = gauss() * 0.15
    move(cy + ey * (1 + n), cp + ep * (1 + n * 0.7), hurry * 0.8)
  }
  // Settle exactly on the spot.
  pts.push([y0 + dy, p0 + dp])
  return pts
}

/** The movement keys that walk closest to `moveYaw` when the camera points at `camYaw`. */
function pickKeys (camYaw, moveYaw) {
  const want = wrap(moveYaw - camYaw)
  let best = COMBOS[0]
  for (const c of COMBOS) if (Math.abs(wrap(want - c.off)) < Math.abs(wrap(want - best.off))) best = c
  return best
}

/**
 * @param {object} bot
 * @param {object} o
 *   enabled()  human input on (behavior.smoothTurning)
 *   skill()    0..1, how good a player it is (movement)
 *   precise()  true when looks must be instant (a reflex in progress, a parkour run)
 *   combat()   true while fighting: the crosshair tracks instead of flicking
 *   adjust(yaw, pitch) → [yaw, pitch]: where it may look (motion.js: never into an enderman's eyes)
 *   keyboard() true to steer paths with the movement keys (behavior.humanKeys)
 *   idle()     'full' (nothing to do: glances and fidgets), 'head' or true (standing in some wait: glances only), false
 *   glanceAt() something worth a look right now (an entity), or null
 *   lively()   false to keep the head on the path while walking and the feet still when idle
 *   loose()    false to hold every walked line exactly (behavior.imprecise): otherwise the heading is only as good
 *              as a hand on a mouse, corrected when it has drifted, where there is room to drift
 *
 * idle() may also return 'work' while it stands digging: the crosshair wanders over the block and now and then it
 * shifts its feet, as people do through a long dig ('aim': only the crosshair, for digs where the feet must stay).
 */
function installHumanInput (bot, o = {}) {
  if (bot._human) return bot._human
  const enabled = o.enabled || (() => true)
  const skill = () => Math.max(0, Math.min(1, safe(o.skill) ?? 0.5))
  const precise = o.precise || (() => false)
  const combat = o.combat || (() => false)
  const keyboard = o.keyboard || (() => true)
  const loose = () => !o.loose || safe(o.loose) !== false
  const raw = bot.look
  // Mineflayer sends a turn to the server at no more than `yawSpeed` (3 rad/s: 8.6° a tick), whatever the camera did
  // here. That flattened every quick flick into one even 172°/s sweep for anyone watching, and let clicks go out
  // before the head had arrived. The turns are shaped here already, so let them through as they are.
  const baseTurn = { yaw: bot.physics?.yawSpeed, pitch: bot.physics?.pitchSpeed }
  const wire = () => {
    if (!bot.physics) return
    const on = enabled()
    bot.physics.yawSpeed = on ? 16 : baseTurn.yaw ?? 3
    bot.physics.pitchSpeed = on ? 16 : baseTurn.pitch ?? 3
  }
  let job = null // { pts, i, resolve }
  let pursuit = null // { yaw, pitch }
  let walk = null // { moveYaw, at } from the pathfinder
  let path = null
  let combo = null
  let comboTicks = 0
  let movingTicks = 0
  let heldTicks = 0 // ticks in a row the route planner kept the feet still on a route
  const stats = { pushed: 0 }
  const walkPitch = { drift: 0 }
  const history = [] // where the target was, for tracking with a human lag
  const wander = { y: 0, p: 0 } // the crosshair never sits perfectly still on a moving target
  let lastLookAt = Date.now()
  let nextGlance = rand(3000, 7000)
  let hold = null // { point | yaw, pitch, until }: something the eyes stay on for a moment, walking or not
  let nextWalkGlance = Date.now() + rand(3000, 9000)
  let fidget = null // [{ key | null, ticks }]: a small movement in progress
  let fidgetKey = null
  let nextFidget = Date.now() + rand(8000, 20000)
  const lively = () => !o.lively || safe(o.lively) !== false
  const aimOf = (h) => {
    const e = bot.entity
    if (!h.point) return { yaw: h.yaw, pitch: h.pitch }
    const p = h.point.position
    const dx = p.x - e.position.x
    const dz = p.z - e.position.z
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(p.y + (h.point.height || 0) * 0.85 - (e.position.y + 1.62), Math.max(0.3, Math.hypot(dx, dz))) }
  }
  // Is the straight line to a node a few steps on walkable with the whole body (natural.clearLine)? Checked every few ticks.
  const lineTo = { node: null, tick: 0, ok: false, roomy: false }
  const checkLine = (node) => {
    const e = bot.entity
    if (!node || typeof bot.blockAt !== 'function') return false
    if (lineTo.node !== node || movingTicks - lineTo.tick >= 4 || movingTicks < lineTo.tick) {
      const y = Math.floor(node.y + 0.01) // the node's level: mid-hop the bot itself is a block higher
      const level = e.position.y >= y - 1.01 && e.position.y < y + 1.4 // a path or slab under it, or the water it lies in, is a little lower
      lineTo.node = node
      lineTo.tick = movingTicks
      lineTo.ok = level && Boolean(safe(() => clearLine(bot, e.position, node, y, bot.pathfinder?.movements || null)))
      // Room to be a little off the line on either side: only there does it walk as loosely as people do.
      lineTo.roomy = lineTo.ok && Boolean(safe(() => clearLine(bot, e.position, node, y, bot.pathfinder?.movements || null, new Map(), { margin: 0.55 })))
    }
    return lineTo.ok
  }
  const openTo = (node) => checkLine(node)
  const roomyTo = (node) => checkLine(node) && lineTo.roomy
  // Where the hand is holding the camera while walking: not re-aimed every tick, but when it has drifted or after a while.
  const aim = { yaw: null, until: 0 }
  let workAt = null // the block it is digging, for the wandering crosshair
  let nextDrift = 0
  let nextShuffle = Date.now() + rand(2500, 8000)
  const endFidget = () => {
    if (fidgetKey) { try { bot.setControlState(fidgetKey, false) } catch { /* gone */ } }
    fidgetKey = null
    fidget = null
  }

  bot.on('path_update', (r) => { path = r?.path || null })
  for (const ev of ['goal_reached', 'path_reset', 'path_stop']) bot.on(ev, () => { path = null; walk = null })

  // How a hand brings the view round while walking: it speeds up and then slows into the target, never past it
  // (a critically damped spring, stepped exactly). Closing a fixed share of the gap each tick instead starts at
  // full speed and trails off, which is the look of a smoothed camera, not of a mouse.
  const turn = { yaw: { v: 0 }, pitch: { v: 0 }, goal: null, waited: 0 }
  let lastDig = null // when it last had a block under the pick, and how far down it was looking
  const trace = { on: false } // what the walking camera was aiming at each tick, when the live camera test switches it on
  const follow = (st, err, w, max) => {
    w *= rand(0.94, 1.06)
    const y0 = -err // where the view is, seen from the target
    const c = st.v + w * y0
    const decay = Math.exp(-w)
    const y1 = (y0 + c) * decay
    st.v = (st.v - w * c) * decay
    let step = y1 - y0
    if (Math.abs(step) > max) { step = Math.sign(step) * max; st.v = step }
    return step
  }
  const send = (yaw, pitch) => raw.call(bot, yaw, Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch)), false).catch(() => {})
  const finish = () => { if (job) { const j = job; job = null; j.resolve() } }

  bot.look = function (yaw, pitch, force) {
    wire()
    if (o.adjust) { try { [yaw, pitch] = o.adjust(yaw, pitch) } catch { /* keep it */ } }
    if (!bot.entity || !enabled()) { finish(); return raw.call(bot, yaw, pitch, force) }
    // The pathfinder steering (it looks at the next step, level, every tick): the keyboard layer handles it, or,
    // with the keyboard layer off or a precise moment, it steers exactly as it always did.
    if (!force && pitch === 0 && bot.pathfinder?.isMoving?.()) {
      if (keyboard() && !safe(precise)) { walk = { moveYaw: yaw, at: Date.now() }; return Promise.resolve() }
      finish()
      return raw.call(bot, yaw, pitch, force)
    }
    // The route library backing up to an edge to bridge a gap asks for the same look every tick. Carry on with the turn
    // that is under way: started over each time, with the moment a big turn takes to begin, it never came round and
    // the bot walked backwards into a wall instead.
    if (!force && job?.goal && Date.now() - job.asked < 150 && Math.abs(wrap(yaw - job.goal.yaw)) < 0.6 && Math.abs(pitch - job.goal.pitch) < 0.4) {
      job.asked = Date.now()
      job.again = true
      return job.done
    }
    finish()
    // A timed click (a block under its own feet mid-jump) sets bot._exactUntil: Mineflayer's own look before the
    // click is not forced, and eased it arrives after the window has closed.
    if (safe(precise) && (force || bot._exactUntil > Date.now())) { pursuit = null; return raw.call(bot, yaw, pitch, true) }
    if (safe(combat)) { // tracking: never blocks the fight loop
      history.push({ yaw, pitch, at: Date.now() })
      if (history.length > 30) history.shift()
      pursuit = { yaw, pitch }
      return Promise.resolve()
    }
    pursuit = null
    history.length = 0
    lastLookAt = Date.now()
    const pts = planFlick(bot.entity.yaw, bot.entity.pitch, yaw, pitch, skill(), force ? 0.6 : 1)
    if (pts.length === 1) return raw.call(bot, yaw, pitch, force)
    const done = new Promise((resolve) => {
      job = { pts, i: 0, resolve, goal: { yaw, pitch }, asked: Date.now() }
      setTimeout(() => { if (job?.resolve === resolve) finish() }, 3000).unref?.() // physics stops on death: never hang
    })
    job.done = done
    return done
  }

  bot.on('physicsTick', () => {
    const e = bot.entity
    if (!e || !enabled()) return
    const now0 = Date.now()
    if (bot.targetDigBlock) lastDig = { at: now0, pitch: e.pitch }
    // 1. Walking a path: camera eases toward where it's going, keys make up the difference.
    const pathing = walk && Date.now() - walk.at < 250 && bot.pathfinder?.isMoving?.()
    if (fidget && (pathing || job || pursuit)) endFidget()
    if (pathing) {
      movingTicks++
      if (safe(precise)) { send(walk.moveYaw, 0); combo = null; hold = null; return }
      if ((e.isInWater || bot._swim?.state?.swimming || bot._swim?.state?.band) && !e.isInLava) {
        // Water: swim.js has the keys (head under, sprint, out at the bank) and says where the eyes go; the camera
        // turns toward the way ahead as on land. A beginner's paddle, or a block to dig, keeps the pathfinder's own steering.
        const n0 = path && path[0]
        const special = n0 && (n0.parkour || n0.toBreak?.length || n0.toPlace?.length)
        const r = !special && bot._swim ? (safe(() => bot._swim.route(n0, path[1])) || { handled: false }) : { handled: false }
        combo = null
        hold = null
        if (!r.handled) { send(walk.moveYaw, 0); return }
        const sk = skill()
        const far = lookAhead(e.position, path, walk.moveYaw, 6)
        const goal = Number.isFinite(r.yaw) ? r.yaw : far.far && openTo(far.node) ? far.yaw : walk.moveYaw // (swim.js: along a rock, then round it)
        const turn = wrap(goal - e.yaw)
        const stepY = Math.sign(turn) * Math.min(Math.abs(turn) * (0.2 + 0.25 * sk) * rand(0.85, 1.15), (9 + 21 * sk) * DEG)
        send(e.yaw + stepY, e.pitch + ((r.pitch || 0) - e.pitch) * 0.25)
        for (const c of ['back', 'left', 'right']) bot.setControlState(c, false)
        if (Math.abs(turn) > 75 * DEG) bot.setControlState('forward', false) // turn first: a swimmer goes where it faces
        return
      }
      if (exactSteering(bot, path)) { send(walk.moveYaw, 0); combo = null; hold = null; return }
      const s = skill()
      let moving = bot.getControlState('forward') || bot.getControlState('back')
      // The route planner has stopped the feet: it sees no straight walk to its next point (the body is a little off
      // the line and a corner is in it). A side key left down from the last step would carry it further off, so
      // those go up at once; and when the stop lasts, it walks at the point anyway, at a walk. The body slides
      // round the corner that was in the line, where the planner alone would stand until the walk is given up.
      let push = false
      if (!moving) {
        heldTicks++
        for (const c of ['left', 'right']) if (bot.getControlState(c)) bot.setControlState(c, false)
        combo = null
        const n0 = path && path[0]
        const working = safe(() => bot.pathfinder.isMining()) || safe(() => bot.pathfinder.isBuilding())
        if (heldTicks > 4 && n0 && e.onGround && !working && Math.abs(n0.y - e.position.y) < 0.6) { push = true; moving = true; stats.pushed++ }
      } else heldTicks = 0
      // The feet head for a point a few steps on, not for the centre of the next block: chasing each block in turn
      // makes it weave (worst while sprint-jumping, when the keys barely steer). Only where the way there is open.
      // Bouncing along at a sprint it looks much farther down the line: a hop is over four blocks, and aiming closer
      // than that swings it from side to side.
      const hopping = bot.getControlState('sprint') && (e.onGround === false || bot.getControlState('jump'))
      const ahead = lookAhead(e.position, path, walk.moveYaw, hopping ? 10 : 5)
      const feetYaw = !push && ahead.far && openTo(ahead.node) ? ahead.yaw : walk.moveYaw
      if (trace.on) { trace.move = walk.moveYaw; trace.ahead = ahead.yaw; trace.far = Boolean(ahead.far); trace.job = job ? (job.turnFirst ? 'first' : 'look') : (hold ? 'hold' : ''); trace.n = path ? path.length : -1; trace.p = path ? path.slice(0, 3).map((n) => `${(n.x - e.position.x).toFixed(1)},${(n.z - e.position.z).toFixed(1)}`).join(' ') : ''; trace.keys = ['forward', 'back', 'left', 'right', 'sprint', 'jump'].filter((c) => bot.getControlState(c)).map((c) => c[0]).join('') }
      // Setting off with the way on well off to the side or behind: turn first, then go. Walking off at once had the
      // keys make up the difference in 45° steps while the camera came round, and the first metres curved. That is
      // a newer player's way; a practised one is already moving on A, S or D while the mouse comes round, and only
      // waits when the way on is nearly behind.
      // A look that was still under way when the walk began (at what it had just been doing) is dropped for it:
      // left running, the feet set off on the keys alone, 45° at best from the line, and missed their first steps.
      if (movingTicks <= 2 && job && !job.turnFirst && Math.abs(wrap(ahead.yaw - e.yaw)) > turnFirstOver(s) * DEG) finish()
      if (movingTicks <= 2 && !job && !hold && Math.abs(wrap(ahead.yaw - e.yaw)) > turnFirstOver(s) * DEG) {
        const pts = planFlick(e.yaw, e.pitch, ahead.yaw, -(22 - 14 * s) * DEG, s, 1, { react: false })
        if (pts.length > 1) job = { pts, i: 0, resolve: () => {}, turnFirst: true }
      }
      // A look at something while walking: the mouse goes there, the keys keep the feet on the path.
      if (job) {
        const [y, p] = job.pts[job.i++]
        send(y, p)
        if (job.turnFirst && Math.abs(wrap(feetYaw - y)) > (35 + 45 * s) * DEG) {
          for (const c of ['forward', 'back', 'left', 'right', 'sprint']) bot.setControlState(c, false)
          combo = null
        } else if (moving) applyKeys(y, feetYaw)
        if (job.i >= job.pts.length) finish()
        turn.yaw.v = 0
        turn.pitch.v = 0
        turn.goal = null
        return
      }
      const now = Date.now()
      if (hold && now > hold.until) hold = null
      if (!hold && now > nextWalkGlance && lively()) {
        // Now and then the eyes leave the path: someone or something nearby, or just what's off to the side.
        nextWalkGlance = now + rand(4000, 11000) * (1.4 - 0.6 * s)
        const t = o.glanceAt ? safe(o.glanceAt) : null
        if (t && t.position) hold = { point: t, until: now + rand(350, 900) }
        else if (Math.random() < 0.6) hold = { yaw: walk.moveYaw + (Math.random() < 0.5 ? -1 : 1) * rand(25, 70) * DEG, pitch: rand(-10, 4) * DEG, until: now + rand(300, 700) }
      }
      if (hold) {
        const t = aimOf(hold)
        const stepY = follow(turn.yaw, wrap(t.yaw - e.yaw), 0.36 + 0.34 * s, (26 + 24 * s) * DEG) // a glance is a quicker move than steering
        const stepP = follow(turn.pitch, t.pitch - e.pitch, 0.3 + 0.25 * s, 16 * DEG)
        send(e.yaw + stepY, e.pitch + stepP)
        if (moving) applyKeys(e.yaw + stepY, feetYaw)
        return
      }
      walkPitch.drift += (gauss() * 0.4 - walkPitch.drift * 0.05) * DEG // the view wanders a little
      const base = -(22 - 14 * s) * DEG // where the eyes rest while walking: beginners watch their feet, good players the way ahead
      // Between two blocks of the same job (a few steps to the next one) the eyes stay down at the work.
      const atWork = lastDig && now0 - lastDig.at < 3000 && path && path.length <= 6
      const targetPitch = Math.max(-0.9, Math.min(0.3, atWork ? Math.min(base, lastDig.pitch * 0.75) + walkPitch.drift * 0.5 : base + walkPitch.drift + ahead.slope))
      // The heading. A hand doesn't follow the line tick by tick: it sets a direction, a little off, holds it, and
      // corrects when the way ahead has slid a few degrees to one side (sooner and finer the better the player).
      // Only where there is room either side; by a wall, a drop or a doorway it lines up as carefully as before.
      let headYaw = ahead.yaw
      if (loose() && ahead.far && roomyTo(ahead.node)) {
        if (aim.yaw === null || now > aim.until || Math.abs(wrap(ahead.yaw - aim.yaw)) > (2 + 5 * (1 - s)) * DEG) {
          aim.yaw = ahead.yaw + gauss() * (0.6 + 2.2 * (1 - s)) * DEG
          aim.until = now + rand(500, 1600)
        }
        headYaw = aim.yaw
      } else aim.yaw = null
      // A way on that jumps to one side for a single tick (the look-ahead point changing as a node is passed) is
      // not a reason to turn: only a direction that is still there on the next tick is followed.
      if (turn.goal !== null && Math.abs(wrap(headYaw - turn.goal)) > 20 * DEG && turn.waited < 1) { turn.waited++; headYaw = turn.goal } else { turn.goal = headYaw; turn.waited = 0 }
      const stepY = follow(turn.yaw, wrap(headYaw - e.yaw), 0.26 + 0.3 * s, (20 + 20 * s) * DEG)
      const stepP = follow(turn.pitch, targetPitch - e.pitch, 0.2 + 0.2 * s, 14 * DEG)
      send(e.yaw + stepY, e.pitch + stepP)
      if (moving) applyKeys(e.yaw + stepY, feetYaw)
      return
    }
    movingTicks = 0
    heldTicks = 0
    turn.yaw.v = 0
    turn.pitch.v = 0
    turn.goal = null
    combo = null
    hold = null
    aim.yaw = null
    // 2. A flick in progress.
    if (job) {
      const [y, p] = job.pts[job.i++]
      send(y, p)
      // (Backing up to an edge: the feet wait until the back is turned to it.)
      if (job.again && bot.pathfinder?.isMoving?.() && Math.abs(wrap(job.goal.yaw - y)) > 35 * DEG) for (const c of ['forward', 'back']) bot.setControlState(c, false)
      if (job.i >= job.pts.length) finish()
      return
    }
    // 3. Tracking a target in a fight: the hand follows where the target was a moment ago (reaction lag: ~220 ms
    //    for a beginner, ~60 ms for a master), closes part of the gap each tick, and when it has fallen well behind
    //    it catches up in one quick move (like the eyes' catch-up saccades). The aim wanders a little around it.
    if (pursuit && safe(combat)) {
      const s = skill()
      const lag = 220 - 160 * s
      const now = Date.now()
      let goal = history[0] || pursuit
      for (const h of history) if (now - h.at >= lag) goal = h
      wander.y = wander.y * 0.85 + gauss() * (0.5 - 0.4 * s) * DEG
      wander.p = wander.p * 0.85 + gauss() * (0.3 - 0.25 * s) * DEG
      const dy = wrap(goal.yaw + wander.y - e.yaw)
      const dp = goal.pitch + wander.p - e.pitch
      const len = Math.hypot(dy, dp)
      if (len < 0.003) return
      const behind = len > (10 - 7 * s) * DEG // fell behind: catch up in one go
      const k = (behind ? 0.75 : 0.35 + 0.4 * s) * rand(0.85, 1.1)
      const max = (behind ? 45 + 45 * s : 18 + 42 * s) * DEG
      const f = Math.min(len * k, max) / len
      send(e.yaw + dy * f, e.pitch + dp * f)
      lastLookAt = now
      return
    }
    pursuit = null
    // 4. Nothing to look at: glance around now and then, like a player standing still (at someone nearby, or a
    //    relaxed look along the horizon). Only when nothing it's doing needs the aim.
    const mode = o.idle ? safe(o.idle) : false
    if (fidget) {
      // A small movement in progress: hold the key its few ticks, pause, step back.
      if (mode !== 'full' && mode !== 'work') { endFidget(); return }
      const ph = fidget[0]
      if (ph.key && fidgetKey !== ph.key) { fidgetKey = ph.key; bot.setControlState(ph.key, true) }
      if (--ph.ticks <= 0) {
        if (fidgetKey) { bot.setControlState(fidgetKey, false); fidgetKey = null }
        fidget.shift()
        if (!fidget.length) fidget = null
      }
      return
    }
    if (mode === 'work' || mode === 'aim') {
      // Standing at a block, digging. The crosshair doesn't sit on the exact middle of it: it lands somewhere on the
      // block and wanders. And through a long dig the feet shift now and then: a short step to the side and back.
      const b = bot.targetDigBlock
      const now = Date.now()
      if (!b || !lively()) return
      const fresh = !workAt || !workAt.equals(b.position)
      if (fresh) { workAt = b.position.clone(); nextDrift = now + rand(120, 450); nextShuffle = Math.max(nextShuffle, now + rand(1500, 5000)) }
      if (now > nextDrift) {
        nextDrift = now + rand(500, 1700)
        const sk = skill()
        const off = () => Math.max(-0.3, Math.min(0.3, gauss() * (0.2 - 0.08 * sk)))
        const px = b.position.x + 0.5 + off()
        const py = b.position.y + 0.5 + off()
        const pz = b.position.z + 0.5 + off()
        const dx = px - e.position.x
        const dz = pz - e.position.z
        const pts = planFlick(e.yaw, e.pitch, Math.atan2(-dx, -dz), Math.atan2(py - (e.position.y + 1.62), Math.hypot(dx, dz)), sk, 2, { react: false })
        if (pts.length > 1) job = { pts, i: 0, resolve: () => {} }
        return
      }
      if (mode === 'work' && now > nextShuffle && e.onGround && !e.isInWater) {
        nextShuffle = now + rand(3000, 10000)
        if (Math.random() < 0.6) fidget = planFidget(bot, { near: b.position.offset(0.5, 0.5, 0.5) })
      }
      return
    }
    workAt = null
    if (mode === 'full' && lively() && Date.now() > nextFidget) {
      nextFidget = Date.now() + rand(9000, 28000)
      fidget = planFidget(bot)
      if (fidget) return
    }
    if (mode && Date.now() - lastLookAt > nextGlance) {
      lastLookAt = Date.now()
      nextGlance = rand(2500, 8000)
      const target = o.glanceAt ? safe(o.glanceAt) : null
      let gy
      let gp
      if (target && target.position) {
        const dx = target.position.x - e.position.x
        const dz = target.position.z - e.position.z
        gy = Math.atan2(-dx, -dz)
        gp = Math.atan2((target.position.y + (target.height || 1.6) * 0.85) - (e.position.y + 1.62), Math.hypot(dx, dz))
      } else {
        gy = e.yaw + rand(-1, 1) * rand(20, 80) * DEG
        gp = rand(-12, 6) * DEG
      }
      const pts = planFlick(e.yaw, e.pitch, gy, gp, skill(), 1.5, { react: false }) // unhurried
      if (pts.length > 1) job = { pts, i: 0, resolve: () => {} }
    }
  })

  /** Hold the key combo that walks toward moveYaw; keep it a few ticks (fingers don't flicker), sprint a beat late. */
  function applyKeys (camYaw, moveYaw) {
    const best = pickKeys(camYaw, moveYaw)
    if (combo && best !== combo && comboTicks < 2 && Math.abs(wrap(wrap(moveYaw - camYaw) - combo.off)) < 50 * DEG) comboTicks++
    else { if (best !== combo) comboTicks = 0; combo = best }
    const k = combo.keys
    const wanted = bot.getControlState('sprint')
    for (const c of ['forward', 'back', 'left', 'right']) bot.setControlState(c, Boolean(k[c]))
    bot.setControlState('sprint', Boolean(wanted && k.forward && !k.back && movingTicks > 3)) // sprint needs W, and a moment
  }

  /**
   * In a fight the camera follows the aim with a lag instead of jumping to it. Anything that depends on where it
   * points (a throw, a jab, a bucket) waits here until it is really there. Out of time, it hurries the last bit.
   */
  const settle = async (maxMs = 450) => {
    if (!pursuit || !bot.entity) return true
    const off = () => (pursuit ? Math.max(Math.abs(wrap(pursuit.yaw - bot.entity.yaw)), Math.abs(pursuit.pitch - bot.entity.pitch)) : 0)
    const until = Date.now() + maxMs
    while (off() > 3.5 * DEG && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 25))
    if (pursuit && off() > 8 * DEG) { await raw.call(bot, pursuit.yaw, pursuit.pitch, true).catch(() => {}); return false }
    return true
  }
  /**
   * Look at something for a moment, whatever the feet are doing: an entity, a { position } or a point. Walking, the
   * camera goes there and stays `holdMs` while the keys keep it on the path; standing, it is a plain look. Resolves
   * when the eyes have arrived (false when it couldn't look: a reflex, a ledge).
   */
  const glance = (target, holdMs = 600) => {
    if (!bot.entity || !enabled() || !target) return Promise.resolve(false)
    const point = target.position ? target : (Number.isFinite(target.x) ? { position: target, height: 0 } : null)
    if (!point || safe(precise) || safe(combat)) return Promise.resolve(false)
    const mine = { point, until: Date.now() + holdMs + 600 }
    hold = mine
    const t = aimOf(mine)
    return bot.look(t.yaw, t.pitch || 1e-4, false).then(() => { if (hold === mine) mine.until = Date.now() + holdMs; return true }, () => false)
  }
  bot._human = { raw, busy: () => Boolean(job), cancel: finish, planFlick, pickKeys, settle, glance, trace, stats }
  bot._smoothLook = bot._human
  return bot._human
}

const OPPOSITE = { left: 'right', right: 'left', forward: 'back', back: 'forward' }
const KEY_OFF = { forward: 0, left: 90 * DEG, back: 180 * DEG, right: -90 * DEG }
const ticksOf = (a, b) => Math.round(rand(a, b))

/**
 * A small idle movement, as phases of [{ key, ticks }]: mostly a step to the side (and back), sometimes a dip of
 * the knees. A flick through the hotbar or a swing at nothing happens here and now and returns null. Steps only
 * onto solid, harmless floor with room for the whole body (natural.clearLine).
 */
/** Degrees off the way on above which it turns before it walks: about 60 for a beginner, 140 for an expert. */
const turnFirstOver = (skill) => 55 + 85 * Math.max(0, Math.min(1, Number.isFinite(skill) ? skill : 0.5))

function planFidget (bot, { near = null, rnd = Math.random } = {}) {
  const e = bot.entity
  const r = rnd()
  // A hop on the spot, or two: what most players' space bar does while they wait.
  if (!near && r < 0.16 && e.onGround) {
    const up = safe(() => bot.blockAt(e.position.offset(0, 2.2, 0)))
    if (!up || up.boundingBox !== 'block') {
      const hop = [{ key: 'jump', ticks: 2 }, { key: null, ticks: ticksOf(10, 13) }]
      return Math.random() < 0.4 ? [...hop, ...hop] : hop
    }
  }
  if (r < 0.55 || near) {
    const y = Math.floor(e.position.y + 0.51)
    // At work (`near` is what it is working on): only a short step sideways or back, and never out of reach of it.
    for (const key of (near ? ['left', 'right', 'back'] : ['left', 'right', 'back', 'forward']).sort(() => Math.random() - 0.5)) {
      const a = e.yaw + KEY_OFF[key]
      const to = { x: e.position.x - Math.sin(a) * 0.9, z: e.position.z - Math.cos(a) * 0.9 }
      if (!safe(() => clearLine(bot, e.position, to, y))) continue
      if (near && Math.hypot(to.x - near.x, e.position.y + 1.62 - near.y, to.z - near.z) > 4) continue
      const ticks = near ? ticksOf(2, 3) : ticksOf(3, 5)
      const out = [{ key, ticks }]
      if (near || Math.random() < 0.6) out.push({ key: null, ticks: near ? ticksOf(4, 14) : ticksOf(8, 26) }, { key: OPPOSITE[key], ticks })
      return out
    }
    return null
  }
  if (r < 0.7) return Math.random() < 0.5 ? [{ key: 'sneak', ticks: ticksOf(3, 8) }] : [{ key: 'sneak', ticks: ticksOf(2, 4) }, { key: null, ticks: ticksOf(2, 4) }, { key: 'sneak', ticks: ticksOf(2, 4) }]
  if (r < 0.9 && typeof bot.setQuickBarSlot === 'function' && !bot.currentWindow && Number.isInteger(bot.quickBarSlot)) {
    // Thumbing through the hotbar and back.
    const was = bot.quickBarSlot
    const other = (was + (Math.random() < 0.5 ? 1 : 8) * ticksOf(1, 2)) % 9
    safe(() => bot.setQuickBarSlot(other))
    setTimeout(() => { if (bot.quickBarSlot === other && !bot.currentWindow) safe(() => bot.setQuickBarSlot(was)) }, rand(250, 700)).unref?.()
    return null
  }
  safe(() => bot.swingArm('right'))
  return null
}

/**
 * Where to look while walking: a few steps ahead (around gentle bends), and up or down a slope.
 * A node it is already level with (closer than 0.8, with a plain node on the same level after it) is not something
 * to look at: turning to a block centre beside you is what makes a walk weave. → { yaw, slope, node, far }.
 */
function lookAhead (pos, path, moveYaw, reach = 5) {
  if (!path || !path.length) return { yaw: moveYaw, slope: 0 }
  const plainNode = (n) => n && !n.parkour && !(n.toBreak && n.toBreak.length) && !(n.toPlace && n.toPlace.length)
  const yawTo = (n) => Math.atan2(-(n.x - pos.x), -(n.z - pos.z))
  let first = 0
  while (first < path.length - 1 && first < 2 && Math.hypot(path[first].x - pos.x, path[first].z - pos.z) < 0.8 &&
    plainNode(path[first]) && plainNode(path[first + 1]) && Math.floor(path[first].y) === Math.floor(path[first + 1].y)) first++
  let target = path[first]
  const base = first === 0 ? moveYaw : yawTo(target)
  for (let i = first + 1; i < Math.min(path.length, first + reach); i++) {
    const n = path[i]
    if (Math.abs(wrap(yawTo(n) - base)) > 50 * DEG) break
    target = n
  }
  const dx = target.x - pos.x
  const dz = target.z - pos.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.3) return { yaw: moveYaw, slope: 0 }
  return { yaw: Math.atan2(-dx, -dz), slope: Math.atan2(Math.floor(target.y) - Math.floor(pos.y + 0.01), Math.max(2, dist)) * 0.7, node: target, far: target !== path[0] && dist >= 1.5 }
}

/** Places where a person lines up carefully: a parkour jump, something to dig or place, a ledge with a drop beside it. */
function exactSteering (bot, path) {
  if (!path || !path.length) return false
  const n = path[0]
  if (n.parkour || n.toBreak?.length || n.toPlace?.length || path[1]?.parkour) return true
  if (bot.entity.isInWater) return true
  const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z))
  const fx = Math.floor(n.x)
  const fy = Math.floor(n.y)
  const fz = Math.floor(n.z)
  for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const b1 = safeBlock(() => at(fx + ox, fy - 1, fz + oz))
    const b2 = safeBlock(() => at(fx + ox, fy - 2, fz + oz))
    if (b1 && b2 && b1.boundingBox === 'empty' && b2.boundingBox === 'empty') return true // a drop right beside the path
  }
  return false
}

function safeBlock (fn) { try { return fn() } catch { return null } }
function safe (fn) { try { return fn() } catch { return false } }

/** Degrees per tick at most (kept for older callers). */
function turnSpeed (skill) {
  return Math.round(25 + 45 * Math.max(0, Math.min(1, skill || 0)))
}

module.exports = { installHumanInput, installSmoothLook: installHumanInput, planFlick, flickTime, pickKeys, lookAhead, minJerk, turnSpeed, wrap, COMBOS, planFidget, turnFirstOver }
