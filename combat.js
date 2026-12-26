'use strict'


/**
 * combat.js — how the bot actually fights.
 *
 * One loop (~20 updates/s) that picks, every tick, between:
 *
 *   sustain   totem to off-hand when low, splash/drink healing, golden apples
 *             (backing off to eat), regeneration, fire resistance / water when burning
 *   buffs     strength / swiftness / fire resistance before a serious fight
 *   mace      wind charge at your feet → launch → swap to mace → smash on the way down
 *             (also: drop onto a target from high ground)
 *   ranged    bow / crossbow with gravity + drag ballistics and target leading,
 *             switching to melee when they close in
 *   potions   splash harming / poison / weakness / slowness at the enemy
 *             (healing hurts undead and harming heals them — handled)
 *   melee     crits (hit while falling), sprint-reset w-taps, strafing, shield
 *             blocking between swings, axe to break a raised shield, axe→sword combos,
 *             respecting each weapon's attack cooldown (which item swaps reset)
 *   utility   cobweb at an approaching player's feet, ender pearl escapes
 *
 * plus per-mob tactics (creepers hit-and-run, slimes split and get chased down,
 * skeletons closed down behind a shield, breezes deflect arrows, wardens: run).
 */

const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { ActionError, sleep, abortableSleep, throwIfAborted } = require('./util')
const spear = require('./spear')

// ---------------------------------------------------------------------------
// Items & effects
// ---------------------------------------------------------------------------

/** Vanilla potion registry order (1.20.5+ sends potions as these ids). */
const POTION_IDS = ['water', 'mundane', 'thick', 'awkward', 'night_vision', 'long_night_vision', 'invisibility', 'long_invisibility',
  'leaping', 'long_leaping', 'strong_leaping', 'fire_resistance', 'long_fire_resistance', 'swiftness', 'long_swiftness', 'strong_swiftness',
  'slowness', 'long_slowness', 'strong_slowness', 'turtle_master', 'long_turtle_master', 'strong_turtle_master', 'water_breathing',
  'long_water_breathing', 'healing', 'strong_healing', 'harming', 'strong_harming', 'poison', 'long_poison', 'strong_poison', 'regeneration',
  'long_regeneration', 'strong_regeneration', 'strength', 'long_strength', 'strong_strength', 'weakness', 'long_weakness', 'luck',
  'slow_falling', 'long_slow_falling', 'wind_charged', 'weaving', 'oozing', 'infested']

/** Undead mobs: instant damage heals them, instant health hurts them, poison does nothing. */
const UNDEAD = new Set(['zombie', 'husk', 'drowned', 'zombie_villager', 'skeleton', 'stray', 'wither_skeleton', 'bogged', 'phantom',
  'zombified_piglin', 'zoglin', 'wither', 'skeleton_horse', 'zombie_horse', 'parched', 'camel_husk', 'zombie_nautilus'])

/** Per-mob tactics. */
const MOB_TACTICS = {
  creeper: { style: 'hitAndRun', preferBow: true },
  skeleton: { ranged: true, shieldUp: true }, stray: { ranged: true, shieldUp: true }, bogged: { ranged: true, shieldUp: true },
  pillager: { ranged: true, shieldUp: true }, blaze: { ranged: true, preferBow: true, fire: true }, ghast: { ranged: true, preferBow: true, onlyRanged: true },
  witch: { rush: true }, evoker: { rush: true }, vindicator: { shieldUp: true },
  slime: { splits: true }, magma_cube: { splits: true, fire: true },
  breeze: { noProjectiles: true, shieldUp: true },
  enderman: { noProjectiles: true }, // arrows just teleport away
  warden: { flee: true }, ender_dragon: { onlyRanged: true }, wither: { preferBow: true },
  phantom: { waitForSwoop: true }, spider: {}, cave_spider: {}, zombie: {}, husk: {}, drowned: {}
}

/** From how far (centre to centre) something that fights with its body can hurt a player. */
const bodyReach = (entity) => (entity?.width || 0.6) / 2 + 0.83 + 0.3

/**
 * How far off to keep something that has to touch it to hurt it: beyond its reach, within a sword's. Closer the less
 * practised the fighter, 0 for beginners (they stand toe to toe).
 */
function keepOff (entity, prof) {
  if ((prof.level ?? 7) < 2) return 0
  return Math.min(2.8, bodyReach(entity) + 0.45 + 0.65 * (prof.skill ?? 1))
}

/** Dinner: animals that never hit back, only bolt. */
const isPrey = (entity) => entity?.type !== 'player' && THREAT_MOBS[entity?.name]?.aggro === 'passive'

const NOT_THROUGH = /lava|fire|water|cactus|berry|powder_snow|cobweb|portal/
const NOT_ON = /lava|magma|campfire|cactus/

/**
 * Open ground between it and someone running from it: can it simply hold sprint at them? Three lines as wide as the
 * body, steps of one up or down allowed. → { jump: a step up right ahead } or null (then a route is planned).
 */
function straightTo (bot, to) {
  const p = bot.entity.position
  const dx = to.x - p.x
  const dz = to.z - p.z
  const len = Math.hypot(dx, dz)
  if (len < 0.5) return { jump: false }
  const at = (x, y, z) => { try { return bot.blockAt(new Vec3(Math.floor(x), y, Math.floor(z)), false) } catch { return null } }
  const solid = (b) => b?.boundingBox === 'block'
  let jump = false
  for (const side of [0, 0.28, -0.28]) {
    let y = Math.floor(p.y + 0.01)
    for (let step = 0.4; step < len; step += 0.4) {
      const x = p.x + dx / len * step - dz / len * side
      const z = p.z + dz / len * step + dx / len * side
      const feet = at(x, y, z)
      if (!feet) return null
      if (solid(feet)) {
        if (solid(at(x, y + 1, z)) || solid(at(x, y + 2, z))) return null
        if (step <= 1.6) jump = true
        y++
      } else if (!solid(at(x, y - 1, z))) {
        y--
        if (!solid(at(x, y - 1, z))) return null // a real drop: not at a run
      }
      const here = at(x, y, z)
      if (solid(at(x, y + 1, z)) || NOT_THROUGH.test(here?.name || '') || NOT_ON.test(at(x, y - 1, z)?.name || '')) return null
    }
  }
  return { jump }
}

/** Can it walk backwards here (away from `from`)? Floor, no wall, nothing nasty for the next block and a half. */
function roomBehind (bot, from) {
  const p = bot.entity.position
  const dx = p.x - from.x
  const dz = p.z - from.z
  const len = Math.hypot(dx, dz) || 1
  const at = (x, y, z) => { try { return bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z)), false) } catch { return null } }
  for (const step of [0.8, 1.5]) {
    const x = p.x + dx / len * step
    const z = p.z + dz / len * step
    const feet = at(x, p.y + 0.1, z)
    const floor = at(x, p.y - 0.9, z)
    if (!feet || !floor) return true // nothing known about it: as before
    if (feet.boundingBox === 'block' || at(x, p.y + 1.1, z)?.boundingBox === 'block') return false
    if (/lava|fire|water|cactus|berry|powder_snow|cobweb/.test(feet.name) || /lava|magma|campfire|cactus/.test(floor.name)) return false
    if (floor.boundingBox !== 'block' && at(x, p.y - 1.9, z)?.boundingBox !== 'block') return false
  }
  return true
}

const TIER = { netherite: 6, diamond: 5, iron: 4, stone: 3, copper: 3, golden: 2, wooden: 1 }
const tierOf = (name) => TIER[String(name).split('_')[0]] || 0

function durabilityLeft (item) {
  if (!item || !item.maxDurability) return Infinity
  return item.maxDurability - (item.durabilityUsed || 0)
}

/** Which potion is this? Works with 1.20.5+ item components and older NBT. */
function potionType (item) {
  if (!item) return null
  const comp = item.componentMap?.get?.('potion_contents')?.data
  if (comp) {
    if (comp.potionId !== undefined && comp.potionId !== null) return POTION_IDS[comp.potionId] || null
    if (comp.customEffects?.length) return `custom_${comp.customEffects[0].effect ?? comp.customEffects[0].id}`
  }
  const nbt = item.nbt?.value?.Potion?.value
  return nbt ? String(nbt).replace(/^minecraft:/, '') : null
}

const baseEffect = (type) => String(type || '').replace(/^(long|strong)_/, '')

