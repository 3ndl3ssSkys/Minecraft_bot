'use strict'

/**
 * vanilla.js — what the game's own client does every tick that Mineflayer leaves out.
 *
 * A person plays through Mojang's client, and that client has habits of its own which other players and servers
 * see. Mineflayer skips several of them (checked against azalea, Grim's model of the client and the 26.1 code that
 * mod loaders patch; see info-sources.md):
 *   - the end-of-tick packet, sent every tick after everything else (1.21.2+);
 *   - the key-state packet with all seven keys (forward, back, left, right, jump, sneak, sprint), sent when any of
 *     them changes. Mineflayer sends it for sneak only, which tells the server every other key was let go;
 *   - an arm swing on every tick of mining (Mineflayer: every 350 ms), and the five-tick pause after a block
 *     that took time to break, before the next one is started;
 *   - walking at a fifth of the speed while eating, drinking, drawing a bow or holding a shield up (not with a
 *     spear), and keys that do nothing while the inventory or a chest is open;
 *   - no sprinting with 6 food or less, or while blinded;
 *   - a hit only lands on what the crosshair is on. Off the target, the click is a swing at the air.
 * None of this is checked by a plain vanilla server. It is what makes the bot's packets and body look like a
 * client's to other players, and it is what servers with a movement-checking plugin expect.
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const KEYS = ['forward', 'back', 'left', 'right', 'jump', 'sneak', 'sprint']
const MOVE_PACKETS = new Set(['position', 'position_look', 'look', 'flying'])
/** Items that are "in use" for a while (the hand is busy and the feet are slow). Spears are the exception. */
const SLOW_USE = /^(bow|crossbow|trident|shield|spyglass|goat_horn|brush|potion|milk_bucket|honey_bottle|ominous_bottle|suspicious_stew|.*_stew|.*_soup)$/
const USE_SLOWDOWN = 0.2
/** The game waits 5 ticks after a block that took time; 6 ticks keeps clear of the server's own count. */
const DIG_PAUSE_MS = 300

/** Does a ray from `eye` along (yaw, pitch) cross the box of `target` within `reach`? (Mineflayer angles.) */
function aimedAt (eye, yaw, pitch, target, reach = 3, pad = 0.1) {
  if (!eye || !target?.position) return false
  const w = (Number.isFinite(target.width) ? target.width : 0.6) / 2 + pad
  const h = (Number.isFinite(target.height) ? target.height : 1.8) + pad
  const min = [target.position.x - w, target.position.y - pad, target.position.z - w]
  const max = [target.position.x + w, target.position.y + h, target.position.z + w]
  const cp = Math.cos(pitch)
  const dir = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp]
  const from = [eye.x, eye.y, eye.z]
  let t0 = 0
  let t1 = reach
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-9) {
      if (from[i] < min[i] || from[i] > max[i]) return false
      continue
    }
    let a = (min[i] - from[i]) / dir[i]
    let b = (max[i] - from[i]) / dir[i]
    if (a > b) { const s = a; a = b; b = s }
    if (a > t0) t0 = a
    if (b < t1) t1 = b
    if (t0 > t1) return false
  }
  return true
}

/** The seven key flags as the key-state packet wants them. */
function inputFlags (get, dead = false) {
  const k = (name) => !dead && Boolean(get(name))
  return { forward: k('forward'), backward: k('back'), left: k('left'), right: k('right'), jump: k('jump'), shift: k('sneak'), sprint: k('sprint') }
}

function sameFlags (a, b) {
  if (!a || !b) return false
  for (const k of Object.keys(a)) if (a[k] !== b[k]) return false
  return true
}

/**
 * @param {object} bot
 * @param {object} [opts]
 * @param {() => boolean} [opts.enabled]    the whole layer
 * @param {() => boolean} [opts.aimedHits]  hits need the crosshair on the target
 * @param {() => boolean} [opts.precise]    a reflex has the body: nothing is slowed or held back
 */
