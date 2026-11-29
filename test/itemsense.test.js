'use strict'
// Run with: npm test   (or node test/itemsense.test.js)
// Covers: itemsense.js — something is said about every item in each version, newer facts only where the version has
// the thing and the player would know it, the renamed loot blocks (seeds from short grass), fuel and reverse recipes.
const path = require('path')
const assert = require('assert')
const s = require(path.join(__dirname, '..', 'itemsense.js'))
const k = require(path.join(__dirname, '..', 'knowledge.js'))
const mcData = require('minecraft-data')

for (const v of ['1.16.5', '1.20.4', '1.21.4', '26.1']) {
  const r = mcData(v)
  const silent = r.itemsArray.map((i) => i.name).filter((n) => !s.about(r, n))
  assert.deepEqual(silent, [], `${v}: nothing said about ${silent.slice(0, 10).join(', ')}`)
}
const old = mcData('1.20.4')
const r = mcData('1.21.4')
const r26 = mcData('26.1')
// Newer facts: only when the version has it.
assert.ok(!s.about(old, 'creaking_heart'), '1.20.4 has no creaking heart')
assert.ok(/creaking/.test(s.about(r, 'creaking_heart')))
assert.equal(s.newerFact(r, 'dried_ghast'), null, '1.21.4 has no dried ghast')
assert.ok(/happy ghast/.test(s.newerFact(r26, 'dried_ghast')))
assert.equal(s.mobFact(r, 'happy_ghast'), null)
assert.ok(/harness/.test(s.mobFact(r26, 'happy_ghast')))
// And only what the player would know: a beginner doesn't know what a crafter does.
assert.ok(/don't know what this is for/.test(s.unfamiliar(r, ['crafter'], { tier: 1 })[0]))
assert.ok(/redstone pulse/.test(s.unfamiliar(r, ['crafter'], { tier: 7 })[0]))
assert.deepEqual(s.unfamiliar(r, ['dirt', 'oak_log', 'stone', 'torch'], { tier: 7 }), [], 'common things go unsaid')
// What it is, fuel, what it makes.
assert.ok(/librarian/.test(s.roleOf(r, 'lectern')))
assert.ok(/falls/.test(s.roleOf(r, 'gravel')))
assert.ok(/light/.test(s.roleOf(r, 'glowstone')))
assert.equal(s.fuelOf('coal'), 8)
assert.equal(s.fuelOf('lava_bucket'), 100)
assert.equal(s.fuelOf('oak_planks'), 1.5)
assert.equal(s.fuelOf('crimson_planks'), 0, 'nether wood does not burn')
assert.ok(s.usedIn(r, 'string').includes('bow'))
assert.ok(s.usedIn(r26, 'iron_ingot').includes('iron_chain'), '26.1 renamed chain')
// Loot tables with old names: seeds come from short grass, never from someone's wheat.
assert.ok(k.lootSources(r, 'wheat_seeds').includes('short_grass'))
assert.ok(!k.lootSources(r, 'wheat_seeds').includes('wheat'))
const { nextAcquireStep } = require(path.join(__dirname, '..', 'acquire.js'))
assert.equal(nextAcquireStep({ item: 'wheat_seeds', count: 4, inv: {}, near: { short_grass: { distance: 3 } }, registry: r, knows: () => true, mobs: [] }).args.blockType, 'short_grass')
console.log('itemsense tests passed')
