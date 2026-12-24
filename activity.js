'use strict'

/**
 * activity.js — what the players around it are doing, worked out from what it sees, the way a person glances over and
 * gets it: "Steve is mining stone", "Alex is building a wall out of oak planks", "she's fighting a zombie", "he's
 * running off", "they're planting wheat".
 *
 * Evidence, per player (only players it can see, within 16 blocks):
 *   - blocks that break or appear next to them (within 6) while they swing, or matching what they hold;
 *   - what they hold; whether they sneak; how fast they move (still / walking / running) and toward or away from it;
 *   - who they hit or who hits them.
 * Old evidence fades after 30 s.
 *
 *   Activity.attach(bot)          start watching
 *   Activity.of(name)             { label, detail, since } — the best reading for that player, or null
 *   describe(reading)             "mining stone (6 blocks), holding an iron pickaxe"
 *   helpPlan(reading)             what helping would mean: a plan for requests like "help me with this" (requests.js)
 */

const WINDOW = 30000
const CROPS = /^(wheat|carrots|potatoes|beetroots|nether_wart|melon_stem|pumpkin_stem|sweet_berry_bush|cocoa|torchflower_crop|pitcher_crop)$/
const SEEDS = /_seeds$|^(carrot|potato|nether_wart|pitcher_pod|torchflower_seeds)$/

class Activity {
  constructor ({ now = () => Date.now() } = {}) {
    this.now = now
    this.players = new Map() // name → { broke: [{name, at}], placed: [...], swingAt, hits: [{target, at}], hurtBy: [...], moves: [{x,z,at}], sneaking, holding }
  }

  rec (name) {
    if (!this.players.has(name)) this.players.set(name, { broke: [], placed: [], hits: [], hurtBy: [], moves: [], swingAt: 0, holding: null, sneaking: false })
    return this.players.get(name)
  }

  attach (bot) {
    this.bot = bot
    const near = (pos, max) => Object.values(bot.players).map((p) => p.entity).filter((e) => e && e !== bot.entity && e.position.distanceTo(pos) <= max)
      .sort((a, b) => a.position.distanceTo(pos) - b.position.distanceTo(pos))
    bot.on('entitySwingArm', (e) => { if (e?.type === 'player' && e.username) this.rec(e.username).swingAt = this.now() })
    bot.on('blockUpdate', (oldB, newB) => {
      if (!oldB || !newB || oldB.name === newB.name || !bot.entity) return
      const pos = newB.position
      if (pos.distanceTo(bot.entity.position) > 24) return
      const who = near(pos.offset(0.5, 0.5, 0.5), 6)
      if (!who.length) return
      const now = this.now()
      if (newB.name === 'air' || newB.name === 'cave_air') {
        // Broken: the nearest player who swung just now.
        const p = who.find((e) => now - this.rec(e.username).swingAt < 1500)
        if (p) this.onBroke(p.username, oldB.name, pos)
      } else if (oldB.name === 'air' || oldB.name === 'cave_air' || oldB.name === 'water' || oldB.boundingBox === 'empty') {
        // Placed: the nearest player holding that block (or its seed, for crops).
        const p = who.find((e) => { const h = e.heldItem?.name; return h && (h === newB.name || (CROPS.test(newB.name) && SEEDS.test(h)) || (newB.name.endsWith('wall_torch') && h === 'torch')) }) || who[0]
        if (p && now - this.rec(p.username).swingAt < 1500) this.onPlaced(p.username, newB.name, pos, newB)
      } else if (oldB.name === 'dirt' || oldB.name === 'grass_block') {
        if (newB.name === 'farmland') { const p = who[0]; if (p) this.onPlaced(p.username, 'farmland', pos) }
      }
    })
    bot.on('entityHurt', (e, source) => {
      const attacker = source && source.type === 'player' ? source : null
      if (attacker?.username) this.onHit(attacker.username, e.username || e.name)
      if (e?.type === 'player' && e.username && source) this.rec(e.username).hurtBy.push({ by: source.username || source.name, at: this.now() })
    })
    this.timer = setInterval(() => {
      if (!bot.entity) return
      for (const p of Object.values(bot.players)) {
        const e = p.entity
        if (!e || e === bot.entity || e.position.distanceTo(bot.entity.position) > 16) continue
        const r = this.rec(p.username)
        r.holding = e.heldItem?.name || null
        r.sneaking = Boolean(e.crouching)
        r.moves.push({ x: e.position.x, z: e.position.z, at: this.now(), d: e.position.distanceTo(bot.entity.position) })
        if (r.moves.length > 12) r.moves.shift()
      }
    }, 500)
  }

  detach () { clearInterval(this.timer) }

  onBroke (name, block, pos) {
    this.rec(name).broke.push({ name: block, at: this.now() })
    if (pos) this.onWork?.(name, 'dug', block, pos) // kept for longer than this glance: handiwork.js
  }

  onPlaced (name, block, pos, b) {
    this.rec(name).placed.push({ name: block, at: this.now() })
    if (pos) this.onWork?.(name, 'built', block, pos, b)
  }

