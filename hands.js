'use strict'

/**
 * hands.js — changing what it holds, the way a player's hands do it.
 *
 * Mineflayer's bot.equip already uses the real slots: something on the hotbar is selected, something in the
 * backpack is moved onto the hotbar first. What it leaves out is the time and the hands:
 *   - a hotbar item is a number key or a turn of the wheel: a fraction of a second, shorter for practised players.
 *     With the wheel every slot on the way is held for a moment, and sometimes it rolls one too far and comes back;
 *   - now and then the wrong thing gets picked first and corrected (mostly beginners, mostly under pressure): the
 *     key next to the right one, or something on the bar that looks like it (the axe instead of the pickaxe);
 *   - an item in the backpack means opening the inventory, finding it and putting it on the bar: half a second for
 *     a good player, well over a second for a beginner. In a fight that is a long time, which is why players keep
 *     what they fight with on the bar (habits.js sorts the bar; this is what makes that matter).
 *   - armour and the off hand take hands too: the swap key for something already on the bar, a visit to the
 *     inventory otherwise.
 * Changes happen one after another, never two at once. Reflex saves and parkour (`precise()`) go straight
 * through: those have their own timing and fumbles (reflexes.js).
 */

const rand = (a, b) => a + Math.random() * (b - a)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const HOTBAR_START = 36
const HOTBAR_END = 44

/** Time for a hotbar switch (ms): a key press or `steps` notches of the wheel. skill 0..1. */
function keyTime (skill, steps = 1) {
  return (190 - 120 * skill) * rand(0.8, 1.25) + Math.min(3, Math.max(0, steps - 1)) * 18
}
/** Time to fetch something from the backpack onto the bar (ms). */
function packTime (skill) {
  return (2000 - 1550 * skill) * rand(0.8, 1.25)
}
/** Chance the wrong neighbouring slot is hit first. */
function fumbleChance (skill, pressure = false) {
  return 0.12 * (1 - skill) * (1 - skill) + (pressure ? 0.05 * (1 - skill) : 0)
}
/** Time to put something on (armour) or into the other hand (ms): the swap key from the bar, the inventory otherwise. */
function wearTime (skill, onBar, offHand) {
  if (onBar) return (offHand ? 2 : 2.4) * (190 - 120 * skill) * rand(0.8, 1.25) // select it, then swap (or right-click to wear)
  return (offHand ? 0.7 : 0.85) * packTime(skill)
}
/**
 * A player's own way of switching, fixed for a name: in polls about half use only the number keys, a quarter or so
 * only the wheel, and the rest both (keys for the low slots under the left hand, the wheel for 5 to 9).
 */
function habitFor (name) {
  let h = 2166136261
  for (const c of String(name || '')) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16 // mix: similar names differ
  const u = (h >>> 0) / 4294967296
  return u < 0.45 ? 'keys' : u < 0.7 ? 'wheel' : 'mixed'
}
/**
 * Does the wheel get used for this switch? By habit: 'keys' never, 'wheel' nearly always, 'mixed' for slots 5-9
 * (`target` 4-8). Without a habit: a neighbour mostly, far slots by number key.
 */
function usesWheel (steps, rnd = Math.random, habit = null, target = null) {
  if (habit === 'keys') return false
  if (habit === 'wheel') return rnd() < 0.92
  if (habit === 'mixed' && Number.isInteger(target)) return rnd() < (target >= 4 ? 0.85 : 0.1)
  return rnd() < (steps <= 1 ? 0.6 : steps === 2 ? 0.45 : steps === 3 ? 0.2 : 0.05)
}
/** The slots the wheel passes from `cur` to `target` the short way round, the target last. */
function wheelPath (cur, target) {
  const fwd = (target - cur + 9) % 9
  const dir = fwd <= 9 - fwd ? 1 : -1
  const out = []
  for (let c = cur; c !== target;) { c = (c + dir + 9) % 9; out.push(c) }
  return out
}
/** What kind of thing an item looks like at a glance (for grabbing the wrong one). */
function lookOf (name) {
  const n = String(name || '')
  const tool = n.match(/_(pickaxe|axe|shovel|hoe|sword)$/)
  if (tool) return 'tool:' + n.slice(0, -tool[0].length)
  if (/_(planks|log|wood)$/.test(n)) return 'wood'
  if (/^(cobblestone|stone|cobbled_deepslate|andesite|diorite|granite|tuff)$/.test(n)) return 'stone'
  if (/^(cooked_|raw_)?(beef|porkchop|mutton|chicken|rabbit|cod|salmon)$/.test(n) || /^cooked_/.test(n)) return 'meat'
  return null
}

/**
 * @param {object} o
 *   enabled()   behavior.hotbar
 *   skill()     0..1 (how practised its hands are)
 *   precise()   true while a reflex or a parkour run needs the hands at once
 *   pressure()  true in a fight or in danger (more slips)
 *   wheel()     false to always use number keys (default: the wheel for nearby slots, as most players do)
 */
