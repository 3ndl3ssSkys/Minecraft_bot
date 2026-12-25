'use strict'
// What the game's own client sends and enforces each tick (vanilla.js), on a fake bot.

const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const { installVanillaClient, aimedAt, inputFlags, DIG_PAUSE_MS } = require('../vanilla')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeBot (extra = {}) {
  const bot = new EventEmitter()
  const sent = []
  const keys = { forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false }
  bot.version = '26.1'
  bot.registry = require('minecraft-data')('26.1')
  bot._client = { state: 'play', write: (name, params) => { sent.push({ name, params }) } }
  bot.sent = sent
  bot.names = () => sent.map((p) => p.name)
  bot.entity = { position: new Vec3(0, 64, 0), yaw: 0, pitch: 0, eyeHeight: 1.62, effects: {}, attributes: {} }
  bot.game = { gameMode: 'survival' }
  bot.food = 20
  bot.inventory = { slots: [] }
  bot.setControlState = (k, v) => {
    if (keys[k] === v) return
    keys[k] = v
    // as Mineflayer does on 26.1: sneak goes out as a key-state packet with only that key in it
    if (k === 'sneak') bot._client.write('player_input', { inputs: { shift: v } })
    if (k === 'sprint') bot._client.write('entity_action', { actionId: v ? 'start_sprinting' : 'stop_sprinting' })
  }
  bot.getControlState = (k) => keys[k]
  bot.simulated = []
  bot.physics = { simulatePlayer: (state) => { bot.simulated.push({ ...state.control }); return state } }
  bot.swingArm = () => bot._client.write('arm_animation', { hand: 0 })
  bot.attacks = 0
  bot.attack = (target, swing = true) => { bot.attacks++; bot._client.write('attack', {}); if (swing) bot.swingArm() }
  bot.digs = 0
  bot.digTime = 100
  bot.dig = async () => { bot.targetDigBlock = {}; bot.swingArm(); await sleep(bot.digTime); bot.targetDigBlock = null; bot.digs++ }
  bot.stopDigging = () => { bot.targetDigBlock = null }
  Object.assign(bot, extra)
  return bot
}

/** One client tick as Mineflayer runs it: listeners, then the movement packet. */
function tick (bot, move = true) {
  bot.physics.simulatePlayer({ control: { forward: bot.getControlState('forward'), back: false, left: false, right: false, jump: false, sprint: bot.getControlState('sprint'), sneak: bot.getControlState('sneak') } })
  bot.emit('physicsTick')
  if (move) bot._client.write('position', {})
}

