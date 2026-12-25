'use strict'
// Run with: npm test   (or node test/recall.test.js)
// Covers: who put what where (handiwork.js, landmarks.js, activity.js), and pulling only what matters out of a big
// memory (recall.js): by job, hunger, night, a full bag, a question in chat; its size, its speed; chests used first
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const lib = (f) => require(path.join(__dirname, '..', f))
const recall = lib('recall.js')
const { Places } = lib('places.js')
const { Handiwork } = lib('handiwork.js')
const { ContainerIntel } = lib('containers.js')
const { Activity } = lib('activity.js')
const { newJob, obtainMove, obtainResult } = lib('acquire.js')
const requests = lib('requests.js')
const { review } = lib('commonsense.js')
const chatcontext = lib('chatcontext.js')

const D = 'overworld'
const at = (x, y, z) => ({ x, y, z })
const MIN = 60000

// ---- Work by the same hand, close together, is one piece of work ----
{
  const h = new Handiwork()
  for (let x = 0; x < 7; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 6; z++) if (x % 6 === 0 || z % 5 === 0 || y === 3) h.placed('Sam', y === 3 ? 'spruce_slab' : 'oak_planks', at(x, 64 + y, z), D)
  h.placed('Sam', 'oak_door', at(3, 64, 0), D)
  for (let i = 0; i < 20; i++) h.placed('me', 'cobblestone', at(2, 64 + (i % 2), 12 + i), D)
  h.placed('Alex', 'dirt', at(3, 64, 3), D) // someone else, same spot: their own
  for (let i = 0; i < 40; i++) h.dug('me', 'stone', at(50 + (i >> 1), 12 + (i & 1), 0), D)
  assert.equal(h.works.length, 4)
  assert.equal(h.what(h.find({ who: 'sam' })[0]), 'a house')
  assert.equal(h.what(h.find({ who: 'me', did: 'built' })[0]), 'a path or bridge')
  assert.equal(h.what(h.find({ did: 'dug' })[0]), 'a tunnel')
  assert.ok(!h.notable(h.find({ who: 'Alex' })[0]), 'a block of dirt is not worth bringing up')
  assert.match(h.line(h.find({ who: 'Sam' })[0], 'by the river', '5 min ago'), /^Sam built a house \(\d+ oak planks, 42 spruce slab, 1 oak door\): by the river, 5 min ago$/)
  // Taken apart again: gone from memory.
  for (let i = 0; i < 20; i++) h.gone(at(2, 64 + (i % 2), 12 + i), D, 'cobblestone')
  assert.equal(h.find({ who: 'me', did: 'built' }).length, 0)
  // It doesn't grow without end, and what stands out stays.
  for (let i = 0; i < 400; i++) h.placed('Kim', 'dirt', at(1000 + i * 60, 64, 0), D)
  assert.ok(h.works.length <= 121)
  assert.equal(h.what(h.find({ who: 'sam' })[0]), 'a house')
}

// ---- Whose things: its own, someone's it saw put down, nobody's it knows of ----
const p = new Places({}, () => 1)
{
  p.onPlaced(at(5, 64, 5), 'furnace', 'station', D)
  p.onOthers('Sam', 'chest', at(-80, 64, 0), D)
  p.onOthers('Alex', 'furnace', at(12, 64, 5), D)
  p.landmarks.onThing('red_bed', at(40, 64, 40), D, { by: null })
  p.landmarks.onThing('chest', at(-80, 64, 0), D, { by: null }) // seen again: still Sam's
  p.landmarks.onThing('oak_sign', at(-79, 64, 0), D, { by: null, label: 'Sams mine' })
  assert.equal(p.landmarks.thingAt(at(-80, 64, 0), D).by, 'Sam')
  const where = (q, o) => p.resolve(q, at(0, 64, 0), D, o)?.label
  assert.equal(where("sam's chest"), "Sam's chest")
  assert.equal(where('the furnace'), 'your furnace')
  assert.equal(where('my furnace', { speaker: 'Alex' }), "Alex's furnace")
  assert.equal(where('red bed'), 'a red bed')
  p.onOthers('**.Kim', 'barrel', at(90, 64, 0), D)
  assert.equal(where('the barrel'), "**.Kim's barrel", 'an odd name breaks nothing')
  p.onGone('chest', at(-80, 64, 0), D)
  assert.equal(p.landmarks.thingAt(at(-80, 64, 0), D), null, 'broken: forgotten')
  p.onOthers('Sam', 'chest', at(-80, 64, 0), D)
  // Through a restart.
  const again = new Places(JSON.parse(JSON.stringify(p.toJSON())), () => 1)
  assert.equal(again.landmarks.thingAt(at(-80, 64, 0), D).by, 'Sam')
  assert.equal(again.handiwork.works.length, p.handiwork.works.length)
}

