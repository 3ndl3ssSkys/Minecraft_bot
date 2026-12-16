'use strict'

/**
 * mining.js — the ways players dig for things, what each one costs, and when to pick which.
 *
 * Getting down (WAYS):
 *   staircase   one block forward and one down, three blocks dug a level. Walk back out the way you came.
 *   spiral      the same stairs wound around a pillar: it ends right under where it started, so the mine is one
 *               spot on the surface that is easy to find again.
 *   shaft       the 2x1 shaft: stand on the line between two blocks and dig one, then the other. Two blocks a
 *               level, and you have seen what is under the first before the second lets you down.
 *   straight    one block straight down: the least digging, and whatever is under the block you stand on is
 *               where you land. Beginners do it; everyone else knows not to.
 *
 * Working a level (LAYOUTS):
 *   tunnel      one straight 2-high tunnel.
 *   branch      a corridor with side tunnels, a few blocks of rock between them.
 *   poke        a corridor with one-block holes at head height dug as far as the arm reaches, both sides.
 *   crawl       a 1x1 tunnel, crawled through after closing a trapdoor on yourself (1.14 and later).
 *
 * Which ones it knows goes by knowledge level (tier), or by being told (learnFromText, saved with places.tricks).
 * choose() picks one of each for a dig and says why, and why not the others; skills.js does the digging.
 */

/** tier = knowledge level it is known from; dug = blocks dug per level gone down. */
const WAYS = {
  staircase: { tier: 0, dug: 3, label: 'a staircase', back: 'walk back up it', risk: 'low' },
  spiral: { tier: 1, dug: 3, label: 'a spiral staircase', back: 'walk back up it: it comes out where it went in', risk: 'low' },
  shaft: { tier: 2, dug: 2, label: 'a 2x1 shaft', back: 'pillar up on the cobblestone it gave (or ladders, or a water column)', risk: 'medium' },
  straight: { tier: 0, dug: 1, label: 'a hole straight down', back: 'pillar up, if you kept blocks', risk: 'high' }
}

/**
 * dug = blocks dug per block of tunnel; seen = blocks of new rock looked at per block of tunnel (walls, floor and
 * roof); pace = how far it gets along for the same digging, compared with the plain tunnel.
 */
const LAYOUTS = {
  tunnel: { tier: 0, dug: 2, seen: 6, label: 'a straight 2-high tunnel' },
  branch: { tier: 2, dug: 2, seen: 6, label: 'a branch mine' },
  poke: { tier: 4, dug: 1, seen: 4, label: 'a corridor with poke holes' },
  crawl: { tier: 5, dug: 1, seen: 4, label: 'a 1x1 crawl tunnel', needs: 'trapdoor' }
}

/** Ores that lie in big, common veins: any hole in the ground finds them. The rest are worth a layout. */
const COMMON = new Set(['coal', 'iron', 'copper', 'stone', 'quartz'])

/** Blocks of rock left between side tunnels or poke holes, by what it knows. */
function spacing (layout, tier = 0) {
  if (layout === 'branch') return tier >= 4 ? 3 : 2 // 2 between misses nothing; 3 between digs a quarter less for nearly the same ore
  if (layout === 'poke') return 2
  return 0
}

/** Does it know this way or layout (by level, or because someone explained it)? */
function knows (name, tier = 0, learned = []) {
  const p = WAYS[name] || LAYOUTS[name]
  return Boolean(p) && (tier >= p.tier || (learned || []).includes(`mine:${name}`))
}

/**
 * How to get down. v: { tier, learned, depth (levels to go down), want (a way someone asked for), homeNear (blocks to
 * its home, or null), blocks (cheap blocks carried), rnd (0..1, for the beginner's coin toss), loaded (pockets
 * nearly full), nether }.
 * @returns {{ way: string, why: string, not: Record<string, string>, unknown?: string }}
 */
