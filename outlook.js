'use strict'

/**
 * outlook.js — the lay of the land from where it stands, before it sets off to explore.
 *
 * On a real world the bot looked for trees by swimming two hundred blocks straight out over the sea, because "somewhere
 * new" was all it asked of a direction. Anyone else stands on the hill for a second and sees water on one side and
 * woods on the other. Only what can be seen counts: a hill hides what is behind it.
 *
 *   outlook(bot, angles)          → [{ angle, wet, trees, seen, cliff }]: shares (0..1) of the ground in sight that
 *                                   way, near ground counting most for water; cliff: how near (1 = right here, 0 = none
 *                                   in 60 blocks) the first rock face, up or down, that it would have to get past
 *   scoreOf(view, { wood })       → how much better (or worse) that makes a direction, in "leg lengths"
 */

const { Vec3 } = require('vec3')

const AIR = 0; const LAND = 1; const WET = 2; const TREE = 3; const LAVA = 4
const kindOf = (name) => /^(air|cave_air|void_air)$/.test(name) ? AIR
  : /^(water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column|ice|packed_ice|frosted_ice|lily_pad)$/.test(name) ? WET
    : /_(log|leaves|stem|wood)$/.test(name) && !/^(stripped|melon|pumpkin|attached)/.test(name) ? TREE
      : name === 'lava' ? LAVA : LAND

/** What lies on top at (x, z), looked for from well above its head to well below its feet: { y, kind } or null. */
function groundAt (bot, x, z, from, kinds) {
  const p = new Vec3(Math.floor(x), 0, Math.floor(z))
  for (p.y = from + 48; p.y > from - 72; p.y--) {
    const id = bot.world.getBlockStateId(p)
    if (id === null || id === undefined) return null
    let k = kinds.get(id)
    if (k === undefined) { k = kindOf(bot.registry.blocksByStateId[id]?.name || 'air'); kinds.set(id, k) }
    if (k !== AIR) return { y: p.y, kind: k }
  }
  return null
}

function outlook (bot, angles, { reach = 96, step = 6 } = {}) {
  const eye = bot.entity.position.offset(0, 1.62, 0)
  const from = Math.floor(eye.y)
  const kinds = new Map()
  return angles.map((angle) => {
    let highest = -Infinity // the steepest line of sight so far: what lies below it is hidden
    let sum = 0; let wet = 0; let trees = 0; let seen = 0; let cliff = 0
    let last = bot.entity.position.y
    for (let d = step; d <= reach; d += step) {
      const g = groundAt(bot, eye.x + Math.cos(angle) * d, eye.z + Math.sin(angle) * d, from, kinds)
      if (!g) break // not loaded: too far to see
      const slope = (g.y + 1 - eye.y) / d
      const visible = slope >= highest - 0.02
      highest = Math.max(highest, slope)
      if (g.kind !== TREE) { // (a tree is no cliff)
        const rise = g.y + 1 - last
        if (!cliff && d <= 60 && (rise > step * 1.5 || rise < -step * 1.8)) cliff = 1 - d / 66
        last = g.y + 1
      }
      if (!visible) continue
      const weight = 1 / (1 + d / 48)
      seen++
      sum += weight
      if (g.kind === WET || g.kind === LAVA) wet += weight
      if (g.kind === TREE) trees += weight
    }
    return { angle, seen, wet: sum ? wet / sum : 0, trees: sum ? trees / sum : 0, cliff }
  })
}

function scoreOf (view, { wood = false } = {}) {
  if (!view?.seen) return 0
  return -3 * view.wet - 1.5 * view.cliff + (wood ? 2.5 : 0.3) * Math.min(1, view.trees * 3)
}

module.exports = { outlook, scoreOf, groundAt }
