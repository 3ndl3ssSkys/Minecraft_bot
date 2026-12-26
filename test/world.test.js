'use strict'
// Run with: npm test   (or node test/world.test.js)
// Covers: the nether portal (nether.js), brewing and the anvil (stations.js), taming and mounting (animals.js),
// leading a player and directions (guide.js, places.js, chatcontext.whereLines), and the Nether options (strategy.js).
const path = require('path')
const assert = require('assert')
const { Vec3 } = require('vec3')
const registry = require('minecraft-data')('1.21.4')
const nether = require(path.join(__dirname, '..', 'nether.js'))
const stations = require(path.join(__dirname, '..', 'stations.js'))
const animals = require(path.join(__dirname, '..', 'animals.js'))
const guide = require(path.join(__dirname, '..', 'guide.js'))
const { Places } = require(path.join(__dirname, '..', 'places.js'))
const chatcontext = require(path.join(__dirname, '..', 'chatcontext.js'))
const { options } = require(path.join(__dirname, '..', 'strategy.js'))

class ActionError extends Error { constructor (code, msg) { super(msg); this.code = code } }
const it = (name, count = 1) => ({ name, count, type: registry.itemsByName[name].id })
const helpers = (items, extra = {}) => ({
  ActionError,
  argString: (a, k, { def } = {}) => { const v = a?.[k]; if (v === undefined || v === '') { if (def !== undefined) return def; throw new ActionError('INVALID_ARGS', k) } return String(v) },
  sleep: async () => {},
  goals: { GoalNear: class { constructor (x, y, z) { Object.assign(this, { x, y, z }) } }, GoalNearXZ: class { constructor (x, z) { Object.assign(this, { x, z }) } }, GoalFollow: class { constructor (e) { this.e = e } }, GoalBlock: class { constructor (x, y, z) { Object.assign(this, { x, y, z }) } } },
  gotoGoal: async () => {},
  findInventoryItem: (b, name) => items.find((i) => i.name === name && i.count > 0) || null,
  throwIfAborted: () => {},
  ...extra
})

