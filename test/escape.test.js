'use strict'
// Run with: npm test   (or node test/escape.test.js)
// Covers: running away along one line (escape.js: away vector, reading the ground, choosing and holding a heading)
// and shutting itself in (hide.js: reading the spot, picking the way, what it knows), plus the menu while hidden.
const path = require('path')
const assert = require('assert')
const { Vec3 } = require('vec3')
const escape = require(path.join(__dirname, '..', 'escape.js'))
const hide = require(path.join(__dirname, '..', 'hide.js'))
const strategy = require(path.join(__dirname, '..', 'strategy.js'))

const B = (name, boundingBox = 'block', extra = {}) => ({ name, boundingBox, diggable: true, ...extra })
const AIR = B('air', 'empty')
const deg = (a) => Math.round(((a * 180 / Math.PI) % 360 + 360) % 360)
const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI

/** A flat world (ground top at y 63, feet at 64) with whatever `special(x, y, z)` puts in it. */
function world (special = () => null) {
  return (p) => {
    const s = special(p.x, p.y, p.z)
    if (s) return s
    if (p.y <= 63) return B(p.y === 63 ? 'grass_block' : 'dirt')
    return AIR
  }
}
const me = { x: 0.5, y: 64, z: 0.5 }

// ---- the push away ---------------------------------------------------------------------------------------------
{
  const a = escape.awayVector(me, [{ x: 6.5, z: 0.5 }])
  assert.ok(a.x < -0.99 && Math.abs(a.z) < 0.01 && a.strength > 0.9, 'one to the east: straight west')
  const b = escape.awayVector(me, [{ x: 6.5, z: 0.5 }, { x: -5.5, z: 0.5 }])
  assert.ok(b.strength < 0.2, 'one on each side: no clear way from the push alone')
  const c = escape.awayVector(me, [{ x: 3.5, z: 0.5 }, { x: 0.5, z: 14.5 }])
  assert.ok(c.x < -0.8, 'the close one counts for more than the far one')
}

// ---- reading the ground ----------------------------------------------------------------------------------------
{
  const flat = escape.readLane(world(), me, 0)
  assert.equal(flat.run, 16)
  assert.equal(flat.water, 0)
  // A lake from x = 5: the lane east is wet for most of its length.
  const lake = world((x, y) => (x >= 5 && y === 63 ? B('water', 'empty') : null))
  const east = escape.readLane(lake, me, 0)
  assert.ok(east.water >= 10 && east.run === 16, `east over the lake: ${JSON.stringify(east)}`)
  // A wall two high at x = 3.
  const wall = world((x, y) => (x === 3 && (y === 64 || y === 65 || y === 66) ? B('stone') : null))
  const w = escape.readLane(wall, me, 0)
  assert.ok(w.wall && w.run <= 2, `a wall stops the lane: ${JSON.stringify(w)}`)
  // A cliff: the ground ends at x = 4.
  const cliff = world((x, y) => (x >= 4 && y > 40 ? AIR : null))
  const c = escape.readLane(cliff, me, 0)
  assert.ok(c.drop && c.run <= 4, `a drop stops the lane: ${JSON.stringify(c)}`)
  // One step up carries on; lava ends it.
  const step = world((x, y) => (x >= 4 && y === 64 ? B('dirt') : null))
  assert.equal(escape.readLane(step, me, 0).run, 16)
  const lava = world((x, y) => (x >= 6 && y === 63 ? B('lava', 'empty') : null))
  assert.ok(escape.readLane(lava, me, 0).lava)
}

