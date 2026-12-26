'use strict'
// Run with: npm test   (or node test/orders.test.js)
// What a first conversation runs into: plain orders read by rule (requests.clearOrder), directions that are really
// questions, what it says about its own things, one conversation at a time, going along with someone, catching an
// animal that runs, and putting a table down where there is no room.
const assert = require('assert')
const path = require('path')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const { Brain, ChatResponder, instructionFromText, DEFAULT_CONFIG, deepMerge } = require(path.join(root, 'index.js'))
const requests = require(path.join(root, 'requests.js'))
const slang = require(path.join(root, 'slang.js'))
const chatcontext = require(path.join(root, 'chatcontext.js'))
const commonsense = require(path.join(root, 'commonsense.js'))
const { isPrey, straightTo } = require(path.join(root, 'combat.js'))
const { roomNear } = require(path.join(root, 'actions.js'))
const { TaskManager } = require(path.join(root, 'tasks.js'))
const { EmotionEngine } = require(path.join(root, 'emotions.js'))
const { SocialModel } = require(path.join(root, 'social.js'))
const registry = require('prismarine-registry')('1.21.11')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const quiet = { info () {}, warn () {}, debug () {}, error: console.error }
const names = ['Wanderer']
const order = (t) => requests.clearOrder(slang.plain(t, { names }), { names, findItem: (p) => requests.thingNamed(p, registry) })

// ---- 1. Lines that are nothing but an order ---------------------------------------------------------------------
{
  const is = (t, kind, item, count) => {
    const o = order(t)
    assert.ok(o, `not read as an order: ${t}`)
    assert.equal(o.kind, kind, t)
    if (item !== undefined) assert.equal(o.item, item, t)
    if (count !== undefined) assert.equal(o.count, count, t)
  }
  is('thanks, follow me', 'follow')
  is('can you follow me real quick', 'follow')
  is('come here pls', 'come')
  is('yo wanderer come over here rq', 'come')
  is('can you get me some wood', 'gather', 'oak_log')
  is('can i have some wood', 'give_item', 'oak_log')
  is('gimme 5 bread', 'give_item', 'bread', 5)
  is('can u grab me a stack of cobble', 'gather', 'cobblestone', 64)
  is('mine 10 coal', 'gather', 'coal', 10)
  is('can you give me some torches please', 'give_item', 'torch')
  is('get me 64 oak logs', 'gather', 'oak_log', 64)
  for (const t of ['do you wanna go mining with me?', 'lets go mining together']) { is(t, 'follow'); assert.equal(order(t).together, 'mining', t) }
  // Anything with more to it is the model's to read.
  for (const t of ['come here often?', 'dont follow me', 'what do you have on you', 'get me a sheep', 'give me a hand', 'get out of here', 'give me my stuff back', 'im gonna get some wood', 'follow me and bring a pickaxe', 'i need to go', 'got any wood', 'let me get some wood', 'get the door', 'come on', 'i have wood', 'come to spawn']) assert.equal(order(t), null, t)
  assert.equal(requests.thingNamed('oak planks', registry), 'oak_planks')
  assert.equal(requests.thingNamed('torches', registry), 'torch')
  assert.equal(requests.thingNamed('hand', registry), null)
  console.log('plain orders ok')
}

// ---- 2. Asking, telling and inviting are not directions to go and dig --------------------------------------------
{
  for (const t of ['how do i find diamonds', 'did you find any diamonds yet', 'where did you find iron', 'im gonna go mine some coal', 'i am going to look for iron', 'do you wanna go mining with me', 'go mining with me', 'can you get me some iron']) assert.equal(instructionFromText(t), null, t)
  for (const t of ['go mining', 'go find some iron then', 'can you look for diamonds', 'i need you to mine down', 'mine for coal']) assert.ok(instructionFromText(t)?.plan, t)
  console.log('directions ok')
}

