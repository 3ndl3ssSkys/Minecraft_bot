'use strict'

/**
 * nether.js — getting to the Nether and back, like a player's first trip.
 *
 *   buildNetherPortal   10 obsidian in a 4x5 frame (corners from any cheap block, taken back out of the count), lit
 *                       with flint and steel. It picks a flat free spot next to it and remembers the portal.
 *   enterPortal         walks into the nearest portal (its own first) and waits for the other side. Works both ways.
 *
 * The pure parts: what's missing (needs), the frame's blocks in a buildable order (frame), and whether a spot is free
 * (siteFree). The strategy options for the trip (when to build, go, look for a fortress, come back) are in strategy.js.
 */

const { Vec3 } = require('vec3')

const CHEAP = /^(cobblestone|cobbled_deepslate|dirt|netherrack|stone|andesite|diorite|granite|tuff|blackstone|deepslate|sandstone)$/
const LIGHTER = ['flint_and_steel', 'fire_charge']

/** What it still needs for a portal: [{ item, count, why }]. inv: { name: count } */
function needs (inv = {}) {
  const out = []
  const obsidian = inv.obsidian || 0
  const cheap = Object.entries(inv).filter(([n]) => CHEAP.test(n)).reduce((a, [, c]) => a + c, 0)
  const corners = Math.max(0, 4 - cheap) // corners can be any block; without spare blocks they're obsidian too
  if (obsidian < 10 + corners) out.push({ item: 'obsidian', count: 10 + corners, why: `obsidian for the frame (${obsidian} of ${10 + corners}): water on a lava pool makes it, a diamond pickaxe mines it` })
  if (!LIGHTER.some((n) => (inv[n] || 0) > 0)) out.push({ item: 'flint_and_steel', count: 1, why: 'flint and steel to light it (an iron ingot and a flint; flint comes from gravel)' })
  return out
}

/**
 * The portal's blocks in the order to place them. `origin` is the lower-left block of the frame's bottom row
 * (a corner), sitting on the ground; the frame runs along `axis` ('x' or 'z'), 4 wide and 5 tall.
 * Returns { corners: [4], obsidian: [10 in order], order: [{ pos, kind }], inside: [6], light: the block to click on }.
 */
function frame (origin, axis = 'x') {
  const at = (i, h) => (axis === 'x' ? origin.offset(i, h, 0) : origin.offset(0, h, i))
  const order = [
    { pos: at(0, 0), kind: 'corner' }, { pos: at(1, 0), kind: 'obsidian' }, { pos: at(2, 0), kind: 'obsidian' }, { pos: at(3, 0), kind: 'corner' },
    { pos: at(0, 1), kind: 'obsidian' }, { pos: at(0, 2), kind: 'obsidian' }, { pos: at(0, 3), kind: 'obsidian' },
    { pos: at(3, 1), kind: 'obsidian' }, { pos: at(3, 2), kind: 'obsidian' }, { pos: at(3, 3), kind: 'obsidian' },
    { pos: at(0, 4), kind: 'corner' }, { pos: at(1, 4), kind: 'obsidian' }, { pos: at(2, 4), kind: 'obsidian' }, { pos: at(3, 4), kind: 'corner' }
  ]
  const inside = []
  for (let h = 1; h <= 3; h++) for (const i of [1, 2]) inside.push(at(i, h))
  return { order, corners: order.filter((o) => o.kind === 'corner').map((o) => o.pos), obsidian: order.filter((o) => o.kind === 'obsidian').map((o) => o.pos), inside, light: at(1, 0) }
}

/** Is there room for a frame here: solid ground under the bottom row, nothing in the way of frame and inside? */
function siteFree (blockAt, origin, axis = 'x') {
  const f = frame(origin, axis)
  const empty = (p) => { const b = blockAt(p); return b && (b.boundingBox === 'empty' || b.name === 'air') && !/water|lava/.test(b.name) }
  const solid = (p) => { const b = blockAt(p); return b && b.boundingBox === 'block' }
  return f.order.every((o) => empty(o.pos)) && f.inside.every(empty) && f.order.slice(0, 4).every((o) => solid(o.pos.offset(0, -1, 0)))
}

/** A free spot for the frame within a few blocks of `feet`, not on top of it: { origin, axis } or null. */
function findSite (blockAt, feet) {
  const base = feet.floored()
  for (const r of [2, 3, 4, 5]) {
    for (const axis of ['x', 'z']) {
      for (const side of [1, -1]) {
        for (const dy of [0, 1, -1]) {
          const origin = axis === 'x' ? base.offset(-1, dy, side * r) : base.offset(side * r, dy, -1)
          if (siteFree(blockAt, origin, axis)) return { origin, axis }
        }
      }
    }
  }
  return null
}

