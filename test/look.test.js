'use strict'
// Run with: npm test   (or node test/look.test.js)
// Covers: mouse movement by level (look.js) — the submovement model: beginners need more corrections and land
// farther off, big turns come in swipes with a lift, every flick ends exactly on target, tracking lags behind.
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { planFlick } = require(path.join(__dirname, '..', 'look.js'))
const DEG = Math.PI / 180

// Movements in a flick: runs of motion (more than half a degree) separated by a pause or a change of direction.
function movements (pts) {
  const runs = []; let run = null; let lastDir = null
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i][0] - pts[i - 1][0]
    const dir = Math.sign(d)
    if (Math.abs(d) < 1e-6) { run = null; continue }
    if (!run || dir !== lastDir) { run = { total: 0 }; runs.push(run) }
    run.total += Math.abs(d); lastDir = dir
  }
  return runs.filter((r) => r.total > 0.5 * DEG).length
}
const stats = (skill, deg, N = 600) => {
  let moves = 0; let firstPause = 0; let midPause = 0
  for (let i = 0; i < N; i++) {
    const p = planFlick(0, 0, deg * DEG, -5 * DEG, skill)
    const same = (a, b) => Math.abs(((a - b + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI) < 1e-9 // 180° and -180° are the same way
    assert.ok(same(p.at(-1)[0], deg * DEG) && Math.abs(p.at(-1)[1] + 5 * DEG) < 1e-9, 'ends exactly on target')
    moves += movements(p)
    if (Math.abs(p[0][0]) < 1e-9) firstPause++
    const mid = p.slice(2, -3).some((q, j, a) => j > 0 && Math.abs(q[0] - a[j - 1][0]) < 1e-9 && Math.abs(q[0]) > 30 * DEG && Math.abs(q[0]) < (deg - 30) * DEG)
    if (mid) midPause++
  }
  return { moves: moves / N, firstPause: firstPause / N, midPause: midPause / N }
}

const beginner = stats(0.08, 60)
const master = stats(0.97, 60)
assert.ok(beginner.moves > master.moves + 0.3, `beginners correct more (${beginner.moves.toFixed(2)} vs ${master.moves.toFixed(2)})`)
assert.ok(master.moves < 1.6, `a master usually lands it in about one (${master.moves.toFixed(2)})`)
// a reaction before a big turn to something new; none when it saw it coming
assert.ok(stats(0.5, 120).firstPause > 0.9)
assert.ok(planFlick(0, 0, 120 * DEG, 0, 0.5, 1, { react: false })[0][0] !== 0)
// a 180 by a low-sensitivity master: two swipes with a lift between
assert.ok(stats(0.97, 180).midPause > 0.8, 'a lift in the middle of a 180')

// What other players see: Mineflayer sends turns at no more than physics.yawSpeed. Shaped turns have to get through.
{
  const b = new EventEmitter()
  b.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 } }
  b.physics = { yawSpeed: 3, pitchSpeed: 3 }
  b.look = async (yaw, pitch) => { b.entity.yaw = yaw; b.entity.pitch = pitch }
  let on = true
  require(path.join(__dirname, '..', 'look.js')).installHumanInput(b, { skill: () => 0.6, enabled: () => on })
  b.look(1, 0, true)
  const fastest = Math.max(...[0.2, 0.6, 0.97].flatMap((s) => { const pts = planFlick(0, 0, 150 * DEG, 0, s, 0.6); return pts.slice(1).map((p, i) => Math.abs(p[0] - pts[i][0])) }))
  assert.ok(b.physics.yawSpeed * 0.05 > fastest, `the quickest tick of a flick (${(fastest / DEG).toFixed(1)}°) fits under what gets sent (${(b.physics.yawSpeed * 0.05 / DEG).toFixed(1)}°)`)
  on = false
  b.look(0, 0, true)
  assert.equal(b.physics.yawSpeed, 3, 'the library\'s own pace when the shaping is off')
}

// In a fight the camera lags the aim; settle() waits until it is there (or hurries the rest), so a throw goes where it was aimed.
async function settles () {
  const b = new EventEmitter()
  b.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 } }
  b.look = async (yaw, pitch) => { b.entity.yaw = yaw; b.entity.pitch = pitch }
  require(path.join(__dirname, '..', 'look.js')).installHumanInput(b, { skill: () => 0.5, combat: () => true })
  const ticking = setInterval(() => b.emit('physicsTick'), 50)
  await b.look(0, -Math.PI / 2, true) // "at my feet", as the fight code asks
  assert.ok(Math.abs(b.entity.pitch) < 0.2, 'the look returns before the camera has moved')
  await b._human.settle(600)
  clearInterval(ticking)
  assert.ok(Math.abs(b.entity.pitch + Math.PI / 2) < 8 * DEG, `looking down before it lets go (${(b.entity.pitch / DEG).toFixed(0)}°)`)
  // Nothing ticking (the body is held): it hurries the rest instead of waiting for ever.
  const c = new EventEmitter()
  c.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 } }
  c.look = async (yaw, pitch) => { c.entity.yaw = yaw; c.entity.pitch = pitch }
  require(path.join(__dirname, '..', 'look.js')).installHumanInput(c, { skill: () => 0.5, combat: () => true })
  await c.look(2, 0.3, true)
  const t0 = Date.now()
  assert.equal(await c._human.settle(120), false)
  assert.ok(Date.now() - t0 < 400 && Math.abs(c.entity.yaw - 2) < 1e-6 && Math.abs(c.entity.pitch - 0.3) < 1e-6)
}

