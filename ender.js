'use strict'

/**
 * ender.js — the End: finding the stronghold with eyes of ender, opening the portal, the dragon, and home again.
 *
 *   findStronghold      one leg of the search: throw an eye, read which way it flew, walk that way. Two throws from
 *                       different places cross where the stronghold is (triangulate). When the eye dives into the
 *                       ground it digs down to the stone bricks and goes to the portal room.
 *   activateEndPortal   put eyes into the empty frames (12 in all, some are filled already).
 *   enterEndPortal      walk into the portal: to the End, or home through the fountain once the dragon is dead.
 *   fightDragon         a few minutes of the fight per call: shoot the crystals off the towers, climb the two caged
 *                       ones and open the cage, then arrows at the dragon in the air and the sword on its head when
 *                       it perches on the fountain; out of its breath, eating when hurt.
 *
 * The pure parts (eyeHeading, triangulate, needs, dragonKit, perched, headOf) are unit-tested. The strategy options
 * for the whole road are in strategy.js. One shortcut, said plainly: once it's inside the stronghold it walks to the
 * portal room directly instead of searching the corridors the way a person has to.
 */

const { Vec3 } = require('vec3')

const FRAME_EYES = 12
const BRICKS = ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'infested_stone_bricks', 'infested_mossy_stone_bricks', 'infested_cracked_stone_bricks']
const BUILDING = /^(cobblestone|cobbled_deepslate|dirt|netherrack|stone|andesite|diorite|granite|tuff|end_stone|deepslate|blackstone)$/
const DIRS = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east']

/** "north-east" for a direction (dx, dz): north is -z, east is +x. */
function compass (dx, dz) {
  const a = (Math.atan2(-dx, dz) * 180) / Math.PI // 0 = south, 90 = west
  return DIRS[((Math.round(a / 45) % 8) + 8) % 8]
}

/**
 * Which way an eye of ender flew, from where it was seen over time: { dx, dz } (a unit vector), and `down` when it
 * went into the ground instead of up (the stronghold is right here, below). Null when it wasn't seen moving.
 */
function eyeHeading (track) {
  if (!track || track.length < 2) return null
  const a = track[0]; const b = track[track.length - 1]
  const dx = b.x - a.x; const dz = b.z - a.z; const dy = b.y - a.y
  const h = Math.hypot(dx, dz)
  if (h < 0.4 && Math.abs(dy) < 0.4) return null
  if (h < 1.2) return { dx: 0, dz: 0, down: true, near: true }
  return { dx: dx / h, dz: dz / h, down: dy < -0.5, near: dy < -0.5 }
}

/** Where two sight lines cross: { x, z, distance (from the second point) }, or null when they hardly differ. */
function triangulate (p1, d1, p2, d2) {
  const det = d1.dx * d2.dz - d1.dz * d2.dx
  if (Math.abs(det) < 0.035) return null // under two degrees apart: no use
  const t2 = ((p2.x - p1.x) * d1.dz - (p2.z - p1.z) * d1.dx) / det
  const t1 = ((p2.x - p1.x) * d2.dz - (p2.z - p1.z) * d2.dx) / det
  if (t1 < 0 || t2 < 0) return null // they cross behind it
  return { x: p2.x + d2.dx * t2, z: p2.z + d2.dz * t2, distance: t2 }
}

/** What's missing for the search and the frame: eyes (12 for an empty frame, and a couple to throw). */
function needs (inv = {}, { emptyFrames = FRAME_EYES } = {}) {
  const eyes = inv.ender_eye || 0
  const want = emptyFrames + 2
  if (eyes >= want) return []
  const pearls = inv.ender_pearl || 0
  const powder = (inv.blaze_powder || 0) + 2 * (inv.blaze_rod || 0)
  const out = [{ item: 'ender_eye', count: want, why: `eyes of ender (${eyes} of ${want}): each is an ender pearl and blaze powder` }]
  if (pearls + eyes < want) out.push({ item: 'ender_pearl', count: want - eyes, why: `ender pearls (${pearls} of ${want - eyes}): endermen drop them, piglins trade them for gold` })
  if (powder + eyes < want) out.push({ item: 'blaze_rod', count: Math.ceil((want - eyes - powder) / 2), why: 'blaze rods from a nether fortress (each makes two powder)' })
  return out
}

