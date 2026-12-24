'use strict'
// Run with: npm test   (or node test/manhunt.test.js)
// Covers: the manhunt: head start only while they're there, lives, how it ends, a restart, and finding them from what
// a player could know (never the exact spot the locator packet carries)
const path = require('path')
const assert = require('assert')
const { Hunt, Locator, compassHeading, leads, searchPoint, geared } = require(path.join(__dirname, '..', 'manhunt.js'))

const MIN = 60000
const T = 1e9
const run = (h, from, ms, o = {}) => { const said = []; let t = from; for (; t < from + ms; t += 1000) said.push(...h.tick({ now: t + 1000, online: true, ...o })); return { said, t } }

{ // the head start runs while they are in the world, and is called out
  const h = new Hunt({}, { rnd: () => 0 })
  assert.match(h.start('Sam', { minutes: 2, now: T })[0], /2 min/)
  assert.equal(h.phase, 'headstart')
  let r = run(h, T, 5 * MIN, { online: false })
  assert.equal(h.phase, 'headstart', 'offline time is not head start')
  assert.equal(h.move({ now: r.t, visible: { id: 1, distance: 3 }, inv: {}, worn: [], health: 20, food: 0 })?.name === 'attackTarget', false, 'nobody gets hunted during the head start')
  r = run(h, r.t, 2 * MIN + 1000)
  assert.equal(h.phase, 'hunting')
  assert.ok(r.said.length >= 2, 'says when time is running out, and when it is up')
  // a restart keeps the hunt; the gap doesn't count
  const again = new Hunt(JSON.parse(JSON.stringify(h.toJSON())))
  assert.ok(again.isTarget('sam'))
  // in sight: at them. out of sight: after them.
  const v = { now: r.t, inv: { iron_sword: 1, cooked_beef: 8 }, worn: [], health: 20, food: 8 }
  assert.equal(h.move({ ...v, visible: { id: 7, distance: 10 } }).name, 'attackTarget')
  assert.equal(h.move({ ...v, visible: null }).name, 'trackPlayer')
  // nothing to fight with yet: gears up first, unless they walk into it
  assert.equal(h.move({ ...v, inv: {}, food: 0, visible: null }), null)
  // it dies: keeps coming. they die: over.
  assert.equal(h.onOwnDeath(r.t).length, 1)
  assert.ok(h.active)
  assert.equal(h.onTargetDeath(r.t).length, 1)
  assert.equal(h.active, false)
  assert.equal(h.history.at(-1).result, 'caught')
}
{ // lives, the dragon, the time limit, dying in the head start
  const start = (o) => { const h = new Hunt({}, { rnd: () => 0 }); h.start('Sam', { minutes: 0, now: T, ...o }); h.tick({ now: T + 100, online: true }); return h }
  let h = start({ lives: 2 })
  h.onOwnDeath(T); assert.ok(h.active)
  h.onOwnDeath(T); assert.equal(h.history.at(-1).result, 'outOfLives')
  h = start({})
  assert.equal(h.onDragonKilled('Alex').length, 0, 'someone else killed it')
  h.onDragonKilled('Sam'); assert.equal(h.history.at(-1).result, 'dragon')
  h = start({ limit: 1 })
  run(h, T + 100, 70000); assert.equal(h.history.at(-1).result, 'time')
  h = new Hunt(); h.start('Sam', { minutes: 5, now: T }); h.onTargetDeath(T + 1000); assert.ok(h.active)
}
{ // the locator bar: a direction and a dot size, never the spot
  const l = new Locator()
  l.on({ operation: 'track', waypoint: { uuid: 'ABC', type: 'vec3i', data: { x: 300, y: 64, z: 0 } } })
  const r = l.read('abc', { x: 0, y: 64, z: 0 })
  assert.deepEqual(r, { x: 1, z: 0, band: 'far', level: null })
  assert.ok(!JSON.stringify(r).includes('300'))
  assert.equal(l.read('abc', { x: 250, y: 64, z: 0 }).band, 'near')
  assert.equal(l.read('abc', { x: 300, y: 20, z: 1 }).level, 'up')
  l.on({ operation: 'untrack', waypoint: { uuid: 'abc' } })
  assert.equal(l.read('abc', { x: 0, y: 64, z: 0 }), null)
}
{ // a hunter's compass: its lodestone, or a "spawn" that keeps moving. An ordinary one tells nothing.
  const me = { x: 0, y: 64, z: 0 }
  const c = { name: 'compass', components: [] }
  assert.equal(compassHeading({ items: [c], spawnMoves: [{ x: 0, z: 100, at: T }], me, now: T }), null)
  assert.deepEqual(compassHeading({ items: [c], spawnMoves: [1, 2, 3].map((i) => ({ x: 0, z: 100 + i, at: T - i })), me, now: T }), { x: 0, z: 1 })
  assert.equal(compassHeading({ items: [], spawnMoves: [1, 2, 3].map((i) => ({ x: 0, z: 100 + i, at: T - i })), me, now: T }), null, 'without a compass in hand')
}
{ // what to go on: seen beats said beats where they live; a place it searched drops out
  const me = { x: 0, y: 64, z: 0 }
  const v = { me, now: T, seen: { pos: { x: 50, y: 64, z: 0 }, at: T - 3000, vel: { x: 5, z: 0 } }, said: { x: -100, z: 0, at: T - 1000 }, base: { x: 0, y: 64, z: 200 } }
  const l = leads(v)
  assert.deepEqual(l.map((x) => x.how), ['seen', 'said', 'base'])
  assert.equal(Math.round(l[0].pos.x), 65, 'they kept running that way')
  assert.deepEqual(leads({ ...v, searched: [{ x: 50, z: 0, at: T }, { x: -100, z: 0, at: T }] }).map((x) => x.how), ['base'])
  assert.equal(leads({ me, now: T }).length, 0)
  const p = [0, 1, 2, 3, 4].map((n) => searchPoint(me, n))
  assert.ok(Math.hypot(p[4].x, p[4].z) > Math.hypot(p[0].x, p[0].z), 'the search widens')
}
assert.equal(geared({ stone_sword: 1, bread: 5 }).ok, true)
assert.equal(geared({ wooden_sword: 1, bread: 5 }).missing, 'a real weapon')
assert.equal(geared({ iron_axe: 1 }).missing, 'food')
console.log('manhunt tests passed')
