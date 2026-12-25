'use strict'

/**
 * recall.js — out of everything it remembers, the few things that matter right now.
 *
 * It remembers hundreds of places: its own tables and chests, what others put down, where it saw trees, iron or a
 * village, who died where, what is in which chest. Reading all of that before each decision would make it slow and
 * would bury the one line that counts. So code does the looking up, in well under a millisecond:
 *
 *   needs(v)        what the moment asks for: the job, the step, the menu of options, hunger, night, a full bag, chat
 *   pick(v)         the places that answer those needs, nearest and freshest first, within a budget (max lines, chars),
 *                   and one short line with the names of what else it knows (it can go there, or ask, by name)
 *   lookup(v, text) everything about one subject: the `recall` action, when it wants to think back
 *   forChat(v, text) the same for a question from a player, with who built or dug what
 *
 * A place nobody needs right now costs a word in that last line, or nothing.
 */

const { bearing, kindFor } = require('./places')

const nice = (n) => String(n).replace(/_/g, ' ')
const low = (s) => String(s || '').toLowerCase()
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const STOP = new Set('the and you your for with that this was are have had not but from they their what when about into then just got get where near here there some more make need want find good time going back around over under who did does built build made placed put any know see saw seen'.split(' '))
const words = (s) => (low(s).match(/[a-z0-9_]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w))

const ANIMALS = ['cows', 'pigs', 'chickens', 'sheep']
const FOOD = ['farm', 'a village', ...ANIMALS]

// What a word in a goal, a step or a question is after: [pattern, tags]. A tag with ~ is only half of what is meant.
const ABOUT = [
  [/\b(wood|logs?|trees?|planks?|forest|sticks?)\b|_log\b|_planks\b/, ['trees']],
  [/\biron\b/, ['iron ore', '~furnace']], [/\bgold(en)?\b/, ['gold ore', '~furnace']], [/\bcopper\b/, ['copper ore', '~furnace']],
  [/\bcoal\b|\btorch/, ['coal']], [/\bdiamonds?\b/, ['diamonds']], [/\bredstone\b/, ['redstone']], [/\blapis\b/, ['lapis']], [/\bemeralds?\b/, ['emeralds', '~a village']],
  [/\b(smelt|cook|ingots?|furnace|glass)\b/, ['furnace']], [/\b(glass|sand)\b/, ['sand']], [/\bclay|bricks?\b/, ['clay']],
  [/\b(cook|smoker)/, ['smoker']], [/\b(craft|crafting|tools?|pickaxe|sword|axe|shield|armou?r)\b|_(pickaxe|sword|axe)\b/, ['crafting_table']],
  [/\b(villages?|villagers?|trad(e|ing))\b/, ['a village']], [/\b(nether|blaze|fortress|quartz)\b/, ['portal', 'a nether fortress']], [/\bportal\b/, ['portal']],
  [/\b(stronghold|dragon|ender|the end)\b/, ['stronghold', 'the end portal', 'endermen']], [/\b(sleep|bed|night)\b/, ['bed', 'home']],
  [/\b(home|base|house|room)\b/, ['home', 'base']], [/\b(store|stash|chests?|storage|stuff|barrel)\b/, ['chest']],
  [/\b(food|eat|hungry|hunt|meat|bread)\b/, FOOD], [/\b(farm|wheat|crops?|field|harvest|seeds?)\b/, ['farm']], [/\b(wool|sheep)\b/, ['sheep']], [/\b(cows?|leather|beef)\b/, ['cows']],
  [/\b(fish|water|boat|swim|lake|river)\b/, ['water', 'a boat']], [/\blava\b/, ['lava']], [/\bobsidian\b/, ['obsidian', '~lava']],
  [/\benchant/, ['enchanting_table', '~sugar cane']], [/\banvil\b/, ['anvil']], [/\b(brew|potions?)\b/, ['brewing_stand', 'nether wart']],
  [/\b(spawner|mob farm|xp)\b/, ['a spawner']], [/\b(horses?|ride|saddle)\b/, ['horses']], [/\b(dog|wolf|wolves)\b/, ['wolves']],
  [/\b(died|death|grave|killed)\b/, ['died']], [/\bsigns?\b/, ['sign']], [/\bdoors?\b/, ['door']]
]

