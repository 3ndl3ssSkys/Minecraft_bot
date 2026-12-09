'use strict'
// The End road (ender.js), spears (spear.js), the Nether and End options in the decision menu (strategy.js),
// request phrases, gold armor for piglins, Nether ores, landmarks, and the knowledge that goes with them.
const assert = require('assert')
const path = require('path')
const root = path.join(__dirname, '..')
const ender = require(path.join(root, 'ender.js'))
const spear = require(path.join(root, 'spear.js'))
const strategy = require(path.join(root, 'strategy.js'))
const requests = require(path.join(root, 'requests.js'))
const habits = require(path.join(root, 'habits.js'))
const skills = require(path.join(root, 'skills.js'))
const knowledge = require(path.join(root, 'knowledge.js'))
const { Places, sightKind, kindFor } = require(path.join(root, 'places.js'))
const intelligence = require(path.join(root, 'intelligence.js'))

// ---- eyes of ender --------------------------------------------------------------------------------------------------
{
  const flight = (dx, dz, dy, n = 20) => Array.from({ length: n }, (_, i) => ({ x: 100 + dx * i * 0.5, y: 70 + dy * i * 0.1, z: -40 + dz * i * 0.5 }))
  const h = ender.eyeHeading(flight(1, 0, 1))
  assert.ok(Math.abs(h.dx - 1) < 1e-9 && Math.abs(h.dz) < 1e-9 && !h.down, 'east and up: far away')
  const d = ender.eyeHeading(flight(0.6, 0.8, -1))
  assert.ok(d.down && Math.abs(d.dx - 0.6) < 1e-9, 'forward and down: nearly there')
  const under = ender.eyeHeading([{ x: 5, y: 70, z: 5 }, { x: 5.2, y: 66, z: 5.1 }])
  assert.ok(under.down && under.near && under.dx === 0, 'straight into the ground: right above it')
  assert.equal(ender.eyeHeading([{ x: 1, y: 1, z: 1 }]), null)
  assert.equal(ender.eyeHeading([{ x: 1, y: 1, z: 1 }, { x: 1.1, y: 1.1, z: 1 }]), null, "didn't really move")

  // Two throws 200 blocks apart, both pointing at (1000, -600).
  const aim = (p) => { const dx = 1000 - p.x; const dz = -600 - p.z; const l = Math.hypot(dx, dz); return { dx: dx / l, dz: dz / l } }
  const p1 = { x: 0, z: 0 }; const p2 = { x: 120, z: 160 }
  const hit = ender.triangulate(p1, aim(p1), p2, aim(p2))
  assert.ok(Math.abs(hit.x - 1000) < 1e-6 && Math.abs(hit.z + 600) < 1e-6, 'the lines cross at the stronghold')
  assert.ok(Math.abs(hit.distance - Math.hypot(880, 760)) < 1e-6, 'distance from the second throw')
  assert.equal(ender.triangulate(p1, aim(p1), { x: 1, z: 0 }, aim({ x: 1, z: 0 })), null, 'two throws from the same place tell nothing')
  assert.equal(ender.triangulate(p1, { dx: 1, dz: 0 }, { x: 0, z: 100 }, { dx: 1, dz: 0.5 }), null, 'lines that part never cross ahead')
  assert.equal(ender.compass(0, -1), 'north')
  assert.equal(ender.compass(1, 0), 'east')
  assert.equal(ender.compass(-1, 1), 'south-west')
}
{ // What the trip takes.
  assert.deepEqual(ender.needs({ ender_eye: 14 }), [])
  const none = ender.needs({})
  assert.deepEqual(none.map((n) => n.item), ['ender_eye', 'ender_pearl', 'blaze_rod'])
  assert.equal(none[2].count, 7, 'seven rods make fourteen powder')
  assert.deepEqual(ender.needs({ ender_pearl: 14, blaze_rod: 7 }).map((n) => n.item), ['ender_eye'], 'only the crafting left')
  assert.deepEqual(ender.needs({ ender_eye: 3 }, { emptyFrames: 1 }), [], 'a frame that only lacks one')
  const kit = ender.dragonKit({}, {}).map((k) => k.item)
  assert.deepEqual(kit, ['bow', 'arrow', 'cobblestone', 'iron_chestplate', 'iron_sword', 'water_bucket'])
  assert.deepEqual(ender.dragonKit({ bow: 1, arrow: 64, cobblestone: 64, end_stone: 20, diamond_sword: 1, water_bucket: 1 }, { torso: 'diamond_chestplate' }), [])
  const centre = { x: 0, z: 0, top: 64 }
  assert.equal(ender.perched({ position: { x: 2, y: 68, z: -3 } }, centre), true)
  assert.equal(ender.perched({ position: { x: 40, y: 90, z: 10 } }, centre), false, 'circling')
  assert.equal(ender.perched({ position: { x: 1, y: 85, z: 1 } }, centre), false, 'diving past overhead')
  const head = ender.headOf({ position: { x: 0, y: 70, z: 0 }, yaw: 0 })
  assert.ok(Math.abs(head.z - 6.5) < 1e-9 && Math.abs(head.x) < 1e-9)
  assert.equal(ender.FRAME_EYES, 12)
}
{ // The credits after the dragon: answered with the field 26.1 reads.
  const { EventEmitter } = require('events')
  const client = new EventEmitter(); const sent = []
  client.write = (n, d) => sent.push([n, d])
  ender.watchCredits({ _client: client })
  client.emit('game_state_change', { reason: 'no_respawn_block_available' })
  client.emit('game_state_change', { reason: 'win_game', gameMode: 1 })
  client.emit('game_state_change', { reason: 4, gameMode: 1 })
  setTimeout(() => {
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[0], ['client_command', { actionId: 0, action: 0, payload: 0 }])
  }, 450)
}