// The route library backing up to an edge asks for the same look every tick, with "back" down: the camera has to come
// round all the same, and the feet wait until it nearly has.
async function backsUpToAnEdge () {
  const b = new EventEmitter()
  const keys = {}
  b.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 } }
  b.look = async (yaw, pitch) => { b.entity.yaw = yaw; b.entity.pitch = pitch }
  b.setControlState = (k, v) => { keys[k] = v }
  b.getControlState = (k) => Boolean(keys[k])
  b.pathfinder = { isMoving: () => true, isBuilding: () => true, isMining: () => false }
  require(path.join(__dirname, '..', 'look.js')).installHumanInput(b, { skill: () => 0.6 })
  let early = 0; let took = 0
  for (let i = 0; i < 40 && !took; i++) {
    b.look(170 * DEG + i * 0.002, -1.421, false); b.setControlState('back', true) // (as moveToEdge does)
    b.emit('physicsTick')
    const off = Math.abs(170 * DEG - b.entity.yaw)
    if (keys.back && off > 50 * DEG) early++
    if (off < 8 * DEG) took = i + 1
    await new Promise((r) => setTimeout(r, 5))
  }
  assert.ok(took && took < 35, `turned round (${took} ticks, now at ${(b.entity.yaw / DEG).toFixed(0)}°)`)
  assert.ok(early <= 1, `and no walking backwards before that (${early} ticks)`)
  b.setControlState('back', true); b.emit('physicsTick')
  for (let i = 0; i < 12; i++) { b.look(171 * DEG, -1.421, false); b.setControlState('back', true); b.emit('physicsTick') }
  assert.ok(keys.back, 'then it backs up')
}

