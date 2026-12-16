'use strict'

/**
 * Getting somewhere: the planning code played on made-up worlds (scripts/progress-sim.js), and the rules that came
 * out of it (dig for what lies under the ground, the furnace only when something is in it, what it wears counts).
 */

const assert = require('assert')
const registry = require('prismarine-registry')('1.21.4')
const { nextAcquireStep, newJob, obtainMove, obtainResult, bedTarget, foodTarget, digFor, haveOf } = require('../acquire')
const { mineDepth } = require('../skills')
const { survey, BIOMES } = require('../scripts/progress-sim')

const knows = () => true
const move = (o, inv, near = {}, extra = {}) => obtainMove(o, { inv, near, registry, knows, mobs: [], now: 1000, ...extra })

console.log('== nothing in sight: dig for it ==')
{
  assert.equal(digFor('stone'), 'stone')
  assert.equal(digFor('deepslate_iron_ore'), 'iron')
  assert.equal(digFor('oak_log'), null)
  const o = newJob('cobblestone', 3, { now: 0 })
  const first = move(o, { wooden_pickaxe: 1 })
  assert.equal(first.step.name, 'mineBlock')
  o.pending = first.step
  obtainResult(o, first.step, { ok: false, code: 'NOT_FOUND', message: 'No stone in sight.' })
  const second = move(o, { wooden_pickaxe: 1 })
  assert.equal(second.step.name, 'stripMine', 'no stone to be seen: down to it, not off across the grass')
  assert.equal(second.step.args.ore, 'stone')
  // A place it remembers comes first.
  const o2 = newJob('raw_iron', 3, { now: 0 })
  o2.pending = { name: 'mineBlock', args: { blockType: 'iron_ore' } }
  obtainResult(o2, o2.pending, { ok: false, code: 'NOT_FOUND', message: 'none' })
  const back = move(o2, { stone_pickaxe: 1 }, {}, { goBack: () => ({ name: 'moveToBlock', args: { x: 1, y: 2, z: 3 }, why: 'iron back there' }) })
  assert.equal(back.step.name, 'moveToBlock')
  // Where digging isn't possible (the Bedrock route), it looks around as before.
  const o3 = newJob('raw_iron', 3, { now: 0 })
  o3.pending = { name: 'mineBlock', args: { blockType: 'iron_ore' } }
  for (let i = 0; i < 2; i++) obtainResult(o3, o3.pending, { ok: false, code: 'NOT_FOUND', message: 'none' })
  assert.equal(move(o3, { stone_pickaxe: 1 }, {}, { can: (n) => n !== 'stripMine' }).step.name, 'explore')
  // It doesn't dig for ever.
  const o4 = newJob('raw_iron', 3, { now: 0 })
  let last
  for (let i = 0; i < 8; i++) { o4.pending = { name: 'mineBlock', args: { blockType: 'iron_ore' } }; obtainResult(o4, o4.pending, { ok: false, code: 'NOT_FOUND', message: 'none' }); last = move(o4, { stone_pickaxe: 1 }) }
  assert.ok(last.stop && /dug for iron/.test(last.stop), 'six digs, then it leaves it')
  console.log('ok')
}

console.log('== how deep, by what it knows ==')
{
  assert.equal(mineDepth({ ore: 'stone', best: 0, startY: 70 }), 56)
  assert.equal(mineDepth({ ore: 'diamond', best: -59, startY: 70, tier: 4 }), -59, 'knows the level')
  assert.equal(mineDepth({ ore: 'iron', best: 16, startY: 70, tier: 4 }), 16)
  assert.equal(mineDepth({ ore: 'iron', best: 16, startY: 70, tier: 0 }), 46, 'a beginner just digs down a good way')
  assert.equal(mineDepth({ ore: 'coal', best: 96, startY: 70, tier: 4 }), 58, 'coal best above its head: under its feet instead')
  console.log('ok')
}

console.log('== the furnace, only when something is in it ==')
{
  // Three ingots smelted for a pickaxe: next is the pickaxe, not a walk back to an empty furnace.
  const o = newJob('iron_pickaxe', 1, { now: 0 })
  o.smelt = { input: 'raw_iron', at: 500 }
  const m = move(o, { iron_ingot: 3, stick: 2, crafting_table: 1 })
  assert.equal(m.step.name, 'craftItem')
  // Sixteen put in, six came out before it stopped waiting: one look in the furnace before fetching more ore.
  const o2 = newJob('iron_ingot', 16, { now: 0 })
  o2.smelt = { input: 'raw_iron', at: 500 }
  const look = move(o2, { iron_ingot: 6, stone_pickaxe: 1, furnace: 1, coal: 4 }, { iron_ore: { distance: 5 } })
  assert.equal(look.step.name, 'smeltItem')
  const then = move(o2, { iron_ingot: 6, stone_pickaxe: 1, furnace: 1, coal: 4 }, { iron_ore: { distance: 5 } })
  assert.equal(then.step.name, 'mineBlock', 'one look per load')
  console.log('ok')
}

console.log('== what it wears counts as had ==')
{
  const o = newJob('iron_chestplate', 1, { now: 0 })
  assert.equal(haveOf(o, {}, registry, ['iron_chestplate']), 1)
  assert.ok(move(o, {}, {}, { worn: ['iron_chestplate'] }).ok, 'put on already: done, not a second one')
  console.log('ok')
}

