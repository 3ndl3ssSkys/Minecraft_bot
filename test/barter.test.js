'use strict'
// Run with: npm test   (or node test/barter.test.js)
// Covers: trading with players (barter.js): what counts as an offer and what doesn't, what things are worth, yes / no /
// another price by need and liking, haggling to the end, and the hand-over: who goes first, short, wrong or nothing at
// all, calling it off, fetching what it doesn't have, and those who never pay
const path = require('path')
const assert = require('assert')
const b = require(path.join(__dirname, '..', 'barter.js'))
const { plain } = require(path.join(__dirname, '..', 'slang.js'))
const { thingNamed } = require(path.join(__dirname, '..', 'requests.js'))
const registry = require('prismarine-registry')('1.21.4')
const findItem = (p) => thingNamed(p, registry)

// ---- reading
const madeOf = (made, item) => made === 'bucket' && item === 'iron_ingot'
const read = (l) => b.read(plain(l), { findItem, names: ['Bot'], madeOf })
const offer = (l, give, want) => {
  const r = read(l)
  assert.ok(r?.kind === 'offer' && !r.mixed, `"${l}" is an offer, read ${JSON.stringify(r)}`)
  assert.deepEqual([r.give.count, r.give.item, r.want.count, r.want.item], [...give, ...want], l)
}
offer('ill trade u 5 iron for a diamond', [5, 'iron_ingot'], [1, 'diamond'])
offer('trade me a diamond for 5 iron', [5, 'iron_ingot'], [1, 'diamond'])
offer('5 iron for a diamond?', [5, 'iron_ingot'], [1, 'diamond'])
offer('Bot want to trade 5 iron for your diamond', [5, 'iron_ingot'], [1, 'diamond'])
offer('give me 10 oak logs for 2 iron', [2, 'iron_ingot'], [10, 'oak_log'])
offer('ill give you a stack of cobble for 3 iron', [64, 'cobblestone'], [3, 'iron_ingot'])
offer('would you sell me your diamond sword for 12 iron', [12, 'iron_ingot'], [1, 'diamond_sword'])
offer('your diamond for 10 gold', [10, 'gold_ingot'], [1, 'diamond'])
offer('my iron sword for your bow', [1, 'iron_sword'], [1, 'bow'])
offer('can i have some wood for 5 bread', [5, 'bread'], [null, 'oak_log'])
offer('yo trade 2 stacks of oak logs for 5 diamonds', [128, 'oak_log'], [5, 'diamond'])
offer('can i have 3 iron for my bucket', [1, 'bucket'], [3, 'iron_ingot'])
for (const l of ['wanna trade?', 'u got anything to trade', 'what do you have to trade']) assert.equal(read(l)?.kind, 'open', l)
for (const [l, item, n] of [['how much for the diamond', 'diamond', 1], ['can i buy 3 diamonds off you', 'diamond', 3], ['sell me your bow', 'bow', 1], ['got any diamonds for sale', 'diamond', null]]) {
  const r = read(l)
  assert.deepEqual([r?.kind, r?.want.item, r?.want.count], ['price', item, n], l)
}
assert.ok(read('trade you 5 iron and 3 gold for a diamond').mixed)
for (const l of ['can i have 3 iron for a bucket', 'give me 5 iron', 'thanks for the diamond', 'trade with the villager for bread', 'can you trade 20 wheat for an emerald with that villager', 'lets trade places',
  'dig for diamonds', 'i need a pickaxe for diamonds', 'make me a sword for my trip', 'what do you need', 'how much iron do you have', 'dont trade 5 iron for a diamond', 'do you have food for me', 'what are you doing']) assert.equal(read(l), null, l)

// ---- worth
const w = (n) => b.worth(registry, n)
assert.ok(w('diamond') > 5 * w('iron_ingot') && w('netherite_ingot') > 10 * w('diamond'))
assert.ok(Math.abs(w('iron_pickaxe') - 3) < 0.5, 'three ingots and some sticks')
assert.ok(w('chest') < 0.5 && w('diamond_chestplate') > 60)
assert.equal(b.amount('iron_ingot', 5), '5 iron')
assert.equal(b.amount('diamond', 1), 'a diamond')
assert.equal(b.amount('torch', 3), '3 torches')