;(async () => {
  // ---- Nether portal ----
  assert.deepEqual(nether.needs({ obsidian: 10, cobblestone: 20, flint_and_steel: 1 }), [])
  assert.equal(nether.needs({ obsidian: 10, flint_and_steel: 1 })[0].count, 14, 'no spare blocks: the corners are obsidian too')
  assert.deepEqual(nether.needs({ obsidian: 14 }).map((n) => n.item), ['flint_and_steel'])
  const f = nether.frame(new Vec3(0, 64, 0), 'x')
  assert.equal(f.obsidian.length, 10)
  assert.equal(f.corners.length, 4)
  assert.equal(f.inside.length, 6)
  // Every block in the order has something to be placed against (the ground, or one placed before it).
  const placedSet = new Set()
  for (const o of f.order) {
    const k = (p) => `${p.x},${p.y},${p.z}`
    const support = o.pos.y === 64 || [[1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 1, 0]].some((d) => placedSet.has(k(o.pos.offset(...d))))
    assert.ok(support, `nothing to place ${k(o.pos)} against`)
    placedSet.add(k(o.pos))
  }
  // A flat world: a site is found beside it, never on top of it.
  const world = new Map()
  const blockAt = (p) => { const k = `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`; return world.get(k) || (p.y < 64 ? { name: 'stone', boundingBox: 'block' } : { name: 'air', boundingBox: 'empty' }) }
  const site = nether.findSite(blockAt, new Vec3(0.5, 64, 0.5))
  assert.ok(site && nether.siteFree(blockAt, site.origin, site.axis))
  assert.ok(!nether.frame(site.origin, site.axis).order.some((o) => o.pos.x === 0 && o.pos.z === 0), 'not where it stands')
  world.set('0,64,2', { name: 'oak_log', boundingBox: 'block' })
  assert.ok(!nether.siteFree(blockAt, new Vec3(-1, 64, 2), 'x'), 'a tree in the way')
  // The actions with a fake bot: the frame goes up in order, it lights, the portal is remembered; then it walks through.
  let items = [it('obsidian', 10), it('cobblestone', 8), it('flint_and_steel')]
  const placed = []
  const portals = []
  const bot = {
    registry, entity: { position: new Vec3(0.5, 64, 0.5) }, game: { dimension: 'overworld' }, inventory: { items: () => items.filter((i) => i.count > 0) },
    blockAt, async equip () {}, async lookAt () {},
    async activateBlock () { for (const p of nether.frame(site0.origin, site0.axis).inside) world.set(`${p.x},${p.y},${p.z}`, { name: 'nether_portal', boundingBox: 'empty', position: p }) },
    findBlock: () => { const p = [...world.entries()].find(([, b]) => b.name === 'nether_portal'); return p ? { position: p[1].position } : null }
  }
  world.delete('0,64,2')
  { // it dug up what it stands on: nothing level right here any more, so a few steps on
    const holes = (p) => (Math.abs(p.x) <= 7 && Math.abs(p.z) <= 7 && (Math.floor(p.x) + Math.floor(p.z)) % 3 === 0 && p.y < 64 && p.y >= 62 ? { name: 'air', boundingBox: 'empty' } : blockAt(p))
    const feet = new Vec3(0.5, 64, 0.5)
    assert.equal(nether.findSite(holes, feet), null)
    const further = nether.findSiteAround(holes, feet)
    assert.ok(further && nether.siteFree(holes, further.origin, further.axis) && further.origin.distanceTo(feet) < 24)
    assert.deepEqual(nether.findSiteAround(blockAt, feet), nether.findSite(blockAt, feet), 'the near one when it is free')
  }
  const site0 = nether.findSite(blockAt, bot.entity.position)
  const ACTIONS = {}
  nether.install(ACTIONS, helpers(items, {
    placeAt: async (ctx, pos, item) => { placed.push(item.name); item.count--; world.set(`${pos.x},${pos.y},${pos.z}`, { name: item.name, boundingBox: 'block' }) },
    gotoGoal: async (ctx, g) => { if (g.constructor.name === 'GoalBlock') bot.game.dimension = 'the_nether' }
  }), {})
  const ctx = { bot, dimension: () => String(bot.game.dimension), places: { onPortal: (p, d, o) => portals.push({ d, mine: o?.mine }), onDimension: (d) => portals.push({ visited: d }), nearestPortal: () => null } }
  assert.ok(/Built and lit/.test(await ACTIONS.buildNetherPortal.run(ctx)))
  assert.equal(placed.filter((n) => n === 'obsidian').length, 10)
  assert.equal(placed.filter((n) => n === 'cobblestone').length, 4, 'corners from cheap blocks')
  assert.ok(portals.some((p) => p.mine))
  assert.ok(/you're in the Nether now/.test(await ACTIONS.enterPortal.run(ctx)))
  assert.ok(portals.some((p) => p.visited === 'nether'))
  items = [it('obsidian', 3)]
  const A2 = {}
  nether.install(A2, helpers(items, { placeAt: async () => {} }), {})
  await assert.rejects(A2.buildNetherPortal.run({ ...ctx, bot: { ...bot, game: { dimension: 'overworld' }, inventory: { items: () => items } } }), /Not ready for a portal/)
  console.log('nether ok')

  // ---- Brewing and the anvil ----
  const full = { potion: 3, blaze_powder: 2, nether_wart: 1, glistering_melon_slice: 1 }
  assert.deepEqual(stations.brewPlan('healing', full), { effect: 'healing', stages: ['nether_wart', 'glistering_melon_slice'], missing: [] })
  assert.deepEqual(stations.brewPlan('speed', { potion: 1, blaze_powder: 1, nether_wart: 1 }).missing, ['sugar'])
  assert.deepEqual(stations.brewPlan('weakness', { potion: 1, blaze_powder: 1, fermented_spider_eye: 1 }).stages, ['fermented_spider_eye'], 'no nether wart for weakness')
  assert.deepEqual(stations.brewPlan('healing', { ...full, gunpowder: 1 }, { modifier: 'splash' }).stages.at(-1), 'gunpowder')
  assert.ok(stations.brewPlan('strength', { potion: 1, blaze_powder: 1, nether_wart: 1 }).missing.some((m) => /fuel/.test(m)), 'one powder is the ingredient, another the fuel')
  assert.ok(stations.brewPlan('healing', { blaze_powder: 2, nether_wart: 1, glistering_melon_slice: 1 }).missing.some((m) => /water bottles/.test(m)))
  assert.equal(stations.brewPlan('flying', full), null)
  assert.equal(stations.anvilPair('iron_pickaxe', [it('iron_ingot', 3), it('dirt', 9)]), 'iron_ingot')
  assert.equal(stations.anvilPair('diamond_sword', [it('diamond_sword'), it('diamond_sword')]), 'diamond_sword')
  assert.equal(stations.anvilPair('bow', [it('enchanted_book')]), 'enchanted_book')
  assert.equal(stations.anvilPair('bow', [it('dirt')]), null)
  console.log('brewing and anvil ok')

  // ---- Taming and mounting ----
  assert.equal(animals.tameKind('dog'), 'wolf')
  assert.equal(animals.tameKind('cow'), null)
  assert.deepEqual(animals.tamePlan('wolf', { bone: 5 }), { how: 'feed', food: 'bone', have: 5 })
  assert.ok(/bones/.test(animals.tamePlan('wolf', {}).missing))
  assert.deepEqual(animals.tamePlan('horse', {}), { how: 'ride' })
  let tamed = false
  let feeds = 0
  const wolf = { id: 9, name: 'wolf', position: new Vec3(3, 64, 0), height: 0.85 }
  const titems = [it('bone', 6)]
  const tbot = { registry, entity: { position: new Vec3(0, 64, 0) }, entities: { 9: wolf }, inventory: { items: () => titems }, async equip () {}, async lookAt () {}, async activateEntity () { if (++feeds >= 3) tamed = true }, vehicle: null, mount (e) { tbot.vehicle = e }, dismount () { tbot.vehicle = null } }
  const TA = {}
  animals.install(TA, helpers(titems), {})
  require(path.join(__dirname, '..', 'riding.js')).install(TA, helpers(titems), {}) // dismount (and rideTo) live there now
  const tctx = { bot: tbot, etiquette: { protectedMob: () => (tamed ? 'a pet' : null) }, memory: { addEvent () {} } }
  assert.ok(/Tamed the wolf with 3 bone/.test(await TA.tameAnimal.run(tctx, { animal: 'dog' })))
  await assert.rejects(TA.tameAnimal.run(tctx, { animal: 'wolf' }), /already belongs to someone/)
  await assert.rejects(TA.tameAnimal.run(tctx, { animal: 'cow' }), /can't tame/)
  tbot.entities[12] = { id: 12, name: 'oak_boat', position: new Vec3(2, 64, 1) }
  assert.ok(/Got on the oak boat/.test(await TA.mountUp.run(tctx, { target: 'boat' })))
  assert.equal(await TA.dismount.run(tctx), 'Got off.')
  console.log('taming and mounting ok')

  // ---- Places by name, directions, leading someone ----
  const places = new Places({})
  places.setHome({ x: 10, y: 64, z: 10 }, 'overworld')
  places.onSeen('bell', { x: 300, y: 70, z: -300 }, 'overworld')
  places.onSeen('oak_log', { x: -50, y: 66, z: 0 }, 'overworld')
  places.onPortal({ x: 20, y: 64, z: 40 }, 'overworld', { mine: true })
  const here = { x: 0, y: 64, z: 0 }
  assert.equal(places.resolve('your base', here, 'overworld').label, 'home')
  assert.equal(places.resolve('the village', here, 'overworld').x, 300)
  assert.equal(places.resolve('wood', here, 'overworld').label, 'trees')
  assert.equal(places.resolve('portal', here, 'overworld').z, 40)
  assert.equal(places.resolve('the village', here, 'the_nether'), null, 'another dimension')
  assert.equal(places.resolve('a stronghold', here, 'overworld'), null)
  assert.equal(places.directions(places.resolve('village', here, 'overworld'), here), '424 blocks north-east')
  assert.ok(require('../recall').pick({ places, dim: 'overworld', me: here, goal: 'go to the nether' }).lines.some((l) => /your nether portal/.test(l)))
  const where = chatcontext.whereLines('where is the village?', places, { me: here, speakerPos: { x: 300, y: 64, z: 0 }, dim: 'overworld', coords: false })
  assert.ok(/the village: 424 blocks north-east from you; from where they stand, 300 blocks north/.test(where[0]), where[0])
  assert.deepEqual(chatcontext.whereLines('nice village', places, { me: here, dim: 'overworld' }), [], 'not a question about where')
  assert.deepEqual(guide.nextLeg({ x: 0, z: 0 }, { x: 100, z: 0 }), { x: 20, z: 0, last: false })
  assert.deepEqual(guide.nextLeg({ x: 90, z: 0 }, { x: 100, z: 0 }), { x: 100, z: 0, last: true })
  assert.deepEqual(guide.coordsIn('go to 120 64 -30 ok'), { x: 120, y: 64, z: -30 })
  // The walk: the player keeps up, then stops following.
  const gb = { entity: { position: new Vec3(0, 64, 0) }, players: { Steve: { username: 'Steve', entity: { position: new Vec3(1, 64, 0) } } }, async lookAt () {} }
  let follow = true
  const GA = {}
  guide.install(GA, helpers([], { gotoGoal: async (c, g) => { gb.entity.position = new Vec3(g.x, 64, g.z); if (follow) gb.players.Steve.entity.position = new Vec3(g.x - 2, 64, g.z) } }), {})
  const gctx = { bot: gb, places, dimension: () => 'overworld', chat: { send: async () => {} } }
  assert.equal(await GA.guidePlayer.run(gctx, { playerName: 'Steve', place: 'trees' }), 'Led Steve to trees.')
  follow = false
  gb.players.Steve.entity.position = new Vec3(-48, 64, 0)
  await assert.rejects(GA.guidePlayer.run(gctx, { playerName: 'Steve', place: 'village' }), /stopped following/)
  await assert.rejects(GA.guidePlayer.run(gctx, { playerName: 'Steve', place: 'the moon' }), /don't know where/)
  console.log('directions and guiding ok')

  // ---- Strategy: the road to the Nether, and what to do there ----
  const base = { tier: 5, health: 20, food: 20, time: 6000, dim: 'overworld', layout: 'outdoors', freeSlots: 20, homeKnown: true, enchantTableKnown: true, farm: { crop: 'wheat', distance: 300, sinceMin: 1 } }
  const dia = { head: 'diamond_helmet', torso: 'diamond_chestplate', legs: 'diamond_leggings', feet: 'diamond_boots', offHand: 'shield' }
  const kit = { diamond_pickaxe: 1, diamond_sword: 1, shield: 1, bread: 20, white_bed: 1, torch: 40, bucket: 1, diamond: 9 }
  const ids = (v) => options(v).map((o) => o.id)
  assert.ok(ids({ ...base, inv: kit, equipped: dia }).includes('portal_obsidian'))
  assert.ok(ids({ ...base, inv: { ...kit, obsidian: 10 }, equipped: dia }).includes('flint_and_steel'))
  assert.equal(options({ ...base, inv: { ...kit, obsidian: 10, flint_and_steel: 1 }, equipped: dia }).find((o) => o.id === 'portal').action.name, 'buildNetherPortal')
  assert.equal(options({ ...base, inv: kit, equipped: dia, portalKnown: true }).find((o) => o.id === 'nether').action.name, 'enterPortal')
  assert.ok(!ids({ ...base, inv: kit, equipped: dia, portalKnown: true, beenToNether: true }).includes('nether'))
  const inNether = { ...base, dim: 'nether', inv: kit, equipped: dia, portalKnown: true, beenToNether: true }
  assert.ok(ids(inNether).includes('fortress'))
  assert.equal(options({ ...inNether, health: 6 })[0].id, 'leave', 'hurt: out first')
  assert.ok(ids({ ...inNether, tier: 4, inv: { ...kit, blaze_rod: 7 } }).includes('back'))
  assert.ok(ids({ ...inNether, inv: { ...kit, blaze_rod: 7 } }).includes('debris'), 'knows about netherite: stays for ancient debris')
  assert.ok(ids({ ...inNether, inv: { ...kit, blaze_rod: 7, ancient_debris: 4 } }).includes('back'))
  console.log('nether strategy ok')
  console.log('world tests passed')
})().catch((err) => { console.error(err); process.exit(1) })