function installHands (bot, o = {}) {
  if (bot._hands) return bot._hands
  const enabled = o.enabled || (() => true)
  const skill = () => { const v = Number(safe(o.skill)); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5 }
  const precise = o.precise || (() => false)
  const pressure = o.pressure || (() => false)
  const wheel = o.wheel || (() => true)
  const habit = () => { const h = safe(o.habit); return ['keys', 'wheel', 'mixed'].includes(h) ? h : habitFor(bot.username) }
  const raw = bot.equip.bind(bot)
  const stats = { keys: 0, wheel: 0, overshoots: 0, fromPack: 0, closed: 0, slips: 0, lookalikes: 0, worn: 0, direct: 0 }
  const select = (slot) => { try { if (bot.quickBarSlot !== slot) bot.setQuickBarSlot(slot) } catch { /* fine */ } }
  let queue = Promise.resolve()

  const find = (it) => {
    const cur = bot.inventory.slots[it.slot]
    if (cur && cur.type === it.type && cur.name === it.name) return cur
    return bot.inventory.items().find((i) => i.type === it.type && i.name === it.name) || null
  }

  bot.equip = function (item, destination) {
    if (!safe(enabled) || safe(precise)) { stats.direct++; return raw(item, destination) }
    if (destination && destination !== 'hand') {
      // Armour or the off hand: the same hands, so it waits its turn and takes its time.
      let w = item
      if (typeof w === 'number') w = bot.inventory.items().find((i) => i.type === item) || null
      if (!w || typeof w !== 'object' || !Number.isInteger(w.slot)) { stats.direct++; return raw(item, destination) }
      const wear = async () => {
        if (safe(precise)) return raw(w, destination)
        const now = find(w)
        if (!now) return raw(w, destination)
        stats.worn++
        const onBar = now.slot >= HOTBAR_START && now.slot <= HOTBAR_END
        const put = async () => {
          await sleep(wearTime(skill(), onBar, destination === 'off-hand'))
          return raw(find(w) || w, destination)
        }
        // From the bar it is a key (swap hands) or a right click; anything else means the inventory screen.
        return onBar ? put() : visit(put)
      }
      const q = queue.then(wear, wear)
      queue = q.catch(() => {})
      return q
    }
    let it = item
    if (typeof it === 'number') it = bot.inventory.items().find((i) => i.type === item) || null
    if (!it || typeof it !== 'object' || !Number.isInteger(it.slot)) return raw(item, destination)
    const run = async () => {
      if (safe(precise)) return raw(it, 'hand')
      let now = find(it)
      if (!now) return raw(it, 'hand') // gone: let the library say so
      const held = HOTBAR_START + (bot.quickBarSlot ?? 0)
      if (now.slot === held) return
      const s = skill()
      if (now.slot >= HOTBAR_START && now.slot <= HOTBAR_END) {
        const target = now.slot - HOTBAR_START
        const cur = bot.quickBarSlot ?? 0
        const steps = Math.min((target - cur + 9) % 9, (cur - target + 9) % 9)
        if (steps > 0 && safe(wheel) !== false && usesWheel(steps, Math.random, habit(), target)) {
          // The wheel: every slot on the way is in hand for a moment, and now and then it rolls one past.
          stats.wheel++
          await sleep((150 - 80 * s) * rand(0.7, 1.3))
          const way = wheelPath(cur, target)
          for (let k = 0; k < way.length - 1; k++) { select(way[k]); await sleep(rand(35, 80)) }
          if (Math.random() < 0.04 + 0.16 * (1 - s) + (safe(pressure) ? 0.06 : 0)) {
            const dir = way.length > 1 ? (way[way.length - 1] - way[way.length - 2] + 9) % 9 : (target - cur + 9) % 9
            stats.overshoots++
            select(target)
            await sleep(rand(30, 70))
            select((target + (dir === 1 ? 1 : 8)) % 9)
            await sleep(120 + 200 * (1 - s) * rand(0.6, 1.2))
          }
        } else {
          await sleep(keyTime(s, steps))
          if (Math.random() < fumbleChance(s, safe(pressure))) {
            // The finger lands one key over, or on the thing that looks like it; the wrong one is in hand for a moment.
            let wrong = (target + (Math.random() < 0.5 ? 1 : 8)) % 9
            const look = lookOf(now.name)
            if (look && Math.random() < 0.5) {
              const alike = []
              for (let k = 0; k < 9; k++) { const o2 = bot.inventory.slots[HOTBAR_START + k]; if (k !== target && k !== cur && o2 && lookOf(o2.name) === look) alike.push(k) }
              if (alike.length) { wrong = alike[Math.floor(Math.random() * alike.length)]; stats.lookalikes++ }
            }
            if (wrong !== cur) {
              stats.slips++
              select(wrong)
              await sleep(150 + 260 * (1 - s) * rand(0.6, 1.2))
            }
          }
        }
        stats.keys++
      } else {
        stats.fromPack++
        // Not where it thought: a look over the rows before it is found (beginners, and anyone in a hurry).
        const lost = Math.random() < fumbleChance(s, safe(pressure)) * 1.5
        return visit(async () => {
          await sleep(packTime(s) * (lost ? rand(1.4, 1.9) : 1))
          return raw(find(it) || it, 'hand')
        })
      }
      if (safe(precise)) return raw(it, 'hand')
      now = find(it)
      return raw(now || it, 'hand')
    }
    const p = queue.then(run, run)
    queue = p.catch(() => {})
    return p
  }
  /**
   * The inventory screen is open for `fn`: the keys do nothing meanwhile (vanilla.js reads `bot._invOpen`), and
   * closing it is told to the server, as the game does.
   */
  async function visit (fn) {
    bot._invOpen = (bot._invOpen || 0) + 1
    try {
      return await fn()
    } finally {
      bot._invOpen = Math.max(0, (bot._invOpen || 1) - 1)
      if (!bot._invOpen && !bot.currentWindow) { try { bot._client?.write?.('close_window', { windowId: 0 }) } catch {} }
      stats.closed++
    }
  }
  bot._hands = { raw, stats }
  return bot._hands
}

function safe (fn) { try { return fn ? fn() : undefined } catch { return undefined } }

module.exports = { installHands, keyTime, packTime, fumbleChance, wearTime, usesWheel, wheelPath, lookOf, habitFor }
