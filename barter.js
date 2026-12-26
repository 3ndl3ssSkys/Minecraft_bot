'use strict'

/**
 * barter.js — trading with other players, by chat and by hand ("5 iron for a diamond?"). Villagers are trading.js.
 *
 *   read(text)      a line about trading: an offer (what they give, what they want), "what do you want for ...",
 *                   "want to trade?", or null
 *   worth(...)      what a thing is worth, in iron ingots: a table for what is mined and hunted, the recipe for the rest
 *   judge(...)      yes / no / another price: what it costs the bot to part with it, what the other thing is worth to it
 *                   now, and how much it likes the person
 *   Barter          one deal at a time, from the first word to the last item: who throws first (someone it trusts, or a
 *                   trifle: the bot does), what has arrived, what to say when it is short or the wrong thing, what
 *                   happens when nothing comes. It always keeps its own side, and hands things back when a deal is off.
 *
 * A deal is kept by counting its own pockets, so it doesn't matter how the things got there. The only action is
 * awaitTrade (stand there, look at them, pick up what they throw). together.js feeds it and does the talking.
 */

const { materialRank } = require('./util')

const MIN = 60000
const pick = (a) => a[Math.floor(Math.random() * a.length)]
const low = (s) => String(s || '').toLowerCase().replace(/^[.*]/, '')

// ---- what things are worth, in iron ingots ------------------------------------------------------------------------
const WORTH = {
  dirt: 0.01, cobblestone: 0.015, cobbled_deepslate: 0.015, stone: 0.02, gravel: 0.02, sand: 0.03, netherrack: 0.005, flint: 0.06, clay_ball: 0.05,
  coal: 0.15, charcoal: 0.12, raw_copper: 0.12, copper_ingot: 0.15, raw_iron: 0.9, iron_ingot: 1, raw_gold: 1.1, gold_ingot: 1.2, redstone: 0.12, lapis_lazuli: 0.25,
  quartz: 0.2, diamond: 8, emerald: 1.5, ancient_debris: 28, netherite_scrap: 30, netherite_ingot: 125, obsidian: 1, amethyst_shard: 0.3, glowstone_dust: 0.15,
  ender_pearl: 2.5, ender_eye: 4, blaze_rod: 3, blaze_powder: 1.5, ghast_tear: 6, nether_wart: 0.2, slime_ball: 0.8, magma_cream: 1.5, gunpowder: 0.5, string: 0.15,
  bone: 0.1, bone_meal: 0.03, spider_eye: 0.1, rotten_flesh: 0.01, leather: 0.5, feather: 0.1, ink_sac: 0.1, egg: 0.03, honeycomb: 0.5, phantom_membrane: 1.5,
  wheat: 0.06, wheat_seeds: 0.005, carrot: 0.06, potato: 0.05, beetroot: 0.04, apple: 0.3, sugar_cane: 0.08, melon_slice: 0.03, pumpkin: 0.15, sweet_berries: 0.03, kelp: 0.01,
  bread: 0.2, baked_potato: 0.12, golden_apple: 11, enchanted_golden_apple: 80, milk_bucket: 3.2, water_bucket: 3, lava_bucket: 3.4, glass: 0.05,
  saddle: 5, name_tag: 5, totem_of_undying: 40, elytra: 120, trident: 60, shulker_shell: 12, wither_skeleton_skull: 20, nether_star: 120, heart_of_the_sea: 30,
  nautilus_shell: 3, experience_bottle: 2, mace: 60, heavy_core: 45, breeze_rod: 5, wind_charge: 1.3, echo_shard: 6, turtle_scute: 2, chorus_fruit: 0.3, stick: 0.01
}
const WORTH_LIKE = [[/_(log|stem)$/, 0.08], [/_planks$/, 0.02], [/_wool$/, 0.15], [/_sapling$/, 0.05], [/_leaves$/, 0.01], [/^cooked_/, 0.25],
  [/^(beef|porkchop|mutton|chicken|rabbit|cod|salmon)$/, 0.15], [/_seeds$/, 0.01], [/^music_disc/, 4], [/_smithing_template$/, 10], [/_dye$/, 0.05],
  [/^(poppy|dandelion|\w+_tulip|cornflower|allium|oxeye_daisy|lily_of_the_valley|azure_bluet)$/, 0.03], [/_coral/, 0.1], [/potion$/, 2], [/^enchanted_book$/, 10]]

/** What one of a thing is worth. From its recipe when it isn't in the table (a chest is its planks and the work). */
function worth (registry, name, depth = 0, seen = new Set()) {
  if (WORTH[name] !== undefined) return WORTH[name]
  for (const [re, v] of WORTH_LIKE) if (re.test(name)) return v
  const id = registry?.itemsByName?.[name]?.id
  if (/^netherite_/.test(name)) return 125 + worth(registry, name.replace('netherite_', 'diamond_'), depth, seen)
  if (id === undefined || depth > 4 || seen.has(name)) return 0.3
  let best = null
  for (const r of registry.recipes?.[id] || []) {
    const ids = (r.inShape ? r.inShape.flat() : r.ingredients || []).map((x) => (x && typeof x === 'object' ? x.id : x)).filter((x) => x !== null && x !== undefined && x >= 0)
    if (!ids.length) continue
    const inside = new Set([...seen, name])
    const sum = ids.reduce((a, x) => a + worth(registry, registry.items[x]?.name, depth + 1, inside), 0) / (r.result?.count || 1)
    if (best === null || sum < best) best = sum
  }
  return best === null ? 0.3 : best * 1.05
}

// ---- in words ------------------------------------------------------------------------------------------------------
const SHORT = { iron_ingot: 'iron', gold_ingot: 'gold', copper_ingot: 'copper', netherite_ingot: 'netherite ingot', lapis_lazuli: 'lapis', cobblestone: 'cobble', raw_iron: 'raw iron', raw_gold: 'raw gold', raw_copper: 'raw copper' }
const MASS = /^(iron|gold|copper|lapis|cobble|dirt|coal|charcoal|sand|gravel|redstone|string|leather|bread|wheat|gunpowder|obsidian|flint|glass|stone|quartz|bone meal|netherrack|cooked \w+|beef|chicken|mutton|raw \w+|.* wool|.* planks|.* leaves|.* seeds|shears|.* (?:leggings|boots))$/