/** Everything combat-relevant the bot is carrying. */
function readKit (bot, main = null) {
  const offSlot = safe(() => bot.getEquipmentDestSlot('off-hand'))
  const offhand = offSlot !== undefined ? bot.inventory.slots[offSlot] : null
  const all = offhand ? [...bot.inventory.items(), offhand] : bot.inventory.items()
  const usable = all.filter((i) => durabilityLeft(i) > 1)
  const best = (re) => usable.filter((i) => re.test(i.name)).sort((a, b) => tierOf(b.name) - tierOf(a.name))[0] || null
  const find = (name) => all.find((i) => i.name === name) || null
  const count = (re) => all.filter((i) => re.test(i.name)).reduce((a, i) => a + i.count, 0)
  const kit = {
    sword: best(/_sword$/),
    axe: best(/_axe$/),
    mace: find('mace'),
    trident: find('trident'),
    spear: best(/_spear$/),
    bow: find('bow'),
    crossbow: find('crossbow'),
    arrows: count(/^(arrow|spectral_arrow|tipped_arrow)$/),
    shield: find('shield'),
    offhand,
    totem: find('totem_of_undying'),
    gap: find('golden_apple'),
    egap: find('enchanted_golden_apple'),
    pearl: find('ender_pearl'),
    windCharge: find('wind_charge'),
    cobweb: find('cobweb'),
    waterBucket: find('water_bucket'),
    drink: {},
    splash: {},
    lingering: {}
  }
  for (const i of all) {
    if (!/potion$/.test(i.name)) continue
    const type = potionType(i)
    if (!type) continue
    const bucket = i.name === 'splash_potion' ? kit.splash : i.name === 'lingering_potion' ? kit.lingering : kit.drink
    const key = baseEffect(type)
    // Prefer the strong variant.
    if (!bucket[key] || /^strong_/.test(type)) bucket[key] = i
  }
  // Its own weapon first, when it has made one its own; the spear last for everyone else.
  // No real weapon: the pickaxe or shovel it carries beats bare hands.
  kit.tool = !kit.sword && !kit.axe ? (usable.filter((i) => /_(pickaxe|shovel)$/.test(i.name)).sort((a, b) => require('./threat').weaponDps(b.name) - require('./threat').weaponDps(a.name))[0] || null) : null
  kit.melee = (main && kit[main]) || kit.sword || kit.axe || kit.trident || kit.mace || kit.spear || kit.tool || null
  return kit
}

function hasEffect (bot, name) {
  const e = bot.registry.effectsByName?.[name]
  return Boolean(e && bot.entity?.effects?.[e.id])
}

function isOnFire (entity) {
  return Boolean((entity?.metadata?.[0] ?? 0) & 0x01)
}

/** Is this entity holding up a shield right now? */
function isBlocking (bot, entity) {
  const keys = bot.registry.entitiesByName?.[entity.name]?.metadataKeys
  const idx = keys ? keys.indexOf('living_entity_flags') : -1
  if (idx < 0) return false
  const flags = entity.metadata?.[idx] ?? 0
  if (!(flags & 0x01)) return false
  const offhand = Boolean(flags & 0x02)
  const held = offhand ? entity.equipment?.[1] : entity.heldItem
  return held?.name === 'shield'
}

/** Attack cooldown (ms) for the held item on 1.9+ combat. Swapping items resets it. */
/** Turn to a hotbar slot that holds no spear (plain hits don't count with one in the hand). → true when it did. */
function putSpearAway (bot) {
  try {
    const start = bot.inventory.hotbarStart ?? 36
    for (let i = 0; i < 9; i++) {
      const it = bot.inventory.slots[start + i]
      if (!it || !spear.isSpear(it.name)) { if (bot.quickBarSlot !== i) bot.setQuickBarSlot(i); return true }
    }
  } catch { /* stays as it is */ }
  return false
}

function attackCooldown (bot) {
  if (bot.registry.version['<']('1.9')) return 120 // old combat: just click fast
  const n = bot.heldItem?.name || ''
  if (n.endsWith('_sword')) return 625
  if (n === 'trident') return 910
  if (spear.isSpear(n)) return spear.cooldown(n)
  if (n === 'mace') return 1670
  if (n.endsWith('_axe')) return /^(wooden|stone|copper)_/.test(n) ? 1250 : n.startsWith('iron') ? 1110 : 1000
  if (n.endsWith('_pickaxe')) return 830
  if (n.endsWith('_shovel')) return 1000
  if (n.endsWith('_hoe')) return /^(wooden|golden)_/.test(n) ? 1000 : /^(stone|copper)_/.test(n) ? 500 : n.startsWith('iron') ? 333 : 250
  return 250
}

function safe (fn) { try { return fn() } catch { return undefined } }

/** Rough line of sight to an entity (checks the block at its head). */
function canSee (bot, entity) {
  const head = bot.blockAt(entity.position.offset(0, (entity.height || 1.8) * 0.8, 0))
  if (!head) return false
  return safe(() => bot.canSeeBlock(head)) ?? true
}

/** Hold an item in the main hand. Returns true if it actually swapped. */
async function hold (bot, item) {
  if (!item) return false
  if (bot.heldItem && bot.heldItem.type === item.type && bot.heldItem.name === item.name) return false
  await bot.equip(item, 'hand')
  return true
}

// ---------------------------------------------------------------------------
// Projectiles
// ---------------------------------------------------------------------------

const PROJECTILES = {
  arrow: { speed: 3.0, gravity: 0.05, drag: 0.99 },
  crossbow: { speed: 3.15, gravity: 0.05, drag: 0.99 },
  splash: { speed: 0.5, gravity: 0.05, drag: 0.99 },
  pearl: { speed: 1.5, gravity: 0.03, drag: 0.99 },
  wind_charge: { speed: 1.5, gravity: 0, drag: 1 },
  snowball: { speed: 1.5, gravity: 0.03, drag: 0.99 }
}

/**
 * Yaw/pitch to hit `to` from `from` with a projectile (simulated per tick:
 * move, drag, gravity — like the game). Prefers the flattest arc.
 */
function solveAim (from, to, { speed, gravity, drag }) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const dy = to.y - from.y
  const d = Math.hypot(dx, dz)
  const yaw = Math.atan2(-dx, -dz)
  let best = null
  for (let deg = -85; deg <= 60; deg += 0.5) {
    const pitch = (deg * Math.PI) / 180
    let x = 0; let y = 0
    let vx = speed * Math.cos(pitch); let vy = speed * Math.sin(pitch)
    for (let t = 1; t <= 150; t++) {
      x += vx; y += vy
      vx *= drag; vy = vy * drag - gravity
      if (x >= d) {
        const err = Math.abs(y - dy)
        if (!best || err < best.err - 0.05) best = { yaw, pitch, ticks: t, err }
        break
      }
      if (vy < 0 && y < dy - 4) break
    }
    if (best && best.err < 0.3) break // flattest good-enough arc
  }
  return best
}

/** Aim at a (moving) entity, leading it by the projectile's flight time. */
function aimAtEntity (bot, entity, profile) {
  const from = bot.entity.position.offset(0, 1.52, 0)
  let target = entity.position.offset(0, (entity.height || 1.8) * 0.6, 0)
  let aim = solveAim(from, target, profile)
  for (let i = 0; i < 2 && aim && entity.velocity; i++) {
    const lead = Math.min(aim.ticks, 40)
    target = entity.position.offset(entity.velocity.x * lead, (entity.height || 1.8) * 0.6, entity.velocity.z * lead)
    aim = solveAim(from, target, profile)
  }
  return aim
}

/**
 * In a fight the camera follows the aim with a lag (look.js). Before anything that goes where it points (a throw, a
 * jab, a bucket), wait until it is really there.
 */
const aimed = (bot, maxMs) => bot._human?.settle?.(maxMs)

/** Throw a throwable (splash potion, pearl, wind charge, snowball) at a point or entity, or at your own feet. */
async function throwItem (bot, item, target, profileName, aimErrorDeg = 0) {
  await hold(bot, item)
  if (target === 'feet') {
    await bot.look(bot.entity.yaw, -Math.PI / 2, true)
    await aimed(bot)
  } else {
    const profile = PROJECTILES[profileName]
    const aim = target.position && target.id !== undefined
      ? aimAtEntity(bot, target, profile)
      : solveAim(bot.entity.position.offset(0, 1.52, 0), target, profile)
    if (!aim) return false
    const [ey, ep] = aimNoise(aimErrorDeg)
    await bot.look(aim.yaw + ey, aim.pitch + ep, true)
    await aimed(bot)
  }
  bot.activateItem()
  await sleep(80)
  return true
}

