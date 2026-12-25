'use strict'

/**
 * Digging like a player: which pattern it picks and why (mining.js), the crawl (pose.js), and the quick start that
 * goes for iron first from the levels that know to (strategy.js, acquire.js, prep.js).
 */

const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const registry = require('prismarine-registry')('1.21.4')
const mining = require('../mining')
const { fits, poseAt, installPose, STAND, CRAWL } = require('../pose')
const knowledge = require('../knowledge')
const strategy = require('../strategy')
const prep = require('../prep')
const requests = require('../requests')
const { newJob, obtainMove, obtainResult, woodBefore } = require('../acquire')
const { survey } = require('../scripts/progress-sim')
const { makeWorld, makeBot } = require('./tools/simbot')

console.log('== what each level knows ==')
{
  assert.ok(mining.knows('staircase', 0) && mining.knows('tunnel', 0))
  assert.ok(!mining.knows('spiral', 0) && mining.knows('spiral', 1))
  assert.ok(!mining.knows('shaft', 1) && mining.knows('shaft', 2) && mining.knows('branch', 2))
  assert.ok(!mining.knows('poke', 3) && mining.knows('poke', 4))
  assert.ok(!mining.knows('crawl', 4) && mining.knows('crawl', 5))
  assert.ok(mining.knows('shaft', 0, ['mine:shaft']), 'shown by someone')
  assert.ok(!mining.knows('nonsense', 7))
  assert.equal(mining.spacing('branch', 2), 2, 'two between: nothing unseen')
  assert.equal(mining.spacing('branch', 4), 3, 'three between: less digging, nearly the same ore')
  console.log('ok')
}

console.log('== the way down ==')
{
  const way = (v) => mining.chooseWay({ depth: 50, rnd: 0.9, ...v })
  assert.equal(way({ tier: 4, depth: 4 }).way, 'staircase', 'a few blocks: no shaft')
  assert.equal(way({ tier: 0 }).way, 'staircase')
  assert.equal(way({ tier: 0, rnd: 0.1 }).way, 'straight', 'a beginner sometimes digs straight down')
  assert.equal(way({ tier: 1, rnd: 0.1 }).way, 'staircase', 'one level up it knows not to')
  assert.ok(/cave|lava/.test(way({ tier: 1 }).not.straight), 'and says why')
  assert.equal(way({ tier: 1, homeNear: 10 }).way, 'spiral', 'by the base: the spiral')
  assert.equal(way({ tier: 4, homeNear: 10 }).way, 'spiral')
  assert.equal(way({ tier: 4, homeNear: 200 }).way, 'shaft', 'far down, away from home: the 2x1 shaft')
  assert.ok(/150/.test(way({ tier: 4 }).not.staircase) && /100/.test(way({ tier: 4 }).not.staircase), 'with the digging counted')
  assert.equal(way({ tier: 4, nether: true }).way, 'staircase', 'no shafts in the Nether')
  assert.equal(way({ tier: 4, loaded: true }).way, 'staircase', 'full pockets: walk out')
  assert.equal(way({ tier: 1 }).way, 'staircase', 'the shaft is not known yet')
  // Asked for.
  assert.equal(way({ tier: 4, want: 'spiral' }).way, 'spiral')
  assert.equal(way({ tier: 4, want: 'straight' }).why, 'asked for')
  const no = way({ tier: 0, want: 'shaft' })
  assert.equal(no.unknown, 'shaft')
  assert.notEqual(no.way, 'shaft', 'it cannot do what it was never shown')
  assert.equal(way({ tier: 0, want: 'shaft', learned: ['mine:shaft'] }).way, 'shaft')
  console.log('ok')
}