// ---- choosing the way ------------------------------------------------------------------------------------------
{
  const flat = world()
  const zombieEast = [{ x: 5.5, z: 0.5 }]
  const pick = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: zombieEast })
  assert.ok(off(pick.angle, Math.PI) < 12, `open ground, one to the east: west (got ${deg(pick.angle)})`)

  // A lake to the west: it goes round it, not into it.
  const lake = world((x, y) => (x <= -4 && y === 63 ? B('water', 'empty') : null))
  const dry = escape.chooseHeading(escape.lanesAround(lake, me), { me, threats: zombieEast })
  assert.ok(dry.lane.water <= 2, `stays dry: ${deg(dry.angle)} with ${dry.lane.water} wet blocks`)
  assert.ok(off(dry.angle, 0) > 60, 'and not toward the zombie')

  // In the water already: the short way to the bank, when that isn't into the monster.
  const pond = world((x, y) => (x >= -3 && x <= 12 && y === 63 ? B('water', 'empty') : null))
  const out = escape.chooseHeading(escape.lanesAround(pond, { x: 0.5, y: 63, z: 0.5 }), { me: { x: 0.5, y: 63, z: 0.5 }, threats: [{ x: 8.5, z: 0.5 }], inWater: true })
  assert.ok(off(out.angle, Math.PI) < 30 && out.lane.firstLand <= 6, `out at the near bank: ${deg(out.angle)}, land in ${out.lane.firstLand}`)

  // Holding the line: the monster drifts sideways, the heading stays exactly the same.
  const first = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: [{ x: 5.5, z: 2.5 }] })
  const again = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: [{ x: 5.5, z: -2.5 }], last: { angle: first.angle, at: 1000 }, now: 3000 })
  assert.equal(again.angle, first.angle, 'a small change in where they are does not turn it')
  assert.ok(again.kept)
  // ...but not when something stands in that lane, or it was too long ago.
  const blocked = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: [{ x: me.x + Math.cos(first.angle) * 5, z: me.z + Math.sin(first.angle) * 5 }], last: { angle: first.angle, at: 1000 }, now: 3000 })
  assert.ok(off(blocked.angle, first.angle) > 60, 'something in the way: another heading')
  const stale = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: [{ x: 0.5, z: 6.5 }], last: { angle: first.angle, at: 1000 }, now: 1000 + escape.KEEP_MS + 1 })
  assert.ok(off(stale.angle, -Math.PI / 2) < 12, 'an old heading is forgotten')
  // A heading that just failed (no route) is not tried again.
  const bad = escape.chooseHeading(escape.lanesAround(flat, me), { me, threats: zombieEast, bad: [Math.PI] })
  assert.ok(off(bad.angle, Math.PI) > 25)
  // Boxed in on every side: nowhere.
  const pit = world((x, y, z) => ((Math.abs(x) === 2 || Math.abs(z) === 2 || Math.abs(x) === 1 || Math.abs(z) === 1) && y >= 64 && y <= 67 && !(x === 0 && z === 0) ? B('stone') : null))
  assert.equal(escape.chooseHeading(escape.lanesAround(pit, me), { me, threats: zombieEast }), null)

  // A whole chase: a zombie following for ten legs. The old retreat turned every time; this one runs a line.
  let pos = { ...me }
  let zombie = { x: 6.5, z: 3.5 }
  let last = null
  let turned = 0
  let now = 0
  const startPos = { ...pos }
  for (let leg = 0; leg < 10; leg++) {
    const p = escape.chooseHeading(escape.lanesAround(flat, pos), { me: pos, threats: [zombie], last, now })
    if (last) turned += off(p.angle, last.angle)
    pos = { x: pos.x + Math.cos(p.angle) * 14, y: 64, z: pos.z + Math.sin(p.angle) * 14 }
    // The zombie closes part of the gap, a little off to one side each time.
    const d = Math.hypot(pos.x - zombie.x, pos.z - zombie.z)
    zombie = { x: zombie.x + (pos.x - zombie.x) / d * 9 + (leg % 2 ? 2 : -2), z: zombie.z + (pos.z - zombie.z) / d * 9 }
    last = { angle: p.angle, at: now }
    now += 3000
  }
  const net = Math.hypot(pos.x - startPos.x, pos.z - startPos.z)
  assert.ok(turned < 45, `it holds its line over a chase (turned ${Math.round(turned)}° in total)`)
  assert.ok(net > 120, `and gets somewhere: ${Math.round(net)} of 140 blocks in a straight line`)

  // Clear: all far, or out of sight and half as far.
  assert.ok(escape.isClear([{ d: 17, seen: true }], 16))
  assert.ok(!escape.isClear([{ d: 12, seen: true }], 16))
  assert.ok(escape.isClear([{ d: 9, seen: false }], 16))
  assert.ok(!escape.isClear([{ d: 6, seen: false }], 16))
}

