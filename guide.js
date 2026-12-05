'use strict'

/**
 * guide.js — showing someone the way, like a player who says "follow me".
 *
 *   guidePlayer   walks toward a place it knows (home, its bed, its field, the portal, a village or trees or ore it
 *                 remembers seeing, or coordinates) in short legs, looking back and waiting when the other player
 *                 falls behind, and gives up politely if they stop following.
 *
 * Directions in words ("the village is 300 blocks north-east of you") come from places.resolve / places.directions
 * and are added to chat replies by chatcontext.whereLines.
 */

/** The next point to walk to on the way from `from` to `dest`, at most `step` blocks on: { x, z, last }. */
function nextLeg (from, dest, step = 20) {
  const dx = dest.x - from.x
  const dz = dest.z - from.z
  const d = Math.hypot(dx, dz)
  if (d <= step) return { x: dest.x, z: dest.z, last: true }
  return { x: Math.round(from.x + (dx / d) * step), z: Math.round(from.z + (dz / d) * step), last: false }
}

/** "120 64 -30" (or "120, -30") in a text → { x, y, z } or null. */
function coordsIn (text) {
  const m = String(text || '').match(/(-?\d{1,7})[ ,]+(-?\d{1,3})[ ,]+(-?\d{1,7})/)
  return m ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : null
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted } = h

  ACTIONS.guidePlayer = {
    description: 'Lead a player to a place you know: "home", "bed", "farm", "portal", something you remember seeing ("village", "trees", "iron", "cows"...), or coordinates. You walk ahead and wait for them to keep up.',
    params: { playerName: 'string', place: 'string: home | bed | farm | portal | village | trees | iron | ... | "x y z"' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const placeText = argString(args, 'place')
      const me = () => bot.entity.position
      const dest = coordsIn(placeText) || ctx.places?.resolve?.(placeText, me(), ctx.dimension())
      if (!dest) throw new ActionError('UNKNOWN_PLACE', `You don't know where "${placeText}" is (you haven't seen one, or it's in another dimension).`)
      const label = dest.label || `${dest.x} ${dest.y} ${dest.z}`
      const them = () => Object.values(bot.players).find((p) => p.username?.toLowerCase() === name.toLowerCase())?.entity
      if (!them()) throw new ActionError('NOT_FOUND', `${name} isn't near enough to lead anywhere.`)
      const total = Math.round(Math.hypot(dest.x - me().x, dest.z - me().z))
      ctx.chat?.send?.(`this way, about ${total} blocks`, 'tool')?.catch?.(() => {})
      let strikes = 0
      for (let leg = 0; leg < 60; leg++) {
        throwIfAborted(ctx)
        const next = nextLeg(me(), dest, 20)
        const goal = next.last ? new goals.GoalNear(dest.x, dest.y, dest.z, 3) : new goals.GoalNearXZ(next.x, next.z, 2)
        await gotoGoal(ctx, goal, { timeoutMs: 40000, label }).catch((e) => { if (e.code === 'ABORTED') throw e })
        if (next.last && Math.hypot(dest.x - me().x, dest.z - me().z) <= 6) {
          return `Led ${name} to ${label}.`
        }
        // Are they keeping up? Look back and wait a little; three times left behind and it stops.
        let e = them()
        for (let i = 0; i < 40 && (!e || e.position.distanceTo(me()) > 12); i++) {
          if (e) await bot.lookAt(e.position.offset(0, 1.6, 0), false).catch(() => {})
          await sleep(500)
          throwIfAborted(ctx)
          e = them()
        }
        if (!e || e.position.distanceTo(me()) > 12) {
          if (++strikes >= 3) throw new ActionError('LEFT_BEHIND', `${name} stopped following on the way to ${label} (${Math.round(Math.hypot(dest.x - me().x, dest.z - me().z))} blocks to go).`)
        } else strikes = 0
      }
      throw new ActionError('TOO_FAR', `Still not at ${label} after a long walk.`)
    }
  }

  SHORT.guidePlayer = 'lead a player to a place you know (home, village, trees, the portal, coordinates)'
}

module.exports = { install, nextLeg, coordsIn }
