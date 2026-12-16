'use strict'

/**
 * Understanding the game while it plays (understand.js): what follows from breaking, placing and using things, what
 * the ground ahead holds, what kind of place this is, what the moment means, what is worth a few steps; what each
 * knowledge level knows of that and how the rest gets learned. And the one-life way of playing (mind.hardcore) in
 * the parts that decide: sizing up creatures, reading a fight, the checklist, the way down, the kit.
 */

const assert = require('assert')
const u = require('../understand')
const threat = require('../threat')
const fightjudge = require('../fightjudge')
const strategy = require('../strategy')
const mining = require('../mining')
const prep = require('../prep')
const habits = require('../habits')
const observe = require('../observe')
const chatcontext = require('../chatcontext')
const registry = require('prismarine-registry')('1.21.4')

const ids = (list) => list.map((i) => i.id)
const one = (list, id) => list.find((i) => i.id === id)
/** A flat stone floor at y 63 (feet at y 64) with whatever cells on top of it. */
const floor = (cells = {}, opts = {}) => {
  const base = {}
  for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) for (let y = 58; y <= 63; y++) base[`${x},${y},${z}`] = 'stone'
  return u.fakeWorld({ ...base, ...cells }, opts)
}
const me = { x: 0.5, y: 64, z: 0.5 }

console.log('== what follows from breaking a block ==')
{
  // The block it stands on, with a cave and lava under it.
  const cells = {}
  for (let y = 52; y <= 62; y++) cells[`0,${y},0`] = 'air'
  cells['0,51,0'] = 'lava'
  let w = floor(cells)
  let r = u.ifBroken(w, { x: 0, y: 63, z: 0 }, { me, health: 20 })
  assert.strictEqual(one(r, 'dig_down')?.level, 'deadly', 'digging out its own floor over a lava drop')
  assert.ok(/lava/.test(one(r, 'dig_down').text))
  // Solid rock under it: nothing to say.
  assert.ok(!one(u.ifBroken(floor(), { x: 0, y: 63, z: 0 }, { me }), 'dig_down'))
  // A short drop onto stone is only a note or nothing; a long one is bad or deadly by health.
  const deep = {}
  for (let y = 40; y <= 62; y++) deep[`0,${y},0`] = 'air'
  r = u.ifBroken(u.fakeWorld({ ...deep, '0,63,0': 'stone', '0,39,0': 'stone' }), { x: 0, y: 63, z: 0 }, { me, health: 20 })
  assert.strictEqual(one(r, 'dig_down')?.level, 'deadly', 'a 23-block fall kills')

  // Lava behind the block next to it, where it would pour over its feet.
  w = floor({ '2,64,0': 'stone', '3,64,0': 'lava', '2,65,0': 'air' })
  r = u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, realistic: false })
  assert.strictEqual(one(r, 'lava_flow')?.level, 'deadly')
  assert.ok(one(r, 'lava_flow').fix, 'and what to do instead')
  // With realistic sight, lava sealed in rock isn't known about... unless it can be heard.
  const sealed = floor({ '2,64,0': 'stone', '3,64,0': 'lava', '3,65,0': 'stone', '3,63,0': 'stone', '4,64,0': 'stone', '3,64,1': 'stone', '3,64,-1': 'stone' })
  assert.ok(!one(u.ifBroken(sealed, { x: 2, y: 64, z: 0 }, { me, realistic: true, hears: false }), 'lava_flow'), 'hidden lava is not known')
  assert.ok(one(u.ifBroken(sealed, { x: 2, y: 64, z: 0 }, { me, realistic: true, hears: true }), 'lava_flow'), 'but it can be heard')
  // Lava straight above always drips.
  w = floor({ '0,66,0': 'stone', '0,67,0': 'lava' })
  assert.ok(one(u.ifBroken(w, { x: 0, y: 66, z: 0 }, { me, realistic: true }), 'lava_flow'))

  // Gravel overhead.
  w = floor({ '0,66,0': 'stone', '0,67,0': 'gravel', '0,68,0': 'gravel' })
  assert.strictEqual(one(u.ifBroken(w, { x: 0, y: 66, z: 0 }, { me }), 'gravity')?.level, 'bad')
  // What stands on it comes down with it.
  w = floor({ '2,64,0': 'stone', '2,65,0': 'torch' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me }), 'support'))
  // The wrong tool, a block that drops nothing, a portal frame.
  w = floor({ '2,64,0': 'diamond_ore' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => false, needs: () => 'iron pickaxe' }), 'wrong_tool'))
  assert.ok(!one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => true }), 'wrong_tool'))
  w = floor({ '2,64,0': 'spawner' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => true }), 'no_drop'))
  w = floor({ '2,64,0': 'obsidian', '2,65,0': 'nether_portal' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => true }), 'portal_frame'))
  // Things that answer back.
  w = floor({ '2,64,0': 'bee_nest' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => true }), 'bees'))
  w = floor({ '2,64,0': 'nether_gold_ore' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, dim: 'the_nether', harvest: () => true, near: (m) => (m === 'piglin' ? 2 : 0) }), 'piglin_gold'))
  w = floor({ '2,64,0': 'deepslate' })
  assert.ok(one(u.ifBroken(w, { x: 2, y: 64, z: 0 }, { me, harvest: () => true, shriekers: 1 }), 'sculk'))
  console.log('ok')
}

