'use strict'
// How it answers what can't wait: a hit (within this level's reaction time, not before), urgent chat ("stop!",
// "behind you!", "help"), being asked to come by someone it can't see, and not standing about at the start.
const assert = require('assert')
const path = require('path')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const { Brain, ChatResponder } = require(path.join(root, 'index.js'))
const urgent = require(path.join(root, 'urgent.js'))
const { Whereabouts, coordsFrom, answer, GO_MS } = require(path.join(root, 'whereabouts.js'))
const { ActionExecutor } = require(path.join(root, 'actions.js'))
const { reactionAt, skillAt } = require(path.join(root, 'intelligence.js'))
const { throwIfAborted } = require(path.join(root, 'util.js'))
const { TaskManager } = require(path.join(root, 'tasks.js'))
const { EmotionEngine } = require(path.join(root, 'emotions.js'))
const { SocialModel } = require(path.join(root, 'social.js'))
const { DEFAULT_CONFIG, deepMerge } = require(path.join(root, 'index.js'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const quiet = { info () {}, warn () {}, debug () {}, error: console.error }

// ---- 1. What counts as urgent -------------------------------------------------------------------------------
{
  const kind = (t) => urgent.read(t, { names: ['Typer'] })?.kind || null
  const want = {
    stop: ['stop', 'STOP!!', 'Typer stop', 'stop typer please', 'bro stop', 'stop digging'],
    wait: ['wait', 'wait for me', 'hold on a sec', "don't move", 'stay there'],
    warn: ['behind you!', 'creeper!', 'CREEPER', 'watch out', 'zombie behind you typer', 'there is a skeleton on you'],
    run: ['run', 'RUN!!!', 'get out of there', 'run away'],
    help: ['help', 'HELP ME', 'help im dying', 'im under attack', 'help a zombie'],
    come: ['come here now', 'COME HERE', 'get over here quick'],
    follow: ['follow me hurry'],
    // All of this can wait for a normal reading.
    null: ['come here', 'follow me', "don't stop", 'stop it lol', 'wait what', 'look out for diamonds', 'run to the village', 'run a server', 'help me with this', 'help me build a house', 'can you help?',
      'how do i make a creeper farm', 'creeper', 'i got killed by a creeper', 'help me find iron', 'wait till night', 'get me 20 logs now', 'where are you', '']
  }
  for (const [k, lines] of Object.entries(want)) for (const l of lines) assert.equal(String(kind(l)), k, `"${l}"`)
  assert.ok(urgent.read('stop mining here').about, 'it stops, and the rule is still read')
  assert.ok(!urgent.read('stop').about)
  assert.ok(urgent.read('stay here').stay)
  assert.equal(urgent.read('creeper behind you').mob, 'creeper')
  assert.equal(urgent.read('wither skeletons behind you').mob, 'wither_skeleton', 'the way the game spells it')
  assert.equal(urgent.read('stop', { names: ['.St*op'] }).kind, 'stop', 'odd names are only names')
  console.log('urgent lines ok')
}

// ---- 2. Where someone is ------------------------------------------------------------------------------------
{
  assert.deepEqual(coordsFrom('im at 120, 64, -30'), { x: 120, y: 64, z: -30 })
  assert.deepEqual(coordsFrom('x: 100 z: -200'), { x: 100, y: null, z: -200 })
  assert.deepEqual(coordsFrom('at x=10.5 y=70 z=5.'), { x: 10, y: 70, z: 5 })
  assert.equal(coordsFrom('i have 3 diamonds and 20 iron'), null)
  const w = new Whereabouts()
  w.note('Steve', new Vec3(10.6, 64, -3.2), 'overworld', { now: 1000 })
  assert.deepEqual([w.of('steve', 'overworld', { now: 2000 }).x, w.of('steve', 'overworld', { now: 2000 }).z], [10, -4])
  assert.equal(w.of('Steve', 'the_nether', { now: 2000 }), null, 'another dimension')
  assert.equal(w.of('Steve', 'overworld', { now: 1000 + GO_MS + 1 }), null, 'too long ago to just walk there')
  w.forget('STEVE')
  assert.equal(w.of('Steve', 'overworld', { now: 2000 }), null)
  const resolve = (q) => /village/.test(q) ? { label: 'the village', x: 300, y: 70, z: 5 } : null
  assert.deepEqual(answer('at the village', { resolve }), { pos: { x: 300, y: 70, z: 5 }, label: 'the village' })
  assert.deepEqual(answer('nvm', { resolve }), { cancel: true })
  assert.deepEqual(answer('100 64 5', { coords: false }), { unknownCoords: true })
  assert.equal(answer('lol', { resolve }), null)
  console.log('whereabouts ok')
}

// ---- 3. An interrupted action really stops, whichever way it asks --------------------------------------------
{
  const c = new AbortController()
  c.abort('hit')
  assert.throws(() => throwIfAborted(c.signal))
  assert.throws(() => throwIfAborted({ bot: {}, signal: c.signal }), 'the ctx form used by farming, brewing, guiding...')
  throwIfAborted(new AbortController().signal)
  throwIfAborted(undefined)
  console.log('interrupts ok')
}

// ---- What is worth dropping the work for: danger and real hunger, not a noise or a snack ---------------------
{
  const inv = { reason: 'footsteps', pos: new Vec3(9, 64, 0), at: Date.now() }
  const agent = {
    bot: { entity: { position: new Vec3(0, 64, 0) }, entities: {}, players: {}, health: 20, food: 20, registry: { foodsByName: { bread: {} } }, inventory: { items: () => [{ name: 'bread', count: 3 }] } },
    config: { behavior: { autoEat: true, autoEatBelow: 14, fleeHealthBelow: 6, selfDefense: true }, senses: { investigate: true }, mind: { curiosity: 1 } },
    senses: { perceive: () => [] }, threat: () => ({ list: [] }), intelligence: { level: () => 3 }, investigation: inv,
    social: { isHostile: () => false }, tasks: { active: () => null }, emotions: { stimulate () {}, dominant: () => ({ label: 'calm' }) }
  }
  const brain = Object.assign(Object.create(Brain.prototype), { agent, reflexCooldowns: new Map(), truces: new Map() })
  assert.equal(brain.reflex(true), null, 'a noise can wait until it is done')
  assert.ok(!inv.done, 'and is not forgotten over it')
  assert.equal(brain.reflex()?.action.name, 'moveToBlock', 'then it goes and looks')
  agent.bot.food = 12
  assert.equal(brain.reflex(true), null, 'nor for a snack')
  assert.equal(brain.reflex()?.action.name, 'eatFood')
  agent.bot.food = 6
  assert.equal(brain.reflex(true), true, 'too hungry to run is worth it')
  console.log('worth dropping it for ok')
}

const main = async () => {
  // ---- 4. A hit is answered after this level's reaction time, not before ---------------------------------------
  const hitRig = (ms, act = true) => {
    const log = []
    const t0 = Date.now()
    const agent = {
      dead: false,
      bot: { entity: { position: new Vec3(0, 64, 0) }, entities: {}, health: 20 },
      config: { behavior: { interruptOnDamage: true } },
      reflexes: { reactionMs: () => ms },
      executor: { current: { name: 'explore' }, abort: (why) => { log.push([Date.now() - t0, why]); agent.executor.current = null } }
    }
    const brain = Object.create(Brain.prototype)
    Object.assign(brain, { agent, forced: [], reflexCooldowns: new Map() })
    const real = brain.reflex
    brain.reflex = function (dry) { return Date.now() < (this.reactAt || 0) ? real.call(this, dry) : act }
    return { brain, agent, log }
  }
  const slow = hitRig(reactionAt(skillAt(0)))
  const fast = hitRig(reactionAt(skillAt(7)))
  for (const r of [slow, fast]) { r.brain.onDamage(); assert.equal(r.log.length, 0, 'never in the same instant'); assert.equal(r.brain.reflex(true), null, 'and the loop\'s own reflexes wait too') }
  await sleep(150)
  assert.equal(slow.log.length, 0, 'a beginner is still taking it in')
  assert.ok(fast.log.length === 1 && fast.log[0][0] >= 65 && fast.log[0][0] < 140, `Impossible: ${JSON.stringify(fast.log)}`)
  slow.brain.onDamage() // hits that keep coming don't start it over
  await sleep(350)
  assert.ok(slow.log.length === 1 && slow.log[0][0] >= 395 && slow.log[0][0] < 480, `Beginner: ${JSON.stringify(slow.log)}`)
  assert.equal(slow.brain.hurry, true, 'and nothing is added on top of it')
  slow.agent.executor.current = { name: 'explore' }
  slow.brain.onDamage()
  assert.equal(slow.log.length, 2, 'already on edge: the next hit needs no new reaction')
  const later = hitRig(100)
  later.brain.reactAt = Date.now() - 5000
  assert.ok(later.brain.feelHit() > 90, 'out of the blue again: a new one')
  // Hit twice a second for as long as you like: it always gets to answer.
  const spam = hitRig(480)
  for (let i = 0; i < 4; i++) { spam.agent.executor.current = { name: 'explore' }; spam.brain.onDamage(); await sleep(250) }
  assert.ok(spam.log.length >= 1)
  console.log('reaction to a hit ok')

  // ---- 5. Not standing there at the start: a look round, then off ---------------------------------------------
  {
    const calls = []
    const agent = {
      config: { busyWork: { enabled: true }, server: {} },
      bot: { entity: { position: new Vec3(0, 64, 0), onGround: false }, entities: {}, registry: require('minecraft-data')('1.20.4'), findBlocks: () => [], time: { timeOfDay: 1000 }, isSleeping: false },
      executor: { current: null, availableTools: () => ['explore', 'wait'], execute: async (name, args) => { calls.push([name, args]); await sleep(20); return { ok: true, message: '' } } },
      personality: {}, memory: { chat: [], addEvent () {} }, tasks: { active: () => null, onActionResult () {} }, perception: { latest: { nearbyBlocks: {}, layout: 'outdoors' } },
      dangerLevel: () => 'none', strategyOptions: () => [], log: quiet, experience: { note () {} }, containers: { seenRecently: () => true }
    }
    const brain = Object.create(Brain.prototype)
    Object.assign(brain, { agent, forced: [], learnFrom () {}, situation: () => ({}), noteOption () {} })
    const h = brain.startMeanwhile([])
    await sleep(700)
    h.settled = true
    assert.deepEqual(calls.map((c) => c[0]), ['wait', 'explore'])
    assert.equal(calls[0][1].look, true)
    // Asked to stay, or sitting out the night indoors: it stays.
    agent.memory.chat = [{ from: 'Steve', at: Date.now(), text: 'wait here' }]
    assert.equal(brain.mayWander(), false)
    agent.memory.chat = []
    agent.bot.time.timeOfDay = 15000
    agent.perception.latest.layout = 'under a roof'
    assert.equal(brain.mayWander(), false)
    console.log('look round first ok')
  }

  // ---- 6. Going to someone out of sight -------------------------------------------------------------------------
  {
    const { ACTIONS } = require(path.join(root, 'actions.js'))
    const ctx = { bot: { players: { Steve: { username: 'Steve' } }, entity: { position: new Vec3(0, 64, 0) }, inventory: { items: () => [] } }, config: { behavior: { pathfinding: {} } }, signal: new AbortController().signal, whereIs: () => null }
    await assert.rejects(ACTIONS.moveToPlayer.run(ctx, { playerName: 'Steve' }), (e) => e.code === 'WHERE' && /don't know where/.test(e.message))
    await assert.rejects(ACTIONS.followPlayer.run(ctx, { playerName: 'Steve' }), (e) => e.code === 'WHERE')
    ctx.whereIs = () => ({ x: 5000, y: 64, z: 0, how: 'seen' })
    await assert.rejects(ACTIONS.moveToPlayer.run(ctx, { playerName: 'Steve' }), (e) => e.code === 'TOO_FAR')
    console.log('out of sight ok')
  }

  // ---- 7. "Come here" from someone it can't see: it goes where it last saw them, or asks, and never says yes to nothing
  const chatRig = ({ replyMs = 0 } = {}) => {
    const config = deepMerge(DEFAULT_CONFIG, { behavior: { owners: ['Boss'] } })
    const personality = { name: 'Wanderer', description: 'x', traits: [], likes: [], dislikes: [], quirks: [], catchphrases: [], ambitions: [], fallbackRefusals: ['nah'], baselineMood: 'calm', forgiveness: 0.5, helpfulness: 0.6, patience: 1, forgetfulness: 0.3, violence: 0.35, generosity: 0.5, temperament: {} }
    const agent = {
      config, personality, events: [], prompts: [], sent: [], queued: [], aborts: [], reactions: [], runtimeAdmins: [], log: quiet, dead: false,
      whereabouts: new Whereabouts(),
      whereIs: (n) => agent.whereabouts.of(n, 'overworld'),
      coordsKnown: () => true, dangerLevel: () => 'none', dangerInfo: () => ({ level: 'none' }),
      memory: { addEvent: (k, t) => agent.events.push(`${k}: ${t}`), chat: [], goal: '', events: [], lastTalkedWith: new Map() },
      reactor: { trigger: (t) => agent.reactions.push(t) },
      places: { resolve: (q) => /village/.test(q) ? { label: 'the village', x: 90, y: 64, z: 0 } : null, directions: () => '90 blocks east' },
      perception: { latest: null },
      reflexes: { reactionMs: () => 20, busy: false },
      executor: { current: null, busy: false, availableTools: () => [], abort: (w) => { agent.aborts.push(w); agent.executor.current = null } },
      chat: { allows: () => true, send: async (t) => { agent.sent.push(t) } },
      llm: { chat: async (m, o) => { agent.prompts.push({ label: o.label, text: m[1].content }); await sleep(replyMs); return { message: `(${o.label})` } } },
      bot: { username: 'Wanderer', food: 20, health: 20, game: { dimension: 'overworld' }, entity: { position: new Vec3(0, 64, 0), yaw: 0 }, entities: {}, players: { Boss: { username: 'Boss' }, Wanderer: {} }, registry: require('minecraft-data')('1.20.4'), inventory: { items: () => [] }, look: async () => {} }
    }
    agent.emotions = new EmotionEngine(() => config.emotions, () => personality)
    agent.social = new SocialModel(agent, {})
    agent.tasks = new TaskManager(agent, {})
    const appraise = agent.tasks.appraise.bind(agent.tasks)
    agent.tasks.appraise = (from, raw) => ({ ...appraise(from, raw), outcome: 'comply' }) // the willing half isn't what's tested here
    agent.brain = Object.create(Brain.prototype)
    Object.assign(agent.brain, { agent, forced: [], truces: new Map(), reflexCooldowns: new Map(), reflex: () => null, onNewGoal () { agent.newGoals = (agent.newGoals || 0) + 1 } })
    const r = agent.responder = new ChatResponder(agent)
    return { agent, r, tasks: agent.tasks }
  }
  const come = { kind: 'come', description: 'come over', target: 'Boss', effort: 'trivial', risk: 'none' }
  {
    // Seen a minute ago: off it goes, and says where it's heading.
    const { agent, r, tasks } = chatRig()
    agent.whereabouts.note('Boss', new Vec3(90, 64, 0), 'overworld')
    await r.handleRequest('Boss', come, { message: 'come here' })
    assert.ok(/heading for where you last saw them \(90 blocks east\)/.test(agent.prompts[0].text), agent.prompts[0].text)
    assert.equal(tasks.nextForcedAction().action.name, 'moveToPlayer')
    // It got there and they had left: that is a question, not a failure.
    agent.whereabouts.forget('Boss')
    tasks.onActionResult('moveToPlayer', { playerName: 'Boss' }, { ok: false, code: 'WHERE', message: "Boss isn't there" })
    await sleep(5)
    assert.ok(/Ask them where they are/.test(agent.prompts.at(-1).text))
    assert.equal(tasks.nextForcedAction(), null, 'its own things meanwhile')
    assert.ok(tasks.active(), 'still on it')
    assert.ok(/asked where they are/.test(tasks.statusForPrompt().task.waiting))
    // "at the village": on its way.
    r.pending.push({ username: 'Boss', message: 'at the village', whisper: false })
    await r.flush()
    assert.deepEqual([agent.whereIs('Boss').x, agent.whereIs('Boss').how], [90, 'told'])
    await sleep(2)
    assert.equal(tasks.nextForcedAction().action.name, 'moveToPlayer')
    tasks.onActionResult('moveToPlayer', { playerName: 'Boss' }, { ok: true, message: 'Reached Boss.' })
    assert.equal(tasks.history.at(-1).status, 'done')
  }
  {
    // No idea where they are: the yes and the question are one line.
    const { agent, r, tasks } = chatRig()
    await r.handleRequest('Boss', come, { message: 'come here' })
    assert.equal(agent.sent.length, 1)
    assert.ok(/ask where they are/.test(agent.prompts[0].text))
    assert.equal(tasks.nextForcedAction(), null)
    assert.equal(tasks.active().attempts, 0, 'nothing tried, nothing failed')
    // They walk into view by themselves.
    agent.bot.players.Boss.entity = { position: new Vec3(20, 64, 0), type: 'player', username: 'Boss' }
    assert.equal(tasks.nextForcedAction().action.name, 'moveToPlayer')
    // Being interrupted on the way isn't a failed try; not getting through three times is, and it says why.
    for (let i = 0; i < 5; i++) { tasks.onActionResult('moveToPlayer', { playerName: 'Boss' }, { ok: false, code: 'ABORTED', message: 'hit' }); assert.ok(tasks.nextForcedAction()) }
    for (let i = 0; i < 4 && tasks.active(); i++) { tasks.onActionResult('moveToPlayer', { playerName: 'Boss' }, { ok: false, code: 'NO_PATH', message: 'There is no walkable path to Boss.' }); tasks.nextForcedAction() }
    assert.equal(tasks.history.at(-1).status, 'abandoned')
    assert.equal(tasks.history.at(-1).partialReason, 'There is no walkable path to Boss.')
  }
  {
    // Never hears back: it lets it go after five minutes, saying it couldn't find them.
    const { agent, r, tasks } = chatRig()
    await r.handleRequest('Boss', come, { message: 'come here' })
    tasks.active().lost.since -= 6 * 60000
    assert.equal(tasks.nextForcedAction(), null)
    assert.equal(tasks.history.at(-1).partialReason, "you couldn't find Boss")
    assert.deepEqual(agent.reactions, ['taskAbandoned'])
  }
  {
    // It gave up while the "sure" was still being thought up: the "sure" is never sent.
    const { agent, r, tasks } = chatRig({ replyMs: 60 })
    agent.bot.players.Boss.entity = { position: new Vec3(20, 64, 0), type: 'player', username: 'Boss' }
    const p = r.handleRequest('Boss', come, { message: 'come here' })
    await sleep(15)
    tasks.finish(tasks.active(), 'abandoned')
    await p
    assert.deepEqual(agent.sent, [])
    assert.deepEqual(agent.reactions, ['taskAbandoned'], 'the one line it does say')
    const quietOne = chatRig({ replyMs: 60 })
    quietOne.agent.config.reactions.enabled = false
    quietOne.agent.bot.players.Boss.entity = agent.bot.players.Boss.entity
    const q = quietOne.r.handleRequest('Boss', come, { message: 'come here' })
    await sleep(15)
    quietOne.tasks.finish(quietOne.tasks.active(), 'abandoned')
    await q
    assert.deepEqual(quietOne.agent.sent, ['(say)'])
    assert.ok(/didn't work out/.test(quietOne.agent.prompts.at(-1).text))
  }
  {
    // "im at the village" without being asked, on the way to where they were: the walk hears about it.
    const { agent, r } = chatRig()
    agent.whereabouts.note('Boss', new Vec3(200, 64, 0), 'overworld')
    await r.handleRequest('Boss', come, { message: 'come here' })
    assert.equal(r.saysWhere('Boss', 'im at the village'), true)
    assert.equal(agent.whereIs('Boss').x, 90)
    assert.equal(r.saysWhere('Boss', 'did you find 3 or 4 diamonds'), false)
    assert.equal(r.saysWhere('Rando', 'im at 5 64 5'), false, 'only the one it is going to')
  }
  console.log('come here from out of sight ok')

  // ---- 8. Urgent chat: the body first --------------------------------------------------------------------------
  const zombie = (id, x, name = 'zombie') => ({ id, name, kind: 'Hostile mobs', type: 'hostile', isValid: true, position: new Vec3(x, 64, 0) })
  {
    const { agent, r } = chatRig()
    agent.executor.current = { name: 'mineBlock', args: {} }
    agent.brain.obtain = { item: 'iron_ingot' }
    assert.equal(r.urgent('Boss', 'stop!'), true)
    assert.equal(agent.aborts.length, 0, 'not before it could have read it')
    await sleep(500)
    assert.deepEqual(agent.aborts, ['Boss said stop'])
    assert.deepEqual(agent.brain.forced[0].action, { name: 'wait', args: { seconds: 5 } })
    assert.equal(agent.brain.obtain, null, 'an owner called it off')
    assert.ok(/stopped right away \(you were busy with: mine block\)/.test(agent.prompts[0].text))
    // Someone it doesn't answer to: it stops for a moment, and keeps its own plans.
    agent.bot.players.Rando = { username: 'Rando' }
    agent.brain.obtain = { item: 'iron_ingot' }
    await r.actOnUrgent('Rando', urgent.read('wait'), 'wait', false)
    assert.ok(agent.brain.obtain)
    // Said five times it is one stop, and someone it doesn't answer to can't keep it standing there.
    await r.actOnUrgent('Boss', urgent.read('stop'), 'stop', false)
    assert.equal(agent.brain.forced.length, 1)
    assert.equal(r.urgent('Rando', 'stop'), true)
    assert.equal(r.urgent('Rando', 'stop'), false)
    assert.equal(r.urgent('Boss', 'stop'), true)
    assert.equal(r.urgent('Boss', 'stop'), true)
    await sleep(500)
    // Not halfway out of danger.
    agent.executor.current = { name: 'retreat', args: {} }
    agent.aborts.length = 0
    await r.actOnUrgent('Boss', urgent.read('stop'), 'stop', false)
    assert.deepEqual(agent.aborts, [])
    // Ordinary chat and enemies go the normal way.
    assert.equal(r.urgent('Boss', 'come here'), false)
    agent.lastAttacker = { name: 'Rando', at: Date.now() }
    assert.equal(r.urgent('Rando', 'stop'), false, 'that is for considerTruce')
    agent.config.chat.urgent = false
    assert.equal(r.urgent('Boss', 'stop'), false)
  }
  {
    const { agent, r } = chatRig()
    agent.bot.entities = { 7: zombie(7, 15) }
    await r.actOnUrgent('Boss', urgent.read('RUN!'), 'RUN!', false)
    assert.deepEqual(agent.brain.forced[0].action, { name: 'retreat', args: { entityId: 7, distance: 20 } })
    // "creeper behind you": named and really there, so it's known without looking.
    const c = chatRig()
    c.agent.bot.entities = { 9: zombie(9, 3, 'creeper') }
    c.agent.brain.reflex = () => c.agent.creeperAlert ? { source: 'reflex', action: { name: 'retreat', args: { entityId: 9 } } } : null
    await c.r.actOnUrgent('Boss', urgent.read('creeper behind you'), 'creeper behind you', false)
    assert.equal(c.agent.brain.forced[0].action.name, 'retreat')
    // A warning about nothing: it turns round, sees nothing, says so.
    const n = chatRig()
    const turns = []
    n.agent.bot.look = async (yaw) => { turns.push(yaw) }
    n.agent.senses = { perceivedCache: { at: 0 }, perceive: () => [] }
    await n.r.actOnUrgent('Boss', urgent.read('behind you'), 'behind you', false)
    assert.deepEqual(turns, [Math.PI])
    assert.ok(/didn't see anything/.test(n.agent.prompts[0].text))
  }
  {
    // Help: straight at what's on them when it can take it; otherwise it says so; out of sight, it comes.
    const h = chatRig()
    h.agent.bot.players.Boss.entity = { position: new Vec3(20, 64, 0), type: 'player', username: 'Boss' }
    h.agent.bot.entities = { 4: zombie(4, 22) }
    h.agent.threat = () => ({ list: [{ id: 4, verdict: 'fight' }] })
    await h.r.actOnUrgent('Boss', urgent.read('HELP!'), 'HELP!', false)
    assert.deepEqual(h.agent.brain.forced[0].action, { name: 'attackTarget', args: { entityId: 4, maxSeconds: 25 } })
    h.agent.brain.forced = []
    h.agent.threat = () => ({ list: [{ id: 4, verdict: 'flee' }] })
    await h.r.actOnUrgent('Boss', urgent.read('HELP!'), 'HELP!', false)
    assert.equal(h.agent.brain.forced.length, 0)
    assert.ok(/can't take it either/.test(h.agent.prompts.at(-1).text))
    const far = chatRig()
    await far.r.actOnUrgent('Boss', urgent.read('help im dying'), 'help im dying', false)
    assert.ok(far.tasks.active().lost, 'on it, and asking where')
  }
  console.log('urgent chat ok')

  // ---- 9. One decision at a time: a new question drops the older one, sent or not ------------------------------
  {
    const signals = []
    const brain = Object.create(Brain.prototype)
    Object.assign(brain, {
      agent: { log: quiet, config: { llm: {}, mind: {} }, emotions: {}, executor: { describeTools: () => '' }, goals: { maybePlan () {} }, llm: { chat: (m, o) => { signals.push(o.signal); return new Promise((resolve) => setTimeout(() => resolve({}), 20)) } } },
      decisionMessages: () => ({ messages: [], tools: [], options: [], compact: '' }),
      finishDecision: () => 'decided'
    })
    // A request it says yes to (or "stop!") doesn't wait for the thought it was having, nor act on it.
    let dropped
    brain.agent.executor.current = null
    brain.agent.config.chat = { goalChangeInterrupts: true }
    brain.interruptFn = (d) => { dropped = d }
    const thought = brain.decide()
    brain.onNewGoal()
    assert.equal(dropped, null)
    assert.equal(signals.shift().aborted, true)
    brain.interruptFn = null
    await thought
    const older = brain.decide()
    const newer = brain.decide()
    assert.equal(signals[0].aborted, true)
    assert.equal(signals[1].aborted, false)
    assert.equal(await newer, 'decided')
    await older
  }
  console.log('one decision at a time ok')
}
main().then(() => console.log('responsive tests passed')).catch((err) => { console.error(err); process.exit(1) })
