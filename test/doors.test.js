'use strict'
/** Doors (doors.js) and ways on foot far down (scout.js), as they came up on a real 26.1 server. */
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { makeWorld, mcData } = require('./tools/simbot')
const { attachDoors, doorAt, fixPath, installDoorways } = require('../doors')
const { scout, stairway } = require('../scout')
const { walkTo } = require('../trail')

const tests = []
const test = (name, fn) => tests.push([name, fn])

/** A wall along x 2 with a door in it at z 2, floor at y 0, the bot at (0, 1, 2). */
function house (door = 'oak_door[facing=east,half=lower,hinge=left,open=false,powered=false]') {
  const w = makeWorld()
  w.fill(-2, 0, -2, 8, 0, 8, 'stone')
  w.fill(2, 1, -2, 2, 3, 8, 'stone')
  w.set(2, 1, 2, door)
  w.set(2, 2, 2, door.replace('half=lower', 'half=upper'))
  return w
}
const botIn = (w, at = [0.5, 1, 2.5]) => Object.assign(new EventEmitter(), {
  registry: { blocksArray: Object.values(mcData.blocks), blocksByStateId: mcData.blocksByStateId },
  blockAt: (p) => w.getBlock(p),
  world: { getBlockStateId: (p) => w.getBlock(p).stateId },
  entity: { position: new Vec3(...at) },
  keys: {},
  setControlState (k, v) { this.keys[k] = v }
})

test('a door is seen for what it is, by either half', () => {
  const bot = botIn(house())
  const d = doorAt(bot, 2, 2, 2)
  assert(!d.lower && d.pos.y === 1 && d.axis === 'x' && !d.open)
  assert.strictEqual(doorAt(bot, 2, 1, 3), null)
  assert.strictEqual(doorAt(botIn(house('iron_door[facing=east,half=lower,hinge=left,open=false,powered=false]')), 2, 1, 2), null, 'an iron door takes a button')
})

test('the planner goes straight through a door, never digs it, and leaves one alone that stays shut', () => {
  const bot = botIn(house())
  let shut = false
  const moves = [{ x: 2, y: 1, z: 2, cost: 1 }, { x: 2, y: 1, z: 2, cost: 9, toBreak: [new Vec3(2, 1, 2)] }, { x: 0, y: 1, z: 2, cost: 1 }]
  const m = attachDoors({
    bot, canOpenDoors: true,
    getBlock (pos, dx, dy, dz) { const b = bot.blockAt(new Vec3(pos.x + dx, pos.y + dy, pos.z + dz)); b.safe = b.boundingBox === 'empty'; b.physical = !b.safe; b.height = pos.y + dy + 1; return b },
    getNeighbors (node) { this.getBlock(node, 1, 0, 0); return moves.map((x) => ({ ...x })) }
  }, { shut: () => shut })
  const b = m.getBlock({ x: 1, y: 1, z: 2 }, 1, 0, 0)
  assert(b.safe && !b.physical, 'it can be walked into')
  const out = m.getNeighbors({ x: 1, y: 1, z: 2 })
  assert.deepStrictEqual(out.map((x) => x.x), [2, 0], 'through it or back, not by digging it')
  assert.strictEqual(out[0].cost, 2, 'opening it takes a moment')
  shut = true
  assert(m.getBlock({ x: 1, y: 1, z: 2 }, 1, 0, 0).physical, 'one that stayed shut is a wall')
})

test('the route goes through the gap beside the open door', () => {
  const bot = botIn(house())
  const path = [new Vec3(1.5, 1, 2.5), new Vec3(2.5, 2, 2.5), new Vec3(3.5, 1, 2.5)]
  assert.strictEqual(fixPath(bot, path), 1)
  assert(path[1].y === 1 && path[1].x === 2.5 && Math.abs(path[1].z - 2.5) > 0.05, String(path[1]))
})

test('it opens the door on the way and gives a locked one up', () => {
  for (const locked of [false, true]) {
    const w = house()
    const bot = botIn(w, [1.5, 1, 2.5])
    let clicks = 0
    let stuck = 0
    bot.pathfinder = { isMoving: () => true }
    bot.activateBlock = async (b) => { clicks++; if (!locked) { w.set(2, 1, 2, 'oak_door[facing=east,half=lower,hinge=left,open=true,powered=false]') } assert.strictEqual(b.name, 'oak_door') }
    const d = installDoorways(bot, { onStuck: () => { stuck++ } })
    bot.emit('path_update', { path: [new Vec3(2.5, 1, 2.5), new Vec3(3.5, 1, 2.5)] })
    const now = Date.now
    let t = now()
    Date.now = () => t
    try { for (let i = 0; i < 100; i++) { t += 50; bot.emit('physicsTick') } } finally { Date.now = now }
    if (locked) assert(clicks === 4 && stuck >= 1 && bot.keys.forward === false, `${clicks} clicks, stuck ${stuck}`)
    else assert.strictEqual(clicks, 1)
    assert.strictEqual(d.stuck.size, locked ? 1 : 0)
  }
})

