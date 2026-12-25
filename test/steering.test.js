'use strict'
// Steering boats and horses (riding.js): the physics it simulates, the route it finds, and the packets it sends.
const assert = require('assert')
const path = require('path')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const riding = require(path.join(__dirname, '..', 'riding.js'))
const { boatStep, boatKeys, steedStep, moveSteed, findPath, waterStand, landStand, landLink, waterLink, vehicleKind, Rider, getOff, collides, supportTop, steedSpeed } = riding

const block = (n) => (n === 'air' || n === 'water' || n === 'lava'
  ? { name: n, boundingBox: 'empty', shapes: [] }
  : { name: n, boundingBox: 'block', shapes: [[0, 0, 0, 1, 1, 1]] })
const world = (fn) => (p) => block(fn(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)))

// ---- what counts as steerable ---------------------------------------------------------------------------------------
assert.equal(vehicleKind({ name: 'oak_boat' }), 'boat')
assert.equal(vehicleKind({ name: 'boat' }), 'boat', 'older versions call every boat "boat"')
assert.equal(vehicleKind({ name: 'bamboo_raft' }), 'boat')
assert.equal(vehicleKind({ name: 'horse' }), 'steed')
assert.equal(vehicleKind({ name: 'camel' }), 'steed')
assert.equal(vehicleKind({ name: 'minecart' }), null, 'minecarts run on rails: nothing to steer')
assert.equal(vehicleKind(null), null)

// ---- a boat's motion --------------------------------------------------------------------------------------------------
{
  const s = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, spin: 0 }
  for (let i = 0; i < 200; i++) boatStep(s, { forward: true })
  const speed = Math.hypot(s.vx, s.vz)
  assert.ok(Math.abs(speed - 0.4) < 0.005, `top speed is 0.4 blocks a tick (8 a second), got ${speed}`)
  assert.ok(s.z > 60 && Math.abs(s.x) < 1e-6, 'yaw 0 is south (+z)')
  const t = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, spin: 0 }
  for (let i = 0; i < 30; i++) boatStep(t, { right: true })
  assert.ok(t.yaw > 100, 'turning right raises the yaw')
  assert.ok(Math.abs(t.spin) <= 10.0001, 'the turn rate settles at 10 degrees a tick')
}
{ // Steering to a point behind and to the side, and stopping there.
  const s = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, spin: 0 }
  const target = { x: -22, z: -17 }
  let ticks = 0
  let peak = 0
  for (; ticks < 600; ticks++) {
    const before = { x: s.x, z: s.z }
    boatStep(s, boatKeys(s, target.x, target.z, 2))
    peak = Math.max(peak, Math.hypot(s.x - before.x, s.z - before.z))
    if (Math.hypot(target.x - s.x, target.z - s.z) < 2 && Math.hypot(s.vx, s.vz) < 0.05) break
  }
  assert.ok(ticks < 400, `gets to a point behind it and stops (${ticks} ticks)`)
  assert.ok(peak <= 0.41, 'never faster than a boat can go')
}

// ---- a lake with an island in the way ------------------------------------------------------------------------------------
const island = (x, z) => Math.abs(x - 15) <= 3 && Math.abs(z) <= 5
const lake = world((x, y, z) => (y <= 61 ? 'sand' : y === 62 ? (island(x, z) ? 'stone' : 'water') : y === 63 && island(x, z) ? 'stone' : 'air'))
{
  const stand = waterStand(lake)
  assert.ok(stand(0, 0, 62), 'open water')
  assert.equal(stand(15, 0, 62), null, 'the island')
  assert.equal(stand(11, 0, 62), null, 'right against the island: no room for the hull')
  assert.equal(stand(0, 0, 61), null, 'under the surface')
  const plan = findPath({ start: { x: 0, z: 0, y: 62 }, goal: { x: 30.5, z: 0.5 }, near: 2, stand, link: waterLink })
  assert.ok(plan.reached, 'a way round the island')
  assert.ok(plan.path.every((c) => !island(c.x, c.z)), 'never across the island')
  assert.ok(plan.path.some((c) => Math.abs(c.z) >= 6), 'goes round it')
  assert.ok(plan.path.length < 60, 'and not the long way')
  // A goal on the island: as close as the water gets.
  const shore = findPath({ start: { x: 0, z: 0, y: 62 }, goal: { x: 15.5, z: 0.5 }, near: 1, stand, link: waterLink })
  assert.equal(shore.reached, false)
  const last = shore.path.at(-1)
  assert.ok(Math.hypot(last.x - 15, last.z) <= 6.5, 'ends beside the island')
  assert.equal(findPath({ start: { x: 15, z: 0, y: 62 }, goal: { x: 0, z: 0 }, stand, link: waterLink }), null, 'not on water to begin with')
}

