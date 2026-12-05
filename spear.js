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
 * lunge swaps, a charge from a horse or a dive). Everyone else leaves it alone.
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
 *   'none'    like most players: doesn't make one, and jabs with one only when it's the only weapon it has
 */
function role ({ main = false, level = 0, knowsTricks = false } = {}) {
  if (main) return 'main'
  return knowsTricks && level >= 4 ? 'expert' : 'none'
}

/**
 * What it does with a spear: { role, jab, poke (next to another weapon), charge (from a dive), runUp (on foot),
 * lunge, mounted (lance passes on a horse) }. `need` = the level each move takes; a main is two levels ahead in it.
 */
function abilities (roleName, level, need = { spearJab: 2, spearPoke: 4, spearCharge: 4, spearLunge: 5 }) {
  const at = (a, bonus = 0) => level + bonus >= (need[a] ?? 0)
  if (roleName === 'main') return { role: 'main', jab: true, poke: at('spearPoke', 2), charge: at('spearCharge', 2), runUp: at('spearCharge', 2), lunge: at('spearLunge', 2), mounted: at('spearCharge', 2) }
  if (roleName === 'expert') return { role: 'expert', jab: true, poke: at('spearPoke'), charge: at('spearCharge'), runUp: false, lunge: at('spearLunge'), mounted: at('spearCharge') }
  return { role: 'none', jab: at('spearJab'), poke: false, charge: false, runUp: false, lunge: false, mounted: false }
}

/** Does this version have spears at all? */
const supported = (bot) => Boolean(bot.registry?.itemsByName?.wooden_spear)

module.exports = { SPEARS, MIN_REACH, MAX_REACH, STAB, isSpear, stats, cooldown, jabDps, plan, jab, supported, role, abilities, chosenWeapon }
