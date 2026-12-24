'use strict'

/**
 * duel.js — duels with rounds and a score, for its owner and friends (play.mode "pvp", or whenever one of them asks).
 *
 * On a plain server it runs the match itself: agree on the rules, line up, "3 2 1 go", fight the round, keep the score,
 * heal up, next round, gg. A round ends at 3 hearts ("low", so nobody drops their things) or at death.
 *
 * On a server with a duels plugin (/duel exists: PvP+, MCRPVP, PVP Tiers, Practice cores and the like) the plugin runs
 * the match: it sends or accepts the request, picks the kit in the menu, waits for the countdown and fights.
 *
 * Public PvP networks are another matter. MCPVP's rules, for one, ban automated clients and macros and its anticheat
 * bans by itself: the bot has no place in a public queue there, and this says so instead of queueing (noBots). Use it
 * on your own server or a friend's, where the people it fights know what it is.
 *
 * Duel is the state machine (pure: time and events in, words and the next move out); install() adds the action
 * `faceOff`. Tested in test/duel.test.js.
 */

const pick = (arr, rnd = Math.random) => arr[Math.floor(rnd() * arr.length)]
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 }

// Networks whose rules forbid automated clients (mcpvp.club/rules). Not a full list: ask before taking it anywhere public.
const NO_BOTS = /(^|\.)mcpvp\.(club|com|net)$/i
const noBots = (host) => NO_BOTS.test(String(host || '').trim())

