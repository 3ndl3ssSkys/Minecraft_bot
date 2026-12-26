'use strict'

/**
 * manhunt.js — hunting players after a head start (play.mode "manhunt"), alone or in a team, or being the one who runs.
 *
 * The rules players use: the runner gets a head start, the hunters come back as often as they die, the runner has one
 * life and wins by killing the dragon. Here:
 *
 *   headstart  the clock runs only while the target is in the world. Meanwhile it does what any hunter does with the
 *              time: gears up (its normal progression), and calls out the time left.
 *   hunting    goes after them until they die, it runs out of lives, they kill the dragon, or the time limit is up.
 *   over       says so, keeps the result, and goes back to its own life.
 *
 * In a team: it never raises a hand against the players on its side, whispers to them where it sees a runner, goes by
 * what they call out, takes on whoever is nearest or best known, and counts who is still running. As the runner it gets
 * away from where they started, plays for the dragon like anyone would, runs from hunters (or fights one it can beat),
 * and has one life. readTeams() reads the sides from a chat line, callout() what a teammate says about a runner.
 *
 * Finding them is honest: only what a player at the keyboard could know (leads()). Seeing them; where it last saw them
 * and which way they ran; what they said in chat; where they died and where they live, if it knows; a hunter's compass
 * when the server's plugin hands one out (which way, not how far); and the locator bar of 1.21.6 and newer (which way,
 * and roughly how far from the size of the dot; a crouching or invisible player, or one wearing a pumpkin or a mob
 * head, isn't on it: the server leaves them out). No position is ever read from the server that the game doesn't show.
 *
 * Hunt is the state machine (pure: it gets the time and a view, and gives back what to say and do); install() adds the
 * action `trackPlayer`. Tested in test/manhunt.test.js.
 */

const { materialRank } = require('./util')

const MIN = 60000
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const pick = (arr, rnd = Math.random) => arr[Math.floor(rnd() * arr.length)]
const low = (s) => String(s || '').toLowerCase().replace(/^[.*]/, '')
const andList = (names) => (names.length < 2 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** "Sam, Kim" or ['Sam', 'Kim'] → ['Sam', 'Kim'] */
const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;]| and /)).map((x) => String(x).trim()).filter(Boolean)

// ---------------------------------------------------------------------------------------------------------------
// The locator bar (1.21.6+) and the hunter's compass
// ---------------------------------------------------------------------------------------------------------------

/** What the locator bar shows of each player: which way, and how big the dot is. */
class Locator {
  constructor (bot = null) {
    this.points = new Map() // uuid -> waypoint
    if (bot) this.attach(bot)
  }

  attach (bot) {
    this.bot = bot
    bot._client?.on?.('tracked_waypoint', (p) => { try { this.on(p) } catch { /* a form it doesn't know */ } })
    bot._client?.on?.('respawn', () => this.points.clear())
  }

  on (packet) {
    const w = packet.waypoint || packet
    const id = String(w.uuid ?? w.id ?? '').toLowerCase()
    if (!id) return
    if (packet.operation === 'untrack' || packet.operation === 1) return void this.points.delete(id)
    this.points.set(id, { type: w.type, data: w.data, at: Date.now() })
  }

  /**
   * The dot of a player as the bar shows it from here: { x, z (a direction of length 1), band: 'near'|'mid'|'far',
   * level: 'up'|'down'|null }, or null. The exact spot the packet may carry stays in here.
   */
  read (uuid, me) {
    const w = this.points.get(String(uuid || '').toLowerCase())
    if (!w || !me) return null
    if (w.type === 'azimuth') {
      const a = Number(typeof w.data === 'object' ? w.data?.azimuth ?? w.data?.angle : w.data)
      return Number.isFinite(a) ? { x: -Math.sin(a), z: Math.cos(a), band: 'far', level: null } : null
    }
    const d = w.data || {}
    const at = w.type === 'chunk' ? { x: d.chunkX * 16 + 8, z: d.chunkZ * 16 + 8 } : { x: d.x, y: d.y, z: d.z }
    if (!Number.isFinite(at.x) || !Number.isFinite(at.z)) return null
    const dx = at.x - me.x
    const dz = at.z - me.z
    const dist = Math.hypot(dx, dz)
    // The dot has four sizes, between 128 and 332 blocks; an arrow shows when they're well above or below.
    const dy = Number.isFinite(at.y) ? at.y - me.y : 0
    if (dist < 1) return { x: 0, z: 0, band: 'near', level: Math.abs(dy) > 4 ? (dy > 0 ? 'up' : 'down') : null }
    return { x: dx / dist, z: dz / dist, band: dist < 128 ? 'near' : dist < 230 ? 'mid' : 'far', level: Math.abs(dy) > Math.max(8, dist * 0.6) ? (dy > 0 ? 'up' : 'down') : null }
  }
}

