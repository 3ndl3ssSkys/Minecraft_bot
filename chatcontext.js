'use strict'

/**
 * chatcontext.js — the facts a reply can draw on, so answers come from what's true rather than made up.
 *
 * A player asks "where's your base?", "got any iron?", "what are you up to?", "how do you make a beacon?", "can you
 * fly?", "what's that I'm holding?". A small model with only a one-line status answers those badly or invents things.
 * So each reply gets a short facts sheet (factsBlock) and the Minecraft knowledge for whatever the message names
 * (topicLines): every item, block or creature mentioned, looked up in the game's data and the bot's own notes.
 */

const knowledge = require('./knowledge')
const itemsense = require('./itemsense')

/** Item, block or creature names in a message ("iron pickaxe", "creepers", "a crafting table"), most specific first. */
function mentioned (registry, text, max = 3) {
  const w = String(text || '').toLowerCase().replace(/[^a-z0-9_ ]/g, ' ').split(/\s+/).filter(Boolean)
  const sing = (x) => x.replace(/ies$/, 'y').replace(/(ches|shes|xes)$/, (m) => m.slice(0, -2)).replace(/([^s])s$/, '$1')
  const found = []
  const used = new Set()
  for (let n = 3; n >= 1; n--) {
    for (let i = 0; i + n <= w.length; i++) {
      if ([...Array(n).keys()].some((k) => used.has(i + k))) continue
      const parts = w.slice(i, i + n)
      if (n === 1 && parts[0].length < 3) continue
      for (const cand of [parts.join('_'), [...parts.slice(0, -1), sing(parts.at(-1))].join('_')]) {
        const kind = registry.itemsByName[cand] || registry.blocksByName[cand] ? 'thing' : registry.entitiesByName?.[cand] ? 'mob' : null
        if (kind && !found.some((f) => f.name === cand)) {
          found.push({ name: cand, kind })
          for (let k = 0; k < n; k++) used.add(i + k)
          break
        }
      }
    }
  }
  return found.filter((f) => !/^(air|stone|dirt|grass|water|block|item|player)$/.test(f.name)).slice(0, max)
}

/**
 * What it knows about the things the message names, and know-how that fits: tier-gated, like the rest of its knowledge.
 * opts: { tier, known, learnedItems }
 */
function topicLines (registry, text, opts = {}) {
  const out = []
  for (const m of mentioned(registry, text)) {
    if (m.kind === 'mob') {
      const fact = itemsense.mobFact(registry, m.name, opts.tier ?? 7)
      if (fact) out.push(fact)
      continue
    }
    const d = knowledge.describeItem(registry, m.name, opts)
    if (d) out.push(d.length > 320 ? `${d.slice(0, 317)}...` : d)
  }
  for (const f of knowledge.relevantFacts(text, 2, opts)) if (!out.includes(f)) out.push(f)
  return out.slice(0, 4)
}

/** What it can do, in a player's words, from the actions it has right now. */
const ABILITY = [
  [['mineBlock', 'stripMine'], 'mine (and go strip mining for ores)'], [['craftItem', 'obtainItem'], 'craft and get almost any item'],
  [['smeltItem'], 'smelt and cook'], [['planBuilding', 'build'], 'build houses and bases'], [['plantCrops', 'harvestCrops'], 'farm crops'],
  [['breedAnimals'], 'breed animals'], [['attackTarget'], 'fight'], [['followPlayer', 'moveToPlayer'], 'come over and follow people'],
  [['giveItem'], 'give items'], [['storeItems', 'takeItems'], 'use chests'], [['setUpChest'], 'put out chests with signs for others to take or borrow from'],
  [['trackPlayer'], 'track someone down'], [['fish'], 'fish'], [['sleepInBed'], 'sleep in a bed'],
  [['bridge', 'pillarUp'], 'bridge and pillar up'], [['explainAndShow'], 'show people how to do things'], [['parkour'], 'parkour'],
  [['explore'], 'explore'], [['buildCircuit'], 'build redstone circuits'], [['research'], 'look things up online']
]
function abilities (toolNames) {
  const has = new Set(toolNames || [])
  return ABILITY.filter(([acts]) => acts.some((a) => has.has(a))).map(([, words]) => words)
}

/**
 * The facts sheet for a reply. view: {
 *   where: { dim, biome, coords?, layout }, time: { phase, day, raining }, health, food,
 *   speaker: { name, distance?, direction?, visible, holding?, activity? }, others: [{ name, activity }],
 *   inventory: { name: count }, equipment: { hand, head, ... }, doing: { action?, goal?, step?, task?, queued[], job? },
 *   places: [lines (recall.forChat)], tools: [action names], recent: ["mined 4 oak_log (need wood for tools)", ...]
 * }
 */
