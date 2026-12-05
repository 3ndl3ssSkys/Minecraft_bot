'use strict'
// Run with: npm test   (or node test/trading.test.js)
// Covers: villager trading and enchanting (trading.js) with a fake villager and table; the reply truth check and
// clarifying questions (chatcontext.js, requests.js); the diamond-kit and enchant options (strategy.js).
const path = require('path')
const assert = require('assert')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.4')
const trading = require(path.join(__dirname, '..', 'trading.js'))
const chatcontext = require(path.join(__dirname, '..', 'chatcontext.js'))
const requests = require(path.join(__dirname, '..', 'requests.js'))
const { options } = require(path.join(__dirname, '..', 'strategy.js'))

class ActionError extends Error { constructor (code, msg) { super(msg); this.code = code } }
const it = (name, count) => ({ name, count, type: registry.itemsByName[name].id })
const offer = (inName, inCount, outName, outCount, extra = {}) => ({ inputItem1: it(inName, inCount), outputItem: it(outName, outCount), nbTradeUses: 0, maximumNbTradeUses: 12, tradeDisabled: false, ...extra })

// ---- Pure parts ----
const trades = [offer('wheat', 20, 'emerald', 1), offer('emerald', 1, 'bread', 6), offer('emerald', 3, 'golden_carrot', 3, { tradeDisabled: true })]
assert.equal(trading.offerText(trades[0]), '20 wheat → 1 emerald')
assert.equal(trading.offerText(trades[2]), '3 emerald → 3 golden carrot (sold out)')
assert.deepEqual(trading.chooseTrade(trades, 'bread', 12, { emerald: 5 }), { index: 1, times: 2, price: 1, pays: 'emerald', gets: 'bread', per: 6 })
assert.equal(trading.chooseTrade(trades, 'bread', 60, { emerald: 3 }).times, 3, 'as many as it can pay for')
assert.equal(trading.chooseTrade(trades, 'emerald', 2, { wheat: 45 }).times, 2, 'selling wheat for emeralds')
assert.ok(/costs 1 emerald and you have 0/.test(trading.chooseTrade(trades, 'bread', 1, {}).reason))
assert.ok(/sold out/.test(trading.chooseTrade(trades, 'golden_carrot', 1, { emerald: 9 }).reason))
assert.equal(trading.chooseTrade(trades, 'diamond', 1, { emerald: 9 }), null, 'nobody sells that')
const table = [{ level: 3 }, { level: 9 }, { level: 30 }]
assert.equal(trading.chooseEnchant(table, 12, 3), 1, 'level 12: the second option')
assert.equal(trading.chooseEnchant(table, 30, 2), 1, 'only 2 lapis: not the third')
assert.equal(trading.chooseEnchant(table, 30, 3), 2)
assert.equal(trading.chooseEnchant(table, 2, 3), -1)
assert.equal(trading.chooseEnchant(table, 30, 3, 0), 0, 'asked for the cheap one')