console.log('== a bed, food ==')
{
  assert.equal(bedTarget({}), 'white_bed')
  assert.equal(bedTarget({ white_wool: 2, gray_wool: 1 }), 'white_bed', 'one grey fleece is no grey bed')
  assert.equal(bedTarget({ gray_wool: 3, white_wool: 1 }), 'gray_bed')
  assert.equal(foodTarget([{ name: 'pig' }], { inv: { mutton: 2 } }), 'cooked_mutton', 'cook what it carries first')
  assert.equal(foodTarget([{ name: 'pig' }, { name: 'cow' }]), 'cooked_beef')
  assert.equal(foodTarget([], { near: { sweet_berry_bush: {} } }), 'sweet_berries')
  assert.equal(nextAcquireStep({ item: 'sweet_berries', count: 4, inv: {}, near: { sweet_berry_bush: {} }, registry, knows, mobs: [] }).args.blockType, 'sweet_berry_bush')
  // "Food" is met by whatever is ready to eat; raw meat isn't.
  const o = newJob('food', 4, { now: 0 })
  assert.equal(haveOf(o, { beef: 5, bread: 1, cooked_beef: 2 }, registry), 3)
  // Nothing around: a few looks, then it leaves it instead of walking all day.
  let m
  for (let i = 0; i < 6; i++) { m = move(o, {}); if (m.step) { o.pending = m.step; obtainResult(o, m.step, { ok: true }) } }
  assert.ok(m.stop && /looked all over/.test(m.stop))
  console.log('ok')
}

console.log('== sources and wood ==')
{
  const obs = nextAcquireStep({ item: 'obsidian', count: 10, inv: { diamond_pickaxe: 1 }, near: {}, registry, knows, mobs: [] })
  assert.equal(obs.args.blockType, 'obsidian', 'not by breaking ender chests')
  // Torches with no coal in sight and logs in the pockets: charcoal.
  const t = nextAcquireStep({ item: 'torch', count: 8, inv: { oak_log: 6, furnace: 1, stick: 4 }, near: {}, registry, knows, mobs: [] })
  assert.ok(/charcoal/.test(t.why) || t.args.itemName === 'oak_log', `charcoal from its logs (${t.why})`)
  // Coal in sight: coal.
  const t2 = nextAcquireStep({ item: 'torch', count: 8, inv: { oak_log: 6, wooden_pickaxe: 1 }, near: { coal_ore: { distance: 4 } }, registry, knows, mobs: [] })
  assert.equal(t2.args.blockType, 'coal_ore')
  // One plank isn't four sticks' worth: wood first.
  const s = nextAcquireStep({ item: 'torch', count: 16, inv: { coal: 4, oak_planks: 1 }, near: {}, registry, knows, mobs: [] })
  assert.equal(s.name, 'mineBlock')
  // Planks of two woods don't make one shield here: more logs.
  const sh = nextAcquireStep({ item: 'shield', count: 1, inv: { iron_ingot: 1, oak_planks: 3, birch_planks: 3 }, near: {}, registry, knows, mobs: [] })
  assert.equal(sh.name, 'mineBlock')
  const sh2 = nextAcquireStep({ item: 'shield', count: 1, inv: { iron_ingot: 1, oak_planks: 2, oak_log: 1 }, near: {}, registry, knows, mobs: [] })
  assert.equal(sh2.name, 'craftItem')
  console.log('ok')
}

console.log('== whole lives on made-up worlds ==')
{
  const share = (s, name) => s.rows.find((r) => r.name === name).share
  for (const biome of Object.keys(BIOMES)) {
    const s = survey({ registry, tier: 4, biome, seeds: 8, minutes: 180 })
    assert.equal(share(s, 'stone pickaxe'), 1, `${biome}: a stone pickaxe every time`)
    assert.ok(share(s, 'iron pickaxe') >= 0.85, `${biome}: an iron pickaxe (${share(s, 'iron pickaxe')})`)
    assert.ok(share(s, 'iron armor') >= 0.75, `${biome}: iron armor (${share(s, 'iron armor')})`)
    assert.ok(share(s, 'diamond pickaxe') >= 0.6, `${biome}: a diamond pickaxe in three hours (${share(s, 'diamond pickaxe')})`)
  }
  // What a level knows still decides what it goes for.
  const low = survey({ registry, tier: 0, biome: 'forest', seeds: 6, minutes: 180 })
  assert.ok(share(low, 'iron pickaxe') >= 0.8, 'a beginner follows the pickaxe ladder')
  assert.equal(share(low, 'shield'), 0, 'and has never heard of shields')
  assert.equal(share(low, 'diamond pickaxe'), 0)
  const mid = survey({ registry, tier: 1, biome: 'forest', seeds: 6, minutes: 180 })
  assert.ok(share(mid, 'bed') >= 0.8)
  assert.equal(share(mid, 'bucket'), 0, 'buckets and diamonds come with more knowledge')
  // A model that picks badly three times in ten still gets there.
  const noisy = survey({ registry, tier: 4, biome: 'plains', seeds: 8, minutes: 180, chooser: 'noisy' })
  assert.ok(share(noisy, 'iron pickaxe') >= 0.85)
  console.log('ok')
}

console.log('\nALL PROGRESS CHECKS PASSED')
