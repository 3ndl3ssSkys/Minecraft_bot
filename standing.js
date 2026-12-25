'use strict'

/**
 * standing.js — requests with a "when" in them, kept for as long as they take.
 *
 * "when you get some iron can you bring me 10", "whenever you find diamonds save me a few", "let me know if you see a
 * village", "remind me in 10 minutes to sleep", "every night check the base", "make sure we always have food",
 * "tomorrow help me with the roof", "when you have time build a dock". tasks.js does things now or soon and forgets
 * them within the hour; these wait for their moment, across restarts, and are done when it comes:
 *
 *   have     it has the thing (counted in its pockets, over what it was carrying when asked)
 *   see      it sees the thing (a village, a spawner, horses)
 *   join     that player comes online again
 *   at       a time from now ("in 10 minutes")
 *   every    each so often ("every 20 minutes"), or each night / morning
 *   phase    the next night, morning, evening
 *   date     tomorrow (the real one: that is what people mean when they say it in chat)
 *   idle     when nothing else is on ("when you have time", "no rush")
 *   stock    the shared chest is running low on something
 *
 * Whether it says yes: willing(). Someone it likes, yes; someone it has no feelings about, yes when it's little work
 * and no danger; someone it can't stand, no. It is asked again when the moment comes: a lot can happen in between.
 *
 * The answer to someone it hates (standoff): why not (what they did), what would change its mind, and what it keeps to
 * itself. Pure functions and one small class, tested in test/standing.test.js.
 */

const MIN = 60000
const EASY = new Set(['trivial', 'small'])
const SAFE = new Set(['none', 'low'])
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, 'a few': 5, few: 5, 'a couple': 2, 'a couple of': 2, couple: 2, 'half an': 0.5, 'half a': 0.5 }
const N = '(\\d+(?:\\.\\d+)?|a few|few|a couple of|a couple|half an|half a|an?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty)'
const UNIT = '(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)'
const unitMs = (u) => (/^s/.test(u) ? 1000 : /^h/.test(u) ? 60 * MIN : MIN)
const num = (w) => (Number.isFinite(Number(w)) ? Number(w) : NUM[w] ?? 1)

const TELL = /\b(?:let me know|tell me|message me|ping me|call me|shout|warn me|say (?:so|something)|(?:give|send) me (?=an? (?:update|status|report)\b|updates\b))/
const QUESTION = /^(?:what|where|why|how|who|which|are|do|did|does|is|have|has|am|was|were)\b/
// Loose words for things, and the item (or the end of its name) they stand for.
const LOOSE = { iron: 'iron_ingot', gold: 'gold_ingot', copper: 'copper_ingot', netherite: 'netherite_ingot', lapis: 'lapis_lazuli', wood: 'log', logs: 'log', planks: 'planks', wool: 'wool', food: 'food', torches: 'torch', tools: 'pickaxe', arrows: 'arrow', stone: 'cobblestone', dirt: 'dirt' }
const REMIND = /\bremind (me|us)\b/
const AGAIN = /\b(?:whenever|every ?time|each time|any ?time|always|from now on)\b/

/** The item a piece of text is about: the real name when there is one, else what a loose word stands for. */
function itemFor (registry, text) {
  const hit = require('./chatcontext').mentioned(registry, text).find((m) => m.kind === 'thing')?.name
  const loose = String(text || '').toLowerCase().split(/[^a-z]+/).find((w) => LOOSE[w])
  if (hit && !(loose && ['iron', 'gold', 'copper'].includes(hit))) return hit
  return loose ? LOOSE[loose] : null
}

/** What is left of the request once the "when" is taken out. */
const tidy = (t) => t.replace(/\s+/g, ' ')
  .replace(/^[\s,.;!?-]+|[\s,.;!?-]+$/g, '')
  .replace(/^(?:then|so|and|also|but|ok|hey|yo)\b[\s,]*/, '')
  .replace(/^(?:can|could|would|will) (?:you|we)(?: please)?\s+/, '').replace(/^(?:please|just|maybe)\s+/, '')
  .replace(/\s+please$/, '').replace(/^[\s,]+|[\s,]+$/g, '').trim()

