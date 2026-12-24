'use strict'
// Run with: npm test   (or node test/farming.test.js)
// Covers: farming.js on a small fake world (real game data, blocks that till, sprout, ripen and break like the game):
// a field by water from punched-grass seeds, harvesting and replanting only its own field, bone meal, breeding pairs.
const path = require('path')
const assert = require('assert')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.4')
const farming = require(path.join(__dirname, '..', 'farming.js'))
const { Places } = require(path.join(__dirname, '..', 'places.js'))

class ActionError extends Error { constructor (code, msg) { super(msg); this.code = code } }

/** A flat 30x30 grass world at y 64 with a pond, grass tufts, and whatever cells the test sets. */
function world () {
  const cells = new Map()
  const key = (p) => `${p.x},${p.y},${p.z}`
  const set = (p, name, props = {}) => cells.set(key(p), { name, props })
  for (let x = -15; x <= 15; x++) for (let z = -15; z <= 15; z++) set(new Vec3(x, 64, z), 'grass_block')
  set(new Vec3(4, 64, 0), 'water')
  for (let i = 0; i < 24; i++) set(new Vec3(-10 + (i % 6), 65, -10 + Math.floor(i / 6)), 'short_grass')
  const blockAt = (p) => {
    const v = new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))
    const c = cells.get(key(v)) || { name: 'air', props: {} }
    return { name: c.name, position: v, type: registry.blocksByName[c.name]?.id, getProperties: () => c.props }
  }
  return { cells, set, blockAt, key }
}

function fakeBot (w, inv) {
  const items = Object.entries(inv).map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  const bot = {
    registry,
    entity: { position: new Vec3(0, 65, 0) },
    entities: {},
    heldItem: null,
    inventory: { items: () => items.filter((i) => i.count > 0) },
    blockAt: (p) => w.blockAt(p),
    findBlocks ({ matching, maxDistance = 16, count = 1, point }) {
      const from = point || bot.entity.position
      const ids = new Set([].concat(matching))
      const out = []
      for (const [k, c] of w.cells) {
        const [x, y, z] = k.split(',').map(Number)
        const p = new Vec3(x, y, z)
        if (ids.has(registry.blocksByName[c.name]?.id) && p.distanceTo(from) <= maxDistance) out.push(p)
      }
      return out.sort((a, b) => a.distanceTo(from) - b.distanceTo(from)).slice(0, count)
    },
    findBlock (o) { const p = this.findBlocks({ ...o, count: 1 })[0]; return p ? w.blockAt(p) : null },
    async equip (item) { bot.heldItem = item },
    async lookAt () {},
    async activateBlock (block) {
      const held = bot.heldItem
      const above = w.blockAt(block.position.offset(0, 1, 0))
      if (held && /_hoe$/.test(held.name) && farming.TILLABLE.test(block.name) && above.name === 'air') w.set(block.position, 'farmland')
      else if (held && farming.SEED_TO_CROP[held.name] && block.name === 'farmland' && above.name === 'air') { w.set(block.position.offset(0, 1, 0), farming.SEED_TO_CROP[held.name], { age: 0 }); held.count-- }
      else if (held?.name === 'bone_meal' && farming.CROPS[block.name]) { const c = w.cells.get(w.key(block.position)); c.props.age = Math.min(7, Number(c.props.age) + 3); held.count-- }
    },
    activated: [],
    async activateEntity (e) { bot.activated.push(e.id); bot.heldItem.count-- }
  }
  const give = (name, n) => { const it = items.find((i) => i.name === name); if (it) it.count += n; else items.push({ name, count: n, type: registry.itemsByName[name].id }) }
  return { bot, give, items }
}

function setup (inv) {
  const w = world()
  const { bot, give, items } = fakeBot(w, inv)
  let grassBroken = 0
  const ACTIONS = {}
  const h = {
    ActionError,
    // The same contract as actions.js: { def } for optional arguments.
    argNumber: (a, k, { def } = {}) => { const v = a?.[k]; if (v === undefined || v === '') { if (def !== undefined) return def; throw new ActionError('INVALID_ARGS', k) } return Number(v) },
    argString: (a, k, { def } = {}) => { const v = a?.[k]; if (v === undefined || v === '') { if (def !== undefined) return def; throw new ActionError('INVALID_ARGS', k) } return String(v) },
    sleep: async () => {},
    goals: { GoalNear: class { constructor (x, y, z) { this.p = new Vec3(x, y, z) } }, GoalFollow: class { constructor (e) { this.p = e.position } } },
    gotoGoal: async (ctx, g) => { bot.entity.position = g.p.offset(0.5, 1, 0.5) },
    // Breaking: grass gives a seed every 4th tuft; ripe wheat gives wheat and seeds.
    digWithAbort: async (ctx, block) => {
      if (/grass$/.test(block.name)) { if (++grassBroken % 4 === 0) give('wheat_seeds', 1) } else if (block.name === 'wheat') { give('wheat', 1); give('wheat_seeds', 2) }
      w.set(block.position, 'air')
    },
    findInventoryItem: (b, name) => items.find((i) => i.name === name && i.count > 0) || null,
    throwIfAborted: () => {},
    collectNearbyDrops: async () => 0
  }
  farming.install(ACTIONS, h, {})
  const places = new Places({})
  const ctx = { bot, places, dimension: () => 'overworld', etiquette: { builtUp: () => null, protectedMob: () => null } }
  return { w, bot, ACTIONS, ctx, places, give, items }
}

