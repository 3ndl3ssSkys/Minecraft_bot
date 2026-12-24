'use strict'
// Run with: npm test   (or node test/places.test.js)
// Covers: the mental map — picking up the stations it placed when it leaves, home, deaths
const path = require('path')
const assert = require('assert')
const recall = require('../recall')
const { Places } = require(path.join(__dirname, '..', 'places.js'))

const D = 'overworld'
const at = (x, y, z) => ({ x, y, z })
{
  const pl = new Places({}, () => 1) // always remembers
  pl.onPlaced(at(10, 64, 10), 'crafting_table', 'placed', D)
  pl.onPlaced(at(12, 64, 10), 'furnace', 'placed', D)
  pl.onPlaced(at(30, 64, 30), 'oak_planks', 'build', D) // a build stays
  pl.onPlaced(at(11, 64, 11), 'chest', 'placed', D) // holds things: not picked up automatically
  const here = at(11, 64, 12)
  const there = (p) => ({ crafting_table: 'crafting_table', furnace: 'furnace', chest: 'chest' })[pl.placed.find((x) => x.x === p.x && x.z === p.z)?.name]
  let list = pl.reclaimable(here, D, { blockName: there })
  assert.deepEqual(list.map((p) => p.name), ['crafting_table', 'furnace'])
  // a furnace still cooking stays
  list = pl.reclaimable(here, D, { blockName: there, cooking: (p) => p.name === 'furnace' })
  assert.deepEqual(list.map((p) => p.name), ['crafting_table'])
  // gone (someone broke it): forgotten
  list = pl.reclaimable(here, D, { blockName: (p) => p.name === 'furnace' ? 'air' : there(p) })
  assert.deepEqual(list.map((p) => p.name), ['crafting_table'])
  assert.ok(!pl.placed.some((p) => p.name === 'furnace'))
  // far away already: it left them behind long ago
  assert.equal(pl.reclaimable(at(200, 64, 200), D, { blockName: there }).length, 0)
  // another dimension
  assert.equal(pl.reclaimable(here, 'the_nether', { blockName: there }).length, 0)
  // at home they stay
  pl.onSlept(at(14, 64, 14), D)
  assert.equal(pl.reclaimable(here, D, { blockName: there }).length, 0)
}
{
  // beginners forget theirs
  const pl = new Places({}, () => 0)
  pl.onPlaced(at(0, 64, 0), 'crafting_table', 'placed', D)
  assert.equal(pl.reclaimable(at(1, 64, 1), D, { blockName: () => 'crafting_table' }).length, 0)
}
{
  // leaving: explore, a far walk, following someone far away; not a short walk
  const pl = new Places()
  const here = at(0, 64, 0)
  assert.ok(pl.leaving({ name: 'explore', args: {} }, here))
  assert.ok(pl.leaving({ name: 'moveToBlock', args: { x: 100, y: 64, z: 0 } }, here))
  assert.ok(!pl.leaving({ name: 'moveToBlock', args: { x: 5, y: 64, z: 3 } }, here))
  assert.ok(pl.leaving({ name: 'followPlayer', args: { playerName: 'Steve' } }, here, { players: { Steve: { entity: { position: at(80, 64, 0) } } } }))
  assert.ok(!pl.leaving({ name: 'mineBlock', args: { blockType: 'stone' } }, here))
}
{
  // deaths: a run back for the things, unless they burned
  const pl = new Places()
  pl.onDeath(at(5, 40, 5), D, 'TheBestWanderer was slain by Zombie')
  assert.ok(pl.freshDeath(D))
  assert.equal(pl.freshDeath(D, Date.now() + 5 * 60000), null, 'items despawned')
  pl.onDeath(at(5, 12, 5), D, 'TheBestWanderer tried to swim in lava')
  assert.equal(pl.freshDeath(D), null)
  // the prompt line
  const pl2 = new Places({}, () => 1)
  pl2.onPlaced(at(3, 64, 0), 'crafting_table', 'placed', D)
  const { lines } = recall.pick({ places: pl2, dim: D, me: at(-10, 64, 0), step: 'craft a stone pickaxe' })
  assert.match(lines.join(' | '), /your crafting table: 15 blocks east/)
}
// --- stations: its own and other people's ------------------------------------
{
  const D = 'overworld'
  const at = (x, y, z) => ({ x, y, z })
  // A careless player (never tidies up) still knows where it put its table.
  const pl = new Places({}, () => 0)
  pl.onPlaced(at(10, 64, 0), 'crafting_table', 'placed', D)
  assert.equal(pl.knownStations(['crafting_table'], at(0, 64, 0), D)[0].mine, true, 'its own table is known, whatever its skill')
  assert.equal(pl.reclaimable(at(8, 64, 0), D).length, 0, 'what it forgets is to take it along')
  // Stations it comes across: a village's table, someone's furnace.
  pl.onStation('crafting_table', at(-30, 64, 0), D)
  pl.onStation('furnace', at(-32, 64, 2), D)
  pl.onStation('oak_planks', at(1, 64, 1), D)
  assert.equal(pl.stations.length, 3, 'only blocks you use are stations')
  assert.equal(pl.isMine(at(10, 64, 0), D), true)
  assert.equal(pl.isMine(at(-32, 64, 2), D), false)
  // Nearest first, its own a little ahead of someone else's.
  assert.deepEqual(pl.knownStations(['crafting_table'], at(-8, 64, 0), D).map((e) => e.x), [10, -30])
  assert.deepEqual(pl.knownStations(['crafting_table'], at(-20, 64, 0), D).map((e) => e.x), [-30, 10])
  assert.equal(pl.knownStations(['crafting_table'], at(200, 64, 0), D, { maxDist: 96 }).length, 0)
  assert.equal(pl.knownStations(['crafting_table'], at(0, 64, 0), 'the_nether').length, 0)
  assert.deepEqual(pl.knownStations(['crafting_table'], at(-8, 64, 0), D, { skip: ['10,64,0'] }).map((e) => e.x), [-30])
  // What the prompt says about each.
  const lines = recall.pick({ places: pl, dim: D, me: at(0, 64, 0), step: 'craft a furnace and smelt iron' }).lines.join(' | ')
  assert.match(lines, /your crafting table: 10 blocks east/)
  assert.match(lines, /a furnace \(not yours: free to use when it's empty, leave what's in it\): 30 blocks west/)
  assert.ok(!/crafting table \(not yours/.test(lines), 'one line per kind: the nearest')
  // Its own batch in someone's furnace is its own to collect.
  pl.usingStation(at(-32, 64, 2), D, true)
  assert.equal(pl.isMine(at(-32, 64, 2), D), true)
  pl.usingStation(at(-32, 64, 2), D, false)
  assert.equal(pl.isMine(at(-32, 64, 2), D), false)
  // Gone when it went back: forgotten. And it survives a save.
  pl.forget(at(-30, 64, 0), D)
  assert.deepEqual(pl.knownStations(['crafting_table'], at(-20, 64, 0), D).map((e) => e.x), [10])
  const again = new Places(JSON.parse(JSON.stringify(pl.toJSON())), () => 1)
  assert.equal(again.knownStations(['crafting_table', 'furnace'], at(0, 64, 0), D).length, 2)
  // A tried-and-failed pick-up a moment ago doesn't crash the next look (it did: a shadowed name).
  const tidy = new Places({}, () => 1)
  tidy.onPlaced(at(3, 64, 0), 'crafting_table', 'placed', D)
  tidy.placed[0].triedAt = Date.now()
  assert.equal(tidy.reclaimable(at(0, 64, 0), D, { blockName: () => 'crafting_table' }).length, 0)
}

// --- common sense: don't make a table when one stands nearby -----------------
{
  const commonsense = require(path.join(__dirname, '..', 'commonsense.js'))
  const view = (known) => ({ inventory: { oak_planks: 8 }, items: [], recent: [], wants: () => false, knownStation: () => known })
  const no = commonsense.review({ action: { name: 'craftItem', args: { itemName: 'crafting_table' } } }, view({ distance: 18, mine: true }))
  assert.equal(no?.code, 'KNOW_ONE')
  assert.match(no.message, /your own crafting table 18 blocks away/)
  assert.equal(commonsense.review({ action: { name: 'craftItem', args: { itemName: 'crafting_table' } } }, view({ distance: 90, mine: false })), null, 'far away: make one')
  assert.equal(commonsense.review({ action: { name: 'craftItem', args: { itemName: 'crafting_table' } } }, view(null)), null)
}
console.log('All places checks passed')
