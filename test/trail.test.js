'use strict'
// Run with: npm test   (or node test/trail.test.js)
// Covers: the way it walked (trail.js): joining up, retracing, the way out, falls, teleports, saving; going back by it
const path = require('path')
const assert = require('assert')
const { Vec3 } = require('vec3')
const { Trail, travel, nextLeg, whereTo, worthIt, openSky, install, MAX_NODES } = require(path.join(__dirname, '..', 'trail.js'))
const { Places } = require(path.join(__dirname, '..', 'places.js'))
const { goals } = require('mineflayer-pathfinder')
const guide = require(path.join(__dirname, '..', 'guide.js'))

const D = 'overworld'
const at = (x, y, z) => ({ x, y, z })
let now = 1e12
/** Walk a line of corners at walking pace, looked at twice a second, a little unsteady like a body is. */
let wob = 0
function walk (t, pts, { sky = true, dim = D, speed = 2.2 } = {}) {
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / speed))
    for (let k = 1; k <= n; k++) {
      now += 500
      const f = k / n
      wob = (wob * 7 + 3) % 11
      const w = (wob - 5) / 18
      t.step(at(a[0] + (b[0] - a[0]) * f + w, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f - w), dim, { sky, now })
    }
  }
}
const near = (p, q, d = 3) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= d

// ---- A walk, then a cave ----
const surface = [[0, 65, 0], [60, 65, 0], [60, 65, 40]]
const cave = [[60, 65, 40], [75, 50, 40], [75, 50, 70], [100, 45, 70]]
const t = new Trail()
walk(t, surface)
walk(t, cave, { sky: false })
const deep = at(100, 45, 70)
{
  const r = t.route(deep, at(0, 65, 0), D)
  assert.ok(r, 'it knows the way back')
  assert.ok(r.length > 160 && r.length < 200, `about as long as the walk there: ${r.length}`)
  // Through the corners it came by, in order, not through the rock.
  for (const c of [[75, 50, 70], [75, 50, 40], [60, 65, 40], [60, 65, 0]]) assert.ok(r.points.some((p) => near(p, at(...c))), `passes ${c}: ${JSON.stringify(r.points)}`)
  assert.ok(near(r.points.at(-1), at(0, 65, 0), 0.1))
  const out = t.wayOut(deep, D)
  assert.ok(near(out.points.at(-1), at(60, 65, 40)), 'out where it went in')
  assert.equal(t.route(at(500, 65, 500), at(0, 65, 0), D), null, 'nowhere near a way it knows')
  assert.equal(t.route(deep, at(0, 65, 0), 'the_nether'), null)
}
// ---- The same way again adds next to nothing; a side branch joins on ----
{
  const n = t.size
  for (let i = 0; i < 10; i++) { walk(t, [...cave].reverse(), { sky: false }); walk(t, [...surface].reverse()); walk(t, surface); walk(t, cave, { sky: false }) }
  assert.ok(t.size <= n + 4, `${n} points, then ${t.size}`)
  walk(t, [[100, 45, 70], [75, 50, 70], [75, 50, 55], [40, 48, 55]], { sky: false }) // off the middle of a stretch
  const r = t.route(at(40, 48, 55), at(0, 65, 0), D)
  assert.ok(r && r.points.some((p) => near(p, at(75, 50, 55), 4)), JSON.stringify(r))
}
// ---- Under the open sky it may cut the corner between two ways; in a cave it may not ----
{
  const a = new Trail()
  walk(a, [[0, 65, 0], [60, 65, 0], [60, 65, 20], [0, 65, 20]])
  assert.ok(a.route(at(0, 65, 20), at(0, 65, 0), D).length < 60)
  const b = new Trail()
  walk(b, [[0, 20, 0], [60, 20, 0], [60, 20, 20], [0, 20, 20]], { sky: false })
  assert.ok(b.route(at(0, 20, 20), at(0, 20, 0), D).length > 130, 'rock in between')
}
// ---- A fall is a one-way street, a teleport is no street at all ----
{
  const f = new Trail()
  walk(f, [[0, 70, 0], [20, 70, 0]])
  f.step(at(21, 64, 0), D, { now: now += 500 })
  f.step(at(21, 55, 0), D, { now: now += 500 })
  walk(f, [[21, 55, 0], [50, 55, 0]], { sky: false })
  const down = f.route(at(0, 70, 0), at(50, 55, 0), D).length
  const up = f.route(at(50, 55, 0), at(0, 70, 0), D).length
  assert.ok(up >= down + 35, `down ${down}, up ${up}`)
  const j = new Trail()
  walk(j, [[0, 65, 0], [30, 65, 0]])
  walk(j, [[400, 65, 400], [430, 65, 400]]) // /tp, a portal, a respawn
  assert.equal(j.route(at(430, 65, 400), at(0, 65, 0), D), null)
}
// ---- Where it was a while ago ----
{
  const w = new Trail()
  now = 2e12
  walk(w, [[0, 65, 0], [100, 65, 0]])
  const then = now
  walk(w, [[100, 65, 0], [100, 65, 300]])
  assert.ok(near(w.whereWas(now - then, now), at(100, 65, 0), 50))
  assert.ok(Math.hypot(w.before(at(100, 65, 300), D).x - 100, w.before(at(100, 65, 300), D).z - 300) >= 32)
}
// ---- Saved and loaded: the same ways, small; a long life stays within its size ----
{
  const again = new Trail(JSON.parse(JSON.stringify(t.toJSON())))
  assert.equal(again.size, t.size)
  assert.equal(again.route(deep, at(0, 65, 0), D).length, t.route(deep, at(0, 65, 0), D).length)
  assert.equal(new Trail({ n: 'broken' }).size, 0)
  const big = new Trail()
  let h = 0; let x = 0; let z = 0; let r = 5
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647 }
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 40000; i++) { if (rnd() < 0.05) h += (rnd() - 0.5) * 2.5; if (Math.hypot(x, z) > 2000) h = Math.atan2(-z, -x); x += Math.cos(h) * 2.2; z += Math.sin(h) * 2.2; big.step(at(x, 65, z), D, { sky: true, now: now += 500 }) }
  const per = Number(process.hrtime.bigint() - t0) / 1e6 / 40000
  assert.ok(big.size <= MAX_NODES + 5, `${big.size} points after five hours`)
  assert.ok(per < 0.5, `${per.toFixed(3)} ms a step`)
  assert.ok(JSON.stringify(big.toJSON()).length < 120000)
  assert.ok(big.route(at(x, 65, z), big.before(at(x, 65, z), D, { away: 200 }), D), 'the last stretch of a long walk is still known')
}
console.log('the trail ok')

