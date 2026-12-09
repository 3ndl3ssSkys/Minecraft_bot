'use strict'
/**
 * npm run analyze-pvp [-- data/training/motion/<file>.jsonl ...] [--team Name1,Name2] [--like you|opponents|all|<name>]
 *
 * Fights as numbers, for everyone in your recordings (npm run record): you, the players you fought, your teammates.
 * For each fighter:
 *   hits landed and taken, how far away their hits land (reach), clicks per second and how many clicks hit,
 *   how many hits were critical (falling) and how many were made while sprinting (that is what w-tapping buys),
 *   combos, how much they strafe, how long they hold one direction, how far they keep from the other player,
 *   jumps, how far off their aim is when they swing, how much they block, how fast they answer a hit.
 * Writes data/training/motion/pvp.json. Its "style" part is what the bot can copy:
 *   npm run set -- behavior.pvpProfile data/training/motion/pvp.json
 * --like chooses whose style that is (default: yours, or your opponents' when you have landed under 10 hits).
 * --team names your teammates when the server has no teams (players on your scoreboard team are found by themselves).
 */
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..', 'data', 'training', 'motion')
const SELF = 'self'
const EYE = 1.62
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null)
const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const quantile = (xs, q) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : null }
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

function readRows (file) {
  const rows = []
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) { if (l) try { rows.push(JSON.parse(l)) } catch { /* a cut-off last line */ } }
  return rows.sort((a, b) => a[0] - b[0])
}

/** One recording's rows as tracks and events per entity. */
function build (rows) {
  const d = { me: null, names: {}, kinds: {}, teams: {}, tracks: {}, swings: {}, hurts: [], attacks: [], gear: {}, deaths: [], throws: [], from: rows[0]?.[0] ?? 0, to: rows.at(-1)?.[0] ?? 0 }
  const meRow = rows.find((r) => r[1] === 'me')
  const me = meRow ? meRow[2] : SELF
  d.me = me
  d.names[me] = meRow?.[3] || 'you'
  d.kinds[me] = 'player'
  const track = (id) => (d.tracks[id] ||= [])
  const swing = (id) => (d.swings[id] ||= [])
  let sprint = false; let sneak = false
  for (const r of rows) {
    const t = r[0]
    switch (r[1]) {
      case 'P': d.names[r[2]] = r[4] || String(r[2]); d.kinds[r[2]] = r[3]; if (r[5]) d.teams[r[4]] = r[5]; break
      case 'tm': if (r[2]) d.teams[r[2]] = r[3]; break
      case 'p': track(r[2]).push({ t, x: r[3], y: r[4], z: r[5], yaw: r[6], pitch: r[7], f: r[8] || 0 }); break
      case 'm': track(me).push({ t, x: r[2], y: r[3], z: r[4], yaw: r[5], pitch: r[6], f: (r[7] ? 1 : 0) | (sneak ? 2 : 0) | (sprint ? 4 : 0) }); break
      case 'k': sprint = /s/.test(r[2]); sneak = /c/.test(r[2]); break // record.js: f b l r j, c for the sneak key, s for sprint
      case 'a': if (r[2] === 3 || r[2] === 'start_sprinting') sprint = true; else if (r[2] === 4 || r[2] === 'stop_sprinting') sprint = false; break
      case 's': swing(me).push(t); break
      case 'sw': swing(r[2]).push(t); break
      case 'h': if (r[3] === 1) d.attacks.push({ t, by: me, target: r[2] }); break
      case 'hu': d.hurts.push({ t, id: r[2], by: r[3] ?? null, health: r[4] ?? null }); break
      case 'eq': (d.gear[r[2]] ||= []).push({ t, slot: r[3], item: r[4] }); break
      case 'd': d.deaths.push({ t, id: r[2] }); break
      case 'pr': d.throws.push({ t, type: r[3], owner: r[7] ?? null }); break
    }
  }
  return d
}