function chooseWay (v = {}) {
  const tier = v.tier ?? 0
  const depth = Math.max(0, v.depth ?? 0)
  const not = {}
  const out = (way, why, extra = {}) => ({ way, why, not, ...extra })
  if (v.want && WAYS[v.want]) {
    if (knows(v.want, tier, v.learned) || v.want === 'straight' || v.want === 'staircase') return out(v.want, 'asked for')
    return { ...chooseWay({ ...v, want: null }), unknown: v.want }
  }
  if (tier >= 1) not.straight = 'never straight down: the block under your feet may be the roof of a cave or a lava lake, and you find out by falling in'
  if (depth <= 6) {
    not.shaft = 'not worth lining up a shaft for a few blocks'
    return out('staircase', 'only a few blocks down')
  }
  // A beginner has not learnt the rule yet, and one block a level looks like the quick way.
  if (tier < 1 && !v.careful && (v.rnd ?? 1) < 0.35) return out('straight', 'the quickest way down, as far as it knows')
  // One life, or just careful: stairs it can walk back up, whatever a shaft would save.
  if (v.careful && !(knows('spiral', tier, v.learned) && Number.isFinite(v.homeNear) && v.homeNear <= 24)) {
    not.straight = 'never straight down: you find out what is under the block by falling into it'
    if (knows('shaft', tier, v.learned)) not.shaft = 'a shaft is a long drop with your name on it: with one life, stairs'
    return out('staircase', 'stairs: slower than a shaft, but every step shows the next one and the way out is a walk')
  }
  if (knows('spiral', tier, v.learned) && Number.isFinite(v.homeNear) && v.homeNear <= 24) {
    not.shaft = 'by the base the mine gets used again and again: stairs you can walk beat a shaft you have to pillar out of'
    return out('spiral', 'a mine by the base: the stairs wind down under one spot, so the way in is easy to find and to wall off')
  }
  if (knows('shaft', tier, v.learned) && depth >= 20 && !v.nether && !v.loaded) {
    not.staircase = `a staircase is ${WAYS.staircase.dug * depth} blocks of digging for ${depth} levels; the shaft is ${WAYS.shaft.dug * depth}`
    not.spiral = 'a spiral is for a mine you come back to'
    return out('shaft', 'a long way down: two blocks a level instead of three, you see what is under one block before the other lets you down, and the cobblestone it gives is the way back up')
  }
  if (v.nether) not.shaft = 'lava seas and open caverns everywhere in the Nether: stairs you can back out of'
  else if (knows('shaft', tier, v.learned)) not.shaft = v.loaded ? 'pockets full: a walk out is better than pillaring' : 'not deep enough for the shaft to save much'
  return out('staircase', 'walk down, walk back out, nothing needed but the pickaxe, and every step shows new rock')
}

/**
 * How to work the level once it is there. v: { tier, learned, ore, want, trapdoor (carries one), canCrawl (the
 * version has crawling), minutes, count (how many it is after, when it is a few) }.
 * @returns {{ layout: string, why: string, not: Record<string, string>, gap: number, unknown?: string }}
 */
function chooseLayout (v = {}) {
  const tier = v.tier ?? 0
  const not = {}
  const out = (layout, why, extra = {}) => ({ layout, why, not, gap: spacing(layout, tier), ...extra })
  if (v.want && LAYOUTS[v.want]) {
    const fits = v.want !== 'crawl' || (v.trapdoor && v.canCrawl !== false)
    if (fits && (knows(v.want, tier, v.learned) || v.want === 'tunnel')) return out(v.want, 'asked for')
    return { ...chooseLayout({ ...v, want: null }), unknown: v.want, ...(fits ? {} : { missing: v.canCrawl === false ? 'this version has no crawling' : 'no trapdoor' }) }
  }
  const common = COMMON.has(v.ore)
  if (knows('crawl', tier, v.learned) && !common) {
    if (v.canCrawl === false) not.crawl = 'no crawling in this version'
    else if (!v.trapdoor) not.crawl = 'no trapdoor to get into a crawl with'
    else if ((v.minutes ?? 3) < 2) not.crawl = 'too short a dig to be worth getting into a crawl'
    else return out('crawl', 'a long dig for a rare ore: one block per block of tunnel instead of two, so twice the new rock for the same pickaxe and time, and nothing bigger than a baby zombie can follow')
  }
  if (knows('poke', tier, v.learned)) {
    not.branch = 'side tunnels are walked twice and dug two high; a poke hole is one block and the arm does the reaching'
    return out('poke', common
      ? 'a corridor with one-block holes into both walls: cheap extra rock to look at on the way'
      : 'one-block holes as far as the arm reaches on both sides: almost the rock a branch shows for a third of the digging')
  }
  if (knows('branch', tier, v.learned) && !common) {
    return out('branch', tier >= 4
      ? 'side tunnels with three blocks of rock between them: veins are bigger than one block, so little is missed'
      : 'side tunnels with two blocks of rock between them, so no block on this level goes unseen, and it stays close to the stairs')
  }
  if (common) not.branch = 'common ore in big veins: a plain tunnel runs into it'
  return out('tunnel', common ? 'common ore in big veins: a plain tunnel runs into it' : 'a tunnel along the right level')
}