/** Random aim error (radians) for less skilled players. */
function aimNoise (deg) {
  if (!deg) return [0, 0]
  const r = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5 // roughly normal, -1..1
  return [r() * deg * Math.PI / 180, r() * deg * 0.7 * Math.PI / 180]
}

/** Full ability when no intelligence profile is given (tests, scripts). */
const FULL_PROFILE = { skill: 1, reactionMs: 60, aimErrorDeg: 0, missChance: 0, cooldownDiscipline: 1, critChance: 1, maceQuality: 1, can: () => true, mainWeapon: null, spear: spear.abilities('main', 7) }

/** Drink or eat something (potion, golden apple...). */
async function consume (bot, item, signal) {
  await hold(bot, item)
  const done = bot.consume()
  done.catch(() => {})
  await Promise.race([done, abortableSleep(3500, signal)])
}

// ---------------------------------------------------------------------------
// The fight loop
// ---------------------------------------------------------------------------

/**
 * Fight `entity` with `style` (from learning.js). Returns
 * { outcome: 'win'|'fled'|'escaped'|'timeout', hitsLanded, hitsTaken, healthLost, durationMs, used }.
 */
/** A player's health from its entity metadata (index 9 since 1.17, 8 before), or null when the server hides it. */
function playerHealth (bot, e) {
  const v = Number(e?.metadata?.[bot.registry?.version?.['>=']?.('1.17') ? 9 : 8])
  return Number.isFinite(v) && v > 0 && v <= 40 ? v : null
}

const fightjudge = require('./fightjudge')
const { ownDps, MOBS: THREAT_MOBS } = require('./threat')
const ARMOR_TOTAL = { leather: 7, golden: 11, chainmail: 12, iron: 15, diamond: 20, netherite: 20, turtle: 8 }

/** How much of a hit armor takes off (0..0.8), from the pieces' names. */
function armorCut (names) {
  const points = (names || []).filter(Boolean).reduce((a, n) => a + (ARMOR_TOTAL[String(n).split('_')[0]] || 0) / 4, 0)
  return Math.min(0.8, points * 0.04)
}

