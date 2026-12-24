'use strict'

/**
 * handiwork.js — who built or dug what, and where.
 *
 * Nobody remembers two hundred blocks. They remember "Sam's wall by the river", "that pillar I put up", "someone dug
 * out the hill". So blocks that go down close together, by the same hand, are one piece of work: who, where, how many
 * of what, when. Single things people ask about (a chest, a bed, a sign, a door, a furnace) are kept one by one in
 * landmarks.js, with who put them there.
 *
 *   placed(who, name, pos, dim)   a block went down: 'me', a player's name
 *   dug(who, name, pos, dim)      a block was taken out
 *   gone(pos, dim, name)          a block that was here is no more (whoever did it)
 *   find({ who, words, dim })     the works that fit, best first
 *   line(work, spot)              "Sam built something with 40 oak planks and a door: right by the village, 12 min ago"
 *
 * Everything here is something it did or saw done. Saved inside `places`.
 */

const JOIN = 5 // this close to a work by the same hand: part of it
const SPAN = 40 // a work is at most this wide: a road becomes a few of them
const MAX = 120
const PLAIN = /^(dirt|coarse_dirt|grass_block|cobblestone|cobbled_deepslate|netherrack|stone|sand|gravel|scaffolding)$/

const ALIKE = { hut: 'house', tower: 'pillar', road: 'path' }

const nice = (n) => String(n).replace(/_/g, ' ')
const low = (s) => String(s || '').toLowerCase()

class Handiwork {
  constructor (data = {}) {
    this.works = data.works || [] // { who, did: 'built'|'dug', dim, a: [x,y,z], b: [x,y,z], c: { name: count }, n, at, last }
  }