// ---- Watching: a player swings, a block appears, it knows who and where ----
{
  const bot = new EventEmitter()
  const sam = { username: 'Sam', type: 'player', position: new Vec3(2, 64, 0), heldItem: { name: 'oak_planks' } }
  bot.entity = { position: new Vec3(0, 64, 0) }
  bot.players = { Sam: { username: 'Sam', entity: sam } }
  const a = new Activity()
  const seen = []
  a.onWork = (who, did, name, pos) => seen.push(`${who} ${did} ${name} ${pos.x} ${pos.z}`)
  a.attach(bot)
  bot.emit('entitySwingArm', sam)
  bot.emit('blockUpdate', { name: 'air', position: new Vec3(3, 64, 1) }, { name: 'oak_planks', position: new Vec3(3, 64, 1) })
  bot.emit('blockUpdate', { name: 'stone', position: new Vec3(3, 63, 1) }, { name: 'air', position: new Vec3(3, 63, 1) })
  a.detach()
  assert.deepEqual(seen, ['Sam built oak_planks 3 1', 'Sam dug stone 3 1'])
}
console.log('who put what where ok')

// ---- A big memory: a few lines about the moment, quickly ----
let r = 7
const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647 }
const spots = ['oak_log', 'iron_ore', 'coal_ore', 'water', 'sand', 'clay', 'lava', 'bell', 'spawner', 'sugar_cane']
for (let i = 0; i < 200; i++) p.onSeen(spots[i % spots.length], at(rnd() * 800 - 400, 60, rnd() * 800 - 400), D)
for (const n of ['cow', 'sheep', 'pig']) for (let i = 0; i < 4; i++) p.onSeen(n, at(rnd() * 600 - 300, 66, rnd() * 600 - 300), D, { entity: true })
for (let i = 0; i < 100; i++) p.landmarks.onThing('oak_door', at(200 + i, 64, 200), D, { by: null })
for (let x = 0; x < 30; x++) p.onOthers('Sam', x % 5 ? 'oak_planks' : 'glass', at(-90 + (x % 6), 64 + ((x / 6) | 0), 8), D)
p.setHome(at(20, 64, 20), D)
p.onSlept(at(21, 64, 20), D, 3)
p.onPlaced(at(18, 64, 20), 'crafting_table', 'station', D)
p.landmarks.mark('base', 'base', at(300, 64, -80), D, { by: 'Sam' })
p.landmarks.onFallen('Alex', at(100, 30, 100), D, 'a creeper')
const agent = { config: { behavior: { respectPrivateChests: true, owners: [] } } }
const containers = new ContainerIntel(agent, {
  records: {
    '19,64,22': { x: 19, y: 64, z: 22, contents: { iron_ingot: 14, oak_planks: 40, cobblestone: 200 }, placedByMe: true, lastSeen: Date.now() - 15 * MIN, classification: { kind: 'mine', label: 'your chest', reasons: [] } },
    '-80,64,0': { x: -80, y: 64, z: 0, contents: { diamond: 5, iron_ingot: 30 }, lastSeen: Date.now(), classification: { kind: 'private', owner: 'Sam', label: "Sam's private chest", reasons: ['it says so'] } }
  }
})
const v = { places: p, containers, dim: D, me: at(-10, 64, -10), coords: true, inv: {}, free: 20, food: 20, health: 20, phase: 'day' }
const pick = (o) => recall.pick({ ...v, ...o })
{
  const has = (k, re) => assert.ok(k.lines.some((l) => re.test(l)), `${re} in ${JSON.stringify(k.lines)}`)
  const not = (k, re) => assert.ok(!k.lines.some((l) => re.test(l)), `no ${re} in ${JSON.stringify(k.lines)}`)
  const iron = pick({ goal: 'get an iron pickaxe', job: { item: 'iron_pickaxe', step: { name: 'mineBlock', args: { blockType: 'iron_ore' } } } })
  has(iron, /^your chest: 19 64 22, .*holds 14 iron ingot/)
  has(iron, /^iron ore: /)
  not(iron, /private|cows|water|door/)
  const calm = pick({ goal: 'look around' })
  assert.ok(calm.lines.length <= 2, JSON.stringify(calm.lines))
  has(pick({ food: 5 }), /^cows|^sheep|^pigs/)
  not(pick({ food: 20 }), /cows|sheep|pigs/)
  has(pick({ phase: 'night' }), /^home/)
  has(pick({ free: 2 }), /^your chest/)
  has(pick({ options: [{ action: { name: 'mineBlock', args: { blockType: 'oak_log' } } }] }), /^trees/)
  p.onDeath(at(60, 40, 60), D, 'fell')
  has(pick({ goal: 'look around' }), /you died 1 min ago, your things are still there/)
  p.deaths.pop()
  // Within its budget whatever happens at once, and the rest is only names, the same ones each time.
  const busy = pick({ food: 4, phase: 'night', free: 1, goal: 'find iron, wood, sand and a village', job: { item: 'iron_pickaxe' } })
  assert.ok(busy.lines.length <= 5 && busy.lines.join('').length <= 420, `${busy.lines.join('').length} characters`)
  assert.equal(busy.else, calm.else, 'the list of names stays the same')
  assert.match(calm.else, /Sam's base/)
  assert.ok(calm.else.length < 260 && !/door/.test(calm.else), calm.else)
  // A few steps further on the lines read the same: the model doesn't have to read them again.
  assert.deepEqual(pick({ phase: 'night', me: at(-11, 64, -11) }).lines, pick({ phase: 'night' }).lines)
  // Without F3 no coordinates.
  assert.ok(!pick({ phase: 'night', coords: false }).lines.some((l) => /\d+ \d+ \d+/.test(l)))
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 200; i++) pick({ food: 4, phase: 'night' })
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 200
  assert.ok(ms < 8, `${ms.toFixed(2)} ms`)
  console.log(`pulling ${busy.n} memories down to ${busy.lines.length} lines: ${ms.toFixed(2)} ms each`)
}

