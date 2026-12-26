'use strict'

/**
 * joint.js — building something together: talked over first, then built side by side.
 *
 *   read(text)     "lets build a house together", "help me build a tower by the lake": what they have in mind
 *   change(text)   while it's being talked over: "bigger", "9x7", "spruce with a stone roof", "over there", "no porch"
 *   split(text)    who gets what: "ill get the wood, you do the stone"
 *   Joint          the talk (it draws a real plan at the spot, so the numbers it names are the real ones), then the
 *                  work: get its share, build while there is something to build with, ask for theirs when that is what
 *                  is missing, and get it itself when nothing comes
 *
 * The design itself is building.js, the digging and placing the `build` action. Pure but for the planner it is given.
 */

const MIN = 60000
const pick = (a) => a[Math.floor(Math.random() * a.length)]
const low = (s) => String(s || '').toLowerCase().replace(/^[.*]/, '')

// ---- what they say -------------------------------------------------------------------------------------------------
const KINDS = [ // [words, purpose, what the design goes by, size]
  [/\b(?:storage(?: room| house| building)?|warehouse|chest room|shed)\b/, 'storage', '', null],
  [/\b(?:workshop|smithy|forge|blacksmith)\b/, 'workshop', '', null],
  [/\b(?:watch ?tower|lookout|tower)\b/, 'lookout', 'tower', null],
  [/\b(?:castle|fortress|fort|keep)\b/, 'house', 'stone castle', 'large'],
  [/\b(?:bunker|hobbit ?hole|burrow)\b/, 'shelter', 'bunker', null],
  [/\b(?:tree ?house|stilt house)\b/, 'hut', 'stilt', null],
  [/\bcabin\b/, 'house', 'cabin', null], [/\bcottage\b/, 'house', 'cottage', null], [/\bhut\b/, 'hut', '', null], [/\bshelter\b/, 'shelter', '', null],
  [/\b(?:house|home|mansion)\b/, 'house', '', null]
]
const TOGETHER = /\b(?:let us|lets|we (?:should|could|can|are going to|need to)|(?:do you |you )?want to|can we|could we|should we|shall we|(?:can you |could you |will you |please )*help (?:me|us)|how about we|come|you and (?:me|i))\b.{0,24}\b(?:build|make|construct|building)\b/
const WITH = /\b(?:build|make|construct|building)\b.{0,40}\b(?:with (?:me|us)|together)\b/

function kindIn (t) {
  const k = KINDS.find(([re]) => re.test(t))
  return k ? { purpose: k[1], concept: k[2], size: k[3], word: t.match(k[0])[0] } : null
}