async function fight (ctx, entity, style, maxSeconds) {
  const { bot, signal, log } = ctx
  const prof = ctx.intel?.combatProfile?.() || FULL_PROFILE
  const can = prof.can
  const sp = prof.spear || spear.abilities('none', 0)
  const started = Date.now()
  const startHealth = bot.health
  const end = started + maxSeconds * 1000
  // Mob-specific tactics need experience; anyone runs from a warden.
  const known = entity.type === 'player' ? { player: true } : (MOB_TACTICS[entity.name] || {})
  const tactics = can('mobTactics') ? { ...known, splits: known.splits && can('splitChase') } : { player: known.player, flee: known.flee }
  const used = { potions: 0, gaps: 0, totems: 0, pearls: 0, arrows: 0, smashes: 0, webs: 0, axeBreaks: 0, jabs: 0, charges: 0 }
  // Zombies, spiders and the like have to touch it: a practised fighter doesn't let them.
  const keep = isPrey(entity) || tactics.player || tactics.ranged || tactics.rush || tactics.waitForSwoop || tactics.splits ? 0 : keepOff(entity, prof)
  if (tactics.flee) return { outcome: 'fled', hitsLanded: 0, hitsTaken: 0, healthLost: 0, durationMs: 0, used }

  // An animal is no fight: nothing to dodge or block, only something quick to keep up with.
  const prey = isPrey(entity)
  if (prey) style = { ...style, strafe: false, crit: false, shield: false, backOff: false, wtap: false }

  let target = entity
  // Trying a spear out (spear.Practice): it fights with it while the fight is safe, and puts it away when it isn't.
  const practice = { on: false, putAway: false }
  const weaponNow = () => (practice.on ? 'spear' : prof.mainWeapon)
  let kit = readKit(bot, weaponNow())
  if (sp.role === 'learner' && kit.spear && spear.supported(bot) && !tactics.onlyRanged && bot.health >= 14 && (!tactics.player || style.sparStop || (sp.stage ?? 0) >= 3)) {
    practice.on = true
    kit = readKit(bot, weaponNow())
    log?.info?.('A fight to practise the spear on.')
  }
  let kitAt = Date.now()
  const s = {
    hitsLanded: 0, hitsTaken: 0, lastAttack: 0, lastSwap: 0, targetSwingAt: 0, comboStep: 0,
    jumping: false, jumpAt: 0, wtapUntil: 0, backOffUntil: 0, strafeDir: Math.random() < 0.5 ? 'left' : 'right',
    nextStrafeSwitch: 0, shieldUp: false, nextSustainAt: 0, nextGapAt: 0, nextOffensiveAt: 0, nextMaceAt: 0,
    nextBowAt: 0, buffed: false, splitKills: 0,
    // The spear (spear.js): when it last jabbed and charged, jabs that hit nothing, the last distance (for closing speed).
    lastJabAt: 0, lastChargeAt: 0, jabMisses: 0, jabHitsAt: 0, jabHits: 0, stabBroken: false, lastD: null, lastDAt: 0, closing: 0,
    // Reading the fight (fightjudge.js): damage each way, tactical retreats.
    dmgTaken: 0, dmgDealt: 0, lastHp: bot.health, lastTheirHp: null, nextJudgeAt: 0, resetUntil: 0, resetHealed: false, resets: 0, pushedLow: 0, lastCall: null, chasedSince: 0
  }
  const fightStart = Date.now()
  const slotName = (d) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name)
  /** Everything the judge needs, from what the fight has shown so far. */
  const judgeView = (kit, d) => {
    const elapsed = (Date.now() - fightStart) / 1000
    const myCut = armorCut(['head', 'torso', 'legs', 'feet'].map(slotName))
    const isPlayer = target.type === 'player'
    const theirCut = isPlayer ? armorCut((target.equipment || []).slice(2).map((i) => i?.name)) : 0
    const mob = THREAT_MOBS[target.name]
    const weapon = kit.mace && style.mace ? 'mace' : (kit.melee?.name || '')
    const foods = bot.registry.foodsByName || {}
    const food = bot.inventory.items().some((i) => foods[i.name] && !/rotten|spider_eye|poisonous|pufferfish|golden_apple/.test(i.name))
    return {
      myHp: bot.health,
      theirHp: playerHealth(bot, target),
      theirMax: mob?.hp || 20,
      elapsed,
      dealtObserved: elapsed >= 3 ? s.dmgDealt / elapsed : null,
      takenObserved: elapsed >= 3 ? s.dmgTaken / elapsed : null,
      dealtEst: ownDps({ weapon, skill: prof.skill }) * (1 - theirCut),
      takenEst: (isPlayer ? ownDps({ weapon: target.heldItem?.name || '', skill: 0.6 }) : (mob ? mob.dmg * mob.rate : 3)) * (1 - myCut),
      sustain: { gaps: can('gaps') ? (kit.gap?.count || 0) + (kit.egap?.count || 0) : 0, healPots: (kit.drink.healing ? 1 : 0) + (kit.splash.healing ? 1 : 0), totem: Boolean(kit.totem && (can('totemSwap') || slotName('off-hand') === 'totem_of_undying')), food },
      // Most mobs are slower than a sprinting player; another player isn't, and neither are a few fast mobs.
      escape: { pearl: Boolean(kit.pearl && can('pearlEscape')), faster: !isPlayer && !/spider|enderman|phantom|piglin_brute|hoglin|ravager|warden|vex|breeze|blaze|ghast/.test(target.name || ''), chased: d < 10 },
      skill: prof.skill,
      level: prof.level ?? 7,
      risk: ctx.risk?.() ?? ctx.config?.mind?.riskTolerance ?? 0.5,
      oneLife: Boolean(ctx.oneLife?.()),
      retreatHealth: style.retreatHealth,
      resets: s.resets,
      friendly: Boolean(style.sparStop)
    }
  }
  let outcome = 'timeout'

  const onHurt = (e) => {
    if (e === target && Date.now() - s.lastJabAt < 450) { if (s.jabHitsAt < s.lastJabAt) s.jabHits++; s.jabHitsAt = Date.now() }
    if (e === target && Date.now() - s.lastAttack < 400) s.hitsLanded++
    if (e === bot.entity) s.hitsTaken++
  }
  const onSwing = (e) => { if (e === target) s.targetSwingAt = Date.now() }
  const onDead = (e) => { if (e === target) s.targetDied = true }
  bot.on('entityHurt', onHurt)
  bot.on('entitySwingArm', onSwing)
  bot.on('entityDead', onDead)

  const offhandShield = () => bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]?.name === 'shield'
  const lowerShield = () => { if (s.shieldUp) { bot.deactivateItem(); s.shieldUp = false } }
  const setStrafe = (dir) => {
    bot.setControlState('left', dir === 'left')
    bot.setControlState('right', dir === 'right')
  }
  const stopMoving = () => { for (const c of ['forward', 'back', 'left', 'right', 'sprint', 'jump']) bot.setControlState(c, false) }
  const dist = () => bot.entity.position.distanceTo(target.position)
  const eye = () => target.position.offset(0, (target.height || 1.8) * 0.85, 0)
  /** Is the arm (nearly) ready for the next full swing? */
  const soon = () => attackCooldown(bot) * prof.cooldownDiscipline - (Date.now() - Math.max(s.lastAttack, s.lastSwap)) < 120
  const swap = async (item) => { lowerShield(); if (await hold(bot, item)) s.lastSwap = Date.now() }

  try {
    if (bot.vehicle) {
      // On its own horse with a spear, and knowing how: lance passes first. Then down, the rest is on foot.
      if (kit.spear && sp.mounted && spear.supported(bot) && !tactics.onlyRanged) used.charges += await lancePasses(ctx, target, kit, s, style)
      if (bot.vehicle) await require('./riding').getOff(bot).catch(() => {})
    }
    if (style.shield !== false && kit.shield && !offhandShield() && !(kit.offhand?.name === 'totem_of_undying')) {
      await bot.equip(kit.shield, 'off-hand').catch(() => {})
    }

    while (Date.now() < end) {
      throwIfAborted(signal)
      if (Date.now() - kitAt > 2000) { kit = readKit(bot, weaponNow()); kitAt = Date.now() }

      // --- Target gone?
      if (!target.isValid || !bot.entities[target.id]) {
        // Slimes and magma cubes split: finish off the little ones too.
        if (tactics.splits && s.splitKills < 8) {
          const next = Object.values(bot.entities)
            .filter((e) => e.name === entity.name && e.isValid && e.position.distanceTo(bot.entity.position) < 10)
            .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
          if (next) { target = next; s.splitKills++; continue }
        }
        // A player who vanishes without dying logged off, teleported or ran out of sight: that is not a win.
        const lastHp = target.type === 'player' ? playerHealth(bot, target) : null
        outcome = target.type !== 'player' || s.targetDied || (lastHp !== null && lastHp <= 0) ? 'win' : 'escaped'
        break
      }
      if (target.type === 'player' && s.targetDied) { outcome = 'win'; break } // down: whoever respawns is a new fight
      if (style.over?.()) { outcome = 'over'; break }
      if (ctx.isPaused?.()) { stopMoving(); await abortableSleep(50, signal); continue } // typing
      if (style.sparStop) { // a friendly spar: whoever gets low first, it's over
        if (bot.health <= style.sparStop) { outcome = 'spar_lost'; break }
        const th = playerHealth(bot, target)
        if (th !== null && th <= style.sparStop) { outcome = 'spar_won'; break }
      }
      const d = dist()
      if (d > 32) { outcome = 'escaped'; break }
      const now = Date.now()
      if (s.lastD !== null && now - s.lastDAt >= 250) { s.closing = 0.5 * s.closing + 0.5 * ((s.lastD - d) / ((now - s.lastDAt) / 1000)); s.lastD = d; s.lastDAt = now } else if (s.lastD === null) { s.lastD = d; s.lastDAt = now }
      // What the fight is showing: damage taken and dealt so far.
      if (bot.health < s.lastHp) s.dmgTaken += s.lastHp - bot.health
      s.lastHp = bot.health
      const th = playerHealth(bot, target)
      if (th !== null) { if (s.lastTheirHp !== null && th < s.lastTheirHp) s.dmgDealt += s.lastTheirHp - th; s.lastTheirHp = th }
      // Push, back off to heal, or get out? (fightjudge.js) Twice a second, once it has taken a hit.
      if (now >= s.nextJudgeAt && bot.health < startHealth && !style.sparStop) {
        s.nextJudgeAt = now + 500
        const view = judgeView(kit, d)
        const call = fightjudge.judge(view)
        if (call.call !== s.lastCall?.call || now - (s.lastCall?.at || 0) > 4000) {
          if (call.call !== 'push' || bot.health <= style.retreatHealth) log?.debug?.(`fight read: ${fightjudge.describe(view, call)}`)
          ctx.notify?.('fightRead', { text: fightjudge.describe(view, call), call: call.call, why: call.why, winChance: call.winChance, target: target.username || target.name })
          s.lastCall = { ...call, at: now }
        }
        if (call.call === 'flee') { outcome = 'fled'; s.fledWhy = call.why; break }
        if (call.call === 'push' && bot.health <= style.retreatHealth) s.pushedLow++
        if (call.call === 'reset' && now >= s.resetUntil) {
          s.resets++
          s.resetUntil = now + 6500
          s.resetHealed = false
          log?.info?.(`Backing off to heal (${Math.round(bot.health)} hp), then back in.`)
        }
      }
      // --- A tactical retreat: break away, heal, come back (it isn't running away).
      if (now < s.resetUntil) {
        lowerShield()
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        const away = bot.entity.position.minus(target.position)
        const run = async () => {
          await bot.lookAt(bot.entity.position.plus(away.scaled(6 / Math.max(0.5, d))).offset(0, 1.6, 0), true)
          setStrafe(null)
          bot.setControlState('back', false); bot.setControlState('forward', true); bot.setControlState('sprint', true); bot.setControlState('jump', bot.entity.onGround)
        }
        if (!s.resetHealed && d >= 8) {
          // Room to breathe: eat the best thing it has.
          stopMoving()
          const foods = bot.registry.foodsByName || {}
          const item = kit.gap || kit.egap || kit.drink.healing || bot.inventory.items().filter((i) => foods[i.name] && !/rotten|spider_eye|poisonous|pufferfish/.test(i.name)).sort((a, b) => (foods[b.name].foodPoints || 0) - (foods[a.name].foodPoints || 0))[0]
          if (item) { await consume(bot, item, signal).catch(() => {}); if (/golden_apple/.test(item.name)) used.gaps++; else if (/potion/.test(item.name)) used.potions++ }
          s.resetHealed = true
          s.resetUntil = Date.now() + (item && !/golden_apple|potion/.test(item.name) ? 3000 : 600) // plain food: a moment for it to heal
          kit = readKit(bot, weaponNow()); kitAt = Date.now()
          continue
        }
        // A good player turns on someone glued to their back: the hit they didn't see coming.
        if (!s.resetHealed && target.type === 'player' && (prof.level ?? 7) >= 4 && d < 3.2) {
          s.chasedSince ||= now
          if (now - s.chasedSince > 1200 && (s.lastCall?.winChance ?? 0) >= 0.35) { s.resetUntil = 0; s.chasedSince = 0; s.feints = (s.feints || 0) + 1; continue }
        } else s.chasedSince = 0
        await run()
        await abortableSleep(50, signal)
        continue
      }
      if (s.resetUntil && now >= s.resetUntil) { s.resetUntil = 0; bot.setControlState('jump', false) }

      // --- Sustain: stay alive first.
      if (now >= s.nextSustainAt) {
        const usedSomething = await sustain(ctx, kit, s, target, d, used, { stopMoving, lowerShield, can })
        s.nextSustainAt = Date.now() + prof.reactionMs // slower players notice low health later
        if (usedSomething) { kit = readKit(bot, weaponNow()); kitAt = Date.now(); s.nextSustainAt += 400; continue }
      }
      // --- Buff up before a serious fight, while there's still distance.
      if (!s.buffed && can('preBuffs') && (tactics.player || tactics.fire || entity.name === 'warden') && d > 6) {
        s.buffed = true
        const wants = ['strength', 'swiftness', ...(tactics.fire ? ['fire_resistance'] : [])]
        for (const w of wants) {
          const effect = { strength: 'Strength', swiftness: 'Speed', fire_resistance: 'FireResistance' }[w]
          if (kit.drink[w] && !hasEffect(bot, effect)) { stopMoving(); await consume(bot, kit.drink[w], signal); used.potions++ }
        }
        kit = readKit(bot, weaponNow())
        continue
      }

      // --- Mace: wind-charge launch and smash, or drop on them from above.
      if (kit.mace && can('maceBasic') && (style.mace || !kit.melee || kit.melee === kit.mace) && now >= s.nextMaceAt && !tactics.onlyRanged) {
        const above = bot.entity.position.y - target.position.y
        const horiz = Math.hypot(target.position.x - bot.entity.position.x, target.position.z - bot.entity.position.z)
        if (kit.windCharge && bot.entity.onGround && horiz < 3.5 && now - s.lastAttack > 1200) {
          s.nextMaceAt = now + 3500
          if (await maceSmash(ctx, target, kit, s, prof.maceQuality)) used.smashes++
          kit = readKit(bot, weaponNow())
          continue
        }
        if (above >= 3 && horiz < 4 && bot.entity.velocity.y < -0.3) {
          await swap(kit.mace)
          await bot.lookAt(eye(), true)
          if (d <= 3.5) { bot.attack(target); s.lastAttack = Date.now(); used.smashes++; s.nextMaceAt = Date.now() + 1500 }
        }
      }

      // --- Ranged: bow/crossbow at distance (or when melee makes no sense).
      const launcher = (can('bow') && kit.bow) || (can('crossbow') && kit.crossbow)
      const wantsRange = launcher && kit.arrows > 0 && !tactics.noProjectiles &&
        (tactics.onlyRanged || ((style.ranged || tactics.preferBow) && d > 5) || d > 12) && d < 50
      if (wantsRange && now >= s.nextBowAt && canSee(bot, target)) {
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        lowerShield()
        const shot = await shoot(ctx, target, kit, s, style, prof)
        if (shot) used.arrows++
        s.nextBowAt = Date.now() + 150
        kit = readKit(bot, weaponNow())
        continue
      }

      // --- Offensive splash potions (mind the undead).
      if (now >= s.nextOffensiveAt && can('throwPotions') && d >= 3 && d <= 9) {
        // Knowing that harming heals undead takes experience.
        const undead = UNDEAD.has(target.name) && can('undeadAware')
        const pick = undead
          ? kit.splash.healing
          : kit.splash.harming || (target.type === 'player' ? kit.splash.weakness || kit.splash.slowness : null) || kit.splash.poison
        if (pick) {
          s.nextOffensiveAt = now + 6000
          await throwItem(bot, pick, target, 'splash', prof.aimErrorDeg)
          used.potions++
          kit = readKit(bot, weaponNow())
          continue
        }
      }

      // --- Cobweb under an approaching player.
      if (kit.cobweb && can('cobweb') && tactics.player && used.webs < 2 && d <= 3.2 && now - s.lastAttack > 300) {
        if (await webTarget(bot, target, kit)) { used.webs++; kit = readKit(bot, weaponNow()); continue }
      }

      // --- Spear: reach. Lower it on the way in, poke from outside their reach, lunge to close the gap (spear.js).
      // Who uses it (spear.role): a spear main fights with it; someone who knows its tricks uses it next to a real
      // weapon; anyone else only jabs with it when it's all they have.
      if (practice.on && (bot.health <= 10 || s.stabBroken)) {
        // This stopped being a fight to learn in: the weapon it knows comes out.
        practice.on = false
        practice.putAway = true
        kit = readKit(bot, weaponNow())
        log?.info?.('Putting the spear away for this one.')
      }
      const spearUse = Boolean(kit.spear && spear.supported(bot) && !s.stabBroken && (kit.melee === kit.spear ? sp.jab : (sp.role === 'main' || sp.role === 'expert')))
      const spearOnly = spearUse && kit.melee === kit.spear
      if (spearUse && !tactics.onlyRanged && now >= s.backOffUntil) {
        const holding = bot.heldItem?.name === kit.spear.name
        const move = spear.plan({
          d, only: spearOnly, los: canSee(bot, target), name: kit.spear.name, holding,
          sinceJabMs: now - s.lastJabAt, sinceSwapMs: now - s.lastSwap, sinceChargeMs: now - s.lastChargeAt,
          canPoke: sp.poke, canCharge: sp.charge, runUp: sp.runUp, canLunge: sp.lunge,
          falling: !bot.entity.onGround && bot.entity.velocity.y < -0.5, gliding: Boolean(bot.entity.elytraFlying),
          lunge: (kit.spear.enchants || []).find((e) => e.name === 'lunge')?.lvl || 0, food: bot.food, closing: s.closing
        })
        if (move?.act === 'ready') { await swap(kit.spear) } else if (move?.act === 'back') { s.backOffUntil = now + 300 } else if (move?.act === 'charge') {
          s.lastChargeAt = now
          if (await spearCharge(ctx, target, kit, s)) used.charges++
          continue
        } else if (move?.act === 'jab' || move?.act === 'lunge') {
          // A jab that keeps hitting nothing at this range means the server didn't take it: back to plain swings.
          if (s.lastJabAt && s.jabHitsAt < s.lastJabAt) { if (++s.jabMisses >= 4) { s.stabBroken = true; log?.debug?.('spear jabs are not landing: using plain attacks'); continue } } else s.jabMisses = 0
          if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
          lowerShield()
          await bot.lookAt(target.position.offset(0, (target.height || 1.8) * 0.6, 0), true)
          await aimed(bot, 250) // the point has to be on them,
          await abortableSleep(55, signal) // and the look has to reach the server before the stab does
          if (Math.random() < prof.missChance + (sp.clumsy || 0)) bot.swingArm('right') // wide of them
          else spear.jab(bot)
          s.lastJabAt = s.lastAttack = Date.now()
          used.jabs++
          if (style.wtap && can('wtap') && resets(prof.like)) s.wtapUntil = Date.now() + 90
          continue
        }
      }
      // With only a spear, the fight is about distance: keep them on the end of it.
      if (spearOnly && now >= s.backOffUntil && !tactics.rush) {
        if (d > 4.1) {
          lowerShield(); setStrafe(null); bot.setControlState('back', false)
          if (!bot.pathfinder.goal) bot.pathfinder.setGoal(new goals.GoalFollow(target, 3), true)
        } else {
          if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
          await bot.lookAt(eye(), true)
          bot.setControlState('forward', false); bot.setControlState('sprint', false)
          bot.setControlState('back', d < 2.9)
          if (style.strafe && can('strafe')) {
            setStrafe(strafeStep(s, now, prof.skill, Math.random, 1, prof.like))
          } else setStrafe(null)
        }
        await abortableSleep(50, signal)
        continue
      }

      // --- Movement.
      // Someone who runs is run down: sprint held straight at them while the ground allows it. A planned route stops
      // and starts too much to catch anything.
      const lane = (prey || tactics.player) && d > 1.2 && d < 9 && now >= s.backOffUntil && !bot.entity.isInWater ? straightTo(bot, target.position) : null
      if (s.hop) { s.hop = false; bot.setControlState('jump', false) }
      if (now < s.backOffUntil) {
        lowerShield()
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        await bot.lookAt(eye(), true)
        setStrafe(null)
        bot.setControlState('forward', false)
        bot.setControlState('sprint', false)
        bot.setControlState('back', roomBehind(bot, target.position))
      } else if (keep && d > 3.4 && d < 5 && (!soon() || (s.wasD && s.wasD - d > 0.03))) {
        // Knocked back, and the arm isn't ready, or it is on its way: let it come instead of running into it.
        s.wasD = d
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        await bot.lookAt(eye(), true)
        setStrafe(null)
        for (const c of ['forward', 'back', 'sprint']) bot.setControlState(c, false)
      } else if (d > 3.4 && lane) {
        lowerShield()
        setStrafe(null)
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        await bot.lookAt(eye(), true)
        bot.setControlState('back', false)
        bot.setControlState('forward', true)
        bot.setControlState('sprint', true)
        if (lane.jump && bot.entity.onGround) { s.hop = true; bot.setControlState('jump', true) }
      } else if (d > 3.4) {
        lowerShield()
        setStrafe(null)
        bot.setControlState('back', false)
        // Closing on archers: shield up and weave.
        if (tactics.ranged && can('shieldBlock') && offhandShield() && d < 16) {
          bot.activateItem(true); s.shieldUp = true
        }
        if (!bot.pathfinder.goal) bot.pathfinder.setGoal(new goals.GoalFollow(target, keep ? 3 : 2), true)
      } else {
        // --- Melee.
        if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
        await bot.lookAt(eye(), true)
        // Room to breathe: its fist reaches 1.4 blocks, a sword 3. Step in for the swing, out while it recharges.
        const coming = keep && s.wasD && s.wasD - d > 0.03 // it walks into the swing by itself
        s.wasD = d
        const tooClose = Boolean(keep) && (d < keep - 0.3 || (d < keep && !soon())) && roomBehind(bot, target.position)
        bot.setControlState('back', tooClose)
        const wantForward = now >= s.wtapUntil && !tactics.waitForSwoop && (keep ? d > (coming ? 3.15 : 2.9) && soon() : d > (prey ? 1.3 : 2.2))
        bot.setControlState('forward', Boolean(wantForward || tactics.rush))
        // A critical hit only counts when it isn't sprinting: the sprint key comes up for the jump and the swing.
        bot.setControlState('sprint', Boolean(wantForward || tactics.rush) && !s.jumping)
        if (prey && lane?.jump && bot.entity.onGround) { s.hop = true; bot.setControlState('jump', true) }
        if (style.strafe && can('strafe') && !tactics.rush) {
          setStrafe(strafeStep(s, now, prof.skill, Math.random, 1, prof.like))
        } else {
          setStrafe(null)
        }

        // Pick the weapon for the next hit.
        const blocking = isBlocking(bot, target)
        let weapon = kit.melee
        if (blocking && kit.axe && can('axeVsShield')) weapon = kit.axe // axes knock shields down for 5 seconds
        else if (style.combo && can('combo') && kit.axe && kit.sword) weapon = s.comboStep % 3 === 0 ? kit.axe : kit.sword // heavy axe crit, then quick sword hits
        else if (kit.sword) weapon = kit.sword
        // With a spear in the hand the server takes only stabs (26.1), so plain swings need another item there.
        if (s.stabBroken && weapon && spear.isSpear(weapon.name)) weapon = kit.sword || kit.axe || null
        if (weapon) await swap(weapon)
        else if (spear.isSpear(bot.heldItem?.name)) putSpearAway(bot)

        const cooldown = attackCooldown(bot)
        // Beginners click before the cooldown is back (weak hits); good players wait for it.
        const ready = now - Math.max(s.lastAttack, s.lastSwap) >= cooldown * (blocking ? 0.9 : 1) * prof.cooldownDiscipline

        // Shield up between swings while they swing at us (after the player's reaction time).
        const sinceSwing = now - s.targetSwingAt
        if (style.shield && can('shieldBlock') && offhandShield() && !ready && sinceSwing >= prof.reactionMs * 0.5 && sinceSwing < 600 + prof.reactionMs && !s.shieldUp) {
          bot.activateItem(true)
          s.shieldUp = true
        }

        if (ready) {
          // Running in, the first blow is a running one: it knocks it back. A jump there lands on top of it.
          const running = keep && (Math.hypot(bot.entity.velocity.x, bot.entity.velocity.z) > 0.12 || d < keep - 0.3)
          if (style.crit && !running && !s.jumping && bot.entity.onGround && !bot.entity.isInWater && cooldown >= 500 && !blocking && Math.random() < critShare(prof)) {
            bot.setControlState('jump', true)
            s.jumping = true
            s.jumpAt = now
          }
          if (s.jumping && !bot.entity.onGround) bot.setControlState('jump', false)
          const falling = s.jumping && !bot.entity.onGround && bot.entity.velocity.y < -0.05
          if (!s.jumping || falling || now - s.jumpAt > 600) {
            s.jumping = false
            bot.setControlState('jump', false)
            lowerShield()
            // A click counts when the crosshair is on them. Who knows that waits the moment it takes; others just click.
            s.patient ??= Math.random() < prof.skill
            s.readyAt ||= now
            const offIt = s.patient && now - s.readyAt < 900 && d > 1 && aimedNow(bot, target) === false
            if (d <= 3.4 && !offIt) {
              s.patient = null
              s.readyAt = 0
              if (Math.random() < prof.missChance) bot.swingArm('right') // a flailing miss
              else bot.attack(target)
              s.lastAttack = now
              s.comboStep++
              if (blocking && weapon === kit.axe) used.axeBreaks++
              if (style.wtap && can('wtap') && resets(prof.like)) s.wtapUntil = now + 90
              if (style.backOff || tactics.style === 'hitAndRun') s.backOffUntil = now + Math.min(700, cooldown)
            }
          }
        }
      }
      await abortableSleep(50, signal)
    }
  } finally {
    bot.removeListener('entityHurt', onHurt)
    bot.removeListener('entitySwingArm', onSwing)
    bot.removeListener('entityDead', onDead)
    lowerShield()
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
    if (kit.sword || kit.melee) await hold(bot, kit.sword || kit.melee).catch(() => {})
  }
  log?.debug?.(`fight used: ${JSON.stringify(used)}`)
  return { outcome, hitsLanded: s.hitsLanded, hitsTaken: s.hitsTaken, healthLost: Math.max(0, Math.round(startHealth - bot.health)), durationMs: Date.now() - started, used, spear: used.jabs || used.charges ? { jabs: used.jabs, hits: s.jabHits, charges: used.charges, practised: practice.on || practice.putAway, putAway: practice.putAway, broken: s.stabBroken } : null, resets: s.resets, pushedLow: s.pushedLow > 0, feints: s.feints || 0, fledWhy: s.fledWhy || '' }
}

