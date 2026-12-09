'use strict'
// Run with: npm test   (or node test/watch.test.js)
// Covers: writing down what everyone in view does (scripts/watch.js), the Replay Mod file form, and fights as numbers
// (scripts/analyze-pvp.js), and the fight loop copying a measured style (combat.js).
const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const watch = require(path.join(root, 'scripts', 'watch.js'))
const pvp = require(path.join(root, 'scripts', 'analyze-pvp.js'))
const combat = require(path.join(root, 'combat.js'))

// ---- zip and the recording file ------------------------------------------------------------------------------------------
{
  const files = { 'a.txt': Buffer.from('hello'), 'dir/b.bin': Buffer.from([0, 1, 2, 3, 250]) }
  const back = watch.unzip(watch.zip(files))
  assert.deepEqual(Object.keys(back), ['a.txt', 'dir/b.bin'])
  assert.ok(back['a.txt'].equals(files['a.txt']) && back['dir/b.bin'].equals(files['dir/b.bin']))
  assert.throws(() => watch.unzip(Buffer.from('not a zip at all, just some text that is long enough')), /not a zip/)
  const file = path.join(os.tmpdir(), `watch-test-${process.pid}.mcpr`)
  const packets = [{ t: 0, data: Buffer.from([2, 9, 9]) }, { t: 50, data: Buffer.from([0x24, 1]) }, { t: 1234, data: Buffer.alloc(300, 7) }]
  watch.writeReplay(file, { mcversion: '1.21.4', protocol: 769, date: 1700000000000 }, packets)
  const r = watch.readReplay(file)
  fs.unlinkSync(file)
  assert.equal(r.meta.mcversion, '1.21.4')
  assert.deepEqual(r.packets.map((p) => p.t), [0, 50, 1234])
  assert.ok(r.packets[2].data.equals(packets[2].data), 'each packet comes back whole')
  assert.ok(watch.varint(300).equals(Buffer.from([0xac, 0x02])) && watch.varint(1).equals(Buffer.from([1])))
}