console.log('== what follows from placing and using ==')
{
  const w = floor()
  assert.strictEqual(one(u.ifPlaced(w, { x: 1, y: 64, z: 0 }, 'water_bucket', { me, dim: 'the_nether' }), 'water_nether')?.level, 'bad')
  assert.strictEqual(one(u.ifPlaced(w, { x: 0, y: 64, z: 0 }, 'lava_bucket', { me }), 'lava_self')?.level, 'deadly')
  assert.ok(!one(u.ifPlaced(w, { x: 5, y: 64, z: 5 }, 'lava_bucket', { me }), 'lava_self'), 'far enough is fine')
  assert.ok(one(u.ifPlaced(u.fakeWorld({ '1,63,0': 'air' }), { x: 1, y: 64, z: 0 }, 'sand', { me }), 'gravity'), 'sand with nothing under it falls')
  assert.ok(one(u.ifPlaced(w, { x: 1, y: 64, z: 0 }, 'oak_sapling', { me }), 'wont_grow'), 'a sapling on stone')
  assert.ok(!one(u.ifPlaced(floor({ '1,63,0': 'grass_block' }), { x: 1, y: 64, z: 0 }, 'oak_sapling', { me }), 'wont_grow'))

  assert.strictEqual(one(u.ifUsed({ sleep: true }, { dim: 'the_nether' }), 'bed_explodes')?.level, 'deadly')
  assert.strictEqual(one(u.ifUsed({ sleep: true }, { dim: 'the_end' }), 'bed_explodes')?.level, 'deadly')
  assert.ok(!one(u.ifUsed({ sleep: true }, { dim: 'overworld', time: 14000 }), 'bed_explodes'))
  assert.ok(one(u.ifUsed({ sleep: true }, { dim: 'overworld', time: 6000 }), 'bed_day'))
  assert.ok(one(u.ifUsed({ block: 'respawn_anchor' }, { dim: 'overworld' }), 'anchor_explodes'))
  assert.ok(one(u.ifUsed({ item: 'rotten_flesh' }, {}), 'eat_rotten_flesh'))
  assert.strictEqual(one(u.ifUsed({ mob: 'iron_golem' }, {}), 'hit_iron_golem')?.level, 'deadly')
  assert.ok(one(u.ifUsed({ mob: 'zombified_piglin' }, {}), 'hit_zombified_piglin'))
  assert.ok(!u.ifUsed({ mob: 'zombie' }, {}).length, 'a zombie is just a zombie')
  assert.strictEqual(one(u.ifUsed({ item: 'ender_pearl' }, { health: 4 }), 'pearl')?.level, 'deadly')
  console.log('ok')
}

console.log('== the ground it is about to walk on ==')
{
  const edge = {}
  for (let y = 50; y <= 63; y++) edge[`2,${y},0`] = 'air'
  edge['2,49,0'] = 'lava'
  let r = u.standing(floor(edge), { x: 2, y: 64, z: 0 }, { health: 20 })
  assert.strictEqual(one(r, 'drop')?.level, 'deadly', 'a drop into lava')
  r = u.standing(floor({ '2,64,0': 'sweet_berry_bush' }), { x: 2, y: 64, z: 0 }, {})
  assert.ok(one(r, 'berry_bush'))
  r = u.standing(floor({ '2,63,0': 'magma_block' }), { x: 2, y: 64, z: 0 }, {})
  assert.ok(one(r, 'magma'))
  assert.ok(!one(u.standing(floor({ '2,63,0': 'magma_block' }), { x: 2, y: 64, z: 0 }, { sneaking: true }), 'magma'), 'sneaking over magma is fine')
  r = u.standing(floor({ '2,64,0': 'stone_pressure_plate', '2,62,0': 'tnt' }), { x: 2, y: 64, z: 0 }, {})
  assert.strictEqual(one(r, 'plate_tnt')?.level, 'deadly', 'the desert temple trap')
  r = u.standing(floor({ '2,64,0': 'powder_snow' }), { x: 2, y: 64, z: 0 }, {})
  assert.ok(one(r, 'powder_snow'))
  assert.ok(!u.standing(floor(), { x: 2, y: 64, z: 0 }, {}).some((i) => i.level !== 'note'), 'plain floor: nothing')
  assert.strictEqual(u.fallDamage(3), 0)
  assert.strictEqual(u.fallDamage(10), 7)
  assert.ok(u.fallDamage(10, 'hay_block') < 3)
  console.log('ok')
}