/** Is the crosshair on them, within reach? null when the client layer isn't there to say. */
function aimedNow (bot, target) {
  const e = bot.entity
  if (!bot._vanilla?.aimedAt || !e?.position) return null
  return bot._vanilla.aimedAt(e.position.offset(0, Number.isFinite(e.eyeHeight) ? e.eyeHeight : 1.62, 0), e.yaw, e.pitch, target, 3)
}

/** Healing, totems and golden apples. Returns true if it spent time using something. */
async function sustain (ctx, kit, s, target, d, used, { stopMoving, lowerShield, can = () => true }) {
  const { bot, signal } = ctx
  const hp = bot.health
  const offhand = bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]

  // A totem only works in a hand: when it's getting dangerous, it replaces the shield.
  if (hp <= 8 && kit.totem && can('totemSwap') && offhand?.name !== 'totem_of_undying') {
    lowerShield()
    await bot.equip(kit.totem, 'off-hand').catch(() => {})
    used.totems++
    return true
  }
  if (hp <= 8 && kit.splash.healing && can('throwPotions')) {
    await throwItem(bot, kit.splash.healing, 'feet')
    used.potions++
    return true
  }
  if (hp <= 8 && kit.drink.healing && can('drinkPotions') && d > 3) {
    lowerShield(); stopMoving()
    await consume(bot, kit.drink.healing, signal)
    used.potions++
    return true
  }
  // Golden apples take time to eat: back away while doing it.
  const apple = hp <= 6 && kit.egap ? kit.egap : kit.gap || (hp <= 8 ? kit.egap : null)
  if (hp <= 10 && apple && can('gaps') && Date.now() >= s.nextGapAt && !hasEffect(bot, 'Absorption')) {
    lowerShield()
    if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
    bot.setControlState('forward', false)
    bot.setControlState('back', d < 5)
    await consume(bot, apple, signal)
    bot.setControlState('back', false)
    s.nextGapAt = Date.now() + 6000
    used.gaps++
    return true
  }
  if (hp <= 12 && kit.drink.regeneration && can('drinkPotions') && !hasEffect(bot, 'Regeneration') && d > 5) {
    lowerShield(); stopMoving()
    await consume(bot, kit.drink.regeneration, signal)
    used.potions++
    return true
  }
  // Burning.
  if (isOnFire(bot.entity) && !hasEffect(bot, 'FireResistance')) {
    if (kit.drink.fire_resistance && can('drinkPotions')) { stopMoving(); await consume(bot, kit.drink.fire_resistance, signal); used.potions++; return true }
    if (kit.waterBucket && can('waterClutch') && await douse(bot, kit.waterBucket)) return true
  }
  return false
}