// ---- Questions in chat ----
{
  const chat = (text, o = {}) => recall.forChat({ ...v, speaker: 'Alex', ...o }, text)
  const wall = chat('who built that?', { me: at(-88, 64, 5), speakerPos: at(-87, 64, 6) })
  assert.ok(wall.some((l) => /^Sam built .*oak planks/.test(l)), JSON.stringify(wall))
  assert.ok(chat("whose chest is this", { me: at(-80, 64, 2), speakerPos: at(-80, 64, 1) }).some((l) => /the chest here: Sam put it there/.test(l)))
  assert.ok(chat('what did sam build?').some((l) => /^Sam built/.test(l)))
  assert.ok(chat('did you put a crafting table anywhere?').some((l) => /you put down: .*crafting table/.test(l)))
  assert.ok(chat('got any iron?').some((l) => /your chest: .*14 iron ingot/.test(l)))
  assert.ok(chat('hey whats up').length <= 1, 'small talk needs no map')
  // Where it has been and the way back.
  const now = Date.now()
  let t = now - 20 * MIN
  for (const [a, b] of [[at(20, 64, 20), at(20, 64, 20)], [at(20, 64, 20), at(20, 64, 160)]]) for (let i = 0; i <= 60; i++) p.trail.step(at(a.x, a.y, a.z + (b.z - a.z) * i / 60), D, { sky: true, now: t += 10000 })
  const been = chat('which way did we come?', { me: at(20, 64, 160), now })
  assert.ok(been.some((l) => /^10 min ago you were /.test(l)), JSON.stringify(been))
  assert.ok(been.some((l) => /you know the way home from here: about 140 blocks/.test(l)), JSON.stringify(been))
  assert.match(chatcontext.factsBlock({ places: ['home: right here'] }), /What you remember that fits: home: right here/)
  assert.ok(recall.lookup(v, 'what sam built').some((l) => /^Sam built/.test(l)))
}

// ---- The `recall` action: once per question ----
;(async () => {
  const A = {}
  class ActionError extends Error { constructor (c, m) { super(m); this.code = c } }
  recall.install(A, { ActionError }, {})
  assert.match(await A.recall.run({ recallView: () => v }, { about: 'chests' }), /You remember: your chest/)
  assert.match(await A.recall.run({ recallView: () => ({ ...v, places: new Places({}), containers: null }) }, { about: 'unicorns' }), /Nothing comes to mind/)
  await assert.rejects(A.recall.run({}, {}), /needs "about"/)
  const again = review({ action: { name: 'recall', args: { about: 'chests' } } }, { recent: [{ action: 'recall', args: { about: 'chests' }, ok: true }] })
  assert.equal(again.code, 'KNOWN')
})().catch((err) => { console.error(err); process.exit(1) })
console.log('pulling out what matters ok')

