'use strict'
// Run with: npm test   (or node test/craft.test.js)
// Covers: crafting that is checked against what the server really did. Mineflayer's bot.craft can "succeed" while the
// server makes nothing and keeps the ingredients in the grid (seen on Paper 26.1): the leftovers go back and it
// crafts by hand, reading the result the server shows.
const path = require('path')
const assert = require('assert')
const { craftVerified, returnGrid } = require(path.join(__dirname, '..', 'actions.js'))
const { craftByClicks, layout, clickTime, findTime, batch } = require(path.join(__dirname, '..', 'crafting.js'))
const registry = require('minecraft-data')('1.21.4')

const ID = (n) => registry.itemsByName[n].id
const item = (name, count) => ({ type: ID(name), name, count })

/** A player inventory window that behaves like a vanilla server: clicks move items, the server fills the result slot. */
function fakeBot () {
  const slots = new Array(46).fill(null)
  const inv = {
    slots, inventoryStart: 9, inventoryEnd: 45, selectedItem: null, id: 0,
    items: () => slots.slice(9, 45).map((it, i) => it && { ...it, slot: i + 9 }).filter(Boolean)
  }
  const RECIPES = [{ grid: ['birch_log', null, null, null], out: ['birch_planks', 4] }, { grid: ['birch_planks', null, 'birch_planks', null], out: ['stick', 4] }]
  const recompute = () => {
    const g = [1, 2, 3, 4].map((s) => slots[s]?.name || null)
    const r = RECIPES.find((x) => x.grid.every((n, i) => n === g[i]))
    slots[0] = r ? item(r.out[0], r.out[1]) : null
  }
  const store = (it) => {
    for (let s = 9; s < 45 && it.count; s++) if (slots[s]?.name === it.name) { slots[s].count += it.count; it.count = 0 }
    for (let s = 9; s < 45 && it.count; s++) if (!slots[s]) { slots[s] = { ...it }; it.count = 0 }
  }
  const craftOnce = () => { for (let s = 1; s <= 4; s++) if (slots[s] && --slots[s].count === 0) slots[s] = null }
  const bot = {
    registry,
    inventory: inv,
    clicks: 0,
    async clickWindow (slot, button, mode) {
      bot.clicks++
      if (mode === 1) { // shift-click: straight into the inventory
        if (slot === 0 && slots[0]) { const out = slots[0]; craftOnce(); store({ ...out }) } else if (slots[slot]) { const it = slots[slot]; slots[slot] = null; store({ ...it }) }
      } else if (slot === 0) { // take the result
        if (slots[0] && (!inv.selectedItem || inv.selectedItem.name === slots[0].name)) {
          const out = slots[0]; craftOnce()
          inv.selectedItem = inv.selectedItem ? { ...inv.selectedItem, count: inv.selectedItem.count + out.count } : { ...out }
        }
      } else if (button === 1 && inv.selectedItem) { // right click: one item
        if (!slots[slot] || slots[slot].name === inv.selectedItem.name) {
          slots[slot] = slots[slot] ? { ...slots[slot], count: slots[slot].count + 1 } : { ...inv.selectedItem, count: 1 }
          if (--inv.selectedItem.count === 0) inv.selectedItem = null
        }
      } else { // left click: pick up / put down / merge / swap
        const here = slots[slot]
        if (!inv.selectedItem) { inv.selectedItem = here; slots[slot] = null } else if (!here) { slots[slot] = inv.selectedItem; inv.selectedItem = null } else if (here.name === inv.selectedItem.name) { here.count += inv.selectedItem.count; inv.selectedItem = null } else { slots[slot] = inv.selectedItem; inv.selectedItem = here }
      }
      recompute()
    },
    async putSelectedItemRange () { if (inv.selectedItem) { store(inv.selectedItem); inv.selectedItem = null } },
    closeWindow () { for (let s = 1; s <= 4; s++) if (slots[s]) { store(slots[s]); slots[s] = null } recompute() }
  }
  return bot
}
const count = (bot, n) => bot.inventory.items().filter((i) => i.name === n).reduce((a, i) => a + i.count, 0)
const gridEmpty = (bot) => [1, 2, 3, 4].every((s) => !bot.inventory.slots[s])
const planks = { result: { id: ID('birch_planks'), count: 4 }, inShape: [[{ id: ID('birch_log') }]] }

