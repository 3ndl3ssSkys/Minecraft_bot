'use strict'

/**
 * actions.js — the "hands" of the bot.
 *
 * Every function the LLM is allowed to call lives in the ACTIONS registry
 * below. Each entry declares:
 *   - description : shown to the LLM so it knows when to use the tool
 *   - params      : human-readable parameter docs (also shown to the LLM)
 *   - run(ctx, args) : the implementation. Returns a short string describing
 *                      what happened, or throws an ActionError.
 *
 * Actions never talk to the LLM themselves. They are executed one at a time by
 * the ActionExecutor (bottom of this file), which adds argument validation,
 * a hard timeout, cancellation (AbortSignal) and converts every outcome into a
 * plain `{ ok, code, message }` result that is fed back into the next prompt.
 */

const { goals } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const { clickableFace, obstacle } = require('./reach')
const { isWater, airNeeded, submerged, topWater } = require('./swim')
const { outlook, scoreOf } = require('./outlook')
const { once } = require('events')
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

const { nextLeg } = require('./guide')
const { ActionError, sleep, abortError, throwIfAborted, abortableSleep, normalizeName, fmtPos } = require('./util')
const combat = require('./combat')
const { COMBAT_STYLES } = require('./learning')
const { chooseArrangement, tryLayout, key: layoutKey } = require('./recipes')
const { craftByClicks, clickTime, findTime } = require('./crafting')
const knowledge = require('./knowledge')
const building = require('./building')
const { signText } = require('./containers')
const { sightKind } = require('./places')
const { walkTo, openSky } = require('./trail')

const safe = (fn) => { try { return fn() } catch { return undefined } }
const { JUNK, VALUABLE } = require('./pickup')

function round1 (n) {
  return Math.round(n * 10) / 10
}

// ---------------------------------------------------------------------------
// Argument validation helpers (the LLM *will* send garbage sometimes)
// ---------------------------------------------------------------------------

function argNumber (args, key, { min = -Infinity, max = Infinity, def } = {}) {
  let v = args?.[key]
  if ((v === undefined || v === null || v === '') && def !== undefined) return def
  if (typeof v === 'string') v = Number(v.trim())
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new ActionError('INVALID_ARGS', `"${key}" must be a number (got ${JSON.stringify(args?.[key])}).`)
  }
  return Math.min(max, Math.max(min, v))
}

function argString (args, key, { def, maxLength = 256 } = {}) {
  const v = args?.[key]
  if ((v === undefined || v === null || v === '') && def !== undefined) return def
  if (typeof v !== 'string' && typeof v !== 'number') {
    throw new ActionError('INVALID_ARGS', `"${key}" must be a string (got ${JSON.stringify(v)}).`)
  }
  const s = String(v).trim()
  if (!s) throw new ActionError('INVALID_ARGS', `"${key}" must not be empty.`)
  return s.slice(0, maxLength)
}

// ---------------------------------------------------------------------------
// Name resolution (blocks, items, players)
// ---------------------------------------------------------------------------

/**
 * Resolve a possibly fuzzy block name into a list of registry block ids.
 * "oak_log" -> [oak_log]; "log" -> every *_log; "iron" -> iron_ore, deepslate_iron_ore...
 */
/** Every log block (stripped ones excluded): any of them is "wood" for crafting. */
function allLogIds (bot) {
  return bot.registry.blocksArray.filter((b) => /_log$/.test(b.name) && !b.name.startsWith('stripped_')).map((b) => b.id)
}
const LOG_WORDS = /^(wood|woods|log|logs|tree|trees|wood_log|wood_logs|any_log|any_wood)$/

const woodOf = (itemName) => itemName.replace(/_(log|stem|wood|hyphae)$/, '_planks').replace(/^bamboo_block$/, 'bamboo_planks')
const countMatching = (inv, re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + c, 0)

/**
 * Make the planks and sticks a recipe needs from whatever wood is carried (any kind), so "craft a crafting table"
 * works with cherry logs as well as oak. Returns true when something was crafted.
 */
async function craftIntermediates (ctx, itemDef, crafts) {
  const { bot } = ctx
  const recipes = bot.recipesAll(itemDef.id, null, true)
  if (!recipes.length) return false
  let needPlanks = Infinity
  let needSticks = Infinity
  for (const r of recipes) {
    let p = 0; let st = 0
    for (const d of r.delta) {
      if (d.count >= 0) continue
      const n = bot.registry.items[d.id]?.name || ''
      if (/_planks$/.test(n)) p += -d.count * crafts
      else if (n === 'stick') st += -d.count * crafts
    }
    needPlanks = Math.min(needPlanks, p); needSticks = Math.min(needSticks, st)
  }
  if (!Number.isFinite(needPlanks) || (needPlanks === 0 && needSticks === 0)) return false
  const inv = () => inventorySummary(bot)
  let did = false
  const sticksToMake = Math.max(0, needSticks - (inv().stick || 0))
  const planksWanted = needPlanks + Math.ceil(sticksToMake / 4) * 2
  const held = () => countMatching(inv(), /_planks$/)
  if (held() < planksWanted) {
    const have = inv()
    // Plank type: the one we already hold most of, else from the log we hold most of.
    const types = Object.entries(have).filter(([n]) => /_planks$/.test(n)).sort((a, b) => b[1] - a[1]).map(([n]) => n)
    const logs = Object.entries(have).filter(([n]) => /(_log|_stem|_wood|_hyphae|^bamboo_block)$/.test(n) && !n.startsWith('stripped_')).sort((a, b) => b[1] - a[1])
    const sameType = types.length ? logs.find(([n]) => woodOf(n) === types[0]) : null
    const log = sameType || logs[0]
    if (log) {
      const planksDef = bot.registry.itemsByName[woodOf(log[0])]
      if (ctx.recipes && !ctx.recipes.knows(woodOf(log[0]))) throw unknownRecipe(woodOf(log[0]))
      const r = planksDef && bot.recipesFor(planksDef.id, null, 1, null)[0]
      if (r) {
        const times = Math.min(log[1], Math.ceil((planksWanted - held()) / 4))
        await craftVerified(ctx, r, times, null)
        did = true
      }
    }
  }
  if (sticksToMake > 0 && held() >= 2) {
    if (ctx.recipes && !ctx.recipes.knows('stick')) throw unknownRecipe('stick')
    const stickDef = bot.registry.itemsByName.stick
    const r = bot.recipesFor(stickDef.id, null, 1, null)[0]
    if (r) { await craftVerified(ctx, r, Math.min(Math.ceil(sticksToMake / 4), Math.floor(held() / 2)), null); did = true }
  }
  return did
}

/**
 * Craft and make sure it really happened. Mineflayer's bot.craft fills the grid, then writes the result into the output
 * slot itself and takes it, without waiting for the server. When the server doesn't agree, the ingredients stay in the
 * grid and nothing is made, but the craft "succeeds" (seen on Paper 26.1: planks and logs left in the 2x2 grid). So:
 * read the real inventory afterwards (the server corrects it within a tick), put anything left in the grid back, and if
 * the item didn't arrive, craft it the way a player does: lay it out, wait for what the server shows, take it.
 * Returns how many of the item were made.
 */
async function craftVerified (ctx, recipe, count, table) {
  const { bot } = ctx
  const name = bot.registry.items[recipe.result.id]?.name
  const want = (recipe.result.count || 1) * count
  await returnGrid(ctx)
  const before = inventorySummary(bot)[name] || 0
  const made = () => (inventorySummary(bot)[name] || 0) - before
  const short = () => Math.ceil((want - Math.max(0, made())) / (recipe.result.count || 1))
  const byHand = ctx.config?.behavior?.craftByHand !== false
  let failure = null
  // The normal way: its own clicks into the grid, at a player's pace, taking what the server shows (crafting.js).
  if (byHand) {
    await craftByHand(ctx, recipe, count, table)
    await returnGrid(ctx)
    if (made() >= want) return made()
    ctx.log?.debug?.(`craft of ${name} by hand: expected ${want}, got ${made()}; trying the quick way for the rest`)
  }
  try { await bot.craft(recipe, short(), table) } catch (err) { failure = err }
  await sleep(400) // the server's corrections arrive
  await returnGrid(ctx)
  if (made() >= want) return made()
  if (!byHand) {
    ctx.log?.debug?.(`craft of ${name}: expected ${want}, got ${made()}${failure ? ` (${failure.message})` : ''}; crafting by hand`)
    await craftByHand(ctx, recipe, short(), table)
    await returnGrid(ctx)
  }
  if (made() <= 0) throw new ActionError('CRAFT_FAILED', `The server didn't make any ${name.replace(/_/g, ' ')}${failure ? ` (${failure.message.replace(/^Error: /, '')})` : ''}. What it needed is still in your pockets.`)
  return made()
}

/**
 * The recipe clicked into the grid like a player does it, waiting for the server's result each time (crafting.js).
 * The pace comes from how practised it is (`behavior.menuTime: false` = no waiting between clicks).
 */
async function craftByHand (ctx, recipe, crafts, table) {
  const { bot, signal } = ctx
  const timed = ctx.config?.behavior?.menuTime !== false && ctx.intel?.level
  const skill = timed ? Math.max(0, Math.min(1, (ctx.intel.level('survival') ?? 3) / 7)) : 1
  const pause = timed ? (kind) => abortableSleep(kind === 'find' ? findTime(skill) : clickTime(skill), signal).catch(() => {}) : undefined
  let win
  let opened = null
  if (table) {
    const face = clickableFace(bot, table) || await goNextTo(ctx, table, 'crafting table')
    await bot.lookAt(face.point, true)
    bot.activateBlock(table, face.normal, face.point.minus(table.position)).catch(() => {})
    ;[opened] = await Promise.race([once(bot, 'windowOpen'), sleep(4000).then(() => [null])])
    if (!opened) return 0
    win = { window: opened, w: 3, h: 3, first: 1, result: 0, invStart: opened.inventoryStart, invEnd: opened.inventoryEnd }
  } else {
    win = { window: bot.inventory, w: 2, h: 2, first: 1, result: 0, invStart: bot.inventory.inventoryStart, invEnd: bot.inventory.inventoryEnd }
  }
  let made = 0
  bot._inMenu = true // its eyes are on the menu: no looking around meanwhile (look.js idle)
  try {
    const out = await craftByClicks(bot, win, recipe, crafts, { signal, pause, wait: 1500 })
    made = out.made
    if (out.why) ctx.log?.debug?.(`crafting by hand stopped after ${out.crafts} of ${crafts}: ${out.why}`)
  } finally {
    bot._inMenu = false
    if (opened) { try { bot.closeWindow(opened) } catch { /* already closed */ } }
  }
  throwIfAborted(signal)
  return made
}

/** Anything left in the 2x2 grid (or on the cursor) goes back into the inventory, like closing the inventory screen. */
async function returnGrid (ctx) {
  const { bot } = ctx
  const inv = bot.inventory
  try {
    if (inv.selectedItem) await bot.putSelectedItemRange(inv.inventoryStart, inv.inventoryEnd, inv, null)
    for (let s = 1; s <= 4; s++) if (inv.slots[s]) await bot.clickWindow(s, 0, 1) // shift-click back
    if ([1, 2, 3, 4].some((s) => inv.slots[s])) bot.closeWindow(inv) // the server returns the grid when the screen closes
  } catch (err) { ctx.log?.debug?.(`couldn't empty the crafting grid: ${err.message}`) }
}

function unknownRecipe (name) {
  return new ActionError('UNKNOWN_RECIPE', `You don't know how to craft ${name.replace(/_/g, ' ')} yet. Use experimentCrafting (try items together in the crafting grid and see what comes out) or askForHelp (ask the players nearby).`)
}

/** "Not enough materials", naming what is actually missing (any wood counts for planks) and what is carried. */
function describeMissing (bot, itemDef, name) {
  const inv = inventorySummary(bot)
  const heldPlanks = countMatching(inv, /_planks$/)
  let best = null
  for (const r of bot.recipesAll(itemDef.id, null, true)) {
    const missing = {}
    let total = 0
    let planks = 0
    for (const d of r.delta) {
      if (d.count >= 0) continue
      const n = bot.registry.items[d.id]?.name
      if (/_planks$/.test(n)) { planks += -d.count; continue }
      const lack = -d.count - (inv[n] || 0)
      if (lack > 0) { missing[n] = lack; total += lack }
    }
    if (planks) { const lack = planks - heldPlanks; if (lack > 0) { missing['planks (any wood)'] = lack; total += lack } }
    if (!best || total < best.total) best = { missing, total, table: r.requiresTable }
  }
  if (!best) return `${name} cannot be crafted.`
  const carried = Object.entries(inv).slice(0, 12).map(([n, c]) => `${c} ${n}`).join(', ') || 'nothing'
  const wood = 'Any kind of log works: mine whatever trees are closest.'
  return `Not enough materials for ${name}. Missing: ${JSON.stringify(best.missing)}${best.table ? ' (needs a crafting table)' : ''}. ${/planks/.test(Object.keys(best.missing).join()) ? wood + ' ' : ''}You carry: ${carried}.`
}

// You can walk through these, but somebody put them there: that spot is taken (a sign got written over that way).
const PUT_THERE = /_sign$|torch$|_banner$|rail$|_button$|^lever$|redstone_wire|repeater|comparator|_pressure_plate$|_carpet$|tripwire|^(wheat|carrots|potatoes|beetroots|melon_stem|pumpkin_stem|attached_\w+_stem|sugar_cane|nether_wart|torchflower_crop|pitcher_crop|sweet_berry_bush|\w+_sapling|nether_portal|end_portal)$/

/** Cells within a few blocks where it can stand with free ground beside it, nearest first (not the one it is in). */
function roomNear (bot, radius = 7) {
  const base = bot.entity.position.floored()
  const open = (p) => { const b = bot.blockAt(p); return Boolean(b && b.boundingBox === 'empty' && !/water|lava|fire/.test(b.name)) }
  const stand = (p) => open(p) && open(p.offset(0, 1, 0)) && bot.blockAt(p.offset(0, -1, 0))?.boundingBox === 'block'
  const out = []
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = -3; dy <= 4; dy++) {
        const d = Math.hypot(dx, dy * 1.5, dz)
        const p = base.offset(dx, dy, dz)
        if (d < 1.5 || d > radius + 2 || !stand(p)) continue
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([x, z]) => stand(p.offset(x, 0, z))).length >= 2) out.push({ x: p.x, y: p.y, z: p.z, d })
      }
    }
  }
  return out.sort((a, b) => a.d - b.d)
}

/** One go at putting it down around where it stands. → { at } or { tries, err } */
async function putDown (ctx, itemName) {
  const { bot } = ctx
  if (!findInventoryItem(bot, itemName)) throw new ActionError('MISSING_ITEM', `No "${itemName}" in inventory.`)
  const base = bot.entity.position.floored()
  await backInCell(bot, base)
  let tries = 0
  let lastErr = null
  // A placement the server doesn't confirm (lag, protection plugins, a spot it won't allow) is retried on another spot.
  //
  // Free spots on solid ground next to us, the ones we can see the ground of first (no placing behind a tree).
  const spots = []
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
    for (const dy of [0, 1, -1, -2]) { // two down: from on top of the stump of its own tree
      const p = base.offset(dx, dy, dz)
      const here = bot.blockAt(p); const below = bot.blockAt(p.offset(0, -1, 0)); const above = bot.blockAt(p.offset(0, 1, 0))
      if (!(here && here.boundingBox === 'empty' && !/water|lava/.test(here.name) && !PUT_THERE.test(here.name) && below && below.boundingBox === 'block' && (!above || above.boundingBox === 'empty'))) continue
      spots.push({ p, seen: Boolean(clickableFace(bot, below, { normal: new Vec3(0, 1, 0) })), order: spots.length + (dy === -2 ? 100 : 0) })
    }
  }
  spots.sort((a, b) => (b.seen - a.seen) || a.order - b.order)
  for (const { p } of spots) {
    const item = findInventoryItem(bot, itemName)
    if (!item) throw new ActionError('MISSING_ITEM', `No "${itemName}" in inventory.`)
    try {
      await placeAt(ctx, p, item)
    } catch (err) {
      if (err.code === 'ABORTED') throw err
      lastErr = err
    }
    for (let i = 0; i < 10; i++) { // the block update can arrive a few ticks later
      if (bot.blockAt(p)?.name === item.name) return { at: p }
      await sleep(100)
    }
    if (++tries >= 3) break
  }
  // Hemmed in (down a trunk between leaves, in a narrow hole): dig one plain block out beside it and put it there.
  if (!tries) {
    const p = await makeRoom(ctx, base, /chest|shulker/.test(itemName))
    const item = p && findInventoryItem(bot, itemName)
    if (item) {
      await placeAt(ctx, p, item).catch((err) => { if (err.code === 'ABORTED') throw err; lastErr = err })
      for (let i = 0; i < 10; i++) { if (bot.blockAt(p)?.name === item.name) return { at: p }; await sleep(100) }
    }
  }
  return { tries, err: lastErr }
}

/** Put a block from the inventory on the ground right next to us. */
async function placeNearby (ctx, itemName) {
  const { bot } = ctx
  // Still coming down from the block it just dug away: the cells around it aren't the ones it will stand between.
  for (let i = 0; i < 20 && bot.entity.onGround === false && !bot.entity.isInWater; i++) await sleep(50)
  const first = await putDown(ctx, itemName)
  if (first.at) return first.at
  let lastErr = first.err
  // No room here at all: a few steps to where there is some, not a walk across the country.
  for (const cell of roomNear(bot).slice(0, first.tries ? 1 : 2)) {
    throwIfAborted(ctx.signal)
    try { await gotoGoal(ctx, new goals.GoalBlock(cell.x, cell.y, cell.z), { timeoutMs: 8000, label: 'a spot with room' }) } catch (err) {
      if (err.code === 'ABORTED') throw err
      continue
    }
    const r = await putDown(ctx, itemName)
    if (r.at) return r.at
    lastErr = r.err || lastErr
  }
  const left = inventorySummary(bot)[normalizeName(itemName)] || 0
  throw new ActionError('PLACE_FAILED', `Couldn't put the ${itemName.replace(/_/g, ' ')} down here${lastErr ? ` (${lastErr.message})` : ''}. You still carry ${left}: don't make another. Move to open, flat ground (or somewhere you're allowed to build) and try again.`)
}

/**
 * Back to the middle of its own cell. On the line between the two halves of its shaft the body is in the only free
 * cell there is, and the server puts nothing into a cell with a body in it.
 */
async function backInCell (bot, cell, ms = 700) {
  const e = bot.entity
  const off = () => Math.max(Math.abs(cell.x + 0.5 - e.position.x), Math.abs(cell.z + 0.5 - e.position.z))
  if (off() <= 0.19 || !e.onGround) return
  if (SIDES.filter(([, y]) => !y).filter((d) => bot.blockAt(cell.offset(...d))?.boundingBox === 'block').length < 2) return // room enough elsewhere
  const end = Date.now() + ms
  try {
    while (off() > 0.12 && Date.now() < end) {
      bot._exactUntil = Date.now() + 300
      await bot.lookAt(new Vec3(cell.x + 0.5, e.position.y + 1.6, cell.z + 0.5), true)
      bot.setControlState('sneak', true)
      bot.setControlState('forward', true)
      await sleep(40)
    }
  } finally {
    bot.setControlState('forward', false)
    bot.setControlState('sneak', false)
  }
}

/** Dig out a plain block beside it, at foot or head height, that has something under it. Returns the hole or null. */
async function makeRoom (ctx, base, openAbove) {
  const { bot } = ctx
  for (const dy of [0, 1]) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const p = base.offset(dx, dy, dz)
      const [here, below, above] = [bot.blockAt(p), bot.blockAt(p.offset(0, -1, 0)), bot.blockAt(p.offset(0, 1, 0))]
      if (!here || !(GROUND.test(here.name) || SOFT.test(here.name)) || below?.boundingBox !== 'block' || (openAbove && above?.boundingBox === 'block' && !SOFT.test(above.name))) continue
      if (!mayDigAside(ctx, here) || !clickableFace(bot, here)) continue
      await equipToolFor(ctx, here)
      await digWithAbort(ctx, here)
      return p
    }
  }
  return null
}

/** Plain stuff in its way that it may dig: not someone's build, not without the tool it takes, nothing bad behind it. */
function mayDigAside (ctx, block) {
  const { bot } = ctx
  if (ctx.config.behavior.noGrief && looksPlayerBuilt(bot, block)) return false
  if (block.harvestTools && !bot.inventory.items().some((i) => block.canHarvest(i.type))) return false
  return !ctx.foresee?.dig(block.position, { asked: Boolean(ctx.tasks?.active?.()) })?.stop
}

/** Has the block a side you could see: a neighbour that's air, water, or something you see through? */
function exposed (bot, pos) {
  for (const d of SIDES) {
    const n = bot.blockAt(pos.offset(...d))
    if (!n || n.boundingBox === 'empty' || /glass|leaves|ice$|slab|stairs|fence|bars|pane|door|trapdoor|torch|ladder|vine|scaffolding/.test(n.name)) return true
  }
  return false
}

