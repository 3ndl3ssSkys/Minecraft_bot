'use strict'
/** Awkward steps (steps.js), in the shapes the bot really stood still in front of in 26.1 caves. */
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { makeWorld, makeBot } = require('./tools/simbot')
const { installSteps, attachSteps } = require('../steps')

/** Every cell of a 7x7 patch solid up to a height given as rows (z) of columns (x), the bot's cell at the middle. */
function ground (heights) {
  const w = makeWorld()
  heights.forEach((row, z) => row.forEach((h, x) => w.fill(x, 0, z, x, h - 1, z, 'stone')))
  return w
}

const shapes = {
  'a drop of three, with another drop right behind it': {
    world: ground([[12, 12, 12], [12, 10, 12], [7, 7, 7], [4, 4, 4], [2, 2, 2]]), from: [1.3, 10, 1.3], to: [1.5, 7, 2.5]
  },
  'a step up diagonally from a standstill in the corner': {
    world: ground([[8, 7, 6], [8, 7, 7], [9, 8, 8]]), from: [1.3, 7, 1.7], to: [2.5, 8, 2.5]
  },
  'a step up round a corner, over a hole': {
    world: ground([[9, 9, 8], [8, 7, 5], [5, 5, 8]]), from: [1.3, 7, 1.3], to: [2.5, 8, 0.5]
  },
  'a jump onto a block with a wall along the side': {
    world: ground([[5, 5, 5, 5], [5, 5, 6, 6], [7, 7, 7, 7]]), from: [1.7, 5, 1.7], to: [2.5, 6, 1.5]
  }
}

function setUp (shape) {
  const bot = Object.assign(new EventEmitter(), makeBot(shape.world, new Vec3(...shape.from)))
  bot.entity.onGround = true
  const seen = { plans: 0 }
  bot.pathfinder = { isMoving: () => true, isMining: () => false, isBuilding: () => false, movements: {}, setMovements: () => { seen.plans++ } }
  bot.getControlState = (k) => bot.controlState[k]
  const node = Object.assign(new Vec3(...shape.to), { toBreak: [], toPlace: [] })
  const path = [node]
  const steps = installSteps(bot)
  bot.emit('path_update', { path })
  return { bot, node, path, steps, seen }
}

let n = 0
for (const [name, shape] of Object.entries(shapes)) {
  const { bot, node, steps } = setUp(shape)
  let t = 0
  const there = () => { const p = bot.entity.position; return Math.abs(p.x - node.x) <= 0.35 && Math.abs(p.z - node.z) <= 0.35 && Math.abs(p.y - node.y) < 0.6 }
  while (t < 80 && !there()) { bot.step(); bot.emit('physicsTick'); t++ }
  assert(there(), `${name}: at ${bot.entity.position} after ${t} ticks`)
  assert.strictEqual(steps.stats.taken, 1, name)
  bot.clearControlStates() // here the route library takes over again
  for (let i = 0; i < 20; i++) bot.step()
  assert(Math.abs(bot.entity.position.y - node.y) < 0.6, `${name}: stays there`)
  n++
  console.log('ok', name, `(${t} ticks)`)
}
{
  const { bot, steps, seen } = setUp({ world: ground([[9, 9, 9], [9, 5, 9], [9, 9, 9]]), from: [1.5, 5, 1.5], to: [2.5, 6, 1.5] })
  for (let i = 0; i < 200 && !steps.stats.given; i++) { bot.step(); bot.emit('physicsTick') }
  assert.strictEqual(steps.stats.given, 1, 'a step nothing gets it over is given up')
  assert.strictEqual(seen.plans, 1, 'and the route planned again')
  const m = attachSteps({ bot, getNeighbors: () => [{ x: 2, y: 6, z: 1 }, { x: 1, y: 5, z: 2 }, { x: 2, y: 6, z: 1, toBreak: [{}] }] })
  assert.strictEqual(m.getNeighbors({ x: 1, y: 5, z: 1 }).length, 2, 'without that step, unless it digs its way')
  assert.strictEqual(m.getNeighbors({ x: 0, y: 5, z: 1 }).length, 3)
  n++
  console.log('ok a step that can\'t be done counts as a wall for a while')
}
{
  const { bot, steps } = setUp({ world: ground([[5, 5, 5, 5], [5, 5, 5, 5]]), from: [0.5, 5, 0.5], to: [1.5, 5, 0.5] })
  bot.setControlState('forward', true); bot.entity.yaw = -Math.PI / 2
  for (let i = 0; i < 8; i++) { bot.step(); bot.emit('physicsTick') }
  assert.strictEqual(steps.stats.taken, 0, 'plain walking is left alone')
  n++
}
console.log(`${n + 1} passed`)