/** An invitation to build something: { idea } ({ open: true } when they left open what), or null. Plain text. */
function read (text) {
  const t = String(text || '').toLowerCase().replace(/[’`']/g, '').replace(/\s+/g, ' ').trim()
  if (/\b(?:did|was|were|not|never|when|after|how do|how to|remember)\b/.test(t) || t.length > 140) return null
  if (!TOGETHER.test(t) && !WITH.test(t)) return null
  if (/\b(?:base|town|village|camp|farm|portal|bridge|road|railway|statue|snowman|golem)\b/.test(t)) return null // other plans have their own words for it
  const kind = kindIn(t)
  if (!kind) return /\b(?:build|building) (?:something|smth|anything|stuff)\b|\b(?:build|building)(?: (?:together|with (?:me|us)))?[?!. ]*$/.test(t) ? { idea: { open: true } } : null
  const { word, ...idea } = kind
  return { idea: { ...idea, word, ...change(t) } }
}

const WOODS = ['dark oak', 'pale oak', 'oak', 'spruce', 'birch', 'jungle', 'acacia', 'mangrove', 'cherry']
const STONES = { 'stone bricks?': 'stone_bricks', 'cobble(?:stone)?': 'cobblestone', 'deepslate bricks?': 'deepslate_bricks', deepslate: 'cobbled_deepslate', sandstone: 'sandstone', bricks: 'bricks', stone: 'cobblestone' }
const MATERIAL = new RegExp(`\\b(${[...WOODS, ...Object.keys(STONES)].join('|')})\\b`, 'g')
const ROLES = [[/\bwalls?\b/, 'wall'], [/\broof\b/, 'roof'], [/\bfloor(?:s|ing)?\b/, 'floor'], [/\b(?:frame|corners?|pillars?|beams?|posts?)\b/, 'frame']]
const NOT_YET = [[/\b(?:second|2nd|two|2|three|3|another|more) (?:floors?|stor(?:y|ey|ies)|levels?)\b|\bupstairs\b/, 'more than one floor'], [/\b(?:basement|cellar)\b/, 'a basement'], [/\b(?:pool|moat|fountain)\b/, 'a pool'], [/\bbalcony\b/, 'a balcony']]

/** The block for a role in a material: spruce walls are planks, a spruce frame is logs. */
function blockFor (word, role) {
  const wood = WOODS.find((w) => w === word)
  if (wood) return `${wood.replace(' ', '_')}_${role === 'frame' ? 'log' : 'planks'}`
  return Object.entries(STONES).find(([re]) => new RegExp(`^${re}$`).test(word))?.[1] || null
}

/** What a line changes about the plan; {} when nothing. */
function change (text, { talking = false } = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[’`']/g, '').replace(/[?!.,]+/g, ' , ').replace(/\s+/g, ' ')} `
  const out = {}
  const m = t.match(/\b(\d{1,2}) ?(?:x|by) ?(\d{1,2})\b/)
  if (m) out.dims = [Number(m[1]), Number(m[2])]
  if (/\b(?:bigger|larger|wider)\b/.test(t)) out.grow = 1
  else if (/\b(?:smaller|tinier|less big)\b|\btoo (?:big|large|huge)\b/.test(t)) out.grow = -1
  else if (/\btoo (?:small|tiny)\b/.test(t)) out.grow = 1
  else if (/\b(?:big|large|huge|massive|giant)\b/.test(t)) out.size = 'large'
  else if (/\b(?:small|tiny|little)\b(?! (?:bit|more))/.test(t)) out.size = 'small'
  else if (/\bmedium\b|\bnormal size/.test(t)) out.size = 'medium'
  if (/\b(?:taller|higher)\b/.test(t)) out.rise = 1
  else if (/\b(?:shorter|lower)\b/.test(t)) out.rise = -1
  const tall = t.match(/\b(\d{1,2}) (?:blocks? )?(?:high|tall)\b/)
  if (tall) out.height = Number(tall[1])
  // "spruce with a stone roof", "birch walls and an oak floor", "make it out of stone".
  for (const part of t.split(/\b(?:and|with|but|,)\b|,/)) {
    const words = [...part.matchAll(MATERIAL)].map((x) => x[1]).filter((w) => !(w === 'stone' && /\bstone (?:castle|tower)\b/.test(part) && !talking))
    if (!words.length) continue
    const role = ROLES.find(([re]) => re.test(part))?.[1]
    out.materials ||= {}
    for (const r of role ? [role] : ['frame', 'wall', 'roof', 'floor']) if (role || !out.materials[r]) { const b = blockFor(words.at(-1), r); if (b) out.materials[r] = b }
  }
  if (out.materials && !Object.keys(out.materials).length) delete out.materials
  const roof = t.match(/\b(flat|pointy|pointed|gable|gabled|triangle|triangular|slanted|sloped|hip|hipped|pyramid|a frame|normal)\b(?= (?:\w+ )?roof)/)
  if (roof) out.roof = roof[1] === 'flat' ? 'flat' : /hip|pyramid/.test(roof[1]) ? 'hip' : roof[1] === 'a frame' ? 'aframe' : 'gable'
  for (const x of ['porch', 'chimney']) if (new RegExp(`\\b${x}\\b`).test(t)) out[x] = !new RegExp(`\\b(?:no|without(?: a)?|not a|lose the|drop the|remove the|skip the) ${x}\\b`).test(t)
  const cant = NOT_YET.find(([re]) => re.test(t))
  if (cant) out.cant = cant[1]
  if (/\b(?:like|love) (?:it|that) (?:here|there)\b|\b(?:is|are|was) there\b/.test(t)) return out
  const near = t.match(/\b(?:by|near|next to|beside|close to|at|behind|in front of) ((?:(?:the|my|your|our|that) )?(?:[a-z0-9_]+(?:s)? ?){1,3}?)(?= (?:and|with|please|,|then|instead)|\s*$| ,)/)
  if (/\b(?:right |over )?(?:here|where i am|where i stand|this spot)\b/.test(t)) out.place = 'here'
  else if (/\b(?:over there|right there|there|where i am looking|that spot|on that hill)\b(?! (?:is|are|was))/.test(t)) out.place = 'there'
  else if (near && !/^(?:me|us|you|night|day|least|all|once|home time|the moment)\b/.test(near[1].trim())) out.place = near[1].trim()
  if (talking) {
    const kind = /\b(?:make it|actually|instead|rather|how about|what about|no,?|more like|maybe)\b/.test(t) && kindIn(t)
    if (kind) Object.assign(out, { purpose: kind.purpose, concept: kind.concept, word: kind.word }, kind.size && !out.size ? { size: kind.size } : {})
  }
  return out
}

const GROUP = (item) => (/_(log|stem|planks|fence)$|^(ladder|stick)$/.test(item) ? 'wood' : /glass|^sand$/.test(item) ? 'glass' : /^(dirt|grass_block)$/.test(item) ? 'dirt' : 'stone')
const GROUP_WORDS = { wood: /\b(?:wood|logs?|planks?|trees)\b/, stone: /\b(?:stone|cobble(?:stone)?|bricks?|rocks?|deepslate)\b/, glass: /\b(?:glass|sand|windows?)\b/, dirt: /\bdirt\b/, all: /\b(?:everything|all of it|all the (?:stuff|materials|blocks)|materials|the stuff|resources|blocks)\b/, rest: /\b(?:the rest|the other stuff|what is left|others?)\b/ }

/** Who gets what: { wood: 'me' | 'them', ... } seen from the bot (me = the bot), or null. */
function split (text) {
  const t = ` ${String(text || '').toLowerCase().replace(/[’`']/g, '').replace(/[,.!?]+/g, ' , ').replace(/\s+/g, ' ')} `
  const out = {}
  const re = /\b(i will|i can|i am gonna|i am going to|let me|i|you can|you should|you could|can you|could you|will you|you|u) (?:go )?(?:get|bring|gather|collect|do|mine|chop|grab|handle|find|take care of) (.*?)(?=\b(?:i will|i can|let me|you can|you should|can you|and you|and i|you|while)\b| , |\s*$)/g
  for (const m of t.matchAll(re)) {
    const who = /^(?:i|let)/.test(m[1]) ? 'them' : 'me'
    for (const [g, words] of Object.entries(GROUP_WORDS)) if (words.test(m[2])) out[g] = who
  }
  if (out.all) return { all: out.all }
  if (out.rest) { for (const g of ['wood', 'stone', 'glass', 'dirt']) out[g] ||= out.rest; delete out.rest }
  return Object.keys(out).length ? out : null
}

const GO = /^(?:(?:ok|okay|yes|yeah|yep|sure|alright|cool|nice|perfect|great)[ ,!]*)*(?:go(?: for it)?|start|let us (?:go|do it|start|build(?: it)?|begin)|lets (?:go|do it|start|build(?: it)?|begin)|sounds (?:good|great|nice|perfect)|looks good|love it|i like it|do it|deal|good|great|perfect|nice|cool|ready|begin|yes|yeah|yep|sure|ok|okay|fine|works for me|go ahead|bet|that works|good idea|awesome)\b[ !.]*(?:to me|then|with that|now|lets go)?[ !.]*$/
const NO = /^(?:no|nah|nope|never ?mind|not now|forget it|let us not|lets not)\b[ !.]*$/
const BUILDING = '(?:build|building|house|plan|tower|castle|cabin|cottage|hut|shelter|workshop|storage(?: room)?|project|thing)'
const STOP = new RegExp(`\\b(?:never ?mind|forget (?:about )?(?:it|the ${BUILDING})|cancel(?: (?:it|that|the ${BUILDING}))?$|(?:stop|quit) building|do not (?:build|finish) (?:it|that))\\b`)
const PROGRESS = /\b(?:what (?:do|else do) (?:we|you|i) (?:still )?need|what is (?:left|missing|still missing)|how (?:much|many) (?:more|is left)|how far (?:along )?(?:are|is) (?:we|you|it|the)|how is (?:the (?:house|build|tower|building)|it) (?:going|coming)|are (?:we|you) done|progress|what (?:can|should|do) i (?:do|get|bring)|how can i help|who gets what|need (?:any|more) (?:wood|stone|materials|blocks|help))\b/
const ON = /^(?:(?:ok|okay|alright)[ ,]*)?(?:continue|keep (?:going|building)|carry on|go on|back to (?:it|building|work)|let us continue|resume)\b/

// ---- in words ------------------------------------------------------------------------------------------------------
const NAMES = { cabin: 'cabin', cottage: 'cottage', keep: 'stone keep', stilt_hut: 'hut on stilts', burrow: 'house dug into the hill', lookout: 'tower' }
const roughly = (n) => (n < 8 ? n : n < 40 ? Math.ceil(n / 4) * 4 : Math.ceil(n / 10) * 10)
const short = (item) => ({ cobblestone: 'cobble', cobbled_deepslate: 'deepslate' }[item] || item.replace(/_log$/, ' logs').replace(/_fence$/, ' fences').replace(/^ladder$/, 'ladders').replace(/_/g, ' '))
const list = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || '')

/** The materials of a plan, as people say them: "130 spruce planks, 24 logs and 50 cobble" (the wood is named once). */
function needs (counts, max = 3) {
  let wood = ''
  return list(Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, max).map(([m, n]) => {
    const w = m.match(/^(.*)_(?:planks|log)$/)?.[1]
    const same = w && w === wood
    if (w) wood = w
    return `${roughly(n)} ${same ? (m.endsWith('_log') ? 'logs' : 'planks') : short(m)}`
  }))
}