/** Is a (plain English) line about a duel? → { kind, firstTo?, until? } or null. */
function read (text) {
  const t = String(text || '').toLowerCase().replace(/[’`]/g, "'").trim()
  if (!t || t.length > 140) return null
  const n = (m) => (m ? Number(m) || NUM[m] || null : null)
  const best = t.match(/\b(?:best (?:of|out of)|bo) ?(\d+|three|five|seven)\b/)
  const first = t.match(/\bfirst to (\d+|one|two|three|four|five|six|seven|ten)\b|\bft ?(\d+)\b/)
  const firstTo = best ? Math.floor(n(best[1]) / 2) + 1 : first ? n(first[1] || first[2]) : null
  const until = /\bto the death\b|\btill? (?:one of us )?(?:dies|death)\b|\bfull (?:fight|kill)\b/.test(t) ? 'death' : /\b(?:first blood|do not kill|no (?:killing|death|deaths)|(?:3|three) hearts|friendly)\b/.test(t) ? 'low' : null
  const extra = { ...(firstTo ? { firstTo: Math.min(20, firstTo) } : {}), ...(until ? { until } : {}) }
  if (/\b(?:rematch|run it back|again\?|one more|go again|another round|another one)\b/.test(t)) return { kind: 'rematch', ...extra }
  if (/\b(?:(?:what is|whats) the score|score\??)\s*$/.test(t)) return { kind: 'score' }
  if (/\b(?:i (?:give up|forfeit|surrender|quit|am done)|stop the duel|no more duels?|end the duel|call it (?:here|off)|enough (?:duels|fighting)|i am out)\b/.test(t)) return { kind: 'stop' }
  if (/\b(?:1 ?v ?1|one v one|duel|spar|pvp)\b/.test(t) && !/\b(?:do not|don'?t|can'?t|never|no|not|stop|hate|yesterday|earlier|last|saw|watch(?:ed|ing)?|won|lost|video|server|good|bad|better|best(?! of)|worst|trash|like|love|how|what|who|why|when)\b.{0,16}\b(?:1 ?v ?1|duel|spar|pvp)\b(?! me)/.test(t) &&
      (/\b(?:me|you|we|us|want|let'?s|wanna|fight|come|can|ready|now|quick|rq|time|someone|bot)\b/.test(t) || extra.firstTo || /^(?:1 ?v ?1|duel|spar|pvp)(?: (?:me|right now|now|real quick|time|bro|noob|you|us|again|then))*\W*$/.test(t))) return { kind: 'challenge', ...extra }
  if (/^(?:fight me|come fight|let'?s fight|catch these hands|square up|throw hands)\b/.test(t)) return { kind: 'challenge', ...extra }
  if (/^(?:ready|i am ready|yes|yeah|ok|sure|alright|go|let'?s go|come on|start|r|rdy|good|bring it|do it|next(?: round)?|again)\b.{0,14}$/.test(t)) return { kind: 'ready', ...extra }
  if (/^(?:no|not now|never ?mind|wait|hold on|one sec|give me a (?:sec|minute|moment)|let me (?:heal|eat|get))\b/.test(t)) return { kind: /^(?:wait|hold|one|give|let)/.test(t) ? 'wait' : 'no' }
  if (extra.firstTo || extra.until) return { kind: 'rules', ...extra }
  return null
}

const SAY = {
  offer: (o, n) => [`${o} 1v1? first to ${n}`, `${o} duel me. first to ${n}`, `yo ${o}, 1v1 first to ${n}?`],
  accept: (n, u) => [`bet. first to ${n}${u === 'low' ? ', we stop at 3 hearts' : ', to the death'}`, `ok first to ${n}${u === 'low' ? ', stop at 3 hearts so nobody loses stuff' : ', to the death'}`],
  won: (a, b) => [`${a}-${b}. heal up, say ready`, `thats mine. ${a}-${b}, say when`, `${a}-${b} me. tell me when youre ready`],
  lost: (a, b) => [`nice. ${a}-${b}, one sec healing`, `ok ${a}-${b} you. say ready`, `good one, ${a}-${b}`],
  matchWon: (a, b) => [`gg ${a}-${b}`, `ggs, ${a}-${b}. good fights`, `gg ${a}-${b}, rematch?`],
  matchLost: (a, b) => [`gg ${b}-${a}, you got me`, `ggs ${b}-${a}. rematch?`, `gg, well played. ${b}-${a}`],
  off: (a, b) => (a || b ? [`alright, ending it at ${a}-${b}. gg`] : ['alright, another time']),
  void: () => ['doesnt count, again', 'ok that round doesnt count']
}

class Duel {
  constructor (data = {}, { rnd = Math.random } = {}) {
    this.rnd = rnd
    this.record = data.record || {} // name (lower case) -> { name, won, lost, at }
    this.current = null // { opp, state: asked|lineup|round|rest, firstTo, until, me, them, round, ... }
    this.lastOver = null
  }

  get active () { return Boolean(this.current) }
  get state () { return this.current?.state || null }
  isOpponent (name) { return Boolean(this.current && name && this.current.opp.toLowerCase() === String(name).toLowerCase()) }
  /** Is this player one it may hit right now (a round is on)? */
  fair (name) { return this.isOpponent(name) && this.state === 'round' }

  /** It asks someone. */
  offer (opp, { firstTo = 3, until = 'low', now = Date.now() } = {}) {
    this.current = { opp, state: 'asked', firstTo, until, me: 0, them: 0, round: 0, since: now }
    return [pick(SAY.offer(opp, firstTo), this.rnd)]
  }

  /** They asked (or said yes): the match is on. plugin = the server's duels plugin runs it. */
  accept (opp, { firstTo = 3, until = 'low', plugin = false, now = Date.now() } = {}) {
    this.current = { opp, state: plugin ? 'plugin' : 'lineup', firstTo, until, me: 0, them: 0, round: 1, since: now, plugin }
    return plugin ? [] : [pick(SAY.accept(firstTo, until), this.rnd)]
  }

  /**
   * They said something about it. @returns {{ say: string[], handled: boolean, stopFight?: boolean }}
   */
  onChat (name, cue, { now = Date.now() } = {}) {
    const c = this.current
    if (!cue) return { say: [], handled: false }
    if (!this.isOpponent(name)) {
      const last = this.lastOver
      if (cue.kind === 'rematch' && last && last.opp.toLowerCase() === name.toLowerCase() && now - last.at < 10 * 60000) return { say: this.accept(last.opp, { firstTo: cue.firstTo || last.firstTo, until: cue.until || last.until, now }), handled: true }
      return { say: [], handled: false }
    }
    if (cue.firstTo) c.firstTo = Math.max(cue.firstTo, c.me + 1, c.them + 1)
    if (cue.until && c.state !== 'round') c.until = cue.until
    switch (cue.kind) {
      case 'stop': return { say: this.over(now, 'off'), handled: true, stopFight: true }
      case 'no': if (c.state === 'asked') { this.current = null; return { say: ['no worries'], handled: true } } return { say: [], handled: false }
      case 'score': return { say: [this.score()], handled: true }
      case 'wait': c.waitUntil = now + 30000; c.ready = false; return { say: c.state === 'round' ? [] : ['ok say when'], handled: c.state !== 'round' }
      case 'challenge': case 'ready': case 'rematch': case 'rules':
        if (c.state === 'asked') { return { say: this.accept(c.opp, { firstTo: c.firstTo, until: c.until, now }), handled: true } }
        if (c.state === 'rest' || c.state === 'lineup') { c.ready = true; c.waitUntil = 0; return { say: [], handled: true } }
        return { say: [], handled: cue.kind !== 'rules' && c.state === 'round' }
      default: return { say: [], handled: false }
    }
  }

  score () {
    const c = this.current
    if (c) return `${c.me}-${c.them}${c.me === c.them ? '' : c.me > c.them ? ' me' : ' you'}, first to ${c.firstTo}`
    return this.lastOver ? `last one was ${this.lastOver.me}-${this.lastOver.them}` : 'nothing yet'
  }

  go (now = Date.now()) { if (this.current) Object.assign(this.current, { state: 'round', since: now, ready: false, lostSince: 0 }) }

  /** A round is decided: 'me' | 'them' | null (doesn't count). */
  roundOver (winner, now = Date.now()) {
    const c = this.current
    if (!c || c.state !== 'round') return []
    if (!winner) { Object.assign(c, { state: 'rest', since: now, ready: false }); return [pick(SAY.void(), this.rnd)] }
    c[winner]++
    c.round++
    if (c.me >= c.firstTo || c.them >= c.firstTo) return this.over(now)
    Object.assign(c, { state: 'rest', since: now, ready: false })
    const s = winner === 'me' ? SAY.won : SAY.lost
    return [pick(s(c.me, c.them), this.rnd)]
  }

  /** The match is over (or called off). A match someone walked out of counts only when a round was played. */
  over (now = Date.now(), how = '') {
    const c = this.current
    if (!c) return []
    this.current = null
    this.lastOver = { opp: c.opp, me: c.me, them: c.them, firstTo: c.firstTo, until: c.until, at: now }
    if (c.me || c.them) {
      const k = c.opp.toLowerCase()
      const r = this.record[k] || (this.record[k] = { name: c.opp, won: 0, lost: 0, rounds: [0, 0], at: 0 })
      if (c.me !== c.them) r[c.me > c.them ? 'won' : 'lost']++
      r.rounds = [(r.rounds?.[0] || 0) + c.me, (r.rounds?.[1] || 0) + c.them]
      r.at = now
    }
    if (how === 'off') return [pick(SAY.off(c.me, c.them), this.rnd)]
    return [pick((c.me > c.them ? SAY.matchWon : SAY.matchLost)(c.me, c.them), this.rnd)]
  }

  /** Someone died: a round to the other one. Between rounds a death counts for nothing. */
  onDeath (name, me, now = Date.now()) {
    if (!this.current) return []
    if (name === me) return this.roundOver('them', now)
    return this.isOpponent(name) ? this.roundOver('me', now) : []
  }

  /** A fight it was in ended (attackTarget's outcome). */
  onFight (name, outcome, now = Date.now()) {
    if (!this.fair(name)) return []
    if (outcome === 'spar_won') return this.roundOver('me', now)
    if (outcome === 'spar_lost' || outcome === 'fled') return this.roundOver('them', now)
    return [] // killed: the death message settles it; time up or ran off: it goes on
  }

  /**
   * What to do now.
   * @param {{ now, visible: { id, distance }|null, online, health, food, hasFood, known: does it know where they are }} v
   * @returns {{ action?: { name, args }, why?: string, say?: string[] }|null}
   */
  move (v) {
    const c = this.current
    if (!c) return null
    const now = v.now ?? Date.now()
    if (!v.online) { if (!c.goneSince) c.goneSince = now; if (now - c.goneSince > 60000) return { say: this.over(now, 'off') }; return null } else c.goneSince = 0
    if (c.state === 'asked') { if (now - c.since > 60000) this.current = null; return null }
    if (c.state === 'round') {
      if (v.visible) {
        c.lostSince = 0
        return { action: { name: 'attackTarget', args: { entityId: v.visible.id, maxSeconds: 90, duel: true, ...(c.until === 'low' && !c.plugin ? { sparring: true } : { until: 'death' }) } }, why: `Round ${c.round} against ${c.opp}.` }
      }
      if (!c.lostSince) c.lostSince = now
      if (now - c.lostSince > 25000) return { say: this.roundOver(null, now) }
      return { action: { name: 'trackPlayer', args: { playerName: c.opp } }, why: `${c.opp} went out of sight.` }
    }
    if (c.state === 'plugin') { if (now - c.since > 90000) this.current = null; return null }
    // lineup or rest: heal first, then meet up and start.
    if (now - c.since > 5 * 60000) return { say: this.over(now, 'off') }
    if (now < (c.waitUntil || 0)) return { action: { name: 'wait', args: { seconds: 2 } }, why: 'Waiting for them.' }
    if (v.health < 18 && (v.food < 18 && v.hasFood)) return { action: { name: 'eatFood', args: {} }, why: 'Healing up between rounds.' }
    if (v.health < 16 && now - c.since < 45000) return { action: { name: 'wait', args: { seconds: 2 } }, why: 'Letting my health come back.' }
    // The first round starts when they are there; later ones when they say ready, or have had half a minute.
    if (c.state === 'rest' && !c.ready && now - c.since < 30000) return { action: { name: 'wait', args: { seconds: 1 } }, why: 'Waiting for them to be ready.' }
    if (!v.visible && v.known === false) {
      // No idea where they are: ask once, and get on with things until they turn up or say.
      if (c.askedWhere) return null
      c.askedWhere = now
      return { say: [pick(['where are you? come to me', 'where you at?', 'come find me, idk where you are'], this.rnd)] }
    }
    if (!v.visible) return { action: { name: 'moveToPlayer', args: { playerName: c.opp, range: 6 } }, why: `Going to ${c.opp} for the duel.` }
    return { action: { name: 'faceOff', args: { playerName: c.opp } }, why: `Lining up against ${c.opp}.` }
  }

  /** "12-9 in matches against Sam". */
  recordLine (name) {
    const r = this.record[String(name || '').toLowerCase()]
    return r ? `your duels with ${r.name}: won ${r.won}, lost ${r.lost}` : ''
  }

  line () {
    const c = this.current
    if (!c) return ''
    return c.state === 'asked' ? `You asked ${c.opp} for a duel.` : `Duel with ${c.opp}: ${c.me}-${c.them}, first to ${c.firstTo}${c.state === 'rest' ? ', between rounds' : ''}.`
  }

  toJSON () { return { record: this.record } }
}

// ---------------------------------------------------------------------------------------------------------------
// Duel plugins, read from what the server says
// ---------------------------------------------------------------------------------------------------------------

/**
 * A server line about a duel: { kind: 'request', from } | { kind: 'start' } | { kind: 'end', winner } | null.
 * names = the players online (a winner has to be one of them).
 */
function pluginLine (text, names = []) {
  const t = String(text || '').replace(/§./g, '').replace(/\s+/g, ' ').trim()
  const who = names.find((n) => new RegExp(`(^|[^A-Za-z0-9_])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`, 'i').test(t))
  if (who && /\b(?:duel|1v1|challenge[ds]?)\b/i.test(t) && /\b(?:sent you|challenged you|has challenged|wants to (?:duel|fight)|request(?:ed)? (?:from|you)|invited you|to duel you)\b/i.test(t)) return { kind: 'request', from: who }
  const win = t.match(/\b([A-Za-z0-9_]{2,16}) (?:has )?(?:won|wins|defeated|killed|beat)\b/i) || t.match(/\bwinner\s*[:»-]?\s*([A-Za-z0-9_]{2,16})\b/i)
  if (win && names.some((n) => n.toLowerCase() === win[1].toLowerCase()) && /\b(?:won|wins|winner|defeated|duel|match|round|killed|beat)\b/i.test(t)) return { kind: 'end', winner: names.find((n) => n.toLowerCase() === win[1].toLowerCase()) }
  if (/^(?:fight|go|start)!*$/i.test(t) || /\b(?:duel|match|round) (?:has )?(?:started|begun|starts now)\b|\bfight!+$/i.test(t)) return { kind: 'start' }
  return null
}

// ---------------------------------------------------------------------------------------------------------------
// The action
// ---------------------------------------------------------------------------------------------------------------

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted, equipBestWeapon } = h
  ACTIONS.faceOff = {
    description: 'Line up opposite a player you agreed to duel, weapon out, and count down 3 2 1 go.',
    params: { playerName: 'string' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const duel = ctx.duel?.()
      if (!duel?.isOpponent(name)) throw new ActionError('NOT_ALLOWED', `${name} hasn't agreed to a duel.`)
      const them = () => Object.values(bot.players).find((p) => p.username?.toLowerCase() === name.toLowerCase())?.entity
      const d = () => them()?.position.distanceTo(bot.entity.position) ?? Infinity
      if (!them()) throw new ActionError('NOT_FOUND', `${name} isn't here.`)
      if (d() > 9) await gotoGoal(ctx, new goals.GoalFollow(them(), 6), { timeoutMs: 30000, label: name })
      await equipBestWeapon(ctx).catch(() => {})
      const shield = bot.inventory.items().find((i) => i.name === 'shield')
      if (shield) await bot.equip(shield, 'off-hand').catch(() => {})
      // What it was still typing goes out first ("bet, first to 3"), so the count comes one second at a time.
      await Promise.race([Promise.resolve(ctx.chat?.queue).catch(() => {}), sleep(7000)])
      throwIfAborted(ctx)
      const start = bot.health
      const face = async () => { const e = them(); if (e) await bot.lookAt(e.position.offset(0, 1.5, 0), false).catch(() => {}) }
      const count = Math.max(1, Math.min(5, Math.round(ctx.config.play?.pvp?.countdown ?? 3)))
      for (let i = count; i >= 1; i--) {
        throwIfAborted(ctx)
        if (d() > 16) throw new ActionError('LEFT', `${name} walked off during the countdown.`)
        ctx.chat?.send?.(String(i), 'system', { now: true })?.catch?.(() => {})
        const until = Date.now() + 1000
        while (Date.now() < until) { await face(); await sleep(150); throwIfAborted(ctx) }
        if (bot.health < start - 1) break // they didn't wait for "go"
      }
      ctx.chat?.send?.('go', 'system', { now: true })?.catch?.(() => {})
      duel.go()
      return `Counted down. Round ${duel.current?.round ?? 1} against ${name} is on.`
    }
  }
  SHORT.faceOff = 'line up against the player you duel and count down'
}

module.exports = { Duel, read, pluginLine, noBots, install }