// ---- The actions, with a fake villager and enchanting table ----
function setup (inv, { level = 0 } = {}) {
  const items = Object.entries(inv).map(([n, c]) => it(n, c))
  const log = []
  const villager = { id: 5, name: 'villager', position: new Vec3(3, 64, 0) }
  const bot = {
    registry,
    entity: { position: new Vec3(0, 64, 0) },
    entities: { 5: villager },
    experience: { level },
    inventory: { items: () => items.filter((i) => i.count > 0) },
    async lookAt () {},
    async openVillager () { return { trades: JSON.parse(JSON.stringify(trades)), close () { log.push('closed') } } },
    async trade (v, index, times) { log.push(`trade ${index} x${times}`) },
    findBlock: ({ matching }) => (matching === registry.blocksByName.enchanting_table.id && bot.table ? { position: new Vec3(2, 64, 2) } : null),
    async openEnchantmentTable () {
      const t = { enchantments: [{ level: -1 }, { level: -1 }, { level: -1 }], close () { log.push('closed') } }
      t.putTargetItem = async (item) => { t.item = item }
      t.putLapis = async () => { t.enchantments = [{ level: 2 }, { level: 7 }, { level: 20 }] }
      t.enchant = async (c) => { log.push(`enchant ${c}`); t.item.enchants = [{ name: 'efficiency', lvl: c + 1 }] }
      t.takeTargetItem = async () => t.item
      return t
    }
  }
  const ACTIONS = {}
  trading.install(ACTIONS, {
    ActionError,
    argNumber: (a, k, { def, min = -Infinity, max = Infinity } = {}) => { const v = a?.[k]; if (v === undefined || v === '') { if (def !== undefined) return def; throw new ActionError('INVALID_ARGS', k) } return Math.min(max, Math.max(min, Number(v))) },
    argString: (a, k, { def } = {}) => { const v = a?.[k]; if (v === undefined || v === '') { if (def !== undefined) return def; throw new ActionError('INVALID_ARGS', k) } return String(v) },
    sleep: async () => {},
    goals: { GoalFollow: class {}, GoalNear: class {} },
    gotoGoal: async () => {},
    findInventoryItem: (b, name) => items.find((i) => i.name === name && i.count > 0) || null,
    throwIfAborted: () => {}
  }, {})
  const events = []
  return { bot, ACTIONS, log, ctx: { bot, memory: { addEvent: (k, t) => events.push(t) } }, events }
}

