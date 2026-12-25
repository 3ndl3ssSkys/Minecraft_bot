'use strict'

/**
 * places.js — where things are, the way a player keeps a mental map.
 *
 *   placed   blocks it put down itself (crafting tables, furnaces, beds, chests, scaffolding): before it walks off for
 *            good it picks the useful ones back up, like a player who doesn't leave a trail of crafting tables.
 *            Whether it remembers is decided when it places the block, by skill: beginners often forget theirs.
 *   home     where it lives (its bed, or its base): things placed there stay.
 *   deaths   where it died, so it can run back for its things before they despawn (5 minutes).
 *   farms    its crop fields (farming.js): it comes back to harvest, and harvests only its own.
 *   seen     where it has seen useful things (trees, ores, water, sand, animals, villages): when it needs wood and
 *            none is in sight, it heads back to the forest it walked past instead of wandering off at random.
 *            Rough positions, merged within 24 blocks, the freshest kept, forgotten after a few hours or when it
 *            gets there and finds nothing.
 *
 * Places with names, other players' deaths and single things (whose, where) are landmarks.js, kept in here as
 * `landmarks`; who built or dug what is handiwork.js (`handiwork`); the way it walked is trail.js (`trail`). What of all
 * this goes into a prompt is recall.js's choice.
 * Positions carry the dimension. Saved with the rest of the brain.
 */

const { Landmarks, LASTING, plainName } = require('./landmarks')
const { Handiwork } = require('./handiwork')
const { Trail } = require('./trail')

const STATION = /^(crafting_table|furnace|smoker|blast_furnace|stonecutter|loom|smithing_table|cartography_table|grindstone|\w+_bed|chest|barrel)$/
// Blocks you walk up to and use. Where they are is worth knowing whoever put them there: its own, a friend's, a
// village's. (Chests are containers.js's business: whose they are decides what it may do with them.)
const USABLE = /^(crafting_table|furnace|smoker|blast_furnace|stonecutter|loom|smithing_table|cartography_table|grindstone|anvil|chipped_anvil|damaged_anvil|enchanting_table|brewing_stand)$/
// These hold someone's things while they work: free to use when empty, and what's in them stays.
const HOLDS = /^(furnace|smoker|blast_furnace|brewing_stand)$/
const HOME_RADIUS = 32
const NEAR_FOR_RECLAIM = 24 // only things it is still close to: further away, it has already left them
const LEAVING = 32 // an action that ends this far from the block takes it away

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

// What's worth remembering, by block or creature name. The names match what routines.seekTarget looks for.
const SIGHT_BLOCKS = [
  [/(_log|_stem)$/, 'trees'], [/(^|_)diamond_ore$/, 'diamonds'], [/(^|_)iron_ore$/, 'iron ore'], [/(^|_)coal_ore$/, 'coal'],
  [/(^|_)gold_ore$/, 'gold ore'], [/(^|_)redstone_ore$/, 'redstone'], [/(^|_)lapis_ore$/, 'lapis'], [/(^|_)copper_ore$/, 'copper ore'],
  [/(^|_)emerald_ore$/, 'emeralds'], [/^ancient_debris$/, 'ancient debris'], [/^water$/, 'water'], [/^lava$/, 'lava'], [/^sand$/, 'sand'],
  [/^clay$/, 'clay'], [/^gravel$/, 'gravel'], [/^obsidian$/, 'obsidian'], [/^bell$/, 'a village'], [/^sugar_cane$/, 'sugar cane'],
  [/^pumpkin$/, 'pumpkins'], [/^melon$/, 'melons'], [/^nether_bricks?/, 'a nether fortress'], [/^nether_quartz_ore$/, 'quartz'], [/^spawner$/, 'a spawner'],
  [/^enchanting_table$/, 'an enchanting table'], [/^end_portal_frame$/, 'the end portal'],
  // The Nether: where its structures and resources were.
  [/^(gilded_blackstone|polished_blackstone_bricks|cracked_polished_blackstone_bricks|chiseled_polished_blackstone)$/, 'a bastion'],
  [/^glowstone$/, 'glowstone'], [/^nether_wart$/, 'nether wart'], [/^(soul_sand|soul_soil)$/, 'soul sand'], [/^magma_block$/, 'magma'],
  [/^(crying_obsidian)$/, 'a ruined portal'], [/^bone_block$/, 'a fossil'], [/^(warped_nylium|warped_wart_block)$/, 'a warped forest'],
  [/^(crimson_nylium|nether_wart_block)$/, 'a crimson forest'], [/^basalt$/, 'basalt'], [/^(chorus_plant|chorus_flower)$/, 'chorus plants'],
  [/^(purpur_block|purpur_pillar|end_rod)$/, 'an end city']
]
const SIGHT_MOBS = [[/^(blaze|wither_skeleton)$/, 'a nether fortress'], [/^enderman$/, 'endermen'], [/^(piglin|piglin_brute)$/, 'piglins'], [/^hoglin$/, 'hoglins'], [/^strider$/, 'striders'], [/^ghast$/, 'ghasts'], [/^(.*_boat|.*_raft|boat)$/, 'a boat'], [/^shulker$/, 'an end city'], [/^(horse|donkey)$/, 'horses'], [/^wolf$/, 'wolves'], [/^(cow|mooshroom)$/, 'cows'], [/^sheep$/, 'sheep'], [/^pig$/, 'pigs'], [/^chicken$/, 'chickens'], [/^villager$/, 'a village']]
const MERGE = 24
const PER_KIND = 6
const MAX_AGE = 4 * 3600000

