'use strict'

/**
 * scout.js — a way on foot to somewhere far above or below, found before setting off.
 *
 * The route library plans with digging and building in mind. For a spot forty blocks down that is far too much to go
 * through: it walked to whatever seemed nearest so far, over and over, and paced up and down in the mouth of a cave.
 * On foot alone there is much less to look at, so this looks for the way through the cave first; the library then
 * walks it in short legs (trail.js, travel).
 *
 *   scout(bot, target, opts)   → [points] from the bot to the target, or null when there is no way on foot
 *   stairway(from, target)     → [points] of a staircase through the rock, for when there is none
 */

const { Vec3 } = require('vec3')

const SOLID = 1; const OPEN = 2; const WATER = 3; const BAD = 4
const BAD_BLOCK = /^(lava|fire|soul_fire|magma_block|cactus|campfire|soul_campfire|sweet_berry_bush|powder_snow|wither_rose|cobweb|pointed_dripstone)$/
const WET = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/
const OPENS = /(_door|_fence_gate)$/

/** What each block state is to a pair of feet, worked out once per state. */
function kinds (bot) {
  const known = new Map()
  return (x, y, z) => {
    const id = bot.world.getBlockStateId(new Vec3(x, y, z))
    if (id === null || id === undefined) return 0
    let k = known.get(id)
    if (k === undefined) {
      const b = bot.registry.blocksByStateId[id]
      const name = b?.name || 'air'
      k = BAD_BLOCK.test(name) ? BAD : WET.test(name) ? WATER : (OPENS.test(name) && !/^iron/.test(name)) || b?.boundingBox === 'empty' ? OPEN : SOLID
      known.set(id, k)
    }
    return k
  }
}

/** The cheapest first. */
class Heap {
  constructor () { this.a = [] }
  get size () { return this.a.length }
  push (f, v) {
    const a = this.a
    a.push([f, v])
    for (let i = a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p }
  }

  pop () {
    const a = this.a
    const top = a[0]
    const last = a.pop()
    if (a.length) {
      a[0] = last
      for (let i = 0; ;) {
        const l = 2 * i + 1
        if (l >= a.length) break
        const c = l + 1 < a.length && a[l + 1][0] < a[l][0] ? l + 1 : l
        if (a[i][0] <= a[c][0]) break
        ;[a[i], a[c]] = [a[c], a[i]]; i = c
      }
    }
    return top[1]
  }
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/**
 * On foot from where the bot stands to within `range` of `target`: steps up of one, drops of up to three, wading and
 * swimming at the surface. Looks at `maxCells` places at most, a few milliseconds at a time.
 */
async function scout (bot, target, { range = 2, maxCells = 60000, maxDrop = 3, sliceMs = 10, signal = null, kind = kinds(bot) } = {}) {
  const free = (k) => k === OPEN || k === WATER
  /** Can it be here? On a floor, or afloat with its head out. */
  const stand = (x, y, z) => {
    const here = kind(x, y, z)
    if (!free(here) || !free(kind(x, y + 1, z))) return false
    const below = kind(x, y - 1, z)
    return below === SOLID || (here === WATER && kind(x, y + 1, z) === OPEN)
  }
  const from = bot.entity.position
  const sx = Math.floor(from.x); let sy = Math.floor(from.y + 0.01); const sz = Math.floor(from.z)
  for (let i = 0; i < 3 && !stand(sx, sy, sz); i++) sy--
  const h = (x, y, z) => Math.abs(x - target.x) + Math.abs(z - target.z) + Math.abs(y - target.y)
  const key = (x, y, z) => `${x},${y},${z}`
  const cost = new Map([[key(sx, sy, sz), 0]])
  const came = new Map()
  const open = new Heap()
  open.push(h(sx, sy, sz), [sx, sy, sz])
  const closed = new Set()
  let slice = Date.now()
  while (open.size && closed.size < maxCells) {
    if (Date.now() - slice > sliceMs) {
      await new Promise((resolve) => setImmediate(resolve))
      if (signal?.aborted) return null
      slice = Date.now()
    }
    const [x, y, z] = open.pop()
    const k = key(x, y, z)
    if (closed.has(k)) continue
    closed.add(k)
    if (Math.hypot(x - target.x, y - target.y, z - target.z) <= range) {
      const out = []
      for (let at = k; at; at = came.get(at)) { const [px, py, pz] = at.split(',').map(Number); out.push({ x: px, y: py, z: pz }) }
      return out.reverse()
    }
    const g = cost.get(k)
    const headroom = free(kind(x, y + 2, z))
    for (const [dx, dz] of SIDES) {
      const nx = x + dx; const nz = z + dz
      let ny = null
      if (stand(nx, y, nz)) ny = y
      else if (headroom && stand(nx, y + 1, nz)) ny = y + 1
      else if (free(kind(nx, y, nz)) && free(kind(nx, y + 1, nz))) {
        for (let d = 1; d <= maxDrop; d++) {
          const below = kind(nx, y - d, nz)
          if (!free(below)) break
          if (stand(nx, y - d, nz)) { ny = y - d; break }
        }
      }
      if (ny === null) continue
      const nk = key(nx, ny, nz)
      if (closed.has(nk)) continue
      const ng = g + 1 + (ny > y ? 0.6 : (y - ny) * 0.3) + (kind(nx, ny, nz) === WATER ? 1 : 0)
      if (ng >= (cost.get(nk) ?? Infinity)) continue
      cost.set(nk, ng); came.set(nk, k)
      open.push(ng + h(nx, ny, nz), [nx, ny, nz])
    }
  }
  return null
}

/**
 * A staircase to the target through whatever is there: one step along for every step down (or up), straight for it,
 * and back and forth once it is right above (or below).
 */
function stairway (from, target, { run = 6 } = {}) {
  const p = { x: Math.floor(from.x), y: Math.floor(from.y), z: Math.floor(from.z) }
  const out = []
  let turn = 1
  const alongX = Math.abs(target.x - p.x) >= Math.abs(target.z - p.z)
  while (Math.abs(target.y - p.y) > 1 && out.length < 60) {
    let n = Math.min(run, Math.abs(target.y - p.y))
    const dx = target.x - p.x; const dz = target.z - p.z
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 2) {
      n = Math.min(n, Math.max(Math.abs(dx), Math.abs(dz))) // no further down than along: never steeper than stairs
      if (Math.abs(dx) >= Math.abs(dz)) p.x += Math.sign(dx) * n; else p.z += Math.sign(dz) * n
    } else { // right above it: away and back
      if (alongX) p.x += turn * n; else p.z += turn * n
      turn = -turn
    }
    p.y += Math.sign(target.y - p.y) * n
    out.push({ ...p })
  }
  out.push({ x: Math.floor(target.x), y: Math.floor(target.y), z: Math.floor(target.z) })
  return out
}

module.exports = { scout, stairway, kinds }
