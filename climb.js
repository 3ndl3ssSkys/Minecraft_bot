'use strict'

/**
 * climb.js — ladders, the way a player takes them.
 *
 * The route library plans through ladders, but its walking makes a mess of them: it aims at a point inside the
 * ladder itself (so the body catches on the ladder's edge at the foot and never gets on), a block too high, and it
 * keeps "forward" pressed on the way down, which on a ladder means climbing: down one, up two, down one.
 *
 *   fixPath   puts the route's points on the free side of the ladder and back in the cell they belong to
 *   keys      on the ladder with the next point above: hold jump (before 1.14: walk into it). Below: let go of
 *             everything and slide. Leaving it sideways: wait until the feet are level with the way out, then go.
 */

const { Vec3 } = require('vec3')

/** Which way a ladder faces = the side of its cell that is free. */
const FACE = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }
const OFF = 0.1 // its 3/16 of wood leaves the body 0.0125 to spare in the middle of the cell: stand this far out

function facing (bot, x, y, z) {
  let b
  try { b = bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z))) } catch { return null }
  if (!b || b.name !== 'ladder') return null
  try { return FACE[b.getProperties().facing] || [0, 0] } catch { return [0, 0] }
}

const plain = (n) => !(n.toBreak && n.toBreak.length) && !(n.toPlace && n.toPlace.length)

/** Move a route's points off the ladders they stand in. In place; → how many. */
function fixPath (bot, path) {
  let n = 0
  for (const p of path || []) {
    if (!plain(p)) break // from here on the library hasn't touched the points
    const cx = Math.floor(p.x); const cz = Math.floor(p.z)
    // The library "stands" a point on top of what is in its cell: for a ladder a block up, and off the middle.
    const lifted = Math.abs(p.x - cx - 0.5) + Math.abs(p.z - cz - 0.5) > 0.01 && facing(bot, cx, p.y - 1, cz)
    if (lifted) p.y -= 1
    const f = facing(bot, cx, p.y, cz)
    if (!f) continue
    p.x = cx + 0.5 + f[0] * OFF
    p.z = cz + 0.5 + f[1] * OFF
    n++
  }
  return n
}

/**
 * What the keys should do on a ladder: 'up' | 'slide' | 'over' (off at the top) | null (not its business).
 * on: the feet are in a ladder; under: there is one right below them; next: the route's next point.
 */
function plan ({ pos, on, under, next, ground = false }) {
  if (!next || (!on && !under)) return null
  const same = Math.floor(next.x) === Math.floor(pos.x) && Math.floor(next.z) === Math.floor(pos.z)
  const dy = next.y - pos.y
  if (same && dy <= 0.05) return ground ? null : 'slide' // (standing on the ledge at the top: walk off it first)
  if (same) return on ? 'up' : null
  if (!on) return null
  if (dy > 0.01) return 'over' // the last bit up, pushing toward the way out
  return dy < -0.25 ? 'slide' : null
}

function installClimbing (bot, { enabled = () => true } = {}) {
  if (bot._climb) return bot._climb
  const state = { doing: null, stats: { fixed: 0, up: 0, slide: 0 } }
  let path = null
  const byJump = () => { try { return !bot.registry.isOlderThan('1.14') } catch { return true } }
  const set = (k, v) => { if (bot.getControlState(k) !== v) bot.setControlState(k, v); if (k === 'jump' && !v) bot.jumpQueued = false }
  bot.on('path_update', (r) => { path = r?.path || null; if (path && enabled()) state.stats.fixed += fixPath(bot, path) })
  bot.on('path_reset', () => { path = null })
  bot.on('path_stop', () => { path = null })
  bot.on('physicsTick', () => {
    const e = bot.entity
    state.doing = null
    if (!e || !path?.length || !enabled() || bot.vehicle || e.isInWater || !bot.pathfinder?.isMoving?.()) return
    const next = path[0]
    if (!plain(next)) return
    const p = e.position
    const on = facing(bot, p.x, p.y, p.z)
    const what = plan({ pos: p, on, under: on || facing(bot, p.x, p.y - 1, p.z), next, ground: e.onGround })
    if (!what) return
    state.doing = what
    set('sprint', false)
    if (what === 'over') { set('jump', byJump()); state.stats.up++; return }
    for (const k of ['back', 'left', 'right', 'sneak']) set(k, false)
    const up = what === 'up'
    set('forward', up && !byJump())
    set('jump', up && byJump())
    if (up && !byJump()) bot.look(Math.atan2(on[0], on[1]), 0, true)
    state.stats[what]++
  })
  bot._climb = state
  return state
}

module.exports = { installClimbing, fixPath, plan, facing, OFF }