function sightKind (name, entity = false) {
  for (const [re, kind] of entity ? SIGHT_MOBS : SIGHT_BLOCKS) if (re.test(name)) return kind
  return null
}

/** The kind of place to go back to for a block (or item) it's after: "oak_log" → trees, "raw_iron" → iron ore. */
function kindFor (name) {
  const n = String(name || '')
  if (/^(log|wood|logs)$/.test(n) || /(_log|_planks|_wood|stick|crafting_table|_pickaxe|_axe|_shovel|_sword|_hoe)$/.test(n) && !/(iron|gold|diamond|netherite)_/.test(n)) return 'trees'
  if (/^(raw_iron|iron_ingot)$/.test(n) || /^iron_/.test(n)) return 'iron ore'
  if (/^(coal|torch)$/.test(n)) return 'coal'
  if (/^(raw_gold|gold_ingot)$/.test(n)) return 'gold ore'
  if (/^(raw_copper|copper_ingot)$/.test(n)) return 'copper ore'
  if (/^diamond/.test(n)) return 'diamonds'
  if (/^(redstone)$/.test(n)) return 'redstone'
  if (/^lapis_lazuli$/.test(n)) return 'lapis'
  if (/^(glass|sand)$/.test(n)) return 'sand'
  if (/^(clay_ball|brick)$/.test(n)) return 'clay'
  if (/^(beef|cooked_beef|leather)$/.test(n)) return 'cows'
  if (/(^|_)wool$|^mutton$|^cooked_mutton$/.test(n)) return 'sheep'
  if (/porkchop/.test(n)) return 'pigs'
  if (/chicken|^feather$|^egg$/.test(n)) return 'chickens'
  if (/^(ender_pearl|ender_eye)$/.test(n)) return 'endermen'
  if (/^(blaze_rod|blaze_powder|wither_skeleton_skull)$/.test(n)) return 'a nether fortress'
  if (/^(quartz|nether_quartz_ore)$/.test(n)) return 'quartz'
  if (/^(glowstone_dust|glowstone)$/.test(n)) return 'glowstone'
  if (/^(netherite_scrap|netherite_ingot|ancient_debris)$/.test(n)) return 'ancient debris'
  if (/^(nether_wart)$/.test(n)) return 'nether wart'
  if (/^(magma_cream)$/.test(n)) return 'magma'
  if (/^(crimson_fungus|cooked_porkchop)$/.test(n)) return 'hoglins'
  return sightKind(n)
}

const COMPASS = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east']
/** "140 blocks north-east" from here (Minecraft: +z is south, +x is east). */
function bearing (from, to) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const a = Math.atan2(-dx, dz) // 0 = south, clockwise toward west
  const i = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8
  return { distance: Math.round(Math.hypot(dx, dz)), dir: COMPASS[i], cardinal: Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : (dz > 0 ? 'south' : 'north') }
}

