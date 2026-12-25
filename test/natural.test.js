'use strict'
// Run with: npm test   (or node test/natural.test.js)
// Covers: straight lines over open ground (and paths, carpets, steps, water), arrivals that keep their momentum,
// soft stops before digging, being pushed, closing doors, keys sent once a tick, click points, strafing rhythm,
// sprint-jumping as a choice (natural.js, motion.js, combat.strafeStep)
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const natural = require(path.join(root, 'natural.js'))
const { installMotion } = require(path.join(root, 'motion.js'))
const { makeWorld, makeBot } = require(path.join(__dirname, 'tools', 'simbot.js'))

const node = (x, y, z, extra = {}) => Object.assign(new Vec3(x + 0.5, y, z + 0.5), { toBreak: [], toPlace: [], parkour: false, ...extra })
const live = (bot) => { const em = new EventEmitter(); for (const k of ['on', 'once', 'emit', 'prependListener', 'removeListener']) bot[k] = em[k].bind(em); return bot }
const field = () => { const w = makeWorld(); w.fill(-6, 63, -6, 30, 63, 30, 'stone'); return w }
const offLine = (p, a, b) => Math.abs((p.x - a.x) * (b.z - a.z) - (p.z - a.z) * (b.x - a.x)) / Math.hypot(b.x - a.x, b.z - a.z)

// ---- straight lines --------------------------------------------------------------------------------------------
{
  // A grid route over an open field: ten east, then four diagonal steps. It becomes one line to the end.
  const w = field()
  const bot = makeBot(w, { x: 0.5, y: 64, z: 0.5 })
  const grid = []
  for (let x = 1; x <= 10; x++) grid.push(node(x, 64, 0))
  for (let k = 1; k <= 4; k++) grid.push(node(10 + k, 64, k))
  const end = grid.at(-1)
  const n = natural.smoothPath(bot, grid)
  assert.ok(n >= 1)
  assert.equal(grid.at(-1), end, 'the last node is the same node')
  for (const p of grid) assert.ok(offLine(p, bot.entity.position, end) < 0.01, 'every waypoint lies on the straight line')
  for (let i = 1; i < grid.length; i++) { const d = Math.hypot(grid[i].x - grid[i - 1].x, grid[i].z - grid[i - 1].z); assert.ok(d > 0.7 && d < 1.3, `waypoints about a block apart (${d.toFixed(2)})`) }
  assert.ok(grid.every((p) => p.y === 64 && Array.isArray(p.toBreak) && typeof p.distanceTo === 'function'), 'still path nodes')

  // A wall across the direct line: the route around it stays a route around it.
  const w2 = field()
  w2.fill(5, 64, -3, 5, 65, 3, 'stone')
  const bot2 = makeBot(w2, { x: 0.5, y: 64, z: 0.5 })
  const around = []
  for (let x = 1; x <= 4; x++) around.push(node(x, 64, 0))
  for (let z = 1; z <= 4; z++) around.push(node(4, 64, z))
  around.push(node(5, 64, 4), node(6, 64, 4))
  for (let z = 3; z >= 0; z--) around.push(node(6, 64, z))
  for (let x = 7; x <= 10; x++) around.push(node(x, 64, 0))
  natural.smoothPath(bot2, around)
  let from = bot2.entity.position
  for (const p of around) { assert.ok(natural.clearLine(bot2, from, p, 64), 'no leg goes through the wall'); from = p }
  assert.ok(around.length < 19, 'but the corners are cut where there is room')

  // A pit beside the way: the whole body has to stay over floor, so the line doesn't shave the edge.
  const w3 = field()
  w3.fill(3, 60, 1, 6, 63, 3, 'air')
  const bot3 = makeBot(w3, { x: 0.5, y: 64, z: 0.5 })
  assert.ok(!natural.clearLine(bot3, bot3.entity.position, new Vec3(8.5, 64, 2.5), 64), 'over the pit: no')
  assert.ok(!natural.clearLine(bot3, bot3.entity.position, new Vec3(8.5, 64, 0.9), 64), 'a shoulder over the edge: no')
  assert.ok(natural.clearLine(bot3, bot3.entity.position, new Vec3(8.5, 64, 0.5), 64), 'beside it with the body over floor: yes')
  // Lava and magma, a doorway, water: not places to cut across.
  for (const [name, y] of [['lava', 64], ['magma_block', 63], ['oak_door', 64], ['water', 64], ['sweet_berry_bush', 64], ['stone_pressure_plate', 64]]) {
    const wx = field()
    wx.set(4, y, 0, name)
    assert.ok(!natural.clearLine(makeBot(wx, { x: 0.5, y: 64, z: 0.5 }), new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64), name)
  }
  // Grass and flowers are walked through.
  const wg = field()
  wg.set(4, 64, 0, 'short_grass')
  assert.ok(natural.clearLine(makeBot(wg, { x: 0.5, y: 64, z: 0.5 }), new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64))

  // Nodes that dig, place or jump, and steps to another level, stay exactly where they are.
  const bot4 = makeBot(field(), { x: 0.5, y: 64, z: 0.5 })
  const special = [node(1, 64, 0), node(2, 64, 1), node(3, 64, 1, { toBreak: [{ x: 3, y: 64, z: 1 }] }), node(4, 64, 2), node(5, 64, 2, { parkour: true }), node(6, 65, 2), node(7, 65, 3)]
  const before = special.map((p) => `${p.x},${p.y},${p.z}`)
  natural.smoothPath(bot4, special)
  for (const i of [2, 4, 5]) assert.ok(special.some((p) => `${p.x},${p.y},${p.z}` === before[i]), `node ${i} kept`)
  // Places the bot remembers as dangerous (exclusion areas) are not cut across either.
  const bot5 = makeBot(field(), { x: 0.5, y: 64, z: 0.5 })
  const mv = { blocksToAvoid: new Set(), exclusionAreasStep: [(b) => (b.position.x === 4 ? 50 : 0)] }
  assert.ok(!natural.clearLine(bot5, new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64, mv))
}