// ---- What lies in a chest it knows is fetched before more is dug up ----
{
  const registry = require('prismarine-registry')('1.21.4')
  const taken = []
  const chest = (list, tried) => {
    for (const x of list) {
      const hit = containers.holding(x.want, v.me, D, { maxDist: x.far, skip: tried })[0]
      if (hit) { tried.push(`${hit.x},${hit.y},${hit.z}`); taken.push(hit.item); return { name: 'takeItems', args: { itemName: hit.item, count: x.count, x: hit.x, y: hit.y, z: hit.z } } }
    }
    return null
  }
  const o = newJob('iron_pickaxe', 1, { now: 1000 })
  const c = { inv: { stick: 2, crafting_table: 1, stone_pickaxe: 1 }, near: {}, registry, knows: () => true, mobs: [], now: 1000, chest }
  const step = obtainMove(o, c).step
  assert.equal(step.name, 'takeItems')
  assert.equal(step.args.itemName, 'iron_ingot')
  assert.equal(step.args.x, 19, "its own chest, not Sam's private one")
  // The chest turned out empty: no failure counted, and it isn't asked twice.
  obtainResult(o, { name: 'takeItems', args: step.args }, { ok: false, code: 'NOT_FOUND', message: 'empty' })
  assert.equal(o.fails, 0)
  assert.notEqual(obtainMove(o, c).step.name, 'takeItems')
  // "Any log" (the step's word is just "log"): the logs in its chest will do, and so will planks.
  for (const wood of ['oak_log', 'birch_planks']) {
    containers.records['1,64,1'] = { ...at(1, 64, 1), dim: D, contents: { [wood]: 12 }, placedByMe: true, lastSeen: Date.now() }
    const first = obtainMove(newJob('wooden_pickaxe', 1, { now: 1000 }), { ...c, inv: {}, near: {} }).step
    assert.deepEqual([first.name, first.args.itemName], ['takeItems', wood])
    assert.equal(obtainMove(newJob('wooden_pickaxe', 1, { now: 1000 }), { ...c, inv: {}, near: { oak_log: { distance: 12 } } }).step.name, 'mineBlock', 'a tree in sight beats the walk')
    delete containers.records['1,64,1']
  }
  // Nothing in it for this job; a tree right here beats a walk for logs.
  assert.notEqual(obtainMove(newJob('white_wool', 1, { now: 1000 }), { ...c, near: {} }).step.name, 'takeItems')
  // Given away or lent out: stays there.
  containers.records['19,64,22'].use = 'share'
  assert.equal(containers.holding((n) => n === 'iron_ingot', v.me, D).length, 0)
  delete containers.records['19,64,22'].use
  console.log('chests first ok')
}

// ---- A question is not a job (a real small model calls them requests) ----
{
  const slang = require(path.join(__dirname, '..', 'slang.js'))
  const asks = (t) => requests.isQuestion(slang.plain(t))
  for (const t of ['where is your furnace', 'got any iron', 'whose chest is that', 'what have you dug', 'do you know a village', 'yo wya', 'have you got any dias', 'any iron on you', 'did you see any diamonds', 'how many logs do you have', 'are you mining']) assert.equal(asks(t), true, t)
  for (const t of ['can i have some iron', 'can you get me iron', 'got any iron i can have? i need some', 'get me some iron', 'could u bring me wood', 'what if you build a house', 'how about we go mining', 'why dont you come here', 'where are you, come here', 'do you want to follow me', 'show me where your furnace is', 'got any spare iron', 'come here']) assert.equal(asks(t), false, t)
  // The form a reply is written on has only the parts the words could hold.
  const { analysisSchema } = lib('index.js')
  const parts = (t) => ['request', 'rule', 'promise'].filter((k) => k in analysisSchema(slang.plain(t)).properties)
  assert.deepEqual(parts('where is your furnace'), [])
  assert.deepEqual(parts('can you get me some iron'), ['request'])
  assert.deepEqual(parts("don't break my chest"), ['request', 'rule'])
  assert.deepEqual(parts("i'll bring you a diamond"), ['request', 'promise'])
  assert.ok(analysisSchema('hi').required.every((k) => k in analysisSchema('hi').properties))
  console.log('questions ok')
}