/** A cave: a winding way down, two blocks high, from the surface at y 40 to a hall at y 10. */
function cave () {
  const w = makeWorld()
  w.fill(0, 0, 0, 24, 40, 24, 'stone')
  let y = 41
  const way = []
  for (let i = 0; i < 31; i++) {
    const x = 2 + (Math.floor(i / 10) % 2 ? 10 - (i % 10) : i % 10); const z = 2 + Math.floor(i / 10) * 3
    y--
    for (let dx = 0; dx < 2; dx++) w.fill(x + dx, y, z, x + dx, y + 2, z, 'air')
    if (i % 10 === 9) w.fill(x, y - 1, z, x + 1, y + 2, z + 3, 'air')
    way.push([x, y, z])
  }
  return { w, bottom: way[way.length - 1] }
}

test('a way on foot down a winding cave is found, step by step', async () => {
  const { w, bottom } = cave()
  const bot = botIn(w, [2.5, 41, 2.5])
  const way = await scout(bot, { x: bottom[0], y: bottom[1], z: bottom[2] })
  assert(way && way.length > 25, 'found')
  for (let i = 1; i < way.length; i++) {
    const a = way[i - 1]; const b = way[i]
    assert(Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1 && b.y - a.y <= 1 && a.y - b.y <= 3, 'one step at a time, drops of three at most')
  }
  w.fill(0, 20, 0, 24, 24, 24, 'stone')
  assert.strictEqual(await scout(bot, { x: bottom[0], y: bottom[1], z: bottom[2] }), null, 'none when it is walled off')
})

test('lava in the way is not a way', async () => {
  const w = makeWorld()
  w.fill(0, 0, 0, 12, 0, 0, 'stone'); w.fill(6, 1, 0, 7, 1, 0, 'lava')
  assert.strictEqual(await scout(botIn(w, [0.5, 1, 0.5]), { x: 12, y: 1, z: 0 }), null)
  w.fill(6, 1, 0, 7, 1, 0, 'air')
  assert.strictEqual((await scout(botIn(w, [0.5, 1, 0.5]), { x: 12, y: 1, z: 0 })).length, 11)
})

test('the staircase through rock goes one along for every one down', () => {
  const s = stairway(new Vec3(0.5, 40, 0.5), { x: 3, y: 10, z: 0 })
  const end = s[s.length - 1]
  assert(Math.hypot(end.x - 3, end.y - 10, end.z) <= 2.5, JSON.stringify(end))
  let at = { x: 0, y: 40, z: 0 }
  for (const p of s) {
    if (p !== end) assert.strictEqual(Math.abs(p.y - at.y), Math.abs(p.x - at.x) + Math.abs(p.z - at.z), `never straight down: ${JSON.stringify([at, p])}`)
    at = p
  }
})

test('far down it scouts first, and says what it takes when there is no way', async () => {
  const { w, bottom } = cave()
  const bot = botIn(w, [2.5, 41, 2.5])
  const target = { x: bottom[0], y: bottom[1], z: bottom[2] }
  let legs = 0
  class ActionError extends Error { constructor (code, m) { super(m); this.code = code } }
  const goals = { GoalNear: class { constructor (x, y, z, r) { Object.assign(this, { x, y, z, r }) } }, GoalNearXZ: class { constructor (x, z) { this.far = true } } }
  const helpers = { ActionError, goals, throwIfAborted () {}, gotoGoal: async (ctx, g) => { legs++; bot.entity.position = new Vec3(g.x + 0.5, g.y, g.z + 0.5) } }
  bot.inventory = { items: () => [] }
  bot.game = { dimension: 'overworld' }
  await walkTo({ bot }, 'goal', target, { timeoutMs: 1000, label: 'the bottom', range: 2 }, helpers)
  assert(legs >= 3 && bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z)) < 4, `${legs} legs, at ${bot.entity.position}`)
  w.fill(0, 20, 0, 24, 24, 24, 'stone')
  bot.entity.position = new Vec3(2.5, 41, 2.5)
  await assert.rejects(walkTo({ bot }, 'goal', target, { timeoutMs: 1000, label: 'the bottom', range: 2 }, helpers), /it takes a pickaxe to dig there/)
})

;(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('ok', name) }
  console.log(`${tests.length} passed`)
})().catch((e) => { console.error(e); process.exit(1) })
