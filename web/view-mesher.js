/* The viewer's block mesher: a web worker that turns 16x16x16 sections of the world into triangles the way the game
 * does (viewworld.js prepares the quads of every block state; web/view-app.js draws the result).
 *
 * Like the game:
 * - a face is left out when the block in front of it hides it (a full opaque block, or the same glass/ice/water);
 * - light: every corner of a face takes the average block light and sky light of the four cells around it, and gets
 *   darker for each full block among them (smooth lighting); models with soft shadows off, and blocks that glow, take
 *   the light of one cell; faces are shaded by the side they face (top 1, bottom 0.5, north/south 0.8, east/west 0.6);
 * - grass, leaves and water take the colour of the biome, blended over the 5x5 columns around;
 * - blocks with several looks (grass tops turned four ways, stone mirrored) pick one from their position with the
 *   game's own random numbers, and plants stand a little off centre the same way;
 * - water and lava: corner heights averaged from the neighbours, the flowing texture turned the way it flows.
 * No dependencies: the same file runs in a browser worker and under Node (the tests).
 */
(function () {
'use strict'

const DIR = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]
const SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6]
const SHADE_NETHER = [0.9, 0.9, 0.8, 0.8, 0.6, 0.6]
// For a face looking along each side: the two axes that span it (indexes into x, y, z).
const SPAN = [[0, 2], [0, 2], [0, 1], [0, 1], [2, 1], [2, 1]]
const N = 18 // a section with one cell of its neighbours on every side
const AT = (x, y, z) => ((y + 1) * N + (z + 1)) * N + (x + 1)
const STEP = DIR.map((d) => (d[1] * N + d[2]) * N + d[0])

let P = null
let K = null // per kind: flags, shape, fluid, level, tint, colour, sway, block
const columns = new Map()
let env = { nether: false }

function init (palette) {
  P = palette
  const n = P.kinds.length
  K = { f: new Uint8Array(n), shape: new Int32Array(n), fluid: new Uint8Array(n), level: new Uint8Array(n), tint: new Uint8Array(n), colour: new Int32Array(n), sway: new Uint8Array(n), swayMax: new Float32Array(n), block: new Int32Array(n) }
  P.kinds.forEach((k, i) => {
    K.f[i] = k.f || 0; K.shape[i] = k.shape ?? -1; K.fluid[i] = k.fluid || 0; K.level[i] = k.level || 0; K.tint[i] = k.tint || 0
    K.colour[i] = k.colour ?? 0xffffff; K.sway[i] = k.sway || 0; K.swayMax[i] = k.swayMax || 0.25; K.block[i] = k.b ?? -1
  })
  P.kindOf = P.stateKind instanceof Uint16Array ? P.stateKind : Uint16Array.from(P.stateKind)
}

function unpack16 (buf) {
  const src = buf instanceof Uint16Array ? buf : new Uint16Array(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf)
  const out = new Uint16Array(4096)
  let j = 0
  for (let i = 0; i + 1 < src.length; i += 2) { out.fill(src[i], j, j + src[i + 1]); j += src[i + 1] }
  return out
}

function unpack8 (buf) {
  const src = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const out = new Uint8Array(4096)
  let j = 0
  for (let i = 0; i + 1 < src.length; i += 2) { out.fill(src[i], j, j + src[i + 1] + 1); j += src[i + 1] + 1 }
  return out
}

/** A column as one block of bytes (viewworld.packColumn) → the object form. */
function unpackColumn (data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data.buffer ? data.buffer : data, data.byteOffset || 0, data.byteLength)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = { minY: view.getInt32(0, true), flat: view.getUint8(6) === 1, secs: [], biomes: null }
  const count = view.getUint16(4, true)
  let at = 8
  const take = () => { const n = view.getUint32(at, true); at += 4; if (n === 0xffffffff) return undefined; const b = bytes.slice(at, at + n); at += n; return b }
  for (let i = 0; i < count; i++) {
    const s = take()
    if (s === undefined) { out.secs.push(null); continue }
    out.secs.push({ s: s.length ? new Uint16Array(s.buffer, 0, s.length >> 1) : null, l: take() })
  }
  out.biomes = take()
  return out
}