/** Wind charge at our feet → fly up → mace → smash on the way down. */
async function maceSmash (ctx, target, kit, s, quality = 1) {
  const { bot, signal } = ctx
  if (s.shieldUp) { bot.deactivateItem(); s.shieldUp = false }
  bot.pathfinder.setGoal(null)
  await hold(bot, kit.windCharge)
  // Sloppier players don't throw it perfectly straight down, so the launch drifts.
  const sloppy = (1 - quality) * 0.5
  await bot.look(bot.entity.yaw + (Math.random() - 0.5) * sloppy, -Math.PI / 2 + Math.random() * sloppy, true)
  await aimed(bot, 300)
  bot.setControlState('jump', true)
  await sleep(60)
  bot.activateItem() // burst under us
  await sleep(60)
  bot.setControlState('jump', false)
  await hold(bot, kit.mace)
  s.lastSwap = Date.now()
  const start = Date.now()
  let hit = false
  while (Date.now() - start < 3500) {
    throwIfAborted(signal)
    if (!target.isValid) break
    const eye = target.position.offset(0, (target.height || 1.8) * 0.8, 0)
    await bot.lookAt(eye, true)
    const horiz = Math.hypot(target.position.x - bot.entity.position.x, target.position.z - bot.entity.position.z)
    // Good mace players steer onto the target all the way down; others drift.
    bot.setControlState('forward', quality >= 0.9 ? horiz > 1 : horiz > 2.5)
    // ...and wait for real falling speed before swinging (a bigger smash). Others swing early.
    const swingAt = quality >= 0.9 ? -0.45 : Math.random() < 1 - quality ? -0.1 : -0.3
    const falling = bot.entity.velocity.y < swingAt
    if (falling && bot.entity.position.y - target.position.y > 1.2 && bot.entity.position.distanceTo(eye) <= 3.4) {
      bot.attack(target)
      s.lastAttack = Date.now()
      hit = true
      break
    }
    if (bot.entity.onGround && Date.now() - start > 400) break
    await abortableSleep(50, signal)
  }
  bot.setControlState('forward', false)
  return hit
}

