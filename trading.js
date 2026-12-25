'use strict'

/**
 * trading.js — two things every survival player ends up doing that the bot had no hands for:
 *
 *   tradeWithVillager   walk up to a villager (or wandering trader), read its offers, and buy or sell. "list" just
 *                       reads the offers (and remembers them); naming an item buys it when an offer sells it and it
 *                       can pay; "emerald" sells whatever the villager buys that it carries.
 *   enchantItem         put an item and lapis in an enchanting table and take the best enchantment it can afford.
 *
 * The pure parts (reading offers, choosing a trade, choosing an enchantment slot) are unit-tested; install() adds the
 * actions. Nothing here hurts a villager: trading is what they're for.
 */

const nice = (n) => String(n || '').replace(/_/g, ' ')

/** One offer as text: "20 wheat → 1 emerald", "1 emerald → 6 bread (sold out)". */
function offerText (t) {
  const price = t.realPrice ?? t.inputItem1?.count ?? 1
  const second = t.inputItem2 && t.inputItem2.name && t.inputItem2.count > 0 && t.inputItem2.type !== -1 ? ` + ${t.inputItem2.count} ${nice(t.inputItem2.name)}` : ''
  const out = `${t.outputItem?.count || 1} ${nice(t.outputItem?.name)}`
  const left = (t.maximumNbTradeUses ?? 1) - (t.nbTradeUses ?? 0)
  return `${price} ${nice(t.inputItem1?.name)}${second} → ${out}${t.tradeDisabled || left <= 0 ? ' (sold out)' : ''}`
}

/**
 * The trade to make for `want`, and how many times it can afford it.
 * inv: { name: count }. Returns { index, times, reason? } (times 0 with a reason when it can't), or null when no
 * offer gives that item.
 */
function chooseTrade (trades, want, count, inv) {
  const w = String(want || '').toLowerCase().replace(/\s+/g, '_')
  const matches = (trades || []).map((t, index) => ({ t, index })).filter(({ t }) => t.outputItem?.name === w || (w.length >= 4 && String(t.outputItem?.name || '').includes(w)))
  if (!matches.length) return null
  let best = null
  for (const { t, index } of matches) {
    const left = (t.maximumNbTradeUses ?? 1) - (t.nbTradeUses ?? 0)
    if (t.tradeDisabled || left <= 0) { best ||= { index, times: 0, reason: 'that offer is sold out for now' }; continue }
    const price = t.realPrice ?? t.inputItem1.count
    const can1 = Math.floor((inv[t.inputItem1.name] || 0) / price)
    const has2 = t.inputItem2 && t.inputItem2.name && t.inputItem2.count > 0 && t.inputItem2.type !== -1
    const can2 = has2 ? Math.floor((inv[t.inputItem2.name] || 0) / t.inputItem2.count) : Infinity
    const afford = Math.min(can1, can2, left)
    const wantTimes = Math.max(1, Math.ceil((count || 1) / (t.outputItem.count || 1)))
    if (afford <= 0) { best ||= { index, times: 0, reason: `it costs ${price} ${nice(t.inputItem1.name)}${has2 ? ` + ${t.inputItem2.count} ${nice(t.inputItem2.name)}` : ''} and you have ${inv[t.inputItem1.name] || 0}` }; continue }
    const cand = { index, times: Math.min(afford, wantTimes), price, pays: t.inputItem1.name, gets: t.outputItem.name, per: t.outputItem.count || 1 }
    if (!best || !best.times || cand.times > best.times) best = cand
  }
  return best
}

/**
 * Which enchanting slot to take: the highest one it has the levels and lapis for (slots cost 1, 2, 3 levels and
 * lapis, and need the level shown). Returns the slot (0-2) or -1.
 */
function chooseEnchant (enchantments, xpLevel, lapis, wantSlot = null) {
  const ok = (i) => { const e = enchantments?.[i]; return e && e.level > 0 && xpLevel >= e.level && lapis >= i + 1 }
  if (wantSlot !== null && wantSlot >= 0 && wantSlot <= 2) return ok(wantSlot) ? wantSlot : -1
  for (let i = 2; i >= 0; i--) if (ok(i)) return i
  return -1
}