// ---- what the bot remembers of the road ------------------------------------------------------------------------------
{
  const p = new Places()
  p.onStronghold({ x: 10.7, y: 30.2, z: -5.5 }, 'overworld')
  p.onEndPortal(true)
  p.framesEmpty = 9
  p.onPet({ uuid: 'abc', name: 'horse' })
  const again = new Places(JSON.parse(JSON.stringify(p.toJSON())))
  assert.deepEqual(again.stronghold, { x: 10, y: 30, z: -6, dim: 'overworld' })
  assert.equal(again.endPortalOpen, true)
  assert.equal(again.dragonKilled, false)
  assert.equal(again.framesEmpty, 9)
  assert.equal(again.isPet({ uuid: 'abc' }), true)
  assert.equal(again.isPet({ uuid: 'zzz' }), false, "someone else's horse")
  assert.equal(sightKind('gilded_blackstone'), 'a bastion')
  assert.equal(sightKind('nether_gold_ore'), 'gold ore')
  assert.equal(sightKind('nether_wart'), 'nether wart')
  assert.equal(sightKind('bone_block'), 'a fossil')
  assert.equal(sightKind('wither_skeleton', true), 'a nether fortress')
  assert.equal(sightKind('enderman', true), 'endermen')
  assert.equal(sightKind('oak_boat', true), 'a boat')
  assert.equal(kindFor('ender_pearl'), 'endermen')
  assert.equal(kindFor('blaze_rod'), 'a nether fortress')
  assert.equal(kindFor('netherite_scrap'), 'ancient debris')
  assert.equal(kindFor('glowstone_dust'), 'glowstone')
}