// ---- a horse's motion ---------------------------------------------------------------------------------------------------
{
  const s = { x: 0, z: 0, yaw: 0, v: 0 }
  for (let i = 0; i < 40; i++) steedStep(s, 0, 1, 0.45)
  assert.ok(Math.abs(s.v - 0.45) < 0.001, 'reaches its top speed')
  steedStep(s, 180, 1, 0.45)
  assert.ok(Math.abs(s.yaw) <= 25.001, 'turns at most 25 degrees a tick')
  assert.ok(Math.abs(steedSpeed({ name: 'horse' }) - 0.225 * 2.108) < 1e-9)
  assert.ok(steedSpeed({ name: 'horse', attributes: { 'minecraft:movement_speed': { value: 0.3 } } }) > steedSpeed({ name: 'horse' }), 'a fast horse is faster')
}
// Ground at 64; from x >= 10 one block higher; a wall 3 high at x = 20 for |z| <= 5; a pit at x <= -6 (4 deep).
const hills = world((x, y, z) => {
  const top = x <= -6 ? 59 : x >= 10 ? 64 : 63
  if (y <= top) return 'stone'
  if (x === 20 && Math.abs(z) <= 5 && y <= 67) return 'stone'
  return 'air'
})
{
  assert.equal(supportTop(hills, 0.5, 64, 0.5, 0.3), 64)
  assert.equal(supportTop(hills, 10.5, 64, 0.5, 0.3), 65, 'one block up counts as a step')
  assert.ok(collides(hills, 20.5, 65, 0.5, 0.3, 1.6), 'the wall')
  const s = { x: 9.2, y: 64, z: 0.5, vy: 0, onGround: true }
  assert.ok(moveSteed(hills, s, 0.4, 0), 'steps up a block')
  assert.equal(s.y, 65)
  const w = { x: 19.0, y: 65, z: 0.5, vy: 0, onGround: true }
  moveSteed(hills, w, 0.4, 0)
  assert.ok(w.x < 19.71, 'stopped by a wall')
  const f = { x: -5.2, y: 64, z: 0.5, vy: 0, onGround: true }
  moveSteed(hills, f, -0.6, 0)
  let ticks = 0
  while (!f.onGround && ticks++ < 40) moveSteed(hills, f, 0, 0)
  assert.equal(f.y, 60, 'falls to the floor of the pit')
  assert.ok(ticks > 3 && ticks < 20, 'with gravity, not at once')

  const stand = landStand(hills)
  assert.deepEqual(stand(0, 0, 64), { y: 64, cost: 0 })
  assert.equal(stand(20, 0, 65), null, 'inside the wall')
  const lavaWorld = world((x, y, z) => (y <= 62 ? 'stone' : y === 63 ? (x === 3 ? 'lava' : 'stone') : 'air'))
  assert.equal(landStand(lavaWorld)(3, 0, 64), null, 'never through lava')
  const slot = world((x, y, z) => (y <= 63 ? 'stone' : (Math.abs(z) === 1 && y <= 66 ? 'stone' : 'air')))
  assert.equal(landStand(slot)(0, 0, 64), null, 'a one-wide corridor is too tight for a horse')
  const plan = findPath({ start: { x: 0, z: 0, y: 64 }, goal: { x: 30.5, z: 0.5 }, near: 2, stand, link: landLink })
  assert.ok(plan.reached)
  assert.ok(plan.path.some((c) => Math.abs(c.z) >= 6), 'round the wall')
  assert.ok(landLink({ y: 64 }, { y: 65 }) && !landLink({ y: 64 }, { y: 66 }) && landLink({ y: 64 }, { y: 61 }) && !landLink({ y: 64 }, { y: 60 }))
}