function install (ACTIONS, h, SHORT = {}) {
  const { argNumber, argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted } = h
  const invCounts = (bot) => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }

  ACTIONS.tradeWithVillager = {
    description: 'Trade with a villager or wandering trader nearby. want: the item you want to get ("bread", "emerald" to sell them what they buy, an enchanted book...), or "list" to just see what the nearest one offers. Emeralds are the money.',
    params: { want: 'string: an item name, or "list"', count: 'number, optional: how many you want (default 1)' },
    async run (ctx, args) {
      const { bot } = ctx
      const want = argString(args, 'want', { def: 'list' }).toLowerCase().replace(/\s+/g, '_')
      const count = argNumber(args, 'count', { def: 1, min: 1, max: 64 })
      const me = bot.entity.position
      const traders = Object.values(bot.entities).filter((e) => /^(villager|wandering_trader)$/.test(e.name || '') && e.position.distanceTo(me) < 24)
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me)).slice(0, want === 'list' ? 1 : 4)
      if (!traders.length) throw new ActionError('NOT_FOUND', 'No villager or wandering trader within 24 blocks. Find a village first.')
      const seen = []
      let tired = null
      for (const e of traders) {
        throwIfAborted(ctx)
        await gotoGoal(ctx, new goals.GoalFollow(e, 2), { timeoutMs: 20000, label: 'the villager' }).catch((err) => { if (err.code === 'ABORTED') throw err })
        await bot.lookAt(e.position.offset(0, 1.5, 0), true)
        let v
        try { v = await bot.openVillager(e) } catch (err) { tired = err.message; continue } // a nitwit, a baby, or busy
        await ctx.uiPause?.('container')
        try {
          const offers = (v.trades || []).filter((t) => t.outputItem?.name)
          if (!offers.length) continue
          const text = offers.map(offerText)
          seen.push(text.join('; '))
          ctx.memory?.addEvent?.('trade', `A villager ${Math.round(e.position.distanceTo(me))} blocks from where you stood offers: ${text.slice(0, 8).join('; ')}.`)
          if (want === 'list') return `This villager offers: ${text.join('; ')}.`
          const pick = chooseTrade(offers, want, count, invCounts(bot))
          if (!pick) continue
          if (!pick.times) { tired = pick.reason; continue }
          const index = v.trades.indexOf(offers[pick.index])
          await bot.trade(v, index, pick.times)
          await sleep(200)
          return `Traded ${pick.times * pick.price} ${nice(pick.pays)} for ${pick.times * pick.per} ${nice(pick.gets)}.`
        } finally { try { v.close() } catch { /* already closed */ } }
      }
      if (tired) throw new ActionError('CANT_AFFORD', `Couldn't make that trade: ${tired}.`)
      throw new ActionError('NOT_OFFERED', seen.length ? `Nobody here sells ${nice(want)}. They offer: ${seen.join(' | ').slice(0, 300)}.` : 'These villagers have nothing to trade (no job yet).')
    }
  }

  ACTIONS.enchantItem = {
    description: 'Enchant a tool, weapon or armor piece at a nearby enchanting table. Needs lapis lazuli and experience levels (bookshelves around the table give better enchantments). Takes the best enchantment you can afford.',
    params: { itemName: 'string, e.g. "iron_pickaxe"', slot: 'number, optional: 1-3 for a cheaper or dearer option (default: the best you can afford)' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'itemName').toLowerCase().replace(/\s+/g, '_')
      const slot = args.slot === undefined || args.slot === '' ? null : argNumber(args, 'slot', { min: 1, max: 3 }) - 1
      // "pickaxe" means its pickaxe: the exact name first, then one that ends with or contains the word (best tier first).
      const TIER = ['netherite', 'diamond', 'iron', 'golden', 'stone', 'wooden', 'leather', 'chainmail']
      const rank = (i) => { const t = TIER.indexOf(i.name.split('_')[0]); return (i.enchants?.length ? 100 : 0) + (t < 0 ? 50 : t) }
      const fits = (i) => i.name === name || i.name.endsWith(`_${name}`) || (name.length >= 4 && i.name.includes(name))
      const item = bot.inventory.items().filter(fits).sort((a, b) => (b.name === name) - (a.name === name) || rank(a) - rank(b))[0]
      if (!item) throw new ActionError('MISSING_ITEM', `You don't have a ${nice(name)}.`)
      if (item.enchants?.length) throw new ActionError('ALREADY', `Your ${nice(name)} is already enchanted (use an anvil and a book to add more).`)
      const lapis = findInventoryItem(bot, 'lapis_lazuli')
      if (!lapis) throw new ActionError('MISSING_ITEM', 'No lapis lazuli: enchanting needs 1-3. Mine lapis ore (around y 0).')
      const level = bot.experience?.level ?? 0
      if (level < 1) throw new ActionError('NO_LEVELS', 'You have no experience levels: mine ores, smelt, breed or fight to get some first.')
      const id = bot.registry.blocksByName.enchanting_table?.id
      const table = h.stationFor ? await h.stationFor(ctx, ['enchanting_table']) : (id !== undefined ? bot.findBlock({ matching: id, maxDistance: 32 }) : null)
      if (!table) throw new ActionError('NO_TABLE', 'No enchanting table nearby and none you know of. obtainItem enchanting_table (4 obsidian, 2 diamonds, a book) and place it.')
      await gotoGoal(ctx, new goals.GoalNear(table.position.x, table.position.y, table.position.z, 2), { timeoutMs: 30000, label: 'the enchanting table' })
      await bot.lookAt(table.position.offset(0.5, 0.5, 0.5), true)
      const t = await bot.openEnchantmentTable(table)
      await ctx.uiPause?.('container')
      try {
        // The same things, by their place in this window: it numbers the bag differently from the inventory screen.
        const inHere = (want) => {
          const all = t.items?.() || []
          return all.find((i) => i.name === want.name && i.slot === want.slot - 9 + (t.inventoryStart ?? 9) && !i.enchants?.length === !want.enchants?.length) ||
            all.find((i) => i.name === want.name && !i.enchants?.length === !want.enchants?.length) || want
        }
        await t.putTargetItem(inHere(item))
        await t.putLapis(inHere(lapis))
        // The three options arrive a moment later.
        for (let i = 0; i < 20 && !(t.enchantments || []).some((e) => e.level > 0); i++) await sleep(100)
        const choice = chooseEnchant(t.enchantments, level, lapis.count, slot)
        if (choice < 0) {
          const needs = (t.enchantments || []).filter((e) => e.level > 0).map((e, i) => `option ${i + 1}: level ${e.level}, ${i + 1} lapis`).join('; ')
          await t.takeTargetItem().catch(() => {})
          throw new ActionError('NO_LEVELS', `Can't afford an enchantment yet (you're level ${level} with ${lapis.count} lapis; ${needs || 'the table offered nothing for this item'}).`)
        }
        const cost = choice + 1
        await t.enchant(choice)
        await sleep(200)
        const done = await t.takeTargetItem().catch(() => null)
        const got = (done?.enchants || []).map((e) => `${nice(e.name)} ${e.lvl}`).join(', ')
        return `Enchanted your ${nice(name)}${got ? ` with ${got}` : ''} for ${cost} level${cost > 1 ? 's' : ''} and ${cost} lapis.`
      } finally { try { t.close() } catch { /* already closed */ } }
    }
  }

  SHORT.tradeWithVillager = 'trade with a villager nearby (want: an item, "emerald" to sell, or "list")'
  SHORT.enchantItem = 'enchant an item at an enchanting table (needs lapis and levels)'
}

module.exports = { install, offerText, chooseTrade, chooseEnchant }