function factsBlock (v = {}) {
  const lines = []
  const w = v.where || {}
  lines.push(`Where you are: ${w.dim || 'overworld'}${w.biome ? `, ${w.biome.replace(/_/g, ' ')}` : ''}${w.coords ? `, at ${w.coords.x} ${w.coords.y} ${w.coords.z}` : ' (you don\'t know your coordinates)'}${w.layout ? `; ${w.layout}` : ''}.`)
  if (v.time) lines.push(`Time: ${v.time.phase}${Number.isFinite(v.time.day) ? ` (day ${v.time.day + 1} of this world)` : ''}${v.time.raining ? ', raining' : ''}. Your health ${Math.round(v.health ?? 20)}/20, food ${v.food ?? 20}/20.`)
  if (v.things?.length) lines.push(`What they ask about: ${v.things.join('. ')}.`)
  if (v.places?.length) lines.push(`What you remember that fits: ${v.places.slice(0, 5).join('; ')}.`)
  if (v.reading?.length) lines.push(`What you make of where you are: ${v.reading.slice(0, 4).join('; ')}.`)
  if (v.thoughts?.length) lines.push(`On your mind just now: ${v.thoughts.slice(-3).join(' ')}`)
  const sp = v.speaker
  if (sp) {
    const where = sp.distance !== undefined ? `${Math.round(sp.distance)} blocks ${sp.direction || 'away'}${sp.visible === false ? ', out of sight' : ''}` : 'not nearby (you can\'t see them)'
    lines.push(`${sp.name}: ${where}${sp.holding && !/holding/.test(sp.activity || '') ? `, holding ${sp.holding.replace(/_/g, ' ')}` : ''}${sp.activity ? `, ${sp.activity}` : ''}.`)
  }
  for (const o of (v.others || []).slice(0, 3)) if (o.activity) lines.push(`${o.name} is ${o.activity}.`)
  const inv = Object.entries(v.inventory || {}).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([n, c]) => `${c} ${n.replace(/_/g, ' ')}`)
  lines.push(`You carry: ${inv.join(', ') || 'nothing'}.`)
  const eq = v.equipment || {}
  const worn = ['head', 'torso', 'legs', 'feet'].map((k) => eq[k]).filter(Boolean)
  if (eq.hand || worn.length) lines.push(`In hand: ${eq.hand || 'nothing'}${worn.length ? `; wearing ${worn.join(', ')}` : ''}.`)
  const d = v.doing || {}
  const doing = [d.action ? `right now: ${d.action}` : null, d.task ? `for ${d.task}` : null, d.job ? d.job : null, d.goal ? `goal: ${d.goal}${d.step ? ` (now: ${d.step})` : ''}` : null, d.queued?.length ? `later: ${d.queued.join('; ')}` : null].filter(Boolean)
  lines.push(`What you're doing: ${doing.join('; ') || 'nothing in particular'}.`)
  for (const n of v.notes || []) lines.push(`About you lately: ${n}`)
  if (v.lastTalk) lines.push(`Last time you two talked (${v.lastTalk.when}): ${v.lastTalk.summary}${v.lastTalk.open ? ` Still open: ${v.lastTalk.open}` : ''}`)
  if (v.directions?.length) lines.push(`Directions they asked about: ${v.directions.join('; ')}.`)
  if (v.recent?.length) lines.push(`What you did lately (and why): ${v.recent.slice(-4).join('; ')}.`)
  const can = abilities(v.tools)
  if (can.length) lines.push(`Things you can do: ${can.join(', ')}. You can't fly, teleport, or use commands you aren't allowed.`)
  return lines.join('\n')
}

/**
 * "Where is X?" / "which way to X?" / "how far is X?": directions to the places it knows, from itself and from the
 * person asking (when it can see where they are). places: the mental map; ctx: { me, speakerPos, dim, coords }.
 */
