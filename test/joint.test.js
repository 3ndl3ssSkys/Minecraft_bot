'use strict'

/** Building together (joint.js): what people say, the talk, who gets what, and the steps. No server, no model. */

const assert = require('assert')
const joint = require('../joint')
const building = require('../building')
const { plain } = require('../slang')

const registry = require('prismarine-registry')('1.21.4')
const { Vec3 } = require('vec3')

/** A bot on flat grass, with what it carries. */
function flat (inv = {}, { hill = 0 } = {}) {
  const block = (name) => ({ ...registry.blocksByName[name], name, boundingBox: name === 'air' ? 'empty' : 'block' })
  return {
    username: 'Bot', registry, entity: { position: new Vec3(0.5, 64, 0.5) }, inventory: { items: () => Object.entries(inv).map(([name, count]) => ({ name, count })) },
    blockAt: (p) => block(p.y < 64 + (hill && p.x > 6 ? hill : 0) ? 'grass_block' : 'air')
  }
}
const bot = flat()
const planner = (b = bot) => (idea) => building.planBuilding(b, { ...idea, at: idea.at || { x: 0, y: 64, z: 0 }, complexity: 5 })

// ---- What they say -------------------------------------------------------------------------------------------------
const idea = (l) => joint.read(plain(l))?.idea
assert.strictEqual(idea('lets build a house together').purpose, 'house')
assert.strictEqual(idea('wanna build a tower with me?').word, 'tower')
assert.strictEqual(idea('can you help me build a castle by the lake').place, 'the lake')
assert.ok(idea('lets build something').open && idea('come build with me').open)
assert.strictEqual(idea('we should make a small spruce cabin over there').materials.frame, 'spruce_log')
for (const l of ['build me a house', 'i built a house', 'how do i build a house', 'lets build a base together', 'lets make a sword', 'did you build that house', 'help me build this']) assert.strictEqual(joint.read(plain(l)), null, l)
const ch = (l) => joint.change(plain(l), { talking: true })
assert.deepStrictEqual(ch('9x7'), { dims: [9, 7] })
assert.deepStrictEqual(ch('birch walls and an oak floor'), { materials: { wall: 'birch_planks', floor: 'oak_planks' } })
assert.strictEqual(ch('spruce with a stone roof').materials.roof, 'cobblestone')
assert.deepStrictEqual(ch('no porch'), { porch: false })
assert.strictEqual(ch('its too small').grow, 1)
assert.strictEqual(ch('next to my house').place, 'my house')
assert.strictEqual(ch('actually make it a tower').purpose, 'lookout')
for (const l of ['how are you', 'lol', 'i like it there', 'nice weather']) assert.deepStrictEqual(ch(l), {}, l)
const sp = (l) => joint.split(plain(l))
assert.deepStrictEqual(sp('ill get the wood, you do the stone'), { wood: 'them', stone: 'me' })
assert.deepStrictEqual(sp('ill do the logs you mine the stone'), { wood: 'them', stone: 'me' })
assert.deepStrictEqual(sp('you get everything'), { all: 'me' })
assert.strictEqual(sp('ill bring some food'), null)

