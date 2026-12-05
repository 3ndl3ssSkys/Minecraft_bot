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
  [['giveItem'], 'give items'], [['storeItems', 'takeItems'], 'use chests'], [['fish'], 'fish'], [['sleepInBed'], 'sleep in a bed'],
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
 *   places: [lines], tools: [action names]
 * }
 */
function factsBlock (v = {}) {
  const lines = []
  const w = v.where || {}
  lines.push(`Where you are: ${w.dim || 'overworld'}${w.biome ? `, ${w.biome.replace(/_/g, ' ')}` : ''}${w.coords ? `, at ${w.coords.x} ${w.coords.y} ${w.coords.z}` : ' (you don\'t know your coordinates)'}${w.layout ? `; ${w.layout}` : ''}.`)
  if (v.time) lines.push(`Time: ${v.time.phase}${Number.isFinite(v.time.day) ? ` (day ${v.time.day + 1} of this world)` : ''}${v.time.raining ? ', raining' : ''}. Your health ${Math.round(v.health ?? 20)}/20, food ${v.food ?? 20}/20.`)
  if (v.places?.length) lines.push(`Places: ${v.places.slice(0, 5).join('; ')}.`)
  const sp = v.speaker
  if (sp) {
    const where = sp.distance !== undefined ? `${Math.round(sp.distance)} blocks ${sp.direction || 'away'}${sp.visible === false ? ', out of sight' : ''}` : 'not nearby (you can\'t see them)'
    lines.push(`${sp.name}: ${where}${sp.holding ? `, holding ${sp.holding.replace(/_/g, ' ')}` : ''}${sp.activity ? `, ${sp.activity}` : ''}.`)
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
  const can = abilities(v.tools)
  if (can.length) lines.push(`Things you can do: ${can.join(', ')}. You can't fly, teleport, or use commands you aren't allowed.`)
  return lines.join('\n')
}

module.exports = { mentioned, topicLines, factsBlock, abilities }