/** What a player takes to the dragon, and what of it is missing: [{ item, count, why }]. */
function dragonKit (inv = {}, equipped = {}) {
  const sum = (re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + c, 0)
  const out = []
  if (!sum(/^(bow|crossbow)$/)) out.push({ item: 'bow', count: 1, why: 'a bow: the crystals on the towers heal the dragon and only arrows reach them' })
  if (sum(/^(arrow|spectral_arrow|tipped_arrow)$/) < 48) out.push({ item: 'arrow', count: 64, why: 'a stack of arrows' })
  if (sum(BUILDING) < 64) out.push({ item: 'cobblestone', count: 96, why: 'blocks to climb the caged towers and to bridge from the arrival platform' })
  if (!/_(chestplate)$/.test(equipped.torso || '') && !sum(/_chestplate$/)) out.push({ item: 'iron_chestplate', count: 1, why: 'armor' })
  if (!sum(/_(sword|axe)$/)) out.push({ item: 'iron_sword', count: 1, why: 'a sword for when it lands' })
  if (!(inv.water_bucket > 0)) out.push({ item: 'water_bucket', count: 1, why: 'a water bucket: the dragon throws you into the air' })
  return out
}

/** Is the dragon sitting on the fountain? (close to the middle, low, as opposed to circling) */
function perched (dragon, centre) {
  if (!dragon?.position) return false
  return Math.hypot(dragon.position.x - centre.x, dragon.position.z - centre.z) < 7 && dragon.position.y < centre.top + 7
}

/** Where its head is: 6.5 blocks ahead of its middle (the only place a sword does full damage). */
function headOf (dragon) {
  const yaw = dragon.yaw || 0
  return new Vec3(dragon.position.x + Math.sin(yaw) * 6.5, dragon.position.y + 0.5, dragon.position.z + Math.cos(yaw) * 6.5)
}

