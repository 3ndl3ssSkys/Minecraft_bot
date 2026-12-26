'use strict'

/**
 * together.js — playing with (or against) the other people on the server: the parts, wired to the bot.
 *
 *   modes.js      what kind of player it is here (companion, server, neutral, rival, manhunt, pvp)
 *   manhunt.js    the hunt: head start, finding them, lives, how it ends
 *   duel.js       duels: rounds and a score, or a server's duels plugin
 *   household.js  shared chests with signs, living with someone, a base with a group
 *   standing.js   requests for later, and the answer to someone it can't stand
 *   barter.js     trading with players: offers, prices, and the hand-over
 *   joint.js      a building planned with someone and built side by side
 *   landmarks.js  who lives where and who died where, in words a player would use
 *
 * Everything that decides is in those files; this one feeds them what the bot sees and hears, and turns what they say
 * into chat and actions. The Agent makes one, the Brain asks it for a step (gameStep), the ChatResponder shows it every
 * line first (overhear, onChat, hear).
 */

const modes = require('./modes')
const manhunt = require('./manhunt')
const duels = require('./duel')
const household = require('./household')
const standing = require('./standing')
const barter = require('./barter')
const joint = require('./joint')
const building = require('./building')
const { rayDir } = require('./pointing')
const { Vec3 } = require('vec3')
const { thingNamed } = require('./requests')
const { placeFromText } = require('./landmarks')
const { answer: whereAnswer } = require('./whereabouts')
const combat = require('./combat')

const MIN = 60000
const safe = (fn) => { try { return fn() } catch { return null } }
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]
const low = (s) => String(s || '').toLowerCase().replace(/^[.*]/, '')
const nice = (s) => String(s || '').replace(/_/g, ' ')

