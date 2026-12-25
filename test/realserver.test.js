'use strict'
/** Small things a real 26.1 server showed (HISTORY.md §59), each kept from coming back. */
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { ACTIONS, pickExploreAngle, knownOre } = require('../actions')
const { outlook } = require('../outlook')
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

test('looking for wood, it stays on land and goes where the trees are, as far as it can see', () => {
  // East: a beach, then the sea. West: a hill with woods behind it. North: woods in plain sight, 60 off. South: plains.
  const names = ['air', 'grass_block', 'water', 'oak_leaves']
  const top = (x, z) => {
    if (x > 12 && Math.abs(z) < x) return [62, 2]
    if (x < -20 && x > -26 && Math.abs(z) < -x) return [90, 1]
    if (x <= -26 && Math.abs(z) < -x) return [70, 3]
    if (z < -55 && Math.abs(x) < -z) return [70, 3]
    return [63, 1]
  }
  const stateAt = (p) => { const [y, k] = top(p.x, p.z); return p.y > y ? 0 : p.y === y ? k : 1 }
  const make = (items) => ({
    entity: { position: new Vec3(0.5, 64, 0.5) }, game: { dimension: 'overworld' }, inventory: { items: () => items },
    registry: { blocksByStateId: names.map((name) => ({ name })) }, world: { getBlockStateId: stateAt },
    blockAt: (p) => ({ name: names[stateAt(p)], boundingBox: stateAt(p) ? 'block' : 'empty' })
  })
  const [east, south, west, north] = outlook(make([]), [0, Math.PI / 2, Math.PI, -Math.PI / 2])
  assert(east.wet > 0.7 && south.wet === 0 && north.trees > 0.1, JSON.stringify([east, south, north]))
  assert.strictEqual(west.trees, 0, 'the hill hides the woods behind it')
  assert(west.cliff > 0.5 && south.cliff === 0 && north.cliff === 0, 'a rock face that way')
  let toTrees = 0
  for (let i = 0; i < 40; i++) {
    const a = pickExploreAngle(make([]), 40)
    assert(!(Math.cos(a) > 0.75), 'never out to sea')
    if (Math.sin(a) < -0.6) toTrees++
    assert(!(Math.cos(pickExploreAngle(make([{ name: 'oak_log' }]), 40)) > 0.75), 'nor with wood in its pockets')
  }
  assert(toTrees > 32, `${toTrees} of 40 toward the trees`)
})

test('ore in a cave far below its feet is news to it until it has seen it', () => {
  const w = makeWorld()
  w.fill(-8, 20, -8, 8, 63, 8, 'stone'); w.fill(-3, 30, -3, 3, 33, 3, 'air'); w.fill(3, 30, 0, 3, 30, 0, 'iron_ore')
  w.fill(5, 64, 0, 5, 64, 0, 'iron_ore'); w.fill(8, 64, 8, 8, 64, 8, 'iron_ore')
  w.raycast = (from, dir, far, match) => { // small steps will do here
    for (let d = 0; d < far; d += 0.05) { const b = w.getBlock(from.plus(dir.scaled(d))); if (b.name !== 'air' && match(b)) return b }
    return null
  }
  const bot = { entity: { position: new Vec3(0.5, 64, 0.5), eyeHeight: 1.62 }, world: w, blockAt: (p) => w.getBlock(p) }
  const ctx = { bot, senses: new Senses({ config: { senses: {} }, intelligence: { attention: () => 1 } }), places: { seen: [] }, dimension: () => 'overworld' }
  assert(knownOre(ctx, new Vec3(5, 64, 0)) && knownOre(ctx, new Vec3(8, 64, 8)), 'in plain view')
  assert(!knownOre(ctx, new Vec3(3, 30, 0)), 'it has an open side, but nobody looked in there')
  ctx.places.seen.push({ kind: 'iron ore', x: 0, y: 31, z: 0, dim: 'overworld' })
  assert(knownOre(ctx, new Vec3(3, 30, 0)), 'it was there before')
  assert(knownOre(ctx, new Vec3(0, 40, 0)), 'stone is everywhere: no secret')
})

;(async () => {
  for (const [name, fn] of tests) { await fn(); console.log('ok', name) }
  console.log(`${tests.length} passed`)
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
