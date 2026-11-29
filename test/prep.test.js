'use strict'
// Run with: npm test   (or node test/prep.test.js)
// Covers: getting ready before a trip (prep.js), and the home routine on the strategy menu: taking loot home, putting
// it in its own chest, smelting the ore it carries, heading home to a far bed at dusk.
const path = require('path')
const assert = require('assert')
const { tripOf, missingKit } = require(path.join(__dirname, '..', 'prep.js'))
const { options } = require(path.join(__dirname, '..', 'strategy.js'))

// What counts as setting off.
assert.equal(tripOf({ name: 'stripMine', args: { ore: 'diamond' } }), 'mine')
assert.equal(tripOf({ name: 'obtainItem', args: { itemName: 'iron_pickaxe' } }), 'mine')
assert.equal(tripOf({ name: 'obtainItem', args: { itemName: 'iron_ingot', count: 5 } }, { inv: { raw_iron: 3, iron_ingot: 2 } }), null, 'just smelting what it has')
assert.equal(tripOf({ name: 'obtainItem', args: { itemName: 'oak_planks' } }), null)
assert.equal(tripOf({ name: 'explore', args: { distance: 64 } }), 'explore')
assert.equal(tripOf({ name: 'explore', args: { distance: 20 } }), null, 'a look around the corner')
const far = { distanceTo: () => 200, nearHome: () => false }
assert.equal(tripOf({ name: 'moveToBlock', args: { x: 200, y: 64, z: 0 } }, far), 'explore')
assert.equal(tripOf({ name: 'moveToBlock', args: { x: 200, y: 64, z: 0 } }, { ...far, nearHome: () => true }), null, 'going home is not a trip')

// What's packed, by what the player knows.
assert.deepEqual(missingKit('mine', { tier: 0, inv: {} }), [], 'a beginner just goes')
assert.deepEqual(missingKit('mine', { tier: 2, inv: {}, creative: true }), [])
const mid = missingKit('mine', { tier: 1, inv: { stone_pickaxe: 1 } }).map((k) => k.item)
assert.deepEqual(mid, ['food', 'torch'])
assert.deepEqual(missingKit('mine', { tier: 1, inv: { bread: 6, torch: 20 } }), [], 'ready')
assert.deepEqual(missingKit('explore', { tier: 1, inv: { torch: 2 } }).map((k) => k.item), ['food'], 'no torches needed above ground')
assert.ok(missingKit('mine', { tier: 2, inv: { bread: 6, torch: 20 }, pickWorn: 'iron_pickaxe' }).some((k) => k.item === 'iron_pickaxe'))
assert.ok(missingKit('mine', { tier: 3, inv: { bread: 6, torch: 20 } }).some((k) => k.item === 'cobblestone'), 'a good player brings blocks')
assert.ok(!missingKit('mine', { tier: 3, inv: { bread: 6, torch: 20, cobblestone: 64 } }).length)

// The home routine.
const base = { tier: 1, health: 20, food: 20, time: 6000, dim: 'overworld', layout: 'outdoors', freeSlots: 20 }
const ids = (v) => options(v).map((o) => o.id)
const kit = { iron_pickaxe: 1, iron_sword: 1, bread: 8, white_bed: 1, torch: 20 }
const loot = { ...kit, cobblestone: 128, andesite: 40, raw_iron: 2, gravel: 30, flint: 3, diorite: 20, coal: 12, string: 4 }
assert.ok(ids({ ...base, inv: loot, freeSlots: 3, home: { x: 0, y: 64, z: 0, distance: 300 } }).includes('home'), 'pockets full far from home')
assert.ok(!ids({ ...base, inv: loot, freeSlots: 20, home: { x: 0, y: 64, z: 0, distance: 300 } }).includes('home'))
const stash = options({ ...base, inv: loot, home: { x: 0, y: 64, z: 0, distance: 5 }, ownChestNear: true }).find((o) => o.id === 'stash')
assert.ok(stash, 'at home with a full bag')
assert.ok(/cobblestone/.test(stash.action.args.itemNames) && !/iron_pickaxe|bread|torch/.test(stash.action.args.itemNames), stash.action.args.itemNames)
assert.ok(!ids({ ...base, inv: loot, home: { x: 0, y: 64, z: 0, distance: 5 } }).includes('stash'), 'no chest of its own and none carried')
const smelt = options({ ...base, inv: { ...kit, raw_iron: 7, iron_ingot: 2 } }).find((o) => o.id === 'smelt_iron')
assert.deepEqual(smelt.action, { name: 'obtainItem', args: { itemName: 'iron_ingot', count: 9 } })
// Dusk with the bed far away: home first, not "sleep" (that only finds a bed close by).
const dusk = ids({ ...base, time: 12200, inv: { iron_pickaxe: 1, bread: 5 }, bedKnown: true, bedDistance: 150, home: { x: 0, y: 64, z: 0, distance: 150 } })
assert.equal(dusk[0], 'home')
assert.ok(!dusk.includes('sleep'))
assert.ok(ids({ ...base, time: 12200, inv: { iron_pickaxe: 1, bread: 5 }, bedKnown: true, bedDistance: 10, home: { x: 0, y: 64, z: 0, distance: 10 } }).includes('sleep'))
console.log('prep tests passed')

