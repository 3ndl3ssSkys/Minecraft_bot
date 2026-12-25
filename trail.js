'use strict'

/**
 * trail.js — the way it went, so it can go back the way it came.
 *
 * A player who walks into a cave remembers roughly how they got there: left at the lava, up the stairs, out. This
 * keeps that as a small map of paths: a point where it turned (or every 24 blocks), joined to the next one. Walking
 * the same way again adds nothing; a new branch grows off the old one. So "back to the base" or "out of here" is the
 * shortest way over ground it has already walked, even where the world isn't loaded and no route could be planned.
 *
 *   step(pos, dim)              twice a second while it moves
 *   route(from, to, dim)        the known way, as points → { points, length } or null
 *   wayOut(from, dim)           the known way to the nearest spot under the open sky
 *   whereWas(ms)                where it was that long ago
 *   travel(ctx, target)         walk it: known way first, otherwise straight there in legs
 *
 * A fall is a one-way street (it can go down it again, not up). A teleport, a portal or a death breaks the line.
 * Saved inside `places`, packed small. At most MAX_NODES points: the oldest detours go first.
 */

const { Vec3 } = require('vec3')
const { scout, stairway } = require('./scout')

const STEEP = 10 // this far up or down, the way is looked for on foot first (scout.js)
const LEG = 24 // a straight stretch gets a point this often
const BEND = 1.6 // off the straight line by this much: it turned
const ON = 2.5 // this close to a known way (and about as high) is on it
const JUMP = 16 // further than this between two looks: it didn't walk there
const MAX_NODES = 1200
const CELL = 32
const LOG_MS = 20000
const LOG_KEEP = 360

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

/** The nearest point of the stretch a–b to p: { d, t, point }. */
function onStretch (p, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y; const dz = b.z - a.z
  const len = dx * dx + dy * dy + dz * dz
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / len)) : 0
  const point = { x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t }
  return { d: dist(p, point), t, point }
}

