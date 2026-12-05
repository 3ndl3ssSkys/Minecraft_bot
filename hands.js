'use strict'

/**
 * hands.js — changing what it holds, the way a player's hands do it.
 *
 * Mineflayer's bot.equip already uses the real slots: something on the hotbar is selected, something in the
 * backpack is moved onto the hotbar first. What it leaves out is the time and the hands:
 *   - a hotbar item is a number key or a turn of the wheel: a fraction of a second, shorter for practised players;
 *   - now and then the wrong neighbour gets picked first and corrected (mostly beginners, mostly under pressure);
 *   - an item in the backpack means opening the inventory, finding it and putting it on the bar: half a second for
 *     a good player, well over a second for a beginner. In a fight that is a long time, which is why players keep
 *     what they fight with on the bar (habits.js sorts the bar; this is what makes that matter).
 * Changes of hand happen one after another, never two at once. Reflex saves and parkour (`precise()`) go straight
 * through: those have their own timing and fumbles (reflexes.js). Armour and the off hand are untouched here (the
 * executor's menu time covers them).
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
  return (1250 - 800 * skill) * rand(0.8, 1.25)
}
/** Chance the wrong neighbouring slot is hit first. */
function fumbleChance (skill, pressure = false) {
  return 0.12 * (1 - skill) * (1 - skill) + (pressure ? 0.05 * (1 - skill) : 0)
}

/**
 * @param {object} o
 *   enabled()   behavior.hotbar
 *   skill()     0..1 (how practised its hands are)
 *   precise()   true while a reflex or a parkour run needs the hands at once
 *   pressure()  true in a fight or in danger (more slips)
 */
function installHands (bot, o = {}) {
  if (bot._hands) return bot._hands
  const enabled = o.enabled || (() => true)
  const skill = () => { const v = Number(safe(o.skill)); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5 }
  const precise = o.precise || (() => false)
  const pressure = o.pressure || (() => false)
  const raw = bot.equip.bind(bot)
  const stats = { keys: 0, fromPack: 0, slips: 0, direct: 0 }
  let queue = Promise.resolve()

  const find = (it) => {
    const cur = bot.inventory.slots[it.slot]
    if (cur && cur.type === it.type && cur.name === it.name) return cur
    return bot.inventory.items().find((i) => i.type === it.type && i.name === it.name) || null
  }

  bot.equip = function (item, destination) {
    if ((destination && destination !== 'hand') || !safe(enabled) || safe(precise)) { stats.direct++; return raw(item, destination) }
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
        await sleep(keyTime(s, steps))
        if (Math.random() < fumbleChance(s, safe(pressure))) {
          // The finger lands one key over; the wrong thing is in hand for a moment.
          const wrong = (target + (Math.random() < 0.5 ? 1 : 8)) % 9
          if (wrong !== cur) {
            stats.slips++
            try { bot.setQuickBarSlot(wrong) } catch { /* fine */ }
            await sleep(150 + 260 * (1 - s) * rand(0.6, 1.2))
          }
        }
        stats.keys++
      } else {
        stats.fromPack++
        await sleep(packTime(s))
      }
      if (safe(precise)) return raw(it, 'hand')
      now = find(it)
      return raw(now || it, 'hand')
    }
    const p = queue.then(run, run)
    queue = p.catch(() => {})
    return p
  }
  bot._hands = { raw, stats }
  return bot._hands
}

function safe (fn) { try { return fn ? fn() : undefined } catch { return undefined } }

module.exports = { installHands, keyTime, packTime, fumbleChance }