/** "a 9x7 spruce cabin with a gable roof and a porch". */
function describe (plan, idea = {}) {
  const wall = plan.palette?.wall || plan.palette?.frame || ''
  const stuff = /_planks$|_log$/.test(wall) ? wall.replace(/_(planks|log)$/, '').replace(/_/g, ' ') : /stone|slate|brick/.test(wall) && !/stone/.test(NAMES[plan.style] || '') ? short(wall) : ''
  const kind = plan.style === 'cabin' && idea.word && !/cabin|castle/.test(idea.word) ? idea.word : NAMES[plan.style] || 'house'
  const extras = plan.extras?.filter((x) => /porch|chimney/.test(x)) || []
  const roof = { gable: 'a pointy roof', hip: 'a hip roof', flat: 'a flat roof', aframe: 'an a-frame roof' }[plan.roof]
  return `a ${plan.size.w}x${plan.size.d} ${stuff ? `${stuff} ` : ''}${kind} with ${list([roof, ...extras.map((x) => `a ${x}`)].filter(Boolean))}`
}

// ---- the thing itself ----------------------------------------------------------------------------------------------
class Joint {
  constructor (saved) {
    this.current = saved?.current || null // { with, idea, state: 'talk' | 'look' | 'work' | 'hold', jobs, at, spokeAt, ... }
    this.done = (saved?.done || []).slice(-20)
    this.plan = null // the draft being talked over
  }

