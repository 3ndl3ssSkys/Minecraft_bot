'use strict'
// Run with: npm test   (or node test/climb.test.js)
// Covers: ladders on the real physics engine (climb.js): the route's points beside the ladder, up and out at the
// top, down without climbing back, on at the foot; and the hop out of water under a low roof (swim.js).
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const root = path.join(__dirname, '..')
const climb = require(path.join(root, 'climb.js'))
const swim = require(path.join(root, 'swim.js'))
const { makeWorld, makeBot, mcData } = require(path.join(__dirname, 'tools', 'simbot.js'))

let n = 0
const test = (name, fn) => { fn(); n++; console.log(`ok - ${name}`) }
/** A bot on the simulator, walked over a list of points the way the route library does it. */
function walker (world, pos) {
  const bot = makeBot(world, pos)
  const em = new EventEmitter()
  for (const k of ['on', 'once', 'emit', 'removeListener']) bot[k] = em[k].bind(em)
  bot.getControlState = (k) => bot.controlState[k]
  bot.registry = Object.assign(Object.create(mcData), { isOlderThan: () => false })
  let route = []
  bot.pathfinder = { isMoving: () => route.length > 0 }
  bot.on('physicsTick', () => { // monitorMovement, in short
    const p = bot.entity.position
    while (route.length) {
      const q = route[0]
      if (Math.abs(q.x - p.x) <= 0.35 && Math.abs(q.z - p.z) <= 0.35 && Math.abs(q.y - p.y) < 1) route.shift(); else break
    }
    if (!route.length) { bot.clearControlStates(); return }
    const q = route[0]
    bot.entity.yaw = Math.atan2(p.x - q.x, p.z - q.z)
    bot.setControlState('forward', true)
    bot.setControlState('jump', bot.entity.isInWater ? true : bot.entity.onGround && q.y - p.y > 0.6 && bot.entity.isCollidedHorizontally)
  })
  return {
    bot,
    go (points, max = 400) {
      route = points.map(([x, y, z]) => ({ x, y, z, toBreak: [], toPlace: [] }))
      bot.emit('path_update', { path: route })
      let t = 0; let up = 0; let last = bot.entity.position.y
      while (route.length && t < max) { bot.step(); bot.emit('physicsTick'); t++; const y = bot.entity.position.y; if (y > last) up += y - last; last = y }
      return { t, up, left: route.length }
    }
  }
}
/** A 7-deep shaft at (0, z 0) with a ladder on its south wall, a tunnel west at the foot, a floor north at the top. */
function shaft () {
  const w = makeWorld()
  w.fill(-8, 50, -8, 8, 63, 8, 'stone')
  for (let y = 57; y <= 64; y++) w.set(0, y, 0, 'ladder[facing=north,waterlogged=false]')
  w.fill(0, 64, -6, 0, 66, -1, 'air')
  w.fill(-6, 57, 0, -1, 58, 0, 'air')
  w.fill(-8, 64, 1, 8, 66, 1, 'stone')
  w.set(0, 65, 0, 'air')
  return w
}

test('route points stand beside the ladder, in their own cell', () => {
  const { bot } = walker(shaft(), { x: 0.5, y: 64, z: -3 })
  const p = [{ x: 0.5, y: 65, z: 0.703, toBreak: [], toPlace: [] }, { x: 0.5, y: 60, z: 0.5, toBreak: [], toPlace: [] }, { x: -1.5, y: 57, z: 0.5, toBreak: [], toPlace: [] }]
  assert.strictEqual(climb.fixPath(bot, p), 2)
  assert.deepStrictEqual(p.map((q) => [q.x, q.y, Number(q.z.toFixed(2))]), [[0.5, 64, 0.4], [0.5, 60, 0.4], [-1.5, 57, 0.5]])
})

