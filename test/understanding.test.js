'use strict'
// Run with: npm test   (or node test/understanding.test.js)
// Covers: requests becoming real actions (requests.js), reading what players are doing (activity.js), learning from
// outcomes and from requests that worked (experience.js), and the facts and knowledge a chat reply gets (chatcontext.js).
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.4')
const requests = require(path.join(__dirname, '..', 'requests.js'))
const { Activity, describe, helpPlan } = require(path.join(__dirname, '..', 'activity.js'))
const { Experience } = require(path.join(__dirname, '..', 'experience.js'))
const chatcontext = require(path.join(__dirname, '..', 'chatcontext.js'))

// ---- Requests → actions ----
const plan = (t, ctx = {}) => requests.planFor(t, {}, ctx)
assert.equal(plan('can you build me a small house').name, 'build')
assert.equal(plan('can you build me a small house').first.name, 'planBuilding')
assert.equal(plan('can you build me a small house').first.args.size, 'small')
assert.deepEqual(plan('plant some carrots').args, { crop: 'carrots', size: 9 })
assert.equal(plan('breed the sheep').args.animal, 'sheep')
assert.deepEqual(plan('go to 120 64 -30').args, { x: 120, y: 64, z: -30, range: 2 })
assert.deepEqual(plan('head home', { home: { x: 5, y: 70, z: 9 } }).args, { place: 'home' })
assert.equal(plan('head home', { home: { x: 5, y: 70, z: 9 } }).name, 'goBackTo')
assert.equal(plan('head home'), null, 'no home known: nothing to go back to')
assert.equal(plan('go mine some diamonds').args.ore, 'diamond')
assert.equal(plan('find a village').name, 'explore')
assert.equal(plan('put your stuff away').name, 'storeItems')
assert.equal(plan('show me how to make a furnace').name, 'explainAndShow')
assert.equal(plan('dance for me').args.gesture, 'spin')
assert.equal(plan('what are you doing'), null, 'a question is not a job')
assert.equal(plan('build a house', { tools: new Set(['explore']) }), null, 'only actions it has right now')
// The model's pick for anything else: only real actions it has, never standing around.
assert.deepEqual(requests.checkPick({ action: { name: 'fish', args: { seconds: 30 } }, runs: 2 }, ['fish', 'wait']), { name: 'fish', args: { seconds: 30 }, runs: 2 })
assert.equal(requests.checkPick({ action: { name: 'wait', args: {} } }, ['wait']), null)
assert.equal(requests.checkPick({ action: { name: 'flyAway', args: {} } }, ['fish']), null)
assert.equal(requests.checkPick({ action: null }, ['fish']), null)
assert.ok(/ONE action/.test(requests.pickPrompt('make a pumpkin patch', [{ name: 'plantCrops', params: { crop: 's' }, short: 'farm' }])[0].content))
console.log('requests ok')

// ---- What players are doing ----
let now = 1e6
const act = new Activity({ now: () => now })
const bot = new EventEmitter()
const steve = { type: 'player', username: 'Steve', position: new Vec3(2, 64, 0), heldItem: { name: 'iron_pickaxe' }, crouching: false }
bot.entity = { position: new Vec3(0, 64, 0) }
bot.players = { Steve: { username: 'Steve', entity: steve }, Me: { username: 'Me', entity: bot.entity } }
act.attach(bot)
const blk = (name, x, y, z) => ({ name, position: new Vec3(x, y, z) })
for (let i = 0; i < 5; i++) { bot.emit('entitySwingArm', steve); bot.emit('blockUpdate', blk('stone', 3, 63, i), blk('air', 3, 63, i)); now += 500 }
let a = act.of('Steve')
assert.equal(a.label, 'mining')
assert.equal(a.detail, 'stone')
assert.ok(/mining stone \(5 blocks\), holding iron pickaxe/.test(describe(a)), describe(a))
assert.deepEqual(helpPlan(a).args, { blockType: 'stone', count: 8 })
// Building beats it once more blocks go up than come down.
steve.heldItem = { name: 'oak_planks' }
for (let i = 0; i < 7; i++) { bot.emit('entitySwingArm', steve); bot.emit('blockUpdate', blk('air', 1, 64, i), blk('oak_planks', 1, 64, i)); now += 300 }
a = act.of('Steve')
assert.equal(a.label, 'building')
assert.equal(helpPlan(a).args.blockType, 'log', 'more planks: get logs')
// Old evidence fades; a fight shows at once.
now += 40000
act.onHit('Steve', 'zombie')
assert.equal(act.of('Steve').label, 'fighting')
act.detach()
console.log('activity ok')