// ---- What was agreed ends up in the design -------------------------------------------------------------------------
{
  const d = (o) => planner()({ purpose: 'house', concept: 'cabin', seed: 's', ...o }).plan
  const p = d({ dims: [11, 7], roof: 'flat', porch: false, chimney: false, materials: { wall: 'birch_planks' }, with: ['Kim'] })
  assert.deepStrictEqual([p.size.w, p.size.d, p.roof, p.palette.wall], [11, 7, 'flat', 'birch_planks'])
  assert.ok(!p.extras.length, String(p.extras))
  assert.strictEqual(d({}).size.w, d({}).size.w, 'the same seed is the same house')
  assert.ok(d({ wood: 'acacia' }).palette.wall === 'acacia_planks', 'nobody said which wood: what grows here')
  // It keeps to the wood they settled on, and takes a block of theirs that fits.
  const wall = p.steps.find((s) => s.role === 'wall')
  assert.strictEqual(building.materialFor(p, wall, flat({ oak_planks: 64 })), null)
  assert.ok(building.goodEnough(p, wall, 'oak_planks', registry) && !building.goodEnough(p, wall, 'dirt', registry))
  building.changeMaterial(p, { from: 'birch_planks', to: 'oak_planks' }, registry)
  assert.strictEqual(building.materialFor(p, wall, flat({ oak_planks: 64 })), 'oak_planks')
  const soon = building.soonNeeds(p, 30)
  assert.strictEqual(Object.values(soon).reduce((a, b) => a + b, 0), 30)
  // The logs are still to come: floor and walls first, no roof yet, everything held up by something.
  {
    const q = d({ dims: [7, 7], materials: { frame: 'spruce_log', wall: 'spruce_planks', floor: 'spruce_planks', roof: 'spruce_planks' } })
    const all = q.steps.length
    const n = building.bringForward(q, bot, { spruce_planks: 500 })
    const first = q.steps.slice(0, n).filter((s) => !s.remove)
    assert.ok(n > 40 && q.steps.length === all, `${n} of ${all}`)
    assert.ok(first.some((s) => s.role === 'wall') && !first.some((s) => s.role === 'frame' || s.phase === 'roof'))
    assert.strictEqual(building.bringForward(q, bot, { spruce_planks: 0 }), 0)
  }
  // A beginner's hands: no 13 wide hall.
  assert.ok(building.planBuilding(bot, { purpose: 'house', dims: [13, 13], complexity: 1, seed: 's', at: { x: 0, y: 64, z: 0 } }).plan.size.w <= 7)
}

// ---- The talk --------------------------------------------------------------------------------------------------------
let now = 1e6
const o = (more = {}) => ({ now: (now += 5000), addressed: true, plan: planner(), where: () => null, remaining: () => null, percent: 0, ...more })
{
  const j = new joint.Joint()
  const talk = (l, more) => j.onChat('Kim', plain(l), o(more))
  const a = talk('lets build a house together')
  assert.ok(/house|cabin|cottage/.test(a.say[0]) && /\d+ .*(?:you \w+|start)\?/.test(a.say[1]) && a.say.every((l) => l.length < 90), JSON.stringify(a.say))
  const was = j.plan.size.w * j.plan.size.d
  const b = talk('bigger')
  assert.ok(j.plan.size.w * j.plan.size.d > was && new RegExp(`${j.plan.size.w}x${j.plan.size.d}`).test(b.say[0]), JSON.stringify(b.say))
  assert.ok(/birch/.test(talk('make it out of birch').say[0]))
  assert.ok(/flat roof/.test(talk('with a flat roof pls').say[0]))
  assert.ok(/more than one floor/.test(talk('and two floors').say[0]))
  assert.strictEqual(talk('nice hat'), null, 'small talk is for the model')
  assert.strictEqual(j.onChat('Lee', 'bigger', o()), null, 'only who it is planning with')
  const jobs = talk('ill get the wood')
  assert.ok(/you get the wood/.test(jobs.say), jobs.say)
  const go = talk('ok go')
  assert.ok(go.start && go.plan && j.working)
  assert.strictEqual(j.current.jobs.wood, 'them')
  assert.ok(/Building a house together with Kim; Kim brings the wood/.test(j.line()), j.line())
  assert.ok(/still building with Kim/.test(j.onChat('Lee', plain('lets build a tower together'), o()).say))
  assert.ok(talk('forget the house').stop && !j.current)
}
{ // They leave it open; it can't see the spot; it is put off.
  const j = new joint.Joint()
  assert.ok(/thinking|maybe/.test(j.onChat('Kim', plain('lets build something'), o({ suggest: () => 'workshop' })).say))
  const r = j.onChat('Kim', plain('hmm a tower'), o())
  assert.ok(/tower/.test(r.say[0]), JSON.stringify(r.say))
  j.onChat('Kim', 'no', o())
  assert.strictEqual(j.current, null)
  const far = j.onChat('Kim', plain('lets build a tower by the lake'), o({ plan: () => null, where: () => ({ x: 200, y: 64, z: 0 }) }))
  assert.ok(/see the spot/.test(far.say))
  assert.ok(j.onChat('Kim', 'yeah', o()).start && j.current.state === 'look')
  const v = { now, inv: {}, plan: null, soon: {}, near: 5, online: true, at: 190, site: 0, draw: planner() }
  assert.strictEqual(j.move(v).name, 'moveToBlock')
  const there = j.move({ ...v, at: 3 })
  assert.ok(/this works/.test(there.say[0]) && j.current.state === 'talk')
  assert.ok(j.onChat('Kim', 'go', o()).plan)
}