// ---- Walking it ----
class ActionError extends Error { constructor (code, m) { super(m); this.code = code } }
const stand = (pos, { roof = true } = {}) => ({
  entity: { position: new Vec3(pos.x, pos.y, pos.z) },
  game: { dimension: D },
  players: {},
  async lookAt () {},
  blockAt: () => (roof ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' })
})
/** A walker that gets where it is sent, unless the way is closed. */
const walker = (bot, log, closed = () => false) => async (ctx, goal) => {
  const to = goal.y !== undefined ? new Vec3(goal.x, goal.y, goal.z) : new Vec3(goal.x, bot.entity.position.y, goal.z)
  log.push(to)
  if (closed(to)) throw new ActionError('NO_PATH', 'no way')
  bot.entity.position = to
}
const helpers = (gotoGoal) => ({ ActionError, gotoGoal, goals, throwIfAborted () {}, argString: (a, k) => String(a[k]), sleep: async () => {} })
;(async () => {
  const places = new Places({}, () => 1)
  places.trail = t
  places.setHome(at(0, 65, 0), D)
  const run = async (args, { from = deep, roof = true, closed } = {}) => {
    const bot = stand(from, { roof })
    const log = []
    const A = {}
    install(A, helpers(walker(bot, log, closed)), {})
    const text = await A.goBackTo.run({ bot, places, dimension: () => D }, args)
    return { text, log, at: bot.entity.position }
  }
  // Home out of the cave: by the corners it came through.
  const home = await run({ place: 'home' })
  assert.match(home.text, /You're at home \(went the way you know\)/)
  assert.ok(home.log.length >= 5 && home.log.some((p) => near(p, at(75, 50, 40), 4)), JSON.stringify(home.log))
  assert.ok(near(home.at, at(0, 65, 0), 3))
  // Just out.
  const out = await run({ place: 'surface' })
  assert.match(out.text, /at the way out/)
  assert.ok(near(out.at, at(60, 65, 40), 3))
  assert.match((await run({ place: 'outside' }, { roof: false })).text, /outside already/)
  // A closed passage: after two goes it heads straight there.
  const blocked = await run({ place: 'home' }, { closed: (p) => near(p, at(75, 50, 70), 5) || near(p, at(75, 50, 55), 6) || near(p, at(75, 50, 40), 6) })
  assert.ok(near(blocked.at, at(0, 65, 0), 3), 'still got there')
  assert.ok(!/way you know/.test(blocked.text) || blocked.log.length > 3)
  // Coordinates, names it doesn't know, and nothing known at all.
  assert.match((await run({ x: 60, y: 65, z: 0 })).text, /at there|You're at/)
  await assert.rejects(run({ place: 'the moon' }), /don't remember a place called "the moon".*You know: home/)
  const lost = whereTo('surface', { places: new Places({}, () => 1), here: deep, dim: D, underground: true })
  assert.equal(lost.error[0], 'NOT_FOUND')
  // Far away over land it never walked: in legs, no single route across half the world.
  const far = await run({ x: 600, y: 65, z: 0 }, { from: at(0, 65, 0), roof: false })
  assert.ok(far.log.length >= 10 && near(far.at, at(600, 65, 0), 3), `${far.log.length} legs`)
  // In a tunnel point by point; in the open further at a time.
  const pts = [at(0, 0, 0), at(10, 0, 0), at(20, 0, 0), at(30, 0, 0), at(40, 0, 0)]
  assert.equal(nextLeg(pts, 0, pts[0]), 2)
  assert.equal(nextLeg(pts.map((p) => ({ ...p, sky: true })), 0, pts[0]), 4)
  // A long way round above ground isn't worth it; below ground it is.
  assert.equal(worthIt({ length: 400 }, at(0, 65, 0), at(100, 65, 0)), false)
  assert.equal(worthIt({ length: 400 }, at(0, 20, 0), at(100, 20, 0), { underground: true }), true)
  assert.equal(openSky(stand(deep, { roof: true })), false)
  assert.equal(openSky(stand(deep, { roof: false })), true)
  { // the bottom of its own shaft isn't outside, though the sky shows at the top of it
    const bot = stand(at(0, 60, 0), { roof: false })
    const rock = (p) => p.y < 64 && !(p.x === 0 && p.z === 0)
    bot.blockAt = (p) => rock(p) ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' }
    assert.equal(openSky(bot), false)
    bot.entity.position = at(0, 63, 0)
    assert.equal(openSky(bot), true, 'one deep: it looks out over the edge')
    bot.entity.position = at(0, 62, 0)
    assert.equal(openSky(bot), false, 'two deep: not out yet')
    const mine = (p) => rock(p) && !(p.z === 0 && p.x > 0 && p.x < 9 && (p.y === 60 || p.y === 61))
    bot.blockAt = (p) => mine(p) ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' }
    bot.entity.position = at(0, 60, 0)
    assert.equal(openSky(bot), false, 'nor with a corridor leading off')
  }
  // travel gives up honestly when nothing works.
  const stuck = stand(at(0, 65, 0))
  await assert.rejects(travel({ bot: stuck }, at(200, 65, 0), { trail: new Trail(), dim: D, helpers: helpers(async () => { throw new ActionError('NO_PATH', 'x') }) }), /Couldn't get any closer than 200/)
  console.log('going back by it ok')

  // ---- Leading someone out: the way it came, waiting for them ----
  const gb = stand(deep)
  gb.players.Steve = { username: 'Steve', entity: { position: new Vec3(99, 45, 70) } }
  const legs = []
  const GA = {}
  guide.install(GA, helpers(async (c, g) => { await walker(gb, legs)(c, g); gb.players.Steve.entity.position = gb.entity.position.offset(-1, 0, 0) }), {})
  assert.match(await GA.guidePlayer.run({ bot: gb, places, dimension: () => D, chat: { send: async () => {} } }, { playerName: 'Steve', place: 'surface' }), /Led Steve to the way out/)
  assert.ok(legs.some((p) => near(p, at(75, 50, 40), 4)), 'through the tunnel')
  console.log('leading someone out ok')
})().catch((err) => { console.error(err); process.exit(1) })