  isWith (name) { return Boolean(this.current && low(this.current.with) === low(name)) }
  get working () { return this.current?.state === 'work' || this.current?.state === 'look' }

  /**
   * A line from someone. o: { now, plan(idea) → { ok, plan } | { ok: false, reason } | null (too far to see the spot),
   * where(place, name) → { x, y, z } | null, remaining() → { counts, missing } of the plan under way, percent, level (building
   * skill 0-7), woodNear (the wood around: 'spruce'), suggest() → purpose, busy }.
   * → { say: [...], start?, stop?, changed? } or null when it isn't about this.
   */
  onChat (name, text, o) {
    const now = o.now
    const c = this.current
    const mine = this.isWith(name)
    if (mine && c.state === 'talk' && now - c.spokeAt > 5 * MIN) { this.current = null; this.plan = null } else if (mine) {
      if (STOP.test(text) || (c.state === 'talk' && NO.test(text))) {
        const was = c.state
        this.current = null; this.plan = null
        return { say: was === 'talk' ? pick(['ok, another time', 'alright, forget it']) : pick(['ok, stopping the build', 'alright, leaving it like that']), stop: was !== 'talk', changed: true }
      }
      const jobs = split(text)
      if (jobs) { this.assign(jobs); if (c.state !== 'talk') return { say: this.jobLine(o) || 'ok', changed: true } }
      if (PROGRESS.test(text) && c.state !== 'talk') return { say: this.progress(o) }
      if (c.state === 'hold' && ON.test(text)) { c.state = 'work'; return { say: pick(['ok back to it', 'yep']), start: true, changed: true } }
      if (c.asked && /^(?:yes|yeah|yep|sure|ok|okay|fine|go for it|that works|alright|yea)\b/.test(text)) { c.swap = c.asked; c.asked = null; return { say: pick(['ok cool', 'alright']), changed: true } }
      if (c.state === 'talk') return o.addressed || now - c.spokeAt < MIN ? this.talk(name, text, o, jobs) : null
      const more = change(text, { talking: true })
      if (more.materials) return { say: pick(['ok, rest of it like that then', 'can do, from here on']), materials: more.materials, changed: true }
      if ((more.grow || more.dims || more.size) && /\b(?:make|bigger|smaller|should)\b/.test(text)) return { say: pick(['bit late for that lol, next one', 'already started, next one ill go with that']) }
      return null
    }
    const r = read(text)
    if (!r || !o.addressed) return null
    if (c && this.working) return { say: `still building with ${c.with}, after that` }
    if (o.busy) return { say: pick(['in a bit, kinda busy', 'sure but not right now']) }
    this.current = { with: name, idea: {}, state: 'talk', jobs: {}, at: now, spokeAt: now }
    if (r.idea.open) {
      const s = o.suggest?.() || 'house'
      Object.assign(this.current.idea, { purpose: s, concept: '', word: { lookout: 'tower' }[s] || s, open: true })
      return { say: pick([`sure, what are you thinking? i could go for a ${this.current.idea.word}`, `im in. a ${this.current.idea.word} maybe?`]), changed: true }
    }
    this.apply(r.idea, name, o)
    return this.propose(o, pick(['sure.', 'im in.', 'yeah lets do it.']))
  }