/** Both choices for one dig. */
function choose (v = {}) {
  const way = chooseWay({ ...v, want: v.wantWay ?? v.way ?? null })
  const layout = chooseLayout({ ...v, want: v.wantLayout ?? v.layout ?? null })
  return { way: way.way, layout: layout.layout, gap: layout.gap, why: { way: way.why, layout: layout.why }, not: { ...way.not, ...layout.not }, unknown: way.unknown || layout.unknown, missing: layout.missing }
}

/** One line for the result of a dig and for chat ("why did you dig like that"). */
function describe (c, { depth = 0 } = {}) {
  const parts = []
  if (depth > 0 && WAYS[c.way]) parts.push(`${WAYS[c.way].label}${c.way === 'straight' ? '' : ' down'} (${c.why.way})`)
  if (LAYOUTS[c.layout]) parts.push(`${LAYOUTS[c.layout].label} (${c.why.layout})`)
  return parts.join(', then ')
}

/** What someone asked for or explained: "dig a spiral staircase", "branch mine", "do a 2x1 shaft". */
function fromText (text) {
  const t = ` ${String(text || '').toLowerCase()} `
  const out = {}
  if (/spiral|wind(ing)? (stair|down)|cork ?screw/.test(t)) out.way = 'spiral'
  else if (/\b(2 ?x ?1|1 ?x ?2|two by one|one by two|double|two[- ]wide|2[- ]wide)\b[^.!?]*\b(shaft|hole|down|dig|mine)|\b(shaft)\b[^.!?]*\b(2 ?x ?1|1 ?x ?2|two)/.test(t)) out.way = 'shaft'
  else if (/straight down|\b(1 ?x ?1|one by one)\b[^.!?]*\b(hole|shaft|down)\b|dig down under (yourself|you)/.test(t)) out.way = 'straight'
  else if (/stair ?case|\bstairs?\b|steps down/.test(t)) out.way = 'staircase'
  if (/\bcrawl|\b(1 ?x ?1|one by one|one[- ]high|1[- ]high)\b[^.!?]*\b(tunnel|strip|mine|branch)|trap ?door (tunnel|mine|mining)|swim (mine|mining)/.test(t)) out.layout = 'crawl'
  else if (/poke ?holes?|poke[- ]mining/.test(t)) out.layout = 'poke'
  else if (/branch(es)?\b|side tunnels?/.test(t)) out.layout = 'branch'
  else if (/\btunnel(ing)?\b|straight (line|tunnel)|strip ?min/.test(t)) out.layout = 'tunnel'
  return out
}

/** A pattern someone explained in chat (for places.tricks, as `mine:<name>`), or null. */
function learnFromText (text) {
  const t = String(text || '').toLowerCase()
  if (!/\b(dig|mine|mining|tunnel|shaft|stairs?|staircase)\b/.test(t)) return null
  if (/(stand|standing) (in the middle|on the (line|edge|border)|between)[^.!?]*(two|2) blocks|2 ?x ?1 (shaft|hole)[^.!?]*(one side|one at a time|then the other)|mine one (side|block)[^.!?]*then the other/.test(t)) return 'mine:shaft'
  if (/spiral (stair|down)|stairs? (around|round) (a|one) (pillar|block|centre|center)/.test(t)) return 'mine:spiral'
  if (/poke ?holes?/.test(t)) return 'mine:poke'
  if (/(close|shut) (a |the )?trap ?door[^.!?]*(crawl|1 ?x ?1|one block)|crawl[^.!?]*(1 ?x ?1|one[- ]block|one[- ]high) tunnel|1 ?x ?1 tunnel[^.!?]*(trap ?door|crawl|water)/.test(t)) return 'mine:crawl'
  if (/branch(es)?[^.!?]*(every|apart|between|spac)|side tunnels?[^.!?]*(every|apart|between)/.test(t)) return 'mine:branch'
  return null
}