// ---- floors that aren't full blocks, and water ---------------------------------------------------------------------
{
  // A village path: the floor is a little lower than a full block. It is walked in straight lines like any ground.
  const w = field()
  w.fill(-6, 63, -6, 30, 63, 30, 'dirt_path')
  const bot = makeBot(w, { x: 0.5, y: 63.9375, z: 0.5 })
  const grid = []
  for (let x = 1; x <= 6; x++) grid.push(node(x, 64, 0))
  for (let k = 1; k <= 4; k++) grid.push(node(6 + k, 64, k))
  assert.ok(natural.smoothPath(bot, grid) >= 1, 'straightened on a path')
  for (const p of grid) assert.ok(offLine(p, bot.entity.position, grid.at(-1)) < 0.01)
  assert.deepEqual(natural.tops(w.getBlock(new Vec3(0, 63, 0))), { lo: 0.9375, hi: 0.9375 })
  assert.equal(natural.tops(w.getBlock(new Vec3(0, 70, 0))), null, 'air is nothing to stand on')
  const fence = field(); fence.set(4, 64, 0, 'oak_fence')
  assert.equal(natural.tops(fence.getBlock(new Vec3(4, 64, 0))), null, 'nor is a fence post')
  // Farmland, soul sand and a carpet on the way: all walked without a jump.
  const mixed = field()
  mixed.fill(3, 63, -1, 4, 63, 1, 'farmland'); mixed.fill(5, 63, -1, 6, 63, 1, 'soul_sand'); mixed.fill(7, 64, -1, 7, 64, 1, 'white_carpet')
  const mb = makeBot(mixed, { x: 0.5, y: 64, z: 0.5 })
  assert.ok(natural.clearLine(mb, mb.entity.position, new Vec3(9.5, 64, 0.5), 64), 'farmland, soul sand, carpet')
  // A step the game climbs by itself (a stonecutter is 9/16 high) is fine from full ground; a higher one is not,
  // and from the lower path the same stonecutter is too much.
  const step = field(); step.fill(5, 64, -1, 5, 64, 1, 'stonecutter')
  assert.ok(natural.clearLine(makeBot(step, { x: 0.5, y: 64, z: 0.5 }), new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64), 'a 0.56 step')
  const high = field(); high.fill(5, 64, -1, 5, 64, 1, 'enchanting_table')
  assert.ok(!natural.clearLine(makeBot(high, { x: 0.5, y: 64, z: 0.5 }), new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64), 'a 0.75 step needs a jump')
  const low = field(); low.fill(-6, 63, -6, 30, 63, 30, 'dirt_path'); low.fill(5, 64, -1, 5, 64, 1, 'stonecutter')
  assert.ok(!natural.clearLine(makeBot(low, { x: 0.5, y: 63.9375, z: 0.5 }), new Vec3(0.5, 64, 0.5), new Vec3(8.5, 64, 0.5), 64), 'from the path it is 0.62')
  // Room to spare: a line that just fits is not a line with room to wander on.
  const lane = field(); lane.fill(-6, 64, 2, 30, 65, 2, 'stone')
  const lb = makeBot(lane, { x: 0.5, y: 64, z: 1.5 })
  assert.ok(natural.clearLine(lb, lb.entity.position, new Vec3(9.5, 64, 1.5), 64), 'beside the wall: fits')
  assert.ok(!natural.clearLine(lb, lb.entity.position, new Vec3(9.5, 64, 1.5), 64, null, new Map(), { margin: 0.55 }), 'but no room to drift')
  assert.ok(natural.clearLine(lb, new Vec3(0.5, 64, -2.5), new Vec3(9.5, 64, -2.5), 64, null, new Map(), { margin: 0.55 }), 'out in the open there is')

  // Water: a swimmer's line across a lake is straight too, and it stays in the water.
  const lake = field()
  lake.fill(2, 63, -6, 20, 63, 30, 'water')
  lake.fill(-6, 62, -6, 30, 62, 30, 'stone')
  const sw = makeBot(lake, { x: 2.5, y: 63.1, z: 0.5 })
  sw.entity.isInWater = true
  const across = []
  for (let x = 3; x <= 10; x++) across.push(node(x, 63, 0))
  for (let k = 1; k <= 5; k++) across.push(node(10 + k, 63, k))
  const far = across.at(-1)
  assert.ok(natural.smoothPath(sw, across) >= 1, 'straightened in water')
  for (const p of across) assert.ok(offLine(p, sw.entity.position, far) < 0.01)
  const out = [node(3, 63, 0), node(4, 63, 1), node(5, 63, 2), node(21, 64, 2), node(22, 64, 3), node(23, 64, 4)]
  const land = out[3]
  natural.smoothPath(sw, out)
  assert.ok(out.includes(land) && land.x === 21.5 && land.z === 2.5, 'the first step ashore stays where the planner put it')
  lake.set(8, 62, 3, 'magma_block')
  assert.ok(!natural.clearLine(sw, new Vec3(3.5, 63, 3.5), new Vec3(12.5, 63, 3.5), 63), 'not over a magma block (it pulls down)')
  assert.ok(natural.clearLine(sw, new Vec3(3.5, 63, 6.5), new Vec3(12.5, 63, 6.5), 63))
}

