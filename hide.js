'use strict'

/**
 * hide.js — shutting itself in when running doesn't help, the way players do on a bad night:
 *
 *   burrow  dig three down and put a block over its head
 *   box     put blocks around and over itself where it stands
 *   wall    dig two blocks into a hillside or cave wall and close the opening behind it
 *   tree    pillar up beside a trunk, dig down through the leaves and stand on the wood, inside the crown
 *
 * Which ones it knows goes by survival level (METHODS), or by being told or finding out the hard way (learnFromText,
 * places.tricks). survey() reads the spot, choose() picks the quickest one that fits what is after it and what it
 * carries. Once shut in, bot._hidden says so: reflexes stand down, the brain gets a moment to think things over
 * (Brain.whyThinkFull), and only quiet things are on offer until it comes out (HIDDEN_OK, `stayHidden`, `comeOut`).
 *
 * survey/choose are pure enough for unit tests (test/escape.test.js); the actions are tested live on flying-squid.
 */

const { Vec3 } = require('vec3')
const { clickableFace } = require('./reach')

const METHODS = {
  burrow: { level: 1, text: 'dig three blocks down and put a block over your head' },
  box: { level: 1, text: 'put blocks around and over yourself' },
  wall: { level: 2, text: 'dig two blocks into a hillside or cave wall and close it behind you' },
  tree: { level: 3, text: 'pillar up beside a tree, dig down through the leaves and stand on the trunk inside the crown' }
}
/** What it may do while shut in: nothing that walks, digs or builds. */
const HIDDEN_OK = new Set(['stayHidden', 'comeOut', 'eatFood', 'chatMessage', 'emote', 'wait', 'equipItem', 'knowledge', 'recall', 'organizeHotbar', 'dropItems', 'craftItem', 'respawn', 'research', 'readMenu', 'placeTorch'])
const CHEAP = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'stone', 'andesite', 'diorite', 'granite', 'tuff', 'deepslate', 'blackstone', 'sandstone', 'end_stone', 'sand', 'gravel', 'grass_block', 'coarse_dirt', 'rooted_dirt', 'mud', 'clay', 'snow_block']
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const HARD = /bedrock|barrier|obsidian|end_portal|reinforced|spawner|chest|barrel|furnace|shulker|_bed$|crafting_table/
const HAZARD = /lava|water|bubble_column|fire/
const CLIMBERS = /spider/
const LOOSE = /^(sand|red_sand|gravel|.*concrete_powder)$/ // falls: no good as a wall or a roof

const solid = (b) => Boolean(b && b.boundingBox === 'block')
const empty = (b) => Boolean(b && b.boundingBox === 'empty' && !HAZARD.test(b.name))
const leaf = (b) => Boolean(b && /_leaves$/.test(b.name))
const log = (b) => Boolean(b && /(_log|_stem)$/.test(b.name))

/** Does it know this way of hiding? By level, or learned (told in chat, found out after a bad night). */
function knows (method, level, learned = []) {
  const m = METHODS[method]
  return Boolean(m && (level >= m.level || learned.includes(method)))
}

/** A hiding trick someone describes in chat ("just dig down and put a block over your head"), or null. */
function learnFromText (text) {
  const t = String(text || '').toLowerCase()
  if (/dig (straight )?(down|in)\b.*(cover|block|close|seal|roof)|(cover|block) (above|over) (your|ur) head|bury yourself|hole and (cover|close)/.test(t)) return 'burrow'
  if (/(box|wall|block|seal|close) (yourself|urself) in|build (a box |blocks |walls )?around (yourself|urself|you)|dirt hut/.test(t)) return 'box'
  if (/dig into (a|the) (wall|hill|mountain|cliff|side)|hole in the (wall|hill|mountain|cliff)/.test(t)) return 'wall'
  if (/(hide|get|climb|go) (in|into|up|on)( to)? (a|the) tree|top of (a|the) tree|in the leaves/.test(t)) return 'tree'
  return null
}

/** Cheap blocks it carries that hold up as a wall, most plentiful first. */
function buildItems (bot) {
  return bot.inventory.items().filter((i) => (CHEAP.includes(i.name) || /_planks$/.test(i.name)) && !LOOSE.test(i.name)).sort((a, b) => b.count - a.count)
}
const blockCount = (bot) => buildItems(bot).reduce((a, i) => a + i.count, 0)