  /** Still settling what it will be. */
  talk (name, text, o, jobs) {
    const c = this.current
    const kind = c.idea.open && kindIn(text)
    const more = jobs ? {} : change(text, { talking: true }) // "you get the stone" says who, not what it is made of
    if (kind) Object.assign(more, { purpose: kind.purpose, concept: kind.concept, word: kind.word }, kind.size && !more.size ? { size: kind.size } : {})
    if (Object.keys(more).length) {
      delete c.idea.open
      const cant = this.apply(more, name, o)
      return this.propose(o, cant || pick(['ok.', 'sure.', 'good idea.', 'alright.']))
    }
    if (GO.test(text) && c.idea.open) { delete c.idea.open; return this.propose(o, 'ok.') } // "sure" to its suggestion: now the details
    if (GO.test(text)) return this.go(o)
    if (jobs) return { say: `${this.jobLine(o) || 'ok'}. start?`, changed: true }
    if (/\b(?:you decide|up to you|whatever you|what do you think|your call|surprise me|i do not (?:care|mind))\b/.test(text)) { delete c.idea.open; return this.plan ? this.go(o) : this.propose(o, 'ok.') }
    if (PROGRESS.test(text) && this.plan) return { say: `${needs(this.plan.materials, 4)} all in all` }
    return null
  }