/** A packed column (viewworld.encodeColumn, or the same as bytes) → arrays. */
function decodeColumn (c) {
  if (c instanceof ArrayBuffer || ArrayBuffer.isView(c)) c = unpackColumn(c)
  return { minY: c.minY, flat: Boolean(c.flat), secs: c.secs.map((s) => s ? { s: s.s ? unpack16(s.s) : null, l: unpack8(s.l) } : null), biomes: c.biomes instanceof Uint8Array ? c.biomes : new Uint8Array(c.biomes) }
}

let lastKey = null
let lastCol = null
function col (cx, cz) {
  const k = cx + ',' + cz
  if (k !== lastKey) { lastKey = k; lastCol = columns.get(k) || null }
  return lastCol
}

/** Block state at a position: -1 where no column is loaded, -2 below the world. */
function stateAt (x, y, z) {
  const c = col(x >> 4, z >> 4)
  if (!c) return -1
  if (y < c.minY) return -2
  const sec = c.secs[(y - c.minY) >> 4]
  if (!sec || !sec.s) return 0
  return sec.s[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)]
}

/** Light at a position: sky in the high half, block light in the low half. */
function lightAt (x, y, z) {
  const c = col(x >> 4, z >> 4)
  if (!c || c.flat) return 0xf0
  const i = (y - c.minY) >> 4
  if (i >= c.secs.length) return 0xf0
  const sec = c.secs[i]
  if (i < 0 || !sec) return 0
  return sec.l[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)]
}

function biomeAt (x, y, z) {
  const c = col(x >> 4, z >> 4)
  if (!c) return -1
  const i = Math.max(0, Math.min(c.secs.length - 1, (y - c.minY) >> 4))
  return c.biomes[i * 64 + (((y & 15) >> 2) << 4) + (((z & 15) >> 2) << 2) + ((x & 15) >> 2)]
}

// ---------------------------------------------------------------------------------------------------------------------
// The game's random numbers (which of several looks a block gets, and how far a plant stands off centre)
// ---------------------------------------------------------------------------------------------------------------------

const MASK48 = (1n << 48n) - 1n
/** Mth.getSeed: a number from a block position. */
function positionSeed (x, y, z) {
  let l = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y)
  l = BigInt.asIntN(64, l * l * 42317861n + l * 11n)
  return l >> 16n
}

/** java.util.Random, as far as the game uses it here. */
function javaRandom (seed) {
  let s = (BigInt.asUintN(64, seed) ^ 0x5DEECE66Dn) & MASK48
  const next = (bits) => { s = (s * 0x5DEECE66Dn + 0xBn) & MASK48; return Number(BigInt.asIntN(32, s >> (48n - BigInt(bits)))) }
  return {
    nextLong: () => BigInt.asIntN(64, (BigInt(next(32)) << 32n) + BigInt(next(32))),
    nextInt (bound) {
      if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(next(31))) >> 31n)
      let bits, val
      do { bits = next(31); val = bits % bound } while (bits - val + (bound - 1) > 0x7fffffff)
      return val
    }
  }
}

/** Which model of a weighted list a block at this position shows. */
function pickModel (choices, seed, part) {
  if (choices.length === 1) return choices[0][0]
  let total = 0
  for (const c of choices) total += c[1]
  let rnd = javaRandom(seed)
  let n
  if (P.random === 'int') n = rnd.nextInt(total)
  else {
    if (part) rnd = javaRandom(rnd.nextLong()) // several parts: each starts again from one number drawn first
    n = Math.abs(Number(BigInt.asIntN(32, rnd.nextLong()))) % total
  }
  for (const c of choices) { n -= c[1]; if (n < 0) return c[0] }
  return choices[0][0]
}