/**
 * Read the spot it stands on for each way of hiding.
 * @param {object} bot needs blockAt, entity.position, digTime (optional), findBlocks (optional, for trees)
 * @returns {{ burrow, box, wall, tree }} each null or { needs: blocks, digMs, ... }
 */
function survey (bot, { treeRange = 10 } = {}) {
  const p = bot.entity.position.floored()
  const at = (dx, dy, dz) => bot.blockAt(p.offset(dx, dy, dz))
  const digMs = (b) => {
    if (!b || !solid(b)) return 0
    if (HARD.test(b.name) || b.diggable === false) return Infinity
    let ms = 1500
    try { if (bot.digTime) ms = bot.digTime(b) } catch { /* keep the guess */ }
    return Number.isFinite(ms) ? Math.max(50, ms) : Infinity
  }
  const hazardNear = (dx, dy, dz) => [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([a, b, c]) => HAZARD.test(at(dx + a, dy + b, dz + c)?.name || ''))
  const out = { burrow: null, box: null, wall: null, tree: null }
  const onGround = solid(at(0, -1, 0)) && empty(at(0, 0, 0))
  if (!onGround) return out // swimming, falling, on a slab edge: none of this works

  // Burrow: three solid, diggable blocks under it, a floor below them, walls around the bottom two, nothing wet or hot.
  const col = [at(0, -1, 0), at(0, -2, 0), at(0, -3, 0)]
  if (col.every(solid) && solid(at(0, -4, 0)) && ![-1, -2, -3].some((dy) => hazardNear(0, dy, 0))) {
    const walls = SIDES.every(([dx, dz]) => solid(at(dx, -2, dz)) && solid(at(dx, -3, dz)))
    const capHold = SIDES.some(([dx, dz]) => solid(at(dx, -1, dz)))
    const ms = col.reduce((a, b) => a + digMs(b), 0)
    if (walls && capHold && Number.isFinite(ms)) out.burrow = { digMs: ms, needs: 1, drops: /dirt|grass_block|sand|gravel|clay|mud|netherrack|podzol|mycelium/.test(col[0].name) }
  }

  // Box: every open cell around its feet and head, one more to hang the roof on, and the roof.
  {
    const cells = []
    for (const [dx, dz] of SIDES) for (const dy of [0, 1]) if (!solid(at(dx, dy, dz))) cells.push([dx, dy, dz])
    const wetNear = cells.some(([dx, dy, dz]) => HAZARD.test(at(dx, dy, dz)?.name || '')) || HAZARD.test(at(0, 1, 0)?.name || '')
    const roofOpen = !solid(at(0, 2, 0))
    const roofHold = SIDES.some(([dx, dz]) => solid(at(dx, 2, dz)))
    const floors = SIDES.every(([dx, dz]) => solid(at(dx, 0, dz)) || solid(at(dx, -1, dz)) || SIDES.some(([ex, ez]) => solid(at(dx + ex, 0, dz + ez))))
    if (!wetNear && floors) out.box = { needs: cells.length + (roofOpen ? 1 + (roofHold ? 0 : 1) : 0), digMs: 0 }
  }

  // Wall: a face two blocks high next to it, rock all around a niche two deep.
  for (const [dx, dz] of SIDES) {
    const cells = [[dx, 0, dz], [dx, 1, dz], [2 * dx, 0, dz * 2], [2 * dx, 1, dz * 2]]
    if (!cells.every(([a, b, c]) => solid(at(a, b, c)))) continue
    const [px, pz] = [dz, dx] // sideways
    const shell = [[3 * dx, 0, 3 * dz], [3 * dx, 1, 3 * dz], [2 * dx, 2, 2 * dz], [2 * dx, -1, 2 * dz], [2 * dx + px, 0, 2 * dz + pz], [2 * dx - px, 0, 2 * dz - pz], [2 * dx + px, 1, 2 * dz + pz], [2 * dx - px, 1, 2 * dz - pz],
      [dx, -1, dz], [dx, 2, dz], [dx + px, 0, dz + pz], [dx - px, 0, dz - pz], [dx + px, 1, dz + pz], [dx - px, 1, dz - pz]]
    if (!shell.every(([a, b, c]) => solid(at(a, b, c)))) continue
    if (cells.some(([a, b, c]) => hazardNear(a, b, c))) continue
    const ms = cells.reduce((a, [x, y, z]) => a + digMs(at(x, y, z)), 0)
    if (!Number.isFinite(ms)) continue
    if (!out.wall || ms < out.wall.digMs) out.wall = { dir: [dx, dz], digMs: ms, needs: 2 }
  }

  // Tree: a trunk within reach with leaves over it; it pillars up beside it.
  if (bot.findBlocks && treeRange > 0) {
    let logs = []
    try { logs = bot.findBlocks({ matching: (b) => log(b), maxDistance: treeRange, count: 40 }) } catch { logs = [] }
    let best = null
    for (const l of logs) {
      const below = bot.blockAt(l.offset(0, -1, 0))
      if (!below || log(below) || !solid(below)) continue // only the foot of a trunk
      let top = l
      while (log(bot.blockAt(top.offset(0, 1, 0))) && top.y - l.y < 14) top = top.offset(0, 1, 0)
      const height = top.y - l.y + 1
      if (height < 3 || height > 9) continue // too low to be out of reach, or a giant
      if (!leaf(bot.blockAt(top.offset(0, 1, 0))) && !SIDES.some(([dx, dz]) => leaf(bot.blockAt(top.offset(dx, 0, dz))))) continue
      // A side to pillar up: free at the foot, only air or leaves above it up to the crown.
      const side = SIDES.map(([dx, dz]) => l.offset(dx, 0, dz)).find((s) => {
        if (!empty(bot.blockAt(s)) || !solid(bot.blockAt(s.offset(0, -1, 0)))) return false
        for (let y = 1; y <= height + 2; y++) { const b = bot.blockAt(s.offset(0, y, 0)); if (!b || (!empty(b) && !leaf(b))) return false }
        return true
      })
      if (!side) continue
      const d = Math.hypot(side.x + 0.5 - bot.entity.position.x, side.z + 0.5 - bot.entity.position.z)
      if (Math.abs(side.y - p.y) > 2) continue
      if (!best || d < best.distance) best = { foot: l, top, side, height, distance: d, needs: height, digMs: 600 }
    }
    out.tree = best
  }
  return out
}