  onHit (name, target) { this.rec(name).hits.push({ target, at: this.now() }) }

  /** The best reading for a player: what they're doing, with the details. */
  of (name) {
    const r = this.players.get(name)
    if (!r) return null
    const live = this.bot?.players?.[name]?.entity // what they hold right now, not as of the last sample
    if (live) { r.holding = live.heldItem?.name || null; r.sneaking = Boolean(live.crouching) }
    const now = this.now()
    const fresh = (list) => list.filter((x) => now - x.at < WINDOW)
    r.broke = fresh(r.broke); r.placed = fresh(r.placed); r.hits = fresh(r.hits); r.hurtBy = fresh(r.hurtBy)
    const top = (list) => { const c = {}; for (const x of list) c[x.name] = (c[x.name] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0] }
    const moves = r.moves.filter((m) => now - m.at < 4000)
    let speed = 0
    let away = 0
    if (moves.length >= 2) {
      const a = moves[0]; const b = moves.at(-1)
      const dt = (b.at - a.at) / 1000 || 1
      speed = Math.hypot(b.x - a.x, b.z - a.z) / dt
      away = (b.d - a.d) / dt
    }
    const base = { holding: r.holding, sneaking: r.sneaking, speed: Math.round(speed * 10) / 10 }
    const hit = top(r.hits.map((h) => ({ name: h.target })))
    if (hit) return { ...base, label: 'fighting', detail: hit[0], count: hit[1] }
    if (r.hurtBy.length && speed > 4 && away > 1) return { ...base, label: 'fleeing', detail: r.hurtBy.at(-1).by }
    const placed = top(r.placed)
    const broke = top(r.broke)
    if (placed && (placed[0] === 'farmland' || CROPS.test(placed[0]))) return { ...base, label: 'farming', detail: placed[0] === 'farmland' ? 'tilling' : placed[0], count: placed[1] }
    if (broke && CROPS.test(broke[0])) return { ...base, label: 'farming', detail: `harvesting ${broke[0]}`, count: broke[1] }
    if (placed && (!broke || placed[1] >= broke[1])) return { ...base, label: 'building', detail: placed[0], count: placed[1] }
    if (broke) return { ...base, label: /_log$|_stem$/.test(broke[0]) ? 'chopping' : 'mining', detail: broke[0], count: broke[1] }
    if (speed > 5) return { ...base, label: away > 2 ? 'running off' : away < -2 ? 'running toward you' : 'running' }
    if (speed > 1.5) return { ...base, label: away > 1 ? 'walking away' : away < -1 ? 'coming over' : 'walking' }
    if (r.sneaking) return { ...base, label: 'sneaking' }
    return moves.length ? { ...base, label: 'standing around' } : null
  }
}

/** "mining stone (6 blocks), holding an iron pickaxe" */
function describe (a) {
  if (!a) return ''
  const n = (s) => String(s || '').replace(/_/g, ' ')
  const what = {
    fighting: `fighting ${n(a.detail)}`,
    fleeing: `running away from ${n(a.detail)}`,
    farming: a.detail === 'tilling' ? 'tilling the ground for a farm' : /^harvesting/.test(a.detail) ? n(a.detail) : `planting ${n(a.detail)}`,
    building: `building with ${n(a.detail)}${a.count > 1 ? ` (${a.count} placed)` : ''}`,
    mining: `mining ${n(a.detail)}${a.count > 1 ? ` (${a.count} blocks)` : ''}`,
    chopping: `chopping ${n(a.detail)}${a.count > 1 ? ` (${a.count})` : ''}`
  }[a.label] || a.label
  return `${what}${a.holding && !['standing around'].includes(a.label) ? `, holding ${n(a.holding)}` : a.holding ? ` holding ${n(a.holding)}` : ''}`
}

/**
 * What "help me (with this)" means given what they're doing: a plan (requests.js format), or null.
 */
function helpPlan (a) {
  if (!a) return null
  if (a.label === 'mining' && a.detail) return { name: 'mineBlock', args: { blockType: a.detail, count: 8 }, runs: 2, description: `help mine ${a.detail.replace(/_/g, ' ')}` }
  if (a.label === 'chopping' && a.detail) return { name: 'mineBlock', args: { blockType: 'log', count: 8 }, runs: 2, description: 'help chop wood' }
  if (a.label === 'farming') return /^harvesting/.test(a.detail) ? { name: 'harvestCrops', args: { anyField: true }, runs: 1, description: 'help harvest' } : { name: 'plantCrops', args: {}, runs: 1, description: 'help plant crops' }
  if (a.label === 'building' && a.detail) return { name: 'mineBlock', args: { blockType: /_planks$/.test(a.detail) ? 'log' : a.detail, count: 16 }, runs: 2, description: `get more ${a.detail.replace(/_/g, ' ')} for their build`, bring: a.detail }
  return null
}

module.exports = { Activity, describe, helpPlan }