const downPoints = [[0.5, 64, -0.5], [0.5, 63, 0.5], [0.5, 62, 0.5], [0.5, 61, 0.5], [0.5, 60, 0.5], [0.5, 59, 0.5], [0.5, 58, 0.5], [0.5, 57, 0.5], [-0.5, 57, 0.5], [-1.5, 57, 0.5], [-2.5, 57, 0.5]]
const upPoints = [[-0.5, 57, 0.5], [0.5, 58, 0.703], [0.5, 59, 0.703], [0.5, 60, 0.703], [0.5, 61, 0.703], [0.5, 62, 0.703], [0.5, 63, 0.703], [0.5, 64, 0.703], [0.5, 65, 0.703], [0.5, 64, -0.5], [0.5, 64, -1.5]]

test('down: slides, without climbing back', () => {
  const { bot, go } = walker(shaft(), { x: 0.5, y: 64, z: -2.5 })
  climb.installClimbing(bot)
  const r = go(downPoints)
  assert.strictEqual(r.left, 0, `got to the tunnel (stopped at ${bot.entity.position})`)
  assert.ok(r.t < 90, `${r.t} ticks for 7 blocks down and 2 along`)
  assert.ok(r.up < 0.5, `climbed back ${r.up.toFixed(2)} on the way down`)
})

test('down from the very edge of the hole: steps off it instead of waiting there', () => {
  for (const z of [0.25, 0.28, 0.29]) {
    const { bot, go } = walker(shaft(), { x: 0.4, y: 64, z })
    climb.installClimbing(bot)
    const r = go(downPoints.slice(1))
    assert.strictEqual(r.left, 0, `from z ${z}: stopped at ${bot.entity.position}`)
  }
})

test('up: gets on at the foot from off the middle, and out at the top', () => {
  for (const z of [0.31, 0.5, 0.69]) {
    const { bot, go } = walker(shaft(), { x: -3.5, y: 57, z })
    climb.installClimbing(bot)
    const r = go(upPoints)
    assert.strictEqual(r.left, 0, `from z ${z}: stopped at ${bot.entity.position}`)
    assert.ok(r.t < 110, `${r.t} ticks up 7`)
  }
})

test('without it the same shaft goes wrong (what the live test showed)', () => {
  const a = walker(shaft(), { x: 0.5, y: 64, z: -2.5 }).go(downPoints)
  const b = walker(shaft(), { x: -3.5, y: 57, z: 0.69 }).go(upPoints)
  assert.ok(a.left > 0 || a.up > 1 || b.left > 0, `down ${JSON.stringify(a)}, up ${JSON.stringify(b)}`)
})

/** A tunnel two high with a trench of water in its floor, `deep` deep. */
function flooded (deep = 1) {
  const w = makeWorld()
  w.fill(-6, 50, -3, 14, 63, 3, 'stone')
  w.fill(-4, 60, 0, 12, 61, 0, 'air')
  w.fill(2, 60 - deep, 0, 5, 59, 0, 'water')
  return w
}
const cross = [[0.5, 60, 0.5], [1.5, 60, 0.5], [2.5, 59, 0.5], [3.5, 59, 0.5], [4.5, 59, 0.5], [5.5, 59, 0.5], [6.5, 60, 0.5], [7.5, 60, 0.5], [8.5, 60, 0.5]]
test('out of water under a roof two blocks above the bank', () => {
  for (const deep of [1, 2, 3]) {
    const { bot, go } = walker(flooded(deep), { x: -1.5, y: 60, z: 0.5 })
    const s = swim.installSwimming(bot, {})
    bot.physics.waterGravity = 0.005
    const r = go(cross)
    assert.strictEqual(r.left, 0, `${deep} deep: stopped at ${bot.entity.position} (ducked ${s.stats.duckTicks} ticks)`)
    assert.ok(r.t < 220, `${deep} deep: ${r.t} ticks`)
    console.log(`     ${deep} deep: ${r.t} ticks, ducked ${s.stats.duckTicks}`)
  }
})
console.log(`\n${n} passed`)