/**
 * Which way a carried compass points, when it is a hunter's compass: a plugin either ties it to a spot (lodestone
 * component) or moves the "spawn" it points at. → { x, z } of length 1, or null.
 * @param {{ items: Array, spawnMoves: Array<{ x, z, at }>, me: object, dim: string }} v
 */
function compassHeading ({ items = [], spawnMoves = [], me, dim = '', now = Date.now() }) {
  const compass = items.filter((i) => i && /^(compass|recovery_compass)$/.test(i.name))
  if (!compass.length || !me) return null
  const unit = (p) => { const d = Math.hypot(p.x - me.x, p.z - me.z); return d < 1 ? { x: 0, z: 0 } : { x: (p.x - me.x) / d, z: (p.z - me.z) / d } }
  for (const c of compass) {
    const comp = (c.components || []).find((x) => x.type === 'lodestone_tracker')?.data
    const g = comp?.globalPosition || comp?.target
    const p = g?.position || g?.pos || g?.location
    if (p && Number.isFinite(p.x) && (!g.dimensionName && !g.dimension || String(g.dimensionName || g.dimension).includes(String(dim).replace(/^minecraft:/, '')))) return unit(p)
  }
  // The world's spawn doesn't move. One that has moved three times in two minutes is a tracker.
  const recent = spawnMoves.filter((s) => now - s.at < 2 * MIN)
  return recent.length >= 3 ? unit(recent.at(-1)) : null
}

// ---------------------------------------------------------------------------------------------------------------
// Where to look
// ---------------------------------------------------------------------------------------------------------------

/**
 * Everything it has to go on, best first. Each: { how, pos? | dir?, at, sure, why }.
 * @param {object} v me, now, seen ({ pos, at, vel? }), locator, compass, said ({ x, z, at, label? }), base ({x,y,z}),
 *   told ({ x, z, at, by, label? }: a teammate said so), died ({ x, y, z, at }), spawn ({x,y,z}), searched ([{ x, z, at }])
 */
function leads (v) {
  const now = v.now ?? Date.now()
  const out = []
  const looked = (p) => (v.searched || []).some((s) => flat(s, p) < 20 && now - s.at < 4 * MIN)
  if (v.seen) {
    const age = now - v.seen.at
    // They kept going the way they were running: look a little further along it, up to 40 blocks.
    const t = Math.min(7, age / 1000)
    const pos = v.seen.vel ? { x: v.seen.pos.x + v.seen.vel.x * t, y: v.seen.pos.y, z: v.seen.pos.z + v.seen.vel.z * t } : v.seen.pos
    if (age < 10 * MIN && !looked(v.seen.pos)) out.push({ how: 'seen', pos, at: v.seen.at, sure: age < 8000 ? 1 : Math.max(0.35, 0.9 - age / (6 * MIN)), why: `you saw them ${age < 8000 ? 'just now' : `${Math.round(age / 1000)} s ago`}` })
  }
  if (v.told && now - v.told.at < 5 * MIN && !looked(v.told)) {
    const age = now - v.told.at
    out.push({ how: 'told', pos: v.told, at: v.told.at, sure: age < 20000 ? 0.88 : Math.max(0.3, 0.8 - age / (8 * MIN)), why: `${v.told.by} called it out${v.told.label ? ` (${v.told.label})` : ''}` })
  }
  if (v.locator) out.push({ how: 'locator', dir: v.locator, band: v.locator.band, level: v.locator.level, at: now, sure: v.locator.band === 'near' ? 0.85 : 0.75, why: 'the dot on the locator bar' })
  if (v.compass) out.push({ how: 'compass', dir: v.compass, at: now, sure: 0.8, why: 'your compass points that way' })
  if (v.said && now - v.said.at < 5 * MIN && !looked(v.said)) out.push({ how: 'said', pos: v.said, at: v.said.at, sure: 0.4, why: `they said so in chat${v.said.label ? ` (${v.said.label})` : ''}, true or not` })
  if (v.died && now - v.died.at < 5 * MIN && !looked(v.died)) out.push({ how: 'died', pos: v.died, at: v.died.at, sure: 0.45, why: 'they died there and will want their things back' })
  if (v.base && !looked(v.base)) out.push({ how: 'base', pos: v.base, at: 0, sure: 0.38, why: 'that is where they live' })
  if (v.spawn && !looked(v.spawn)) out.push({ how: 'spawn', pos: v.spawn, at: 0, sure: 0.2, why: 'they started out from there' })
  return out.sort((a, b) => b.sure - a.sure)
}

