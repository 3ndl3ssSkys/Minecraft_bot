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
 * plan() decides which of these (if any) fits the moment; the fight loop in combat.js does the moving.
 * The numbers are the game's as far as they could be checked: reach and attack speeds from the 1.21.11 notes, jab
 * damage and charge multipliers by tier from memory of the same.
 */

const SPEARS = {
  wooden_spear: { jab: 1, cooldownMs: 650, charge: 0.7, delayMs: 750 },
  stone_spear: { jab: 2, cooldownMs: 750, charge: 0.82, delayMs: 700 },
  copper_spear: { jab: 2, cooldownMs: 850, charge: 0.82, delayMs: 650 },
  iron_spear: { jab: 3, cooldownMs: 950, charge: 0.95, delayMs: 600 },
  golden_spear: { jab: 1, cooldownMs: 950, charge: 0.7, delayMs: 700 },
  diamond_spear: { jab: 4, cooldownMs: 1050, charge: 1.075, delayMs: 500 },
  netherite_spear: { jab: 5, cooldownMs: 1150, charge: 1.2, delayMs: 400 }
}
const MIN_REACH = 2.0
const MAX_REACH = 4.5
/** The "stab" player action (after swap-hands, 6). */
const STAB = 7

const isSpear = (name) => /_spear$/.test(String(name || ''))
const stats = (name) => SPEARS[name] || SPEARS.iron_spear
const cooldown = (name) => stats(name).cooldownMs
/** Damage per second of jabbing with it (for sizing up a fight). */
const jabDps = (name) => (stats(name).jab + 1) / (stats(name).cooldownMs / 1000)

/**
 * What to do with the spear right now, or null to leave it to the rest of the fight.
 * v: { d (blocks), only (no other melee weapon), los, sinceJabMs, sinceSwapMs, holding (the spear is in hand),
 *      name, canPoke, canCharge, canLunge, sinceChargeMs, falling, gliding, lunge (enchant level), food,
 *      closing (blocks/s they are coming at it, if known) }
 * → { act: 'charge' | 'jab' | 'lunge' | 'ready' | 'back', why }
 *   'ready' = get the spear in hand now so the jab is there when they arrive; 'back' = they're inside the point.
 */
function plan (v) {
  if (!v.los) return null
  const cd = cooldown(v.name)
  const ready = v.holding && Math.min(v.sinceJabMs ?? Infinity, v.sinceSwapMs ?? Infinity) >= cd
  const fast = v.falling || v.gliding
  // The charge: in a dive any time they're ahead; on foot only as an opener with a real run-up.
  if (v.canCharge && (v.sinceChargeMs ?? Infinity) > 6000) {
    if (fast && v.d >= 3 && v.d <= 14) return { act: 'charge', why: 'coming down on them with the spear lowered' }
    if (v.d >= 7 && v.d <= 16 && (v.only || (v.closing ?? 0) > 3)) return { act: 'charge', why: 'a run-up with the spear lowered' }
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

/** Does this version have spears at all? */
const supported = (bot) => Boolean(bot.registry?.itemsByName?.wooden_spear)

module.exports = { SPEARS, MIN_REACH, MAX_REACH, STAB, isSpear, stats, cooldown, jabDps, plan, jab, supported }