// ---- the tracker: one row per thing anyone in view does -------------------------------------------------------------------
{
  const bot = new EventEmitter()
  bot.username = 'Endless'
  bot.entity = { id: 1, type: 'player', username: 'Endless', position: new Vec3(0, 64, 0), yaw: 0, pitch: 0, onGround: true, metadata: [] }
  bot.entities = { 1: bot.entity }
  bot.teamMap = { Rival: { team: 'red' }, Endless: { team: 'blue' } }
  bot.health = 20; bot.food = 20
  const rows = []
  const tr = new watch.Tracker(bot, (r) => rows.push(r)).attach()
  bot.emit('login')
  const rival = { id: 2, type: 'player', username: 'Rival', position: new Vec3(3, 64, 0), yaw: Math.PI, headYaw: Math.PI / 2, pitch: -0.2, onGround: true, metadata: [0x08], equipment: [{ name: 'diamond_sword' }, { name: 'shield' }, null, null, null, null] }
  bot.entities[2] = rival
  bot.emit('entitySpawn', rival)
  bot.emit('entityMoved', rival)
  bot.emit('entityMoved', rival) // nothing changed: no second row
  rival.position.x = 2.5; rival.onGround = false; rival.metadata = [0x02 | 0x08, 0, 0, 0, 0, 0, 0, 0, 0x01]
  bot.emit('entityMoved', rival)
  bot.emit('entitySwingArm', rival)
  bot.emit('entityHurt', bot.entity, rival)
  rival.equipment[0] = { name: 'netherite_axe' }
  bot.emit('entityEquip', rival)
  const cow = { id: 3, type: 'animal', name: 'cow', position: new Vec3(40, 64, 0), metadata: [] }
  const zombie = { id: 4, type: 'hostile', name: 'zombie', position: new Vec3(5, 64, 0), metadata: [] }
  const pearl = { id: 5, type: 'projectile', name: 'ender_pearl', position: new Vec3(2.6, 65.5, 0), objectData: 2 }
  for (const e of [cow, zombie, pearl]) { bot.entities[e.id] = e; bot.emit('entitySpawn', e) }
  bot.emit('entityMoved', bot.entity) // the recording player's own moves come from their packets, not from here
  bot.emit('entityGone', rival)
  bot.emit('entityMoved', cow)
  tr.detach()
  bot.emit('entitySwingArm', zombie)
  const kinds = rows.map((r) => r[0])
  assert.deepEqual(rows[0], ['me', 1, 'Endless'])
  assert.deepEqual(rows[1], ['tm', 'Endless', 'blue'])
  assert.deepEqual(rows.find((r) => r[0] === 'P'), ['P', 2, 'player', 'Rival', 'red'], 'who it is and their team')
  const moves = rows.filter((r) => r[0] === 'p' && r[1] === 2)
  assert.equal(moves.length, 2, 'only when something changed')
  assert.deepEqual(moves[0], ['p', 2, 3, 64, 0, 90, 11.5, watch.FLAG.ground | watch.FLAG.sprint], 'where the head points, in the game\'s degrees; sprinting')
  assert.equal(moves[1][7], watch.FLAG.sneak | watch.FLAG.sprint | watch.FLAG.using, 'in the air, sneaking, sprinting, using an item')
  assert.deepEqual(rows.filter((r) => r[0] === 'eq').map((r) => r.slice(1)), [[2, 0, 'diamond_sword'], [2, 1, 'shield'], [2, 0, 'netherite_axe']])
  assert.deepEqual(rows.find((r) => r[0] === 'hu'), ['hu', 1, 2, 20], 'you got hurt, and by whom')
  assert.deepEqual(rows.find((r) => r[0] === 'pr'), ['pr', 5, 'ender_pearl', 2.6, 65.5, 0, 2], 'a thrown pearl, and who threw it')
  assert.ok(rows.some((r) => r[0] === 'P' && r[1] === 4 && r[2] === 'mob') && !rows.some((r) => r[1] === 3), 'creatures only when close')
  assert.ok(kinds.includes('sw') && kinds.includes('x'))
  assert.ok(!rows.some((r) => r[0] === 'p' && r[1] === 1), 'not the player themselves')
  assert.equal(rows.filter((r) => r[0] === 'sw').length, 1, 'nothing after it is taken off')
  // From a replay file the recording player is one more entity.
  const rows2 = []
  new watch.Tracker(bot, (r) => rows2.push(r), { includeSelf: true }).attach()
  bot.emit('entityMoved', bot.entity)
  assert.ok(rows2.some((r) => r[0] === 'P' && r[1] === 1) && rows2.some((r) => r[0] === 'p' && r[1] === 1))
}

