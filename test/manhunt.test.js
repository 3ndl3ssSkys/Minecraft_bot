'use strict'
// Run with: npm test   (or node test/manhunt.test.js)
// Covers: the manhunt: head start only while they're there, lives, how it ends, a restart, and finding them from what
// a player could know (never the exact spot the locator packet carries)
const path = require('path')
const assert = require('assert')
const { Hunt, Locator, compassHeading, leads, searchPoint, geared, readTeams, callout } = require(path.join(__dirname, '..', 'manhunt.js'))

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
  assert.equal(h.onTargetDeath('Sam', r.t).length, 1)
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
  h = new Hunt(); h.start('Sam', { minutes: 5, now: T }); h.onTargetDeath('Sam', T + 1000); assert.ok(h.active)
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
{ // several runners and a teammate: each death counts, the last one ends it; the next one is picked up at once
  const h = new Hunt({}, { rnd: () => 0 })
  assert.match(h.start(['Sam', 'Kim'], { minutes: 0, team: ['Alex'], now: T })[0], /Sam and Kim/)
  h.tick({ now: T + 100 })
  assert.ok(h.isTarget('kim') && h.isTarget('Sam') && !h.isTarget('Alex') && h.isMate('alex'))
  assert.equal(h.current.target, 'Sam')
  assert.ok(h.sighted({ x: 1, y: 64, z: 1 }, T, 'Kim'), 'news')
  assert.ok(!h.sighted({ x: 2, y: 64, z: 1 }, T + 500, 'Kim'), 'not again half a second later')
  assert.equal(h.track('Sam').last, null, 'what it knows is kept per runner')
  assert.match(h.onTargetDeath('Sam', T + 1000)[0], /Sam is down, 1 to go/)
  assert.ok(h.active && !h.isTarget('Sam'))
  assert.equal(h.current.target, 'Kim')
  assert.match(h.line(), /hunting Kim .*Already out: Sam.*On your side: Alex/)
  const again = new Hunt(JSON.parse(JSON.stringify(h.toJSON())))
  assert.ok(again.isTarget('Kim') && !again.isTarget('Sam') && again.isMate('Alex'), 'a restart keeps the teams')
  assert.match(h.onTargetDeath('Kim', T + 2000)[0], /all of you/)
  assert.equal(h.history.at(-1).result, 'caught')
  // out of lives with somebody left to finish it
  h.start(['Sam'], { minutes: 0, lives: 1, team: ['Alex'], now: T }); h.tick({ now: T + 100 })
  assert.match(h.onOwnDeath(T)[0], /Alex/)
  // a hunt saved before there were teams
  const old = new Hunt({ current: { target: 'Sam', phase: 'hunting', lives: 0, deaths: 1, headMs: 0, ranMs: 0, huntedMs: 5, lastTick: T } })
  assert.ok(old.isTarget('Sam'))
  assert.match(old.line(), /hunting Sam/)
}
{ // the one who runs
  const h = new Hunt({}, { rnd: () => 0 })
  assert.match(h.start(['Sam', 'Kim'], { minutes: 10, role: 'runner', now: T })[0], /im running/)
  const v = { now: T, me: { x: 0, y: 64, z: 0 }, start: { x: 0, z: 0 }, hunters: [], hit: false, beats: () => false, health: 20 }
  assert.equal(h.flight(v), null, 'first tools, close to where it started')
  let r = run(h, T, 6 * MIN)
  assert.equal(r.said.length, 0, 'it does not count out loud for them')
  const off = h.flight({ ...v, now: r.t })
  assert.deepEqual([off.name, off.args.direction], ['explore', 'north'], 'far away before they start')
  assert.equal(h.flight({ ...v, now: r.t, me: { x: 0, y: 64, z: -40 }, failed: true }).args.direction, 'east', 'another way when that one is blocked')
  assert.equal(h.flight({ ...v, now: r.t, me: { x: 0, y: 64, z: -230 } }), null, 'far enough: it gets on with the game')
  assert.equal(h.flight({ ...v, now: r.t, me: { x: 0, y: 64, z: -230 }, hunters: [{ id: 5, name: 'Sam', distance: 12 }] }), null, 'nobody runs from anyone in the head start')
  r = run(h, r.t, 5 * MIN)
  assert.equal(h.phase, 'hunting')
  const far = { ...v, now: r.t, me: { x: 0, y: 64, z: -230 } }
  assert.equal(h.flight({ ...far, hunters: [{ id: 5, name: 'Sam', distance: 25 }] }).name, 'retreat')
  assert.equal(h.flight({ ...far, hunters: [{ id: 5, name: 'Sam', distance: 5 }], beats: () => true }).name, 'attackTarget', 'one it can beat')
  assert.equal(h.flight({ ...far, hunters: [{ id: 5, name: 'Sam', distance: 5 }, { id: 6, name: 'Kim', distance: 9 }], beats: () => true }).name, 'retreat', 'two of them')
  assert.equal(h.onTargetDeath('Sam', r.t).length, 0, 'hunters come back')
  assert.ok(h.isTarget('Sam'))
  assert.match(h.line(), /Sam and Kim are hunting you.*dragon/)
  const j = new Hunt(JSON.parse(JSON.stringify(h.toJSON())), { rnd: () => 0 })
  assert.match(j.onDragonKilled('Bot', 'Bot', r.t)[0], /i win/)
  assert.match(h.onOwnDeath(r.t)[0], /got me/)
  assert.equal(h.history.at(-1).result, 'caught')
}
{ // who hunts whom, the way people type it
  const names = ['Sam', 'Kim', 'Alex', '.Bedrocker']
  const t = (line, speaker = 'Sam') => { const r = readTeams(line, { speaker, bot: ['Bot'], names }); return r && [r.role, r.foes.join(), r.team.join()] }
  assert.deepEqual(t('hunt me'), ['hunter', 'Sam', ''])
  assert.deepEqual(t("let's do a manhunt, 5 min head start"), ['hunter', 'Sam', ''])
  assert.deepEqual(t('do you want to play manhunt'), ['hunter', 'Sam', ''])
  assert.deepEqual(t('manhunt, me and Kim vs you'), ['hunter', 'Sam,Kim', ''])
  assert.deepEqual(t('manhunt, you and Alex against me and Kim'), ['hunter', 'Sam,Kim', 'Alex'])
  assert.deepEqual(t('manhunt, me and you vs Kim'), ['hunter', 'Kim', 'Sam'])
  assert.deepEqual(t('lets do a manhunt, me and Kim run, you and Alex hunt'), ['hunter', 'Sam,Kim', 'Alex'])
  assert.deepEqual(t('help me hunt Kim'), ['hunter', 'Kim', 'Sam'])
  assert.deepEqual(t("let's hunt Kim and Alex"), ['hunter', 'Kim,Alex', 'Sam'])
  assert.deepEqual(t('hunt Kim with me'), ['hunter', 'Kim', 'Sam'])
  assert.deepEqual(t('can you hunt me and Bedrocker'), ['hunter', 'Sam,.Bedrocker', ''])
  assert.deepEqual(t('can we do a manhunt where you run'), ['runner', 'Sam', ''])
  assert.deepEqual(t('can i hunt you'), ['runner', 'Sam', ''])
  assert.deepEqual(t('manhunt, you run and me and Kim hunt you'), ['runner', 'Sam,Kim', ''])
  assert.deepEqual(t('manhunt, you and Alex run, me and Kim are the hunters'), ['runner', 'Sam,Kim', 'Alex'])
  assert.deepEqual(t('hunt us'), ['hunter', 'Sam,Kim,Alex,.Bedrocker', ''])
}
{ // what a teammate calls out
  const c = (line) => callout(line, ['Sam', 'Kim'])
  assert.equal(c('Sam is at 100 64 -200').who, 'Sam')
  assert.ok(c('Sam is at 100 64 -200').place)
  assert.ok(c('they are in the village').place)
  assert.deepEqual(c('found him').here, true)
  assert.deepEqual(c('Kim is right here'), { who: 'Kim', here: true })
  assert.deepEqual(c('she went north').dir, { x: 0, z: -1 })
  assert.equal(Math.round(c('Kim is running south east').dir.x * 100), 71)
  for (const l of ['where is Sam', 'i lost him', 'did you see Kim', 'he is not here', 'lets get food', 'i am at the village']) assert.equal(c(l), null, l)
}
assert.deepEqual(leads({ me: { x: 0, y: 64, z: 0 }, now: T, told: { x: 50, z: 0, at: T - 5000, by: 'Alex' }, base: { x: 0, y: 64, z: 200 } }).map((x) => x.how), ['told', 'base'])
console.log('manhunt tests passed')