/** A heap of [cost, value], smallest first. */
class Heap {
  constructor () { this.a = [] }
  get size () { return this.a.length }
  push (cost, value) {
    const a = this.a
    let i = a.push([cost, value]) - 1
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p }
  }

  pop () {
    const a = this.a
    const top = a[0]
    const last = a.pop()
    if (a.length) {
      a[0] = last
      for (let i = 0; ;) {
        const l = 2 * i + 1
        const m = l + 1 < a.length && a[l + 1][0] < a[l][0] ? l + 1 : l
        if (l >= a.length || a[m][0] >= a[i][0]) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

class Trail {
  constructor (data = null) {
    this.nodes = new Map() // id → { id, x, y, z, dim, at, sky, links: Map(id → 1 down a fall | -1 up one | 0) }
    this.grid = new Map() // "dim|cx|cz" → Set(ids of nodes whose stretches pass here)
    this.log = [] // { x, y, z, dim, at }: where it was, every 20 s
    this.next = 1
    this.last = null // the point the current stretch started at
    this.buf = [] // positions since then
    this.hit = null // the known stretch it is walking along: { a, b, point }
    if (data) this.load(data)
  }

  // --- the map ------------------------------------------------------------------------------------------------------

  cell (dim, x, z) { return `${dim}|${Math.floor(x / CELL)}|${Math.floor(z / CELL)}` }

  add (p, dim, { sky = false, now = Date.now() } = {}) {
    const n = { id: this.next++, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10, dim, at: now, sky, links: new Map() }
    this.nodes.set(n.id, n)
    const k = this.cell(dim, n.x, n.z)
    if (!this.grid.has(k)) this.grid.set(k, new Set())
    this.grid.get(k).add(n.id)
    return n
  }

  remove (n) {
    for (const id of n.links.keys()) this.nodes.get(id)?.links.delete(n.id)
    this.nodes.delete(n.id)
    this.grid.get(this.cell(n.dim, n.x, n.z))?.delete(n.id)
    if (this.last === n) this.last = null
    if (this.hit && (this.hit.a === n || this.hit.b === n)) this.hit = null
  }

  link (a, b, fall = 0) {
    if (a === b) return
    a.links.set(b.id, fall)
    b.links.set(a.id, -fall)
  }

  /** The nearest known way to a spot: { d, a, b, point } (b null at a lone point), or null. Heights count double. */
  nearest (pos, dim, max = ON) {
    let best = null
    const reach = Math.ceil((max + LEG + JUMP) / CELL) // a stretch is at most this long, so its ends are this near
    const cx = Math.floor(pos.x / CELL); const cz = Math.floor(pos.z / CELL)
    const done = new Set()
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        for (const id of this.grid.get(`${dim}|${cx + i}|${cz + j}`) || []) {
          const a = this.nodes.get(id)
          const see = (h, b) => {
            const d = Math.hypot(h.point.x - pos.x, (h.point.y - pos.y) * 2, h.point.z - pos.z)
            if (d <= max && (!best || d < best.d)) best = { d, a, b, point: h.point, t: h.t }
          }
          if (!a.links.size) see({ point: a, t: 0 }, null)
          for (const other of a.links.keys()) {
            const k = id < other ? `${id}-${other}` : `${other}-${id}`
            if (done.has(k)) continue
            done.add(k)
            const b = this.nodes.get(other)
            if (b) see(onStretch(pos, a, b), b)
          }
        }
      }
    }
    return best
  }

  /** The point of the map at a hit: an end of the stretch when it is near one, otherwise a new point in the stretch. */
  pointAt (hit, sky, now) {
    if (!hit.b) return hit.a
    if (dist(hit.point, hit.a) < 3) return hit.a
    if (dist(hit.point, hit.b) < 3) return hit.b
    const { a, b } = hit
    const fall = a.links.get(b.id)
    if (fall === undefined) return a // the stretch has been cut since
    const n = this.add(hit.point, a.dim, { sky: a.sky && b.sky && sky !== false, now })
    a.links.delete(b.id); b.links.delete(a.id)
    this.link(a, n, fall); this.link(n, b, fall)
    return n
  }

  // --- walking ------------------------------------------------------------------------------------------------------

  /** Forget the thread: it was moved (teleport, portal, respawn), or it flew. */
  lift () { this.flush(); this.last = null; this.buf = []; this.hit = null; this.prev = null }

  /** End the current stretch where it is now. */
  flush (now = Date.now()) {
    const end = this.buf.at(-1)
    if (!this.last || !end || dist(end, this.last) < 3) return
    const n = this.add(end, this.last.dim, { sky: end.sky, now })
    this.link(this.last, n)
    this.last = n
    this.buf = []
  }

  /** Where it is now. sky: the open sky is above it. */
  step (pos, dim, { sky = false, now = Date.now() } = {}) {
    if (!pos || !Number.isFinite(pos.x)) return
    const p = { x: pos.x, y: pos.y, z: pos.z, sky }
    if (!this.log.length || now - this.log.at(-1).at >= LOG_MS) this.note(p, dim, now)
    const prev = this.prev
    if (prev && (prev.dim !== dim || dist(prev, p) > JUMP)) this.lift()
    if (prev && prev.dim === dim && dist(prev, p) < 0.3) return
    const fell = this.prev && prev.y - p.y > 2.2 && flat(prev, p) < (prev.y - p.y)
    this.prev = { ...p, dim }

    const hit = this.nearest(p, dim)
    // On ground it knows, unless that is just the last point it left behind on this new way.
    const known = hit && !(this.last && !this.hit && (hit.a === this.last || hit.b === this.last) && dist(hit.point, this.last) < 1.5)
    if (known) {
      if (this.last && !this.hit) { // the new way has come out on an old one
        const end = this.pointAt(hit, sky, now)
        if (end !== this.last && dist(end, this.last) > 1) this.closeOn(end, now)
      }
      this.hit = hit
      this.last = null
      this.buf = []
      hit.a.at = now
      if (hit.b) hit.b.at = now
      return
    }
    if (!this.last) {
      // Leaving a known way, or the first step anywhere: a branch starts here.
      this.last = this.hit ? this.pointAt(this.hit, sky, now) : this.add(p, dim, { sky, now })
      this.hit = null
      this.buf = []
    }
    if (fell) { // the top of the fall, then straight to the bottom
      const top = prev
      if (dist(top, this.last) >= 1.5) { const t = this.add(top, dim, { sky: top.sky, now }); this.link(this.last, t); this.last = t }
      const bottom = this.add(p, dim, { sky, now })
      this.link(this.last, bottom, 1)
      this.last = bottom
      this.buf = []
      this.trim()
      return
    }
    const bent = this.buf.some((q) => onStretch(q, this.last, p).d > BEND)
    if (bent || dist(p, this.last) >= LEG) {
      const corner = bent ? this.buf.at(-1) : p
      if (dist(corner, this.last) >= 1.5) {
        const n = this.add(corner, dim, { sky: corner.sky, now })
        this.link(this.last, n)
        this.last = n
        this.trim()
      }
      this.buf = []
    }
    this.buf.push(p)
  }

  /** The stretch it is on ends at a point of the map (with a corner in between when it bent just now). */
  closeOn (end, now) {
    const corner = this.buf.find((q) => onStretch(q, this.last, end).d > BEND)
    if (corner && dist(corner, this.last) >= 1.5) {
      const n = this.add(corner, end.dim, { sky: corner.sky, now })
      this.link(this.last, n)
      this.last = n
    }
    if (dist(this.last, end) <= LEG * 2) this.link(this.last, end)
  }

  note (p, dim, now) {
    const last = this.log.at(-1)
    if (last && last.dim === dim && dist(last, p) < 6) { last.till = now; return }
    this.log.push({ x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), dim, at: now })
    if (this.log.length > LOG_KEEP) this.log = this.log.filter((_, i) => i % 2 === 0 || i > LOG_KEEP / 2) // the far past gets coarser
  }

  /** Over the limit: the oldest dead ends and in-between points go first. */
  trim () {
    if (this.nodes.size <= MAX_NODES) return
    const old = [...this.nodes.values()].filter((n) => n !== this.last && n !== this.hit?.a && n !== this.hit?.b).sort((a, b) => a.at - b.at)
    let left = Math.ceil(MAX_NODES / 10)
    for (const n of old.slice(0, old.length / 2)) {
      if (left <= 0) return
      if (n.links.size === 2) { // in the middle of a stretch: keep the way, lose the point, when it was nearly straight
        const [a, b] = [...n.links.keys()].map((id) => this.nodes.get(id))
        const fall = -n.links.get(a.id) || n.links.get(b.id)
        if (!fall && dist(a, b) <= LEG * 2 && onStretch(n, a, b).d < 5) { this.remove(n); this.link(a, b); left-- }
      }
    }
    for (const n of old) { if (left <= 0) return; if (this.nodes.has(n.id) && n.links.size <= 1) { this.remove(n); left-- } }
    for (const n of old) { if (left <= 0) return; if (this.nodes.has(n.id)) { this.remove(n); left-- } }
  }

  // --- finding the way ----------------------------------------------------------------------------------------------

  /**
   * Dijkstra over the known ways from a spot. done(node) ends it. Under the open sky it may cut across between two
   * ways that pass close to each other; climbing back up a fall costs a lot (it has to build or dig its way up).
   */
  search (from, dim, { near = 24, done }) {
    // Where it is right now hangs on the way it is walking, not on another one that happens to pass close by.
    const mine = this.prev && this.prev.dim === dim && dist(this.prev, from) < 6 ? (this.hit || (this.last && { a: this.last })) : null
    const start = mine || this.nearest(from, dim, near)
    if (!start) return null
    const cost = new Map()
    const before = new Map()
    const open = new Heap()
    for (const n of [start.a, start.b].filter(Boolean)) {
      const c = dist(from, n)
      cost.set(n.id, c)
      open.push(c, n)
    }
    while (open.size) {
      const [c, n] = open.pop()
      if (c > cost.get(n.id)) continue
      if (done(n)) {
        const points = []
        for (let x = n; x; x = before.get(x.id)) points.unshift({ x: x.x, y: x.y, z: x.z, sky: x.sky })
        return { points, length: Math.round(c), end: n }
      }
      const go = (m, w) => { const t = c + w; if (t < (cost.get(m.id) ?? Infinity)) { cost.set(m.id, t); before.set(m.id, n); open.push(t, m) } }
      for (const [id, fall] of n.links) {
        const m = this.nodes.get(id)
        if (m) go(m, dist(n, m) + (fall < 0 ? 40 : 0))
      }
      if (n.sky) {
        for (let i = -1; i <= 1; i++) {
          for (let j = -1; j <= 1; j++) {
            for (const id of this.grid.get(`${n.dim}|${Math.floor(n.x / CELL) + i}|${Math.floor(n.z / CELL) + j}`) || []) {
              const m = this.nodes.get(id)
              if (m !== n && m.sky && Math.abs(m.y - n.y) <= 4 && flat(m, n) <= 28) go(m, dist(n, m) * 1.6)
            }
          }
        }
      }
    }
    return null
  }

  /** The known way from one spot to another, ending at `to`: { points, length } or null. */
  route (from, to, dim, { near = 24 } = {}) {
    const goal = this.nearest(to, dim, near)
    if (!goal) return null
    const r = this.search(from, dim, { near, done: (n) => n === goal.a || n === goal.b })
    if (!r) return null
    r.points.push({ x: to.x, y: to.y, z: to.z, sky: r.end.sky })
    return { points: r.points, length: Math.round(r.length + dist(r.end, to)) }
  }

  /** The known way out: to the nearest spot it has stood on under the open sky. */
  wayOut (from, dim) {
    const r = this.search(from, dim, { done: (n) => n.sky })
    return r && { points: r.points, length: r.length }
  }

  /** Where it was that long ago (within its memory), or null. */
  whereWas (ms, now = Date.now()) {
    const t = now - ms
    let hit = this.log[0] || null // longer ago than it can remember: the earliest it knows
    for (const e of this.log) { if (e.at <= t) hit = e; else break }
    return hit
  }

  /** The last place it was that isn't here: at least `away` blocks off (for "go back"). */
  before (here, dim, { away = 32 } = {}) {
    for (let i = this.log.length - 1; i >= 0; i--) if (this.log[i].dim === dim && dist(this.log[i], here) >= away) return this.log[i]
    return null
  }

  get size () { return this.nodes.size }

  // --- saving -------------------------------------------------------------------------------------------------------

  toJSON () {
    const dims = []
    const d = (dim) => { let i = dims.indexOf(dim); if (i < 0) i = dims.push(dim) - 1; return i }
    const index = new Map()
    const n = []
    for (const x of this.nodes.values()) index.set(x.id, n.push([x.x, x.y, x.z, d(x.dim), Math.round(x.at / 60000), x.sky ? 1 : 0]) - 1)
    const e = []
    for (const x of this.nodes.values()) for (const [id, fall] of x.links) if (index.get(x.id) < index.get(id)) e.push(fall ? [index.get(x.id), index.get(id), fall] : [index.get(x.id), index.get(id)])
    return { dims, n, e, log: this.log.map((l) => [l.x, l.y, l.z, d(l.dim), Math.round(l.at / 1000)]) }
  }

  load ({ dims = [], n = [], e = [], log = [] }) {
    try {
      const made = n.map(([x, y, z, d, at, sky]) => this.add({ x, y, z }, dims[d], { sky: Boolean(sky), now: at * 60000 }))
      for (const [a, b, fall = 0] of e) if (made[a] && made[b]) this.link(made[a], made[b], fall)
      this.log = log.map(([x, y, z, d, at]) => ({ x, y, z, dim: dims[d], at: at * 1000 }))
    } catch { this.nodes.clear(); this.grid.clear(); this.log = [] }
  }
}

