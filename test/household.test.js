'use strict'
// Run with: npm test   (or node test/household.test.js)
// Covers: what it can spare, signs, offers to live together, and what the menu suggests about all that
const path = require('path')
const assert = require('assert')
const H = require(path.join(__dirname, '..', 'household.js'))
const slang = require(path.join(__dirname, '..', 'slang.js'))
const strategy = require(path.join(__dirname, '..', 'strategy.js'))

{ // gives away what is over, never its best tools or anything precious
  const s = H.surplus({ cobblestone: 200, oak_log: 40, bread: 20, diamond: 30, iron_pickaxe: 1, stone_pickaxe: 2, iron_ingot: 60, dirt: 10 })
  assert.equal(s.share.cobblestone, 136)
  assert.ok(!s.share.diamond && !s.share.iron_pickaxe && !s.borrow.iron_pickaxe)
  assert.equal(s.borrow.stone_pickaxe, 2)
  assert.equal(s.share.iron_ingot, 36)
  assert.deepEqual(H.surplus({}), { share: {}, borrow: {}, total: 0 })
}
for (const use of H.USES) {
  const lines = H.signText(use, 'TheBestWanderer').split('\n')
  assert.ok(lines.length <= 4 && lines.every((l) => l.length <= 15), use)
}
assert.ok(H.wrap('please close the door behind you when you leave thanks').split('\n').every((l) => l.length <= 15))
assert.equal(H.signFor({ birch_log: 4 }), 'birch_sign')

const talk = (t) => H.homeTalk(slang.plain(t))?.kind || null
for (const t of ['you can live with me', 'u can stay at my house', 'wanna be roommates', 'i made you a room']) assert.equal(talk(t), 'room', t)
for (const t of ['lets make a base together', 'we are building a town together, join us', 'join our town']) assert.equal(talk(t), 'group', t)
for (const t of ['move out', 'you cant live here', 'build your own house']) assert.equal(talk(t), 'evict', t)
for (const t of ['my house is over there', 'come here', 'can you live on bread', 'nice house']) assert.equal(talk(t), null, t)

{ // moving in, being thrown out, a restart
  const h = new H.Household()
  h.moveIn('Sam', { x: 10, y: 64, z: 10 }, 'overworld')
  assert.match(h.line(), /Sam's place/)
  h.addChest({ x: 1, y: 64, z: 1 }, 'overworld', 'share')
  const again = new H.Household(JSON.parse(JSON.stringify(h.toJSON())))
  assert.equal(again.chest('share', { x: 5, z: 1 }, 'overworld').distance, 4)
  assert.equal(again.chest('share', { x: 5, z: 1 }, 'the_nether'), null)
  assert.equal(again.leave('Alex'), null)
  assert.equal(again.leave('sam'), 'room')
}
{ // the menu
  const base = { inv: { stone_pickaxe: 1, stone_sword: 1, bread: 20, cobblestone: 200, oak_log: 60 }, tier: 3, health: 20, food: 20, time: 6000, dim: 'overworld', layout: 'outdoors' }
  const ids = (v) => strategy.options(v).map((o) => o.id)
  const wants = (v) => { const out = []; H.options(v, (id, why, name, args) => out.push({ id, name, args })); return out }
  assert.deepEqual(wants(base), [], 'nothing of the sort in its own game')
  const home = { x: 0, y: 64, z: 0, distance: 5 }
  const hh = { sharing: true, share: null, borrow: null, room: null, group: null, sign: 'oak_sign' }
  assert.equal(wants({ ...base, home, household: hh })[0].args.itemName, 'chest')
  assert.equal(wants({ ...base, home, household: hh, inv: { ...base.inv, chest: 1 } })[0].args.itemName, 'oak_sign')
  assert.equal(wants({ ...base, home, household: hh, inv: { ...base.inv, chest: 1, oak_sign: 1 } })[0].name, 'setUpChest')
  assert.equal(wants({ ...base, home, household: { ...hh, share: { distance: 10 } } })[0].name, 'stockChest')
  assert.equal(wants({ ...base, household: hh }).length, 0, 'no chests before it has a home')
  // asked to move in: a bed, then moving in; and no house of its own meanwhile
  const room = { with: 'Sam', settled: false }
  assert.equal(wants({ ...base, household: { ...hh, room } })[0].args.itemName, 'bed')
  assert.equal(wants({ ...base, household: { ...hh, room }, inv: { ...base.inv, white_bed: 1 } })[0].name, 'settleIn')
  assert.ok(!ids({ ...base, household: { ...hh, joined: true } }).includes('base'))
}
console.log('household tests passed')
