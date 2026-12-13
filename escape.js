'use strict'

/**
 * escape.js — running away the way a player does: pick a way out, keep to it, stop when clear.
 *
 * The old retreat asked the route planner for "anywhere N blocks from where the monster stood". That gives a
 * different direction on every call (also toward other monsters or into a lake), and once the monster had walked
 * a few steps the goal was already met, so the bot stopped, got scared again five seconds later and set off some
 * other way: circles. Here:
 *
 *   awayVector     the push away from every threat together (closer and nastier ones push harder)
 *   readLane       what the ground does along one heading: how far it runs before a wall, a drop, lava; how wet
 *   chooseHeading  16 headings scored: away from the threats, open ground, dry, nothing coming that way, and the
 *                  heading it is already running on gets a bonus (it holds its line unless another is clearly better)
 *   retreat        the action: runs legs of up to 14 blocks along the chosen heading until every threat is far
 *                  enough or out of sight, re-reading only at the end of a leg or when something appears ahead
 *
 * The pure parts are unit-tested (test/escape.test.js); the action is tested live on flying-squid.
 */

const { Vec3 } = require('vec3')

const HEADINGS = 16
const KEEP_MS = 12000 // a heading stays "the way I'm running" this long between flees
const LEG = 14 // blocks per leg
const STRIDE = 1 // the ground is read block by block (a wall one block thick must not be stepped over)

const solid = (b) => Boolean(b && b.boundingBox === 'block')
const wet = (b) => Boolean(b && /^(water|bubble_column|seagrass|tall_seagrass|kelp|kelp_plant)$/.test(b.name))
const hot = (b) => Boolean(b && /lava|fire|magma_block|campfire/.test(b.name))
const passable = (b) => Boolean(b && b.boundingBox === 'empty' && !hot(b))
const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

/**
 * The direction that gets away from all of them at once.
 * @param {{x, z}} me
 * @param {Array<{ x, z, weight? }>} threats
 * @returns {{ x, z, strength }} a unit vector (0, 0 when they are all around) and how one-sided the push is (0..1)
 */
function awayVector (me, threats) {
  let x = 0; let z = 0; let total = 0
  for (const t of threats) {
    const dx = me.x - t.x; const dz = me.z - t.z
    const d = Math.max(0.5, Math.hypot(dx, dz))
    const w = (t.weight ?? 1) / (1 + d / 4) // one at 2 blocks counts three times one at 16
    x += (dx / d) * w; z += (dz / d) * w; total += w
  }
  const len = Math.hypot(x, z)
  if (!total || len < 1e-6) return { x: 0, z: 0, strength: 0 }
  return { x: x / len, z: z / len, strength: Math.min(1, len / total) }
}

/**
 * Walk the ground along a heading in strides and say what's there.
 * @param {(pos: Vec3) => object|null} blockAt
 * @param {{x, y, z}} from feet position
 * @param {number} angle radians, x = cos, z = sin
 * @returns {{ angle, run, water, lava, drop, wall, end: {x, y, z}, firstLand }} run = blocks it can cover;
 *   water = wet blocks along it; firstLand = blocks until dry ground when it starts in water (Infinity when none in reach)
 */
function readLane (blockAt, from, angle, { reach = 16, stride = STRIDE } = {}) {
  const at = (x, y, z) => blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z)))
  let y = Math.floor(from.y)
  const out = { angle, run: 0, water: 0, lava: false, drop: false, wall: false, end: { x: from.x, y, z: from.z }, firstLand: Infinity }
  const startWet = wet(at(from.x, y, from.z)) || wet(at(from.x, y - 1, from.z))
  for (let d = stride; d <= reach; d += stride) {
    const x = from.x + Math.cos(angle) * d
    const z = from.z + Math.sin(angle) * d
    // Where could it stand here? Level, up one (a jump), or down as far as a safe fall.
    let stand = null
    for (const dy of [0, 1, -1, -2, -3]) {
      const feet = at(x, y + dy, z); const head = at(x, y + dy + 1, z); const below = at(x, y + dy - 1, z)
      if (!feet || !head) continue // not loaded: don't run into the unknown
      if (hot(feet) || hot(below)) { out.lava = true; break }
      if (wet(feet) && (passable(head) || wet(head))) { stand = { y: y + dy, water: true }; break }
      if (passable(feet) && passable(head) && solid(below)) { stand = { y: y + dy, water: false }; break }
      if (passable(feet) && passable(head) && wet(below)) { stand = { y: y + dy, water: true }; break }
    }
    if (out.lava) break
    if (!stand) {
      // Nothing to stand on within reach: a wall in front, or the ground falls away.
      const feet = at(x, y, z); const head = at(x, y + 1, z)
      if (solid(feet) || solid(head)) out.wall = true
      else out.drop = true
      break
    }
    y = stand.y
    if (stand.water) out.water++
    else if (startWet && out.firstLand === Infinity) out.firstLand = d
    out.run = d
    out.end = { x, y, z }
  }
  return out
}