// ---- Experience ----
const xp = new Experience({})
const under = Experience.situation({ layout: 'underground (y 12, rock 30 above)', time: 15000, pickTier: 0 })
assert.deepEqual(under, { place: 'underground', time: 'night', tool: 'wooden' })
for (let i = 0; i < 3; i++) xp.note('mineBlock', { blockType: 'iron_ore' }, under, { ok: false, code: 'NO_SUITABLE_TOOL', message: 'needs a stone pickaxe' })
xp.note('mineBlock', { blockType: 'oak_log' }, under, { ok: true })
const adv = xp.advice([{ name: 'mineBlock', args: { blockType: 'iron_ore' } }, { name: 'mineBlock', args: { blockType: 'oak_log' } }], under)
assert.equal(adv.length, 1, 'one try says nothing yet')
assert.ok(/mineBlock iron_ore \(underground, night, wooden pickaxe\): failed 3 of 3 times \(NO_SUITABLE_TOOL/.test(adv[0]), adv[0])
for (let i = 0; i < 4; i++) xp.note('fish', {}, under, { ok: true })
assert.ok(/fish .*worked 4 of 4/.test(xp.advice([{ name: 'fish', args: {} }], under)[0]))
xp.note('wait', {}, under, { ok: true })
assert.ok(!Object.keys(xp.outcomes).some((k) => k.startsWith('wait')), 'standing around teaches nothing')
// Requests it learned: next time straight away; dropped when it stops working.
xp.learnRequest('can you make me a pumpkin patch', { name: 'plantCrops', args: { crop: 'pumpkin' } }, true)
assert.equal(xp.recallRequest('make a pumpkin patch please').name, 'plantCrops')
assert.equal(xp.recallRequest('make me a house'), null, 'not the same request')
xp.learnRequest('make me a pumpkin patch', { name: 'plantCrops' }, false)
xp.learnRequest('make me a pumpkin patch', { name: 'plantCrops' }, false)
xp.learnRequest('make me a pumpkin patch', { name: 'plantCrops' }, false)
assert.equal(xp.recallRequest('make a pumpkin patch'), null, 'failed too often: forgotten')
// New things, once; saved.
assert.ok(xp.firstSight('breeze'))
assert.ok(!xp.firstSight('breeze'))
const again = new Experience(JSON.parse(JSON.stringify(xp)))
assert.ok(!again.firstSight('breeze'))
assert.ok(Object.keys(again.outcomes).length > 0)
console.log('experience ok')

// ---- Chat context ----
assert.deepEqual(chatcontext.mentioned(registry, 'do you have an iron pickaxe?').map((m) => m.name), ['iron_pickaxe'])
assert.deepEqual(chatcontext.mentioned(registry, 'watch out for creepers').map((m) => m.name), ['creeper'])
assert.deepEqual(chatcontext.mentioned(registry, 'yo whats up'), [])
assert.ok(chatcontext.topicLines(registry, 'how do you make a crafter', { tier: 7 }).some((l) => /iron_ingot/.test(l)), 'the recipe')
const facts = chatcontext.factsBlock({
  where: { dim: 'overworld', biome: 'plains', coords: null, layout: 'outdoors' },
  time: { phase: 'day', day: 2 },
  speaker: { name: 'Steve', distance: 6.2, direction: 'east', visible: true, holding: 'iron_pickaxe', activity: 'mining stone' },
  inventory: { oak_log: 12, diamond: 3 },
  doing: { goal: 'get iron tools', step: 'find iron' },
  places: ['home (bed): 40 blocks north'],
  tools: ['mineBlock', 'planBuilding', 'build', 'plantCrops']
})
assert.ok(/don't know your coordinates/.test(facts))
assert.ok(/Steve: 6 blocks east, holding iron pickaxe, mining stone/.test(facts))
assert.ok(/3 diamond/.test(facts) && /home \(bed\): 40 blocks north/.test(facts))
assert.ok(/build houses/.test(facts) && /can't fly/.test(facts))
console.log('chat context ok')
console.log('understanding tests passed')