// ---- hiding: what the spot allows ------------------------------------------------------------------------------
function fakeBot (blockAt, { digMs = 600, logs = [] } = {}) {
  return {
    entity: { position: new Vec3(0.5, 64, 0.5) },
    blockAt: (p) => blockAt(p),
    digTime: (b) => (/stone/.test(b.name) ? digMs * 10 : digMs),
    findBlocks: () => logs
  }
}
{
  // Flat dirt: a hole works, a box works with enough blocks, no wall, no tree.
  const s = hide.survey(fakeBot(world()))
  assert.ok(s.burrow && s.burrow.drops, 'dirt to dig into')
  assert.equal(s.box.needs, 10, 'four sides twice, one to hang the roof on, the roof')
  assert.equal(s.wall, null)
  assert.equal(s.tree, null)

  // A hillside to the east: a niche can be dug into it.
  const hill = world((x, y) => (x >= 1 && y >= 64 && y <= 70 ? B('dirt') : null))
  const sh = hide.survey(fakeBot(hill))
  assert.deepEqual(sh.wall.dir, [1, 0])
  assert.ok(sh.box.needs < 10, 'the hill is one of the walls already')

  // A cave under the feet, or water beside the shaft: no hole here.
  assert.equal(hide.survey(fakeBot(world((x, y, z) => (x === 0 && z === 0 && y === 60 ? AIR : null)))).burrow, null)
  assert.equal(hide.survey(fakeBot(world((x, y, z) => (x === 1 && z === 0 && y === 62 ? B('water', 'empty') : null)))).burrow, null)
  // Standing in water: nothing.
  const wet = hide.survey(fakeBot(world((x, y) => (y === 64 ? B('water', 'empty') : null))))
  assert.deepEqual([wet.burrow, wet.box, wet.wall, wet.tree], [null, null, null, null])

  // A tree four blocks off: trunk five high with leaves over it.
  const tree = world((x, y, z) => {
    if (x === 4 && z === 0 && y >= 64 && y <= 68) return B('oak_log')
    if (Math.abs(x - 4) <= 2 && Math.abs(z) <= 2 && y >= 67 && y <= 69 && !(x === 4 && z === 0 && y <= 68)) return B('oak_leaves')
    return null
  })
  const st = hide.survey(fakeBot(tree, { logs: [new Vec3(4, 64, 0), new Vec3(4, 65, 0), new Vec3(4, 66, 0)] }))
  assert.ok(st.tree && st.tree.height === 5 && st.tree.top.y === 68, JSON.stringify(st.tree))

  // ---- picking the way ----
  const far = [{ name: 'zombie', d: 14, kind: 'melee', speed: 0.8 }]
  assert.equal(hide.choose(s, { level: 0, blocks: 20, threats: far }).method, null, "a beginner hasn't learned any of it")
  assert.equal(hide.choose(s, { level: 0, learned: ['burrow'], blocks: 20, threats: far }).method, 'burrow', 'unless someone told it')
  assert.equal(hide.choose(s, { level: 1, blocks: 0, threats: far }).method, 'burrow', 'dirt underfoot gives it the block for the lid')
  // Rock underfoot and bare hands: digging takes too long, the box is quicker.
  const rock = hide.survey(fakeBot(world((x, y) => (y <= 63 ? B('stone') : null))))
  assert.equal(hide.choose(rock, { level: 1, blocks: 12, threats: far }).method, 'box')
  const none = hide.choose(rock, { level: 1, blocks: 0, threats: far })
  assert.equal(none.method, null)
  assert.match(none.why, /no blocks/)
  // The niche needs level 2, the tree level 3 and no spiders about.
  assert.equal(hide.choose(sh, { level: 1, blocks: 3, threats: far, only: 'wall' }).method, null)
  assert.equal(hide.choose(sh, { level: 2, blocks: 3, threats: far, only: 'wall' }).method, 'wall')
  assert.equal(hide.choose(st, { level: 3, blocks: 10, threats: far, only: 'tree' }).method, 'tree')
  assert.equal(hide.choose(st, { level: 3, blocks: 10, threats: [{ name: 'spider', d: 12, kind: 'melee', speed: 1.15 }], only: 'tree' }).method, null, 'spiders climb')
  // One right on top of it: whatever it starts won't be done in time.
  assert.ok(hide.choose(s, { level: 2, blocks: 20, threats: [{ name: 'zombie', d: 2, kind: 'melee', speed: 0.8 }] }).tight)
  assert.ok(!hide.choose(s, { level: 2, blocks: 20, threats: far }).tight)

  // ---- what it knows, and being told ----
  assert.ok(hide.knows('burrow', 1) && !hide.knows('wall', 1) && hide.knows('tree', 3) && hide.knows('tree', 0, ['tree']))
  assert.equal(hide.learnFromText('just dig down three and put a block over your head'), 'burrow')
  assert.equal(hide.learnFromText('you can box yourself in with dirt'), 'box')
  assert.equal(hide.learnFromText('dig into the hill and close it'), 'wall')
  assert.equal(hide.learnFromText('hide in a tree, zombies cant climb'), 'tree')
  assert.equal(hide.learnFromText('nice weather today'), null)
  assert.match(hide.describe({ method: 'burrow' }), /Nothing can reach you/)

  // Still shut in: the lid is there and it hasn't moved.
  const lid = new Vec3(0, 63, 0)
  const hb = fakeBot(world((x, y, z) => (x === 0 && z === 0 && (y === 62 || y === 61) ? AIR : null)))
  hb.entity.position = new Vec3(0.5, 61, 0.5)
  hb._hidden = { method: 'burrow', since: 0, at: { x: 0, y: 61, z: 0 }, sealed: [{ x: lid.x, y: lid.y, z: lid.z }] }
  assert.ok(hide.stillHidden(hb))
  const open = fakeBot(world((x, y, z) => (x === 0 && z === 0 && (y === 63 || y === 62 || y === 61) ? AIR : null)))
  open.entity.position = new Vec3(0.5, 61, 0.5)
  open._hidden = hb._hidden
  assert.ok(!hide.stillHidden(open), 'the lid is gone')
}