// ---- fights as numbers -------------------------------------------------------------------------------------------------------
/** A made-up duel: you (id 1) stand and hit; Rival (id 2) circles at 3 blocks, switching sides every `hold` ms. */
function duel ({ seconds = 30, hold = 400, crits = 0.5, named = true, lateral = 4, t0 = 1000000 } = {}) {
  const rows = [[t0, 'me', 1, 'Endless'], [t0, 'P', 2, 'player', 'Rival', ''], [t0, 'P', 3, 'player', 'Buddy', ''], [t0, 'eq', 2, 0, 'diamond_sword']]
  let z = 0; let dir = 1; let airborne = 0; let y = 64
  for (let i = 0; i < seconds * 20; i++) {
    const t = t0 + i * 50
    if (i % (hold / 50) === 0) dir = -dir
    z += dir * lateral / 20
    // A hop every 500 ms: up for 3 ticks, down for 3.
    if (i % 10 === 4) airborne = 6
    if (airborne > 0) { y += airborne > 3 ? 0.25 : -0.25; airborne-- } else y = 64
    const ground = airborne === 0 && y === 64
    const yaw = (Math.atan2(3, -z) * 180) / Math.PI // Rival (at x = 3) looks back at the origin
    rows.push([t, 'p', 2, 3, round(y), round(z), round(yaw), 0, (ground ? 1 : 0) | 4])
    rows.push([t, 'm', 0, 64, 0, round((Math.atan2(-3, z) * 180) / Math.PI), 0, 1]) // you turn to keep facing them
    rows.push([t, 'p', 3, 0, 64, 10, 0, 0, 1]) // Buddy stands by
    if (i % 12 === 6) { rows.push([t, 's'], [t, 'h', 2, 1, 3, 65.5, round(z), 'player'], [t + 20, 'hu', 2, named ? 1 : null, 15]) }
    // Rival swings four times a second and lands every other swing; `crits` of the landed ones while falling.
    if (i % 10 === 8 || i % 10 === 3) {
      rows.push([t, 'sw', 2])
      // The swing on the way down from a hop (a critical hit) and the one on the ground, each every other time.
      if ((i % 20 === 8 && crits > 0) || (i % 20 === 3 && crits < 1)) rows.push([t + 20, 'hu', 1, named ? 2 : null, 12])
    }
  }
  return rows.sort((a, b) => a[0] - b[0])
}
const round = (v) => Math.round(v * 100) / 100
{
  assert.ok(Math.abs(pvp.reachBetween({ x: 0, y: 64, z: 0 }, { x: 3, y: 64, z: 0 }) - 2.7) < 1e-9, 'from the eyes to the nearest point of the body')
  assert.ok(pvp.aimError({ x: 0, y: 64, z: 0, yaw: -90, pitch: 0 }, { x: 3, y: 64.72, z: 0 }) < 0.01 && Math.abs(pvp.aimError({ x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }, { x: 3, y: 64.72, z: 0 }) - 90) < 0.01)
  const r = pvp.analyze([duel()])
  assert.equal(r.fights, 1)
  assert.equal(r.byPlayer.Rival.role, 'opponent')
  assert.equal(r.byPlayer.Endless.role, 'you')
  assert.ok(!r.byPlayer.Buddy, 'someone standing by is in no fight')
  const you = r.you; const opp = r.opponents
  console.log('  you:', JSON.stringify(you))
  console.log('  opponent:', JSON.stringify(opp))
  assert.ok(you.hits >= 45 && you.hits === opp.taken && opp.hits === you.taken && opp.hits >= 25, 'every hit counted once, for both sides')
  assert.ok(Math.abs(opp.strafeHoldMs - 400) <= 60, `they hold a side for 400 ms (measured ${opp.strafeHoldMs})`)
  assert.ok(opp.strafeShare > 0.85 && you.strafeShare < 0.05, 'they strafe, you stand')
  assert.ok(opp.strafeFlipsPerSec > 2 && opp.strafeFlipsPerSec < 3)
  assert.ok(Math.abs(opp.critShare - 0.5) < 0.1 && you.critShare === 0, 'half their hits land while falling: critical hits')
  assert.ok(pvp.analyze([duel({ crits: 1 })]).opponents.critShare > 0.9 && pvp.analyze([duel({ crits: 0 })]).opponents.critShare < 0.1)
  assert.equal(opp.sprintHitShare, 1)
  assert.ok(Math.abs(opp.cps - 4) < 0.4 && Math.abs(opp.accuracy - 0.5) < 0.1, 'four clicks a second, half of them hits')
  assert.ok(opp.reach > 2.2 && opp.reach < 3.3 && Math.abs(opp.spacing - 3) < 0.5)
  assert.ok(opp.jumpsPerSec > 1.5 && opp.jumpsPerSec < 2.5 && you.jumpsPerSec === 0)
  assert.ok(opp.aimErrorDeg < 12 && you.aimErrorDeg < 12, 'both look at each other')
  assert.deepEqual(opp.weapons, ['diamond_sword'])
  assert.ok(you.combo >= 1 && opp.responseMs > 0 && you.responseMs > 0)
  assert.equal(r.style.source, 'you', 'your own style by default')
  assert.equal(pvp.analyze([duel()], { like: 'opponents' }).style.strafeHoldMs, opp.strafeHoldMs)
  assert.equal(pvp.analyze([duel()], { like: 'Rival' }).style.critShare, opp.critShare)
  // Other holds are told apart.
  const slow = pvp.analyze([duel({ hold: 800 })]).opponents
  assert.ok(Math.abs(slow.strafeHoldMs - 800) <= 60 && slow.strafeFlipsPerSec < opp.strafeFlipsPerSec)
  // No attacker named by the server (older versions): your hits from your own attack packets, theirs from who swung.
  const old = pvp.analyze([duel({ named: false })])
  assert.ok(Math.abs(old.you.hits - you.hits) <= 2 && Math.abs(old.opponents.hits - opp.hits) <= 2, `attackers worked out (${old.you.hits}/${old.opponents.hits})`)
  // Teammates by name, and by scoreboard team.
  const withMate = duel()
  for (let i = 0; i < 30; i++) withMate.push([1000000 + 2000 + i * 600, 'sw', 3], [1000000 + 2020 + i * 600, 'hu', 2, 3, 10])
  withMate.sort((a, b) => a[0] - b[0])
  const t1 = pvp.analyze([withMate], { team: ['buddy'] })
  assert.equal(t1.byPlayer.Buddy.role, 'teammate')
  assert.ok(t1.teammates.hits >= 20 && t1.opponents.players === 1)
  const teamed = [...withMate, [1000001, 'tm', 'Endless', 'blue'], [1000001, 'tm', 'Buddy', 'blue'], [1000001, 'tm', 'Rival', 'red']].sort((a, b) => a[0] - b[0])
  assert.equal(pvp.analyze([teamed]).byPlayer.Buddy.role, 'teammate', 'the same scoreboard team')
  // Two recordings add up.
  const two = pvp.analyze([duel(), duel({ t0: 9000000 })])
  assert.equal(two.fights, 2)
  assert.equal(two.you.hits, you.hits * 2)
  // Nothing to learn from yet.
  const none = pvp.analyze([[[1, 'me', 1, 'Endless'], [2, 'm', 0, 64, 0, 0, 0, 1]]])
  assert.ok(none.fights === 0 && none.style.hits === 0)
}