;(async () => {
  let t = setup({ emerald: 4 })
  assert.ok(/offers: 20 wheat → 1 emerald; 1 emerald → 6 bread/.test(await t.ACTIONS.tradeWithVillager.run(t.ctx, { want: 'list' })))
  assert.ok(/offers:/.test(t.events[0]), 'the offers are remembered')
  assert.equal(await t.ACTIONS.tradeWithVillager.run(t.ctx, { want: 'bread', count: 12 }), 'Traded 2 emerald for 12 bread.')
  assert.ok(t.log.includes('trade 1 x2') && t.log.includes('closed'))
  await assert.rejects(t.ACTIONS.tradeWithVillager.run(t.ctx, { want: 'diamond' }), /Nobody here sells diamond/)
  t = setup({})
  await assert.rejects(t.ACTIONS.tradeWithVillager.run(t.ctx, { want: 'bread' }), /costs 1 emerald and you have 0/)
  t.bot.entities = {}
  await assert.rejects(t.ACTIONS.tradeWithVillager.run(t.ctx, { want: 'list' }), /No villager/)

  // Enchanting: the best option it can afford; "pickaxe" finds its pickaxe; the reasons when it can't.
  t = setup({ iron_pickaxe: 1, lapis_lazuli: 3 }, { level: 9 })
  await assert.rejects(t.ACTIONS.enchantItem.run(t.ctx, { itemName: 'pickaxe' }), /No enchanting table/)
  t.bot.table = true
  assert.equal(await t.ACTIONS.enchantItem.run(t.ctx, { itemName: 'pickaxe' }), 'Enchanted your pickaxe with efficiency 2 for 2 levels and 2 lapis.')
  assert.ok(t.log.includes('enchant 1'))
  await assert.rejects(t.ACTIONS.enchantItem.run(t.ctx, { itemName: 'iron_pickaxe' }), /already enchanted/)
  t = setup({ iron_sword: 1 }, { level: 30 })
  await assert.rejects(t.ACTIONS.enchantItem.run(t.ctx, { itemName: 'iron_sword' }), /lapis/)
  t = setup({ iron_sword: 1, lapis_lazuli: 3 }, { level: 1 })
  t.bot.table = true
  await assert.rejects(t.ACTIONS.enchantItem.run(t.ctx, { itemName: 'iron_sword' }), /Can't afford an enchantment yet \(you're level 1/)
  console.log('trading and enchanting ok')

  // ---- The truth check on replies ----
  const view = { inventory: { oak_log: 12, raw_iron: 2, bread: 3 }, coords: null, foods: new Set(['bread']) }
  const bad = (s) => chatcontext.groundingIssues(registry, s, view)
  assert.deepEqual(bad('yeah i have 5 diamonds'), ["you don't carry any diamond"])
  assert.deepEqual(bad('i have like 40 oak logs'), ['you carry 12 oak log, not 40'])
  assert.ok(bad('im at 120 64 -300')[0].includes('coordinates'))
  assert.ok(bad('ill just fly over')[0].includes("can't fly"))
  for (const fine of ['i got some iron', 'i dont have any diamonds', 'got any iron?', 'sure, got a few logs for you', 'i have to go', 'got it', 'i got lost lol', 'yeah i have food', 'nah i need iron first', 'got 2 raw iron and some bread', 'if i had diamonds id share']) assert.deepEqual(bad(fine), [], fine)
  assert.equal(chatcontext.withoutClaims(registry, 'yeah i have 5 diamonds. come over', view), 'come over')
  assert.deepEqual(chatcontext.groundingIssues(registry, 'im at 120 64 -300', { ...view, coords: { x: 120, y: 64, z: -300 } }), [], 'it knows its coordinates')

  // ---- Clarifying questions ----
  const names = (text) => chatcontext.mentioned(registry, text).some((m) => m.kind === 'thing')
  const find = (text) => chatcontext.mentioned(registry, text).find((m) => m.kind === 'thing')?.name || null
  assert.equal(requests.missing({ kind: 'gather', item: 'stuff' }, 'can you get me some stuff', names), 'item')
  assert.equal(requests.missing({ kind: 'gather', item: 'oak_log' }, 'get me logs', names), null)
  assert.equal(requests.missing({ kind: 'give_item', item: '' }, 'give me some iron', names), null)
  assert.equal(requests.missing({ kind: 'attack', target: '' }, 'go fight', names), 'target')
  assert.equal(requests.missing({ kind: 'attack', target: '' }, 'kill that zombie', names), null)
  assert.equal(requests.missing({ kind: 'build' }, 'build something for me', names), 'what')
  assert.equal(requests.missing({ kind: 'build' }, 'build me a house', names), null)
  const pending = { req: { kind: 'gather', description: 'get stuff', item: '', count: 0 }, missing: 'item', message: 'can you get me some stuff' }
  const filled = requests.fillIn(pending, 'like 20 cobblestone', { findItem: find })
  assert.equal(filled.req.item, 'cobblestone')
  assert.equal(filled.req.count, 20)
  assert.deepEqual(requests.fillIn(pending, 'nvm', { findItem: find }), { cancel: true })
  assert.equal(requests.fillIn(pending, 'idk lol', { findItem: find }), null)
  assert.equal(requests.fillIn({ req: { kind: 'attack', description: 'fight' }, missing: 'target', message: 'go fight' }, 'steve', { players: ['Steve'] }).req.target, 'Steve')
  const built = requests.fillIn({ req: { kind: 'build', description: 'build something' }, missing: 'what', message: 'build something for me' }, 'a small tower by the river')
  assert.equal(requests.planFor(built.message, built.req).first.args.purpose, 'lookout', 'the answer makes it a real plan')
  console.log('truth check and questions ok')

  // ---- Strategy: the diamond kit, and enchanting ----
  const base = { tier: 4, health: 20, food: 20, time: 6000, dim: 'overworld', layout: 'outdoors', freeSlots: 20, homeKnown: true, farm: { crop: 'wheat', distance: 300, sinceMin: 1 } }
  const kit = { diamond_pickaxe: 1, iron_sword: 1, shield: 1, bread: 20, white_bed: 1, torch: 40, bucket: 1 }
  const iron = { head: 'iron_helmet', torso: 'iron_chestplate', legs: 'iron_leggings', feet: 'iron_boots', offHand: 'shield' }
  const ids = (v) => options(v).map((o) => o.id)
  assert.ok(ids({ ...base, inv: { ...kit, diamond: 2 }, equipped: iron }).includes('diamond_sword'))
  assert.ok(ids({ ...base, inv: { ...kit, diamond_sword: 1, diamond: 8 }, equipped: iron }).includes('diamond_chestplate'))
  assert.ok(ids({ ...base, inv: { ...kit, diamond_sword: 1, diamond: 1 }, equipped: iron }).includes('more_diamonds'))
  assert.deepEqual(options({ ...base, inv: kit, equipped: iron, enchantable: 'diamond_pickaxe' }).find((o) => o.id === 'enchant').action, { name: 'enchantItem', args: { itemName: 'diamond_pickaxe' } })
  assert.ok(!ids({ ...base, tier: 1, inv: kit, equipped: iron, enchantable: 'diamond_pickaxe' }).includes('enchant'), 'a novice doesn\'t know enchanting')
  console.log('strategy ok')
  console.log('trading tests passed')
})().catch((err) => { console.error(err); process.exit(1) })