/**
 * What the moment asks for. v: { goal, step, task, text, job: { item, step }, options: [{ name, args }], inv, free,
 * food, health, phase } → { tags: Map(tag → weight), words: Map(word → weight), items: Set(item names it is after) }
 */
function needs (v = {}) {
  const tags = new Map()
  const said = new Map()
  const items = new Set()
  const add = (tag, w) => { if (tag) tags.set(tag, Math.max(tags.get(tag) || 0, w)) }
  const read = (text, w) => {
    const t = low(text)
    if (!t) return
    for (const [re, list] of ABOUT) if (re.test(t)) for (const tag of list) tag[0] === '~' ? add(tag.slice(1), w / 2) : add(tag, w)
    for (const x of words(t)) said.set(x, Math.max(said.get(x) || 0, w))
  }
  const after = (item, w) => {
    const n = low(item).replace(/ /g, '_')
    if (!n) return
    items.add(n)
    add(kindFor(n), w)
  }
  const action = (a, w) => {
    if (!a?.name) return
    const arg = a.args?.blockType || a.args?.itemName || a.args?.ore
    if (/^(mineBlock|obtainItem|stripMine)$/.test(a.name)) after(arg, w)
    if (a.name === 'smeltItem') add('furnace', w + 0.3)
    if (a.name === 'craftItem') { add('crafting_table', w); items.add(low(arg)) }
    if (a.name === 'storeItems') add('chest', w + 0.3)
    if (a.name === 'sleepInBed') { add('bed', w + 0.3); add('home', w) }
  }
  read(v.text, 2)
  read(v.step, 1)
  read(v.task, 1.2)
  read(v.goal, 0.7)
  if (v.job) { after(v.job.item, 1.6); action(v.job.step, 1.6) }
  for (const o of (v.options || []).slice(0, 4)) action(o.action || o, 1)
  const inv = v.inv || {}
  const have = (re) => Object.entries(inv).reduce((a, [n, c]) => a + (re.test(n) ? c : 0), 0)
  if (have(/^raw_(iron|gold|copper)$/) >= 3) add('furnace', 1)
  if (have(/^(beef|porkchop|mutton|chicken|rabbit|cod|salmon)$/) >= 3) { add('furnace', 1); add('smoker', 1.2) }
  if (Number.isFinite(v.free) && v.free <= 4) { add('chest', 2); add('home', 1) }
  if (Number.isFinite(v.food) && v.food <= 12) for (const t of FOOD) add(t, v.food <= 6 ? 2 : 1.1)
  if (/dusk|night/.test(v.phase || '')) { add('bed', 1.5); add('home', 1.4) }
  if (Number.isFinite(v.health) && v.health <= 8) { add('home', 1); add('bed', 0.8) }
  return { tags, words: said, items }
}

