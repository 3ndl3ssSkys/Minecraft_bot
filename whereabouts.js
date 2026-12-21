'use strict'

/**
 * whereabouts.js — where the other players were last known to be.
 *
 * The game only shows players within range. Someone asked to come over who can't see the person who asked does one of
 * two things: heads for where they last saw them, or asks. This remembers the first part: every player it saw (with
 * where and when), and what they said about where they are ("im at 120 64 -30", "at the village").
 */

const GO_MS = 3 * 60000 // seen or told this recently: worth walking there without asking
const KEEP_MS = 30 * 60000

const bare = (name) => String(name || '').trim().toLowerCase()

class Whereabouts {
  constructor () { this.last = new Map() } // name -> { name, x, y (null = unknown), z, dim, at, how: 'seen' | 'told', label? }

  note (name, pos, dim, { how = 'seen', label = '', now = Date.now() } = {}) {
    if (!bare(name) || !pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return null
    const w = { name, x: Math.floor(pos.x), y: Number.isFinite(pos.y) ? Math.floor(pos.y) : null, z: Math.floor(pos.z), dim: String(dim), at: now, how, ...(label ? { label } : {}) }
    this.last.set(bare(name), w)
    if (this.last.size > 100) for (const [k, v] of this.last) if (now - v.at > KEEP_MS) this.last.delete(k)
    return w
  }

  /** Where to go looking for them, or null: never seen, too long ago, or in another dimension. */
  of (name, dim, { now = Date.now(), maxAge = GO_MS } = {}) {
    const w = this.last.get(bare(name))
    return w && now - w.at <= maxAge && w.dim === String(dim) ? w : null
  }

  /** It went there and they weren't: no use going again. */
  forget (name) { this.last.delete(bare(name)) }
}

/** "140 64 -30", "x 140 z -30", "140, -30" in a chat line → { x, y | null, z } or null. */
function coordsFrom (text) {
  const t = String(text || '').toLowerCase().replace(/\b([xyz])\s*[:=]?\s*(?=-?\d)/g, ' ').replace(/(\d)\.\d+/g, '$1').replace(/[,;/]+/g, ' ')
  const three = t.match(/(?:^|[^\d.-])(-?\d{1,7})\s+(-?\d{1,3})\s+(-?\d{1,7})(?!\d)/)
  if (three) return { x: Number(three[1]), y: Number(three[2]), z: Number(three[3]) }
  const two = t.match(/(?:^|[^\d.-])(-?\d{1,7})\s+(-?\d{1,7})(?!\d)/)
  return two ? { x: Number(two[1]), y: null, z: Number(two[2]) } : null
}

const NEVER_MIND = /\b(never ?mind|nvm|forget it|doesn'?t matter|dw|leave it|cancel|don'?t bother|stay (there|where you are))\b/i

/**
 * Their answer to "where are you?": { cancel: true }, { pos, label? } or null when it doesn't say.
 * resolve(text) → a place it knows by that name ({ label, x, y, z }) or null; coords: whether coordinates mean
 * anything to it (without F3 they don't: { unknownCoords: true }).
 */
function answer (text, { resolve = () => null, coords = true } = {}) {
  if (NEVER_MIND.test(text)) return { cancel: true }
  const c = coordsFrom(text)
  if (c) return coords ? { pos: c } : { unknownCoords: true }
  const place = resolve(String(text || ''))
  return place ? { pos: { x: place.x, y: place.y, z: place.z }, label: place.label } : null
}

module.exports = { Whereabouts, coordsFrom, answer, GO_MS }