/**
 * Seconds a dig takes, for the planning benchmark: the levels down by the way chosen, then tunnel by the minute.
 * digSeconds is one block of stone with the pickaxe in hand.
 */
function descentSeconds ({ way = 'staircase', depth = 0, digSeconds = 0.6 }) {
  const w = WAYS[way] || WAYS.staircase
  const move = way === 'shaft' || way === 'straight' ? 0.45 : 0.75 // a drop of one block, or a step forward and down
  return depth * (w.dug * digSeconds + move)
}

/** Seconds for one block of stone by pickaxe material rank (util.MATERIAL_RANK: −1 none, 0 wood, 1 stone, 2 iron, 4 diamond, 5 netherite), no enchantments. */
function digSecondsFor (rank) {
  return [7.5, 1.15, 0.6, 0.4, 0.35, 0.3, 0.25][Math.max(-1, Math.min(5, rank)) + 1]
}

/** What it knows about digging, for knowledge.js: [keywords, text, tier]. */
const NOTES = [
  ['staircase stairs dig down mine mining way back', 'A staircase is the safe way down: one block forward and one down, dug three high so your head clears. Three blocks a level, slow, but you walk back out and never drop into anything.', 0],
  ['straight down dig hole fall lava cave mining', 'Digging the block you stand on is the one thing not to do: under it may be a cave or lava, and you only find out as you fall. If you must go straight down, do it two blocks wide.', 1],
  ['spiral staircase mine entrance base stairs', 'A spiral staircase winds down around a pillar (two steps, turn, two steps, turn). It costs the same digging as a straight one and comes out under where it went in, so a mine by your base stays one hole you can find again and put a door on.', 1],
  ['2x1 shaft two by one dig down middle mining fast', 'The 2x1 shaft: stand on the line between two blocks and dig them one at a time. You stay up on the second block while you look at what was under the first, so lava or a drop shows before it has you. Two blocks a level instead of a staircase\'s three; come back up by pillaring on the cobblestone, on ladders, or in a water column.', 2],
  ['strip mine tunnel branch mining spacing ore level', 'Branch mining: a 2-high corridor at the right level with side tunnels. Two blocks of rock between the side tunnels shows every block; three between digs less for nearly the same ore, because veins are bigger than one block. A single long tunnel works too but takes you far from the way out.', 2],
  ['which mine pattern choose staircase shaft cave tunnel iron coal', 'Choosing how to dig: for a few iron or coal, any hole or cave will do, and a cave is quickest because the ore is already showing. Go down by staircase when you want to walk out, by 2x1 shaft when it is a long way and you carry blocks for the way back. Save branch mining for ores that hide: diamonds, redstone, lapis, gold.', 3],
  ['poke hole mining corridor reach one block holes', 'Poke holes: from a corridor, dig a single row of blocks at head height straight into the wall as far as you can reach (four or five), both sides, every third block. One block dug per block looked into, and no walking in and out of side tunnels.', 4],
  ['crawl 1x1 tunnel trapdoor mining swim water one block', 'The 1x1 tunnel (1.14 and later): put a trapdoor on the lower half of the block at head height, open it, step under it and close it, and you drop into a crawl. Then dig one block ahead instead of two: half the digging and pickaxe wear for the same length of tunnel. A water bucket does the same job: sprint-swim into the hole. It is slow to move in and hard to fight from, so it is for long digs after diamonds or ancient debris, not a quick trip for iron.', 5]
]

module.exports = { WAYS, LAYOUTS, COMMON, NOTES, spacing, knows, chooseWay, chooseLayout, choose, describe, fromText, learnFromText, descentSeconds, digSecondsFor }
