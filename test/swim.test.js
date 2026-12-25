'use strict'
// Run with: npm test   (or node test/swim.test.js)
// Covers: swimming on the real physics engine (swim.js): head under and sprint across a pool against paddling, the
// first dip, climbing out, breathing on a long crossing, treading water, sneaking down, wading, hunger, diving to
// the bottom along a planned way, turning back for air.
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const swim = require(path.join(root, 'swim.js'))
const { makeWorld, makeBot } = require(path.join(__dirname, 'tools', 'simbot.js'))

const TOP = 62 // the top water block; banks stand one higher
/** A pool `len` long and `deep` deep between two banks, 11 wide. */
function pool (len = 30, deep = 4) {
  const w = makeWorld()
  const floor = TOP - deep
  w.fill(-10, floor - 3, -10, len + 10, floor, 10, 'stone')
  w.fill(-10, floor + 1, -10, -1, TOP, 10, 'stone')
  w.fill(len + 1, floor + 1, -10, len + 10, TOP, 10, 'stone')
  w.fill(0, floor + 1, -10, len, TOP, -6, 'stone')
  w.fill(0, floor + 1, 6, len, TOP, 10, 'stone')
  w.fill(0, floor + 1, -5, len, TOP, 5, 'water')
  return w
}
/** A rock with its corner beside the swimmer, and water that flows back the way it came (seen on a real server). */
function corner () {
  const w = pool(12, 4)
  w.fill(0, TOP - 3, 1, 3, TOP, 5, 'stone') // the wall it lies against; the way on is round its end, at x = 4
  return w
}
function swimmer (world, pos, o = {}) {
  const bot = makeBot(world, pos, { yaw: -Math.PI / 2 }) // facing +x
  const em = new EventEmitter()
  for (const k of ['on', 'once', 'emit', 'removeListener', 'prependListener']) bot[k] = em[k].bind(em)
  bot.getControlState = (k) => bot.controlState[k]
  bot.physics = { waterGravity: 0.005 }
  bot.stopDigging = () => { bot.stoppedDigging = true }
  const s = swim.installSwimming(bot, o)
  const tick = () => { bot.step(); bot.emit('physicsTick') }
  return { bot, s, tick }
}
/** The air bar as the server keeps it: 300 ticks, one down each tick the eyes are under, four back each tick out. */
function lungs (bot, s, start = 300) {
  let air = start
  bot.oxygenLevel = Math.round(air / 15)
  return () => {
    const p = bot.entity.position
    const under = swim.submerged(bot, p.x, p.y + (s.state.swimming ? 0.4 : 1.62) - swim.EYE_DIP, p.z)
    air = under ? Math.max(0, air - 1) : Math.min(300, air + 4)
    bot.oxygenLevel = Math.round(air / 15)
    return air
  }
}
/** Follow surface nodes the way the pathfinder and look.js do it together: its keys first, then the swimmer's. */
function cross (len, o = {}, { air = false, food = 20 } = {}) {
  const { bot, s, tick } = swimmer(pool(len), { x: 1.5, y: TOP, z: 0.5 }, o)
  bot.food = food
  for (let i = 0; i < 20; i++) tick()
  const breathe = air ? lungs(bot, s) : null
  const nodes = []
  for (let x = 2; x <= len; x++) nodes.push({ x: x + 0.5, y: TOP, z: 0.5 })
  nodes.push({ x: len + 1.5, y: TOP + 1, z: 0.5 }, { x: len + 2.5, y: TOP + 1, z: 0.5 })
  let i = 0; let t = 0; let lowest = 99; let minAir = 300; let turnedBack = 0; let lastX = bot.entity.position.x
  while (i < nodes.length && t < 4000) {
    const p = bot.entity.position
    while (i < nodes.length && Math.abs(nodes[i].x - p.x) <= 0.35 && Math.abs(nodes[i].z - p.z) <= 0.35 && Math.abs(nodes[i].y - p.y) < 1) i++
    if (i >= nodes.length) break
    // (The pathfinder holds jump in water, and on land only for a step up.)
    const wet = Boolean(bot.entity.isInWater)
    bot.setControlState('forward', true); bot.setControlState('jump', wet); bot.jumpQueued = wet; bot.setControlState('sprint', false)
    const r = s.route(nodes[i], nodes[i + 1])
    bot.entity.yaw = Math.atan2(-(nodes[i].x - p.x), -(nodes[i].z - p.z))
    bot.entity.pitch += ((r.pitch || 0) - bot.entity.pitch) * 0.25
    tick(); t++
    if (bot.entity.position.x < lastX - 0.01) turnedBack++
    lastX = bot.entity.position.x
    if (i < nodes.length - 2) lowest = Math.min(lowest, bot.entity.position.y)
    if (breathe) minAir = Math.min(minAir, breathe())
  }
  return { t, lowest, minAir: minAir / 15, turnedBack, stats: s.stats, pos: bot.entity.position, onLand: bot.entity.position.x > len + 1.2 && bot.entity.position.y >= TOP + 0.9, handled: s.stats.swimTicks > 0 }
}
/** Let an async swim run while the physics ticks. */
async function drive (tick, promise, { each = null, max = 3000 } = {}) {
  let done = false; let out
  promise.then((v) => { done = true; out = v }, (e) => { done = true; out = e })
  for (let i = 0; i < max && !done; i++) { tick(); each?.(); await new Promise((resolve) => setImmediate(resolve)) }
  assert.ok(done, 'the swim came to an end')
  return out
}