// ---- keys, clicks, strafing ----------------------------------------------------------------------------------------
;(async () => {
  // Two layers that disagree about sprint within a tick: the server hears only how the tick ended.
  const sent = []
  const state = { sprint: false, sneak: false, forward: false }
  const kb = {
    setControlState (k, v) { if (state[k] !== v) { state[k] = v; if (k === 'sprint' || k === 'sneak') sent.push(`${k} ${v}`) } },
    getControlState: (k) => state[k]
  }
  const keys = natural.installKeys(kb)
  for (let tick = 0; tick < 20; tick++) {
    kb.setControlState('sprint', false) // the pathfinder, in water
    kb.setControlState('forward', true)
    kb.setControlState('sprint', true) // the swimmer, later in the same tick
    assert.equal(kb.getControlState('sprint'), true, 'reading gives what was asked last')
    await null // the tick's handlers are done
  }
  assert.deepEqual(sent, ['sprint true'], `one packet, not forty (${sent.length})`)
  assert.equal(keys.stats.asked, 40)
  kb.setControlState('sneak', true); kb.setControlState('sneak', false)
  await null
  assert.equal(sent.length, 1, 'a key pressed and let go within one tick never left')
  assert.equal(state.forward, true, 'other keys are immediate')

  // Clicks: near the middle of the face, never the exact middle; on a side face in the lower half.
  let exact = 0
  for (let i = 0; i < 300; i++) {
    const top = natural.clickPoint({ x: 0, y: 1, z: 0 })
    assert.ok(top.y === 1 && top.x >= 0.15 && top.x <= 0.85 && top.z >= 0.15 && top.z <= 0.85)
    const side = natural.clickPoint({ x: -1, y: 0, z: 0 })
    assert.ok(side.x === 0 && side.y >= 0.2 && side.y <= 0.48 && side.z >= 0.15 && side.z <= 0.85)
    if (top.x === 0.5 && top.z === 0.5) exact++
  }
  assert.equal(exact, 0)
  const calls = []
  const cb = { _genericPlace: async (ref, face, o) => { calls.push(o) }, activateBlock: async (b, d, c) => { calls.push({ cursor: c }) } }
  natural.installClicks(cb)
  await cb._genericPlace({}, new Vec3(0, 1, 0), { swingArm: 'right' })
  await cb._genericPlace({}, new Vec3(0, 1, 0), { half: 'top' })
  await cb.activateBlock({ position: new Vec3(0, 0, 0) })
  await cb.activateBlock({ position: new Vec3(0, 0, 0) }, new Vec3(1, 0, 0), new Vec3(0.5, 0.5, 0.5))
  assert.ok(calls[0].delta && calls[0].delta.y === 1 && calls[0].swingArm === 'right', 'a placed block gets a click point')
  assert.ok(!calls[1].delta, 'a chosen half is left alone')
  assert.ok(calls[2].cursor && calls[2].cursor.y === 1 && calls[2].cursor.x !== 0.5, 'so does a block that is used')
  assert.ok(calls[3].cursor.x === 0.5, 'a caller\'s own point stands')
  { // On top of a furnace: any open window shut, shift down and the server told before the click, up again after it.
    const seen = []
    const keys = { sneak: false }
    const sb = {
      currentWindow: { id: 3 },
      closeWindow (w) { seen.push('shut'); this.currentWindow = null },
      setControlState: (k, v) => { keys[k] = v }, getControlState: (k) => keys[k],
      _vanilla: { sendInput: () => seen.push(`told ${keys.sneak}`) },
      _genericPlace: async (ref) => { seen.push(`${ref.name} ${keys.sneak}`) }
    }
    natural.installClicks(sb)
    await sb._genericPlace({ name: 'furnace' }, new Vec3(0, 1, 0), {})
    assert.deepEqual([seen, keys.sneak], [['shut', 'told true', 'furnace true'], false])
    await sb._genericPlace({ name: 'stone' }, new Vec3(0, 1, 0), {})
    assert.equal(seen.at(-1), 'stone false', 'nothing to it on plain stone')
    keys.sneak = true
    await sb._genericPlace({ name: 'oak_door' }, new Vec3(1, 0, 0), {})
    assert.equal(keys.sneak, true, 'a shift that was already down stays down')
  }

  // Strafing in a fight: no metronome. Holds vary, the same side comes twice, fingers leave the keys now and then.
  const { strafeStep } = require(path.join(root, 'combat.js'))
  const rhythm = (skill) => {
    const s = { strafeDir: 'left', nextStrafeSwitch: 0 }
    const holds = []
    let last = null; let since = 0; let pauses = 0; let same = 0; let prevSide = null
    for (let t = 0; t < 600000; t += 50) {
      const dir = strafeStep(s, t, skill)
      if (dir !== last) {
        if (last) holds.push(t - since)
        if (dir === null) pauses++
        else { if (prevSide === dir && last === null) same++; prevSide = dir }
        last = dir; since = t
      }
    }
    return { holds, pauses, same, min: Math.min(...holds), max: Math.max(...holds) }
  }
  const good = rhythm(1); const poor = rhythm(0)
  assert.ok(good.min <= 300 && good.max >= 1000, `holds from short to long (${good.min}-${good.max} ms)`)
  assert.ok(new Set(good.holds).size > 8, 'many different lengths')
  assert.ok(poor.pauses > good.pauses * 2 && good.pauses > 0, `a beginner's fingers are off the keys more often (${poor.pauses} vs ${good.pauses})`)
  assert.ok(good.same > 0, 'sometimes the same side again')
  console.log('keys, clicks and strafing tests passed')
})().catch((err) => { console.error(err); process.exit(1) })