  note (who, did, name, pos, dim, now) {
    if (!who || !name || !pos) return null
    const [x, y, z] = [Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)]
    const grown = (w) => [[Math.min(w.a[0], x), Math.min(w.a[1], y), Math.min(w.a[2], z)], [Math.max(w.b[0], x), Math.max(w.b[1], y), Math.max(w.b[2], z)]]
    let w = null
    for (let i = this.works.length - 1; i >= 0 && !w; i--) {
      const o = this.works[i]
      if (o.dim !== dim || o.did !== did || low(o.who) !== low(who)) continue
      if (x < o.a[0] - JOIN || x > o.b[0] + JOIN || y < o.a[1] - JOIN || y > o.b[1] + JOIN || z < o.a[2] - JOIN || z > o.b[2] + JOIN) continue
      const [a, b] = grown(o)
      if (b[0] - a[0] <= SPAN && b[2] - a[2] <= SPAN) w = o
    }
    if (w) {
      const [a, b] = grown(w)
      w.a = a; w.b = b; w.last = now
      // The latest work is the last one: found first next time.
      if (this.works.at(-1) !== w) { this.works.splice(this.works.indexOf(w), 1); this.works.push(w) }
    } else {
      w = { who, did, dim, a: [x, y, z], b: [x, y, z], c: {}, n: 0, at: now, last: now }
      this.works.push(w)
    }
    w.c[name] = (w.c[name] || 0) + 1
    w.n++
    this.trim(now)
    return w
  }

  placed (who, name, pos, dim, now = Date.now()) { return this.note(who, 'built', name, pos, dim, now) }
  dug (who, name, pos, dim, now = Date.now()) { return this.note(who, 'dug', name, pos, dim, now) }

  /** A block is gone: taken off the work it belonged to. Returns that work (someone may want to know whose it was). */
  gone (pos, dim, name) {
    const [x, y, z] = [Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)]
    const w = this.works.find((o) => o.did === 'built' && o.dim === dim && o.c[name] && x >= o.a[0] && x <= o.b[0] && y >= o.a[1] && y <= o.b[1] && z >= o.a[2] && z <= o.b[2])
    if (!w) return null
    w.n--
    if (--w.c[name] <= 0) delete w.c[name]
    if (w.n <= 0) this.works.splice(this.works.indexOf(w), 1)
    return w
  }

  /** How much it is worth remembering: size counts, a few blocks of dirt don't, and it fades with time. */
  worth (w, now) {
    const kinds = Object.keys(w.c).filter((n) => !PLAIN.test(n)).length
    const size = Math.log2(1 + w.n) + kinds * 1.5 + (w.did === 'dug' ? -2 : 0)
    return size - (now - w.last) / 86400000 // a day old: one point less
  }

  trim (now) {
    if (this.works.length <= MAX) return
    const keep = this.works.at(-1)
    const worst = this.works.filter((w) => w !== keep).sort((a, b) => this.worth(a, now) - this.worth(b, now))[0]
    this.works.splice(this.works.indexOf(worst), 1)
  }

  middle (w) { return { x: (w.a[0] + w.b[0]) / 2, y: w.a[1], z: (w.a[2] + w.b[2]) / 2, dim: w.dim } }

  /** Worth bringing up at all? Three cobblestone somebody stood on isn't. */
  notable (w) { return w.did === 'dug' ? w.n >= 24 : w.n >= 12 || Object.keys(w.c).filter((n) => !PLAIN.test(n) && !/torch$/.test(n)).length >= 2 }

  /** What it is, from what it is made of. */
  what (w) {
    const names = Object.keys(w.c)
    const count = (re) => names.filter((n) => re.test(n)).reduce((a, n) => a + w.c[n], 0)
    const [dx, dy, dz] = [0, 1, 2].map((i) => w.b[i] - w.a[i] + 1)
    if (w.did === 'dug') {
      if (count(/_log$|_stem$/) > w.n / 2) return 'trees'
      if (dy > Math.max(dx, dz) * 1.5 && dy >= 6) return 'a shaft'
      return Math.max(dx, dz) >= 10 && Math.min(dx, dz) <= 4 ? 'a tunnel' : 'a hole'
    }
    if (count(/^(wheat|carrots|potatoes|beetroots|farmland|melon_stem|pumpkin_stem)$/) > w.n / 3) return 'a farm'
    if (count(/redstone|repeater|comparator|piston|observer|hopper|rail$/) >= 4) return 'some redstone'
    if (count(/torch$|lantern$/) > w.n * 0.7) return 'lights'
    if ((count(/_door$/) && w.n >= 16) || (w.n >= 40 && dy >= 3 && Math.min(dx, dz) >= 3 && names.length >= 3)) return 'a house'
    if (dx <= 2 && dz <= 2 && dy >= 4) return 'a pillar'
    if (dy <= 2 && Math.max(dx, dz) >= 8 && Math.min(dx, dz) <= 4) return 'a path or bridge'
    if (dy >= 2 && Math.max(dx, dz) >= 6 && Math.min(dx, dz) <= 2) return 'a wall'
    return 'something'
  }

  /** "40 oak planks, 6 glass and a door" */
  made (w, max = 3) {
    const top = Object.entries(w.c).sort((a, b) => b[1] - a[1]).slice(0, max).map(([n, c]) => `${c} ${nice(n)}`)
    return top.join(', ')
  }

  /** spot: where it is, in words. ago: "12 min ago". */
  line (w, spot, ago) {
    const who = w.who === 'me' ? 'you' : w.who
    const what = this.what(w)
    return `${who} ${w.did === 'dug' ? (what === 'trees' ? 'chopped down' : 'dug') : 'built'} ${what} (${this.made(w)}): ${spot}${ago ? `, ${ago}` : ''}`
  }

  /** The works by someone and/or of some block, latest and biggest first. words: from a question. */
  find ({ who = null, words = [], dim = null, did = null, now = Date.now(), max = 3 } = {}) {
    const out = []
    for (const w of this.works) {
      if (dim && w.dim !== dim) continue
      if (did && w.did !== did) continue
      if (who && low(w.who) !== low(who)) continue
      const about = `${this.what(w)} ${Object.keys(w.c).map(nice).join(' ')}`
      const hits = words.filter((x) => about.includes(ALIKE[x] || x)).length
      if (words.length && !hits) continue
      out.push({ w, s: hits * 6 + this.worth(w, now) })
    }
    return out.sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.w)
  }

  toJSON () { return { works: this.works } }
}

module.exports = { Handiwork, PLAIN }