;(async () => {
  // ---- the rules ----
  const v = swim.swimPhysics({ x: 0.08, y: -0.01, z: 0 }, { pitch: 0 })
  assert.ok(Math.abs(v.x - 0.09) < 1e-9, 'the lighter drag: 0.9 where wading has 0.8')
  assert.ok(Math.abs(v.y - (-0.005 + 0.005 * 0.06)) < 1e-9, 'no sinking, and the speed is drawn toward the look direction')
  assert.ok(swim.swimPhysics({ x: 0, y: 0, z: 0 }, { pitch: -1 }).y < -0.05, 'looking down dives')
  assert.equal(swim.swimPhysics({ x: 0, y: 0, z: 0 }, { pitch: 0.8, waterAbove: false }).y, 0.005, 'at the top looking up lifts no further')
  assert.ok(swim.swimPhysics({ x: 0, y: 0, z: 0 }, { pitch: 0.8, waterAbove: true }).y > 0.03)
  assert.ok(swim.airNeeded(0) <= 5 && swim.airNeeded(12) > swim.airNeeded(3) && swim.airNeeded(100) <= 19, 'deeper down, more air kept for the way up')

  // The last stretch under the surface, which the library runs as air: the game's water tick instead.
  const band = swim.waterBand({ x: 0.091, y: (0.05 - 0.08) * 0.98, z: 0 }, { jump: true })
  assert.ok(Math.abs(band.y - ((0.05 + 0.04) * 0.8 - 0.005)) < 1e-9 && Math.abs(band.x - 0.08) < 1e-9, 'water drag, slight sinking and the lift of the jump key')
  assert.ok(swim.waterBand({ x: 0, y: (0 - 0.08) * 0.98, z: 0 }).y > -0.006, 'without the key it only sinks slowly')
  // Depth Strider, with the game's numbers: level 3 on the bottom walks as on land.
  const ds = swim.striderTick({ x: 0.08, y: 0, z: 0 }, { level: 3, onGround: true, dir: { x: 1, z: 0 }, speed: 0.1 })
  assert.ok(Math.abs(ds.x - (0.1 + 0.08 * 0.98) * 0.546) < 1e-9, 'drag 0.546 and a push toward walking speed')
  const half = swim.striderTick({ x: 0.08, y: 0, z: 0 }, { level: 3, onGround: false, dir: { x: 1, z: 0 } })
  assert.ok(half.x < ds.x && half.x > 0.08, 'half of it with the feet off the bottom')
  assert.equal(swim.striderTick({ x: 0.08, y: 0, z: 0 }, { level: 0 }).x, 0.08)

  // Depth Strider on time: the library moves the body before the boots' push can be added, so it goes in a tick ahead.
  {
    const w = makeWorld(); w.fill(-5, 59, -3, 60, 59, 3, 'stone'); w.fill(-5, 60, -3, 60, 60, 3, 'water')
    const pace = (boots) => {
      const { bot, s, tick } = swimmer(w, { x: 0.5, y: 60, z: 0.5 })
      if (boots) bot.inventory.slots[8] = boots
      for (let i = 0; i < 20; i++) tick()
      bot.setControlState('forward', true)
      let last = 0
      for (let i = 0; i < 60; i++) { const x = bot.entity.position.x; tick(); last = bot.entity.position.x - x }
      bot.setControlState('forward', false)
      for (let i = 0; i < 30; i++) tick()
      return { last, rest: Math.abs(bot.entity.velocity.x), ticks: s.stats.striderTicks }
    }
    const bare = pace(null)
    const three = pace({ enchants: [{ name: 'depth_strider', lvl: 3 }] })
    const one = pace({ enchants: [{ name: 'depth_strider', lvl: 1 }] })
    console.log(`  walking the bottom of knee-deep water, blocks a tick: bare ${bare.last.toFixed(3)}, Depth Strider I ${one.last.toFixed(3)}, III ${three.last.toFixed(3)} (land 0.216)`)
    assert.ok(Math.abs(bare.last - 0.098) < 0.002 && bare.ticks === 0, 'no boots: plain wading')
    assert.ok(Math.abs(three.last - 0.098 / (1 - 0.546)) < 0.002, 'level 3 walks under water as on land, not a tick behind')
    assert.ok(Math.abs(one.last - (0.02 + 0.08 / 3) * 0.98 / (1 - (0.8 - 0.254 / 3))) < 0.002, 'level 1 by the game\'s numbers')
    assert.ok(three.rest < 1e-3, 'letting go of the key leaves no push behind')
    const t = swim.striderTerms(3, { onGround: true, speed: 0.1 })
    assert.ok(Math.abs(t.drag - 0.546) < 1e-9 && Math.abs(t.push - 0.1) < 1e-9)
    assert.ok(Math.abs(swim.striderTerms(3, { onGround: true, lib: true }).push - 0.7) < 1e-9, 'what the library does with a level it saw')
    assert.ok(swim.striderTerms(3, { swimming: true }).drag > swim.striderTerms(3, {}).drag, 'swimming keeps its lighter drag')
  }
  // How high water stands, and wading where the library sees dry ground.
  {
    const lv = (n) => ({ name: 'water', getProperties: () => ({ level: n }) })
    assert.ok(Math.abs(swim.waterHeight(lv(0)) - 8 / 9) < 1e-9 && Math.abs(swim.waterHeight(lv(7)) - 1 / 9) < 1e-9 && swim.waterHeight(lv(8)) === 1, 'still, a thin flow, falling')
    const thin = { blockAt: (p) => (p.y === 60 ? lv(7) : { name: 'air' }) }
    assert.ok(swim.submerged(thin, 0.5, 60.05, 0.5) && !swim.submerged(thin, 0.5, 60.3, 0.5), 'a thin flow only wets the feet')
    const v = swim.wadeTick({ x: (0.05 + 0.098) * 0.546, y: 0, z: 0 }, { dir: { x: 1, z: 0 }, speed: 0.1 })
    assert.ok(Math.abs(v.x - (0.05 + 0.0196) * 0.8) < 1e-9, 'the ground tick becomes the water tick')
  }

  // ---- across a pool ----
  const fast = cross(30)
  const slow = cross(30, { style: () => 'paddle' })
  assert.ok(fast.onLand && slow.onLand, 'both climb out on the far bank')
  assert.equal(slow.stats.swimTicks, 0, 'a paddler never swims')
  assert.ok(fast.t < slow.t * 0.75, `swimming is much faster than paddling (${fast.t} against ${slow.t} ticks)`)
  assert.equal(fast.stats.dips, 1, 'one dip to get its head under')
  assert.ok(fast.lowest > TOP - 1 && fast.lowest < TOP - 0.6, `the dip takes the eyes under and no deeper (${fast.lowest.toFixed(2)})`)
  assert.equal(fast.turnedBack, 0, 'never turned back for a waypoint it passed below')
  console.log(`  a 31-block pool: ${fast.t} ticks swimming, ${slow.t} paddling`)
  // Too hungry to sprint: it paddles.
  const hungry = cross(30, {}, { food: 6 })
  assert.ok(hungry.onLand && hungry.stats.swimTicks === 0 && hungry.t > fast.t * 1.2, `too hungry to swim: it paddles across (${hungry.t} ticks, on land ${hungry.onLand}, at ${hungry.pos}, swim ticks ${hungry.stats.swimTicks})`)
  // Swimming switched off.
  const off = cross(30, { enabled: () => false })
  assert.ok(off.onLand && off.stats.swimTicks === 0 && off.stats.treadTicks === 0)
  // A long lake with the air bar counting: it comes up before it matters, every time.
  const far = cross(150, {}, { air: true })
  assert.ok(far.onLand, 'made it')
  assert.ok(far.minAir >= 10, `the air never ran low (lowest ${far.minAir.toFixed(1)} of 20)`)
  assert.ok(far.t < cross(150, { style: () => 'paddle' }).t * 0.8, 'and still well ahead of paddling')
  console.log(`  150 blocks: ${far.t} ticks, air never under ${far.minAir.toFixed(1)} of 20`)

  // ---- waiting in water ----
  {
    const a = swimmer(pool(), { x: 10.5, y: TOP, z: 0.5 })
    for (let i = 0; i < 200; i++) a.tick()
    assert.ok(a.s.state.treading && a.bot.entity.position.y > TOP - 0.4, `treading: it floats (${a.bot.entity.position.y.toFixed(2)})`)
    assert.ok(!swim.submerged(a.bot, 10.5, a.bot.entity.position.y + 1.62, 0.5), 'head out')
    // Holding jump, as in the game: it bobs with its feet near the surface, most of the body out of the water.
    let lo = 99; let hi = -99
    for (let i = 0; i < 80; i++) { a.tick(); assert.ok(a.bot.controlState.jump, 'the key stays down'); lo = Math.min(lo, a.bot.entity.position.y); hi = Math.max(hi, a.bot.entity.position.y) }
    const surface = TOP + 0.888
    assert.ok(lo > surface - 0.5 && hi < surface + 0.25 && hi > surface - 0.05, `the bob stays at the surface (${(lo - surface).toFixed(2)} to ${(hi - surface).toFixed(2)})`)
    assert.ok(a.s.stats.bandTicks > 20, 'the stretch under the surface counts as water')
    console.log(`  treading: feet from ${(lo - surface).toFixed(2)} to ${(hi - surface).toFixed(2)} of the surface`)
    const b = swimmer(pool(), { x: 10.5, y: TOP, z: 0.5 }, { enabled: () => false })
    for (let i = 0; i < 200; i++) b.tick()
    assert.ok(b.bot.entity.position.y < TOP - 2, 'without it, it sank')
    // A reflex has the body: hands off.
    const c = swimmer(pool(), { x: 10.5, y: TOP, z: 0.5 }, { busy: () => true })
    for (let i = 0; i < 60; i++) c.tick()
    assert.ok(!c.bot.controlState.jump && c.s.stats.treadTicks === 0)
    // Sneak sinks faster than letting go.
    const d = swimmer(pool(30, 8), { x: 10.5, y: TOP, z: 0.5 }, { busy: () => true })
    const e = swimmer(pool(30, 8), { x: 10.5, y: TOP, z: 0.5 }, { busy: () => true })
    d.bot.setControlState('sneak', true)
    for (let i = 0; i < 30; i++) { d.tick(); e.tick() }
    assert.ok(d.bot.entity.position.y < e.bot.entity.position.y - 1.5, 'sneak sinks')
  }

  // ---- wading ----
  {
    const w = pool(30, 1) // one deep: feet on the bottom
    const a = swimmer(w, { x: 1.5, y: TOP, z: 0.5 })
    for (let i = 0; i < 10; i++) a.tick()
    a.bot.setControlState('forward', true)
    const r = a.s.route({ x: 5.5, y: TOP, z: 0.5 }, { x: 6.5, y: TOP, z: 0.5 })
    assert.ok(r.handled && !a.bot.controlState.jump && !a.bot.controlState.sneak, 'knee-deep water is walked, not jumped through')
  }

  // ---- diving ----
  {
    const w = pool(30, 8)
    w.fill(12, TOP - 5, -5, 12, TOP, 5, 'stone') // a wall across, open at the bottom
    w.fill(12, TOP - 7, -5, 12, TOP - 6, 5, 'water')
    const bot = makeBot(w, { x: 5.5, y: TOP, z: 0.5 })
    const through = swim.planDive(bot, new Vec3(5.5, TOP, 0.5), new Vec3(18.5, TOP - 7, 0.5), (c) => c.x === 18 && c.y === TOP - 7 && c.z === 0)
    assert.ok(through && through.some((c) => c.x === 12 && c.y === TOP - 7), 'the way goes under the wall')
    assert.ok(through.every((c, i) => i === 0 || Math.abs(c.x - through[i - 1].x) + Math.abs(c.y - through[i - 1].y) + Math.abs(c.z - through[i - 1].z) <= 2), 'cell by cell')
    w.fill(12, TOP - 7, -5, 12, TOP - 6, 5, 'stone')
    assert.equal(swim.planDive(bot, new Vec3(5.5, TOP, 0.5), new Vec3(18.5, TOP - 7, 0.5), (c) => c.x === 18 && c.y === TOP - 7), null, 'sealed: no way')
    assert.equal(swim.topWater(bot, 5.5, TOP - 6, 0.5), TOP)
    assert.equal(swim.topWater(bot, -5.5, TOP + 1, 0.5), null)

    // Down to a block on the floor, staying there, then up again.
    const a = swimmer(pool(30, 6), { x: 5.5, y: TOP, z: 0.5 })
    const breathe = lungs(a.bot, a.s)
    for (let i = 0; i < 20; i++) a.tick()
    const target = new Vec3(9.5, TOP - 5.5, 0.5) // a block of the floor's top layer
    const near = (c) => Math.hypot(c.x + 0.5 - target.x, c.y + 1.62 - target.y, c.z + 0.5 - target.z) <= 3.4 && a.bot.blockAt(new Vec3(c.x, c.y - 1, c.z)).name === 'stone'
    const r = await drive(a.tick, a.s.diveTo(target, near, {}), { each: breathe })
    assert.ok(r.ok, `arrived (${r.why})`)
    const p = a.bot.entity.position
    assert.ok(p.y < TOP - 3 && Math.hypot(p.x - target.x, p.y + 1.62 - target.y, p.z - target.z) < 4.4, `down by the block (${p})`)
    for (let i = 0; i < 40; i++) { a.tick(); breathe() }
    assert.ok(a.bot.entity.position.y < TOP - 3 && a.s.state.diving, 'it stays down while it has work there')
    assert.ok(a.bot.entity.onGround, 'standing on the bottom')
    // The air bar ends the stay: whatever it was digging is dropped and it goes up.
    let up = 0
    for (let i = 0; i < 400 && !a.s.state.cameUpAt; i++) { a.tick(); breathe() }
    assert.ok(a.s.state.cameUpAt && a.bot.stoppedDigging, 'out of air: it drops the work')
    const left = a.bot.oxygenLevel
    await drive(a.tick, a.s.breathe({}), { each: () => { up++; breathe() } })
    assert.ok(!swim.submerged(a.bot, a.bot.entity.position.x, a.bot.entity.position.y + 1.62, a.bot.entity.position.z), 'head out again')
    assert.ok(left >= 3 && a.bot.oxygenLevel >= 18, `with air to spare (${left} of 20 when it turned), and it waited for its breath`)
    // release(): the action is over, it floats up by itself.
    const b = swimmer(pool(30, 6), { x: 5.5, y: TOP - 4, z: 0.5 })
    b.s.stayDown(true)
    for (let i = 0; i < 60; i++) b.tick()
    assert.ok(b.bot.entity.position.y < TOP - 4)
    b.s.release()
    for (let i = 0; i < 120; i++) b.tick()
    assert.ok(b.bot.entity.position.y > TOP - 0.5, 'let go, it comes up')

    // Too deep for the air it has: it turns back on the way down.
    const deep = swimmer(pool(30, 24), { x: 5.5, y: TOP, z: 0.5 })
    const thin = lungs(deep.bot, deep.s, 120) // 8 of 20
    for (let i = 0; i < 5; i++) deep.tick()
    deep.bot.entity.position.y = TOP - 2 // already under, so it doesn't wait at the top first
    const t2 = new Vec3(9.5, TOP - 23.5, 0.5)
    const r2 = await drive(deep.tick, deep.s.diveTo(t2, (c) => c.y <= TOP - 22, {}), { each: thin })
    assert.ok(!r2.ok && r2.why === 'air', `turned back for air (${r2.why})`)
    assert.ok(deep.bot.oxygenLevel > 0, 'before it ran out')
    assert.ok(!swim.submerged(deep.bot, deep.bot.entity.position.x, deep.bot.entity.position.y + 1.62, deep.bot.entity.position.z), 'and is back at the top')
  }
  // ---- the planner's way out of deep water ----
  {
    const w = pool(10, 4) // sheer banks, their tops level with the top of the water
    const bot = makeBot(w, { x: 5.5, y: TOP, z: 0.5 })
    const m = {
      liquidCost: 1,
      getBlock (node, dx, dy, dz) {
        const b = bot.blockAt(new Vec3(node.x + dx, node.y + dy, node.z + dz))
        const solid = b.boundingBox === 'block'
        return { name: b.name, position: b.position, liquid: b.name === 'water' || b.name === 'lava', safe: b.boundingBox === 'empty', physical: solid, height: b.position.y + (solid ? 1 : 0) }
      }
    }
    assert.deepEqual(swim.waterMoves(m, { x: 5, y: TOP - 2, z: 0 }), [{ x: 5, y: TOP - 1, z: 0, cost: 2 }], 'under water: up')
    assert.deepEqual(swim.waterMoves(m, { x: 5, y: TOP, z: 0 }), [], 'at the top in the middle of the pool: nothing to add')
    const falling = (n) => ({ liquidCost: 1, getBlock: (node, dx, dy) => (dy === 0 || dy <= n ? { name: 'water', liquid: true, safe: true, metadata: dy === 0 ? 0 : 8 } : { name: 'air', liquid: false, safe: true }) })
    assert.equal(swim.waterMoves(falling(2), { x: 5, y: 10, z: 0 }).length, 1, 'up a little fall')
    assert.deepEqual(swim.waterMoves(falling(9), { x: 5, y: 10, z: 0 }), [], 'not up a waterfall')
    const out = swim.waterMoves(m, { x: 10, y: TOP, z: 0 })
    assert.deepEqual(out, [{ x: 11, y: TOP + 1, z: 0, cost: 3 }], 'at the bank: out onto it')
    assert.deepEqual(swim.waterMoves(m, { x: 10, y: TOP, z: 0 }, [{ x: 11, y: TOP + 1, z: 0, toBreak: [], toPlace: [] }]), [], 'not twice when the planner has that move already')
    assert.equal(swim.waterMoves(m, { x: 10, y: TOP, z: 0 }, [{ x: 11, y: TOP + 1, z: 0, toBreak: [{}], toPlace: [] }]).length, 1, 'a way that digs is not the same thing')
    w.set(11, TOP + 1, 0, 'stone')
    assert.deepEqual(swim.waterMoves(m, { x: 10, y: TOP, z: 0 }), [], 'a bank a block higher than the water: no')
    w.set(11, TOP + 1, 0, 'air'); w.set(11, TOP + 2, 0, 'stone')
    assert.deepEqual(swim.waterMoves(m, { x: 10, y: TOP, z: 0 }), [], 'no room to stand on it: no')
    assert.deepEqual(swim.waterMoves(m, { x: 11, y: TOP + 1, z: 3 }), [], 'on land: nothing')
    w.fill(0, TOP - 3, -5, 10, TOP, 5, 'lava')
    assert.deepEqual(swim.waterMoves(m, { x: 10, y: TOP, z: 3 }), [], 'never for lava')
    // The wrapper adds them to what the library found, as its own kind of move.
    class Move { constructor (x, y, z, remainingBlocks, cost) { Object.assign(this, { x, y, z, remainingBlocks, cost, toBreak: [], toPlace: [] }) } }
    const w2 = pool(10, 4)
    const bot2 = makeBot(w2, { x: 5.5, y: TOP, z: 0.5 })
    const mv = { liquidCost: 1, getBlock: (n, dx, dy, dz) => { const b = bot2.blockAt(new Vec3(n.x + dx, n.y + dy, n.z + dz)); const solid = b.boundingBox === 'block'; return { name: b.name, position: b.position, liquid: b.name === 'water', safe: b.boundingBox === 'empty', physical: solid, height: b.position.y + (solid ? 1 : 0) } }, getNeighbors: () => [{ x: 9, y: TOP, z: 0 }] }
    swim.attachMoves(mv, Move)
    const nb = mv.getNeighbors({ x: 10, y: TOP, z: 0, remainingBlocks: 7 })
    assert.equal(nb.length, 2)
    assert.ok(nb[1] instanceof Move && nb[1].x === 11 && nb[1].y === TOP + 1 && nb[1].remainingBlocks === 7)
  }
  { // round the corner of a rock against a current: along the rock first (straight at the point it stays on the spot)
    const go = (turns) => {
      const w = corner()
      for (let x = 0; x <= 3; x++) for (let z = -5; z <= 0; z++) for (let y = TOP - 3; y <= TOP; y++) w.set(x, y, z, `water[level=${4 - x}]`)
      const { bot, s, tick } = swimmer(w, { x: 3.0, y: TOP - 1, z: 0.6 })
      const node = { x: 4.5, y: TOP, z: 1.5 }
      let t = 0
      for (; t < 200 && Math.hypot(node.x - bot.entity.position.x, node.z - bot.entity.position.z) > 0.35; t++) {
        const p = bot.entity.position
        const r = s.route(node, { x: 5.5, y: TOP, z: 2.5 })
        const want = turns && Number.isFinite(r.yaw) ? r.yaw : Math.atan2(-(node.x - p.x), -(node.z - p.z))
        bot.entity.yaw += Math.atan2(Math.sin(want - bot.entity.yaw), Math.cos(want - bot.entity.yaw)) * 0.4
        bot.entity.pitch += ((r.pitch || 0) - bot.entity.pitch) * 0.25
        tick()
      }
      return t
    }
    const straight = go(false); const along = go(true)
    console.log(`round a rock against the current: ${along} ticks along it, ${straight} straight at the point`)
    assert.ok(along < 60, `it should get round the rock: ${along} ticks`)
    assert.ok(straight >= 100, `the current should hold it there without the turn (else this checks nothing): ${straight}`)
  }
  console.log('swim tests passed')
})().catch((err) => { console.error(err); process.exit(1) })
