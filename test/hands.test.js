'use strict'
// Run with: npm test   (or node test/hands.test.js)
// Covers: changing the held item takes a keypress (hotbar) or opening the inventory (backpack); slips; reflexes go straight through
const path = require('path')
const assert = require('assert')
const { installHands, keyTime, packTime, fumbleChance, wearTime, usesWheel, wheelPath, lookOf, habitFor } = require(path.join(__dirname, '..', 'hands.js'))
const { reactionAt, skillAt } = require(path.join(__dirname, '..', 'intelligence.js'))

function mk (o = {}) {
  const slots = new Array(46).fill(null)
  const put = (slot, name, type) => { slots[slot] = { slot, name, type } }
  put(36, 'stone_sword', 1); put(37, 'stone_pickaxe', 2); put(40, 'bread', 3); put(12, 'bow', 4); put(5, 'iron_helmet', 5)
  put(43, 'stone_axe', 6); put(20, 'shield', 7); put(41, 'totem_of_undying', 8)
  const log = []
  const bot = {
    quickBarSlot: 0,
    inventory: { slots, items: () => slots.filter(Boolean) },
    setQuickBarSlot (n) { bot.quickBarSlot = n; log.push(`key ${n}`) },
    async equip (item, dest) {
      log.push(`equip ${item.name} ${dest || 'hand'}`)
      if (dest && dest !== 'hand') return
      if (item.slot >= 36) { bot.quickBarSlot = item.slot - 36; return }
      const free = slots.findIndex((s, i) => i >= 36 && i <= 44 && !s)
      slots[item.slot] = null
      item.slot = free
      slots[free] = item
      bot.quickBarSlot = free - 36
    }
  }
  installHands(bot, o)
  return { bot, slots, log }
}
const time = async (fn) => { const t0 = Date.now(); await fn(); return Date.now() - t0 }

