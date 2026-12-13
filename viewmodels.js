'use strict'

/**
 * viewmodels.js — repairs for the mob models in prismarine-viewer's page (the browser view of what the bot sees).
 *
 * Its model list (entities.json, built into the page's script) has three kinds of faults:
 *   - a model drawn for a texture half or twice as tall as the one shipped: zombies and husks (declared 64x32, the
 *     picture is 64x64) and sheep (no size given, so 64x64 is assumed; the picture is 64x32) come out stretched;
 *   - models whose textures are only listed per variant (horse colours, cat breeds, villager jobs) while the shape is
 *     called "default": nothing is drawn at all, the creature is invisible;
 *   - creatures newer than the list: drawn as a plain box.
 * `plan` works the fixes out from the list and the texture files, `patchBundle` writes them into the page's script as
 * it is served (the installed package is left alone), and `viewName` picks the model a creature is shown with.
 */

const fs = require('fs')
const path = require('path')

/** Newer creatures shown with the model of a close relative. */
const ALIAS = { bogged: 'skeleton', parched: 'skeleton', glow_squid: 'squid', trader_llama: 'llama', camel_husk: 'camel', zombie_nautilus: 'nautilus' }

/** The texture to draw a variant-only model with, where the first listed one is only an overlay. */
const BASE = {
  villager: 'textures/entity/villager/villager',
  zombie_villager: 'textures/entity/zombie_villager/zombie_villager'
}

/** Width and height of a PNG file, or null. */
function pngSize (file) {
  try {
    const fd = fs.openSync(file, 'r')
    const b = Buffer.alloc(24)
    fs.readSync(fd, b, 0, 24, 0)
    fs.closeSync(fd)
    return b.toString('latin1', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null
  } catch { return null }
}

/**
 * The fixes the model list needs: [{ name, texture?: path, sizes: [{ key, width, height }] }].
 * `sizeOf(texturePath)` gives a texture's real size (null when the file isn't there).
 */
function plan (entities, sizeOf) {
  const out = []
  for (const [name, e] of Object.entries(entities || {})) {
    const fix = { name, sizes: [] }
    for (const [key, g] of Object.entries(e.geometry || {})) {
      let tex = e.textures?.[key]
      if (!tex && key === 'default') {
        tex = [BASE[name], ...Object.values(e.textures || {})].find((t) => t && sizeOf(t))
        if (tex) fix.texture = tex
      }
      const real = tex && sizeOf(tex)
      if (!real) continue
      const w = g.texturewidth ?? 64
      const h = g.textureheight ?? 64
      // Only the classic mix-up (same width, half or double the height): other mismatches are odd shapes, not mobs.
      if (real[0] === w && (real[1] === h * 2 || real[1] * 2 === h)) fix.sizes.push({ key, width: real[0], height: real[1] })
    }
    if (fix.texture || fix.sizes.length) out.push(fix)
  }
  return out
}

/** Index just past the brace that closes the one at `open` (strings skipped), or -1. */
function closing (text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
    } else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i + 1
  }
  return -1
}

/**
 * Write the fixes into the page's script. Returns { text, done: [names], missed: [names] }; an entry it can't find
 * exactly once is left as it was.
 */
function patchBundle (text, fixes) {
  const done = []
  const missed = []
  for (const fix of fixes) {
    const anchor = `"${fix.name}":{"identifier":"minecraft:${fix.name}"`
    const at = text.indexOf(anchor)
    const end = at < 0 ? -1 : closing(text, at + fix.name.length + 3)
    if (at < 0 || end < 0 || text.indexOf(anchor, at + 1) >= 0) { missed.push(fix.name); continue }
    let body = text.slice(at, end)
    let ok = true
    if (fix.texture) {
      const t = body.indexOf('"textures":{')
      if (t < 0) ok = false
      else body = body.slice(0, t + 12) + `"default":${JSON.stringify(fix.texture)},` + body.slice(t + 12)
    }
    for (const s of fix.sizes) {
      const g = body.indexOf('"geometry":{')
      const k = g < 0 ? -1 : body.indexOf(`${JSON.stringify(s.key)}:{`, g)
      const open = k < 0 ? -1 : k + JSON.stringify(s.key).length + 1
      const stop = open < 0 ? -1 : closing(body, open)
      if (stop < 0) { ok = false; continue }
      let geo = body.slice(open, stop)
      if (/"texturewidth":\d+/.test(geo) && /"textureheight":\d+/.test(geo)) {
        geo = geo.replace(/"texturewidth":\d+/, `"texturewidth":${s.width}`).replace(/"textureheight":\d+/, `"textureheight":${s.height}`)
      } else if (!/"texture(width|height)"/.test(geo)) {
        geo = `{"texturewidth":${s.width},"textureheight":${s.height},` + geo.slice(1)
      } else { ok = false; continue }
      body = body.slice(0, open) + geo + body.slice(stop)
    }
    if (!ok) { missed.push(fix.name); continue }
    text = text.slice(0, at) + body + text.slice(end)
    done.push(fix.name)
  }
  return { text, done, missed }
}

/** Does this model draw something? (`fixed`: names whose missing texture was written into the page.) */
function usable (entities, name, fixed) {
  const e = entities?.[name]
  if (!e) return false
  return Object.keys(e.geometry || {}).some((k) => e.textures?.[k]) || Boolean(fixed?.has(name))
}

/** The model name to send for a creature: its own, a relative's, or undefined (then it's a plain box of its size). */
function viewName (entities, name, fixed) {
  if (!name) return undefined
  if (usable(entities, name, fixed)) return name
  const a = ALIAS[name]
  return a && usable(entities, a, fixed) ? a : undefined
}

/**
 * Everything for the running viewer, from the installed package: { script (the patched page script, or null),
 * nameFor(name), done, missed }. Never throws: with anything missing it changes nothing.
 */
function load () {
  const none = { script: null, nameFor: (n) => n, done: [], missed: [] }
  try {
    const root = path.dirname(require.resolve('prismarine-viewer/package.json'))
    const entities = require('prismarine-viewer/viewer/lib/entity/entities.json')
    const sizeOf = (t) => pngSize(path.join(root, 'public', t.replace(/^textures\//, 'textures/1.16.4/') + '.png'))
    const fixes = plan(entities, sizeOf)
    const r = patchBundle(fs.readFileSync(path.join(root, 'public', 'index.js'), 'utf8'), fixes)
    const fixed = new Set(fixes.filter((f) => f.texture && r.done.includes(f.name)).map((f) => f.name))
    return { script: r.done.length ? r.text : null, nameFor: (n) => viewName(entities, n, fixed), done: r.done, missed: r.missed }
  } catch { return none }
}

module.exports = { plan, patchBundle, viewName, usable, pngSize, closing, load, ALIAS, BASE }