/** Does it know of this ore? Close by, in view, or near where it saw that kind before. (Anything but ore: yes.) */
function knownOre (ctx, pos) {
  const { bot } = ctx
  const name = bot.blockAt(pos)?.name || ''
  if (!/_ore$|^ancient_debris$/.test(name) || bot.entity.position.distanceTo(pos) <= 6 || !ctx.senses) return true
  if (ctx.senses.canSeeBlock(bot, pos)) return true
  const kind = sightKind(name)
  return Boolean(kind && ctx.places?.seen?.some((s) => s.kind === kind && s.dim === ctx.dimension() && Math.hypot(s.x - pos.x, s.y - pos.y, s.z - pos.z) <= 12))
}

function resolveBlockIds (bot, rawName) {
  const name = normalizeName(rawName)
  const byName = bot.registry.blocksByName
  if (LOG_WORDS.test(name)) return allLogIds(bot)
  if (byName[name]) {
    // Treat ore variants as the same request (iron_ore also matches deepslate_iron_ore).
    const ids = [byName[name].id]
    if (byName[`deepslate_${name}`]) ids.push(byName[`deepslate_${name}`].id)
    return withDropSources(bot, name, ids)
  }
  const matches = bot.registry.blocksArray.filter((b) =>
    b.name === name || b.name.endsWith(`_${name}`) || b.name.startsWith(`${name}_`) || b.name.includes(name)
  )
  return withDropSources(bot, name, matches.slice(0, 32).map((b) => b.id))
}

/** Asking for "cobblestone" means the stone you mine to get it, not only placed cobblestone. */
function withDropSources (bot, name, ids) {
  const item = bot.registry.itemsByName[name]
  if (!item) return ids
  const out = [...ids]
  for (const b of bot.registry.blocksArray) {
    if (Array.isArray(b.drops) && b.drops.includes(item.id) && !/^infested_/.test(b.name) && !out.includes(b.id) && out.length < 48) out.push(b.id)
  }
  return out
}

/** Find an inventory item by (fuzzy) name. Prefers exact matches. */
function findInventoryItem (bot, rawName) {
  const name = normalizeName(rawName)
  const items = bot.inventory.items()
  return items.find((i) => i.name === name) ||
    items.find((i) => i.name.endsWith(`_${name}`) || i.name.startsWith(`${name}_`)) ||
    items.find((i) => i.name.includes(name)) ||
    null
}

function findPlayerEntity (bot, rawName) {
  const wanted = String(rawName ?? '').trim().toLowerCase()
  const player = Object.values(bot.players).find((p) => p.username.toLowerCase() === wanted)
  return player?.entity ?? null
}

/**
 * The player's entity, for walking up to them. When they're out of range it goes where it last knew them to be (seen
 * or told, whereabouts.js) in legs, until they come into view. WHERE when it doesn't know, or they aren't there.
 */
async function reachSight (ctx, name) {
  const { bot } = ctx
  let entity = findPlayerEntity(bot, name)
  if (entity) return entity
  let spot = ctx.whereIs?.(name)
  if (!spot) throw new ActionError('WHERE', `${name} is out of sight, and you don't know where they are.`)
  const label = () => `where you last ${spot.how === 'told' ? 'heard' : 'saw'} ${name}`
  const away = () => Math.hypot(spot.x - bot.entity.position.x, spot.z - bot.entity.position.z)
  if (away() > 1500) throw new ActionError('TOO_FAR', `${name} is ${Math.round(away())} blocks away: too far to walk.`)
  let change = new AbortController() // the leg ends the moment they come into view, or it hears they're somewhere else
  const look = setInterval(() => {
    const news = ctx.whereIs(name)
    if (findPlayerEntity(bot, name) || (news && (news.x !== spot.x || news.z !== spot.z))) change.abort('there they are')
  }, 250)
  try {
    for (let leg = 0; leg < 60 && !entity; leg++) {
      throwIfAborted(ctx)
      const left = away()
      const next = nextLeg(bot.entity.position, spot, 40)
      const goal = next.last && spot.y !== null ? new goals.GoalNear(spot.x, spot.y, spot.z, 3) : new goals.GoalNearXZ(next.x, next.z, 3)
      const failed = await gotoGoal({ ...ctx, signal: AbortSignal.any([ctx.signal, change.signal].filter(Boolean)) }, goal, { timeoutMs: travelTimeout(ctx, Math.min(left, 40)), label: label() })
        .then(() => null, (err) => err)
      throwIfAborted(ctx)
      entity = findPlayerEntity(bot, name)
      if (entity) break
      if (change.signal.aborted) {
        spot = ctx.whereIs(name) || spot
        change = new AbortController()
        continue
      }
      if (next.last && !failed) break
      if (failed && left - away() < 4) throw failed // no way on, and no closer than before
    }
  } finally {
    clearInterval(look)
  }
  if (entity) return entity
  ctx.notThere?.(name)
  throw new ActionError('WHERE', `${name} isn't ${label()} any more, and you don't know where they went.`)
}

function inventorySummary (bot) {
  const counts = {}
  for (const item of bot.inventory.items()) counts[item.name] = (counts[item.name] || 0) + item.count
  return counts
}

function durabilityLeft (item) {
  if (!item || !item.maxDurability) return null
  return item.maxDurability - (item.durabilityUsed || 0)
}

// ---------------------------------------------------------------------------
// Pathfinding wrapper — the single most failure-prone part of any bot.
// ---------------------------------------------------------------------------

/** Close whatever window is open. */
function shut (bot) {
  if (bot.currentWindow) { try { bot.closeWindow(bot.currentWindow) } catch { /* gone already */ } }
}

/**
 * Drive the pathfinder toward `goal` with:
 *   - a hard timeout (pathfinder.goto can otherwise hang forever),
 *   - a stuck detector (no meaningful movement for `stuckMs`),
 *   - cancellation through `signal`,
 *   - pausing: when the bot stops to type a chat message it stands still and
 *     then carries on (our own driver, because pathfinder.goto treats any goal
 *     change as a failure),
 *   - translation of pathfinder results into ActionError codes.
 */
async function gotoGoal (ctx, goal, { timeoutMs = 30000, stuckMs = 8000, label = 'destination', dynamic = false, emergency = undefined, thinkMs = null, until = null } = {}) {
  const { bot, signal } = ctx
  throwIfAborted(signal)
  const patience = bot.pathfinder.thinkTimeout
  const moves = bot.pathfinder.movements
  const drop = moves?.maxDropDown
  let lostAt = 0
  let deeper = false
  if (thinkMs) bot.pathfinder.thinkTimeout = Math.min(patience || Infinity, thinkMs)
  // Which of its blocks may go down on the way (spare ones freely, saved ones only when something is after it).
  try { ctx.scaffold?.({ emergency }) } catch { /* keep the last policy */ }
  // Sitting on something: far from a fixed place and steering, it rides there; otherwise it gets off to walk.
  if (bot.vehicle) {
    await require('./riding').beforeWalking(ctx, goal)
    throwIfAborted(signal)
    if (goal.isEnd(bot.entity.position.floored())) return 0
  }

  // Deep under water with half the air gone: up first, and on from there. (The planner looks for the way on foot.)
  const p0 = bot.entity.position
  if (bot._swim && Number.isFinite(bot.oxygenLevel) && bot.oxygenLevel < 14 && !bot.vehicle && submerged(bot, p0.x, p0.y + 3, p0.z)) {
    await bot._swim.surface({ signal })
    throwIfAborted(signal)
  }

  // A chest or furnace still open: nobody walks off with that on the screen (and its keys would do nothing).
  shut(bot)

  let timer, stuckTimer, onAbort, offPause, untilTimer
  let lastPos = bot.entity.position.clone()
  let lastMoveAt = Date.now()
  let paused = false
  let pausedTotal = 0
  const listeners = []
  const on = (ev, fn) => { bot.on(ev, fn); listeners.push([ev, fn]) }

  const done = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new ActionError('PATH_TIMEOUT', `Could not reach ${label} within ${Math.round(timeoutMs / 1000)}s.`)), timeoutMs)

    stuckTimer = setInterval(() => {
      const pos = bot.entity?.position
      if (!pos || paused) { lastMoveAt = Date.now(); return }
      if (pos.distanceTo(lastPos) > 0.5) {
        lastPos = pos.clone()
        lastMoveAt = Date.now()
      } else if (bot.currentWindow && Date.now() - lastMoveAt > 1500) shut(bot) // it opened something in passing
      else if (Date.now() - lastMoveAt > stuckMs && !bot.pathfinder.isMining() && !bot.pathfinder.isBuilding()) {
        reject(new ActionError('STUCK', `Got stuck at ${fmtPos(pos)} while moving to ${label}.`))
      }
    }, 1000)

    onAbort = () => reject(abortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })
    if (until) untilTimer = setInterval(() => { if (until()) resolve() }, 100) // no need to go there any more

    on('goal_reached', () => { if (!paused) resolve() })
    on('path_update', (r) => {
      if (paused) return
      // Not a step found yet. With a stack of blocks in its pockets the planner weighs bridges in every direction off a
      // roof for as long as it is let, and never says that there is no way.
      const lost = r.status === 'partial' && !r.path.length
      if (!lost) lostAt = 0
      else lostAt ||= Date.now()
      const mayDrop = !deeper && moves && !ctx.oneLife?.() && (bot.health ?? 20) > 8
      if (r.status === 'noPath' || (mayDrop && lost && Date.now() - lostAt > 500)) {
        // Up on something with no other way down: a drop that costs half a heart or one is what a player does then.
        // (The library's 4 is a fall of three, the last that costs nothing.)
        if (mayDrop) {
          deeper = true
          lostAt = 0
          moves.maxDropDown = Math.max(drop, 6)
          setTimeout(() => { if (!paused && !signal?.aborted && moves.maxDropDown > drop) bot.pathfinder.setGoal(goal, dynamic) }, 0)
        } else reject(new ActionError('NO_PATH', `There is no walkable path to ${label}.`))
      } else if (r.status === 'timeout') reject(new ActionError('PATH_TIMEOUT', `Path calculation to ${label} took too long (probably too far or blocked).`))
      else if (r.path.length === 0 && goal.isEnd(bot.entity.position.floored())) resolve()
    })
    on('path_stop', () => { if (!paused) reject(new ActionError('PATH_INTERRUPTED', `Movement to ${label} was interrupted.`)) })

    // Stop to type, then carry on.
    offPause = ctx.onPause?.((ms) => {
      if (paused) return
      paused = true
      const t = Date.now()
      bot.pathfinder.setGoal(null)
      bot.clearControlStates()
      setTimeout(() => {
        paused = false
        pausedTotal += Date.now() - t
        if (!signal?.aborted) bot.pathfinder.setGoal(goal, dynamic)
      }, ms)
    })

    if (goal.isEnd(bot.entity.position.floored())) return resolve()
    bot.pathfinder.setGoal(goal, dynamic)
  })

  try {
    await done
  } finally {
    if (thinkMs) bot.pathfinder.thinkTimeout = patience
    if (deeper) moves.maxDropDown = drop
    clearTimeout(timer)
    clearInterval(stuckTimer)
    clearInterval(untilTimer)
    signal?.removeEventListener('abort', onAbort)
    offPause?.()
    for (const [ev, fn] of listeners) bot.removeListener(ev, fn)
    // Always leave the pathfinder idle so the next action starts clean.
    if (bot.pathfinder.goal) bot.pathfinder.setGoal(null)
  }
  return pausedTotal
}

/** Timeout budget that scales with distance: walking ~4 blocks/s plus slack for digging/bridging. */
function travelTimeout (ctx, distance) {
  const { baseTimeoutMs, msPerBlock, maxTimeoutMs } = ctx.config.behavior.pathfinding
  return Math.min(maxTimeoutMs, baseTimeoutMs + distance * msPerBlock)
}

/** Walk there: along a way it has gone before when it knows one (trail.js), otherwise by one planned route. */
const walk = (ctx, goal, target, opts) => walkTo(ctx, goal, target, opts, { ActionError, gotoGoal, goals, throwIfAborted })

function assertTravelDistance (ctx, distance) {
  const max = ctx.config.behavior.maxTravelDistance
  if (distance > max) {
    throw new ActionError('TOO_FAR', `Target is ${Math.round(distance)} blocks away; max travel distance per action is ${max}. Move in smaller steps.`)
  }
}

// ---------------------------------------------------------------------------
// Equipment helpers
// ---------------------------------------------------------------------------

/**
 * Equip the best tool for a block. Throws NO_SUITABLE_TOOL when the block
 * would drop nothing without a proper tool (e.g. stone without a pickaxe).
 */
async function equipToolFor (ctx, block) {
  const { bot } = ctx
  const minDurability = ctx.config.behavior.minToolDurability
  let best = bot.pathfinder.bestHarvestTool(block)

  // Don't use a tool that is about to break — keep it for later or let the LLM decide.
  if (best && durabilityLeft(best) !== null && durabilityLeft(best) <= minDurability) {
    const kind = best.name.split('_').pop() // pickaxe / axe / shovel / hoe / shears
    const alt = bot.inventory.items().find((i) =>
      i.slot !== best.slot && i.name.endsWith(kind) && block.canHarvest(i.type) &&
      (durabilityLeft(i) ?? Infinity) > minDurability)
    best = alt || best
  }

  if (block.harvestTools && !(best && block.canHarvest(best.type))) {
    const needed = Object.keys(block.harvestTools).map((id) => bot.registry.items[id]?.name).filter(Boolean)
    throw new ActionError('NO_SUITABLE_TOOL', `Mining ${block.name} by hand drops nothing. Needs one of: ${needed.slice(0, 4).join(', ')}.`)
  }

  if (best) {
    if (bot.heldItem?.type !== best.type) await bot.equip(best, 'hand')
  } else if (bot.heldItem && bot.heldItem.maxDurability) {
    // Holding a tool that doesn't help — put it away so it doesn't lose durability.
    await bot.unequip('hand').catch(() => {})
  }
  return best
}

/** Rank weapons by approximate attack damage. */
const WEAPON_SCORES = {
  netherite_sword: 8, diamond_sword: 7, netherite_axe: 10, diamond_axe: 9, iron_sword: 6, iron_axe: 9,
  stone_sword: 5, stone_axe: 9, golden_sword: 4, wooden_sword: 4, golden_axe: 7, wooden_axe: 7, mace: 6, trident: 9
}

async function equipBestWeapon (ctx) {
  const { bot } = ctx
  // Axes hit hard but swing slowly; prefer swords for sustained fights.
  const score = (i) => (WEAPON_SCORES[i.name] || 0) - (i.name.endsWith('_axe') ? 3 : 0)
  const weapon = bot.inventory.items()
    .filter((i) => WEAPON_SCORES[i.name] && (durabilityLeft(i) ?? Infinity) > 1)
    .sort((a, b) => score(b) - score(a))[0]
  if (weapon && bot.heldItem?.type !== weapon.type) await bot.equip(weapon, 'hand')
  return weapon || null
}

/** PvP permission rules (config.pvp + who the bot trusts). Throws NOT_ALLOWED. */
function assertMayFightPlayer (ctx, name, sparring, game = false) {
  const { config } = ctx
  const pvp = config.pvp
  const lower = String(name).toLowerCase()
  // In a PvP minigame everyone outside its team is fair game, its owner included when they're on the other side.
  if (game && safe(() => ctx.network?.pvpGame()) && !safe(() => ctx.network.teammate(name))) return
  if (config.behavior.protectedPlayers.some((p) => p.toLowerCase() === lower)) {
    throw new ActionError('NOT_ALLOWED', `${name} is protected; you won't attack them.`)
  }
  if (ctx.teammate?.(name)) throw new ActionError('NOT_ALLOWED', `${name} is on your side in this manhunt.`)
  // A manhunt, a duel you both agreed to, a rival: part of the game (together.js).
  if (ctx.fairGame?.(name)) return
  if (pvp.neverAttackOwners && ctx.social?.role(name) === 'owner' && !sparring) {
    throw new ActionError('NOT_ALLOWED', `${name} is your owner; you won't fight them unless it's a friendly spar.`)
  }
  if (pvp.mode === 'never') throw new ActionError('NOT_ALLOWED', 'Fighting players is turned off (pvp.mode = never).')
  if (pvp.mode === 'always') return
  const provoked = ctx.social?.isHostile(name) || ctx.social?.isAttackingNow(name, 15000)
  if (provoked) return
  // A fight the bot itself agreed to (someone asked, and it judged it worth it), or defending someone it promised to protect.
  if (ctx.tasks?.mayFight(name)) return
  if (sparring && pvp.allowSparring) {
    const invited = (ctx.memory?.chat || []).some((c) => c.from?.toLowerCase() === lower && Date.now() - c.at < 180000 &&
      /\b(pvp|duel|spar|fight|1v1|battle)\b/i.test(c.text))
    if (invited) return
    throw new ActionError('NOT_ALLOWED', `${name} hasn't asked you for a duel.`)
  }
  throw new ActionError('NOT_ALLOWED', `${name} hasn't attacked you. You only fight players who attack you (or who ask for a spar).`)
}

/** Find the nearest block matching any of `names` within range. */
function findNearestBlock (bot, names, maxDistance = 32) {
  const ids = names.map((n) => bot.registry.blocksByName[n]?.id).filter((id) => id !== undefined)
  return ids.length ? bot.findBlock({ matching: ids, maxDistance }) : null
}

/**
 * A station to use: one within 32 blocks, else one it knows about (its own, or one that stands there for anyone),
 * walked back to when that beats making another.
 * @param {string[]} names block names that will do
 * @param {{ spare?: boolean, skip?: string[] }} o spare = it carries one or the makings (then only a short walk
 *   back is worth it); skip = "x,y,z" keys of ones that won't do
 * @returns the block, or null
 */
async function stationFor (ctx, names, { spare = false, skip = [] } = {}) {
  const { bot } = ctx
  const dim = ctx.dimension()
  const keyOf = (p) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`
  const ids = names.map((n) => bot.registry.blocksByName[n]?.id).filter((id) => id !== undefined)
  if (!ids.length) return null
  const here = bot.entity.position
  const near = bot.findBlocks({ matching: ids, maxDistance: 32, count: 8 }).filter((p) => !skip.includes(keyOf(p))).sort((a, b) => a.distanceTo(here) - b.distanceTo(here))
  if (near[0]) {
    const b = bot.blockAt(near[0])
    ctx.places?.onStation?.(b.name, b.position, dim)
    return b
  }
  const known = ctx.places?.knownStations?.(names, here, dim, { maxDist: spare ? 40 : 128, skip }) || []
  for (const s of known.slice(0, 3)) {
    throwIfAborted(ctx.signal)
    const pos = new Vec3(s.x, s.y, s.z)
    const d = here.distanceTo(pos)
    ctx.log?.info?.(`Going back to ${s.mine ? 'its' : 'the'} ${s.name.replace(/_/g, ' ')} ${Math.round(d)} blocks away instead of making another.`)
    try {
      await walk(ctx, new goals.GoalNear(s.x, s.y, s.z, 3), pos, { timeoutMs: travelTimeout(ctx, d), label: `the ${s.name.replace(/_/g, ' ')} you know`, range: 3 })
    } catch (err) {
      if (err.code === 'ABORTED' || ctx.signal?.aborted) throw err
      ctx.log?.debug?.(`station: could not get back to the ${s.name} (${err.code || ''} ${err.message})`)
      continue
    }
    const b = bot.blockAt(pos)
    if (b && names.includes(b.name)) return b
    if (b) ctx.places?.forget?.(pos, dim) // loaded, and it isn't there any more
  }
  return null
}

/** Down in the water, with at least two blocks of it on top? */
const sunken = (bot, block) => [1, 2].every((dy) => isWater(bot.blockAt(block.position.offset(0, dy, 0))))

/**
 * Walk to where the block can really be clicked (in reach, with a clear line to one of its faces, like a crosshair:
 * not through leaves or a wall). Returns that face ({ normal, point }); throws NOT_IN_VIEW if no such spot was found.
 */
async function goNextTo (ctx, block, label) {
  const { bot } = ctx
  let face = clickableFace(bot, block)
  if (face) return face
  // Down in the water: walking can't get there, however long the planner looks for a way.
  if (sunken(bot, block)) {
    face = await diveFor(ctx, block, label)
    if (face) return face
  }
  const dist = bot.entity.position.distanceTo(block.position)
  try {
    await gotoGoal(ctx, new goals.GoalLookAtBlock(block.position, bot.world, { reach: 4 }), { timeoutMs: travelTimeout(ctx, dist), label })
  } catch (err) {
    if (err.code === 'ABORTED') throw err
    // No spot with a clear view: at least get close (it may still open up from there).
    await gotoGoal(ctx, new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2), { timeoutMs: travelTimeout(ctx, dist), label }).catch((e) => { if (e.code === 'ABORTED') throw e })
  }
  face = clickableFace(bot, block)
  if (face) return face
  face = await diveFor(ctx, block, label) // under water: the walking planner stays at the top
  if (face) return face
  const inWay = obstacle(bot, block)
  throw new ActionError('NOT_IN_VIEW', `You can't get a clear look at the ${String(label || block.name).replace(/_/g, ' ')} at ${fmtPos(block.position)}${inWay ? `: ${inWay.name.replace(/_/g, ' ')} is in the way` : ''}. Clear the way or use another one.`)
}