// Tracking: follows where the target was a moment ago; a master keeps up better than a beginner.
async function track (skill) {
  const b = new EventEmitter()
  b.entity = { yaw: 0, pitch: 0, position: { x: 0, y: 64, z: 0 } }
  b.look = async (yaw, pitch) => { b.entity.yaw = yaw; b.entity.pitch = pitch }
  require(path.join(__dirname, '..', 'look.js')).installHumanInput(b, { skill: () => skill, combat: () => true })
  let err = 0
  for (let i = 0; i < 60; i++) { // a target circling at 90°/s
    const t = i * 0.05 * 90 * DEG
    b.look(t, 0)
    await new Promise((r) => setTimeout(r, 50)) // game ticks
    b.emit('physicsTick')
    if (i > 20) err += Math.abs(((t - b.entity.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI)
  }
  return err / 39 / DEG
}
// Walking: the head is free. A look asked for while the feet are on a path turns the camera there and the keys
// keep the feet going the same way; then the eyes come back to the path.
async function headWhileWalking () {
  const { Vec3 } = require('vec3')
  const b = new EventEmitter()
  const keys = {}
  b.entity = { yaw: 0, pitch: 0, position: new Vec3(0.5, 64, 0.5) } // yaw 0 looks north (-z)
  b.look = async (yaw, pitch) => { b.entity.yaw = yaw; b.entity.pitch = pitch }
  b.setControlState = (k, v) => { keys[k] = v }
  b.getControlState = (k) => Boolean(keys[k])
  b.blockAt = (pos) => ({ name: pos.y < 64 ? 'stone' : 'air', boundingBox: pos.y < 64 ? 'block' : 'empty', position: pos })
  const nodes = Array.from({ length: 12 }, (_, i) => Object.assign(new Vec3(0.5, 64, -i - 0.5), { toBreak: [], toPlace: [] }))
  b.pathfinder = { isMoving: () => true }
  const look = require(path.join(__dirname, '..', 'look.js'))
  look.installHumanInput(b, { skill: () => 0.6, lively: () => false, loose: () => false }) // exact headings: the loose ones are a few degrees off on purpose
  b.emit('path_update', { path: nodes })
  const tick = () => { keys.forward = true; b.look(0, 0); b.emit('physicsTick') } // the pathfinder: forward, look at the next node
  for (let i = 0; i < 10; i++) tick()
  assert.ok(Math.abs(b.entity.yaw) < 0.05 && keys.forward && !keys.left && !keys.right, 'walking north, looking north')
  // Someone speaks from the east (+x): the right-hand side.
  const speaker = { position: new Vec3(8.5, 64, 0.5), height: 1.8 }
  let arrived = null
  b._human.glance(speaker, 400).then((ok) => { arrived = ok })
  let turned = 0
  let strafed = false
  for (let i = 0; i < 40; i++) {
    tick()
    turned = Math.max(turned, Math.abs(b.entity.yaw))
    if (keys.left && !keys.forward && !keys.back) strafed = true // looking right while going north: the A key alone
    await new Promise((r) => setTimeout(r, 5))
  }
  assert.equal(arrived, true, 'the look arrives while it walks')
  assert.ok(turned > 80 * DEG, `the head turned to them (${(turned / DEG).toFixed(0)} degrees)`)
  assert.ok(strafed, 'and the keys kept the feet on the path')
  await new Promise((r) => setTimeout(r, 500))
  for (let i = 0; i < 40; i++) tick()
  assert.ok(Math.abs(b.entity.yaw) < 12 * DEG && keys.forward, 'then the eyes are back on the way ahead')
  // The route planner stops the feet (no straight walk to its next point). A side key left down from the last step
  // goes up at once; when the stop lasts, it walks at the point anyway.
  {
    b.entity.onGround = true
    for (let i = 0; i < 6; i++) tick()
    keys.left = true // as after a step taken with W+A
    const held = () => { keys.forward = false; b.look(0, 0); b.emit('physicsTick') } // the planner: no forward this tick
    held()
    assert.ok(!keys.left && !keys.right && !keys.forward, 'held by the planner: the side key is let go, nothing pushes yet')
    for (let i = 0; i < 3; i++) held()
    assert.ok(!keys.forward, 'a short stop is left alone')
    for (let i = 0; i < 4; i++) held()
    assert.ok(keys.forward && !keys.sprint, 'a stop that lasts: it walks at the next point')
    assert.ok(b._human.stats.pushed > 0)
    const n = b._human.stats.pushed
    b.pathfinder.isMining = () => true
    for (let i = 0; i < 6; i++) held()
    assert.equal(b._human.stats.pushed, n, 'never while the planner is digging its way')
    delete b.pathfinder.isMining
    for (let i = 0; i < 10; i++) tick()
  }
  // Small idle movements only go where the whole body has floor.
  const flat = { entity: { yaw: 0, onGround: true, position: new Vec3(0.5, 64, 0.5) }, blockAt: b.blockAt, swingArm () {}, setQuickBarSlot () {}, quickBarSlot: 0 }
  const pillar = { ...flat, blockAt: (pos) => ({ name: pos.y < 64 && Math.floor(pos.x) === 0 && Math.floor(pos.z) === 0 ? 'stone' : 'air', boundingBox: pos.y < 64 && Math.floor(pos.x) === 0 && Math.floor(pos.z) === 0 ? 'block' : 'empty', position: pos }) }
  let steps = 0; let hops = 0
  for (let i = 0; i < 200; i++) {
    const f = look.planFidget(flat)
    if (f && f[0].key === 'jump') hops++
    else if (f && f[0].key !== 'sneak') steps++
    const g = look.planFidget(pillar)
    assert.ok(!g || g[0].key === 'sneak' || g[0].key === 'jump', 'on a pillar top it never steps off')
  }
  assert.ok(steps > 40, 'on open floor it shifts about')
  assert.ok(hops > 8 && hops < 70, `and hops on the spot now and then (${hops} of 200)`)
  const hop = look.planFidget(flat, { rnd: () => 0.05 })
  assert.ok(hop[0].key === 'jump' && hop[0].ticks <= 2 && hop[1].key === null && hop[1].ticks >= 10, 'a tap of the space bar, then the landing')
  assert.equal(look.planFidget(flat, { rnd: () => 0.05, near: new Vec3(1, 65, 1) })?.[0].key === 'jump', false, 'not while it is working on something')
  // Turning before walking is a newer player's habit: a practised one only waits when the way on is nearly behind.
  assert.ok(look.turnFirstOver(0.08) < 65 && look.turnFirstOver(0.97) > 130)
}

;(async () => {
  await settles()
  await backsUpToAnEdge()
  await headWhileWalking()
  const eb = await track(0.08)
  const em = await track(0.97)
  assert.ok(em < eb, `a master tracks closer (${em.toFixed(1)}° vs ${eb.toFixed(1)}° behind)`)
  console.log(`All mouse checks passed (corrections: beginner ${beginner.moves.toFixed(2)}, master ${master.moves.toFixed(2)}; tracking error: beginner ${eb.toFixed(1)}°, master ${em.toFixed(1)}°)`)
})().catch((err) => { console.error(err); process.exit(1) })
