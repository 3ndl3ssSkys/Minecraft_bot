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

const DIRS = ['north', 'south', 'east', 'west']
const GESTURES = { wave: /\bwave\b/, jump: /\bjump\b/, nod: /\bnod\b/, shake_head: /\bshake (your )?head\b/, crouch: /\b(crouch|sneak|twerk|tbag|t-bag)\b/, spin: /\b(spin|dance)\b/, look_around: /\blook around\b/ }
const CROP_WORD = { wheat: 'wheat', carrot: 'carrots', carrots: 'carrots', potato: 'potatoes', potatoes: 'potatoes', beetroot: 'beetroots', beetroots: 'beetroots' }
const ANIMAL = /\b(cows?|sheep|pigs?|chickens?|rabbits?|goats?)\b/

const plan = (name, args = {}, extra = {}) => ({ name, args, runs: 1, ...extra })

/**
 * A plan by rule, or null. ctx: { home ({x,y,z}) , coordsKnown, tools (Set of available action names) }.
 */
function planFor (text, req = {}, ctx = {}) {
  const t = ` ${String(text || req.description || '').toLowerCase().replace(/[^a-z0-9_\- ]/g, ' ').replace(/\s+/g, ' ')} `
  const has = (name) => !ctx.tools || ctx.tools.has(name)
  const pick = (...plans) => plans.find((p) => p && has(p.name) && (!p.first || has(p.first.name))) || null

  // Coordinates: "go to 120 64 -30", "come to -5 70 200".
  const xyz = t.match(/(-?\d{1,7})[ ,]+(-?\d{1,3})[ ,]+(-?\d{1,7})/)
  if (xyz && /\b(go|come|walk|head|meet|travel|get)\b/.test(t)) return pick(plan('moveToBlock', { x: +xyz[1], y: +xyz[2], z: +xyz[3], range: 2 }))
  if (/\b(go|head|come|run|get) (back )?home\b|\bback to (your |the )?(base|home)\b/.test(t) && ctx.home) return pick(plan('moveToBlock', { ...ctx.home, range: 3 }))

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
  const ore = t.match(/\b(diamonds?|iron|gold|redstone|lapis|copper|coal|emeralds?)\b/)
  if (ore && /\b(mine|mining|dig|strip|branch|tunnel|find|look for|search)\b/.test(t)) return pick(plan('stripMine', { ore: ore[1].replace(/s$/, ''), minutes: 4 }, { runs: 2 }))

  // Looking for something: explore (the seek routine keeps at it once a decision names the target).
  if (/\b(find|look for|search for|locate|scout|explore)\b/.test(t)) return pick(plan('explore', { distance: 64, ...(DIRS.find((d) => t.includes(` ${d} `)) ? { direction: DIRS.find((d) => t.includes(` ${d} `)) } : {}) }, { runs: 4 }))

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
  if (/\b(get|climb) out\b/.test(t)) return pick(plan('climbOut', {}))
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

module.exports = { planFor, pickPrompt, checkPick }
