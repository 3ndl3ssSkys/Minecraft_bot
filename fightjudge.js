'use strict'

/**
 * fightjudge.js — reading a fight while it happens, the way a player does: who dies first if this carries on?
 *
 * The old rule was "run at 7 hp". Real players don't play like that. They push at 3 hearts when the other one is one
 * hit from dead; they back off, eat a golden apple behind a corner and come back; they leave early when they're
 * simply outmatched; and when they can't outrun it they turn and fight, because that's the only chance left.
 *
 *   read(v)    → { winChance, myTime, theirTime, dealt, taken }   seconds each side has left at the current rates
 *   judge(v)   → { call: 'push' | 'reset' | 'flee', why, winChance }
 *
 *   'push'   keep fighting (maybe hurt: the race is being won, or there's nowhere to go)
 *   'reset'  a tactical retreat: break away, heal (food, an apple, a potion), come back in
 *   'flee'   get out for good
 *
 * How well it reads the fight depends on skill: beginners keep the old panic rule; better players misjudge less.
 *
 * v: {
 *   myHp, theirHp (null if unknown), theirMax,
 *   dealtObserved, takenObserved (damage per second seen so far, null before there's enough to go on), elapsed (s),
 *   dealtEst, takenEst (from gear, used until the fight shows the real rates),
 *   sustain: { gaps, healPots, totem, food }, escape: { pearl, faster, chased },
 *   skill (0..1), level (0..7), risk (0..1 personality), retreatHealth (the style's old threshold),
 *   resets (tactical retreats so far), friendly (a spar: never to the death), rnd (() => 0..1, for tests)
 * }
 */

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))

/** Standard normal-ish noise from two uniforms. */
function gauss (rnd) {
  const u = Math.max(1e-9, rnd())
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd())
}

function read (v) {
  const seen = v.elapsed >= 3
  const blend = (obs, est) => (seen && obs !== null && obs !== undefined ? 0.65 * obs + 0.35 * est : est)
  const dealt = Math.max(0.3, blend(v.dealtObserved, v.dealtEst ?? 4))
  const taken = Math.max(0.2, blend(v.takenObserved, v.takenEst ?? 3))
  const theirHp = v.theirHp ?? Math.max(2, (v.theirMax ?? 20) - dealt * (v.elapsed || 0))
  // What it can still fall back on, in health: a totem is most of a second life, an apple or a potion a few hearts.
  const s = v.sustain || {}
  const reserve = (s.totem ? 10 : 0) + Math.min(3, s.gaps || 0) * 6 + Math.min(2, s.healPots || 0) * 5
  const myTime = v.myHp / taken
  const myTimeWithReserve = (v.myHp + reserve) / taken
  const theirTime = theirHp / dealt
  const ratio = myTimeWithReserve / Math.max(0.1, theirTime)
  const k = 1.6
  const winChance = Math.pow(ratio, k) / (1 + Math.pow(ratio, k))
  return { winChance, myTime, myTimeWithReserve, theirTime, dealt, taken, theirHp, reserve }
}

function judge (v) {
  const rnd = v.rnd || Math.random
  const level = v.level ?? 3
  const skill = v.skill ?? 0.5
  const risk = v.risk ?? 0.5
  const retreatAt = v.retreatHealth ?? 7
  const one = Boolean(v.oneLife) // one life: it wins by a margin or it isn't there (mind.hardcore)
  const r = read(v)
  // Beginners don't read fights: they panic at low health, whatever the other one looks like.
  if (level < 2) {
    const s = v.sustain || {}
    if (v.myHp <= retreatAt + (one ? 3 : 0) && !(!one && (s.totem || s.gaps || s.healPots))) return { call: 'flee', why: 'low on health', winChance: r.winChance }
    return { call: 'push', why: 'still fine', winChance: r.winChance }
  }
  // Misjudging: the less skilled, the further off its sense of who's winning.
  const noise = Math.exp(gauss(rnd) * 0.45 * (1 - skill))
  const myTime = r.myTime * noise
  const theirTime = r.theirTime
  const win = clamp(Math.pow((r.myTimeWithReserve * noise) / Math.max(0.1, theirTime), 1.6), 0, 1e6)
  const winChance = win / (1 + win)
  const s = v.sustain || {}
  const e = v.escape || {}
  const canHeal = Boolean(s.gaps || s.healPots || s.food)
  const canLeave = Boolean(e.pearl || e.faster || !e.chased)
  const hurt = v.myHp <= Math.max(retreatAt + 1, one ? 11 : 8)

  if (!hurt) {
    // Not in trouble yet. A good player still sees a lost fight coming and leaves before it's too late to.
    if (one && v.elapsed >= 3 && winChance < 0.35 && canLeave && !v.friendly) return { call: 'flee', why: 'not clearly winning, and there is one life to lose: out while it is easy', winChance }
    if (level >= 3 && v.elapsed >= 4 && winChance < 0.18 - 0.08 * risk && v.myHp <= 14 && canLeave && !v.friendly) return { call: 'flee', why: 'this one is out of your league: leaving while you still can', winChance }
    return { call: 'push', why: 'in control', winChance }
  }
  // Hurt. First: is the race won anyway? They die before you do, with a margin that shrinks with nerve.
  const margin = one ? 1.8 : 1.15 - 0.45 * risk
  if (theirTime * margin <= myTime || (theirTime <= 1.2 && myTime >= (one ? 2.5 : 0.6))) return { call: 'push', why: 'hurt, but they go down first: finishing it', winChance }
  // A totem in hand or an apple to eat: stay in, that's what they're for (the fight loop uses them).
  // On one life the totem is the last line, not a reason to stay; an apple is, while there is health left to eat it.
  if (one ? (s.gaps && v.myHp > 6 && winChance >= 0.5) : (s.totem || (s.gaps && v.myHp > 3))) return { call: 'push', why: s.totem && !one ? 'a totem to fall back on' : 'an apple to eat', winChance }
  // Break away, heal, come back: when there's something to heal with and a way to get the room for it.
  const maxResets = 1 + Math.floor(level / 3) + (one ? 1 : 0)
  if (canHeal && canLeave && (v.resets || 0) < maxResets && winChance >= 0.2) return { call: 'reset', why: 'backing off to heal, then back in', winChance }
  // Nothing to heal with. Still a real chance? Players take it, the bolder the sooner.
  if (!one && winChance >= 0.58 - 0.3 * risk) return { call: 'push', why: 'low, but this can still be won', winChance }
  // Nowhere to go: turning to run only gets it hit in the back.
  if (!canLeave) return { call: 'push', why: "can't outrun it: fighting is the only chance", winChance }
  return { call: 'flee', why: 'losing and out of healing', winChance }
}

/** What it would tell itself about the fight, in a line (for the mid-fight check-in and the log). */
function describe (v, call) {
  const r = read(v)
  const pct = Math.round((call?.winChance ?? r.winChance) * 100)
  return `you ${Math.round(v.myHp)}/20, them about ${Math.round(r.theirHp)}; at this rate you last ${r.myTime.toFixed(1)} s and they last ${r.theirTime.toFixed(1)} s; your read: ${pct}% to win${call ? ` → ${call.call} (${call.why})` : ''}`
}

module.exports = { read, judge, describe }