// ---- spears ------------------------------------------------------------------------------------------------------------
{
  assert.ok(spear.isSpear('iron_spear') && !spear.isSpear('iron_sword') && !spear.isSpear(null))
  assert.ok(spear.cooldown('wooden_spear') < spear.cooldown('netherite_spear'), 'heavier spears are slower')
  assert.ok(spear.jabDps('diamond_spear') > spear.jabDps('wooden_spear'))
  assert.ok(spear.stats('made_up_spear').jab > 0, 'an unknown spear still has numbers')
  // A charge by the game's numbers: nothing under 4.6 blocks a second, knockback from 5.1, unseating by tier and version.
  assert.equal(spear.chargeAt('iron_spear', 4.3).damage, 0, 'walking pace does nothing')
  assert.ok(Math.abs(spear.chargeAt('iron_spear', 5.6).damage - 0.95 * 5.6) < 1e-9 && spear.chargeAt('iron_spear', 5.6).knocks, 'a sprint: about 5 damage and a shove')
  assert.ok(!spear.chargeAt('iron_spear', 9).unseats && spear.chargeAt('iron_spear', 9, { modern: false }).unseats, 'unseating takes 11 blocks a second in 26.1, 8 before it')
  assert.ok(spear.chargeAt('netherite_spear', 9).unseats && !spear.chargeAt('wooden_spear', 13.9).unseats && spear.chargeAt('wooden_spear', 14).unseats)
  // When to lower it on a pass: close enough that the hit lands inside the short windows, far enough for the delay.
  const far = spear.lowerAt('iron_spear', { speed: 14, riderTarget: false })
  const unseat = spear.lowerAt('iron_spear', { speed: 14, riderTarget: true })
  assert.ok(far > unseat && unseat > spear.MAX_REACH + 14 / 20 * (600 / 50), `against a rider it comes down later (${far.toFixed(1)} vs ${unseat.toFixed(1)} blocks)`)
  assert.ok((unseat - spear.MAX_REACH) / (14 / 20) <= 50, 'so the hit falls inside the 50 ticks an iron spear can unseat in')
  assert.ok(spear.lowerAt('wooden_spear', { speed: 6 }) < 20, 'on a slow horse it is a short way out')
  const base = { los: true, name: 'iron_spear', holding: true, sinceJabMs: 5000, sinceSwapMs: 5000, canPoke: true, canCharge: true, runUp: true, canLunge: true, sinceChargeMs: 99999, only: true, food: 20 }
  assert.equal(spear.plan({ ...base, d: 3.6 }).act, 'jab')
  assert.equal(spear.plan({ ...base, d: 3.6, sinceJabMs: 200 }), null, 'not before it has recovered')
  assert.equal(spear.plan({ ...base, d: 3.6, los: false }), null, 'no stabbing through walls')
  assert.equal(spear.plan({ ...base, d: 1.4 }).act, 'back', 'too close for a spear')
  assert.equal(spear.plan({ ...base, d: 10 }).act, 'charge', 'a run-up when the spear is all it has')
  assert.equal(spear.plan({ ...base, d: 10, sinceChargeMs: 2000 }), null, 'not one charge after another')
  assert.equal(spear.plan({ ...base, d: 10, runUp: false }), null, 'the charge on foot is a spear main\'s opener')
  assert.equal(spear.plan({ ...base, d: 6, falling: true, canCharge: false }), null, 'charging is learned')
  assert.equal(spear.plan({ ...base, d: 6, falling: true, runUp: false }).act, 'charge', 'a dive needs no run-up')
  assert.equal(spear.plan({ ...base, d: 6, falling: true }).act, 'charge', 'coming down on them')
  assert.equal(spear.plan({ ...base, d: 6, lunge: 2 }).act, 'lunge')
  assert.equal(spear.plan({ ...base, d: 6, lunge: 2, food: 4 }), null, 'lunging costs hunger')
  // With a sword as well: the spear only for the stretch the sword can't reach.
  const mixed = { ...base, only: false }
  assert.equal(spear.plan({ ...mixed, d: 2.8 }), null, 'in sword range the sword does it')
  assert.equal(spear.plan({ ...mixed, d: 3.8 }).act, 'jab')
  assert.equal(spear.plan({ ...mixed, d: 3.8, canPoke: false }), null)
  assert.equal(spear.plan({ ...mixed, d: 6.5, holding: false, closing: 2 }).act, 'ready', 'spear out as they come in')
  assert.equal(spear.plan({ ...mixed, d: 6.5, holding: false, closing: 0 }), null)
  const sent = []
  spear.jab({ _client: { write: (n, d) => sent.push([n, d]) }, swingArm: () => sent.push(['swing']) })
  assert.deepEqual(sent[0], ['block_dig', { status: spear.STAB, location: { x: 0, y: 0, z: 0 }, face: 0, sequence: 0 }])
  assert.equal(sent[1][0], 'swing')
  assert.equal(spear.supported({ registry: { itemsByName: {} } }), false)
  assert.equal(spear.supported({ registry: require('minecraft-data')('1.21.4') }), false, 'no spears before 1.21.11')
  const U = intelligence.UNLOCKS
  assert.ok(U.spearJab < U.spearPoke && U.spearPoke <= U.spearCharge && U.spearCharge < U.spearLunge, 'learned in that order')
}