console.log('== what kind of place this is ==')
{
  const kinds = (counts, x) => u.readScene(counts, x).map((s) => s.kind)
  assert.strictEqual(kinds({ spawner: 1, mossy_cobblestone: 9, chest: 1 }, { underground: true })[0], 'dungeon')
  assert.strictEqual(kinds({ rail: 12, oak_fence: 20, oak_planks: 30, cobweb: 6 }, { underground: true })[0], 'mineshaft')
  assert.strictEqual(kinds({ end_portal_frame: 12, spawner: 1 }, { underground: true })[0], 'portal_room')
  assert.strictEqual(kinds({ nether_bricks: 80, nether_brick_fence: 14 }, { dim: 'the_nether' })[0], 'fortress')
  assert.strictEqual(kinds({ sculk: 40, sculk_shrieker: 2, sculk_sensor: 3 }, { underground: true, biome: 'deep_dark' })[0], 'ancient_city')
  assert.ok(kinds({ bell: 1, white_bed: 3, oak_door: 4, composter: 1 }, { mobs: { villager: 3 } }).includes('village'))
  assert.ok(kinds({}, { dim: 'the_nether', biome: 'soul_sand_valley' }).includes('soul_valley'))
  assert.ok(kinds({ lava: 14 }, { underground: true }).includes('lava_pool'))
  assert.ok(kinds({ crafting_table: 1, furnace: 1, chest: 2, torch: 5 }, {}).includes('base'), "someone's base")
  assert.ok(!kinds({ crafting_table: 1, furnace: 1, chest: 2, torch: 5 }, { own: true }).includes('base'), 'not its own')
  assert.deepStrictEqual(kinds({}, {}), [])
  // The look-around only needs the telling blocks, never bulk rock.
  const names = registry.blocksArray.map((b) => b.name).filter((n) => u.SCENE_BLOCKS.test(n))
  assert.ok(names.length > 100 && names.length < 300, `telling blocks: ${names.length}`)
  assert.ok(!names.some((n) => /^(stone|deepslate|netherrack|dirt|sand|cobblestone|end_stone)$|_ore$/.test(n)))
  // Every scene says something and has something to follow from it.
  for (const s of u.SCENES) assert.ok(s.text && Array.isArray(s.so) && typeof s.need === 'function', s.kind)
  console.log('ok')
}

console.log('== what the moment means ==')
{
  const c = (v) => ids(u.conditions(v))
  assert.ok(c({ time: 12200, dim: 'overworld', outdoors: true }).includes('sunset'))
  assert.ok(c({ time: 15000, dim: 'overworld', outdoors: true }).includes('night'))
  assert.ok(!c({ time: 6000, dim: 'overworld', outdoors: true }).some((x) => /sunset|night/.test(x)))
  assert.ok(c({ time: 6000, thundering: true, raining: true, dim: 'overworld', outdoors: true }).includes('thunder'))
  assert.ok(c({ y: -55, dim: 'overworld', underground: true }).includes('deep'))
  assert.ok(c({ food: 0, health: 6 }).includes('starving'))
  assert.ok(c({ food: 5 }).includes('no_sprint'))
  assert.ok(c({ food: 12, health: 10 }).includes('no_regen'))
  assert.ok(c({ effects: ['poison'] }).includes('effect_poison'))
  assert.ok(c({ tool: { name: 'stone_pickaxe', uses: 5 } }).includes('tool_worn'))
  assert.ok(c({ dim: 'the_nether', y: 40 }).includes('nether'))
  assert.ok(c({ dim: 'the_end' }).includes('end'))
  console.log('ok')
}