/**
 * Something under water that walking can't get a look at: swim over it and dive down to it (swim.js). → the face it
 * can click from down there, or null (no water there, no way through, swimming off). Throws OUT_OF_AIR when it had
 * to turn back for air. It stays down afterwards; the executor lets it up when the action ends.
 */
async function diveFor (ctx, block, label) {
  const { bot, signal } = ctx
  const swim = bot._swim
  if (!swim || !block || ctx.config.behavior?.swimming === 'off' || ctx.config.behavior?.swimming === false) return null
  const p = block.position
  const wet = (dx, dy, dz) => isWater(bot.blockAt(p.offset(dx, dy, dz)))
  if (![[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]].some((d) => wet(...d))) return null
  const inWater = () => Boolean(bot.entity.isInWater || swim.wet?.())
  if (!inWater()) {
    const dist = bot.entity.position.distanceTo(p)
    await gotoGoal(ctx, new goals.GoalNearXZ(p.x, p.z, 2), { timeoutMs: travelTimeout(ctx, dist), label }).catch((e) => { if (e.code === 'ABORTED') throw e })
    if (!inWater()) return null
  }
  const centre = p.offset(0.5, 0.5, 0.5)
  const near = (c) => Math.hypot(c.x + 0.5 - centre.x, c.y + 1.62 - centre.y, c.z + 0.5 - centre.z) <= 3.4
  const floor = (c) => { const b = bot.blockAt(new Vec3(c.x, c.y - 1, c.z)); return Boolean(b && b.boundingBox === 'block') }
  const skill = safe(() => ctx.intel.skill('survival')) ?? 0.5
  // Down there already, and not enough air for the way over, the digging and the way up? Up for a breath first.
  const eye = bot.entity.position.offset(0, 1.62, 0)
  if (Number.isFinite(bot.oxygenLevel) && submerged(bot, eye.x, eye.y, eye.z)) {
    const digMs = safe(() => block.digTime(bot.heldItem?.type ?? null, false, true, false, bot.heldItem?.enchants || [], bot.entity.effects)) || 0
    const top = topWater(bot, p.x, p.y + 1.5, p.z)
    const need = airNeeded(top === null ? 0 : top + 1 - p.y) + (eye.distanceTo(centre) / 3 + digMs / 1000) / 0.75
    if (bot.oxygenLevel < Math.min(18, need)) await swim.breathe({ signal })
    throwIfAborted(signal)
  }
  // Standing on the bottom digs five times faster than floating: go for a spot with ground under it first.
  let r = await swim.diveTo(centre, (c) => near(c) && floor(c), { signal, skill, maxNodes: 3000 })
  if (!r.ok && r.why === 'stuck') r = await swim.diveTo(centre, (c) => near(c) && floor(c), { signal, skill, maxNodes: 3000 }) // hung on something: once more
  if (!r.ok && r.why === 'no way') r = await swim.diveTo(centre, near, { signal, skill })
  throwIfAborted(signal)
  if (r.why === 'air') throw new ActionError('OUT_OF_AIR', `Ran out of air on the way down to the ${String(label || block.name).replace(/_/g, ' ')} and came up to breathe.`)
  if (!r.ok) return null
  await sleep(200)
  return clickableFace(bot, bot.blockAt(p) || block)
}

const CONTAINERS = ['chest', 'trapped_chest', 'barrel']
const FUELS = ['coal', 'charcoal', 'coal_block', 'blaze_rod', 'lava_bucket', 'dried_kelp_block']
const FUEL_ITEMS_PER_UNIT = { coal: 8, charcoal: 8, coal_block: 80, blaze_rod: 12, lava_bucket: 100, dried_kelp_block: 20 }
const perFuel = (name) => FUEL_ITEMS_PER_UNIT[name] ?? (name === 'stick' ? 0.5 : 1.5)

/** What it would burn: coal and the like first, then planks, logs, and sticks last. Never what it wants to smelt. */
function pickFuel (window, except) { // `window`: the open furnace, which knows the pockets better than bot.inventory while it's open
  const rank = (n) => { const i = FUELS.indexOf(n); return i >= 0 ? i : /_planks$/.test(n) ? 20 : /_log$/.test(n) ? 21 : n === 'stick' ? 22 : 99 }
  return window.items().filter((i) => i.name !== except && rank(i.name) < 99).sort((a, b) => rank(a.name) - rank(b.name))[0] || null
}
const KEEP_WHEN_STORING = /_sword$|_axe$|_pickaxe$|_shovel$|_hoe$|^shield$|^bow$|^crossbow$|^trident$|^mace$|_helmet$|_chestplate$|_leggings$|_boots$|^torch$|^fishing_rod$/

/** Plain ground and rock: what anyone digs aside to get at the block behind it. */
const GROUND = /^(dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|mud|moss_block|clay|sand|red_sand|gravel|snow|snow_block|stone|andesite|diorite|granite|calcite|tuff|deepslate|dripstone_block|netherrack|basalt|blackstone|soul_sand|soul_soil|end_stone)$/
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
/** What gives way to a hand: leaves, grass, vines. */
const SOFT = /_leaves$|^(short_|tall_)?grass$|fern$|^vine$|^dead_bush$|azalea$/
/** Is the block within `reach` of its eyes? */
const near = (bot, pos, reach) => bot.entity.position.offset(0, 1.62, 0).distanceTo(pos.offset(0.5, 0.5, 0.5)) <= reach

/** Report if the item we were holding broke during an action. */
function describeToolBreak (ctx, before) {
  if (!before || !before.maxDurability) return ''
  const stillHave = ctx.bot.inventory.items().some((i) => i.type === before.type)
  if (!stillHave) {
    ctx.notify?.('toolBroke', { item: before.name })
    return ` Your ${before.name} broke!`
  }
  return ''
}

const ARMOR_SLOTS = [
  [/_helmet$|^turtle_helmet$|_head$|carved_pumpkin/, 'head'],
  [/_chestplate$|^elytra$/, 'torso'],
  [/_leggings$/, 'legs'],
  [/_boots$/, 'feet']
]

// Foods that hurt you; only eaten when explicitly requested.
const BAD_FOODS = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chorus_fruit', 'suspicious_stew'])

// Blocks that open a GUI when right-clicked; we sneak while placing against them.
const INTERACTABLE = /chest|crafting_table|furnace|smoker|barrel|door|trapdoor|gate|button|lever|anvil|table|bed|shulker|hopper|dispenser|dropper|loom|stonecutter|grindstone|bell|note_block/

const BUILT = /planks$|glass|_bricks$|wool$|concrete|terracotta$|_door$|_bed$|lantern|bookshelf|carpet$|_sign$|_stairs$|_slab$|_fence$|_wall$|torch$|smooth_|chiseled_|quartz|crafting_table|furnace|chest|barrel/

/** A crafted-looking block with several other crafted-looking blocks around it: someone built this. */
function looksPlayerBuilt (bot, block) {
  if (!BUILT.test(block.name)) return false
  if (bot.entity && insideOwnBuild(bot, block.position)) return false
  let n = 0
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
    const b = bot.blockAt(block.position.offset(dx, dy, dz))
    if (b && BUILT.test(b.name)) n++
  }
  return n >= 4
}
let ownBuilds = []
/** Is this inside one of the bot's own buildings? (set by the executor) */
function insideOwnBuild (bot, pos) {
  return ownBuilds.some((o) => Math.abs(o.x - pos.x) <= 14 && Math.abs(o.z - pos.z) <= 14 && Math.abs(o.y - pos.y) <= 16)
}

/** Actions that need block breaking or inventory windows — not available through ViaBedrock yet. */
const { HIDDEN_OK } = require('./hide')
const ADVENTURE_BLOCKED = new Set(['hide', 'buildNetherPortal', 'plantCrops', 'harvestCrops', 'mineBlock', 'placeBlock', 'planBuilding', 'build', 'cancelBuilding', 'stripMine', 'shelter', 'pillarUp', 'bridge', 'climbOut', 'placeTorch', 'obtainItem', 'parkour'])
const SPECTATOR_OK = new Set(['recall', 'moveToPlayer', 'followPlayer', 'chatMessage', 'wait', 'emote', 'knowledge', 'readSigns'])
const BEDROCK_UNSUPPORTED = new Set(['setUpChest', 'stockChest', 'writeSign', 'settleIn', 'hide', 'buildNetherPortal', 'brewPotion', 'useAnvil', 'tradeWithVillager', 'enchantItem', 'plantCrops', 'harvestCrops', 'stripMine', 'climbOut', 'shelter', 'dropItems', 'obtainItem', 'mineBlock', 'craftItem', 'smeltItem', 'storeItems', 'takeItems', 'inspectContainer', 'planBuilding', 'build', 'cancelBuilding'])

// Wall-mounted things: place them against the side of a block, not on the floor.
const WALL_MOUNTED = /^(torch|soul_torch|ladder|\w+_wall_sign|lever|\w+_button|tripwire_hook)$/
const REPLACEABLE = /^(air|cave_air|water|lava|short_grass|grass|tall_grass|fern|large_fern|snow|dead_bush|vine|seagrass|\w+_flower|dandelion|poppy)$/

/**
 * Place `item` at `pos`: find a solid neighbour to click (preferring a wall
 * for torches/ladders), walk into reach without standing in the cell, sneak
 * against interactable blocks, and verify the result.
 * @param {{ clearSoft?: boolean }} opts dig out grass/flowers in the way first
 */
async function placeAt (ctx, pos, item, { clearSoft = true } = {}) {
  const { bot } = ctx
  if (!bot.registry.blocksByName[item.name] && !/_seeds$|torch$|_sign$|bucket$|^ladder$|_door$|_bed$|^string$|redstone$/.test(item.name)) {
    throw new ActionError('NOT_PLACEABLE', `${item.name} is not a placeable block.`)
  }
  let target = bot.blockAt(pos)
  if (!target) throw new ActionError('NOT_LOADED', `Chunk at ${fmtPos(pos)} is not loaded.`)
  if ((target.boundingBox !== 'empty' && !REPLACEABLE.test(target.name)) || PUT_THERE.test(target.name)) {
    throw new ActionError('OCCUPIED', `${fmtPos(pos)} is already occupied by ${target.name}.`)
  }
  if (clearSoft && target.boundingBox === 'empty' && !/^(air|cave_air|water|lava)$/.test(target.name) && target.diggable) {
    await goNextTo(ctx, target, target.name).catch(() => {})
    await digWithAbort(ctx, target).catch(() => {})
    target = bot.blockAt(pos)
  }

  const down = new Vec3(0, -1, 0)
  const sidesFirst = WALL_MOUNTED.test(item.name)
  const faces = sidesFirst
    ? [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), down, new Vec3(0, 1, 0)]
    : [down, new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, 1, 0)]
  const supports = faces.map((dir) => ({ dir, b: bot.blockAt(pos.plus(dir)) })).filter((x) => x.b && x.b.boundingBox === 'block')
  if (!supports.length) throw new ActionError('NO_SUPPORT', `Nothing solid next to ${fmtPos(pos)} to place against.`)
  // Only a face the crosshair can land on, like a player: never through leaves, glass or a wall.
  const pick = () => {
    for (const { dir, b } of supports) {
      const face = clickableFace(bot, b, { reach: 4.5, normal: dir.scaled(-1) })
      if (face) return { reference: b, faceVector: dir.scaled(-1), face }
    }
    return null
  }
  const inCell = () => bot.entity.position.floored().equals(pos) || bot.entity.position.offset(0, 1, 0).floored().equals(pos)
  let choice = inCell() ? null : pick()
  if (!choice) {
    try {
      await gotoGoal(ctx, new goals.GoalPlaceBlock(pos, bot.world, { range: 4, LOS: true }), {
        timeoutMs: travelTimeout(ctx, bot.entity.position.distanceTo(pos)), label: `placement spot for ${fmtPos(pos)}`
      })
    } catch (err) {
      if (err.code === 'ABORTED') throw err
    }
    choice = inCell() ? null : pick()
  }
  if (!choice) {
    const blocking = obstacle(bot, supports[0].b)
    throw new ActionError('NOT_IN_VIEW', `You can't see a side to place against at ${fmtPos(pos)} from anywhere close${blocking ? ` (${blocking.name.replace(/_/g, ' ')} in the way)` : ''}. Pick a spot you can see.`)
  }
  const { reference, faceVector, face } = choice

  await bot.equip(item, 'hand')
  const sneak = INTERACTABLE.test(reference.name)
  if (sneak) bot.setControlState('sneak', true)
  try {
    await bot.lookAt(face.point, true)
    await bot.placeBlock(reference, faceVector)
  } catch (err) {
    // placeBlock sometimes times out waiting for the server update even though it worked.
    const after = bot.blockAt(pos)
    if (!after || after.name === target.name) {
      throw new ActionError('PLACE_FAILED', `Could not place ${item.name} at ${fmtPos(pos)}: ${err.message}`)
    }
  } finally {
    if (sneak) bot.setControlState('sneak', false)
  }
  if (/^(chest|trapped_chest|barrel|\w*shulker_box)$/.test(item.name)) ctx.containers?.onPlaced(pos, item.name)
  ctx.placed?.(pos, item.name)
}

/** Look inside a container and remember what's in it. */
async function readContainer (ctx, block) {
  const { bot } = ctx
  await goNextTo(ctx, block, block.name)
  const container = await bot.openContainer(block)
  try {
    const contents = {}
    for (const i of container.containerItems()) contents[i.name] = (contents[i.name] || 0) + i.count
    const info = ctx.containers?.inspect(bot, block, contents)
    return { contents, info }
  } finally {
    container.close()
  }
}

/** "a community chest (sign: "free stuff") — missing since you last looked: 3 bread" */
function describeContainer (info) {
  if (!info) return ''
  return ` It looks like ${info.label}${info.reasons.length ? ` (${info.reasons.join('; ')})` : ''}.${info.changes ? ` ${info.changes[0].toUpperCase()}${info.changes.slice(1)}.` : ''}`
}

// Where each bot has already explored, so "explore" keeps heading somewhere new instead of random-walking in circles.
const exploreMemory = new WeakMap()

/**
 * A heading that keeps its general direction but avoids ground already covered and, out in the open, open water. With
 * no wood in its pockets, trees in sight draw it (outlook.js).
 */
function pickExploreAngle (bot, distance) {
  const mem = exploreMemory.get(bot) || { heading: Math.random() * Math.PI * 2, trail: [] }
  exploreMemory.set(bot, mem)
  const p = bot.entity.position
  let best = null
  const angles = Array.from({ length: 20 }, (_, i) => i === 0 ? mem.heading : i < 8 ? mem.heading + (Math.random() - 0.5) * Math.PI * 0.7 : mem.heading + (i - 7 + Math.random() - 0.5) * Math.PI / 6.5)
  const open = safe(() => /overworld/.test(String(bot.game?.dimension)) && openSky(bot))
  const views = open ? safe(() => outlook(bot, angles)) : null
  const wood = open && !safe(() => bot.inventory.items().some((i) => /_(log|planks|stem)$/.test(i.name)))
  for (const [i, a] of angles.entries()) {
    const tx = p.x + Math.cos(a) * distance
    const tz = p.z + Math.sin(a) * distance
    const nearest = mem.trail.length ? Math.min(...mem.trail.map((t) => Math.hypot(t.x - tx, t.z - tz))) : distance * 2
    const turn = Math.abs(Math.atan2(Math.sin(a - mem.heading), Math.cos(a - mem.heading)))
    const score = Math.min(nearest, distance * 2) - turn * distance * 0.25 + (views ? scoreOf(views[i], { wood }) * distance : 0)
    if (!best || score > best.score) best = { a, score }
  }
  return best.a
}

/** Remember the leg just walked; if we barely moved (blocked), turn well away from that heading. */
function noteExplored (bot, from, intended) {
  const mem = exploreMemory.get(bot) || { heading: intended, trail: [] }
  exploreMemory.set(bot, mem)
  const p = bot.entity.position
  mem.trail.push({ x: from.x, z: from.z })
  mem.trail.push({ x: p.x, z: p.z })
  if (mem.trail.length > 24) mem.trail.splice(0, mem.trail.length - 24)
  const moved = Math.hypot(p.x - from.x, p.z - from.z)
  mem.heading = moved > 4 ? Math.atan2(p.z - from.z, p.x - from.x) : intended + Math.PI / 2 + Math.random() * Math.PI / 2
}

// ---------------------------------------------------------------------------
// The action registry
// ---------------------------------------------------------------------------

