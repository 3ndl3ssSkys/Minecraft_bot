'use strict'

/**
 * spear.js — the spear (Java 1.21.11 and later): a reach weapon with two attacks.
 *
 *   jab      a stab along the line of sight, from 2 to 4.5 blocks away, through everything in the line. It hits
 *            softly but from outside a sword's reach (3 blocks). The client sends it as its own action ("stab") and
 *            the server works out what the line hits, so it has to be aimed first.
 *   charge   hold use and keep the point on them: the damage comes from how fast the two are closing. On a horse, in
 *            a fall or gliding it is brutal; a sprint on foot only stings. There's a short delay before it bites.
 *   Lunge    the enchantment: a jab throws its owner forward, at the price of hunger.
 *
 * Who uses one at all: role(). Most players never make a spear: it hits softly and a sword is right there. It's
 * the weapon of someone who chose it (a spear main), or a tool for players who know what it's for (reach and
 * lunge swaps, a charge from a horse or a dive). Everyone else leaves it alone, until one of them gets curious:
 * Practice is a bot that made (or found) a spear and is trying it out. It uses it where a mistake is cheap, gets
 * better with every hit that lands, and ends up taking to it or putting it away for good.
 *
 * plan() decides which of these (if any) fits the moment; the fight loop in combat.js does the moving.
 * The numbers are the game's own item data for 26.1 (HISTORY.md §49, §50). A lowered spear only bites for a while:
 * `windows` are the ticks after lowering it during which a hit still [damages, knocks back, unseats a rider], and
 * `unseat` is the speed (blocks a second) the unseating needs, in 26.1 and before it.
 */

const SPEARS = {
  wooden_spear: { jab: 1, cooldownMs: 650, charge: 0.7, delayMs: 750, windows: [300, 200, 100], unseat: [14, 14] },
  stone_spear: { jab: 2, cooldownMs: 750, charge: 0.82, delayMs: 700, windows: [275, 180, 90], unseat: [13, 10] },
  copper_spear: { jab: 2, cooldownMs: 850, charge: 0.82, delayMs: 650, windows: [250, 165, 80], unseat: [12, 9] },
  iron_spear: { jab: 3, cooldownMs: 950, charge: 0.95, delayMs: 600, windows: [225, 135, 50], unseat: [11, 8] },
  golden_spear: { jab: 1, cooldownMs: 950, charge: 0.7, delayMs: 700, windows: [275, 170, 70], unseat: [13, 10] },
  diamond_spear: { jab: 4, cooldownMs: 1050, charge: 1.075, delayMs: 500, windows: [200, 130, 60], unseat: [10, 7.5] },
  netherite_spear: { jab: 5, cooldownMs: 1150, charge: 1.2, delayMs: 400, windows: [175, 110, 50], unseat: [9, 7] }
}
/** Closing speed (blocks a second) a charge needs to hurt at all, and its own speed needed to knock back. */
const CHARGE_MIN = 4.6
const KNOCK_MIN = 5.1
const MIN_REACH = 2.0
const MAX_REACH = 4.5
/** The "stab" player action (after swap-hands, 6). */
const STAB = 7

const isSpear = (name) => /_spear$/.test(String(name || ''))
const stats = (name) => SPEARS[name] || SPEARS.iron_spear
const cooldown = (name) => stats(name).cooldownMs
/** Damage per second of jabbing with it (for sizing up a fight). */
const jabDps = (name) => stats(name).jab / (stats(name).cooldownMs / 1000)

/** What a charge at this closing speed (blocks a second) does: { damage, knocks, unseats }. `modern`: 26.1's unseating speeds. */
function chargeAt (name, speed, { modern = true } = {}) {
  const st = stats(name)
  const v = Math.max(0, Number(speed) || 0)
  return { damage: v >= CHARGE_MIN ? st.charge * v : 0, knocks: v >= KNOCK_MIN, unseats: v >= st.unseat[modern ? 0 : 1] }
}

/**
 * How far from the target to lower the spear on the way in, at `speed` blocks a second. Late enough that the hit falls
 * inside the window that matters (unseating a rider is the shortest, then knockback), early enough that the delay
 * before it bites is over. A rider who lowers it at the start of a long run-up arrives with a spear that only pokes.
 */
function lowerAt (name, { speed = 6, riderTarget = false, modern = true } = {}) {
  const st = stats(name)
  const got = chargeAt(name, speed, { modern })
  const window = riderTarget && got.unseats ? st.windows[2] : got.knocks ? st.windows[1] : st.windows[0]
  const delay = st.delayMs / 50
  const ticks = Math.max(delay + 6, Math.min(window * 0.5, delay + 30))
  return MAX_REACH + (Math.max(speed, 1) / 20) * ticks
}