/**
 * Score every lane and pick the way to run.
 * @param {Array} lanes from readLane
 * @param {{ me, threats: Array<{x, z, weight?}>, last?: { angle, at }, now?, inWater?, toward?: {x, z}, bad?: number[] }} ctx
 *   last = the heading of the previous flee; toward = somewhere it would like to end up (home, a friend);
 *   bad = headings that just failed (no route)
 * @returns {{ angle, score, lane, kept }} or null when no lane goes anywhere
 */
function chooseHeading (lanes, ctx) {
  const { me, threats = [], last = null, now = Date.now(), inWater = false, toward = null, bad = [] } = ctx
  const away = awayVector(me, threats)
  const steps = (l) => Math.max(1, l.run / STRIDE)
  const score = (l) => {
    let s = 0
    if (away.strength > 0) s += 2 * away.strength * (Math.cos(l.angle) * away.x + Math.sin(l.angle) * away.z)
    s += 1.2 * Math.min(l.run, 16) / 16
    if (l.run < 4) s -= 2.5 // a dead end
    if (l.lava) s -= 3
    // Water: slow, and where it "spins". On land it stays dry when it can; in water it takes the short way out.
    if (inWater) s += l.firstLand === Infinity ? -0.6 : 1.4 * (1 - Math.min(l.firstLand, 16) / 16)
    else s -= 3.5 * (l.water / steps(l)) + (l.water >= 3 ? 0.8 : 0) // a lake costs more than a detour
    // Something standing in that lane.
    for (const t of threats) {
      const d = Math.hypot(t.x - me.x, t.z - me.z)
      const off = angDiff(Math.atan2(t.z - me.z, t.x - me.x), l.angle)
      if (off < 0.9 && d < 16) s -= 2.5 * (1 - off / 0.9) * (1 - Math.max(0, d - 2) / 14) * (t.weight ?? 1)
    }
    if (toward) {
      const d = Math.hypot(toward.x - me.x, toward.z - me.z)
      if (d > 4) s += 0.5 * (Math.cos(l.angle) * (toward.x - me.x) + Math.sin(l.angle) * (toward.z - me.z)) / d
    }
    if (bad.some((b) => angDiff(b, l.angle) < 0.5)) s -= 3
    return s
  }
  const scored = lanes.map((l) => ({ angle: l.angle, lane: l, score: score(l), kept: false })).sort((a, b) => b.score - a.score)
  const best = scored[0]
  if (!best || best.lane.run < 2) return null
  // Hold the line: the heading it was already on wins unless another is clearly better or that way is shut.
  if (last && now - last.at < KEEP_MS) {
    const same = scored.filter((x) => angDiff(x.angle, last.angle) < 0.45).sort((a, b) => angDiff(a.angle, last.angle) - angDiff(b.angle, last.angle))[0]
    if (same && same.lane.run >= 6 && !same.lane.lava && best.score - same.score < 1.2) return { ...same, kept: true }
  }
  return best
}

/** All 16 lanes around a spot. */
function lanesAround (blockAt, from, opts) {
  const out = []
  for (let i = 0; i < HEADINGS; i++) out.push(readLane(blockAt, from, (i / HEADINGS) * Math.PI * 2, opts))
  return out
}

/**
 * Is it clear? Every threat at least `distance` away, or out of sight and at least half that.
 * @param {Array<{ d, seen }>} threats
 */
function isClear (threats, distance) {
  return threats.every((t) => t.d >= distance || (!t.seen && t.d >= distance / 2))
}

