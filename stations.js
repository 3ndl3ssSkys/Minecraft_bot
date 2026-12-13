'use strict'

/**
 * stations.js — the brewing stand and the anvil.
 *
 *   brewPotion   an effect by name ("healing", "swiftness", "fire resistance"...): water bottles in, blaze powder for
 *                fuel, nether wart, then the effect's ingredient (and redstone / glowstone / gunpowder on request).
 *                Each stage takes the game 20 seconds; it waits and takes the potions back.
 *   useAnvil     repair or combine two items (a tool with its material, two of the same, an item with an enchanted
 *                book), or rename one. Costs levels, like for a player.
 *
 * brewPlan() and anvilPair() are pure (unit-tested).
 */

/** effect → the ingredient brewed into an awkward potion (weakness has no nether wart stage). */
const POTIONS = {
  healing: 'glistering_melon_slice', swiftness: 'sugar', strength: 'blaze_powder', fire_resistance: 'magma_cream', regeneration: 'ghast_tear',
  night_vision: 'golden_carrot', water_breathing: 'pufferfish', leaping: 'rabbit_foot', slow_falling: 'phantom_membrane', poison: 'spider_eye',
  weakness: 'fermented_spider_eye', turtle_master: 'turtle_helmet'
}
const ALIAS = { heal: 'healing', health: 'healing', speed: 'swiftness', fire: 'fire_resistance', fire_res: 'fire_resistance', regen: 'regeneration', jump: 'leaping', jump_boost: 'leaping', breathing: 'water_breathing' }
const MODIFIER = { long: 'redstone', longer: 'redstone', extended: 'redstone', strong: 'glowstone_dust', stronger: 'glowstone_dust', ii: 'glowstone_dust', splash: 'gunpowder' }

/**
 * What goes into the stand, in order, and what's missing. inv: { name: count }; bottles = water bottles it carries.
 * Returns { effect, stages: [ingredient...], missing: [text...] } or null for an unknown effect.
 */
function brewPlan (effectRaw, inv = {}, { modifier = '', fuelInStand = false } = {}) {
  const key = String(effectRaw || '').toLowerCase().trim().replace(/^potion of /, '').replace(/\s+/g, '_')
  const effect = POTIONS[key] ? key : ALIAS[key]
  if (!effect) return null
  const stages = effect === 'weakness' ? [POTIONS.weakness] : ['nether_wart', POTIONS[effect]]
  const mod = MODIFIER[String(modifier || '').toLowerCase().trim()]
  if (mod) stages.push(mod)
  const missing = []
  const need = {}
  for (const st of stages) need[st] = (need[st] || 0) + 1
  for (const [item, n] of Object.entries(need)) if ((inv[item] || 0) < n) missing.push(`${item.replace(/_/g, ' ')}${n > 1 ? ` x${n}` : ''}`)
  if (!fuelInStand && (inv.blaze_powder || 0) < (need.blaze_powder || 0) + 1) missing.push('blaze powder (fuel)')
  if ((inv.potion || 0) < 1) missing.push('water bottles (glass bottles filled at water)')
  return { effect, stages, missing }
}

/**
 * The second item for the anvil: what the player named, else something that repairs or improves the first
 * (the same kind of item, its material, or an enchanted book). items: [{ name, count }]. Returns a name or null.
 */
