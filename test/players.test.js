'use strict'
// What the research on real players and the 26.1 game data corrected (HISTORY.md §49): weapon speeds, what counts
// as a critical hit, landings in lava and on dripstone, tool tiers with copper, riding sizes, and the new notes.
const assert = require('assert')
const path = require('path')
const { Vec3 } = require('vec3')
const root = path.join(__dirname, '..')
const combat = require(path.join(root, 'combat.js'))
const spear = require(path.join(root, 'spear.js'))
const reflexes = require(path.join(root, 'reflexes.js'))
const riding = require(path.join(root, 'riding.js'))
const motion = require(path.join(root, 'motion.js'))
const skills = require(path.join(root, 'skills.js'))
const strategy = require(path.join(root, 'strategy.js'))
const knowledge = require(path.join(root, 'knowledge.js'))
const { materialRank, MATERIAL_RANK } = require(path.join(root, 'util.js'))

// ---- weapon speeds as in the 26.1 item data ----
{
  const holding = (name) => ({ registry: { version: { '<': () => false } }, heldItem: name ? { name } : null })
  const cd = (name) => combat.attackCooldown(holding(name))
  assert.equal(cd('copper_axe'), 1250, 'a copper axe swings as slowly as a stone one')
  assert.equal(cd('stone_axe'), 1250); assert.equal(cd('iron_axe'), 1110); assert.equal(cd('diamond_axe'), 1000); assert.equal(cd('golden_axe'), 1000)
  assert.deepEqual(['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite'].map((m) => cd(`${m}_hoe`)), [1000, 1000, 500, 500, 333, 250, 250], 'hoes differ by material')
  assert.equal(cd('diamond_sword'), 625); assert.equal(cd(null), 250)
  for (const m of ['parched', 'camel_husk', 'zombie_nautilus', 'bogged', 'zombie']) assert.ok(combat.UNDEAD.has(m), `${m} is undead (healing hurts it)`)
  // A spear's damage per second is its jab damage over its cooldown, nothing added.
  assert.ok(Math.abs(spear.jabDps('iron_spear') - 3 / 0.95) < 1e-9)
  assert.ok(spear.jabDps('wooden_spear') < 2, 'a wooden spear is a weak weapon')
}

// ---- landings ----
{
  assert.equal(reflexes.lavaFallFactor(0), 1)
  assert.ok(reflexes.lavaFallFactor(1) >= 0.5, 'shallow lava is nearly a hard landing')
  assert.ok(reflexes.lavaFallFactor(2) < reflexes.lavaFallFactor(1) && reflexes.lavaFallFactor(3) === 0, 'deep lava takes the fall away (the burning stays)')
  const column = (names) => ({ blockAt: (p) => ({ name: names[64 - p.y] || 'stone' }) })
  assert.equal(reflexes.lavaDepth(column(['lava', 'lava', 'stone']), new Vec3(0, 64, 0)), 2)
  assert.equal(reflexes.lavaDepth(column(['lava', 'lava', 'lava', 'lava', 'lava']), new Vec3(0, 64, 0)), 4, 'counted to 4')
  const tip = (dir) => ({ name: 'pointed_dripstone', getProperties: () => ({ vertical_direction: dir }) })
  assert.ok(reflexes.spike(tip('up')) && !reflexes.spike(tip('down')) && !reflexes.spike({ name: 'stone' }), 'only a stalagmite is a spike')
  // A 10-block fall onto one: (10 + 2.5 - 3) rounded up, doubled, against 7 on stone.
  const bare = { registry: { effectsByName: {} }, entity: { effects: {} }, inventory: { slots: [] }, getEquipmentDestSlot: () => 0 }
  const onStone = reflexes.fallDamage(bare, 10)
  const onSpike = reflexes.fallDamage(bare, 10 + 2.5) * 2
  assert.equal(onStone, 7); assert.equal(onSpike, 20, 'a 10-block fall onto dripstone kills where stone leaves 13 health')
}

// ---- tool materials ----
{
  assert.ok(materialRank('golden_pickaxe') === materialRank('wooden_pickaxe'), 'gold mines like wood')
  assert.ok(materialRank('copper_pickaxe') === materialRank('stone_pickaxe'), 'copper mines like stone')
  assert.ok(materialRank('iron_pickaxe') > materialRank('golden_pickaxe') && materialRank('iron_pickaxe') > materialRank('copper_pickaxe'))
  assert.ok(materialRank('netherite_pickaxe') > materialRank('diamond_pickaxe') && materialRank('stick') === -1)
  assert.equal(MATERIAL_RANK.diamond, 4, 'the scale the strategy compares against is unchanged')
  assert.equal(skills.DEPTHS.modern.diamond, -59, 'diamonds: nearly at the bottom')
  assert.equal(skills.DEPTHS.modern.redstone, -59)
  // The strategy no longer takes a golden pickaxe for a good one, and sees a copper one as a stone one.
  const view = (inv) => ({ inv, tier: 3, health: 20, food: 20, time: 6000, dimension: 'overworld', equipped: {}, foodCount: 12 })
  const wants = (inv) => strategy.options(view(inv)).map((o) => o.id || o.key || o.name || JSON.stringify(o)).join(' ')
  const gold = wants({ golden_pickaxe: 1, stone_sword: 1, cooked_beef: 12, torch: 20 })
  const copper = wants({ copper_pickaxe: 1, stone_sword: 1, cooked_beef: 12, torch: 20 })
  assert.ok(/stone_pickaxe/.test(gold), `with only a golden pickaxe it still wants a stone one (${gold})`)
  assert.ok(!/stone_pickaxe|wooden_pickaxe/.test(copper) && /iron_pickaxe/.test(copper), `a copper pickaxe does a stone one's job: next is iron (${copper})`)
}