/** The same, else a little further off: digging up blocks to stand on can leave holes just where it would have gone. */
function findSiteAround (blockAt, feet) {
  for (const r of [0, 6, 11, 16]) {
    for (const [x, z] of r ? [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] : [[0, 0]]) {
      const site = findSite(blockAt, feet.offset(x * r, 0, z * r))
      if (site) return site
    }
  }
  return null
}

function install (ACTIONS, h, SHORT = {}) {
  const { ActionError, sleep, gotoGoal, goals, placeAt, findInventoryItem, throwIfAborted } = h
  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
  const dimName = (bot) => String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, '')

  ACTIONS.buildNetherPortal = {
    description: 'Build and light a nether portal right here: needs 10 obsidian (plus 4 more, or 4 cheap blocks like cobblestone for the corners) and flint and steel. It remembers where the portal is.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      if (dimName(bot) === 'end') throw new ActionError('WRONG_PLACE', 'Portals to the Nether can\'t be built in the End.')
      const missing = needs(invCounts(bot))
      if (missing.length) throw new ActionError('MISSING_ITEM', `Not ready for a portal: ${missing.map((m) => m.why).join('; ')}.`)
      // The top is four blocks up: it takes something to stand on. A few blocks of the ground do.
      const spare = () => bot.inventory.items().filter((i) => CHEAP.test(i.name)).reduce((n, i) => n + i.count, 0)
      if (spare() < 8 && ACTIONS.mineBlock) {
        const under = [0, 1, -1].flatMap((dx) => [0, 1, -1].map((dz) => bot.blockAt(bot.entity.position.offset(dx, -1, dz))?.name)).find((n) => /^(grass_block|dirt|netherrack|stone|sand|podzol|mycelium|coarse_dirt)$/.test(n || ''))
        if (under) await ACTIONS.mineBlock.run(ctx, { blockType: under, count: 8 - spare() }).catch((e) => { if (e.code === 'ABORTED') throw e })
      }
      const site = findSiteAround((p) => bot.blockAt(p), bot.entity.position)
      if (!site) throw new ActionError('NO_SPACE', 'No flat free spot for a portal here (it needs 4 wide and 5 tall on level ground). Move somewhere open.')
      const f = frame(site.origin, site.axis)
      // What was here before, to tell its own scaffolding from the landscape afterwards.
      const around = []
      for (let x = -3; x <= 6; x++) for (let y = 0; y <= 6; y++) for (let z = -3; z <= 6; z++) around.push(site.origin.offset(x, y, z))
      const inFrame = new Set(f.order.map((o) => String(o.pos)))
      const free = around.filter((p) => !inFrame.has(String(p)) && bot.blockAt(p)?.boundingBox === 'empty')
      for (const step of f.order) {
        throwIfAborted(ctx)
        const cheap = step.kind === 'corner' ? bot.inventory.items().find((i) => CHEAP.test(i.name)) : null
        const item = cheap || findInventoryItem(bot, 'obsidian')
        if (!item) throw new ActionError('MISSING_ITEM', 'Ran out of obsidian part-way through the frame.')
        await placeAt(ctx, step.pos, item)
        ctx.placed?.(step.pos, item.name, 'build')
      }
      // What it stood on comes down again: the inside has to be empty or it won't light, and the rest looks a mess.
      // From in front of the frame, where nothing of it is in the way; what still can't be reached, from the other side.
      const middle = f.inside[0].plus(f.inside[1]).scaled(0.5)
      const front = (side) => (site.axis === 'x' ? middle.offset(0, 0, 2 * side) : middle.offset(2 * side, 0, 0))
      const mySide = Math.sign(site.axis === 'x' ? bot.entity.position.z - middle.z - 0.5 : bot.entity.position.x - middle.x - 0.5) || 1
      const left = () => free.filter((p) => CHEAP.test(bot.blockAt(p)?.name || '')).sort((a, b) => b.y - a.y)
      for (const side of [mySide, -mySide]) {
        if (!left().length || !h.digWithAbort) break
        const spot = front(side)
        await gotoGoal(ctx, new goals.GoalNear(Math.floor(spot.x), spot.y, Math.floor(spot.z), 1), { timeoutMs: 12000, label: 'the front of the frame' }).catch((e) => { if (e.code === 'ABORTED') throw e })
        for (const p of left()) {
          throwIfAborted(ctx)
          const b = bot.blockAt(p)
          try { await h.goNextTo(ctx, b, b.name); await h.digWithAbort(ctx, b) } catch (e) { if (e.code === 'ABORTED') throw e; ctx.log?.debug?.(`left ${b.name} at ${p}: ${e.message}`) }
        }
      }
      // Light it: flint and steel on the bottom obsidian, from inside the frame.
      const lighter = LIGHTER.map((n) => findInventoryItem(bot, n)).find(Boolean)
      await gotoGoal(ctx, new goals.GoalNear(f.light.x, f.light.y, f.light.z, 3), { timeoutMs: 15000, label: 'the portal frame' }).catch((e) => { if (e.code === 'ABORTED') throw e })
      await bot.equip(lighter, 'hand')
      const base = bot.blockAt(f.light)
      await bot.lookAt(f.light.offset(0.5, 1, 0.5), true)
      await bot.activateBlock(base, new Vec3(0, 1, 0)).catch(() => {})
      for (let i = 0; i < 20 && bot.blockAt(f.inside[0])?.name !== 'nether_portal'; i++) await sleep(100)
      if (bot.blockAt(f.inside[0])?.name !== 'nether_portal') {
        const wrong = [...f.order.filter((o) => o.kind !== 'corner' && bot.blockAt(o.pos)?.name !== 'obsidian').map((o) => `no obsidian at ${o.pos}`), ...f.inside.filter((p) => !/^(cave_)?air$|fire$/.test(bot.blockAt(p)?.name || 'air')).map((p) => `${bot.blockAt(p).name} inside at ${p}`)]
        throw new ActionError('NOT_LIT', `The frame is up but the portal didn't light${wrong.length ? `: ${wrong.slice(0, 3).join(', ')}` : ''}. Check the frame is whole and empty inside, and try lighting it again.`)
      }
      ctx.places?.onPortal?.(f.inside[0], ctx.dimension(), { mine: true })
      return 'Built and lit a nether portal. enterPortal goes through.'
    }
  }

  ACTIONS.enterPortal = {
    description: 'Walk into the nearest nether portal and go through to the other side (Overworld to Nether, or back).',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const id = bot.registry.blocksByName.nether_portal?.id
      let block = id !== undefined ? bot.findBlock({ matching: id, maxDistance: 64 }) : null
      const before = dimName(bot)
      if (!block) {
        const known = ctx.places?.nearestPortal?.(bot.entity.position, ctx.dimension())
        if (!known) throw new ActionError('NOT_FOUND', 'No nether portal in sight and none you remember here. buildNetherPortal makes one.')
        await gotoGoal(ctx, new goals.GoalNear(known.x, known.y, known.z, 8), { timeoutMs: 120000, label: 'your portal' })
        block = bot.findBlock({ matching: id, maxDistance: 32 })
        if (!block) throw new ActionError('NOT_FOUND', 'The portal you remembered isn\'t there any more.')
      }
      ctx.places?.onPortal?.(block.position, ctx.dimension())
      await gotoGoal(ctx, new goals.GoalBlock(block.position.x, block.position.y, block.position.z), { timeoutMs: 60000, label: 'the portal' }).catch((e) => { if (e.code === 'ABORTED') throw e })
      const inside = () => bot.blockAt(bot.entity.position)?.name === 'nether_portal'
      if (!inside() && dimName(bot) === before && bot.entity.position.distanceTo(block.position.offset(0.5, 0, 0.5)) < 3) { // the last step, straight in
        await bot.lookAt(block.position.offset(0.5, 1.6, 0.5), true)
        bot.setControlState('forward', true)
        for (let i = 0; i < 20 && !inside(); i++) await sleep(50)
        bot.setControlState('forward', false)
      }
      if (!inside() && dimName(bot) === before) throw new ActionError('NO_PATH', `Can't get into the portal at ${block.position} from here.`)
      // Standing in it: the game takes about 4 seconds, then the world changes.
      for (let i = 0; i < 150; i++) {
        throwIfAborted(ctx)
        if (dimName(bot) !== before) break
        await sleep(100)
      }
      if (dimName(bot) === before) throw new ActionError('NOT_THROUGH', 'Stood in the portal but nothing happened. Step out and in again.')
      await sleep(1500) // the new world loads
      ctx.places?.onDimension?.(dimName(bot))
      ctx.places?.onPortal?.(bot.entity.position, ctx.dimension())
      return `Went through the portal: you're in the ${dimName(bot) === 'nether' ? 'Nether' : dimName(bot)} now.`
    }
  }

  SHORT.buildNetherPortal = 'build and light a nether portal (10 obsidian + flint and steel)'
  SHORT.enterPortal = 'go through the nearest nether portal'
}

module.exports = { install, needs, frame, siteFree, findSite, findSiteAround, CHEAP }