/**
 * Is it out under the open sky (leaves don't count)? The Nether has none. The bottom of a shaft doesn't count either,
 * though the sky shows at the top of it, corridor or not: outside, the sky shows a few steps away as well.
 */
function openSky (bot) { return Boolean(bot.entity && bot.blockAt) && skyAt(bot, bot.entity.position) }

function skyAt (bot, at) {
  if (/nether/.test(String(bot.game?.dimension))) return false
  const p = new Vec3(Math.floor(at.x), Math.floor(at.y), Math.floor(at.z))
  const sky = (dx, from, dz) => {
    for (let dy = from; dy <= 48; dy++) {
      const b = bot.blockAt(p.offset(dx, dy, dz))
      if (b && b.boundingBox === 'block' && !/leaves|glass/.test(b.name)) return false
    }
    return true
  }
  // At head height: beside a hole one deep, or downhill, that is open air. Two deep it is rock, and it isn't out yet.
  return sky(0, 2, 0) && AROUND.some(([x, z]) => sky(x, 1, z))
}
const AROUND = [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2]]

// --- walking a known way --------------------------------------------------------------------------------------------

/**
 * The next point of a route worth walking to from here: as far along as makes one leg. In the open it may skip points
 * (the ground between them is easy); inside, it takes them one by one, so it stays in the tunnel it came through.
 */