// ---- judging
const view = (o = {}) => ({ inv: { diamond: 4, cobblestone: 200, oak_log: 40, iron_ingot: 2, iron_pickaxe: 1, diamond_sword: 1, bread: 12 }, worn: [], wants: ['iron_ingot'], registry, tier: 5, affinity: 50, trust: 50, helpful: 0.5, ...o })
const judge = (give, want, o) => b.judge({ give: { item: give[1], count: give[0] }, want: { item: want[1], count: want[0] } }, view(o))
assert.equal(judge([8, 'iron_ingot'], [1, 'diamond']).do, 'accept')
const c = judge([4, 'iron_ingot'], [1, 'diamond'])
assert.equal(c.do, 'counter'); assert.ok(c.give.count > 4 && c.give.count <= 8, `asks for ${c.give.count}`)
assert.equal(judge([5, 'iron_ingot'], [1, 'diamond'], { affinity: 90 }).do, 'accept', 'a friend gets it cheaper')
assert.ok(judge([5, 'iron_ingot'], [1, 'diamond'], { affinity: 30 }).give.count > judge([5, 'iron_ingot'], [1, 'diamond']).give.count, 'someone it does not care for pays more')
assert.equal(judge([64, 'dirt'], [1, 'diamond']).do, 'refuse')
assert.equal(judge([5, 'iron_ingot'], [1, 'diamond_sword']).why, 'uses it')
assert.equal(judge([5, 'iron_ingot'], [2, 'ender_pearl']).do, 'lack')
assert.equal(judge([3, 'iron_ingot'], [20, 'birch_log']).do, 'fetch', 'wood is around')
assert.equal(judge([null, 'iron_ingot'], [1, 'diamond']).why, 'how many')
const kind = judge([30, 'iron_ingot'], [16, 'oak_log'], { affinity: 75 })
assert.ok(kind.less && kind.give.count < 6, 'tells a friend that is far too much')