console.log('== working the level ==')
{
  const lay = (v) => mining.chooseLayout({ minutes: 4, ...v })
  assert.equal(lay({ tier: 7, ore: 'iron' }).layout, 'poke')
  assert.equal(lay({ tier: 3, ore: 'iron' }).layout, 'tunnel', 'common ore: any tunnel runs into it')
  assert.equal(lay({ tier: 1, ore: 'diamond' }).layout, 'tunnel', 'knows no better')
  assert.equal(lay({ tier: 2, ore: 'diamond' }).layout, 'branch')
  assert.equal(lay({ tier: 2, ore: 'diamond' }).gap, 2)
  assert.equal(lay({ tier: 4, ore: 'diamond' }).layout, 'poke')
  assert.ok(/branch/.test(Object.keys(lay({ tier: 4, ore: 'diamond' }).not).join(' ')))
  assert.equal(lay({ tier: 5, ore: 'diamond' }).layout, 'poke', 'no trapdoor: no crawl')
  assert.ok(/trapdoor/.test(lay({ tier: 5, ore: 'diamond' }).not.crawl))
  assert.equal(lay({ tier: 5, ore: 'diamond', trapdoor: true }).layout, 'crawl')
  assert.equal(lay({ tier: 5, ore: 'diamond', trapdoor: true, minutes: 1 }).layout, 'poke', 'too short a dig')
  assert.equal(lay({ tier: 5, ore: 'diamond', trapdoor: true, canCrawl: false }).layout, 'poke', 'before 1.14')
  assert.equal(lay({ tier: 5, ore: 'iron', trapdoor: true }).layout, 'poke', 'not for a quick trip for iron')
  const asked = lay({ tier: 4, ore: 'diamond', want: 'crawl', trapdoor: true })
  assert.equal(asked.unknown, 'crawl')
  assert.equal(asked.layout, 'poke')
  assert.equal(lay({ tier: 6, ore: 'diamond', want: 'crawl' }).missing, 'no trapdoor')
  assert.equal(lay({ tier: 6, ore: 'diamond', want: 'branch' }).layout, 'branch')
  // Both at once, and the line it reports with.
  const c = mining.choose({ tier: 4, ore: 'diamond', depth: 120, rnd: 0.9, wantWay: 'spiral' })
  assert.deepEqual([c.way, c.layout, c.gap], ['spiral', 'poke', 2])
  const line = mining.describe(c, { depth: 120 })
  assert.ok(/a spiral staircase down \(asked for\), then a corridor with poke holes \(/.test(line), line)
  assert.ok(!/down down/.test(mining.describe(mining.choose({ tier: 0, depth: 40, rnd: 0.1 }), { depth: 40 })))
  assert.ok(!/staircase/.test(mining.describe(c, { depth: 0 })), 'already at the level: only the layout')
  console.log('ok')
}

console.log('== asked for, or explained, in chat ==')
{
  const f = mining.fromText
  assert.deepEqual(f('dig a spiral staircase down to diamonds'), { way: 'spiral' })
  assert.deepEqual(f('do a 2x1 shaft down'), { way: 'shaft' })
  assert.deepEqual(f('just dig straight down'), { way: 'straight' })
  assert.deepEqual(f('make a staircase'), { way: 'staircase' })
  assert.deepEqual(f('branch mine for diamonds'), { layout: 'branch' })
  assert.deepEqual(f('use poke holes'), { layout: 'poke' })
  assert.deepEqual(f('do a 1x1 tunnel with a trapdoor'), { layout: 'crawl' })
  assert.deepEqual(f('crawl mine for debris'), { layout: 'crawl' })
  assert.deepEqual(f('strip mine for iron'), { layout: 'tunnel' })
  assert.deepEqual(f('spiral down then branch mine'), { way: 'spiral', layout: 'branch' })
  assert.deepEqual(f('hello there'), {})
  const l = mining.learnFromText
  assert.equal(l('you stand in the middle of two blocks and mine one side then the other'), 'mine:shaft')
  assert.equal(l('dig a spiral staircase, stairs around a pillar'), 'mine:spiral')
  assert.equal(l('when mining, dig poke holes into the walls'), 'mine:poke')
  assert.equal(l('close a trapdoor on yourself and crawl through a 1x1 tunnel when you mine'), 'mine:crawl')
  assert.equal(l('dig side tunnels every three blocks'), 'mine:branch')
  assert.equal(l('nice weather today'), null)
  assert.equal(l('i like my staircase'), null, 'a word is not an explanation')
  // Requests: with an ore, or the pattern alone.
  const tools = new Set(['stripMine', 'moveToBlock', 'explore'])
  const plan = (t) => { const p = requests.planFor(t, {}, { tools }); return p && [p.name, p.args] }
  assert.deepEqual(plan('mine diamonds with a spiral staircase'), ['stripMine', { ore: 'diamond', minutes: 4, way: 'spiral' }])
  assert.deepEqual(plan('dig a 2x1 shaft down'), ['stripMine', { ore: 'iron', minutes: 4, way: 'shaft' }])
  assert.deepEqual(plan('go branch mining'), ['stripMine', { ore: 'iron', minutes: 4, layout: 'branch' }])
  const tunnel = plan('dig a tunnel to me')
  assert.ok(!tunnel || tunnel[0] !== 'stripMine', 'a tunnel somewhere is not a mine')
  console.log('ok')
}

console.log('== what it can say about digging, by level ==')
{
  for (const n of mining.NOTES) assert.ok(knowledge.FACTS.includes(n), 'in the knowledge it draws on')
  const said = (tier) => knowledge.relevantFacts('2x1 shaft dig down mining crawl trapdoor tunnel spiral staircase poke holes', 12, { tier }).join(' ')
  assert.ok(/staircase is the safe way/.test(said(0)))
  assert.ok(!/2x1 shaft: stand/.test(said(1)) && /2x1 shaft: stand/.test(said(2)))
  assert.ok(!/Poke holes/.test(said(3)) && /Poke holes/.test(said(4)))
  assert.ok(!/trapdoor on the lower half/.test(said(4)) && /trapdoor on the lower half/.test(said(5)))
  assert.ok(mining.digSecondsFor(2) < mining.digSecondsFor(1) && mining.digSecondsFor(1) < mining.digSecondsFor(0) && mining.digSecondsFor(-1) > 5)
  assert.ok(mining.descentSeconds({ way: 'shaft', depth: 40 }) < mining.descentSeconds({ way: 'staircase', depth: 40 }))
  console.log('ok')
}

console.log('== crawling: the body the game gives you in a one-block gap ==')
{
  // A floor at y 63, a 2-high corridor along +z that turns into a 1-high tunnel from z 4 to z 9, open again after.
  const world = makeWorld()
  world.fill(-2, 63, -2, 2, 63, 16, 'stone')
  world.fill(-1, 64, -1, 1, 66, 16, 'stone')
  world.fill(0, 64, 0, 0, 65, 3, 'air')
  world.fill(0, 64, 4, 0, 64, 9, 'air')
  world.fill(0, 64, 10, 0, 65, 14, 'air')
  const bot = Object.assign(makeBot(world, { x: 0.5, y: 64, z: 3.5 }, { yaw: Math.PI }), { registry })
  const em = new EventEmitter()
  bot.on = em.on.bind(em); bot.emit = em.emit.bind(em)
  bot.settle()
  const at = (x, y, z) => new Vec3(x, y, z)
  assert.ok(fits(bot, at(0.5, 64, 3.5), STAND))
  assert.ok(!fits(bot, at(0.5, 64, 4.5), STAND) && fits(bot, at(0.5, 64, 4.5), CRAWL))
  assert.ok(!fits(bot, at(0.5, 64, 3.9), STAND), 'a shoulder under the low roof is enough')
  assert.equal(poseAt(bot, at(0.5, 64, 2.5)), 'stand')
  assert.equal(poseAt(bot, at(0.5, 64, 5.5)), 'crawl')

  const pose = installPose(bot)
  // Standing, the tunnel mouth stops it.
  bot.setControlState('forward', true)
  for (let i = 0; i < 30; i++) { bot.step(); bot.emit('physicsTick') }
  assert.ok(bot.entity.position.z < 3.8 && !pose.crawling(), `1.8 tall does not go into a 1-high hole (z ${bot.entity.position.z.toFixed(2)})`)
  // Something closes over its head (the trapdoor): it drops into a crawl and can go in.
  world.set(0, 65, 3, 'stone')
  for (let i = 0; i < 3; i++) { bot.step(); bot.emit('physicsTick') }
  assert.ok(pose.crawling(), 'no room to stand or crouch: crawling')
  assert.equal(bot.entity.eyeHeight, 0.4)
  assert.equal(bot.physics.playerHeight, CRAWL)
  const z0 = bot.entity.position.z
  for (let i = 0; i < 40; i++) { bot.step(); bot.emit('physicsTick') }
  const speed = (bot.entity.position.z - z0) / 40 * 20
  assert.ok(pose.crawling() && bot.entity.position.z > 4.5, `inside the tunnel (z ${bot.entity.position.z.toFixed(2)})`)
  assert.ok(speed > 0.8 && speed < 2, `at sneaking speed (${speed.toFixed(2)} blocks a second)`)
  // Out the far end: it stands up by itself.
  for (let i = 0; i < 200 && bot.entity.position.z < 11.5; i++) { bot.step(); bot.emit('physicsTick') }
  assert.ok(bot.entity.position.z >= 11.5, `through (z ${bot.entity.position.z.toFixed(2)})`)
  assert.ok(!pose.crawling(), 'room again: up')
  assert.equal(bot.physics.playerHeight, STAND)
  assert.deepEqual([pose.stats.entered, pose.stats.left], [1, 1])
  // Turned off (behavior.crawling false): never.
  const bot2 = Object.assign(makeBot(world, { x: 0.5, y: 64, z: 5.5 }), { registry })
  const em2 = new EventEmitter()
  bot2.on = em2.on.bind(em2); bot2.emit = em2.emit.bind(em2)
  const off = installPose(bot2, { enabled: () => false })
  assert.ok(pose.can() && !off.can())
  bot2.emit('physicsTick')
  assert.ok(!off.crawling())
  console.log('ok')
}

console.log('== iron first, from the levels that know to ==')
{
  const base = { inv: { stone_pickaxe: 1, stone_sword: 1 }, equipped: {}, health: 20, food: 20, time: 3000, dim: 'overworld', layout: 'outdoors', freeSlots: 20 }
  const ids = (v) => strategy.options({ ...base, ...v }).map((o) => o.id)
  // A little hungry (18 of 20), nothing to eat, no bed, a stone pickaxe: what comes first is knowledge.
  const first = (tier) => ids({ tier, food: 18 }).slice(0, 2)
  assert.deepEqual(first(1), ['food', 'bed'], 'a newer player sees to food and a bed first')
  assert.deepEqual(first(2), ['food', 'bed'])
  assert.deepEqual(first(3), ['food', 'iron_pickaxe'], 'knowledge 3: the bed waits')
  for (const tier of [4, 5, 6, 7]) assert.deepEqual(first(tier), ['iron_pickaxe', 'food'], `knowledge ${tier}: iron as soon as the stone pickaxe is in hand`)
  // Real hunger still comes first.
  assert.notEqual(ids({ tier: 5, food: 5, inv: { ...base.inv, bread: 2 } })[0], 'iron_pickaxe')

  // Night, no bed, a pickaxe: someone who has played goes underground and mines; a newer player digs in.
  const night = (v) => strategy.options({ ...base, time: 15000, ...v })[0]
  assert.equal(night({ tier: 4 }).id, 'night_mine')
  assert.deepEqual(night({ tier: 4 }).action, { name: 'stripMine', args: { ore: 'iron', minutes: 4 } })
  assert.equal(night({ tier: 4, inv: { iron_pickaxe: 1 } }).action.args.ore, 'diamond')
  assert.equal(night({ tier: 1 }).id, 'shelter')
  assert.equal(night({ tier: 4, health: 6 }).id, 'shelter', 'hurt: not now')
  assert.equal(night({ tier: 4, inv: { white_bed: 1, stone_pickaxe: 1 } }).id, 'sleep')

  // The kit before the first dig for iron: none, unless it is hungry with nothing to eat.
  const dig = { name: 'stripMine', args: { ore: 'iron' } }
  assert.ok(prep.firstIron(dig, { tier: 4, pickRank: 1 }))
  assert.ok(prep.firstIron({ name: 'obtainItem', args: { itemName: 'iron_pickaxe' } }, { tier: 6, pickRank: 1 }))
  assert.ok(!prep.firstIron(dig, { tier: 3, pickRank: 1 }), 'below Advanced it packs as before')
  assert.ok(!prep.firstIron(dig, { tier: 6, pickRank: 2 }), 'not once it has an iron pickaxe')
  assert.ok(!prep.firstIron({ name: 'stripMine', args: { ore: 'diamond' } }, { tier: 6, pickRank: 1 }))
  assert.deepEqual(prep.missingKit('mine', { tier: 4, inv: {}, quick: true, food: 18 }), [])
  assert.equal(prep.missingKit('mine', { tier: 4, inv: {}, quick: true, food: 8 })[0].item, 'food')
  assert.ok(prep.missingKit('mine', { tier: 4, inv: {}, food: 18 }).length >= 2, 'any other trip underground: food and torches first')
  // A long dig for something rare, at the levels that know the 1x1 tunnel: a trapdoor comes along.
  const packed = { bread: 5, torch: 20, cobblestone: 30 }
  assert.ok(prep.rareDig({ name: 'stripMine', args: { ore: 'diamond' } }) && prep.rareDig({ name: 'obtainItem', args: { itemName: 'diamond_pickaxe' } }))
  assert.ok(!prep.rareDig({ name: 'stripMine', args: { ore: 'iron' } }))
  const wooded = { ...packed, oak_log: 2 }
  assert.equal(prep.missingKit('mine', { tier: 5, inv: { ...packed, birch_planks: 6 }, rare: true })[0].item, 'birch_trapdoor')
  assert.equal(prep.missingKit('mine', { tier: 5, inv: wooded, rare: true })[0].item, 'oak_trapdoor')
  assert.deepEqual(prep.missingKit('mine', { tier: 5, inv: packed, rare: true }), [], 'no wood on it: it does not walk back to the forest for one')
  assert.deepEqual(prep.missingKit('mine', { tier: 5, inv: { ...wooded, spruce_trapdoor: 1 }, rare: true }), [])
  assert.deepEqual(prep.missingKit('mine', { tier: 5, inv: { ...wooded, iron_trapdoor: 1 }, rare: true }).map((k) => k.item), ['oak_trapdoor'], 'an iron one does not open by hand')
  assert.deepEqual(prep.missingKit('mine', { tier: 4, inv: wooded, rare: true }), [], 'Advanced does not know the trick')
  assert.deepEqual(prep.missingKit('mine', { tier: 6, inv: wooded, rare: true, canCrawl: false }), [])
  assert.deepEqual(prep.missingKit('mine', { tier: 6, inv: wooded, rare: false }), [])
  console.log('ok')
}

console.log('== the job for ore: look, wood, a counted dig ==')
{
  const knows = () => true
  const notFound = (o) => { o.pending = { name: 'mineBlock', args: { blockType: 'iron_ore', count: 3 } }; obtainResult(o, o.pending, { ok: false, code: 'NOT_FOUND', message: 'none' }) }
  const move = (o, inv, near, extra) => obtainMove(o, { inv, near, registry, knows, mobs: [], now: 1000, ...extra })
  // A beginner looks for ore showing somewhere before it occurs to them to dig.
  const o0 = newJob('raw_iron', 3, { now: 0 })
  const seen = []
  for (let i = 0; i < 4; i++) { notFound(o0); seen.push(move(o0, { stone_pickaxe: 1 }, {}, { tier: 0 }).step.name) }
  assert.deepEqual(seen, ['explore', 'explore', 'explore', 'stripMine'])
  // Advanced: wood first when it has none and a tree is there, then straight down, and the dig is counted.
  const o4 = newJob('raw_iron', 3, { now: 0 })
  notFound(o4)
  const wood = move(o4, { stone_pickaxe: 1 }, { oak_log: { distance: 6 } }, { tier: 4 })
  assert.deepEqual([wood.step.name, wood.step.args.blockType, wood.step.args.count], ['mineBlock', 'oak_log', 2])
  notFound(o4)
  const dig = move(o4, { stone_pickaxe: 1, oak_log: 2 }, { oak_log: { distance: 6 } }, { tier: 4 })
  assert.deepEqual(dig.step, { name: 'stripMine', args: { ore: 'iron', minutes: 3, count: 3 }, why: 'no iron ore in sight: digging down for some' })
  // With wood in its pockets already: no detour.
  assert.equal(woodBefore({}, { inv: { oak_log: 2 }, near: { oak_log: {} }, tier: 4 }), null)
  assert.equal(woodBefore({}, { inv: { oak_planks: 4, stick: 4, crafting_table: 1 }, near: { oak_log: {} }, tier: 4 }), null)
  // No tree in sight: once, back to the trees it remembers.
  const job = {}
  const back = woodBefore(job, { inv: {}, near: {}, tier: 4, goBack: () => ({ name: 'moveToBlock', args: { x: 1, y: 64, z: 1 } }) })
  assert.equal(back.name, 'moveToBlock')
  assert.equal(woodBefore(job, { inv: {}, near: {}, tier: 4, goBack: () => ({ name: 'moveToBlock', args: {} }) }), null, 'one trip, not a search')
  console.log('ok')
}

console.log('== the planning benchmark: who gets iron when ==')
{
  const at = (tier, biome = 'forest') => survey({ registry, tier, biome, seeds: 12, minutes: 90 }).rows.find((r) => r.name === 'iron pickaxe')
  const k1 = at(1); const k3 = at(3); const k4 = at(4); const k7 = at(7)
  console.log(`  iron pickaxe, forest, median minute: knowledge 1 ${k1.median}, 3 ${k3.median}, 4 ${k4.median}, 7 ${k7.median}`)
  assert.ok(k4.share === 1 && k7.share === 1)
  assert.ok(k4.median <= 10 && k7.median <= 10, 'Advanced and up: inside ten minutes, like a player who knows the game')
  assert.ok(k3.median > k4.median && k1.median > k3.median + 5, 'and the levels stay apart')
  assert.ok(at(4, 'desert').median <= 15, 'even where wood is a walk away')
  console.log('ok')
}

{ // dug into a cave: look round it before digging on; and no trip back up to the trees from down there
  const job = newJob('raw_iron', 3); const knows = () => true
  const c = { inv: { stone_pickaxe: 1 }, near: {}, registry, knows, mobs: [], tier: 5, goBack: (n) => /log/.test(n) ? { name: 'moveToBlock', args: { x: 1, y: 80, z: 1 } } : null }
  const none = { ok: false, code: 'NOT_FOUND', message: 'none' }
  const next = (r) => { const m = obtainMove(job, c); job.pending = m.step; if (r) obtainResult(job, m.step, r(m.step)); return m.step.name }
  const play = (step) => step.name === 'mineBlock' ? none : { ok: true, message: step.name === 'stripMine' ? 'dug 40 blocks; open drops all around, try somewhere else' : 'ok' }
  const went = Array.from({ length: 8 }, () => next(play))
  assert.deepEqual(went, ['mineBlock', 'moveToBlock', 'mineBlock', 'stripMine', 'mineBlock', 'explore', 'mineBlock', 'stripMine'])
}
{ // sheep and trees are not at the bottom of a mine: up first, then look
  const job = newJob('bed'); const knows = () => true
  const down = { inv: { iron_pickaxe: 1 }, near: {}, registry, knows, mobs: [], underground: true, tier: 5 }
  assert.deepEqual(obtainMove(job, down).step.args, { place: 'surface' })
  assert.equal(obtainMove(job, { ...down, underground: false }).step.name, 'explore', 'up there it looks around')
  assert.equal(obtainMove(job, down).step.name, 'goBackTo')
  assert.equal(obtainMove(job, down).step.name, 'explore', 'no way up found twice: it looks down here after all')
  const { upFirst } = require('../acquire')
  const look = (seeks) => upFirst({}, { name: 'explore', args: {}, why: 'x', seeks }, true).name
  for (const n of ['oak_log', 'log', 'sheep', 'white_wool', 'sand', 'sugar_cane', 'a village']) assert.equal(look(n), 'goBackTo', n)
  for (const n of ['iron_ore', 'raw_iron', 'spider', 'skeleton', 'obsidian', 'diamonds', undefined]) assert.equal(look(n), 'explore', String(n))
}
{ // which ores it takes on the way: never one its pickaxe wastes, and a common one only while it has a use for it
  const { takesOre } = require('../understand')
  assert.equal(takesOre('deepslate_diamond_ore', { pickRank: 1 }), false, 'a stone pickaxe would waste it')
  assert.equal(takesOre('deepslate_diamond_ore', { pickRank: 2 }), true)
  assert.equal(takesOre('gold_ore', { pickRank: 1, tier: 0 }), false)
  assert.equal(takesOre('coal_ore', { pickRank: 0, inv: { coal: 11 }, slack: 0.5 }), true)
  assert.equal(takesOre('coal_ore', { pickRank: 0, inv: { coal: 12 }, slack: 0.5 }), false, 'enough coal for a trip after iron')
  assert.equal(takesOre('coal_ore', { pickRank: 0, inv: { coal: 40 }, wanted: true }), true, 'unless coal is what it came for')
  assert.equal(takesOre('coal_ore', { pickRank: 0, inv: { coal: 40 }, tier: 0 }), true, 'a beginner takes them all')
}
{ // an action that is meant to take longer than the general limit says so
  const { ACTIONS } = require('../actions')
  assert.ok(ACTIONS.stripMine.maxMs({ minutes: 3 }) > 180000 && ACTIONS.stripMine.maxMs({}) > 180000)
  assert.ok(ACTIONS.stripMine.maxMs({ minutes: 10 }) >= 600000)
  assert.ok(ACTIONS.stayHidden.maxMs({ maxSeconds: 600 }) > 600000 && ACTIONS.rideTo.maxMs({}) > 600000 && ACTIONS.guidePlayer.maxMs({}) > 600000)
}

console.log('\nAll mining checks passed')