function nextLeg (points, i, here, { open = 40, inside = 22 } = {}) {
  let along = dist(here, points[i])
  let k = i
  while (k + 1 < points.length) {
    const d = dist(points[k], points[k + 1])
    const sky = points[k].sky && points[k + 1].sky
    if (along + d > (sky ? open : inside)) break
    along += d
    k++
  }
  return k
}

/** Is the way it knows worth taking over heading straight there? Under the ground nearly always. */
function worthIt (route, from, to, { underground = false } = {}) {
  if (!route) return false
  const straight = dist(from, to)
  return route.length <= straight * (underground ? 4 : 1.7) + 40
}

/**
 * Walk to a far spot: along ways it has walked before when there are any, otherwise straight there, in legs either way
 * (one long route over land that isn't loaded can't be planned). Returns { left, along, legs }: blocks still to go
 * (0 = there), whether it retraced a known way.
 */
async function travel (ctx, target, { range = 2, trail, dim, underground = false, route = null, budgetMs = 150000, inside = 22, helpers }) {
  const { bot, signal } = ctx
  const { gotoGoal, goals, ActionError, throwIfAborted } = helpers
  const me = () => bot.entity.position
  const t0 = Date.now()
  const known = route || trail?.route(me(), target, dim)
  let points = known && (route || worthIt(known, me(), target, { underground })) ? known.points : null
  const along = Boolean(points)
  let i = 0
  let fails = 0
  let legs = 0
  const there = () => (Number.isFinite(target.y) ? dist(me(), target) : flat(me(), target)) <= range + 1
  while (!there()) {
    throwIfAborted(signal)
    const left = Date.now() - t0
    if (left > budgetMs) break
    let goal
    let far
    if (points && i < points.length) {
      const k = nextLeg(points, i, me(), { inside })
      const p = points[k]
      const last = k === points.length - 1
      far = dist(me(), p)
      goal = last ? new goals.GoalNear(target.x, target.y, target.z, range) : new goals.GoalNear(p.x, p.y, p.z, 2)
      i = k + 1
    } else {
      const d = flat(me(), target)
      far = Math.min(d, 48)
      if (d > 56) {
        const f = 48 / d
        goal = new goals.GoalNearXZ(Math.floor(me().x + (target.x - me().x) * f), Math.floor(me().z + (target.z - me().z) * f), 4)
      } else goal = Number.isFinite(target.y) ? new goals.GoalNear(target.x, target.y, target.z, range) : new goals.GoalNearXZ(target.x, target.z, range)
    }
    const at = me().clone()
    try {
      await gotoGoal(ctx, goal, { timeoutMs: Math.max(8000, Math.min(15000 + far * 1200, budgetMs - left)), label: helpers.label || 'the way back' })
      legs++
      fails = 0
    } catch (err) {
      if (!['NO_PATH', 'STUCK', 'PATH_TIMEOUT'].includes(err.code)) throw err
      if (at.distanceTo(me()) > 8) { fails = 0; if (points) i = Math.max(0, i - 1); continue } // it got somewhere: on from here
      // Something is in the way now: try the point after it, then give the known way up and head straight there.
      if (points && ++fails >= 2) { points = null; fails = 0; continue }
      if (!points && ++fails >= 2) throw new ActionError(err.code, `Couldn't get any closer than ${Math.round(dist(me(), { ...target, y: target.y ?? me().y }))} blocks.`)
    }
  }
  return { left: there() ? 0 : Math.round(flat(me(), target)), along, legs, length: known?.length }
}