// ---- the rider: packets and position ---------------------------------------------------------------------------------------
function fakeBot (blockAt, vehicle, { modern = true } = {}) {
  const written = []
  const client = new EventEmitter()
  client.write = (name, data) => { written.push({ name, data: JSON.parse(JSON.stringify(data)) }); client.onWrite?.(name, data) }
  const bot = new EventEmitter()
  const entity = { id: 1, position: vehicle.position.offset(0, 0.4, 0), yaw: 0, velocity: new Vec3(0, 0, 0) }
  vehicle.passengers = [entity]
  Object.assign(bot, { _client: client, blockAt, vehicle, entity, supportFeature: () => modern, dismount () { written.push({ name: 'dismount', data: {} }) } })
  return { bot, written, client }
}
const instant = () => Promise.resolve()
const moves = (written) => written.filter((w) => w.name === 'vehicle_move').map((w) => w.data)
const maxStep = (ms) => Math.max(...ms.slice(1).map((m, i) => Math.hypot(m.x - ms[i].x, m.z - ms[i].z)))

async function main () {
  { // A boat across the lake, round the island.
    const vehicle = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(lake, vehicle)
    let moved = 0
    bot.on('move', () => moved++)
    const r = await new Rider(bot, { sleep: instant }).go({ x: 30.5, z: 0.5 }, { near: 3 })
    assert.equal(r.arrived, true, 'arrived')
    assert.ok(Math.hypot(vehicle.position.x - 30.5, vehicle.position.z - 0.5) <= 4.5, 'the boat is where it says')
    assert.ok(Math.abs(bot.entity.position.x - vehicle.position.x) < 1e-9 && Math.abs(bot.entity.position.y - vehicle.position.y - 0.4) < 1e-9, 'the rider moved with it')
    const ms = moves(written)
    assert.ok(ms.length > 80 && moved === ms.length + (written.filter((w) => w.name === 'vehicle_move').length - ms.length), 'a position every tick')
    assert.ok(maxStep(ms) <= 0.41, `no step faster than a boat goes (${maxStep(ms).toFixed(3)})`)
    assert.ok(ms.every((m) => !island(Math.floor(m.x), Math.floor(m.z))), 'never over the island')
    assert.ok(ms.every((m) => m.y === 62.56 && m.onGround === false), 'stays on the water')
    const inputs = written.filter((w) => w.name === 'player_input').map((w) => w.data.inputs)
    assert.ok(inputs.some((i) => i.forward) && inputs.some((i) => i.left || i.right), 'holds forward and steers')
    assert.ok(inputs.every((i) => i.shift === false && i.jump === false), 'never the dismount key')
    assert.deepEqual(inputs.at(-1), { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false }, 'lets go of the keys at the end')
    assert.ok(written.some((w) => w.name === 'steer_boat' && w.data.leftPaddle && w.data.rightPaddle), 'both paddles when going straight')
    assert.ok(written.filter((w) => w.name === 'look').length >= ms.length, 'the rotation goes out too')
    assert.equal(bot._client.listenerCount('vehicle_move'), 0, 'cleans up its listener')
  }
  { // The old input packet on older versions.
    const vehicle = { id: 5, name: 'boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(lake, vehicle, { modern: false })
    const r = await new Rider(bot, { sleep: instant }).go({ x: 0.5, z: 12.5 }, { near: 2 })
    assert.equal(r.arrived, true)
    assert.ok(written.some((w) => w.name === 'steer_vehicle' && w.data.forward === 1) && !written.some((w) => w.name === 'player_input'))
  }
  { // A horse: up a step and round a wall.
    const vehicle = { id: 6, name: 'horse', position: new Vec3(0.5, 64, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(hills, vehicle)
    const r = await new Rider(bot, { sleep: instant }).go({ x: 30.5, z: 0.5 }, { near: 3 })
    assert.equal(r.arrived, true)
    const ms = moves(written)
    const top = steedSpeed(vehicle)
    assert.ok(maxStep(ms) <= top + 1e-6, `no step faster than the horse (${maxStep(ms).toFixed(3)} of ${top.toFixed(3)})`)
    assert.ok(ms.some((m) => m.y === 65) && ms.every((m) => m.y >= 64 && m.y <= 65.001), 'took the step, stayed on the ground')
    assert.ok(ms.every((m) => !(Math.floor(m.x) === 20 && Math.abs(Math.floor(m.z)) <= 5)), 'never through the wall')
    assert.ok(ms.slice(1).every((m, i) => Math.abs(m.y - ms[i].y) <= 1.001), 'no jumps in height')
    assert.ok(!written.some((w) => w.name === 'steer_boat'))
  }
  { // The server keeps putting it back (no saddle, or a passenger seat): it notices instead of fighting it.
    const vehicle = { id: 6, name: 'horse', position: new Vec3(0.5, 64, 0.5), yaw: 0 }
    const { bot, client } = fakeBot(hills, vehicle)
    client.onWrite = (name) => { if (name === 'vehicle_move') client.emit('vehicle_move', { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 }) }
    await assert.rejects(new Rider(bot, { sleep: instant }).go({ x: 8.5, z: 0.5 }, { near: 1 }), (e) => e.code === 'NO_CONTROL' && /saddle/.test(e.message))
  }
  { // A passenger, on foot, something that can't be steered, thrown off, stopped.
    const vehicle = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const { bot } = fakeBot(lake, vehicle)
    vehicle.passengers.unshift({ id: 77 })
    await assert.rejects(new Rider(bot, { sleep: instant }).go({ x: 9, z: 0 }), (e) => e.code === 'NOT_DRIVER')
    bot.vehicle = null
    await assert.rejects(new Rider(bot, { sleep: instant }).go({ x: 9, z: 0 }), (e) => e.code === 'NOT_RIDING')
    bot.vehicle = { id: 9, name: 'minecart', position: new Vec3(0, 64, 0) }
    await assert.rejects(new Rider(bot, { sleep: instant }).go({ x: 9, z: 0 }), (e) => e.code === 'NOT_RIDING' && /minecart/.test(e.message))
    const v2 = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const b2 = fakeBot(lake, v2)
    let n = 0
    b2.client.onWrite = (name) => { if (name === 'vehicle_move' && ++n === 10) b2.bot.vehicle = null }
    await assert.rejects(new Rider(b2.bot, { sleep: instant }).go({ x: 30.5, z: 20.5 }), (e) => e.code === 'THROWN')
    const v3 = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const b3 = fakeBot(lake, v3)
    const ac = new AbortController()
    let k = 0
    b3.client.onWrite = (name) => { if (name === 'vehicle_move' && ++k === 10) ac.abort() }
    await assert.rejects(new Rider(b3.bot, { sleep: instant }).go({ x: 30.5, z: 20.5 }, { signal: ac.signal }), (e) => e.code === 'ABORTED')
    assert.deepEqual(b3.written.filter((w) => w.name === 'player_input').at(-1).data.inputs.forward, false, 'lets go of forward when stopped')
  }
  { // A lance pass: straight at them, looking down the spear, through and out the other side.
    const flat = world((x, y, z) => (y <= 63 ? 'stone' : 'air'))
    const vehicle = { id: 6, name: 'horse', position: new Vec3(0.5, 64, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(flat, vehicle)
    const foe = { position: new Vec3(0.5, 64, 14.5), height: 1.8, isValid: true }
    let ticks = 0
    const r = await new Rider(bot, { sleep: instant }).charge(foe, { onTick: () => ticks++ })
    assert.equal(r.passed, true)
    assert.ok(r.closest < 1.6, `rode through them (closest ${r.closest.toFixed(2)})`)
    const ms = moves(written)
    assert.ok(ms.at(-1).z > foe.position.z + 6, 'and on out the other side for the next run-up')
    assert.ok(maxStep(ms) <= steedSpeed(vehicle) + 1e-6, 'no faster than the horse')
    const looks = written.filter((w) => w.name === 'look').map((w) => w.data.pitch)
    assert.ok(looks.some((p) => p > 5) && looks.every((p) => p >= -30 && p <= 60), 'looks down at them from the saddle')
    assert.ok(ticks > 10)
    assert.equal(bot._client.listenerCount('vehicle_move'), 0, 'lets go of the listener')
    // A drop ahead: it pulls up instead of riding off it.
    const cliff = world((x, y, z) => (z <= 6 ? (y <= 63 ? 'stone' : 'air') : (y <= 40 ? 'stone' : 'air')))
    const v2 = { id: 6, name: 'horse', position: new Vec3(0.5, 64, 0.5), yaw: 0 }
    const b2 = fakeBot(cliff, v2)
    const r2 = await new Rider(b2.bot, { sleep: instant }).charge({ position: new Vec3(0.5, 41, 14.5), height: 1.8, isValid: true })
    assert.ok(r2.blocked && !r2.passed, 'no pass over a cliff')
    assert.ok(moves(b2.written).every((m) => m.y >= 63.9 && m.z < 7), 'stayed on top')
    // Lava ahead: the same.
    const lavaField = world((x, y, z) => (y <= 62 ? 'stone' : y === 63 ? (z >= 6 && z <= 9 ? 'lava' : 'stone') : 'air'))
    const b3 = fakeBot(lavaField, { id: 6, name: 'horse', position: new Vec3(0.5, 64, 0.5), yaw: 0 })
    const r3 = await new Rider(b3.bot, { sleep: instant }).charge({ position: new Vec3(0.5, 64, 14.5), height: 1.8, isValid: true })
    assert.ok(r3.blocked && moves(b3.written).every((m) => m.z < 6), 'pulls up before the lava')
    // Not on a horse: no pass.
    const boat = fakeBot(lake, { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 })
    await assert.rejects(new Rider(boat.bot, { sleep: instant }).charge(foe), (e) => e.code === 'NOT_RIDING')
  }
  { // Boxed in: no open water around.
    const pond = world((x, y, z) => (y <= 61 ? 'sand' : y === 62 ? (Math.abs(x) <= 1 && Math.abs(z) <= 1 ? 'water' : 'stone') : 'air'))
    const vehicle = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const { bot } = fakeBot(pond, vehicle)
    await assert.rejects(new Rider(bot, { sleep: instant }).go({ x: 40, z: 0 }), (e) => e.code === 'STUCK')
  }
  { // Getting off: the sneak key on new versions (mineflayer's own dismount sends jump there, which does nothing).
    const vehicle = { id: 5, name: 'oak_boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }
    const { bot, written, client } = fakeBot(lake, vehicle)
    client.onWrite = (name, data) => { if (name === 'player_input' && data.inputs.shift) bot.vehicle = null }
    assert.equal(await getOff(bot, instant), true)
    const inputs = written.filter((w) => w.name === 'player_input').map((w) => w.data.inputs)
    assert.equal(inputs[0].shift, true)
    assert.equal(inputs.at(-1).shift, false, 'and lets go of it again')
    assert.ok(!written.some((w) => w.name === 'dismount'))
    const old = fakeBot(lake, { id: 5, name: 'boat', position: new Vec3(0.5, 62.56, 0.5), yaw: 0 }, { modern: false })
    old.bot.dismount = () => { old.written.push({ name: 'dismount' }); old.bot.vehicle = null }
    assert.equal(await getOff(old.bot, instant), true)
    assert.ok(old.written.some((w) => w.name === 'dismount') && !old.written.some((w) => w.name === 'player_input'))
  }
  { // A river in the way: since 1.21.11 a ridden horse floats, so the route goes through it (slowly) instead of failing.
    const river = world((x, y, z) => (y <= 58 ? 'stone' : y <= 62 ? (z >= 6 && z <= 12 ? 'water' : 'stone') : 'air'))
    const sizeNew = riding.steedSize({ name: 'horse' }, { registry: { isNewerOrEqualTo: () => true } })
    const sizeOld = riding.steedSize({ name: 'horse' }, { registry: { isNewerOrEqualTo: () => false } })
    assert.ok(sizeNew.floats && !sizeOld.floats && !riding.steedSize({ name: 'skeleton_horse' }, { registry: { isNewerOrEqualTo: () => true } }).floats, 'horses float from 1.21.11; skeleton horses never')
    assert.ok(riding.steedSize({ name: 'camel_husk' }, null).half > 0.8 && vehicleKind({ name: 'camel_husk' }) === 'steed')
    assert.ok(Math.abs(riding.swimLevel(river, 0, 8, 63) - (62 + 8 / 9 - 0.4)) < 1e-9, 'feet 0.4 under the surface')
    assert.equal(riding.swimLevel(river, 0, 0, 63), null)
    const afloat = landStand(river, sizeNew)(0, 8, 63)
    assert.ok(afloat && afloat.swim && afloat.cost > 0, 'deep water is somewhere to go, at a price')
    assert.equal(landStand(river, sizeOld)(0, 8, 63), null, 'before that, deep water is no place for a horse')
    assert.equal(findPath({ start: { x: 0, z: 0, y: 63 }, goal: { x: 0.5, z: 20.5 }, near: 2, stand: landStand(river, sizeOld), link: landLink, radius: 30 })?.reached || false, false)
    const plan = findPath({ start: { x: 0, z: 0, y: 63 }, goal: { x: 0.5, z: 20.5 }, near: 2, stand: landStand(river, sizeNew), link: landLink, radius: 30 })
    assert.ok(plan.reached && plan.path.some((c) => c.z === 9 && c.y < 63), 'across the river')
    const vehicle = { id: 5, name: 'horse', position: new Vec3(0.5, 63, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(river, vehicle)
    bot.registry = { isNewerOrEqualTo: () => true }
    const r = await new Rider(bot, { sleep: instant }).go({ x: 0.5, z: 20.5 }, { near: 2 })
    const ms = moves(written)
    const inWater = ms.filter((m) => m.z > 6.9 && m.z < 12.1)
    assert.ok(r.arrived, 'reaches the far bank')
    assert.ok(inWater.length > 30 && Math.min(...inWater.map((m) => m.y)) > 62.3 && inWater.some((m) => Math.abs(m.y - (62 + 8 / 9 - 0.4)) < 0.01), 'floats with its back out')
    let top = 0
    for (let i = 16; i < inWater.length; i++) top = Math.max(top, Math.hypot(inWater[i].x - inWater[i - 1].x, inWater[i].z - inWater[i - 1].z))
    assert.ok(top < 0.12, `once the gallop has run out, the water sets the pace (${top.toFixed(3)} a tick)`)
    assert.ok(ms.at(-1).y === 63 && ms.at(-1).onGround, 'and climbs out')
    console.log(`  a 7-block river on horseback: ${inWater.length} ticks afloat, ${ms.length} in all`)
  }
  { // Mounted with nothing steering: the packets a game client keeps sending, and a boat in the air falls.
    const air = world((x, y, z) => (y <= 60 ? 'stone' : 'air'))
    const vehicle = { id: 9, name: 'oak_boat', position: new Vec3(0.5, 70, 0.5), yaw: 0 }
    const { bot, written } = fakeBot(air, vehicle)
    bot.entity.pitch = 0
    const idle = riding.installIdleRiding(bot, { intervalMs: 1e6 })
    bot.emit('mount')
    for (let i = 0; i < 30; i++) idle.tick()
    const ys = moves(written).map((m) => m.y)
    assert.equal(written.filter((w) => w.name === 'player_input').length, 1, 'one key packet: nothing is held')
    assert.equal(written.filter((w) => w.name === 'look').length, 30)
    assert.equal(written.filter((w) => w.name === 'steer_boat').length, 30, 'the paddles every tick')
    assert.equal(ys.length, 30)
    for (let i = 1; i <= 8; i++) assert.ok(Math.abs(ys[i - 1] - (70 - 0.04 * i * (i + 1) / 2)) < 1e-7, 'the boat falls 0.04 faster each tick')
    assert.equal(ys.at(-1), 61, 'and comes to rest on the ground')
    // Something steering: the idle layer says nothing.
    const n = written.length
    bot._riding = 1
    idle.tick()
    assert.equal(written.length, n)
    bot._riding = 0
    // A passenger sends its look only.
    const other = { id: 2 }
    const v2 = { id: 10, name: 'oak_boat', position: new Vec3(0.5, 61, 0.5), yaw: 0 }
    const p = fakeBot(air, v2)
    v2.passengers = [other, p.bot.entity]
    const idle2 = riding.installIdleRiding(p.bot, { intervalMs: 1e6 })
    p.bot.emit('mount')
    for (let i = 0; i < 5; i++) idle2.tick()
    assert.ok(p.written.filter((w) => w.name === 'look').length === 5 && !p.written.some((w) => w.name === 'vehicle_move' || w.name === 'steer_boat'))
    // A horse the server moves by itself (no saddle): the idle layer stops sending where it is.
    const h = fakeBot(air, { id: 11, name: 'horse', position: new Vec3(0.5, 61, 0.5), yaw: 0 })
    const idle3 = riding.installIdleRiding(h.bot, { intervalMs: 1e6 })
    h.bot.emit('mount')
    idle3.tick()
    h.bot.vehicle.position.set(3.5, 61, 0.5)
    const before = moves(h.written).length
    for (let i = 0; i < 5; i++) idle3.tick()
    assert.equal(moves(h.written).length, before, 'not ours to move')
    // Off again: nothing more.
    p.bot.vehicle = null
    idle2.tick()
    assert.equal(idle2.state(), null)
    for (const x of [idle, idle2, idle3]) x.stop()
  }
  // A boat just put down sits right at the bank (204.98 instead of 205.02): it plans from the next cell out, not "no water".
  {
    const pool = waterStand((p) => ({ name: p.y === 62 ? (p.x >= 204 && p.x < 260 && p.z >= 190 && p.z < 210 ? 'water' : 'grass_block') : p.y < 62 ? 'stone' : 'air', boundingBox: p.y < 62 || (p.y === 62 && !(p.x >= 204 && p.x < 260 && p.z >= 190 && p.z < 210)) ? 'block' : 'empty' }))
    const at = { x: 204, z: 200, y: 62 }
    const goal = { x: 250.5, z: 200.5 }
    assert.equal(findPath({ start: at, goal, stand: pool, link: waterLink }), null, 'too close to the bank to plan from')
    const from = riding.startCell({ x: 204.98, z: 200.4 }, at, pool)
    assert.deepEqual(from, { x: 205, z: 200, y: 62 })
    assert.ok(findPath({ start: from, goal, stand: pool, link: waterLink }).reached)
    assert.deepEqual(riding.startCell({ x: 210.5, z: 200.5 }, { x: 210, z: 200, y: 62 }, pool), { x: 210, z: 200, y: 62 }, 'its own cell where that will do')
    assert.deepEqual(riding.startCell({ x: 100.5, z: 100.5 }, { x: 100, z: 100, y: 62 }, pool), { x: 100, z: 100, y: 62 }, 'and no water is still no water')
  }
  console.log('steering tests passed')
}
main().catch((e) => { console.error(e); process.exit(1) })
