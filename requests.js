'use strict'

/**
 * requests.js — turning what people ask into something the bot actually does.
 *
 * Gathering, crafting, giving, coming, following, fighting and protecting already had code behind them (tasks.js).
 * Everything else ("build me a house", "make a wheat farm", "breed the cows", "go to 100 64 -200", "light this place
 * up", "find a village", "put your stuff away", "show me how to make a furnace") became a task with no plan, left to
 * the small model to work out later — and it often didn't. Here each one becomes one of the bot's own actions:
 *
 *   planFor(text, req, ctx)   by rule: { name, args, runs, first?, needs? } or null
 *   pickPrompt(text, tools)   when no rule fits: messages asking the model to pick ONE action with its arguments
 *   checkPick(out, tools)     its answer, validated (a real action it has right now), as a plan, or null
 *
 * A plan runs as the task's step until it has run `runs` times (tasks.onActionResult); `first` runs once before
 * (planBuilding before build), `needs` names a pickaxe to get first (Brain.planStep).
 */

const mining = require('./mining')
const DIRS = ['north', 'south', 'east', 'west']
const GESTURES = { wave: /\bwave\b/, jump: /\bjump\b/, nod: /\bnod\b/, shake_head: /\bshake (your )?head\b/, crouch: /\b(crouch|sneak|twerk|tbag|t-bag)\b/, spin: /\b(spin|dance)\b/, look_around: /\blook around\b/ }
const CROP_WORD = { wheat: 'wheat', carrot: 'carrots', carrots: 'carrots', potato: 'potatoes', potatoes: 'potatoes', beetroot: 'beetroots', beetroots: 'beetroots' }
const ANIMAL = /\b(cows?|sheep|pigs?|chickens?|rabbits?|goats?)\b/

const plan = (name, args = {}, extra = {}) => ({ name, args, runs: 1, ...extra })

/**
 * The way out, the way they came, or a place it knows by name ("get out of the cave", "go back the way you came",
 * "take me home", "go back to the village"): walked, or led there when they want to come along. A plan or null.
 */