/** Places to try around a spot when they aren't there: a widening spiral (golden angle). */
function searchPoint (centre, n) {
  const a = n * 2.39996
  const r = 22 * Math.sqrt(n + 1)
  return { x: Math.round(centre.x + Math.cos(a) * r), z: Math.round(centre.z + Math.sin(a) * r) }
}

/** Ready to go after someone? Something to hit with and something to eat. */
function geared (inv = {}, worn = []) {
  const weapon = Math.max(-1, ...Object.keys(inv).filter((n) => inv[n] > 0 && /_(sword|axe|spear)$/.test(n)).map((n) => materialRank(n)))
  const food = Object.entries(inv).filter(([n]) => /^(cooked_|bread$|baked_potato|golden_carrot|apple|carrot|golden_apple|melon_slice|sweet_berries)/.test(n)).reduce((a, [, c]) => a + c, 0)
  const armour = worn.filter((n) => /_(helmet|chestplate|leggings|boots)$/.test(n || '')).length
  return { ok: weapon >= 1 && food >= 3, weapon, food, armour, missing: weapon < 1 ? 'a real weapon' : food < 3 ? 'food' : armour < 1 ? 'armor' : null }
}

// ---------------------------------------------------------------------------------------------------------------
// Teams, in chat
// ---------------------------------------------------------------------------------------------------------------

/**
 * Who hunts whom, from a line of plain English ("me and Kim vs you", "you and Alex hunt us", "help me hunt Sam", "can
 * we hunt you").
 * @param {{ speaker: string, bot: string[], names: string[] }} o names: who else is online
 * @returns {{ role: 'hunter'|'runner', foes: string[], team: string[], named: boolean }|null} role: what the bot is.
 *   named: the line says who; without it, it is just the speaker who wants to be hunted. null: it makes no sense to it.
 */