/** The last sample at or before t (not older than `stale` ms), by binary search. */
function at (track, t, stale = 600) {
  if (!track || !track.length) return null
  let lo = 0; let hi = track.length - 1
  if (track[0].t > t) return track[0].t - t <= 100 ? track[0] : null
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (track[mid].t <= t) lo = mid; else hi = mid - 1 }
  return t - track[lo].t <= stale ? track[lo] : null
}

/** Speed (blocks a second) at t from the sample at least 90 ms earlier. */
function velocity (track, t) {
  const b = at(track, t)
  if (!b) return null
  const a = at(track, b.t - 90, 400)
  if (!a || a === b || b.t <= a.t) return null
  const dt = (b.t - a.t) / 1000
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt, z: (b.z - a.z) / dt }
}

/** From the attacker's eyes to the nearest point of the victim's body (0.6 wide, 1.8 tall). */
function reachBetween (a, v) {
  const ex = a.x; const ey = a.y + EYE; const ez = a.z
  const cx = Math.max(v.x - 0.3, Math.min(ex, v.x + 0.3))
  const cy = Math.max(v.y, Math.min(ey, v.y + 1.8))
  const cz = Math.max(v.z - 0.3, Math.min(ez, v.z + 0.3))
  return Math.hypot(ex - cx, ey - cy, ez - cz)
}

/**
 * Degrees between where `a` looks and `v`'s body: measured to the point of the body's middle line (feet to head) nearest
 * the crosshair, so a crosshair on the head counts as on target just like one on the chest.
 */