function installVanillaClient (bot, opts = {}) {
  if (bot._vanilla) return bot._vanilla
  const on = () => safe(opts.enabled) !== false
  const stats = { tickEnds: 0, inputs: 0, swallowedInputs: 0, digSwings: 0, digPauses: 0, slowTicks: 0, menuTicks: 0, sprintRefused: 0, misses: 0, hits: 0 }
  const client = bot._client
  let packets = null
  /** Does this version have the packet? (Read once the version is known.) */
  const has = (name) => {
    if (!packets) {
      if (!bot.version) return false
      try { packets = require('minecraft-data')(bot.version)?.protocol?.play?.toServer?.types || {} } catch { packets = {} }
    }
    return ('packet_' + name) in packets
  }

  // --- what the hands and the screen are doing -----------------------------------------------------------------
  const heldUse = () => {
    if (!bot.usingHeldItem) return false
    const names = [bot.heldItem?.name, bot.inventory?.slots?.[45]?.name].filter(Boolean)
    const foods = bot.registry?.foodsByName || {}
    return names.some((n) => !/_spear$/.test(n) && (SLOW_USE.test(n) || Boolean(foods[n])))
  }
  /** Keys do nothing while a screen is open (the body still slides, falls and floats). */
  const screenOpen = () => Boolean(bot._inMenu || bot._invOpen > 0 || (bot.currentWindow && !bot.pathfinder?.isMoving?.()))
  const blinded = () => {
    const id = bot.registry?.effectsByName?.Blindness?.id
    return id != null && Boolean(bot.entity?.effects?.[id])
  }
  const maySprint = () => {
    if (safe(opts.precise)) return true
    const mode = bot.game?.gameMode
    if (mode === 'creative' || mode === 'spectator') return true
    if (Number.isFinite(bot.food) && bot.food <= 6) return false
    if (blinded()) return false
    return true
  }

  // --- the body: slowed while using an item, keys dead in a menu ---------------------------------------------------
  const physics = bot.physics
  // A jump off a honey block keeps half its height in the game; the library has 0.4.
  if (physics && physics.honeyblockJumpSpeed === 0.4) physics.honeyblockJumpSpeed = 0.5
  if (physics && typeof physics.simulatePlayer === 'function') {
    const sim = physics.simulatePlayer
    physics.simulatePlayer = function (state, world) {
      if (on() && state?.control && !safe(opts.precise)) {
        const c = state.control
        if (screenOpen()) {
          stats.menuTicks++
          state.control = { ...c, forward: false, back: false, left: false, right: false, jump: false, sprint: false, sneak: false }
        } else if (heldUse()) {
          stats.slowTicks++
          const f = (v) => (v ? USE_SLOWDOWN : 0)
          state.control = { ...c, forward: f(c.forward), back: f(c.back), left: f(c.left), right: f(c.right) }
        }
      }
      return sim.call(this, state, world)
    }
  }

  // --- keys: sprint the game would refuse ------------------------------------------------------------------------
  const setKey = bot.setControlState.bind(bot)
  bot.setControlState = (control, state) => {
    if (control === 'sprint' && state && on() && !maySprint()) {
      stats.sprintRefused++
      state = false
    }
    return setKey(control, state)
  }

  // --- packets: key state and the end of the tick ------------------------------------------------------------------
  let open = false
  let moved = false
  let lastInput = null
  let ours = false
  let digSwingFree = false
  const write = client.write.bind(client)
  client.write = (name, params) => {
    if (on()) {
      if (name === 'player_input' && !ours) {
        const given = Object.keys(params?.inputs || {})
        if (given.length < KEYS.length) { stats.swallowedInputs++; return } // the per-tick packet below carries it, whole
        lastInput = { ...params.inputs }
      }
      if (name === 'arm_animation' && !ours && bot.targetDigBlock) {
        // Mineflayer's own swings while mining (one at the start, then one every 350 ms): the start one goes
        // out, the rest are replaced by a swing on every tick.
        if (!digSwingFree) return
        digSwingFree = false
      }
      if (open && MOVE_PACKETS.has(name)) moved = true
    }
    return write(name, params)
  }
  const send = (name, params) => { ours = true; try { write(name, params) } finally { ours = false } }
  const endTick = (force = false) => {
    if (!open && !force) return
    open = false
    moved = false
    if (!on() || !has('tick_end') || client.state !== 'play') return
    send('tick_end', {})
    stats.tickEnds++
  }
  const sendInput = () => {
    if (!on() || !has('player_input') || client.state !== 'play') return
    const now = inputFlags((k) => bot.getControlState(k), screenOpen())
    if (sameFlags(now, lastInput)) return
    lastInput = now
    send('player_input', { inputs: now })
    stats.inputs++
  }
  /** One client tick: close the last one if it is still open, report the keys, and end after the movement packet. */
  const tick = () => {
    endTick()
    open = true
    sendInput()
    if (on() && bot.targetDigBlock && client.state === 'play') { send('arm_animation', { hand: 0 }); stats.digSwings++ }
    queueMicrotask(endTick)
  }
  bot.prependListener('physicsTick', tick)

  // --- mining: the pause between blocks ---------------------------------------------------------------------------
  let lastDigEnd = 0
  let lastDigQuick = true
  let digGen = 0
  if (typeof bot.dig === 'function') {
    const dig = bot.dig.bind(bot)
    const stop = typeof bot.stopDigging === 'function' ? bot.stopDigging.bind(bot) : null
    if (stop) bot.stopDigging = (...a) => { digGen++; return stop(...a) }
    bot.dig = async (...args) => {
      if (on() && !safe(opts.precise) && !lastDigQuick) {
        const wait = lastDigEnd + DIG_PAUSE_MS - Date.now()
        if (wait > 0) {
          const gen = digGen
          stats.digPauses++
          // The crosshair moves on during the pause, like anyone's with the button held down, not after it.
          const [block, force, face] = args
          const aim = force !== 'ignore' && block?.position?.offset && typeof bot.lookAt === 'function'
            ? block.position.offset(0.5 + (face?.x || 0) * 0.5, 0.5 + (face?.y || 0) * 0.5, 0.5 + (face?.z || 0) * 0.5)
            : null
          await Promise.all([sleep(wait), aim ? Promise.resolve(bot.lookAt(aim, force)).catch(() => {}) : null])
          if (gen !== digGen) throw new Error('Digging aborted')
        }
      }
      const t0 = Date.now()
      digSwingFree = true
      try {
        return await dig(...args)
      } finally {
        lastDigEnd = Date.now()
        lastDigQuick = lastDigEnd - t0 < 60 // broken at once: the game has no pause after those
      }
    }
  }

  // --- hits: only what the crosshair is on --------------------------------------------------------------------------
  if (typeof bot.attack === 'function') {
    const attack = bot.attack.bind(bot)
    bot.attack = (target, swing = true) => {
      if (on() && safe(opts.aimedHits) !== false && !safe(opts.precise) && target?.position && bot.entity?.position) {
        const e = bot.entity
        const eye = e.position.offset(0, Number.isFinite(e.eyeHeight) ? e.eyeHeight : 1.62, 0)
        const attr = e.attributes?.['minecraft:entity_interaction_range']?.value ?? e.attributes?.['minecraft:player.entity_interaction_range']?.value
        const reach = Math.max(3, Number.isFinite(attr) ? attr : 0) + (bot.game?.gameMode === 'creative' ? 2 : 0)
        if (!aimedAt(eye, e.yaw, e.pitch, target, reach)) {
          stats.misses++
          if (swing) bot.swingArm('right') // a click with nothing under the crosshair
          return false
        }
      }
      stats.hits++
      attack(target, swing)
      return true
    }
  }

  bot._vanilla = { stats, tick, endTick, sendInput, maySprint, screenOpen, usingItem: heldUse, aimedAt }
  return bot._vanilla
}

function safe (fn) { try { return typeof fn === 'function' ? fn() : undefined } catch { return undefined } }

module.exports = { installVanillaClient, aimedAt, inputFlags, DIG_PAUSE_MS, USE_SLOWDOWN }