// ---- The work ---------------------------------------------------------------------------------------------------------
{
  const j = new joint.Joint()
  j.onChat('Kim', plain('lets build a spruce cabin together'), o())
  j.onChat('Kim', plain('ill get the stone, you get the wood'), o())
  assert.strictEqual(j.current.idea.materials.wall, 'spruce_planks', 'who gets the stone is not what it is made of')
  const { plan } = j.onChat('Kim', 'go', o())
  const inv = {}
  const view = (more = {}) => {
    const b = flat(inv)
    return { now, inv, plan, soon: building.soonNeeds(plan), remaining: building.remaining(plan, b), near: 6, online: true, fetching: false, at: 0, site: 4, wood: 'oak', ...more }
  }
  // Foundation: whatever the plan starts with, its share is the wood.
  let m = j.move(view({ soon: { spruce_planks: 40 } }))
  assert.strictEqual(m.obtain.item, 'spruce_planks')
  assert.ok(m.obtain.count >= 40 && m.obtain.count <= 128)
  assert.strictEqual(j.move(view({ soon: { spruce_planks: 40 }, fetching: true })), null, 'on its way')
  inv.spruce_planks = 64
  assert.strictEqual(j.move(view({ soon: { spruce_planks: 40 } })).name, 'build')
  // The stone is theirs: it asks once, does its own share meanwhile, and gets it itself in the end.
  delete inv.spruce_planks
  const stone = { soon: { cobblestone: 20 }, remaining: { counts: { cobblestone: 20, spruce_planks: 90 }, missing: { cobblestone: 20, spruce_planks: 90 } } }
  assert.ok(/Kim got the stone\? need 20 cobble/.test(j.move(view(stone)).say))
  assert.strictEqual(j.move(view({ ...stone, forward: () => 12 })).name, 'build', 'what goes without the stone')
  assert.strictEqual(j.move(view(stone)).obtain.item, 'spruce_planks')
  inv.spruce_planks = 128
  assert.strictEqual(j.move(view(stone)).name, 'wait')
  assert.strictEqual(j.move(view({ ...stone, site: 60 })).name, 'moveToBlock')
  assert.ok(j.received('Kim', 'cobblestone', 8, { cobblestone: 20 }) && !j.received('Kim', 'bread', 3, { cobblestone: 20 }) && !j.received('Lee', 'cobblestone', 8, { cobblestone: 20 }))
  j.current.waiting.since = now - 200000
  assert.ok(/myself|ill grab/.test(j.move(view(stone)).say))
  assert.strictEqual(j.move(view(stone)).obtain.item, 'cobblestone')
  // Nothing to be found, twice: another wood, if they are fine with it.
  delete inv.spruce_planks
  const wood = { soon: { spruce_planks: 40 } }
  j.current.tries = {}
  j.move(view(wood)); j.move(view(wood))
  { const x = j.move(view(wood)); assert.ok(/is oak ok/.test(x.say), JSON.stringify([x, j.current])) }
  assert.strictEqual(j.move(view(wood)).name, 'wait')
  assert.ok(j.onChat('Kim', 'yeah', o()).say)
  assert.deepStrictEqual(j.move(view(wood)).swap, { from: 'spruce_planks', to: 'oak_planks' })
  // No answer and no other wood: it puts it aside, and goes on when they bring some.
  j.move(view({ ...wood, wood: null })); j.move(view({ ...wood, wood: null }))
  assert.ok(/got some Kim/.test(j.move(view({ ...wood, wood: null })).say))
  assert.ok(j.move(view({ ...wood, wood: null, now: now + 61000 })).hold && !j.working)
  assert.ok(j.received('Kim', 'spruce_log', 10, { spruce_planks: 40 }) && j.working)
  assert.ok(/% done/.test(j.onChat('Kim', plain('how much is left?'), o({ percent: 40, remaining: () => building.remaining(plan, bot) })).say))
  j.pause()
  assert.ok(j.onChat('Kim', plain('ok continue'), o()).start)
  // The same over a restart.
  const again = new joint.Joint(JSON.parse(JSON.stringify(j.toJSON())))
  assert.ok(again.working && again.isWith('kim'))
  const end = j.move(view({ plan: null, finished: true }))
  assert.strictEqual(end.done, 'built')
  assert.ok(/You and Kim built a cabin/.test(j.notesFor('Kim')[0]))
}
console.log('joint.test.js: all passed')
