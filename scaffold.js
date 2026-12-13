'use strict'
/**
 * Which carried blocks may go into the ground on the way somewhere, and what placing costs in route planning.
 *
 * A player with a stack of dirt nobody is waiting for bridges the ditch and pillars out of the pit: it's quicker
 * than digging. A player who is saving those blocks for a build walks around or digs — unless something is
 * after them, and then the blocks go down without a thought.
 *
 *   policy({ inv, reserved, emergency }) → { items, spare, budget, placeCost, why }
 *   apply(movements, registry, policy, base)   sets scaffolding kinds, the block budget and the placing cost
 */
const { CHEAP_BLOCK } = require('./prep')

/** Never worth saving: used first. */
const JUNK = /^(dirt|netherrack|cobbled_deepslate|cobblestone)$/

/**
 * @param {{ inv: Object<string, number>, reserved?: Object<string, number>, emergency?: boolean, baseCost?: number }} v
 *   inv = carried counts by item name; reserved = how many of an item something is waiting for (a build that is
 *   short of it, a player's request, what it set out to get)
 */
function policy (v) {
  const { inv = {}, reserved = {}, emergency = false, baseCost = 6 } = v
  const kinds = Object.keys(inv).filter((n) => CHEAP_BLOCK.test(n) && inv[n] > 0)
  const spareOf = (n) => Math.max(0, inv[n] - (reserved[n] || 0))
  const total = kinds.reduce((a, n) => a + inv[n], 0)
  const spare = kinds.reduce((a, n) => a + spareOf(n), 0)
  const order = (list) => list.sort((a, b) => (Number(JUNK.test(b)) - Number(JUNK.test(a))) || (spareOf(b) - spareOf(a)))
  if (!total) return { items: [], spare: 0, budget: 0, placeCost: baseCost, why: 'no blocks to put down' }
  // Something is after it: every block is for getting away, and putting one down beats digging.
  if (emergency) return { items: order(kinds), spare, budget: total, placeCost: 1, why: 'emergency: any block goes down' }
  const free = order(kinds.filter((n) => spareOf(n) > 0))
  if (!free.length) return { items: [], spare: 0, budget: 0, placeCost: baseCost, why: 'these blocks are spoken for' }
  // Spare blocks: placing is the cheap way (digging a block costs four steps and more).
  return { items: free, spare, budget: spare, placeCost: spare >= 12 ? 2 : spare >= 4 ? 3 : 4, why: `${spare} spare block${spare > 1 ? 's' : ''}` }
}

/** Put a policy onto the pathfinder's movements. */
function apply (movements, registry, p) {
  if (!movements || !p) return
  movements.scafoldingBlocks = p.items.map((n) => registry.itemsByName[n]?.id).filter((id) => id !== undefined)
  movements.placeCost = p.placeCost
  // The planner budgets a route by this count: only the spare ones are there to be used.
  if (!movements._countAll) movements._countAll = movements.countScaffoldingItems.bind(movements)
  movements.countScaffoldingItems = () => Math.min(movements._countAll(), p.budget)
}

module.exports = { policy, apply }