// ---- What the question is about is said once ----
{
  const q = new Places({}, () => 1)
  q.onOthers('Alex', 'chest', at(12, 64, 5), D)
  const records = { '12,64,5': { ...at(12, 64, 5), dim: D, contents: { bread: 3 }, lastSeen: Date.now(), classification: { kind: 'unknown', label: 'a chest', reasons: [] } } }
  const containers = new ContainerIntel({ config: { behavior: {} }, bot: { game: { dimension: D } } }, { records })
  const lines = recall.forChat({ places: q, containers, dim: D, me: at(20, 64, 5), coords: true, speaker: 'Sam', speakerPos: at(13, 64, 5) }, 'whose chest is that')
  assert.match(lines[0], /^the chest here: Alex put it there/)
  assert.ok(!lines.slice(1).some((l) => /12 64 5/.test(l)), lines.join(' | '))
  // Nothing it knows of near them: not its own chest far away instead.
  const none = recall.forChat({ places: new Places({}, () => 1), containers, dim: D, me: at(20, 64, 5), coords: true, speaker: 'Sam', speakerPos: at(90, 64, 5) }, 'whose chest is that')
  assert.match(none[0], /^Sam means a chest near them/)
  // What lies in its own chest may be said, as long as it says so.
  containers.records['1,64,1'] = { ...at(1, 64, 1), dim: D, contents: { iron_ingot: 14 }, placedByMe: true, lastSeen: Date.now() }
  const registry = require('minecraft-data')('1.20.4')
  const issues = (t) => chatcontext.groundingIssues(registry, t, { inventory: { oak_log: 9 }, stored: containers.stored(), coords: at(0, 0, 0) })
  assert.deepEqual(issues('yeah got 14 iron ingots in my chest at home'), [])
  assert.deepEqual(issues("that's mine, got 14 iron ingots in it"), [])
  assert.match(issues('got 14 iron ingots')[0], /it's in your chest \(14\)/)
  assert.match(issues('got 64 iron ingots in my chest')[0], /holds 14/)
  assert.match(issues('i got 5 diamonds')[0], /don't carry any diamond/)
  console.log('said once ok')
}

// ---- Asked to go back, or to lead them out ----
{
  const plan = (t, ctx = {}) => requests.planFor(t, {}, { speaker: 'Alex', home: at(1, 2, 3), knows: (q) => /^(village|sams base|the mine|mine)$/.test(q.replace(/'/g, '').replace(/^the /, '')), ...ctx })
  const is = (t, name, args) => { const x = plan(t); assert.ok(x, t); assert.equal(x.name, name, t); assert.deepEqual(x.args, args, t) }
  is('get out of the cave', 'goBackTo', { place: 'surface' })
  is('lead me out of here', 'guidePlayer', { playerName: 'Alex', place: 'surface' })
  is('take us back to the surface pls', 'guidePlayer', { playerName: 'Alex', place: 'surface' })
  is('go back the way you came', 'goBackTo', { place: 'back' })
  is('take me home', 'guidePlayer', { playerName: 'Alex', place: 'home' })
  is('go back to the village', 'goBackTo', { place: 'the village' })
  is('take me to sams base', 'guidePlayer', { playerName: 'Alex', place: 'sams base' })
  assert.equal(plan('go to bed', { knows: () => true })?.name, 'sleepInBed')
  assert.equal(plan('get out of my house')?.name === 'goBackTo', false)
  assert.equal(plan('go to 120 64 -30').name, 'moveToBlock')
  assert.equal(plan('get to work on the farm')?.name === 'goBackTo', false)
  assert.equal(plan('go to the moon'), null)
  assert.equal(plan('get out of the way'), null)
  assert.equal(plan('get out of the boat').name, 'dismount')
  assert.equal(plan('get off').name, 'dismount')
  // Said straight to it: an order, whatever the model made of the line. Said about themselves, or asked: not one.
  const order = (t) => requests.wayOrder(t, { speaker: 'Alex', me: 'TheBestWanderer', home: at(1, 2, 3), knows: (q) => /village/.test(q) })?.args.place
  for (const [t, place] of [['get out of the cave', 'surface'], ['TheBestWanderer, go home', 'home'], ['ok can you go back the way you came', 'back'], ["let's go back to the village", 'the village'], ['take me home pls', 'home'], ['get us out of here', 'surface']]) assert.equal(order(t), place, t)
  for (const t of ['im gonna go home now', 'how do we get out of the cave', 'get out of here', 'get out of the house', 'get out of the way', 'i went back to the village', "don't go home", 'nice', 'go away']) assert.equal(order(t), undefined, t)
  console.log('asked to go back ok')
}