// ---- the decision menu: Nether and End ---------------------------------------------------------------------------------
{
  const base = {
    inv: { diamond_pickaxe: 1, diamond_sword: 1, cooked_beef: 20, torch: 32, shield: 1, bucket: 1, diamond: 10, enchanting_table: 1 },
    equipped: { head: 'diamond_helmet', torso: 'diamond_chestplate', legs: 'diamond_leggings', feet: 'diamond_boots', offHand: 'shield' },
    health: 20, food: 20, time: 3000, dim: 'overworld', layout: 'outdoors', tier: 6, freeSlots: 20, bedKnown: true, homeKnown: true,
    portalKnown: true, beenToNether: true, enchantTableKnown: true, farm: { distance: 10, sinceMin: 1 }
  }
  const first = (v) => { const o = strategy.options({ ...base, ...v })[0]; return o ? `${o.id}:${o.action.name}` : null }
  const ids = (v) => strategy.options({ ...base, ...v }).map((o) => o.id)
  const inv = (more) => ({ ...base.inv, ...more })
  assert.equal(first({}), 'pearls:obtainItem')
  assert.equal(first({ inv: inv({ ender_pearl: 14 }) }), 'more_rods:enterPortal', 'pearls but no blaze powder: back to the fortress')
  assert.equal(first({ inv: inv({ ender_pearl: 14, blaze_rod: 7 }) }), 'eyes:obtainItem')
  assert.equal(first({ inv: inv({ ender_eye: 14 }) }), 'stronghold:findStronghold')
  assert.equal(first({ inv: inv({ ender_eye: 13 }), stronghold: { distance: 300 } }), 'stronghold_back:findStronghold')
  assert.equal(first({ inv: inv({ ender_eye: 12 }), stronghold: { distance: 5 } }), 'end_portal:activateEndPortal')
  assert.equal(first({ inv: inv({ ender_eye: 3 }), stronghold: { distance: 5 }, framesEmpty: 9 }), 'pearls:obtainItem', "short of eyes: doesn't try the frame")
  assert.equal(first({ inv: inv({ ender_eye: 3 }), stronghold: { distance: 5 }, framesEmpty: 2 }), 'end_portal:activateEndPortal', 'a frame that needs fewer')
  assert.equal(first({ stronghold: { distance: 5 }, endPortalOpen: true }), 'dragon_kit:obtainItem')
  assert.equal(first({ inv: inv({ bow: 1, arrow: 64, cobblestone: 128, water_bucket: 1 }), stronghold: { distance: 5 }, endPortalOpen: true }), 'the_end:enterEndPortal')
  assert.equal(first({ inv: inv({ bow: 1, arrow: 64, cobblestone: 128, water_bucket: 1 }), stronghold: { distance: 5 }, endPortalOpen: true, dragonKilled: true }), null, 'nothing left to prove')
  assert.equal(first({ dim: 'end' }), 'dragon:fightDragon')
  assert.equal(first({ dim: 'end', dragonKilled: true }), 'end_home:enterEndPortal')
  assert.equal(first({ dim: 'end', dragonKilled: true, dragonNear: true }), 'dragon:fightDragon', 'someone brought it back')
  assert.ok(!ids({ tier: 4 }).some((i) => /pearls|eyes|stronghold/.test(i)), 'the End road is for those who know it')
  // The Nether.
  assert.deepEqual(ids({ dim: 'nether', inv: inv({ golden_boots: 1 }) }).slice(0, 2), ['gold_on', 'fortress'])
  assert.equal(strategy.options({ ...base, dim: 'nether', inv: inv({ golden_boots: 1 }) })[0].action.args.destination, 'feet')
  const geared = { dim: 'nether', equipped: { ...base.equipped, feet: 'golden_boots' } }
  assert.equal(first({ ...geared, inv: inv({ blaze_rod: 8 }) }), 'debris:stripMine')
  assert.equal(strategy.options({ ...base, ...geared, inv: inv({ blaze_rod: 8 }) })[0].action.args.ore, 'debris')
  assert.equal(first({ ...geared, inv: inv({ blaze_rod: 8, netherite_scrap: 4 }) }), 'back:enterPortal')
  assert.equal(first({ ...geared, tier: 4, inv: inv({ blaze_rod: 6 }) }), 'back:enterPortal', 'netherite is later knowledge')
  assert.equal(first({ ...geared, health: 6 }), 'leave:enterPortal')
  assert.ok(!ids({ ...geared, inv: { cooked_beef: 20 } }).some((i) => /pickaxe|sword|chestplate/.test(i)), 'no Overworld shopping list in the Nether')
  assert.deepEqual(ids({ beenToNether: false }).slice(0, 2), ['golden_boots', 'nether'], 'gold on before the first trip')
  assert.deepEqual(ids({ beenToNether: false, inv: inv({ golden_helmet: 1 }) }).slice(0, 1), ['nether'])
}