// "i'll bring you a diamond in 5 min" is what they will do: a promise, not a job.
const THEIRS = /^(?:(?:ok|yeah|yes|sure|hey|yo|bro|and|then|alright)\b[ ,]*)*(?:i|we)(?:'ll|'m| will| am| can| might| may| could| shall)?(?: going to| gonna| probably| just| maybe| also| try to)* (?:bring|give|get|make|come|go|be|help|build|meet|join|log|hop|do|send|trade|show|drop|leave|craft|mine|grab|fetch|be back)\b/

/**
 * The "when" in a request (plain English: slang.plain first).
 * @param {{ now?: number, findItem?: (text: string) => string|null }} o
 * @returns {{ when: object, repeat: boolean, act: 'say'|'task', rest: string }|null}
 */
function parse (text, { now = Date.now(), findItem = () => null } = {}) {
  const t = String(text || '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()
  if (!t || t.length > 240) return null
  const again = AGAIN.test(t)
  const cut = (m) => tidy(`${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`)
  const act = TELL.test(t) || REMIND.test(t) ? 'say' : 'task'
  const said = (rest) => tidy(rest.replace(TELL, ' ').replace(REMIND, ' ').replace(/^\s*(?:to|that|about)\b/, ' '))
  // "what are you doing later" is a question, not a job for later.
  const make = (when, rest, repeat = again) => (act === 'task' && (QUESTION.test(rest) || THEIRS.test(rest)) ? null : { when, repeat: Boolean(repeat), act, rest: act === 'say' ? said(rest) : rest })
  let m

  // Keep something in stock: "make sure we always have torches", "keep the chest stocked with food".
  m = t.match(/\bkeep (?:the |our |my |this )?(?:\w+ )?(?:chest|barrel|storage|base|house|us)? ?(?:stocked|full|filled|supplied|topped up) (?:up )?(?:with|of|on) (.+)$/) ||
    t.match(/\bmake sure (?:we|there is|there are|i|the chest)(?: always| still)? (?:have|has|is|are|got)?(?: always)? ?(?:enough |some |plenty of )?(.+?)(?: in (?:the|our) (?:chest|storage|base))?$/)
  if (m) {
    const item = findItem(m[1]) || (/\bfood\b/.test(m[1]) ? 'food' : null)
    if (item) return { when: { type: 'stock', item, count: Number(m[1].match(/\b(\d+)\b/)?.[1]) || (item === 'food' ? 16 : 32) }, repeat: true, act: 'task', rest: tidy(t) }
  }

  // It sees something: "let me know if you see a village".
  m = t.match(/\b(?:if|when|whenever|once|every time|next time)(?: ever)? you(?: ever)? (?:see|spot|find|notice|come across|run into|pass|discover)(?: any| some| a| an| the| another)* ([a-z' ]+?)(?=$|[,.;!?]| let me| tell me| message me| ping me| please| can you| could you| then )/)
  if (m && act === 'say') return make({ type: 'see', what: m[1].trim().replace(/s$/, '') }, cut(m))

  // It has something: "when you get iron, bring me 10".
  m = t.match(/\b(?:if|when|whenever|once|as soon as|every time|next time)(?: ever)? you(?: ever)?(?: have| get| got| find| mine| make| craft| collect| gather)(?: (?:enough|some|any|spare|extra|more|a few|a|an|the|your|like|at least|\d+))* ([a-z' ]+?)(?=$|[,.;!?]| (?:can|could|please|give|bring|save|drop|put|let|tell|message|then|for me|in the|make|craft|leave|keep|trade|get|grab|build|come|help|go)\b)/)
  if (m && !/^(?:free |spare )?(?:time|chance|moment|minute|min|second|sec)\b/.test(m[1])) {
    const item = findItem(m[1])
    if (item) {
      const least = Number(m[0].match(/\b(\d+)\b/)?.[1]) || 0
      const rest = cut(m)
      const want = Number(rest.match(/\b(\d+)\b/)?.[1]) || 0
      return make({ type: 'have', item, count: Math.max(least, want, 1) }, rest)
    }
  }
  m = t.match(/\bfrom now on\b/)
  if (m) {
    const rest = cut(m)
    const item = /\b(?:give|bring|save|share|drop|leave)\b/.test(rest) ? findItem(rest) : null
    if (item) return make({ type: 'have', item, count: Number(rest.match(/\b(\d+)\b/)?.[1]) || 4 }, rest, true)
  }

  // They come back: "when i log on tell me what you did".
  m = t.match(/\b(?:when|whenever|every time|each time|once|next time|as soon as) i (?:log ?(?:on|in|back on|back in)|get (?:on|online|back|home)|come (?:back|online|on|home)|join|rejoin|am (?:back|on|online|home))(?: again)?\b/)
  if (m) return make({ type: 'join' }, cut(m))

  // Each so often.
  m = t.match(new RegExp(`\\bevery ${N}? ?${UNIT}\\b`))
  if (m && !/^\s*$/.test(m[0])) return make({ type: 'every', ms: Math.max(MIN, num(m[1] || 1) * unitMs(m[2])), at: now + Math.max(MIN, num(m[1] || 1) * unitMs(m[2])) }, cut(m), true)
  m = t.match(/\b(?:every|each) (?:single )?(night|evening|morning|day)\b/)
  if (m) return make({ type: 'phase', phase: m[1] === 'day' ? 'morning' : m[1] }, cut(m), true)

  // At a time.
  m = t.match(new RegExp(`\\b(?:in|after) (?:like |about |around )?${N} ?${UNIT}\\b`))
  if (m) return make({ type: 'at', at: now + num(m[1]) * unitMs(m[2]) }, cut(m), false)
  m = t.match(/\b(?:by |until )?tomorrow\b/)
  if (m && !/\b(?:see you|bye|back|be on|play) tomorrow\b/.test(t)) return make({ type: 'date', after: nextDay(now) }, cut(m), false)
  m = t.match(/\b(?:tonight|at night|when it (?:is|gets) (?:dark|night)|(?:at|by) (?:dusk|sunset|night)|this evening)\b/)
  if (m && !/\bgood night\b/.test(t)) return make({ type: 'phase', phase: /evening|dusk|sunset/.test(m[0]) ? 'evening' : 'night' }, cut(m))
  m = t.match(/\b(?:in the morning|at (?:dawn|sunrise)|when it (?:is|gets) (?:day|light|morning)|when the sun (?:is up|comes up|rises))\b/)
  if (m) return make({ type: 'phase', phase: 'morning' }, cut(m))

  // Whenever suits it.
  m = t.match(/\b(?:when(?:ever)? you (?:have|get|got|find) (?:some |the |a bit of |an? )?(?:free |spare )?(?:time|chance|moment|minute|min|second|sec)\b|when(?:ever)? you are (?:free|done|bored|finished|not busy|less busy)|when(?:ever)? you (?:can|feel like it|want)|if you (?:have|get|got) (?:some |the |a )?(?:time|chance|moment)|no rush|no hurry|at some point|eventually|some ?time|one day|some day|later on|later)\b/)
  if (m && !/\b(?:see you|talk to you|bye|maybe|be back) later\b|\bnot later\b|\blater than\b/.test(t)) return make({ type: 'idle' }, cut(m), false)
  return null
}

/** Midnight tonight, local time. */
function nextDay (now) {
  const d = new Date(now)
  d.setHours(24, 0, 0, 0)
  return d.getTime()
}

const PHASES = { morning: (t) => t < 2500 || t >= 23500, evening: (t) => t >= 11500 && t < 13200, night: (t) => t >= 13000 && t < 22500 }

/** "whenever you have iron ingots", "in 10 minutes", for prompts and answers. */
function whenText (w, repeat = false, now = Date.now()) {
  const nice = (s) => String(s).replace(/_/g, ' ')
  switch (w.type) {
    case 'have': return `${repeat ? 'whenever' : 'when'} you have ${w.count > 1 ? `${w.count} ` : ''}${nice(w.item)}`
    case 'see': return `${repeat ? 'whenever' : 'when'} you see ${nice(w.what)}`
    case 'join': return `${repeat ? 'every time' : 'when'} they come online`
    case 'every': return `every ${Math.round(w.ms / MIN)} min`
    case 'at': return w.at > now ? `in ${Math.max(1, Math.round((w.at - now) / MIN))} min` : 'now'
    case 'phase': return `${repeat ? 'every' : 'at'} ${w.phase}`
    case 'date': return 'tomorrow'
    case 'stock': return `keep ${w.count} ${nice(w.item)} in stock`
    default: return 'when you have time'
  }
}

/**
 * Would it do this for them, later on? Liking decides for someone it likes or can't stand; in between it depends on
 * how much work and danger it is.
 * @param {{ affinity: number, hostile: boolean, role: string, effort: string, risk: string, helpful?: number, obey?: number, valuable?: boolean }} v
 * @returns {{ yes: boolean, why: string }}
 */
function willing (v) {
  const { affinity = 50, hostile = false, role = 'player', effort = 'medium', risk = 'low', helpful = 0.6, obey = 0, valuable = false } = v
  if (hostile) return { yes: false, why: 'after what they did to you' }
  if (obey >= 0.75) return { yes: true, why: 'you do what they ask' }
  if (affinity < 28) return { yes: false, why: "you can't stand them" }
  const easy = EASY.has(effort) && SAFE.has(risk) && !valuable
  if (affinity >= 58 || (role === 'owner' && affinity >= 40)) {
    if (risk === 'high' && affinity < 72) return { yes: false, why: "it's dangerous, and you're not that close" }
    if (effort === 'huge' && affinity < 72) return { yes: false, why: "that's a huge job, more than you'd do for them" }
    return { yes: true, why: 'you like them' }
  }
  if (affinity < 43) return easy && effort === 'trivial' && helpful >= 0.7 ? { yes: true, why: "it's nothing, even for them" } : { yes: false, why: "you don't like them enough to do them favours" }
  if (easy) return { yes: true, why: "it's little work" }
  return { yes: false, why: valuable ? "that's worth too much to give to someone you hardly know" : SAFE.has(risk) ? "that's a lot of work for someone you hardly know" : "it's risky, for someone you hardly know" }
}

const VALUABLE = /diamond|netherite|emerald|golden_apple|totem|elytra|ender_pearl|beacon|nether_star/
const GIVE = /\b(?:give|bring|hand|toss|drop|save|share|get|grab|fetch|leave|pass|spare|keep)\b/

/**
 * What is asked for, once the "when" is off, as a request tasks.js and requests.js can take:
 * { kind, description, item, count, target, effort, risk, valuable }.
 */
function requestOf (o, { from = '', findItem = () => null } = {}) {
  const t = o.rest || ''
  const w = o.when
  const r = { kind: 'other', description: t, item: '', count: 0, target: '', effort: 'small', risk: 'low', valuable: false }
  if (o.act === 'say') return { ...r, description: t ? `tell them: ${t}` : 'let them know', effort: 'trivial', risk: 'none' }
  if (w.type === 'stock') return { ...r, description: t || `keep ${w.count} ${String(w.item).replace(/_/g, ' ')} in stock`, item: w.item, count: w.count, valuable: VALUABLE.test(w.item) }
  const n = Number(t.match(/\b(\d+)\b/)?.[1]) || 0
  const item = findItem(t) || (w.type === 'have' ? w.item : null)
  if (item && GIVE.test(t)) {
    // From what it has by then ("when you get iron, bring me 10"), or something to go and get at that time.
    const have = w.type === 'have'
    const count = n || (have ? w.count : 1)
    return { ...r, kind: have ? 'give_item' : 'gather', item, count, target: from, effort: have ? 'trivial' : count > 32 ? 'medium' : 'small', valuable: VALUABLE.test(item) }
  }
  if (/\b(?:follow|stay with|stick with) me\b/.test(t)) return { ...r, kind: 'follow', target: from, effort: 'trivial' }
  if (/^(?:come|meet)\b|\bcome (?:to me|over|here|back|find me)\b|\bmeet me\b/.test(t)) return { ...r, kind: 'come', target: from, effort: 'trivial' }
  if (/\b(?:guard|protect|defend|watch my back)\b/.test(t)) return { ...r, kind: 'protect', target: from, effort: 'medium', risk: 'medium' }
  if (/\b(?:kill|attack|fight|hunt)\b/.test(t)) return { ...r, effort: 'medium', risk: /dragon|wither|warden|raid/.test(t) ? 'high' : 'medium' }
  if (/\b(?:build|make a (?:house|base|farm|wall|road|bridge)|terraform|clear out)\b/.test(t)) return { ...r, kind: 'build', effort: /\b(?:castle|city|huge|giant|whole|entire|village)\b/.test(t) ? 'huge' : 'large' }
  if (/\b(?:mine|dig|strip ?mine|explore|look for|search|find)\b/.test(t)) return { ...r, effort: 'medium', risk: /nether|\bend\b|deep dark|ancient city/.test(t) ? 'high' : 'low' }
  return r
}

let seq = 0
const FILL = '(?:(?:actually|oh|ok|okay|wait|no|nah|hey|yo|and|but) )*'
const TAKES_BACK = new RegExp(`^${FILL}(?:never ?mind(?: that| it)?|forget (?:about )?(?:it|that)|do not (?:bother|worry about it)|no need|you do not (?:have|need) to(?: any ?more)?|` +
  'i do not need (?:it|that|them|any) any ?more|(?:(?:it is )?fine )?i (?:already )?(?:got|found) (?:it|some|them|one)(?: already| myself)+)(?: (?:thanks|thank you|now|any ?more|bro|man|dude))*$')
/** "nvm", "forget it", "you don't have to", "got it myself": they take back the last thing they asked. Plain English in. */
const takesBack = (text) => TAKES_BACK.test(String(text || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim())

class Standing {
  constructor (data = {}) {
    this.list = data.list || [] // { id, from, said, when, repeat, act, rest, req, at, last, times }
    seq = this.list.reduce((a, x) => Math.max(a, x.id || 0), seq)
  }

  /** Keep a request. The same one again replaces the old one. */
  add (from, o, { said = '', req = null, now = Date.now(), base = 0, day = null } = {}) {
    const key = (x) => `${x.from.toLowerCase()}|${x.when.type}|${x.when.item || x.when.what || x.when.phase || ''}|${x.rest}`
    const e = { id: ++seq, from, said: String(said).slice(0, 200), when: { ...o.when }, repeat: Boolean(o.repeat), act: o.act, rest: o.rest, req, at: now, last: 0, times: 0, ...(base ? { base } : {}), ...(day === null ? {} : { day }) }
    this.list = this.list.filter((x) => key(x) !== key(e))
    this.list.push(e)
    const theirs = this.list.filter((x) => x.from.toLowerCase() === from.toLowerCase())
    if (theirs.length > 8) this.list.splice(this.list.indexOf(theirs[0]), 1)
    if (this.list.length > 30) this.list.shift()
    return e
  }

  /**
   * The ones whose moment is now.
   * @param {object} v now, day (game day), time (ticks), inv {name: n}, online (Set of names, lower case),
   *   joined (Map name → when), sees (names of kinds and blocks and creatures in sight), idle, stock ({item: n} in the
   *   shared chest, or null when there's none to look into), foodCount
   */
  due (v) {
    const now = v.now ?? Date.now()
    const have = (item) => (item === 'food' ? v.foodCount || 0 : Object.entries(v.inv || {}).filter(([n]) => n === item || n.endsWith(`_${item}`)).reduce((a, [, c]) => a + c, 0))
    return this.list.filter((e) => {
      const w = e.when
      const on = v.online?.has(e.from.toLowerCase())
      const joined = v.joined?.get(e.from.toLowerCase()) || 0
      // Told to them, handed to them or done with them: they have to be there.
      if (!on && (e.act === 'say' || ['give_item', 'come', 'follow', 'attack', 'protect'].includes(e.req?.kind) || w.type === 'join')) return false
      if (e.last && now - e.last < (w.type === 'every' ? w.ms : w.type === 'phase' ? 8 * MIN : 3 * MIN)) return false
      switch (w.type) {
        case 'have': return have(w.item) >= (e.base || 0) + w.count || (have(w.item) >= w.count && now - e.at > 3 * MIN && (e.base || 0) >= w.count)
        case 'see': return (v.sees || []).some((n) => n === w.what || n.replace(/_/g, ' ').includes(w.what) || w.what.includes(n.replace(/_/g, ' ')))
        case 'join': return joined > Math.max(e.at, e.last)
        case 'at': return now >= w.at
        case 'every': return now >= (w.at || 0) && now - e.last >= w.ms
        case 'date': return now >= w.after
        case 'phase': return PHASES[w.phase]?.(v.time ?? 6000) && (e.last || now - e.at > MIN)
        case 'idle': return Boolean(v.idle) && now - e.at > MIN
        case 'stock': return Boolean(v.stock) && (w.item === 'food' ? Object.entries(v.stock).filter(([n]) => v.isFood?.(n)).reduce((a, [, c]) => a + c, 0) : v.stock[w.item] || 0) < w.count / 2
        default: return false
      }
    })
  }

  /** It has been done (or dropped). */
  done (id, { now = Date.now(), drop = false } = {}) {
    const e = this.list.find((x) => x.id === id)
    if (!e) return null
    e.times++
    e.last = now
    if (e.when.type === 'every') e.when.at = now + e.when.ms
    if (drop || !e.repeat) this.list = this.list.filter((x) => x !== e)
    return e
  }

  /** They took it back: "never mind the iron", or everything of theirs. */
  cancel (from, text = '', now = Date.now()) {
    const t = String(text).toLowerCase()
    const theirs = this.list.filter((x) => x.from.toLowerCase() === from.toLowerCase())
    const words = (e) => `${e.when.item || ''} ${e.when.what || ''} ${e.rest}`.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3)
    // "never mind" with nothing named, right after asking: that one.
    const last = theirs.at(-1)
    const hit = theirs.find((e) => words(e).some((w) => t.includes(w))) || (last && now - last.at < 2 * MIN && t.length < 24 ? last : null)
    if (hit) this.list = this.list.filter((x) => x !== hit)
    return hit || null
  }

  of (from) { return this.list.filter((x) => x.from.toLowerCase() === String(from).toLowerCase()) }

  /** "Sam: bring them 10 iron ingots when you have 10 iron ingot". */
  lines (max = 4, from = null) {
    const list = from ? this.of(from) : this.list
    return list.slice(-max).map((e) => `${e.from}: ${e.act === 'say' ? `tell them${e.rest ? `: ${e.rest}` : ''}` : e.req?.description || e.rest || e.said} (${whenText(e.when, e.repeat)}${e.times ? `, done ${e.times}x` : ''})`)
  }

  toJSON () { return { list: this.list } }
}

/**
 * What to answer someone it has fallen out with: the reasons it has, what would put it right, and what to keep back.
 * @param {{ name: string, notes: Array<{ text: string, delta?: number, at?: number }>, stats: object, hostile: boolean, affinity: number, trust: number }} p
 * @param {{ kind?: string, item?: string, description?: string, effort?: string }} req
 * @param {{ temper?: number, forgiving?: number }} me
 * @returns {{ grievances: string[], amends: string|null, wary: string|null, text: string }}
 */
function standoff (p, req = {}, me = {}) {
  const bad = (p.notes || []).filter((n) => (n.delta ?? 0) < 0).slice(-3).map((n) => n.text)
  const st = p.stats || {}
  const griefs = [...new Set([
    st.killedMe ? `killed you${st.killedMe > 1 ? ` ${st.killedMe} times` : ''}` : '',
    ...bad.filter((t) => !/^killed you/.test(t))
  ].filter(Boolean))].slice(0, 2)
  const stole = (p.notes || []).some((n) => /took things|stole|chest/.test(n.text || ''))
  const forgiving = me.forgiving ?? 0.5
  let amends = null
  if (stole) amends = 'they could give back what they took'
  else if (st.killedMe) amends = forgiving >= 0.35 ? 'they could give your stuff back and leave you alone for a while' : null
  else if (forgiving >= 0.5) amends = 'an honest sorry, and leaving you alone for a bit, would be a start'
  // Being asked over by someone who has killed it is how a trap looks.
  const lure = ['come', 'follow', 'give_item'].includes(req.kind) || /\b(come|meet|follow|tp|teleport|where (are|do) you|your base)\b/.test(String(req.description || '').toLowerCase())
  const wary = p.hostile && lure ? 'it smells like a trap: they get you to come close or show what you have, then attack' : null
  const text = [
    `You're NOT doing it. ${griefs.length ? `You remember what ${p.name} did: ${griefs.join('; ')}.` : `You don't like ${p.name} and see no reason to do them favours.`}`,
    wary ? `Also, ${wary}. You can call that out.` : '',
    amends ? `If you want, name your price: ${amends}.` : '',
    `Answer what they actually asked, short and to the point, in your own way: cold, sarcastic or blunt, no lecture and no insults for the sake of it. Don't say where you are, where you live or what you carry.`
  ].filter(Boolean).join(' ')
  return { grievances: griefs, amends, wary, text }
}

module.exports = { parse, itemFor, whenText, requestOf, willing, Standing, standoff, PHASES, takesBack }
