'use strict'

/**
 * strategy.js — what an experienced player would do next, worked out in code.
 *
 * A small model is good at choosing among a few sensible options and bad at inventing a good plan from scratch. So each
 * decision gets a short menu of the best concrete options, each a ready action:
 *   1. urgent needs: dusk with no bed or shelter, hunger, a full inventory, darkness underground, a fight that's
 *      worth it or one to get away from;
 *   2. the next steps of survival progression, like a player's mental checklist: tools, food, a bed, iron gear,
 *      torches, a shield, armor, a base, diamonds. Gated by what this player knows (knowledge tier), so a beginner
 *      doesn't "know" about shields yet, and only what isn't done yet;
 *   3. carrying on with its current goal.
 * The model answers with the number of one ("choose"), or does something else. When its own answer is unusable
 * (an unknown action, standing around for nothing), the best option is taken.
 *
 * options(view) is pure (unit-tested); Agent.strategyView() builds the view from what the bot perceives.
 */

const ender = require('./ender')
const sum = (inv, re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + (Number(c) || 0), 0)
const { materialRank } = require('./util')
const tierOf = (inv, kind) => Math.max(-1, ...Object.keys(inv).filter((n) => n.endsWith(`_${kind}`) && inv[n] > 0).map((n) => materialRank(n)))
const FOOD = /^(cooked_\w+|bread|baked_potato|golden_carrot|apple|carrot|melon_slice|sweet_berries|pumpkin_pie|cookie|beetroot|mushroom_stew|rabbit_stew|beetroot_soup|steak|beef|porkchop|mutton|chicken|rabbit|cod|salmon|potato|dried_kelp)$/
const RAW = /^(beef|porkchop|mutton|chicken|rabbit|cod|salmon|potato)$/

/**
 * @param {object} v
 *   inv {name: count}, equipped {head, torso, legs, feet, offHand}, health, food, time (ticks), dim, layout (text),
 *   tier (knowledge 0..7), freeSlots, bedKnown, homeKnown, chestKnown, threat {verdict, list}, task (bool),
 *   farm? ({ crop, distance, sinceMin } its nearest field), breedable? (a kind of animal it could breed right now),
 *   home? ({ x, y, z, distance }), bedDistance?, ownChestNear? (a chest it may fill within 24 blocks),
 *   portalKnown? (a nether portal it knows in this dimension), beenToNether?,
 *   enchantable? (an unenchanted tool, when a table is near and it has lapis and levels), enchantTableKnown?,
 *   stronghold? ({ distance } once the eyes led to the portal room), framesEmpty?, endPortalOpen?, dragonKilled?, dragonNear?,
 *   exitPortalNear? (the fountain's portal is lit, in the End),
 *   mainWeapon? (the weapon it has made its own, e.g. 'spear'), spears? (this version has spears),
 *   trySpear? ({ again } when it wants to try a spear, or is practising and lost its spear),
 *   tools (Set of available action names), goalItem? ({ item, count, anyWood } from the current step),
 *   skip? (Set of option ids that failed three times in the last minutes: the checklist moves past them)
 * @returns {Array<{ id, why, action: { name, args }, urgent?: boolean }>} best first, at most 5
 */