/**
 * What to do with the spear right now, or null to leave it to the rest of the fight.
 * v: { d (blocks), only (no other melee weapon), los, sinceJabMs, sinceSwapMs, holding (the spear is in hand),
 *      name, canPoke, canCharge (from a dive), runUp (the charge on foot), canLunge, sinceChargeMs, falling, gliding,
 *      lunge (enchant level), food,
 *      closing (blocks/s they are coming at it, if known) }
 * → { act: 'charge' | 'jab' | 'lunge' | 'ready' | 'back', why }
 *   'ready' = get the spear in hand now so the jab is there when they arrive; 'back' = they're inside the point.
 */
function plan (v) {
  if (!v.los) return null
  const cd = cooldown(v.name)
  const ready = v.holding && Math.min(v.sinceJabMs ?? Infinity, v.sinceSwapMs ?? Infinity) >= cd
  const fast = v.falling || v.gliding
  // The charge: in a dive any time they're ahead. On foot a sprint only stings, so the run-up is a spear main's opener.
  if ((v.sinceChargeMs ?? Infinity) > 6000) {
    if (v.canCharge && fast && v.d >= 3 && v.d <= 14) return { act: 'charge', why: 'coming down on them with the spear lowered' }
    if (v.runUp && v.d >= 7 && v.d <= 16 && (v.only || (v.closing ?? 0) > 3)) return { act: 'charge', why: 'a run-up with the spear lowered' }
  }
  if (v.canLunge && v.lunge > 0 && (v.food ?? 20) > 6 && v.d > MAX_REACH && v.d <= MAX_REACH + 2.5 * v.lunge && ready) return { act: 'lunge', why: 'lunging in' }
  if (v.d >= MIN_REACH + 0.2 && v.d <= MAX_REACH - 0.1) {
    // With a sword as well, the spear is for the stretch a sword can't reach.
    if (v.only || (v.canPoke && v.d > 3.3)) return ready ? { act: 'jab', why: v.d > 3.2 ? 'poking from outside their reach' : 'a jab' } : (v.holding ? null : { act: 'ready', why: 'spear out for when they arrive' })
  }
  if (!v.only && v.canPoke && !v.holding && v.d > MAX_REACH && v.d < 9 && (v.closing ?? 0) > 0) return { act: 'ready', why: 'spear out for when they arrive' }
  if (v.only && v.d < MIN_REACH + 0.5) return { act: 'back', why: 'too close for a spear: making room' }
  return null
}

/** Send the jab: the server traces the line from where the player looks. Aim first, a tick before. */
function jab (bot) {
  bot._client.write('block_dig', { status: STAB, location: { x: 0, y: 0, z: 0 }, face: 0, sequence: 0 })
  bot.swingArm('right')
}

const WEAPONS = { spear: 'spear', spears: 'spear', lance: 'spear', lancer: 'spear', sword: 'sword', swords: 'sword', axe: 'axe', axes: 'axe', mace: 'mace', maces: 'mace', trident: 'trident', tridents: 'trident' }

/**
 * The weapon a personality says it has made its own ("a spear main", "fights with an axe", "lancer"), or null.
 * Liking spears isn't enough: it has to say it fights with one.
 */
function chosenWeapon (text) {
  const t = String(text || '').toLowerCase()
  if (/\blancers?\b/.test(t)) return 'spear'
  const w = '(spears?|lances?|swords?|axes?|maces?|tridents?)'
  const m = t.match(new RegExp(`\\b${w}[ -](main|mains|expert|specialist|fighter|user|wielder|only)\\b`)) ||
    t.match(new RegExp(`\\b(mains?|maining|expert with|specialist with|speciali[sz]es in|fights? with|fighting with|wields?|masters? of|only uses?)\\s+(?:a |an |the |its |his |her |their )?${w}\\b`))
  if (!m) return null
  return WEAPONS[m.find((g, i) => i > 0 && WEAPONS[g])] || null
}

/**
 * Who this bot is with a spear:
 *   'main'    it chose the spear as its weapon: makes one, fights with it first, has put the practice in
 *   'expert'  not its weapon, but it knows what a spear is good for (reach and lunge swaps, the charge from a horse
 *             or a dive) and is good enough to pull that off: uses one next to its real weapon when it has one
 *   'learner' trying one out (Practice): fights with it when the fight is safe, and can do what it has practised
 *   'none'    like most players: doesn't make one, and jabs with one only when it's the only weapon it has
 */
function role ({ main = false, level = 0, knowsTricks = false, trying = false } = {}) {
  if (main) return 'main'
  if (knowsTricks && level >= 4) return 'expert'
  return trying ? 'learner' : 'none'
}

