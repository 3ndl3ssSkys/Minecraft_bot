'use strict'

/**
 * skills.js — situational survival moves a good player just knows, done in code (fast, no model calls):
 *
 *   shelter     night without a bed: dig in two blocks, cover up, wait for morning, climb out (or sleep, with a bed)
 *   pillarUp    jump-place blocks under yourself (escape a crowd of zombies, reach something, get out of a hole)
 *   climbOut    out of a pit or hole: pillar up with blocks, or dig a staircase up without them
 *   bridge      walk across a gap placing blocks in front, crouched at the edge
 *   stripMine   down to the right depth for an ore (version-aware) by staircase, spiral staircase, 2x1 shaft or a
 *               hole straight down, then a tunnel, side branches, poke holes or a 1x1 crawl tunnel, with lava checks,
 *               mining ores it uncovers and lighting the way. Which pattern, and why: mining.js
 *   placeTorch  light up where you are (also a habit underground: see Brain.torchHabit)
 *
 * install() adds them to the ACTIONS registry with the helpers from actions.js (avoids a require cycle).
 */

const { Vec3 } = require('vec3')
const { ORE_WORTH, takesOre, FALLS } = require('./understand')

const solid = (b) => Boolean(b && b.boundingBox === 'block')
const open = (b) => Boolean(b && b.boundingBox === 'empty' && !/water|lava/.test(b.name))
const DANGER = /lava|water|bubble_column/
const BAD_LANDING = /lava|water|bubble_column|magma|fire|cactus|berry|wither_rose|powder_snow|cobweb|dripstone/
const CHEAP = ['cobblestone', 'dirt', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'deepslate', 'blackstone', 'sandstone', 'end_stone']
const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }
const ORES = /(_ore|ancient_debris)$/

/** Where each ore is most common: 1.18+ worlds (deepslate exists) vs older ones. */
const DEPTHS = {
  modern: { diamond: -59, redstone: -59, lapis: 0, gold: -16, iron: 16, copper: 48, coal: 96, emerald: 100, debris: 15, quartz: 40 },
  legacy: { diamond: 11, redstone: 11, lapis: 14, gold: 12, iron: 40, copper: 40, coal: 50, emerald: 20, debris: 15, quartz: 40 }
}
const NEEDS = { diamond: 'iron', redstone: 'iron', gold: 'iron', emerald: 'iron', lapis: 'stone', iron: 'stone', copper: 'stone', coal: 'wooden', debris: 'diamond', quartz: 'wooden', stone: 'wooden' }
/** What digging for plain stone leaves in the pockets. */
const STONE_ITEMS = /^(cobblestone|cobbled_deepslate|blackstone)$/

/**
 * How deep to go for an ore. Knowing the best level for each ore is knowledge (tier 2 and up); below that a player
 * just digs down a good way, which finds coal, iron and copper too, only slower. Stone is a few blocks under any
 * surface. An ore whose best level is above where it stands (coal high in the hills) is dug for below its feet.
 * @param {{ ore: string, best: number, startY: number, tier: number, floor: number }} o
 */
function mineDepth ({ ore, best, startY, tier = 7, floor = -59 }) {
  if (ore === 'stone') return Math.max(floor, startY - 14)
  let y = tier >= 2 ? best : Math.max(best, startY - 24)
  if (y > startY - 8) y = startY - 12
  return Math.max(floor, y)
}
/** Ores of the Nether (the rest are Overworld ores). Ancient debris: most around y 15, never touching air, blast-proof. */
const NETHER_ORES = new Set(['debris', 'quartz'])
const ORE_ALIAS = { ancient_debris: 'debris', netherite: 'debris', netherite_scrap: 'debris', nether_quartz: 'quartz' }
const { materialRank, MATERIAL_RANK } = require('./util')
const mining = require('./mining')
const habits = require('./habits')