// ---------------------------------------------------------------------------------------------------------------------
// One section
// ---------------------------------------------------------------------------------------------------------------------

const kind = new Uint16Array(N * N * N)
const light = new Uint8Array(N * N * N)
const gone = new Uint8Array(N * N * N) // 1: below the world or (for hiding faces) nothing to see past

function layer () { return { pos: [], uv: [], col: [], light: [], idx: [], n: 0 } }

function pushQuad (L, pts, uvs, rgb, shades, lights) {
  for (let i = 0; i < 4; i++) {
    L.pos.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2])
    L.uv.push(uvs[i * 2] / P.atlas[0], uvs[i * 2 + 1] / P.atlas[1])
    const s = shades[i] * 255
    L.col.push(rgb[0] * s, rgb[1] * s, rgb[2] * s)
    L.light.push((lights[i] & 15) * 17, (lights[i] >> 4) * 17)
  }
  L.idx.push(L.n, L.n + 1, L.n + 2, L.n, L.n + 2, L.n + 3)
  L.n += 4
}

const rgbOf = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255]

/** Mesh the section whose low corner is (sx, sy, sz). Returns { solid, clear } with typed arrays, or null when empty. */
function meshSection (sx, sy, sz) {
  const c = col(sx >> 4, sz >> 4)
  if (!c) return null
  const own = c.secs[(sy - c.minY) >> 4]
  if (!own || !own.s) return null
  // The section and a one-cell rim around it, so every lookup below is one array read.
  for (let y = -1; y <= 16; y++) {
    for (let z = -1; z <= 16; z++) {
      for (let x = -1; x <= 16; x++) {
        const i = AT(x, y, z)
        const s = stateAt(sx + x, sy + y, sz + z)
        kind[i] = s > 0 ? P.kindOf[s] : 0
        gone[i] = s === -2 ? 1 : 0
        light[i] = s === -1 ? 0xf0 : lightAt(sx + x, sy + y, sz + z)
      }
    }
  }
  const solid = layer()
  const clear = layer()
  const shadeBy = env.nether ? SHADE_NETHER : SHADE
  const tintCache = new Map()
  /** The biome colour at a block, averaged over the 5x5 columns around it (the game's default biome blend). */
  const biomeTint = (type, x, y, z) => {
    const key = type + '|' + x + '|' + (y >> 2) + '|' + z
    let v = tintCache.get(key)
    if (v) return v
    let r = 0; let g = 0; let b = 0; let n = 0
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const id = biomeAt(x + dx, y, z + dz)
        const colours = id >= 0 ? P.biomes[id] : null
        if (!colours) continue
        const col = colours[type - 1]
        r += (col >> 16) & 255; g += (col >> 8) & 255; b += col & 255; n++
      }
    }
    v = n ? [r / n / 255, g / n / 255, b / n / 255] : [1, 1, 1]
    tintCache.set(key, v)
    return v
  }
  const tintOf = (k, index, x, y, z) => {
    if (index >= 100) return rgbOf(P.dyes[index - 100] ?? 0xffffff)
    if (index < 0) return WHITE
    const t = K.tint[k]
    if (t === 4) return rgbOf(K.colour[k])
    if (t === 5) return biomeTint(4, x, y, z)
    if (t >= 1 && t <= 3) return biomeTint(t, x, y, z)
    return WHITE
  }

  const pts = new Array(12)
  const shades = [1, 1, 1, 1]
  const lights = [0, 0, 0, 0]
  const cornerAo = [0, 0, 0, 0]
  const cornerSky = [0, 0, 0, 0]
  const cornerBlock = [0, 0, 0, 0]

  for (let y = 0; y < 16; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const i = AT(x, y, z)
        const k = kind[i]
        if (!k) continue
        const flags = K.f[k]
        const wx = sx + x; const wy = sy + y; const wz = sz + z
        if (K.fluid[k]) fluid(k, i, x, y, z, wx, wy, wz, K.fluid[k] === 1 ? clear : solid, biomeTint)
        const shape = K.shape[k]
        if (shape < 0) continue
        const parts = P.shapes[shape]
        let seed = null
        let ox = 0; let oy = 0; let oz = 0
        if (K.sway[k]) {
          const l = positionSeed(wx, 0, wz)
          const max = K.swayMax[k]
          const clamp = (v) => Math.max(-max, Math.min(max, v))
          ox = clamp((Number(l & 15n) / 15 - 0.5) * 0.5)
          oz = clamp((Number((l >> 8n) & 15n) / 15 - 0.5) * 0.5)
          if (K.sway[k] === 2) oy = (Number((l >> 4n) & 15n) / 15 - 1) * 0.2
        }
        const L = flags & 8 ? clear : solid
        for (let pi = 0; pi < parts.length; pi++) {
          const choices = parts[pi]
          let mi = choices[0][0]
          if (choices.length > 1) {
            if (seed === null) seed = positionSeed(wx, flags & 32 ? wy - 1 : wy, wz)
            mi = pickModel(choices, seed, parts.length > 1)
          }
          const quads = P.models[mi]
          for (let qi = 0; qi < quads.length; qi++) {
            const q = quads[qi]
            const hid = q[0]
            if (hid >= 0) {
              const n = i + STEP[hid]
              const nk = kind[n]
              if (gone[n] || (K.f[nk] & 1)) continue
              if ((flags & 16) && K.block[nk] === K.block[k]) continue
            }
            const dir = q[1]
            const shade = q[2] & 1 ? shadeBy[dir] : (env.nether ? 0.9 : 1)
            for (let v = 0; v < 12; v++) pts[v] = q[5 + v]
            if ((q[2] & 2) && !(flags & 4)) {
              // Smooth lighting: the four cells around each corner of the face, in the layer the face looks into.
              const axis = dir >> 1 === 0 ? 1 : dir >> 1 === 1 ? 2 : 0
              const out = dir & 1
              let edge = true
              for (let v = 0; v < 4; v++) { const cv = pts[v * 3 + axis]; if (out ? cv < 0.9999 : cv > 0.0001) { edge = false; break } }
              const plane = edge ? i + STEP[dir] : i
              const [ua, va] = SPAN[dir]
              const su = ua === 0 ? 1 : ua === 1 ? N * N : N
              const sv = va === 0 ? 1 : va === 1 ? N * N : N
              const l0 = light[plane]
              const a0 = (K.f[kind[plane]] & 2) ? 0.2 : 1
              for (let cu = 0; cu < 2; cu++) {
                for (let cv = 0; cv < 2; cv++) {
                  const s1 = plane + (cu ? su : -su)
                  const s2 = plane + (cv ? sv : -sv)
                  const k1 = kind[s1]; const k2 = kind[s2]
                  const open1 = !(K.f[k1] & 1); const open2 = !(K.f[k2] & 1)
                  const cc = open1 || open2 ? s1 + (cv ? sv : -sv) : s1
                  const kc = kind[cc]
                  const l1 = light[s1] || l0; const l2 = light[s2] || l0; const lc = light[cc] || l0
                  const n = cu * 2 + cv
                  cornerAo[n] = (((K.f[k1] & 2) ? 0.2 : 1) + ((K.f[k2] & 2) ? 0.2 : 1) + ((K.f[kc] & 2) ? 0.2 : 1) + a0) / 4
                  cornerSky[n] = ((l1 >> 4) + (l2 >> 4) + (lc >> 4) + (l0 >> 4)) / 4
                  cornerBlock[n] = ((l1 & 15) + (l2 & 15) + (lc & 15) + (l0 & 15)) / 4
                }
              }
              for (let v = 0; v < 4; v++) {
                const fu = Math.max(0, Math.min(1, pts[v * 3 + ua]))
                const fv = Math.max(0, Math.min(1, pts[v * 3 + va]))
                const w = [(1 - fu) * (1 - fv), (1 - fu) * fv, fu * (1 - fv), fu * fv]
                shades[v] = shade * (cornerAo[0] * w[0] + cornerAo[1] * w[1] + cornerAo[2] * w[2] + cornerAo[3] * w[3])
                const sky = cornerSky[0] * w[0] + cornerSky[1] * w[1] + cornerSky[2] * w[2] + cornerSky[3] * w[3]
                const blk = cornerBlock[0] * w[0] + cornerBlock[1] * w[1] + cornerBlock[2] * w[2] + cornerBlock[3] * w[3]
                lights[v] = -1
                smooth[v * 2] = blk; smooth[v * 2 + 1] = sky
              }
            } else {
              const l = light[hid >= 0 ? i + STEP[hid] : i]
              for (let v = 0; v < 4; v++) { shades[v] = shade; lights[v] = l }
            }
            for (let v = 0; v < 4; v++) { pts[v * 3] += x + ox; pts[v * 3 + 1] += y + oy; pts[v * 3 + 2] += z + oz }
            pushSmooth(L, pts, q, tintOf(k, q[3], wx, wy, wz), shades, lights)
          }
        }
      }
    }
  }
  if (!solid.n && !clear.n) return null
  return { solid: pack(solid), clear: pack(clear) }
}