// ---- The chat wiring: a vague request gets a question, the answer carries it out; an untrue reply is rewritten ----
;(async () => {
  const { ChatResponder } = require(path.join(__dirname, '..', 'index.js'))
  const sent = []
  const asked = []
  const agent = {
    config: { chat: {} },
    log: { info () {}, debug () {}, warn () {} },
    personality: { name: 'Wanderer', description: 'x', traits: [], likes: [], dislikes: [], quirks: [], catchphrases: [], ambitions: [], fallbackRefusals: ['nah'] },
    bot: { username: 'Wanderer', registry, players: { Steve: {} }, entity: { position: new Vec3(0, 64, 0) }, game: { gameMode: 'survival' } },
    social: { isHostile: () => false, relationshipLine: () => 'fine' },
    emotions: { describe: () => 'calm', fromLabel () {} },
    tasks: { itemInText: () => null, alignment: () => null },
    memory: { lastTalkedWith: new Map() },
    perception: { latest: { inventory: { items: { oak_log: 12 } } } },
    coordsKnown: () => false,
    chat: { send: async (text) => { sent.push(text) } },
    llm: { chat: async (messages, o) => { asked.push({ label: o.label, text: messages[1].content }); return o.label === 'reply-fix' ? { message: 'nah no diamonds yet' } : { message: 'what do you need?' } } }
  }
  const r = new ChatResponder(agent)
  const out = await r.handleRequest('Steve', { kind: 'gather', description: 'get stuff', item: 'stuff', count: 0 }, { message: 'can you get me some stuff' })
  assert.deepEqual(out, { outcome: 'ask', missing: 'item' })
  assert.deepEqual(sent, ['what do you need?'])
  assert.ok(/which item, how many/.test(asked[0].text))
  assert.equal(r.clarify.get('Steve').missing, 'item')
  // The answer: the same request, now complete, goes through (handleRequest stubbed to see what it gets).
  let got = null
  r.handleRequest = async (speaker, req, o) => { got = { speaker, req, message: o.message } }
  r.pending.push({ username: 'Steve', message: '20 cobblestone please', whisper: false })
  r.dangerNote = () => ''
  agent.dangerLevel = () => 'none'
  agent.emotions.modifiers = () => ({ talkativeness: 1 })
  await r.flush()
  assert.equal(got.req.item, 'cobblestone')
  assert.equal(got.req.count, 20)
  assert.ok(got.req.clarified, 'no second question')
  assert.ok(!r.clarify.has('Steve'))
  // An untrue reply is rewritten; a true one is left alone.
  const r2 = new ChatResponder(agent)
  assert.equal(await r2.grounded('yeah i have 5 diamonds', { user: 'facts', speaker: 'Steve' }), 'nah no diamonds yet')
  assert.equal(await r2.grounded('got 12 oak logs', { user: 'facts', speaker: 'Steve' }), 'got 12 oak logs')
  agent.llm.chat = async () => ({ message: 'i have 9 diamonds. want some logs?' }) // the rewrite is wrong again: the claim is cut
  assert.equal(await r2.grounded('yeah i have 5 diamonds', { user: 'facts', speaker: 'Steve' }), 'want some logs?')
  console.log('chat wiring ok')
})().catch((err) => { console.error(err); process.exit(1) })