// ---- riding and running ----
{
  assert.ok(riding.steedSize({ name: 'camel' }).half > riding.steedSize({ name: 'horse' }).half, 'a camel is wider than a horse')
  assert.equal(riding.steedSize({ name: 'camel' }).half, 0.85)
  assert.equal(riding.steedSize(null).half, 0.7)
  const withSpeed = (amp) => ({ registry: { effectsByName: { Speed: { id: 1 } } }, entity: { effects: amp === null ? {} : { 1: { amplifier: amp } } } })
  assert.ok(!motion.fastOnFoot(withSpeed(null)) && !motion.fastOnFoot(withSpeed(0)) && motion.fastOnFoot(withSpeed(1)), 'with Speed II running beats sprint-jumping')
}

// ---- the notes ----
{
  assert.ok(knowledge.FACTS.length >= 189, `notes: ${knowledge.FACTS.length}`)
  const text = (re) => knowledge.FACTS.filter((f) => re.test(f[1])).map((f) => f[1]).join(' ')
  assert.ok(/y -59/.test(text(/^Diamonds:/)), 'the diamond level')
  assert.ok(/ender chest/.test(text(/^Piglin rules/)) && /raw gold blocks/.test(text(/^Piglin rules/)) && /not golden tools/.test(text(/^Piglin rules/)))
  assert.ok(/single torch/.test(text(/spawn on slabs/)), 'one torch stops an ordinary spawner')
  assert.ok(/still work in vanilla 26\.1/.test(text(/^Sand dupers/)))
  assert.ok(/swims with you/.test(text(/^Horses:/)))
  for (const re of [/^Copper tools and armor/, /^Craftable now/, /^Golden dandelion/, /^The locator bar/, /^Copper golems/, /^Nautiluses/, /^Fishing without/, /^Useful trades/,
    /^Finding Nether structures/, /^Eyes of ender break/, /^The mace is a heavy core/, /^Enchantments the table never gives/, /^Leads stretch/, /^Swamp slimes/, /^A critical hit and a sprint hit/,
    /^Pointed dripstone under a fall/, /^Blast distances/, /^In water, holding jump/, /^Version names/]) assert.ok(text(re), `note: ${re}`)
  // They come up when the moment calls for them.
  const got = (context, tier = 7) => knowledge.relevantFacts(context, 6, { tier }).join(' ')
  assert.ok(/Craftable now/.test(got('i need a saddle for the horse, where do i get a name tag')), 'asked about saddles: the recipe')
  assert.ok(/Copper tools/.test(got('is a copper pickaxe any good or should i use the golden one')))
  assert.ok(!/heavy core/.test(got('how do i make a mace heavy core', 1)), 'a beginner does not know the mace recipe')
}

// ---- drops the data library has no table for on 26.1 (its loot files stop at 1.20) --------------------------------------
{
  const knowledge = require(path.join(root, 'knowledge.js'))
  const reg = require('minecraft-data')('26.1')
  const old = require('minecraft-data')('1.20.4')
  const rod = knowledge.howToObtain(reg, 'breeze_rod')
  assert.ok(/breeze/i.test(JSON.stringify(rod)), `a breeze rod comes from a breeze (${JSON.stringify(rod).slice(0, 120)})`)
  assert.ok(knowledge.lootSources(reg, 'resin_clump').includes('creaking_heart'), 'resin from a creaking heart')
  assert.ok(knowledge.lootSources(reg, 'pale_oak_sapling').includes('pale_oak_leaves'))
  assert.ok(!knowledge.lootSources(old, 'resin_clump').length, 'nothing invented for a version without it')
  assert.ok(!/breeze/.test(JSON.stringify(knowledge.howToObtain(old, 'bone'))) && knowledge.NEWER_LOOT.mobs.bogged.some(([item]) => item === 'bone'))
  assert.ok(require(path.join(root, 'acquire.js')).MOB_DROPS.breeze_rod.includes('breeze'))
}

console.log('player research tests passed')