;(async () => {
  // The numbers: a good player switches in a blink, a beginner takes a moment; the backpack is much slower.
  assert.ok(keyTime(1) < 110 && keyTime(0) > 140)
  assert.ok(packTime(1) > 300 && packTime(1) < 600 && packTime(0) > 950)
  assert.ok(fumbleChance(1) === 0 && fumbleChance(0) > 0.1 && fumbleChance(0.3, true) > fumbleChance(0.3))

  // On the bar: a keypress.
  const a = mk({ skill: () => 0.9, wheel: () => false })
  const t1 = await time(() => a.bot.equip(a.slots[37], 'hand'))
  assert.equal(a.bot.quickBarSlot, 1)
  assert.ok(t1 >= 50 && t1 < 300, `a hotbar switch takes a moment (${t1} ms)`)
  // Already in hand: nothing happens.
  const t0 = await time(() => a.bot.equip(a.slots[37], 'hand'))
  assert.ok(t0 < 30)
  // In the backpack: the inventory has to be opened.
  const t2 = await time(() => a.bot.equip(a.slots[12], 'hand'))
  assert.equal(a.slots[36 + a.bot.quickBarSlot].name, 'bow')
  assert.ok(t2 > 250, `fetching from the backpack takes longer (${t2} ms)`)
  assert.equal(a.bot._hands.stats.fromPack, 1)
  const slow = mk({ skill: () => 0 })
  const t3 = await time(() => slow.bot.equip(slow.slots[12], 'hand'))
  assert.ok(t3 > 900, `a beginner hunts for it (${t3} ms)`)

  // A reflex doesn't wait, for the hand or for anything else.
  const r = mk({ skill: () => 0, precise: () => true })
  assert.ok(await time(() => r.bot.equip(r.slots[12], 'hand')) < 30)
  assert.ok(await time(() => r.bot.equip(r.slots[41], 'off-hand')) < 30, 'a totem by reflex is at once')
  // Armour and the off hand take hands too: the inventory for a helmet in the backpack, two keys for a totem on the bar.
  assert.ok(wearTime(1, true, true) < 200 && wearTime(0, false, false) > 800 && wearTime(0.5, true, true) < wearTime(0.5, false, true))
  const arm = mk({ skill: () => 0.5 })
  const tHelmet = await time(() => arm.bot.equip(arm.slots[5], 'head'))
  assert.ok(tHelmet > 350, `putting a helmet on means opening the inventory (${tHelmet} ms)`)
  const tTotem = await time(() => arm.bot.equip(arm.slots[41], 'off-hand'))
  assert.ok(tTotem > 120 && tTotem < tHelmet, `a totem from the bar into the other hand is quicker (${tTotem} ms)`)
  assert.deepEqual(arm.log.filter((l) => l.startsWith('equip')), ['equip iron_helmet head', 'equip totem_of_undying off-hand'])
  assert.equal(arm.bot._hands.stats.worn, 2)
  const off = mk({ skill: () => 0, enabled: () => false })
  assert.ok(await time(() => off.bot.equip(off.slots[12], 'hand')) < 30)

  // A slip: the neighbour first, then the right one.
  const rnd = Math.random
  Math.random = () => 0.01
  const f = mk({ skill: () => 0, wheel: () => false })
  await f.bot.equip(f.slots[40], 'hand')
  assert.equal(f.bot.quickBarSlot, 4, 'ends on the right slot')
  assert.ok(f.log.some((l) => l === 'key 5' || l === 'key 3'), `the wrong neighbour was in hand for a moment (${f.log.join(', ')})`)
  assert.equal(f.bot._hands.stats.slips, 1)
  // Or the thing that looks like it: the axe instead of the pickaxe.
  const g = mk({ skill: () => 0, wheel: () => false })
  g.bot.quickBarSlot = 4
  await g.bot.equip(g.slots[37], 'hand')
  assert.equal(g.bot.quickBarSlot, 1)
  assert.ok(g.log.includes('key 0') || g.log.includes('key 7'), `the sword or the axe first (${g.log.join(', ')})`)
  assert.equal(g.bot._hands.stats.lookalikes, 1)
  assert.equal(lookOf('stone_pickaxe'), lookOf('stone_axe'))
  assert.notEqual(lookOf('stone_pickaxe'), lookOf('iron_pickaxe'))
  assert.equal(lookOf('bread'), null)

  // The wheel: every slot on the way is in hand for a moment, and it can roll one too far.
  assert.deepEqual(wheelPath(0, 3), [1, 2, 3])
  assert.deepEqual(wheelPath(1, 7), [0, 8, 7], 'the short way round')
  assert.deepEqual(wheelPath(8, 0), [0])
  assert.ok(usesWheel(1, () => 0.5) && !usesWheel(4, () => 0.5), 'a neighbour by wheel, a far slot by number')
  // The way of switching is a habit, not a matter of distance: keys only, the wheel only, or keys low and wheel high.
  assert.ok(!usesWheel(1, () => 0, 'keys', 1) && usesWheel(4, () => 0.5, 'wheel', 4))
  assert.ok(!usesWheel(1, () => 0.5, 'mixed', 1) && usesWheel(3, () => 0.5, 'mixed', 7), 'mixed: number keys for 1-4, the wheel for 5-9')
  assert.equal(habitFor('TheBestWanderer'), habitFor('TheBestWanderer'), 'the same name keeps its habit')
  const seen = new Set(); for (let i = 0; i < 200; i++) seen.add(habitFor('player' + i))
  assert.deepEqual([...seen].sort(), ['keys', 'mixed', 'wheel'], 'all three habits exist among players')
  assert.ok(packTime(0) > 1500, 'a beginner takes a couple of seconds in the inventory')
  // Reactions: no human level under about 180 ms; only the top level is quicker than a person.
  for (let i = 0; i < 7; i++) assert.ok(reactionAt(skillAt(i)) >= 180, `level ${i} reacts like a person (${reactionAt(skillAt(i))} ms)`)
  assert.ok(reactionAt(skillAt(0)) > 380 && reactionAt(skillAt(7)) === 70 && reactionAt(0.6) > 250 && reactionAt(0.6) < 290)
  const wh = mk({ skill: () => 0 })
  await wh.bot.equip(wh.slots[40], 'hand') // Math.random is still 0.01: wheel, and one notch too far
  Math.random = rnd
  assert.equal(wh.bot.quickBarSlot, 4)
  assert.deepEqual(wh.log.filter((l) => l.startsWith('key')), ['key 1', 'key 2', 'key 3', 'key 4', 'key 5'], wh.log.join(', '))
  assert.equal(wh.bot._hands.stats.wheel, 1)
  assert.equal(wh.bot._hands.stats.overshoots, 1)

  // Two changes asked at once happen one after the other, in order.
  const q = mk({ skill: () => 1 })
  await Promise.all([q.bot.equip(q.slots[37], 'hand'), q.bot.equip(q.slots[40], 'hand')])
  assert.equal(q.bot.quickBarSlot, 4)
  assert.deepEqual(q.log.filter((l) => l.startsWith('equip')), ['equip stone_pickaxe hand', 'equip bread hand'])
  console.log('hands tests passed')
})().catch((err) => { console.error(err); process.exit(1) })