// ---- arrivals --------------------------------------------------------------------------------------------------
{
  // The pathfinder's stop: keys cleared, speed zeroed, snapped to the block's centre: all inside its tick handler.
  const run = ({ world = field(), pathNodes = [], digging = false } = {}) => {
    const bot = live(makeBot(world, { x: 0.5, y: 64, z: 0.5 }))
    bot.settle()
    let stopNow = false
    bot.pathfinder = { isMining: () => digging, isBuilding: () => false }
    bot.on('physicsTick', () => { // stands in for the pathfinder (registered first, like the plugin)
      if (!stopNow) return
      stopNow = false
      bot.clearControlStates()
      bot.entity.velocity.x = 0
      bot.entity.velocity.z = 0
      bot.entity.position.x = Math.floor(bot.entity.position.x) + 0.5
      bot.entity.position.z = Math.floor(bot.entity.position.z) + 0.5
    })
    const ns = natural.installNaturalStop(bot)
    bot.emit('path_update', { path: pathNodes })
    bot.entity.yaw = -Math.PI / 2 // east
    bot.setControlState('forward', true)
    bot.setControlState('sprint', true)
    for (let i = 0; i < 30; i++) { bot.step(); bot.emit('physicsTick') }
    const at = bot.entity.position.x
    stopNow = true
    bot.step(); bot.emit('physicsTick')
    const after = bot.entity.position.x
    const speed = Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z)
    for (let i = 0; i < 20; i++) { bot.step(); bot.emit('physicsTick') }
    return { ns, at, after, speed, rest: bot.entity.position.x, bot }
  }
  const arrival = run()
  assert.ok(arrival.speed > 0.1, 'still moving in the tick it let go of the keys')
  assert.ok(Math.abs(arrival.after - Math.floor(arrival.after) - 0.5) > 0.001 || arrival.ns.stats.kept === 1, 'not snapped to the centre')
  assert.ok(arrival.rest - arrival.after > 0.12 && arrival.rest - arrival.after < 0.6, `slides a little (${(arrival.rest - arrival.after).toFixed(2)})`)
  assert.equal(arrival.ns.stats.kept, 1)
  // About to put a block down: the hard stop stands (the planner counted on the exact spot).
  const lining = run({ pathNodes: [node(9, 64, 0, { toPlace: [{ x: 9, y: 63, z: 0 }] })] })
  assert.equal(lining.speed, 0)
  assert.equal(lining.ns.stats.kept + lining.ns.stats.soft, 0)
  assert.equal(run({ digging: true }).speed, 0, 'digging with no node to judge by: as before')
  assert.equal(run({ pathNodes: [node(9, 64, 0, { parkour: true })] }).speed, 0, 'before a jump: exact')
  // Walking up to something to dig, or to a door: still moving when the first swing lands.
  const dig = run({ pathNodes: [node(9, 64, 0, { toBreak: [{ x: 9, y: 64, z: 0 }] })] })
  assert.ok(dig.speed > 0.1 && dig.ns.stats.soft === 1 && dig.ns.stats.hard === 0, 'a dig: no parade halt')
  assert.ok(dig.rest - dig.after > 0.1 && dig.rest - dig.after < 0.6)
  const door = run({ pathNodes: [node(9, 64, 0, { toPlace: [{ x: 9, y: 64, z: 0, useOne: true }] })] })
  assert.ok(door.speed > 0.1 && door.ns.stats.soft === 1, 'a door to open: the same')
  assert.equal(run({ pathNodes: [node(9, 64, 0, { toPlace: [{ x: 9, y: 64, z: 0, useOne: true }, { x: 9, y: 63, z: 0 }] })] }).speed, 0, 'a door and a block to place: exact')
  // A drop where the slide would end: it stops as before.
  const edge = field()
  edge.fill(8, 60, -6, 30, 63, 30, 'air')
  const eb = makeBot(edge, { x: 7.6, y: 64, z: 0.5 })
  assert.ok(!natural.safeToSlide(eb, { x: 7.6, z: 0.5, vx: 0.25, vz: 0 }, 64), 'no sliding toward a ledge')
  assert.ok(natural.safeToSlide(eb, { x: 7.6, z: 0.5, vx: -0.25, vz: 0 }, 64), 'away from it is fine')
  assert.ok(natural.safeToSlide(eb, { x: 3.5, z: 0.5, vx: 0.25, vz: 0 }, 64))
  const hot = field()
  hot.set(5, 64, 0, 'lava')
  assert.ok(!natural.safeToSlide(makeBot(hot, { x: 4.4, y: 64, z: 0.5 }), { x: 4.4, z: 0.5, vx: 0.25, vz: 0 }, 64), 'nor into lava')
  // Ice: the slide would be long.
  const ice = field()
  ice.fill(-6, 63, -6, 30, 63, 30, 'packed_ice')
  assert.equal(run({ world: ice }).ns.stats.kept, 0)
}