// ---- the fight loop copying a measured style -----------------------------------------------------------------------------------
{
  const holds = (like) => {
    let seed = 7
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const s = { strafeDir: 'left', nextStrafeSwitch: 0 }
    const out = []
    let now = 0
    for (let i = 0; i < 4000; i++) {
      now += 10
      const before = s.nextStrafeSwitch
      combat.strafeStep(s, now, 0.8, rnd, 1, like)
      if (s.nextStrafeSwitch !== before && !s.strafePause) out.push(s.nextStrafeSwitch - now)
    }
    return out.sort((a, b) => a - b)[Math.floor(out.length / 2)]
  }
  const own = holds(null); const quick = holds({ strafeHoldMs: 180 }); const slow = holds({ strafeHoldMs: 900 })
  console.log(`  a side held for: ${Math.round(own)} ms by itself, ${Math.round(quick)} ms copying 180, ${Math.round(slow)} ms copying 900`)
  assert.ok(quick < own && own < slow && Math.abs(quick - 180) < 70 && Math.abs(slow - 900) < 300)
  assert.equal(combat.critShare({ critChance: 0, like: { critShare: 0.8 } }), 0, 'a habit it has not learned stays out')
  assert.equal(combat.critShare({ critChance: 0.5, like: { critShare: 0.8 } }), 0.8)
  assert.equal(combat.critShare({ critChance: 0.5, like: null }), 0.5)
  let n = 0
  for (let i = 0; i < 2000; i++) if (combat.resets({ sprintHitShare: 0.45 })) n++
  assert.ok(n > 800 && n < 1200, 'sprint resets as often as the recorded fighter')
  assert.ok(combat.resets(null) && combat.resets({}))
}

console.log('watch tests passed')