/**
 * Pick the way to hide.
 * @param {object} s from survey()
 * @param {{ level, learned?, blocks, placeMs?, threats?: Array<{ name, d, speed?, kind? }>, only?: string }} v
 *   blocks = cheap blocks carried; placeMs = time per placed block for this player
 * @returns {{ method, seconds, needs, tight } | { method: null, why }}
 */
function choose (s, v) {
  const { level = 0, learned = [], blocks = 0, placeMs = 350, threats = [], only = null } = v
  const climbers = threats.some((t) => CLIMBERS.test(t.name || ''))
  // How long until the nearest one that walks up is on it (archers and creepers don't give it time either way).
  const walkers = threats.filter((t) => (t.kind || 'melee') !== 'ranged')
  const eta = walkers.length ? Math.min(...walkers.map((t) => Math.max(0, t.d - 1.5) / (4.3 * (t.speed || 1)))) : Infinity
  const cands = []
  const add = (method, seconds, needs, extra = {}) => { if ((!only || only === method) && knows(method, level, learned)) cands.push({ method, seconds, needs, ...extra }) }
  if (s.burrow && (blocks >= 1 || s.burrow.drops)) add('burrow', s.burrow.digMs / 1000 + 1.2, blocks >= 1 ? 1 : 0)
  if (s.box && blocks >= s.box.needs) add('box', 0.4 + s.box.needs * placeMs / 1000, s.box.needs)
  if (s.wall && blocks >= 2) add('wall', s.wall.digMs / 1000 + 1.5 + 2 * placeMs / 1000, 2)
  if (s.tree && blocks >= s.tree.needs + 1 && !climbers) add('tree', s.tree.distance / 4.3 + s.tree.height * 0.75 + 1.5, s.tree.needs + 1)
  if (!cands.length) {
    const known = Object.keys(METHODS).filter((m) => knows(m, level, learned))
    return { method: null, why: !known.length ? "doesn't know how to hide" : blocks < 1 ? 'no blocks to close itself in with' : 'no spot for it here' }
  }
  // In time beats not in time; among those in time the quickest; a hole in the ground a little ahead of a box
  // (it costs one block instead of ten).
  const cost = (c) => c.seconds + (c.seconds > eta ? 100 : 0) + (c.method === 'box' ? 0.8 : 0) + (c.method === 'tree' ? 1.5 : 0)
  cands.sort((a, b) => cost(a) - cost(b))
  const best = cands[0]
  return { ...best, tight: best.seconds > eta }
}