  /** Takes what they said into the idea. Returns a line when part of it can't be done. */
  apply (more, name, o) {
    const i = this.current.idea
    let say = null
    for (const k of ['purpose', 'word', 'size', 'dims', 'roof', 'porch', 'chimney', 'height']) if (more[k] !== undefined && more[k] !== null) i[k] = more[k]
    if (more.concept !== undefined) i.concept = more.concept
    if (more.size || more.purpose) { if (!more.dims) delete i.dims; delete i.height }
    if (more.height) i.height = more.height
    if (more.grow) { const [w, d] = i.dims || (this.plan ? [this.plan.size.w, this.plan.size.d] : [7, 7]); i.dims = [w + 2 * more.grow, d + 2 * more.grow] }
    if (more.rise) i.height = (i.height || this.plan?.size.h || 4) + more.rise
    if (more.materials) i.materials = { ...i.materials, ...more.materials }
    if (more.place) {
      const at = o.where?.(more.place, name)
      if (at) { i.at = { x: at.x, y: at.y, z: at.z }; i.spot = more.place } else if (more.place !== 'here') say = more.place === 'there' ? 'cant tell which spot you mean, stand on it and say here.' : `dont know where ${more.place.replace(/^my /, 'your ').replace(/^the /, 'the ')} is. stand there and say here.`
    }
    if (more.cant) say = `cant do ${more.cant} yet, rest is fine.`
    return say
  }

  /** What it has in mind now, with real numbers when it can see the spot. */
  propose (o, lead) {
    const c = this.current
    c.spokeAt = o.now
    c.seed ||= `${c.with}|${o.now}`
    // Wood that grows here, when they didn't say: nobody walks half an hour for the other kind.
    if (!c.idea.materials && o.woodNear && !/castle|bunker/.test(c.idea.concept || '') && !o.carries) c.idea.wood = o.woodNear
    const r = o.plan({ ...c.idea, seed: c.seed, with: [c.with] })
    if (!r) { // out of sight from here
      this.plan = null
      return { say: `${lead} i gotta see the spot first. ok if i go look?`, changed: true }
    }
    if (!r.ok) { this.plan = null; return { say: `${lead} but theres no room for it here. got a better spot?`, changed: true } }
    this.plan = r.plan
    const [w, d] = c.idea.dims || []
    const cut = w && (r.plan.size.w < Math.min(w, d) || Math.max(r.plan.size.w, r.plan.size.d) < Math.max(w, d))
    return { say: [`${lead} ${describe(r.plan, c.idea)}?${cut ? ' thats as big as i can do' : ''}`, `${needs(r.plan.materials)}. ${this.offerJobs(r.plan)}`], changed: true }
  }

  /** Who could get what: the bot offers to take the biggest pile. */
  offerJobs (plan) {
    const c = this.current
    if (Object.keys(c.jobs).length) return `${this.jobLine({ remaining: () => ({ counts: plan.materials }) })}. start?`
    const sums = {}
    for (const [m, n] of Object.entries(plan.materials)) sums[GROUP(m)] = (sums[GROUP(m)] || 0) + n
    const groups = Object.entries(sums).filter(([, n]) => n >= 6).sort((a, b) => b[1] - a[1]).map(([g]) => g)
    c.offered = groups.length > 1 ? { [groups[0]]: 'me', [groups[1]]: 'them' } : {}
    return groups.length > 1 ? `i get ${groups[0]}, you ${groups[1]}?` : 'start?'
  }

  assign (jobs) {
    const c = this.current
    c.offered = null
    if (jobs.all) { c.jobs = Object.fromEntries(['wood', 'stone', 'glass', 'dirt'].map((g) => [g, jobs.all])); return }
    for (const [g, who] of Object.entries(jobs)) c.jobs[g] = who
    // "Ill get the wood": then the rest is the bot's.
    for (const g of ['wood', 'stone', 'glass', 'dirt']) c.jobs[g] ||= 'me'
  }

  jobLine (o) {
    const counts = o.remaining?.()?.counts || this.plan?.materials || {}
    const groups = [...new Set(Object.entries(counts).filter(([, n]) => n > 0).map(([m]) => GROUP(m)))]
    const of = (who) => groups.filter((g) => (this.current.jobs[g] || 'me') === who)
    const [a, b] = [of('me'), of('them')]
    return [a.length ? `i get the ${list(a)}` : '', b.length ? `you get the ${list(b)}` : ''].filter(Boolean).join(', ')
  }

  go (o) {
    const c = this.current
    if (c.offered && Object.keys(c.offered).length) this.assign(c.offered)
    c.offered = null
    c.startedAt = o.now
    c.got = {}
    c.tries = {}
    if (!this.plan) { c.state = 'look'; return { say: pick(['ok, going to have a look', 'alright, checking the spot']), start: true, changed: true } }
    c.state = 'work'
    const plan = this.plan
    this.plan = null
    return { say: pick(['ok lets go', 'alright, on it', 'nice, starting']), start: true, plan, changed: true }
  }

