'use strict'
/** Small things a real 26.1 server showed (HISTORY.md §59), each kept from coming back. */
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { ACTIONS } = require('../actions')
const { Senses } = require('../senses')
const { keepOff, bodyReach, roomBehind } = require('../combat')
const { makeWorld } = require('./tools/simbot')

const tests = []
const test = (name, fn) => tests.push([name, fn])
const CONFIG = { behavior: { maxTravelDistance: 200, pathfinding: { baseTimeoutMs: 5000, msPerBlock: 500, maxTimeoutMs: 20000 } } }

/** A bot whose route planner needs drops of `need` blocks to get anywhere. */
function walker ({ need = 4, health = 20, items = {} } = {}) {
  const bot = Object.assign(new EventEmitter(), {
    entity: { position: new Vec3(0.5, 10, 0.5), height: 1.8 }, entities: items, health, game: { dimension: 'overworld', minY: -64, height: 384 },
    blockAt: () => null, inventory: { items: () => [], emptySlotCount: () => 20 }, clearControlStates () {}, goals: []
  })
  bot.pathfinder = {
    movements: { maxDropDown: 4 }, thinkTimeout: 4000, goal: null, isMining: () => false, isBuilding: () => false,
    setGoal (goal) {
      this.goal = goal
      if (!goal) return
      bot.goals.push({ goal, drop: this.movements.maxDropDown, think: this.thinkTimeout })
      setTimeout(() => {
        if (this.goal !== goal) return
        if (this.movements.maxDropDown < need) return bot.emit('path_update', { status: 'noPath', path: [] })
        if (bot.slow) return
        bot.entity.position = new Vec3(goal.x + 0.5, goal.y, goal.z + 0.5)
        bot.emit('goal_reached', goal)
      }, 5)
    }
  }
  return bot
}
const ctxFor = (bot, more = {}) => ({ bot, config: CONFIG, dimension: () => 'overworld', ...more })

test('with no other way down it takes a drop that costs half a heart, and only then', async () => {
  const bot = walker({ need: 6 })
  await ACTIONS.moveToBlock.run(ctxFor(bot), { x: 3, y: 5, z: 0 })
  assert.deepStrictEqual(bot.goals.map((g) => g.drop), [4, 6])
  assert.strictEqual(bot.pathfinder.movements.maxDropDown, 4, 'as it was, afterwards')
  const easy = walker()
  await ACTIONS.moveToBlock.run(ctxFor(easy), { x: 3, y: 5, z: 0 })
  assert.deepStrictEqual(easy.goals.map((g) => g.drop), [4])
  await assert.rejects(ACTIONS.moveToBlock.run(ctxFor(walker({ need: 6, health: 6 })), { x: 3, y: 5, z: 0 }), { code: 'NO_PATH' }, 'not when it is hurt')
  await assert.rejects(ACTIONS.moveToBlock.run(ctxFor(walker({ need: 6 }), { oneLife: () => true }), { x: 3, y: 5, z: 0 }), { code: 'NO_PATH' }, 'not on one life')
})

test('a drop in reach is waited for where it stands; walking stops when it is gone', async () => {
  const drop = { id: 1, name: 'item', position: new Vec3(1.2, 10, 0.5), isValid: true }
  const near = walker({ items: { 1: drop } })
  setTimeout(() => { delete near.entities[1] }, 600)
  await ACTIONS.collectDrops.run(ctxFor(near), {})
  assert.strictEqual(near.goals.length, 0, 'it did not go anywhere')
  const far = walker({ items: { 2: { id: 2, name: 'item', position: new Vec3(6.5, 10, 0.5), isValid: true } } })
  far.slow = true // still on its way when somebody else picks it up
  setTimeout(() => { delete far.entities[2] }, 700)
  const t0 = Date.now()
  await ACTIONS.collectDrops.run(ctxFor(far), {}).catch((e) => assert.strictEqual(e.code, 'NOT_FOUND'))
  assert(far.goals.length === 1 && Date.now() - t0 < 1600, `${Date.now() - t0} ms`)
  assert(far.goals[0].think < 2500 && far.pathfinder.thinkTimeout === 4000, 'a short think for a short walk')
})

test('its own chest and its own digging are not somebody sneaking about', () => {
  const senses = new Senses({ config: { senses: {} }, intelligence: { attention: () => 1 } })
  const bot = { entity: { position: new Vec3(0, 64, 0) }, entities: { 7: { position: new Vec3(5, 64, 0) } } }
  assert(!senses.ownDoing(new Vec3(3.5, 64.5, 0.5)))
  senses.touch(bot, 'block_place', { location: { x: 3, y: 64, z: 0 } })
  assert(senses.ownDoing(new Vec3(3.5, 64.5, 0.5)))
  senses.touched = []
  senses.touch(bot, 'close_window', {})
  assert(senses.ownDoing(new Vec3(3.5, 64.5, 0.5)), 'and the lid falling shut again')
  assert(!senses.ownDoing(new Vec3(12, 64, 0)), 'one further off is somebody else')
  senses.touch(bot, 'use_entity', { target: 7 })
  assert(senses.ownDoing(new Vec3(5, 64, 0)))
})

test('it keeps a zombie at sword length, not at arm length, when there is room behind', () => {
  const zombie = { width: 0.6, position: new Vec3(2.5, 1, 0.5) }
  assert.strictEqual(keepOff(zombie, { level: 1, skill: 0.2 }), 0, 'a beginner stands toe to toe')
  const good = keepOff(zombie, { level: 6, skill: 0.95 })
  assert(good > bodyReach(zombie) && good < 3, `${good} is out of its reach and within the sword's`)
  const w = makeWorld()
  w.fill(-6, 0, -6, 6, 0, 6, 'stone')
  const bot = { entity: { position: new Vec3(0.5, 1, 0.5) }, blockAt: (p) => w.getBlock(p) }
  assert.strictEqual(roomBehind(bot, zombie.position), true)
  w.fill(-1, 1, -6, -1, 2, 6, 'stone')
  assert.strictEqual(roomBehind(bot, zombie.position), false, 'a wall')
  w.fill(-1, 1, -6, -1, 2, 6, 'air'); w.fill(-6, 0, -6, -1, 0, 6, 'air')
  assert.strictEqual(roomBehind(bot, zombie.position), false, 'a drop')
  w.fill(-6, 0, -6, -1, 0, 6, 'lava')
  assert.strictEqual(roomBehind(bot, zombie.position), false, 'lava')
})

;(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('ok', name) }
  console.log(`${tests.length} passed`)
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
