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
// Near enough: one walk. Far: in legs, along the way it knows when it does (trail.js).
assert.deepEqual(p.goBackStep(forest, here).name, 'goBackTo') // 141 blocks: further than loaded chunks
assert.deepEqual(p.goBackStep(forest, here).args, { place: 'trees', x: 100, y: 70, z: -100 })
assert.equal(p.goBackStep(forest, { x: 60, y: 64, z: -60 }).name, 'moveToBlock')
assert.ok(/trees you saw \d+ blocks north-east/.test(p.goBackStep(forest, here).why))
// Prompt lines (recall.js): nearest of a kind, only when the moment asks for it, with how long ago for what moves.
const later = { places: p, dim: 'overworld', me: here, now: t0 + 8 * 60000 }
const { lines, else: also } = require('../recall').pick({ ...later, food: 5, step: 'chop 20 logs, then find iron' })
assert.ok(lines.some((l) => /^cows: 60 blocks west, 8 min ago$/.test(l)), lines.join(' | '))
assert.ok(lines.some((l) => /^trees: 140 blocks north-east/.test(l)), lines.join(' | '))
assert.ok(!lines.some((l) => /iron ore/.test(l)), 'in sight range: not a memory yet')
assert.match(also, /cows.*trees/)
assert.ok(!require('../recall').pick({ ...later, food: 20 }).lines.some((l) => /cows|trees/.test(l)), 'nothing asks for them now')
// Got there and nothing left: forgotten. Old ones fade.
p.forgetSeen(forest)
assert.equal(p.nearestSeen('trees', here, 'overworld', { now: t0 }), null)
assert.equal(p.nearestSeen('cows', here, 'overworld', { now: t0 + 5 * 3600000 }), null, 'hours ago: forgotten')
// Saved and loaded.
const q = new Places(JSON.parse(JSON.stringify(new Places({ seen: [{ kind: 'sand', x: 5, y: 60, z: 300, dim: 'overworld', at: Date.now(), n: 1 }] }))))
assert.equal(q.nearestSeen('sand', here, 'overworld').z, 300)
{ // what it took itself is no longer there to go back for
  const q = new Places()
  q.onSeen('iron_ore', { x: 10, y: 60, z: 10 }, 'overworld', { now: t0 })
  q.onSeen('coal_ore', { x: 12, y: 60, z: 10 }, 'overworld', { now: t0 })
  assert.equal(q.onTaken('iron_ore', { x: 10, y: 60, z: 10 }, 'overworld', () => ({ x: 13, y: 58, z: 11 })), false, 'one more shows: that is what it remembers')
  assert.deepEqual(['x', 'y', 'z'].map((k) => q.nearestSeen('iron ore', { x: 0, y: 60, z: 0 }, 'overworld', { now: t0 })[k]), [13, 58, 11])
  assert.equal(q.onTaken('deepslate_iron_ore', { x: 13, y: 58, z: 11 }, 'overworld', () => null), true)
  assert.equal(q.nearestSeen('iron ore', { x: 0, y: 60, z: 0 }, 'overworld', { now: t0 }), null, 'the last one: forgotten')
  assert.ok(q.nearestSeen('coal', { x: 0, y: 60, z: 0 }, 'overworld', { now: t0 }), 'the coal beside it is not')
  assert.equal(q.onTaken('coal_ore', { x: 200, y: 60, z: 10 }, 'overworld', () => null), false, 'coal far from there says nothing about it')
}
console.log('sightings tests passed')
