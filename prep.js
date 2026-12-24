'use strict'

/**
 * prep.js — getting ready before setting off, the way a player who has died a few times does it.
 *
 * Beginners run into a cave with nothing and die in the dark. A player who knows the game takes food on any trip,
 * torches underground, and (later) blocks to pillar or bridge with; it doesn't go diamond hunting with a pickaxe on
 * its last uses. What is packed depends on the knowledge tier, so a beginner still runs in unprepared.
 *
 *   tripOf(action, ctx)        'mine' | 'explore' | null: is this decision the start of a trip?
 *   missingKit(trip, v)        what to get first: [{ item, count, why }] (the first one is fetched; the trip waits)
 *
 * Pure: unit-tested in test/prep.test.js; Brain.prepareFirst does the wiring.
 */

const ORE_ITEM = /^(raw_(iron|gold|copper)|(iron|gold|copper)_ingot|diamond|redstone|lapis_lazuli|emerald|coal|ancient_debris|netherite_scrap)$|^(iron|diamond|golden|netherite)_(pickaxe|sword|axe|shovel|hoe|helmet|chestplate|leggings|boots)$|^(bucket|shield|compass|clock|rail|anvil|hopper|piston)$/
const FOOD = /^(cooked_\w+|bread|baked_potato|golden_carrot|apple|carrot|melon_slice|sweet_berries|pumpkin_pie|cookie|beetroot|mushroom_stew|rabbit_stew|beetroot_soup|dried_kelp)$/
const TRAPDOOR = /^(?!iron_)\w+_trapdoor$/
const CHEAP_BLOCK = /^(cobblestone|cobbled_deepslate|dirt|netherrack|stone|andesite|diorite|granite|tuff|blackstone)$/

const count = (inv, re) => Object.entries(inv || {}).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + (Number(c) || 0), 0)

/**
 * Is this the start of a trip? stripMine and getting things that come from underground are mining trips; a long
 * explore or a walk far away (not home) is an exploring trip. ctx: { distanceTo(x, y, z), nearHome(x, y, z), inv }.
 */
function tripOf (action, ctx = {}) {
  const { name, args = {} } = action || {}
  if (name === 'stripMine') return 'mine'
  if (name === 'obtainItem' && ORE_ITEM.test(String(args.itemName || ''))) {
    // Ingots from raw ore it already carries: a furnace job, not a trip underground.
    const m = String(args.itemName).match(/^(iron|gold|copper)_ingot$/)
    if (m && (ctx.inv?.[`raw_${m[1]}`] || 0) + (ctx.inv?.[args.itemName] || 0) >= (Number(args.count) || 1)) return null
    return 'mine'
  }
  if (name === 'explore' && (Number(args.distance) || 24) >= 40) return 'explore'
  if ((name === 'moveToBlock' || (name === 'goBackTo' && Number.isFinite(Number(args.x)))) && ctx.distanceTo && ctx.distanceTo(args.x, args.y, args.z) > 80 && !ctx.nearHome?.(args.x, args.y, args.z)) return 'explore'
  return null
}

/**
 * What's missing for this trip, by what this player knows to bring.
 * v: { inv, tier (knowledge 0..7), creative, pickWorn (best pickaxe nearly broken), underground,
 *      quick (knowledge 4 and up, no iron pickaxe yet, and the trip is the dig for it), food (hunger bar),
 *      rare (the dig is for something that hides: rareDig), canCrawl (the version and settings allow crawling) }
 */
function missingKit (trip, v = {}) {
  if (!trip || v.creative) return []
  const tier = v.tier ?? 0
  const inv = v.inv || {}
  const out = []
  // One life (v.careful): nobody sets out without food, whatever they know, and never on the quick plan.
  if (v.careful && count(inv, FOOD) < 6) return [{ item: 'food', count: 8, why: 'food before going anywhere: on one life it is your health' }]
  if (tier < 1) return out // beginners just go
  // The first dig for iron is a short one, and a player who knows that doesn't stock up for an expedition first:
  // the torches and the stack of food come out of what the iron pickaxe opens up. Only an empty stomach waits.
  if (v.quick) return count(inv, FOOD) < 1 && (v.food ?? 20) < 12 ? [{ item: 'food', count: 2, why: 'something to eat first: you are hungry' }] : out
  if (count(inv, FOOD) < 3) out.push({ item: 'food', count: 4, why: 'something to eat on the way' })
  if (trip === 'mine') {
    if (count(inv, /^torch$/) < 8 && (inv.coal || inv.charcoal || tier >= 1)) out.push({ item: 'torch', count: 12, why: 'torches: it\'s pitch dark down there' })
    if (tier >= 2 && v.pickWorn) out.push({ item: v.pickWorn, count: 1, why: 'a fresh pickaxe: this one is about to break' })
    if (tier >= 3 && count(inv, CHEAP_BLOCK) < 16) out.push({ item: 'cobblestone', count: 24, why: 'blocks to pillar up or bridge over with' })
    // A long dig for something rare, by someone who knows the 1x1 tunnel (mining.js): the trapdoor that gets it in.
    // Only out of wood it already carries: nobody walks back to the forest for a trapdoor.
    const planks = count(inv, /_(log|stem)$/) * 4 + count(inv, /_planks$/)
    if (tier >= 5 && v.rare && v.canCrawl !== false && count(inv, TRAPDOOR) < 1 && planks >= 6) out.push({ item: trapdoorFor(inv), count: 1, why: 'a trapdoor: the way into a 1x1 tunnel, which is half the digging' })
  }
  return out
}

/** A dig for something that hides (diamonds, redstone, lapis, gold, emeralds, ancient debris): worth a layout. */
function rareDig (action) {
  const { name, args = {} } = action || {}
  if (name === 'stripMine') return /^(diamond|redstone|lapis|gold|emerald|debris)/.test(String(args.ore || ''))
  return name === 'obtainItem' && /^(diamond|redstone|lapis_lazuli|emerald|ancient_debris|netherite_scrap)$|^diamond_/.test(String(args.itemName || ''))
}

/** The trapdoor it can make from the wood it carries (oak when it carries none). */
function trapdoorFor (inv = {}) {
  const wood = Object.keys(inv).filter((n) => inv[n] > 0).map((n) => n.match(/^(?:stripped_)?(\w+?)_(planks|log|stem|wood|hyphae)$/)?.[1]).find(Boolean)
  return `${wood || 'oak'}_trapdoor`
}

/** Is this trip the first dig for iron (see missingKit's `quick`)? */
function firstIron (action, { tier = 0, pickRank = -1 } = {}) {
  if (tier < 4 || pickRank >= 2) return false
  const { name, args = {} } = action || {}
  if (name === 'stripMine') return /^(iron|coal|stone)$/.test(String(args.ore || ''))
  return name === 'obtainItem' && /^(iron_pickaxe|iron_ingot|raw_iron)$/.test(String(args.itemName || ''))
}

module.exports = { tripOf, missingKit, firstIron, rareDig, trapdoorFor, ORE_ITEM, FOOD, CHEAP_BLOCK }