function install (ACTIONS, h, SHORT = {}) {
  const { ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted, collectNearbyDrops, digWithAbort } = h
  const combat = require('./combat')
  const dimName = (bot) => String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, '')
  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
  const ids = (bot, names) => names.map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined)
  const walk = (ctx, goal, ms, label) => gotoGoal(ctx, goal, { timeoutMs: ms, label }).then(() => true, (e) => { if (e.code === 'ABORTED') throw e; return false })
  const props = (b) => { try { return b.getProperties() } catch { return {} } }
  const frames = (bot, max = 96) => bot.findBlocks({ matching: ids(bot, ['end_portal_frame']), maxDistance: max, count: 16 })
  const portalBlocks = (bot, max = 48) => bot.findBlocks({ matching: ids(bot, ['end_portal']), maxDistance: max, count: 24 })

  /** Throw one eye and watch it: { heading, last (where it ended) }. The eye is picked up again if it drops. */
  async function throwEye (ctx) {
    const { bot } = ctx
    const eye = findInventoryItem(bot, 'ender_eye')
    if (!eye) throw new ActionError('MISSING_ITEM', 'No eye of ender to throw (an ender pearl and blaze powder make one).')
    await bot.equip(eye, 'hand')
    const have = new Set(Object.keys(bot.entities))
    await bot.look(bot.entity.yaw, 0.7, true) // up into the open
    bot.activateItem()
    let e = null
    for (let i = 0; i < 30 && !e; i++) { await sleep(50); e = Object.values(bot.entities).find((x) => !have.has(String(x.id)) && x.name === 'eye_of_ender') }
    if (!e) return { heading: null, last: null }
    const track = []
    for (let i = 0; i < 45 && bot.entities[e.id]; i++) { // it flies for about two seconds, then drops or breaks
      track.push({ x: e.position.x, y: e.position.y, z: e.position.z })
      await bot.lookAt(e.position, false).catch(() => {}) // watching it go, like anyone does
      await sleep(80)
    }
    const last = track.at(-1) || null
    if (last) await collectNearbyDrops?.(ctx, new Vec3(last.x, bot.entity.position.y, last.z), 8, 7000, (n) => n === 'ender_eye').catch(() => {})
    return { heading: eyeHeading(track), last }
  }

  ACTIONS.findStronghold = {
    description: 'Search for the stronghold (the way to the End) with eyes of ender: throws one, sees which way it flies and walks that way. Each call is one leg; keep calling it until it finds the portal room. Bring at least 12 eyes plus a few to throw.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      if (dimName(bot) !== 'overworld') throw new ActionError('WRONG_PLACE', 'Strongholds are in the Overworld.')
      const me = bot.entity.position
      const dim = ctx.dimension()
      const known = ctx.places?.stronghold
      const toRoom = async (p) => {
        await walk(ctx, new goals.GoalNear(p.x, p.y + 1, p.z, 3), 150000, 'the portal room')
        const near = frames(bot, 12)[0]
        if (near) { ctx.places?.onStronghold?.(near, dim); return true }
        return false
      }
      if (known && known.dim === dim && await toRoom(known)) return 'You are at the end portal room. activateEndPortal puts the eyes in.'
      const seen = frames(bot, 96).sort((a, b) => a.distanceTo(me) - b.distanceTo(me))[0]
      if (seen) {
        if (await toRoom(seen)) return 'Found the end portal room. activateEndPortal puts the eyes in.'
        return 'The portal room is close but you could not get to it yet. Try again.'
      }
      const t = await throwEye(ctx)
      if (!t.heading) throw new ActionError('NO_SIGNAL', "The eye didn't fly anywhere: it needs open sky above, or there is no stronghold in this part of the world.")
      throwIfAborted(ctx)
      if (t.heading.near) {
        // It went into the ground: the stronghold is below. Dig down to its stone bricks.
        const spot = new Vec3(t.last.x, me.y, t.last.z)
        const brick = bot.findBlocks({ matching: ids(bot, BRICKS), maxDistance: 64, count: 40, point: spot }).filter((p) => p.y < me.y - 3).sort((a, b) => a.distanceTo(spot) - b.distanceTo(spot))[0]
        if (brick) {
          await walk(ctx, new goals.GoalNear(brick.x, brick.y + 1, brick.z, 2), 120000, 'the stronghold below')
          const f = frames(bot, 96).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0]
          if (f && await toRoom(f)) return 'Dug down into the stronghold and found the end portal room. activateEndPortal puts the eyes in.'
          return 'You are in the stronghold now (stone brick corridors). The portal room is not in sight yet: call findStronghold again from deeper inside.'
        }
        await walk(ctx, new goals.GoalNear(Math.floor(t.last.x), Math.max(-40, Math.floor(me.y) - 24), Math.floor(t.last.z), 3), 120000, 'further down')
        return 'The eye went into the ground here, so the stronghold is below. Dug down some of the way: call findStronghold again.'
      }
      const prev = ctx.places?.lastEyeThrow?.(dim)
      ctx.places?.onEyeThrow?.(me, t.heading, dim)
      const cross = prev && Math.hypot(prev.x - me.x, prev.z - me.z) >= 24 ? triangulate(prev, prev, { x: me.x, z: me.z }, t.heading) : null
      const leg = Math.max(40, Math.min(200, cross ? cross.distance : 180))
      const dest = { x: Math.round(me.x + t.heading.dx * leg), z: Math.round(me.z + t.heading.dz * leg) }
      await walk(ctx, new goals.GoalNearXZ(dest.x, dest.z, 6), 140000, 'where the eye pointed')
      const went = Math.round(Math.hypot(bot.entity.position.x - me.x, bot.entity.position.z - me.z))
      return `The eye flew ${compass(t.heading.dx, t.heading.dz)}. Went ${went} blocks that way${cross ? ` (two throws cross about ${Math.round(Math.max(0, cross.distance - went))} blocks further on)` : ''}. Throw again from here: call findStronghold.`
    }
  }

  ACTIONS.activateEndPortal = {
    description: 'In the end portal room of a stronghold: put eyes of ender into the empty frame blocks (12 frames, some already have one). When all are in, the portal to the End opens.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const all = frames(bot, 24)
      if (!all.length) throw new ActionError('NOT_FOUND', 'No end portal frame within 24 blocks. findStronghold gets you to one.')
      ctx.places?.onStronghold?.(all[0], ctx.dimension())
      const empty = all.filter((p) => { const e = props(bot.blockAt(p)).eye; return !(e === true || e === 'true') })
      const eyes = invCounts(bot).ender_eye || 0
      if (ctx.places) ctx.places.framesEmpty = empty.length // how many eyes it really takes: the strategy stops over-collecting
      if (empty.length && eyes < empty.length) throw new ActionError('MISSING_ITEM', `The frame needs ${empty.length} more eye${empty.length > 1 ? 's' : ''} of ender and you have ${eyes}.`)
      let placed = 0
      for (const p of empty.sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))) {
        throwIfAborted(ctx)
        await walk(ctx, new goals.GoalNear(p.x, p.y + 1, p.z, 3), 20000, 'the portal frame')
        const eye = findInventoryItem(bot, 'ender_eye')
        if (!eye) break
        await bot.equip(eye, 'hand')
        const block = bot.blockAt(p)
        await bot.lookAt(p.offset(0.5, 0.85, 0.5), true)
        await bot.activateBlock(block, new Vec3(0, 1, 0)).catch(() => {})
        await sleep(250)
        const e = props(bot.blockAt(p)).eye
        if (e === true || e === 'true') placed++
      }
      await sleep(400)
      if (portalBlocks(bot, 24).length) {
        ctx.places?.onEndPortal?.(true)
        ctx.memory?.addEvent?.('end', 'You opened the end portal.')
        return `Put in ${placed} eye${placed === 1 ? '' : 's'}: the end portal is open. enterEndPortal goes through (take a bow, arrows, blocks, food and a water bucket).`
      }
      const left = frames(bot, 24).filter((p) => { const e = props(bot.blockAt(p)).eye; return !(e === true || e === 'true') }).length
      throw new ActionError('NOT_OPEN', left ? `${left} frame${left > 1 ? 's' : ''} still empty (put in ${placed}).` : `All the eyes are in but the portal did not open: only ${all.length} of 12 frames are here, or one faces the wrong way.`)
    }
  }

  ACTIONS.enterEndPortal = {
    description: 'Walk into an end portal: in the stronghold it takes you to the End; in the End (once the dragon is dead) the fountain in the middle takes you home.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const before = dimName(bot)
      const me = bot.entity.position
      let p = portalBlocks(bot, 48).sort((a, b) => a.distanceTo(me) - b.distanceTo(me))[0]
      if (!p && before === 'end') { // the fountain is in the middle of the island
        await walk(ctx, new goals.GoalNearXZ(0, 0, 6), 120000, 'the middle of the island')
        p = portalBlocks(bot, 48).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0]
      }
      if (!p) throw new ActionError('NOT_FOUND', before === 'end' ? 'The way home only opens when the dragon is dead.' : 'No open end portal near. findStronghold and activateEndPortal come first.')
      await walk(ctx, new goals.GoalNear(p.x, p.y + 1, p.z, 2), 60000, 'the portal')
      await bot.lookAt(p.offset(0.5, 0.2, 0.5), true)
      bot.setControlState('forward', true)
      try {
        for (let i = 0; i < 80 && dimName(bot) === before; i++) {
          throwIfAborted(ctx)
          if (i % 10 === 0) await bot.lookAt(p.offset(0.5, 0.2, 0.5), true).catch(() => {})
          bot.setControlState('jump', i > 20 && i % 10 < 3) // over the rim if it's in the way
          await sleep(50)
        }
      } finally { bot.setControlState('forward', false); bot.setControlState('jump', false) }
      if (dimName(bot) === before) throw new ActionError('NOT_THROUGH', 'Got to the portal but did not fall in. Try again from the edge.')
      await sleep(1500)
      ctx.places?.onDimension?.(dimName(bot))
      if (dimName(bot) === 'end') return 'You are in the End. The dragon is here: fightDragon (crystals on the towers first).'
      ctx.memory?.addEvent?.('end', 'You came home from the End.')
      return 'Through the fountain: you are back home in the Overworld.'
    }
  }

  ACTIONS.fightDragon = {
    maxMs: () => 240000, // fights for 150 s a call, after getting ready
    description: 'Fight the ender dragon (in the End). Shoots the healing crystals off the towers, climbs to the caged ones, then arrows at the dragon in the air and the sword on its head when it lands. One call is a few minutes of the fight: call it again until the dragon is dead.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      if (dimName(bot) !== 'end') throw new ActionError('WRONG_PLACE', 'The dragon is in the End.')
      const prof = ctx.intel?.combatProfile?.()
      const deadline = Date.now() + 150000
      const bedrock = bot.findBlocks({ matching: ids(bot, ['bedrock']), maxDistance: 80, count: 80, point: new Vec3(0, 64, 0) }).filter((b) => Math.hypot(b.x, b.z) < 6)
      const centre = { x: 0.5, z: 0.5, top: bedrock.length ? Math.max(...bedrock.map((b) => b.y)) + 1 : 68, ground: bedrock.length ? Math.min(...bedrock.map((b) => b.y)) + 1 : 63 }
      const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
      const report = { crystals: 0, arrows: 0, hits: 0, cages: 0 }
      const tries = new Map()
      const opened = ctx.places?.openedCages || new Set()
      const aim = { lastSwap: 0, lastAttack: 0, strafeDir: null, nextStrafeSwitch: Infinity } // no strafing next to the void
      const cagedAt = (pos) => {
        const c = pos.floored()
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 2; dy++) if (bot.blockAt(c.offset(dx, dy, dz))?.name === 'iron_bars') return true
        return false
      }
      const key = (c) => `${Math.round(c.position.x)},${Math.round(c.position.z)}`
      const blocks = () => bot.inventory.items().filter((i) => BUILDING.test(i.name)).reduce((a, i) => a + i.count, 0)
      const summary = (lead) => `${lead} This round: ${report.crystals} crystal${report.crystals === 1 ? '' : 's'} destroyed${report.cages ? `, ${report.cages} cage opened` : ''}, ${report.arrows} arrows shot, ${report.hits} sword hits on the dragon.`
      // From the arrival platform (out at x 100) onto the island.
      if (flat(bot.entity.position, centre) > 46) await walk(ctx, new goals.GoalNearXZ(0, 0, 14), 60000, 'the island')
      let noDragon = 0
      let lastSwing = 0
      while (Date.now() < deadline) {
        throwIfAborted(ctx)
        const me = bot.entity.position
        const all = Object.values(bot.entities)
        const dragon = all.find((e) => e.name === 'ender_dragon')
        if (!dragon) {
          if (portalBlocks(bot, 80).length || ++noDragon > 16) {
            const dead = portalBlocks(bot, 80).length > 0
            if (dead) { ctx.places?.onDragon?.(true); ctx.memory?.addEvent?.('end', 'The ender dragon is dead.') }
            return summary(dead ? 'The dragon is dead. The fountain in the middle is the way home (enterEndPortal).' : 'No dragon in sight from here.')
          }
          await sleep(500); continue
        }
        noDragon = 0
        // Stay alive first: eat when hurt, out of the purple breath.
        const kit = combat.readKit(bot)
        if (bot.health <= 10) {
          const foods = bot.registry.foodsByName || {}
          const item = kit.gap || kit.egap || kit.drink.healing || bot.inventory.items().filter((i) => foods[i.name] && !/rotten|spider_eye|poisonous|pufferfish/.test(i.name)).sort((a, b) => (foods[b.name].foodPoints || 0) - (foods[a.name].foodPoints || 0))[0]
          if (item) { await combat.consume(bot, item, ctx.signal).catch(() => {}); continue }
        }
        const breath = all.find((e) => /^(area_effect_cloud|dragon_fireball)$/.test(e.name || '') && e.position.distanceTo(me) < 5.5)
        if (breath) {
          const away = me.minus(breath.position); const n = Math.max(0.1, Math.hypot(away.x, away.z))
          await walk(ctx, new goals.GoalNearXZ(Math.round(me.x + (away.x / n) * 9), Math.round(me.z + (away.z / n) * 9), 2), 5000, 'out of the breath')
          continue
        }
        const canShoot = Boolean((kit.bow || kit.crossbow) && kit.arrows > 0)
        const crystals = all.filter((e) => e.name === 'end_crystal' && (tries.get(e.id) || 0) < 8).sort((a, b) => flat(a.position, me) - flat(b.position, me))
        const free = crystals.filter((c) => opened.has(key(c)) || !cagedAt(c.position))
        if (free.length && canShoot) {
          const c = free[0]
          const d = flat(c.position, me)
          if (d < 14 || d > 62 || !safeSee(bot, c)) { // from near the middle every tower top is in view
            const u = { x: c.position.x - centre.x, z: c.position.z - centre.z }; const n = Math.max(1, Math.hypot(u.x, u.z))
            await walk(ctx, new goals.GoalNearXZ(Math.round(centre.x + (u.x / n) * 9), Math.round(centre.z + (u.z / n) * 9), 3), 25000, 'a spot to shoot from')
            if (!safeSee(bot, c)) tries.set(c.id, (tries.get(c.id) || 0) + 3)
          }
          tries.set(c.id, (tries.get(c.id) || 0) + 1)
          if (await combat.shoot(ctx, c, kit, aim, { ranged: true }, prof).catch(() => false)) report.arrows++
          await sleep(900) // the arrow's flight
          if (!bot.entities[c.id]) report.crystals++
          continue
        }
        const caged = crystals.filter((c) => !opened.has(key(c)) && cagedAt(c.position))
        if (caged.length && canShoot) {
          const c = caged[0]
          const height = Math.ceil(c.position.y - centre.ground) + 2
          if (blocks() < height + 4) return summary(`Two towers keep their crystal in an iron cage, and climbing one takes ${height + 4} blocks (you have ${blocks()}): mine some end stone, then fightDragon again.`)
          if (deadline - Date.now() < 100000) return summary('A caged crystal is next (a climb): call fightDragon again.')
          await openCage(ctx, c, centre)
          opened.add(key(c))
          if (ctx.places) ctx.places.openedCages = opened
          report.cages++
          continue
        }
        // The dragon itself.
        if (perched(dragon, centre)) {
          const head = headOf(dragon)
          const weapon = kit.sword || kit.axe || kit.melee
          if (weapon) await combat.hold(bot, weapon)
          if (flat(head, me) > 3) await walk(ctx, new goals.GoalNearXZ(Math.round(head.x), Math.round(head.z), 2), 4000, "the dragon's head")
          await bot.lookAt(head, true).catch(() => {})
          const cd = combat.attackCooldown(bot)
          if (Date.now() - lastSwing >= cd && bot.entity.position.offset(0, 1.6, 0).distanceTo(head) <= 3.6) {
            // Its head is its own target (a box a block across): full damage there, a quarter anywhere else.
            bot.attack({ id: dragon.id + 1, position: head.offset(0, -0.5, 0), width: 1, height: 1 })
            lastSwing = Date.now(); report.hits++
          }
          await sleep(60)
          continue
        }
        if (canShoot && dragon.position.distanceTo(me) < 60 && safeSee(bot, dragon)) {
          if (await combat.shoot(ctx, dragon, kit, aim, { ranged: true }, prof).catch(() => false)) report.arrows++
          continue
        }
        // Nothing to shoot at: wait near the fountain (not on it) for it to land.
        if (flat(me, centre) > 14 || flat(me, centre) < 5) await walk(ctx, new goals.GoalNearXZ(8, 0, 2), 20000, 'a spot by the fountain')
        await bot.lookAt(dragon.position, false).catch(() => {})
        await sleep(400)
      }
      return summary('The dragon is still alive: call fightDragon again.')
    }
  }

  const safeSee = (bot, e) => { try { return combat.canSee(bot, e) !== false } catch { return true } }

  /** Climb beside a caged tower on the side facing the middle, break the bars there, and come back down. */
  async function openCage (ctx, crystal, centre) {
    const { bot } = ctx
    const c = crystal.position.floored()
    const u = { x: centre.x - c.x, z: centre.z - c.z }
    const step = Math.abs(u.x) > Math.abs(u.z) ? new Vec3(Math.sign(u.x), 0, 0) : new Vec3(0, 0, Math.sign(u.z))
    let r = 1
    while (r < 8 && bot.blockAt(c.offset(step.x * r, -2, step.z * r))?.name === 'obsidian') r++
    const base = c.offset(step.x * (r + 1), 0, step.z * (r + 1))
    let groundY = c.y
    while (groundY > centre.ground - 20 && bot.blockAt(new Vec3(base.x, groundY - 1, base.z))?.boundingBox !== 'block') groundY--
    await walk(ctx, new goals.GoalNear(base.x, groundY, base.z, 1), 40000, 'the foot of the tower')
    for (let guard = 0; guard < 6 && bot.entity.position.y < c.y - 0.5; guard++) {
      throwIfAborted(ctx)
      const need = Math.ceil(c.y - bot.entity.position.y)
      const before = bot.entity.position.y
      await ACTIONS.pillarUp.run(ctx, { height: Math.min(30, need) }).catch((e) => { if (e.code === 'ABORTED') throw e })
      if (bot.entity.position.y - before < 1) break
    }
    // The bars it can reach from here.
    for (let pass = 0; pass < 2; pass++) {
      const eye = bot.entity.position.offset(0, 1.6, 0)
      const bars = []
      for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) for (let dy = -1; dy <= 3; dy++) { const b = bot.blockAt(c.offset(dx, dy, dz)); if (b?.name === 'iron_bars' && b.position.offset(0.5, 0.5, 0.5).distanceTo(eye) <= 4.5) bars.push(b) }
      for (const b of bars.sort((x, y) => x.position.distanceTo(eye) - y.position.distanceTo(eye))) { throwIfAborted(ctx); await digWithAbort(ctx, b).catch((e) => { if (e.code === 'ABORTED') throw e }) }
    }
    // Down the way it came: dig its own pillar out from under itself.
    for (let i = 0; i < 110 && bot.entity.position.y > groundY + 1.2; i++) {
      throwIfAborted(ctx)
      const below = bot.blockAt(bot.entity.position.offset(0, -0.5, 0))
      if (!below || below.boundingBox !== 'block' || below.name === 'obsidian' || below.name === 'bedrock') break
      await digWithAbort(ctx, below).catch((e) => { if (e.code === 'ABORTED') throw e })
      await sleep(350)
    }
  }

  SHORT.findStronghold = 'one leg of the search for the stronghold: throw an eye of ender and follow it'
  SHORT.activateEndPortal = 'put eyes of ender into the end portal frame'
  SHORT.enterEndPortal = 'walk into the end portal (to the End, or home after the dragon)'
  SHORT.fightDragon = 'fight the ender dragon: crystals first, then the dragon'
}

/**
 * Answers the End credits (the respawn request) a moment after they start. Mineflayer answers them too, under an old
 * field name; checked with the 26.1 serialiser, both come out as the same bytes (0c 00), so this is a second answer
 * in case the first went out too early, not a fix for a wrong packet. A second respawn request does nothing.
 */
function watchCredits (bot) {
  bot._client.on('game_state_change', (p) => {
    if (p.reason !== 4 && p.reason !== 'win_game') return
    setTimeout(() => { try { bot._client.write('client_command', { actionId: 0, action: 0, payload: 0 }) } catch { /* an older version: the library's own answer went out */ } }, 300)
  })
}

module.exports = { install, eyeHeading, triangulate, needs, dragonKit, perched, headOf, compass, watchCredits, FRAME_EYES, BRICKS }
