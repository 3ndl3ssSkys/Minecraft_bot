'use strict'
// Run with: npm test   (or node test/landmarks.test.js)
// Covers: places by name and by landmark, where people died, what it put where, all surviving a restart
const path = require('path')
const assert = require('assert')
const { Landmarks, placeFromText, dirOf } = require(path.join(__dirname, '..', 'landmarks.js'))
const { Places } = require(path.join(__dirname, '..', 'places.js'))

const D = 'overworld'
const at = (x, y, z) => ({ x, y, z })
assert.equal(dirOf(at(0, 64, 0), at(0, 64, -50)), 'north')
assert.equal(dirOf(at(0, 64, 0), at(50, 64, 0)), 'east')

// What people say about places.
assert.deepEqual(placeFromText('this is my base'), { kind: 'base', name: 'base', owner: 'speaker', where: 'here' })
assert.deepEqual(placeFromText('my base is at 100 64 -20').where, { x: 100, y: 64, z: -20 })
assert.equal(placeFromText('our base is over by the village').owner, 'group')
assert.equal(placeFromText('lets call this place the pit').name, 'pit')
assert.equal(placeFromText('my base is so cool'), null)
assert.equal(placeFromText('i like your base'), null)

{
  const pl = new Places({}, () => 1)
  const lm = pl.landmarks
  pl.setHome(at(0, 64, 0), D)
  lm.onBiome('plains', at(0, 64, 0), D)
  lm.onBiome('dark_forest', at(200, 64, 0), D)
  lm.mark('base', 'base', at(0, 64, -120), D, { by: 'Sam' })
  lm.mark('pit', 'named', at(210, 60, 10), D)
  // in words a player would use
  assert.match(lm.spot(at(0, 64, -60), D), /^about 60 blocks (north of your base|south of Sam's base)/)
  assert.equal(lm.spot(at(205, 64, 5), D), 'right by the pit')
  assert.doesNotMatch(lm.spot(at(0, 64, -60), D), /-60/, 'no coordinates it was not asked for')
  assert.match(lm.spot(at(0, 64, -60), D, { coords: true }), /\(0 64 -60\)$/)
  assert.match(lm.spot(at(5, 20, 5), D), /blocks down/)

  // someone died: remembered by landmark, with who and what of
  lm.onFallen('Sam', at(206, 64, 8), D, 'was slain by Zombie', { how: 'seen' })
  lm.onFallen('Alex', at(0, 64, -100), D, 'fell from a high place', { how: 'near' })
  const here = at(0, 64, 0)
  assert.equal(pl.resolve('where did sam die', here, D).x, 206)
  assert.match(pl.resolve('where did alex die', here, D).label, /roughly/)
  assert.equal(pl.resolve('where did i die', here, D, { speaker: 'Sam' }).x, 206, '"I" is whoever asks')
  const died = require('../recall').lookup({ places: pl, dim: D, me: here }, 'where sam died')
  assert.ok(died.some((l) => /where Sam died/.test(l) && /near the pit/.test(l)), JSON.stringify(died))
  // someone's base, a named place, a kind of land
  assert.match(pl.resolve('sams base', here, D).label, /Sam's base/)
  assert.equal(pl.resolve('my base', here, D, { speaker: 'Sam' }).z, -120)
  assert.equal(pl.resolve('the pit', here, D).x, 210)
  assert.match(pl.resolve('the dark forest', here, D).label, /dark forest/)
  assert.equal(pl.resolve('the pit', here, 'the_nether'), null, 'not in another dimension')
  // what it put down, with what its sign says
  lm.onThing('chest', at(8, 64, 8), D, { label: 'FREE STUFF' })
  assert.match(pl.resolve('your chest', here, D).label, /FREE STUFF/)
  lm.forgetThing(at(8, 64, 8), D)
  assert.equal(pl.resolve('your chest', here, D), null)

  // a restart later
  const again = new Places(JSON.parse(JSON.stringify(pl.toJSON())), () => 1)
  assert.equal(again.resolve('where did sam die', here, D).x, 206)
  assert.equal(again.resolve('the pit', here, D).x, 210)
}
{
  // a base moves with its owner; two places of the same name far apart stay two
  const lm = new Landmarks()
  lm.mark('base', 'base', at(0, 64, 0), D, { by: 'Sam' })
  lm.mark('mine', 'named', at(0, 64, 0), D)
  lm.mark('mine', 'named', at(500, 64, 0), D)
  assert.equal(lm.marks.filter((m) => m.name === 'mine').length, 2)
}
console.log('landmark tests passed')