const ACTIONS = {
  moveToBlock: {
    description: 'Walk/climb/swim to a coordinate. Use coordinates from the state JSON.',
    params: { x: 'number', y: 'number', z: 'number', range: 'number, optional — how close to get (default 1)' },
    async run (ctx, args) {
      const { bot } = ctx
      const target = new Vec3(argNumber(args, 'x'), argNumber(args, 'y', { min: -64, max: 320 }), argNumber(args, 'z'))
      const range = argNumber(args, 'range', { min: 0, max: 16, def: 1 })
      const distance = bot.entity.position.distanceTo(target)
      assertTravelDistance(ctx, distance)

      const goal = range < 1
        ? new goals.GoalBlock(Math.floor(target.x), Math.floor(target.y), Math.floor(target.z))
        : new goals.GoalNear(target.x, target.y, target.z, range)
      await walk(ctx, goal, target, { timeoutMs: travelTimeout(ctx, distance), label: fmtPos(target), range: Math.max(1, range) })
      return `Arrived near ${fmtPos(target)}. Now at ${fmtPos(bot.entity.position)}.`
    }
  },

  moveToPlayer: {
    description: 'Walk to a player by username.',
    params: { playerName: 'string', range: 'number, optional (default 2)' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const range = argNumber(args, 'range', { min: 1, max: 16, def: 2 })
      const entity = await reachSight(ctx, name)
      const distance = bot.entity.position.distanceTo(entity.position)
      assertTravelDistance(ctx, distance)
      await gotoGoal(ctx, new goals.GoalFollow(entity, range), { timeoutMs: travelTimeout(ctx, distance), label: name })
      // Having walked up to someone, it looks at them.
      if (entity.isValid) await Promise.resolve(bot._human?.glance ? bot._human.glance(entity, 900) : bot.lookAt(entity.position.offset(0, 1.5, 0))).catch(() => {})
      return `Reached ${name}.`
    }
  },

  followPlayer: {
    description: 'Follow a player around for a while (e.g. when asked to "come with me").',
    params: { playerName: 'string', durationSeconds: 'number, optional (default 30, max 120)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const name = argString(args, 'playerName')
      const duration = argNumber(args, 'durationSeconds', { min: 3, max: 120, def: 30 })
      let entity = await reachSight(ctx, name)
      let goal = new goals.GoalFollow(entity, 2)
      bot.pathfinder.setGoal(goal, true)
      try {
        const end = Date.now() + duration * 1000
        let facedAt = 0
        while (Date.now() < end) {
          await abortableSleep(500, signal)
          // Left behind: on to where they were last, and after them again from there.
          if (!entity.isValid) {
            bot.pathfinder.setGoal(null)
            entity = await reachSight(ctx, name)
            goal = new goals.GoalFollow(entity, 2)
            bot.pathfinder.setGoal(goal, true)
          }
          // Caught up and standing: it turns to the person it is with, instead of staring the way it came.
          if (!bot.pathfinder.isMoving() && Date.now() - facedAt > 2500 && entity.position.distanceTo(bot.entity.position) < 6) {
            facedAt = Date.now()
            Promise.resolve(bot._human?.glance ? bot._human.glance(entity, 1200) : bot.lookAt(entity.position.offset(0, 1.5, 0))).catch(() => {})
          }
          // Stopped to type: stand still, then catch up.
          if (ctx.isPaused?.()) {
            bot.pathfinder.setGoal(null)
            while (ctx.isPaused()) await abortableSleep(100, signal)
            bot.pathfinder.setGoal(goal, true)
          }
        }
      } finally {
        bot.pathfinder.setGoal(null)
      }
      return `Followed ${name} for ${duration}s.`
    }
  },

  explore: {
    description: 'Wander in a random (or given) direction to discover new terrain and resources.',
    params: { distance: 'number, optional (default 24, max 64)', direction: 'optional: north|south|east|west' },
    async run (ctx, args) {
      const { bot } = ctx
      const distance = argNumber(args, 'distance', { min: 8, max: 64, def: 24 })
      const dirs = { north: -Math.PI / 2, south: Math.PI / 2, east: 0, west: Math.PI }
      const dirName = args?.direction ? normalizeName(args.direction) : null
      const p = bot.entity.position
      const angle = dirs[dirName] ?? pickExploreAngle(bot, distance)
      const from = p.clone()
      const tx = Math.floor(p.x + Math.cos(angle) * distance)
      const tz = Math.floor(p.z + Math.sin(angle) * distance)
      try {
        await gotoGoal(ctx, new goals.GoalNearXZ(tx, tz, 3), { timeoutMs: travelTimeout(ctx, distance), label: `(${tx}, ~, ${tz})` })
      } catch (err) {
        // Partial progress still counts as exploring.
        if (err.code === 'PATH_TIMEOUT' || err.code === 'STUCK') {
          noteExplored(bot, from, angle)
          return `Explored part of the way (${err.code}). Now at ${fmtPos(bot.entity.position)}.`
        }
        throw err
      }
      noteExplored(bot, from, angle)
      return `Explored to ${fmtPos(bot.entity.position)}.`
    }
  },

  mineBlock: {
    description: 'Find the nearest block(s) of a type, walk to them and mine them. Auto-equips the best tool and picks up drops.',
    params: { blockType: 'string, e.g. "oak_log", "stone", "iron_ore", or "log" for any wood', count: 'number, optional (default 1, max 16)', maxDistance: 'number, optional search radius (default 32)', exact: 'true to never substitute another kind (default: exact whenever you are doing a task for someone)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const blockType = argString(args, 'blockType')
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 16, def: 1 }))
      const askedDistance = argNumber(args, 'maxDistance', { min: 4, max: 64, def: 32 })
      let maxDistance = Math.max(askedDistance, 16) // a model asking for 5 blocks only makes it miss what is right behind a tree
      let widened = askedDistance >= 64

      let ids = resolveBlockIds(bot, blockType)
      if (ids.length === 0) throw new ActionError('UNKNOWN_BLOCK', `"${blockType}" is not a known block type.`)
      // Wood is wood: when there is no oak around but other logs are, take those (any log works for planks, tools, tables).
      // Exact when someone asked for exactly this item (a gather task for it) or the call says so; crafting wood is any wood.
      const task = ctx.tasks?.active?.()
      const wanted = normalizeName(blockType)
      const taskWantsThis = Boolean(task && task.kind === 'gather' && task.item && (task.item === wanted || task.item === wanted.replace(/_ore$/, '')))
      const exact = args.exact === true || args.exact === 'true' || taskWantsThis
      // Plenty already? (not for someone's task)
      if (!task && args.count !== undefined) {
        const first = bot.registry.blocks[ids[0]]
        const dropName = Array.isArray(first?.drops) && first.drops[0] != null ? bot.registry.items[first.drops[0]]?.name : null
        const have = dropName ? (inventorySummary(bot)[dropName] || 0) : 0
        if (dropName && have >= Math.max(16, count * 3)) return `You already carry ${have} ${dropName}: no need to mine more.`
      }
      const anyLog = !exact && /_log$/.test(normalizeName(blockType)) ? allLogIds(bot) : null
      // No tool that can harvest any of these: say so at once, before searching and walking.
      const harvestable = ids.some((id) => {
        const def = bot.registry.blocks[id]
        return !def?.harvestTools || bot.inventory.items().some((i) => def.harvestTools[i.type])
      })
      if (!harvestable) {
        const def = bot.registry.blocks[ids[0]]
        const needed = Object.keys(def.harvestTools).map((id) => bot.registry.items[id]?.name).filter(Boolean)
        const cheapest = needed.find((n) => /^wooden_/.test(n)) || needed.find((n) => /^stone_/.test(n)) || needed[0]
        throw new ActionError('NO_SUITABLE_TOOL', `Mining ${blockType} by hand drops nothing: it needs a ${needed.slice(0, 3).join(' / ')}. Get one first: obtainItem ${cheapest} (it makes everything on the way).`)
      }

      const skip = new Set() // positions we failed to reach/mine this action
      let mined = 0
      let failures = 0
      const failureNotes = []
      const maxFailures = 3
      const sealed = new Set() // matches buried in rock or out of sight; looked at anew each time (it moves, and digs things free)
      const drifted = new Set()

      while (mined < count && failures < maxFailures) {
        throwIfAborted(signal)
        let candidates = bot.findBlocks({ matching: ids, maxDistance, count: 64 })
          .filter((pos) => !skip.has(pos.toString()))
        if (candidates.length === 0 && anyLog && ids !== anyLog) {
          ids = anyLog
          candidates = bot.findBlocks({ matching: ids, maxDistance, count: 64 }).filter((pos) => !skip.has(pos.toString()))
        }
        if (candidates.length === 0 && !widened) { // nothing close: look much further before giving up
          widened = true
          maxDistance = 64
          candidates = bot.findBlocks({ matching: ids, maxDistance, count: 64 }).filter((pos) => !skip.has(pos.toString()))
        }
        // Realistic sight: only blocks with a side open to the air can be known about (no ores through solid rock).
        if (ctx.config.senses?.realisticSight !== false && !(ctx.config.intelligence?.allowXray && ctx.intel?.can?.('seeThroughWalls', 'senses'))) {
          const hidden = candidates.filter((p) => !exposed(bot, p))
          hidden.forEach((p) => sealed.add(p.toString()))
          candidates = candidates.filter((p) => !hidden.includes(p))
          // Ore further off: it must have it in view from here, or have seen some around there before. An open side in a
          // cave thirty blocks below its feet tells it nothing.
          while (candidates.length && !knownOre(ctx, candidates[0])) sealed.add(candidates.shift().toString())
        }
        if (candidates.length === 0) break
        const pos = candidates[0] // findBlocks returns nearest first
        const block = bot.blockAt(pos)
        if (!block || !ids.includes(block.type)) { skip.add(pos.toString()); continue }
        // Good guest: leave other players' builds alone.
        if (ctx.config.behavior.noGrief && looksPlayerBuilt(bot, block)) {
          skip.add(pos.toString())
          failureNotes.push(`skipped ${block.name} at ${fmtPos(pos)}: it's part of someone's build`)
          continue
        }

        try {
          if (!block.diggable) throw new ActionError('UNBREAKABLE', `${block.name} cannot be mined.`)
          await equipToolFor(ctx, block)

          // Walk until a face of the block is in reach with a clear line to it (the crosshair can land on it).
          let walked = false
          // Right beside it with only some ground in the way (dirt on the stone it wants): dig that off, like anyone
          // would. The route planner counts only what is in view now and would look for a way round it.
          const digAside = async () => {
            for (let i = 0, solid = 0; i < 5 && solid < 2 && mined < count && !clickableFace(bot, block); i++) {
              const inWay = near(bot, pos, 4) ? obstacle(bot, block) : null
              if (!inWay || !(GROUND.test(inWay.name) || SOFT.test(inWay.name)) || !near(bot, inWay.position, 4)) break
              if (inWay.position.y < bot.entity.position.y - 0.5 && Math.hypot(inWay.position.x + 0.5 - bot.entity.position.x, inWay.position.z + 0.5 - bot.entity.position.z) < 0.8) break // its own footing
              if (!mayDigAside(ctx, inWay)) break
              if (!SOFT.test(inWay.name)) solid++
              await equipToolFor(ctx, inWay)
              await digWithAbort(ctx, inWay)
              if (ids.includes(inWay.type)) mined++
            }
          }
          await digAside()
          // Wrapped in leaves on every side (a trunk under the canopy it stands on): no spot has a view of it until some
          // are gone, so get beside it first and clear them from there.
          if (mined < count && !clickableFace(bot, block) && SIDES.every((d) => bot.blockAt(pos.offset(...d))?.boundingBox !== 'empty') && bot.entity.position.distanceTo(pos) <= 12) {
            await gotoGoal(ctx, new goals.GoalNear(pos.x, pos.y, pos.z, 2), { timeoutMs: 12000, label: `${block.name} at ${fmtPos(pos)}`, thinkMs: 2500 }).catch((err) => { if (err.code === 'ABORTED') throw err })
            await digAside()
          }
          if (mined >= count) { if (ctx.config.behavior.autoCollectDrops) await collectNearbyDrops(ctx, pos, 4, 4000).catch(() => {}); break }
          if (!clickableFace(bot, block)) {
            const dist = bot.entity.position.distanceTo(pos)
            walked = true
            try {
              if (sunken(bot, block) && await diveFor(ctx, block, block.name)) { /* down beside it */ } else if (Math.abs(pos.y - bot.entity.position.y) >= 12) {
                await walk(ctx, new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 }), pos, { timeoutMs: travelTimeout(ctx, dist), label: `${block.name} at ${fmtPos(pos)}`, range: 2 })
              } else await gotoGoal(ctx, new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 }), {
                // Close by, it sees soon enough whether it can get at it: a log too high up isn't worth ten seconds of planning.
                timeoutMs: travelTimeout(ctx, dist), label: `${block.name} at ${fmtPos(pos)}`, thinkMs: 1200 + 150 * dist
              })
            } catch (err) {
              // Under water the walking planner stays at the top: swim over it and dive (swim.js).
              if (err.code === 'ABORTED' || err.code === 'OUT_OF_AIR' || !(await diveFor(ctx, block, block.name))) throw err
            }
          }

          let fresh = bot.blockAt(pos)
          if (!fresh || !ids.includes(fresh.type)) { skip.add(pos.toString()); continue } // someone else mined it
          let face = clickableFace(bot, fresh)
          if (!face && (bot.entity.isInWater || bot._swim?.wet?.())) face = await diveFor(ctx, fresh, fresh.name)
          // Leaves or grass in the way: punch through them like anyone would (never someone's build).
          for (let i = 0; !face && i < 3; i++) {
            const inWay = obstacle(bot, fresh)
            if (!inWay || !/leaves|^(short_|tall_)?grass$|fern|vine|snow$|dead_bush|azalea$/.test(inWay.name) || inWay.position.distanceTo(bot.entity.position) > 5) break
            await digWithAbort(ctx, inWay)
            fresh = bot.blockAt(pos)
            face = fresh && clickableFace(bot, fresh)
          }
          if (!face) throw new ActionError('NOT_IN_VIEW', `Could not get a clear look at ${fresh.name} at ${fmtPos(pos)}${obstacle(bot, fresh) ? ` (${obstacle(bot, fresh).name.replace(/_/g, ' ')} in the way)` : ''}.`)

          await equipToolFor(ctx, fresh) // inventory may have changed while walking
          const toolBefore = bot.heldItem
          // Just arrived: a moment to bring the crosshair onto it before the first swing (shorter with practice).
          if (walked && ctx.config.behavior.imprecise !== false) await sleep(50 + Math.random() * 240 * (1 - (safe(() => ctx.intel.skill('survival')) ?? 0.5)))
          throwIfAborted(signal)
          // The last look, from where it now stands: lava behind it, a drop under its own feet, gravel overhead.
          const look = ctx.foresee?.dig(pos, { asked: Boolean(task) })
          if (look?.stop) throw new ActionError('FORESEEN', `left the ${fresh.name} at ${fmtPos(pos)} alone: ${look.why}${look.fix ? ` (${look.fix})` : ''}`)
          await digWithAbort(ctx, fresh, face.normal)
          mined++
          if (look?.unknown?.length) ctx.foresee.learn(look.unknown) // it happened, and it hadn't seen it coming
          bot._swim?.release() // what it knocked loose floats up, and so does it
          const broke = describeToolBreak(ctx, toolBefore)
          if (broke) failureNotes.push(broke.trim())

          if (ctx.config.behavior.autoCollectDrops) await collectNearbyDrops(ctx, pos, 4, 4000).catch(() => {})
        } catch (err) {
          if (err.code === 'ABORTED' || err.code === 'NO_SUITABLE_TOOL') throw err
          if (err.code === 'OUT_OF_AIR') {
            // Up for air, then down again for the same block (twice at most: after that it is too deep for its lungs).
            const tries = (ctx.airTries ??= new Map())
            const n = (tries.get(pos.toString()) || 0) + 1
            tries.set(pos.toString(), n)
            await bot._swim?.breathe({ signal })
            if (n <= 2) continue
          }
          if (err.code === 'OUT_OF_REACH' && !drifted.has(pos.toString())) { drifted.add(pos.toString()); continue } // carried off by the water: back to it once
          skip.add(pos.toString())
          failures++
          failureNotes.push(err.message)
          ctx.log.debug(`mineBlock: skipping ${fmtPos(pos)}: ${err.message}`)
        }
      }

      const notes = failureNotes.length ? ` Notes: ${[...new Set(failureNotes)].slice(0, 3).join(' | ')}` : ''
      if (mined === 0) {
        throw new ActionError(failures ? 'MINING_FAILED' : 'NOT_FOUND',
          failures ? `Could not mine any ${blockType}.${notes}` : `No ${blockType} in sight within ${maxDistance} blocks${sealed.size ? ' (any there may be is buried in rock where you can\'t see it: for ores, stripMine digs to them)' : ''}.`)
      }
      return `Mined ${mined}/${count} ${blockType}.${notes}`
    }
  },

  placeBlock: {
    description: 'Place a block from your inventory at an exact coordinate (needs an adjacent solid block to place against).',
    params: { blockType: 'string (inventory item name)', x: 'number', y: 'number', z: 'number' },
    async run (ctx, args) {
      const { bot } = ctx
      const blockType = argString(args, 'blockType')
      const pos = new Vec3(argNumber(args, 'x'), argNumber(args, 'y', { min: -64, max: 319 }), argNumber(args, 'z')).floored()
      const item = findInventoryItem(bot, blockType)
      if (!item) throw new ActionError('MISSING_ITEM', `No "${blockType}" in inventory.`)
      assertTravelDistance(ctx, bot.entity.position.distanceTo(pos))
      await placeAt(ctx, pos, item)
      return `Placed ${item.name} at ${fmtPos(pos)}.`
    }
  },

  chatMessage: {
    description: 'Say something in public chat.',
    params: { text: 'string (short, natural, in character)' },
    async run (ctx, args) {
      const text = argString(args, 'text', { maxLength: 512 })
      const sent = await ctx.chat.send(text, 'tool')
      if (!sent) throw new ActionError('CHAT_BLOCKED', 'Chat is disabled or rate-limited right now; do something else.')
      return `Said: "${sent}"`
    }
  },

  equipItem: {
    description: 'Equip an item from inventory into your hand, off-hand or an armor slot (armor slot auto-detected).',
    params: { itemName: 'string', destination: 'optional: hand|off-hand|head|torso|legs|feet' },
    async run (ctx, args) {
      const { bot } = ctx
      const itemName = argString(args, 'itemName')
      const item = findInventoryItem(bot, itemName)
      if (!item) throw new ActionError('MISSING_ITEM', `No "${itemName}" in inventory. Inventory: ${JSON.stringify(inventorySummary(bot))}`)
      let dest = args?.destination ? normalizeName(args.destination).replace('offhand', 'off-hand').replace('off_hand', 'off-hand') : null
      if (!dest) dest = ARMOR_SLOTS.find(([re]) => re.test(item.name))?.[1] || 'hand'
      const valid = ['hand', 'off-hand', 'head', 'torso', 'legs', 'feet']
      if (!valid.includes(dest)) throw new ActionError('INVALID_ARGS', `destination must be one of ${valid.join(', ')}.`)
      // A tool or weapon does nothing in the off hand: whoever says so means "hold it".
      if (dest === 'off-hand' && /_(pickaxe|axe|shovel|hoe|sword|spear)$/.test(item.name)) dest = 'hand'
      if (dest !== 'hand') await ctx.uiPause?.('equip') // armor and the off-hand go through the inventory screen
      try {
        await bot.equip(item, dest)
      } catch (err) {
        throw new ActionError('EQUIP_FAILED', `Could not equip ${item.name} to ${dest}: ${err.message}`)
      }
      return `Equipped ${item.name} (${dest}).`
    }
  },

  attackTarget: {
    description: 'Fight an entity by its id (from nearbyEntities) with real tactics: crits, w-taps, strafing, shield, axe vs shields, axe/sword combos, ' +
      'bow/crossbow at range, mace + wind-charge smashes, splash potions, golden apples, totems, cobwebs, pearl escapes, per-mob tactics. ' +
      'Uses whatever you carry and the style that has worked best before, unless you pass one.',
    params: {
      entityId: 'number',
      maxSeconds: 'number, optional (default 25)',
      style: 'optional: aggressive|balanced|cautious|hitAndRun|comboAxe|ranged|mace',
      sparring: 'optional boolean — a friendly duel the player asked for',
      game: 'optional boolean — a PvP minigame opponent',
      until: 'optional: "death" for a spar to the end (default: stop at 3 hearts outside arenas)',
      duel: 'internal: a round of a duel with a score (together.js speaks for it)',
      hunt: 'internal: the player you hunt in a manhunt'
    },
    async run (ctx, args) {
      const { bot, config } = ctx
      const id = Math.floor(argNumber(args, 'entityId'))
      const maxSeconds = argNumber(args, 'maxSeconds', { min: 2, max: 90, def: 25 })
      const entity = bot.entities[id]
      if (!entity || !entity.isValid) throw new ActionError('NOT_FOUND', `No entity with id ${id} nearby.`)
      if (entity === bot.entity) throw new ActionError('INVALID_TARGET', 'You cannot attack yourself.')
      if (entity.name === 'item' || entity.type === 'projectile' || entity.type === 'orb') {
        throw new ActionError('INVALID_TARGET', `${entity.name} cannot be attacked.`)
      }
      if (entity.type === 'player') assertMayFightPlayer(ctx, entity.username, Boolean(args?.sparring), Boolean(args?.game))
      // A friendly spar outside an arena stops at 3 hearts, either way (nobody loses their stuff): gg.
      const arena = Boolean(args?.game) || Boolean(safe(() => ctx.network?.pvpGame()))
      const sparStop = entity.type === 'player' && args?.sparring && !arena && !/death|end|kill/i.test(String(args?.until || '')) ? (ctx.config.pvp.sparStopHealth ?? 6) : 0
      const label = entity.username || entity.displayName || entity.name
      if (bot.entity.position.distanceTo(entity.position) > 32) throw new ActionError('TOO_FAR', `${label} is too far away to chase.`)

      if (config.behavior.autoEquipWeapon) await equipBestWeapon(ctx).catch(() => {})
      const weaponBefore = bot.heldItem

      const key = entity.type === 'player' ? `player:${entity.username}` : entity.name
      const available = combat.availableStyles(bot, ctx.intel)
      const style = ctx.learning
        ? ctx.learning.combat.chooseStyle(key, { forced: args?.style, available })
        : { name: 'balanced', crit: true, wtap: true, strafe: true, shield: true, retreatHealth: 7 }
      // Skilled fighters with better gear (or just better) press harder: fight on at lower health, favour aggressive styles.
      if (ctx.intel && !args?.style && !ctx.oneLife?.()) {
        const prof = ctx.intel.combatProfile()
        const bold = combat.boldness({ own: combat.ownPower(bot), opp: combat.opponentPower(entity), skill: prof.skill, level: prof.level, health: bot.health })
        if (bold > 0.1) {
          style.retreatHealth = Math.max(2, style.retreatHealth - Math.round(bold * 3))
          if (['balanced', 'cautious', 'hitAndRun'].includes(style.name) && Math.random() < bold * 0.8) {
            const pick = available.includes('comboAxe') && bold > 0.4 ? 'comboAxe' : 'aggressive'
            if (available.includes(pick)) { const base = COMBAT_STYLES[pick]; Object.assign(style, { name: pick, ...base, retreatHealth: Math.max(2, base.retreatHealth - Math.round(bold * 3)) }) }
          }
          ctx.log.info(`Feeling confident against ${label} (boldness ${bold.toFixed(2)}).`)
        }
      }
      // One life: out of a fight with health to spare, whatever the style says.
      if (ctx.oneLife?.()) style.retreatHealth = Math.min(14, style.retreatHealth + 4)
      if (sparStop) style.sparStop = sparStop
      if (args?.duel) style.over = () => ctx.duel?.()?.state !== 'round' // someone died, or they called it: hands down
      ctx.log.info(`Fighting ${label} with style "${style.name}" (retreat at ${style.retreatHealth} hp${sparStop ? `, friendly: stops at ${sparStop / 2} hearts` : ''}) — kit: ${combat.describeKit(bot)}`)

      let result
      try {
        result = await combat.fight(ctx, entity, style, maxSeconds)
      } catch (err) {
        // Died mid-fight: that's a loss worth learning from.
        if (err.code === 'ABORTED' && bot.health <= 0) {
          ctx.learning?.combat.record(key, style.name, 'loss', { hitsLanded: 0, hitsTaken: 0, healthLost: 20, durationMs: 0 })
          ctx.notify?.('fightEnded', { key, label, style: style.name, outcome: 'loss', isPlayer: entity.type === 'player' })
        }
        throw err
      }

      ctx.learning?.combat.record(key, style.name, result.outcome, result)
      ctx.learning?.markDirty()
      ctx.notify?.('fightEnded', { key, label, style: style.name, isPlayer: entity.type === 'player', ...result })
      const broke = describeToolBreak(ctx, weaponBefore)
      const usedList = Object.entries(result.used || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ')
      const tactics = [result.resets ? `backed off to heal ${result.resets}x and went back in` : '', result.pushedLow ? 'kept pushing while low because the fight could still be won' : '', result.feints ? 'turned on them mid-retreat' : ''].filter(Boolean).join(', ')
      const stats = `${result.hitsLanded} hits landed, ${result.hitsTaken} taken, style ${style.name}${usedList ? `, used ${usedList}` : ''}${tactics ? `; ${tactics}` : ''}`

      switch (result.outcome) {
        case 'spar_won':
          if (!args?.duel) ctx.chat?.send(pick(['gg', 'gg, good fight', 'gg! again?', 'ggs']), 'reaction').catch(() => {})
          return `Won the friendly spar against ${label} (${stats}). Stopped before anyone died.`
        case 'spar_lost':
          if (!args?.duel) ctx.chat?.send(pick(['gg you got me', 'gg, nice', 'ok ok gg', 'gg, rematch?']), 'reaction').catch(() => {})
          return `Lost the friendly spar against ${label} (${stats}). Called it at low health.`
        case 'win':
          if (entity.type !== 'player') ctx.notify?.('killedMob', { mob: label })
          return `Defeated ${label} (${stats}).${broke}`
        case 'over':
          return `The round against ${label} is over (${stats}).`
        case 'escaped':
          return `${label} got away (${stats}).${broke}`
        case 'fled': {
          // Losing: get out, then try to heal.
          let note = ''
          try {
            if (bot.health <= 6 && entity.isValid && (ctx.intel?.can('pearlEscape') ?? true) && await combat.pearlEscape(ctx, entity)) note = ' Pearled away.'
            else await ACTIONS.retreat.run(ctx, { entityId: id, distance: 18 })
            await ACTIONS.eatFood.run(ctx, {})
            note += ` Retreated and ate to recover${result.fledWhy ? ` (${result.fledWhy})` : ''}.`
          } catch (err) {
            if (err.code === 'ABORTED') throw err
            note = ` Retreated (${err.message})`
          }
          throw new ActionError('LOSING_FIGHT', `Health dropped to ${Math.round(bot.health)} fighting ${label}, so you backed off (${stats}).${note}${broke}`)
        }
        default:
          throw new ActionError('TIMEOUT', `Fought ${label} for ${maxSeconds}s without finishing it (${stats}).${broke}`)
      }
    }
  },

  retreat: {
    description: 'Run away from an entity (use when outmatched or low on health).',
    params: { entityId: 'number', distance: 'number, optional (default 16)' },
    async run (ctx, args) {
      const { bot } = ctx
      const id = Math.floor(argNumber(args, 'entityId'))
      const distance = argNumber(args, 'distance', { min: 6, max: 48, def: 16 })
      const entity = bot.entities[id]
      if (!entity) throw new ActionError('NOT_FOUND', `No entity with id ${id} nearby.`)
      bot.setControlState('sprint', true)
      try {
        await gotoGoal(ctx, new goals.GoalInvert(new goals.GoalFollow(entity, distance)), {
          timeoutMs: 15000, label: `${distance} blocks away from ${entity.name}`
        })
      } catch (err) {
        if (err.code !== 'PATH_TIMEOUT' && err.code !== 'STUCK') throw err
      } finally {
        bot.setControlState('sprint', false)
      }
      const now = entity.isValid ? round1(bot.entity.position.distanceTo(entity.position)) : '?'
      return `Retreated; now ${now} blocks from ${entity.name}.`
    }
  },

  eatFood: {
    description: 'Eat food from your inventory (picks the best food if foodName is omitted).',
    params: { foodName: 'string, optional' },
    async run (ctx, args) {
      const { bot } = ctx
      const foods = bot.registry.foodsByName
      let item
      if (args?.foodName) {
        item = findInventoryItem(bot, args.foodName)
        if (!item || !foods[item.name]) throw new ActionError('MISSING_ITEM', `No edible "${args.foodName}" in inventory.`)
      } else {
        item = bot.inventory.items()
          .filter((i) => foods[i.name] && !BAD_FOODS.has(i.name))
          .sort((a, b) => foods[b.name].effectiveQuality - foods[a.name].effectiveQuality)[0]
        if (!item) throw new ActionError('NO_FOOD', 'You have no safe food. Hunt animals, fish or harvest crops.')
      }
      if (bot.food >= 20 && !/golden_apple|chorus/.test(item.name)) throw new ActionError('NOT_HUNGRY', 'You are not hungry.')
      await bot.equip(item, 'hand')
      try {
        await bot.consume()
      } catch (err) {
        throw new ActionError('EAT_FAILED', `Could not eat ${item.name}: ${err.message}`)
      }
      return `Ate ${item.name}. Food is now ${bot.food}/20.`
    }
  },

  collectDrops: {
    description: 'Pick up items lying on the ground nearby that are worth having (nearbyEntities shows "pickUp: take/leave" for each). ' +
      "Leaves other players' things, junk and anything next to a monster or in lava. itemName: only that item. everything: true also takes junk.",
    params: { radius: 'number, optional (default 12)', itemName: 'string, optional', everything: 'optional boolean' },
    async run (ctx, args) {
      const radius = argNumber(args, 'radius', { min: 2, max: 32, def: 12 })
      const only = args.itemName ? normalizeName(argString(args, 'itemName')) : null
      const verdict = (e) => ctx.dropVerdict?.(e)
      const filter = (e) => {
        const it = safe(() => e.getDroppedItem())
        if (only) return it?.name === only || it?.name?.includes(only)
        const v = verdict(e)
        if (!v) return true
        if (v.take) return true
        return Boolean(args.everything) && /junk|plenty|too far/.test(v.why) // never other players' things
      }
      const left = Object.values(ctx.bot.entities).filter((e) => e.name === 'item' && e.position.distanceTo(ctx.bot.entity.position) <= radius && !filter(e))
      // Full, and something worth having is lying there: throw out a stack of junk first, like a player would.
      if (ctx.bot.inventory.emptySlotCount() === 0 && Object.values(ctx.bot.entities).some((e) => e.name === 'item' && filter(e))) {
        const junk = ctx.bot.inventory.items().find((i) => JUNK.test(i.name))
        if (junk) await ctx.bot.toss(junk.type, null, junk.count)
      }
      const n = await collectNearbyDrops(ctx, ctx.bot.entity.position, radius, 30000, filter)
      const leftNote = left.length ? ` Left ${left.length} (${[...new Set(left.map((e) => verdict(e)?.why).filter(Boolean))].slice(0, 2).join('; ')}).` : ''
      if (n === 0) throw new ActionError('NOT_FOUND', `Nothing worth picking up within ${radius} blocks.${leftNote}`)
      return `Picked up ${n} item stack(s).${leftNote}`
    }
  },

  experimentCrafting: {
    description: 'Try putting items together in the crafting grid (2x2 in your inventory, 3x3 at a crafting table) and see what they make. This is how you discover recipes you do not know yet. Give itemName to aim at one thing; it still just tries combinations.',
    params: { itemName: 'string, optional: what you are trying to make', tries: 'number, optional (default 6, max 14)' },
    async run (ctx, args) {
      const { bot, recipes, signal } = ctx
      if (!recipes) throw new ActionError('UNSUPPORTED', 'Experimenting is not available.')
      const target = args.itemName ? normalizeName(argString(args, 'itemName')) : null
      const tries = Math.floor(argNumber(args, 'tries', { min: 1, max: 14, def: 6 }))
      if (target && !bot.registry.itemsByName[target]) throw new ActionError('UNKNOWN_ITEM', `"${target}" is not a known item.`)
      if (Object.keys(inventorySummary(bot)).length === 0) throw new ActionError('NOTHING_TO_TRY', 'You are carrying nothing to experiment with. Collect some materials first.')
      // 3x3 at a nearby crafting table (about half the time, when there is one), else the 2x2 inventory grid.
      let table = bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 16 })
      let win
      let opened = null
      if (table && (args.told || Math.random() < 0.6)) {
        let face = await goNextTo(ctx, table, 'crafting table').catch((err) => { if (err.code !== 'NOT_IN_VIEW' || !findInventoryItem(bot, 'crafting_table')) throw err; return null })
        if (!face) { // can't get at that one (behind a wall or a tree): put down the one it carries
          table = bot.blockAt(await placeNearby(ctx, 'crafting_table'))
          face = await goNextTo(ctx, table, 'crafting table')
        }
        await bot.lookAt(face.point, true)
        bot.activateBlock(table, face.normal, face.point.minus(table.position)).catch(() => {})
        ;[opened] = await Promise.race([once(bot, 'windowOpen'), sleep(4000).then(() => [null])])
        if (opened) win = { window: opened, w: 3, h: 3, first: 1, result: 0, invStart: opened.inventoryStart, invEnd: opened.inventoryEnd }
      }
      if (!win) win = { window: bot.inventory, w: 2, h: 2, first: 1, result: 0, invStart: bot.inventory.inventoryStart, invEnd: bot.inventory.inventoryEnd }
      const tried = new Set()
      const found = []
      try {
        for (let i = 0; i < tries; i++) {
          throwIfAborted(signal)
          const cells = chooseArrangement({ registry: bot.registry, inv: inventorySummary(bot), w: win.w, h: win.h, target, level: ctx.intel.level('knowledge'), tried, told: args.told })
          if (!cells) break
          tried.add(layoutKey(cells))
          let out = null
          try { out = await tryLayout(bot, win, cells) } catch (err) { ctx.log.debug(`experiment click failed: ${err.message}`); break }
          ctx.intel.addXp('knowledge', 0.05)
          if (!out) continue
          const ingredients = {}
          for (const n of cells) if (n) ingredients[n] = (ingredients[n] || 0) + 1
          const fresh = recipes.learn(out.name, ingredients, args.how || (win.w === 3 ? 'experimenting at a crafting table' : 'experimenting in my inventory'))
          found.push(`${out.name}${fresh ? ' (new!)' : ''}`)
          if (!target || out.name === target || args.told) break
        }
      } finally {
        if (opened) { try { bot.closeWindow(opened) } catch { /* already closed */ } }
      }
      return found.length ? `Worked out: ${found.join(', ')}.` : `Tried ${tried.size} combinations in the ${win.w}x${win.h} grid; nothing worked.`
    }
  },

  askForHelp: {
    description: 'Ask the players nearby in chat how to craft something you do not know yet. If someone answers, you try what they say.',
    params: { itemName: 'string, what you want to craft' },
    async run (ctx, args) {
      const { recipes, bot } = ctx
      const item = normalizeName(argString(args, 'itemName'))
      if (!recipes) throw new ActionError('UNSUPPORTED', 'Not available.')
      if (!Object.keys(bot.players).some((n) => n !== bot.username)) throw new ActionError('NOBODY_AROUND', 'There is nobody around to ask. Try experimentCrafting instead.')
      if (!recipes.canAsk(item)) throw new ActionError('ALREADY_ASKED', `You asked about ${item} a moment ago: wait for an answer or try experimentCrafting.`)
      const nice = item.replace(/_/g, ' ')
      const text = pick([`anyone know how to craft ${nice}?`, `how do i make ${nice}? i can't figure it out`, `i keep failing at making ${nice}, any tips?`, `hey, how do you craft ${nice}?`])
      const sent = await ctx.chat.send(text, 'tool')
      if (!sent) throw new ActionError('CHAT_BLOCKED', 'Chat is blocked right now. Try experimentCrafting.')
      recipes.noteAsked(item)
      return `Asked for help with ${nice}. If someone answers, try what they say.`
    }
  },

  craftItem: {
    description: 'Craft an item from whatever you carry: makes planks and sticks from any wood by itself, and uses, places or makes a crafting table when the recipe needs one.',
    params: { itemName: 'string, e.g. "oak_planks", "stick", "wooden_pickaxe"', count: 'number of crafts, optional (default 1)' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = normalizeName(argString(args, 'itemName'))
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 64, def: 1 }))
      const itemDef = bot.registry.itemsByName[name]
      if (!itemDef) throw new ActionError('UNKNOWN_ITEM', `"${name}" is not a known item.`)
      if (ctx.recipes && !ctx.recipes.knows(name)) throw unknownRecipe(name)

      // Try without a table first (2x2 inventory grid), then with one. Missing planks/sticks are made from any wood carried.
      let recipe = bot.recipesFor(itemDef.id, null, 1, null)[0]
      let table = null
      if (!recipe) {
        await craftIntermediates(ctx, itemDef, count)
        recipe = bot.recipesFor(itemDef.id, null, 1, null)[0]
      }
      if (!recipe) {
        let tableRecipes = bot.recipesFor(itemDef.id, null, 1, true)
        if (tableRecipes.length === 0) throw new ActionError('MISSING_MATERIALS', describeMissing(bot, itemDef, name))
        // A table in sight, or one it knows of (its own or anyone's): with a table or wood in its pockets only a
        // short walk back is worth it, with neither it goes a long way for one.
        const makings = bot.inventory.items().some((i) => i.name === 'crafting_table' || /_log$|_stem$/.test(i.name) || (/_planks$/.test(i.name) && i.count >= 8))
        let tableBlock = await stationFor(ctx, ['crafting_table'], { spare: makings })
        if (!tableBlock) {
          // No table around: place the one we carry, or make one from the wood we have.
          if (!findInventoryItem(bot, 'crafting_table')) {
            const tableDef = bot.registry.itemsByName.crafting_table
            if (ctx.recipes && !ctx.recipes.knows('crafting_table')) throw unknownRecipe('crafting_table')
            await craftIntermediates(ctx, tableDef, 1)
            const r = bot.recipesFor(tableDef.id, null, 1, null)[0]
            if (!r) throw new ActionError('NEED_CRAFTING_TABLE', `${name} needs a crafting table and you don't have the wood for one (4 planks). Mine a log first.`)
            await craftVerified(ctx, r, 1, null)
          }
          const at = await placeNearby(ctx, 'crafting_table')
          tableBlock = bot.blockAt(at)
          await craftIntermediates(ctx, itemDef, count)
          tableRecipes = bot.recipesFor(itemDef.id, null, 1, tableBlock)
          if (tableRecipes.length === 0) throw new ActionError('MISSING_MATERIALS', describeMissing(bot, itemDef, name))
        }
        recipe = tableRecipes[0]
        table = tableBlock
        // Where it can really reach the table (a clear line, not through leaves); bot.craft opens it from here.
        let face = await goNextTo(ctx, table, 'crafting table').catch((err) => { if (err.code !== 'NOT_IN_VIEW' || !findInventoryItem(bot, 'crafting_table')) throw err; return null })
        if (!face) { // can't get at that one (behind a wall or a tree): put down the one it carries
          table = bot.blockAt(await placeNearby(ctx, 'crafting_table'))
          face = await goNextTo(ctx, table, 'crafting table')
        }
        await bot.lookAt(face.point, true)
      }

      // Craft as many times as materials allow, up to `count`.
      const perCraft = recipe.result?.count || 1
      let crafts = count
      while (crafts > 1 && bot.recipesFor(itemDef.id, null, crafts * perCraft, table).length === 0) crafts--
      await ctx.uiPause?.('craft')
      let made
      try {
        made = await craftVerified(ctx, recipe, crafts, table)
      } catch (err) {
        throw err instanceof ActionError ? err : new ActionError('CRAFT_FAILED', `Crafting ${name} failed: ${err.message}`)
      }
      const have = inventorySummary(bot)[name] || 0
      return `Crafted ${name} x${made}. You now have ${have}.`
    }
  },

  giveItem: {
    description: 'Walk to a player and toss them items from your inventory (gifts, trades, sharing food with friends).',
    params: { playerName: 'string', itemName: 'string', count: 'number, optional (default 1)' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const itemName = argString(args, 'itemName')
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 64 * 9, def: 1 }))
      const item = findInventoryItem(bot, itemName)
      if (!item) throw new ActionError('MISSING_ITEM', `No "${itemName}" in inventory.`)
      const entity = await reachSight(ctx, name)
      const have = inventorySummary(bot)[item.name] || 0
      const distance = bot.entity.position.distanceTo(entity.position)
      assertTravelDistance(ctx, distance)
      if (distance > 3) await gotoGoal(ctx, new goals.GoalFollow(entity, 2), { timeoutMs: travelTimeout(ctx, distance), label: name })
      await bot.lookAt(entity.position.offset(0, 1.2, 0), true)
      const n = Math.min(count, have)
      try {
        await bot.toss(item.type, null, n)
      } catch (err) {
        throw new ActionError('TOSS_FAILED', `Could not give ${item.name}: ${err.message}`)
      }
      ctx.notify?.('gaveItem', { player: entity.username, item: item.name, count: n })
      return `Tossed ${n} ${item.name} to ${entity.username}.${n < count ? ` (you only had ${have})` : ''}`
    }
  },

  sleepInBed: {
    description: 'Sleep in a nearby bed (only works at night or during thunderstorms, with no monsters close).',
    params: {},
    async run (ctx) {
      const { bot, signal } = ctx
      if (bot.isSleeping) return 'Already in bed.'
      let bed = bot.findBlock({ matching: (b) => bot.isABed(b), maxDistance: 32 })
      const carried = !bed && bot.inventory.items().find((i) => /_bed$/.test(i.name))
      if (carried) { // set the carried bed down first (it also becomes the respawn point)
        await placeNearby(ctx, carried.name).catch(() => {})
        bed = bot.findBlock({ matching: (b) => bot.isABed(b), maxDistance: 6 })
      }
      if (!bed) throw new ActionError('NO_BED', 'No bed within 32 blocks. obtainItem bed (3 wool from sheep + 3 planks), or shelter for the night.')
      // A bed takes you only from right beside it (3 blocks; a chest opens from further off).
      if (bot.entity.position.distanceTo(bed.position.offset(0.5, 0, 0.5)) > 2) {
        await gotoGoal(ctx, new goals.GoalNear(bed.position.x, bed.position.y, bed.position.z, 2), { timeoutMs: travelTimeout(ctx, bot.entity.position.distanceTo(bed.position)), label: 'bed' }).catch((e) => { if (e.code === 'ABORTED') throw e })
      }
      await goNextTo(ctx, bed, 'bed')
      try {
        await bot.sleep(bed)
      } catch (err) {
        throw new ActionError('CANT_SLEEP', `Can't sleep: ${err.message}`)
      }
      // Stay in bed until morning (or until interrupted).
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); bot.removeListener('wake', done); signal.removeEventListener('abort', onAbort); resolve() }
        const onAbort = () => { Promise.resolve().then(() => bot.wake()).catch(() => {}); done() }
        const timer = setTimeout(done, 30000)
        bot.once('wake', done)
        signal.addEventListener('abort', onAbort, { once: true })
      })
      throwIfAborted(signal)
      if (bed?.position) ctx.places?.onSlept(bed.position, ctx.dimension(), bot.time?.day) // where it wakes up now: home
      return bot.isSleeping ? 'Lying in bed, waiting for the others to sleep.' : 'Slept through the night.'
    }
  },

  smeltItem: {
    description: 'Smelt/cook items in a nearby furnace (ores → ingots, raw meat → cooked). Adds fuel if needed and collects whatever finishes while you wait. Call again later to collect the rest.',
    params: { itemName: 'string, e.g. "raw_iron", "beef"', count: 'number, optional (default 8)', waitSeconds: 'number, optional (default 30)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const itemName = argString(args, 'itemName')
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 64, def: 8 }))
      const waitSeconds = argNumber(args, 'waitSeconds', { min: 0, max: 120, def: 30 })
      // A furnace in sight or one it knows of (its own, or someone's that stands empty); else the one it carries.
      const dim = ctx.dimension()
      const kinds = ['furnace', 'smoker', 'blast_furnace']
      const busy = []
      let block = null
      let furnace = null
      let mine = true
      for (let tries = 0; tries < 3 && !furnace; tries++) {
        block = await stationFor(ctx, kinds, { spare: Boolean(findInventoryItem(bot, 'furnace')), skip: busy })
        if (!block && findInventoryItem(bot, 'furnace')) block = bot.blockAt(await placeNearby(ctx, 'furnace')) // carried one: set it down
        if (!block) break
        await goNextTo(ctx, block, block.name)
        const f = await bot.openFurnace(block)
        await ctx.uiPause?.('container')
        mine = ctx.places?.isMine?.(block.position, dim) ?? true
        // Someone else's with things in it: that's their batch. Leave it and look for another.
        if (!mine && (f.inputItem() || f.outputItem())) {
          f.close()
          busy.push(`${block.position.x},${block.position.y},${block.position.z}`)
          ctx.log?.info?.(`That ${block.name.replace(/_/g, ' ')} has someone's things cooking: leaving it alone.`)
          block = null
          continue
        }
        furnace = f
      }
      if (!furnace) {
        throw busy.length
          ? new ActionError('FURNACE_IN_USE', "The only furnace around has someone else's things in it. Make your own (obtainItem furnace: 8 cobblestone) and smeltItem again: it puts it down.")
          : new ActionError('NO_FURNACE', 'No furnace nearby and none you know of. Craft one from 8 cobblestone (obtainItem furnace) and smeltItem again: it puts it down.')
      }
      let collected = 0
      let cold = ''
      try {
        // Feed the fire for `left` more items; false when there is nothing left to burn.
        const stoke = async (left, except) => {
          const fuel = pickFuel(furnace, except)
          if (!fuel) return false
          await furnace.putFuel(fuel.type, null, Math.min(fuel.count, Math.max(1, Math.ceil(left / perFuel(fuel.name)))))
          return true
        }
        if (furnace.outputItem()) { collected += furnace.outputItem().count; await furnace.takeOutput() }
        const input = findInventoryItem(bot, itemName)
        if (input) {
          const n = Math.min(count, inventorySummary(bot)[input.name] || 0)
          if (!furnace.fuelItem() && !await stoke(n, input.name) && !(furnace.fuel > 0)) throw new ActionError('NO_FUEL', 'No fuel (coal, charcoal, planks or logs) in inventory.')
          await furnace.putInput(input.type, null, n)
        } else if (!collected && !furnace.inputItem()) {
          throw new ActionError('MISSING_ITEM', `No "${itemName}" in inventory to smelt.`)
        }
        // Each item takes ~10s; collect as they finish.
        const end = Date.now() + waitSeconds * 1000
        let out = 0 // seconds without a fire
        while (Date.now() < end && (furnace.inputItem() || furnace.outputItem())) {
          await abortableSleep(1000, signal)
          const done = furnace.outputItem()
          if (done) { collected += done.count; await furnace.takeOutput() }
          const rest = furnace.inputItem()
          out = rest && !furnace.fuelItem() && !(furnace.fuel > 0) ? out + 1 : 0
          if (out < 2) continue
          // The fire is out with things still in there: more fuel, or take them back rather than wait at a cold furnace.
          out = 0
          if (await stoke(rest.count, rest.name)) continue
          cold = ` The fire went out and there is nothing left to burn: took the other ${rest.count} ${rest.name} back. Get fuel (coal, planks or logs).`
          await furnace.takeInput()
          break
        }
        // Its own things left working in a furnace that isn't its own: what comes out later is still its own.
        if (!mine) ctx.places?.usingStation?.(block.position, dim, Boolean(furnace.inputItem() || furnace.outputItem()))
      } finally {
        furnace.close()
      }
      return `Collected ${collected} smelted item(s).${cold || (collected < count ? ' The furnace is still working on the rest.' : '')}`
    }
  },

  storeItems: {
    description: 'Put items into a nearby chest or barrel. itemNames is a comma-separated list, or "all" (keeps tools, weapons, armor, torches and some food).',
    params: { itemNames: 'string, e.g. "cobblestone, dirt" or "all"' },
    async run (ctx, args) {
      const { bot } = ctx
      const spec = argString(args, 'itemNames', { def: 'all' })
      // Its own chest (or a shared one) — never someone's private chest or a dungeon chest out in the world.
      const dim = ctx.dimension()
      const ids = CONTAINERS.map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined)
      const scored = bot.findBlocks({ matching: ids, maxDistance: 32, count: 24 })
        .map((p) => ({ p, s: ctx.containers?.storeScore?.(p, { atHome: Boolean(ctx.places?.isHome?.(p, dim)) }) ?? 0, d: p.distanceTo(bot.entity.position) }))
        .filter((x) => x.s >= 0).sort((a, b) => b.s - a.s || a.d - b.d)
      let block = scored[0] ? bot.blockAt(scored[0].p) : null
      if (!block) {
        // None of its own around: set down the chest it carries, like a player making a stash.
        const carried = bot.inventory.items().find((i) => /^(chest|barrel)$/.test(i.name))
        if (!carried) throw new ActionError('NO_CHEST', 'No chest of yours within 32 blocks (others\' chests aren\'t yours to fill). Make one (obtainItem chest) and storeItems again: it puts it down.')
        block = bot.blockAt(await placeNearby(ctx, carried.name))
        if (!block) throw new ActionError('NO_SPACE', 'Couldn\'t find a spot to put the chest down.')
      }
      await goNextTo(ctx, block, block.name)
      const wanted = spec.toLowerCase() === 'all' ? null : spec.split(',').map(normalizeName).filter(Boolean)
      const foods = bot.registry.foodsByName
      let keptFood = false
      const toStore = bot.inventory.items().filter((i) => {
        if (wanted) return wanted.some((w) => i.name === w || i.name.includes(w))
        if (KEEP_WHEN_STORING.test(i.name)) return false
        if (foods[i.name] && !keptFood) { keptFood = true; return false }
        return true
      })
      if (!toStore.length) throw new ActionError('NOTHING_TO_STORE', 'Nothing matching to store.')
      const container = await bot.openContainer(block)
      await ctx.uiPause?.('container')
      const stored = {}
      try {
        for (const item of toStore) {
          try {
            await container.deposit(item.type, null, item.count)
            stored[item.name] = (stored[item.name] || 0) + item.count
          } catch (err) {
            if (/full/i.test(err.message)) break
          }
        }
        const after = {}
        for (const i of container.containerItems()) after[i.name] = (after[i.name] || 0) + i.count
        ctx.containers?.inspect(bot, block, after)
      } finally {
        container.close()
      }
      if (!Object.keys(stored).length) throw new ActionError('CHEST_FULL', 'The container is full.')
      return `Stored ${Object.entries(stored).map(([k, v]) => `${v} ${k}`).join(', ')}.`
    }
  },

  takeItems: {
    description: 'Take items out of a chest or barrel: one you remember holding it, else the nearest.',
    params: { itemName: 'string', count: 'number, optional (default: all of it)' },
    async run (ctx, args) {
      const { bot } = ctx
      const itemName = normalizeName(argString(args, 'itemName'))
      // The chest it was sent to, or the nearest one it remembers holding this, or simply the nearest.
      const sent = [args?.x, args?.y, args?.z].every((n) => Number.isFinite(Number(n)) && n !== null && n !== '') ? { x: Number(args.x), y: Number(args.y), z: Number(args.z) } : null
      const known = sent || ctx.containers?.holding?.((n) => n === itemName || n.includes(itemName), bot.entity.position, ctx.dimension?.(), { forPlayer: ctx.tasks?.active?.()?.from })[0]
      let block = null
      if (known) {
        const pos = new Vec3(known.x, known.y, known.z)
        const d = bot.entity.position.distanceTo(pos)
        if (d > 24) await walk(ctx, new goals.GoalNear(pos.x, pos.y, pos.z, 3), pos, { timeoutMs: travelTimeout(ctx, d), label: 'the chest you remember', range: 3 })
        block = bot.blockAt(pos)
        if (block && !CONTAINERS.includes(block.name)) { ctx.containers?.gone?.(pos); ctx.places?.forget?.(pos, ctx.dimension?.()); block = null }
        if (!block && sent) throw new ActionError('NOT_FOUND', "The chest isn't there any more.")
      }
      block ||= findNearestBlock(bot, CONTAINERS)
      if (!block) throw new ActionError('NO_CHEST', "No chest or barrel within 32 blocks, and you don't remember one with that in it.")
      await goNextTo(ctx, block, block.name)
      const container = await bot.openContainer(block)
      await ctx.uiPause?.('container')
      try {
        const items = container.containerItems()
        const before = {}
        for (const i of items) before[i.name] = (before[i.name] || 0) + i.count
        const info = ctx.containers?.inspect(bot, block, before)
        // Someone else's private chest: that's stealing.
        const permission = ctx.containers?.mayTake(block.position, { forPlayer: ctx.tasks?.active()?.from })
        if (permission && !permission.ok) throw new ActionError('NOT_YOURS', permission.reason)
        const match = items.find((i) => i.name === itemName) || items.find((i) => i.name.includes(itemName))
        if (!match) {
          const contents = {}
          for (const i of items) contents[i.name] = (contents[i.name] || 0) + i.count
          throw new ActionError('NOT_FOUND', `No ${itemName} in the ${block.name}. It has: ${JSON.stringify(contents)}`)
        }
        const available = items.filter((i) => i.type === match.type).reduce((a, i) => a + i.count, 0)
        const n = Math.min(available, Math.floor(argNumber(args, 'count', { min: 1, max: 64 * 27, def: available })))
        await container.withdraw(match.type, null, n)
        const after = {}
        for (const i of container.containerItems()) after[i.name] = (after[i.name] || 0) + i.count
        ctx.containers?.noteSelfTook(block.position)
        ctx.containers?.inspect(bot, block, after)
        return `Took ${n} ${match.name} from ${info?.label || block.name}.`
      } finally {
        container.close()
      }
    }
  },

  activateBlock: {
    description: 'Right-click a block: open/close doors, gates and trapdoors, flip levers, press buttons, ring bells.',
    params: { x: 'number', y: 'number', z: 'number' },
    async run (ctx, args) {
      const { bot } = ctx
      const pos = new Vec3(argNumber(args, 'x'), argNumber(args, 'y'), argNumber(args, 'z')).floored()
      const block = bot.blockAt(pos)
      if (!block || block.name === 'air') throw new ActionError('NOT_FOUND', `Nothing to use at ${fmtPos(pos)}.`)
      if (!/door|gate|trapdoor|lever|button|bell|note_block|daylight_detector|repeater|comparator/.test(block.name)) {
        throw new ActionError('NOT_INTERACTABLE', `${block.name} isn't something you toggle. Use smeltItem/storeItems/sleepInBed/craftItem for workstations.`)
      }
      assertTravelDistance(ctx, bot.entity.position.distanceTo(pos))
      const face = await goNextTo(ctx, block, block.name)
      await bot.lookAt(face.point, true)
      try {
        await bot.activateBlock(block, face.normal, face.point.minus(block.position))
      } catch (err) {
        throw new ActionError('USE_FAILED', `Could not use ${block.name}: ${err.message}`)
      }
      return `Used ${block.name} at ${fmtPos(pos)}.`
    }
  },

  fish: {
    description: 'Fish in nearby water with a fishing rod for a while (food and loot).',
    params: { seconds: 'number, optional (default 45, max 120)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const seconds = argNumber(args, 'seconds', { min: 10, max: 120, def: 45 })
      const rod = bot.inventory.items().find((i) => i.name === 'fishing_rod')
      if (!rod) throw new ActionError('MISSING_ITEM', 'You need a fishing_rod (3 sticks + 2 string).')
      const water = findNearestBlock(bot, ['water'], 24)
      if (!water) throw new ActionError('NO_WATER', 'No water within 24 blocks.')
      const dist = bot.entity.position.distanceTo(water.position)
      if (dist > 5) {
        await gotoGoal(ctx, new goals.GoalNear(water.position.x, water.position.y + 1, water.position.z, 3), { timeoutMs: travelTimeout(ctx, dist), label: 'water' })
      }
      await bot.equip(rod, 'hand')
      const before = bot.inventory.items().length
      const counts = inventorySummary(bot)
      const end = Date.now() + seconds * 1000
      const onAbort = () => { try { bot.activateItem() } catch { /* reel in */ } }
      signal.addEventListener('abort', onAbort, { once: true })
      let catches = 0
      try {
        while (Date.now() < end) {
          throwIfAborted(signal)
          await bot.lookAt(water.position.offset(0.5, 0.5, 0.5), true)
          const cast = bot.fish()
          cast.catch(() => {}) // reeling in early rejects this; that's expected
          const timeout = abortableSleep(Math.max(1000, end - Date.now()), signal).then(() => 'timeout')
          const r = await Promise.race([cast.then(() => 'caught'), timeout]).catch((err) => { if (err.code === 'ABORTED') throw err; return 'failed' })
          if (r === 'caught') catches++
          else { onAbort(); break }
        }
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
      const after = inventorySummary(bot)
      const gained = Object.entries(after).filter(([k, v]) => v > (counts[k] || 0)).map(([k, v]) => `${v - (counts[k] || 0)} ${k}`)
      if (!catches && bot.inventory.items().length === before) throw new ActionError('NO_CATCH', 'Nothing bit.')
      return `Caught ${catches} time(s): ${gained.join(', ') || 'nothing new'}.`
    }
  },

  useItem: {
    description: 'Use an item the right way: drink/eat it, throw it (splash potions, ender pearls, wind charges, snowballs) at an entity, a spot or your own feet, ' +
      'place a bucket, or use it on a block/entity (bone meal on crops, flint and steel on a portal, shears on a sheep, name tag/lead on a mob).',
    params: { itemName: 'string', target: 'optional: "self" | "feet" | entity id | "x,y,z"' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const item = findInventoryItem(bot, argString(args, 'itemName'))
      if (!item) throw new ActionError('MISSING_ITEM', `No "${args.itemName}" in inventory.`)
      const raw = args?.target === undefined || args.target === null ? 'self' : String(args.target).trim()
      const entity = /^\d+$/.test(raw) ? bot.entities[Number(raw)] : null
      const coords = raw.match(/^(-?\d+(?:\.\d+)?)[ ,]+(-?\d+(?:\.\d+)?)[ ,]+(-?\d+(?:\.\d+)?)$/)
      const point = coords ? new Vec3(Number(coords[1]), Number(coords[2]), Number(coords[3])) : null
      const n = item.name
      const how = knowledge.USES[n] ? ` (${knowledge.USES[n]})` : ''

      if (bot.registry.foodsByName[n] || n === 'potion' || n === 'milk_bucket' || n === 'honey_bottle') {
        await combat.consume(bot, item, signal)
        return `Consumed ${n}.`
      }
      const throwable = { splash_potion: 'splash', lingering_potion: 'splash', ender_pearl: 'pearl', wind_charge: 'wind_charge', snowball: 'snowball', egg: 'snowball', ender_eye: 'pearl' }[n]
      if (throwable) {
        const to = entity || point || 'feet'
        if (!(await combat.throwItem(bot, item, to, throwable))) throw new ActionError('NO_SHOT', `Couldn't find an angle to throw ${n} there.`)
        return `Threw ${n} at ${entity ? entity.username || entity.name : point ? fmtPos(point) : 'your feet'}.${how}`
      }
      if (entity) {
        await combat.hold(bot, item)
        await bot.lookAt(entity.position.offset(0, (entity.height || 1) * 0.5, 0), true)
        bot.activateEntity(entity)
        return `Used ${n} on ${entity.username || entity.name}.${how}`
      }
      if (point) {
        const block = bot.blockAt(point)
        if (!block) throw new ActionError('NOT_LOADED', `${fmtPos(point)} isn't loaded.`)
        const face = await goNextTo(ctx, block, block.name)
        await combat.hold(bot, item)
        await bot.lookAt(face.point, true)
        if (/bucket$/.test(n)) bot.activateItem()
        else await bot.activateBlock(block, face.normal, face.point.minus(block.position))
        return `Used ${n} on ${block.name} at ${fmtPos(point)}.${how}`
      }
      if (n === 'water_bucket') { await combat.douse(bot, item); return 'Splashed water at your feet and picked it back up.' }
      if (n === 'totem_of_undying' || n === 'shield') { await bot.equip(item, 'off-hand'); return `Put the ${n} in your off-hand.${how}` }
      await combat.hold(bot, item)
      bot.activateItem()
      await sleep(300)
      bot.deactivateItem()
      return `Used ${n}.${how}`
    }
  },

  knowledge: {
    description: 'Recall what you know about an item, block, mob or topic: what it is for, how to get or craft it, tips. Instant — use it when unsure.',
    params: { topic: 'string, e.g. "bucket", "how to find diamonds", "brewing", "mace"' },
    async run (ctx, args) {
      return knowledge.lookup(ctx.bot.registry, argString(args, 'topic'), ctx.knowledgeOpts?.() || {})
    }
  },

  readSigns: {
    description: 'Read the signs around you (up to 12 blocks) — names, rules, directions, shop info, "keep out"...',
    params: { radius: 'number, optional (default 12)' },
    async run (ctx, args) {
      const { bot } = ctx
      const radius = argNumber(args, 'radius', { min: 2, max: 24, def: 12 })
      const ids = bot.registry.blocksArray.filter((b) => /_sign$|_hanging_sign$/.test(b.name)).map((b) => b.id)
      const signs = bot.findBlocks({ matching: ids, maxDistance: radius, count: 12 })
        .map((p) => ({ p, text: signText(bot.blockAt(p)) }))
        .filter((x) => x.text)
      if (!signs.length) throw new ActionError('NOT_FOUND', `No readable signs within ${radius} blocks.`)
      return signs.map((x) => `sign at ${fmtPos(x.p)}: "${x.text}"`).join('\n')
    }
  },

  inspectContainer: {
    description: 'Open a nearby chest/barrel and remember what is inside (no args = nearest one you haven\'t checked recently).',
    params: { x: 'number, optional', y: 'number, optional', z: 'number, optional' },
    async run (ctx, args) {
      const { bot } = ctx
      let block
      if (args?.x !== undefined) block = bot.blockAt(new Vec3(argNumber(args, 'x'), argNumber(args, 'y'), argNumber(args, 'z')).floored())
      else {
        const ids = CONTAINERS.map((n) => bot.registry.blocksByName[n]?.id).filter((x) => x !== undefined)
        const seen = (p) => ctx.containers?.seenRecently(p)
        const pos = bot.findBlocks({ matching: ids, maxDistance: 16, count: 12 }).find((p) => !seen(p))
        block = pos && bot.blockAt(pos)
      }
      if (!block || !CONTAINERS.includes(block.name)) throw new ActionError('NOT_FOUND', 'No unchecked chest or barrel nearby.')
      const { contents, info } = await readContainer(ctx, block)
      const list = Object.entries(contents).map(([k, v]) => `${v} ${k}`).join(', ')
      return `${block.name} at ${fmtPos(block.position)}: ${list || 'empty'}.${describeContainer(info)}`
    }
  },

  parkour: {
    description: 'Practice real parkour: find a gap nearby and jump across it (run-up, timed sprint jumps). Does nothing if there is no gap. Practice raises your parkour skill.',
    params: { seconds: 'number, optional (default 20)', jumps: 'number, optional (default 3)' },
    async run (ctx, args) {
      if (!ctx.parkour) throw new ActionError('UNSUPPORTED', 'Parkour is not available.')
      const goto = (pos) => gotoGoal(ctx, new goals.GoalNear(pos.x, pos.y, pos.z, 0.7), { timeoutMs: 8000, stuckMs: 3000, label: 'the run-up' })
      return ctx.parkour.practice(ctx, {
        goto,
        seconds: argNumber(args, 'seconds', { min: 5, max: 60, def: 20 }),
        maxJumps: argNumber(args, 'jumps', { min: 1, max: 8, def: 3 })
      })
    }
  },

  planBuilding: {
    description: 'Design a building of your own near you, fitted to the terrain (flattened, terraced, on stilts, or dug into a hill). ' +
      'Describe your idea in "concept" (style, mood, what it is for). Returns the plan and the materials it needs. Then use build to construct it.',
    params: { purpose: 'house|shelter|storage|workshop|lookout|hut', concept: 'string — your idea, e.g. "cozy spruce cabin with a porch by the lake"', size: 'optional: small|medium|large' },
    async run (ctx, args) {
      const { bot } = ctx
      if (!ctx.builder) throw new ActionError('UNAVAILABLE', 'Building is not available.')
      const res = building.planBuilding(bot, {
        purpose: normalizeName(args?.purpose || 'house'),
        concept: String(args?.concept || '').slice(0, 200),
        size: args?.size ? normalizeName(args.size) : undefined,
        owner: ctx.builder.owner,
        complexity: ctx.intel ? ctx.intel.level('building') : 7
      }, { dangerCost: (x, y, z) => ctx.learning?.movement.costAt({ x, y, z }) || 0 })
      if (!res.ok) throw new ActionError('NO_SITE', res.reason)
      ctx.builder.current = res.plan
      ctx.learning?.markDirty()
      const need = Object.entries(res.plan.materials).map(([k, v]) => `${v} ${k}`).join(', ')
      const missing = Object.entries(res.plan.missing).map(([k, v]) => `${v} ${k}`).join(', ')
      return `Planned ${building.describePlan(res.plan)} Needs: ${need}.${missing ? ` Still missing: ${missing}.` : ' You have everything.'}`
    }
  },

  build: {
    description: 'Keep building your current plan (a few dozen blocks per call: clearing, foundation, walls, roof, details). ' +
      'If materials run out it tells you exactly what to gather.',
    params: { maxBlocks: 'number, optional (default 40)' },
    async run (ctx, args) {
      const { bot, signal } = ctx
      const plan = ctx.builder?.current
      if (!plan) throw new ActionError('NO_PLAN', 'You have no building plan. Use planBuilding first.')
      const maxBlocks = Math.floor(argNumber(args, 'maxBlocks', { min: 5, max: 120, def: 40 }))
      const started = Date.now()
      let work = 0
      while (plan.cursor < plan.steps.length && work < maxBlocks && Date.now() - started < 100000) {
        throwIfAborted(signal)
        const step = plan.steps[plan.cursor]
        const pos = new Vec3(step.x, step.y, step.z)
        const cur = bot.blockAt(pos)
        if (!cur || bot.entity.position.distanceTo(pos) > 48) {
          // Walk back to the site first.
          const o = plan.origin
          const dist = bot.entity.position.distanceTo(new Vec3(o.x, o.y, o.z))
          if (dist > ctx.config.behavior.maxTravelDistance) throw new ActionError('TOO_FAR', `You're ${Math.round(dist)} blocks from ${plan.name}; travel back first.`)
          await gotoGoal(ctx, new goals.GoalNear(o.x, o.y, o.z, 4), { timeoutMs: travelTimeout(ctx, dist), label: plan.name })
          continue
        }
        try {
          if (step.remove) {
            if (cur.boundingBox === 'empty' && !/water|lava/.test(cur.name)) { plan.cursor++; continue }
            if (!cur.diggable || /chest|barrel|furnace|bed|shulker/.test(cur.name)) { plan.cursor++; continue }
            if (/water|lava/.test(cur.name)) { plan.cursor++; continue }
            if (!bot.canDigBlock(cur)) await gotoGoal(ctx, new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 }), { timeoutMs: 20000, label: 'block to clear' })
            const fresh = bot.blockAt(pos)
            if (fresh && fresh.boundingBox !== 'empty') { await equipToolFor(ctx, fresh).catch(() => {}); await digWithAbort(ctx, fresh) }
            plan.cursor++; work++
            continue
          }
          // Furniture and fixtures ("bed", "torch", "chest") match any variant we carry; skipped if we have none.
          const fixedItem = step.fixed && bot.inventory.items().find((i) => i.name === step.fixed || i.name.endsWith(`_${step.fixed}`))
          if (step.fixed && !fixedItem) { plan.cursor++; continue }
          const material = fixedItem ? fixedItem.name : building.materialFor(plan, step, bot)
          if (cur.name === material || building.goodEnough(plan, step, cur.name, bot.registry)) { plan.cursor++; continue }
          if (!material) {
            if (step.optional) { plan.cursor++; continue }
            const { missing } = building.remaining(plan, bot)
            const list = Object.entries(missing).map(([k, v]) => `${v} ${k}`).join(', ')
            const tips = Object.keys(missing).slice(0, 2).map((m) => knowledge.howToObtain(bot.registry, m, ctx.knowledgeOpts?.() || {})[0]).filter(Boolean).join('; ')
            const options = (plan.candidates[step.role] || []).join('/')
            throw new ActionError('MISSING_MATERIALS', `${plan.name} is ${Math.round(plan.cursor / plan.steps.length * 100)}% built and you're out of ${step.role} material (${options}). Still needed: ${list}.${tips ? ` (${tips})` : ''}`)
          }
          // Something solid but wrong in the way (dirt where the floor goes, etc.): dig it out.
          if (cur.boundingBox === 'block' && cur.name !== material) {
            if (!cur.diggable || /chest|barrel|furnace|bed|shulker/.test(cur.name)) { plan.cursor++; plan.failed++; continue }
            if (!bot.canDigBlock(cur)) await gotoGoal(ctx, new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 }), { timeoutMs: 20000, label: 'block in the way' })
            await equipToolFor(ctx, cur).catch(() => {})
            await digWithAbort(ctx, bot.blockAt(pos))
            // With the shovel out anyway: the next few in reach too, then fill them all in. Not the one it stands on.
            for (const s of plan.steps.slice(plan.cursor + 1, plan.cursor + 6)) {
              const p = new Vec3(s.x, s.y, s.z)
              const b = !s.remove && !s.optional && bot.blockAt(p)
              if (!b || b.boundingBox !== 'block' || !b.diggable || b.name === building.materialFor(plan, s, bot) || building.goodEnough(plan, s, b.name, bot.registry) || /chest|barrel|furnace|bed|shulker/.test(b.name)) break
              const me = bot.entity.position
              if ((Math.abs(p.x + 0.5 - me.x) < 0.8 && Math.abs(p.z + 0.5 - me.z) < 0.8 && p.y < me.y) || !bot.canDigBlock(b) || !clickableFace(bot, b, { reach: 4.2 })) break
              await equipToolFor(ctx, b).catch(() => {})
              await digWithAbort(ctx, b)
            }
          }
          const item = bot.inventory.items().find((i) => i.name === material)
          await placeAt(ctx, pos, item)
          plan.placed++
          plan.cursor++
          work++
        } catch (err) {
          if (err.code === 'ABORTED' || err.code === 'MISSING_MATERIALS' || err.code === 'TOO_FAR') throw err
          step.attempts = (step.attempts || 0) + 1
          step.why = err.message
          if (step.attempts >= 2) { plan.cursor++; plan.failed++ }
          ctx.log.debug(`build step at ${fmtPos(pos)} failed: ${err.message}`)
        }
      }
      ctx.learning?.markDirty()
      if (plan.cursor >= plan.steps.length) {
        ctx.builder.history.push({ name: plan.name, origin: plan.origin, style: plan.style, finishedAt: Date.now(), placed: plan.placed })
        ctx.builder.current = null
        ctx.notify?.('buildDone', { name: plan.name, placed: plan.placed })
        return `Finished ${plan.name}! (${plan.placed} blocks placed${plan.failed ? `, ${plan.failed} spots skipped` : ''})`
      }
      return `Worked on ${plan.name}: ${work} blocks this round. ${building.describePlan(plan)}`
    }
  },

  cancelBuilding: {
    description: 'Give up on the current building plan.',
    params: {},
    async run (ctx) {
      const plan = ctx.builder?.current
      if (!plan) throw new ActionError('NO_PLAN', 'No building plan to cancel.')
      ctx.builder.current = null
      return `Dropped the plan for ${plan.name} (${Math.round(plan.cursor / plan.steps.length * 100)}% done).`
    }
  },

  emote: {
    description: 'Make a body-language gesture (greeting, celebrating, showing emotion).',
    params: { gesture: 'wave|jump|nod|shake_head|crouch|spin|look_around' },
    async run (ctx, args) {
      const gesture = normalizeName(argString(args, 'gesture'))
      await performGesture(ctx.bot, gesture, ctx.signal)
      return `Did a ${gesture}.`
    }
  },

  wait: {
    description: 'Idle for a few seconds (look around, think). Use when there is nothing useful to do or while waiting for someone.',
    params: { seconds: 'number (1-30)' },
    async run (ctx, args) {
      const seconds = argNumber(args, 'seconds', { min: 1, max: 30, def: 5 })
      const end = Date.now() + seconds * 1000
      if (args.look) return lookRound(ctx, end) // the code's own way of saying "take a proper look around first"
      while (Date.now() < end) {
        if (Math.random() < 0.3) await performGesture(ctx.bot, 'look_around', ctx.signal).catch(() => {})
        await abortableSleep(Math.min(1500, Math.max(0, end - Date.now())), ctx.signal)
      }
      return `Waited ${seconds}s.`
    }
  },

  dropItems: {
    description: 'Throw items out of your inventory onto the ground: to make room, or get rid of junk. "junk" = rotten flesh, seeds, dirt, gravel and the like. ' +
      'Tools, armor and valuables are only dropped when named exactly. To give something to a player, use giveItem instead.',
    params: { itemNames: 'string, e.g. "rotten_flesh, dirt" or "junk"', keep: 'number, optional: how many of each to keep (default 0)' },
    async run (ctx, args) {
      const { bot } = ctx
      const wanted = argString(args, 'itemNames').toLowerCase().split(/\s*,\s*/).map(normalizeName).filter(Boolean)
      const keep = Math.floor(argNumber(args, 'keep', { min: 0, max: 2304, def: 0 }))
      const junk = wanted.includes('junk')
      const matches = (n) => wanted.includes(n) || (junk && JUNK.test(n)) || wanted.some((w) => w.length > 3 && !VALUABLE.test(n) && n.includes(w))
      const dropped = {}
      for (const item of bot.inventory.items()) {
        if (!matches(item.name)) continue
        const have = bot.inventory.items().filter((i) => i.name === item.name).reduce((a, i) => a + i.count, 0)
        const n = Math.min(item.count, have - keep)
        if (n <= 0) continue
        try {
          await bot.toss(item.type, null, n)
        } catch (err) {
          if (err.code === 'ABORTED') throw err
          ctx.log.debug(`dropping ${item.name}: ${err.message}`) // some servers answer late; count what actually left
        }
        await sleep(150)
        const now = bot.inventory.items().filter((i) => i.name === item.name).reduce((a, i) => a + i.count, 0)
        if (now < have) dropped[item.name] = (dropped[item.name] || 0) + (have - now)
      }
      const list = Object.entries(dropped).map(([k, v]) => `${v} ${k}`).join(', ')
      if (!list) throw new ActionError('NOT_FOUND', `Nothing like "${wanted.join(', ')}" to drop (keeping ${keep}).`)
      return `Dropped ${list}.`
    }
  },

  obtainItem: {
    description: 'Get any item by doing the whole chain yourself, step by step, without stopping to think: gathers wood, makes the tools it needs, ' +
      'mines with the right pickaxe, crafts, smelts (furnace and fuel included) and hunts animals. The best way to get tools, armor, food or materials. ' +
      'itemName "food" = whatever cooked meat the animals around give.',
    params: { itemName: 'string, e.g. "iron_pickaxe", "torch", "cooked_beef", "food"', count: 'number, optional (default 1)' },
    async run (ctx, args) {
      const { bot } = ctx
      let name = normalizeName(argString(args, 'itemName'))
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 64, def: 1 }))
      if (/^(a_)?bed$/.test(name)) name = 'bed' // any colour: decided as the wool comes in (acquire.bedTarget)
      if (name !== 'food' && name !== 'bed' && !bot.registry.itemsByName[name]) {
        const close = Object.keys(bot.registry.itemsByName).filter((n) => n.includes(name) || name.includes(n)).slice(0, 5)
        throw new ActionError('UNKNOWN_ITEM', `There is no item called "${name}".${close.length ? ` Did you mean: ${close.join(', ')}?` : ''}`)
      }
      if (bot.game?.gameMode === 'creative' && name === 'bed') name = 'white_bed'
      if (bot.game?.gameMode === 'creative' && name !== 'food') {
        // Creative: pick it from the creative inventory, like a player would.
        const Item = require('prismarine-item')(bot.registry)
        const slot = bot.inventory.firstEmptyHotbarSlot() ?? 36
        await bot.creative.setInventorySlot(slot, new Item(bot.registry.itemsByName[name].id, Math.min(count, bot.registry.itemsByName[name].stackSize || 64)))
        return `Took ${count} ${name} from the creative inventory.`
      }
      if (!ctx.startObtain) throw new ActionError('UNAVAILABLE', 'Not available right now.')
      const target = ctx.startObtain(name, count)
      return `Working on getting ${count} ${target}: I'll do each step myself.`
    }
  },

  respawn: {
    description: 'Die on purpose so you respawn at your bed or the world spawn. Only when it really makes sense: hopelessly stuck or trapped, ' +
      'lost far from home with nothing valuable on you, or someone you trust asks. You drop everything you carry where you die.',
    params: { reason: 'string — why' },
    async run (ctx, args) {
      const { bot, config, signal } = ctx
      const reason = argString(args, 'reason', { def: 'felt like starting over', maxLength: 120 })
      if (!config.behavior.allowRespawnOnPurpose) throw new ActionError('NOT_ALLOWED', 'You decided against it after all (dying on purpose is switched off).')
      if (bot.game?.hardcore) throw new ActionError('NOT_ALLOWED', 'This is a hardcore world: dying would be the end. Find another way.')
      if (ctx.oneLife?.()) throw new ActionError('NOT_ALLOWED', 'You play on one life: dying on purpose would fail the run. Find another way.')
      if (Date.now() - lastRespawnAt < 10 * 60000) throw new ActionError('TOO_SOON', 'You only just did that. Find another way.')
      ctx.memory?.addEvent('respawn', `You decided to die on purpose and respawn (${reason}).`)
      ctx.reflexes?.standDown(40000) // don't clutch or climb out of it
      try {
        if (config.behavior.respawnCommand) {
          bot.chat(config.behavior.respawnCommand)
          if (await diedWithin(bot, 3000, signal)) return done(reason)
        }
        const lavaId = bot.registry.blocksByName.lava?.id
        const lava = lavaId !== undefined && bot.findBlock({ matching: lavaId, maxDistance: 24 })
        if (lava) {
          await gotoGoal(ctx, new goals.GoalNear(lava.position.x, lava.position.y, lava.position.z, 2), { timeoutMs: 30000, label: 'the lava' })
          await bot.lookAt(lava.position.offset(0.5, 0.5, 0.5), true)
          bot.setControlState('forward', true)
          if (await diedWithin(bot, 12000, signal)) return done(reason)
          bot.setControlState('forward', false)
        }
        const drop = findDrop(bot, 16, 26)
        if (drop) {
          await gotoGoal(ctx, new goals.GoalBlock(drop.stand.x, drop.stand.y, drop.stand.z), { timeoutMs: 30000, label: 'the edge' })
          await bot.look(Math.atan2(-drop.dir.x, -drop.dir.z), 0, true)
          bot.setControlState('forward', true)
          if (await diedWithin(bot, 10000, signal)) return done(reason)
        }
        throw new ActionError('NOT_FOUND', 'There is no lava or big enough drop around here to do it with.')
      } finally {
        bot.clearControlStates()
        ctx.reflexes?.standDown(0)
      }
    }
  }
}

