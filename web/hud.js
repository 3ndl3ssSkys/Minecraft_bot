'use strict'

/**
 * hud.js — what the panel (panel.html) and the view-only page (watch.html) both draw over the view: item icons, hearts,
 * food, experience and the hotbar, like the game does. Plain globals: the page's own script comes after it.
 */

/* global location, fetch, document, Image, localStorage */
const key = new URLSearchParams(location.search).get('key') || ''
const q = key ? `?key=${encodeURIComponent(key)}` : ''
const $ = (id) => document.getElementById(id)
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const pretty = (n) => String(n || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
let S = null // last state
let texBase = '/view/textures/1.21.4/'
// The textures of versions before 1.20 have these in one big sheet: the newer single files look the same.
const hudBase = () => (Number(texBase.match(/\/1\.(\d+)/)?.[1] ?? 21) < 20 ? '/view/textures/1.21.4/' : texBase)

// ------------------------------------------------------------------ icons
const icons = {} // name -> spec | null
const iconWait = new Set()
const imgs = {}
const drawn = {} // name -> data URL
function img (src) {
  if (!imgs[src]) { imgs[src] = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src }) }
  return imgs[src]
}
let iconTimer = null
function needIcons (names) {
  const missing = names.filter((n) => n && !(n in icons) && !iconWait.has(n))
  if (!missing.length) return
  missing.forEach((n) => iconWait.add(n))
  clearTimeout(iconTimer)
  iconTimer = setTimeout(async () => {
    const list = [...iconWait]
    const r = await fetch(`/icons${q}${q ? '&' : '?'}names=${list.join(',')}`).then((x) => x.json()).catch(() => null)
    if (!r) return
    texBase = r.base
    for (const n of list) { icons[n] = r.icons[n] ?? null; iconWait.delete(n) }
    await Promise.all(list.map(drawIcon))
    if (S) { if (window.onIcons) window.onIcons(S); renderHud(S) }
  }, 30)
}
function tintFace (ctx, color) {
  if (!color) return
  ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = color; ctx.fillRect(0, 0, 16, 16)
  ctx.globalCompositeOperation = 'source-over'
}
async function drawIcon (name) {
  const spec = icons[name]
  if (!spec) return
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const ctx = c.getContext('2d')
  ctx.imageSmoothingEnabled = false
  if (spec.flat) {
    const im = await img(texBase + spec.flat)
    if (!im) return
    ctx.drawImage(im, 0, 0, im.width, im.width, 0, 0, 32, 32)
    if (spec.tint) { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = spec.tint; ctx.fillRect(0, 0, 32, 32); ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(im, 0, 0, im.width, im.width, 0, 0, 32, 32); ctx.globalCompositeOperation = 'source-over' }
  } else if (spec.cube) {
    const [up, left, right] = await Promise.all([img(texBase + spec.cube.up), img(texBase + spec.cube.left), img(texBase + spec.cube.right)])
    const half = Boolean(spec.half)
    const sideH = half ? 7 : 14
    const top = half ? 7 : 0
    // corners of the little isometric block (32 px icon)
    const L = [3, 9 + top]; const T = [16, 2 + top]; const C = [16, 16 + top]; const R = [29, 9 + top]
    const face = (im, o, u, v, shade, tint, srcHalf) => {
      if (!im) return
      const s = im.width
      ctx.save()
      ctx.setTransform(u[0] / 16, u[1] / 16, v[0] / 16, v[1] / 16, o[0], o[1])
      ctx.beginPath(); ctx.rect(0, 0, 16, 16); ctx.clip()
      ctx.drawImage(im, 0, srcHalf ? s / 2 : 0, s, srcHalf ? s / 2 : s, 0, 0, 16, 16)
      if (tint) { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = tint; ctx.fillRect(0, 0, 16, 16); ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(im, 0, srcHalf ? s / 2 : 0, s, srcHalf ? s / 2 : s, 0, 0, 16, 16) }
      if (shade) { ctx.globalCompositeOperation = 'source-atop'; ctx.fillStyle = `rgba(0,0,0,${shade})`; ctx.fillRect(0, 0, 16, 16) }
      ctx.restore()
    }
    face(up, L, [T[0] - L[0], T[1] - L[1]], [C[0] - L[0], C[1] - L[1]], 0, spec.tint)
    face(left, L, [C[0] - L[0], C[1] - L[1]], [0, sideH], 0.22, spec.tintSides, half)
    face(right, C, [R[0] - C[0], R[1] - C[1]], [0, sideH], 0.42, spec.tintSides, half)
  }
  drawn[name] = c.toDataURL()
}
function itemHtml (it) {
  if (!it) return ''
  needIcons([it.name])
  const pic = drawn[it.name] ? `<img class="pix" src="${drawn[it.name]}" alt="">` : `<div class="txt">${esc(pretty(it.name).slice(0, 14))}</div>`
  const dur = it.dur != null && it.dur < 1 ? `<div class="dur"><div style="width:${Math.round(it.dur * 100)}%;background:hsl(${Math.round(it.dur * 120)},100%,50%)"></div></div>` : ''
  return `<div class="it" data-name="${esc(it.name)}" data-count="${it.count}">${pic}${dur}${it.count > 1 ? `<span class="n">${it.count}</span>` : ''}</div>`
}