async function main () {
  // --- the end of every tick, after the movement packet ---
  {
    const bot = fakeBot()
    const v = installVanillaClient(bot)
    tick(bot)
    await Promise.resolve()
    assert.deepStrictEqual(bot.names().slice(-2), ['position', 'tick_end'], 'movement, then the end of the tick')
    tick(bot, false)
    await Promise.resolve()
    assert.strictEqual(bot.names().filter((n) => n === 'tick_end').length, 2, 'a tick with nothing to say still ends')
    // Mineflayer catching up: several ticks inside one timer callback
    const before = bot.sent.length
    tick(bot); tick(bot); tick(bot)
    await Promise.resolve()
    assert.deepStrictEqual(bot.names().slice(before), ['position', 'tick_end', 'position', 'tick_end', 'position', 'tick_end'], 'never two movement packets inside one tick')
    assert.strictEqual(v.stats.tickEnds, 5)
  }

  // --- an older version has no such packet ---
  {
    const bot = fakeBot({ version: '1.16.5' })
    installVanillaClient(bot)
    tick(bot)
    await Promise.resolve()
    assert.ok(!bot.names().includes('tick_end') && !bot.names().includes('player_input'), 'nothing a 1.16 client would not send')
  }

  // --- all seven keys, once per change ---
  {
    const bot = fakeBot()
    const v = installVanillaClient(bot)
    tick(bot)
    await Promise.resolve()
    const first = bot.sent.find((p) => p.name === 'player_input')
    assert.deepStrictEqual(first.params.inputs, { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false })
    bot.setControlState('forward', true)
    bot.setControlState('sneak', true)
    assert.ok(!bot.sent.some((p) => p.name === 'player_input' && Object.keys(p.params.inputs).length < 7), "Mineflayer's sneak-only packet is held back")
    tick(bot)
    await Promise.resolve()
    const inputs = bot.sent.filter((p) => p.name === 'player_input')
    assert.strictEqual(inputs.length, 2)
    assert.deepStrictEqual(inputs[1].params.inputs, { forward: true, backward: false, left: false, right: false, jump: false, shift: true, sprint: false })
    tick(bot); tick(bot)
    await Promise.resolve()
    assert.strictEqual(bot.sent.filter((p) => p.name === 'player_input').length, 2, 'nothing new while the keys stay as they are')
    const order = bot.names()
    assert.ok(order.lastIndexOf('player_input') < order.lastIndexOf('position'), 'keys before the movement they caused')
    assert.strictEqual(v.stats.swallowedInputs, 1)
    assert.deepStrictEqual(inputFlags(() => true, true), { forward: false, backward: false, left: false, right: false, jump: false, shift: false, sprint: false }, 'a screen is open: no keys')
  }

  // --- no sprint when hungry or blinded ---
  {
    const bot = fakeBot()
    const v = installVanillaClient(bot)
    bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), true)
    bot.food = 6
    bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), false, '6 food: a sprint that was running ends, and the key does nothing')
    bot.food = 7
    bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), true)
    bot.setControlState('sprint', false)
    bot.entity.effects[bot.registry.effectsByName.Blindness.id] = { amplifier: 0 }
    bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), false, 'blinded: no sprint')
    bot.game.gameMode = 'creative'
    bot.food = 0
    bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), true, 'creative has no such limit')
    assert.strictEqual(v.stats.sprintRefused, 2)
  }

  // --- a hungry runner stops: the pathfinder asks for sprint every tick ---
  {
    const bot = fakeBot()
    installVanillaClient(bot)
    bot.setControlState('sprint', true)
    bot.food = 6
    bot.setControlState('sprint', false) // what the pathfinder does between stretches
    for (let i = 0; i < 5; i++) bot.setControlState('sprint', true)
    assert.strictEqual(bot.getControlState('sprint'), false)
  }

  // --- slow feet while eating; none of that with a spear; dead keys in a menu ---
  {
    const bot = fakeBot()
    const v = installVanillaClient(bot)
    bot.setControlState('forward', true)
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, true)
    bot.usingHeldItem = true
    bot.heldItem = { name: 'bread' }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, 0.2, 'a fifth of the speed while eating')
    bot.heldItem = { name: 'shield' }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, 0.2)
    bot.heldItem = { name: 'iron_spear' }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, true, 'a spear charge is at full speed')
    bot.heldItem = { name: 'ender_pearl' }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, true, 'a throw is over at once')
    bot.usingHeldItem = false
    bot._invOpen = 1
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, false, 'the inventory is open: the keys do nothing')
    await Promise.resolve()
    assert.strictEqual(bot.sent.filter((p) => p.name === 'player_input').pop().params.inputs.forward, false, '...and the server is told so')
    bot._invOpen = 0
    bot.currentWindow = { id: 3 }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, false, 'a chest is open')
    bot.pathfinder = { isMoving: () => true }
    tick(bot)
    assert.strictEqual(bot.simulated.pop().forward, true, 'a window left open by mistake never freezes a walk')
    assert.ok(v.stats.slowTicks === 2 && v.stats.menuTicks === 2)
  }

  // --- mining: a swing on every tick, and a pause before the next block ---
  {
    const bot = fakeBot()
    const v = installVanillaClient(bot)
    const first = bot.dig({})
    await sleep(5)
    for (let i = 0; i < 3; i++) { tick(bot, false); await sleep(10) }
    bot.swingArm() // Mineflayer's own 350 ms swing
    await first
    const swings = bot.sent.filter((p) => p.name === 'arm_animation').length
    assert.strictEqual(swings, 4, 'one at the start, one for each tick, none of the extra ones')
    assert.strictEqual(v.stats.digSwings, 3)
    const t0 = Date.now()
    await bot.dig({})
    const took = Date.now() - t0
    assert.ok(took >= DIG_PAUSE_MS + bot.digTime - 30, `the next block waits its five ticks (${took} ms)`)
    assert.strictEqual(v.stats.digPauses, 1)

    // the crosshair goes to the next block during the pause, not after it
    const { Vec3 } = require('vec3')
    let lookedAt = null
    bot.lookAt = async (p) => { lookedAt = { p, at: Date.now() }; await sleep(150) }
    const t2 = Date.now()
    await bot.dig({ position: new Vec3(3, 60, -2) }, true)
    assert.ok(lookedAt && lookedAt.at - t2 < 50 && lookedAt.p.equals(new Vec3(3.5, 60.5, -1.5)), 'turns to it at once')
    assert.ok(Date.now() - t2 < DIG_PAUSE_MS + 100 + 90, 'and the turn is not added to the pause')
    lookedAt = null
    await bot.dig({ position: new Vec3(3, 60, -2) }, 'ignore')
    assert.strictEqual(lookedAt, null, 'unless it was told where to look')
    delete bot.lookAt

    // blocks that break at once have no pause
    bot.digTime = 0
    await sleep(DIG_PAUSE_MS + 20)
    await bot.dig({})
    const t1 = Date.now()
    await bot.dig({})
    assert.ok(Date.now() - t1 < 100, 'no pause after an instant break')

    // stopping during the pause stops the dig
    bot.digTime = 100
    await bot.dig({})
    const p = bot.dig({})
    await sleep(20)
    bot.stopDigging()
    await assert.rejects(p, /aborted/)
  }

  // --- hits need the crosshair on the target ---
  {
    const eye = new Vec3(0, 65.62, 0)
    const zombie = { position: new Vec3(0, 64, -2.5), width: 0.6, height: 1.95 }
    assert.ok(aimedAt(eye, 0, 0, zombie, 3), 'straight ahead (yaw 0 looks north)')
    assert.ok(!aimedAt(eye, Math.PI / 2, 0, zombie, 3), 'looking west')
    assert.ok(!aimedAt(eye, 0, 0, { ...zombie, position: new Vec3(0, 64, -4) }, 3), 'out of reach')
    assert.ok(!aimedAt(eye, 0, 1.2, zombie, 3), 'looking over its head')
    assert.ok(aimedAt(eye, 0.2, 0, zombie, 3) === false && aimedAt(eye, 0.1, 0, zombie, 3), 'a few degrees off is still a hit, more is not')

    const bot = fakeBot()
    const v = installVanillaClient(bot)
    bot.entity.position = new Vec3(0, 64, 0)
    assert.strictEqual(bot.attack(zombie), true)
    assert.strictEqual(bot.attacks, 1)
    bot.entity.yaw = Math.PI
    assert.strictEqual(bot.attack(zombie), false, 'facing away: a swing at the air')
    assert.strictEqual(bot.attacks, 1)
    assert.strictEqual(bot.names().pop(), 'arm_animation')
    assert.deepStrictEqual([v.stats.hits, v.stats.misses], [1, 1])
    // switched off
    const b2 = fakeBot()
    installVanillaClient(b2, { aimedHits: () => false })
    b2.entity.yaw = Math.PI
    b2.attack(zombie)
    assert.strictEqual(b2.attacks, 1)
    // the whole layer off: nothing is touched
    const b3 = fakeBot()
    installVanillaClient(b3, { enabled: () => false })
    b3.food = 2
    b3.setControlState('sprint', true)
    tick(b3)
    await Promise.resolve()
    assert.strictEqual(b3.getControlState('sprint'), true)
    assert.ok(!b3.names().includes('tick_end'))
  }

  console.log('vanilla client tests passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