// ---- gold armor where piglins live ---------------------------------------------------------------------------------------
{
  const it = (name) => ({ name })
  const iron = { head: 'iron_helmet', torso: 'iron_chestplate', legs: 'iron_leggings', feet: 'iron_boots' }
  assert.equal(habits.armorStep([it('golden_boots')], iron), null, 'gold is worse than iron: stays in the bag at home')
  assert.deepEqual(habits.armorStep([it('golden_boots')], iron, { piglins: true }).args, { itemName: 'golden_boots', destination: 'feet' })
  const on = { ...iron, feet: 'golden_boots' }
  assert.equal(habits.armorStep([it('iron_boots')], on, { piglins: true }), null, 'and it stays on there')
  assert.deepEqual(habits.armorStep([it('iron_boots')], on).args, { itemName: 'iron_boots', destination: 'feet' }, 'back home the iron goes on again')
  assert.deepEqual(habits.armorStep([it('diamond_helmet')], on, { piglins: true }).args, { itemName: 'diamond_helmet', destination: 'head' }, 'other pieces still upgrade')
  assert.deepEqual(habits.armorStep([it('golden_chestplate'), it('golden_helmet')], iron, { piglins: true }).args.itemName, 'golden_helmet', 'the cheapest slot it has gold for')
}

// ---- Nether ores for strip mining -------------------------------------------------------------------------------------------
{
  assert.equal(skills.DEPTHS.modern.debris, 15)
  assert.equal(skills.NEEDS.debris, 'diamond')
  assert.equal(skills.ORE_ALIAS.ancient_debris, 'debris')
  assert.equal(skills.ORE_ALIAS.netherite, 'debris')
  assert.ok(skills.NETHER_ORES.has('quartz') && !skills.NETHER_ORES.has('diamond'))
}

// ---- asking for it -----------------------------------------------------------------------------------------------------------
{
  const ask = (t) => { const p = requests.planFor(t, {}, { speaker: 'Endless', home: { x: 1, y: 2, z: 3 } }); return p ? [p.name, p.args] : null }
  assert.deepEqual(ask('sail to the village'), ['rideTo', { place: 'village', by: 'boat' }])
  assert.deepEqual(ask('take the boat home'), ['rideTo', { place: 'home', by: 'boat' }])
  assert.deepEqual(ask('ride over to me'), ['rideTo', { playerName: 'Endless' }])
  assert.deepEqual(ask('ride your horse to 120 -40'), ['rideTo', { x: 120, z: -40, by: 'horse' }])
  assert.deepEqual(ask('go to 100 64 200 by boat'), ['rideTo', { x: 100, z: 200, by: 'boat' }])
  assert.equal(ask('get in the boat')[0], 'mountUp')
  assert.equal(ask('tame a horse')[0], 'tameAnimal')
  assert.equal(ask('take me to the village')[0], 'guidePlayer')
  assert.equal(ask('find the stronghold')[0], 'findStronghold')
  assert.equal(ask('open the end portal')[0], 'activateEndPortal')
  assert.equal(ask('go into the end portal')[0], 'enterEndPortal')
  assert.equal(ask('go to the end')[0], 'enterEndPortal')
  assert.equal(ask('go through the portal')[0], 'enterPortal', 'the nether portal still means the nether portal')
  assert.equal(ask('lets kill the dragon')[0], 'fightDragon')
  assert.deepEqual(ask('mine some ancient debris'), ['stripMine', { ore: 'debris', minutes: 4 }])
  assert.deepEqual(ask('go get netherite'), ['stripMine', { ore: 'debris', minutes: 4 }])
  assert.equal(ask('find a village')[0], 'explore')
  assert.equal(requests.planFor('sail to the village', {}, { tools: new Set(['explore']) }), null, 'only with the action available')
}