/** Still shut in? The blocks it closed itself in with are there and it hasn't been moved. */
function stillHidden (bot) {
  const h = bot._hidden
  if (!h) return false
  const me = bot.entity?.position
  if (!me || Math.hypot(me.x - (h.at.x + 0.5), me.z - (h.at.z + 0.5)) > 1.2 || Math.abs(me.y - h.at.y) > 1.5) return false
  return h.sealed.every((c) => solid(bot.blockAt(new Vec3(c.x, c.y, c.z))))
}

/** One line for the prompt about where it is shut in. */
function describe (h) {
  if (!h) return null
  const how = { burrow: 'in a hole you dug, with a block over your head', box: 'inside blocks you put around yourself', wall: 'in a niche you dug into the wall and closed', tree: 'up in the crown of a tree, standing on the trunk' }[h.method] || 'shut in'
  return `You are hiding ${how}. Nothing can reach you here. Take the moment to think: what went wrong, and what do you need so it doesn't happen again (a weapon, armour, light, a bed)? Then stay put until it's quiet (stayHidden) or come out (comeOut).`
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, argNumber, ActionError, sleep, gotoGoal, goals, digWithAbort, equipToolFor, throwIfAborted } = h
  const cell = (v) => new Vec3(v.x, v.y, v.z)

  const dig = async (ctx, pos) => {
    const b = ctx.bot.blockAt(pos)
    if (!b || !solid(b)) return true
    if (HARD.test(b.name)) return false
    await equipToolFor(ctx, b).catch(() => {})
    await digWithAbort(ctx, b)
    return true
  }

  /** A solid neighbour of the cell with a face it can click from where its eyes are right now. */
  const faceFor = (bot, pos) => {
    const dirs = [new Vec3(0, -1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, 1, 0)]
    for (const dir of dirs) {
      const ref = bot.blockAt(pos.plus(dir))
      if (!solid(ref)) continue
      const face = clickableFace(bot, ref, { reach: 4.5, normal: dir.scaled(-1) })
      if (face) return { ref, vec: dir.scaled(-1), face }
    }
    return null
  }

  /**
   * The same from a jump, for a cell whose only support is the top of a block at head height
   * (the first block of a roof): that face only shows once the eyes are above it.
   */
  const jumpPlace = async (ctx, pos) => {
    const { bot } = ctx
    if (solid(bot.blockAt(pos))) return true
    let ok = false
    bot._exactUntil = Date.now() + 1500 // the face only shows for a few ticks: no eased turn
    bot.setControlState('jump', true)
    try {
      const t0 = Date.now()
      while (Date.now() - t0 < 900 && !ok) {
        throwIfAborted(ctx.signal)
        if (faceFor(bot, pos)) ok = await quickPlace(ctx, pos)
        else await sleep(20)
      }
    } finally {
      bot.setControlState('jump', false)
      const t1 = Date.now()
      while (!bot.entity.onGround && Date.now() - t1 < 900) await sleep(20)
    }
    return ok
  }

  /** Put a block into a cell from where it stands (no walking): against any solid neighbour it can click. */
  const quickPlace = async (ctx, pos) => {
    const { bot } = ctx
    const cur = bot.blockAt(pos)
    if (solid(cur)) return true
    const item = buildItems(bot)[0]
    if (!item) throw new ActionError('MISSING_BLOCKS', 'Out of blocks to close yourself in with.')
    const choice = faceFor(bot, pos)
    if (!choice) { ctx.log?.debug?.(`hide: no face to click for ${pos}`); return false }
    await (bot._hands?.raw ? bot._hands.raw(item, 'hand') : bot.equip(item, 'hand'))
    await bot.lookAt(choice.face.point, true)
    let failed = ''
    // It is already looking at the spot: the click goes out without Mineflayer's second look.
    const click = bot._placeBlockWithOptions ? bot._placeBlockWithOptions(choice.ref, choice.vec, { swingArm: 'right', forceLook: 'ignore' }) : bot.placeBlock(choice.ref, choice.vec)
    await Promise.race([click.catch((err) => { failed = err.message }), sleep(700)])
    for (let i = 0; i < 6 && !solid(bot.blockAt(pos)); i++) await sleep(50)
    const ok = solid(bot.blockAt(pos))
    if (!ok) ctx.log?.debug?.(`hide: ${item.name} at ${pos} against ${choice.ref.position} did not take${failed ? ` (${failed})` : ''}; holding ${bot.heldItem?.name}`)
    if (ok) ctx.placed?.(pos, item.name, 'shelter')
    return ok
  }

  /** Walk a short straight line to the middle of a cell. */
  const stepTo = async (ctx, c, ms = 1800) => {
    const { bot } = ctx
    const target = c.offset(0.5, 0, 0.5)
    const end = Date.now() + ms
    try {
      while (Date.now() < end) {
        throwIfAborted(ctx.signal)
        const p = bot.entity.position
        const up = c.y > Math.floor(p.y + 0.01)
        if (Math.max(Math.abs(target.x - p.x), Math.abs(target.z - p.z)) < 0.15) break
        bot._exactUntil = Date.now() + 300 // a step onto an exact spot: the eyes go there now, not eased
        await bot.lookAt(new Vec3(target.x, p.y + 1.6, target.z), true)
        bot.setControlState('forward', true)
        bot.setControlState('sneak', !up && Math.hypot(target.x - p.x, target.z - p.z) < 0.5) // the last bit slowly, or it overshoots
        bot.setControlState('jump', up && bot.entity.onGround)
        await sleep(40)
      }
    } finally {
      bot.setControlState('forward', false)
      bot.setControlState('sneak', false)
      bot.setControlState('jump', false)
    }
    await sleep(120)
    const p = bot.entity.position
    return Math.hypot(target.x - p.x, target.z - p.z) < 0.45
  }
  /** Stand in the middle of its own cell (so it doesn't hang over an edge it is about to dig or build at). */
  const centre = (ctx) => stepTo(ctx, ctx.bot.entity.position.floored(), 900)

  const methods = {
    async burrow (ctx) {
      const { bot } = ctx
      await centre(ctx)
      const p = bot.entity.position.floored()
      for (const dy of [-1, -2, -3]) {
        throwIfAborted(ctx.signal)
        if (!await dig(ctx, p.offset(0, dy, 0))) throw new ActionError('BAD_SPOT', "Can't dig down here.")
        const t0 = Date.now()
        while (bot.entity.position.y > p.y + dy + 0.1 && Date.now() - t0 < 1500) await sleep(40)
      }
      await sleep(250) // the dug blocks land in its pockets
      const cap = p.offset(0, -1, 0)
      if (!await quickPlace(ctx, cap)) throw new ActionError('NOT_SEALED', 'Dug down but could not get a block over your head.')
      return { at: p.offset(0, -3, 0), sealed: [cap], opened: [] }
    },

    async box (ctx) {
      const { bot } = ctx
      await centre(ctx)
      const p = bot.entity.position.floored()
      const sealed = []
      const put = async (c) => { if (solid(bot.blockAt(c))) return true; const ok = await quickPlace(ctx, c); if (ok) sealed.push(c); return ok }
      // The side the nearest monster is on first.
      const near = Object.values(bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.position).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
      const order = [...SIDES].sort((a, b) => {
        if (!near) return 0
        const v = near.position.minus(bot.entity.position)
        return (b[0] * v.x + b[1] * v.z) - (a[0] * v.x + a[1] * v.z)
      })
      for (const dy of [0, 1]) {
        for (const [dx, dz] of order) {
          throwIfAborted(ctx.signal)
          if (!await put(p.offset(dx, dy, dz))) throw new ActionError('NOT_SEALED', 'Could not get every side closed.')
        }
      }
      if (!solid(bot.blockAt(p.offset(0, 2, 0)))) {
        // The roof needs something beside it to hang on: one block on top of a wall.
        if (!SIDES.some(([dx, dz]) => solid(bot.blockAt(p.offset(dx, 2, dz))))) {
          let hung = false
          for (const [dx, dz] of order) {
            const c = p.offset(dx, 2, dz)
            if (await put(c) || await jumpPlace(ctx, c)) { if (!sealed.includes(c)) sealed.push(c); hung = true; break }
          }
          if (!hung) throw new ActionError('NOT_SEALED', 'Walls are up but the roof would not go on.')
        }
        if (!await put(p.offset(0, 2, 0))) throw new ActionError('NOT_SEALED', 'Walls are up but the roof would not go on.')
      }
      return { at: p, sealed, opened: [] }
    },

    async wall (ctx, plan) {
      const { bot } = ctx
      await centre(ctx)
      const p = bot.entity.position.floored()
      const [dx, dz] = plan.dir
      const a1 = p.offset(dx, 0, dz); const b1 = p.offset(dx, 1, dz)
      const a2 = p.offset(2 * dx, 0, 2 * dz); const b2 = p.offset(2 * dx, 1, 2 * dz)
      for (const c of [b1, a1, b2, a2]) {
        throwIfAborted(ctx.signal)
        if (!await dig(ctx, c)) throw new ActionError('BAD_SPOT', "Can't dig into this wall.")
      }
      if (!await stepTo(ctx, a2, 2500)) throw new ActionError('BAD_SPOT', 'Could not get into the niche.')
      await sleep(200)
      const sealed = []
      for (const c of [a1, b1]) {
        if (!await quickPlace(ctx, c)) throw new ActionError('NOT_SEALED', 'In the niche but could not close it.')
        sealed.push(c)
      }
      return { at: a2, sealed, opened: [a1, b1] }
    },

    async tree (ctx, plan) {
      const { bot } = ctx
      const { side, top } = plan
      await gotoGoal(ctx, new goals.GoalBlock(side.x, side.y, side.z), { timeoutMs: 8000, stuckMs: 3000, label: 'the tree' })
      await centre(ctx)
      const pillar = []
      const want = top.y + 1 // feet level beside the top of the trunk
      for (let i = 0; i < 12 && Math.floor(bot.entity.position.y + 0.01) < want; i++) {
        throwIfAborted(ctx.signal)
        const base = bot.entity.position.floored()
        for (const dy of [2, 3]) { const b = bot.blockAt(base.offset(0, dy, 0)); if (leaf(b)) await dig(ctx, base.offset(0, dy, 0)) }
        const item = buildItems(bot)[0]
        if (!item) throw new ActionError('MISSING_BLOCKS', 'Ran out of blocks on the way up the tree.')
        await ACTIONS.pillarUp.step(ctx, item)
        if (!solid(bot.blockAt(base))) {
          ctx.log?.debug?.(`hide: pillar step ${i} failed at ${bot.entity.position} (base ${base}); above: ${[1, 2, 3, 4].map((dy) => bot.blockAt(base.offset(0, dy, 0))?.name).join(', ')}; holding ${bot.heldItem?.name}`)
          throw new ActionError('BAD_SPOT', 'Could not pillar up beside the tree.')
        }
        pillar.push(base)
      }
      // Onto the trunk: through whatever leaves are over it.
      const stand = top.offset(0, 1, 0)
      for (const dy of [1, 0]) await dig(ctx, stand.offset(0, dy, 0)).catch(() => {})
      if (!await stepTo(ctx, stand, 2500)) throw new ActionError('BAD_SPOT', 'Up the tree but could not get onto the trunk.')
      return { at: stand, sealed: [], opened: [], pillar, up: true }
    }
  }

  ACTIONS.hide = {
    description: 'Shut yourself in where nothing can reach you, when running does not shake them: dig three down and cover the hole, put blocks around yourself, dig into a wall and close it, or get up into a tree. Picks the quickest that works here (or give method). Then you are safe and can think.',
    params: { method: 'string, optional: burrow | box | wall | tree' },
    async run (ctx, args) {
      const { bot } = ctx
      if (stillHidden(bot)) return 'Already shut in.'
      const only = args.method ? argString(args, 'method').toLowerCase() : null
      if (only && !METHODS[only]) throw new ActionError('INVALID_ARGS', `Ways to hide: ${Object.keys(METHODS).join(', ')}.`)
      const level = ctx.intel?.level?.('survival') ?? 3
      const skill = ctx.intel?.skill?.('survival') ?? 0.6
      const learned = ctx.places?.tricks || []
      const threats = Object.values(bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.position && e.position.distanceTo(bot.entity.position) < 20)
        .map((e) => ({ name: e.name, d: e.position.distanceTo(bot.entity.position), kind: require('./threat').MOBS[e.name]?.kind, speed: require('./threat').MOBS[e.name]?.speed }))
      const s = survey(bot)
      const pick = choose(s, { level, learned, blocks: blockCount(bot), placeMs: 520 - 300 * skill, threats, only })
      if (!pick.method) throw new ActionError('CANT_HIDE', `Can't hide here: ${pick.why}.`)
      const t0 = Date.now()
      let made
      try {
        made = await methods[pick.method](ctx, s[pick.method])
      } finally { bot.clearControlStates() }
      bot._hidden = { method: pick.method, since: Date.now(), at: { x: made.at.x, y: made.at.y, z: made.at.z }, sealed: made.sealed.map((c) => ({ x: c.x, y: c.y, z: c.z })), pillar: (made.pillar || []).map((c) => ({ x: c.x, y: c.y, z: c.z })) }
      ctx.memory?.addEvent('shelter', `Running didn't shake them, so you hid: ${METHODS[pick.method].text}.`)
      ctx.notify?.('hidden', { method: pick.method })
      return `Shut in (${METHODS[pick.method].text.replace(/\byour\b/g, 'my').replace(/\byourself\b/g, 'myself').replace(/\byou\b/g, 'me')}) in ${((Date.now() - t0) / 1000).toFixed(1)}s. Nothing can reach me here.`
    }
  }

  const STAY = { min: 5, max: 600, def: 60 }
  ACTIONS.stayHidden = {
    maxMs: (args) => argNumber(args, 'maxSeconds', STAY) * 1000 + 20000,
    description: 'Stay shut in until it is quiet outside (no monster close for a while), or for maxSeconds. Only while hiding.',
    params: { maxSeconds: 'number, optional (default 60)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      if (!stillHidden(bot)) { bot._hidden = null; throw new ActionError('NOT_HIDDEN', 'You are not shut in anywhere.') }
      const max = argNumber(args, 'maxSeconds', STAY) * 1000
      const t0 = Date.now()
      let quietSince = null
      const near = () => Object.values(bot.entities).filter((e) => e.kind === 'Hostile mobs' && e.position && e.position.distanceTo(bot.entity.position) < 12)
      while (Date.now() - t0 < max) {
        throwIfAborted(signal)
        if (!stillHidden(bot)) { bot._hidden = null; return 'Your hiding place is open: something broke in, or you moved.' }
        if (near().length) quietSince = null
        else if (quietSince === null) quietSince = Date.now()
        if (quietSince !== null && Date.now() - quietSince > 12000) return "It's been quiet for a while: nothing close by any more."
        await sleep(500)
      }
      const left = near()
      return left.length ? `Still ${left.length} of them around (${[...new Set(left.map((e) => e.name))].join(', ')}). Staying in is the safe thing.` : 'Waited; it seems quiet.'
    }
  }

  ACTIONS.comeOut = {
    description: 'Open your hiding place and get back out (digs out of the hole, opens the wall, climbs down from the tree).',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const hd = bot._hidden
      if (!hd) throw new ActionError('NOT_HIDDEN', 'You are not shut in anywhere.')
      bot._hidden = null
      try {
        if (hd.method === 'burrow') {
          for (const c of hd.sealed) await dig(ctx, cell(c))
          await ACTIONS.climbOut.run(ctx, { maxHeight: 5 }).catch(() => {})
        } else if (hd.method === 'tree') {
          // Back onto the pillar, then take it down from under its feet.
          const topOf = hd.pillar.at(-1)
          if (topOf) {
            await stepTo(ctx, cell(topOf).offset(0, 1, 0), 2500)
            for (let i = hd.pillar.length - 1; i >= 0; i--) {
              throwIfAborted(ctx.signal)
              await bot.look(bot.entity.yaw, -Math.PI / 2, true)
              await dig(ctx, cell(hd.pillar[i])).catch(() => {})
              const t0 = Date.now()
              while (!bot.entity.onGround && Date.now() - t0 < 1200) await sleep(40)
              await sleep(120)
            }
          }
        } else {
          // A box or a niche: open two cells of it (feet and head on one side) and step out.
          const feet = hd.sealed.filter((c) => c.y === hd.at.y)
          const side = feet[0] || hd.sealed[0]
          if (side) {
            await dig(ctx, new Vec3(side.x, hd.at.y + 1, side.z))
            await dig(ctx, new Vec3(side.x, hd.at.y, side.z))
            await stepTo(ctx, new Vec3(side.x, hd.at.y, side.z), 2000)
          }
        }
      } finally { bot.clearControlStates() }
      return 'Out of hiding.'
    }
  }
  SHORT.hide = 'shut yourself in where nothing can reach you (dig in, box in, into a wall, up a tree)'
  SHORT.stayHidden = 'stay shut in until it is quiet'
  SHORT.comeOut = 'open your hiding place and come out'
}

module.exports = { METHODS, HIDDEN_OK, knows, learnFromText, survey, choose, stillHidden, describe, buildItems, blockCount, install }