// ---- talking and handing over. A stand-in for the pockets and the clock.
function table (o = {}) {
  const v = view(o)
  const t = new b.Barter(o.saved)
  let now = 1e6
  let last = null
  v.count = (n) => v.inv[n] || 0
  const said = []
  const chat = (name, l, more = {}) => { const r = t.onChat(name, plain(l), v, { now, findItem, names: ['Bot'], ...more }); if (r?.say) said.push(r.say); return r }
  const move = (more = {}) => { const m = t.move({ now, online: true, near: 2, count: v.count, fetching: false, last, ...more }); if (m?.say) said.push(m.say); return m }
  return {
    t, v, said, chat, move,
    wait: (ms) => { now += ms },
    did: (action, ok = true) => { now += 500; last = { action, ok, at: now } },
    throws: (item, n, who = 'Kim') => { t.received(who, item, n); v.inv[item] = (v.inv[item] || 0) + n }
  }
}
{ // haggling, them first, both sides kept
  const x = table()
  assert.ok(/\d/.test(x.chat('Kim', '4 iron for a diamond?').say))
  const asked = x.t.talk.get.count
  assert.ok(x.chat('Kim', `ok ${asked} then`).start, 'its own price is a deal')
  assert.equal(x.t.deal.first, 'them')
  assert.equal(x.move().name, 'awaitTrade')
  x.throws('iron_ingot', asked)
  const give = x.move()
  assert.deepEqual([give.name, give.args.itemName, give.args.count], ['giveItem', 'diamond', 1])
  x.did('giveItem'); x.v.inv.diamond--
  const end = x.move()
  assert.equal(end.done, 'ok')
  assert.equal(x.t.deal, null)
  assert.ok(x.t.notesFor('Kim')[0].includes('traded'))
}
{ // "yes", another number, and no
  const x = table()
  x.chat('Kim', '3 iron for a diamond')
  const want = x.t.talk.get.count
  const r = x.chat('Kim', 'how about 4')
  assert.ok(!r.start && x.t.talk.get.count <= want && x.t.talk.get.count > 4, 'meets in the middle')
  assert.ok(x.chat('Kim', 'deal').start)
  const y = table()
  y.chat('Kim', '3 iron for a diamond'); assert.ok(y.chat('Kim', 'nah').say); assert.equal(y.t.talk, null)
  y.chat('Kim', 'how much for a diamond'); assert.ok(y.t.talk.get.item === 'iron_ingot' && y.t.talk.get.count >= 5)
  assert.ok(y.chat('Kim', 'ill do 20 iron').start, 'more than it asked')
}
{ // someone it trusts: it goes first; they don't pay: asked once, then remembered; paying later settles it
  const x = table({ trust: 80 })
  x.chat('Kim', '8 iron for a diamond'); assert.equal(x.t.deal.first, 'me')
  assert.equal(x.move().name, 'giveItem'); x.did('giveItem'); x.v.inv.diamond--
  assert.equal(x.move().name, 'awaitTrade')
  x.wait(26000); assert.ok(/iron|turn/.test(x.move().say))
  x.wait(50000)
  const end = x.move()
  assert.equal(end.done, 'cheated')
  assert.ok(/owe|where/.test(x.chat('Kim', 'trade you 10 iron for a diamond').say))
  const back = new b.Barter(JSON.parse(JSON.stringify(x.t.toJSON())))
  assert.equal(back.owes('kim').count, 8, 'kept over a restart')
  x.throws('iron_ingot', 8); assert.equal(x.t.paidUp, 'Kim'); assert.equal(x.t.owes('Kim'), null)
}
{ // too few, then the rest; and the wrong thing goes back
  const x = table()
  x.chat('Kim', '8 iron for a diamond'); x.move()
  x.throws('iron_ingot', 5); assert.equal(x.move().name, 'awaitTrade')
  x.wait(26000); assert.match(x.move().say, /only 5.*8/)
  x.throws('cobblestone', 3)
  const back = x.move(); assert.deepEqual([back.name, back.args.itemName, back.args.count], ['giveItem', 'cobblestone', 3])
  x.did('giveItem'); x.v.inv.cobblestone -= 3
  x.throws('iron_ingot', 3); assert.equal(x.move().args.itemName, 'diamond')
}
{ // called off after they paid: they get it back
  const x = table()
  x.chat('Kim', '8 iron for a diamond'); x.move(); x.throws('iron_ingot', 8)
  assert.ok(x.chat('Kim', 'nvm changed my mind').say)
  const back = x.move(); assert.deepEqual([back.name, back.args.itemName, back.args.count], ['giveItem', 'iron_ingot', 8])
  x.did('giveItem'); x.v.inv.iron_ingot -= 8
  assert.equal(x.move().done, 'off')
  assert.equal(x.t.owes('Kim'), null)
}
{ // something it can get: gets it first, then goes over
  const x = table()
  assert.ok(x.chat('Kim', 'trade you 3 iron for 20 birch logs').start)
  assert.deepEqual(x.move().obtain, { item: 'birch_log', count: 20 })
  assert.equal(x.move({ fetching: true }), null)
  x.v.inv.birch_log = 20
  assert.ok(x.move({ fetching: false }).say)
  assert.equal(x.move({ near: 30 }).name, 'moveToPlayer')
  const y = table(); y.chat('Kim', 'trade you 3 iron for 20 birch logs'); y.move(); assert.equal(y.move({ fetching: false }).done, 'off', "couldn't get it: says so")
}
{ // who it won't trade with, what isn't its business, one at a time
  const x = table({ enemy: true }); assert.ok(/no|nah|not/.test(x.chat('Kim', '20 iron for a diamond').say)); assert.equal(x.t.deal, null)
  const y = table()
  assert.equal(y.chat('Kim', '5 iron for a diamond', { addressed: false }), null)
  assert.equal(y.chat('Kim', 'yes'), null)
  y.chat('Kim', '8 iron for a diamond'); assert.match(y.chat('Lee', '9 iron for a diamond').say, /Kim|trade/)
  assert.ok(y.chat('Kim', 'wanna trade?') === null || y.t.deal)
}
{ // "want to trade?" and asking by itself
  const x = table(); assert.match(x.chat('Kim', 'wanna trade?').say, /iron/)
  const a = x.t.ask('diamond', 1, [{ name: 'Kim', affinity: 60 }], view({ inv: { cobblestone: 64, coal: 60, iron_ingot: 30, bread: 30 }, wants: [] }), 5e6)
  assert.ok(a && /diamond/.test(a.say))
  assert.equal(x.t.ask('diamond', 1, [{ name: 'Kim', affinity: 60 }], view(), 5e6 + 1000), null, 'not again right away')
}
{ // they leave with its things
  const x = table({ trust: 80 }); x.chat('Kim', '8 iron for a diamond'); x.move(); x.did('giveItem'); x.v.inv.diamond--; x.move()
  assert.equal(x.move({ online: false }).done, 'cheated')
}
console.log('barter.test.js: all passed')