// ---- 3. What it has of a thing someone asks about ----------------------------------------------------------------
{
  const view = { inventory: { crafting_table: 1, oak_log: 9 }, stored: { iron_ingot: 14 }, placed: [{ name: 'furnace', mine: true, distance: 40, where: '40 blocks west' }], coords: { x: 0, y: 64, z: 0 } }
  const line = (t) => chatcontext.thingFacts(registry, t, view).map((f) => f.line).join('; ')
  assert.match(line('where did you put your crafting table?'), /1 crafting table on you.*none of yours is standing/)
  assert.match(line('where is your furnace'), /you carry none; yours stands 40 blocks west/)
  assert.match(line('got any iron?'), /14 iron ingot in your own chests/)
  assert.match(line('how much wood do you have'), /9 oak log on you/)
  const issues = (reply, asked) => chatcontext.groundingIssues(registry, reply, { ...view, asked })
  assert.equal(issues('i put it 40 blocks west', 'where did you put your crafting table?').length, 1, 'a made-up place')
  assert.equal(issues('i got it on me', 'where did you put your crafting table?').length, 0)
  assert.equal(issues('40 blocks west', 'where is your furnace').length, 0)
  console.log('own things ok')
}

// ---- 4. The chat ------------------------------------------------------------------------------------------------
const chatRig = (inv = {}) => {
  const config = deepMerge(DEFAULT_CONFIG, { behavior: { owners: ['Boss'] } })
  const personality = { name: 'Wanderer', description: 'x', traits: [], likes: [], dislikes: [], quirks: [], catchphrases: [], ambitions: [], fallbackRefusals: ['nah'], baselineMood: {} }
  const items = Object.entries(inv).map(([name, count]) => ({ name, count, type: registry.itemsByName[name].id }))
  const agent = {
    config, personality, sent: [], models: 0, runtimeAdmins: [], log: quiet, dead: false,
    whereIs: () => null, coordsKnown: () => true, dangerLevel: () => 'none', dangerInfo: () => ({ level: 'none' }),
    memory: { addEvent () {}, chat: [], goal: '', events: [], lastTalkedWith: new Map() },
    reactor: { trigger () {} }, perception: { latest: null },
    reflexes: { reactionMs: () => 20, busy: false },
    executor: { current: null, busy: false, availableTools: () => [], abort () {} },
    chat: { allows: () => true, send: async (t) => { agent.sent.push(t) } },
    llm: { chat: async (m, o) => { agent.models++; return { message: `(${o.label})` } } },
    bot: { username: 'Wanderer', food: 20, health: 20, registry, game: { dimension: 'overworld' }, entity: { position: new Vec3(0, 64, 0), yaw: 0 }, entities: {}, players: { Boss: { username: 'Boss', entity: { position: new Vec3(3, 64, 0) } } }, inventory: { items: () => items } }
  }
  agent.emotions = new EmotionEngine(() => config.emotions, () => personality)
  agent.social = new SocialModel(agent, {})
  agent.tasks = new TaskManager(agent, {})
  agent.brain = Object.create(Brain.prototype)
  Object.assign(agent.brain, { agent, forced: [], onNewGoal () {} })
  const r = agent.responder = new ChatResponder(agent)
  const got = []
  r.handleRequest = async (speaker, req, o) => { got.push({ speaker, ...req, message: o.message }) }
  const say = (...lines) => { for (const message of lines) r.pending.push({ username: 'Boss', message, whisper: false }); return r.flush() }
  return { agent, r, got, say }
}

