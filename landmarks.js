'use strict'

/**
 * landmarks.js — the lie of the land in words, the way players remember it.
 *
 * Nobody remembers "x 412 z -96". They remember "the village", "that lake by the cherry trees", "where Sam's base is",
 * "the spot I died, just past the portal". places.js keeps where useful things are; this keeps what stays put and what
 * a place is called, and turns any spot into directions from something both people know:
 *
 *   marks     places with a name: a base, a build, a village, a portal, a spot someone named ("let's call this the pit")
 *   country   the kinds of land it has walked through (biomes), one entry per 160 blocks
 *   things    single things somebody may ask about later (chests, signs, beds, doors, furnaces...), with who put them
 *             there: itself, a player it saw do it, or nobody it knows of (`by`: 'me', a name, null)
 *   fallen    where other players died, as well as it could tell (seen, or where it last knew them to be)
 *
 *   spot(pos)      "just past the village, about 40 blocks north-east of it" (with coordinates only when it knows them)
 *
 * Saved inside `places`. Everything here is something it saw, did or was told; nothing is read from the server.
 */

const COMPASS = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east']
const dist = (a, b) => Math.hypot(a.x - b.x, (a.y ?? b.y ?? 0) - (b.y ?? a.y ?? 0), a.z - b.z)
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const floor = (p) => ({ x: Math.floor(p.x), y: Math.floor(p.y ?? 64), z: Math.floor(p.z) })
function dirOf (from, to) {
  const a = Math.atan2(-(to.x - from.x), to.z - from.z)
  return COMPASS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]
}