/** One bow or crossbow shot (draws, aims with lead, releases). */
async function shoot (ctx, target, kit, s, style, prof = FULL_PROFILE) {
  const { bot, signal } = ctx
  const crossbow = !(kit.bow && prof.can('bow')) && kit.crossbow
  const launcher = kit.bow || kit.crossbow
  await hold(bot, launcher)
  s.lastSwap = Date.now()
  const profile = PROJECTILES[crossbow ? 'crossbow' : 'arrow']
  const strafe = (on) => {
    const dir = on ? strafeStep(s, Date.now(), prof.skill, Math.random, 1.3, prof.like) : null
    bot.setControlState('left', dir === 'left')
    bot.setControlState('right', dir === 'right')
  }

  if (crossbow) {
    const loaded = bot.heldItem?.componentMap?.get?.('charged_projectiles')?.data?.projectiles?.length > 0
    if (!loaded) {
      bot.activateItem()
      await abortableSleep(1300, signal)
      bot.deactivateItem()
      await sleep(100)
    }
  } else {
    bot.activateItem() // start drawing
  }
  const drawStart = Date.now()
  const drawMs = crossbow ? 0 : 1050
  while (Date.now() - drawStart < drawMs) {
    throwIfAborted(signal)
    if (!target.isValid) { bot.deactivateItem(); return false }
    if (target.position.distanceTo(bot.entity.position) < 3.5 && !style.ranged) { bot.deactivateItem(); return false } // too close: switch to melee
    const aim = aimAtEntity(bot, target, profile)
    if (aim) await bot.look(aim.yaw, aim.pitch, true)
    strafe(true)
    await abortableSleep(50, signal)
  }
  strafe(false)
  const aim = aimAtEntity(bot, target, profile)
  if (!aim) { if (!crossbow) bot.deactivateItem(); return false }
  const [ey, ep] = aimNoise(prof.aimErrorDeg)
  await bot.look(aim.yaw + ey, aim.pitch + ep, true)
  await aimed(bot, 300)
  if (crossbow) bot.activateItem()
  else bot.deactivateItem() // release
  s.lastAttack = Date.now()
  await sleep(100)
  return true
}

/**
 * On a horse with a spear: lance passes. Spear lowered, straight at them at a gallop, through and out the other
 * side, turn, again. The game works the damage out from the closing speed, and a horse has plenty. Up to five
 * passes, fewer when it's getting hurt or the horse can't get through. Returns how many connected.
 */
async function lancePasses (ctx, target, kit, s, style) {
  const { bot, signal, log } = ctx
  const riding = require('./riding')
  const rider = new riding.Rider(bot, { log })
  if (rider.kind() !== 'steed' || !rider.drives()) return 0
  await hold(bot, kit.spear)
  s.lastSwap = Date.now()
  let hits = 0
  for (let pass = 0; pass < 5 && target.isValid && bot.vehicle && bot.health > (style.retreatHealth ?? 7); pass++) {
    throwIfAborted(signal)
    const hpBefore = playerHealth(bot, target)
    const hitsBefore = s.jabHitsAt
    let run = null
    // The spear comes down on the way in, not at the start of the run: it only unseats and knocks back for a few
    // seconds after it is lowered, and needs a moment before it bites at all.
    let lowered = false
    const modern = (() => { try { return !bot.registry?.isOlderThan || !bot.registry.isOlderThan('26.1') } catch { return true } })()
    const lower = (i) => {
      s.lastJabAt = Date.now()
      if (lowered || !i || i.out) return
      const from = spear.lowerAt(kit.spear.name, { speed: Math.max(i.speed, 6), riderTarget: Boolean(target.vehicle), modern })
      if (i.d <= from) { lowered = true; try { bot.activateItem() } catch { /* not in hand */ } }
    }
    try {
      run = await rider.charge(target, { signal, onTick: lower })
    } catch (err) {
      if (err.code === 'ABORTED') throw err
      log?.debug?.(`lance pass ended: ${err.message}`)
    } finally { if (lowered) { try { bot.deactivateItem() } catch { /* nothing held any more */ } } }
    const hpAfter = playerHealth(bot, target)
    if (s.jabHitsAt > hitsBefore || (hpBefore !== null && hpAfter !== null && hpAfter < hpBefore) || !target.isValid) hits++
    if (!run?.passed) break
  }
  return hits
}

/**
 * The spear charge: lower it (hold use), keep the point on them and run them through. The server works the damage
 * out from how fast the two are closing, so it sprints and jumps on the way in. Returns true if it connected.
 */
async function spearCharge (ctx, target, kit, s) {
  const { bot, signal } = ctx
  if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
  await hold(bot, kit.spear)
  s.lastSwap = Date.now()
  const hpBefore = playerHealth(bot, target)
  const hitsBefore = s.jabHitsAt
  bot.activateItem()
  const until = Date.now() + 2800
  let passedAt = 0
  try {
    while (Date.now() < until && target.isValid) {
      throwIfAborted(signal)
      const d = bot.entity.position.distanceTo(target.position)
      await bot.lookAt(target.position.offset(0, (target.height || 1.8) * 0.6, 0), true)
      s.lastJabAt = Date.now() // a hit during the charge counts as the spear's
      bot.setControlState('forward', true); bot.setControlState('sprint', true)
      bot.setControlState('jump', bot.entity.onGround && d > 4)
      if (d < 1.6) { passedAt ||= Date.now(); if (Date.now() - passedAt > 250) break }
      await abortableSleep(50, signal)
    }
  } finally {
    bot.deactivateItem()
    for (const c of ['forward', 'sprint', 'jump']) bot.setControlState(c, false)
  }
  const hpAfter = playerHealth(bot, target)
  return s.jabHitsAt > hitsBefore || (hpBefore !== null && hpAfter !== null && hpAfter < hpBefore) || !target.isValid
}

/** Put a cobweb where the target stands (slows them to a crawl). */
async function webTarget (bot, target, kit) {
  const below = bot.blockAt(target.position.offset(0, -1, 0).floored())
  const at = bot.blockAt(target.position.floored())
  if (!below || below.boundingBox !== 'block' || !at || at.boundingBox !== 'empty') return false
  try {
    await hold(bot, kit.cobweb)
    await bot.lookAt(below.position.offset(0.5, 1, 0.5), true)
    await aimed(bot, 300)
    await bot.placeBlock(below, new Vec3(0, 1, 0))
    return true
  } catch {
    return false
  }
}

/** Put out fire (or break a fall) with a water bucket, then pick the water back up. */
async function douse (bot, bucket) {
  try {
    await hold(bot, bucket)
    await bot.look(bot.entity.yaw, -Math.PI / 2, true)
    await aimed(bot, 300)
    bot.activateItem()
    await sleep(350)
    const empty = bot.inventory.items().find((i) => i.name === 'bucket')
    if (empty) {
      await hold(bot, empty)
      bot.activateItem()
    }
    return true
  } catch {
    return false
  }
}

