'use strict'

/**
 * experience.js — learning from what happened, kept across sessions.
 *
 *   Outcomes: every action it takes is filed under what it was (action + its main target) and the situation (above or
 *   underground, day or night, the tool tier it had). Before deciding, the decision sees what happened in situations
 *   like this one: "mineBlock iron_ore with a wooden pickaxe: failed 3 of 3 (NO_SUITABLE_TOOL)". Things that keep
 *   failing are avoided; things that work are trusted.
 *
 *   Requests: when someone asked for something new and the action it picked for it worked, that phrase → action is
 *   remembered, so the next "make me a pumpkin patch" or "go chill by the lake" is done without working it out again.
 *   A mapping that fails twice more than it works is dropped.
 *
 *   situation(view)                      the tags: { place, time, tool }
 *   note(action, args, situation, result)
 *   advice(actions, situation, max)      lines for the decision prompt about these candidate actions
 *   learnRequest(text, plan, ok) / recallRequest(text)
 *   firstSight(name)                     a kind of creature or block it has never seen before (saved)
 */

const STOP = new Set(['a', 'an', 'the', 'me', 'my', 'some', 'can', 'could', 'you', 'u', 'please', 'pls', 'plz', 'for', 'to', 'of', 'it', 'this', 'that', 'go', 'and', 'with', 'would', 'will', 'just', 'now', 'here', 'there', 'hey', 'yo', 'bro', 'dude'])
const MAIN = ['blockType', 'itemName', 'ore', 'foodName', 'animal', 'crop', 'purpose', 'gesture', 'playerName']

const words = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w))

class Experience {
  constructor (data = {}) {
    this.outcomes = data.outcomes || {} // key → { ok, fail, code, msg, at }
    this.requests = data.requests || [] // { words, plan, ok, fail, example, at }
    this.seenKinds = new Set(data.seenKinds || []) // every kind of creature and notable block it has ever seen
  }

  /** First time it sees this kind of thing? (Then it's remembered.) */
  firstSight (name) {
    if (!name || this.seenKinds.has(name)) return false
    this.seenKinds.add(name)
    return true
  }

  /** Situation tags that change what works: where, when, what tool. */
  static situation ({ layout = '', time = 6000, pickTier = -1 } = {}) {
    return {
      place: /underground/.test(layout) ? 'underground' : /roof/.test(layout) ? 'indoors' : 'outdoors',
      time: time >= 13000 && time < 23000 ? 'night' : 'day',
      tool: ['no pickaxe', 'wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'][pickTier + 1] || 'no pickaxe'
    }
  }

  static key (name, args = {}, sit = {}) {
    const main = MAIN.map((k) => args[k]).find((v) => v !== undefined && v !== '')
    return `${name}${main ? ` ${String(main).toLowerCase()}` : ''}|${sit.place || '?'}|${sit.time || '?'}|${sit.tool || '?'}`
  }

  note (name, args, sit, result, now = Date.now()) {
    if (!name || /^(wait|chatMessage|emote|knowledge)$/.test(name) || result?.code === 'ABORTED') return
    const k = Experience.key(name, args, sit)
    const o = this.outcomes[k] ||= { ok: 0, fail: 0 }
    if (result.ok) o.ok++
    else { o.fail++; o.code = result.code || null; o.msg = String(result.message || '').slice(0, 120) }
    o.at = now
    const keys = Object.keys(this.outcomes)
    if (keys.length > 600) { // forget the stalest
      keys.sort((a, b) => (this.outcomes[a].at || 0) - (this.outcomes[b].at || 0)).slice(0, keys.length - 500).forEach((x) => delete this.outcomes[x])
    }
  }

  /**
   * What it learned about these candidate actions in this kind of situation (same action + target; the closest
   * situation first). Only telling records: 2+ tries, mostly failing or reliably working.
   */
  advice (candidates, sit, max = 4) {
    const out = []
    for (const c of candidates) {
      const head = Experience.key(c.name, c.args, {}).split('|')[0]
      const rows = Object.entries(this.outcomes).filter(([k]) => k.split('|')[0] === head)
      if (!rows.length) continue
      // Same situation counts most; any situation still says something.
      const score = ([k]) => { const [, p, t, tool] = k.split('|'); return (p === sit.place) + (t === sit.time) + 2 * (tool === sit.tool) }
      const [k, o] = rows.sort((a, b) => score(b) - score(a))[0]
      const n = o.ok + o.fail
      if (n < 2) continue
      const [, p, t, tool] = k.split('|')
      const where = `${p}, ${t}, ${tool === 'no pickaxe' ? 'no pickaxe' : `${tool} pickaxe`}`
      if (o.fail >= 2 && o.fail > o.ok) out.push(`${head} (${where}): failed ${o.fail} of ${n} times${o.code ? ` (${o.code}${o.msg ? `: ${o.msg}` : ''})` : ''}. Do something about that first, or do something else.`)
      else if (o.ok >= 3 && o.ok >= 3 * o.fail) out.push(`${head} (${where}): worked ${o.ok} of ${n} times.`)
      if (out.length >= max) break
    }
    return out
  }

  /** A request phrase and the action it turned into, after it ran: kept if it worked. */
  learnRequest (text, plan, ok, now = Date.now()) {
    const w = words(text)
    if (!w.length || !plan?.name) return
    const same = this.requests.find((r) => r.plan.name === plan.name && overlap(r.words, w) >= 0.75)
    if (same) { same[ok ? 'ok' : 'fail']++; same.at = now; if (same.fail >= same.ok + 2) this.requests.splice(this.requests.indexOf(same), 1); return }
    if (!ok) return
    this.requests.push({ words: w, plan: { name: plan.name, args: plan.args || {}, runs: plan.runs || 1, ...(plan.first ? { first: plan.first } : {}) }, ok: 1, fail: 0, example: String(text).slice(0, 80), at: now })
    if (this.requests.length > 150) this.requests.sort((a, b) => b.at - a.at).splice(150)
  }

  /** A remembered action for a request that reads like one that worked before, or null. */
  recallRequest (text) {
    const w = words(text)
    if (!w.length) return null
    const best = this.requests.map((r) => ({ r, s: overlap(r.words, w) })).filter((x) => x.s >= 0.75 && x.r.ok > x.r.fail).sort((a, b) => b.s - a.s)[0]
    return best ? { ...best.r.plan, learned: best.r.example } : null
  }

  toJSON () { return { outcomes: this.outcomes, requests: this.requests, seenKinds: [...this.seenKinds] } }
}

/** Shared words over the larger set (so "build a pumpkin patch" ≠ "build a house"). */
function overlap (a, b) {
  const A = new Set(a)
  const B = new Set(b)
  let n = 0
  for (const x of A) if (B.has(x)) n++
  return n / Math.max(A.size, B.size)
}

module.exports = { Experience, words, overlap }