console.log('== what is worth a few steps ==')
{
  const blocks = {
    iron_ore: { count: 3, nearest: { x: 4, y: 64, z: 0 }, distance: 4, visible: true },
    diamond_ore: { count: 2, nearest: { x: 5, y: 63, z: 1 }, distance: 5, visible: true },
    coal_ore: { count: 5, nearest: { x: 30, y: 64, z: 0 }, distance: 30, visible: true },
    oak_log: { count: 9, nearest: { x: 2, y: 64, z: 0 }, distance: 2, visible: true }
  }
  let r = u.chances({ blocks, inv: {}, pickRank: 1, freeSlots: 20, tier: 2, me })
  assert.deepStrictEqual(r.map((x) => x.action.args.blockType), ['iron_ore'], 'stone pickaxe: iron yes, diamonds no, far coal no, logs never')
  assert.strictEqual(r[0].action.name, 'mineBlock')
  r = u.chances({ blocks, inv: {}, pickRank: 2, freeSlots: 20, tier: 2, me })
  assert.strictEqual(r[0].action.args.blockType, 'diamond_ore', 'diamonds first with an iron pickaxe')
  assert.strictEqual(u.chances({ blocks, inv: {}, pickRank: 2, freeSlots: 0, tier: 2, me }).length, 0, 'full pockets')
  assert.ok(!u.chances({ blocks, inv: { raw_iron: 64, iron_ingot: 20 }, pickRank: 1, freeSlots: 9, tier: 2, me }).length, 'plenty of iron already')
  assert.ok(!u.chances({ blocks: { iron_ore: { ...blocks.iron_ore, visible: false } }, inv: {}, pickRank: 1, freeSlots: 9, tier: 2, me }).length, 'only what it sees')
  console.log('ok')
}

console.log('== the mind that keeps going ==')
{
  let clock = 1000
  const said = []
  const mk = (tier, careful = false, learned = new Set()) => new u.Mind({ tier: () => tier, careful: () => careful, learned, say: (t) => said.push(t), now: () => clock })
  // Walking toward a pit it can see: the thought comes before the step.
  const pit = {}
  for (let y = 40; y <= 63; y++) pit[`2,${y},0`] = 'air'
  const w = floor(pit)
  let m = mk(2)
  let fresh = m.observe({ world: w, me, heading: { x: 1, z: 0 }, health: 20, dim: 'overworld' })
  assert.ok(fresh.some((t) => t.kind === 'danger' && /drop/.test(t.text)), 'the drop ahead')
  assert.ok(m.reading().some((l) => /drop/.test(l)))
  // Said once, not on every tick.
  clock += 500
  assert.strictEqual(m.observe({ world: w, me, heading: { x: 1, z: 0 }, health: 20, dim: 'overworld' }).length, 0)
  // A wall in the way hides what is behind it.
  m = mk(2)
  fresh = m.observe({ world: floor({ ...pit, '1,64,0': 'stone', '1,65,0': 'stone' }), me, heading: { x: 1, z: 0 }, health: 20, dim: 'overworld' })
  assert.ok(!fresh.some((t) => /drop/.test(t.text)))

  // A place: named by those who know it, a puzzle to those who don't, and what follows comes one thought at a time.
  m = mk(3)
  const scene = { counts: { spawner: 1, mossy_cobblestone: 8, chest: 1 }, underground: true, biome: 'plains', mobs: {}, own: false }
  fresh = m.observe({ world: floor(), me, health: 20, dim: 'overworld', scene, cell: 'a' })
  assert.ok(fresh.some((t) => t.kind === 'place' && /monster room/i.test(t.text)), 'a dungeon, by name')
  const before = m.stream.length
  clock += 2000
  m.observe({ world: floor(), me, health: 20, dim: 'overworld', scene, cell: 'a' })
  assert.ok(m.stream.length > before, 'the next thing that follows from it')
  assert.ok(m.reading().some((l) => /this is/.test(l)))
  const beginner = mk(0)
  fresh = beginner.observe({ world: floor(), me, health: 20, dim: 'overworld', scene: { counts: { end_portal_frame: 12 }, underground: true, mobs: {} }, cell: 'a' })
  assert.ok(fresh.some((t) => t.kind === 'place') && !fresh.some((t) => /end portal|stronghold/i.test(t.text)), 'a beginner sees something built, and no more')

  // The last look before a dig: everyone stops at deadly, only the careful stop at bad.
  const gravel = floor({ '0,66,0': 'stone', '0,67,0': 'gravel', '0,68,0': 'gravel' })
  assert.strictEqual(mk(3).beforeDig(gravel, { x: 0, y: 66, z: 0 }, { me }).stop, false)
  assert.strictEqual(mk(3, true).beforeDig(gravel, { x: 0, y: 66, z: 0 }, { me }).stop, true, 'careful: gravel overhead stops it')
  const lava = floor({ '2,64,0': 'stone', '3,64,0': 'lava', '2,65,0': 'air' })
  const look = mk(2).beforeDig(lava, { x: 2, y: 64, z: 0 }, { me, realistic: false })
  assert.ok(look.stop && look.level === 'deadly' && look.fix)

  // Knowledge levels stay: a beginner doesn't know a bed blows up in the Nether, does it, and then knows.
  const learned = new Set()
  m = mk(0, false, learned)
  let v = m.beforeUse({ sleep: true }, { dim: 'the_nether' })
  assert.strictEqual(v.stop, false, "a beginner doesn't know")
  assert.ok(v.unknown.some((i) => i.id === 'bed_explodes'))
  const got = m.surprise(v.unknown)
  assert.ok(got.length && /So that is how/.test(got[0].text))
  assert.ok(learned.has('bed_explodes'), 'kept in the save')
  v = m.beforeUse({ sleep: true }, { dim: 'the_nether' })
  assert.strictEqual(v.stop, true, 'once is enough')
  assert.strictEqual(mk(1).beforeUse({ sleep: true }, { dim: 'the_nether' }).stop, true, 'anyone past beginner knows')
  // Hurt by something it stood next to and didn't understand: it understands now.
  m = mk(0)
  m.observe({ world: floor({ '1,63,0': 'magma_block' }), me, heading: { x: 1, z: 0 }, health: 20, dim: 'overworld' })
  if (m.unknownNear.length) assert.ok(m.onHurt().length, 'learned from being hurt')

  // The moment and a chance, in the reading a decision gets.
  m = mk(3)
  m.observe({
    world: floor(), me, health: 20, dim: 'overworld',
    moment: { time: 12300, dim: 'overworld', outdoors: true, health: 20, food: 20 },
    chance: { blocks: { iron_ore: { count: 2, nearest: { x: 3, y: 64, z: 0 }, distance: 3, visible: true } }, inv: {}, pickRank: 1, freeSlots: 9, me }
  })
  assert.ok(m.open.length === 1 && m.open[0].action.args.blockType === 'iron_ore')
  assert.ok(m.reading().some((l) => /daylight left/i.test(l)))
  assert.ok(m.recent(10).length >= 2)
  // The reading reaches the decision and the reply.
  assert.ok(/Reading: /.test(observe.compact({ self: { health: 20, food: 20 }, reading: m.reading() }, {})))
  assert.ok(/What you make of where you are/.test(chatcontext.factsBlock({ reading: m.reading(), thoughts: ['Iron ore right there.'] })))
  console.log('ok')
}

