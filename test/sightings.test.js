'use strict'
// Run with: npm test   (or node test/sightings.test.js)
// Covers: the mental map of things it has seen (places.js): merging, kinds, forgetting, the way back, prompt lines.
const path = require('path')
const assert = require('assert')
const { Places, kindFor, sightKind, bearing } = require(path.join(__dirname, '..', 'places.js'))

const p = new Places({})
const t0 = Date.now()
p.onSeen('oak_log', { x: 100, y: 70, z: -100 }, 'overworld', { now: t0 })
p.onSeen('birch_log', { x: 110, y: 71, z: -95 }, 'overworld', { now: t0 + 1000 }) // same forest
p.onSeen('iron_ore', { x: 10, y: 58, z: 5 }, 'overworld', { now: t0 })
p.onSeen('cow', { x: -60, y: 64, z: 0 }, 'overworld', { entity: true, now: t0 })
p.onSeen('stone', { x: 1, y: 1, z: 1 }, 'overworld', { now: t0 }) // not worth remembering
p.onSeen('oak_log', { x: 100, y: 70, z: -100 }, 'the_nether', { now: t0 }) // another dimension
assert.equal(p.seen.filter((x) => x.kind === 'trees' && x.dim === 'overworld').length, 1, 'one forest')
assert.equal(p.seen.find((x) => x.kind === 'trees').n, 2)
assert.ok(!p.seen.some((x) => x.kind === 'stone'))
assert.equal(sightKind('deepslate_iron_ore'), 'iron ore')
assert.equal(sightKind('villager', true), 'a village')
assert.equal(kindFor('log'), 'trees')
assert.equal(kindFor('stone_pickaxe'), 'trees') // its sticks and table need wood first
assert.equal(kindFor('raw_iron'), 'iron ore')
assert.equal(kindFor('beef'), 'cows')
assert.equal(bearing({ x: 0, z: 0 }, { x: 0, z: -80 }).dir, 'north')

// The nearest one far enough away to be out of sight; skipped once visited.
const here = { x: 0, y: 64, z: 0 }
const forest = p.nearestSeen('trees', here, 'overworld', { minDist: 40, now: t0 + 5000 })
assert.equal(forest.x, 100)
assert.equal(p.nearestSeen('trees', here, 'overworld', { minDist: 40, skip: ['100,70,-100'], now: t0 }), null)
assert.equal(p.nearestSeen('iron ore', here, 'overworld', { minDist: 40, now: t0 }), null, 'right here: it would be in sight')
// Near enough: walk there. Far: head that way.
assert.deepEqual(p.goBackStep(forest, here).name, 'explore') // 141 blocks: further than loaded chunks
assert.equal(p.goBackStep(forest, here).args.direction, 'north')
assert.equal(p.goBackStep(forest, { x: 60, y: 64, z: -60 }).name, 'moveToBlock')
assert.ok(/trees you saw \d+ blocks north-east/.test(p.goBackStep(forest, here).why))
// Prompt lines: nearest per kind, with how long ago.
const lines = p.rememberedLines(here, 'overworld', t0 + 8 * 60000)
assert.ok(lines.some((l) => /^cows 60 blocks west, 8 min ago$/.test(l)), lines.join(' | '))
assert.ok(lines.some((l) => /^trees 141 blocks north-east/.test(l)))
assert.ok(!lines.some((l) => /iron ore/.test(l)), 'in sight range: not a memory yet')
// Got there and nothing left: forgotten. Old ones fade.
p.forgetSeen(forest)
assert.equal(p.nearestSeen('trees', here, 'overworld', { now: t0 }), null)
assert.equal(p.nearestSeen('cows', here, 'overworld', { now: t0 + 5 * 3600000 }), null, 'hours ago: forgotten')
// Saved and loaded.
const q = new Places(JSON.parse(JSON.stringify(new Places({ seen: [{ kind: 'sand', x: 5, y: 60, z: 300, dim: 'overworld', at: Date.now(), n: 1 }] }))))
assert.equal(q.nearestSeen('sand', here, 'overworld').z, 300)
console.log('sightings tests passed')
