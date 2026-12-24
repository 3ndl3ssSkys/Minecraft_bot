'use strict'

/**
 * manhunt.js — hunting one player, after a head start (play.mode "manhunt").
 *
 * The rules players use: the runner gets a head start, the hunters come back as often as they die, the runner has one
 * life and wins by killing the dragon. Here:
 *
 *   headstart  the clock runs only while the target is in the world. Meanwhile it does what any hunter does with the
 *              time: gears up (its normal progression), and calls out the time left.
 *   hunting    goes after them until they die, it runs out of lives, they kill the dragon, or the time limit is up.
 *   over       says so, keeps the result, and goes back to its own life.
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
 *   died ({ x, y, z, at }), spawn ({x,y,z}), searched ([{ x, z, at }])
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
// The hunt itself
// ---------------------------------------------------------------------------------------------------------------

const LINES = {
  start: (t, m) => (m > 0 ? [`manhunt time. ${t}, you get ${m} min. run`, `ok ${t}, ${m} minutes head start. use them`, `${m} min head start for ${t}, then im coming`] : [`manhunt time. ${t}, run`]),
  left: (t, s) => (s >= 60 ? [`${Math.round(s / 60)} min left ${t}`, `${Math.round(s / 60)} more minutes`] : [`${s} seconds`]),
  go: () => ['times up. coming for you', 'ok here i come', 'ready or not'],
  caught: () => ['got you. gg', 'gg, that was a good run', 'and thats the manhunt. gg'],
  outOfLives: () => ['ok that was my last life. you win, gg', 'gg you got me, im out'],
  dragon: () => ['no way you killed the dragon. gg you win', 'gg, dragon down. you win'],
  time: () => ['times up, you made it. gg'],
  off: () => ['ok manhunts off', 'alright, calling the hunt off'],
  back: (n) => (Number.isFinite(n) ? [`${n} ${n === 1 ? 'life' : 'lives'} left, still coming`] : ['back. still coming for you', 'that wont stop me'])
}

class Hunt {
  /** @param {object} data saved state */
  constructor (data = {}, { rnd = Math.random } = {}) {
    this.rnd = rnd
    this.current = data.current || null
    this.history = data.history || [] // { target, result, minutes, deaths, at }
    this.last = null // where it last saw them: { pos, at, vel }
    this.searched = []
    this.spin = 0
  }

  get phase () { return this.current?.phase || null }
  get active () { return this.phase === 'headstart' || this.phase === 'hunting' }
  isTarget (name) { return Boolean(this.active && name && this.current.target.toLowerCase() === String(name).toLowerCase()) }

  start (target, { minutes = 10, lives = 0, limit = 0, by = '', now = Date.now() } = {}) {
    this.current = { target, phase: 'headstart', headMs: Math.max(0, minutes) * MIN, ranMs: 0, lastTick: now, called: [], lives: Math.max(0, lives), deaths: 0, limitMs: Math.max(0, limit) * MIN, huntedMs: 0, startedAt: now, by, gearSince: 0 }
    this.last = null
    this.searched = []
    return [pick(LINES.start(target, minutes), this.rnd)]
  }

  /**
   * Time passes. @param {{ now, online: boolean }} v → lines to say (usually none).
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
        return [pick(LINES.go(), this.rnd)]
      }
      const half = Math.round(c.headMs / 2000)
      const marks = [Math.abs(half - 60) > 20 && half > 25 ? half : 0, 60, 10].filter((s) => s && s * 1000 < c.headMs - 5000) // no two of them back to back
      for (const m of marks) if (left <= m && left > m - 6 && !c.called.includes(m)) { c.called.push(m); out.push(pick(LINES.left(c.target, m), this.rnd)); break }
      return out
    }
    c.huntedMs += dt
    if (c.limitMs && c.huntedMs >= c.limitMs) return this.end('time', now)
    return out
  }

  /** It is over: 'caught' | 'outOfLives' | 'dragon' | 'time' | 'off'. */
  end (result, now = Date.now()) {
    const c = this.current
    if (!this.active) return []
    c.phase = 'over'
    c.result = result
    this.history.push({ target: c.target, result, minutes: Math.round((c.ranMs + c.huntedMs) / MIN), deaths: c.deaths, at: now })
    if (this.history.length > 20) this.history.shift()
    this.current = null
    return [pick(LINES[result]?.() || LINES.off(), this.rnd)]
  }

  /** The target died (whoever did it). During the head start it only costs them time. */
  onTargetDeath (now = Date.now()) {
    if (this.phase === 'hunting') return this.end('caught', now)
    return []
  }

  onOwnDeath (now = Date.now()) {
    const c = this.current
    if (!this.active) return []
    c.deaths++
    c.gearSince = now
    if (c.phase === 'hunting' && c.lives > 0 && c.deaths >= c.lives) return this.end('outOfLives', now)
    return c.phase === 'hunting' ? [pick(LINES.back(c.lives ? c.lives - c.deaths : NaN), this.rnd)] : []
  }

  onDragonKilled (by, now = Date.now()) { return this.active && (!by || this.isTarget(by)) ? this.end('dragon', now) : [] }

  /** It has them in sight. */
  sighted (pos, now = Date.now()) {
    const p = { x: pos.x, y: pos.y, z: pos.z }
    let vel = null
    if (this.last && now - this.last.at < 1500 && now > this.last.at) {
      const dt = (now - this.last.at) / 1000
      vel = { x: (p.x - this.last.pos.x) / dt, z: (p.z - this.last.pos.z) / dt }
      if (Math.hypot(vel.x, vel.z) > 12) vel = null // a teleport, not a run
    }
    this.last = { pos: p, at: now, vel: vel || this.last?.vel || null }
    this.searched = []
    this.spin = 0
  }

  /** It went to look there and they weren't. */
  nothingAt (pos, now = Date.now()) {
    this.searched.push({ x: pos.x, z: pos.z, at: now })
    if (this.searched.length > 24) this.searched.shift()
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

  /** For the prompt and "!hunt". */
  line (now = Date.now()) {
    const c = this.current
    if (!this.active) return ''
    if (c.phase === 'headstart') return `Manhunt: ${c.target} has ${Math.max(1, Math.ceil((c.headMs - c.ranMs) / MIN))} min of head start left. Use the time: weapon, armor, food, a bow or a shield.`
    return `Manhunt: you are hunting ${c.target} (${Math.round(c.huntedMs / MIN)} min in${c.lives ? `, ${Math.max(0, c.lives - c.deaths)} of ${c.lives} lives left` : `, died ${c.deaths}x`}).${this.last ? ` Last seen ${Math.round((now - this.last.at) / 1000)} s ago.` : ''}`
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

module.exports = { Hunt, Locator, compassHeading, leads, searchPoint, geared, install }