function install (ACTIONS, h, SHORT = {}) {
  const { argNumber, argString, ActionError, sleep, gotoGoal, goals, placeAt, digWithAbort, equipToolFor, findInventoryItem, throwIfAborted } = h

  /** A cheap block to build with (cobble, dirt...), or null. */
  const buildingBlock = (bot) => {
    const items = bot.inventory.items()
    for (const n of CHEAP) { const i = items.find((x) => x.name === n); if (i) return i }
    return items.find((i) => { const b = bot.registry.blocksByName[i.name]; return b && b.boundingBox === 'block' && /stone|dirt|planks|deepslate|cobble/.test(i.name) }) || null
  }
  const blockCount = (bot) => bot.inventory.items().filter((i) => CHEAP.includes(i.name) || /_planks$/.test(i.name)).reduce((a, i) => a + i.count, 0)
  const pickTier = (bot) => Math.max(-1, ...bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name)).map((i) => materialRank(i.name)))

  /** Lava or water touching this cell (opening it would let it in). */
  const hazardAround = (bot, pos) => {
    for (const d of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const b = bot.blockAt(pos.offset(...d))
      if (b && DANGER.test(b.name)) return b.name
    }
    return null
  }

  /** Break the block at pos if there is one (best tool), refusing to open into lava or water. */
  const dig = async (ctx, pos, { check = true, aim = null } = {}) => {
    const { bot } = ctx
    const b = bot.blockAt(pos)
    if (!b || b.boundingBox === 'empty') return true
    if (/bedrock|barrier|end_portal_frame|reinforced/.test(b.name)) return false
    if (check && hazardAround(bot, pos)) return false
    // A bank of sand or gravel on top of it: a few blocks are dug as they come down, a whole hillside isn't. Straight
    // over its own head even three are too many.
    const load = loadOver(bot, pos)
    const me = bot.entity.position.floored()
    if (load > (pos.x === me.x && pos.z === me.z && pos.y > me.y ? 2 : 6)) return false
    // Feet down first: the game digs five times slower in the air, and a step down a staircase is a short fall.
    for (let i = 0; i < 24 && !bot.entity.onGround && !bot.entity.isInWater && bot.entity.velocity.y < 0; i++) await sleep(25)
    await equipToolFor(ctx, b).catch(() => {})
    try { await digWithAbort(ctx, b, null, aim) } catch (err) {
      if (err.code !== 'OUT_OF_REACH') throw err
      return false // the floor gave way or it was pushed: it is somewhere else now, and whatever digs goes on from there
    }
    return settle(ctx, pos)
  }

  /** How many blocks of sand or gravel stand on this cell, ready to come down when it opens. */
  const loadOver = (bot, pos) => {
    let n = 0
    while (n < 24 && FALLS.test(bot.blockAt(pos.offset(0, n + 1, 0))?.name || '')) n++
    return n
  }

  /**
   * What stood on the cell it just opened comes down into it: wait for it and dig that away too, until nothing more
   * falls. Walking in before that is how it was buried, and died, under a gravel bank. False when more comes down
   * than it cares to dig.
   */
  const settle = async (ctx, pos) => {
    const { bot } = ctx
    const coming = () => loadOver(bot, pos) > 0 || Object.values(bot.entities || {}).some((e) => e.name === 'falling_block' && Math.abs(e.position.x - pos.x - 0.5) < 0.6 && Math.abs(e.position.z - pos.z - 0.5) < 0.6 && e.position.y > pos.y - 0.5)
    if (!coming()) return true
    const end = Date.now() + 30000
    for (let quiet = 0; Date.now() < end && quiet < 3;) {
      throwIfAborted(ctx.signal)
      const own = bot.blockAt(bot.entity.position.offset(0, 1.62, 0)) // straight overhead: it lands on its own head
      const hit = [own, bot.blockAt(pos)].find((b) => b && FALLS.test(b.name))
      if (hit) {
        quiet = 0
        await equipToolFor(ctx, hit).catch(() => {})
        try { await digWithAbort(ctx, hit) } catch (err) { if (err.code === 'ABORTED') throw err; return false }
        continue
      }
      quiet = coming() ? 0 : quiet + 1
      await sleep(50)
    }
    return !FALLS.test(bot.blockAt(pos)?.name || '') && !coming()
  }

  /** Walk a short straight line to the centre of a cell (no pathfinding: it's right there). */
  const stepTo = async (ctx, cell, { sneak = false, ms = 1500 } = {}) => {
    const { bot } = ctx
    const target = cell.offset(0.5, 0, 0.5)
    const end = Date.now() + ms
    // It looks past the spot, along the way it walks: aimed at the spot itself, the last few steps would swing the
    // head round to a point under its own feet, and whatever it does next starts with turning back.
    const from = bot.entity.position.clone()
    const len = Math.hypot(target.x - from.x, target.z - from.z)
    const ux = len > 0.3 ? (target.x - from.x) / len : 0
    const uz = len > 0.3 ? (target.z - from.z) / len : 0
    try {
      bot.setControlState('sneak', sneak)
      while (Date.now() < end) {
        throwIfAborted(ctx.signal)
        const p = bot.entity.position
        if (Math.hypot(target.x - p.x, target.z - p.z) < 0.25) break
        // Off the line by more than a little (pushed, or it started beside it): aim at the spot until it is back on it.
        const side = Math.abs((p.x - from.x) * uz - (p.z - from.z) * ux)
        const ahead = len > 0.3 && side < 0.2 ? 2 : 0
        await bot.lookAt(new Vec3(target.x + ux * ahead, p.y + 1.6, target.z + uz * ahead), true)
        bot.setControlState('forward', true)
        bot.setControlState('jump', cell.y > Math.floor(p.y) + 0.5 && bot.entity.onGround)
        await sleep(50)
      }
    } finally {
      bot.setControlState('forward', false)
      bot.setControlState('jump', false)
      bot.setControlState('sneak', false)
    }
    await sleep(150)
  }

  /** One jump-and-place step. True if it got one block higher. */
  /**
   * Stand in the middle of its own cell (a short sneaked step, like a player lining up). A body that hangs over the
   * edge of its cell bumps its head on whatever is beside it two blocks up, and the jump is cut short.
   */
  const toCentre = async (bot, ms = 700) => {
    const c = bot.entity.position.floored().offset(0.5, 0, 0.5)
    const off = () => Math.max(Math.abs(c.x - bot.entity.position.x), Math.abs(c.z - bot.entity.position.z))
    if (off() <= 0.12) return true
    const end = Date.now() + ms
    try {
      while (off() > 0.12 && Date.now() < end) {
        bot._exactUntil = Date.now() + 300
        await bot.lookAt(new Vec3(c.x, bot.entity.position.y + 1.6, c.z), true)
        bot.setControlState('sneak', true)
        bot.setControlState('forward', true)
        await sleep(40)
      }
    } finally {
      bot.setControlState('forward', false)
      bot.setControlState('sneak', false)
    }
    return off() <= 0.2
  }

  const pillarStep = async (ctx, item) => {
    const { bot } = ctx
    const base = bot.entity.position.floored()
    if (solid(bot.blockAt(base.offset(0, 2, 0)))) return false // ceiling
    if (bot.entity.onGround) await toCentre(bot, 500)
    await bot.equip(item, 'hand')
    // A jump-and-place is one practised motion with a quarter-second window: the click can't wait for an eased turn.
    bot._exactUntil = Date.now() + 1500
    await bot.look(bot.entity.yaw, -Math.PI / 2, true)
    bot.setControlState('jump', true)
    const t0 = Date.now()
    // The jump only starts with the next physics tick: wait for it, or the block goes out while
    // the feet are still in the cell and the server refuses it.
    while (bot.entity.velocity.y <= 0 && Date.now() - t0 < 300) await sleep(10)
    // Place near the top of the jump, when the feet are well clear of the cell.
    while ((bot.entity.position.y < base.y + 1.15 && bot.entity.velocity.y > 0) && Date.now() - t0 < 900) await sleep(20)
    await Promise.race([bot.placeBlock(bot.blockAt(base.offset(0, -1, 0)), new Vec3(0, 1, 0)).catch(() => {}), sleep(700)]) // don't wait 5 s for a slow confirmation
    bot.setControlState('jump', false)
    const t1 = Date.now()
    while (!bot.entity.onGround && Date.now() - t1 < 900) await sleep(20)
    return solid(bot.blockAt(base)) && bot.entity.position.y >= base.y + 0.9
  }

  ACTIONS.pillarUp = {
    step: (ctx, item) => pillarStep(ctx, item),
    centre: (bot, ms) => toCentre(bot, ms),
    description: 'Jump and place blocks under yourself to go straight up (escape a crowd of zombies, reach something high, get out of a hole). Needs cheap blocks (cobblestone, dirt...).',
    params: { height: 'number, optional (default 3)' },
    async run (ctx, args) {
      const { bot } = ctx
      const n = Math.floor(argNumber(args, 'height', { min: 1, max: 30, def: 3 }))
      let up = 0
      try {
        for (; up < n; up++) {
          throwIfAborted(ctx.signal)
          const item = buildingBlock(bot)
          if (!item) break
          if (!await pillarStep(ctx, item)) break
        }
      } finally { bot.clearControlStates() }
      if (!up) throw new ActionError(buildingBlock(bot) ? 'BLOCKED' : 'MISSING_BLOCKS', buildingBlock(bot) ? 'Something is right above your head.' : 'You have no blocks to pillar with (cobblestone, dirt...).')
      return `Pillared up ${up} block${up > 1 ? 's' : ''}${up < n ? ` (stopped: ${buildingBlock(bot) ? 'something above' : 'out of blocks'})` : ''}.`
    }
  }

  /** Is there a way out at feet level next to us (2 open cells and ground under, not a big drop)? */
  const exitDir = (bot) => {
    const p = bot.entity.position.floored()
    for (const [name, [dx, dz]] of Object.entries(DIRS)) {
      const feet = bot.blockAt(p.offset(dx, 0, dz)); const head = bot.blockAt(p.offset(dx, 1, dz))
      if (open(feet) && open(head) && solid(bot.blockAt(p.offset(dx, -1, dz)))) return { name, dx, dz }
    }
    return null
  }

  ACTIONS.climbOut = {
    description: 'Get out of a pit, hole or ravine you are stuck in: pillars up when you have blocks, otherwise digs a staircase up.',
    params: { maxHeight: 'number, optional (default 16)' },
    async run (ctx, args) {
      const { bot } = ctx
      const max = Math.floor(argNumber(args, 'maxHeight', { min: 2, max: 64, def: 16 }))
      const startY = bot.entity.position.y
      try {
        for (let i = 0; i < max + 4; i++) {
          throwIfAborted(ctx.signal)
          // Out once we can walk off at some side, or see the sky with ground around us.
          const out = exitDir(bot)
          if (out && i > 0) { await stepTo(ctx, bot.entity.position.floored().offset(out.dx, 0, out.dz)); break }
          const item = buildingBlock(bot)
          if (item && await pillarStep(ctx, item)) continue
          // No blocks (or a ceiling): dig a step up in the most open direction.
          const p = bot.entity.position.floored()
          const [, [dx, dz]] = Object.entries(DIRS).sort(([, a], [, b]) =>
            Number(solid(bot.blockAt(p.offset(a[0], 1, a[1])))) - Number(solid(bot.blockAt(p.offset(b[0], 1, b[1])))))[0]
          if (!await dig(ctx, p.offset(0, 2, 0))) break
          if (!await dig(ctx, p.offset(dx, 1, dz))) break
          if (!await dig(ctx, p.offset(dx, 2, dz))) break
          if (!solid(bot.blockAt(p.offset(dx, 0, dz)))) {
            const fill = buildingBlock(bot)
            if (fill) await placeAt(ctx, p.offset(dx, 0, dz), fill, { clearSoft: false }).catch(() => {})
          }
          await stepTo(ctx, p.offset(dx, 1, dz))
        }
      } finally { bot.clearControlStates() }
      const gained = Math.round(bot.entity.position.y - startY)
      if (gained <= 0 && !exitDir(bot)) throw new ActionError('STILL_STUCK', 'Could not climb out (no blocks to pillar with and the walls would not dig).')
      return `Climbed out (${gained} blocks up).`
    }
  }

  ACTIONS.bridge = {
    description: 'Cross a gap by walking forward crouched and placing blocks in front of you (ravines, water, the void). Needs cheap blocks.',
    params: { direction: 'north|south|east|west', length: 'number, optional (default 8, max 32)' },
    async run (ctx, args) {
      const { bot } = ctx
      const dirName = argString(args, 'direction').toLowerCase()
      const d = DIRS[dirName]
      if (!d) throw new ActionError('INVALID_ARGS', 'direction must be north, south, east or west.')
      const len = Math.floor(argNumber(args, 'length', { min: 1, max: 32, def: 8 }))
      let walked = 0
      let placed = 0
      try {
        for (; walked < len; walked++) {
          throwIfAborted(ctx.signal)
          const p = bot.entity.position.floored()
          const next = p.offset(d[0], 0, d[1])
          if (solid(bot.blockAt(next)) || solid(bot.blockAt(next.offset(0, 1, 0)))) break // a wall: the gap is crossed
          if (!solid(bot.blockAt(next.offset(0, -1, 0)))) {
            const item = buildingBlock(bot)
            if (!item) break
            await bot.equip(item, 'hand')
            // Crouch to the edge, look back down at the block we stand on, place against its far side.
            bot.setControlState('sneak', true)
            bot.setControlState('forward', true)
            await sleep(450)
            bot.setControlState('forward', false)
            const under = bot.blockAt(p.offset(0, -1, 0))
            await bot.lookAt(under.position.offset(0.5 + d[0] * 0.5, 0.5, 0.5 + d[1] * 0.5), true)
            await Promise.race([bot.placeBlock(under, new Vec3(d[0], 0, d[1])).catch(() => {}), sleep(700)]) // checked next
            if (!solid(bot.blockAt(next.offset(0, -1, 0)))) break
            placed++
          }
          await stepTo(ctx, next, { sneak: true })
        }
      } finally { bot.clearControlStates() }
      if (!walked) throw new ActionError(buildingBlock(bot) ? 'BLOCKED' : 'MISSING_BLOCKS', buildingBlock(bot) ? 'Could not start the bridge here.' : 'No blocks to bridge with.')
      return `Bridged ${walked} blocks ${dirName} (${placed} placed).`
    }
  }

  /** Put a torch next to us (floor or wall). */
  const torchHere = async (ctx) => {
    const { bot } = ctx
    const torch = findInventoryItem(bot, 'torch')
    if (!torch) return false
    const p = bot.entity.position.floored()
    // Beside it first (the floor of the tunnel, the step behind): a torch into the cell its own head is in means
    // stepping out of the way to put it there.
    for (const [dx, dz] of [...Object.values(DIRS), [0, 0]]) {
      for (const dy of [0, 1]) {
        const cell = p.offset(dx, dy, dz)
        if (dx === 0 && dz === 0 && dy === 0) continue // not where our feet are
        if (!open(bot.blockAt(cell))) continue
        if (!solid(bot.blockAt(cell.offset(0, -1, 0))) && !Object.values(DIRS).some(([ax, az]) => solid(bot.blockAt(cell.offset(ax, 0, az))))) continue
        try { await placeAt(ctx, cell, torch, { clearSoft: false }); return true } catch { /* next spot */ }
      }
    }
    return false
  }

  ACTIONS.placeTorch = {
    description: 'Light up the spot you are in with a torch (stops monsters spawning here).',
    params: {},
    async run (ctx) {
      if (!findInventoryItem(ctx.bot, 'torch')) throw new ActionError('MISSING_ITEM', 'No torches. obtainItem torch (coal or charcoal + a stick).')
      if (!await torchHere(ctx)) throw new ActionError('NO_SPACE', 'Nowhere to put a torch right here.')
      return 'Placed a torch.'
    }
  }

  ACTIONS.shelter = {
    description: 'Get through the night safely without a bed: dig in two blocks, cover your head, wait for morning, then climb out. ' +
      'With a bed (carried or nearby) it sleeps instead.',
    params: { maxMinutes: 'number, optional (default 8)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const maxMin = argNumber(args, 'maxMinutes', { min: 1, max: 12, def: 8 })
      const night = () => { const t = bot.time?.timeOfDay ?? 6000; return t > 12500 && t < 23300 }
      const hasBed = bot.inventory.items().some((i) => /_bed$/.test(i.name)) || bot.findBlock({ matching: (b) => bot.isABed(b), maxDistance: 24 })
      if (hasBed && night()) return ACTIONS.sleepInBed.run(ctx, {})
      const cover = buildingBlock(bot)
      if (!cover) throw new ActionError('MISSING_BLOCKS', 'Need at least one block (dirt, cobblestone...) to cover the hole.')
      const p = bot.entity.position.floored()
      for (const dy of [-1, -2]) {
        const b = bot.blockAt(p.offset(0, dy, 0))
        if (!b || b.boundingBox !== 'block' || hazardAround(bot, p.offset(0, dy, 0))) throw new ActionError('BAD_SPOT', 'Can\'t dig in here (not solid ground, or water/lava close). Try another spot.')
      }
      if (!solid(bot.blockAt(p.offset(0, -3, 0)))) throw new ActionError('BAD_SPOT', 'There\'s a cave right below; dig in somewhere else.')
      await dig(ctx, p.offset(0, -1, 0))
      await sleep(400)
      await dig(ctx, p.offset(0, -2, 0))
      const t0 = Date.now()
      while (bot.entity.position.y > p.y - 1.9 && Date.now() - t0 < 2000) await sleep(50)
      await placeAt(ctx, p, buildingBlock(bot) || cover, { clearSoft: false }).catch(() => {})
      if (findInventoryItem(bot, 'torch')) await torchHere(ctx).catch(() => {})
      ctx.memory?.addEvent('shelter', 'You dug in for the night and covered your head.')
      // Wait for morning (eat when hungry; any interruption ends it).
      const end = Date.now() + maxMin * 60000
      while (night() && Date.now() < end) {
        throwIfAborted(signal)
        await sleep(2000)
      }
      // Morning: open up and climb out.
      await dig(ctx, p).catch(() => {})
      await ACTIONS.climbOut.run(ctx, { maxHeight: 4 }).catch(() => {})
      return night() ? 'Sheltered for a while (still night).' : 'Sheltered until morning and climbed back out.'
    }
  }

  /** What a dig for each ore leaves in the pockets. */
  const GAINS = {
    iron: /^(raw_iron|iron_ore|deepslate_iron_ore)$/, gold: /^(raw_gold|gold_ore|deepslate_gold_ore|nether_gold_ore|gold_nugget)$/, copper: /^(raw_copper|copper_ore)$/,
    coal: /^coal$/, diamond: /^diamond$/, redstone: /^redstone$/, lapis: /^lapis_lazuli$/, emerald: /^emerald$/, debris: /^ancient_debris$/, quartz: /^quartz$/
  }

  /** A short sneaked walk to an exact spot beside it (the line between two blocks, for the 2x1 shaft). */
  const toPoint = async (bot, x, z, { tol = 0.1, ms = 900 } = {}) => {
    const off = () => Math.hypot(x - bot.entity.position.x, z - bot.entity.position.z)
    const end = Date.now() + ms
    try {
      while (off() > tol && Date.now() < end) {
        bot._exactUntil = Date.now() + 300
        await bot.lookAt(new Vec3(x, bot.entity.position.y + 1.6, z), true)
        bot.setControlState('sneak', true)
        bot.setControlState('forward', true)
        await sleep(40)
      }
    } finally {
      bot.setControlState('forward', false)
      bot.setControlState('sneak', false)
    }
    return off() <= tol + 0.08
  }

  /** Wait until it has dropped to this height (or below) and landed. */
  const landed = async (bot, y, ms = 1500) => {
    const end = Date.now() + ms
    while (Date.now() < end && !(bot.entity.onGround && bot.entity.position.y <= y + 0.1)) await sleep(25)
    return bot.entity.onGround && bot.entity.position.y <= y + 0.1
  }

  /** No floor under this step, but one within a drop that does no harm (three from where it stands), and safe to land on. */
  const landingUnder = (bot, step) => {
    for (let k = 1; k <= 2; k++) {
      const gap = bot.blockAt(step.offset(0, -k, 0))
      if (!open(gap) || BAD_LANDING.test(gap.name)) return false
      const floor = bot.blockAt(step.offset(0, -k - 1, 0))
      if (solid(floor)) return !BAD_LANDING.test(floor.name) && !hazardAround(bot, step.offset(0, -k, 0))
    }
    return false
  }

  /** Ores showing around it (a face in the open, within reach, no lava or water on them): dig them. */
  const takeOres = async (ctx, found, { wanted = null, slack = 1 } = {}) => {
    const { bot } = ctx
    const inv = {}
    for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count
    const takes = (name) => takesOre(name, { inv, pickRank: pickTier(bot), tier: ctx.intel?.level?.('knowledge') ?? 7, wanted: Boolean(wanted?.test(name)), slack })
    const here = bot.entity.position.floored()
    const seen = bot.findBlocks({ matching: (b) => ORES.test(b.name), maxDistance: 4, count: 6 })
      .map((pos) => bot.blockAt(pos))
      .filter((b) => b && [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some((d) => open(bot.blockAt(b.position.offset(...d))))) // only ores it can see
    let n = 0
    for (const b of seen) {
      if (b.position.distanceTo(here) > 4.5 || !takes(b.name) || hazardAround(bot, b.position)) continue
      try {
        if (await dig(ctx, b.position)) {
          found[b.name] = (found[b.name] || 0) + 1; n++
          const gives = ORE_WORTH.find(([re]) => re.test(b.name))?.[1]
          if (gives) inv[gives] = (inv[gives] || 0) + 1 // still on its way to the pockets
        }
      } catch (err) { if (err.code === 'ABORTED') throw err }
    }
    return n
  }

  /**
   * One level of the 2x1 shaft. It stands on the line between its own column and the next one over, digs the block
   * under one half, looks at what that uncovered, then digs the other and drops one block. False when something
   * under it says stop (lava, water, a drop, bedrock): the staircase takes over from there.
   */
  const SHAFT_LEAN = 0.15
  const shaftLevel = async (ctx, dx, dz, st) => {
    const { bot } = ctx
    const A = bot.entity.position.floored()
    const B = A.offset(dx, 0, dz)
    // Room for the body in both columns (the first level opens the second one; later a slip into one half is mended).
    for (const c of [B, B.offset(0, 1, 0), A.offset(0, 1, 0)]) {
      if (solid(bot.blockAt(c))) { if (!await dig(ctx, c)) return false; st.dug++ }
    }
    if (!solid(bot.blockAt(B.offset(0, -1, 0))) || !solid(bot.blockAt(A.offset(0, -1, 0)))) return false // not a floor to start from
    // On the line, so each half of the body has its own block under it. Without that this is just digging the
    // block it stands on. A little to this side of it, facing the other: this block is then straight down and the
    // other one just ahead, and the crosshair goes a few degrees between them instead of half a turn each time.
    const at = 0.5 - SHAFT_LEAN
    if (!await toPoint(bot, A.x + 0.5 + dx * at, A.z + 0.5 + dz * at)) { st.why = 'could not line up between the two blocks'; return false }
    const a = A.offset(0, -1, 0)
    const b = B.offset(0, -1, 0)
    // A point on the top of the block, `d` past the line between the two.
    const top = (d) => new Vec3(A.x + 0.5 + dx * (0.5 + d) + (dx ? 0 : bot.entity.position.x - A.x - 0.5), A.y, A.z + 0.5 + dz * (0.5 + d) + (dz ? 0 : bot.entity.position.z - A.z - 0.5))
    bot.setControlState('sneak', true) // a held shift keeps the feet on the half that is still there
    try {
      if (!await dig(ctx, a, { aim: top(-0.06) })) { if (bot.entity.position.y < A.y - 1.5) st.why = 'fell into a cave'; return false }
      st.dug++
      await sleep(120)
      if (bot.entity.position.y < A.y - 0.5) return true // slipped into the half it opened: the next level mends the shaft
      // What was under it: this is the whole point of the second block.
      const under = bot.blockAt(a.offset(0, -1, 0))
      if (!solid(under) || DANGER.test(under.name)) { st.why = open(under) ? 'a cave under the shaft' : 'water or lava under the shaft'; return false }
      if (!await dig(ctx, b, { aim: top(0.3) })) { if (bot.entity.position.y < A.y - 1.5) st.why = 'fell into a cave'; return false }
      st.dug++
    } finally { bot.setControlState('sneak', false) }
    return landed(bot, A.y - 1)
  }

  /** One level of digging the block it stands on. What it lands on is what it lands on. */
  const straightLevel = async (ctx, st) => {
    const { bot } = ctx
    await toCentre(bot, 500)
    const p = bot.entity.position.floored()
    if (!await dig(ctx, p.offset(0, -1, 0))) return false
    st.dug++
    const y0 = bot.entity.position.y
    await landed(bot, p.y - 1, 3000)
    if (y0 - bot.entity.position.y > 1.6) { st.why = `fell ${Math.round(y0 - bot.entity.position.y)} blocks into a cave`; return false }
    return true
  }

  /**
   * Into a crawl, the way players do it: a trapdoor on the lower half of the block at head height one step ahead,
   * opened, stepped under and closed. True once the body is crawling (pose.js). The trapdoor stays where it is.
   */
  const enterCrawl = async (ctx, dx, dz) => {
    const { bot } = ctx
    if (bot._pose?.crawling?.()) return true
    if (!bot._pose) return false
    const item = bot.inventory.items().find((i) => /_trapdoor$/.test(i.name) && !/^iron_/.test(i.name))
    if (!item) return false
    const p = bot.entity.position.floored()
    const f = p.offset(dx, 0, dz)
    const t = f.offset(0, 1, 0)
    for (const c of [t, f]) if (!await dig(ctx, c)) return false
    const wall = bot.blockAt(t.offset(dx, 0, dz))
    if (!solid(wall) || !solid(bot.blockAt(f.offset(0, -1, 0)))) return false
    await toCentre(bot, 500)
    await bot.equip(item, 'hand')
    bot._exactUntil = Date.now() + 1500
    await bot.lookAt(wall.position.offset(0.5 - dx * 0.5, 0.2, 0.5 - dz * 0.5), true)
    // The lower half of the face: that is what makes it close down onto the head and not up against the roof.
    await Promise.race([bot._genericPlace(wall, new Vec3(-dx, 0, -dz), { delta: new Vec3(0.5 - dx * 0.5, 0.2, 0.5 - dz * 0.5), forceLook: 'ignore' }).catch(() => {}), sleep(900)])
    await sleep(150)
    const door = () => bot.blockAt(t)
    const props = () => { try { return door()?.getProperties?.() || {} } catch { return {} } }
    const takeBack = async () => { if (/_trapdoor$/.test(door()?.name || '')) await dig(ctx, t, { check: false }).catch(() => {}) }
    if (!/_trapdoor$/.test(door()?.name || '') || props().half !== 'bottom') { await takeBack(); return false }
    const click = async (wantOpen) => {
      for (let i = 0; i < 2 && String(props().open) !== String(wantOpen); i++) {
        bot._exactUntil = Date.now() + 600
        await bot.lookAt(t.offset(0.5, 0.1, 0.5), true)
        await Promise.race([bot.activateBlock(door()).catch(() => {}), sleep(700)])
        await sleep(200)
      }
      return String(props().open) === String(wantOpen)
    }
    if (!await click(true)) { await takeBack(); return false }
    await stepTo(ctx, f, { ms: 1500 })
    if (!await click(false)) { await takeBack(); return false }
    const end = Date.now() + 1000
    while (Date.now() < end && !bot._pose.crawling()) await sleep(50)
    if (!bot._pose.crawling()) { await takeBack(); return false }
    return true
  }

  /** Crawl a block along a 1x1 tunnel (no jump, eyes low). */
  const crawlTo = async (ctx, cell, ms = 2600) => {
    const { bot } = ctx
    const target = cell.offset(0.5, 0, 0.5)
    const end = Date.now() + ms
    try {
      while (Date.now() < end) {
        throwIfAborted(ctx.signal)
        const p = bot.entity.position
        if (Math.hypot(target.x - p.x, target.z - p.z) < 0.25) break
        await bot.lookAt(new Vec3(target.x, p.y + 0.4, target.z), true)
        bot.setControlState('forward', true)
        await sleep(50)
      }
    } finally { bot.setControlState('forward', false) }
    return Math.hypot(target.x - bot.entity.position.x, target.z - bot.entity.position.z) < 0.4
  }

  const DIG_MINUTES = { min: 0.5, max: 10, def: 3 }
  ACTIONS.stripMine = {
    maxMs: (args) => argNumber(args, 'minutes', DIG_MINUTES) * 60000 + 60000, // and a minute for the last tunnel and picking up
    description: 'Mine for an ore the way players do. It gets down to the best depth for the ore (this world version) and works that level, ' +
      'checking for lava, taking the ores it uncovers and placing torches. It picks how by itself from what it knows and carries ' +
      '(staircase, spiral staircase, 2x1 shaft; then a tunnel, side branches, poke holes or a 1x1 crawl tunnel) and says why. ' +
      'With count it stops as soon as it has that many. Call again to keep going.',
    params: {
      ore: 'diamond|iron|gold|redstone|lapis|copper|coal|emerald, or stone (digs down a few blocks for cobblestone), or in the Nether: debris (ancient debris, y 15, diamond pickaxe)|quartz|gold (default diamond)',
      minutes: 'number, optional (default 3)',
      count: 'number, optional: stop once it has gained this many of the ore (for stone: cobblestone, default 8)',
      way: 'optional, how to get down: staircase|spiral|shaft|straight (default: its own choice)',
      layout: 'optional, how to work the level: tunnel|branch|poke|crawl (default: its own choice)'
    },
    async run (ctx, args) {
      const { bot } = ctx
      const named = (args.ore ? argString(args, 'ore') : 'diamond').toLowerCase().trim().replace(/\s+/g, '_').replace(/_ore$|^deepslate_/, '')
      const ore = ORE_ALIAS[named] || named
      if (!NEEDS[ore]) throw new ActionError('INVALID_ARGS', `Unknown ore "${ore}". Use one of: ${Object.keys(NEEDS).join(', ')}.`)
      const inNether = /nether/.test(String(bot.game?.dimension || ''))
      if (NETHER_ORES.has(ore) !== inNether && (NETHER_ORES.has(ore) || ore !== 'gold')) {
        throw new ActionError('WRONG_PLACE', NETHER_ORES.has(ore) ? `${ore === 'debris' ? 'Ancient debris' : 'Quartz'} is only in the Nether (enterPortal).` : `There is no ${ore} ore in the Nether (only quartz, nether gold and ancient debris).`)
      }
      const need = MATERIAL_RANK[NEEDS[ore]] ?? 0
      if (pickTier(bot) < need) throw new ActionError('NO_SUITABLE_TOOL', `${ore} needs at least a ${NEEDS[ore]} pickaxe (obtainItem ${NEEDS[ore]}_pickaxe).`)
      const modern = Boolean(bot.registry.blocksByName.deepslate)
      const minutes = argNumber(args, 'minutes', DIG_MINUTES)
      const end = Date.now() + minutes * 60000
      const tier = ctx.intel?.level?.('knowledge') ?? 7
      const asked = { way: mining.WAYS[String(args.way || '').toLowerCase()] ? String(args.way).toLowerCase() : null, layout: mining.LAYOUTS[String(args.layout || '').toLowerCase()] ? String(args.layout).toLowerCase() : null }
      // Keep the heading between calls.
      const memo = bot._stripMine || (bot._stripMine = { dir: Object.values(DIRS)[Math.floor(Math.random() * 4)] })
      // Where this dig started (kept for a quarter of an hour of the same ore): the depth is worked out from there.
      const key = `${ore}|${asked.way || ''}|${asked.layout || ''}`
      const fresh = memo.key !== key || Date.now() - (memo.at || 0) > 15 * 60000
      if (fresh) Object.assign(memo, { startY: Math.floor(bot.entity.position.y), plan: null, noDrop: false, along: 0, stairs: 0, told: false })
      memo.ore = ore
      memo.key = key
      memo.at = Date.now()
      const best = inNether && ore === 'gold' ? 40 : ore === 'stone' ? 0 : DEPTHS[modern ? 'modern' : 'legacy'][ore]
      const targetY = inNether ? best : mineDepth({ ore, best, startY: memo.startY, tier, floor: modern ? -59 : 5 })
      // What it came for: stone until it has the cobblestone, an ore until it has gained `count` (when one is given).
      const held = (re) => bot.inventory.items().filter((i) => re.test(i.name)).reduce((a, i) => a + i.count, 0)
      const stoneHeld = () => held(STONE_ITEMS)
      const stoneCount = Math.floor(argNumber(args, 'count', { min: 1, max: 64, def: 8 }))
      const stoneWanted = ore === 'stone' ? stoneHeld() + stoneCount : Infinity
      const oreHeld = () => (GAINS[ore] ? held(GAINS[ore]) : 0)
      const oreWanted = ore !== 'stone' && args.count != null && args.count !== '' ? oreHeld() + stoneCount : Infinity
      const enough = () => stoneHeld() >= stoneWanted || oreHeld() >= oreWanted
      // How: its own choice from what it knows and carries (mining.js), unless it was told.
      if (!memo.plan) {
        const home = ctx.places?.home
        const here = bot.entity.position
        memo.plan = mining.choose({
          tier, learned: ctx.places?.tricks, ore, minutes, nether: inNether,
          depth: Math.max(0, Math.floor(here.y) - targetY), wantWay: asked.way, wantLayout: asked.layout,
          homeNear: home && (!home.dim || home.dim === ctx.dimension?.()) ? Math.hypot(home.x - here.x, home.z - here.z) : null,
          blocks: blockCount(bot), rnd: Math.random(), loaded: bot.inventory.emptySlotCount() <= 4,
          trapdoor: bot.inventory.items().some((i) => /_trapdoor$/.test(i.name) && !/^iron_/.test(i.name)),
          canCrawl: Boolean(bot._pose?.can()),
          careful: Boolean(ctx.careful?.())
        })
      }
      const plan = memo.plan
      let [dx, dz] = memo.dir
      const st = { dug: 0, why: '' }
      let torches = 0; let turns = 0
      const startedAt = Math.floor(bot.entity.position.y)
      const found = {}
      const notes = []
      const turn = () => { [dx, dz] = [-dz, dx]; memo.dir = [dx, dz]; turns++ }
      // Its pickaxe is nearly through and it carries what a new one takes: that comes first (the tool chore makes it),
      // or it is down here with a wooden one that takes no ore.
      let worn = false
      const table = bot.registry.blocksByName.crafting_table?.id
      const wornOut = () => {
        if (worn || Date.now() - (memo.wornAt || 0) < 300000) return worn
        const items = bot.inventory.items()
        const inv = {}
        for (const i of items) inv[i.name] = (inv[i.name] || 0) + i.count
        const near = (n) => habits.makeable(n, inv, { table: Boolean(!inv.crafting_table && table !== undefined && bot.findBlock({ matching: table, maxDistance: 4 })) })
        if (!habits.toolStep(items.filter((i) => /_pickaxe$/.test(i.name)), near, ctx.intel?.level?.('survival') ?? 7)) return false
        memo.wornAt = Date.now()
        notes.push('stopped to make a new pickaxe: this one is nearly worn out')
        return (worn = true)
      }
      const going = () => Date.now() < end && turns < 6 && !enough() && !wornOut()
      const light = async () => {
        const lit = bot.blockAt(bot.entity.position.floored().offset(0, 1, 0))?.light
        if ((st.dug % 16 === 0 || (Number.isFinite(lit) && lit < 4)) && findInventoryItem(bot, 'torch') && !bot.findBlock({ matching: (b) => /torch/.test(b.name), maxDistance: 7 })) {
          if (await torchHere(ctx).catch(() => false)) torches++
        }
      }
      // What is worth walking over to: not the cobblestone lying in a poke hole.
      const rubble = (e) => { try { return STONE_ITEMS.test(bot.registry.items[e.getDroppedItem()?.type]?.name || '') || /^(stone|deepslate|netherrack|tuff|andesite|diorite|granite|dirt|gravel)$/.test(bot.registry.items[e.getDroppedItem()?.type]?.name || '') } catch { return false } }
      const worth = (e) => ore === 'stone' || plan.layout === 'tunnel' || plan.layout === 'branch' || !rubble(e)
      /** After every step: ores showing in the walls, and when it is counting, the pieces they dropped. */
      const look = async ({ pickUp = true } = {}) => {
        const n = await takeOres(ctx, found, { wanted: ore === 'stone' ? null : new RegExp(ore), slack: Number.isFinite(oreWanted) ? 0.5 : 2 })
        if (n && pickUp && (Number.isFinite(oreWanted) || plan.layout === 'poke') && h.collectNearbyDrops) await h.collectNearbyDrops(ctx, bot.entity.position, 5, 3000, worth).catch((err) => { if (err.code === 'ABORTED') throw err })
        else if (n) await sleep(300)
        return n
      }
      /** A 2-high side tunnel off the corridor, and back. */
      const sideTunnel = async (from, sx, sz, len) => {
        let at = from
        for (let i = 1; i <= len && going(); i++) {
          throwIfAborted(ctx.signal)
          const c = from.offset(sx * i, 0, sz * i)
          let ok = true
          for (const cell of [c.offset(0, 1, 0), c]) { if (!await dig(ctx, cell)) { ok = false; break } st.dug++ }
          const floor = bot.blockAt(c.offset(0, -1, 0))
          if (!ok || !solid(floor) || DANGER.test(floor.name)) break
          await stepTo(ctx, c)
          at = c
          await light()
          await look()
        }
        if (at !== from || bot.entity.position.floored().distanceTo(from) > 0.5) {
          await gotoGoal(ctx, new goals.GoalBlock(from.x, from.y, from.z), { timeoutMs: 10000, stuckMs: 3000, label: 'back to the corridor' }).catch((err) => { if (err.code === 'ABORTED') throw err })
        }
      }
      /** One row of blocks at head height, as far into the wall as the arm reaches. */
      const pokeHole = async (from, sx, sz) => {
        for (let i = 1; i <= 4 && going(); i++) {
          throwIfAborted(ctx.signal)
          const c = from.offset(sx * i, 1, sz * i)
          if (open(bot.blockAt(c))) continue
          if (!await dig(ctx, c)) break
          st.dug++
        }
        await look()
      }
      try {
        while (going()) {
          throwIfAborted(ctx.signal)
          const p = bot.entity.position.floored()
          const down = p.y > targetY + 1
          const up = p.y < targetY - 3
          const crawling = Boolean(bot._pose?.crawling?.())

          // --- straight down, one way or the other -----------------------------------------------------------
          // Past whatever stopped the shaft, a few stairs further down: back to the quicker way.
          if (memo.noDrop && plan.way === 'shaft' && memo.stopY - p.y >= 5 && (memo.stops || 0) < 6) memo.noDrop = false
          if (down && !crawling && !memo.noDrop && (plan.way === 'shaft' || plan.way === 'straight')) {
            const ok = plan.way === 'shaft' ? await shaftLevel(ctx, dx, dz, st) : await straightLevel(ctx, st)
            if (!ok) {
              memo.noDrop = true
              memo.stopY = Math.floor(bot.entity.position.y); memo.stops = (memo.stops || 0) + 1
              if (memo.stops <= 2) notes.push(`${st.why || 'something under it'} at y ${memo.stopY}: stairs ${plan.way === 'shaft' ? 'past it' : 'from there'}`)
              st.why = null
            }
            await look({ pickUp: false })
            continue
          }

          // --- a 1x1 tunnel on its belly -----------------------------------------------------------------------
          if (!down && !up && plan.layout === 'crawl' && !crawling) {
            if (!await enterCrawl(ctx, dx, dz)) {
              plan.layout = mining.chooseLayout({ tier, learned: ctx.places?.tricks, ore, minutes, canCrawl: false }).layout
              plan.gap = mining.spacing(plan.layout, tier)
              notes.push(`could not get into a crawl here: ${mining.LAYOUTS[plan.layout].label} instead`)
            }
            continue
          }
          if (crawling) {
            const next = p.offset(dx, 0, dz)
            const floor = bot.blockAt(next.offset(0, -1, 0))
            if (!await dig(ctx, next) || !solid(floor) || DANGER.test(floor.name)) { turn(); continue }
            st.dug++
            if (!await crawlTo(ctx, next)) { turn(); continue }
            await look({ pickUp: false })
            continue
          }

          // --- stairs down or up, or the corridor along the level --------------------------------------------
          const next = p.offset(dx, down ? -1 : up ? 1 : 0, dz)
          const cells = down ? [p.offset(dx, 1, dz), p.offset(dx, 0, dz), next] : up ? [p.offset(0, 2, 0), next.offset(0, 1, 0), next] : [next.offset(0, 1, 0), next]
          let ok = true
          for (const c of cells) { const was = solid(bot.blockAt(c)); if (!await dig(ctx, c)) { ok = false; break } if (was) st.dug++ }
          // A cave right under the next step with a floor it can see: down with a hop, as anyone would. No harm in three.
          if (ok && down && landingUnder(bot, next)) {
            await stepTo(ctx, next)
            await landed(bot, next.y - 1)
            if (bot.entity.position.y < p.y - 0.5) { await light(); await look(); continue }
          }
          if (ok && !DANGER.test(bot.blockAt(next.offset(0, -1, 0))?.name || '') && !solid(bot.blockAt(next.offset(0, -1, 0)))) memo.holes = (memo.holes || 0) + 1 // nothing to stand on there: a drop, not a liquid
          if (!ok || !solid(bot.blockAt(next.offset(0, -1, 0))) || DANGER.test(bot.blockAt(next.offset(0, -1, 0))?.name || '')) {
            // Lava/water ahead, bedrock, or a hole: don't go there.
            turn(); continue
          }
          await stepTo(ctx, next)
          await light()
          await look()
          if (down && plan.way === 'spiral' && ++memo.stairs % 2 === 0) { [dx, dz] = [-dz, dx]; memo.dir = [dx, dz] } // two steps, turn: around a pillar
          if (!down && !up && (plan.layout === 'branch' || plan.layout === 'poke') && ++memo.along % (plan.gap + 1) === 0) {
            const from = bot.entity.position.floored()
            for (const [sx, sz] of [[-dz, dx], [dz, -dx]]) {
              if (!going()) break
              if (plan.layout === 'branch') await sideTunnel(from, sx, sz, tier >= 4 ? 12 : 8)
              else await pokeHole(from, sx, sz)
            }
          }
        }
        // Done with what it came for while on its belly: open the block above and stand up.
        if (bot._pose?.crawling?.() && enough()) await dig(ctx, bot.entity.position.floored().offset(0, 1, 0)).catch(() => {})
      } finally { bot.clearControlStates() }
      // What it dropped around it. Not from a crawl: the pieces lie in the tunnel it crawls through anyway.
      if (h.collectNearbyDrops && !bot._pose?.crawling?.()) await h.collectNearbyDrops(ctx, bot.entity.position, 6, 6000, worth).catch(() => {})
      const dug = st.dug
      const y = Math.floor(bot.entity.position.y)
      // How it dug and why: said once per dig (the next calls just carry on).
      const how = memo.told ? '' : ` How: ${mining.describe(plan, { depth: startedAt - targetY })}.`
      memo.told = true
      if (plan.unknown) notes.push(`you don't know how to do a "${plan.unknown}"${plan.missing ? ` (${plan.missing})` : ''}`)
      const back = y < memo.startY - 3
        ? (plan.way === 'shaft' || plan.way === 'straight') && !memo.stops ? ' The way back up is the shaft: pillarUp or climbOut.' : memo.stops && plan.way === 'shaft' ? ' The way back up is the way you came: pillarUp in the shafts, stairs between them.' : ' The way back up is the staircase behind you.'
        : ''
      const noteText = notes.length ? ` (${notes.join('; ')})` : ''
      if (ore === 'stone') {
        const got = stoneHeld() - (stoneWanted - stoneCount)
        if (got <= 0) throw new ActionError('NOT_FOUND', `${dug ? `Dug ${dug} blocks and still no stone` : 'Could not start digging down here'}${turns >= 6 ? (memo.holes >= turns / 2 ? ' (a drop on every side)' : ' (water or lava in the way)') : ''}. Try another spot.`)
        return `Dug down to stone (y ${y}): ${got} cobblestone.${back}${noteText}`
      }
      const oreText = Object.entries(found).map(([n, c]) => `${c} ${n}`).join(', ') || 'no ores yet'
      const gained = Number.isFinite(oreWanted) ? `; ${enough() ? 'you have what you came for' : `${Math.max(0, oreWanted - oreHeld())} more to find`}` : ''
      return `Mined for ${ore} at y ${y} (best around y ${targetY}): dug ${dug} blocks, ${oreText}${gained}${torches ? `, placed ${torches} torches` : ''}${turns >= 6 ? (memo.holes >= turns / 2 ? '; open drops all around, try somewhere else' : '; kept hitting lava or water, try somewhere else') : ''}.${how}${back}${noteText}`
    }
  }

  ACTIONS.pickUpBlock = {
    description: 'Break a block you placed yourself (crafting table, furnace, bed...) and pick it up to take it with you. ' +
      'Without x,y,z: the nearest one of blockType you put down.',
    params: { blockType: 'string, optional, e.g. "crafting_table"', x: 'number, optional', y: 'number, optional', z: 'number, optional' },
    async run (ctx, args) {
      const { bot } = ctx
      let pos = [args.x, args.y, args.z].every((n) => Number.isFinite(Number(n))) ? new Vec3(Number(args.x), Number(args.y), Number(args.z)).floored() : null
      const want = args.blockType ? String(args.blockType).toLowerCase().replace(/\s+/g, '_') : null
      if (!pos) {
        const mine = (ctx.places?.placed || []).filter((p) => p.dim === ctx.dimension?.() && (!want || p.name === want))
          .map((p) => new Vec3(p.x, p.y, p.z)).filter((p) => bot.blockAt(p) && bot.blockAt(p).name !== 'air')
          .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))
        pos = mine[0] || null
        if (!pos && want && bot.registry.blocksByName[want]) pos = bot.findBlock({ matching: bot.registry.blocksByName[want].id, maxDistance: 8 })?.position || null
      }
      if (!pos) throw new ActionError('NOT_FOUND', `No ${want ? want.replace(/_/g, ' ') : 'block'} of yours around to pick up.`)
      const block = bot.blockAt(pos)
      if (!block || block.boundingBox === 'empty' && !/_bed$|torch/.test(block.name)) { ctx.places?.forget(pos, ctx.dimension?.()); throw new ActionError('NOT_FOUND', 'It is not there any more.') }
      const name = block.name
      const before = bot.inventory.items().filter((i) => i.name === name || (/_bed$/.test(name) && i.name === name)).reduce((a, i) => a + i.count, 0)
      if (bot.entity.position.distanceTo(pos.offset(0.5, 0.5, 0.5)) > 4) {
        await gotoGoal(ctx, new goals.GoalNear(pos.x, pos.y, pos.z, 2), { timeoutMs: 20000, label: name })
      }
      await equipToolFor(ctx, block).catch(() => {})
      await digWithAbort(ctx, bot.blockAt(pos))
      ctx.places?.forget(pos, ctx.dimension?.())
      const have = () => bot.inventory.items().filter((i) => i.name === name).reduce((a, i) => a + i.count, 0)
      // It rolled off or fell a step down: another look for it, before it walks off without its table.
      for (let i = 0; i < 3 && h.collectNearbyDrops && have() <= before; i++) {
        await h.collectNearbyDrops(ctx, pos.offset(0.5, 0.5, 0.5), 5 + i, 5000, (e) => { try { return (e.getDroppedItem()?.name ?? name) === name } catch { return true } }).catch((err) => { if (err.code === 'ABORTED') throw err })
        for (let k = 0; k < 4 && have() <= before; k++) await sleep(80)
      }
      const after = have()
      return after > before ? `Picked up your ${name.replace(/_/g, ' ')}.` : `Broke the ${name.replace(/_/g, ' ')}, but it didn't come back to you (wrong tool, or it's lying on the ground).`
    }
  }

  ACTIONS.organizeHotbar = {
    description: 'Tidy your hotbar the way you always keep it: sword, pickaxe, axe, shovel, blocks, torches, bucket, food.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const moves = habits.hotbarMoves(bot.inventory.slots)
      if (!moves.length) return 'Hotbar is already tidy.'
      let done = 0
      for (const m of moves) {
        throwIfAborted(ctx.signal)
        try { await bot.moveSlotItem(m.from, m.to); done++ } catch { break }
        await sleep(150 + Math.random() * 250) // dragging items around takes a moment
      }
      return `Tidied the hotbar (${done} moves).`
    }
  }

  Object.assign(SHORT, {
    organizeHotbar: 'tidy the hotbar (sword, pickaxe, axe, shovel, blocks, torches, bucket, food)',
    pickUpBlock: 'take back a block you placed (crafting table, furnace, bed) before leaving',
    shelter: 'get through the night: sleep in a bed, or dig in, cover up and wait for morning',
    pillarUp: 'jump-place blocks under yourself (escape mobs, reach up, get out of a hole)',
    climbOut: 'get out of a pit or hole (pillar up or dig stairs)',
    bridge: 'cross a gap placing blocks in front, crouched',
    stripMine: 'mine for an ore at the best depth (staircase down, tunnel, lava checks, torches)',
    placeTorch: 'light up this spot'
  })
}

module.exports = { install, DEPTHS, NEEDS, NETHER_ORES, ORE_ALIAS, mineDepth }