function aimError (a, v) {
  const yaw = (a.yaw * Math.PI) / 180; const pitch = (a.pitch * Math.PI) / 180
  const lx = -Math.sin(yaw) * Math.cos(pitch); const ly = -Math.sin(pitch); const lz = Math.cos(yaw) * Math.cos(pitch)
  const dx = v.x - a.x; const dz = v.z - a.z
  const flat = Math.hypot(dx, dz)
  const reachesAt = Math.abs(pitch) < 1.5 ? a.y + EYE - Math.tan(pitch) * flat : (pitch > 0 ? -Infinity : Infinity)
  const dy = Math.max(v.y + 0.1, Math.min(reachesAt, v.y + 1.7)) - (a.y + EYE)
  const len = Math.hypot(dx, dy, dz)
  if (len < 0.01) return 0
  const dot = (lx * dx + ly * dy + lz * dz) / len
  return (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI
}

/**
 * Every hit with who dealt it. The server names the attacker on new versions; your own hits are known from your
 * attack packets; otherwise it is the nearest player who swung in the moment before, within reach.
 */
function hitsOf (d) {
  const out = []
  const players = Object.keys(d.kinds).filter((id) => d.kinds[id] === 'player')
  for (const h of d.hurts) {
    const victim = String(h.id)
    const v = at(d.tracks[victim], h.t)
    if (!v) continue
    let by = h.by !== null && d.kinds[h.by] ? String(h.by) : null
    if (by === null) {
      const mine = d.attacks.find((a) => String(a.target) === victim && a.t <= h.t + 50 && a.t >= h.t - 500)
      if (mine) by = String(mine.by)
    }
    if (by === null) {
      let best = 6
      for (const id of players) {
        if (id === victim) continue
        const a = at(d.tracks[id], h.t)
        if (!a || !(d.swings[id] || []).some((s) => s <= h.t + 100 && s >= h.t - 350)) continue
        const dist = reachBetween(a, v)
        if (dist < best) { best = dist; by = id }
      }
    }
    if (by === null || by === victim || !d.kinds[by]) continue
    const a = at(d.tracks[by], h.t)
    if (!a) continue
    const vel = velocity(d.tracks[by], h.t)
    out.push({
      t: h.t, by, victim, reach: reachBetween(a, v), aim: aimError(a, v),
      crit: Boolean(vel && vel.y < -1 && !(a.f & 1)), sprint: Boolean(a.f & 4)
    })
  }
  return out
}

/** Hits between two fighters, split where nothing lands for 8 s: [{ a, b, from, to, hits }]. */
function fightsOf (d, hits) {
  const byPair = {}
  for (const h of hits) {
    if (d.kinds[h.by] !== 'player' && d.kinds[h.victim] !== 'player') continue
    const key = [h.by, h.victim].sort().join('|')
    ;(byPair[key] ||= []).push(h)
  }
  const out = []
  for (const [key, list] of Object.entries(byPair)) {
    const [a, b] = key.split('|')
    let cur = null
    for (const h of list) {
      if (!cur || h.t - cur.to > 8000) { cur = { a, b, from: h.t - 3000, to: h.t, hits: [] }; out.push(cur) }
      cur.hits.push(h); cur.to = h.t
    }
  }
  for (const f of out) f.to += 2000
  return out.filter((f) => f.hits.length >= 2)
}

const emptyAcc = () => ({ fights: 0, ms: 0, hits: 0, taken: 0, swings: 0, reach: [], aim: [], crits: 0, sprintHits: 0, combos: [], holds: [], strafeMs: 0, moveMs: 0, flips: 0, spacing: [], jumps: 0, blockMs: 0, responses: [], cps: [], weapons: {}, mobFights: 0 })

/** What one fighter did in one fight, added to their running totals. */
function addFight (acc, d, f, id) {
  const other = f.a === id ? f.b : f.a
  const mine = d.tracks[id] || []
  const theirs = d.tracks[other] || []
  acc.fights++
  if (d.kinds[other] !== 'player') acc.mobFights++
  acc.ms += f.to - f.from
  // Hits, combos.
  let run = 0
  for (const h of f.hits) {
    if (h.by === id) {
      acc.hits++; acc.reach.push(h.reach); acc.aim.push(h.aim)
      if (h.crit) acc.crits++
      if (h.sprint) acc.sprintHits++
      run++
    } else {
      acc.taken++
      if (run) acc.combos.push(run)
      run = 0
      const next = (d.swings[id] || []).find((s) => s > h.t)
      if (next !== undefined && next - h.t < 2000) acc.responses.push(next - h.t)
    }
  }
  if (run) acc.combos.push(run)
  // Clicks.
  const swings = (d.swings[id] || []).filter((s) => s >= f.from && s <= f.to)
  acc.swings += swings.length
  let burst = []
  const flush = () => { if (burst.length >= 3) acc.cps.push((burst.length - 1) / ((burst.at(-1) - burst[0]) / 1000)); burst = [] }
  for (const s of swings) { if (burst.length && s - burst.at(-1) > 1000) flush(); burst.push(s) }
  flush()
  // Movement relative to the other fighter.
  let sign = 0; let since = 0; let prev = null
  for (const p of mine) {
    if (p.t < f.from) { prev = p; continue }
    if (p.t > f.to) break
    const o = at(theirs, p.t)
    if (prev && o && p.t - prev.t > 0 && p.t - prev.t <= 250) {
      const dt = p.t - prev.t
      const vx = (p.x - prev.x) / (dt / 1000); const vz = (p.z - prev.z) / (dt / 1000)
      const ux = o.x - p.x; const uz = o.z - p.z
      const len = Math.hypot(ux, uz)
      acc.moveMs += dt
      if (len > 0.3) {
        acc.spacing.push(len)
        const lateral = (vx * uz - vz * ux) / len
        const s = Math.abs(lateral) > 1 ? Math.sign(lateral) : 0
        if (s) acc.strafeMs += dt
        if (s !== sign) {
          if (sign && since) acc.holds.push(p.t - since)
          if (s && sign && s !== sign) acc.flips++
          sign = s; since = p.t
        }
      }
      if ((prev.f & 1) && !(p.f & 1) && p.y > prev.y) acc.jumps++
      if (p.f & 8) acc.blockMs += dt
    }
    prev = p
  }
  // What they fought with.
  let held = null
  for (const g of d.gear[id] || []) { if (g.slot !== 0) continue; if (g.t > f.to) break; held = g.item }
  if (held) acc.weapons[held] = (acc.weapons[held] || 0) + 1
}

function merge (into, from) {
  for (const k of Object.keys(from)) {
    if (Array.isArray(from[k])) into[k].push(...from[k])
    else if (typeof from[k] === 'number') into[k] += from[k]
    else for (const [w, n] of Object.entries(from[k])) into[k][w] = (into[k][w] || 0) + n
  }
  return into
}

/** Totals → the numbers that describe a fighter. Fields without enough behind them are left out. */
function summarise (a) {
  const out = { fights: a.fights, seconds: round(a.ms / 1000, 0), hits: a.hits, taken: a.taken, swings: a.swings }
  if (a.swings >= 10) out.accuracy = round(Math.min(1, a.hits / a.swings))
  if (a.cps.length) out.cps = round(median(a.cps), 1)
  if (a.hits >= 5) {
    out.reach = round(median(a.reach)); out.reach90 = round(quantile(a.reach, 0.9))
    out.critShare = round(a.crits / a.hits); out.sprintHitShare = round(a.sprintHits / a.hits)
    out.aimErrorDeg = round(median(a.aim), 1)
  }
  if (a.combos.length) { out.combo = round(mean(a.combos), 1); out.comboMax = Math.max(...a.combos) }
  if (a.moveMs >= 3000) {
    out.strafeShare = round(a.strafeMs / a.moveMs)
    out.strafeFlipsPerSec = round(a.flips / (a.moveMs / 1000))
    out.jumpsPerSec = round(a.jumps / (a.moveMs / 1000))
    out.blockShare = round(a.blockMs / a.moveMs)
    out.spacing = round(median(a.spacing))
  }
  if (a.holds.length >= 5) out.strafeHoldMs = round(median(a.holds), 0)
  if (a.responses.length >= 3) out.responseMs = round(median(a.responses), 0)
  const w = Object.entries(a.weapons).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([n]) => n)
  if (w.length) out.weapons = w
  return out
}