function anvilPair (target, items, wanted = '') {
  const w = String(wanted || '').toLowerCase().replace(/\s+/g, '_')
  if (w) return items.find((i) => i.name === w || i.name.includes(w))?.name || null
  const twin = items.filter((i) => i.name === target)
  if (twin.length > 1 || twin.some((i) => i.count > 1)) return target
  const material = { wooden: /_planks$/, stone: /^cobblestone$/, iron: /^iron_ingot$/, golden: /^gold_ingot$/, diamond: /^diamond$/, netherite: /^netherite_ingot$/, leather: /^leather$/, chainmail: /^iron_ingot$/ }[target.split('_')[0]]
  const mat = material && items.find((i) => material.test(i.name))
  if (mat) return mat.name
  return items.find((i) => i.name === 'enchanted_book')?.name || null
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted, stationFor } = h
  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
  const nearBlock = async (ctx, name, label) => {
    const { bot } = ctx
    const id = bot.registry.blocksByName[name]?.id
    // One in sight, or one it knows of further off (its own or anyone's).
    const b = stationFor ? await stationFor(ctx, [name]) : (id !== undefined ? bot.findBlock({ matching: id, maxDistance: 32 }) : null)
    if (!b) return null
    await gotoGoal(ctx, new goals.GoalNear(b.position.x, b.position.y, b.position.z, 2), { timeoutMs: 30000, label })
    await bot.lookAt(b.position.offset(0.5, 0.5, 0.5), true)
    return b
  }

  ACTIONS.brewPotion = {
    description: 'Brew potions at a nearby brewing stand: healing, swiftness, strength, fire_resistance, regeneration, night_vision, water_breathing, leaping, slow_falling, poison, weakness. Needs water bottles, blaze powder (fuel), nether wart and the effect\'s ingredient. modifier: long | strong | splash.',
    params: { effect: 'string, e.g. "healing"', modifier: 'optional: long | strong | splash' },
    async run (ctx, args) {
      const { bot } = ctx
      const plan = brewPlan(argString(args, 'effect'), invCounts(bot), { modifier: argString(args, 'modifier', { def: '' }) })
      if (!plan) throw new ActionError('UNKNOWN', `You don't know a potion called "${args.effect}". Known: ${Object.keys(POTIONS).join(', ').replace(/_/g, ' ')}.`)
      if (plan.missing.length) throw new ActionError('MISSING_ITEM', `For a potion of ${plan.effect.replace(/_/g, ' ')} you still need: ${plan.missing.join(', ')}.`)
      const block = await nearBlock(ctx, 'brewing_stand', 'the brewing stand')
      if (!block) throw new ActionError('NO_STAND', 'No brewing stand within 32 blocks. obtainItem brewing_stand (a blaze rod + 3 cobblestone) and place it.')
      const stand = await bot.openBlock(block)
      await ctx.uiPause?.('container')
      // Slots: 0-2 bottles, 3 the ingredient, 4 the fuel; then its own inventory.
      const move = async (name, dest, count = 1) => {
        const it = bot.registry.itemsByName[name]
        await bot.transfer({ window: stand, itemType: it.id, metadata: null, sourceStart: stand.inventoryStart, sourceEnd: stand.inventoryEnd, destStart: dest, destEnd: dest + 1, count })
      }
      try {
        const bottles = Math.min(3, invCounts(bot).potion || 0)
        for (let i = 0; i < bottles; i++) await move('potion', i, 1)
        await move('blaze_powder', 4, 1).catch(() => {}) // fuel (one powder brews 20 batches)
        for (const stage of plan.stages) {
          throwIfAborted(ctx)
          await move(stage, 3, 1)
          // Brewing takes 20 seconds; done when the ingredient slot is empty again.
          for (let i = 0; i < 260; i++) { await sleep(100); if (i > 30 && !stand.slots[3]) break; throwIfAborted(ctx) }
        }
        for (let i = 0; i < 3; i++) {
          const s = stand.slots[i]
          if (s) await bot.transfer({ window: stand, itemType: s.type, metadata: null, sourceStart: i, sourceEnd: i + 1, destStart: stand.inventoryStart, destEnd: stand.inventoryEnd, count: s.count }).catch(() => {})
        }
        return `Brewed ${bottles} potion${bottles > 1 ? 's' : ''} of ${plan.effect.replace(/_/g, ' ')}${plan.stages.length > 2 ? ` (${args.modifier})` : ''}.`
      } finally { try { bot.closeWindow(stand) } catch { /* already closed */ } }
    }
  }

  ACTIONS.useAnvil = {
    description: 'Use a nearby anvil: repair or combine an item (with another of the same kind, its material like iron ingots, or an enchanted book), and/or give it a name. Costs experience levels.',
    params: { itemName: 'string: the item to fix or improve', withItem: 'optional: the second item (default: whatever repairs it that you carry)', name: 'optional: a new name for it' },
    async run (ctx, args) {
      const { bot } = ctx
      const target = argString(args, 'itemName').toLowerCase().replace(/\s+/g, '_')
      const newName = argString(args, 'name', { def: '' })
      const items = bot.inventory.items()
      const first = items.find((i) => i.name === target) || items.find((i) => i.name.endsWith(`_${target}`) || (target.length >= 4 && i.name.includes(target)))
      if (!first) throw new ActionError('MISSING_ITEM', `You don't have a ${target.replace(/_/g, ' ')}.`)
      const pairName = anvilPair(first.name, items.filter((i) => i !== first || i.count > 1), argString(args, 'withItem', { def: '' }))
      if (!pairName && !newName) throw new ActionError('MISSING_ITEM', `Nothing to put with your ${first.name.replace(/_/g, ' ')}: bring another one, its material, or an enchanted book (or give a name to rename it).`)
      const block = await nearBlock(ctx, 'anvil', 'the anvil') || await nearBlock(ctx, 'chipped_anvil', 'the anvil') || await nearBlock(ctx, 'damaged_anvil', 'the anvil')
      if (!block) throw new ActionError('NO_ANVIL', 'No anvil within 32 blocks. obtainItem anvil (3 iron blocks + 4 iron ingots) and place it.')
      const anvil = await bot.openAnvil(block)
      await ctx.uiPause?.('container')
      try {
        if (pairName) {
          const second = bot.inventory.items().find((i) => i.name === pairName && i !== first) || bot.inventory.items().find((i) => i.name === pairName)
          await anvil.combine(first, second, newName || undefined)
          return `Combined your ${first.name.replace(/_/g, ' ')} with ${pairName.replace(/_/g, ' ')} on the anvil${newName ? ` and named it "${newName}"` : ''}.`
        }
        await anvil.rename(first, newName)
        return `Named your ${first.name.replace(/_/g, ' ')} "${newName}".`
      } catch (err) {
        throw new ActionError('ANVIL_FAILED', /xp|level|enough/i.test(err.message) ? `Not enough levels for that on the anvil (you're level ${bot.experience?.level ?? 0}).` : `The anvil wouldn't take that: ${err.message}`)
      } finally { try { anvil.close() } catch { /* already closed */ } }
    }
  }

  SHORT.brewPotion = 'brew potions at a brewing stand (effect: healing, swiftness, strength...)'
  SHORT.useAnvil = 'repair, combine or rename an item at an anvil'
}

module.exports = { install, brewPlan, anvilPair, POTIONS }