const HUNT_OFF = /\b(?:stop|end|call off|cancel|quit|no more|turn off|leave)\s+(?:the |this |with the )?(?:man ?)?hunt(?:ing)?\b|\b(?:man ?)?hunt is (?:over|off)\b|\bcall (?:it|the (?:man ?)?hunt) off\b/
const GIVE_UP = /\b(?:i (?:give up|surrender|forfeit|quit|am done)|you win|you got me)\b/
const BREAK = /^(?:stop|wait|pause|time ?out|hold on|truce|be right back|one sec|please stop)\b.{0,24}$/
const YES = /^(?:yes|yeah|yep|sure|ok|okay|please|of course|go ahead|alright|absolutely|why not)\b/
const NO = /^(?:no|nah|not now|go|keep going|continue|carry on|i am (?:back|ready)|ready|back)\b/
const HUNT_ME = /\b(?:man ?hunt|hunt(?:ing)?)\b/
const HUNT_ASK = /\b(?:hunt me|let'?s|let us|want to|wanna|play|do|start|down for|up for|try|help me|can|could|with me|vs|versus|against|you run|run)\b/
const HUNT_TALK = /\b(?:how|was|were|did|yesterday|last|video|not|never|hunt(?:ing)? (?:you|me|him|her|them) down)\b/
const IN = /^(?:i am in|i am down|in|down|count me in|let'?s go|let us go|bet)\b/
const SWAP = /^(?:(?:ok(?:ay)? |now )*(?:switch|swap)(?: sides| roles)?|(?:ok(?:ay)? |now )*(?:you run|your turn to run|my turn to hunt|i hunt|we hunt|your turn to hunt|you hunt|my turn to run))\b/
const TAUNTS = ['well well', 'wrong place to be', 'been waiting for this', 'fight me', 'thats my spot', 'hey. nice gear, ill take it']
// Busy with something a sighting doesn't interrupt.
const HANDS_FULL = new Set(['attackTarget', 'retreat', 'trackPlayer', 'faceOff', 'eatFood', 'respawn', 'hide', 'stayHidden', 'comeOut'])

class Together {
  constructor (agent, saved = {}) {
    this.agent = agent
    const { config, log } = agent
    config.play ||= { mode: 'own' }
    const start = config._mode || {}
    this.flagged = Boolean(start.flagged)
    this.baseMode = config.play.mode || 'own'
    this.play = new modes.Play(config, { before: start.before || {}, log, chosen: (k) => Boolean(start.chosen?.(k) || (agent.settingOverrides && k in agent.settingOverrides)) })
    // A mode changed in game holds over a restart, until the settings file (or npm run play) says something else.
    const same = saved.play?.base === this.baseMode && !this.flagged
    if (same && saved.play.mode && saved.play.mode !== this.baseMode) this.play.set(saved.play.mode)
    this.hunt = new manhunt.Hunt(same || (!this.flagged && !saved.play) ? saved.hunt : { history: saved.hunt?.history })
    this.duel = new duels.Duel(saved.duels)
    this.home = new household.Household(saved.household)
    this.standing = new standing.Standing(saved.standing)
    this.barter = new barter.Barter(saved.barter)
    this.joint = new joint.Joint(saved.joint)
    this.locator = new manhunt.Locator()
    this.joined = new Map() // name (lower) -> when they came online
    this.claims = new Map() // name (lower) -> where they said they were
    this.tracks = new Map() // name (lower) -> { last, searched, spin } for looking for someone outside a hunt
    this.fell = new Map() // name (lower) -> when they last died
    this.spawnMoves = []
    this.pausedUntil = 0
    this.pendingRoom = null // someone offered it a place, and it asked where that is
    this.pendingAt = 0
    this.huntSet = this.hunt.active
    this.asking = null // a hunt someone proposed with others in it: who still has to say yes
  }

  get cfg () { return this.agent.config.play || {} }
  get bot () { return this.agent.bot }
  get dim () { return String(this.bot?.game?.dimension) }
  owners () { return this.agent.config.behavior?.owners || [] }

  // --------------------------------------------------------------------------------------------------------------
  // What it can tell about people
  // --------------------------------------------------------------------------------------------------------------

  /** A player's name as the server spells it, when they're online. */
  online (name) { return name ? Object.keys(this.bot?.players || {}).find((n) => low(n) === low(name)) || null : null }

  /** Someone it can see (or hear, or make out by their name tag) right now: the entity, else null. */
  visible (name) {
    const { bot } = this
    const n = this.online(name)
    const e = n && bot.players[n]?.entity
    if (!e?.position || e.isValid === false) return null
    if (!this.agent.senses) return e
    return (safe(() => this.agent.senses.perceive(bot, 64)) || []).some((p) => p.entity === e && p.how !== 'memory') ? e : null
  }

  rivals () { const r = this.cfg.rival?.players || []; return r.length ? r : this.owners().slice(0, 1) }
  isRival (name) { return this.play.is('rival') && this.rivals().some((r) => low(r) === low(name)) }
  isProtected (name) { return (this.agent.config.behavior?.protectedPlayers || []).some((p) => low(p) === low(name)) }

  /** May it fight this player right now, as part of the game being played? 'hunt' | 'duel' | 'rival' | null. */
  fairGame (name, now = Date.now()) {
    if (!name || this.isProtected(name) || this.hunt.isMate(name)) return null
    if (this.hunt.isTarget(name)) {
      if (this.hunt.phase === 'hunting') return now < this.pausedUntil ? null : 'hunt'
      const hit = this.agent.lastAttacker // in the head start it only defends itself
      return hit && low(hit.name) === low(name) && now - hit.at < 15000 ? 'hunt' : null
    }
    if (this.duel.fair(name)) return 'duel'
    if (this.isRival(name) && this.cfg.rival?.attack !== 'never') return 'rival'
    return null
  }

  /** Are hits between them part of a game (no hard feelings: no trust lost, no grudge)? */
  inGame (name) { return Boolean(this.hunt.isTarget(name) || this.hunt.isMate(name) || (this.duel.isOpponent(name) && !['asked'].includes(this.duel.state)) || this.isRival(name)) }

  /** Nothing to lose by dying: a duel round, or a hunt with lives to spare. */
  allIn (name) {
    if (this.duel.fair(name)) return !this.agent.oneLife?.()
    return this.hunt.isTarget(name) && !this.hunt.runs && !this.hunt.current.lives && !this.agent.oneLife?.()
  }

  /** How much it risks in the game going on: a hunter with lives to spare takes chances, a runner has one life. */
  risk (r) {
    if (this.hunt.phase !== 'hunting') return r
    return this.hunt.runs ? Math.min(r, 0.3) : this.hunt.current.lives ? r : Math.max(r, 0.8)
  }

  // --------------------------------------------------------------------------------------------------------------
  // Events
  // --------------------------------------------------------------------------------------------------------------

  attach (bot) {
    this.locator = new manhunt.Locator(bot)
    this.spawnMoves = []
    this.joined.clear()
    const host = this.agent.config.server?.host
    this.noBots = duels.noBots(host)
    if (this.noBots) this.agent.log.warn(`${host} doesn't allow automated clients, and its anticheat bans by itself: the bot won't fight there. Use your own server or a friend's.`)
    // A hunter's compass from a plugin points at "spawn", which the plugin keeps moving.
    bot._client?.on?.('spawn_position', (p) => safe(() => {
      const at = p.location || p.globalPos?.location || p.globalPos?.position || p.globalPos
      if (!Number.isFinite(at?.x)) return
      const last = this.spawnMoves.at(-1)
      if (last && last.x === at.x && last.z === at.z) return
      this.spawnMoves.push({ x: at.x, z: at.z, at: Date.now() })
      if (this.spawnMoves.length > 40) this.spawnMoves.shift()
    }))
    bot.on('playerJoined', (p) => { if (p?.username && p.username !== bot.username) this.joined.set(low(p.username), Date.now()) })
    bot.on('entityDead', (e) => { if (e?.type === 'player' && e.username && e !== bot.entity) this.onPlayerDeath(e.username) })
    bot.on('message', (msg, position) => { if (position !== 'chat') safe(() => this.onServerLine(msg)) })
    bot.on('windowOpen', (w) => { if (this.duel.state === 'plugin') this.pickKit(w) })
  }

  /** What the server says: the dragon is dead, a duels plugin's requests, starts and results. */
  onServerLine (msg) {
    const text = msg.toString()
    if (/^chat\.type\.advancement/.test(msg.translate || '') && /Free the End/i.test(text)) {
      const by = Object.keys(this.bot.players).find((n) => text.includes(n))
      this.say(this.hunt.onDragonKilled(by, this.bot.username))
      return
    }
    if (this.noBots) return
    const line = duels.pluginLine(text, Object.keys(this.bot.players))
    if (!line) return
    if (line.kind === 'request' && !this.duel.active && !this.hunt.active) {
      if (this.duelAnswer(line.from).no) return
      this.duel.accept(line.from, { firstTo: 1, plugin: true })
      const net = this.agent.network
      if (Date.now() - (net?.lastInviteAt || 0) < 500) return // its owner's invite: already accepted (network.js)
      const cmd = clickCommand(safe(() => msg.json) || msg) || `/duel accept ${line.from}`
      setTimeout(() => safe(() => this.bot.chat(cmd)), 700 + Math.random() * 900)
      this.agent.log.info(`${line.from} wants a duel (the server's plugin): ${cmd}`)
    } else if (line.kind === 'start' && this.duel.state === 'plugin') this.duel.go()
    else if (line.kind === 'end' && this.duel.current?.plugin && this.duel.state === 'round') this.say(this.duel.roundOver(line.winner === this.bot.username ? 'me' : 'them'))
  }

  /** A duels plugin's kit menu: the kit from the settings, else the first one. */
  pickKit (w) {
    const net = this.agent.network
    const kit = this.cfg.pvp?.kit
    const first = () => { const l = net?.describeWindow?.(w)?.items?.[0]; return l ? Number(l.split(':')[0]) : null }
    const slot = safe(() => (kit ? net?.findSlot(kit, w) : null)) ?? safe(first)
    if (!Number.isFinite(slot)) return
    setTimeout(() => { if (this.bot.currentWindow === w) Promise.resolve(this.bot.clickWindow(slot, 0, 0)).catch(() => {}) }, 500 + Math.random() * 600)
  }

  /** Someone died (the death message, or it saw them drop). */
  onPlayerDeath (name, { cause = '', killer = null } = {}) {
    const now = Date.now()
    if (now - (this.fell.get(low(name)) || 0) < 5000) {
      const f = cause && this.agent.places?.landmarks.lastFallen(name)
      if (f && !f.cause) f.cause = cause
      return
    }
    this.fell.set(low(name), now)
    // Where: right in front of it, or not far from where it last saw them. Else it just doesn't know.
    const seen = this.visible(name)
    const last = safe(() => this.agent.whereabouts?.of(name, this.dim, { maxAge: MIN }))
    const pos = seen?.position || (last && Number.isFinite(last.y) ? last : null)
    if (pos) this.agent.places?.landmarks.onFallen(name, pos, this.dim, cause, { how: seen ? 'seen' : 'near' })
    if (this.duel.isOpponent(name)) this.say(this.duel.onDeath(name, this.bot.username))
    if (this.hunt.isTarget(name)) {
      const by = killer && low(killer) === low(this.bot.username)
      const runners = this.hunt.phase === 'hunting' && !this.hunt.runs
      this.say(this.hunt.onTargetDeath(name))
      if (runners) this.agent.memory?.addEvent('hunt', `${this.hunt.active ? `One runner less: ${name}` : `The manhunt is over: ${name}`} died${by ? ', and you got them' : ''}.`)
    }
  }

  onOwnDeath () {
    this.say(this.duel.onDeath(this.bot.username, this.bot.username))
    this.say(this.hunt.onOwnDeath())
  }

  /** A fight ended (attackTarget). */
  onFight (d) { if (d?.isPlayer) this.say(this.duel.onFight(d.label, d.outcome)) }

  say (lines, { to = null, now = false, hurry = false } = {}) {
    for (const l of [].concat(lines || []).filter(Boolean)) this.agent.chat?.send(l, 'reply', { exact: true, now, hurry, ...(to ? { whisperTo: to } : {}) })?.catch?.(() => {})
  }

  /** Something in character about a situation, with plain words to fall back on. */
  tell (to, situation, whisper, fallback) {
    return Promise.resolve(this.agent.responder?.sayNaturally(to, situation, whisper, fallback)).catch(() => {})
  }

  // --------------------------------------------------------------------------------------------------------------
  // Time passing
  // --------------------------------------------------------------------------------------------------------------

  /** Twice a second. */
  tick (now = Date.now()) {
    const { agent, hunt } = this
    if (!this.bot?.entity || agent.dead) return
    this.startSetHunt()
    if (hunt.active) {
      const lines = hunt.tick({ now, online: hunt.foes().some((n) => this.online(n)) })
      this.say(lines, { now: true }) // "time's up" is worth nothing after the first hit
      if (!hunt.runs) {
        for (const n of hunt.foes()) {
          const e = this.visible(n)
          if (e && hunt.sighted(e.position, now, n)) this.callOut(n, e.position, now)
        }
        this.pickRunner(now)
      }
    }
    if (this.asking && now - this.asking.at > 45000) this.settleAsked()
    // A plugin's countdown ends in a title ("FIGHT!").
    const t = this.duel.state === 'plugin' && agent.network?.title
    if (t && now - t.at < 1500 && /^\s*(?:fight|go|start)!*\s*$/i.test(`${t.text}`)) this.duel.go()
    // They came into view while it was busy with something else.
    const cur = agent.executor?.current?.name
    if (!HANDS_FULL.has(cur) && now - (this.jumpedAt || 0) > 2000 && !agent.reflexes?.busy) {
      const step = this.huntStep(now) || (this.duel.state === 'round' ? this.duelStep(now) : null)
      if (step && ['attackTarget', 'retreat'].includes(step.action.name)) {
        this.jumpedAt = now
        if (cur) agent.executor.abort('they are right here', { quiet: true })
        agent.brain?.dropThought?.()
        agent.brain?.wake?.()
      }
    }
  }

  /** Every couple of seconds, with what it sees. */
  slowTick (state, now = Date.now()) {
    if (!this.bot?.entity || this.agent.dead) return
    const lm = this.agent.places?.landmarks
    if (lm && !lm.spawn) lm.spawn = { x: Math.floor(this.bot.entity.position.x), y: Math.floor(this.bot.entity.position.y), z: Math.floor(this.bot.entity.position.z), dim: this.dim } // where it started out
    safe(() => lm.onBiome(state?.world?.biome, this.bot.entity.position, this.dim))
    safe(() => this.checkStanding(state, now))
    safe(() => this.askForRoom(now))
    safe(() => this.askForTrade(now))
  }

  /** The hunt chosen before it joined starts when the other side is in the world (two minutes after the first of them, at most). */
  startSetHunt () {
    if (!this.play.is('manhunt') || this.huntSet) return
    const m = this.cfg.manhunt || {}
    const want = manhunt.listOf(m.target).length ? manhunt.listOf(m.target) : this.owners().slice(0, 1)
    if (!want.length) { this.huntSet = true; this.agent.log.warn('Manhunt: nobody to hunt. Set play.manhunt.target (npm run play asks for it).'); return }
    const here = want.filter((n) => this.online(n))
    if (!here.length) { this.firstHere = 0; return }
    this.firstHere ||= Date.now()
    if (here.length < want.length && Date.now() - this.firstHere < 2 * MIN) return
    this.beginHunt(want.map((n) => this.online(n) || n), { minutes: m.headStartMinutes, lives: m.lives, limit: m.timeLimitMinutes, team: manhunt.listOf(m.team), role: m.role === 'runner' ? 'runner' : 'hunter' })
  }

  /** @param {string|string[]} who who it hunts, or who hunts it (role "runner") */
  beginHunt (who, { minutes, lives, limit, by = '', team = [], role = 'hunter' } = {}) {
    this.huntSet = true
    this.asking = null
    const runs = role === 'runner'
    const named = manhunt.listOf(who)
    const foes = runs ? named : named.filter((n) => !this.isProtected(n))
    if (!foes.length) { this.agent.log.warn(`${named.join(', ')} is in behavior.protectedPlayers: no hunt.`); return { ok: false, error: `${named.join(', ')} is protected` } }
    if (!runs && this.agent.config.pvp?.mode === 'never') { this.agent.log.warn('pvp.mode is "never": it can\'t hunt anyone.'); return { ok: false, error: 'pvp.mode is never' } }
    const m = this.cfg.manhunt || {}
    const min = minutes ?? m.headStartMinutes ?? 10
    const say = this.hunt.start(foes, { minutes: min, lives: this.agent.oneLife?.() ? 1 : lives ?? m.lives ?? 0, limit: limit ?? m.timeLimitMinutes ?? 0, by, role, team: manhunt.listOf(team).filter((n) => !foes.some((f) => low(f) === low(n))).map((n) => this.online(n) || n) })
    this.pausedUntil = 0
    this.toldMates = new Map()
    if (runs && this.bot?.entity) { const p = this.bot.entity.position; this.hunt.current.from = { x: p.x, z: p.z, dim: this.dim } }
    this.agent.log.info(this.hunt.line())
    this.agent.memory?.addEvent('hunt', `A manhunt started: ${runs ? `${manhunt.andList(foes)} hunt you` : `you hunt ${manhunt.andList(foes)}`} after a head start of ${min} minutes.`)
    this.say(say)
    return { ok: true }
  }

  endHunt (result) {
    this.say(this.hunt.end(result))
    this.huntSet = true
    this.askedOff = 0
    if (['attackTarget', 'trackPlayer'].includes(this.agent.executor?.current?.name)) this.agent.executor.abort('the hunt is over')
  }

  /** Several runners: the one it can see, else the one it knows most about. It doesn't run to and fro between them. */
  pickRunner (now = Date.now()) {
    const { hunt, agent } = this
    const foes = hunt.foes().filter((n) => this.online(n))
    if (hunt.phase !== 'hunting' || !foes.length || hunt.foes().length < 2) return
    const was = hunt.current.target
    const seen = foes.map((n) => ({ n, s: this.seen(n) })).filter((x) => x.s).sort((a, b) => a.s.distance - b.s.distance)
    if (seen.length) {
      const cur = seen.find((x) => x.n === was)
      if (!cur || cur.s.distance > seen[0].s.distance + 6) hunt.focus(seen[0].n, now)
    } else if (!foes.includes(was) || now - (hunt.current.focusAt || 0) > 20000) {
      const best = foes.map((n) => ({ n, sure: (safe(() => this.trail(n).leads()[0]?.sure) || 0) + (n === was ? 0.15 : 0) })).sort((a, b) => b.sure - a.sure)[0]
      if (!hunt.focus(best.n, now)) hunt.current.focusAt = now
    }
    // On somebody else's trail when this one walked by.
    const cur = agent.executor?.current
    if (hunt.current.target !== was && cur?.name === 'trackPlayer') { agent.executor.abort(`after ${hunt.current.target} now`, { quiet: true }); agent.brain?.wake?.() }
  }

  /** It has a runner in sight: the ones hunting with it hear where, in a whisper (the runners read public chat too). */
  callOut (name, pos, now = Date.now()) {
    const { hunt, agent } = this
    const mates = hunt.team().map((n) => this.online(n)).filter(Boolean).slice(0, 4)
    if (!mates.length || hunt.phase !== 'hunting' || now - (this.toldMates?.get(low(name)) || 0) < 40000) return
    ;(this.toldMates ||= new Map()).set(low(name), now)
    let where
    if (agent.coordsKnown?.()) where = `at ${Math.floor(pos.x)} ${Math.floor(pos.y)} ${Math.floor(pos.z)}`
    else {
      const spot = safe(() => agent.places.landmarks.spot(pos, this.dim, {}))
      where = spot && !/^somewhere/.test(spot) ? spot : 'near me'
    }
    for (const m of mates) this.say(`${pick(['i see', 'found', 'got eyes on'])} ${name} ${where}`, { to: m, now: true, hurry: true })
  }

  /** What someone hunting with it says about where a runner is. */
  mateSays (name, text, resolve) {
    const { hunt, agent } = this
    const c = manhunt.callout(text, hunt.foes())
    if (!c) return
    const about = c.who || (hunt.foes().length === 1 ? hunt.foes()[0] : hunt.current.target)
    const w = this.visible(name)?.position || safe(() => agent.whereabouts?.of(name, this.dim, { maxAge: 2 * MIN }))
    let pos = null
    let label = ''
    if (c.place) {
      const line = c.place.replace(new RegExp(`\\b${low(about).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s)?\\b`, 'g'), 'i').replace(/\b(?:he|she|they)\b/g, 'i').replace(/\bi (?:is|are|went|goes|ran|was)(?: to)?\b/g, 'i am at').replace(/\bi (?=at|by|near|in|over|inside)/g, 'i am ')
      const a = safe(() => whereAnswer(line, { resolve, coords: agent.coordsKnown() }))
      if (a?.pos) { pos = a.pos; label = a.label || '' }
    } else if (c.dir && w) { pos = { x: w.x + c.dir.x * 45, z: w.z + c.dir.z * 45 }; label = 'which way they went' } else if (c.here && w) { pos = { x: w.x, y: w.y, z: w.z }; label = `near ${name}` }
    if (!pos) return
    const t = hunt.track(about)
    t.told = { x: pos.x, z: pos.z, ...(Number.isFinite(pos.y) ? { y: pos.y } : {}), at: Date.now(), by: name, label, dim: this.dim }
    t.searched = t.searched.filter((s) => Math.hypot(s.x - pos.x, s.z - pos.z) >= 20) // looked there before they said so
    agent.log.info(`${name} called out ${about}${label ? ` (${label})` : ''}`)
    if (hunt.phase !== 'hunting' || this.seen(hunt.current.target)) return
    hunt.focus(about)
    if (agent.executor?.current?.name === 'trackPlayer') { agent.executor.abort(`${name} knows where ${about} is`, { quiet: true }); agent.brain?.wake?.() }
  }

  /** "lets do a manhunt, me and Kim vs you": asks whoever didn't say so themselves whether they're in. */
  proposeHunt (name, teams, o) {
    const foes = teams.foes.filter((n) => teams.role === 'runner' || !this.isProtected(n))
    const ask = foes.filter((n) => low(n) !== low(name) && this.online(n))
    if (!foes.length) return false
    if (!ask.length) { this.beginHunt(foes, { ...o, role: teams.role, team: teams.team, by: name }); return true }
    this.asking = { by: name, teams, o, yes: foes.filter((n) => low(n) === low(name)), wait: new Set(ask.map(low)), at: Date.now() }
    this.say(`${manhunt.andList(ask.map((n) => n.replace(/^[.*]/, '')))}, you in${teams.role === 'runner' ? '' : ' to get hunted'}? yes or no`)
    return true
  }

  /** Everyone asked has answered (or 45 seconds went by): it starts with who said yes. */
  settleAsked () {
    const a = this.asking
    this.asking = null
    if (!a) return
    if (!a.yes.length) { this.say(pick(['ok no manhunt then', 'nobody? ok never mind'])); return }
    this.beginHunt(a.yes, { ...a.o, role: a.teams.role, team: a.teams.team, by: a.by })
  }

  // --------------------------------------------------------------------------------------------------------------
  // What to do next (Brain.gameStep)
  // --------------------------------------------------------------------------------------------------------------

  kit () {
    const { bot } = this
    const inv = {}
    for (const i of bot.inventory?.items?.() || []) inv[i.name] = (inv[i.name] || 0) + i.count
    const worn = [5, 6, 7, 8].map((s) => bot.inventory?.slots?.[s]?.name).filter(Boolean)
    const foods = bot.registry?.foodsByName || {}
    const food = Object.entries(inv).filter(([n]) => foods[n] && !/rotten|spider_eye|poisonous|pufferfish/.test(n)).reduce((a, [, c]) => a + c, 0)
    return { inv, worn, food }
  }

  seen (name) { const e = this.visible(name); return e ? { id: e.id, distance: e.position.distanceTo(this.bot.entity.position) } : null }

  step (now = Date.now()) {
    const s = this.huntStep(now) || this.duelStep(now) || this.rivalStep(now) || this.barterStep(now) || this.jointStep(now)
    if (!s) return null
    // The same thing failed a moment ago: a breath before the next try, not ten tries a second.
    const a = this.agent.memory?.actions?.at(-1)
    if (a && !a.ok && a.action === s.action.name && now - a.at < 1500) return this.make({ name: 'wait', args: { seconds: 1 } }, s.thought)
    return s
  }

  make (action, thought, emotion = 'determined') { return { source: 'game', thought, emotion, emotionIntensity: 7, action } }

  huntStep (now = Date.now()) {
    const h = this.hunt
    if (h.runs) return this.runStep(now)
    if (h.phase !== 'hunting' || now < this.pausedUntil || !this.online(h.current.target)) return null
    const m = h.move({ now, visible: this.seen(h.current.target), health: this.bot.health, hunger: this.bot.food, ...this.kit() })
    return m ? this.make({ name: m.name, args: m.args }, m.why) : null
  }

  /** The other way round: it is the one they hunt. */
  runStep (now = Date.now()) {
    const { agent, bot, hunt } = this
    if (!hunt.active || now < this.pausedUntil) return null
    const hit = agent.lastAttacker
    const last = agent.memory?.actions?.at(-1)
    const from = hunt.current.from
    const m = hunt.flight({
      now, me: bot.entity.position, health: bot.health, start: from && from.dim === this.dim ? from : null,
      hunters: hunt.foes().map((n) => ({ name: n, ...this.seen(n) })).filter((x) => x.id !== undefined),
      hit: Boolean(hit && hunt.isTarget(hit.name) && now - hit.at < 4000), failed: Boolean(last && !last.ok && last.action === 'explore' && now - last.at < 5000),
      beats: (id) => safe(() => agent.brain.fightOrFlight(bot.entities[id])) === 'fight'
    })
    return m ? this.make({ name: m.name, args: m.args }, m.why, m.name === 'retreat' ? 'nervous' : 'determined') : null
  }

  /** A trade under way: over to them, its own side, waiting for theirs (barter.js). */
  barterStep (now = Date.now()) {
    const { agent, barter } = this
    const t = barter.talk // it just named a price: it stays for the answer, it doesn't walk off
    if (!barter.deal && t && now - t.at < 12000 && (this.seen(t.with)?.distance ?? 99) < 12 && !agent.dangerLevel?.().match?.(/high|low/)) return this.make({ name: 'wait', args: { seconds: 2 } }, `Waiting for ${t.with}'s answer about the trade.`, 'neutral')
    if (!barter.deal || this.hunt.phase === 'hunting' || this.duel.active || agent.dangerLevel?.() === 'high') return null
    const { inv } = this.kit()
    const name = barter.deal.with
    const last = agent.memory?.actions?.at(-1)
    const m = barter.move({
      now, online: Boolean(this.online(name)), near: this.seen(name)?.distance ?? null, count: (n) => inv[n] || 0, fetching: Boolean(agent.brain?.obtain),
      last: last && { action: last.action, ok: last.ok, at: last.at }
    })
    if (!m) return null
    this.say(m.say)
    if (m.obtain) agent.brain.startObtain(m.obtain.item, m.obtain.count)
    if (m.done) this.dealDone(name, m)
    return m.name ? this.make({ name: m.name, args: m.args }, m.why, 'focused') : null
  }

  /** What a trade does to how it feels about them. */
  dealDone (name, m) {
    const { agent } = this
    const h = this.barter.history.at(-1)
    agent.learning?.markDirty?.()
    if (m.done === 'ok') {
      agent.social.adjustTrust(name, 3, `kept their side of a trade (${barter.amount(h.got.item, h.got.count)})`, { incident: false })
      agent.social.adjustAffinity(name, 1.5, 'a fair trade', { quiet: true })
      agent.emotions?.stimulate?.({ joy: 0.12 }, `a good trade with ${name}`)
      agent.memory?.addEvent?.('trade', `You traded ${name} ${barter.amount(h.gave.item, h.gave.count)} for ${barter.amount(h.got.item, h.got.count)}.`)
    } else if (m.done === 'cheated') {
      const debt = this.barter.owes(name)
      agent.social.adjustTrust(name, -18, `took your ${barter.owned(h.gave.item, h.gave.count)} in a trade and never paid`)
      agent.social.adjustAffinity(name, -8, 'cheated you in a trade')
      agent.emotions?.stimulate?.({ anger: 0.35, sadness: 0.1 }, `${name} cheated you in a trade`)
      agent.memory?.addEvent?.('trade', `${name} took your ${barter.owned(h.gave.item, h.gave.count)} and never gave the ${barter.amount(debt.item, debt.count)} you agreed on.`)
    } else agent.memory?.addEvent?.('trade', `The trade with ${name} came to nothing.`)
  }

  /** They threw something (EventReactor): part of a trade, or a gift after all? */
  received (name, item, count) {
    const part = this.barter.received(name, item, count)
    const plan = this.agent.builder?.current
    if (!part && plan && this.joint.received(name, item, count, safe(() => building.remaining(plan, this.bot).counts) || {})) {
      if (Date.now() - (this.thankedAt || 0) > 20000) { this.thankedAt = Date.now(); this.say(pick(['nice, thx', 'thx, thats perfect', 'ty', 'sweet'])) }
      this.agent.social.adjustAffinity(name, 0.5, 'brought material for the build', { quiet: true })
      this.agent.brain?.wake?.()
      return true
    }
    if (this.barter.paidUp) {
      const who = this.barter.paidUp
      this.barter.paidUp = null
      this.agent.social.adjustTrust(who, 10, 'paid what they still owed you', { incident: false })
      this.say(pick(['ok, were even', 'took you long enough. were good']))
    }
    return part
  }

  // --------------------------------------------------------------------------------------------------------------
  // Building something together (joint.js)
  // --------------------------------------------------------------------------------------------------------------

  /** The spot they look at, from where they stand: what "over there" means. */
  lookedAt (name) {
    const e = this.visible(name)
    if (!e) return null
    const hit = safe(() => this.bot.world.raycast(e.position.offset(0, 1.62, 0), new Vec3(...Object.values(rayDir({ yaw: e.yaw, pitch: e.pitch, fov: 70 }, 0, 0))), 80))
    return hit?.position || null
  }

  /** The wood to build with here: what it carries plenty of, else what grows around it. */
  woodHere () {
    const { inv } = this.kit()
    const of = (n) => n.match(/^(.*)_(?:log|planks)$/)?.[1]
    const sums = {}
    for (const [n, c] of Object.entries(inv)) if (of(n) && !/stripped/.test(n)) sums[of(n)] = (sums[of(n)] || 0) + c * (/_log$/.test(n) ? 4 : 1)
    const most = Object.entries(sums).sort((a, b) => b[1] - a[1])[0]
    if (most?.[1] >= 32) return most[0]
    const near = Object.keys(this.agent.perception?.latest?.nearbyBlocks || {}).find((n) => /_log$/.test(n) && !/stripped/.test(n))
    return near ? of(near) : most?.[0] || null
  }

  /** A real design at the spot, without taking it on yet; null when that is too far off to see. */
  draft (idea) {
    const { agent, bot } = this
    const me = bot.entity.position
    const c = this.joint.current
    const at = idea.at || (c.here ||= { x: me.x, y: me.y, z: me.z })
    if (Math.hypot(at.x - me.x, at.z - me.z) > 44) return null
    return building.planBuilding(bot, { ...idea, at, owner: agent.builder.owner, complexity: safe(() => agent.intelligence.level('building')) ?? 4 },
      { dangerCost: (x, y, z) => safe(() => agent.learning.movement.costAt({ x, y, z })) || 0 })
  }

  /** "lets build a tower together", "bigger", "ill get the wood", "go". Returns true when it was about that. */
  buildTalk (name, text, { whisper, addressed }) {
    if (this.cfg.buildTogether === false) return false
    const { agent } = this
    const p = agent.social.profile(name)
    if (!this.joint.isWith(name) && (agent.social.isHostile(name) || p.affinity < 35)) return false // the usual way says no
    const plan = agent.builder?.current
    const was = this.joint.isWith(name) ? this.joint.current : null
    const r = this.joint.onChat(name, text, {
      now: Date.now(), addressed, busy: this.hunt.phase === 'hunting' || this.duel.active || agent.dangerLevel?.() === 'high', woodNear: this.woodHere(),
      plan: (idea) => this.draft(idea), percent: plan ? Math.round((plan.cursor / Math.max(1, plan.steps.length)) * 100) : 0,
      remaining: () => (plan && this.joint.current?.state !== 'talk' ? building.remaining(plan, this.bot) : null),
      where: (place, who) => (place === 'here' ? this.visible(who)?.position : place === 'there' ? this.lookedAt(who) : safe(() => agent.places.resolve(place, this.bot.entity.position, this.dim, { speaker: who }))) || null,
      suggest: () => (agent.places?.home ? pick(['storage room', 'workshop', 'lookout']) : 'house').replace(' room', '')
    })
    if (!r) return false
    const c = this.joint.current
    for (const l of [r.say].flat()) this.say(l, { to: whisper ? name : null })
    if (r.start && c) {
      if (plan && r.plan) c.aside = plan // its own project waits
      if (r.plan) agent.builder.current = r.plan
      agent.memory?.addEvent?.('build', `You and ${name} agreed to build a ${c.idea.word} together.`)
    }
    if (r.materials && plan) building.changeMaterial(plan, r.materials, this.bot.registry)
    if (r.stop) this.jointOver('off', was)
    if (r.start || r.stop) {
      const brain = agent.brain
      if (brain) brain.obtain = brain.seek = brain.plan = null
      const cur = agent.executor?.current?.name
      if (cur && !HANDS_FULL.has(cur)) agent.executor.abort(r.stop ? 'the build is off' : `building with ${name}`, { quiet: true })
      brain?.dropThought?.()
      brain?.wake?.()
    }
    if (r.changed) agent.learning?.markDirty?.()
    return true
  }

  /** It is built, or off: back to its own project, if it had one going. */
  jointOver (how, was) {
    const { agent } = this
    agent.builder.current = was.aside || null
    if (how === 'built') {
      agent.social.adjustTrust(was.with, 4, `built a ${was.idea.word} together with you`, { incident: false })
      agent.social.adjustAffinity(was.with, 3, 'building something together', { quiet: true })
    }
    agent.learning?.markDirty?.()
  }

  /** The next thing to do for a build with someone: talk, look, gather, build. */
  jointStep (now = Date.now()) {
    const { agent, bot } = this
    const c = this.joint.current
    if (!c || this.hunt.phase === 'hunting' || this.duel.active || agent.dangerLevel?.() === 'high') return null
    // It just asked something: it stays for the answer.
    if (c.state === 'talk') return now - c.spokeAt < 25000 && (this.seen(c.with)?.distance ?? 99) < 16 && agent.dangerLevel?.() === 'none' ? this.make({ name: 'wait', args: { seconds: 2 } }, `Talking over the ${c.idea.word} with ${c.with}.`, 'content') : null
    if (!this.joint.working || agent.tasks?.active?.()) return null
    // Hunger and bedtime come first, like for anyone.
    const last = agent.memory?.actions?.at(-1)
    const need = (safe(() => agent.strategyOptions()) || []).find((o) => o.urgent && ['eat', 'cook', 'food', 'sleep'].includes(o.id) && !(last && !last.ok && last.action === o.action.name && now - last.at < 60000))
    if (need && !agent.brain?.obtain) return this.make(need.action, need.why, 'calm')
    const plan = agent.builder?.current
    const { inv } = this.kit()
    const at = c.idea.at || c.here || bot.entity.position
    const wood = this.woodHere()
    const m = this.joint.move({
      now, inv, plan, finished: Boolean(!plan && (agent.builder?.history?.at(-1)?.finishedAt || 0) > (c.startedAt || Infinity)),
      remaining: plan ? building.remaining(plan, bot) : null, soon: plan ? building.soonNeeds(plan) : {}, near: this.seen(c.with)?.distance ?? null, online: Boolean(this.online(c.with)),
      fetching: Boolean(agent.brain?.obtain), site: plan ? Math.hypot(plan.origin.x - bot.entity.position.x, plan.origin.z - bot.entity.position.z) : 0, wood, at: Math.hypot(at.x - bot.entity.position.x, at.z - bot.entity.position.z), draw: (idea) => this.draft(idea),
      forward: () => (plan ? building.bringForward(plan, bot, inv) : 0)
    })
    if (!m) return null
    for (const l of [m.say].flat()) this.say(l)
    if (m.swap && plan) building.changeMaterial(plan, m.swap, bot.registry)
    if (m.done) this.jointOver(m.done, c)
    if (m.obtain) agent.brain.startObtain(m.obtain.item, m.obtain.count)
    return m.name ? this.make({ name: m.name, args: m.args }, m.why, 'focused') : null
  }

  /** What barter.js weighs an offer with. */
  barterView (name) {
    const { agent } = this
    const { inv, worn } = this.kit()
    const p = agent.social.profile(name)
    const job = agent.brain?.obtain
    // What it could use right now. Read only when a line really is about a trade: every chat line comes through here.
    let wants = null
    const needed = () => barter.needsFrom([job?.item, ...(safe(() => agent.strategyOptions()) || []).map((o) => o.action?.args?.itemName)].filter(Boolean)).filter((n) => !worn.includes(n))
    const tier = safe(() => agent.intelligence.knowledgeTier()) ?? 4
    return {
      inv, worn, registry: this.bot.registry, tier, get wants () { return (wants ||= needed()) }, count: (n) => inv[n] || 0,
      affinity: p.affinity, trust: p.trust, helpful: agent.personality?.helpfulness, trader: agent.config.mind?.playstyle === 'trader',
      near: (this.seen(name)?.distance ?? 99) < 5, enemy: agent.social.isHostile(name) || p.affinity < 20, busy: this.hunt.phase === 'hunting' || this.duel.active || agent.dangerLevel?.() === 'high'
    }
  }

  /** "5 iron for a diamond?" and what follows. Returns true when it was about trading. */
  tradeTalk (name, text, { whisper, addressed }) {
    if (this.cfg.trade?.enabled === false) return false
    const { agent } = this
    const r = this.barter.onChat(name, text, this.barterView(name), {
      addressed, findItem: (t) => thingNamed(t, this.bot.registry), names: [this.bot.username, agent.personality?.name, ...(agent.personality?.nicknames || [])]
    })
    if (!r) return false
    this.say(r.say, { to: whisper ? name : null })
    if (r.start || r.changed) {
      const cur = agent.executor?.current?.name
      if (cur && !['attackTarget', 'retreat', 'eatFood', 'giveItem'].includes(cur)) agent.executor.abort(`a trade with ${name}`, { quiet: true })
      agent.brain?.dropThought?.()
      agent.brain?.wake?.()
    }
    return true
  }

  /** It needs something it can't seem to find, and someone it gets on with is standing there: ask for a trade. */
  askForTrade (now) {
    const { agent } = this
    const job = agent.brain?.obtain
    if (this.cfg.trade?.enabled === false || this.cfg.trade?.ask === false || !job || job.flex || (job.fails || 0) + (job.explores || 0) < 2) return
    if (this.hunt.active || this.duel.active || this.joint.working || agent.dangerLevel?.() !== 'none') return
    const people = Object.keys(this.bot.players).filter((n) => n !== this.bot.username && (this.seen(n)?.distance ?? 99) < 20 && !agent.social.isHostile(n) && this.barter.owes(n) === null)
      .map((n) => ({ name: n, affinity: agent.social.profile(n).affinity })).sort((a, b) => b.affinity - a.affinity)
    if (!people.length) return
    const need = Math.max(1, job.count - this.count(job.item))
    const asks = this.barter.ask(barter.needsFrom([job.item])[0] || job.item, need, people, this.barterView(people[0].name), now)
    if (asks) this.say(asks.say)
  }

  duelStep (now = Date.now()) {
    const d = this.duel
    if (!d.active) { this.offerDuel(now); return null }
    const { food } = this.kit()
    const m = d.move({ now, visible: this.seen(d.current.opp), online: Boolean(this.online(d.current.opp)), known: this.agent.whereIs ? Boolean(safe(() => this.agent.whereIs(d.current.opp))) : true, health: this.bot.health, food: this.bot.food, hasFood: food > 0 })
    if (!m) return null
    this.say(m.say)
    return m.action ? this.make(m.action, m.why) : null
  }

  /** In PvP mode it asks for a fight too, when one of them is about and it's ready. */
  offerDuel (now) {
    if (!this.play.is('pvp') || this.noBots || this.hunt.active || now - (this.offeredAt || this.agent.sessionStart || 0) < 12 * MIN || now - (this.duel.lastOver?.at || 0) < 4 * MIN) return
    const who = (this.cfg.pvp?.opponents?.length ? this.cfg.pvp.opponents : this.owners()).map((n) => this.online(n)).find((n) => n && this.visible(n))
    if (!who || this.bot.health < 18 || this.agent.dangerLevel?.() !== 'none' || !manhunt.geared(this.kit().inv, this.kit().worn).ok) return
    this.offeredAt = now
    this.say(this.duel.offer(who, { firstTo: this.cfg.pvp?.firstTo || 3, until: this.untilFor(this.cfg.pvp?.until) }))
  }

  /** Rival mode: goes for them when it likes its chances (attack "ready"), or on sight. */
  rivalStep (now = Date.now()) {
    const how = this.cfg.rival?.attack || 'ready'
    if (!this.play.is('rival') || how === 'never' || this.agent.config.pvp?.mode === 'never') return null
    const { bot } = this
    const foe = this.rivals().map((n) => this.visible(n)).filter((e) => e && !this.isProtected(e.username)).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
    if (!foe || foe.position.distanceTo(bot.entity.position) > 24) return null
    const fight = () => this.make({ name: 'attackTarget', args: { entityId: foe.id, maxSeconds: 60, rival: true, until: 'death' } }, `${foe.username} and I have a score to settle.`)
    const truce = this.agent.brain?.truces?.get(foe.username)
    if (truce && now - truce < 10 * MIN) return null
    if (this.rivalFight && this.rivalFight.name === foe.username && now < this.rivalFight.until) return bot.health >= 8 ? fight() : null
    if (now < (this.rivalRest || 0)) return null
    const { inv, worn } = this.kit()
    if (how === 'ready') {
      const g = manhunt.geared(inv, worn)
      const prof = this.agent.intelligence.combatProfile()
      const bold = combat.boldness({ own: combat.ownPower(bot), opp: combat.opponentPower(foe), skill: prof.skill, level: prof.level, health: bot.health })
      // No sport in someone with nothing on them.
      const bare = !(foe.equipment || []).some((i) => i?.name)
      if (!g.ok || g.armour < 2 || bot.health < 16 || bold < 0 || bare) return null
      if (Math.random() > 0.5 + bold * 0.5) { this.rivalRest = now + 3 * MIN; return null } // not today
    } else if (bot.health < 10) return null
    this.rivalRest = now + 8 * MIN
    this.rivalFight = { name: foe.username, until: now + 2 * MIN }
    if (Math.random() < 0.6) this.say(pick(TAUNTS))
    return fight()
  }

  /** What trackPlayer has to go on (manhunt.leads): what a player at the keyboard could know, nothing more. */
  trail (name) {
    const { agent } = this
    const key = low(name)
    const hunted = this.hunt.isTarget(name)
    const t = hunted ? this.hunt.track(name) : (this.tracks.has(key) ? this.tracks : this.tracks.set(key, { last: null, searched: [], spin: 0 })).get(key)
    const me = () => this.bot.entity.position
    const marks = agent.places?.landmarks
    const inDim = (p) => (p && (!p.dim || p.dim === this.dim) ? p : null)
    const view = () => {
      const w = safe(() => agent.whereabouts?.of(name, this.dim, { maxAge: 10 * MIN }))
      const seen = this.visible(name)
      if (seen && !hunted) t.last = { pos: { x: seen.position.x, y: seen.position.y, z: seen.position.z }, at: Date.now(), vel: null }
      const uuid = this.bot.players[this.online(name)]?.uuid
      const f = inDim(marks?.lastFallen(name))
      const said = this.claims.get(key)
      return {
        me: me(), seen: t.last || (w ? { pos: { x: w.x, y: w.y ?? me().y, z: w.z }, at: w.at } : null),
        locator: this.locator.read(uuid, me()), compass: manhunt.compassHeading({ items: this.bot.inventory.slots.filter(Boolean), spawnMoves: this.spawnMoves, me: me(), dim: this.dim }),
        told: inDim(t.told), said: inDim(said), died: f ? { x: f.x, y: f.y, z: f.z, at: f.at } : null,
        base: inDim(marks?.marks?.find((m) => m.kind === 'base' && low(m.by) === key)), spawn: inDim(marks?.spawn), searched: t.searched
      }
    }
    return {
      visible: () => this.visible(name),
      online: () => Boolean(this.online(name)),
      leads: () => manhunt.leads(view()),
      spiral: () => manhunt.searchPoint(t.searched.at(-1) || t.last?.pos || inDim(marks?.spawn) || me(), t.spin++),
      nothing: (pos) => { t.searched.push({ x: pos.x, z: pos.z, at: Date.now() }); if (t.searched.length > 24) t.searched.shift() }
    }
  }

  // --------------------------------------------------------------------------------------------------------------
  // Chat. Text here is plain English already (slang.plain).
  // --------------------------------------------------------------------------------------------------------------

  /** Every line anyone says, meant for it or not: where people live, where they say they are. */
  overhear (name, text) {
    const { agent } = this
    const marks = agent.places?.landmarks
    if (!marks || !this.bot?.entity) return
    const here = this.bot.entity.position
    const resolve = (q) => agent.places.resolve(q, here, this.dim, { speaker: name })
    const p = placeFromText(text)
    if (p) {
      const pos = this.spotOf(p.where, name, resolve)
      if (pos) {
        const mine = p.owner === 'speaker'
        marks.mark(p.name, p.kind, pos, this.dim, { by: mine || p.kind === 'named' ? name : null })
        agent.memory?.addEvent('place', `${name} told you ${p.kind === 'named' ? `this place is called ${p.name}` : `where ${mine ? 'their' : 'the shared'} ${p.name} is`}. You'll remember.`)
        agent.learning?.markDirty?.()
        if (p.kind === 'base' && this.pendingRoom && low(this.pendingRoom) === low(name)) { this.pendingRoom = null; this.home.moveIn(name, pos, this.dim) }
        if (p.kind === 'base' && !mine && this.home.group && this.home.group.x === null) this.settleGroup(pos)
      }
    }
    if (this.hunt.isMate(name) && !this.hunt.runs) safe(() => this.mateSays(name, text, resolve))
    if (this.hunt.isTarget(name) || this.tracks.has(low(name)) || this.duel.isOpponent(name)) {
      const w = /\b(?:i am|at|near|by|over|in|coords?|come)\b/.test(text) && safe(() => whereAnswer(text, { resolve, coords: agent.coordsKnown() }))
      if (w?.pos) {
        this.claims.set(low(name), { ...w.pos, dim: this.dim, label: w.label, at: Date.now() })
        if (this.duel.isOpponent(name)) agent.whereabouts?.note(name, w.pos, this.dim, { how: 'told', label: w.label || '' })
      }
    }
  }

  /** "here" / coordinates / "by the village" → a position, when it can tell. */
  spotOf (where, name, resolve) {
    if (where === 'here') return this.visible(name)?.position || null
    if (typeof where === 'object' && where) return this.agent.coordsKnown() ? { x: where.x, y: where.y ?? 64, z: where.z } : null
    return resolve(String(where || ''))
  }

  /**
   * A line meant for it that belongs to the game going on, or starts one. Answered on the spot, before the model.
   * @returns {boolean} true when that was all there is to it
   */
  onChat (name, text, { whisper = false, addressed = true } = {}) {
    const { agent, hunt, duel } = this
    const now = Date.now()
    const boss = agent.social?.role(name) === 'owner'
    const to = whisper ? name : null
    // --- The manhunt
    if (hunt.active && (boss || hunt.isTarget(name) || hunt.isMate(name))) {
      if (HUNT_OFF.test(text)) { this.endHunt('off'); return true }
      if (hunt.isTarget(name)) {
        if (this.askedOff && now - this.askedOff < 45000) {
          if (YES.test(text) || /\boff\b/.test(text)) { this.endHunt('off'); return true }
          if (NO.test(text) || /\bbreak\b/.test(text)) {
            const rest = /\bbreak\b/.test(text)
            this.askedOff = 0
            this.pausedUntil = rest ? now + 2 * MIN : 0
            this.say(rest ? 'ok 2 min break' : pick(['ok, run', 'then run']), { to })
            return true
          }
        }
        if (hunt.phase === 'hunting' && GIVE_UP.test(text)) {
          this.say(hunt.out(name))
          if (!hunt.active) this.endHunt()
          return true
        }
        if (BREAK.test(text)) {
          this.pausedUntil = now + 45000
          this.askedOff = now
          if (['attackTarget', 'trackPlayer'].includes(agent.executor?.current?.name)) agent.executor.abort(`${name} called a break`)
          this.say(pick(['ok holding. want the hunt off, or just a break?', 'pausing. call it off or just a break?']), { to })
          return true
        }
      }
    }
    // --- Duels
    const cue = duels.read(text)
    if (duel.isOpponent(name) || (cue?.kind === 'rematch' && addressed)) {
      const r = duel.onChat(name, cue || (duel.active && /^(?:stop|enough|truce|okay stop|please stop)\b/.test(text) ? { kind: 'stop' } : null))
      if (r.handled) {
        if (r.stopFight && ['attackTarget', 'faceOff'].includes(agent.executor?.current?.name)) agent.executor.abort('the duel is over')
        this.say(r.say, { to })
        agent.brain?.dropThought?.()
        agent.brain?.wake?.()
        return true
      }
    }
    if (cue?.kind === 'challenge' && addressed) return this.challenged(name, cue, whisper)
    // "you in?"
    if (this.asking?.wait.has(low(name)) && (YES.test(text) || IN.test(text) || /^no?(?:pe|ah)?\b|\bnot (?:me|now|today)\b/.test(text))) {
      const a = this.asking
      a.wait.delete(low(name))
      if (YES.test(text) || IN.test(text)) a.yes.push(this.online(name) || name)
      if (!a.wait.size) this.settleAsked()
      return true
    }
    // "again" right after a manhunt, the same way or with the sides swapped.
    const was = hunt.history.at(-1)
    const wasIn = was && [...(was.foes || [was.target]), ...(was.team || [])].some((n) => low(n) === low(name))
    if (!hunt.active && wasIn && now - was.at < 3 * MIN && /^(?:again|rematch|one more|another (?:round|one)|run it back)\b/.test(text)) {
      this.beginHunt(was.foes || [was.target], { by: name, team: was.team, role: was.role })
      return true
    }
    if (!hunt.active && wasIn && now - was.at < 3 * MIN && SWAP.test(text) && !agent.oneLife?.()) {
      this.beginHunt(was.foes || [was.target], { by: name, team: was.team, role: was.role === 'runner' ? 'hunter' : 'runner' })
      return true
    }
    // A trade or a building being talked over: the one they were on last gets the line first ("ok" can mean either).
    const talks = [() => this.buildTalk(name, text, { whisper, addressed }), () => this.tradeTalk(name, text, { whisper, addressed })]
    if (this.barter.deal || (this.barter.talk?.at || 0) > (this.joint.isWith(name) ? this.joint.current.spokeAt : 0)) talks.reverse()
    if (talks.some((f) => f())) return true
    // --- "hunt me", "lets do a manhunt, me and Kim vs you", "can we hunt you": nobody gets hunted who didn't ask for it or say yes
    if (addressed && !hunt.active && !this.noBots && HUNT_ME.test(text) && HUNT_ASK.test(text) && !HUNT_TALK.test(text)) {
      const names = Object.keys(this.bot.players).filter((n) => n !== this.bot.username)
      const teams = manhunt.readTeams(text, { speaker: this.online(name) || name, bot: [this.bot.username, agent.personality?.name, ...(agent.personality?.nicknames || [])].filter(Boolean), names })
      if (!teams || (!teams.named && !/\bman ?hunt\b/.test(text))) return false
      if (!boss && (agent.social.isHostile(name) || agent.social.profile(name).affinity < 35)) return false
      if (teams.role === 'runner' && agent.oneLife?.()) { this.tell(name, `${name} wants to hunt you in a manhunt. You're on one life and won't risk it for a game. Say no in a few words.`, whisper, ['nah im on one life', 'not with one life lol']); return true }
      const m = text.match(/\b(\d{1,3}) ?(?:m|min|mins|minutes?)\b/)
      const l = text.match(/\b(\d{1,2}|one|two|three|five) (?:lives|life)\b/)
      const n = l ? Number(l[1]) || { one: 1, two: 2, three: 3, five: 5 }[l[1]] : undefined
      return this.proposeHunt(name, teams, { minutes: m ? Number(m[1]) : undefined, lives: n })
    }
    return false
  }

  untilFor (want) { return this.agent.oneLife?.() ? 'low' : want === 'death' ? 'death' : 'low' }

  /** Would it duel this player? { no: reason } or {}. */
  duelAnswer (name) {
    const { agent } = this
    const list = this.cfg.pvp?.opponents || []
    if (this.noBots) return { no: 'the server does not allow it' }
    if (agent.config.pvp?.allowSparring === false || agent.config.pvp?.mode === 'never') return { no: "you don't do duels" }
    if (this.isProtected(name)) return { no: 'you would never raise a hand against them' }
    if (this.play.is('pvp')) return !list.length || list.some((n) => low(n) === low(name)) || agent.social.role(name) === 'owner' ? {} : { no: "you're only fighting the people you came to fight" }
    if (agent.social.role(name) === 'owner') return {}
    if (agent.social.isHostile(name)) return { no: "you don't trust them to stop when it's over" }
    return agent.social.profile(name).affinity >= 38 ? {} : { no: "you don't like them enough to give them the fun" }
  }

  challenged (name, cue, whisper) {
    const { agent, duel, hunt } = this
    const who = this.online(name) || name
    if (duel.active || hunt.phase === 'hunting') { this.tell(name, `${name} wants a duel, but you're busy with ${duel.active ? `a duel with ${duel.current.opp}` : 'the manhunt'}. Say after this one, in a few words.`, whisper, ['after this one', 'one sec, busy']); return true }
    const a = this.duelAnswer(name)
    if (a.no) { this.tell(name, `${name} wants to duel you. You're not going to: ${a.no}. Turn them down in a few words, in character.`, whisper, ['nah not today', 'im good']); return true }
    if (agent.dangerLevel?.() === 'high') { this.tell(name, `${name} wants a duel, but you're in danger right now. Say in a sec.`, whisper, ['gimme a sec, busy']); return true }
    const p = this.cfg.pvp || {}
    const firstTo = cue.firstTo || (this.play.is('pvp') ? p.firstTo || 3 : 1)
    const until = this.untilFor(cue.until || p.until)
    const plugin = Boolean(agent.network?.commands?.includes('duel'))
    this.say(duel.accept(who, { firstTo: plugin ? 1 : firstTo, until, plugin }), { to: whisper ? name : null })
    agent.memory?.addEvent('duel', `${who} challenged you to a duel and you said yes (first to ${plugin ? 1 : firstTo}).`)
    if (plugin) { const c = `/duel ${who}`; agent.log.info(`Duel through the server's plugin: ${c}`); setTimeout(() => safe(() => this.bot.chat(c)), 800) } else {
      const cur = agent.executor?.current?.name
      if (cur && !HANDS_FULL.has(cur)) agent.executor.abort('a duel', { quiet: true })
      agent.brain?.dropThought?.()
      agent.brain?.wake?.()
    }
    return true
  }

  /**
   * What was said to it, once they've finished typing: things to do later, a place to live. Before the model reads it.
   * @returns {Promise<boolean>} true when it has been answered
   */
  async hear (name, text, { whisper = false, message = text } = {}) {
    const { agent } = this
    if (this.askedRoom && low(this.askedRoom.name) === low(name) && Date.now() - this.askedRoom.at < 2 * MIN) {
      this.askedRoom = null
      if (YES.test(text)) return this.housing(name, { kind: 'room', here: /\bhere\b/.test(text) }, { whisper, message })
    }
    // "where's your place?" answered: coordinates, "by the village", "here".
    if (this.pendingRoom && low(this.pendingRoom) === low(name) && (Date.now() - this.pendingAt < 5 * MIN || /\bmy (?:place|house|base|home)\b/.test(text))) {
      const here = /^(?:(?:it'?s |its |it is |my (?:place|house|base) is )?(?:right |just |over )*here|this is it|im (?:at it|there|home)|i'?m (?:at it|there|home))\b/.test(text)
      const seen = here ? this.visible(name)?.position : null
      if (here && !seen) {
        await this.tell(name, `${name} says their place is right where they are, but you can't see them. Ask for coordinates or something you'd recognise.`, whisper, ['cant see you, got coords? or whats it near', 'i dont see you, whats it next to?'])
        return true
      }
      const pos = here ? seen : safe(() => whereAnswer(text, { resolve: (q) => agent.places.resolve(q, this.bot.entity.position, this.dim, { speaker: name }), coords: agent.coordsKnown() }))?.pos
      if (pos) {
        this.pendingRoom = null
        const at = { x: pos.x, y: pos.y ?? this.bot.entity.position.y, z: pos.z }
        agent.places.landmarks.mark('base', 'base', at, this.dim, { by: name })
        this.home.moveIn(name, at, this.dim)
        agent.learning?.markDirty?.()
        await this.tell(name, `${name} told you where their place is ("${message}"), and you're moving in with your bed. Say ok, on your way when you have a bed.`, whisper, ['ok ill come by with my bed', 'nice, omw once i got a bed'])
        return true
      }
    }
    // "nvm" takes back the last thing they asked, also when it's already on it.
    const task = standing.takesBack(text) && (agent.tasks.tasks || []).filter((x) => low(x.from) === low(name)).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (task && task.createdAt >= (this.standing.of(name).at(-1)?.at || 0)) {
      agent.tasks.cancel(task.id, name)
      agent.brain?.dropThought?.()
      await this.tell(name, `${name} took back what they asked ("${task.description}"): you stop doing it. Say ok briefly.`, whisper, ['ok', 'alright', 'k no worries'])
      return true
    }
    if (/\b(?:never ?mind|forget (?:about|it)|cancel|do not bother)\b/.test(text) && this.standing.of(name).length) {
      const e = this.standing.cancel(name, text)
      if (e) {
        agent.learning?.markDirty?.()
        await this.tell(name, `${name} took back what they asked before ("${e.said || e.rest}"). Say ok briefly.`, whisper, ['ok', 'alright, forgotten'])
        return true
      }
    }
    const talk = household.homeTalk(text)
    if (talk && await this.housing(name, talk, { whisper, message })) return true
    const later = standing.parse(text, { findItem: (t) => standing.itemFor(this.bot.registry, t) })
    if (later) return this.askedForLater(name, later, { text, whisper, message })
    return false
  }

  // --------------------------------------------------------------------------------------------------------------
  // Requests for later (standing.js)
  // --------------------------------------------------------------------------------------------------------------

  async askedForLater (name, later, { whisper, message }) {
    const { agent } = this
    const { social, tasks, personality } = agent
    const p = social.profile(name)
    const req = standing.requestOf(later, { from: name, findItem: (t) => standing.itemFor(this.bot.registry, t) })
    const w = standing.willing({
      affinity: p.affinity, hostile: social.isHostile(name), role: social.role(name), effort: req.effort, risk: req.risk,
      helpful: personality.helpfulness ?? 0.6, obey: tasks.mayInstruct(name) ? tasks.obedienceFor(name) : 0, valuable: req.valuable
    })
    const when = standing.whenText(later.when, later.repeat)
    agent.log.info(`For later from ${name}: "${message}" → ${w.yes ? `keeps it (${when})` : 'no'} (${w.why})`)
    if (!w.yes) { await this.refuse(name, req, w.why, { whisper, message }); return true }
    const now = Date.now()
    const have = later.when.type === 'have' ? this.count(later.when.item) : 0
    this.standing.add(name, later, { said: message, req, now, base: have >= later.when.count ? 0 : have })
    if (later.when.type === 'stock') this.wantShare = true
    social.noteRequest?.(name)
    agent.memory?.addEvent('promise', `${name} asked: "${message}". You said yes and you'll remember (${when}).`)
    agent.learning?.markDirty?.()
    await this.tell(name, `${name} asked: "${message}". You'll do it: ${when}. You won't forget it. Say so in a few words, without repeating it all.`, whisper, ['ok will do', 'yep ill remember', 'got you'])
    return true
  }

  /** Not doing it, and why, the way it would say that to this person. */
  refuse (name, req, why, { whisper, message }) {
    const { agent } = this
    agent.memory?.addEvent('refused', `You turned down ${name}: ${req.description} (${why})`)
    const cold = this.coldAnswer(name, req)
    return this.tell(name, `${name} asked: "${message}". ${cold || `You're NOT doing it (${why}). Turn it down the way a real person would, short, without a lecture.`}`, whisper, cold ? ['nah', 'not for you', 'after everything? no'] : ['nah not really', 'cant, sorry'])
  }

  /** What to answer someone it has fallen out with (standing.standoff), or null when it hasn't. */
  coldAnswer (name, req) {
    const { social, personality } = this.agent
    const p = social.profile(name)
    const hostile = social.isHostile(name)
    if (!hostile && p.affinity >= 28) return null
    return standing.standoff({ name, notes: p.notes, stats: p.stats, hostile, affinity: p.affinity, trust: p.trust }, req, { forgiving: personality.forgiveness ?? 0.5 }).text
  }

  count (item) {
    const { inv, food } = this.kit()
    return item === 'food' ? food : Object.entries(inv).filter(([n]) => n === item || n.endsWith(`_${item}`)).reduce((a, [, c]) => a + c, 0)
  }

  /** What is in the chest it keeps for people (as it last saw it): {name: n}; null when there is none. */
  stock () {
    const c = this.home.chest('share', this.bot.entity.position, this.dim)
    if (!c) return null
    return this.agent.containers?.records?.[`${c.x},${c.y},${c.z}`]?.contents || {}
  }

  checkStanding (state, now = Date.now()) {
    if (!this.standing.list.length || this.doingLater || this.hunt.phase === 'hunting' || this.duel.active) return
    const { agent, bot } = this
    if (agent.dangerLevel?.() === 'high') return
    const { inv, food } = this.kit()
    const foods = bot.registry?.foodsByName || {}
    const sees = [...Object.keys(state?.nearbyBlocks || {}), ...(state?.nearbyEntities || []).filter((e) => !e.perceived).map((e) => e.name),
      ...agent.places.seen.filter((x) => now - x.at < 5000 && x.dim === this.dim).map((x) => x.kind)].filter(Boolean)
    const due = this.standing.due({
      now, time: bot.time?.timeOfDay, inv, foodCount: food, joined: this.joined, sees, stock: this.stock(), isFood: (n) => Boolean(foods[n]),
      online: new Set(Object.keys(bot.players).filter((n) => n !== bot.username).map((n) => n.toLowerCase())),
      idle: !agent.tasks.active() && !agent.brain?.obtain && !agent.brain?.seek
    })
    // One at a time; a job waits for the job it's on, a message doesn't.
    const e = due.find((x) => x.act === 'say') || (agent.tasks.active() ? null : due[0])
    if (!e) return
    this.doingLater = true
    this.doLater(e, now).catch((err) => agent.log.debug?.(`for later: ${err.message}`)).finally(() => { this.doingLater = false })
  }

  async doLater (e, now = Date.now()) {
    const { agent } = this
    const { social, tasks } = agent
    const name = this.online(e.from) || e.from
    agent.learning?.markDirty?.()
    // A lot can happen between asking and now.
    if (social.isHostile(name) || (social.profile(name).affinity < 28 && social.role(name) !== 'owner')) {
      this.standing.done(e.id, { now, drop: true })
      agent.memory?.addEvent('promise', `You had said you'd do this for ${name}: "${e.said}". Not any more, after what happened between you.`)
      return
    }
    this.standing.done(e.id, { now })
    agent.log.info(`Time for what ${name} asked: "${e.said}"`)
    if (e.act === 'say') return this.tellLater(name, e)
    if (e.when.type === 'stock') {
      const item = e.when.item
      agent.brain.startObtain(item, e.when.count)
      if (agent.brain.obtain) agent.brain.obtain.after = { source: 'task', thought: `Restocking the chest for ${name}.`, emotion: 'content', emotionIntensity: 4, action: { name: 'stockChest', args: { use: 'share', itemName: item, count: e.when.count } } }
      agent.memory?.addEvent('promise', `The shared chest is running low on ${nice(item)}: you get more, as ${name} asked.`)
      return
    }
    let req = { ...e.req }
    if (!['give_item', 'gather', 'craft', 'come', 'follow', 'attack', 'protect'].includes(req.kind)) {
      const plan = await agent.responder?.planRequest(name, req, e.rest || e.said).catch(() => null)
      if (plan) req = { ...req, plan, planSource: plan.source, asked: e.rest || e.said }
    }
    const norm = tasks.normalize(name, req)
    tasks.accept(name, { outcome: 'comply', chance: 1, reason: '', sideEffects: [], req: norm, commitCount: norm.count })
    if (this.online(name)) await this.tell(name, `Earlier ${name} asked you: "${e.said}". The moment has come (${standing.whenText(e.when, e.repeat, now)}) and you're getting on it now. Tell them in a few words.`, false, ['hey, getting on that thing you asked', 'remember what you asked? on it'])
  }

  /** A message it promised: a reminder, something it was to look out for, what it did while they were away. */
  tellLater (name, e) {
    const { agent } = this
    if (e.when.type === 'see') {
      const w = e.when.what
      const s = agent.places.seen.filter((x) => x.dim === this.dim && Date.now() - x.at < 15000 && (x.kind.includes(w) || w.includes(x.kind.replace(/^an? /, '')))).at(-1)
      const where = s ? agent.places.directions(s, this.bot.entity.position, { coords: agent.coordsKnown() }).replace(/^(\d+ blocks [a-z-]+)/, '$1 of me') : 'right here'
      const spot = s && agent.places.landmarks.spot(s, this.dim, { me: this.bot.entity.position, coords: agent.coordsKnown() })
      return this.tell(name, `${name} asked you to tell them when you see ${w}. You see one now: ${where}${spot ? ` (${spot})` : ''}. Tell them, with where it is.`, false, [`hey found ${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}, ${spot || where}`])
    }
    const did = e.when.type === 'join' || /\b(?:update|status|report|what you|how it)\b/.test(`${e.rest} ${e.said}`.toLowerCase())
    const lately = did ? (agent.memory?.events || []).slice(-6).map((x) => x.text).join(' ') : ''
    return this.tell(name, `Earlier ${name} asked you: "${e.said}". Now is the time: tell them${e.rest ? ` (${e.rest})` : ''}.${did ? ` What you've been up to: ${lately || 'not much'} Your goal: ${agent.memory?.goal || 'none'}.` : ''} One short message.`, false, [e.rest ? `hey, reminder: ${e.rest}` : 'hey, you wanted me to tell you'])
  }

  // --------------------------------------------------------------------------------------------------------------
  // Living together (household.js)
  // --------------------------------------------------------------------------------------------------------------

  /** An offer to live with someone, a base for the group, or being shown the door. True when answered. */
  async housing (name, talk, { whisper, message }) {
    const { agent } = this
    const { social, places } = agent
    const p = social.profile(name)
    const base = this.cfg.server?.base || 'auto'
    const here = this.bot.entity.position
    const spot = (kind) => {
      const m = places?.landmarks.marks.find((x) => x.kind === 'base' && x.dim === this.dim && (kind === 'room' ? low(x.by) === low(name) : !x.by))
      return m || (talk.here ? this.visible(name)?.position : null) || null
    }
    if (talk.kind === 'evict') {
      const was = this.home.leave(name)
      if (!was) return false
      if (places?.home && Math.hypot(places.home.x - here.x, places.home.z - here.z) < 1e6 && !places.home.own) { places.home = null; places.bed = null }
      agent.memory?.addEvent('home', `${name} wants you out of ${was === 'room' ? 'their place' : 'the shared base'}: you'll make your own.`)
      await this.tell(name, `${name} told you: "${message}". You're moving out and will make your own place. Say so in a few words, going by how you feel about them.`, whisper, ['ok, ill get my own place', 'fine, moving out'])
      return true
    }
    const no = social.isHostile(name) ? 'after what they did you would not sleep under one roof with them' : p.affinity < 42 ? "you don't know or like them well enough for that" : base === 'own' ? 'you want a place of your own (you can still help them and visit)' : null
    if (no) { await this.tell(name, `${name} said: "${message}". You'd rather not: ${no}. Say so kindly or coolly, going by how you feel about them, in a few words.`, whisper, ['thanks but i like my own place', 'im good, got my own thing going']); return true }
    if (talk.kind === 'room') {
      const own = places?.home && !this.home.room && (agent.builder?.history || []).length > 0
      if (own && base !== 'join' && p.affinity < 80) { await this.tell(name, `${name} offered you a place to live ("${message}"). You already have your own house and like it. Thank them; you'll come by.`, whisper, ['thanks! i got my own place but ill visit']); return true }
      const at = spot('room')
      if (!at) {
        this.pendingRoom = name
        this.pendingAt = Date.now()
        await this.tell(name, `${name} offered you a place to live ("${message}"). You'd like that, but you don't know where it is. Say yes and ask where.`, whisper, ['yeah id love that, wheres your place?'])
        return true
      }
      this.home.moveIn(name, at, this.dim)
      agent.memory?.addEvent('home', `${name} said you can live with them. You'll put your bed there.`)
      await this.tell(name, `${name} offered you a place to live ("${message}"). You're happy to: you'll bring your bed. Say so in a few words.`, whisper, ['yes! ill bring my bed', 'for real? moving in then'])
    } else {
      const at = spot('group')
      this.home.joinGroup(name, null, this.dim)
      if (at) this.settleGroup(at)
      agent.memory?.addEvent('home', `${name} wants to build a base together, and you're in.`)
      await this.tell(name, `${name} said: "${message}". You're in: you'll live there too, bring materials and help build.${at ? '' : ' You don\'t know where yet: ask.'} A few words.`, whisper, at ? ['im in', 'lets go, ill bring wood'] : ['im in, where?', 'yes. where are we building?'])
    }
    agent.learning?.markDirty?.()
    return true
  }

  settleGroup (pos) {
    const { agent } = this
    Object.assign(this.home.group, { x: Math.floor(pos.x), y: Math.floor(pos.y ?? 64), z: Math.floor(pos.z), dim: this.dim })
    agent.places.landmarks.mark('base', 'base', pos, this.dim, { by: null })
    if (!agent.places.home) agent.places.setHome(this.home.group, this.dim)
  }

  /** A companion without a home asks its friend, once, whether it can put its bed there. */
  askForRoom (now) {
    const { agent } = this
    if (this.askedOnce || !this.play.is('companion', 'server') || this.cfg.server?.base !== 'join' || this.home.room || this.home.group || agent.places.home) return
    if (now - (agent.sessionStart || now) < 6 * MIN || agent.dangerLevel?.() !== 'none') return
    const who = this.owners().map((o) => this.online(o)).find((n) => n && this.visible(n))
    if (!who) return
    this.askedOnce = true
    this.askedRoom = { name: who, at: now }
    this.tell(who, `You have no place of your own yet and would like to live with ${who}. Ask whether you can put your bed at their place, in a few words.`, false, ['can i put my bed at your place?'])
  }

  /** For strategy.options. */
  view () {
    const { bot } = this
    const h = this.home
    const here = bot.entity.position
    const cfg = this.cfg.server || {}
    const sharing = cfg.shareChests !== false && !this.hunt.active && (this.play.is('server', 'companion') || Boolean(h.group) || Boolean(this.wantShare))
    return {
      sharing, share: h.chest('share', here, this.dim), borrow: h.chest('borrow', here, this.dim),
      room: h.room && h.room.dim === this.dim ? h.room : null, group: h.group, joined: Boolean(h.room || h.group || this.pendingRoom) || cfg.base === 'join',
      sign: household.signFor(this.kit().inv, bot.registry)
    }
  }

  // --------------------------------------------------------------------------------------------------------------
  // Prompts and commands
  // --------------------------------------------------------------------------------------------------------------

  /** What kind of player it is here (for the fixed part of the prompts: it hardly ever changes). */
  modeLines () { return modes.promptLines(this.play.mode, { owner: this.owners()[0] || 'your owner', play: this.cfg }) }

  /** What is going on in all this right now (state.playing). */
  promptLines () {
    return [this.hunt.line(), this.duel.line(), this.barter.line(), this.joint.line(), this.home.line(),
      ...(this.standing.list.length ? [`Promised for later: ${this.standing.lines(4).join('; ')}.`] : [])].filter(Boolean)
  }

  /** What matters when talking to this person. */
  notesFor (name) {
    const promised = this.standing.lines(4, name)
    return [this.hunt.line(), this.duel.line(), this.duel.recordLine(name), this.barter.line(), ...this.barter.notesFor(name), this.joint.line(), ...this.joint.notesFor(name), this.home.line(), promised.length ? `You promised ${name}: ${promised.map((l) => l.replace(/^[^:]+: /, '')).join('; ')}` : ''].filter(Boolean)
  }

  /** !play, !hunt, !duel, !share, !requests. Returns the answer, or null for a command it doesn't know. */
  command (cmd, rest, username) {
    const word = String(rest[0] || '').toLowerCase()
    switch (cmd) {
      case 'play': {
        if (!word) return `playing as: ${this.play.mode} (${modes.ABOUT[this.play.mode]}). modes: ${modes.MODES.join(', ')}`
        const r = this.play.set(word)
        if (!r.ok) return r.error
        this.agent.learning?.markDirty?.()
        if (r.mode === 'manhunt') { this.huntSet = false; return `manhunt it is. ${this.cfg.manhunt?.role === 'runner' ? 'hunted by' : 'target'}: ${manhunt.listOf(this.cfg.manhunt?.target).join(', ') || this.owners()[0] || 'nobody set (!hunt <player>)'}` }
        if (this.hunt.active) this.endHunt('off')
        return `ok, from now on: ${r.mode} (${r.about}).`
      }
      case 'hunt': {
        if (!word || word === 'status') return this.hunt.line() || `no hunt on. ${this.hunt.history.length ? `last one: ${manhunt.andList(this.hunt.history.at(-1).foes || [this.hunt.history.at(-1).target])}, ${this.hunt.history.at(-1).result}` : 'usage: hunt <player> [player...] [with <player>...] [minutes] | hunt you [minutes] (you run) | off'}`
        if (['off', 'stop', 'end', 'cancel'].includes(word)) { if (!this.hunt.active) return 'no hunt on.'; this.endHunt('off'); return 'hunt called off.' }
        const words = rest.map((x) => String(x).replace(/,$/, '')).filter((x) => x && !/^(?:and|,)$/i.test(x))
        const min = words.map(Number).find((n) => Number.isFinite(n))
        const people = words.filter((x) => !Number.isFinite(Number(x)))
        const k = people.findIndex((x) => /^with$/i.test(x))
        const runs = /^(?:you|yourself|bot)$/i.test(people[0]) || low(people[0]) === low(this.bot.username)
        const named = (list) => list.map((x) => (/^me$/i.test(x) ? username : x))
        const foes = named(runs ? [] : k < 0 ? people : people.slice(0, k))
        const team = named(k < 0 ? [] : people.slice(k + 1))
        if (runs) foes.push(...(team.length ? team.splice(0) : [username]))
        const away = [...foes, ...team].find((n) => !this.online(n))
        if (away) return `${away} isn't online.`
        const r = this.beginHunt(foes.map((n) => this.online(n)), { minutes: min, by: username, team, role: runs ? 'runner' : 'hunter' })
        return r.ok ? `${runs ? `running from ${foes.join(', ')}` : `hunting ${this.hunt.foes().join(', ')}${team.length ? ` with ${team.join(', ')}` : ''}`}, head start ${min ?? this.cfg.manhunt?.headStartMinutes ?? 10} min. "hunt off" ends it.` : r.error
      }
      case 'duel': {
        if (!word || word === 'score') return this.duel.active ? this.duel.score() : `no duel on. usage: duel <player> [first to] | off${this.duel.recordLine(username) ? `. ${this.duel.recordLine(username)}` : ''}`
        if (['off', 'stop', 'end', 'cancel'].includes(word)) { if (!this.duel.active) return 'no duel on.'; this.say(this.duel.over(Date.now(), 'off')); if (this.agent.executor?.current?.name === 'attackTarget') this.agent.executor.abort('duel called off'); return 'ok.' }
        const target = this.online(word === 'me' ? username : rest[0])
        if (!target) return `${rest[0]} isn't online.`
        const a = this.duelAnswer(target)
        if (a.no) return `no duel: ${a.no}.`
        const n = Number(rest[1]) || this.cfg.pvp?.firstTo || 3
        if (low(target) === low(username)) { this.challenged(target, { kind: 'challenge', firstTo: n }, false); return 'ok.' }
        this.say(this.duel.offer(target, { firstTo: n, until: this.untilFor(this.cfg.pvp?.until) }))
        return `asked ${target}.`
      }
      case 'share': {
        const use = word === 'borrow' ? 'borrow' : 'share'
        const c = this.home.chest(use, this.bot.entity.position, this.dim)
        this.agent.brain.queueAction({ name: c ? 'stockChest' : 'setUpChest', args: { use } }, `${username} wants a shared chest`)
        return c ? `putting what i can spare in the ${use === 'share' ? 'FREE' : 'BORROW'} chest.` : `setting up a ${use === 'share' ? 'FREE' : 'BORROW'} chest (needs a chest and a sign).`
      }
      case 'requests': case 'promises': {
        if (word === 'drop' || word === 'clear') {
          const id = Number(rest[1])
          if (Number.isFinite(id)) return this.standing.done(id, { drop: true }) ? 'dropped.' : 'no such number.'
          this.standing.list = []
          return 'dropped everything promised for later.'
        }
        return this.standing.list.length ? this.standing.list.slice(-6).map((e) => `#${e.id} ${this.standing.lines(1, e.from) && `${e.from}: ${e.req?.description || e.rest || e.said} (${standing.whenText(e.when, e.repeat)})`}`).join(' | ') : 'nothing promised for later.'
      }
      default: return null
    }
  }

  toJSON () { return { play: { mode: this.play.mode, base: this.baseMode }, hunt: this.hunt.toJSON(), duels: this.duel.toJSON(), household: this.home.toJSON(), standing: this.standing.toJSON(), barter: this.barter.toJSON(), joint: this.joint.toJSON() } }
}

/** The [ACCEPT] in a clickable message. */
function clickCommand (json) {
  const out = []
  const walk = (j) => {
    if (!j || typeof j !== 'object') return
    const c = j.clickEvent || j.click_event
    if (c && /run_command|suggest_command/.test(c.action)) out.push(String(c.value ?? c.command ?? ''))
    for (const k of ['extra', 'with']) if (Array.isArray(j[k])) j[k].forEach(walk)
  }
  walk(json)
  return out.find((c) => /accept|yes|join/i.test(c)) || null
}

module.exports = { Together, clickCommand }
