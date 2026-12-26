'use strict'
// Run with: npm test   (or node test/together.test.js)
// Covers: the glue between the modes and the bot, with a stand-in agent: who may be fought when, a hunt from join to
// break to end, a duel by chat, requests for later (kept, refused to someone it hates, done when it's time), moving in,
// the shared chest on the menu, and what survives a restart
const path = require('path')
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { Together } = require(path.join(__dirname, '..', 'together.js'))
const { DEFAULT_CONFIG } = require(path.join(__dirname, '..', 'index.js'))
const { Landmarks } = require(path.join(__dirname, '..', 'landmarks.js'))
const { Duel } = require(path.join(__dirname, '..', 'duel.js'))
const { plain } = require(path.join(__dirname, '..', 'slang.js'))
const registry = require('prismarine-registry')('1.21.4')

function make ({ mode = 'own', play = {}, saved = {}, likes = {}, hates = [], inv = [], host = 'localhost' } = {}) {
  const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG))
  config.behavior.owners = ['Sam']
  config.server.host = host
  config.play = { ...config.play, mode, ...play }
  const said = []
  const bot = Object.assign(new EventEmitter(), {
    username: 'Bot', registry, health: 20, food: 20, game: { dimension: 'overworld' }, time: { timeOfDay: 6000 }, _client: new EventEmitter(), players: { Bot: { username: 'Bot' } },
    entity: { id: 1, type: 'player', position: new Vec3(0, 64, 0) }, inventory: { slots: [], items: () => inv }
  })
  const quiet = { info () {}, warn (m) { said.push(`WARN ${m}`) }, debug () {}, error () {} }
  const accepted = []
  const agent = {
    config, bot, log: quiet, said, accepted, sessionStart: Date.now() - 3600000, dead: false, aborted: [],
    chat: { send: async (l, kind, o = {}) => { said.push(l); if (o.whisperTo) agent.whispers.push([o.whisperTo, l]) } }, whispers: [],
    responder: { sayNaturally: async (to, situation, w, fallback) => { said.push(fallback[0]); agent.situation = situation }, planRequest: async () => null },
    social: { role: (n) => (n === 'Sam' ? 'owner' : 'player'), isHostile: (n) => hates.includes(n), profile: (n) => ({ affinity: likes[n] ?? 50, trust: 50, notes: hates.includes(n) ? ['killed you twice'] : [], stats: { killsOnBot: hates.includes(n) ? 2 : 0 } }), noteRequest () {} },
    tasks: { active: () => null, mayInstruct: () => false, obedienceFor: () => 0, normalize: (n, r) => ({ ...r }), accept: (n, d) => accepted.push({ n, ...d.req }) },
    personality: { helpfulness: 0.6, forgiveness: 0.5 },
    places: { landmarks: new Landmarks(), seen: [], home: null, resolve: () => null, setHome (p) { this.home = p } },
    memory: { events: [], actions: [], addEvent (k, t) { this.events.push({ k, text: t }) } },
    learning: { markDirty () {} }, coordsKnown: () => true, dangerLevel: () => 'none',
    executor: { current: null, abort: (why) => agent.aborted.push(why) }, brain: { dropThought () {}, wake () {}, truces: new Map(), startObtain () {} },
    intelligence: { combatProfile: () => ({ skill: 0.7, level: 4 }) }, whereIs: (n) => bot.players[n]?.entity || null
  }
  const t = new Together(agent, saved)
  agent.together = t
  t.attach(bot)
  const join = (name, x = 5, z = 0) => { bot.players[name] = { username: name, uuid: `u-${name}`, entity: x === null ? null : { id: 10 + Object.keys(bot.players).length, type: 'player', username: name, isValid: true, position: new Vec3(x, 64, z), equipment: [] } }; bot.emit('playerJoined', bot.players[name]) }
  return { t, agent, bot, said, accepted, join, chat: (n, m) => t.onChat(n, plain(m)), hear: (n, m) => t.hear(n, plain(m), { message: m }) }
}
const has = (said, re) => said.some((l) => re.test(l))
/** As if a hunt were on (or not any more). */
const hunting = (t, on) => (on ? Object.defineProperty(t.hunt, 'phase', { value: 'hunting', configurable: true }) : delete t.hunt.phase)