// Sights that don't move or run out: worth keeping for good (places.seen forgets the rest after a few hours).
const LASTING = /^(a village|a nether fortress|a bastion|a spawner|the end portal|an end city|a ruined portal|a fossil|an enchanting table|obsidian|water|lava|sand|clay|gravel|basalt|soul sand|a warped forest|a crimson forest|glowstone)$/
// Of those, the ones people steer by.
const STEER_BY = /^(a village|a nether fortress|a bastion|a spawner|the end portal|an end city|a ruined portal|a fossil|lava)$/
// Things it puts down that get asked about.
const NOTABLE = /^(chest|trapped_chest|ender_chest|barrel|\w*shulker_box|\w+_sign|\w+_bed|bed|\w*campfire|\w*lantern|jukebox|beacon|bell|lodestone|\w+_door|ladder|enchanting_table|anvil|brewing_stand|crafting_table|furnace|blast_furnace|smoker|conduit|respawn_anchor|\w*_banner|flower_pot|scaffolding)$/
const MAX_THINGS = 240
/** A player's name inside a pattern: Bedrock names can start with a dot or a star. */
const plainName = (n) => String(n).toLowerCase().replace(/[^a-z0-9_]/g, '\\$&')
const NICE = (n) => String(n).replace(/_/g, ' ')
const article = (n) => (/^(the|a|an|your|my|our|\S+'s) /i.test(n) ? n : `the ${n}`)
const same = (a, b) => String(a).toLowerCase().replace(/^(the|a|an|our|my|your) /, '') === String(b).toLowerCase().replace(/^(the|a|an|our|my|your) /, '')

class Landmarks {
  constructor (data = {}, places = null) {
    this.places = places
    this.marks = data.marks || [] // { name, kind: base|build|named|sight, x, y, z, dim, at, by? }
    this.country = data.country || [] // { biome, x, z, dim, at, n }
    this.things = data.things || [] // { name, x, y, z, dim, at, label?, by? ('me' when missing), put? }
    this.fallen = data.fallen || [] // { player, x, y, z, dim, at, cause, how: 'seen'|'near' }
    this.spawn = data.spawn || null // where it first stood in this world
  }

  // --- noting things down ------------------------------------------------------------------------------------------

  /** A place with a name. The same name within 48 blocks is the same place; a base moves with its owner. */
  mark (name, kind, pos, dim, { by = null, now = Date.now() } = {}) {
    if (!name || !pos) return null
    const near = this.marks.find((m) => m.dim === dim && same(m.name, name) && (flat(m, pos) <= 48 || kind === 'base'))
    if (near) { Object.assign(near, floor(pos), { at: now, kind }); if (by) near.by = by; return near }
    const m = { name: String(name).slice(0, 40), kind, ...floor(pos), dim, at: now, ...(by ? { by } : {}) }
    this.marks.push(m)
    if (this.marks.length > 60) { // a name someone gave, or a base, outlasts something it only walked past
      const i = this.marks.findIndex((x) => x.kind === 'sight')
      this.marks.splice(i >= 0 ? i : 0, 1)
    }
    return m
  }

  /** The kind of land it is walking through. */
  onBiome (biome, pos, dim, now = Date.now()) {
    if (!biome || biome === 'unknown' || /^\d+$/.test(biome)) return
    if (!this.spawn) this.spawn = { ...floor(pos), dim }
    const c = this.country.find((x) => x.biome === biome && x.dim === dim && flat(x, pos) <= 160)
    if (c) { c.at = now; c.n++; return }
    this.country.push({ biome, x: Math.floor(pos.x), z: Math.floor(pos.z), dim, at: now, n: 1 })
    if (this.country.length > 80) this.country.sort((a, b) => a.at - b.at).shift()
  }

  /**
   * Something people may ask about stands here. by: who put it down ('me', a player it saw do it), null when it only
   * came across it. A label is what its sign says.
   */
  onThing (name, pos, dim, { label = '', by = 'me', now = Date.now() } = {}) {
    if (!NOTABLE.test(name)) return null
    const p = floor(pos)
    const old = this.things.find((t) => t.dim === dim && t.x === p.x && t.y === p.y && t.z === p.z)
    if (old && old.name === name && by === null) { // seen again: whose it is, it still knows
      old.at = now
      if (label) old.label = label
      return old
    }
    if (old) this.things.splice(this.things.indexOf(old), 1)
    const t = { name, ...p, dim, at: now, by, ...(by === null ? {} : { put: now }), ...(label || old?.label ? { label: label || old.label } : {}) }
    this.things.push(t)
    if (this.things.length > MAX_THINGS) { // the longest unseen of nobody it knows goes first, then others', then its own
      const rank = (x) => (x.by === null ? 0 : x.by && x.by !== 'me' ? 1 : 2) + (x.label ? 1 : 0)
      const worst = this.things.filter((x) => x !== t).sort((a, b) => rank(a) - rank(b) || a.at - b.at)[0]
      this.things.splice(this.things.indexOf(worst), 1)
    }
    return t
  }

  thingAt (pos, dim) {
    const p = floor(pos)
    return this.things.find((t) => t.dim === dim && t.x === p.x && t.y === p.y && t.z === p.z) || null
  }

  /** "your chest", "Sam's bed", "a furnace", with what its sign says. */
  thingLabel (t) {
    const whose = t.by === undefined || t.by === 'me' ? 'your' : t.by ? `${t.by}'s` : /^[aeiou]/.test(t.name) ? 'an' : 'a'
    return `${whose} ${NICE(t.name)}${t.label ? ` ("${t.label}")` : ''}`
  }

  forgetThing (pos, dim) {
    const p = floor(pos)
    this.things = this.things.filter((t) => !(t.dim === dim && t.x === p.x && t.y === p.y && t.z === p.z))
  }

  /** Another player died. pos null = it has no idea where. */
  onFallen (player, pos, dim, cause, { how = 'seen', now = Date.now() } = {}) {
    if (!pos) return null
    const f = { player, ...floor(pos), dim, at: now, cause: String(cause || '').slice(0, 120), how }
    this.fallen.push(f)
    if (this.fallen.length > 30) this.fallen.shift()
    return f
  }

  labelOf (m) { return m.kind === 'base' ? (m.by ? `${m.by}'s base` : 'the shared base') : article(m.name) }

  // --- finding them again -------------------------------------------------------------------------------------------

  /** What people steer by in this dimension: { label, x, y, z, weight } (a higher weight is a better thing to name). */
  anchors (dim) {
    const out = []
    const pl = this.places
    const add = (label, p, weight) => { if (p && p.dim === dim) out.push({ label, x: p.x, y: p.y, z: p.z, weight }) }
    if (pl) {
      add('your base', pl.home, 3)
      if (!pl.home) add('your bed', pl.bed, 2.5)
      for (const p of pl.portals || []) add(p.mine ? 'your nether portal' : 'the nether portal', p, 2)
      add('the stronghold', pl.stronghold, 2)
      for (const f of pl.farms || []) add('your field', f, 1.5)
      for (const s of pl.seen || []) if (STEER_BY.test(s.kind)) add(s.kind.replace(/^(a|an) /, 'the '), s, 2)
    }
    for (const m of this.marks) add(this.labelOf(m), m, m.kind === 'sight' ? 1.5 : 2.5)
    if (this.spawn) add('spawn', this.spawn, 1)
    return out
  }

  /** The best thing to describe a spot by: near counts most, a well-known place over a minor one. */
  anchorFor (pos, dim, skip = null) {
    return this.anchors(dim)
      .filter((a) => a.label !== skip)
      .map((a) => ({ ...a, d: flat(a, pos) }))
      .filter((a) => a.d <= 400)
      .sort((a, b) => (a.d + 20) / a.weight - (b.d + 20) / b.weight)[0] || null
  }

  biomeAt (pos, dim) {
    const c = this.country.filter((x) => x.dim === dim).map((x) => ({ x, d: flat(x, pos) })).sort((a, b) => a.d - b.d)[0]
    return c && c.d <= 120 ? NICE(c.x.biome) : null
  }

  /**
   * A spot in words: "right by the village", "about 60 blocks north of your base, in the plains", "120 blocks west of
   * you". Coordinates only when asked for (it knows them).
   */
  spot (pos, dim, { me = null, coords = false, skip = null } = {}) {
    const a = this.anchorFor(pos, dim, skip)
    const land = this.biomeAt(pos, dim)
    const rough = (d) => (d < 30 ? Math.max(5, Math.round(d / 5) * 5) : Math.round(d / 10) * 10)
    let text
    if (a && a.d <= 16) text = `right by ${a.label}`
    else if (a) text = `about ${rough(a.d)} blocks ${dirOf(a, pos)} of ${a.label}${land && a.d > 40 ? `, in the ${land}` : ''}`
    else if (me) text = `about ${rough(flat(me, pos))} blocks ${dirOf(me, pos)} of you${land ? `, in the ${land}` : ''}`
    else text = land ? `somewhere in the ${land}` : 'somewhere out there'
    const ref = a && Number.isFinite(a.y) ? a.y : me?.y
    if (Number.isFinite(ref) && Number.isFinite(pos.y) && pos.y < ref - 12) text += `, ${Math.round((ref - pos.y) / 5) * 5} blocks down`
    return coords ? `${text} (${Math.floor(pos.x)} ${Math.floor(pos.y ?? 64)} ${Math.floor(pos.z)})` : text
  }

  /** The last time (and where) a player died, as far as it knows. */
  lastFallen (player) {
    const n = String(player || '').toLowerCase()
    return this.fallen.filter((f) => f.player.toLowerCase() === n).at(-1) || null
  }

  /**
   * A place by what someone would call it: a name it was told, "sam's base", "where sam died", "your chest", "the
   * furnace", "spawn", a kind of land ("the desert"). → { label, x, y, z } or null.
   */
  resolve (query, here, dim, { speaker = null } = {}) {
    const q = ` ${String(query || '').toLowerCase().replace(/[^a-z0-9_' ]/g, ' ').replace(/\s+/g, ' ').trim()} `
    if (q.trim().length < 2) return null
    const at = (label, p) => (p && p.dim === dim ? { label, x: p.x, y: p.y ?? Math.floor(here.y), z: p.z } : null)
    const nearest = (list) => list.filter((x) => x.dim === dim).sort((a, b) => flat(a, here) - flat(b, here))[0] || null
    // "where did sam die", "where i died" (asked by a player: their own death).
    if (/ (die|died|dead|death|grave) /.test(q)) {
      const who = this.fallen.map((f) => f.player).find((p) => q.includes(` ${p.toLowerCase()} `) || q.includes(` ${p.toLowerCase()}'s `)) || (/ (i|my) /.test(q) ? speaker : null)
      const f = who && this.lastFallen(who)
      if (f) return at(`where ${f.player} died${f.how === 'near' ? ' (roughly)' : ''}`, f)
    }
    const named = this.marks.filter((m) => m.dim === dim).sort((a, b) => b.name.length - a.name.length)
      .find((m) => {
        if (m.kind === 'base' && m.by) return new RegExp(` ${m.by.toLowerCase()}('s|s)? (base|house|home|place) `).test(q)
        if (m.kind === 'base') return / (our|group|everyone's|shared|town) /.test(q) && new RegExp(` ${m.name} | base `).test(q)
        return q.includes(` ${m.name.toLowerCase().replace(/^(the|a|an|our|my|your) /, '')} `)
      })
    if (named) return at(this.labelOf(named), named)
    if (speaker && / my (base|house|home|place) /.test(q)) {
      const b = this.marks.find((m) => m.kind === 'base' && m.by?.toLowerCase() === speaker.toLowerCase() && m.dim === dim)
      if (b) return at(`${speaker}'s base`, b)
    }
    // A single thing: "your chest", "sam's bed", "the crafting table", "that sign". Whose, when it's said; else its own first.
    const words = q.trim().split(' ')
    const owner = this.things.map((t) => t.by).find((b) => b && b !== 'me' && new RegExp(` ${plainName(b)}('s|s)? `).test(q)) || (/ my /.test(q) && speaker) || (/ your /.test(q) ? 'me' : null)
    const whose = (t) => (t.by === undefined ? 'me' : t.by)
    const pool = owner ? this.things.filter((t) => String(whose(t)).toLowerCase() === owner.toLowerCase()) : this.things
    for (let n = 3; n >= 1; n--) {
      for (let i = 0; i + n <= words.length; i++) {
        const w = words.slice(i, i + n).join('_').replace(/'s?$/, '')
        const fits = pool.filter((t) => t.name === w || t.name === w.replace(/s$/, '') || (/^(bed|sign|door|lantern|banner)$/.test(w) && t.name.endsWith(`_${w}`)) || (w === 'chest' && t.name === 'barrel' && !pool.some((x) => x.name === 'chest' && x.dim === dim)))
        const hit = nearest(fits.filter((t) => whose(t) === 'me')) || nearest(fits)
        if (hit) return at(this.thingLabel(hit), hit)
      }
    }
    if (/ spawn /.test(q)) return at('spawn', this.spawn)
    const land = this.country.filter((c) => c.dim === dim && (q.includes(` ${NICE(c.biome)} `) || (NICE(c.biome).split(' ').at(-1).length > 3 && q.includes(` ${NICE(c.biome).split(' ').at(-1)} `))))
    const c = nearest(land)
    return c ? at(`the ${NICE(c.biome)}`, c) : null
  }

  toJSON () { return { marks: this.marks, country: this.country, things: this.things, fallen: this.fallen, spawn: this.spawn } }
}

/**
 * "this is my base", "my base is at 100 64 -20", "let's call this place the pit", "our base is over by the village":
 * → { kind: 'base'|'named', name, owner: 'speaker'|'group', where: 'here'|{x,y,z}|text } or null.
 */
function placeFromText (text) {
  const t = String(text || '').toLowerCase().trim()
  const at = (rest) => {
    const m = rest.match(/(-?\d{1,7})[ ,/]+(?:(-?\d{1,3})[ ,/]+)?(-?\d{1,7})/)
    if (m) return { x: Number(m[1]), y: m[2] === undefined ? null : Number(m[2]), z: Number(m[3]) }
    if (!rest.trim() || /^\s*(?:is )?(?:right )?(?:here|this|over here)\b/.test(rest)) return 'here'
    return rest.replace(/^\s*(?:is|are)?\s*(?:at|by|near|next to|over by|in|behind|past)?\s*/, '').trim() || 'here'
  }
  let m = t.match(/\b(?:this|here) (?:is|will be|is going to be) (my|our|the|everyone'?s) (?:new |main |group )?(base|house|home|place|spot|town|village)\b/)
  if (m) return { kind: 'base', name: m[2], owner: m[1] === 'my' ? 'speaker' : 'group', where: 'here' }
  m = t.match(/\b(my|our) (?:new |main |group )?(base|house|home|town)(?:'?s| is| are) (?!going|gonna|not|so|really|almost|nearly|cool|big|small|better|nice|ugly|done|finished|still|too|a |an |the best|getting|on fire|gone)(.+)$/)
  if (m) return { kind: 'base', name: m[2], owner: m[1] === 'my' ? 'speaker' : 'group', where: at(m[3]) }
  m = t.match(/\b(?:i am|we are|i'm|we're) (?:living|based|settling|staying) (?:at|in|by|near|over by|next to) (.+)$/)
  if (m && !/\b(?:now|today|right now)$/.test(m[1])) return { kind: 'base', name: 'base', owner: /\bwe\b/.test(m[0]) ? 'group' : 'speaker', where: at(m[1]) }
  m = t.match(/\b(?:call|name) (?:this|it|that)(?: place| spot| area)? (?:the )?([a-z0-9' ]{2,30})$/)
  if (m) return { kind: 'named', name: m[1].trim(), owner: 'group', where: 'here' }
  m = t.match(/\bthis (?:place|spot|area) is (?:called|named) (?:the )?([a-z0-9' ]{2,30})$/)
  if (m) return { kind: 'named', name: m[1].trim(), owner: 'group', where: 'here' }
  return null
}

module.exports = { Landmarks, placeFromText, LASTING, STEER_BY, NOTABLE, dirOf, dist, plainName }