console.log('== one life: sizing up creatures and reading a fight ==')
{
  const meKit = { health: 20, armor: 0, weapon: 'stone_sword', skill: 0.6, food: 20, foodCount: 4 }
  const mobs = [{ id: 1, name: 'zombie', distance: 6 }, { id: 2, name: 'creeper', distance: 6 }]
  const normal = threat.assess(mobs, meKit, { risk: 0.5 })
  const careful = threat.assess(mobs, meKit, { risk: 0.15, oneLife: true })
  assert.ok(careful.nerve < normal.nerve, 'a lower bar for what it takes on')
  assert.notStrictEqual(careful.list.find((x) => x.name === 'creeper').verdict, 'fight', 'no sword fights with creepers on one life')
  // It still fights what it clearly beats (skilled at fighting, not timid).
  const geared = threat.assess([{ id: 1, name: 'zombie', distance: 5 }], { ...meKit, armor: 15, weapon: 'iron_sword', shield: true }, { risk: 0.15, oneLife: true })
  assert.strictEqual(geared.list[0].verdict, 'fight')

  const fight = (o) => fightjudge.judge({ level: 4, skill: 0.9, risk: 0.5, retreatHealth: 7, myHp: 20, myMax: 20, theirHp: 20, theirMax: 20, elapsed: 6, dealtEst: 4, takenEst: 2, sustain: {}, escape: { faster: true, chased: true }, rnd: () => 0.5, ...o })
  // Low, nothing to heal with, an even race: a normal player takes the chance, one life leaves.
  const even = { myHp: 7, theirHp: 7, dealtEst: 3, takenEst: 3 }
  assert.strictEqual(fight(even).call, 'push')
  assert.strictEqual(fight({ ...even, oneLife: true, risk: 0.15 }).call, 'flee')
  // Hurt counts sooner.
  const close = { myHp: 10, theirHp: 12, dealtEst: 3, takenEst: 3, sustain: { food: 3 } }
  assert.strictEqual(fight(close).call, 'push')
  assert.strictEqual(fight({ ...close, oneLife: true, risk: 0.15 }).call, 'reset', 'backs off to eat at half health')
  // A fight it is clearly winning is still finished.
  assert.strictEqual(fight({ myHp: 10, theirHp: 2, dealtEst: 6, takenEst: 1, oneLife: true, risk: 0.15 }).call, 'push')
  // Healthy and in control: it fights.
  assert.strictEqual(fight({ oneLife: true, risk: 0.15 }).call, 'push')
  // Not clearly winning, still healthy: out while it is easy.
  assert.strictEqual(fight({ myHp: 16, dealtEst: 1, takenEst: 4, oneLife: true, risk: 0.15 }).call, 'flee')
  // The totem is the last line, not a reason to stay.
  assert.strictEqual(fight({ ...even, sustain: { totem: true } }).call, 'push')
  assert.notStrictEqual(fight({ ...even, sustain: { totem: true }, oneLife: true, risk: 0.15 }).call, 'push')
  console.log('ok')
}