function install (ACTIONS, h, SHORT = {}) {
  const { argNumber, ActionError, sleep, gotoGoal, goals, throwIfAborted } = h
  const round1 = (v) => Math.round(v * 10) / 10

  /** What it is running from right now: the named entity, plus every hostile creature it can make out nearby. */
  const threatsNow = (ctx, named) => {
    const { bot } = ctx
    const me = bot.entity.position
    const judged = (() => { try { return ctx.threat?.()?.list || [] } catch { return [] } })()
    const out = []
    const add = (e, weight) => {
      if (!e?.position || !e.isValid || out.some((t) => t.id === e.id)) return
      const d = e.position.distanceTo(me)
      let seen = true
      try { if (ctx.canSee) seen = Boolean(ctx.canSee(e)) } catch { /* keep true */ }
      out.push({ id: e.id, name: e.name || e.username || 'it', x: e.position.x, z: e.position.z, d, seen, weight })
    }
    if (named) add(named, 1.5)
    for (const e of Object.values(bot.entities)) {
      if (e === bot.entity || e.kind !== 'Hostile mobs' || !e.position) continue
      const d = e.position.distanceTo(me)
      if (d > 24) continue
      const j = judged.find((x) => x.id === e.id)
      if (j && !j.hostile) continue // a calm spider by day, a zombie shut in a farm
      add(e, j ? Math.min(1.5, 0.5 + j.danger) : 1)
    }
    return out
  }

  ACTIONS.retreat = {
    description: 'Run away from an entity (use when outmatched or low on health): picks the open way out, away from every monster around, and keeps to it until clear.',
    params: { entityId: 'number', distance: 'number, optional (default 16)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const id = Math.floor(argNumber(args, 'entityId'))
      const distance = argNumber(args, 'distance', { min: 6, max: 48, def: 16 })
      const entity = bot.entities[id]
      if (!entity) throw new ActionError('NOT_FOUND', `No entity with id ${id} nearby.`)
      const start = bot.entity.position.clone()
      const t0 = Date.now()
      const maxMs = 16000
      const blockAt = (p) => bot.blockAt(p)
      const st = bot._escape = bot._escape || {}
      const bad = []
      const home = (() => { try { const hm = ctx.places?.home; return hm && hm.dim === ctx.dimension?.() ? hm : null } catch { return null } })()
      let legs = 0
      let kept = 0
      let clear = false
      while (Date.now() - t0 < maxMs) {
        throwIfAborted(signal)
        const threats = threatsNow(ctx, entity.isValid ? entity : null)
        if (!threats.length || isClear(threats, distance)) { clear = true; break }
        const me = bot.entity.position
        const inWater = Boolean(bot.entity.isInWater || bot._swim?.wet?.())
        const pick = chooseHeading(lanesAround(blockAt, me), {
          me, threats, last: st.angle !== undefined ? { angle: st.angle, at: st.at || 0 } : null, inWater, toward: home, bad
        })
        if (!pick) break // boxed in: nothing to run along (the reflex decides what then: hide or fight)
        if (pick.kept) kept++
        st.angle = pick.angle
        st.at = Date.now()
        const run = Math.min(LEG, Math.max(2, pick.lane.run))
        const tx = me.x + Math.cos(pick.angle) * run
        const tz = me.z + Math.sin(pick.angle) * run
        // One leg. It ends early when it's clear, or when something turns up in the way.
        const leg = new AbortController()
        const onAbort = () => leg.abort()
        signal?.addEventListener('abort', onAbort, { once: true })
        let why = ''
        const watch = setInterval(() => {
          try {
            const now = threatsNow(ctx, entity.isValid ? entity : null)
            const p = bot.entity.position
            if (isClear(now, distance)) { why = 'clear'; leg.abort() } else if (now.some((t) => t.d < 5 && angDiff(Math.atan2(t.z - p.z, t.x - p.x), pick.angle) < 0.7)) { why = 'blocked'; leg.abort() }
          } catch { /* next tick */ }
        }, 400)
        legs++
        try {
          await gotoGoal({ ...ctx, signal: leg.signal }, new goals.GoalNearXZ(tx, tz, 2), { timeoutMs: 6000, stuckMs: 2500, label: 'a safer spot', emergency: true })
        } catch (err) {
          if (signal?.aborted) throw err
          if (why === 'clear') { clear = true; break }
          // No way along there (or stuck): not that heading again this time.
          if (why !== 'blocked') bad.push(pick.angle)
          else st.angle = undefined // something stepped into the lane: choose afresh
          if (bad.length >= 4) break
        } finally {
          clearInterval(watch)
          signal?.removeEventListener('abort', onAbort)
        }
        st.at = Date.now()
        await sleep(20)
      }
      const left = threatsNow(ctx, entity.isValid ? entity : null).sort((a, b) => a.d - b.d)
      if (!clear) clear = !left.length || isClear(left, distance)
      const moved = round1(Math.hypot(bot.entity.position.x - start.x, bot.entity.position.z - start.z))
      st.last = { at: Date.now(), from: id, clear, moved, legs, kept, nearest: left[0] ? { id: left[0].id, name: left[0].name, d: round1(left[0].d) } : null }
      if (clear) return left[0] ? `Got away: ${moved} blocks on, the ${left[0].name} is ${round1(left[0].d)} blocks behind.` : `Got away (${moved} blocks on); nothing is after you now.`
      if (moved < 3) throw new ActionError('NO_WAY_OUT', `Nowhere to run from here${left[0] ? ` (the ${left[0].name} is ${round1(left[0].d)} blocks away)` : ''}. Hide (dig in, wall yourself in) or fight.`)
      return `Ran ${moved} blocks but the ${left[0]?.name || 'thing'} is still on you (${left[0] ? round1(left[0].d) : '?'} blocks). Running won't shake it: hide or fight.`
    }
  }
  SHORT.retreat = 'run away from an entity'
}

module.exports = { awayVector, readLane, chooseHeading, lanesAround, isClear, install, HEADINGS, KEEP_MS }