/** Hits landed with a spear → how far along it is: 0 fumbling, 1 the jab, 2 poking from range, 3 the charge, 4 at home with it. */
const STAGES = [0, 6, 20, 50, 100]
const STAGE_TEXT = [
  'still fumbling with it',
  'the jab is starting to land where you point it',
  'you can hold it ready and poke from outside a sword\'s reach now',
  'you can lower it and charge now',
  'it feels like your own arm now: run-ups, lunges, from the saddle'
]
function stage (hits) {
  let st = 0
  for (let i = 0; i < STAGES.length; i++) if ((hits || 0) >= STAGES[i]) st = i
  return st
}
/** What practice alone has taught it (whatever its level as a fighter). */
function practised (hits) {
  const st = stage(hits)
  return { stage: st, jab: true, poke: st >= 2, charge: st >= 3, runUp: st >= 4, lunge: st >= 3, mounted: st >= 4, clumsy: [0.3, 0.15, 0.06, 0, 0][st] }
}

/**
 * What it does with a spear: { role, jab, poke (next to another weapon), charge (from a dive), runUp (on foot),
 * lunge, mounted (lance passes on a horse), clumsy (extra chance a jab goes wide), stage }. `need` = the level each
 * move takes; a main is two levels ahead in it. `hits` = jabs and charges it has landed so far: what it learned by
 * doing counts whatever its level, which is all a learner has.
 */
function abilities (roleName, level, need = { spearJab: 2, spearPoke: 4, spearCharge: 4, spearLunge: 5 }, { hits = 0 } = {}) {
  const at = (a, bonus = 0) => level + bonus >= (need[a] ?? 0)
  const p = practised(hits)
  if (roleName === 'main') return { role: 'main', jab: true, poke: at('spearPoke', 2) || p.poke, charge: at('spearCharge', 2) || p.charge, runUp: at('spearCharge', 2) || p.runUp, lunge: at('spearLunge', 2) || p.lunge, mounted: at('spearCharge', 2) || p.mounted, clumsy: 0, stage: p.stage }
  if (roleName === 'expert') return { role: 'expert', jab: true, poke: at('spearPoke') || p.poke, charge: at('spearCharge') || p.charge, runUp: p.runUp, lunge: at('spearLunge') || p.lunge, mounted: at('spearCharge') || p.mounted, clumsy: 0, stage: p.stage }
  if (roleName === 'learner') return { role: 'learner', ...p }
  return { role: 'none', jab: at('spearJab'), poke: false, charge: false, runUp: false, lunge: false, mounted: false, clumsy: 0, stage: p.stage }
}

const clamp01 = (x) => Math.max(0, Math.min(1, x))
const ITCH_MS = 10 * 60 * 1000 // how long the wish to try one lasts, and how often it may come up
const SORE_MS = 3 * 60 * 60 * 1000 // after giving up: no new itch for this long

/**
 * Trying the spear out (saved as `spear`). Most players never do. A curious one gets the itch now and then (more
 * so after seeing someone fight with one, being told about it, or winning a fight with one it had to use), makes
 * one or keeps one it found, and from then on practises: role 'learner'. Each fight with it moves how much it
 * likes the thing; the hits it lands move what it can do (stage). It ends one of three ways: it takes to it (the
 * spear becomes its weapon), it gives up (back to the sword, and no itch for a few hours), or it just keeps one
 * around for easy fights.
 */
class Practice {
  constructor (saved = {}) {
    this.s = { trying: false, why: '', since: 0, hits: 0, fights: 0, liking: 0.5, interest: 0, tookTo: false, gaveUpAt: 0, itchUntil: 0, seen: [], ...(saved || {}) }
    this.lastRollAt = Date.now()
    this.dirty = false
  }

  get trying () { return this.s.trying }
  get tookTo () { return this.s.tookTo }
  get hits () { return this.s.hits }
  get liking () { return this.s.liking }
  get interest () { return this.s.interest }
  get stage () { return stage(this.s.hits) }

  /** Something made the spear more interesting (0..1 adds up; fades when it gives up). `key`: count this source once. */
  noteInterest (amount, key = null) {
    if (key) { if (this.s.seen.includes(key)) return false; this.s.seen = [...this.s.seen, key].slice(-30) }
    this.s.interest = clamp01(this.s.interest + amount)
    this.dirty = true
    return true
  }

  /**
   * How likely the itch is, each ten minutes of play. A middling curiosity (0.5) gets it about once in two to
   * three hours; an incurious bot almost never; interest (seen one used, told about it) adds a lot.
   */
  chance ({ curiosity = 0.5, traits = [], playstyle = '' } = {}) {
    const open = (traits || []).some((t) => /curious|experiment|adventur|tinker|inventive|bold|playful/i.test(String(t)))
    const fighter = /fighter/.test(String(playstyle))
    return clamp01(0.01 + 0.25 * Math.max(0, curiosity - 0.3) + (open ? 0.06 : 0) + (fighter ? 0.05 : 0) + 0.35 * this.s.interest)
  }