/**
 * All recordings together. → { recordings, minutes, you, opponents, teammates, others, byPlayer, style }.
 * `sessions` is a list of row arrays (one per recording).
 */
function analyze (sessions, { team = [], like = '' } = {}) {
  const accs = {} // name → totals
  const roles = {} // name → you / opponent / teammate / other
  let minutes = 0; let fightCount = 0
  const acc = (name) => (accs[name] ||= emptyAcc())
  const teamNames = new Set(team.map((n) => String(n).toLowerCase()))
  for (const rows of sessions) {
    if (!rows.length) continue
    const d = build(rows)
    minutes += (d.to - d.from) / 60000
    const hits = hitsOf(d)
    const fights = fightsOf(d, hits)
    fightCount += fights.length
    const me = String(d.me)
    const myName = d.names[me]
    const myTeam = d.teams[myName] || ''
    roles[myName] = 'you'
    const fought = new Set()
    for (const f of fights) {
      for (const id of [f.a, f.b]) if (d.kinds[id] === 'player') addFight(acc(d.names[id]), d, f, id)
      if (f.a === me || f.b === me) fought.add(f.a === me ? f.b : f.a)
    }
    for (const id of Object.keys(d.kinds)) {
      if (d.kinds[id] !== 'player' || id === me) continue
      const name = d.names[id]
      const mate = teamNames.has(String(name).toLowerCase()) || (myTeam && d.teams[name] === myTeam)
      const role = mate ? 'teammate' : fought.has(id) ? 'opponent' : 'other'
      if (roles[name] !== 'opponent' && roles[name] !== 'teammate') roles[name] = role
      if (role !== 'other') roles[name] = role
    }
  }
  const group = (role) => {
    const total = emptyAcc()
    let n = 0
    for (const [name, a] of Object.entries(accs)) if (roles[name] === role) { merge(total, a); n++ }
    return n ? { players: n, ...summarise(total) } : null
  }
  const byPlayer = {}
  for (const [name, a] of Object.entries(accs)) byPlayer[name] = { role: roles[name] || 'other', ...summarise(a) }
  const you = group('you')
  const opponents = group('opponent')
  const everyone = (() => { const t = emptyAcc(); for (const a of Object.values(accs)) merge(t, a); return summarise(t) })()
  // Whose way of fighting the bot should copy.
  let source = like || ((you?.hits || 0) >= 10 ? 'you' : opponents ? 'opponents' : 'you')
  let from = source === 'you' ? you : source === 'opponents' ? opponents : source === 'all' ? everyone : byPlayer[source]
  if (!from && like) { source = 'you'; from = you }
  const style = { source }
  for (const k of ['strafeHoldMs', 'strafeShare', 'critShare', 'sprintHitShare', 'cps', 'reach', 'spacing', 'jumpsPerSec', 'aimErrorDeg', 'responseMs']) if (from && from[k] !== undefined && from[k] !== null) style[k] = from[k]
  style.hits = from?.hits || 0
  return { recordings: sessions.length, minutes: round(minutes, 1), fights: fightCount, you, opponents, teammates: group('teammate'), others: group('other'), byPlayer, style }
}