const WHITE = [1, 1, 1]
const smooth = new Float32Array(8)

/** A model quad: texture corners from the quad itself, light either one value a corner or the smooth pair. */
function pushSmooth (L, pts, q, rgb, shades, lights) {
  for (let i = 0; i < 4; i++) {
    L.pos.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2])
    L.uv.push(q[17 + i * 2] / P.atlas[0], q[18 + i * 2] / P.atlas[1])
    const s = shades[i] * 255
    L.col.push(rgb[0] * s, rgb[1] * s, rgb[2] * s)
    if (lights[i] < 0) L.light.push(smooth[i * 2] * 17, smooth[i * 2 + 1] * 17)
    else L.light.push((lights[i] & 15) * 17, (lights[i] >> 4) * 17)
  }
  L.idx.push(L.n, L.n + 1, L.n + 2, L.n, L.n + 2, L.n + 3)
  L.n += 4
}

function pack (L) {
  if (!L.n) return null
  return { pos: new Float32Array(L.pos), uv: new Float32Array(L.uv), col: new Uint8Array(L.col), light: new Uint8Array(L.light), idx: L.n > 65535 ? new Uint32Array(L.idx) : new Uint16Array(L.idx) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Water and lava
// ---------------------------------------------------------------------------------------------------------------------

/** How high a cell's fluid stands: 1 under more of it, 8/9 for a source, less as it thins; 0 for open air, -1 for a full block. */
function heightOf (i, type) {
  const k = kind[i]
  if (K.fluid[k] === type) {
    if (K.fluid[kind[i + STEP[1]]] === type) return 1
    const lv = K.level[k]
    return (lv === 0 || lv >= 8 ? 8 : 8 - lv) / 9
  }
  return (K.f[k] & 1) || gone[i] ? -1 : 0
}

function ownHeight (i, type) {
  const k = kind[i]
  if (K.fluid[k] !== type) return 0
  const lv = K.level[k]
  return (lv === 0 || lv >= 8 ? 8 : 8 - lv) / 9
}

function cornerHeight (type, own, h1, h2, diag) {
  if (h1 >= 1 || h2 >= 1) return 1
  let sum = 0; let w = 0
  const add = (h) => { if (h >= 0.8) { sum += h * 10; w += 10 } else if (h >= 0) { sum += h; w += 1 } }
  if (h1 > 0 || h2 > 0) { const hd = heightOf(diag, type); if (hd >= 1) return 1; add(hd) }
  add(own); add(h1); add(h2)
  return w ? sum / w : 0
}

function fluid (k, i, x, y, z, wx, wy, wz, L, biomeTint) {
  const type = K.fluid[k]
  const water = type === 1
  const same = (j) => K.fluid[kind[j]] === type
  const hides = (j) => (K.f[kind[j]] & 1) || gone[j]
  const up = i + STEP[1]; const down = i + STEP[0]
  const north = i + STEP[2]; const south = i + STEP[3]; const west = i + STEP[4]; const east = i + STEP[5]
  const drawUp = !same(up)
  const drawDown = !same(down) && !hides(down)
  const sides = [[2, north], [3, south], [4, west], [5, east]].filter(([, j]) => !same(j) && !hides(j))
  if (!drawUp && !drawDown && !sides.length) return
  const rgb = water ? biomeTint(3, wx, wy, wz) : WHITE
  const still = P.tex[water ? P.fluids.water_still : P.fluids.lava_still]
  const flow = P.tex[water ? P.fluids.water_flow : P.fluids.lava_flow] || still
  const overlay = water ? P.tex[P.fluids.water_overlay] : null
  if (!still) return
  const U = (r, u) => r[0] + u * r[2]
  const V = (r, v) => r[1] + v * r[2]
  const own = heightOf(i, type)
  let hNE, hNW, hSE, hSW
  if (own >= 1) hNE = hNW = hSE = hSW = 1
  else {
    const hn = heightOf(north, type); const hs = heightOf(south, type); const he = heightOf(east, type); const hw = heightOf(west, type)
    hNE = cornerHeight(type, own, hn, he, north + STEP[5])
    hNW = cornerHeight(type, own, hn, hw, north + STEP[4])
    hSE = cornerHeight(type, own, hs, he, south + STEP[5])
    hSW = cornerHeight(type, own, hs, hw, south + STEP[4])
  }
  const maxLight = (a, b) => (Math.max(light[a] >> 4, light[b] >> 4) << 4) | Math.max(light[a] & 15, light[b] & 15)
  const one = [1, 1, 1, 1]
  if (drawUp) {
    const e = 0.001
    hNW -= e; hSW -= e; hSE -= e; hNE -= e
    // Which way it runs: toward lower neighbours.
    let fx = 0; let fz = 0
    const mine = ownHeight(i, type)
    for (const [d, j] of [[2, north], [3, south], [4, west], [5, east]]) {
      let diff = 0
      if (same(j)) diff = mine - ownHeight(j, type)
      else if (!hides(j) && same(j + STEP[0])) diff = mine - (ownHeight(j + STEP[0], type) - 8 / 9)
      fx += DIR[d][0] * diff; fz += DIR[d][2] * diff
    }
    let uv
    if (fx === 0 && fz === 0) uv = [U(still, 0), V(still, 0), U(still, 0), V(still, 1), U(still, 1), V(still, 1), U(still, 1), V(still, 0)]
    else {
      const ang = Math.atan2(fz, fx) - Math.PI / 2
      const s = Math.sin(ang) * 0.25; const co = Math.cos(ang) * 0.25
      uv = [U(flow, 0.5 + (-co - s)), V(flow, 0.5 + (-co + s)), U(flow, 0.5 + (-co + s)), V(flow, 0.5 + (co + s)), U(flow, 0.5 + (co + s)), V(flow, 0.5 + (co - s)), U(flow, 0.5 + (co - s)), V(flow, 0.5 + (-co - s))]
    }
    const p = [x, y + hNW, z, x, y + hSW, z + 1, x + 1, y + hSE, z + 1, x + 1, y + hNE, z]
    const l = maxLight(i, up)
    const ls = [l, l, l, l]
    pushQuad(L, p, uv, rgb, one, ls)
    if (!hides(up)) pushQuad(L, [p[0], p[1], p[2], p[9], p[10], p[11], p[6], p[7], p[8], p[3], p[4], p[5]], [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]], rgb, one, ls)
    hNW += e; hSW += e; hSE += e; hNE += e
  }
  if (drawDown) {
    const l = maxLight(down, down)
    const s = env.nether ? 0.9 : 0.5
    pushQuad(L, [x, y + 0.001, z + 1, x, y + 0.001, z, x + 1, y + 0.001, z, x + 1, y + 0.001, z + 1], [U(still, 0), V(still, 1), U(still, 0), V(still, 0), U(still, 1), V(still, 0), U(still, 1), V(still, 1)], rgb, [s, s, s, s], [l, l, l, l])
  }
  for (const [d, j] of sides) {
    let h1, h2, x1, x2, z1, z2
    if (d === 2) { h1 = hNW; h2 = hNE; x1 = x; x2 = x + 1; z1 = z2 = z + 0.001 } else if (d === 3) { h1 = hSE; h2 = hSW; x1 = x + 1; x2 = x; z1 = z2 = z + 1 - 0.001 } else if (d === 4) { h1 = hSW; h2 = hNW; x1 = x2 = x + 0.001; z1 = z + 1; z2 = z } else { h1 = hNE; h2 = hSE; x1 = x2 = x + 1 - 0.001; z1 = z; z2 = z + 1 }
    const nk = kind[j]
    const behindGlass = overlay && (K.f[nk] & (16 | 64))
    const t = behindGlass ? overlay : flow
    const half = behindGlass ? 1 : 0.5
    const uv = [U(t, 0), V(t, (1 - h1) * half), U(t, half), V(t, (1 - h2) * half), U(t, half), V(t, half), U(t, 0), V(t, half)]
    const p = [x1, y + h1, z1, x2, y + h2, z2, x2, y + 0.001, z2, x1, y + 0.001, z1]
    const l = maxLight(j, j + STEP[1])
    const s = d < 4 ? 0.8 : 0.6
    const ss = [s, s, s, s]; const ls = [l, l, l, l]
    pushQuad(L, p, uv, rgb, ss, ls)
    if (!behindGlass) pushQuad(L, [p[0], p[1], p[2], p[9], p[10], p[11], p[6], p[7], p[8], p[3], p[4], p[5]], [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]], rgb, ss, ls)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------------------------------------------------

function handle (data, post) {
  switch (data.type) {
    case 'palette': init(data.palette); break
    case 'env': env = data.env; break
    case 'column': columns.set(data.x + ',' + data.z, decodeColumn(data.column)); lastKey = null; break
    case 'unload': columns.delete(data.x + ',' + data.z); lastKey = null; break
    case 'reset': columns.clear(); lastKey = null; break
    case 'block': {
      const c = col(data.x >> 4, data.z >> 4)
      if (!c || data.y < c.minY) break
      const i = (data.y - c.minY) >> 4
      if (i >= c.secs.length) break
      if (!c.secs[i]) c.secs[i] = { s: null, l: new Uint8Array(4096) }
      if (!c.secs[i].s) c.secs[i].s = new Uint16Array(4096)
      c.secs[i].s[((data.y & 15) << 8) | ((data.z & 15) << 4) | (data.x & 15)] = data.state
      break
    }
    case 'mesh': {
      let mesh = null
      try { mesh = P ? meshSection(data.x, data.y, data.z) : null } catch (err) { post({ type: 'error', message: String(err && err.stack || err) }) }
      const move = []
      for (const part of mesh ? [mesh.solid, mesh.clear] : []) if (part) move.push(part.pos.buffer, part.uv.buffer, part.col.buffer, part.light.buffer, part.idx.buffer)
      post({ type: 'mesh', key: data.key, stamp: data.stamp, mesh }, move)
      break
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { handle, init, meshSection, decodeColumn, unpackColumn, unpack16, unpack8, positionSeed, javaRandom, pickModel, columns, stateAt, lightAt, setEnv: (e) => { env = e } }
} else if (typeof window !== 'undefined') {
  (window.GameView = window.GameView || {}).mesher = { decodeColumn, unpackColumn, unpack16, unpack8 }
} else {
  self.onmessage = (e) => handle(e.data, (msg, move) => self.postMessage(msg, move || []))
}
})()
