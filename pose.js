'use strict'

/**
 * pose.js — crawling.
 *
 * Since 1.14 a player with no room to stand or crouch (a trapdoor closed on them, a block landing in their head
 * cell, a one-block gap swum into) drops into a 0.6-high crawl, moves at sneaking speed and stands up again by
 * themselves as soon as there is room. The game client works this out every tick. Mineflayer never does: its body
 * stays 1.8 tall and cannot enter a one-block gap. installPose() adds the rule, so the body can do what a player's
 * does (mining.js: the 1x1 tunnel).
 *
 * Only two heights are kept, standing and crawling: a player forced into a crouch by a 1.5-high ceiling keeps
 * whichever of the two it already had.
 */

const { Vec3 } = require('vec3')

const STAND = 1.8
const CROUCH = 1.5
const CRAWL = 0.6
const EYE = { stand: 1.62, crawl: 0.4 }
const HALF = 0.3

/** Does a body of this height fit at pos, with nothing solid inside it? Unloaded blocks count as free. */
function fits (bot, pos, height, half = HALF) {
  const e = 1e-4
  const x0 = pos.x - half + e; const x1 = pos.x + half - e
  const y0 = pos.y + e; const y1 = pos.y + height - e
  const z0 = pos.z - half + e; const z1 = pos.z + half - e
  for (let cy = Math.floor(y0) - 1; cy <= Math.floor(y1); cy++) { // one lower: fences and walls stand 1.5 tall
    for (let cx = Math.floor(x0); cx <= Math.floor(x1); cx++) {
      for (let cz = Math.floor(z0); cz <= Math.floor(z1); cz++) {
        const b = bot.blockAt(new Vec3(cx, cy, cz), false)
        if (!b || !b.shapes || !b.shapes.length) continue
        for (const s of b.shapes) {
          if (cx + s[0] < x1 && cx + s[3] > x0 && cy + s[1] < y1 && cy + s[4] > y0 && cz + s[2] < z1 && cz + s[5] > z0) return false
        }
      }
    }
  }
  return true
}

/** The pose the game would put a body in here: 'stand' or 'crawl'. */
function poseAt (bot, pos, crawling = false) {
  if (fits(bot, pos, STAND)) return 'stand'
  if (fits(bot, pos, CROUCH)) return crawling ? 'crawl' : 'stand'
  if (fits(bot, pos, CRAWL)) return 'crawl'
  return crawling ? 'crawl' : 'stand' // stuck inside something: no pose helps
}

/**
 * Keep the body's pose as the game would. `bot._pose`: { crawling(), can(), stats: { entered, left, ticks } }.
 * @param {{ enabled?: () => boolean }} opts
 */
function installPose (bot, { enabled = () => true } = {}) {
  const st = { on: false, stats: { entered: 0, left: 0, ticks: 0 } }
  const physics = bot.physics
  const supported = () => { try { return bot.registry?.isNewerOrEqualTo ? bot.registry.isNewerOrEqualTo('1.14') : true } catch { return true } }
  const set = (crawl) => {
    if (st.on === crawl) return
    st.on = crawl
    if (physics) physics.playerHeight = crawl ? CRAWL : STAND
    if (bot.entity) { bot.entity.height = crawl ? CRAWL : STAND; bot.entity.eyeHeight = crawl ? EYE.crawl : EYE.stand }
    st.stats[crawl ? 'entered' : 'left']++
  }
  bot._pose = { crawling: () => st.on, stats: st.stats, set, can: () => Boolean(enabled()) && supported() }

  // Crawling moves at sneaking speed and cannot sprint.
  if (physics && typeof physics.simulatePlayer === 'function') {
    const sim = physics.simulatePlayer
    physics.simulatePlayer = function (state, world) {
      if (st.on && state?.control && (!state.control.sneak || state.control.sprint)) state.control = { ...state.control, sneak: true, sprint: false }
      return sim.call(this, state, world)
    }
  }

  bot.on('physicsTick', () => {
    const me = bot.entity
    if (!me?.position) return
    if (!enabled() || !supported() || bot.vehicle || bot.isSleeping || me.elytraFlying) return set(false)
    if (!st.on && (me.isInWater || me.isInLava)) return // swimming has its own body rules (swim.js)
    set(poseAt(bot, me.position, st.on) === 'crawl')
    if (st.on) { st.stats.ticks++; me.eyeHeight = EYE.crawl } // the library puts the eyes back up on every metadata packet
  })
  bot.on('spawn', () => set(false))
  bot.on('death', () => set(false))
  return bot._pose
}

module.exports = { installPose, fits, poseAt, STAND, CROUCH, CRAWL, EYE }