console.log('== one life: the checklist, the way down, the kit ==')
{
  const tools = new Set(['obtainItem', 'stripMine', 'eatFood', 'shelter', 'sleepInBed', 'retreat', 'hide', 'attackTarget', 'enterPortal', 'placeTorch', 'planBuilding', 'moveToBlock'])
  const base = { inv: { stone_pickaxe: 1, stone_sword: 1, bread: 2 }, equipped: {}, health: 20, food: 20, time: 6000, dim: 'overworld', layout: 'outdoors', tier: 4, tools, freeSlots: 20 }
  const idsOf = (v) => strategy.options(v).map((o) => o.id)
  // Knowledge 4 normally goes for iron before the food stack; on one life the food comes along first.
  assert.strictEqual(idsOf(base)[0], 'iron_pickaxe')
  assert.strictEqual(idsOf({ ...base, oneLife: true })[0], 'food')
  // With the iron pickaxe: what keeps it alive before torches and a field.
  const iron = { ...base, inv: { iron_pickaxe: 1, stone_sword: 1, bread: 16 }, bedKnown: true }
  const a = idsOf({ ...iron, oneLife: true })
  assert.ok(['shield', 'iron_chestplate'].includes(a[0]) && a.indexOf('torch') === -1, `armour first: ${a}`)
  assert.strictEqual(idsOf(iron)[0], 'torch', 'the usual order otherwise')
  // Hurt: eating comes early (health only returns on a full stomach).
  assert.ok(!idsOf({ ...iron, health: 12, food: 16 }).includes('eat'))
  assert.strictEqual(idsOf({ ...iron, health: 12, food: 16, oneLife: true })[0], 'eat')
  // Hurt with a monster about: nothing is worth the fight.
  const th = { verdict: 'fight', list: [{ id: 9, name: 'zombie', hostile: true, verdict: 'fight', distance: 6, danger: 0.1 }] }
  assert.strictEqual(idsOf({ ...iron, health: 9, threat: th })[0], 'fight')
  assert.strictEqual(idsOf({ ...iron, health: 9, threat: th, oneLife: true })[0], 'flee')
  assert.strictEqual(idsOf({ ...iron, health: 9, threat: th, oneLife: true, hideWay: 'dig in' })[0], 'hide')
  assert.strictEqual(idsOf({ ...iron, health: 20, threat: th, oneLife: true })[0], 'fight', 'healthy: it fights what it can take')
  // Dusk with no bed: digs in before dark; mines the night only fed and whole.
  const dusk = { ...base, inv: { stone_pickaxe: 1, stone_sword: 1, bread: 16 }, time: 12000 }
  assert.ok(idsOf({ ...dusk, oneLife: true }).includes('shelter'))
  assert.ok(!idsOf(dusk).includes('shelter'))
  const night = { ...dusk, time: 15000 }
  assert.ok(idsOf({ ...night, health: 13 }).includes('night_mine'))
  assert.ok(!idsOf({ ...night, health: 13, oneLife: true }).includes('night_mine'))
  assert.ok(idsOf({ ...night, health: 13, oneLife: true }).includes('shelter'))
  assert.ok(idsOf({ ...night, health: 20, oneLife: true }).includes('night_mine'), 'whole and fed, it still mines the night')
  // The Nether only in full armour with a shield and food.
  const nether = { ...base, inv: { diamond_pickaxe: 1, diamond_sword: 1, bread: 12, torch: 32, bucket: 1, shield: 1, golden_boots: 1, diamond: 8 }, equipped: { torso: 'diamond_chestplate', legs: 'diamond_leggings', head: 'diamond_helmet', feet: 'diamond_boots' }, portalKnown: true, bedKnown: true, homeKnown: true, enchantTableKnown: true }
  assert.ok(idsOf(nether).includes('nether'))
  assert.ok(!idsOf({ ...nether, oneLife: true }).includes('nether'), 'not on 12 bread')
  assert.ok(idsOf({ ...nether, inv: { ...nether.inv, bread: 20 }, oneLife: true }).includes('nether'), 'fed and armoured, it goes')

  // The way down: stairs, never the hole, at any knowledge.
  for (const tier of [0, 2, 5, 7]) {
    for (const rnd of [0.1, 0.9]) assert.strictEqual(mining.chooseWay({ tier, depth: 50, rnd, careful: true }).way, 'staircase', `tier ${tier}`)
  }
  assert.strictEqual(mining.chooseWay({ tier: 0, depth: 50, rnd: 0.1 }).way, 'straight', 'a beginner otherwise may')
  assert.strictEqual(mining.chooseWay({ tier: 3, depth: 50, rnd: 0.9 }).way, 'shaft')
  assert.strictEqual(mining.chooseWay({ tier: 3, depth: 50, careful: true, homeNear: 10 }).way, 'spiral', 'a mine by the base is still a spiral')

  // The kit: nobody on one life sets out without food.
  assert.deepStrictEqual(prep.missingKit('mine', { tier: 0, inv: {} }), [])
  assert.strictEqual(prep.missingKit('mine', { tier: 0, inv: {}, careful: true })[0]?.item, 'food')
  assert.strictEqual(prep.missingKit('mine', { tier: 4, inv: {}, careful: true, quick: true })[0]?.item, 'food')

  // The totem goes where it works.
  assert.strictEqual(habits.totemStep([{ name: 'totem_of_undying' }], { offHand: 'shield' }, true)?.args.destination, 'off-hand')
  assert.strictEqual(habits.totemStep([{ name: 'totem_of_undying' }], { offHand: 'shield' }, false), null)
  assert.strictEqual(habits.totemStep([{ name: 'totem_of_undying' }], { offHand: 'totem_of_undying' }, true), null)
  console.log('ok')
}