function options (v) {
  const inv = v.inv || {}
  const has = (n) => (inv[n] || 0) > 0
  const can = (name) => !v.tools || v.tools.has(name)
  const out = []
  const add = (id, why, name, args = {}, urgent = false) => { if (can(name) && !out.some((o) => o.id === id)) out.push({ id, why, action: { name, args }, urgent }) }
  const t = v.time ?? 6000
  const overworld = !v.dim || v.dim === 'overworld'
  const outdoors = /^outdoors/.test(v.layout || '')
  const underground = /underground/.test(v.layout || '')
  const dark = /dark/.test(v.layout || '')
  const pick = tierOf(inv, 'pickaxe')
  // A spear main's weapon is its spear, so that's what it makes and upgrades. Nobody else makes one.
  const spearMain = v.mainWeapon === 'spear' && Boolean(v.spears)
  const sword = spearMain ? tierOf(inv, 'spear') : Math.max(tierOf(inv, 'sword'), tierOf(inv, 'axe') - 1)
  const foodCount = sum(inv, FOOD) - sum(inv, /^(rotten_flesh|spider_eye|pufferfish|poisonous_potato)$/)
  const cooked = foodCount - sum(inv, RAW)
  const bedHeld = sum(inv, /_bed$/) > 0
  const worn = (slot, re) => re.test(v.equipped?.[slot] || '')

  // ---- 0. Shut in somewhere (hide.js): eat, wait it out, or come out. Nothing else until then. -----------------
  if (v.hidden) {
    const night = overworld && t >= 13000 && t < 23000
    if ((v.food ?? 20) <= 14 && foodCount > 0) add('eat', 'you are getting hungry, and you have the time', 'eatFood', {}, false)
    if (v.hidden.near > 0) add('stay', `${v.hidden.near} monster${v.hidden.near > 1 ? 's' : ''} still close: stay in until they lose interest`, 'stayHidden', { maxSeconds: 45 })
    else if (night && !v.hidden.armed) add('stay', "it's night and you have nothing to fight with: stay in till morning", 'stayHidden', { maxSeconds: 60 })
    add('come_out', v.hidden.near > 0 ? 'come out and deal with them (only if you can take them)' : "it's quiet: come out and get on with things", 'comeOut', {})
    return out.slice(0, 5)
  }

  // ---- 1. Urgent ----------------------------------------------------------------------------------------------
  const th = v.threat
  const one = Boolean(v.oneLife) // playing on one life (mind.hardcore): the same checklist, safety first
  if (th?.verdict === 'flee') {
    const worst = (th.list || []).filter((x) => x.hostile).sort((a, b) => b.danger - a.danger)[0]
    // Ran already and it's still there: running again won't change that. Shut itself in instead.
    if (worst && v.chased && v.hideWay) add('hide', `running didn't shake the ${worst.name}: shut yourself in (${v.hideWay})`, 'hide', {}, true)
    if (worst) add('flee', `${worst.name} is more than you can take right now`, 'retreat', { entityId: worst.id, distance: 16 }, true)
  } else {
    const foe = (th?.list || []).find((x) => x.hostile && x.verdict === 'fight' && x.distance < 12)
    // One life and already hurt: nothing is worth a fight until the health is back. Get room, or shut the door on it.
    const near = (th?.list || []).filter((x) => x.hostile && x.distance < 16).sort((a, b) => a.distance - b.distance)[0]
    if (one && near && (v.health ?? 20) <= 10) {
      if (v.hideWay) add('hide', `hurt, with a ${near.name} about and one life: shut yourself in and get your health back (${v.hideWay})`, 'hide', {}, true)
      add('flee', `hurt, with a ${near.name} about and one life: get clear of it first`, 'retreat', { entityId: near.id, distance: 20 }, true)
    } else if (foe) add('fight', `a ${foe.name} you can take is coming for you`, 'attackTarget', { entityId: foe.id, maxSeconds: 20 }, true)
  }
  // Health only comes back on a nearly full stomach (18 of 20): on one life, being hurt is a reason to eat now.
  const eatAt = one && (v.health ?? 20) < 18 ? 17 : 14
  if ((v.food ?? 20) <= eatAt && foodCount > 0) add('eat', eatAt > 14 ? 'you are hurt, and health only comes back on a full stomach' : 'you are getting hungry', 'eatFood', {}, true)
  if ((v.food ?? 20) <= 16 && cooked <= 0 && sum(inv, RAW) > 0 && (v.tier ?? 0) >= 1) add('cook', 'cook the raw food you carry', 'obtainItem', { itemName: rawToCooked(inv), count: Math.min(8, sum(inv, RAW)) }, true)
  else if ((v.food ?? 20) <= 16 && foodCount <= 0) add('food', 'you have no food', 'obtainItem', { itemName: 'food', count: one ? 8 : 4 }, true)
  if (overworld) {
    const dusk = t > 11500 && t < 13000
    const night = t >= 13000 && t < 23000
    // Its bed far away at dusk: head home first (sleepInBed only finds a bed close by).
    if ((dusk || night) && v.bedKnown && !bedHeld && v.bedDistance > 32 && v.home) add('home', `${night ? "it's night" : 'night is coming'}: back home to your bed (${v.bedDistance} blocks)`, 'goBackTo', { place: 'home', x: v.home.x, y: v.home.y, z: v.home.z }, true)
    if ((dusk || night) && outdoors) {
      if (bedHeld || (v.bedKnown && !(v.bedDistance > 32))) add('sleep', night ? "it's night: sleep it off" : 'night is coming: get to a bed', 'sleepInBed', {}, night)
      // No bed, a pickaxe, and it has done this before: the night is for mining. Underground nothing finds it, and
      // morning comes with ore in its pockets instead of eight minutes spent in a hole.
      else if (night && pick >= 1 && (v.tier ?? 0) >= 3 && (v.health ?? 20) > (one ? 15 : 10) && (one ? foodCount >= 4 : ((v.food ?? 20) > 8 || foodCount > 0))) add('night_mine', "night and no bed: go underground and mine till morning", 'stripMine', { ore: pick >= 2 ? 'diamond' : 'iron', minutes: 4 }, true)
      else if (night || pick < 1 || one) add('shelter', night ? 'night is here and you have no bed: dig in till morning' : 'night is coming and you have no bed: dig in before it is dark', 'shelter', {}, night || one)
    }
  }
  if (underground && dark && has('torch')) add('torch', "it's dark here: monsters spawn in the dark", 'placeTorch', {}, false)
  if ((v.freeSlots ?? 36) <= 2) {
    if (v.chestKnown) add('store', 'your inventory is almost full', 'storeItems', { itemNames: 'cobblestone, dirt, gravel, andesite, diorite, granite, cobbled_deepslate, tuff' }, true)
    else add('drop', 'your inventory is almost full', 'dropItems', { itemNames: 'junk' }, true)
  }

  // ---- 1n. In the Nether: get what it came for and get out alive (nether.js) -----------------------------------
  const tierNow = v.tier ?? 0
  // Eyes of ender still to get: 12 frames (fewer once it has counted the empty ones) and two to throw on the way.
  const eyesWanted = (v.endPortalOpen ? 0 : Number.isFinite(v.framesEmpty) ? v.framesEmpty : v.stronghold ? 12 : 14) - (inv.ender_eye || 0)
  if (v.dim === 'nether') {
    const rods = inv.blaze_rod || 0
    // Rods for the brewing stand, and from tier 5 for the eyes of ender too (each rod is two powder, so two eyes).
    const rodsWanted = tierNow >= 5 && eyesWanted > 0 ? Math.max(6, Math.ceil((eyesWanted - (inv.blaze_powder || 0)) / 2)) : 6
    const goldOn = ['head', 'torso', 'legs', 'feet'].some((sl) => worn(sl, /^golden_/))
    const goldPiece = ['boots', 'helmet', 'leggings', 'chestplate'].map((p) => `golden_${p}`).find(has)
    if (v.portalKnown && ((v.health ?? 20) <= (one ? 12 : 8) || ((v.food ?? 20) <= 6 && foodCount <= 0))) add('leave', 'hurt or starving in the Nether: back through the portal', 'enterPortal', {}, true)
    if (!goldOn && goldPiece && tierNow >= 2) add('gold_on', 'piglins attack anyone not wearing gold: put the gold piece on', 'equipItem', { itemName: goldPiece, destination: goldPiece.endsWith('boots') ? 'feet' : goldPiece.endsWith('helmet') ? 'head' : goldPiece.endsWith('leggings') ? 'legs' : 'torso' }, true)
    if (rods < rodsWanted) add('fortress', `look for a nether fortress (dark brick bridges): blazes there drop blaze rods (${rods} of ${rodsWanted})`, 'explore', { distance: 64 })
    // Geared and knowledgeable: netherite. Ancient debris sits around y 15 and needs the diamond pickaxe.
    else if (tierNow >= 5 && pick >= 4 && (inv.ancient_debris || 0) + (inv.netherite_scrap || 0) < 4 && !has('netherite_ingot') && foodCount >= 6 && (v.health ?? 20) > 12) add('debris', 'ancient debris for netherite: tunnel at y 15 with the diamond pickaxe (4 make an ingot, with 4 gold)', 'stripMine', { ore: 'debris', minutes: 4 })
    else if (v.portalKnown) add('back', 'you have what you came for: back through the portal', 'enterPortal', {})
  }

  // ---- 1e. In the End: the dragon, then home through the fountain (ender.js) -----------------------------------
  if (v.dim === 'end') {
    if (!v.dragonKilled || v.dragonNear) add('dragon', 'the ender dragon: crystals off the towers first, then the dragon', 'fightDragon', {}, true)
    else add('end_home', 'the dragon is dead: step into the fountain to go home', 'enterEndPortal', {}, true)
  }

  // ---- 1a. Home logistics, like a player between trips --------------------------------------------------------
  // Pockets full of loot far from home: take it back. At home: put it in its own chest (one it carries goes down).
  const KEEP = /_(pickaxe|axe|shovel|hoe|sword|spear|helmet|chestplate|leggings|boots)$|^(shield|bow|crossbow|arrow|trident|mace|torch|bucket|water_bucket|lava_bucket|fishing_rod|flint_and_steel|shears|compass|clock|map|filled_map|ender_pearl|totem_of_undying|golden_apple|enchanted_golden_apple|chest|barrel|crafting_table|furnace|white_bed|\w+_bed|wheat_seeds|bone_meal)$/
  const clutter = Object.entries(inv).filter(([n, c]) => c > 0 && !KEEP.test(n) && !FOOD.test(n)).map(([n]) => n)
  const home = v.home
  if (home && home.distance > 64 && (v.freeSlots ?? 36) <= 4) add('home', `pockets full: take the loot home (${home.distance} blocks)`, 'goBackTo', { place: 'home', x: home.x, y: home.y, z: home.z })
  if (home && home.distance <= 24 && clutter.length >= 6 && (v.ownChestNear || has('chest') || has('barrel')) && (v.tier ?? 0) >= 1) add('stash', 'home with a bag full of stuff: put it in your chest', 'storeItems', { itemNames: clutter.slice(0, 12).join(', ') })
  // Raw ore in its pockets: smelt it (a furnace and fuel come with obtainItem if needed).
  for (const metal of ['iron', 'gold', 'copper']) {
    const raw = inv[`raw_${metal}`] || 0
    if (raw >= 3 && (v.tier ?? 0) >= 1) { add(`smelt_${metal}`, `smelt the ${raw} raw ${metal} you carry`, 'obtainItem', { itemName: `${metal}_ingot`, count: Math.min(16, raw + (inv[`${metal}_ingot`] || 0)) }); break }
  }

  // Levels and lapis to spend at an enchanting table close by: enchant its best plain tool.
  if (v.enchantable && (v.tier ?? 0) >= 2) add('enchant', `levels and lapis to spend: enchant your ${v.enchantable.replace(/_/g, ' ')}`, 'enchantItem', { itemName: v.enchantable })

  // ---- 1b. Its field and its animals: food that keeps coming (farming.js) -------------------------------------
  const farm = v.farm
  if (farm && farm.distance <= 64 && farm.sinceMin >= 20) add('harvest', `your ${farm.crop || 'crop'} field should be ready (${farm.sinceMin} min)`, 'harvestCrops', {})
  if (v.breedable && foodCount < 10 && (v.tier ?? 0) >= 1) add('breed', `two ${v.breedable} and their food: breed them for more`, 'breedAnimals', { animal: v.breedable })

  // ---- 2. Progression: the next things a player of this knowledge gets ---------------------------------------
  const tier = v.tier ?? 0
  const dragonMissing = tier >= 5 && v.endPortalOpen ? ender.dragonKit(inv, v.equipped || {}) : []
  const steps = [
    [0, pick < 0, 'wooden_pickaxe', 'a wooden pickaxe: the first tool'],
    [0, pick < 1, 'stone_pickaxe', 'a stone pickaxe (mines iron)'],
    [0, sword < 1, spearMain ? 'stone_spear' : 'stone_sword', spearMain ? 'a spear: your weapon' : 'a sword to defend yourself'],
    [0, one ? foodCount < 12 : foodCount < 6 && (v.food ?? 20) < 20, 'food', one ? 'food in your pockets: on one life it is your health' : 'a stack of food before going far', one ? 12 : 6],
    [1, !bedHeld && !v.bedKnown, 'bed', 'a bed: skip the nights and set your spawn'],
    // The pickaxe ladder is the one thing the game itself shows every new player (its advancements screen).
    [0, pick < 2, 'iron_pickaxe', 'an iron pickaxe (mines diamonds, gold, redstone)'],
    [1, sum(inv, /^torch$/) < 16 && pick >= 1, 'torch', 'torches for caves and the night', 16],
    [1, overworld && !farm && foodCount < 12, 'farm', 'a wheat field: bread that keeps growing back'],
    [1, sword < 2, spearMain ? 'iron_spear' : 'iron_sword', spearMain ? 'an iron spear' : 'an iron sword'],
    [2, !has('shield') && !worn('offHand', /shield/), 'shield', 'a shield (blocks arrows and hits)'],
    [1, !worn('torso', /chestplate/) && !has('iron_chestplate') && !has('diamond_chestplate'), 'iron_chestplate', 'iron chestplate (the most armor per ingot)'],
    [1, !worn('legs', /leggings/) && !has('iron_leggings') && !has('diamond_leggings'), 'iron_leggings', 'iron leggings'],
    [1, !worn('head', /helmet/) && !has('iron_helmet') && !has('diamond_helmet'), 'iron_helmet', 'iron helmet'],
    [1, !worn('feet', /boots/) && !has('iron_boots') && !has('diamond_boots'), 'iron_boots', 'iron boots'],
    [2, !has('bucket') && !has('water_bucket'), 'bucket', 'a bucket (water saves you from falls and lava)'],
    [2, pick >= 2 && sum(inv, /^diamond$/) < 3 && pick < 4, 'diamonds', 'diamonds: deep down with the iron pickaxe'],
    [2, pick >= 2 && pick < 4 && sum(inv, /^diamond$/) >= 3, 'diamond_pickaxe', 'a diamond pickaxe'],
    // With a diamond pickaxe: the rest of the diamond kit, as the diamonds come in.
    [3, pick >= 4 && sword < 4 && sum(inv, /^diamond$/) >= 2, spearMain ? 'diamond_spear' : 'diamond_sword', spearMain ? 'a diamond spear' : 'a diamond sword'],
    [3, pick >= 4 && !worn('torso', /^(diamond|netherite)_/) && !has('diamond_chestplate') && sum(inv, /^diamond$/) >= 8, 'diamond_chestplate', 'a diamond chestplate'],
    [3, pick >= 4 && !worn('legs', /^(diamond|netherite)_/) && !has('diamond_leggings') && sum(inv, /^diamond$/) >= 7, 'diamond_leggings', 'diamond leggings'],
    [3, pick >= 4 && !worn('head', /^(diamond|netherite)_/) && !has('diamond_helmet') && sum(inv, /^diamond$/) >= 5, 'diamond_helmet', 'a diamond helmet'],
    [3, pick >= 4 && !worn('feet', /^(diamond|netherite)_/) && !has('diamond_boots') && sum(inv, /^diamond$/) >= 4, 'diamond_boots', 'diamond boots'],
    [3, pick >= 4 && sum(inv, /^diamond$/) < 8, 'more_diamonds', 'more diamonds for armor and an enchanting table'],
    // The Nether, once it's geared: obsidian, a lighter, the portal, then through it.
    [4, overworld && pick >= 4 && !v.portalKnown && (inv.obsidian || 0) < 10, 'portal_obsidian', 'obsidian for a nether portal (10): water on a lava pool makes it, the diamond pickaxe mines it'],
    [4, overworld && pick >= 4 && !v.portalKnown && (inv.obsidian || 0) >= 10 && !has('flint_and_steel') && !has('fire_charge'), 'flint_and_steel', 'flint and steel to light the portal'],
    [4, overworld && pick >= 4 && !v.portalKnown && (inv.obsidian || 0) >= 10 && (has('flint_and_steel') || has('fire_charge')), 'portal', 'everything for a nether portal: build it'],
    // Before the first trip: one gold piece, so piglins leave it alone (boots cost the least armor).
    [4, overworld && pick >= 4 && !v.beenToNether && !Object.keys(inv).some((n) => /^golden_(boots|helmet|leggings|chestplate)$/.test(n) && inv[n] > 0) && !['head', 'torso', 'legs', 'feet'].some((sl) => worn(sl, /^golden_/)) && (v.portalKnown || (inv.obsidian || 0) >= 10), 'golden_boots', 'golden boots for the Nether: piglins attack anyone not wearing gold'],
    [4, overworld && v.portalKnown && !v.beenToNether && foodCount >= (one ? 16 : 8) && worn('torso', /chestplate/) && (!one || (worn('head', /helmet/) && worn('legs', /leggings/) && worn('feet', /boots/) && (has('shield') || worn('offHand', /shield|totem/)))), 'nether', 'your portal is ready: go to the Nether (blaze rods, quartz, a fortress)'],
    [4, pick >= 4 && !v.enchantTableKnown && !has('enchanting_table') && sum(inv, /^diamond$/) >= 2, 'enchanting_table', 'an enchanting table (4 obsidian, 2 diamonds, a book): better gear for levels'],
    // The End, for those who know the way: eyes of ender, the stronghold, the portal, the dragon.
    [5, overworld && v.beenToNether && !v.dragonKilled && v.stronghold && !v.endPortalOpen && eyesWanted <= 0 && v.stronghold.distance > 24, 'stronghold_back', `back to the stronghold's portal room (${v.stronghold?.distance} blocks)`],
    [5, overworld && v.stronghold && !v.endPortalOpen && v.stronghold.distance <= 24 && (inv.ender_eye || 0) > 0 && eyesWanted <= 0, 'end_portal', 'the portal room: put the eyes in the frame'],
    [5, overworld && v.beenToNether && !v.dragonKilled && eyesWanted > 0 && (inv.ender_pearl || 0) > 0 && (inv.blaze_powder || 0) + 2 * (inv.blaze_rod || 0) > 0, 'eyes', `eyes of ender (${eyesWanted} more): an ender pearl and blaze powder each`],
    [5, overworld && v.beenToNether && !v.dragonKilled && eyesWanted > 0 && (inv.ender_pearl || 0) < eyesWanted, 'pearls', `ender pearls for eyes of ender (${inv.ender_pearl || 0} of ${Math.max(0, eyesWanted)}): endermen drop them (never look at their face first), piglins trade them for gold`],
    [5, overworld && v.beenToNether && !v.dragonKilled && eyesWanted > 0 && (inv.ender_pearl || 0) >= eyesWanted && (inv.blaze_powder || 0) + 2 * (inv.blaze_rod || 0) < eyesWanted && v.portalKnown, 'more_rods', 'more blaze rods for the eyes of ender: back to the fortress'],
    [5, overworld && v.beenToNether && !v.dragonKilled && !v.stronghold && (inv.ender_eye || 0) >= 2 && eyesWanted <= 0, 'stronghold', 'follow the eyes of ender to the stronghold'],
    [5, overworld && v.stronghold && v.endPortalOpen && !v.dragonKilled && dragonMissing.length > 0, 'dragon_kit', `before the dragon: ${dragonMissing[0]?.why}`],
    [5, overworld && v.stronghold && v.endPortalOpen && !v.dragonKilled && !dragonMissing.length && foodCount >= 12, 'the_end', 'ready for the dragon: into the end portal']
  ]
  // What comes first is knowledge too. Everyone ends up with the same things, but a player who has done this before
  // goes for iron as soon as the stone pickaxe is in hand (the iron pickaxe is what opens the rest of the game) and
  // sees to a bed and a stack of food after it; hunger and nightfall still come first when they are real (the urgent
  // options above). From knowledge 3 the bed waits; from 4 the food stack waits too.
  if (tier >= 3) {
    const at = (id) => steps.findIndex((r) => r[2] === id)
    const [iron] = steps.splice(at('iron_pickaxe'), 1)
    steps.splice(at(tier >= 4 && !one ? 'food' : 'bed'), 0, iron) // on one life the food comes along first
  }
  // One life: what keeps it alive comes straight after the iron pickaxe (shield, armour, the water bucket), before
  // torches, a field and a better sword. Each still needs the knowledge it always needed.
  if (one) {
    const at = (id) => steps.findIndex((r) => r[2] === id)
    const keep = ['shield', 'iron_chestplate', 'iron_leggings', 'iron_helmet', 'iron_boots', 'bucket'].map((id) => steps.splice(at(id), 1)[0])
    steps.splice(at('iron_pickaxe') + 1, 0, ...keep)
  }
  let added = 0
  for (const [need, missing, item, why, count] of steps) {
    if (added >= 2 || tier < need || !missing) continue
    if (v.skip?.has(item)) continue // kept failing just now (no sheep anywhere for a bed): on to the next thing meanwhile
    if (!overworld) continue // tools and armor come from Overworld ores: nothing to get for them in the Nether or the End
    if (item === 'diamonds' || item === 'more_diamonds') add(item, why, 'stripMine', { ore: 'diamond', minutes: 4 })
    else if (item === 'portal_obsidian') add(item, why, 'obtainItem', { itemName: 'obsidian', count: 10 })
    else if (item === 'portal') add(item, why, 'buildNetherPortal', {})
    else if (item === 'nether') add(item, why, 'enterPortal', {})
    else if (item === 'more_rods') add(item, why, 'enterPortal', {})
    else if (item === 'eyes') add(item, why, 'obtainItem', { itemName: 'ender_eye', count: Math.min(14, (inv.ender_eye || 0) + Math.min(inv.ender_pearl || 0, (inv.blaze_powder || 0) + 2 * (inv.blaze_rod || 0))) })
    else if (item === 'pearls') add(item, why, 'obtainItem', { itemName: 'ender_pearl', count: Math.max(1, eyesWanted) })
    else if (item === 'stronghold' || item === 'stronghold_back') add(item, why, 'findStronghold', {})
    else if (item === 'end_portal') add(item, why, 'activateEndPortal', {})
    else if (item === 'dragon_kit') add(item, why, 'obtainItem', { itemName: dragonMissing[0].item, count: dragonMissing[0].count })
    else if (item === 'the_end') add(item, why, 'enterEndPortal', {})
    else if (item === 'farm') {
      if (sum(inv, /_hoe$/) > 0) add('farm', why, 'plantCrops', { crop: 'wheat' })
      else add('farm', 'a hoe, to start a wheat field (bread that keeps growing back)', 'obtainItem', { itemName: 'wooden_hoe', count: 1 })
    }
    else add(item, why, 'obtainItem', { itemName: item, count: count || 1 })
    added++
  }
  // Something new: a curious player makes a spear to see how it handles (spear.Practice). Only with the basics in
  // hand; the choice is the model's.
  if (v.trySpear && v.spears && overworld && pick >= 1 && sword >= 1) {
    const item = pick >= 2 && (inv.iron_ingot || 0) >= 1 ? 'iron_spear' : 'stone_spear'
    add('try_spear', v.trySpear.again ? 'your spear is gone: make another to keep practising' : 'something new: make a spear and see how it handles (hardly anyone uses one, and you are curious)', 'obtainItem', { itemName: item, count: 1 })
  }
  // Living with others: moving in, chests with signs for what it can spare, material for a shared base.
  require('./household').options(v, add)
  // A base once the basics are covered (not when it lives with someone or the group builds one together).
  if (tier >= 1 && !v.homeKnown && !v.household?.joined && pick >= 1 && sword >= 1) add('base', 'a home base to come back to', 'planBuilding', { purpose: 'house', concept: 'small cozy wooden house', size: 'small' })

  // ---- 3. Its current goal, if the step names something to get ---------------------------------------------------
  if (v.goalItem?.item) add('goal', `your current step: ${v.goalItem.count} ${v.goalItem.item.replace(/_/g, ' ')}`, 'obtainItem', { itemName: v.goalItem.item, count: v.goalItem.count })

  // Urgent first (in order found), then the rest in order; never more than 5.
  return [...out.filter((o) => o.urgent), ...out.filter((o) => !o.urgent)].slice(0, 5)
}

function rawToCooked (inv) {
  const raw = Object.keys(inv).find((n) => RAW.test(n) && inv[n] > 0) || 'beef'
  return raw === 'potato' ? 'baked_potato' : `cooked_${raw}`
}

/** The menu for the prompt: one line each, numbered. */
function describe (opts) {
  return opts.map((o, i) => `${i + 1}. ${o.action.name}(${JSON.stringify(o.action.args)}) — ${o.why}${o.urgent ? ' [urgent]' : ''}`)
}

module.exports = { options, describe }