// Which chests it fills: its own, a shared one, an unknown one at home; never someone's private chest.
const { ContainerIntel: Containers } = require(path.join(__dirname, '..', 'containers.js'))
const c = new Containers({ config: { behavior: {} } }, { records: {
  '1,64,1': { placedByMe: true }, '2,64,2': { classification: { kind: 'community' } }, '3,64,3': { classification: { kind: 'private', owner: 'Steve' } }, '4,64,4': {}
} })
assert.equal(c.storeScore({ x: 1, y: 64, z: 1 }), 2)
assert.equal(c.storeScore({ x: 2, y: 64, z: 2 }), 1)
assert.equal(c.storeScore({ x: 3, y: 64, z: 3 }, { atHome: true }), -1, 'Steve\'s chest, even at its home')
assert.equal(c.storeScore({ x: 4, y: 64, z: 4 }, { atHome: true }), 0)
assert.equal(c.storeScore({ x: 4, y: 64, z: 4 }), -1, 'a chest out in the world (a dungeon\'s, a village\'s)')

// The wiring: a mining trip waits while the kit is fetched, and goes ahead when the job ends.
const { Brain } = require(path.join(__dirname, '..', 'index.js'))
const { Vec3 } = require('vec3')
const events = []
const agent = {
  config: { loop: { errorBackoffMs: 1000 } },
  bot: { entity: { position: new Vec3(0, 64, 0) }, game: { gameMode: 'survival', dimension: 'overworld' }, inventory: { items: () => [{ name: 'stone_pickaxe', maxDurability: 131, durabilityUsed: 10 }] } },
  log: { info: (m) => events.push(m), debug () {}, warn () {} },
  memory: { addEvent: (k, t) => events.push(t) },
  dangerLevel: () => 'none',
  intelligence: { knowledgeTier: () => 1 },
  perception: { latest: { inventory: { items: { stone_pickaxe: 1 } } } },
  places: { isHome: () => false }
}
const b = new Brain(agent)
let started = null
b.startObtain = (item, count) => { started = { item, count }; b.obtain = { item, count } }
b.obtainStep = () => ({ source: 'obtain', thought: 'x', action: { name: 'explore', args: {} } })
const trip = { source: 'llm', thought: 'diamonds', action: { name: 'stripMine', args: { ore: 'iron' } } }
const first = b.prepareFirst(trip)
assert.deepEqual(started, { item: 'food', count: 4 })
assert.equal(first.source, 'obtain', 'the job tracks its own steps')
assert.ok(/something to eat/.test(first.thought))
assert.equal(b.obtain.after, trip, 'the trip waits')
assert.equal(b.prepareFirst(trip), trip, 'already busy getting things: no second prep')
b.obtain = null
assert.equal(b.prepareFirst(trip), trip, 'not again within 10 minutes')
assert.equal(new Brain({ ...agent, dangerLevel: () => 'high' }).prepareFirst(trip), trip, 'not in danger')
console.log('prep wiring ok')