/** "5 iron", "a diamond", "12 oak logs". */
function amount (item, n) {
  const w = SHORT[item] || String(item || '').replace(/_/g, ' ')
  if (MASS.test(w)) return `${n} ${w}`
  if (n === 1) return `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`
  return `${n} ${/(?:ch|sh|s|x)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? w.replace(/y$/, 'ies') : `${w}s`}`
}

/** The same after "your" or "the": "diamond", "5 iron". */
const owned = (item, n) => amount(item, n).replace(/^an? /, '')

// ---- reading what they say ----------------------------------------------------------------------------------------
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20, 'a couple': 2, 'a couple of': 2, 'half a stack': 32, 'half a stack of': 32, 'a stack': 64, 'a stack of': 64, 'a dozen': 12 }
const COUNT = new RegExp(`^(?:(\\d{1,4}) ?(?:x )?(stacks?(?: of)?)?|(half a stack(?: of)?|a stack(?: of)?|a couple(?: of)?|a dozen|${Object.keys(WORDS).filter((w) => !w.includes(' ')).join('|')}) ?(stacks?(?: of)?)?)(?= |$) ?`)

/** "5 iron", "a stack of cobble", "your diamond", "some wood" → { item, count (null: they didn't say) } or null. */
function thing (phrase, findItem) {
  let p = String(phrase || '').toLowerCase().replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:like|about|maybe|just|only) /, '').replace(/ (?:please|though|then|or something|if you want|each|now|right now|you have|you got|i have|i got|from you|off you|of yours|of mine|for (?:it|that|them|this|those))$/g, '')
  let count = null
  let loose = false
  p = p.replace(/^another /, 'a ').replace(/^(?:your|my|that|this|the|those|these) /, () => { loose = true; return '' })
  const m = p.match(COUNT)
  if (m) {
    count = m[1] ? Number(m[1]) : WORDS[m[3]] ?? 1
    if (m[2] || m[4]) count *= 64
    p = p.slice(m[0].length)
  }
  p = p.replace(/^(?:some|any|a few|few|more|of) /, '').replace(/^(?:your|my|the|of) /, '')
  if (!p || p.split(' ').length > 5) return null
  const item = findItem(p)
  if (!item) return null
  if (count === null && loose && !/s$/.test(p)) count = 1 // "your diamond sword"
  return { item, count: count === 0 ? null : count, many: /s$/.test(p) }
}

const NOT_THIS = /\b(?:villagers?|traders?|librarian|cleric|trade (?:places|hits|blows|with (?:him|her|them|that|the))|trading hall)\b/
const LEAD = /^(?:(?:hey|yo|hi|hello|ok|okay|so|well|and|but|also|please|alright|bro|dude|man|cool|nice|hmm|maybe|then)[ ,]+)+/
const X = '([a-z0-9 _\'-]+?)'
const END = '(?:[?!. ]|$)*$'
// [pattern, what the first and second things are]
const OFFERS = [
  [`(?:i will |i would |i can |can i |could i |let me |want to |do you want to |will you let me )?(?:trade|swap|exchange|give|offer|sell|pay|do)(?: you) ${X} (?:for|and you give me|if you give me|if i (?:get|can have)|in exchange for|in return for) ${X}`, 'give', 'want'],
  [`(?:would|will|can|could|do) you (?:take|accept|want) ${X} (?:for|in exchange for) ${X}`, 'give', 'want'],
  [`(?:would|will|can|could) you (?:trade|swap|exchange|sell|give)(?: me)? ${X} (?:for|if i give you|in exchange for) ${X}`, 'want', 'give'],
  [`(?:can you |could you |will you |please )?(?:trade|swap|give|sell|get)(?: me) ${X} (?:for|and i will give you|and i give you|in exchange for|in return for) ${X}`, 'want', 'give'],
  [`(?:can i|could i|may i|i want to|i would like to|let me|i will|i want|i need|i would like)(?: have| get| buy| take)? ${X} (?:for|and i will give you|and i can give you|and i give you|i will give you|i can give you|in exchange for) ${X}`, 'want', 'give'],
  [`(?:do you |anyone |anybody |does anyone )?(?:want|need) ${X} for ${X}`, 'give', 'want'],
  [`(?:(?:do you )?want to |lets |let us |anyone |i am |i will |i would )?(?:trade|swap|exchange|trading|swapping)(?: my)? ${X} for ${X}`, 'give', 'want'],
  [`(?:how about |what about )?${X} for ${X}`, 'give', 'want']
].map(([re, a, b]) => [new RegExp(`^${re}${END}`), a, b])
const PRICE = [
  `(?:how much|what) (?:do you want|would you want|would you take|do you need|are you asking|will you take|is it|are they)?(?: for)? ?${X}`,
  `(?:can|could|may) i (?:buy|trade for) ${X}(?: (?:from|off) you)?`,
  `(?:are you |you )?selling ${X}`, `(?:would you )?sell me ${X}`,
  `(?:(?:do |have )?you )?(?:have|got) (?:any )?${X} (?:to trade|for trade|for sale|to sell)`,
  `i want to buy ${X}(?: (?:from|off) you)?`
].map((re) => new RegExp(`^${re}${END}`))
const OPEN = /^(?:(?:do you |you )?want to (?:trade|do a trade|swap)(?: (?:something|some stuff|stuff|with me|items))?|(?:are you |you )?(?:trading|up for (?:a trade|trading)|down (?:to trade|for a trade))|lets trade|let us trade|trade\?*|(?:do )?you (?:have|got) (?:anything|something|stuff|any stuff) (?:to|for) trade|(?:have|got) (?:anything|something) to trade|what (?:do you have|have you got|are you trading|do you need|can you trade)(?: (?:to|for) (?:trade|trading))?)(?: with me| bro| man| then)?[?!. ]*$/
const TRADE_WORD = /\b(?:trad(?:e|ing)|swap|exchange|sell|buy)\b/