// ---- bodies ----------------------------------------------------------------------------------------------------
{
  const me = new Vec3(0, 64, 0)
  const p = natural.pushFrom(me, { position: new Vec3(0.3, 64, 0), width: 0.6, height: 1.8 })
  assert.ok(p && p.x < 0 && Math.abs(p.z) < 1e-9, 'pushed away from them')
  assert.ok(Math.abs(Math.hypot(p.x, p.z) - 0.05 * Math.sqrt(0.3)) < 1e-6, `the game's own push: 0.05 x the root of the gap (${Math.hypot(p.x, p.z).toFixed(4)})`)
  assert.equal(natural.pushFrom(me, { position: new Vec3(0.7, 64, 0), width: 0.6, height: 1.8 }), null, 'not touching')
  assert.equal(natural.pushFrom(me, { position: new Vec3(0.2, 66.5, 0), width: 0.6, height: 1.8 }), null, 'above its head')
  assert.ok(natural.pushFrom(me, { position: new Vec3(0.6, 64, 0), width: 1.4, height: 1.4 }), 'a cow is wider')
  // Someone standing in it: it gets shuffled out of them.
  const bot = live(makeBot(field(), { x: 0.5, y: 64, z: 0.5 }))
  bot.settle()
  bot.entities = { 1: bot.entity, 2: { type: 'player', name: 'player', position: new Vec3(0.7, 64, 0.5), width: 0.6, height: 1.8 }, 3: { type: 'object', name: 'item', position: new Vec3(0.5, 64, 0.5) } }
  natural.installBodies(bot)
  for (let i = 0; i < 40; i++) { bot.step(); bot.emit('physicsTick') }
  assert.ok(bot.entity.position.x < 0.15, `pushed clear (${bot.entity.position.x.toFixed(2)})`)
  assert.ok(Math.abs(bot.entity.position.x - 0.7) >= 0.59, 'until they no longer overlap')
}