function readTeams (text, { speaker, bot = [], names = [] }) {
  const others = names.filter((n) => low(n) !== low(speaker))
  const people = [bot[0] || 'you', speaker, ...others] // <0> the bot, <1> who says it
  let t = ` ${String(text || '')} `
  const swap = (word, i) => { t = t.replace(new RegExp(`(?<![\\w.*])${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'gi'), `<${i}>`) }
  const words = [...bot.map((n) => [n, 0]), [speaker, 1], ...others.flatMap((n, k) => [[n, k + 2], [n.replace(/^[.*]/, ''), k + 2]])].filter(([w]) => w && String(w).length > 1).sort((a, b) => String(b[0]).length - String(a[0]).length)
  for (const [w, i] of words) swap(w, i)
  t = t.toLowerCase().replace(/\blet(?:'s| us)\b/g, 'lets').replace(/\b(?:you|yourself|the bot)\b/g, '<0>').replace(/\b(?:me|i|myself)\b/g, '<1>').replace(/\b(?:both of us|all of us|us|we)\b/g, '<w>').replace(/[,;]/g, ' , ').replace(/\s+/g, ' ')
  const P = '<(?:\\d+|w)>'
  const L = `${P}(?:(?: ,)?(?: and| &| plus)? ${P})*`
  const F = '(?: (?:will|can|could|should|would|want to|try to|get to|going to|are|is|be|am|go|to|both|all|start|like to))*'
  const hunters = new Set()
  const runners = new Set()
  const add = (set, list) => { for (const m of String(list || '').matchAll(/<(\d+|w)>/g)) (m[1] === 'w' ? [1, ...others.map((_, k) => k + 2)] : [Number(m[1])]).forEach((x) => set.add(x)) }
  const each = (re, fn) => { for (const m of t.matchAll(new RegExp(re, 'g'))) fn(m) }
  each(`(${L})${F} hunt(?:s|ing)?(?: down)? (${L})`, (m) => { add(hunters, m[1]); add(runners, m[2]) })
  each(`(?:man ?)?hunt(?:ing)? (${L})`, (m) => add(runners, m[1]))
  each(`(${L})${F} (?:hunts?|hunting|(?:the )?hunters?)\\b(?! ${P})`, (m) => add(hunters, m[1]))
  each(`(${L})${F} (?:runs?|running|(?:the )?runners?|(?:the )?speed ?runners?)\\b`, (m) => add(runners, m[1]))
  const vs = t.match(new RegExp(`(${L}) (?:vs|versus|v|against) (${L})`))
  if (vs && !runners.size) {
    const a = new Set(); const b = new Set()
    add(a, vs[1]); add(b, vs[2])
    if (!a.has(0) && !b.has(0)) return null
    for (const x of a.has(0) ? a : b) hunters.add(x)
    for (const x of a.has(0) ? b : a) runners.add(x)
  }
  if (runners.size) { const w = t.match(new RegExp(`hunt(?:ing)? (?:down )?${L}.* with (${L})`)); if (w) add(hunters, w[1]) }
  if (runners.size && /\blets (?:go )?hunt\b/.test(t)) hunters.add(1)
  const named = runners.size > 0 || hunters.size > 0
  const role = runners.has(0) && !hunters.has(0) ? 'runner' : 'hunter'
  const [mine, theirs] = role === 'runner' ? [runners, hunters] : [hunters, runners]
  const foes = [...theirs].filter((x) => x !== 0 && !(role === 'hunter' && mine.has(x) && x !== 1))
  if (foes.includes(1) && mine.has(1)) return null // on both sides: no telling
  if (!foes.length) { if (mine.has(1)) return null; foes.push(1) }
  return { role, foes: foes.map((x) => people[x]), team: [...mine].filter((x) => x !== 0 && !foes.includes(x)).map((x) => people[x]), named }
}

const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }
/**
 * What a teammate's line says about where a runner is: { who (null: whoever it's about), here: true | dir: { x, z } |
 * place: 'the rest of the line, for whereabouts.answer' }, or null.
 */
function callout (text, runners = []) {
  const t = ` ${String(text || '').toLowerCase()} `
  if (/^ (?:where|who|did|do|does|is|are|have|has|can|should|what|which|any)\b/.test(t) || /\b(?:not|lost|gone|no idea|cannot|did not)\b/.test(t)) return null
  const who = runners.find((n) => new RegExp(`(?<![\\w.*])[.*]?${low(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`).test(t)) || null
  const about = who || /\b(?:he|she|they|him|her|them|one of them|the runners?|target|the other one)\b/.test(t)
  if (!about) return null
  const d = t.match(/\b(?:going|went|heading|headed|running|ran|run|go|fleeing|moving|swimming|to the)\b.*?\b(north|south)?[ -]?(east|west)?\b(?= |$)/) && t.match(/\b(north|south)[ -]?(east|west)\b|\b(north|south|east|west)\b/)
  if (d) {
    const v = [d[1], d[2], d[3]].filter(Boolean).map((x) => DIRS[x]).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0])
    const l = Math.hypot(...v) || 1
    return { who, dir: { x: v[0] / l, z: v[1] / l } }
  }
  if (/-?\d+[ ,/]+(?:-?\d+[ ,/]+)?-?\d+/.test(t) || /\b(?:at|by|near|in|over|inside|around|behind|under|on top of) (?:the|a|my|your|our|their|his|her|spawn|\w+'s)\b/.test(t)) return { who, place: t.trim() }
  if (/\b(?:over here|right here|here|on me|near me|by me|with me|next to me|behind me|chasing me|after me)\b/.test(t) || /\b(?:found|spotted|see|seeing|got eyes on|fighting|on|chasing)\b/.test(t)) return { who, here: true }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// The hunt itself
// ---------------------------------------------------------------------------------------------------------------

const LINES = {
  start: (t, m) => (m > 0 ? [`manhunt time. ${t}, you get ${m} min. run`, `ok ${t}, ${m} minutes head start. use them`, `${m} min head start for ${t}, then im coming`] : [`manhunt time. ${t}, run`]),
  left: (t, s) => (s >= 60 ? [`${Math.round(s / 60)} min left ${t}`, `${Math.round(s / 60)} more minutes`] : [`${s} seconds`]),
  go: () => ['times up. coming for you', 'ok here i come', 'ready or not'],
  caught: (all) => (all ? ['thats all of you. gg', 'got everyone, gg'] : ['got you. gg', 'gg, that was a good run', 'and thats the manhunt. gg']),
  down: (t, n) => [`${t} is down, ${n} to go`, `one down. ${n} left`],
  outOfLives: () => ['ok that was my last life. you win, gg', 'gg you got me, im out'],
  outTeam: (mates) => [`thats my last life, im out. ${mates}, finish it`, `im out. up to you ${mates}`],
  dragon: () => ['no way you killed the dragon. gg you win', 'gg, dragon down. you win'],
  time: () => ['times up, you made it. gg'],
  off: () => ['ok manhunts off', 'alright, calling the hunt off'],
  back: (n) => (Number.isFinite(n) ? [`${n} ${n === 1 ? 'life' : 'lives'} left, still coming`] : ['back. still coming for you', 'that wont stop me'])
}
// The same, when it is the one who runs.
const RUN_LINES = {
  start: (t, m) => (m > 0 ? [`ok im running. ${m} min head start for me, then come get me`, `bet. give me ${m} min then try and find me`] : ['ok im gone', 'bet. catch me then']),
  go: () => ['times up, come find me', 'ok clocks up. good luck'],
  caught: () => ['gg you got me', 'ahh gg. that was fun'],
  dragon: () => ['dragon down. i win, gg', 'thats the dragon. gg'],
  time: () => ['times up and im still here. gg'],
  gaveUp: () => ['gg, good hunt', 'gg, that was close a few times'],
  off: () => ['ok manhunts off', 'alright, no more hunt']
}

class Hunt {
  /** @param {object} data saved state */
  constructor (data = {}, { rnd = Math.random } = {}) {
    this.rnd = rnd
    this.current = data.current || null
    const c = this.current
    if (c && !c.foes) Object.assign(c, { role: 'hunter', foes: [{ name: c.target, down: false }], team: [] }) // saved before there were teams
    this.history = data.history || [] // { role, target, foes, team, result, minutes, deaths, at }
    this.tracks = new Map() // runner (lower) -> { last: { pos, at, vel }, searched, spin, told }
  }

  get phase () { return this.current?.phase || null }
  get active () { return this.phase === 'headstart' || this.phase === 'hunting' }
  get runs () { return Boolean(this.active && this.current.role === 'runner') }
  /** The other side, still in it. */
  foes () { return this.active ? this.current.foes.filter((f) => !f.down).map((f) => f.name) : [] }
  team () { return this.active ? this.current.team : [] }
  /** On the other side and still in it: who it hunts, or who hunts it. */
  isTarget (name) { return Boolean(name && this.foes().some((n) => low(n) === low(name))) }
  isMate (name) { return Boolean(name && this.team().some((n) => low(n) === low(name))) }

  /** What it has seen of a runner: where last, and where it has looked since. */
  track (name = this.current?.target) {
    const k = low(name)
    if (!this.tracks.has(k)) this.tracks.set(k, { last: null, searched: [], spin: 0, told: null })
    return this.tracks.get(k)
  }

  get last () { return this.current ? this.track().last : null }

  /** @param {string|string[]} foes who it hunts (or, as the runner, who hunts it) */
  start (foes, { minutes = 10, lives = 0, limit = 0, by = '', team = [], role = 'hunter', now = Date.now() } = {}) {
    const names = listOf(foes)
    this.current = {
      role, target: names[0], foes: names.map((name) => ({ name, down: false })), team: listOf(team), phase: 'headstart', headMs: Math.max(0, minutes) * MIN, ranMs: 0, lastTick: now, called: [],
      lives: Math.max(0, lives), deaths: 0, limitMs: Math.max(0, limit) * MIN, huntedMs: 0, startedAt: now, by, gearSince: 0, focusAt: now
    }
    this.tracks.clear()
    return [pick((role === 'runner' ? RUN_LINES : LINES).start(andList(names), minutes), this.rnd)]
  }

  /** The runner it goes after now, when there are several. */
  focus (name, now = Date.now()) {
    const f = this.current?.foes.find((x) => low(x.name) === low(name) && !x.down)
    if (!f || f.name === this.current.target) return false
    this.current.target = f.name
    this.current.focusAt = now
    return true
  }

  /**
   * Time passes. @param {{ now, online: boolean }} v online: is the other side there → lines to say (usually none).
   */
  tick ({ now = Date.now(), online = true } = {}) {
    const c = this.current
    if (!this.active) return []
    const dt = Math.min(5000, Math.max(0, now - c.lastTick)) // a restart or a lag spike isn't head start
    c.lastTick = now
    if (!online) return []
    const out = []
    if (c.phase === 'headstart') {
      c.ranMs += dt
      const left = Math.ceil((c.headMs - c.ranMs) / 1000)
      if (left <= 0) {
        c.phase = 'hunting'
        c.gearSince = now
        return [pick((this.runs ? RUN_LINES : LINES).go(), this.rnd)]
      }
      if (this.runs) return [] // they can count for themselves
      const half = Math.round(c.headMs / 2000)
      const marks = [Math.abs(half - 60) > 20 && half > 25 ? half : 0, 60, 10].filter((s) => s && s * 1000 < c.headMs - 5000) // no two of them back to back
      for (const m of marks) if (left <= m && left > m - 6 && !c.called.includes(m)) { c.called.push(m); out.push(pick(LINES.left(andList(this.foes()), m), this.rnd)); break }
      return out
    }
    c.huntedMs += dt
    if (c.limitMs && c.huntedMs >= c.limitMs) return this.end('time', now)
    return out
  }

  /** It is over: 'caught' | 'outOfLives' | 'dragon' | 'time' | 'gaveUp' | 'off'. */
  end (result, now = Date.now()) {
    const c = this.current
    if (!this.active) return []
    const set = this.runs ? RUN_LINES : LINES
    const names = c.foes.map((f) => f.name)
    const line = result === 'outOfLives' && c.team.length ? LINES.outTeam(andList(c.team)) : (set[result] || set.off)(names.length > 1)
    c.phase = 'over'
    c.result = result
    this.history.push({ role: c.role, target: names[0], foes: names, team: c.team, result, minutes: Math.round((c.ranMs + c.huntedMs) / MIN), deaths: c.deaths, at: now })
    if (this.history.length > 20) this.history.shift()
    this.current = null
    return [pick(line, this.rnd)]
  }

  /** One of the other side died, whoever did it. A runner is out (in the head start it only costs them time); hunters come back. */
  onTargetDeath (name = this.current?.target, now = Date.now()) {
    return this.phase === 'hunting' && !this.runs ? this.out(name, now) : []
  }

  /** One of the other side is out of it (dead, or gave up). */
  out (name, now = Date.now()) {
    const f = this.current?.foes.find((x) => low(x.name) === low(name) && !x.down)
    if (!f) return []
    f.down = true
    const left = this.foes()
    if (!left.length) return this.end(this.runs ? 'gaveUp' : 'caught', now)
    if (low(this.current.target) === low(name)) { this.current.target = left[0]; this.current.focusAt = 0 }
    return this.runs ? [] : [pick(LINES.down(f.name, left.length), this.rnd)]
  }

  onOwnDeath (now = Date.now()) {
    const c = this.current
    if (!this.active) return []
    c.deaths++
    c.gearSince = now
    if (this.runs) return c.phase === 'hunting' ? this.end('caught', now) : []
    if (c.phase === 'hunting' && c.lives > 0 && c.deaths >= c.lives) return this.end('outOfLives', now)
    return c.phase === 'hunting' ? [pick(LINES.back(c.lives ? c.lives - c.deaths : NaN), this.rnd)] : []
  }

  /** @param {string} by who did it, @param {string} me the bot's own name */
  onDragonKilled (by, me = '', now = Date.now()) {
    if (!this.active) return []
    const runners = this.runs ? [me, ...this.team()] : this.current.foes.map((f) => f.name)
    return !by || runners.some((n) => low(n) === low(by)) ? this.end('dragon', now) : []
  }

  /** It has one of them in sight. Returns true when that is news: the first time, or after losing them for a while. */
  sighted (pos, now = Date.now(), name = this.current?.target) {
    const t = this.track(name)
    const p = { x: pos.x, y: pos.y, z: pos.z }
    const news = !t.last || now - t.last.at > 15000
    let vel = null
    if (t.last && now - t.last.at < 1500 && now > t.last.at) {
      const dt = (now - t.last.at) / 1000
      vel = { x: (p.x - t.last.pos.x) / dt, z: (p.z - t.last.pos.z) / dt }
      if (Math.hypot(vel.x, vel.z) > 12) vel = null // a teleport, not a run
    }
    t.last = { pos: p, at: now, vel: vel || t.last?.vel || null }
    t.searched = []
    t.spin = 0
    return news
  }

  /**
   * What the hunter does now, or null when its ordinary life is what serves the hunt (gearing up).
   * @param {{ now, visible: { id, distance }|null, inv, worn, health, food }} v
   */
  move (v) {
    const c = this.current
    if (this.phase !== 'hunting') return null
    const now = v.now ?? Date.now()
    if (v.visible && v.visible.distance <= 28 && v.health > 6) return { name: 'attackTarget', args: { entityId: v.visible.id, maxSeconds: 60, hunt: true, until: 'death' }, why: `There's ${c.target}. Going in.` }
    // Empty hands lose a hunt: a few minutes to get a weapon and food, at the start and after every death.
    const kit = geared(v.inv, v.worn)
    if (!kit.ok && now - c.gearSince < 5 * MIN && !v.visible) return null
    if (v.health <= 10 && v.food > 0 && !v.visible) return null // eat and heal first, its reflexes and habits see to that
    return { name: 'trackPlayer', args: { playerName: c.target }, why: `Tracking ${c.target}.` }
  }

  /**
   * What the runner does now, or null when nobody is near: then its ordinary progress is how it wins.
   * @param {{ now, me, start, hunters: { id, name, distance }[] (in sight), hit: boolean (one just hit it), beats: (id) => boolean, health, failed: boolean }} v
   *   start: where the hunt began, failed: the last walk off went nowhere
   */
  flight (v) {
    const c = this.current
    const now = v.now ?? Date.now()
    const near = v.hunters.filter((h) => h.distance <= 32).sort((a, b) => a.distance - b.distance)
    if (near.length && (c.phase === 'hunting' || v.hit)) {
      const h = near[0]
      const close = near.filter((x) => x.distance <= 16)
      if (close.length === 1 && (h.distance <= 7 || v.hit) && v.health >= 10 && v.beats(h.id)) return { name: 'attackTarget', args: { entityId: h.id, maxSeconds: 30, hunt: true, until: 'death' }, why: `${h.name} is on their own and I can take them.` }
      c.fledAt = now
      return { name: 'retreat', args: { entityId: h.id, distance: 45 }, why: `${h.name} is right there. Run.` }
    }
    // Away from where they all started, by the time they come looking (or as soon as it has shaken someone off).
    if (!v.start) return null
    const d = flat(v.me, v.start)
    const due = c.phase === 'headstart' ? c.ranMs > c.headMs * 0.5 : c.huntedMs < 4 * MIN || now - (c.fledAt || 0) < 40000
    if (!due || d > 220) return null
    if (v.failed || !c.heading) {
      const all = ['north', 'east', 'south', 'west']
      const dx = v.me.x - v.start.x
      const dz = v.me.z - v.start.z
      c.heading = c.heading ? all[(all.indexOf(c.heading) + 1) % 4] : d > 24 ? (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : dz > 0 ? 'south' : 'north') : all[Math.floor(this.rnd() * 4)]
    }
    return { name: 'explore', args: { distance: 48, direction: c.heading }, why: 'Getting far away from where they start.' }
  }

  /** For the prompt and "!hunt". */
  line (now = Date.now()) {
    const c = this.current
    if (!this.active) return ''
    const foes = andList(this.foes())
    const out = c.foes.filter((f) => f.down).map((f) => f.name)
    const mates = c.team.length ? ` On your side: ${andList(c.team)}.` : ''
    if (this.runs) {
      const won = 'You win by killing the ender dragon, and lose if you die. Never say where you are or where you are going'
      if (c.phase === 'headstart') return `Manhunt: ${foes} will hunt you in ${Math.max(1, Math.ceil((c.headMs - c.ranMs) / MIN))} min.${mates} Get tools and food, and get far away. ${won}.`
      return `Manhunt: ${foes} ${c.foes.length > 1 ? 'are' : 'is'} hunting you (${Math.round(c.huntedMs / MIN)} min in).${mates} ${won}.`
    }
    if (c.phase === 'headstart') return `Manhunt: ${foes} ${this.foes().length > 1 ? 'have' : 'has'} ${Math.max(1, Math.ceil((c.headMs - c.ranMs) / MIN))} min of head start left.${mates} Use the time: weapon, armor, food, a bow or a shield.`
    return `Manhunt: you are hunting ${foes} (${Math.round(c.huntedMs / MIN)} min in${c.lives ? `, ${Math.max(0, c.lives - c.deaths)} of ${c.lives} lives left` : `, died ${c.deaths}x`}).${out.length ? ` Already out: ${andList(out)}.` : ''}${mates}${this.foes().length > 1 ? ` You are after ${c.target} now.` : ''}${this.last ? ` Last seen ${Math.round((now - this.last.at) / 1000)} s ago.` : ''}`
  }

  toJSON () { return { current: this.current, history: this.history } }
}

// ---------------------------------------------------------------------------------------------------------------
// The action
// ---------------------------------------------------------------------------------------------------------------

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted } = h

  ACTIONS.trackPlayer = {
    description: 'Go looking for a player who isn\'t in sight, from what you have to go on: where you last saw them and which way they went, what they said, the locator bar, a tracking compass, their base.',
    params: { playerName: 'string' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const trail = ctx.trail?.(name)
      if (!trail) throw new ActionError('UNKNOWN_PLAYER', `You have nothing to go on about ${name}.`)
      const me = () => bot.entity.position
      const inSight = () => { const e = trail.visible(); return e && e.position.distanceTo(me()) <= 26 ? e : null }
      const until = Date.now() + 75000
      let went = null
      const left = () => trail.online?.() === false
      for (let leg = 0; leg < 8 && Date.now() < until; leg++) {
        throwIfAborted(ctx)
        if (left()) throw new ActionError('LEFT', `${name} isn't on the server any more.`)
        if (inSight()) return `Found ${name}, ${Math.round(inSight().position.distanceTo(me()))} blocks away.`
        const list = trail.leads()
        const lead = list[0]
        let goal
        let there = null
        if (lead?.dir) {
          // Which way, not how far: a leg that way, shorter when they are close.
          const step = lead.band === 'near' ? 24 : 40
          if (!lead.dir.x && !lead.dir.z) { // right above or below
            const y = me().y + (lead.level === 'down' ? -10 : lead.level === 'up' ? 10 : 0)
            goal = new goals.GoalNear(me().x, y, me().z, 3)
          } else goal = new goals.GoalNearXZ(Math.round(me().x + lead.dir.x * step), Math.round(me().z + lead.dir.z * step), 4)
        } else if (lead) {
          there = lead.pos
          const d = flat(me(), there)
          const k = d > 48 ? 48 / d : 1
          const x = Math.round(me().x + (there.x - me().x) * k)
          const z = Math.round(me().z + (there.z - me().z) * k)
          goal = k === 1 && Number.isFinite(there.y) ? new goals.GoalNear(there.x, there.y, there.z, 3) : new goals.GoalNearXZ(x, z, 3)
        } else {
          // Nothing left to go on: search outward from the last place that made sense.
          const p = trail.spiral()
          goal = new goals.GoalNearXZ(p.x, p.z, 4)
        }
        if (lead && lead.how !== went) { ctx.log?.info?.(`Tracking ${name}: ${lead.why}`); went = lead.how }
        // Stop the moment they come into view.
        const stop = new AbortController()
        const watch = setInterval(() => { if (inSight() || left()) stop.abort('in sight') }, 200)
        try {
          await gotoGoal({ ...ctx, signal: AbortSignal.any([ctx.signal, stop.signal]) }, goal, { timeoutMs: 25000, label: `${name}'s trail` })
        } catch (err) {
          if (ctx.signal.aborted) throw err
          if (!stop.signal.aborted && there) trail.nothing(there) // no way there: try something else
          if (!stop.signal.aborted && !there) await sleep(300)
        } finally { clearInterval(watch) }
        if (inSight() || left()) continue
        if (there && flat(me(), there) < 8) {
          // A look round before it writes the place off.
          for (const turn of [Math.PI / 2, Math.PI, -Math.PI / 2]) {
            if (inSight()) break
            await bot.look(bot.entity.yaw + turn, 0, false).catch(() => {})
            await sleep(250)
            throwIfAborted(ctx)
          }
          if (!inSight()) trail.nothing(there)
        }
      }
      const e = inSight()
      return e ? `Found ${name}, ${Math.round(e.position.distanceTo(me()))} blocks away.` : `Still on ${name}'s trail, not in sight yet.`
    }
  }
  SHORT.trackPlayer = 'go looking for a player who is out of sight, from what you know'
}

module.exports = { Hunt, Locator, compassHeading, leads, searchPoint, geared, readTeams, callout, listOf, andList, install }