let lastRespawnAt = 0
function done (reason) {
  lastRespawnAt = Date.now()
  return `Died on purpose (${reason}); respawning.`
}

/** Resolves true when the bot dies (the executor aborts with "died" first — that counts too). */
function diedWithin (bot, ms, signal) {
  return new Promise((resolve) => {
    const finish = (v) => { clearTimeout(timer); bot.removeListener('death', onDeath); signal?.removeEventListener('abort', onAbort); resolve(v) }
    const onDeath = () => finish(true)
    const onAbort = () => finish(signal.reason === 'died')
    const timer = setTimeout(() => finish(false), ms)
    bot.once('death', onDeath)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** A spot at about our level next to a drop of at least `minDrop` blocks (not into water). */
function findDrop (bot, radius, minDrop) {
  const me = bot.entity.position.floored()
  const ground = (x, z, fromY) => {
    for (let y = fromY; y > fromY - 80; y--) {
      const b = bot.blockAt(new Vec3(x, y, z))
      if (!b) return null
      if (/water|bubble_column|cobweb|slime|hay_block|powder_snow|ladder|vine|scaffolding/.test(b.name)) return null // soft landing
      if (b.boundingBox === 'block') return y
    }
    return -Infinity // the void
  }
  let best = null
  for (let dx = -radius; dx <= radius; dx += 2) {
    for (let dz = -radius; dz <= radius; dz += 2) {
      const g = ground(me.x + dx, me.z + dz, me.y + 3)
      if (g === null || !Number.isFinite(g) || Math.abs(g - (me.y - 1)) > 6) continue
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = ground(me.x + dx + ox, me.z + dz + oz, g + 2)
        if (n === null || g - n < minDrop) continue
        const d = Math.hypot(dx, dz)
        if (!best || d < best.d) best = { stand: new Vec3(me.x + dx, g + 1, me.z + dz), dir: new Vec3(ox, 0, oz), d }
      }
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Shared building blocks used by several actions (and by reactions in index.js)
// ---------------------------------------------------------------------------

/**
 * On its way down (off a step, sinking through water) with ground right below: wait for the feet to touch. Digging
 * takes five times as long without footing, and the client library works the time out once, when it starts.
 */
async function footing (bot, maxMs = 1500) {
  const end = Date.now() + maxMs
  const ground = () => {
    const p = bot.entity.position
    for (let dy = 0.1; dy < 2.6; dy++) { const b = bot.blockAt(p.offset(0, -dy, 0)); if (b?.boundingBox === 'block') return true }
    return false
  }
  while (bot.entity && !bot.entity.onGround && Date.now() < end && (bot.entity.velocity?.y < 0 || bot.entity.isInWater) && ground()) await sleep(25)
}

/** bot.dig that stops digging when the action is aborted. */
async function digWithAbort (ctx, block, face = null, aim = null) { // aim: a point on the block to look at instead of its middle
  const { bot, signal } = ctx
  const onAbort = () => bot.stopDigging()
  await footing(bot)
  throwIfAborted(signal)
  if (bot._swim?.state?.surfacing) throw new ActionError('OUT_OF_AIR', `Ran out of air at the ${block.name} under water and came up to breathe.`)
  signal?.addEventListener('abort', onAbort, { once: true })
  // Carried off (floating up, pushed, falling): the server stops counting beyond its reach, the client library doesn't.
  const centre = block.position.offset(0.5, 0.5, 0.5)
  let away = false
  const watch = setInterval(() => {
    const e = bot.entity
    if (e && e.position.offset(0, e.eyeHeight || 1.62, 0).distanceTo(centre) > 6) { away = true; bot.stopDigging() }
  }, 100)
  try {
    if (aim) await bot.lookAt(aim, true)
    await bot.dig(block, aim ? 'ignore' : true, face || 'auto') // face: the side it can see (reach.js), so it never digs through another block
  } catch (err) {
    if (signal?.aborted) throw abortError(signal)
    if (bot._swim?.state?.surfacing || Date.now() - (bot._swim?.state?.cameUpAt || 0) < 4000) throw new ActionError('OUT_OF_AIR', `Ran out of air digging the ${block.name} under water and came up to breathe.`)
    if (away) throw new ActionError('OUT_OF_REACH', `Got carried away from the ${block.name} while digging it.`)
    throw new ActionError('DIG_FAILED', `Digging ${block.name} failed: ${err.message}`)
  } finally {
    clearInterval(watch)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Close enough that it comes to it by itself? */
const inPickupReach = (bot, e) => {
  const p = bot.entity.position
  return Math.abs(e.position.x - p.x) < 1.25 && Math.abs(e.position.z - p.z) < 1.25 && e.position.y > p.y - 0.7 && e.position.y < p.y + 2.2
}

/** Something lying (or slowly rising) under water, and it is in the water too: it swims to it. Walking can't get there. */
async function fetchUnderWater (ctx, drop, gone) {
  const { bot, signal } = ctx
  const swim = bot._swim
  if (!swim?.diveTo || !isWater(bot.blockAt(drop.position)) || !(bot.entity.isInWater || swim.wet?.())) return false
  const at = drop.position.clone()
  const there = (c) => Math.abs(c.x + 0.5 - at.x) <= 0.9 && Math.abs(c.z + 0.5 - at.z) <= 0.9 && at.y > c.y - 0.6 && at.y < c.y + 1.9
  try {
    const r = await swim.diveTo(at, there, { signal, skill: safe(() => ctx.intel.skill('survival')) ?? 0.5, maxNodes: 2000 })
    throwIfAborted(signal)
    for (let i = 0; r.ok && i < 6 && !gone(); i++) await abortableSleep(100, signal)
  } finally { swim.release() }
  return gone()
}

/**
 * Pick up what lies near `center`. Returns how many things it got (or got to). A fresh drop is still falling and can't
 * be picked up for half a second: it waits for that where it stands, walks only to what is out of reach, and stops
 * walking the moment the thing is gone (picked up on the way, or by somebody else).
 */
async function collectNearbyDrops (ctx, center, radius, budgetMs, filter = () => true) {
  const { bot, signal } = ctx
  const end = Date.now() + budgetMs
  const visited = new Set()
  let collected = 0
  await sleep(250) // let the drop entity spawn
  while (Date.now() < end) {
    throwIfAborted(signal)
    const drop = Object.values(bot.entities)
      .filter((e) => e.name === 'item' && !visited.has(e.id) && e.position.distanceTo(center) <= radius && filter(e))
      .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0]
    if (!drop) break
    visited.add(drop.id)
    const gone = () => !bot.entities[drop.id] || drop.isValid === false
    try {
      for (let y = null, i = 0; i < 10 && !gone() && y !== drop.position.y; i++) { y = drop.position.y; await abortableSleep(100, signal) }
      if (!gone() && inPickupReach(bot, drop)) for (let i = 0; i < 7 && !gone(); i++) await abortableSleep(100, signal)
      if (!gone() && await fetchUnderWater(ctx, drop, gone)) { collected++; continue }
      if (!gone()) {
        const p = drop.position
        const far = p.distanceTo(bot.entity.position)
        await gotoGoal(ctx, new goals.GoalNear(Math.floor(p.x), Math.floor(p.y + 0.1), Math.floor(p.z), inPickupReach(bot, drop) ? 0 : 1), {
          timeoutMs: Math.min(8000, Math.max(1000, end - Date.now())), stuckMs: 3000, label: 'dropped item', thinkMs: 900 + 120 * far, until: () => gone() || p.distanceTo(drop.position) > 2
        })
        for (let i = 0; i < 4 && !gone(); i++) await abortableSleep(100, signal)
      }
      collected++
    } catch (err) {
      if (err.code === 'ABORTED') throw err
    }
  }
  return collected
}

/** Taking in where it is, like anyone who just arrived: one side, the other, behind, and back. Ends when it has. */
async function lookRound (ctx, end) {
  const { bot, signal } = ctx
  const yaw = bot.entity.yaw
  const side = Math.random() < 0.5 ? 1 : -1
  const jitter = () => (Math.random() - 0.5) * 0.5
  for (const turn of [side * 1.2, -side * 1.3, side * 2.8, 0]) {
    if (Date.now() >= end) break
    await Promise.race([bot.look(yaw + turn + jitter(), -0.05 + jitter() * 0.4, false), sleep(900)])
    await abortableSleep(Math.max(0, Math.min(250 + Math.random() * 350, end - Date.now())), signal)
  }
  return 'Had a look around.'
}

/** Small, safe body-language animations. */
async function performGesture (bot, gesture, signal) {
  const yaw = bot.entity.yaw
  const pitch = bot.entity.pitch
  switch (gesture) {
    case 'wave':
      for (let i = 0; i < 3; i++) { bot.swingArm('right'); await abortableSleep(250, signal) }
      break
    case 'jump':
      bot.setControlState('jump', true); await abortableSleep(300, signal).finally(() => bot.setControlState('jump', false))
      break
    case 'nod':
      for (let i = 0; i < 2; i++) {
        await bot.look(yaw, 0.6, true); await abortableSleep(200, signal)
        await bot.look(yaw, -0.3, true); await abortableSleep(200, signal)
      }
      await bot.look(yaw, pitch, true)
      break
    case 'shake_head':
      for (let i = 0; i < 2; i++) {
        await bot.look(yaw + 0.6, pitch, true); await abortableSleep(200, signal)
        await bot.look(yaw - 0.6, pitch, true); await abortableSleep(200, signal)
      }
      await bot.look(yaw, pitch, true)
      break
    case 'crouch':
      for (let i = 0; i < 3; i++) {
        bot.setControlState('sneak', true); await abortableSleep(200, signal).catch(() => {})
        bot.setControlState('sneak', false); await abortableSleep(200, signal)
      }
      break
    case 'spin':
      for (let i = 1; i <= 8; i++) { await bot.look(yaw + (i * Math.PI) / 4, pitch, true); await abortableSleep(80, signal) }
      break
    case 'look_around':
      // A smooth (unforced) look only resolves on physics ticks, which pause around death/respawn.
      await Promise.race([bot.look(yaw + (Math.random() - 0.5) * 2.5, (Math.random() - 0.5) * 0.8, false), sleep(1500)])
      break
    default:
      throw new ActionError('INVALID_ARGS', `Unknown gesture "${gesture}". Use wave, jump, nod, shake_head, crouch, spin or look_around.`)
  }
}

/** One-line hints for the compact prompt (small GPUs read every token of the prompt, every decision). */
const SHORT = {
  dropItems: 'throw items on the ground ("junk" = rotten flesh, seeds, dirt...); to give, use giveItem',
  obtainItem: 'GET ANY ITEM: does the whole chain itself (wood, tools, mining, crafting, smelting, hunting) - the best way to get things',
  moveToBlock: 'walk/climb/swim to a coordinate from the state',
  moveToPlayer: 'walk to a player',
  followPlayer: 'follow a player for a while',
  explore: 'wander to find new terrain and resources',
  mineBlock: 'find, walk to and mine blocks (best tool, picks up drops)',
  placeBlock: 'place a block from your inventory (needs a solid neighbour)',
  chatMessage: 'say something in public chat',
  equipItem: 'hold or wear an item',
  attackTarget: 'fight an entity with your whole kit and real tactics',
  retreat: 'run away from an entity',
  eatFood: 'eat (best food if none given)',
  collectDrops: 'pick up the items on the ground worth having (see pickUp in nearbyEntities)',
  craftItem: 'craft (uses a nearby crafting table)',
  giveItem: 'walk over and toss a player items',
  sleepInBed: 'sleep in a nearby bed (night only)',
  smeltItem: 'smelt or cook in a nearby furnace',
  storeItems: 'put items in a nearby chest ("all" keeps tools, armor, some food)',
  takeItems: 'take items from a nearby chest you may use',
  activateBlock: 'use a door, gate, lever, button...',
  fish: 'fish for a while',
  useItem: 'drink/eat, throw (potion, pearl), buckets, bone meal, flint and steel...; target: "self", "feet", an entity id or "x,y,z"',
  knowledge: 'look up an item, recipe or how-to (what a player of your skill knows)',
  readSigns: 'read nearby signs',
  inspectContainer: "open a chest: whose it is and what's inside",
  parkour: 'practice real gap jumps nearby (raises parkour skill)',
  planBuilding: 'design your own building fitted to the terrain',
  build: 'continue building the plan',
  cancelBuilding: 'drop the building plan',
  emote: 'body language',
  wait: 'idle and look around',
  respawn: 'die on purpose to respawn (only when hopelessly stuck or lost)'
}

/** "x: number, range: number, optional (default 1)" → "x, range?" (enums kept: they matter). */
function shortParams (params) {
  return Object.entries(params).map(([k, v]) => {
    const enumMatch = String(v).match(/(?:^|optional: )([a-z_]+(?:\|[a-z_A-Z-]+)+)/)
    const optional = /optional/.test(v)
    return `${k}${optional ? '?' : ''}${enumMatch ? `: ${enumMatch[1]}` : ''}`
  }).join(', ')
}

function describeToolList (names, compact = false) {
  return names.map((name) => {
    const a = ACTIONS[name]
    if (compact === 'names') return `${name}(${shortParams(a.params)})`
    if (compact) return `- ${name}(${shortParams(a.params)}) — ${SHORT[name] || a.description.split(/[.(]/)[0]}`
    const params = Object.entries(a.params).map(([k, v]) => `${k}: ${v}`).join(', ')
    return `- ${name}(${params}) — ${a.description}`
  }).join('\n')
}

// ---------------------------------------------------------------------------
// ActionExecutor — runs exactly one action at a time, safely.
// ---------------------------------------------------------------------------

class ActionExecutor {
  /**
   * @param {object} deps
   * @param {import('mineflayer').Bot} deps.bot
   * @param {object} deps.config   full bot config
   * @param {object} deps.chat     ChatManager (used by chatMessage)
   * @param {object} deps.log      logger
   * @param {function} [deps.notify] (eventName, data) => void — lets actions trigger reactions
   * @param {object} [deps.social]   SocialModel (trust-aware PvP rules)
   * @param {object} [deps.learning] Learning (combat style selection & results)
   * @param {object} [deps.memory]   Memory (recent chat, e.g. duel invitations)
   * @param {object} [deps.tasks]    TaskManager (fights the bot agreed to)
   */
  constructor ({ bot, config, chat, log, notify, social, learning, memory, tasks, builder, intel, containers, knowledgeOpts, reflexes, parkour, recipes, startObtain, dropVerdict, places, network, voice, planExplanation, highlight, research, etiquette }) {
    Object.assign(this, { bot, config, chat, log, notify, social, learning, memory, tasks, builder, intel, containers, knowledgeOpts, reflexes, parkour, recipes, startObtain, dropVerdict, places, network, voice, planExplanation, highlight, research, etiquette })
    this.current = null // { name, args, startedAt, controller }
    this.memoryBag = {} // things actions remember between runs (the last circuit it inspected)
    this.pauseUntil = 0
    this.pauseListeners = new Set()
  }

  /**
   * Stand still for `ms` (the player has the chat box open). Running actions
   * that move (pathfinding, fighting) stop and carry on afterwards.
   */
  async pauseFor (ms) {
    if (ms <= 0) return
    this.pauseUntil = Math.max(this.pauseUntil, Date.now() + ms)
    for (const fn of this.pauseListeners) { try { fn(ms) } catch { /* ignore */ } }
    if (!this.current) {
      try { this.bot.pathfinder?.setGoal(null); this.bot.clearControlStates() } catch { /* ignore */ }
    }
    await sleep(ms)
  }

  get paused () { return Date.now() < this.pauseUntil }

  get busy () { return this.current !== null }

  /** Names of tools the LLM may call right now (config + chat mode aware). */
  availableTools () {
    const { enabledActions, disabledActions } = this.config.behavior
    const bedrock = this.config.server.platform === 'bedrock'
    return Object.keys(ACTIONS).filter((name) => {
      // Through ViaProxy → Geyser, block breaking and inventory windows aren't translated (yet).
      if (bedrock && BEDROCK_UNSUPPORTED.has(name)) return false
      // Only on offer where they mean something (together.js decides when): the model's list stays short.
      if (name === 'faceOff' && !this.duel?.()?.current) return false
      if (name === 'awaitTrade' && !this.barter?.()?.deal) return false
      if (name === 'settleIn' && (!this.household?.room || this.household.room.settled)) return false
      if (name === 'stockChest' && !this.household?.chests?.length) return false
      // Game modes: adventure can't break or place blocks; spectator can only look around and talk.
      const mode = this.bot?.game?.gameMode
      if (mode === 'adventure' && ADVENTURE_BLOCKED.has(name)) return false
      if (mode === 'spectator' && !SPECTATOR_OK.has(name)) return false
      // Shut in somewhere (hide.js): only what can be done without leaving; and the way out only then.
      const hidden = Boolean(this.bot?._hidden)
      if (hidden ? !HIDDEN_OK.has(name) : (name === 'stayHidden' || name === 'comeOut')) return false
      if (name === 'hide' && (this.intel?.level?.('survival') ?? 3) < 1 && !(this.places?.tricks || []).some((t) => !String(t).startsWith('mine:'))) return false // nobody showed it yet
      if (enabledActions?.length && !enabledActions.includes(name)) return false
      if (disabledActions?.includes(name)) return false
      // Lobby tools only where they make sense: menus when one is open or on a network, commands on networks.
      if ((name === 'readMenu' || name === 'clickMenu') && !this.network?.window) return false
      if ((name === 'useHotbarItem' || name === 'serverCommand') && !safe(() => this.network?.isNetwork())) return false
      if (name === 'navigateMenus' && !this.network?.window && !safe(() => this.network?.isNetwork() || this.network?.hotbarItems().length)) return false
      if (ACTIONS[name].minBaseLevel && !this.research?.allowed()) return false // only the best players read up online
      if (ACTIONS[name].minKnowledge && (this.intel?.level?.('knowledge') ?? 0) < ACTIONS[name].minKnowledge) return false // redstone know-how is for experienced players
      if (name === 'chatMessage' && !this.chat.allows('tool')) return false
      if ((name === 'experimentCrafting' || name === 'askForHelp') && this.recipes?.knowsEverything) return false // it already knows every recipe
      if (name === 'askForHelp' && !this.chat.allows('tool')) return false
      return true
    })
  }

  /** Tool documentation for the system prompt. */
  /** Tool documentation for the system prompt (compact: one short line each). */
  describeTools (compact = false) {
    return describeToolList(this.availableTools(), compact)
  }

  /**
   * Execute an action. Never throws: always resolves to
   * { ok: boolean, action, args, code?, message, durationMs }.
   */
  async execute (name, args = {}) {
    const started = Date.now()
    const base = { action: name, args }
    const finish = (r) => { const out = { ...base, ...r, durationMs: Date.now() - started }; this.log?.tally?.action(name, out); return out }

    if (this.current) return finish({ ok: false, code: 'BUSY', message: `Already running ${this.current.name}.` })
    const action = ACTIONS[name]
    if (!action || !this.availableTools().includes(name)) {
      return finish({ ok: false, code: 'UNKNOWN_ACTION', message: `"${name}" is not an available action. Use one of: ${this.availableTools().join(', ')}.` })
    }
    if (!this.bot.entity) return finish({ ok: false, code: 'NOT_SPAWNED', message: 'Bot is not spawned.' })
    // Without F3 it thinks in offsets from itself ("dx 6, dz -3"): turn them into the block they point at.
    if (args && typeof args === 'object' && ['dx', 'dy', 'dz'].some((k) => Number.isFinite(Number(args[k]))) && !Number.isFinite(Number(args.x))) {
      const p = this.bot.entity.position.floored()
      args = { ...args, x: p.x + Math.round(Number(args.dx) || 0), y: p.y + Math.round(Number(args.dy) || 0), z: p.z + Math.round(Number(args.dz) || 0) }
    }

    const controller = new AbortController()
    this.current = { name, args, startedAt: started, controller }
    ownBuilds = [this.builder?.current?.origin, ...(this.builder?.history || []).map((h) => h.origin)].filter(Boolean)
    const ctx = {
      bot: this.bot,
      config: this.config,
      chat: this.chat,
      log: this.log,
      notify: this.notify,
      social: this.social,
      learning: this.learning,
      memory: this.memory,
      tasks: this.tasks,
      builder: this.builder,
      intel: this.intel,
      containers: this.containers,
      knowledgeOpts: this.knowledgeOpts,
      reflexes: this.reflexes,
      startObtain: this.startObtain,
      dropVerdict: this.dropVerdict,
      parkour: this.parkour,
      recipes: this.recipes,
      places: this.places,
      etiquette: this.etiquette,
      executorMemory: this.memoryBag,
      network: this.network,
      voice: this.voice,
      planExplanation: this.planExplanation,
      research: this.research,
      highlight: this.highlight,
      tools: () => this.availableTools(),
      dimension: () => String(this.bot.game?.dimension),
      scaffold: this.scaffold, // (opts) => sets which blocks a route may place (scaffold.js)
      whereIs: this.whereIs, // (name) => where it last knew a player to be (whereabouts.js), or null
      notThere: this.notThere, // (name) => it went there and they weren't
      trail: this.trail, // (name) => what it has to go on about someone out of sight (together.js, manhunt.js)
      duel: this.duel, // () => the duel (duel.js)
      fairGame: this.fairGame, // (name) => fighting them is part of a game right now
      teammate: this.teammate, // (name) => on its side in a manhunt
      drops: this.drops, // item entity id → { player, gift, deathOf }: where a thing on the ground came from
      household: this.household, // shared chests, a room, a group base (household.js)
      risk: this.risk, // () => how much it will risk (mind.riskTolerance; next to nothing on one life)
      oneLife: this.oneLife, // () => playing on one life (mind.hardcore)
      careful: this.careful, // () => one life, or a careful nature
      recallView: this.recallView, // () => what recall.js picks from
      senses: this.senses, // what it can see from here
      foresee: this.foresee, // { dig(pos, { asked }), learn(list) }: what breaking a block leads to (understand.js)
      threat: this.threat, // () => threat.js verdicts for what's around (escape.js weighs what it runs from)
      canSee: this.canSee, // (entity) => does it see it right now
      // Every block it puts down goes on its mental map (stations get picked back up when it leaves; builds stay).
      placed: (pos, blockName, kind) => this.places?.onPlaced(pos, blockName, kind || (name === 'build' ? 'build' : 'placed'), String(this.bot.game?.dimension)),
      // Time in a menu (crafting grid, furnace, chest, armor slots), by skill: a beginner hunts for the right slot,
      // a practised player is in and out in a blink.
      uiPause: (kind = 'craft') => {
        const lvl = this.intel?.level?.('survival') ?? 3
        const base = { craft: 1500, container: 1100, equip: 500 }[kind] ?? 800
        const ms = Math.max(60, base * Math.max(0.15, 1.15 - lvl / 7) * (0.6 + Math.random() * 0.8))
        return this.config.behavior.menuTime === false ? Promise.resolve() : abortableSleep(ms, controller.signal)
      },
      isPaused: () => this.paused,
      onPause: (fn) => { this.pauseListeners.add(fn); return () => this.pauseListeners.delete(fn) },
      signal: controller.signal
    }

    // Global safety net on top of each action's own timeouts. One that is meant to take longer (a long dig, a long
    // ride) says so with `maxMs(args)`: cut off at the general limit, its report of what it did was lost.
    let own = 0
    try { own = Number(action.maxMs?.(args && typeof args === 'object' ? args : {})) || 0 } catch { /* a bad argument: run() says so */ }
    const hardTimeout = setTimeout(() => controller.abort('hard timeout'), Math.max(this.config.loop.maxActionMs, own))

    try {
      const message = await action.run(ctx, args && typeof args === 'object' ? args : {})
      return finish({ ok: true, message: String(message ?? 'Done.') })
    } catch (err) {
      if (err instanceof ActionError) return finish({ ok: false, code: err.code, message: err.message })
      // Unexpected error: log the stack for the developer, give the LLM a short version.
      this.log.warn(`Action ${name} crashed: ${err?.stack || err}`)
      return finish({ ok: false, code: 'INTERNAL_ERROR', message: `Unexpected error: ${err?.message || err}` })
    } finally {
      clearTimeout(hardTimeout)
      this.cleanupControls()
      this.current = null
    }
  }

  /** Interrupt whatever is running (death, owner command, damage, shutdown...). */
  abort (reason = 'interrupted', { quiet = false } = {}) {
    if (!this.current) return false
    if (quiet) this.log.debug(`Aborting ${this.current.name}: ${reason}`)
    else this.log.info(`Aborting ${this.current.name}: ${reason}`)
    this.current.controller.abort(reason)
    this.cleanupControls()
    return true
  }

  cleanupControls () {
    try {
      // setGoal(null) resets immediately. Don't use pathfinder.stop(): it sets a
      // sticky flag that cancels the *next* path instead of the current one.
      this.bot.pathfinder?.setGoal(null)
      this.bot.clearControlStates()
      if (this.bot.targetDigBlock) this.bot.stopDigging()
      this.bot._swim?.release() // whatever kept it under water is over: it comes up
    } catch { /* bot may already be disconnected */ }
  }
}

// Situational survival skills (shelter, pillar, climb out, bridge, strip mine, torches): see skills.js.
require('./skills').install(ACTIONS, {
  argNumber, argString, ActionError, sleep, gotoGoal, goals, placeAt, digWithAbort, equipToolFor, findInventoryItem, throwIfAborted, collectNearbyDrops
}, SHORT)
// Running away along one line (replaces the plain retreat) and shutting itself in: see escape.js and hide.js.
require('./escape').install(ACTIONS, { argNumber, ActionError, sleep, gotoGoal, goals, throwIfAborted }, SHORT)
require('./hide').install(ACTIONS, { argNumber, argString, ActionError, sleep, gotoGoal, goals, digWithAbort, equipToolFor, throwIfAborted }, SHORT)
// Crop fields and animal breeding: see farming.js.
require('./farming').install(ACTIONS, { argNumber, argString, ActionError, sleep, gotoGoal, goals, digWithAbort, findInventoryItem, throwIfAborted, collectNearbyDrops }, SHORT)
// Brewing and the anvil (stations.js), pets and rides (animals.js), leading a player somewhere (guide.js).
require('./stations').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted, stationFor }, SHORT)
require('./animals').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted }, SHORT)
// Going back the way it came (trail.js) and thinking back (recall.js).
require('./trail').install(ACTIONS, { ActionError, gotoGoal, goals, throwIfAborted }, SHORT)
require('./recall').install(ACTIONS, { ActionError }, SHORT)
require('./guide').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted }, SHORT)
// Steering boats and horses (rideTo, a dismount that works on 1.21.3+): see riding.js. After animals.js, whose mountUp stays.
require('./riding').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted, collectNearbyDrops }, SHORT)
// The End: the stronghold, the portal, the dragon. See ender.js.
require('./ender').install(ACTIONS, { ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted, collectNearbyDrops, digWithAbort }, SHORT)
// The Nether: building a portal and going through (nether.js).
require('./nether').install(ACTIONS, { ActionError, sleep, gotoGoal, goals, placeAt, findInventoryItem, throwIfAborted, digWithAbort, goNextTo }, SHORT)
// Villager trading and enchanting: see trading.js.
require('./trading').install(ACTIONS, { argNumber, argString, ActionError, sleep, gotoGoal, goals, findInventoryItem, throwIfAborted, stationFor }, SHORT)
require('./research').install(ACTIONS, { argString, ActionError }, SHORT)
require('./explain').install(ACTIONS, { argString, ActionError, sleep }, SHORT)
require('./network').install(ACTIONS, { argNumber, argString, ActionError, sleep, gotoGoal, goals }, SHORT)
// Playing with others: hunting someone down, duels, shared chests and moving in (manhunt.js, duel.js, household.js).
require('./manhunt').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted }, SHORT)
require('./duel').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, throwIfAborted, equipBestWeapon }, SHORT)
require('./barter').install(ACTIONS, { argString, argNumber, ActionError, sleep, gotoGoal, goals, throwIfAborted, collectNearbyDrops, inventorySummary }, SHORT)
require('./household').install(ACTIONS, { argString, ActionError, sleep, gotoGoal, goals, placeAt, placeNearby, goNextTo, throwIfAborted, Vec3 }, SHORT)
require('./tech').install(ACTIONS, { argNumber, argString, ActionError, sleep, gotoGoal, goals, placeAt, digWithAbort, findInventoryItem, throwIfAborted }, SHORT)

module.exports = {
  roomNear,
  placeNearby,
  ACTIONS,
  SHORT,
  returnGrid,
  craftVerified,
  ActionExecutor,
  ActionError,
  describeToolList,
  performGesture,
  pickExploreAngle,
  knownOre,
  noteExplored,
  normalizeName,
  inventorySummary,
  durabilityLeft,
  craftIntermediates,
  describeMissing,
  resolveBlockIds
}