/** Everything it knows in this dimension, as { label, pos, tags, base, at, kind, extra? }. */
function known (v) {
  const { places: p, containers, dim, me } = v
  const now = v.now || Date.now()
  const out = []
  const add = (label, pos, tags, o = {}) => { if (pos && (pos.dim === undefined || pos.dim === dim)) out.push({ label, pos, tags, base: 0, at: now, kind: tags[0], ...o }) }
  if (p.home) add('home', p.home, ['home', 'base'], { base: 0.6 })
  if (p.bed && !(p.home && flat(p.bed, p.home) < 6 && p.home.dim === p.bed.dim)) add('your bed', p.bed, ['bed'], { base: 0.2 })
  const fresh = p.freshDeath?.(dim, now)
  if (fresh) add(`you died ${Math.max(1, Math.round((now - fresh.at) / 60000))} min ago, your things are still there for a few minutes`, fresh, ['died'], { base: 4 })
  else { const d = p.deaths.filter((x) => x.dim === dim).at(-1); if (d) add('where you last died', d, ['died'], { at: d.at }) }
  for (const s of p.stations) add(p.stationLine(s), s, [/anvil/.test(s.name) ? 'anvil' : /furnace/.test(s.name) ? 'furnace' : s.name, ...(s.name !== 'furnace' ? [nice(s.name)] : [])], { base: s.mine ? 0.12 : 0, short: `${s.mine ? 'your' : 'a'} ${nice(s.name)}` })
  for (const x of p.portals) add(`${x.mine ? 'your' : 'the'} nether portal`, x, ['portal'], { base: 0.15 })
  if (p.stronghold) add('the stronghold', p.stronghold, ['stronghold', 'the end portal'], { base: 0.1 })
  for (const f of p.farms) {
    const since = Math.round((now - Math.max(f.plantedAt || 0, f.harvestedAt || 0)) / 60000)
    add(`your ${f.crop || 'crop'} field (${f.harvestedAt ? 'harvested' : 'planted'} ${since} min ago)`, f, ['farm', 'food'], { base: 0.1, short: 'your field' })
  }
  const l = p.landmarks
  for (const m of l.marks) add(l.labelOf(m), m, [m.kind === 'base' ? 'base' : low(m.name), low(m.name), low(m.by)], { base: m.kind === 'sight' ? 0.1 : 0.3 })
  for (const f of l.fallen) {
    const min = Math.round((now - f.at) / 60000)
    if (min > 24 * 60) continue
    add(`where ${f.player} died ${min < 1 ? 'just now' : min < 90 ? `${min} min ago` : `${Math.round(min / 60)} h ago`}${f.how === 'near' ? ' (roughly)' : ''}${min < 5 && !/lava|void|fell out/.test(f.cause) ? ', their things may still lie there' : ''}`, f, ['died', low(f.player)], { base: min < 20 ? 0.45 : 0, short: `where ${f.player} died`, at: f.at })
  }
  const chests = new Set()
  for (const r of Object.values(containers?.records || {})) {
    if (!r.contents || (r.dim && r.dim !== dim)) continue
    chests.add(`${r.x},${r.y},${r.z}`)
    const c = r.classification
    const label = c?.label || (r.placedByMe ? 'your chest' : 'a chest')
    add(label, r, ['chest', low(c?.owner)], { contents: r.contents, off: c?.kind === 'private' && !r.placedByMe, base: r.placedByMe ? 0.12 : 0, at: r.lastSeen, short: r.placedByMe ? 'your chest' : c?.kind === 'private' ? '' : 'a chest' })
  }
  for (const t of l.things) {
    if (chests.has(`${t.x},${t.y},${t.z}`) || p.stations.some((s) => s.x === t.x && s.y === t.y && s.z === t.z)) continue
    add(l.thingLabel(t), t, [low(t.name).replace(/^.*_(bed|sign|door|lantern|banner|shulker_box)$/, '$1'), nice(t.name), low(t.by), ...words(t.label)], { base: t.label ? 0.1 : 0, thing: t })
  }
  for (const s of p.seen) {
    const d = me ? Math.hypot(s.x - me.x, s.y - me.y, s.z - me.z) : 99
    if (now - s.at < 4 * 3600000 || p.lasting(s.kind)) add(s.kind, s, [s.kind], { at: s.at, base: p.lasting(s.kind) ? 0.05 : 0, near: d < 28, moves: ANIMALS.includes(s.kind) }) // near: it can see that for itself
  }
  for (const w of p.handiwork.works) if (p.handiwork.notable(w)) add(`${p.handiwork.what(w)} ${w.who === 'me' ? 'you' : w.who} ${w.did}`, { ...p.handiwork.middle(w) }, [low(w.who), ...words(p.handiwork.what(w)), 'work'], { at: w.last, work: w })
  return out
}

/** How much a place answers the moment: what it's for, how near it is, how fresh the sighting. */
function score (c, n, v) {
  if (c.near) return 0
  const now = v.now || Date.now()
  let w = 0
  for (const t of c.tags) {
    if (!t) continue
    const hit = n.tags.get(t) || 0
    const word = n.words.get(t) || 0
    w = Math.max(w, hit, word * 1.1) + (Math.min(w, hit) > 0 ? 0.2 : 0)
  }
  // A place with a name of several words ("rocky point"), or whose label is what was asked about.
  if (!w && n.words.size) for (const x of words(c.label)) if ((n.words.get(x) || 0) >= 1) w = Math.max(w, n.words.get(x) * 0.6)
  if (c.contents && !c.off) {
    const got = Object.keys(c.contents).map((i) => [i, wants(i, n)]).filter((x) => x[1] >= 0.6).sort((a, b) => b[1] - a[1])
    if (got.length) { const top = Math.min(1.2, got[0][1]); w = Math.max(w, top) + top * Math.min(1, got.length * 0.5); c.got = got.map((x) => x[0]) }
  }
  if (c.off && w < 1.5) w = 0 // someone's private chest is no use to it
  const d = v.me ? flat(c.pos, v.me) : 0
  const near = 1 / (1 + d / 220)
  const age = (now - c.at) / 3600000
  const fresh = c.moves ? 1 / (1 + age * 1.5) : 1 / (1 + age / 48)
  return (w * fresh + c.base) * near
}