;(async () => {
  // Pure rules.
  assert.equal(farming.seedFor({ carrot: 3, wheat_seeds: 9 }), 'wheat_seeds')
  assert.equal(farming.seedFor({ carrot: 3, wheat_seeds: 9 }, 'carrots'), 'carrot')
  assert.equal(farming.seedFor({ nether_wart: 4 }), null, 'nether wart only on soul sand')
  assert.ok(farming.isRipe({ name: 'wheat', getProperties: () => ({ age: 7 }) }))
  assert.ok(!farming.isRipe({ name: 'beetroots', getProperties: () => ({ age: 2 }) }))
  assert.ok(farming.isRipe({ name: 'beetroots', getProperties: () => ({ age: 3 }) }))
  const pairs = farming.breedingPairs([{ id: 1, name: 'cow' }, { id: 2, name: 'cow' }, { id: 3, name: 'cow', baby: true }, { id: 4, name: 'pig' }, { id: 5, name: 'pig', protected: 'a pet' }], { wheat: 3, carrot: 5 })
  assert.deepEqual(pairs, [{ kind: 'cow', food: 'wheat', ids: [1, 2] }], 'two adult cows; the baby and the protected pig don\'t count')
  assert.deepEqual(farming.breedingPairs([{ id: 1, name: 'cow' }, { id: 2, name: 'cow' }], { wheat: 1 }), [], 'needs 2 wheat')

  // No hoe: it says what's missing.
  let t = setup({ wheat_seeds: 4 })
  await assert.rejects(t.ACTIONS.plantCrops.run(t.ctx, {}), /hoe/)

  // A hoe and no seeds: punches grass for seeds, then tills and plants next to the pond.
  t = setup({ wooden_hoe: 1 })
  const msg = await t.ACTIONS.plantCrops.run(t.ctx, { size: 4 })
  assert.ok(/Planted \d+ wheat next to water/.test(msg), msg)
  const wheat = [...t.w.cells].filter(([, c]) => c.name === 'wheat').map(([k]) => k.split(',').map(Number))
  assert.ok(wheat.length >= 1 && wheat.length <= 4, `${wheat.length} planted`)
  assert.ok(wheat.every(([x, , z]) => Math.max(Math.abs(x - 4), Math.abs(z)) <= 4), 'all within 4 of the water (hydrated)')
  assert.ok(wheat.every(([x, y, z]) => t.w.blockAt(new Vec3(x, y - 1, z)).name === 'farmland'))
  assert.equal(t.places.farms.length, 1)
  assert.equal(t.places.farms[0].crop, 'wheat')

  // Nothing ripe: says so (or uses bone meal when it has some).
  await assert.rejects(t.ACTIONS.harvestCrops.run(t.ctx, {}), /Nothing ripe/)
  t.give('bone_meal', 8)
  assert.ok(/bone meal/.test(await t.ACTIONS.harvestCrops.run(t.ctx, {})))
  // Ripe: harvested and replanted.
  for (const [, c] of t.w.cells) if (c.name === 'wheat') c.props.age = 7
  const before = t.items.find((i) => i.name === 'wheat')?.count || 0
  const h = await t.ACTIONS.harvestCrops.run(t.ctx, {})
  assert.ok(/Harvested (\d+) crops and replanted \1/.test(h), h)
  assert.ok((t.items.find((i) => i.name === 'wheat')?.count || 0) > before)
  assert.ok([...t.w.cells].filter(([, c]) => c.name === 'wheat').every(([, c]) => Number(c.props.age) === 0), 'replanted')
  assert.ok(t.places.farms[0].harvestedAt)

  // Someone else's field: left alone.
  t = setup({ wooden_hoe: 1, wheat_seeds: 5 })
  t.w.set(new Vec3(-5, 64, -5), 'farmland'); t.w.set(new Vec3(-5, 65, -5), 'wheat', { age: 7 })
  await assert.rejects(t.ACTIONS.harvestCrops.run(t.ctx, {}), /aren't yours/)
  assert.ok(/Harvested 1/.test(await t.ACTIONS.harvestCrops.run(t.ctx, { anyField: true })), 'unless its owner asked')

  // Breeding: two cows fed wheat.
  t = setup({ wheat: 4 })
  t.bot.entities = { 7: { id: 7, name: 'cow', position: new Vec3(2, 65, 2), metadata: {} }, 8: { id: 8, name: 'cow', position: new Vec3(3, 65, 2), metadata: {} }, 9: { id: 9, name: 'cow', position: new Vec3(3, 65, 3), metadata: { 16: true } } }
  assert.ok(/Fed two cows wheat/.test(await t.ACTIONS.breedAnimals.run(t.ctx, {})))
  assert.deepEqual(t.bot.activated, [7, 8])
  await assert.rejects(t.ACTIONS.breedAnimals.run(t.ctx, {}), /No pair/, 'they need 5 minutes before the next time')

  // The field on the mental map: found again, shown in the prompt.
  const p = new Places({})
  p.onFarm({ x: 10, y: 64, z: 10 }, 'overworld', 'wheat', 6, Date.now() - 30 * 60000)
  assert.ok(p.isFarm({ x: 14, y: 65, z: 8 }, 'overworld'))
  assert.ok(!p.isFarm({ x: 40, y: 65, z: 8 }, 'overworld'))
  assert.equal(p.nearestFarm({ x: 0, y: 64, z: 0 }, 'overworld').sinceMin, 30)
  const lines = require('../recall').pick({ places: p, dim: 'overworld', me: { x: 0, y: 64, z: 0 }, food: 8 }).lines
  assert.ok(lines.some((l) => /your wheat field \(planted 30 min ago\): 15 blocks south-east/.test(l)), lines.join(' | '))
  console.log('farming tests passed')
})().catch((err) => { console.error(err); process.exit(1) })