// ---- the menu ---------------------------------------------------------------------------------------------------
{
  const tools = new Set(['retreat', 'hide', 'attackTarget', 'stayHidden', 'comeOut', 'eatFood', 'obtainItem', 'mineBlock', 'shelter', 'sleepInBed'])
  const hidden = strategy.options({ inv: { bread: 2 }, food: 10, time: 15000, tools, hidden: { method: 'burrow', near: 2, armed: false } })
  assert.deepEqual(hidden.map((o) => o.id), ['eat', 'stay', 'come_out'], 'shut in: eat, stay, or come out, and nothing else')
  const quiet = strategy.options({ inv: {}, food: 20, time: 6000, tools, hidden: { method: 'box', near: 0, armed: false } })
  assert.deepEqual(quiet.map((o) => o.id), ['come_out'])
  const night = strategy.options({ inv: {}, food: 20, time: 18000, tools, hidden: { method: 'box', near: 0, armed: false } })
  assert.equal(night[0].id, 'stay', 'night with nothing to fight with: wait for morning')
  // Ran and it didn't help: hiding comes before running again.
  const threat = { verdict: 'flee', list: [{ id: 7, name: 'zombie', hostile: true, danger: 1.4, distance: 5, verdict: 'flee' }] }
  const chased = strategy.options({ inv: {}, food: 20, time: 18000, tools, threat, chased: true, hideWay: 'dig three blocks down and put a block over your head' })
  assert.deepEqual(chased.slice(0, 2).map((o) => o.id), ['hide', 'flee'])
  const fresh = strategy.options({ inv: {}, food: 20, time: 18000, tools, threat })
  assert.equal(fresh[0].id, 'flee')
}

// --- Blocks on the way: spare ones freely, saved ones only in an emergency -----
{
  const scaffold = require(path.join(__dirname, '..', 'scaffold.js'))
  const none = scaffold.policy({ inv: { oak_log: 12 } })
  assert.deepEqual([none.items, none.placeCost], [[], 6], 'nothing to put down: the usual cost, no placing')
  const spare = scaffold.policy({ inv: { dirt: 30, cobblestone: 20, oak_planks: 40 } })
  assert.deepEqual(spare.items.sort(), ['cobblestone', 'dirt'], 'cheap blocks only, never planks')
  assert.ok(spare.placeCost <= 2 && spare.budget === 50, 'a pile of spare blocks: placing beats digging (4)')
  const few = scaffold.policy({ inv: { dirt: 5 } })
  assert.ok(few.placeCost > spare.placeCost && few.placeCost < 6, 'a handful is used with more care')
  // A build is waiting for the cobblestone: the dirt is free, the cobblestone is not.
  const build = scaffold.policy({ inv: { dirt: 8, cobblestone: 40 }, reserved: { cobblestone: 60 } })
  assert.deepEqual([build.items, build.budget], [['dirt'], 8])
  // More than the build needs: only the extra is there to be used.
  const extra = scaffold.policy({ inv: { cobblestone: 64 }, reserved: { cobblestone: 40 } })
  assert.deepEqual([extra.items, extra.budget], [['cobblestone'], 24])
  // Everything spoken for: nothing goes down...
  const saved = scaffold.policy({ inv: { cobblestone: 40 }, reserved: { cobblestone: 60 } })
  assert.deepEqual([saved.items, saved.budget, saved.placeCost], [[], 0, 6])
  // ...until something is after it.
  const hunted = scaffold.policy({ inv: { cobblestone: 40 }, reserved: { cobblestone: 60 }, emergency: true })
  assert.deepEqual([hunted.items, hunted.budget, hunted.placeCost], [['cobblestone'], 40, 1])
  // Onto a planner: kinds, cost and the budget it plans with.
  const m = { scafoldingBlocks: [1, 2], placeCost: 6, countScaffoldingItems: () => 40 }
  scaffold.apply(m, { itemsByName: { dirt: { id: 9 }, cobblestone: { id: 14 } } }, build)
  assert.deepEqual([m.scafoldingBlocks, m.placeCost, m.countScaffoldingItems()], [[9], build.placeCost, 8])
  scaffold.apply(m, { itemsByName: { dirt: { id: 9 }, cobblestone: { id: 14 } } }, hunted)
  assert.deepEqual([m.scafoldingBlocks, m.placeCost, m.countScaffoldingItems()], [[14], 1, 40])
}

console.log('All escape and hiding checks passed')