  /** Call often: every ten minutes it may get the wish to try a spear. → true when the wish is there now. */
  roll (mind, now = Date.now(), rnd = Math.random) {
    if (this.s.trying || this.s.tookTo) return false
    if (now < this.s.itchUntil) return true
    if (now - this.lastRollAt < ITCH_MS) return false
    this.lastRollAt = now
    if (this.s.gaveUpAt && now - this.s.gaveUpAt < SORE_MS) return false
    if (rnd() >= this.chance(mind)) return false
    this.s.itchUntil = now + ITCH_MS
    this.dirty = true
    return true
  }

  itching (now = Date.now()) { return !this.s.trying && !this.s.tookTo && now < this.s.itchUntil }

  /** A spear it didn't plan for (found, handed over): does it keep it to try? */
  keeps (mind, rnd = Math.random) { return rnd() < clamp01(0.1 + 2.2 * this.chance(mind)) }

  start (why, now = Date.now()) {
    if (this.s.trying || this.s.tookTo) return false
    Object.assign(this.s, { trying: true, why, since: now, fights: 0, liking: Math.max(0.5, this.s.liking), itchUntil: 0 })
    this.dirty = true
    return true
  }

  /**
   * A fight ended. `sp` = the fight's spear report ({ jabs, hits, charges, practised, putAway, broken }) or null.
   * → null, or { event: 'stage' | 'took' | 'gave_up' | 'interest', text } for the memory.
   *   canMain: nothing else is set as its weapon, so it may make the spear its own.
   */
  onFight (outcome, sp, { canMain = true, healthLost = 0, now = Date.now() } = {}) {
    if (!sp || !(sp.jabs || sp.charges)) return null
    const before = this.stage
    this.s.hits += (sp.hits || 0) + 2 * (sp.charges || 0)
    this.dirty = true
    const won = outcome === 'win' || outcome === 'spar_won'
    if (!this.s.trying) {
      // Not practising: a fight won with a spear it had to use still leaves an impression.
      if (won && !this.s.tookTo) { this.s.interest = clamp01(this.s.interest + 0.08); return { event: 'interest', text: 'That spear did better than you expected.' } }
      return null
    }
    this.s.fights++
    if (sp.broken && !sp.hits) return this.giveUp('the jabs never landed', now)
    if (won && !sp.putAway) this.s.liking = clamp01(this.s.liking + 0.07 + (healthLost <= 4 ? 0.03 : 0))
    else if (sp.putAway) this.s.liking = clamp01(this.s.liking - 0.1)
    else if (outcome === 'loss' || outcome === 'fled' || outcome === 'spar_lost') this.s.liking = clamp01(this.s.liking - 0.15)
    if (this.s.fights >= 3 && this.s.liking <= 0.2) return this.giveUp('it kept getting you hurt', now)
    if (canMain && this.stage >= 3 && this.s.liking >= 0.8) {
      Object.assign(this.s, { trying: false, tookTo: true })
      return { event: 'took', text: 'You have taken to the spear: after all that practice it is your weapon now.' }
    }
    if (this.stage > before) return { event: 'stage', text: `Your spear practice is paying off: ${STAGE_TEXT[this.stage]}.` }
    return null
  }

  giveUp (why, now = Date.now()) {
    Object.assign(this.s, { trying: false, gaveUpAt: now, interest: 0, itchUntil: 0, liking: Math.min(this.s.liking, 0.3) })
    this.dirty = true
    return { event: 'gave_up', text: `You gave the spear a fair try and put it away (${why}). Back to what you know.` }
  }

  /** One line for the decision prompt and for replies, or null. */
  describe () {
    if (this.s.trying) return `You're trying out the spear to see if it suits you (${STAGE_TEXT[this.stage]}; ${this.s.hits} hits landed so far). Practise on things that aren't dangerous.`
    if (this.s.tookTo) return 'You picked up the spear out of curiosity and it became your weapon.'
    return null
  }

  toJSON () { return this.s }
}

/** Does this version have spears at all? */
const supported = (bot) => Boolean(bot.registry?.itemsByName?.wooden_spear)

module.exports = { SPEARS, MIN_REACH, MAX_REACH, STAB, CHARGE_MIN, KNOCK_MIN, chargeAt, lowerAt, isSpear, stats, cooldown, jabDps, plan, jab, supported, role, abilities, chosenWeapon, stage, practised, Practice, STAGES, STAGE_TEXT }