;(async () => {
  // 1. bot.craft that fills the grid but never gets a result from the server: leftovers back, then crafted by hand.
  {
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 4)
    bot.craft = async () => { await bot.clickWindow(20, 0, 0); await bot.clickWindow(1, 1, 0); await bot.putSelectedItemRange() } // like the failed crafts
    const made = await craftVerified({ bot, log: { debug () {} } }, planks, 1, null)
    assert.equal(made, 4, 'it got its planks after all')
    assert.equal(count(bot, 'birch_planks'), 4)
    assert.equal(count(bot, 'birch_log'), 3, 'one log used, not lost')
    assert.ok(gridEmpty(bot), 'nothing left in the crafting grid')
  }
  // 2. A craft that works the normal way: no second craft by hand.
  {
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 4)
    bot.craft = async () => { await bot.clickWindow(20, 0, 0); await bot.clickWindow(1, 1, 0); await bot.putSelectedItemRange(); await bot.clickWindow(0, 0, 0); await bot.putSelectedItemRange() }
    const made = await craftVerified({ bot, log: { debug () {} } }, planks, 1, null)
    assert.equal(made, 4)
    assert.equal(count(bot, 'birch_log'), 3, 'crafted once, not twice')
  }
  // 3. Items stuck in the grid from before (the screenshot: 4 planks, 4 planks, 3 logs) go back into the inventory.
  {
    const bot = fakeBot()
    bot.inventory.slots[1] = item('birch_planks', 4); bot.inventory.slots[3] = item('birch_planks', 4); bot.inventory.slots[4] = item('birch_log', 3)
    await returnGrid({ bot, log: { debug () {} } })
    assert.ok(gridEmpty(bot))
    assert.equal(count(bot, 'birch_planks'), 8)
    assert.equal(count(bot, 'birch_log'), 3)
  }
  // 4. By hand is the normal way now: Mineflayer's instant craft isn't even called when the clicks do the job.
  {
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 5)
    bot.craft = async () => { throw new Error('the quick way should not be needed') }
    const made = await craftVerified({ bot, log: { debug () {} } }, planks, 3, null)
    assert.equal(made, 12, 'three crafts of planks')
    assert.equal(count(bot, 'birch_log'), 2, 'three logs used')
    assert.ok(gridEmpty(bot) && !bot.inventory.selectedItem, 'grid and cursor empty afterwards')
  }
  // 5. Switched off (`behavior.craftByHand: false`): the quick way first, by hand only when that made nothing.
  {
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 4)
    let quick = 0
    bot.craft = async () => { quick++; await bot.clickWindow(20, 0, 0); await bot.clickWindow(1, 1, 0); await bot.putSelectedItemRange(); await bot.clickWindow(0, 0, 0); await bot.putSelectedItemRange() }
    const made = await craftVerified({ bot, log: { debug () {} }, config: { behavior: { craftByHand: false } } }, planks, 1, null)
    assert.equal(made, 4)
    assert.equal(quick, 1, 'the quick way was used')
  }
  // 6. The clicks themselves.
  const inv2 = (bot) => ({ window: bot.inventory, w: 2, h: 2, first: 1, result: 0, invStart: 9, invEnd: 45 })
  const sticks = { result: { id: ID('stick'), count: 4 }, inShape: [[{ id: ID('birch_planks') }], [{ id: ID('birch_planks') }]] }
  {
    // A big batch of one ingredient: the whole stack goes in with one click, the rest comes back.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 20)
    const out = await craftByClicks(bot, inv2(bot), planks, 8)
    assert.equal(out.made, 32); assert.equal(out.crafts, 8); assert.equal(out.why, null)
    assert.equal(count(bot, 'birch_log'), 12, 'what was not needed came back')
    assert.ok(gridEmpty(bot))
    assert.ok(out.clicks <= 2 + 8 * 2 + 1, `no click per log (${out.clicks} clicks)`)
  }
  {
    // The same item in two cells: one into each, round after round.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_planks', 7)
    const out = await craftByClicks(bot, inv2(bot), sticks, 3)
    assert.equal(out.made, 12, 'three crafts of sticks')
    assert.equal(count(bot, 'birch_planks'), 1, 'six planks used')
    assert.ok(gridEmpty(bot) && !bot.inventory.selectedItem)
  }
  {
    // Ingredients spread over two stacks, and fewer than asked for: it makes what it can and says why it stopped.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_planks', 1); bot.inventory.slots[30] = item('birch_planks', 3)
    const out = await craftByClicks(bot, inv2(bot), sticks, 5)
    assert.equal(out.made, 8, 'two crafts from four planks')
    assert.match(out.why, /out of ingredients/)
    assert.equal(count(bot, 'birch_planks'), 0)
  }
  {
    // The grid shows something else than it wanted: it takes nothing and puts everything back.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 2)
    const wrong = { result: { id: ID('stick'), count: 4 }, inShape: [[{ id: ID('birch_log') }]] }
    const out = await craftByClicks(bot, inv2(bot), wrong, 1)
    assert.equal(out.made, 0)
    assert.match(out.why, /makes birch_planks, not stick/)
    assert.equal(count(bot, 'birch_log'), 2, 'the logs are back')
    assert.equal(count(bot, 'birch_planks'), 0, 'and nothing was taken')
    assert.ok(gridEmpty(bot))
  }
  {
    // A server that never answers (flying-squid): nothing made, nothing lost, and it doesn't wait forever.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_log', 2)
    const real = bot.clickWindow
    bot.clickWindow = async (...a) => { await real(...a); bot.inventory.slots[0] = null }
    const t0 = Date.now()
    const out = await craftByClicks(bot, inv2(bot), planks, 1, { wait: 200 })
    assert.equal(out.made, 0); assert.match(out.why, /nothing came out/)
    assert.ok(Date.now() - t0 < 1500, 'gave up quickly')
    assert.equal(count(bot, 'birch_log'), 2)
  }
  {
    // It takes its time like a person: a pause before every click, longer when it has to find the next ingredient.
    const bot = fakeBot()
    bot.inventory.slots[20] = item('birch_planks', 2)
    const kinds = []
    const out = await craftByClicks(bot, inv2(bot), sticks, 1, { pause: async (k) => { kinds.push(k) } })
    assert.equal(out.made, 4)
    assert.equal(kinds.filter((k) => k === 'find').length, 1, 'one look for the planks')
    assert.ok(kinds.filter((k) => k === 'click').length >= 3, 'and a beat before each click')
    // Stopped half-way (a hit, a new order): everything goes back.
    const bot2 = fakeBot()
    bot2.inventory.slots[20] = item('birch_planks', 2)
    const signal = { aborted: false }
    let n = 0
    const cut = await craftByClicks(bot2, inv2(bot2), sticks, 1, { signal, pause: async () => { if (++n === 3) signal.aborted = true } })
    assert.equal(cut.made, 0); assert.equal(count(bot2, 'birch_planks'), 2, 'the planks are back in the inventory'); assert.ok(gridEmpty(bot2))
  }
  {
    // Layouts and pace.
    const nameOf = (id) => registry.items[id]?.name
    const P = { id: ID('birch_planks') }; const S = { id: ID('stick') }; const none = { id: -1 }
    const pickaxe = { result: { id: ID('wooden_pickaxe'), count: 1 }, inShape: [[P, P, P], [none, S, none], [none, S, none]] }
    assert.equal(layout(pickaxe, 2, 2, nameOf), null, 'a pickaxe does not fit the 2x2 grid')
    assert.deepEqual(layout(pickaxe, 3, 3, nameOf), ['birch_planks', 'birch_planks', 'birch_planks', null, 'stick', null, null, 'stick', null])
    assert.deepEqual(layout({ result: {}, ingredients: [P, S] }, 2, 2, nameOf), ['birch_planks', 'stick', null, null], 'loose ingredients fill the grid in order')
    assert.equal(batch(['a', null, null, null], 20, { a: 30 }), 20, 'one cell: all at once')
    assert.equal(batch(['a', 'a', null, null], 20, { a: 30 }), 4, 'several cells: a few rounds at a time')
    assert.equal(batch(['a', 'a', null, null], 20, { a: 3 }), 1, 'no more than the materials allow')
    assert.ok(clickTime(0, () => 0.5) > 1.6 * clickTime(1, () => 0.5), 'a beginner clicks much slower than an expert')
    assert.ok(clickTime(1, () => 0.5) >= 170 && clickTime(1, () => 0) >= 120, 'and nobody makes more than five or six separate clicks a second')
    assert.ok(clickTime(1, () => 0) >= 60, 'nobody clicks faster than a person can')
    assert.ok(findTime(0.5, () => 0.5) > clickTime(0.5, () => 0.5), 'finding the item takes longer than a click')
  }
  console.log('All craft checks passed')
})().catch((err) => { console.error(err); process.exit(1) })