/**
 * A line about trading. findItem(phrase) → an item name or null; madeOf(made, item) → whether item goes into making it:
 * "i need 3 iron for a bucket" is what it's for, not an offer.
 * @returns {{ kind: 'offer', give: {item,count}, want: {item,count} } | { kind: 'price', want } | { kind: 'open' } | null}
 */
function read (text, { findItem, names = [], madeOf = () => false } = {}) {
  let t = String(text || '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim()
  for (const n of names.filter(Boolean)) t = t.replace(new RegExp(`(?:^|[ ,]+)@?${String(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[ ,.!?])[ ,]*`, 'g'), ' ').trim()
  t = t.replace(LEAD, '')
  if (!t || t.length > 120 || NOT_THIS.test(t) || /\b(?:do not|did|was|were|should not|never)\b/.test(t)) return null
  const line = t.replace(/,/g, '')
  if (/ (?:for|and|if) | i (?:will|can) give you /.test(line)) {
    for (const [re, a, b] of OFFERS) {
      const m = line.match(re)
      if (!m) continue
      const one = thing(m[1], findItem)
      const two = thing(m[2], findItem)
      if (!one || !two) {
        const and = / and /.test(m[1]) || / and /.test(m[2])
        if (and && TRADE_WORD.test(line) && [...m[1].split(' and '), ...m[2].split(' and ')].every((x) => thing(x, findItem))) return { kind: 'offer', mixed: true }
        continue
      }
      if (one.item === two.item) return null
      if (a === 'want' && !TRADE_WORD.test(line) && !/ i (?:will |can )?give you /.test(line) && !/^(?:my|this|the)\b/.test(m[2]) && madeOf(two.item, one.item)) return null
      // "your diamond for my iron" says whose is whose, whatever the verb.
      const mine = /^(?:my|the \w+ i have)\b/
      const flip = (/^your\b/.test(m[1]) && a === 'give') || (mine.test(m[1]) && a === 'want') || (mine.test(m[2]) && b === 'want') || (/^your\b/.test(m[2]) && b === 'give')
      const sides = { [a]: one, [b]: two }
      return flip ? { kind: 'offer', give: sides.want, want: sides.give } : { kind: 'offer', give: sides.give, want: sides.want }
    }
  }
  if (OPEN.test(line) && (TRADE_WORD.test(line) || /\bneed\b/.test(line)) && !/^what do you need[?!. ]*$/.test(line)) return { kind: 'open' }
  for (const re of PRICE) {
    const m = line.match(re)
    const want = m && thing(m[1].replace(/^for /, ''), findItem)
    if (want) return { kind: 'price', want: { item: want.item, count: want.count ?? (want.many ? null : 1) } }
  }
  return null
}

const YES = /^(?:yes|yeah|yep|sure|ok|okay|deal|done|fine|alright|sounds good|that works|works for me|i am (?:down|in)|bet|agreed|good|fair|perfect|lets do it|let us do it|it is a deal|cool)\b(?!.*\b(?:but|if|not)\b)/
const NO = /^(?:no|nah|no deal|no thanks|too (?:much|expensive)|that is too much|never ?mind|forget it|not worth it|pass|i am good|cancel|rip off|scam|hell no|no way)\b/
const OFF = /\b(?:never ?mind|forget (?:it|about it|the trade)|cancel(?: the)?(?: trade| deal)?|(?:trade|deal) is off|no deal|do not want to trade|changed my mind)\b/
const YOU_FIRST = /\b(?:you (?:go |drop |throw |give )?(?:it |yours )?first|drop yours first|yours first)\b/
const ME_FIRST = /\b(?:i (?:go|will go|will drop|drop) first|me first|i will drop (?:mine|it) first)\b/
const COUNTER = new RegExp(`^(?:(?:no|nah|hmm|ok|okay|but|and|well|then)[ ,]+)*(?:how about|what about|make it|i will (?:do|give(?: you)?|pay)|i can (?:do|give(?: you)?)|i have(?: only)?|i only have|only|best i can do is|would you do|can you do|could you do|for)? ?${X}(?: (?:then|instead|is all i have|is all i got|max|tops))?${END}`)

/** An answer to what the bot asked for: { yes } | { no } | { count, item? } (another number) | { first } | null. */
function readAnswer (text, { findItem }) {
  const t = String(text || '').toLowerCase().replace(LEAD, (m) => (/\b(?:ok|okay|alright|cool|nice)\b/.test(m) && m.length === text.length ? m : '')).replace(/,/g, '').trim() || String(text || '').toLowerCase()
  if (OFF.test(t)) return { no: true, off: true }
  const full = String(text || '').toLowerCase().trim()
  const c = full.replace(/,/g, '').match(COUNTER)
  if (c) {
    const bare = c[1].match(/^(\d{1,4})(?: of them)?$/)
    if (bare) return { count: Number(bare[1]) }
    const th = /\d|\b(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|stack)\b/.test(c[1]) && thing(c[1], findItem)
    if (th && th.count) return { count: th.count, item: th.item }
  }
  if (YOU_FIRST.test(t)) return { first: 'me', yes: true }
  if (ME_FIRST.test(t)) return { first: 'them', yes: true }
  if (YES.test(full) || YES.test(t)) return { yes: true }
  if (NO.test(full) || NO.test(t)) return { no: true }
  return null
}

// ---- judging an offer ----------------------------------------------------------------------------------------------
const TOOL = /_(pickaxe|axe|shovel|hoe|sword|helmet|chestplate|leggings|boots)$|^(bow|crossbow|shield|fishing_rod|shears|bucket|flint_and_steel|elytra|trident|mace)$/
const kindOf = (n) => n.match(TOOL)?.slice(1).find(Boolean) || null
// How many it likes to have on it before the rest is spare.
const HOLD = [[/^(cobblestone|cobbled_deepslate)$/, 32], [/^dirt$/, 16], [/_(log|stem)$/, 12], [/_planks$/, 16], [/^(coal|charcoal)$/, 8], [/^torch$/, 16], [/^iron_ingot$/, 6], [/^(cooked_\w+|bread|baked_potato|golden_carrot)$/, 6], [/^arrow$/, 24], [/_wool$/, 3], [/^diamond$/, 3], [/^stick$/, 4]]
// Fetched in a few minutes, so "I don't have it" isn't the end of the talk.
const EASY = /_(log|stem|planks|wool|sapling)$|^(cobblestone|dirt|sand|gravel|coal|charcoal|torch|stick|chest|crafting_table|furnace|ladder|flint|wheat_seeds)$/
const holds = (item) => HOLD.find(([re]) => re.test(item))?.[1] ?? 0
const single = (item, registry) => (registry?.itemsByName?.[item]?.stackSize ?? 64) === 1

/** A number people say: 7, 12, 24, 64, 80. */
const round = (n) => { const k = Math.max(1, Math.ceil(n - 0.15)); return k <= 10 ? k : k <= 32 ? Math.ceil(k / 2) * 2 : k <= 64 ? Math.ceil(k / 4) * 4 : Math.ceil(k / 16) * 16 }

// Someone new to the game isn't sure what things are worth, the same way every time.
function guess (item, tier) {
  if (tier >= 5) return 1
  let h = 7
  for (const c of String(item)) h = (h * 31 + c.charCodeAt(0)) % 1009
  const blur = 1 + ((h / 1009) - 0.5) * [0.9, 0.7, 0.5, 0.35, 0.2][Math.max(0, tier)]
  return tier <= 1 && /gold/.test(item) ? blur * 1.8 : blur // it shines
}

/** What parting with n of a thing costs it. v: { inv, worn, registry, tier } */
function costOf (item, n, v) {
  const each = worth(v.registry, item) * guess(item, v.tier)
  const have = v.inv[item] || 0
  const kind = kindOf(item)
  if (kind) {
    const better = Object.entries(v.inv).some(([o, c]) => o !== item && c > 0 && kindOf(o) === kind && materialRank(o) >= materialRank(item)) || (v.worn || []).some((o) => o !== item && kindOf(o) === kind && materialRank(o) >= materialRank(item))
    return each * n * (have > n || better ? 0.7 : 3) // the one it uses
  }
  const spare = Math.max(0, have - holds(item))
  const wanted = (v.wants || []).includes(item)
  return each * (Math.min(n, spare) * (wanted ? 1.3 : each >= 1 ? 0.95 : 0.8) + Math.max(0, n - spare) * (wanted ? 2 : 1.4))
}

/** What getting n of a thing is worth to it. */
function gainOf (item, n, v) {
  const each = worth(v.registry, item) * guess(item, v.tier)
  const have = v.inv[item] || 0
  const kind = kindOf(item)
  if (kind) {
    const mine = Math.max(-1, ...[...Object.keys(v.inv), ...(v.worn || [])].filter((o) => kindOf(o) === kind).map((o) => materialRank(o)))
    return each * (materialRank(item) > mine ? 1.2 : 0.3) * Math.min(n, 1) + each * 0.3 * Math.max(0, n - 1)
  }
  if ((v.wants || []).includes(item)) return each * n * 1.25
  // The third stack of cobblestone is worth nothing to anyone.
  const room = Math.max(0, Math.max(64, holds(item) * 3) - have)
  return each * (Math.min(n, room) + Math.max(0, n - room) * 0.3)
}

/** How good a deal has to be, by how much it likes them (1 = even). */
const marginFor = (v) => {
  const a = v.affinity ?? 50
  return (a >= 80 ? 0.6 : a >= 60 ? 0.85 : a >= 40 ? 1 : 1.35) + (v.trader ? 0.15 : 0) - ((v.helpful ?? 0.5) - 0.5) * 0.2
}

/**
 * What it makes of an offer. offer: { give: what they'd give it, want: what they want of it } (counts may be null).
 * @returns {{ do: 'accept' | 'counter' | 'fetch' | 'lack' | 'refuse', give, want, why?, less? }} give / want as it would do the deal
 */
function judge (offer, v) {
  const need = marginFor(v)
  const have = v.inv[offer.want.item] || 0
  const want = { ...offer.want }
  const give = { ...offer.give }
  for (const side of [want, give]) if (side.count === null && single(side.item, v.registry)) side.count = 1
  const unit = (item) => gainOf(item, 1, v)
  // "Some cobble for 5 iron": as much as that is worth to it, out of what it can spare.
  if (want.count === null) {
    const n = give.count === null ? 1 : gainOf(give.item, give.count, v) / need / Math.max(1e-6, costOf(want.item, 1, v))
    want.count = Math.max(1, Math.min(single(want.item, v.registry) ? 1 : 64, have || 64, Math.floor(n)))
  }
  const priced = (n) => round(costOf(want.item, n, v) * need / Math.max(1e-6, unit(give.item)))
  const missing = have < want.count
  if (missing && have > 0 && !EASY.test(want.item) && (give.count === null || give.count * have / want.count >= 0.8)) { // part of it, at the same rate
    const part = { item: want.item, count: have }
    const n = Math.max(1, round((give.count ?? priced(want.count)) * have / want.count))
    const r = judge({ give: { item: give.item, count: n }, want: part }, v)
    return r.do === 'accept' ? { ...r, do: 'counter', why: 'only' } : { ...r, why: r.why || 'only' }
  }
  if (missing && !EASY.test(want.item)) return { do: 'lack', give, want }
  if (give.count === null) {
    const n = priced(want.count)
    if (n > (single(give.item, v.registry) ? 1 : 192)) return { do: 'refuse', give, want, why: 'not worth it' }
    return { do: 'counter', give: { item: give.item, count: n }, want, why: 'how many' }
  }
  const cost = costOf(want.item, want.count, missing ? { ...v, inv: { ...v.inv, [want.item]: want.count + holds(want.item) } } : v)
  const gain = gainOf(give.item, give.count, v)
  const ratio = gain / Math.max(1e-6, cost)
  if (ratio >= need) {
    // A friend who doesn't know what it's worth gets told.
    if (ratio > need * 3.5 && gain - cost > 2 && (v.affinity ?? 50) >= 60 && give.count > 1) {
      const n = Math.max(1, round(give.count * need * 1.2 / ratio))
      if (n < give.count) return { do: missing ? 'fetch' : 'counter', give: { item: give.item, count: n }, want, why: 'too much', less: true }
    }
    return { do: missing ? 'fetch' : 'accept', give, want }
  }
  const n = round(give.count * need / Math.max(1e-6, ratio))
  const cap = single(give.item, v.registry) ? 1 : Math.max(192, give.count * 2)
  if (ratio < need / 6 || n > cap || (kindOf(want.item) && cost > worth(v.registry, want.item) * 2 && ratio < need / 2)) return { do: 'refuse', give, want, why: kindOf(want.item) && !missing && cost > worth(v.registry, want.item) * 2 ? 'uses it' : 'not worth it' }
  return { do: 'counter', give: { item: give.item, count: n }, want, why: 'more' }
}

/** What it would take for something of its own: the first thing it needs that comes to a sensible number. */
function askFor (want, v) {
  for (const item of [...(v.wants || []), 'iron_ingot', 'diamond', 'gold_ingot', 'coal', 'bread']) {
    if (item === want.item || single(item, v.registry)) continue
    const n = round(costOf(want.item, want.count, v) * marginFor(v) / Math.max(1e-6, gainOf(item, 1, v)))
    if (n <= 64 && !(n === 1 && gainOf(item, 1, v) > costOf(want.item, want.count, v) * 2.5)) return { item, count: n }
  }
  return null
}

/** What it could part with: [{ item, count }], the most useful first. */
function spares (v, max = 3) {
  return Object.entries(v.inv).filter(([n, c]) => !kindOf(n) && !(v.wants || []).includes(n) && c - holds(n) * 2 >= 4 && worth(v.registry, n) >= 0.01)
    .map(([item, c]) => ({ item, count: c - holds(item) * 2, value: worth(v.registry, item) * (c - holds(item) * 2) }))
    .sort((a, b) => b.value - a.value).slice(0, max).map(({ item, count }) => ({ item, count }))
}

// ---- the deal ------------------------------------------------------------------------------------------------------
class Barter {
  constructor (saved = {}) {
    this.deal = null // { with, get: {item,count}, give: {item,count}, state: 'fetch' | 'swap', first, before, gave, at, since, ... }
    this.talk = null // what the bot answered with and to whom: { with, get, give, at, asked }
    this.history = (saved?.history || []).slice(-30)
    this.debts = saved?.debts || {} // name (lower) -> { name, item, count, at }: those who took and never paid
    this.asked = new Map() // name (lower) -> when it last asked them for a trade itself
  }

  isWith (name) { return Boolean(this.deal && low(this.deal.with) === low(name)) }
  owes (name) { return this.debts[low(name)] || null }

  /** What a line about trading leads to. v: see judge(), plus { trust, enemy, busy }. → { say, start? } or null when it isn't about that. */
  onChat (name, text, v, { now = Date.now(), findItem, names = [], addressed = true } = {}) {
    const madeOf = (made, item) => (v.registry?.recipes?.[v.registry.itemsByName[made]?.id] || []).some((r) => (r.inShape ? r.inShape.flat() : r.ingredients || []).some((x) => (x && typeof x === 'object' ? x.id : x) === v.registry.itemsByName[item]?.id))
    const talk = this.talk && low(this.talk.with) === low(name) && now - this.talk.at < 2 * MIN ? this.talk : null
    if (this.isWith(name)) {
      const d = this.deal
      if (OFF.test(text) || (NO.test(text) && !d.gave)) return { say: this.off(now, 'them') || pick(['ok, no deal', 'alright, forget it']), changed: true }
      if (d.state === 'swap' && !d.gave && YOU_FIRST.test(text)) {
        if (d.first === 'me') return { say: pick(['yeah yeah', 'doing it']) }
        if ((v.trust ?? 50) < 40 && worth(v.registry, d.give.item) * d.give.count > 2) return { say: pick(['nah you first', 'you asked, you first']) }
        d.first = 'me'
        return { say: pick(['fine, here', 'ok ok']), changed: true }
      }
      if (ME_FIRST.test(text)) { if (!d.gave) d.first = 'them'; return { say: pick(['ok', 'go for it']), changed: true } }
    }
    const offer = read(text, { findItem, names, madeOf })
    if (talk && !(offer?.kind === 'offer' && !offer.mixed)) {
      const a = readAnswer(text, { findItem })
      if (a?.no) { this.talk = null; return { say: a.off ? pick(['ok', 'alright']) : pick(['alright, no worries', 'ok your loss', 'fair enough']) } }
      if (a?.count) {
        // Another number for the thing they pay with, unless they name the bot's side ("ok but 2 diamonds").
        const mine = a.item === talk.give.item
        if (a.item && !mine && a.item !== talk.get.item) return this.consider(name, { give: { item: a.item, count: a.count }, want: talk.give }, v, now, talk)
        return this.consider(name, mine ? { give: talk.get, want: { item: talk.give.item, count: a.count } } : { give: { item: talk.get.item, count: a.count }, want: talk.give }, v, now, talk)
      }
      if (a?.yes) { this.talk = null; return this.start(name, talk, v, now, a.first) }
    }
    if (!offer || !addressed) return null
    if (v.enemy) return { say: pick(['trade with you? nah', 'not trading with you', 'no. you know why']) }
    const debt = this.owes(name)
    if (debt) return { say: pick([`you still owe me ${amount(debt.item, debt.count)}`, `where's my ${owned(debt.item, debt.count)} first`]) }
    if (this.deal && !this.isWith(name)) return { say: pick([`one sec, trading with ${this.deal.with}`, 'in the middle of a trade, after this']) }
    if (v.busy) return { say: pick(['not right now', 'later, kinda busy']) }
    if (offer.mixed) return { say: pick(['one thing for one thing, keeps it simple', 'just one thing each way, easier']) }
    if (offer.kind === 'open') return this.offerSomething(name, v, now)
    if (offer.kind === 'price') {
      const have = v.inv[offer.want.item] || 0
      if (!have && !EASY.test(offer.want.item)) return { say: pick([`dont have any ${amount(offer.want.item, 2).replace(/^2 /, '')}`, `havent got one`].slice(0, offer.want.count > 1 ? 1 : 2)) }
      const count = offer.want.count ?? Math.min(have || 16, 16) // "what do you want for the pearls"
      const want = { item: offer.want.item, count: have ? Math.min(have, count) : count }
      const get = askFor(want, v)
      if (!get) return { say: pick(['its not worth much, just ask', 'nah keeping that']) }
      this.talk = { with: name, get, give: want, at: now }
      return { say: pick([`id want ${amount(get.item, get.count)} for ${want.count === 1 ? 'it' : amount(want.item, want.count)}`, `${amount(get.item, get.count)} and its yours`]) }
    }
    return this.consider(name, offer, v, now)
  }

  /** An offer with numbers in it. was: what the bot had asked for, when this is their answer to it. */
  consider (name, offer, v, now, was = null) {
    const r = judge(offer, v)
    const G = amount(r.give.item, r.give.count)
    const W = amount(r.want.item, r.want.count)
    if (r.do === 'accept') {
      this.talk = null
      const s = this.start(name, { get: r.give, give: r.want }, v, now)
      // They left the number open: say which one it is.
      return offer.want.count === null || offer.give.count === null ? { ...s, say: `${W} for ${G}, deal. ${this.deal.first === 'me' ? 'here' : 'you first'}` } : s
    }
    if (r.do === 'fetch') {
      this.talk = null
      return { ...this.start(name, { get: r.give, give: r.want }, v, now, null, 'fetch'), say: r.less ? `${W} for ${G} is plenty. dont have it on me, ill get it` : pick([`deal, but i gotta get the ${amount(r.want.item, 2).replace(/^2 /, '')} first. few mins`, `ok deal, give me a few mins to get it`]) }
    }
    if (r.do === 'lack') {
      this.talk = null
      const other = !was && (v.wants || []).includes(r.give.item) && spares(v, 1)[0]
      const rest = other && { item: other.item, count: Math.min(other.count, single(other.item, v.registry) ? 1 : 64) }
      if (rest) {
        const j = judge({ give: r.give, want: { item: rest.item, count: null } }, v)
        if (j.want.count > 1 && ['accept', 'counter'].includes(j.do)) {
          this.talk = { with: name, get: j.give, give: j.want, at: now }
          return { say: `dont have any ${amount(r.want.item, 2).replace(/^2 /, '')}. could do ${amount(j.want.item, j.want.count)} for ${amount(j.give.item, j.give.count)}` }
        }
      }
      return { say: pick([`dont have any ${amount(r.want.item, 2).replace(/^2 /, '')}`, `i dont have ${r.want.count === 1 ? 'one' : 'any'} sorry`]) }
    }
    if (r.do === 'refuse') {
      this.talk = null
      return { say: r.why === 'uses it' ? pick(['nah i need that', 'thats the one i use, no']) : pick(['nah not worth it', 'no way lol', 'nah im good']) }
    }
    // The second time round it meets them halfway, or sticks to it when that is as low as it goes.
    if (was && r.why === 'more') {
      const last = was.get.item === r.give.item ? was.get.count : r.give.count
      const n = Math.max(1, Math.round((offer.give.count + Math.min(last, r.give.count)) / 2))
      if ((was.rounds || 0) >= 1 || n <= offer.give.count) {
        const close = offer.give.count >= Math.min(last, r.give.count) * 0.8
        if (close) { this.talk = null; return this.start(name, { get: offer.give, give: r.want }, v, now) }
        this.talk = { with: name, get: { item: r.give.item, count: last }, give: r.want, at: now, rounds: 2 }
        return { say: pick([`${last} or nothing`, `nah, ${last}. final`]) }
      }
      this.talk = { with: name, get: { item: r.give.item, count: n }, give: r.want, at: now, rounds: 1 }
      return { say: pick([`meet in the middle, ${n}?`, `${n} and we have a deal`]) }
    }
    this.talk = { with: name, get: r.give, give: r.want, at: now }
    if (r.why === 'too much') return { say: pick([`thats too much lol. ${G} is enough`, `nah just ${G}, i dont wanna rip you off`]) }
    if (r.why === 'only') return { say: pick([`i only have ${W}. that for ${G}?`, `only got ${W}, ${G} for it?`]) }
    if (r.why === 'how many') return { say: pick([`${G} for ${W}, deal?`, `make it ${G}`]) }
    return { say: pick([`make it ${G} and we have a deal`, `${G} for ${W} and im in`, `hmm. ${G}?`]) }
  }

  offerSomething (name, v, now) {
    const need = (v.wants || []).filter((w) => !single(w, v.registry)).slice(0, 2).map((w) => amount(w, 2).replace(/^2 /, ''))
    const got = spares(v).map((s) => amount(s.item, s.count))
    if (!got.length) return { say: need.length ? `dont have much to trade tbh. im after ${need.join(' and ')} though` : 'dont have much to trade rn' }
    const list = got.length > 1 ? `${got.slice(0, -1).join(', ')} and ${got.at(-1)}` : got[0]
    return { say: need.length ? `maybe. got ${list} to spare, and i could use ${need.join(' or ')}` : `got ${list} to spare. whatcha got?` }
  }

  /** Both agree. v.count(item) counts its pockets. */
  start (name, { get, give }, v, now, first = null, state = 'swap') {
    const small = worth(v.registry, give.item) * give.count < 1.2
    this.deal = {
      with: name, get, give, state, at: now, since: now, gave: false, wrong: [],
      first: first || ((v.trust ?? 50) >= 62 || small ? 'me' : 'them'), before: v.count(get.item), pockets: v.count(give.item)
    }
    const near = v.near !== false
    const say = this.deal.first === 'me' ? (near ? pick(['deal, here', 'ok deal, here you go']) : pick(['deal, omw', 'ok deal, coming to you'])) : near ? pick(['deal, you first', 'ok deal. drop yours and ill drop mine']) : pick(['deal. ill come to you, you drop first', 'ok deal, omw'])
    return { say, start: true, changed: true }
  }

  /** How much of their side has arrived. */
  arrived (count) { return this.deal ? Math.max(0, count(this.deal.get.item) - this.deal.before) : 0 }

  /** They threw it something. Returns true when that belongs to a deal (so it isn't a gift). */
  received (name, item, count) {
    const debt = this.owes(name)
    if (debt && debt.item === item) {
      debt.count -= count
      if (debt.count <= 0) { delete this.debts[low(name)]; this.paidUp = name }
      return true
    }
    if (!this.isWith(name)) return false
    if (item !== this.deal.get.item && item !== this.deal.give.item) this.deal.wrong.push({ item, count })
    return true
  }

  /** The deal is off: what they already gave goes back. Returns something to say, or null. */
  off (now, by) {
    const d = this.deal
    if (!d) return null
    this.talk = null
    if (d.gave) return null // its own part is done: what comes next is up to them
    d.cancelled = by
    d.since = now
    return null
  }

  /**
   * The next step of the deal, or null when there is nothing to do. v: { now, online, near (blocks, null out of sight),
   * count(item), fetching (still getting it), last: { action, ok, at } }.
   * @returns {{ name?, args?, why?, say?, obtain?, done?, cheated? } | null}
   */
  move (v) {
    const d = this.deal
    if (!d) return null
    const { now } = v
    const got = this.arrived(v.count)
    const end = (extra) => { this.deal = null; this.history.push({ with: d.with, gave: d.gave ? { ...d.give } : null, got: { item: d.get.item, count: got }, at: now, ...extra.log }); if (this.history.length > 30) this.history.shift(); return extra }
    const hand = (item, count, why) => { d.handing = now; return { name: 'giveItem', args: { playerName: d.with, itemName: item, count }, why } }
    let threw = d.handing && v.last?.action === 'giveItem' && v.last.at >= d.handing ? v.last : null
    if (d.cancelled) { // back with what they threw, then done
      if (threw?.ok) d.back = true
      if (got > 0 && !d.back && v.online && now - d.since < 2 * MIN) return hand(d.get.item, got, `The trade is off: giving ${d.with} their ${d.get.item.replace(/_/g, ' ')} back.`)
      return end({ done: 'off', log: { off: true } })
    }
    if (!v.online) {
      if (d.gave && got < d.get.count) return end(this.cheat(d, got, now))
      return now - d.since > 3 * MIN ? end({ done: 'off', log: { off: true } }) : null
    }
    if (d.state === 'fetch') {
      if (v.count(d.give.item) >= d.give.count) { d.state = 'swap'; d.since = now; d.before = v.count(d.get.item); d.pockets = v.count(d.give.item); return { say: pick([`${d.with} got it, coming to you`, `got the ${amount(d.give.item, 2).replace(/^2 /, '')}, where you at`]) } }
      if (!d.fetching) { d.fetching = true; return { obtain: { item: d.give.item, count: d.give.count } } }
      if (!v.fetching) return end({ done: 'off', say: pick([`couldnt get the ${amount(d.give.item, 2).replace(/^2 /, '')}, sorry ${d.with}`, `no luck, trade's off ${d.with}`]), log: { off: true } })
      return now - d.at > 20 * MIN ? end({ done: 'off', say: `taking too long, lets skip the trade ${d.with}`, log: { off: true } }) : null
    }
    // Something else came flying over: back it goes.
    if (threw && d.returning) { if (threw.ok) d.wrong.shift(); d.returning = false; d.handing = 0; threw = null }
    if (d.wrong.length && !d.returning && v.near !== null) {
      const w = d.wrong[0]
      if (v.count(w.item) <= 0) d.wrong.shift()
      else { d.returning = true; return { ...hand(w.item, w.count, `That's ${w.item.replace(/_/g, ' ')}, not what you agreed on.`), say: `thats ${amount(w.item, w.count)}. i said ${amount(d.get.item, d.get.count)}` } }
    }
    if (threw && !d.returning) { d.handing = 0; if (threw.ok) { d.gave = true; d.since = now } else d.misses = (d.misses || 0) + 1 }
    if ((d.misses || 0) > 3) return end({ done: 'off', say: `cant get to you, lets do the trade later ${d.with}`, log: { off: true } })
    const paid = got >= d.get.count
    if (d.gave && paid) return end({ done: 'ok', say: pick(['nice, good trade', 'ty, pleasure doing business', 'good deal', 'ty']), log: { ok: true } })
    if (v.count(d.give.item) < d.give.count && !d.gave) { // lost or used meanwhile
      d.cancelled = 'me'
      return { say: `ah i dont have the ${amount(d.give.item, 2).replace(/^2 /, '')} anymore, trades off` }
    }
    if (!d.gave && (paid || d.first === 'me')) return hand(d.give.item, d.give.count, paid ? `They kept their side: here is ${d.with}'s.` : `Trading with ${d.with}: your side first.`)
    // Waiting for theirs.
    if (v.near === null || v.near > 6) return { name: 'moveToPlayer', args: { playerName: d.with, range: 2 }, why: `Going to ${d.with} for the trade.` }
    const waited = now - d.since
    if (got !== (d.seen || 0)) { d.seen = got; d.since = now; d.told = 0 }
    if (waited > 25000 && !d.told) {
      d.told = now
      return { say: got > 0 ? `thats only ${got}, we said ${d.get.count}` : d.gave ? pick([`hey, my ${owned(d.get.item, d.get.count)}?`, `your turn ${d.with}`]) : pick([`you still want to trade?`, `im ready when you are`]) }
    }
    if (waited > 70000) {
      if (d.gave) return end(this.cheat(d, got, now))
      if (got > 0) { d.cancelled = 'them'; d.since = now; return { say: pick(['nvm then, here take it back', 'ok lets leave it']) } }
      return end({ done: 'off', say: pick(['ok nvm the trade', 'guess not']), log: { off: true } })
    }
    return { name: 'awaitTrade', args: { playerName: d.with, itemName: d.get.item, count: d.get.count - got, seconds: 12 }, why: `Waiting for ${d.with}'s ${owned(d.get.item, d.get.count)}.` }
  }

  cheat (d, got, now) {
    this.debts[low(d.with)] = { name: d.with, item: d.get.item, count: d.get.count - got, at: now }
    return { done: 'cheated', cheated: d.with, say: pick(['wow. took my stuff and gave nothing', `scammed. nice one ${d.with}`, `ok not trading with ${d.with} again`]), log: { cheated: true } }
  }

  /**
   * Asking for a trade itself: it needs something it can't seem to get, and someone it gets on with stands right there.
   * people: [{ name, affinity }], v as in judge(). → { with, say } or null.
   */
  ask (item, count, people, v, now = Date.now()) {
    if (this.deal || (this.talk && now - this.talk.at < 2 * MIN) || single(item, v.registry)) return null
    const who = people.filter((p) => p.affinity >= 45 && !this.owes(p.name) && now - (this.asked.get(low(p.name)) || -Infinity) > 20 * MIN)[0]
    if (!who) return null
    const mine = { ...v, affinity: who.affinity, wants: [item, ...(v.wants || [])] }
    for (const s of spares(mine, 4)) {
      const n = round(worth(v.registry, item) * count * 1.1 / worth(v.registry, s.item))
      if (n > s.count || n < 1) continue
      this.asked.set(low(who.name), now)
      this.talk = { with: who.name, get: { item, count }, give: { item: s.item, count: n }, at: now }
      return { with: who.name, say: pick([`${who.name} you got ${amount(item, count)}? ill give you ${amount(s.item, n)}`, `hey ${who.name}, trade you ${amount(s.item, n)} for ${amount(item, count)}?`]) }
    }
    return null
  }

  /** For the state and for talking: what is agreed, who still owes. */
  line () {
    const d = this.deal
    if (!d) return this.talk && Date.now() - this.talk.at < 2 * MIN ? `You offered ${this.talk.with} ${amount(this.talk.give.item, this.talk.give.count)} for ${amount(this.talk.get.item, this.talk.get.count)} and wait for an answer.` : null
    return `Trade with ${d.with}: your ${owned(d.give.item, d.give.count)} for their ${owned(d.get.item, d.get.count)}${d.state === 'fetch' ? ' (getting it first)' : d.gave ? ' (you gave yours)' : ''}.`
  }

  notesFor (name) {
    const debt = this.owes(name)
    const mine = this.history.filter((h) => low(h.with) === low(name) && h.ok).slice(-2)
    return [debt ? `${name} owes you ${amount(debt.item, debt.count)} from a trade: they took yours and never paid.` : '',
      mine.length ? `You traded with ${name} before: ${mine.map((h) => `your ${owned(h.gave.item, h.gave.count)} for ${amount(h.got.item, h.got.count)}`).join('; ')}.` : ''].filter(Boolean)
  }

  toJSON () { return { history: this.history, debts: this.debts } }
}

/** What it needs right now, as things people trade: the material behind what it is after. */
function needsFrom (names) {
  const out = []
  for (const n of names) {
    const m = /^(?:iron_|shield$|bucket$|shears$|flint_and_steel$|chain|raw_iron$)/.test(n) ? 'iron_ingot' : /^(?:diamond_|enchanting_table$)/.test(n) ? 'diamond' : /_bed$|^bed$/.test(n) ? 'white_wool'
      : n === 'food' || /^cooked_/.test(n) ? 'bread' : /^golden_/.test(n) ? 'gold_ingot' : /^torch$/.test(n) ? 'coal' : /^(?:wooden_|stone_|crafting_table$|chest$)/.test(n) ? null : n
    if (m && !out.includes(m)) out.push(m)
  }
  return out
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, argNumber, ActionError, sleep, gotoGoal, goals, throwIfAborted, collectNearbyDrops, inventorySummary } = h
  ACTIONS.awaitTrade = {
    description: 'Stand with a player you agreed on a trade with and pick up what they throw you.',
    params: { playerName: 'string', itemName: 'string', count: 'number', seconds: 'number, optional (default 12)' },
    async run (ctx, args) {
      const { bot } = ctx
      const name = argString(args, 'playerName')
      const item = argString(args, 'itemName')
      const count = Math.floor(argNumber(args, 'count', { min: 1, max: 64 * 9, def: 1 }))
      const end = Date.now() + argNumber(args, 'seconds', { min: 1, max: 30, def: 12 }) * 1000
      const them = () => Object.values(bot.players).find((p) => p.username?.toLowerCase() === name.toLowerCase())?.entity
      const have = () => inventorySummary(bot)[item] || 0
      const start = have()
      if (!them()) throw new ActionError('NOT_FOUND', `${name} isn't here.`)
      if (them().position.distanceTo(bot.entity.position) > 4) await gotoGoal(ctx, new goals.GoalFollow(them(), 2), { timeoutMs: 20000, label: name })
      while (Date.now() < end && have() - start < count) {
        throwIfAborted(ctx)
        // Whatever they throw is picked up, the wrong thing too: it goes back to them.
        const mine = (e) => e.name === 'item' && e.position.distanceTo(bot.entity.position) < 7 && ctx.drops?.get(e.id)?.player?.toLowerCase() === name.toLowerCase()
        if (Object.values(bot.entities).some(mine)) await collectNearbyDrops(ctx, bot.entity.position, 7, 6000, mine).catch((err) => { if (err.code === 'ABORTED') throw err })
        const e = them()
        if (e) await Promise.resolve(bot._human?.glance ? bot._human.glance(e, 500) : bot.lookAt(e.position.offset(0, 1.5, 0))).catch(() => {})
        await sleep(200)
      }
      const got = have() - start
      return got > 0 ? `Got ${got} ${item} from ${name}.` : `Nothing from ${name} yet.`
    }
  }
  SHORT.awaitTrade = 'wait for a player to throw their side of a trade'
}

module.exports = { Barter, read, readAnswer, thing, worth, judge, askFor, spares, amount, owned, needsFrom, costOf, gainOf, install }