function wayFor (text, ctx = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[^a-z0-9_\- ]/g, ' ').replace(/\s+/g, ' ')} `
  const led = /\b(take|lead|guide|bring|show|walk|get) (me|us)\b|\b(lead|show) the way\b/.test(t) && ctx.speaker
  const goTo = (place) => (led ? plan('guidePlayer', { playerName: ctx.speaker, place }) : plan('goBackTo', { place }, { runs: 4 }))
  if (/\b(way|get|take|lead|bring|guide|show|go|head|come|climb)\b.*\b(out of ((this|the) (cave|mine|hole|tunnel|place|ravine|shaft|pit|dungeon|mineshaft))|the way out|(back )?to the surface|back (up|out)( top)?|outside)\b/.test(t) && !/\b(bed|boat|water|bath)\b/.test(t)) return goTo('surface')
  // "Get out of here" sends it away; "get us out of here" wants a guide.
  if (led && /\bout of (here|there)\b/.test(t)) return goTo('surface')
  if (/\b(back the way (we|you|i) came|retrace (your|our) (steps|path)|(go|head|walk|take (me|us)) back (to )?where (we|you|i) (were|was|came from)|go back where you (were|came from))\b/.test(t)) return goTo('back')
  if (/\b(go|head|come|run|get|take me|take us) (back )?home\b|\bback to (your |the |our )?(base|home)\b/.test(t) && ctx.home) return goTo('home')
  const named = t.match(/\b(?:go|head|walk|run|travel|get|lead (?:me|us)|take (?:me|us)|bring (?:me|us)|guide (?:me|us))(?: back)?(?: over)? to ((?:[a-z0-9_\-]+ ?){1,5}?)(?: (?:please|pls|now|again|for me|and wait.*))? $/)
  if (named && !/^((your|the|my) )?(bed|sleep|nether|end)$/.test(named[1].trim()) && ctx.knows?.(named[1].trim())) return goTo(named[1].trim())
  return null
}

// "Go back home", "can you take me to the surface": said to the bot, not about someone ("im gonna go home now").
const ORDER = /^(?:(?:hey|yo|ok|okay|oi|pls|please|now|and|so|just|alright|bro|dude|man)[ ,]+)*(?:(?:can|could|would|will|cant) (?:you|u)(?: please| pls| just)? |lets |let us |you (?:should|can|need to|gotta) )?(?:go|get|head|come|walk|run|take|lead|bring|guide|show|retrace|climb)\b/

/** The same as an order said straight to the bot: carried out whatever the model made of the line. */
function wayOrder (text, ctx = {}) {
  const t = String(text || '').toLowerCase().replace(/['’]/g, '').replace(new RegExp(`^\\s*@?${String(ctx.me || '\\0').toLowerCase().replace(/[^a-z0-9_]/g, '.')}[ ,:]*`), '').trim()
  return ORDER.test(t) ? wayFor(t, ctx) : null
}

/**
 * A plan by rule, or null. ctx: { home ({x,y,z}), tools (Set of available action names), speaker (who asked),
 * knows(place name) → whether it remembers a place by that name }.
 */
function planFor (text, req = {}, ctx = {}) {
  const t = ` ${String(text || req.description || '').toLowerCase().replace(/[^a-z0-9_\- ]/g, ' ').replace(/\s+/g, ' ')} `
  const has = (name) => !ctx.tools || ctx.tools.has(name)
  const pick = (...plans) => plans.find((p) => p && has(p.name) && (!p.first || has(p.first.name))) || null

  // Travelling by boat or on horseback: "sail to the village", "take the boat home", "ride over to me" (riding.js).
  const xyz = t.match(/(-?\d{1,7})[ ,]+(-?\d{1,3})[ ,]+(-?\d{1,7})/)
  const by = /\b(boat|sail|row|raft)\b/.test(t) ? 'boat' : /\b(horse|horseback|donkey|mule|camel)\b/.test(t) ? 'horse' : ''
  if ((by || /\bride\b/.test(t)) && /\b(ride|sail|row|take|go|come|travel|head|cross)\b/.test(t) && !/\b(tame|get (in|on|off|out)|hop (in|on|off|out)|dismount)\b/.test(t)) {
    const extra = by ? { by } : {}
    const two = t.match(/ (-?\d{1,7})[ ,]+(-?\d{1,7}) $/)
    const dest = t.match(/\b(?:to|toward|towards|across to)\b (?:the |your |my |a |an )?([a-z][a-z0-9 \-]*?)(?: by (?:boat|horse))? $/)
    if (xyz) return pick(plan('rideTo', { x: +xyz[1], z: +xyz[3], ...extra }))
    if (two) return pick(plan('rideTo', { x: +two[1], z: +two[2], ...extra }))
    if (/\b(to|toward|towards) (me|us|here)\b|\bcome\b/.test(t) && ctx.speaker) return pick(plan('rideTo', { playerName: ctx.speaker, ...extra }))
    if (/\bhome\b/.test(t)) return pick(plan('rideTo', { place: 'home', ...extra }))
    if (dest && !/^(boat|horse|it)$/.test(dest[1].trim())) return pick(plan('rideTo', { place: dest[1].trim(), ...extra }))
  }

  // Coordinates: "go to 120 64 -30", "come to -5 70 200".
  if (xyz && /\b(go|come|walk|head|meet|travel|get)\b/.test(t)) return pick(plan('moveToBlock', { x: +xyz[1], y: +xyz[2], z: +xyz[3], range: 2 }))
  const way = wayFor(text || req.description, ctx)
  if (way) return pick(way)

  // Building: a plan, then the build itself a few dozen blocks at a time.
  const build = t.match(/\b(build|make|construct|set up)\b.*?\b(house|home|base|hut|cabin|shelter|tower|lookout|storage|workshop|shed|cottage|castle)\b/)
  if (build) {
    const word = build[2]
    const purpose = /tower|lookout/.test(word) ? 'lookout' : /storage|shed/.test(word) ? 'storage' : /workshop/.test(word) ? 'workshop' : /hut/.test(word) ? 'hut' : /shelter/.test(word) ? 'shelter' : 'house'
    const size = /\b(big|large|huge|massive)\b/.test(t) ? 'large' : /\b(small|tiny|little|quick)\b/.test(t) ? 'small' : 'medium'
    return pick(plan('build', { maxBlocks: 40 }, { runs: 30, first: { name: 'planBuilding', args: { purpose, concept: String(text || req.description).slice(0, 120), size } } }))
  }
  if (/\bbridge\b/.test(t)) return pick(plan('bridge', { direction: DIRS.find((d) => t.includes(` ${d} `)) || 'north', length: 12 }))

  // Farming.
  if (/\b(harvest|collect|pick)\b.*\b(crops?|wheat|carrots?|potatoes|beetroots?|field|farm)\b/.test(t)) return pick(plan('harvestCrops', {}))
  if (/\b(farm|plant|grow|field|garden)\b/.test(t) && !ANIMAL.test(t)) {
    const crop = Object.keys(CROP_WORD).find((w) => t.includes(` ${w} `))
    return pick(plan('plantCrops', { crop: CROP_WORD[crop] || 'wheat', size: /\b(big|large)\b/.test(t) ? 18 : 9 }))
  }
  const animal = t.match(ANIMAL)
  if (animal && /\b(breed|farm|more|baby|babies|feed)\b/.test(t)) return pick(plan('breedAnimals', { animal: animal[1].replace(/s$/, '').replace(/^sheep$/, 'sheep') }))

  // Mining trips (stripMine knows the right depth per ore).
  const ore = t.match(/\b(diamonds?|iron|gold|redstone|lapis|copper|coal|emeralds?|ancient debris|debris|netherite|quartz)\b/)
  if (ore && (/\b(mine|mining|dig|strip|branch|tunnel|find|look for|search)\b/.test(t) || (/debris|netherite/.test(ore[1]) && /\bget\b/.test(t)))) return pick(plan('stripMine', { ore: /debris|netherite/.test(ore[1]) ? 'debris' : ore[1].replace(/s$/, ''), minutes: 4, ...mining.fromText(t) }, { runs: 2 }))
  // A way of digging named without an ore ("dig a spiral staircase down", "do a 2x1 shaft", "branch mine"): mining.js.
  const how = mining.fromText(t)
  if ((how.way || (how.layout && how.layout !== 'tunnel') || /strip ?min/.test(t)) && /\b(dig|mine|mining|make|do|go|start)\b/.test(t)) return pick(plan('stripMine', { ore: 'iron', minutes: 4, ...how }, { runs: 2 }))

  // The End: the stronghold, its portal, the dragon (ender.js). Before "find ..." and the nether portal rules.
  if (/\b(kill|fight|beat|slay|defeat|take on|do)\b.*\bdragon\b/.test(t)) return pick(plan('fightDragon', {}, { runs: 10 }))
  if (/\b(open|activate|light|fill|finish|complete)\b.*\bend portal\b|\bput\b.*\beyes?\b.*\b(frame|portal)/.test(t)) return pick(plan('activateEndPortal', {}))
  if (/\b(go|come|head|jump|get|step) (in|into|through|to)\b.*\b(end portal|the end)\b|\b(leave|get out of) the end\b|\benter the end\b/.test(t)) return pick(plan('enterEndPortal', {}))
  if (/\b(stronghold|end portal)\b/.test(t) && /\b(find|look for|search|locate|go|lead|take|follow|throw)\b/.test(t)) return pick(plan('findStronghold', {}, { runs: 12 }))

  // Looking for something: explore (the seek routine keeps at it once a decision names the target).
  if (/\b(find|look for|search for|locate|scout|explore)\b/.test(t)) return pick(plan('explore', { distance: 64, ...(DIRS.find((d) => t.includes(` ${d} `)) ? { direction: DIRS.find((d) => t.includes(` ${d} `)) } : {}) }, { runs: 4 }))

  // Leading someone somewhere, being shown something, pets, potions, the anvil, the Nether.
  const lead = t.match(/\b(?:take|lead|bring|guide|walk) (?:me|us) (?:back )?to (?:the |your |a |an |some )?([a-z0-9 \-]+?) $|\bshow (?:me|us) (?:the way |where )(?:to )?(?:the |your |a |an |some )?([a-z0-9 \-]+?)(?: is| are)? $/)
  if (lead && ctx.speaker) return pick(plan('guidePlayer', { playerName: ctx.speaker, place: (lead[1] || lead[2]).trim() }))
  if (/\b(watch (me|this|what i)|let me show you|look at (this|what i|how i)|i'?ll show you)\b/.test(t) && ctx.speaker) return pick(plan('followPlayer', { playerName: ctx.speaker, durationSeconds: 60 }, { runs: 2, study: ctx.speaker }))
  const tame = t.match(/\btame\b (?:that |the |this |a |an |me a |us a )?([a-z]+)/)
  if (tame) return pick(plan('tameAnimal', { animal: tame[1] }))
  if (/\b(get|hop|jump|climb) (in|on|into|onto)\b.*\b(boat|minecart|cart|horse|pig|camel)\b/.test(t)) return pick(plan('mountUp', { target: t.match(/\b(boat|minecart|horse|pig|camel)\b/)?.[1] || '' }))
  if (/\b(dismount|hop (off|out)|get (off|out)(?! of (here|there|the way|my|our|this|the (?!boat|horse|cart|minecart|saddle))))\b/.test(t)) return pick(plan('dismount', {}))
  const brew = t.match(/\b(?:brew|make)\b.*?\b(?:potions? of |a |some )?(healing|swiftness|speed|strength|fire resistance|regeneration|regen|night vision|water breathing|leaping|slow falling|poison|weakness)\b/)
  if (brew && /\b(brew|potion)/.test(t)) return pick(plan('brewPotion', { effect: brew[1].replace(/ /g, '_'), ...(/\bsplash\b/.test(t) ? { modifier: 'splash' } : {}) }))
  const fix = t.match(/\b(?:repair|fix|mend)\b (?:your |my |the |that )?([a-z_ ]+?) $/)
  if (fix) return pick(plan('useAnvil', { itemName: fix[1].trim().replace(/\s+/g, '_') }))
  if (/\b(build|make|light)\b.*\b(nether )?portal\b/.test(t)) return pick(plan('buildNetherPortal', {}))
  if (/\b(go|come|head|jump) (in|into|through|to)\b.*\b(portal|nether)\b|\b(leave|get out of) the nether\b/.test(t)) return pick(plan('enterPortal', {}))

  // Villagers and the enchanting table.
  const buy = t.match(/\b(?:buy|get|trade for)\b (?:me )?(?:some |an? |\d+ )?([a-z_ ]+?) (?:from|off|with) (?:the |a |that )?(?:villager|trader|librarian|farmer|cleric)/)
  if (buy) return pick(plan('tradeWithVillager', { want: buy[1].trim().replace(/\s+/g, '_') }))
  if (/\bsell\b.*\b(villager|trader|farmer)\b|\bget (some )?emeralds\b.*\b(villager|trad)/.test(t)) return pick(plan('tradeWithVillager', { want: 'emerald', count: 8 }))
  if (/\b(villager|trader)s?\b/.test(t) && /\b(trade|trades|trading|sell|sells|offer|offers|have|has|check)\b/.test(t)) return pick(plan('tradeWithVillager', { want: 'list' }))
  const ench = t.match(/\benchant\b (?:your |my |the |an? )?([a-z_ ]+?) $/)
  if (ench) return pick(plan('enchantItem', { itemName: ench[1].trim().replace(/\s+/g, '_') }))

  // Small things.
  if (/\b(light|torch|torches)\b.*\b(up|here|area|place|cave|room|this)\b|\bplace (a )?torch/.test(t)) return pick(plan('placeTorch', {}, { runs: 3 }))
  if (/\b(sleep|go to bed|skip the night)\b/.test(t)) return pick(plan('sleepInBed', {}))
  if (/\b(store|stash|empty your|dump your|unload)\b|\bput (your |the |all |my )?(stuff|things|items|loot|it all|everything)? ?away\b/.test(t)) return pick(plan('storeItems', { itemNames: 'all' }))
  if (/\b(eat|have some food|grab a bite)\b/.test(t)) return pick(plan('eatFood', {}))
  if (/\bfish(ing)?\b/.test(t)) return pick(plan('fish', { seconds: 60 }))
  if (/\b(organi[sz]e|sort|tidy)\b.*\b(inventory|hotbar|stuff)\b/.test(t)) return pick(plan('organizeHotbar', {}))
  if (/\b(read|check)\b.*\bsigns?\b/.test(t)) return pick(plan('readSigns', {}))
  if (/\b(dig in|hide for the night|make a shelter|shelter)\b/.test(t)) return pick(plan('shelter', {}))
  if (/\b(pillar|tower) up\b|\bgo up\b/.test(t)) return pick(plan('pillarUp', { height: 4 }))
  if (/\b(get|climb) out\b(?! of (here|there|the way|my|our|the (house|base|farm|road)))/.test(t)) return pick(plan('climbOut', {}))
  if (/\b(show|teach|explain)\b.*\b(how|me)\b/.test(t)) return pick(plan('explainAndShow', { topic: String(text || req.description).slice(0, 120) }))
  if (/\b(parkour|jump around)\b/.test(t)) return pick(plan('parkour', { seconds: 20 }))
  const drop = t.match(/\b(drop|throw( away| out)?|toss|get rid of)\b ([a-z_ ]+?)(?: on the ground| away)? $/)
  if (drop && !/\bme\b/.test(t)) return pick(plan('dropItems', { itemNames: drop[3].trim().replace(/\b(your|the|all|some)\b/g, '').trim().replace(/\s+/g, '_') || 'junk' }))
  for (const [gesture, re] of Object.entries(GESTURES)) if (re.test(t)) return pick(plan('emote', { gesture }))
  return null
}

/** Messages for the model to pick one action for a request no rule covered. tools: [{ name, params, short }] */
function pickPrompt (text, tools) {
  const list = tools.map((a) => `${a.name}(${Object.keys(a.params || {}).join(', ')}) — ${a.short}`).join('\n')
  return [
    { role: 'system', content: 'You control a Minecraft player. A player asked for something. Pick the ONE action below that does it (with its arguments filled in from the request), or null if none of them can. Respond with ONLY JSON: {"action": {"name": "...", "args": {...}}, "runs": 1-10} or {"action": null}' },
    { role: 'user', content: `Request: "${String(text).slice(0, 200)}"\n\nActions:\n${list}` }
  ]
}

/** The model's pick as a plan, if it names an action it has (and isn't just standing around or talking). */
function checkPick (out, toolNames) {
  const a = out?.action
  if (!a || typeof a !== 'object' || !a.name) return null
  const name = String(a.name)
  if (!toolNames.includes(name) || /^(wait|chatMessage|knowledge)$/.test(name)) return null
  const args = a.args && typeof a.args === 'object' && !Array.isArray(a.args) ? a.args : {}
  return { name, args, runs: Math.max(1, Math.min(10, Number(out.runs) || 1)) }
}

const GENERIC_ITEM = /^(food|wood|logs?|planks?|stone|cobble(stone)?|iron|gold|diamonds?|coal|torch(es)?|wool|seeds|arrows?|sticks?|dirt|sand|glass|bread|meat)$/

/**
 * What a request is missing before it can be done, so it can ask like a person would ("what do you need?"):
 *   'item'   get / craft / give with nothing named ("can you get me some stuff");
 *   'target' fight or protect with nobody named;
 *   'what'   build with nothing to build ("build something for me").
 * namesItem(text) says whether the text names a real item. Returns null when nothing is missing.
 */
function missing (req = {}, text = '', namesItem = () => false) {
  const t = String(text || req.description || '').toLowerCase()
  const item = String(req.item || '').toLowerCase().replace(/\s+/g, '_')
  const named = (item && (namesItem(item.replace(/_/g, ' ')) || GENERIC_ITEM.test(item))) || namesItem(t) || t.split(/[^a-z]+/).some((w) => GENERIC_ITEM.test(w))
  if (['gather', 'craft', 'give_item'].includes(req.kind) && !named) return 'item'
  if (req.kind === 'attack' && !String(req.target || '').trim() && !/\b(it|him|her|them|that|those|these|this|the \w+|zombies?|skeletons?|creepers?|spiders?|mobs?|monsters?)\b/.test(t)) return 'target'
  if (req.kind === 'build' && !/\b(house|home|base|hut|cabin|shelter|tower|lookout|storage|workshop|shed|cottage|castle|bridge|wall|farm|field|garden|road|path|stairs?|staircase|fence|pen|barn|dock|room|roof|floor|door|statue|portal)\b/.test(t)) return 'what'
  return null
}

const QUESTION = {
  item: { ask: 'what exactly they need (which item, how many)', fallback: ['what do you need?', 'which item?', 'get you what exactly'] },
  target: { ask: 'who or what they mean', fallback: ['who?', 'which one?'] },
  what: { ask: 'what they want built (and roughly where)', fallback: ['build what?', 'what do you want built?'] }
}

/**
 * Their answer to its question, merged into the request it was waiting on.
 * pending: { req, missing, message }; findItem(text) → an item name or null; players: names online.
 * Returns { cancel: true }, { req, message } to carry on with, or null when the answer doesn't say.
 */
function fillIn (pending, answer, { findItem = () => null, players = [] } = {}) {
  const a = String(answer || '').toLowerCase()
  if (/\b(never ?mind|nvm|forget it|nothing|no(thing)? worries|doesn'?t matter|dw|leave it|cancel)\b/.test(a)) return { cancel: true }
  const req = { ...pending.req }
  const message = `${pending.message} (${String(answer).trim()})`
  if (pending.missing === 'item') {
    const word = a.split(/[^a-z_]+/).find((w) => GENERIC_ITEM.test(w))
    const item = findItem(a) || (word ? word.replace(/^logs?$/, 'oak_log').replace(/^wood$/, 'oak_log').replace(/s$/, '') : null)
    if (!item) return null
    const n = a.match(/\b(\d{1,3})\b/)
    const stack = /\b(a |one )?stack\b/.test(a)
    return { req: { ...req, item, count: n ? Number(n[1]) : stack ? 64 : /\b(some|few|couple|bunch)\b/.test(a) ? 8 : req.count || 1, description: `${req.description} (${item.replace(/_/g, ' ')})`.slice(0, 160) }, message }
  }
  if (pending.missing === 'target') {
    const player = players.find((p) => a.includes(p.toLowerCase()))
    const mob = a.match(/\b(zombies?|skeletons?|creepers?|spiders?|endermen|enderman|witch(es)?|pillagers?|phantoms?|slimes?|drowned|cows?|pigs?|sheep|chickens?)\b/)
    const target = player || (mob ? mob[1].replace(/s$/, '').replace(/^endermen$/, 'enderman') : null)
    return target ? { req: { ...req, target, description: `${req.description} (${target})`.slice(0, 160) }, message } : null
  }
  if (pending.missing === 'what') return a.trim().length >= 3 ? { req: { ...req, description: `${req.description}: ${String(answer).trim()}`.slice(0, 160) }, message: `build ${String(answer).trim()}` } : null
  return null
}

const ASKING = /^(?:(?:and|so|but|ok|hey|yo|oh|wait|hm+|also|bro|um+)\b[ ,]*)*(?:where|what|who|whose|when|why|how|which|is|are|was|were|did|does|has|had|do (?:you|we|they)|have (?:you|we|they)|got any|any)\b/
const WANTS = /\b(?:can|could|will|would|wanna|want to|please|(?:can|could|may) i (?:have|get|borrow|take|use)|i (?:need|want)|give|bring|get me|grab|hand|lend|spare|show|teach|help|take me|lead|for me|with me|to me|come|follow|let us|how about|what about|why do not (?:you|we)|what if)\b/

/**
 * Is this only a question ("where is your furnace", "got any iron", "what did you dig")? A small model likes to call
 * those requests: then a good answer is thrown away and a task called "other" is made. Reads slang.plain text.
 */
function isQuestion (text) {
  const t = String(text || '').toLowerCase().replace(/['’]/g, '').trim()
  return ASKING.test(t) && !WANTS.test(t)
}

// ---- plain orders --------------------------------------------------------------------------------------------------
// "thanks, follow me", "can you get me some wood", "come here pls". A small model read the first one as "get wood",
// because that was what the talk had been about a minute earlier. When the whole line is an order there is nothing to
// interpret; anything with a word more than that stays the model's to read.
const LEAD = /^(?:(?:hey|yo|hi|hello|oi|ok|okay|alright|thanks|thank you|ty|cool|nice|great|perfect|good|yes|yeah|sure|please|now|and|then|so|well|just|bro|dude|man|buddy|also|oh|wait|actually)\b[ ,.!]*)+/
const TAIL = /(?:[ ,.!?]*\b(?:please|now|then|real quick|right now|quickly|quick|for me|for us|for a (?:sec|second|bit|minute|min|moment|while)|bro|dude|man|buddy|thanks|thank you|if you can|when you can|when you have time|if you do not mind|again|too|instead)\b)*[ .!?]*$/
const ASK = /^(?:(?:can|could|would|will) you (?:please |just |maybe )?|i (?:need|want) you to |(?:do you )?mind |go and |go |please )/
const COUNTS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 }
const QTY = '(?:(?<stack>(?:a |one )?(?:full )?stack of)|(?<n>\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten)|(?<some>some more|some|more|a few|few|a couple(?: of)?|a bunch of|a lot of|lots of|any|your|the))'
const HANDING = new RegExp(`^(?<verb>give|hand|toss|throw|pass|lend|spare|get|grab|fetch|bring|find)(?: me| us)(?: ${QTY})? (?<thing>[a-z ]{3,40})$`)
const GETTING = new RegExp(`^(?<verb>get|grab|fetch|find|gather|collect|chop|cut|mine|harvest)(?: down)?(?: ${QTY})? (?<thing>[a-z ]{3,40})$`)

/** How many "some" is. */
function someOf (item) {
  if (/_log$/.test(item)) return 8
  if (/_planks$|cobble|stone$|^dirt$|^sand$|gravel|torch|arrow|_wool$|glass/.test(item)) return 16
  if (/_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|bed|boat|bucket)$|^(bucket|shield|bow|crossbow|crafting_table|furnace|chest|shears|flint_and_steel|fishing_rod)$/.test(item)) return 1
  return /ingot|^raw_|diamond|emerald|obsidian|ender_pearl|golden_apple/.test(item) ? 3 : 5
}

// What people call things, where it isn't the item's own name.
const CALLED = { wood: 'oak_log', log: 'oak_log', plank: 'oak_planks', stone: 'cobblestone', cobble: 'cobblestone', iron: 'iron_ingot', gold: 'gold_ingot', copper: 'copper_ingot', wool: 'white_wool', bed: 'white_bed', boat: 'oak_boat', sapling: 'oak_sapling', seed: 'wheat_seeds', meat: 'cooked_beef', redstone: 'redstone', lapis: 'lapis_lazuli', netherite: 'netherite_ingot' }

/** The item a phrase names, when the phrase is nothing more than that ("oak planks", "torches"), or null. */
function thingNamed (phrase, registry) {
  const items = registry?.itemsByName || {}
  const p = String(phrase || '').toLowerCase().trim().replace(/[ -]+/g, '_')
  for (const w of [p, p.replace(/s$/, ''), p.replace(/es$/, ''), p.replace(/ves$/, 'f'), `${p}s`]) {
    if (CALLED[w] && items[CALLED[w]]) return CALLED[w]
    if (items[w]) return w
  }
  return null
}

/**
 * A line that is nothing but an order: { kind, description, item, count, target, effort, risk, handing } or null.
 * text is slang.plain text. names: what the bot is called; findItem(phrase) → an item name when the phrase is exactly
 * a thing ("oak planks"), else null.
 */
function clearOrder (text, { names = [], findItem = () => null } = {}) {
  let t = String(text || '').toLowerCase().replace(/['’]/g, '').replace(/\s+/g, ' ').trim()
  for (const n of names.filter(Boolean)) t = t.replace(new RegExp(`(?:^|[ ,]+)@?${String(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[ ,.!?])[ ,]*`, 'g'), ' ').trim()
  if (!t || t.split(' ').length > 14 || /\b(?:do not|not|never|stop|no|did|was|if i|when i|or)\b/.test(t)) return null
  t = t.replace(LEAD, '').replace(TAIL, '')
  for (let i = 0; i < 2; i++) t = t.replace(ASK, '')
  t = t.replace(LEAD, '').trim()
  const order = (kind, description, more = {}) => ({ kind, description, item: '', count: 0, target: '', effort: 'small', risk: 'none', ...more })
  if (/^(?:follow|come with|walk with|stick with|stay with|tag along with|following) (?:me|us)$|^(?:come|tag) along$/.test(t)) return order('follow', 'follow you')
  if (/^(?:come|get|walk|run|head|coming)(?: right)?(?: back)?(?: on)?(?: over)?(?: right)? (?:here|to me|to us|to where i am)$|^come(?: on)? over$|^come$/.test(t)) return order('come', 'come over to them')
  t = t.replace(/^(?:(?:can|could|may) i (?:please )?(?:have|get|borrow)|i (?:need|want|would like)) (?!you\b|to\b)/, 'give me ')
  // An invitation to do something together: going along is the answer, not going off alone.
  const joint = t.match(/^(?:(?:do )?you want to |want to |lets? |let us |should we |shall we |how about we |we should )?(?:go |come )?(mining|caving|exploring|fishing|hunting|adventuring|on an adventure)(?: (?:with (?:me|us)|together))$/)
  if (joint) return order('follow', `go ${joint[1]} with them`, { effort: 'medium', risk: 'low', together: joint[1] })
  const m = t.match(HANDING) || t.match(GETTING)
  if (!m) return null
  const g = m.groups
  const item = findItem(g.thing.trim())
  if (!item) return null
  const count = g.stack ? 64 : g.n ? Number(g.n) || COUNTS[g.n] || 1 : someOf(item)
  // "a wood", "a dirt" is a slip for "some".
  const n = /^an?$/.test(g.n || '') && /_log$|^dirt$|^sand$|cobblestone/.test(item) ? someOf(item) : count
  return order(/^(?:give|hand|toss|throw|pass|lend|spare)$/.test(g.verb) ? 'give_item' : 'gather', `get ${n} ${item.replace(/_/g, ' ')}${/ (?:me|us)\b/.test(m[0]) ? ' for them' : ''}`, { item, count: n, handing: / (?:me|us)\b/.test(m[0]) })
}

module.exports = { clearOrder, thingNamed, isQuestion, planFor, wayFor, wayOrder, pickPrompt, checkPick, missing, fillIn, QUESTION }