// ---- what it knows -------------------------------------------------------------------------------------------------------------
{
  const F = knowledge.FACTS
  assert.ok(F.every((f) => Array.isArray(f) && f.length === 3 && typeof f[0] === 'string' && typeof f[1] === 'string' && Number.isInteger(f[2]) && f[2] >= 0 && f[2] <= 7), 'well-formed facts')
  assert.ok(F.every((f) => f[1].length <= 460), 'short enough for a prompt')
  assert.ok(F.every((f) => !/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(f[1])), 'no emojis')
  const about = (ctx, tier = 7) => knowledge.relevantFacts(ctx, 4, { tier }).join(' ')
  // Every Nether structure, biome, ore and resident has something said about it.
  for (const [ctx, re] of [
    ['the_nether nether_bricks blaze', /fortress/i], ['the_nether gilded_blackstone piglin_brute', /Bastion/], ['crying_obsidian ruined portal', /Ruined portals/],
    ['the_nether bone_block soul_sand', /fossil/i], ['the_nether crimson_nylium hoglin', /Hoglins/], ['the_nether warped_nylium enderman', /Warped forests/],
    ['the_nether soul_sand soul_soil skeleton', /Soul sand valleys/], ['the_nether basalt blackstone magma_cube', /Basalt deltas/], ['the_nether netherrack', /Nether wastes|Lava in the Nether/],
    ['the_nether nether_quartz_ore', /quartz/i], ['the_nether nether_gold_ore', /nuggets/], ['the_nether glowstone', /Glowstone/], ['ancient debris netherite', /y 15/],
    ['the_nether nether_wart', /Nether wart/], ['the_nether piglin gold', /gold armor/], ['the_nether zombified_piglin', /Zombified piglins/], ['the_nether ghast', /fireball/],
    ['the_nether strider lava', /Striders/], ['the_nether wither_skeleton', /wither/i], ['nether portal coordinates', /eight/], ['dried_ghast happy ghast', /ghastling/]
  ]) assert.ok(re.test(about(ctx)), `knows about: ${ctx}`)
  assert.ok(/door/.test(about('underwater air drown', 3)) && /bubble column/.test(about('underwater air drown', 3)), 'air without a potion')
  assert.ok(!/door on the sea floor/.test(about('underwater air drown', 1)), 'a beginner only knows to come up')
  assert.ok(/Respiration/.test(about('underwater helmet turtle', 4)))
  assert.ok(/try it somewhere safe/.test(about('door climb', 6)), 'door climbing comes with a warning')
  assert.ok(!/Door climbing/.test(about('door climb', 4)))
  assert.ok(/trapdoor/i.test(about('trapdoor ladder', 4)))
  assert.ok(/rideTo/.test(about('boat travel water', 3)) && /saddle/.test(about('horse ride', 3)))
  assert.ok(/outer islands/.test(about('end city elytra', 5)))
}
// ---- who uses a spear at all -------------------------------------------------------------------------------------------------
{
  // Most players never make one. A spear main does; someone who knows its tricks uses one next to a real weapon.
  assert.equal(spear.role({ main: true, level: 0 }), 'main')
  assert.equal(spear.role({ level: 6 }), 'none', 'good at fighting is not a reason to use a spear')
  assert.equal(spear.role({ level: 3, knowsTricks: true }), 'none', 'knowing the tricks without the hands for them')
  assert.equal(spear.role({ level: 5, knowsTricks: true }), 'expert')
  const none = spear.abilities('none', 7)
  assert.ok(none.jab && !none.poke && !none.charge && !none.runUp && !none.lunge && !none.mounted, 'without a reason: a jab when it is all it has')
  assert.ok(!spear.abilities('none', 1).jab)
  const expert = spear.abilities('expert', 5)
  assert.ok(expert.poke && expert.charge && expert.lunge && expert.mounted && !expert.runUp, 'an expert skips the charge on foot: it only stings')
  assert.ok(!spear.abilities('expert', 4).lunge)
  const main = spear.abilities('main', 2)
  assert.ok(main.poke && main.charge && main.runUp && main.mounted && !main.lunge, 'a main is two levels ahead with it')
  assert.ok(spear.abilities('main', 3).lunge)
  // What a personality says.
  assert.equal(spear.chosenWeapon('friendly and cautious, a spear main who likes exploring'), 'spear')
  assert.equal(spear.chosenWeapon('a lancer'), 'spear')
  assert.equal(spear.chosenWeapon('fights with an axe'), 'axe')
  assert.equal(spear.chosenWeapon('likes spears, cats and long walks'), null, 'liking them is not fighting with them')
  assert.equal(spear.chosenWeapon('friendly, cautious, explorer'), null)
  // The skill profile the fight loop gets.
  const { Intelligence } = require(path.join(root, 'intelligence.js'))
  const mk = (level, fighter) => { const i = new Intelligence(() => ({ level, learn: false }), {}); i.fighter = () => fighter; return i.combatProfile() }
  assert.equal(mk('master', {}).spear.role, 'none', 'a master with no reason leaves the spear alone')
  assert.equal(mk('master', { spearTricks: true }).spear.role, 'expert')
  assert.equal(mk('mediocre', { spearTricks: true }).spear.role, 'none')
  const m = mk('mediocre', { mainWeapon: 'spear' })
  assert.ok(m.spear.role === 'main' && m.mainWeapon === 'spear' && m.spear.runUp)
  // Its own weapon comes first in the kit; for everyone else the spear is the last thing to reach for.
  const combat = require(path.join(root, 'combat.js'))
  const reg = require('minecraft-data')('26.1')
  const kitBot = (names) => ({ registry: reg, inventory: { items: () => names.map((n) => ({ name: n, type: reg.itemsByName[n].id, count: 1, maxDurability: 250, durabilityUsed: 0 })), slots: [] }, getEquipmentDestSlot: () => 45 })
  assert.equal(combat.readKit(kitBot(['iron_sword', 'iron_spear'])).melee.name, 'iron_sword')
  assert.equal(combat.readKit(kitBot(['iron_sword', 'iron_spear']), 'spear').melee.name, 'iron_spear')
  assert.equal(combat.readKit(kitBot(['iron_spear'])).melee.name, 'iron_spear', 'a spear beats bare hands')
  assert.equal(combat.readKit(kitBot(['iron_sword', 'iron_axe']), 'axe').melee.name, 'iron_axe')
  // Only a spear main makes spears.
  const early = { inv: { stone_pickaxe: 1, cooked_beef: 10 }, equipped: {}, health: 20, food: 20, time: 3000, dim: 'overworld', layout: 'outdoors', tier: 3, freeSlots: 20, bedKnown: true, homeKnown: true, spears: true }
  const items = (v) => strategy.options({ ...early, ...v }).map((o) => o.action.args.itemName || o.action.args.item).filter(Boolean)
  assert.ok(items({}).includes('stone_sword') && !items({}).some((n) => /spear/.test(n)), 'a sword, like everyone')
  assert.ok(items({ mainWeapon: 'spear' }).includes('stone_spear') && !items({ mainWeapon: 'spear' }).includes('stone_sword'))
  assert.ok(items({ mainWeapon: 'spear', spears: false }).includes('stone_sword'), 'no spears in this version: a sword after all')
  assert.ok(!items({ mainWeapon: 'spear', inv: { ...early.inv, stone_spear: 1, stone_sword: 1 } }).includes('stone_spear'))
  assert.ok(items({ mainWeapon: 'spear', inv: { ...early.inv, iron_pickaxe: 1, torch: 32, stone_spear: 1, bread: 20 } }).includes('iron_spear'))
  // What it knows about them.
  const facts = (ctx, tier) => knowledge.relevantFacts(ctx, 6, { tier }).join(' ')
  assert.ok(/hardly anyone/i.test(facts('spear weapon craft worth', 3)))
  assert.ok(/straight through/.test(facts('spear horse mounted', 5)) && !/straight through/.test(facts('spear horse mounted', 4)))
  assert.ok(/reach swap/.test(facts('spear reach swap lunge', 6)) && !/reach swap/.test(facts('spear reach swap lunge', 5)))
}

