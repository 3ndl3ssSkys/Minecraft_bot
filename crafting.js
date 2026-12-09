'use strict'
/**
 * Crafting the way a player does it.
 *
 * Mineflayer's own bot.craft clicks the ingredients in within one tick, writes the result into the output slot itself
 * and takes it without waiting for the server. This does it by hand instead: pick an ingredient up, click it into its
 * cells at a human pace, wait until the server shows what comes out, take that, put it away, and leave the grid
 * empty. Nothing is taken unless it is the item that was wanted.
 *
 * Only clicks Mineflayer predicts correctly are used (pick up, put down, put one down, take the result with an empty
 * cursor, shift-click a grid cell back), so its picture of the window stays the server's.
 */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The recipe as grid cells (row by row), or null when it doesn't fit this grid.
 * Shaped recipes start in the top-left corner; loose ingredients fill the cells that are left.
 */
function layout (recipe, w, h, nameOf) {
  const cells = new Array(w * h).fill(null)
  if (recipe.inShape) {
    if (recipe.inShape.length > h || recipe.inShape.some((row) => row.length > w)) return null
    let unknown = false
    recipe.inShape.forEach((row, y) => row.forEach((ing, x) => {
      if (!ing || ing.id === -1 || ing.id == null) return
      const name = nameOf(ing.id)
      if (name) cells[y * w + x] = name; else unknown = true
    }))
    if (unknown) return null
  }
  for (const ing of recipe.ingredients || []) {
    const free = cells.indexOf(null)
    const name = nameOf(ing.id)
    if (free < 0 || !name) return null
    cells[free] = name
  }
  return cells.some(Boolean) ? cells : null
}

/** Milliseconds between two clicks in a menu: a beginner about a third of a second, a practised player a tenth. */
function clickTime (skill = 0.5, rnd = Math.random) {
  const s = Math.max(0, Math.min(1, Number.isFinite(skill) ? skill : 0.5))
  return Math.round((330 - 150 * s) * (0.7 + 0.6 * rnd())) // people manage five or six separate clicks a second at best
}

/** Finding the next ingredient among the slots takes a little longer than a click on something already found. */
function findTime (skill = 0.5, rnd = Math.random) {
  const s = Math.max(0, Math.min(1, Number.isFinite(skill) ? skill : 0.5))
  return Math.round((620 - 420 * s) * (0.7 + 0.6 * rnd()))
}

/**
 * How many crafts to lay out in one go. One cell per ingredient: the whole lot at once (a stack of logs into the
 * grid). Several cells of the same thing: a few rounds of one item per cell, like right-clicking along the shape.
 */
function batch (cells, crafts, have) {
  const per = {}
  for (const c of cells) if (c) per[c] = (per[c] || 0) + 1
  let n = crafts
  for (const [name, k] of Object.entries(per)) n = Math.min(n, Math.floor((have[name] || 0) / k))
  const spread = Object.values(per).some((k) => k > 1)
  return Math.max(0, Math.min(n, spread ? 4 : 64))
}

/**
 * Lay the recipe out and take the results.
 * `win` = { window, w, h, first (first grid slot), result (result slot), invStart, invEnd }.
 * `opts.expect` is the item name that has to come out; `opts.pause(kind)` waits between clicks ('click' or 'find').
 * Returns { made (items), crafts, clicks, why } where `why` says what stopped it early.
 */
async function craftByClicks (bot, win, recipe, crafts, opts = {}) {
  const { window, w, h, first, result, invStart, invEnd } = win
  const nameOf = opts.nameOf || ((id) => bot.registry.items[id]?.name || null)
  const pause = opts.pause || (() => Promise.resolve())
  const resultWait = opts.wait ?? 1500
  const expect = opts.expect || nameOf(recipe.result.id)
  const out = { made: 0, crafts: 0, clicks: 0, why: null }
  const cells = layout(recipe, w, h, nameOf)
  if (!cells) { out.why = 'the recipe does not fit this grid'; return out }
  const stopped = () => Boolean(opts.signal?.aborted)
  const click = async (slot, button = 0, mode = 0, kind = 'click') => {
    await pause(kind)
    if (stopped()) throw new Error('stopped')
    out.clicks++
    await bot.clickWindow(slot, button, mode)
  }
  const sources = (name) => { const list = []; for (let s = invStart; s < invEnd; s++) if (window.slots[s]?.name === name) list.push(s); return list }
  const carried = () => { const have = {}; for (let s = invStart; s < invEnd; s++) { const it = window.slots[s]; if (it) have[it.name] = (have[it.name] || 0) + it.count } return have }
  const inCell = (i) => window.slots[first + i]?.count || 0
  const putCursorAway = async () => { if (window.selectedItem) { await pause('click'); out.clicks++; await bot.putSelectedItemRange(invStart, invEnd, window, null) } }
  const shown = async () => { for (let t = 0; t < resultWait && !window.slots[result]; t += 50) await wait(50); return window.slots[result] || null }

  try {
    let left = crafts
    while (left > 0 && !stopped()) {
      const n = batch(cells, left, carried())
      if (n < 1) { out.why = out.why || 'out of ingredients'; break }
      // 1. Ingredients into their cells, one kind after the other.
      const kinds = [...new Set(cells.filter(Boolean))]
      for (const name of kinds) {
        const mine = cells.map((c, i) => (c === name ? i : -1)).filter((i) => i >= 0)
        let guard = 0
        while (mine.some((i) => inCell(i) < n) && guard++ < 40) {
          const src = sources(name)[0]
          if (src === undefined && !window.selectedItem) break
          if (!window.selectedItem) await click(src, 0, 0, 'find') // pick the stack up
          const cursor = window.selectedItem
          if (!cursor || cursor.name !== name) { await putCursorAway(); break }
          if (mine.length === 1) {
            const need = n - inCell(mine[0])
            // A few: one click each. More: the whole stack goes in, and what is left over comes back at the end.
            if (need <= 3 && cursor.count > need) for (let k = 0; k < need; k++) await click(first + mine[0], 1, 0)
            else await click(first + mine[0], 0, 0)
          } else {
            // One into each cell that is short, along the shape.
            for (const i of mine) { if (!window.selectedItem) break; if (inCell(i) < n) await click(first + i, 1, 0) }
          }
          if (window.selectedItem && !mine.some((i) => inCell(i) < n)) await putCursorAway()
        }
        await putCursorAway()
        if (mine.some((i) => inCell(i) < 1)) { out.why = `no ${name} to put in the grid`; break }
      }
      if (out.why) break
      // 2. What does the server say comes out?
      let took = 0
      for (let k = 0; k < n && !stopped(); k++) {
        const res = await shown()
        if (!res) { if (!took) out.why = 'nothing came out'; break }
        if (res.name !== expect) { out.why = `that makes ${res.name}, not ${expect}`; break }
        const count = res.count
        await click(result, 0, 0) // take it
        await putCursorAway()
        out.made += count; out.crafts++; took++
      }
      if (!took) break
      left -= took
      if (took < n) break
    }
  } catch (err) {
    out.why = out.why || err.message
  } finally {
    // 3. Never leave things lying in the grid or on the cursor.
    try {
      if (window.selectedItem) await bot.putSelectedItemRange(invStart, invEnd, window, null)
      for (let i = 0; i < cells.length; i++) if (window.slots[first + i]) { out.clicks++; await bot.clickWindow(first + i, 0, 1) }
    } catch (err) { out.why = out.why || err.message }
  }
  return out
}

module.exports = { craftByClicks, layout, clickTime, findTime, batch }