;(async () => {
  {
    const { agent, got, say } = chatRig()
    await say('thanks, follow me')
    await say('can you get me some wood')
    assert.deepEqual(got.map((g) => g.kind), ['follow', 'gather'])
    assert.equal(agent.models, 0, 'no model needed to know what was meant')
  }
  {
    // It carries the wood already: that is a hand-over, and of the wood it has.
    const { got, say } = chatRig({ birch_log: 20 })
    await say('can you get me some wood')
    assert.equal(got[0].kind, 'give_item')
    assert.equal(got[0].item, 'birch_log')
    await say('can i have 5 bread') // it has none: still a hand-over to appraise, not a trip into the mine
    assert.equal(got[1].kind, 'give_item')
  }
  {
    // While one answer is being worked out, small talk waits and is read together; a plain order does not wait.
    const { r, got } = chatRig()
    const read = []
    let release
    const real = r.answerBatch.bind(r)
    r.answerBatch = async (batch) => {
      const text = batch.map((b) => b.message).join(' | ')
      if (/follow/.test(text)) return real(batch)
      read.push(text)
      if (read.length === 1) await new Promise((resolve) => { release = resolve })
    }
    const say = (message) => { r.pending.push({ username: 'Boss', message, whisper: false }); return r.flush() }
    const first = say('so how was your day')
    await say('mine was long')
    await say('built a whole roof')
    assert.deepEqual(read, ['so how was your day'])
    r.pending.push({ username: 'Boss', message: 'x', whisper: false }); r.pending.pop()
    release(); await first; await sleep(120)
    assert.deepEqual(read, ['so how was your day', 'mine was long | built a whole roof'])
    assert.equal(r.reading, false)
    const slow = say('and what now')
    await slow
    r.reading = true
    await say('follow me')
    assert.equal(got.at(-1).kind, 'follow', 'an order gets through')
    r.reading = false
  }
  console.log('chat orders ok')

  // ---- 5. "Go mining with me": along, and at it with them, until the time is up ------------------------------------
  {
    const { agent } = chatRig()
    const { tasks } = agent
    const raw = order('go mining with me')
    const appraisal = { ...tasks.appraise('Boss', raw), outcome: 'comply' }
    tasks.accept('Boss', appraisal)
    const t = tasks.active()
    assert.equal(t?.together, 'mining')
    assert.equal(tasks.nextForcedAction().action.name, 'followPlayer')
    agent.workBeside = () => ({ name: 'mineBlock', args: { blockType: 'stone', count: 3 }, why: 'mining next to Boss' })
    assert.equal(tasks.nextForcedAction().action.name, 'mineBlock')
    tasks.onActionResult('mineBlock', {}, { ok: true, message: 'Mined 3/3 stone.' })
    assert.ok(tasks.active(), 'one round is not the end of it')
    tasks.onActionResult('mineBlock', {}, { ok: false, code: 'MISSING_TOOL', message: 'no pickaxe' })
    assert.equal(tasks.nextForcedAction().action.name, 'followPlayer', 'can not help with that: just along')
    console.log('going along ok')
  }
})().catch((err) => { console.error(err); process.exit(1) })

// ---- 6. An animal that runs, a hole with no room -----------------------------------------------------------------
{
  assert.ok(isPrey({ name: 'cow' }) && isPrey({ name: 'chicken' }))
  assert.ok(!isPrey({ name: 'zombie' }) && !isPrey({ name: 'wolf' }))
  const world = (solid) => ({ entity: { position: new Vec3(0.5, 64, 0.5) }, blockAt: (p) => { const s = solid(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)); return { name: typeof s === 'string' ? s : s ? 'stone' : 'air', boundingBox: s && s !== 'lava' ? 'block' : 'empty' } } })
  const to = new Vec3(6.5, 64, 0.5)
  assert.deepEqual(straightTo(world((x, y) => y < 64), to), { jump: false })
  assert.deepEqual(straightTo(world((x, y) => y < 64 || (x > 0 && y === 64)), to), { jump: true }, 'one step up: at a run, with a hop')
  assert.equal(straightTo(world((x, y) => y < 64 || (x === 3 && y < 67)), to), null, 'a wall')
  assert.equal(straightTo(world((x, y) => y < 64 && (x < 2 || x > 4)), to), null, 'a gap')
  assert.equal(straightTo(world((x, y) => (y === 64 && x === 3 ? 'lava' : y < 64)), to), null, 'lava')
  // At the bottom of a 1x1 shaft, a small room two blocks off.
  const hole = world((x, y, z) => !((x === 0 && z === 0 && y >= 64) || (x >= 3 && x <= 5 && z >= -1 && z <= 1 && y >= 64 && y <= 66)))
  const spots = roomNear(hole)
  assert.ok(spots.length && spots[0].x >= 3 && spots[0].y === 64, JSON.stringify(spots[0]))
  // "No room here" is about the spot: after a walk the table is tried again.
  const act = { name: 'craftItem', args: { itemName: 'stone_pickaxe', count: 1 } }
  const failed = { action: 'craftItem', args: act.args, ok: false, code: 'PLACE_FAILED', message: 'x' }
  assert.equal(commonsense.review({ action: act }, { recent: [failed, failed] })?.code, 'TRIED_TWICE')
  assert.equal(commonsense.review({ action: act }, { recent: [failed, failed, { action: 'moveToBlock', args: {}, ok: true }] }), null)
  console.log('prey and room ok')
}