function whereLines (text, places, ctx = {}) {
  const t = String(text || '').toLowerCase()
  if (!places || !/\b(where|wheres|which way|how far|directions?|how do i get|find|seen any|know (of )?any|closest|nearest)\b/.test(t)) return []
  const out = []
  const asked = t.replace(/\b(where|wheres|is|are|the|your|a|an|any|some|which way|how far|to|do|i|get|find|seen|you|have|closest|nearest|know|of|there|around|here|whats|s)\b/g, ' ')
  const tried = new Set()
  for (const chunk of [asked, ...asked.split(/\s+/)]) {
    const place = chunk.trim() && places.resolve(chunk, ctx.me, ctx.dim, { speaker: ctx.speaker })
    if (!place || tried.has(place.label)) continue
    tried.add(place.label)
    const fromMe = places.directions(place, ctx.me, { coords: Boolean(ctx.coords) })
    out.push(`${place.label}: ${fromMe}${/^right here/.test(fromMe) ? '' : ' from you'}${ctx.speakerPos ? `; from where they stand, ${places.directions(place, ctx.speakerPos)}` : ''}`)
    if (out.length >= 2) break
  }
  return out
}

// Loose words for things ("iron", "wood", "food") and the item names they cover.
const MATERIAL = {
  iron: /iron/, gold: /gold/, diamond: /diamond/, diamonds: /diamond/, coal: /coal/, copper: /copper/, redstone: /redstone/, emerald: /emerald/, emeralds: /emerald/,
  lapis: /lapis/, wood: /_log$|_planks$|_wood$/, logs: /_log$/, planks: /_planks$/, stone: /^(stone|cobblestone|cobbled_deepslate)$/, cobble: /^cobblestone$/,
  torches: /^torch$/, obsidian: /obsidian/, netherite: /netherite/, wool: /_wool$/, arrows: /arrow$/, seeds: /_seeds$/
}
/**
 * What it has of the things a message names, said outright: on it, in its chests, standing somewhere. Asked "where did
 * you put your crafting table?" with the table in its pockets, a small model otherwise takes the nearest place in its
 * facts. view: { inventory, stored, placed: [{ name, mine, where, distance }] }. → [{ name, carried, stored, standing, line }]
 */
function thingFacts (registry, text, view = {}) {
  const inv = view.inventory || {}
  const stored = view.stored || {}
  const sum = (o, re) => Object.entries(o).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + c, 0)
  const named = (o, re) => Object.entries(o).filter(([n, c]) => c > 0 && re.test(n)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${c} ${n.replace(/_/g, ' ')}`).join(' and ')
  const asked = mentioned(registry, text).filter((m) => m.kind === 'thing').map((m) => ({ label: m.name.replace(/_/g, ' '), re: new RegExp(`^${m.name}$`) }))
  for (const w of String(text || '').toLowerCase().split(/[^a-z]+/)) {
    const re = MATERIAL[w] || MATERIAL[w.replace(/s$/, '')]
    if (re && !asked.some((a) => a.label.includes(w.replace(/s$/, '')))) asked.push({ label: w, re })
  }
  return asked.slice(0, 2).map(({ label, re }) => {
    const carried = sum(inv, re)
    const inChests = sum(stored, re)
    const there = (view.placed || []).filter((p) => re.test(p.name)).sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.distance - b.distance)
    const mine = there.filter((p) => p.mine)
    const canStand = /_table$|^(furnace|smoker|blast_furnace|chest|barrel|anvil|.*_bed|loom|grindstone|stonecutter|brewing_stand|enchanting_table|torch|lodestone|bell|composter|cauldron)$/.test(label.replace(/ /g, '_'))
    const standing = mine.length ? `yours stands ${mine[0].where}${mine.length > 1 ? ` (and ${mine.length - 1} more)` : ''}` : there.length ? `none of yours is standing anywhere; you know of someone's ${there[0].where}` : 'none of yours is standing anywhere'
    const parts = [carried ? `you have ${named(inv, re)} on you, in your pockets` : 'you carry none', inChests ? `${named(stored, re)} in your own chests` : canStand ? null : 'none in your chests', canStand ? standing : null].filter(Boolean)
    return { name: label, carried, stored: inChests, standing: mine.length, line: `${label}: ${parts.join('; ')}` }
  })
}

const FOOD_WORD = /^(food|something to eat)$/
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, dozen: 12 }

/**
 * What a reply claims that the facts don't back: having things it doesn't carry (or far more than it carries),
 * coordinates it can't know, flying or teleporting. Returns short corrections (empty when the reply is fine).
 * view: { inventory: {name: count}, coords (known or null), creative, foods (Set of food item names) }
 */
