'use strict'

/**
 * farming.js — food that keeps coming, the way players do it:
 *
 *   plantCrops     a field next to water: punch grass for seeds if it has none, till with a hoe, plant. With no water
 *                  nearby it pours its water bucket into a hole in the middle (or plants dry, which grows slower).
 *                  The field goes on its mental map (places.farms), so it comes back to it.
 *   harvestCrops   ripe crops on its own field (or a field its owner sent it to): break, pick up, replant.
 *                  Bone meal on the rest when nothing is ripe and it has some. Never someone else's field.
 *   breedAnimals   two adults of a kind, fed their food (wheat for cows and sheep, carrots for pigs, seeds for
 *                  chickens): a calf. Not pets, named mobs or animals in someone's pen.
 *
 * The pure parts (crop rules, picking a field, ripeness) are unit-tested; install() adds the actions.
 */

const { Vec3 } = require('vec3')

/** crop block → seed item, ripe age, soil */
const CROPS = {
  wheat: { seed: 'wheat_seeds', ripe: 7, soil: 'farmland', product: 'wheat' },
  carrots: { seed: 'carrot', ripe: 7, soil: 'farmland', product: 'carrot' },
  potatoes: { seed: 'potato', ripe: 7, soil: 'farmland', product: 'potato' },
  beetroots: { seed: 'beetroot_seeds', ripe: 3, soil: 'farmland', product: 'beetroot' },
  nether_wart: { seed: 'nether_wart', ripe: 3, soil: 'soul_sand', product: 'nether_wart' }
}
const SEED_TO_CROP = Object.fromEntries(Object.entries(CROPS).map(([crop, c]) => [c.seed, crop]))
const TILLABLE = /^(dirt|grass_block|dirt_path|coarse_dirt|rooted_dirt)$/
const GRASS = /^(short_grass|grass|tall_grass|fern|large_fern)$/
/** Breeding food per animal (any one of them). */
const BREED_FOOD = {
  cow: ['wheat'], mooshroom: ['wheat'], sheep: ['wheat'], goat: ['wheat'],
  pig: ['carrot', 'potato', 'beetroot'], chicken: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds', 'torchflower_seeds', 'pitcher_pod'],
  rabbit: ['carrot', 'golden_carrot', 'dandelion']
}

const ageOf = (block) => { const a = block?.getProperties?.().age; return a === undefined ? null : Number(a) }
const isRipe = (block) => Boolean(CROPS[block?.name]) && ageOf(block) >= CROPS[block.name].ripe

/** The seed it would plant: what the field grows if it knows, else the one it has most of. */
function seedFor (inv, crop = null) {
  if (crop && CROPS[crop] && (inv[CROPS[crop].seed] || 0) > 0) return CROPS[crop].seed
  const have = Object.keys(SEED_TO_CROP).filter((s) => s !== 'nether_wart' && (inv[s] || 0) > 0).sort((a, b) => inv[b] - inv[a])
  return have[0] || null
}

/**
 * Where to plant: tillable blocks with air above, within 4 blocks of water on the same level (hydrated), nearest the
 * water first; or anywhere near the centre if there's no water. cells: [{ pos, name, above, water }]
 */
function pickField (cells, { max = 9, center } = {}) {
  const ok = cells.filter((c) => (TILLABLE.test(c.name) || c.name === 'farmland') && c.above === 'air')
  const wet = ok.filter((c) => c.water)
  const tilled = (c) => (c.name === 'farmland' ? 0 : 1) // bare farmland first: no hoe work, and it's its old field
  const list = (wet.length ? wet : ok).sort((a, b) => tilled(a) - tilled(b) || (a.waterDist ?? 9) - (b.waterDist ?? 9) || (center ? a.pos.distanceTo(center) - b.pos.distanceTo(center) : 0))
  return { cells: list.slice(0, max), hydrated: wet.length > 0 }
}