/** A walk of any length: the way it knows when that is worth it, otherwise one plain route. */
async function walkTo (ctx, goal, target, { timeoutMs, label, range = 2 }, helpers) {
  const here = ctx.bot.entity.position
  const trail = ctx.places?.trail
  if (trail && dist(here, target) > 40) {
    const underground = !openSky(ctx.bot)
    const route = trail.route(here, target, ctx.dimension())
    if (worthIt(route, here, target, { underground })) {
      const how = await travel(ctx, target, { range, trail, dim: ctx.dimension(), underground, route, helpers: { ...helpers, label } })
      if (how.left > 0) throw new helpers.ActionError('PATH_TIMEOUT', `Still ${how.left} blocks from ${label}.`)
      return
    }
  }
  if (Number.isFinite(target.y) && Math.abs(target.y - here.y) >= STEEP && dist(here, target) < 160 && await upOrDown(ctx, target, { label, range }, helpers)) return
  await helpers.gotoGoal(ctx, goal, { timeoutMs, label })
}

/**
 * Somewhere far below or above that it has no known way to. On foot through the cave when there is a way (scout.js),
 * otherwise by a staircase through the rock. Returns false when it is already there or this is no help.
 */
async function upOrDown (ctx, target, { label, range }, helpers) {
  const { bot, signal } = ctx
  const legs = (points, inside) => travel(ctx, target, { range, trail: null, dim: null, route: { points, length: points.length }, inside, helpers: { ...helpers, label } })
  for (let tries = 0; tries < 3; tries++) {
    helpers.throwIfAborted(signal)
    const here = bot.entity.position.clone()
    if (dist(here, target) <= range + 1) return true
    if (Math.abs(target.y - here.y) < 5) return false // near enough in height: the ordinary planner does the rest
    const way = await scout(bot, target, { range: Math.max(1.5, range), signal })
    helpers.throwIfAborted(signal)
    if (!way) break
    ctx.log?.debug?.(`a way on foot to ${label}: ${way.length} steps (${Math.round(dist(here, target))} blocks straight)`)
    try {
      const how = await legs(way.map((p) => ({ ...p, sky: false })), 11)
      if (how.left <= 0) return true
    } catch (err) {
      if (!['NO_PATH', 'STUCK', 'PATH_TIMEOUT'].includes(err.code)) throw err
    }
    if (dist(here, bot.entity.position) < 6) break // it isn't getting anywhere this way
  }
  const here = bot.entity.position
  if (Math.abs(target.y - here.y) < STEEP) return false
  if (!bot.inventory.items().some((i) => /_pickaxe$/.test(i.name))) throw new helpers.ActionError('NO_PATH', `There is no way to ${label} on foot (${Math.round(Math.abs(target.y - here.y))} blocks ${target.y < here.y ? 'down' : 'up'}): it takes a pickaxe to dig there.`)
  const how = await legs(stairway(here, target), 9)
  return how.left <= 0
}

