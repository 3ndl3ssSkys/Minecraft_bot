'use strict'
// Run with: npm test   (or node test/hands.test.js)
// Covers: changing the held item takes a keypress (hotbar) or opening the inventory (backpack); slips; reflexes go straight through
const path = require('path')
const assert = require('assert')
const { installHands, keyTime, packTime, fumbleChance } = require(path.join(__dirname, '..', 'hands.js'))

function mk (o = {}) {
  const slots = new Array(46).fill(null)
  const put = (slot, name, type) => { slots[slot] = { slot, name, type } }
  put(36, 'stone_sword', 1); put(37, 'stone_pickaxe', 2); put(40, 'bread', 3); put(12, 'bow', 4); put(5, 'iron_helmet', 5)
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
  const a = mk({ skill: () => 0.9 })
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

  // A reflex doesn't wait, and armour isn't a hand matter.
  const r = mk({ skill: () => 0, precise: () => true })
  assert.ok(await time(() => r.bot.equip(r.slots[12], 'hand')) < 30)
  const arm = mk({ skill: () => 0 })
  assert.ok(await time(() => arm.bot.equip(arm.slots[5], 'head')) < 30)
  const off = mk({ skill: () => 0, enabled: () => false })
  assert.ok(await time(() => off.bot.equip(off.slots[12], 'hand')) < 30)

  // A slip: the neighbour first, then the right one.
  const rnd = Math.random
  Math.random = () => 0.01
  const f = mk({ skill: () => 0 })
  await f.bot.equip(f.slots[40], 'hand')
  Math.random = rnd
  assert.equal(f.bot.quickBarSlot, 4, 'ends on the right slot')
  assert.ok(f.log.some((l) => l === 'key 5' || l === 'key 3'), `the wrong neighbour was in hand for a moment (${f.log.join(', ')})`)
  assert.equal(f.bot._hands.stats.slips, 1)

  // Two changes asked at once happen one after the other, in order.
  const q = mk({ skill: () => 1 })
  await Promise.all([q.bot.equip(q.slots[37], 'hand'), q.bot.equip(q.slots[40], 'hand')])
  assert.equal(q.bot.quickBarSlot, 4)
  assert.deepEqual(q.log.filter((l) => l.startsWith('equip')), ['equip stone_pickaxe hand', 'equip bread hand'])
  console.log('hands tests passed')
})().catch((err) => { console.error(err); process.exit(1) })