function groundingIssues (registry, reply, view = {}) {
  const issues = []
  const inv = view.inventory || {}
  const count = (re) => Object.entries(inv).filter(([n]) => re.test(n)).reduce((a, [, c]) => a + c, 0)
  for (const sentence of String(reply || '').toLowerCase().split(/[.!?;\n]+|,\s*(?:but|and)\s+/)) {
    const m = sentence.match(/\b(?:i have|i've got|ive got|i got|i'm carrying|im carrying|i carry|i still have|i do have|yeah got|yep got|got)\s+(?:like |about |around |maybe |only |just )*((?:\d+|an?|one|two|three|four|five|six|ten|dozen|some|a few|a couple|plenty of|lots of|tons of|a bunch of|a stack of|stacks of|enough|loads of)\s+)?(?:of\s+)?([a-z_ ]{3,40})/)
    if (!m) continue
    const before = sentence.slice(0, m.index)
    if (/\b(don'?t|dont|haven'?t|havent|never|not|no|ain'?t|didn'?t|wish|if|when|once|until|till|need|want|should|could|would|gotta|you|u|we|they|he|she)\s*$/.test(before.trim()) || /\b(if|when|once|until|unless|wish)\b/.test(before)) continue
    if (/^(to|ta|it|this|that|you|u|ya|em|them|him|her|here|there|lost|killed|hit|hurt|back|out|in|up|down|no|nothing|none|any|a feeling|an idea|no idea|time|a sec|plans|stuff to do|things to do)\b/.test(m[2].trim())) continue
    const phrase = m[2].trim().split(/\b(?:for|from|in|on|at|to|so|if|because|cause|cuz|but|left|right now|rn|already|though|tho|lol|ngl|now)\b/)[0].trim()
    if (!phrase) continue
    const stated = m[1] ? (Number(m[1]) || NUM[m[1].trim()] || (/(stack|plenty|lots|tons|bunch|loads)/.test(m[1]) ? 16 : 1)) : 1
    const items = mentioned(registry, phrase, 2).filter((x) => x.kind === 'thing')
    const word = phrase.split(/\s+/).find((w) => MATERIAL[w] || MATERIAL[w.replace(/s$/, '')])
    let have = null
    let what = null
    if (items.length) { what = items[0].name.replace(/_/g, ' '); have = inv[items[0].name] || 0 } else if (word) { what = word; have = count(MATERIAL[word] || MATERIAL[word.replace(/s$/, '')]) } else if (FOOD_WORD.test(phrase)) { what = 'food'; have = [...(view.foods || [])].reduce((a, n) => a + (inv[n] || 0), 0) }
    if (have === null) continue
    // "14 iron ingots in my chest" is no lie when that is where they are.
    const stored = items.length ? (view.stored || {})[items[0].name] || 0 : 0
    if (stored > 0 && stated > have && /\b(chests?|barrel|stash|storage|stored|at home|base|in it|in there|over there)\b/.test(String(reply).toLowerCase())) {
      if (stated - stored >= 2) issues.push(`your chest holds ${stored} ${what}, not ${stated}`)
      continue
    }
    if (have === 0 && stored > 0) issues.push(`you don't carry any ${what}, it's in your chest (${stored})`)
    else if (have === 0) issues.push(`you don't carry any ${what}`)
    else if (stated > have && stated - have >= 2) issues.push(`you carry ${have} ${what}, not ${stated}`)
  }
  // "Where is your crafting table?" with the table in its pockets: any place it names is made up.
  if (/\bwhere\b/i.test(view.asked || '')) {
    for (const f of thingFacts(registry, view.asked, view)) {
      if (f.carried && !f.standing && !f.stored && !/\b(on me|with me|carry(?:ing)?|have it|have mine|got it|still have|pockets?|inv(?:entory)?|bag|picked|took|hotbar|hold(?:ing)?)\b/i.test(reply || '')) issues.push(`the ${f.name} isn't standing anywhere: you have it on you`)
    }
  }
  if (!view.coords && /(-?\d{2,6})[ ,]+(-?\d{1,3})[ ,]+(-?\d{2,6})/.test(reply || '')) issues.push("you don't know any coordinates (give directions and distances instead)")
  if (!view.creative && /\b(i'?ll|i can|i could|let me|gonna|i will|imma)\s+(just\s+)?(fly|teleport|tp)\b/i.test(reply || '')) issues.push("you can't fly or teleport")
  return [...new Set(issues)]
}

/** The reply without the sentences that make an unbacked claim (the last resort when a rewrite still gets it wrong). */
function withoutClaims (registry, reply, view) {
  const parts = String(reply || '').split(/(?<=[.!?])\s+/)
  const kept = parts.filter((p) => !groundingIssues(registry, p, view).length)
  return kept.join(' ').trim()
}

module.exports = { thingFacts, mentioned, topicLines, factsBlock, abilities, groundingIssues, withoutClaims, whereLines }