;(async () => {
  { // a hunt set before joining: starts when they're there, no fighting in the head start, then after them
    const { t, agent, said, join, chat } = make({ mode: 'manhunt', play: { manhunt: { target: 'Sam', headStartMinutes: 0.05, lives: 0, timeLimitMinutes: 0 } }, inv: [{ name: 'iron_sword', count: 1 }, { name: 'bread', count: 9 }] })
    t.tick(); assert.equal(t.hunt.active, false, 'nobody there yet')
    join('Sam')
    t.tick(); assert.equal(t.hunt.phase, 'headstart')
    assert.equal(t.fairGame('Sam'), null)
    agent.lastAttacker = { name: 'Sam', at: Date.now() }
    assert.equal(t.fairGame('Sam'), 'hunt', 'it does defend itself')
    agent.lastAttacker = null
    const now = Date.now()
    for (let i = 1; i < 6; i++) t.tick(now + i * 1000)
    assert.equal(t.hunt.phase, 'hunting')
    assert.equal(t.fairGame('Sam'), 'hunt')
    assert.equal(t.fairGame('Alex'), null)
    assert.ok(t.allIn('Sam'))
    assert.equal(t.step().action.name, 'attackTarget')
    // a break, then off
    assert.ok(chat('Sam', 'stop'))
    assert.equal(t.fairGame('Sam'), null)
    assert.equal(t.step(), null)
    assert.ok(chat('Sam', 'nah keep going'))
    assert.equal(t.step().action.name, 'attackTarget')
    assert.ok(chat('Sam', 'call off the hunt'))
    assert.equal(t.hunt.active, false)
    assert.ok(has(said, /hunt/))
    t.tick(); assert.equal(t.hunt.active, false, "it doesn't start again by itself")
  }
  { // a protected player, and pvp set to never: no hunt
    const a = make({ mode: 'manhunt' })
    a.agent.config.behavior.protectedPlayers = ['Sam']; a.join('Sam'); a.t.tick()
    assert.equal(a.t.hunt.active, false)
    const b = make({ mode: 'manhunt' })
    b.agent.config.pvp.mode = 'never'; b.join('Sam'); b.t.tick()
    assert.equal(b.t.hunt.active, false)
  }
  { // "hunt me": only the one who wants to be hunted starts one, and only if it likes them well enough
    const { t, join, chat } = make({ likes: { Alex: 60, Rude: 10 } })
    join('Alex'); join('Rude')
    assert.equal(chat('Alex', 'did you see that manhunt video'), false)
    assert.equal(chat('Rude', 'hunt me'), false)
    assert.ok(chat('Alex', 'lets do a manhunt, 5 min head start and 3 lives'))
    assert.deepEqual([t.hunt.current.target, t.hunt.current.headMs, t.hunt.current.lives], ['Alex', 300000, 3])
  }
  { // a team hunt from chat: whoever didn't ask for it themselves is asked first
    const { t, agent, bot, said, join, chat } = make({ likes: { Alex: 60, Kim: 50, Lee: 50 }, inv: [{ name: 'iron_sword', count: 1 }, { name: 'bread', count: 9 }] })
    join('Alex', 5); join('Kim', 30); join('Lee', 8)
    assert.ok(chat('Alex', 'manhunt, me and Kim vs you and Lee, 0 min head start'))
    assert.equal(t.hunt.active, false, 'Kim has not agreed yet')
    assert.ok(has(said, /Kim, you in to get hunted/))
    assert.equal(chat('Kim', 'what are you guys building'), false)
    assert.ok(chat('Kim', 'yeah sure'))
    assert.deepEqual([t.hunt.foes(), t.hunt.team()], [['Alex', 'Kim'], ['Lee']])
    const now = Date.now() + 5000
    t.tick(now); t.tick(now + 1000)
    assert.equal(t.hunt.phase, 'hunting')
    // its own side is never fair game, whatever happened
    agent.lastAttacker = { name: 'Lee', at: Date.now() }
    assert.equal(t.fairGame('Lee'), null); assert.ok(t.inGame('Lee'), 'a stray hit is not held against them')
    // the nearest one first; the teammate is told where, in a whisper and only now and then
    assert.equal(t.step().action.args.entityId, bot.players.Alex.entity.id)
    assert.ok(agent.whispers.length >= 1 && agent.whispers.every(([to, l]) => to === 'Lee' && /(Alex|Kim) at \d+ 64 0/.test(l)), JSON.stringify(agent.whispers))
    const n = agent.whispers.length
    t.tick(now + 1500); assert.equal(agent.whispers.length, n)
    // one down: on to the other
    t.onPlayerDeath('Alex', { killer: 'Lee' })
    assert.ok(has(said, /Alex is down, 1 to go|one down/)); assert.ok(t.hunt.active)
    bot.players.Kim.entity.position = new Vec3(500, 64, 500); bot.players.Kim.entity.isValid = false
    t.tick(now + 60000)
    assert.equal(t.hunt.current.target, 'Kim')
    t.hunt.track('Kim').last.at = Date.now() - 60000 // seen a minute ago
    // the teammate calls it out: that is where it goes
    t.overhear('Lee', 'Kim is at 200 64 -100')
    let lead = t.trail('Kim').leads()[0]
    assert.deepEqual([lead.how, lead.pos.x, lead.pos.z], ['told', 200, -100])
    t.overhear('Lee', 'she went west')
    lead = t.trail('Kim').leads()[0]
    assert.deepEqual([lead.how, lead.pos.x, lead.pos.z], ['told', 8 - 45, 0], 'west of where Lee is')
    t.overhear('Kim', 'i am at 900 64 900')
    assert.equal(t.trail('Kim').leads()[0].how, 'told', 'a friend counts for more than the one who runs')
    assert.ok(chat('Kim', 'i give up'))
    assert.equal(t.hunt.active, false)
    assert.ok(has(said, /everyone|all of you/))
    // straight after: the other way round
    assert.ok(chat('Alex', 'ok now you run'))
    assert.ok(t.hunt.runs); assert.deepEqual([t.hunt.foes(), t.hunt.team()], [['Alex', 'Kim'], ['Lee']])
  }
  { // someone who says no isn't hunted
    const { t, join, chat } = make({ likes: { Alex: 60 } })
    join('Alex'); join('Kim')
    assert.ok(chat('Alex', 'hunt me and Kim'))
    assert.ok(chat('Kim', 'nah'))
    assert.deepEqual(t.hunt.foes(), ['Alex'])
    const b = make({ likes: { Alex: 60 } })
    b.join('Alex'); b.join('Kim')
    assert.ok(b.chat('Alex', 'help me hunt Kim'))
    assert.ok(b.chat('Kim', 'no way'))
    assert.equal(b.t.hunt.active, false)
    assert.ok(b.t.asking === null)
    assert.equal(b.chat('Alex', 'lets hunt some cows'), false, 'animals are another matter')
    assert.equal(b.chat('Alex', 'im gonna hunt you down lol'), false)
  }
  { // it is the one who runs: away from a hunter, never in the head start, and out when it dies
    const { t, agent, bot, said, join, chat } = make({ likes: { Alex: 60 } })
    join('Alex', 12)
    agent.brain.fightOrFlight = () => 'flee'
    assert.ok(chat('Alex', 'can i hunt you? 1 min head start'))
    assert.ok(t.hunt.runs)
    assert.equal(t.step(), null)
    assert.equal(t.fairGame('Alex'), null)
    let now = Date.now()
    for (let i = 1; i <= 40; i++) t.tick(now + i * 1000)
    assert.equal(t.step(now + 40000).action.name, 'explore', 'gone before they start')
    for (let i = 41; i <= 62; i++) t.tick(now + i * 1000)
    assert.equal(t.hunt.phase, 'hunting')
    now += 63000
    assert.deepEqual([t.step(now).action.name, t.step(now).action.args.entityId], ['retreat', bot.players.Alex.entity.id])
    assert.equal(t.risk(0.8), 0.3)
    t.onOwnDeath()
    assert.equal(t.hunt.active, false)
    assert.ok(has(said, /gg/))
    const one = make({ likes: { Alex: 60 } })
    one.join('Alex'); one.agent.oneLife = () => true
    assert.ok(one.chat('Alex', 'can i hunt you?')); assert.equal(one.t.hunt.active, false, 'not on one life')
  }
  { // a team set before joining, and by command
    const { t, agent, join } = make({ mode: 'manhunt', play: { manhunt: { role: 'hunter', target: 'Alex, Kim', team: ['Sam'], headStartMinutes: 5, lives: 0, timeLimitMinutes: 0 } } })
    join('Alex'); t.tick()
    assert.equal(t.hunt.active, false, 'waits for the other one')
    join('Kim'); join('Sam'); t.tick()
    assert.deepEqual([t.hunt.foes(), t.hunt.team()], [['Alex', 'Kim'], ['Sam']])
    t.command('hunt', ['off'], 'Sam')
    assert.match(t.command('hunt', ['Kim', 'with', 'me', '3'], 'Sam'), /hunting Kim with Sam, head start 3/)
    assert.match(t.command('hunt', ['you', '2'], 'Sam'), /running from Sam, head start 2/)
    assert.ok(t.hunt.isTarget('Sam'))
    agent.config.behavior.protectedPlayers = ['Kim']
    assert.match(t.command('hunt', ['Kim'], 'Sam'), /protected/)
  }
  { // duels by chat
    const { t, agent, bot, said, join, chat } = make({ likes: { Alex: 60, Rude: 10 }, hates: ['Rude'] })
    join('Alex'); join('Rude')
    assert.ok(chat('Rude', '1v1 me'))
    assert.equal(t.duel.active, false)
    assert.match(agent.situation, /don't trust them/)
    assert.ok(chat('Alex', 'yo u tryna 1v1 bo3'))
    assert.equal(t.duel.current.firstTo, 2)
    assert.equal(t.step().action.name, 'faceOff')
    assert.equal(t.fairGame('Alex'), null)
    t.duel.go()
    assert.equal(t.fairGame('Alex'), 'duel')
    assert.ok(t.inGame('Alex'), 'hits in a duel are not held against them')
    bot.emit('entityDead', bot.players.Alex.entity)
    assert.equal(t.duel.score(), '1-0 me, first to 2')
    assert.equal(agent.places.landmarks.lastFallen('alex').player, 'Alex')
    t.duel.go(); t.onFight({ isPlayer: true, label: 'Alex', outcome: 'spar_lost' })
    assert.equal(t.duel.score(), '1-1, first to 2')
    // out of sight and no idea where: asks once, then gets on with its own things
    bot.players.Alex.entity = null
    t.duel.current.waitUntil = 0; t.duel.current.ready = true
    assert.equal(t.step(), null); assert.equal(t.step(), null)
    assert.equal(said.filter((l) => /where|come find/.test(l)).length, 1)
    assert.ok(chat('Alex', 'i give up'))
    assert.equal(t.duel.active, false)
  }
  { // a network that forbids bots: no fighting there
    const { t, said, join, chat } = make({ mode: 'pvp', host: 'mcpvp.club' })
    join('Sam')
    assert.ok(has(said, /doesn't allow automated clients/))
    assert.ok(chat('Sam', '1v1 me'))
    assert.equal(t.duel.active, false)
  }
  { // things to do later
    const inv = []
    const { t, agent, accepted, said, join, hear } = make({ mode: 'server', likes: { Alex: 80, Meh: 48, Rude: 5 }, hates: ['Rude'], inv })
    join('Alex'); join('Meh'); join('Rude')
    assert.ok(await hear('Alex', 'when u get some iron can u bring me 5'))
    assert.equal(t.standing.of('Alex').length, 1)
    assert.ok(await hear('Rude', 'when you get diamonds give me 10'))
    assert.equal(t.standing.of('Rude').length, 0)
    assert.ok(agent.situation.includes('killed') || /NOT/.test(agent.situation), agent.situation)
    assert.equal(await hear('Alex', 'nice weather today'), false)
    t.checkStanding({}); await new Promise((resolve) => setImmediate(resolve))
    assert.equal(accepted.length, 0, 'not yet')
    inv.push({ name: 'iron_ingot', count: 6 })
    t.checkStanding({}); await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual([accepted[0].n, accepted[0].item, accepted[0].count], ['Alex', 'iron_ingot', 5])
    assert.equal(t.standing.of('Alex').length, 0)
    // "nvm" takes back the last thing asked: what it's doing, or what it promised for later
    agent.tasks.tasks = [{ id: 7, from: 'Alex', description: 'get some dirt', createdAt: Date.now() + 5 }]
    agent.tasks.cancel = (id) => { agent.tasks.tasks = agent.tasks.tasks.filter((x) => x.id !== id); agent.cancelled = id }
    assert.equal(await hear('Meh', 'nvm'), false, 'someone else')
    assert.ok(await hear('Alex', 'nvm'))
    assert.equal(agent.cancelled, 7)
    // they fell out in the meantime: it doesn't do it any more
    await hear('Alex', 'when you get gold give me 5')
    assert.equal(t.standing.of('Alex').length, 1)
    agent.social.isHostile = (n) => n === 'Alex'
    inv.push({ name: 'gold_ingot', count: 9 })
    t.checkStanding({}); await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(accepted.length, 1)
    assert.equal(t.standing.of('Alex').length, 0)
    assert.ok(said.length)
  }
  { // living with someone
    const { t, agent, join, hear } = make({ mode: 'server', likes: { Alex: 80, Rude: 5 }, hates: ['Rude'] })
    join('Alex', 30, 10); join('Rude')
    assert.ok(await hear('Rude', 'you can live with me'))
    assert.equal(t.home.room, null)
    assert.ok(await hear('Alex', 'u can live with me'))
    assert.equal(t.pendingRoom, 'Alex', "it doesn't know where that is: asks")
    assert.ok(await hear('Alex', 'its over here'))
    assert.deepEqual([t.home.room.with, t.home.room.x, t.home.room.z], ['Alex', 30, 10])
    assert.ok(t.view().sharing && t.view().joined)
    assert.ok(t.promptLines().some((l) => /Alex's place/.test(l)))
    // a restart keeps all of it
    const again = make({ mode: 'server', saved: JSON.parse(JSON.stringify(t.toJSON())) })
    assert.equal(again.t.home.room.with, 'Alex')
    assert.ok(await hear('Alex', 'move out'))
    assert.equal(t.home.room, null)
    assert.ok(agent.memory.events.length)
  }
  { // a mode changed in game holds over a restart; a changed settings file wins
    const a = make({ mode: 'own' })
    a.t.play.set('rival')
    const saved = JSON.parse(JSON.stringify(a.t.toJSON()))
    assert.equal(make({ mode: 'own', saved }).t.play.mode, 'rival')
    assert.equal(make({ mode: 'server', saved }).t.play.mode, 'server')
  }
  { // a rival is left alone until it is ready for them, and nobody else is a rival
    const { t, join } = make({ mode: 'rival', play: { rival: { players: ['Sam'], attack: 'ready' } } })
    join('Sam'); join('Alex')
    assert.equal(t.fairGame('Sam'), 'rival')
    assert.equal(t.fairGame('Alex'), null)
    assert.equal(t.step(), null, 'bare hands: not now')
  }
  { // a trade by chat: an offer, the answer, then the hand-over is the next step; a hunt comes before it
    const inv = [{ name: 'diamond', count: 6 }, { name: 'bread', count: 8 }]
    const { t, join, said, hear } = make({ inv, likes: { Alex: 80 } })
    join('Alex', 3)
    assert.ok(await hear('Alex', 'ill give you 20 iron ingots for a diamond?') || t.onChat('Alex', plain('ill give you 20 iron ingots for a diamond?')))
    assert.ok(has(said, /6 iron/), `far too much for a friend: it names a fair price: ${said.join(' / ')}`)
    assert.equal(t.step().action.name, 'wait', 'it stays for the answer')
    assert.ok(t.onChat('Alex', plain('ok deal'), {}))
    const s = t.step()
    assert.ok(s && ['giveItem', 'awaitTrade'].includes(s.action.name), `the swap is next: ${JSON.stringify(s?.action)} after "${said.join(' / ')}"`)
    hunting(t, true)
    assert.equal(t.barterStep(), null, 'not in the middle of a hunt')
    hunting(t, false)
    assert.ok(t.toJSON().barter, 'what is owed is kept over a restart')
  }
  { // switched off: it's a line like any other
    const { t, join } = make({ inv: [{ name: 'diamond', count: 6 }], play: { trade: { enabled: false, ask: false }, buildTogether: false } })
    join('Alex', 3)
    assert.ok(!t.onChat('Alex', plain('20 iron ingots for a diamond?'), {}))
    assert.ok(!t.onChat('Alex', plain('lets build a house together'), {}))
    assert.equal(t.joint.current, null)
  }
  { // building together: talked over, "go", then the building is the next step; not in the middle of a hunt; "stop" pauses
    const { t, agent, bot, join, said } = make({ inv: [{ name: 'spruce_planks', count: 300 }, { name: 'spruce_log', count: 40 }], likes: { Alex: 70 } })
    agent.builder = { current: null, history: [], owner: 'Bot' }
    const block = (name) => ({ ...registry.blocksByName[name], name, boundingBox: name === 'air' ? 'empty' : 'block' })
    bot.blockAt = (p) => block(p.y < 64 ? 'grass_block' : 'air') // flat ground all round
    join('Alex', 3)
    assert.ok(t.onChat('Alex', plain('lets build a house together'), {}), 'an invitation')
    assert.ok(t.joint.isWith('Alex'))
    assert.equal(t.step().action.name, 'wait', 'it stays for the answer')
    assert.ok(t.onChat('Alex', plain('ok go'), {}))
    assert.ok(agent.builder.current, `the plan is under way: ${said.join(' / ')}`)
    assert.equal(t.joint.working, true)
    assert.equal(t.jointStep().action.name, 'build', 'everything is there: it builds')
    const again = make({ saved: JSON.parse(JSON.stringify(t.toJSON())) })
    assert.equal(again.t.joint.current.with, 'Alex', 'a restart keeps it')
    hunting(t, true)
    assert.equal(t.jointStep(), null)
    hunting(t, false)
    t.joint.pause?.()
    assert.equal(t.joint.working, false)
  }
  assert.ok(new Duel())
  console.log('playing together tests passed')
})().catch((e) => { console.error(e); process.exit(1) })