/**
 * Where "back", "the way out", "home" or a remembered name is: { label, x, y, z, route? }, or { error: [code, text] }.
 * Shared by going there (goBackTo) and leading someone there (guide.js).
 */
function whereTo (query, { places, here, dim, underground, minutes = null, speaker = null }) {
  const trail = places?.trail
  const q = String(query ?? '').toLowerCase().trim()
  if (OUT.test(q)) {
    if (!underground) return { error: ['ALREADY_DONE', "You're outside already."] }
    const route = trail?.wayOut(here, dim)
    return route ? { label: 'the way out', ...route.points.at(-1), route } : { error: ['NOT_FOUND', "You don't remember a way out from here. climbOut digs one."] }
  }
  if (Number.isFinite(minutes) && minutes > 0) {
    const was = trail?.whereWas(minutes * 60000)
    if (!was) return { error: ['NOT_FOUND', `You don't remember where you were ${minutes} minutes ago.`] }
    if (was.dim !== dim) return { error: ['WRONG_PLACE', `You were in the ${String(was.dim).replace(/^minecraft:|^the_/g, '')} then.`] }
    return { label: `where you were ${minutes} min ago`, x: was.x, y: was.y, z: was.z }
  }
  if (BACK.test(q)) {
    // Where it set out from the last time it went somewhere on purpose; else the last place that isn't here.
    const left = trail?.left
    const was = (left && left.dim === dim && Date.now() - left.at < 45 * 60000 && dist(left, here) >= 6 && left) || trail?.before(here, dim) || trail?.before(here, dim, { away: 10 })
    return was ? { label: 'where you were before', x: was.x, y: was.y, z: was.z } : { error: ['NOT_FOUND', "You haven't been anywhere else yet."] }
  }
  const hit = places?.resolve?.(q, here, dim, { speaker })
  return hit || { error: ['NOT_FOUND', `You don't remember a place called "${q}" here. ${places?.recallNames?.(here, dim) || ''}`.trim()] }
}