// ------------------------------------------------------------------ hearts, food, xp, hotbar
let hudKey = ''
function hudScale () {
  const w = $('viewbox').clientWidth
  return w > 900 ? 2 : w > 520 ? 1.5 : 1
}
function renderHud (s) {
  const k = JSON.stringify([s.health, s.food, s.xp, s.xpProgress, s.hotbar, s.selected, hudScale(), Object.keys(drawn).length, s.gameMode, s.hardcore])
  if (k === hudKey) return
  hudKey = k
  const box = $('hudbar')
  box.style.setProperty('--hs', hudScale())
  // the chat sits above the hotbar, like in the game
  $('viewbox').style.setProperty('--hudh', s.online && !/spectator/.test(s.gameMode || '') ? `${Math.round((/creative/.test(s.gameMode || '') ? 24 : 42) * hudScale())}px` : '0px')
  if (!s.online || /creative|spectator/.test(s.gameMode || '')) {
    box.innerHTML = s.online && s.gameMode === 'creative' ? hotbarHtml(s) : ''
    return
  }
  const H = hudBase() + 'gui/sprites/hud/'
  const hc = s.hardcore ? 'hardcore_' : ''
  let hearts = ''
  for (let i = 0; i < 10; i++) {
    const v = s.health - i * 2
    const fill = v >= 2 ? `heart/${hc}full.png` : v === 1 ? `heart/${hc}half.png` : ''
    hearts += `<div><img class="pix" src="${H}heart/container.png">${fill ? `<img class="pix" src="${H}${fill}">` : ''}</div>`
  }
  let food = ''
  for (let i = 0; i < 10; i++) {
    const v = s.food - i * 2
    const fill = v >= 2 ? 'food_full.png' : v === 1 ? 'food_half.png' : ''
    food += `<div><img class="pix" src="${H}food_empty.png">${fill ? `<img class="pix" src="${H}${fill}">` : ''}</div>`
  }
  box.innerHTML = `<div class="stats"><div class="row9">${hearts}</div><div class="row9" style="flex-direction:row-reverse">${food}</div></div>
    <div class="xp"><img class="pix" src="${H}experience_bar_background.png" style="width:182px"><div style="position:absolute;left:0;top:0;width:${Math.round((s.xpProgress || 0) * 182)}px;height:5px;overflow:hidden"><img class="pix" src="${H}experience_bar_progress.png" style="width:182px"></div>${s.xp ? `<span class="lvl">${s.xp}</span>` : ''}</div>
    ${hotbarHtml(s)}`
}
function hotbarHtml (s) {
  const H = hudBase() + 'gui/sprites/hud/'
  return `<div class="hotbar"><img class="bg pix" src="${H}hotbar.png">
    <img class="sel pix" src="${H}hotbar_selection.png" style="left:${-1 + s.selected * 20}px">
    ${s.hotbar.map((it, i) => it ? `<div class="hb" style="left:${3 + i * 20}px">${itemHtml(it)}</div>` : '').join('')}</div>`
}