/** Ender pearl away from a threat to a spot with solid ground. */
async function pearlEscape (ctx, from) {
  const { bot } = ctx
  const pearl = bot.inventory.items().find((i) => i.name === 'ender_pearl')
  if (!pearl) return false
  const me = bot.entity.position
  const away = me.minus(from.position)
  const len = Math.hypot(away.x, away.z) || 1
  for (const dist of [22, 16, 10]) {
    for (const turn of [0, 0.5, -0.5, 1, -1]) {
      const ang = Math.atan2(away.z / len, away.x / len) + turn
      const x = me.x + Math.cos(ang) * dist
      const z = me.z + Math.sin(ang) * dist
      for (let y = Math.floor(me.y) + 6; y > me.y - 10; y--) {
        const b = bot.blockAt(new Vec3(x, y, z))
        if (b && b.boundingBox === 'block' && !/lava|magma|cactus/.test(b.name)) {
          const above = bot.blockAt(new Vec3(x, y + 1, z))
          if (above && above.boundingBox === 'empty' && !/lava|water/.test(above.name)) {
            return throwItem(bot, pearl, new Vec3(x, y + 1, z), 'pearl')
          }
          break
        }
      }
    }
  }
  return false
}

const ARMOR_VALUE = { leather: 0.5, golden: 0.8, chainmail: 1, iron: 1.5, diamond: 2.2, turtle: 0.9, netherite: 2.6 }
const MOB_THREAT = { zombie: 2, husk: 2, drowned: 2.2, skeleton: 2.4, stray: 2.4, spider: 2, cave_spider: 2, creeper: 3.2, witch: 3, enderman: 4.5, piglin: 3, piglin_brute: 5.5, zombified_piglin: 3.5, blaze: 4, wither_skeleton: 4.5, vindicator: 4.5, evoker: 4, ravager: 6, hoglin: 4.5, warden: 10, wither: 12, ender_dragon: 12 }

/** Rough fighting power of a kit: best weapon plus armor (about 1 = fists, 7 = full netherite with a mace). */
function gearPower (weaponName, armorNames = []) {
  const w = !weaponName ? 1 : /^(mace|trident)$/.test(weaponName) ? 6 : spear.isSpear(weaponName) ? 1 + 0.6 * tierOf(weaponName) : 1 + 1.1 * tierOf(weaponName)
  const a = armorNames.reduce((sum, n) => sum + (ARMOR_VALUE[String(n || '').split('_')[0]] || 0), 0)
  return w + a / 2
}

/** Our own fighting power. */
function ownPower (bot) {
  const kit = readKit(bot)
  const armor = ['head', 'torso', 'legs', 'feet'].map((d) => safe(() => bot.inventory.slots[bot.getEquipmentDestSlot(d)]?.name))
  return gearPower(kit.mace ? 'mace' : [kit.sword, kit.axe].filter(Boolean).sort((x, y) => tierOf(y.name) - tierOf(x.name))[0]?.name, armor)
}

/** An opponent's fighting power: players by what they wear and hold, mobs by type. */
function opponentPower (entity) {
  if (entity.type === 'player') return gearPower(entity.heldItem?.name, (entity.equipment || []).slice(2).map((i) => i?.name))
  return (MOB_THREAT[entity.name] ?? 3) * 1.6
}

/**
 * Which way to strafe right now: 'left', 'right' or null. Nobody swaps sides on a metronome: a side is held for a
 * few tenths of a second mostly and now and then for well over a second, sometimes the same side is taken again,
 * and between two sides the fingers are briefly on neither key (longer and more often for an unpractised player).
 * `s` carries strafeDir, nextStrafeSwitch and strafePause between calls; `slow` stretches the holds (drawing a bow).
 */
function strafeStep (s, now, skill = 0.5, rnd = Math.random, slow = 1, like = null) {
  if (now <= s.nextStrafeSwitch) return s.strafePause ? null : s.strafeDir
  const k = Math.max(0, Math.min(1, Number.isFinite(skill) ? skill : 0.5))
  // Copying a recorded fighter: how much of the time they are still, and how long they hold a side.
  const still = Number.isFinite(like?.strafeShare) ? Math.max(0.03, Math.min(0.6, (1 - like.strafeShare) * 0.5)) : 0.06 + 0.24 * (1 - k)
  if (!s.strafePause && s.nextStrafeSwitch && rnd() < still) {
    s.strafePause = true
    s.nextStrafeSwitch = now + 80 + rnd() * (140 + 260 * (1 - k))
    return null
  }
  s.strafePause = false
  if (rnd() < 0.84) s.strafeDir = s.strafeDir === 'left' ? 'right' : 'left'
  const n = Math.sqrt(-2 * Math.log(Math.max(1e-9, rnd()))) * Math.cos(2 * Math.PI * rnd())
  const hold = Number.isFinite(like?.strafeHoldMs) ? Math.max(120, Math.min(1500, like.strafeHoldMs)) * (0.75 + 0.5 * rnd()) : 330 + 320 * rnd()
  s.nextStrafeSwitch = now + Math.min(1900, hold * Math.exp(0.45 * n)) * slow
  return s.strafeDir
}

/** How often it goes for a critical hit: its own habit, or the share measured from a recorded fighter. */
function critShare (prof) {
  if (!prof.critChance) return 0 // not something it can do yet
  return Number.isFinite(prof.like?.critShare) ? Math.max(0, Math.min(0.95, prof.like.critShare)) : prof.critChance
}

/** Does it reset its sprint after this hit? Always, unless it copies a fighter who only does so some of the time. */
function resets (like) {
  return !Number.isFinite(like?.sprintHitShare) || Math.random() < Math.min(1, like.sprintHitShare / 0.9)
}

/**
 * How bold to be (0..1): only players with real skill who out-gear the opponent (or are simply better)
 * get bold. Below "mediocre" it is 0, so beginners stay careful and keep their old habits.
 */
function boldness ({ own, opp, skill, level, health = 20 }) {
  const levelFactor = clamp01((level - 1) / 5) // simple 0, mediocre 0.2 ... master 1
  const edge = 0.12 * (own - opp) + 0.5 * (skill - 0.5) + (health >= 18 ? 0.1 : health <= 10 ? -0.2 : 0)
  return clamp01(edge * 2) * levelFactor
}
const clamp01 = (v) => Math.max(0, Math.min(1, v))

/** Which fighting styles make sense with what we're carrying. */
function availableStyles (bot, intel) {
  const kit = readKit(bot)
  const can = (a) => (intel ? intel.can(a, 'combat') : true)
  const out = ['aggressive', 'balanced', 'hitAndRun']
  if (can('shieldBlock')) out.push('cautious')
  if (kit.axe && kit.sword && can('combo')) out.push('comboAxe')
  if ((kit.bow || kit.crossbow) && kit.arrows > 0 && can('bow')) out.push('ranged')
  if (kit.mace && kit.windCharge && can('maceBasic')) out.push('mace') // elite players and up only
  return out
}

/** One-line description of the combat kit, for prompts. */
function describeKit (bot) {
  const k = readKit(bot)
  const parts = []
  if (k.sword) parts.push(k.sword.name)
  if (k.axe) parts.push(k.axe.name)
  if (k.mace) parts.push(`mace${k.windCharge ? ` + ${k.windCharge.count} wind charges` : ''}`)
  if (k.spear) parts.push(k.spear.name)
  if (k.bow || k.crossbow) parts.push(`${(k.bow || k.crossbow).name} (${k.arrows} arrows)`)
  if (k.shield) parts.push('shield')
  if (k.totem) parts.push('totem')
  if (k.gap || k.egap) parts.push(`${(k.gap?.count || 0) + (k.egap?.count || 0)} golden apples`)
  if (k.pearl) parts.push(`${k.pearl.count} pearls`)
  const pots = [...Object.keys(k.drink).map((p) => `${p} potion`), ...Object.keys(k.splash).map((p) => `splash ${p}`)]
  if (pots.length) parts.push(pots.join(', '))
  if (!parts.length && k.tool) parts.push(`only a ${k.tool.name}`)
  return parts.join(', ') || 'nothing but fists'
}

module.exports = {
  isPrey,
  straightTo,
  fight, shoot, canSee, readKit, describeKit, armorCut, availableStyles, gearPower, ownPower, opponentPower, boldness, attackCooldown, potionType, hasEffect, isBlocking, solveAim,
  throwItem, consume, douse, pearlEscape, hold, isOnFire, PROJECTILES, UNDEAD, MOB_TACTICS, ActionError, strafeStep, critShare, resets, keepOff, roomBehind, bodyReach }