  /**
   * The next thing to do for it, or null (nothing to do right now, or something else is under way).
   * v: { now, inv, plan (building.js, under way), finished (the plan is built), remaining: { counts, missing }, soon: { item: n } (the next few dozen blocks),
   * near (the other one: blocks away, null = out of sight), online, fetching, last: { action, ok, code, at }, wood (another
   * wood it has or sees), at (distance to the spot), site (distance to the building), draw(idea),
   * forward() (building.bringForward) }
   * → { name?, args?, why?, say?, obtain?, plan?, swap?, done?, hold? }
   */
  move (v) {
    const c = this.current
    if (!c || !this.working) return null
    if (c.state === 'look') {
      const spot = c.idea.at
      if (spot && v.at > 12) return { name: 'moveToBlock', args: { x: spot.x, y: spot.y, z: spot.z, range: 6 }, why: `Going to look at the spot for the ${c.idea.word}.` }
      const r = v.draw({ ...c.idea, seed: c.seed, with: [c.with] })
      if (!r?.ok) { this.current = null; return { say: `no good spot there for a ${c.idea.word}, lets find another one`, done: 'off' } }
      this.plan = r.plan
      c.state = 'talk'; c.spokeAt = v.now
      return { say: [`ok this works. ${describe(r.plan, c.idea)}?`, `${needs(r.plan.materials)}. ${this.offerJobs(r.plan)}`] }
    }
    if (!v.plan) { // the last block went in (or someone dropped the plan with !build cancel)
      const ok = Boolean(v.finished)
      if (ok) this.done.push({ with: c.with, word: c.idea.word, at: v.now })
      this.current = null
      return ok ? { done: 'built', say: pick([`done! what do you think ${c.with}`, 'and thats it, looks good', 'finished. not bad']) } : { done: 'off' }
    }
    if (c.swap) { const s = c.swap; c.swap = null; c.tries = {}; return { swap: s } }
    const short = Object.entries(v.soon).filter(([m, n]) => (v.inv[m] || 0) < n).map(([m]) => m)
    if (!short.length) { c.waiting = null; return { name: 'build', args: { maxBlocks: 30 }, why: `Building the ${c.idea.word} with ${c.with}.` } }
    if (v.fetching) return null // on its way to get it
    // What it went for came in too thin: once more, then with something else.
    const m = short.sort((a, b) => /_log$/.test(a) - /_log$/.test(b))[0] // planks eat the logs, so the logs come last
    const mine = (item) => (c.jobs[GROUP(item)] || 'me') === 'me' || !v.online
    if (!mine(m)) {
      const w = c.waiting?.item === m ? c.waiting : (c.waiting = { item: m, since: v.now, had: v.inv[m] || 0 })
      if ((v.inv[m] || 0) > w.had) { w.had = v.inv[m]; w.since = v.now }
      if (!w.asked) { w.asked = v.now; return { say: `${c.with} got the ${GROUP(m)}? need ${roughly(v.remaining.missing[m] || v.soon[m])} ${shortName(m)}` } }
      // What can go in without it, then its own share for the rest.
      const n = v.forward?.() || 0
      if (n > 0) return { name: 'build', args: { maxBlocks: Math.max(5, Math.min(30, n)) }, why: `Building what goes without ${c.with}'s ${GROUP(m)}.` }
      const other = Object.keys(v.remaining.missing).filter((x) => mine(x) && (c.tries[x] || 0) < 2 && (v.inv[x] || 0) < Math.min(128, v.remaining.counts[x]))[0]
      if (other) return this.fetch(other, v)
      if (v.now - w.since > 100000) { c.jobs[GROUP(m)] = 'me'; c.waiting = null; return { say: pick([`ill get some ${GROUP(m)} myself then`, `no worries, ill grab the ${GROUP(m)}`]) } }
      return { name: v.site > 12 ? 'moveToBlock' : 'wait', args: v.site > 12 ? { ...v.plan.origin, range: 5 } : { seconds: 4 }, why: `Waiting for ${c.with} to bring the ${GROUP(m)}.` }
    }
    if ((c.tries[m] || 0) >= 2) {
      const other = GROUP(m) === 'wood' && v.wood && !m.startsWith(v.wood) ? m.replace(/^.*?_(log|planks|fence)$/, `${v.wood}_$1`) : null
      if (!c.askedAt) {
        c.askedAt = v.now
        c.asked = other && { from: m, to: other }
        return { say: other ? `cant find any ${shortName(m)} around, is ${v.wood.replace(/_/g, ' ')} ok?` : `cant find any more ${shortName(m)}. got some ${c.with}?` }
      }
      if (v.now - c.askedAt > 60000) {
        c.askedAt = 0
        if (c.asked) { const s = c.asked; c.asked = null; c.tries = {}; return { swap: s, say: 'ill just go with it' } }
        c.state = 'hold'
        return { hold: true, say: `ill leave the ${c.idea.word} for now, no ${shortName(m)}. say continue when we have some` }
      }
      return v.near !== null ? { name: 'wait', args: { seconds: 4 }, why: `Out of ${shortName(m)}: waiting for an answer.` } : { name: 'wait', args: { seconds: 8 }, why: `Out of ${shortName(m)}.` }
    }
    return this.fetch(m, v)
  }