console.log('== the bot itself: one life, runs, the last look, a chance taken ==')
{
  const { Agent, Brain, DEFAULT_CONFIG } = require('../index')
  const P = Agent.prototype
  const mk = (mind, game = {}) => {
    const events = []
    const a = Object.create(P)
    Object.assign(a, {
      config: { mind: { ...DEFAULT_CONFIG.mind, ...mind }, senses: { realisticSight: true } },
      bot: { game: { gameMode: 'survival', ...game }, time: { day: 3 }, username: 'Wanderer' },
      log: { info () {}, warn () {}, debug () {} },
      memory: { addEvent: (type, text) => events.push({ type, text }) },
      learning: { markDirty () {} },
      emotions: { stimulate () {}, fromLabel () {} },
      intelligence: { addXp () {}, knowledgeTier: () => 3 },
      dead: false,
      runs: null,
      events
    })
    return a
  }
  // The setting: auto follows the world, on and off are the owner's word.
  assert.strictEqual(DEFAULT_CONFIG.mind.hardcore, 'auto')
  assert.strictEqual(mk({}).oneLife(), false)
  assert.strictEqual(mk({}, { hardcore: true }).oneLife(), true, 'a hardcore world')
  assert.strictEqual(mk({ hardcore: 'off' }, { hardcore: true }).oneLife(), false)
  assert.strictEqual(mk({ hardcore: 'on' }).oneLife(), true)
  assert.strictEqual(mk({ hardcore: true }).oneLife(), true, 'true in a config file works too')
  assert.strictEqual(mk({ hardcore: 'on', riskTolerance: 0.8 }).risk(), 0.15, 'next to no risk on one life')
  assert.strictEqual(mk({ riskTolerance: 0.8 }).risk(), 0.8)
  assert.ok(mk({ hardcore: 'on' }).careful() && mk({ riskTolerance: 0.2 }).careful() && !mk({}).careful())

  // A run, its end, and the next one.
  const a = mk({ hardcore: 'on' })
  assert.strictEqual(a.run().n, 1)
  a.runs.current.playedMs = 42 * 60000
  a.bot.time.day = 5
  assert.ok(/Run 1, 2 days \(42 minutes\) alive/.test(a.runLine()), a.runLine())
  a.dead = true
  const done = a.endRun('Wanderer fell from a high place')
  assert.deepStrictEqual([done.n, done.minutes, done.days, done.cause], [1, 42, 2, 'you fell from a high place'])
  assert.strictEqual(a.runs.current, null)
  assert.ok(a.events.some((e) => e.type === 'runFailed' && /run 1 is over/.test(e.text)))
  assert.strictEqual(a.run(), null, 'no run while dead')
  a.dead = false
  a.afterRespawn()
  assert.strictEqual(a.runs.current.n, 2, 'a new run where the world gives one')
  assert.ok(/Earlier runs ended: you fell from a high place/.test(a.runLine()))
  assert.strictEqual(a.runs.best.minutes, 42)
  // A hardcore world gives no second run.
  const h = mk({}, { hardcore: true })
  h.run(); h.dead = true; h.endRun('blown up by Creeper'); h.dead = false
  h.bot.game.gameMode = 'spectator'
  h.afterRespawn()
  assert.strictEqual(h.runs.current, null)
  assert.strictEqual(h.run(), null)
  // Not on one life: a death is just a death.
  assert.strictEqual(mk({}).endRun('fell'), null)
  assert.strictEqual(mk({}).runLine(), '')

  // The last look before other actions, through commonSense's hook.
  const f = mk({})
  f.bot.entity = { position: { x: 0.5, y: 64, z: 0.5 } }
  f.bot.game.dimension = 'the_nether'
  f.bot.entities = {}
  f.bot.health = 20
  f.bot.blockAt = () => ({ name: 'netherrack', boundingBox: 'block' })
  f.mind = new u.Mind({ tier: () => 3, careful: () => false })
  let obj = f.foresee({ action: { name: 'sleepInBed', args: {} } })
  assert.ok(obj && obj.code === 'FORESEEN' && /blows up/i.test(obj.message), obj?.message)
  assert.strictEqual(f.foresee({ action: { name: 'eatFood', args: {} } }), null)
  // A beginner goes ahead, and what it couldn't know is kept to be learned from.
  f.mind = new u.Mind({ tier: () => 0 })
  const dec = { action: { name: 'sleepInBed', args: {} } }
  assert.strictEqual(f.foresee(dec), null)
  assert.ok(dec.unforeseen?.some((i) => i.id === 'bed_explodes'))
  // Dying on purpose is never the way out on one life.
  const o = mk({ hardcore: 'on' })
  o.bot.entity = f.bot.entity
  assert.strictEqual(o.foresee({ action: { name: 'respawn', args: {} } })?.code, 'ONE_LIFE')
  // Switched off: no opinions.
  const off = mk({ understanding: false })
  off.bot.entity = f.bot.entity
  assert.strictEqual(off.foresee({ action: { name: 'sleepInBed', args: {} } }), null)

  // A chance on the way: taken once, between actions, when nothing is after it.
  const chance = { key: 'ore:iron_ore:3,64,0', weight: 4, text: 'iron ore right there, 3 blocks off: taking it while passing', action: { name: 'mineBlock', args: { blockType: 'iron_ore', count: 2, maxDistance: 8 } }, pos: { x: 3, y: 64, z: 0 } }
  const agent = {
    config: { mind: { takeChances: true } },
    bot: { entity: {}, game: { gameMode: 'survival' } },
    mind: { open: [chance] },
    tasks: { active: () => null },
    dangerLevel: () => 'none',
    executor: { availableTools: () => ['mineBlock'] },
    foreseeDig: () => ({ stop: false })
  }
  const brain = Object.create(Brain.prototype)
  brain.agent = agent
  const d = brain.chanceStep()
  assert.deepStrictEqual([d.source, d.action.name, d.action.args.blockType], ['chance', 'mineBlock', 'iron_ore'])
  assert.strictEqual(brain.chanceStep(), null, 'the same spot is not tried twice')
  const other = Object.create(Brain.prototype)
  other.agent = { ...agent, dangerLevel: () => 'medium' }
  assert.strictEqual(other.chanceStep(), null, 'not with something after it')
  other.agent = { ...agent, tasks: { active: () => ({ id: 1 }) } }
  assert.strictEqual(other.chanceStep(), null, 'not on an errand for someone')
  other.agent = { ...agent, foreseeDig: () => ({ stop: true }) }
  assert.strictEqual(other.chanceStep(), null, 'not with lava behind it')
  other.agent = { ...agent, config: { mind: { takeChances: false } } }
  assert.strictEqual(other.chanceStep(), null)
  console.log('ok')
}

console.log('\nAll understanding checks passed')