// ---- trying a spear out of curiosity ------------------------------------------------------------------------------------------
{
  const { Practice } = spear
  // The wish to try one: rare for an incurious bot, common for a curious one, and interest adds to it.
  const p = new Practice()
  assert.ok(p.chance({ curiosity: 0.2 }) < 0.02)
  assert.ok(p.chance({ curiosity: 0.9, traits: ['curious'] }) > 0.2)
  const before = p.chance({ curiosity: 0.5 })
  assert.ok(p.noteInterest(0.15, 'saw:Ann') && !p.noteInterest(0.15, 'saw:Ann'), 'one sighting counts once')
  assert.ok(p.chance({ curiosity: 0.5 }) > before)
  // The itch comes at most every ten minutes and lasts ten.
  const t0 = Date.now()
  assert.equal(p.roll({ curiosity: 1 }, t0 + 1000, () => 0), false, 'not before ten minutes of play')
  assert.equal(p.roll({ curiosity: 1 }, t0 + 11 * 60000, () => 0), true)
  assert.ok(p.itching(t0 + 15 * 60000) && !p.itching(t0 + 22 * 60000))
  assert.equal(new Practice().roll({ curiosity: 0.5 }, t0 + 11 * 60000, () => 0.99), false)

  // Trying it: a learner, whatever its level; what it can do comes from the hits it has landed.
  assert.equal(spear.role({ level: 1, trying: true }), 'learner')
  assert.equal(spear.role({ level: 5, knowsTricks: true, trying: true }), 'expert')
  const green = spear.abilities('learner', 1, undefined, { hits: 0 })
  assert.ok(green.jab && !green.poke && !green.charge && green.clumsy >= 0.25, 'a first-timer jabs, and misses a lot')
  const some = spear.abilities('learner', 1, undefined, { hits: 25 })
  assert.ok(some.poke && !some.charge && some.clumsy < 0.1)
  const lots = spear.abilities('learner', 1, undefined, { hits: 120 })
  assert.ok(lots.charge && lots.runUp && lots.lunge && lots.mounted && lots.clumsy === 0)
  assert.deepEqual([0, 5, 6, 20, 50, 100].map(spear.stage), [0, 0, 1, 2, 3, 4])
  // Practice counts for a main too: a low-level bot that took to the spear keeps what it learned.
  assert.ok(spear.abilities('main', 0, undefined, { hits: 120 }).runUp && !spear.abilities('main', 0).runUp)

  // Clean wins: it gets better, and once it can charge and likes the thing, it takes to it.
  const q = new Practice()
  assert.ok(q.start('made one to try') && !q.start('again'))
  const events = []
  for (let i = 0; i < 12 && !q.tookTo; i++) { const e = q.onFight('win', { jabs: 9, hits: 6, charges: 0, practised: true }, { healthLost: 2 }); if (e) events.push(e.event) }
  assert.ok(events.includes('stage') && events[events.length - 1] === 'took', events.join(','))
  assert.ok(q.tookTo && !q.trying && /became your weapon/.test(q.describe()))
  // A set weapon stays: it keeps practising but the spear doesn't replace it.
  const fixed = new Practice()
  fixed.start('x')
  for (let i = 0; i < 20; i++) fixed.onFight('win', { jabs: 9, hits: 6 }, { canMain: false })
  assert.ok(fixed.trying && !fixed.tookTo)

  // Fights that go badly: it puts it away for good, and the itch stays away for hours.
  const r = new Practice()
  r.noteInterest(0.5)
  r.start('came by one')
  let last = null
  for (let i = 0; i < 4 && r.trying; i++) last = r.onFight('fled', { jabs: 5, hits: 1, putAway: true })
  assert.equal(last.event, 'gave_up')
  assert.ok(!r.trying && r.interest === 0)
  assert.equal(r.roll({ curiosity: 1 }, Date.now() + 30 * 60000, () => 0), false, 'sore about it')
  assert.equal(r.roll({ curiosity: 1 }, Date.now() + 4 * 3600000, () => 0), true, 'hours later it may wonder again')
  // A server that never takes the jab: nothing to learn there.
  const b = new Practice()
  b.start('x')
  assert.equal(b.onFight('win', { jabs: 4, hits: 0, broken: true }).event, 'gave_up')
  // No spear in the fight: nothing changes. A fight won with one it had to use leaves an impression.
  const n = new Practice()
  assert.equal(n.onFight('win', null), null)
  assert.equal(n.onFight('win', { jabs: 6, hits: 5 }).event, 'interest')
  assert.ok(n.interest > 0 && n.hits === 5)
  // Saved and restored.
  const again = new Practice(JSON.parse(JSON.stringify(q.toJSON())))
  assert.ok(again.tookTo && again.hits === q.hits)

  // The fighter profile: a learner with its practice.
  const i = new intelligence.Intelligence(() => ({ level: 'mediocre', learn: false }), {})
  i.fighter = () => ({ mainWeapon: null, spearTricks: false, spearTrying: true, spearHits: 30 })
  const prof = i.combatProfile().spear
  assert.ok(prof.role === 'learner' && prof.poke && !prof.charge)

  // The menu offers making one only when it's curious (or practising without one), and has the basics.
  const base = { inv: { stone_pickaxe: 1, stone_sword: 1, cobblestone: 20, stick: 4, bread: 10 }, tier: 0, spears: true, food: 20, health: 20, tools: null }
  const ids = (v) => strategy.options(v).map((o) => o.id)
  assert.ok(!ids(base).includes('try_spear'))
  assert.ok(ids({ ...base, trySpear: { again: false } }).includes('try_spear'))
  assert.ok(!ids({ ...base, trySpear: { again: false }, spears: false }).includes('try_spear'), 'no spears in this version')
  assert.ok(!ids({ ...base, inv: { bread: 10 }, trySpear: { again: false } }).includes('try_spear'), 'not before a pickaxe and a sword')
  const row = strategy.options({ ...base, trySpear: { again: true } }).find((o) => o.id === 'try_spear')
  assert.ok(/keep practising/.test(row.why) && row.action.args.itemName === 'stone_spear')
}
setTimeout(() => console.log('endgame tests passed'), 500)