// ---- doors -----------------------------------------------------------------------------------------------------
{
  const mk = ({ close = true, alreadyOpen = false } = {}) => {
    const bot = live({ entity: { position: new Vec3(0.5, 64, 0.5) }, pathfinder: { isMoving: () => true } })
    const door = { name: 'oak_door', position: new Vec3(3, 64, 0), open: alreadyOpen, getProperties () { return { open: this.open } } }
    const clicks = []
    bot.blockAt = (p) => (p.x === 3 && p.y === 64 && p.z === 0 ? door : { name: 'air', position: p, getProperties: () => ({}) })
    bot.activateBlock = async (b) => { clicks.push(Date.now()); b.open = !b.open }
    bot.lookAt = async () => {}
    const glances = []
    natural.installDoors(bot, { shouldClose: () => close, glance: async (p) => { glances.push(p) } })
    return { bot, door, clicks, glances }
  }
  const walkThrough = async (t) => {
    const { bot, door } = t
    await bot.activateBlock(door) // the pathfinder opens it
    for (let x = 0.5; x <= 6.5; x += 0.25) { bot.entity.position.x = x; for (let i = 0; i < 4; i++) bot.emit('physicsTick') }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  ;(async () => {
    const a = mk()
    await walkThrough(a)
    assert.equal(a.clicks.length, 2, 'opened, then closed behind it')
    assert.equal(a.door.open, false)
    assert.equal(a.glances.length, 1, 'with a look back at it')
    const b = mk({ close: false })
    await walkThrough(b)
    assert.equal(b.clicks.length, 1, 'left open when it does not bother')
    const c = mk({ alreadyOpen: true })
    c.bot.activateBlock = async () => {} // someone else's open door: nothing to click
    c.door.open = true
    for (let x = 0.5; x <= 6.5; x += 0.25) { c.bot.entity.position.x = x; for (let i = 0; i < 4; i++) c.bot.emit('physicsTick') }
    assert.equal(c.bot._doors.opened.length, 0, 'a door that was open already is not its to close')
    const d = mk()
    d.door.name = 'iron_door'
    await d.bot.activateBlock(d.door)
    assert.equal(d.bot._doors.opened.length, 0, 'iron doors are not opened by hand')
    // --- a route point passed wide is behind it: no going back ---------------------
{
  const { wideOf } = require(path.join(root, 'motion.js'))
  const line = [{ x: 0.5, y: 64, z: 0.5 }, { x: 0.5, y: 64, z: 1.5 }, { x: 0.5, y: 64, z: 2.5 }]
  assert.equal(wideOf(line, { x: 1.2, y: 64, z: 0.0 }), false, 'not level with it yet')
  assert.equal(wideOf(line, { x: 1.2, y: 64, z: 0.6 }), true, 'level with it, 0.7 to the side: behind it now')
  assert.equal(wideOf(line, { x: 2.4, y: 64, z: 0.8 }), false, 'two blocks off the line is another matter')
  assert.equal(wideOf([{ ...line[0], toBreak: [{}] }, line[1]], { x: 1.2, y: 64, z: 0.6 }), false, 'a block to dig there is still to do')
  assert.equal(wideOf([line[0], { ...line[1], y: 65 }], { x: 1.2, y: 64, z: 0.6 }), false, 'not across a step')
}
console.log('natural tests passed')
  })().catch((err) => { console.error(err); process.exit(1) })
}

// ---- sprint-jumping is a choice ----------------------------------------------------------------------------------
{
  const mk = (opts, world = field()) => {
    const bot = live(makeBot(world, { x: 0.5, y: 64, z: 0.5 }))
    bot.settle()
    bot.pathfinder = { isMoving: () => true }
    bot.getControlState = (k) => bot.controlState[k]
    installMotion(bot, { canSprintJump: () => true, ...opts })
    bot.emit('path_update', { path: Array.from({ length: 12 }, (_, i) => node(i + 1, 64, 0)) })
    bot.setControlState('forward', true)
    bot.setControlState('sprint', true)
    bot.entity.onGround = true
    bot.entity.yaw = opts.yaw ?? -Math.PI / 2 // facing east, down the stretch
    let jumps = 0
    for (let i = 0; i < 5; i++) { bot.setControlState('jump', false); bot.emit('physicsTick'); if (bot.controlState.jump) jumps++ }
    return jumps
  }
  assert.equal(mk({ chance: () => 1 }), 5, 'a stretch it decided to bounce down')
  assert.equal(mk({ chance: () => 0 }), 0, 'a stretch it just runs')
  assert.equal(mk({ chance: () => 0, hurry: () => true }), 5, 'in a hurry: always')
  assert.equal(mk({ chance: () => 1, crowded: () => true }), 0, 'not through a group of people')
  assert.equal(mk({ chance: () => 1, yaw: 0 }), 0, 'not before it has turned to face down the stretch')
  const ledge = field()
  ledge.fill(-6, 58, 1, 30, 63, 30, 'air')
  assert.equal(mk({ chance: () => 1 }, ledge), 0, 'not along a drop')
}