// --- the action -----------------------------------------------------------------------------------------------------

const OUT = /^(the )?(surface|outside|out|way out|exit|daylight|up top|above ground)$/
const BACK = /^(back|the way (i|you|we) came|where (i|you|we) (was|were|came from)|before|last place|previous place)?$/

function install (ACTIONS, helpers, SHORT) {
  const { ActionError } = helpers
  ACTIONS.goBackTo = {
    description: 'Go to a place you remember by its name ("home", "the village", "sam\'s base", "the crafting table", "where i died"), "surface" (the way out of a cave), or "back" / minutes (where you were before). Takes the way you walked before when it knows one.',
    params: { place: 'string: a remembered place, "surface" or "back"', minutes: 'number, optional: where you were that many minutes ago' },
    async run (ctx, args) {
      const { bot, places } = ctx
      const trail = places?.trail
      const dim = ctx.dimension()
      const here = bot.entity.position
      const q = String(args?.place ?? args?.name ?? args?.to ?? '').trim()
      const underground = !openSky(bot)
      const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v))
      const target = Number.isFinite(num(args?.x)) && Number.isFinite(num(args?.z))
        ? { label: q || 'there', x: num(args.x), y: Number.isFinite(num(args.y)) ? num(args.y) : undefined, z: num(args.z) }
        : whereTo(q, { places, here, dim, underground, minutes: num(args?.minutes) })
      if (target.error?.[0] === 'ALREADY_DONE') return target.error[1]
      if (target.error) throw new ActionError(...target.error)
      const range = Number.isFinite(target.y) ? 2 : 6
      // "Back" is the spot it leaves now (carrying on with a trip it hasn't finished doesn't move that).
      if (trail && trail.goingTo !== target.label) { trail.left = { x: Math.floor(here.x), y: Math.floor(here.y), z: Math.floor(here.z), dim, at: Date.now() }; trail.goingTo = target.label }
      const how = await travel(ctx, target, { range, trail, dim, underground, route: target.route, helpers: { ...helpers, label: target.label } })
      // Out means out: two deep in the mouth of its own shaft is near the way out, not outside.
      if (!(how.left > 0) && target.label === 'the way out') {
        for (let i = 0; i < 2 && !openSky(bot); i++) await helpers.gotoGoal(ctx, { x: target.x, y: target.y, z: target.z, isEnd: (n) => skyAt(bot, n), heuristic: (n) => Math.max(0, target.y - n.y), hasChanged: () => false, isValid: () => true }, { timeoutMs: 12000, label: target.label }).catch((err) => { if (err.code === 'ABORTED') throw err })
      }
      if (trail && !(how.left > 0)) trail.goingTo = null
      if (how.left > 0) return `On the way to ${target.label}: about ${how.left} blocks left${how.along ? ', going back the way you came' : ''}. goBackTo again to carry on.`
      return `You're at ${target.label}${how.along ? ' (went the way you know)' : ''}.`
    }
  }
  SHORT.goBackTo = 'go to a remembered place by name, "surface" (way out) or "back" (where you were), the way you came'
}

module.exports = { Trail, travel, walkTo, whereTo, nextLeg, worthIt, onStretch, openSky, install, MAX_NODES, LEG }