  /** As much of it as the rest of the build takes, up to two stacks a trip. */
  fetch (m, v) {
    const c = this.current
    const have = v.inv[m] || 0
    if (c.got[m] === undefined || have > c.got[m]) c.tries[m] = 0
    c.got[m] = have
    c.tries[m] = (c.tries[m] || 0) + 1
    c.askedAt = 0
    return { obtain: { item: m, count: Math.min(128, Math.max(v.remaining.counts[m] || 0, v.soon[m] || 0)) } }
  }

  /** They gave it something: is it for the build? Then it goes on, also when it had put it aside. */
  received (name, item, count, needed = {}) {
    const c = this.current
    if (!this.isWith(name) || !['work', 'hold'].includes(c.state) || !Object.keys(needed).some((m) => m === item || (GROUP(m) === GROUP(item) && /_(log|planks)$|stone|slate|^sand$|^dirt$/.test(item)))) return false
    if (c.state === 'hold') { c.state = 'work'; c.tries = {} }
    c.askedAt = 0
    c.brought ||= {}
    c.brought[GROUP(item)] = (c.brought[GROUP(item)] || 0) + count
    if (c.waiting) c.waiting.since = Date.now()
    return true
  }

  /** "stop": it leaves the building where it is until someone says to go on. */
  pause () { if (this.working) { if (this.current.state === 'look') this.current = null; else this.current.state = 'hold' } }

  progress (o) {
    const r = o.remaining?.()
    if (!r) return 'just getting started'
    const miss = Object.fromEntries(Object.entries(r.missing).filter(([, n]) => n > 0))
    return `${o.percent}% done. ${Object.keys(miss).length ? `still need ${needs(miss)}. ${this.jobLine(o)}` : 'got everything, just placing now'}`
  }

  /** For the state and the chat. */
  line () {
    const c = this.current
    if (!c || (c.state === 'talk' && Date.now() - c.spokeAt > 5 * MIN)) return null
    if (c.state === 'talk') return `Talking over a build with ${c.with}: ${this.plan ? describe(this.plan, c.idea) : c.idea.word}. Not started yet.`
    const theirs = Object.entries(c.jobs).filter(([, who]) => who === 'them').map(([g]) => g)
    return `Building a ${c.idea.word} together with ${c.with}${c.state === 'hold' ? ' (on hold)' : ''}${theirs.length ? `; ${c.with} brings the ${list(theirs)}, you get the rest` : ''}.`
  }

  notesFor (name) {
    const was = this.done.filter((d) => low(d.with) === low(name)).slice(-2)
    return was.length ? [`You and ${name} built ${list(was.map((d) => `a ${d.word}`))} together.`] : []
  }

  toJSON () {
    const c = this.current
    return { current: c && ['work', 'hold'].includes(c.state) ? c : null, done: this.done }
  }
}
const shortName = short

module.exports = { Joint, read, change, split, describe, needs, blockFor, GROUP }