const line = (label, s) => {
  if (!s) return null
  const bits = [`${s.hits} hits landed, ${s.taken} taken`]
  if (s.reach !== undefined) bits.push(`reach ${s.reach}`)
  if (s.cps !== undefined) bits.push(`${s.cps} clicks/s`)
  if (s.accuracy !== undefined) bits.push(`${Math.round(s.accuracy * 100)}% of clicks hit`)
  if (s.critShare !== undefined) bits.push(`${Math.round(s.critShare * 100)}% crits, ${Math.round(s.sprintHitShare * 100)}% sprint hits`)
  if (s.combo !== undefined) bits.push(`combos ${s.combo} (best ${s.comboMax})`)
  if (s.strafeShare !== undefined) bits.push(`strafing ${Math.round(s.strafeShare * 100)}% of the time${s.strafeHoldMs ? `, ${s.strafeHoldMs} ms a side` : ''}`)
  if (s.spacing !== undefined) bits.push(`${s.spacing} blocks apart`)
  if (s.aimErrorDeg !== undefined) bits.push(`aim off by ${s.aimErrorDeg}°`)
  return `${label}: ${bits.join('; ')}.`
}

function main () {
  const argv = process.argv.slice(2)
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : '' }
  const skip = new Set([opt('--team'), opt('--like')].filter(Boolean))
  const given = argv.filter((a) => !a.startsWith('--') && !skip.has(a))
  const files = given.length ? given : fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(DIR, f)) : []
  if (!files.length) { console.log('No recordings yet: play through npm run record first (or npm run record -- --replay <file>.mcpr).'); process.exit(1) }
  const r = analyze(files.map(readRows), { team: opt('--team').split(',').filter(Boolean), like: opt('--like') })
  console.log(`${r.recordings} recording(s), ${r.minutes} minutes, ${r.fights} fights.`)
  if (!r.fights) console.log('No fights found in them. A fight needs hits between two players (or you and a creature): play some PvP while recording.')
  for (const l of [line('You', r.you), line(`Opponents (${r.opponents?.players || 0})`, r.opponents), line(`Teammates (${r.teammates?.players || 0})`, r.teammates)]) if (l) console.log(l)
  for (const [name, s] of Object.entries(r.byPlayer)) if (s.role !== 'you' && s.hits + s.taken > 0) console.log(`  ${line(`${name} (${s.role})`, s)}`)
  const file = path.join(DIR, 'pvp.json')
  fs.mkdirSync(DIR, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(r, null, 2) + '\n')
  console.log(`Saved ${file}`)
  if (r.style.hits >= 10) console.log(`To make the bot fight like ${r.style.source === 'you' ? 'you' : r.style.source}:  npm run set -- behavior.pvpProfile data/training/motion/pvp.json`)
  else console.log(`Not enough hits yet (${r.style.hits}) to copy a fighting style: it needs at least 10, and gets better with a few hundred.`)
}

if (require.main === module) main()

module.exports = { analyze, build, hitsOf, fightsOf, reachBetween, aimError, at, velocity, summarise }