/** Adults it could pair for breeding, by kind, not on cooldown or protected. mobs: [{ id, name, baby, protected }] */
function breedingPairs (mobs, inv, { cooldown = new Map(), now = Date.now() } = {}) {
  const out = []
  for (const [kind, foods] of Object.entries(BREED_FOOD)) {
    const food = foods.find((f) => (inv[f] || 0) >= 2)
    if (!food) continue
    const adults = mobs.filter((m) => m.name === kind && !m.baby && !m.protected && now - (cooldown.get(m.id) || 0) > 5 * 60000)
    if (adults.length >= 2) out.push({ kind, food, ids: adults.slice(0, 2).map((m) => m.id) })
  }
  return out
}

function install (ACTIONS, h, SHORT = {}) {
  const { argNumber, argString, ActionError, sleep, gotoGoal, goals, digWithAbort, findInventoryItem, throwIfAborted, collectNearbyDrops } = h
  const bred = new Map() // entity id → when it was last fed (vanilla: 5 minutes before it can breed again)

  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
  const near = (ctx, pos, range = 3) => gotoGoal(ctx, new goals.GoalNear(pos.x, pos.y, pos.z, range), { timeoutMs: 20000, label: 'farm' })
  const hold = async (bot, name) => { const it = findInventoryItem(bot, name); if (!it) return false; await bot.equip(it, 'hand'); return true }
  const useOn = async (bot, block) => { await bot.lookAt(block.position.offset(0.5, 1, 0.5), true); await bot.activateBlock(block, new Vec3(0, 1, 0)) }
  const someoneElses = (ctx, pos) => { try { return ctx.etiquette?.builtUp?.(pos) || null } catch { return null } }

  /** Punch grass nearby until it has `want` seeds (seeds drop from about one grass in eight). */
  async function gatherSeeds (ctx, want, budgetMs = 90000) {
    const { bot } = ctx
    const ids = bot.registry.blocksArray.filter((b) => GRASS.test(b.name)).map((b) => b.id)
    const started = Date.now()
    let broken = 0
    while (Date.now() - started < budgetMs && broken < 60) {
      throwIfAborted(ctx)
      const seeds = Object.entries(invCounts(bot)).filter(([n]) => SEED_TO_CROP[n] && n !== 'nether_wart').reduce((a, [, c]) => a + c, 0)
      if (seeds >= want) break
      const found = bot.findBlock({ matching: ids, maxDistance: 24 })
      if (!found) break
      if (bot.entity.position.distanceTo(found.position) > 4) await near(ctx, found.position, 2).catch((e) => { if (e.code === 'ABORTED') throw e })
      const b = bot.blockAt(found.position)
      if (b && GRASS.test(b.name)) { await digWithAbort(ctx, b).catch((e) => { if (e.code === 'ABORTED') throw e }); broken++ }
      if (broken % 6 === 0) await collectNearbyDrops(ctx, bot.entity.position, 6, 4000, (e) => /seeds/.test(e.getDroppedItem?.()?.name || '')).catch(() => {})
    }
    await collectNearbyDrops(ctx, bot.entity.position, 8, 5000).catch(() => {})
    return broken
  }

  /** Water within 24 blocks of `from` with tillable ground beside it on the same level: a good field centre. */
  function waterSpot (bot, from) {
    const id = bot.registry.blocksByName.water?.id
    if (id === undefined) return null
    // Around where it started, not where the grass took it.
    for (const w of bot.findBlocks({ point: from, matching: [id], maxDistance: 24, count: 40 })) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const side = bot.blockAt(w.offset(dx, 0, dz))
        if (side && TILLABLE.test(side.name) && bot.blockAt(w.offset(dx, 1, dz))?.name === 'air') return w
      }
    }
    return null
  }

  /** The cells around `center` it could farm, with water distance. */
  function survey (bot, center, radius = 6) {
    const water = bot.findBlocks({ matching: [bot.registry.blocksByName.water?.id].filter((x) => x !== undefined), maxDistance: radius + 4, count: 40 })
    const cells = []
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (const dy of [-1, 0, -2]) {
          const pos = center.offset(dx, dy, dz).floored()
          const b = bot.blockAt(pos)
          const above = bot.blockAt(pos.offset(0, 1, 0))
          if (!b || !above || !(TILLABLE.test(b.name) || b.name === 'farmland') || above.name !== 'air') continue // bare farmland: just plant
          // Hydrated: water within 4 blocks across, on the same level (or one up).
          const wd = Math.min(99, ...water.filter((w) => (w.y === pos.y || w.y === pos.y + 1) && Math.abs(w.x - pos.x) <= 4 && Math.abs(w.z - pos.z) <= 4).map((w) => Math.max(Math.abs(w.x - pos.x), Math.abs(w.z - pos.z))))
          cells.push({ pos, name: b.name, above: above.name, water: wd <= 4, waterDist: wd })
          break
        }
      }
    }
    return cells
  }

  ACTIONS.plantCrops = {
    description: 'Start (or extend) a crop field: punches grass for seeds if you have none, tills next to water with your hoe and plants. Wheat makes bread and feeds cows and sheep; carrots and potatoes are food themselves. It remembers the field so you can harvestCrops later.',
    params: { crop: 'optional: wheat|carrots|potatoes|beetroots (default: the seeds you have)', size: 'number, optional (default 9, max 24)' },
    async run (ctx, args) {
      const { bot } = ctx
      const size = Math.max(1, Math.min(24, argNumber(args, 'size', { def: 9 })))
      const hoe = bot.inventory.items().find((i) => /_hoe$/.test(i.name))
      if (!hoe) throw new ActionError('MISSING_ITEM', 'You need a hoe to till the ground: obtainItem wooden_hoe (2 planks + 2 sticks).')
      const start = bot.entity.position.floored() // where it decided to farm (gathering seeds may take it away)
      let inv = invCounts(bot)
      const want = argString(args, 'crop', { def: '' }).toLowerCase().replace(/s?$/, '') // "carrots" → "carrot"
      const crop = Object.keys(CROPS).find((c) => c.startsWith(want) && want) || null
      if (!seedFor(inv, crop)) {
        if (crop && crop !== 'wheat') throw new ActionError('MISSING_ITEM', `You have nothing to plant ${crop} with (${CROPS[crop].seed}).`)
        ctx.say?.('need seeds first')
        await gatherSeeds(ctx, Math.min(size, 8))
        inv = invCounts(bot)
        if (!seedFor(inv, crop)) throw new ActionError('NOT_FOUND', 'Punched the grass around here but got no seeds. Try somewhere grassier, or get carrots/potatoes from a village.')
      }
      // By water if there's any close by (open ground on its level next to it), else where it started.
      const center = waterSpot(bot, start) || start
      if (bot.entity.position.distanceTo(center) > 6) await near(ctx, center, 3).catch((e) => { if (e.code === 'ABORTED') throw e })
      let { cells, hydrated } = pickField(survey(bot, center), { max: size, center })
      if (!hydrated && findInventoryItem(bot, 'water_bucket') && cells.length) {
        // Pour water into a hole in the middle of the field, like players do: one source waters a 9x9.
        const mid = cells[0].pos
        const b = bot.blockAt(mid)
        if (b && !someoneElses(ctx, mid)) {
          await near(ctx, mid, 3).catch(() => {})
          await digWithAbort(ctx, b).catch(() => {})
          await hold(bot, 'water_bucket')
          const below = bot.blockAt(mid.offset(0, -1, 0))
          if (below) { await bot.lookAt(mid.offset(0.5, 0.2, 0.5), true); await bot.activateBlock(below, new Vec3(0, 1, 0)).catch(() => {}) }
          await sleep(400)
          ;({ cells, hydrated } = pickField(survey(bot, center), { max: size, center }))
        }
      }
      if (!cells.length) throw new ActionError('NO_SPACE', 'No open dirt or grass here to till. Find a flat grassy spot (ideally by water).')
      let planted = 0
      let tilled = 0
      for (const cell of cells) {
        throwIfAborted(ctx)
        if (someoneElses(ctx, cell.pos)) continue // not in someone's garden
        const seed = seedFor(invCounts(bot), crop)
        if (!seed) break
        if (bot.entity.position.distanceTo(cell.pos) > 4) await near(ctx, cell.pos, 3).catch((e) => { if (e.code === 'ABORTED') throw e })
        let soil = bot.blockAt(cell.pos)
        if (soil && TILLABLE.test(soil.name)) {
          await hold(bot, hoe.name)
          await useOn(bot, soil).catch(() => {})
          await sleep(150)
          soil = bot.blockAt(cell.pos)
          if (soil?.name === 'farmland') tilled++
        }
        if (soil?.name !== 'farmland' || bot.blockAt(cell.pos.offset(0, 1, 0))?.name !== 'air') continue
        await hold(bot, seed)
        await useOn(bot, soil).catch(() => {})
        await sleep(150)
        if (CROPS[bot.blockAt(cell.pos.offset(0, 1, 0))?.name]) planted++
      }
      if (!planted) throw new ActionError('FAILED', `Couldn't plant anything here${tilled ? ` (tilled ${tilled})` : ''}: the ground didn't take the seeds.`)
      const plantedCrop = SEED_TO_CROP[seedFor(inv, crop)] || crop || 'wheat'
      ctx.places?.onFarm?.(cells[0].pos, ctx.dimension(), plantedCrop, planted)
      return `Planted ${planted} ${plantedCrop}${hydrated ? ' next to water' : ' (no water nearby: it grows slower)'}. Come back in a while and harvestCrops.`
    }
  }

  ACTIONS.harvestCrops = {
    description: 'Harvest the ripe crops on your field and replant them (bone meal on the rest if nothing is ripe and you have some). Only your own fields, unless the field\'s owner asked you.',
    params: { radius: 'number, optional (default 12)', anyField: 'optional boolean: also fields that are not yours (only when their owner asked you)' },
    async run (ctx, args) {
      const { bot } = ctx
      const radius = Math.max(4, Math.min(32, argNumber(args, 'radius', { def: 12 })))
      const dim = ctx.dimension()
      const mine = (pos) => Boolean(args.anyField) || ctx.places?.isFarm?.(pos, dim)
      const ids = Object.keys(CROPS).map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined)
      const all = bot.findBlocks({ matching: ids, maxDistance: radius, count: 200 }).map((p) => bot.blockAt(p)).filter(Boolean)
      const ours = all.filter((b) => mine(b.position))
      if (!ours.length) throw new ActionError('NOT_FOUND', all.length ? 'Those crops aren\'t yours: leave someone else\'s field alone.' : 'No crops around here. plantCrops to start a field.')
      const ripe = ours.filter(isRipe).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))
      if (!ripe.length) {
        const bm = findInventoryItem(bot, 'bone_meal')
        if (!bm) throw new ActionError('NOT_READY', `Nothing ripe yet (${ours.length} growing). Come back later.`)
        let used = 0
        for (const b of ours.slice(0, Math.min(6, bm.count))) {
          throwIfAborted(ctx)
          await near(ctx, b.position, 3).catch(() => {})
          await hold(bot, 'bone_meal')
          await bot.lookAt(b.position.offset(0.5, 0.5, 0.5), true)
          await bot.activateBlock(bot.blockAt(b.position)).catch(() => {})
          used++
          await sleep(200)
        }
        return `Nothing ripe yet: used ${used} bone meal on the crops.`
      }
      let harvested = 0
      let replanted = 0
      for (const b of ripe) {
        throwIfAborted(ctx)
        const crop = b.name
        const pos = b.position.clone()
        if (bot.entity.position.distanceTo(pos) > 4) await near(ctx, pos, 3).catch((e) => { if (e.code === 'ABORTED') throw e })
        const now = bot.blockAt(pos)
        if (!isRipe(now)) continue
        await digWithAbort(ctx, now).catch((e) => { if (e.code === 'ABORTED') throw e })
        harvested++
        await sleep(120)
        const soil = bot.blockAt(pos.offset(0, -1, 0))
        if (soil?.name === CROPS[crop].soil && bot.blockAt(pos)?.name === 'air' && await hold(bot, CROPS[crop].seed).catch(() => false)) {
          await useOn(bot, soil).catch(() => {})
          await sleep(120)
          if (bot.blockAt(pos)?.name === crop) replanted++
        }
      }
      await collectNearbyDrops(ctx, bot.entity.position, radius, 8000).catch(() => {})
      ctx.places?.onHarvest?.(ripe[0].position, dim)
      return `Harvested ${harvested} crops and replanted ${replanted}.`
    }
  }

  ACTIONS.breedAnimals = {
    description: 'Feed two adult animals of a kind so they have a baby: cows/sheep/goats with wheat, pigs with carrots/potatoes/beetroot, chickens with seeds, rabbits with carrots. A steady supply of meat, leather and wool. Not pets, named animals or animals in someone else\'s pen.',
    params: { animal: 'optional: cow|sheep|pig|chicken|rabbit|goat (default: whichever you can)' },
    async run (ctx, args) {
      const { bot } = ctx
      const inv = invCounts(bot)
      const me = bot.entity.position
      const wantKind = argString(args, 'animal', { def: '' }).toLowerCase().replace(/s$/, '')
      const mobs = Object.values(bot.entities).filter((e) => e.position && e.position.distanceTo(me) < 24 && BREED_FOOD[e.name])
        .map((e) => ({ id: e.id, name: e.name, baby: e.metadata?.[16] === true, protected: Boolean((() => { try { return ctx.etiquette?.protectedMob?.(e) } catch { return null } })()) }))
      const pairs = breedingPairs(mobs, inv, { cooldown: bred }).filter((p) => !wantKind || p.kind === wantKind)
      if (!pairs.length) {
        const kinds = wantKind ? [wantKind] : Object.keys(BREED_FOOD)
        const food = kinds.map((k) => BREED_FOOD[k]?.[0]).filter(Boolean)
        throw new ActionError('NOT_FOUND', `No pair to breed here: you need two adult ${wantKind || 'animals'} of the same kind nearby and 2 of their food (${[...new Set(food)].join(', ')}).`)
      }
      const p = pairs[0]
      for (const id of p.ids) {
        throwIfAborted(ctx)
        const e = bot.entities[id]
        if (!e) continue
        await gotoGoal(ctx, new goals.GoalFollow(e, 2), { timeoutMs: 15000, label: `the ${p.kind}` }).catch((err) => { if (err.code === 'ABORTED') throw err })
        await hold(bot, p.food)
        await bot.lookAt(e.position.offset(0, (e.height || 1) * 0.7, 0), true)
        await bot.activateEntity(e).catch(() => {})
        bred.set(id, Date.now())
        await sleep(300)
      }
      return `Fed two ${p.kind}s ${p.food.replace(/_/g, ' ')}: a baby should come along.`
    }
  }

  SHORT.plantCrops = 'start a crop field by water (gets seeds from grass, needs a hoe)'
  SHORT.harvestCrops = 'harvest and replant your ripe crops'
  SHORT.breedAnimals = 'feed two animals to breed them (wheat: cows/sheep, carrots: pigs, seeds: chickens)'
}

module.exports = { install, CROPS, SEED_TO_CROP, BREED_FOOD, TILLABLE, isRipe, ageOf, seedFor, pickField, breedingPairs }