const key = (p) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`

const WORKS = /^(house|hut|wall|pillar|tower|bridge|path|road|tunnel|shaft|hole|farm|lights|redstone)$/

class Places {
  /**
   * @param {object} data saved { placed, home, bed, deaths }
   * @param {() => number} rememberChance 0..1, how likely it is to remember a block it placed (from skill)
   */
  constructor (data = {}, rememberChance = () => 0.8) {
    this.placed = data.placed || [] // { x, y, z, dim, name, kind, at, remember }
    this.home = data.home || null // { x, y, z, dim, why }
    this.bed = data.bed || null
    this.deaths = data.deaths || [] // { x, y, z, dim, at, cause, recovered }
    this.sleptDay = data.sleptDay ?? null // the game day it last slept (phantoms come after three nights without)
    this.seen = data.seen || [] // { kind, x, y, z, dim, at, n }
    this.farms = data.farms || [] // { x, y, z, dim, crop, plantedAt, harvestedAt, size }
    this.portals = data.portals || [] // { x, y, z, dim, mine, at }: nether portals it built or went through
    this.visited = data.visited || {} // dimension → first time there
    this.stronghold = data.stronghold || null // { x, y, z, dim }: the end portal room, once found
    this.eyeThrows = data.eyeThrows || [] // { x, z, dx, dz, dim, at }: where it threw eyes of ender and which way they flew
    this.endPortalOpen = Boolean(data.endPortalOpen)
    this.framesEmpty = Number.isFinite(data.framesEmpty) ? data.framesEmpty : null // empty frames counted in the portal room
    this.dragonKilled = Boolean(data.dragonKilled)
    this.pets = data.pets || [] // { uuid, kind, at }: animals it tamed itself (the ones it may ride)
    this.stations = data.stations || [] // { x, y, z, dim, name, mine, at, using? }: tables, furnaces, anvils... it placed or came across
    this.tricks = data.tricks || [] // ways of hiding it was told about or found out (hide.js), beyond what its level knows
    this.landmarks = new Landmarks(data.landmarks, this) // places with names, what stands where and whose it is, who died where
    this.handiwork = new Handiwork(data.handiwork) // who built or dug what
    this.trail = new Trail(data.trail) // the way it walked
    this.rememberChance = rememberChance
  }

  /** It put a block down. kind: station | scaffold | build | shelter | torch */
  onPlaced (pos, name, kind, dim) {
    this.landmarks.onThing(name, pos, dim)
    this.handiwork.placed('me', name, pos, dim)
    const station = STATION.test(name)
    if (!station) return // dirt, cobble, torches: nobody goes back for those (and builds would crowd out the rest)
    const k = key(pos)
    this.placed = this.placed.filter((p) => !(key(p) === k && p.dim === dim))
    // Where it put it, it knows. What a careless player forgets is to take it along when leaving (`remember`).
    this.placed.push({ x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, name, kind: station && kind !== 'build' ? 'station' : kind, at: Date.now(), remember: Math.random() < this.rememberChance() })
    if (this.placed.length > 80) this.placed.splice(0, this.placed.length - 80)
    if (USABLE.test(name)) this.onStation(name, pos, dim, { mine: true })
  }

  /** It took a block back (or it's gone). */
  forget (pos, dim) {
    const k = key(pos)
    this.placed = this.placed.filter((p) => !(key(p) === k && p.dim === dim))
    this.stations = this.stations.filter((p) => !(key(p) === k && p.dim === dim))
    this.landmarks.forgetThing(pos, dim)
  }

  /** It saw another player put a block down (activity.js worked out who). */
  onOthers (who, name, pos, dim, now = Date.now()) {
    this.landmarks.onThing(name, pos, dim, { by: who, now })
    return this.handiwork.placed(who, name, pos, dim, now)
  }

  /** A block near it is gone (dug, blown up): nothing it remembers there still stands. */
  onGone (name, pos, dim) {
    this.handiwork.gone(pos, dim, name)
    if (this.landmarks.thingAt(pos, dim) || STATION.test(name)) this.forget(pos, dim)
  }

  /** What it can say it knows, when a name means nothing to it ("You know: home, Sam's base, the village"). */
  recallNames (here, dim, max = 8) {
    const out = new Set()
    if (this.home?.dim === dim) out.add('home')
    for (const m of this.landmarks.marks) if (m.dim === dim) out.add(this.landmarks.labelOf(m))
    for (const s of this.seen) if (s.dim === dim) out.add(s.kind)
    return out.size ? `You know: ${[...out].slice(0, max).join(', ')}.` : ''
  }

  /** Does this kind of sighting stay where it is (a village), or run out and wander off (trees, cows)? */
  lasting (kind) { return LASTING.test(kind) }

  /** A table, furnace, anvil... stands here: one it put down (mine) or one it came across. */
  onStation (name, pos, dim, { mine = false, now = Date.now() } = {}) {
    if (!USABLE.test(name) || !pos) return null
    const k = key(pos)
    const known = this.stations.find((p) => key(p) === k && p.dim === dim)
    if (known) { known.at = now; known.name = name; if (mine) known.mine = true; return known }
    const entry = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, name, mine: Boolean(mine), at: now }
    this.stations.push(entry)
    // Its own ones stay; of the others, the ones seen longest ago go first.
    if (this.stations.length > 60) {
      const drop = this.stations.filter((p) => !p.mine).sort((a, b) => a.at - b.at)[0] || this.stations[0]
      this.stations.splice(this.stations.indexOf(drop), 1)
    }
    return entry
  }

  /** Is the station here one it put down itself (or one it has its own things in)? */
  isMine (pos, dim) {
    const k = key(pos)
    return this.stations.some((p) => key(p) === k && p.dim === dim && (p.mine || p.using)) || this.placed.some((p) => key(p) === k && p.dim === dim)
  }

  /** It left its own things working in someone else's furnace: what comes out of it is its own. */
  usingStation (pos, dim, on = true) {
    const k = key(pos)
    const e = this.stations.find((p) => key(p) === k && p.dim === dim)
    if (e) { if (on) e.using = true; else delete e.using }
  }

  /**
   * Known stations of these kinds, nearest first (its own ahead of someone else's at about the same distance).
   * @param {string[]|RegExp} names
   */
  knownStations (names, here, dim, { maxDist = 96, skip = [] } = {}) {
    const match = names instanceof RegExp ? (n) => names.test(n) : (n) => names.includes(n)
    return this.stations
      .filter((p) => p.dim === dim && match(p.name) && dist(p, here) <= maxDist && !skip.includes(key(p)))
      .sort((a, b) => (dist(a, here) - (a.mine ? 8 : 0)) - (dist(b, here) - (b.mine ? 8 : 0)))
  }

  /** How a station it knows reads in the prompt: whose it is and what that means for using it. */
  stationLine (p) {
    const nice = p.name.replace(/_/g, ' ')
    if (p.mine) return `your ${nice}`
    return HOLDS.test(p.name) ? `a ${nice} (not yours: free to use when it's empty, leave what's in it)` : `a ${nice} (not yours, anyone can use it)`
  }

  /** It slept in a bed: that's where it respawns, so that's home unless it set up somewhere else. */
  onSlept (pos, dim, day = null) {
    this.bed = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim }
    if (Number.isFinite(day)) this.sleptDay = day
    if (!this.home || this.home.why === 'bed') this.home = { ...this.bed, why: 'bed' }
  }

  setHome (pos, dim, why = 'base') {
    this.home = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, why }
  }

  isHome (pos, dim) {
    return Boolean(this.home && this.home.dim === dim && dist(this.home, pos) <= HOME_RADIUS)
  }

  onDeath (pos, dim, cause = '') {
    this.deaths.push({ x: pos.x, y: pos.y, z: pos.z, dim, at: Date.now(), cause: String(cause).slice(0, 120), recovered: false })
    if (this.deaths.length > 10) this.deaths.shift()
  }

  /** The last death whose items are still lying there (they despawn after 5 minutes), if worth a run. */
  freshDeath (dim, now = Date.now()) {
    const d = this.deaths.at(-1)
    if (!d || d.recovered || d.dim !== dim || now - d.at > 4 * 60000) return null
    if (/lava|void|fell out of the world|burned|blew up|explo/i.test(d.cause)) return null // nothing to get back
    return d
  }

  /**
   * Blocks it placed that are worth picking up before leaving: stations and beds it still remembers, not at home,
   * still standing (blockName(pos) says what's there now), not a furnace still cooking.
   */
  reclaimable (here, dim, { blockName, cooking = () => false, bases = [], now = Date.now() } = {}) {
    const out = []
    for (const p of this.placed) {
      if (p.dim !== dim || p.kind !== 'station' || !p.remember) continue
      if (dist(p, here) > NEAR_FOR_RECLAIM) continue
      if (this.isHome(p, dim) || bases.some((b) => dist(b, p) <= HOME_RADIUS)) continue
      if (p.triedAt && now - p.triedAt < 5 * 60000) continue // tried and failed a moment ago
      const there = blockName?.(p)
      if (there !== undefined && there !== null && there !== p.name && !(/_bed$/.test(p.name) && /_bed$/.test(there))) { this.forget(p, dim); continue }
      if (/furnace|smoker/.test(p.name) && cooking(p)) continue
      if (/^(chest|barrel)$/.test(p.name)) continue // holds things: emptying it is its own decision
      out.push(p)
    }
    return out.sort((a, b) => dist(a, here) - dist(b, here))
  }

  /** Will this action take it away from the spot (so placed things should come along first)? */
  leaving (action, here, { players = {} } = {}) {
    const { name, args = {} } = action || {}
    if (name === 'explore') return true
    if (name === 'moveToBlock' && [args.x, args.z].every(Number.isFinite)) return Math.hypot(args.x - here.x, args.z - here.z) > LEAVING
    if (name === 'moveToPlayer' || name === 'followPlayer') {
      const p = players[args.playerName]?.entity?.position
      return Boolean(p && dist(p, here) > LEAVING)
    }
    if (name === 'stripMine') return true
    return false
  }

  /** It planted a field (or more of one) around pos. */
  onFarm (pos, dim, crop, count = 1, now = Date.now()) {
    const f = this.farmAt(pos, dim)
    if (f) { f.size = (f.size || 0) + count; f.crop = crop || f.crop; f.plantedAt = now; return f }
    const farm = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, crop, plantedAt: now, harvestedAt: null, size: count }
    this.farms.push(farm)
    if (this.farms.length > 8) this.farms.shift()
    return farm
  }

  farmAt (pos, dim, radius = 12) { return this.farms.find((f) => f.dim === dim && dist(f, pos) <= radius) || null }
  isFarm (pos, dim) { return Boolean(this.farmAt(pos, dim)) }
  onHarvest (pos, dim, now = Date.now()) { const f = this.farmAt(pos, dim); if (f) f.harvestedAt = now }

  /** Its nearest field, with how long since it was planted or last harvested (minutes). */
  nearestFarm (here, dim, now = Date.now()) {
    const f = this.farms.filter((x) => x.dim === dim).sort((a, b) => dist(a, here) - dist(b, here))[0]
    if (!f) return null
    return { ...f, distance: Math.round(dist(f, here)), sinceMin: Math.round((now - Math.max(f.plantedAt || 0, f.harvestedAt || 0)) / 60000) }
  }

  /** A nether portal it built or used, per dimension (one per 16 blocks). */
  onPortal (pos, dim, { mine = false, now = Date.now() } = {}) {
    const p = this.portals.find((x) => x.dim === dim && dist(x, pos) <= 16)
    if (p) { p.at = now; p.mine = p.mine || mine; return p }
    const portal = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, mine, at: now }
    this.portals.push(portal)
    if (this.portals.length > 12) this.portals.shift()
    return portal
  }

  /** The search for the stronghold: each throw of an eye, the portal room once found, the portal, the dragon. */
  onEyeThrow (pos, heading, dim, now = Date.now()) {
    this.eyeThrows.push({ x: Math.round(pos.x), z: Math.round(pos.z), dx: heading.dx, dz: heading.dz, dim, at: now })
    if (this.eyeThrows.length > 6) this.eyeThrows.shift()
  }

  lastEyeThrow (dim) { return this.eyeThrows.filter((t) => t.dim === dim).at(-1) || null }
  onStronghold (pos, dim) { this.stronghold = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim } }
  onEndPortal (open = true) { this.endPortalOpen = Boolean(open) }
  onDragon (dead = true) { this.dragonKilled = Boolean(dead) }

  /** An animal it tamed: its to ride. Told apart by the entity's uuid, which stays the same. */
  onPet (entity, now = Date.now()) {
    if (!entity?.uuid || this.pets.some((p) => p.uuid === entity.uuid)) return
    this.pets.push({ uuid: entity.uuid, kind: entity.name || '', at: now })
    if (this.pets.length > 24) this.pets.shift()
  }

  isPet (entity) { return Boolean(entity?.uuid && this.pets.some((p) => p.uuid === entity.uuid)) }

  nearestPortal (here, dim) { return this.portals.filter((p) => p.dim === dim).sort((a, b) => dist(a, here) - dist(b, here))[0] || null }
  onDimension (dim, now = Date.now()) { if (!this.visited[dim]) this.visited[dim] = now }
  beenTo (dim) { return Object.keys(this.visited).some((d) => d.includes(dim)) }

  /**
   * A place by what a person would call it ("home", "your bed", "the farm", "the portal", "the village", "trees",
   * "iron"), or null: { label, x, y, z }. Used for directions and for leading someone there.
   */
  resolve (query, here, dim, { speaker = null } = {}) {
    const q = ` ${String(query || '').toLowerCase().replace(/[^a-z ]/g, ' ')} `
    const at = (label, p) => (p && p.dim === dim ? { label, x: p.x, y: p.y, z: p.z } : null)
    // A name it was given, someone's base, where someone died, a chest it put down: before the general words.
    const known = this.landmarks.resolve(query, here, dim, { speaker })
    if (known && !/^(your \w*bed|spawn$)/.test(known.label)) return known
    if (/ (home|base|house|your place) /.test(q)) return at('home', this.home) || at('your bed', this.bed)
    if (/ bed /.test(q)) return at('your bed', this.bed)
    if (/ (farm|field|crops|garden) /.test(q)) return at('your field', this.farms.filter((f) => f.dim === dim).sort((a, b) => dist(a, here) - dist(b, here))[0])
    if (/ (stronghold|end portal) /.test(q)) return at('the stronghold', this.stronghold)
    if (/ portal /.test(q)) return at('the portal', this.nearestPortal(here, dim))
    if (/ (died|death|grave|your stuff) /.test(q)) return at('where you died', this.deaths.filter((d) => d.dim === dim).at(-1))
    const kinds = [...new Set(this.seen.map((x) => x.kind))].sort((a, b) => b.length - a.length)
    const alias = { wood: 'trees', forest: 'trees', tree: 'trees', log: 'trees', logs: 'trees', village: 'a village', villagers: 'a village', villager: 'a village', iron: 'iron ore', gold: 'gold ore', copper: 'copper ore', diamond: 'diamonds', cow: 'cows', pig: 'pigs', chicken: 'chickens', food: 'cows', animals: 'cows' }
    const words = q.trim().split(/\s+/)
    const kind = kinds.find((k) => q.includes(` ${k.replace(/^a /, '')} `)) || words.map((w) => alias[w] || alias[w.replace(/s$/, '')]).find((k) => k && kinds.includes(k))
    // What someone built: "sam's house", "that wall", "the tunnel you dug".
    if (!kind && !known) {
      const who = this.handiwork.works.map((w) => w.who).find((w) => w !== 'me' && new RegExp(` ${plainName(w)}s? `).test(q)) || (/ (you|your) /.test(q) ? 'me' : / (i|my) /.test(q) ? speaker : null)
      const what = words.filter((x) => WORKS.test(x))
      const w = what.length ? this.handiwork.find({ who, dim, words: what, max: 1 })[0] : null
      if (w) { const m = this.handiwork.middle(w); return { label: `${this.handiwork.what(w)} ${w.who === 'me' ? 'you' : w.who} ${w.did}`, x: Math.floor(m.x), y: m.y, z: Math.floor(m.z) } }
    }
    if (!kind) return known
    const spot = this.seen.filter((x) => x.kind === kind && x.dim === dim).sort((a, b) => dist(a, here) - dist(b, here))[0]
    return spot ? { label: kind.replace(/^a /, 'the '), x: spot.x, y: spot.y, z: spot.z } : known
  }

  /** "140 blocks north-east" from a point to a place (optionally with coordinates). */
  directions (place, from, { coords = false } = {}) {
    const b = bearing(from, place)
    const dy = place.y - Math.floor(from.y)
    if (b.distance < 4 && Math.abs(dy) <= 8) return `right here${coords ? ` (${place.x} ${place.y} ${place.z})` : ''}`
    return `${b.distance} blocks ${b.dir}${Math.abs(dy) > 8 ? ` and ${Math.abs(dy)} ${dy > 0 ? 'up' : 'down'}` : ''}${coords ? ` (at ${place.x} ${place.y} ${place.z})` : ''}`
  }

  /** It sees something worth remembering (a block or creature name) at pos. */
  onSeen (name, pos, dim, { entity = false, now = Date.now() } = {}) {
    const kind = sightKind(name, entity)
    if (!kind || !pos) return null
    const near = this.seen.find((x) => x.kind === kind && x.dim === dim && dist(x, pos) < MERGE)
    if (near) { near.at = now; near.n = (near.n || 1) + 1; return near }
    const entry = { kind, x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, at: now, n: 1 }
    this.seen.push(entry)
    const same = this.seen.filter((x) => x.kind === kind && x.dim === dim)
    if (same.length > PER_KIND) { const oldest = same.sort((a, b) => a.at - b.at)[0]; this.seen.splice(this.seen.indexOf(oldest), 1) }
    if (this.seen.length > 160) { // what comes and goes is dropped before what stays put
      const i = this.seen.findIndex((x) => !LASTING.test(x.kind))
      this.seen.splice(i >= 0 ? i : 0, 1)
    }
    return entry
  }

  /** The nearest remembered place of this kind, at least minDist away (closer ones would be in sight), not in skip. */
  nearestSeen (kind, here, dim, { minDist = 0, skip = [], now = Date.now() } = {}) {
    this.seen = this.seen.filter((x) => now - x.at < MAX_AGE || LASTING.test(x.kind)) // a village is still there tomorrow
    return this.seen
      .filter((x) => x.kind === kind && x.dim === dim && dist(x, here) >= minDist && !skip.includes(key(x)))
      .sort((a, b) => dist(a, here) - dist(b, here))[0] || null
  }

  /** It went there and it's gone (all chopped, all mined): forget it. */
  forgetSeen (entry) { this.seen = this.seen.filter((x) => x !== entry && !(x.kind === entry.kind && key(x) === key(entry))) }

  /**
   * One of these is gone (mined, chopped: by itself or anyone). Was it the last one it knew of there, the sighting goes
   * too: it went back up 35 blocks for iron it had taken on the way down. Is there more, that is what it remembers.
   * @param {(entry) => ({x,y,z}|null)} left what still shows of this kind around the sighting
   */
  onTaken (name, pos, dim, left) {
    const kind = sightKind(name)
    const spot = kind && this.seen.find((x) => x.kind === kind && x.dim === dim && dist(x, pos) < MERGE)
    if (!spot) return false
    const more = left(spot)
    if (more) { spot.x = Math.floor(more.x); spot.y = Math.floor(more.y); spot.z = Math.floor(more.z); return false }
    this.forgetSeen(spot)
    return true
  }

  /**
   * The step that takes it back to a remembered place: walk there if it's near enough for the world around to be
   * loaded, otherwise head that way.
   */
  goBackStep (entry, here) {
    const b = bearing(here, entry)
    const why = `heading back to the ${entry.kind} you saw ${b.distance} blocks ${b.dir}`
    if (b.distance <= 120) return { name: 'moveToBlock', args: { x: entry.x, y: entry.y, z: entry.z, range: 6 }, why }
    return { name: 'goBackTo', args: { place: entry.kind, x: entry.x, y: entry.y, z: entry.z }, why }
  }

  toJSON () {
    return { landmarks: this.landmarks.toJSON(), handiwork: this.handiwork.toJSON(), trail: this.trail.toJSON(), tricks: this.tricks, stations: this.stations, placed: this.placed, home: this.home, bed: this.bed, deaths: this.deaths, sleptDay: this.sleptDay, seen: this.seen, farms: this.farms, portals: this.portals, visited: this.visited, stronghold: this.stronghold, framesEmpty: this.framesEmpty, eyeThrows: this.eyeThrows, endPortalOpen: this.endPortalOpen, dragonKilled: this.dragonKilled, pets: this.pets }
  }
}

module.exports = { Places, MERGE, STATION, USABLE, HOLDS, sightKind, kindFor, bearing }