/** How much it is after this item: "iron_ingot" for a job on raw_iron, any log for a log, or a word in the goal or question. */
function wants (item, n) {
  if (n.items.has(item)) return 2
  const bare = (x) => x.replace(/^(raw|deepslate)_/, '').replace(/_(ore|ingot|log|planks)$/, '')
  for (const i of n.items) {
    if (/_(ore|ingot|log)$|^raw_/.test(i) && /_(ingot|log)$|^raw_|^(coal|diamond|redstone|emerald)$/.test(item) && (bare(i) === bare(item) || (/_log$/.test(i) && /_log$/.test(item)))) return 2
  }
  return Math.max(0, ...words(nice(item)).map((x) => n.words.get(x) || 0))
}

const agoWords = (ms) => { const m = Math.round(ms / 60000); return m < 3 ? 'just now' : m < 90 ? `${m < 20 ? m : Math.round(m / 10) * 10} min ago` : m < 36 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago` }

/** "120 64 -30, 90 blocks east": the distance roughly, so the line stays the same while it walks a few steps. */
function spotOf (pos, v) {
  if (!v.me) return ''
  const b = bearing(v.me, pos)
  const d = b.distance
  const dy = Math.round((pos.y ?? v.me.y) - v.me.y)
  // Rougher when the coordinates say it exactly anyway: fewer lines change on the way.
  const step = v.coords ? (d < 30 ? 10 : d < 100 ? 20 : d < 300 ? 50 : 100) : d < 30 ? 5 : d < 200 ? 10 : 50
  const rough = d < 6 ? 'right here' : `${Math.max(step, Math.round(d / step) * step)} blocks ${b.dir}`
  const high = Math.abs(dy) > 8 ? `, ${Math.round(Math.abs(dy) / 5) * 5} ${dy > 0 ? 'up' : 'down'}` : ''
  return `${v.coords ? `${Math.floor(pos.x)} ${Math.floor(pos.y ?? 64)} ${Math.floor(pos.z)}, ` : ''}${rough}${high}`
}

function lineOf (c, v, n) {
  const now = v.now || Date.now()
  if (c.work) return v.places.handiwork.line(c.work, spotOf(c.pos, v), agoWords(now - c.at))
  let text = `${c.label}: ${spotOf(c.pos, v)}`
  if (c.kind === 'died' && !v.coords) { // no coordinates to go by: what it was near
    const a = v.places.landmarks.anchorFor(c.pos, v.dim)
    if (a && a.d <= 80) text += `, near ${a.label}`
  }
  if (c.contents) {
    const all = Object.entries(c.contents).sort((a, b) => (c.got?.includes(b[0]) ? 1 : 0) - (c.got?.includes(a[0]) ? 1 : 0) || b[1] - a[1])
    const show = all.slice(0, c.got ? Math.min(4, c.got.length + 1) : 3).map(([k, x]) => `${x} ${nice(k)}`)
    text += `, holds ${show.join(', ') || 'nothing'}${all.length > show.length ? ' and more' : ''}`
  }
  if (c.moves || now - c.at > 30 * 60000) text += `, ${agoWords(now - c.at)}`
  return text
}

/** The kind a place counts as when several alike are known (one of each is enough). */
const kindOf = (c) => (c.contents ? `chest|${c.got ? c.pos.x + ',' + c.pos.z : ''}` : c.work || c.kind === 'base' || c.kind === 'died' ? c.label : c.kind)

/**
 * The lines for a prompt. Returns { lines, else: "names of what else it knows", n: how many places were weighed }.
 */
function pick (v, { max = 5, chars = 420, min = 0.4, rest = true, n = needs(v), without = [] } = {}) {
  const all = known(v).filter((c) => !without.some((w) => c.pos && flat(w, c.pos) < 1.5 && Math.abs((w.y ?? 0) - (c.pos.y ?? w.y ?? 0)) < 2)).map((c) => ({ c, s: score(c, n, v) })).sort((a, b) => b.s - a.s)
  // The best of each kind; nearly equal kinds always in the same order, so a few steps don't shuffle the lines.
  const seen = new Set()
  const best = all.filter((x) => x.s >= min && !seen.has(kindOf(x.c)) && seen.add(kindOf(x.c)))
    .sort((a, b) => Math.round(b.s * 4) - Math.round(a.s * 4) || (a.c.label < b.c.label ? -1 : 1))
  const lines = []
  let size = 0
  let herds = 0
  for (const { c } of best) {
    if (lines.length >= max) break
    if (c.moves && herds >= 2) continue
    const line = lineOf(c, v, n)
    if (size + line.length > chars && lines.length) continue
    if (c.moves) herds++
    size += line.length
    lines.push(line)
  }
  return { lines, else: rest ? names(all.map((x) => x.c)) : '', n: all.length }
}

/** "your chest, Sam's base, a village, trees": what else it could go back to, by name, nothing more. */
function names (list, max = 10) {
  const out = new Set()
  // The same list from one decision to the next, whatever is close or needed: the model's cache can keep it.
  for (const c of [...list].sort((a, b) => b.base - a.base || (a.label < b.label ? -1 : 1))) {
    if (c.work || (c.thing && !c.thing.label) || (c.kind === 'died' && !c.base)) continue
    const name = c.short ?? c.label
    if (!name) continue
    if (name.length <= 34) out.add(name)
    if (out.size >= max) break
  }
  return [...out].sort().join(', ')
}

/** Thinking back about one subject: everything that fits it, with who did what and its older memories. */
function lookup (v, text, { max = 8 } = {}) {
  const q = low(text)
  const n = needs({ text: q })
  for (const x of words(q)) n.items.add(x)
  const { lines } = pick(v, { n, max, chars: 900, min: 0.12, rest: false })
  for (const l of worksFor(v, q, 3)) if (!lines.some((x) => x.split(':')[0] === l.split(':')[0])) lines.push(l)
  return lines.slice(0, max)
}

/** Who built, placed or dug what, for a question: by someone, of something, or right where they stand. */
function worksFor (v, text, max = 3, at = []) {
  const q = low(text)
  const p = v.places
  const now = v.now || Date.now()
  const hw = p.handiwork
  const people = [...new Set([...hw.works.map((w) => w.who), ...p.landmarks.things.map((t) => t.by)].filter((x) => x && x !== 'me'))]
  const who = people.find((x) => new RegExp(`\\b${low(x).replace(/[^a-z0-9_]/g, '')}('?s)?\\b`).test(q)) ||
    (/\b(did|have|had) (you|u|ya)\b|\byou (built|build|placed|made|put|dug)\b/.test(q) ? 'me' : /\b(did i|have i|i (built|placed|made|put|dug)|my)\b/.test(q) ? v.speaker : null)
  const out = []
  const asked = words(q)
  const did = /\b(dug|dig|digging|mined?|mining|chop(ped)?|broke|break)\b/.test(q) ? 'dug' : /\b(built?|building|plac(e|ed|ing)|put|made?|making|make)\b/.test(q) ? 'built' : null
  const here = /\b(this|that|these|here)\b/.test(q) && (v.speakerPos || v.me)
  if (here) {
    // Right where they stand: the thing or the work nearest to them, whoever's it is.
    const t = p.landmarks.things.filter((x) => x.dim === v.dim && Math.hypot(x.x - here.x, x.y - here.y, x.z - here.z) <= 8).sort((a, b) => flat(a, here) - flat(b, here))[0]
    if (t) at.push(t)
    if (t) out.push(`the ${nice(t.name)} here${t.label ? ` ("${t.label}")` : ''}: ${t.by === undefined || t.by === 'me' ? 'you put it there' : t.by ? `${t.by} put it there` : "you don't know who put it there"}, ${agoWords(now - (t.put || t.at))}`)
    const w = hw.works.filter((x) => x.dim === v.dim && here.x >= x.a[0] - 6 && here.x <= x.b[0] + 6 && here.z >= x.a[2] - 6 && here.z <= x.b[2] + 6).sort((a, b) => b.last - a.last)[0]
    if (w) out.push(hw.line(w, 'right here', agoWords(now - w.last)))
    const named = /\b(chest|barrel|furnace|bed|house|sign|table|door|wall|farm|tower|bridge)\b/.exec(q)?.[1]
    if (named && !out.some((l) => l.includes(named))) out.push(`${v.speaker || 'they'} mean${v.speaker ? 's' : ''} a ${named} near them, and you know nothing about one there: say so or ask which`)
  }
  if (who || !here) {
    // What was asked about (a wall, planks) when there is such a thing, else whatever they did.
    const found = hw.find({ who, did, words: asked, dim: v.dim, now, max })
    for (const w of found.length || !who ? found : hw.find({ who, did, dim: v.dim, now, max })) if (hw.notable(w) || (who && w.n >= 3)) out.push(hw.line(w, spotOf(hw.middle(w), v), agoWords(now - w.last)))
    if (who && did !== 'dug') {
      const things = p.landmarks.things.filter((t) => t.dim === v.dim && low(t.by ?? 'me') === low(who)).slice(-4).reverse()
      if (things.length) out.push(`${who === 'me' ? 'you' : who} put down: ${things.map((t) => `${nice(t.name)}${t.label ? ` ("${t.label}")` : ''} (${spotOf(t, v)})`).join('; ')}`)
    }
  }
  return [...new Set(out)].slice(0, max)
}

const BEEN = /\b(where|which way|how)\b.*\b(were (you|we)|(you|we) been|(did|do) (you|we) (come|get|go|walk)|(you|we) (came|come) from|the way (back|out))\b/

/** Where it was lately, in words, for "where have you been?" and "which way did we come?". */
function beenLines (v) {
  const { places: p, dim, me } = v
  const now = v.now || Date.now()
  const out = []
  let last = me
  for (const min of [3, 10, 30]) {
    const e = p.trail.whereWas(min * 60000, now)
    if (!e || now - e.at > min * 60000 * 3 || (e.dim === dim && last && Math.hypot(e.x - last.x, e.z - last.z) < 24)) continue
    last = e
    out.push(`${min} min ago you were ${e.dim === dim ? p.landmarks.spot(e, dim, { me, coords: v.coords }) : `in the ${String(e.dim).replace(/^minecraft:|^the_/g, '')}`}`)
  }
  const back = me && p.home?.dim === dim && p.trail.route(me, p.home, dim)
  if (back && back.length > 24) out.push(`you know the way home from here: about ${Math.round(back.length / 10) * 10} blocks, the way you came`)
  return out
}

const WHO_DID = /\b(who|whos|whose)\b.*\b(built|build|made|placed|put|dug|chest|house|this|that|broke|did)\b|\bwhat (did|have|has|are|is|does)\b.*\b(built?|building|place|placed|put|dug|dig|made?|making)\b|\b(did|have) (you|u|i|\w+) (build|built|place|placed|put|dig|dug|make|made)\b/

/** The memory lines for a reply: what the message is about, and who did what when it asks that. */
function forChat (v, text, { max = 4 } = {}) {
  const at = [] // the thing the question is about: said once, not again as "a chest: 16 32 29"
  const works = WHO_DID.test(low(text)) ? worksFor(v, text, 3, at) : BEEN.test(low(text)) ? beenLines(v) : []
  if (works.length === 1 && /near them, and you know nothing/.test(works[0])) return works // its own things elsewhere would only mislead
  // The works were the question: next to them only what fits it well.
  const { lines } = pick({ ...v, text }, { max: Math.max(1, max - works.length), chars: 360, min: works.length ? 1 : 0.5, rest: false, without: at })
  const about = new Set(works.map((l) => l.split(':')[0]))
  return [...works, ...lines.filter((l) => !about.has(l.split(':')[0]))]
}

function install (ACTIONS, helpers, SHORT) {
  const { ActionError } = helpers
  ACTIONS.recall = {
    description: 'Think back: what you remember about something (a player, an item, a place, "chests", "what sam built", "where i was"). Takes no time.',
    params: { about: 'string' },
    async run (ctx, args) {
      const about = String(args?.about ?? args?.query ?? args?.place ?? '').trim()
      if (!about) throw new ActionError('INVALID_ARGS', 'recall needs "about": what to think back about.')
      const v = ctx.recallView?.()
      const lines = v ? lookup(v, about) : []
      for (const m of ctx.memory?.long?.recall?.(about, 3) || []) lines.push(m)
      return lines.length ? `You remember: ${lines.join(' | ')}` : `Nothing comes to mind about ${about}.`
    }
  }
  SHORT.recall = 'think back about a player, item, place or build (instant)'
}

module.exports = { needs, known, score, pick, names, lookup, worksFor, beenLines, forChat, wants, spotOf, install, WHO_DID }
