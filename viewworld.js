'use strict'

/**
 * viewworld.js — the world as the viewer's own renderer draws it (web/view-app.js and web/view-mesher.js).
 *
 * The game draws a block from three things: its block state file (which model for which properties), the models
 * (boxes with a texture per face) and the textures. This file reads those for the exact Minecraft version the bot is
 * on and turns every block state into ready quads (corners, texture corners, which side hides it, tint, shading), so
 * the page only has to light and place them. It also packs chunk columns with their block light and sky light.
 *
 * Where the game files come from:
 *  - `GameAssets`: block states, models, one picture with every block, item and entity texture, and the animation
 *    timings, for the bot's exact version, fetched once from the public mcmeta mirror of the game's own files into
 *    the save folder (data/viewer-assets/java-<version>/). Nothing of it is kept in this repository.
 *  - until that is there (or offline): the files prismarine-viewer ships (up to 1.21.4, no animation frames, no
 *    chest/bed/sign textures), with newer blocks drawn as the nearest block it knows.
 */

const fs = require('fs')
const path = require('path')

const MIRROR = 'https://raw.githubusercontent.com/misode/mcmeta'
const DIRS = ['down', 'up', 'north', 'south', 'west', 'east']
const DIR_VEC = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]

// ---------------------------------------------------------------------------------------------------------------------
// Game files
// ---------------------------------------------------------------------------------------------------------------------

const bare = (n) => String(n || '').replace(/^minecraft:/, '')

/** Width and height of a PNG from its header. */
function pngSize (buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/**
 * The game's own files for one version, cached on disk. `load()` reads the cache (null when it isn't complete);
 * `ensure()` fetches what is missing in the background and calls back when the set is whole.
 */
class GameAssets {
  constructor ({ dir, version, log, fetch: f }) {
    this.version = String(version)
    this.dir = path.join(dir, `java-${this.version}`)
    this.log = log || { info () {}, warn () {} }
    this.fetch = f || globalThis.fetch
    this.busy = null
    this.failed = false
    this.waiting = []
  }

  file (name) { return path.join(this.dir, name) }

  /** The cached set, or null. */
  load () {
    try {
      if (!fs.existsSync(this.file('ok.json')) || !fs.existsSync(this.file('biomes.json'))) return null
      const read = (n) => JSON.parse(fs.readFileSync(this.file(n), 'utf8'))
      const atlas = read('atlas.json')
      const size = pngSize(fs.readFileSync(this.file('atlas.png')))
      if (!size) return null
      const maps = {}
      for (const n of ['grass', 'foliage', 'dry_foliage']) if (fs.existsSync(this.file(`colormap-${n}.png`))) maps[n] = this.file(`colormap-${n}.png`)
      let dims = {}
      try { dims = read('dims.json') } catch { /* older versions keep these in code */ }
      return makeSet({ id: `java-${this.version}`, full: true, blockstates: read('blockstates.json'), models: read('models.json'), rects: atlas, size: [size.width, size.height], atlasFile: this.file('atlas.png'), anim: read('anim.json'), biomes: read('biomes.json'), dims, colormaps: maps })
    } catch { return null }
  }

  /** Fetch the files once (in the background). `then` is called with the set when it is complete. */
  ensure (then) {
    if (then) this.waiting.push(then)
    if (this.busy || this.failed) return this.busy
    const done = this.load()
    if (done) { this.flush(done); return null }
    this.busy = this.download().then((set) => { this.busy = null; if (set) this.flush(set) }, (err) => {
      this.busy = null
      this.failed = true
      this.log.warn(`Viewer: could not fetch the game's block files for ${this.version} (${String(err.message || err).split('\n')[0]}). Using the ones that came with prismarine-viewer; blocks newer than 1.21.4 are drawn as the nearest older block.`)
    })
    return this.busy
  }

  flush (set) { for (const fn of this.waiting.splice(0)) { try { fn(set) } catch { /* the viewer went away */ } } }

  async get (rel, as = 'buffer') {
    let last
    for (let i = 0; i < 3; i++) {
      try {
        const res = await this.fetch(`${MIRROR}/${rel}`)
        if (res.status === 404) { const e = new Error(`not found: ${rel}`); e.missing = true; throw e }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${rel}`)
        return as === 'json' ? await res.json() : Buffer.from(await res.arrayBuffer())
      } catch (err) { last = err; if (err.missing) break; await new Promise((resolve) => setTimeout(resolve, 600 * (i + 1))) }
    }
    throw last
  }

  async download () {
    const v = this.version
    fs.mkdirSync(this.dir, { recursive: true })
    const save = (n, data) => fs.writeFileSync(this.file(n), typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
    const [states, models, rects, png] = await Promise.all([
      this.get(`${v}-summary/assets/block_definition/data.min.json`, 'json'),
      this.get(`${v}-summary/assets/model/data.min.json`, 'json'),
      this.get(`${v}-atlas/all/data.min.json`, 'json'),
      this.get(`${v}-atlas/all/atlas.png`)
    ])
    // Animated textures are strips of frames; how fast they run is in a small file next to each.
    const anim = {}
    const strips = Object.keys(rects).filter((n) => n.startsWith('block/') && rects[n][3] > rects[n][2])
    let i = 0
    const worker = async () => {
      while (i < strips.length) {
        const n = strips[i++]
        try { anim[n] = (await this.get(`${v}-assets/assets/minecraft/textures/${n}.png.mcmeta`, 'json')).animation || {} } catch { anim[n] = {} }
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    // Biomes (grass, leaf, water, sky and fog colours; temperature and rain for the colour maps) and the colour maps.
    const optional = async (rel, as) => { try { return await this.get(rel, as) } catch (err) { if (err.missing) return null; throw err } }
    const [biomes, dims, grass, foliage, dry] = await Promise.all([
      this.get(`${v}-summary/data/worldgen/biome/data.min.json`, 'json'),
      optional(`${v}-summary/data/dimension_type/data.min.json`, 'json'),
      this.get(`${v}-assets/assets/minecraft/textures/colormap/grass.png`),
      this.get(`${v}-assets/assets/minecraft/textures/colormap/foliage.png`),
      optional(`${v}-assets/assets/minecraft/textures/colormap/dry_foliage.png`)
    ])
    save('biomes.json', biomes); save('dims.json', dims || {})
    save('colormap-grass.png', grass); save('colormap-foliage.png', foliage); if (dry) save('colormap-dry_foliage.png', dry)
    save('blockstates.json', states); save('models.json', models); save('atlas.json', rects); save('atlas.png', png); save('anim.json', anim)
    save('ok.json', { version: v, at: Date.now() })
    this.log.info(`Viewer: the game's own block files for ${v} are in place (${Object.keys(states).length} blocks, ${Object.keys(rects).length} textures).`)
    return this.load()
  }
}

/** The files prismarine-viewer ships for the nearest version it knows, in the same form. */
function shippedSet (version) {
  const root = path.join(path.dirname(require.resolve('prismarine-viewer/package.json')), 'public')
  let v = '1.21.4'
  try { v = require('prismarine-viewer/viewer/lib/version').getVersion(version) || '1.21.4' } catch { /* newest */ }
  const dir = path.join(root, 'textures', v)
  const sub = fs.existsSync(path.join(dir, 'blocks')) ? 'blocks' : 'block'
  const files = fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith('.png'))
  files.unshift('missing_texture.png')
  let n = 1
  while (n * n < files.length) n *= 2
  const rects = {}
  files.forEach((f, i) => { rects[`block/${f.slice(0, -4)}`] = [(i % n) * 16, Math.floor(i / n) * 16, 16, 16] })
  const models = {}
  for (const [k, m] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, 'blocks_models.json'), 'utf8')))) models[`block/${k}`] = m
  const maps = {}
  for (const n of ['grass', 'foliage']) { const f = path.join(dir, 'colormap', `${n}.png`); if (fs.existsSync(f)) maps[n] = f }
  return makeSet({ id: `shipped-${v}`, full: false, version: v, colormaps: maps, blockstates: JSON.parse(fs.readFileSync(path.join(dir, 'blocks_states.json'), 'utf8')), models, rects, size: [n * 16, n * 16], atlasFile: path.join(root, 'textures', `${v}.png`), anim: {} })
}

function makeSet (s) {
  const key = (n) => { const b = bare(n).replace(/^blocks\//, 'block/'); return b.includes('/') ? b : `block/${b}` }
  return { ...s, model: (n) => s.models[key(n)] || s.models[bare(n)], rect: (n) => s.rects[key(n)] || null, texKey: key }
}

// ---------------------------------------------------------------------------------------------------------------------
// Models → quads
// ---------------------------------------------------------------------------------------------------------------------

/** A model with its parents folded in: { textures, elements, ao }. */
function resolveModel (set, name) {
  const textures = {}
  let elements = null
  let ao
  let m = set.model(name)
  for (let guard = 0; m && guard < 16; guard++) {
    for (const [k, v] of Object.entries(m.textures || {})) if (!(k in textures)) textures[k] = typeof v === 'string' ? v : v?.sprite
    if (!elements && m.elements) elements = m.elements
    if (ao === undefined && m.ambientocclusion !== undefined) ao = m.ambientocclusion
    m = m.parent ? set.model(m.parent) : null
  }
  const tex = (v, depth = 0) => (typeof v === 'string' && v[0] === '#' && depth < 12) ? tex(textures[v.slice(1)], depth + 1) : v
  return { texture: (v) => { const t = tex(v); return typeof t === 'string' && t[0] !== '#' ? set.texKey(t) : null }, elements: elements || [], ao: ao !== false }
}

// The game's corner order for each face of a box (FaceInfo), as indexes into [x0,y0,z0,x1,y1,z1].
const FACE_CORNERS = {
  down: [[0, 1, 5], [0, 1, 2], [3, 1, 2], [3, 1, 5]],
  up: [[0, 4, 2], [0, 4, 5], [3, 4, 5], [3, 4, 2]],
  north: [[3, 4, 2], [3, 1, 2], [0, 1, 2], [0, 4, 2]],
  south: [[0, 4, 5], [0, 1, 5], [3, 1, 5], [3, 4, 5]],
  west: [[0, 4, 2], [0, 1, 2], [0, 1, 5], [0, 4, 5]],
  east: [[3, 4, 5], [3, 1, 5], [3, 1, 2], [3, 4, 2]]
}

/** The texture corners a face gets when the model names none (from where the box sits). */
function defaultUv (face, f, t) {
  switch (face) {
    case 'down': return [f[0], 16 - t[2], t[0], 16 - f[2]]
    case 'up': return [f[0], f[2], t[0], t[2]]
    case 'north': return [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]]
    case 'south': return [f[0], 16 - t[1], t[0], 16 - f[1]]
    case 'west': return [f[2], 16 - t[1], t[2], 16 - f[1]]
    default: return [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]]
  }
}

/** Texture corner of a point on a face, for textures that stay put when the block is turned (uvlock). */
function lockedUv (dir, p) {
  const [x, y, z] = [p[0] * 16, p[1] * 16, p[2] * 16]
  switch (dir) {
    case 0: return [x, 16 - z]
    case 1: return [x, z]
    case 2: return [16 - x, 16 - y]
    case 3: return [x, 16 - y]
    case 4: return [z, 16 - y]
    default: return [16 - z, 16 - y]
  }
}

function rotate (p, axis, rad, origin, scale) {
  const c = Math.cos(rad); const s = Math.sin(rad)
  const [x, y, z] = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]
  let r
  if (axis === 'x') r = [x, (y * c - z * s) * scale, (y * s + z * c) * scale]
  else if (axis === 'y') r = [(x * c + z * s) * scale, y, (-x * s + z * c) * scale]
  else r = [(x * c - y * s) * scale, (x * s + y * c) * scale, z]
  return [r[0] + origin[0], r[1] + origin[1], r[2] + origin[2]]
}

/** The side a direction faces after a block state's x then y turn (in degrees, as the state file gives them). */
function turnDir (d, x, y) {
  let v = DIR_VEC[d]
  v = rotate(v, 'x', -x * Math.PI / 180, [0, 0, 0], 1)
  v = rotate(v, 'y', -y * Math.PI / 180, [0, 0, 0], 1)
  return nearestDir(v)
}

function nearestDir (v) {
  let best = 0; let dot = -Infinity
  for (let d = 0; d < 6; d++) { const k = v[0] * DIR_VEC[d][0] + v[1] * DIR_VEC[d][1] + v[2] * DIR_VEC[d][2]; if (k > dot + 1e-6) { dot = k; best = d } }
  return best
}

const round = (n) => Math.round(n * 1e5) / 1e5

/**
 * One model at one block-state turn → quads. A quad is
 * [hiddenBy (side 0-5 or -1), side it faces, flags (1 shaded, 2 soft shadows), tint index, texture number,
 *  12 corner coordinates (block = 0..1), 8 texture coordinates (pixels in the big picture)].
 */
function bakeModel (set, texIds, name, x = 0, y = 0, uvlock = false) {
  const model = resolveModel(set, name)
  const quads = []
  for (const el of model.elements) {
    const box = [...el.from, ...el.to]
    const rot = el.rotation
    const rad = rot ? rot.angle * Math.PI / 180 : 0
    const rescale = rot && rot.rescale ? 1 / Math.cos(Math.abs(rad)) : 1
    for (const [face, f] of Object.entries(el.faces || {})) {
      const texName = model.texture(f.texture)
      const rect = texName && set.rect(texName)
      if (!rect) continue
      const uv = f.uv || defaultUv(face, el.from, el.to)
      const turn = ((f.rotation || 0) / 90) & 3
      const uvAt = [[uv[0], uv[1]], [uv[0], uv[3]], [uv[2], uv[3]], [uv[2], uv[1]]]
      const pts = []
      for (const c of FACE_CORNERS[face]) {
        let p = [box[c[0]], box[c[1]], box[c[2]]]
        if (rot) p = rotate(p, rot.axis, rad, rot.origin, rescale)
        p = [p[0] / 16, p[1] / 16, p[2] / 16]
        if (x) p = rotate(p, 'x', -x * Math.PI / 180, [0.5, 0.5, 0.5], 1)
        if (y) p = rotate(p, 'y', -y * Math.PI / 180, [0.5, 0.5, 0.5], 1)
        pts.push(p)
      }
      // Which way it ends up facing (for shading and for the light it takes).
      const a = pts[0]; const b = pts[1]; const c = pts[2]
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])]
      const dir = nearestDir(n)
      const frame = rect[2] // animated textures are strips of square frames; the first is the one drawn
      const hide = DIRS.indexOf(f.cullface === 'bottom' ? 'down' : f.cullface === 'top' ? 'up' : f.cullface)
      const out = [hide >= 0 ? turnDir(hide, x, y) : -1, dir, (el.shade === false ? 0 : 1) | (model.ao ? 2 : 0), f.tintindex ?? -1, texIds(texName)]
      for (const p of pts) out.push(round(p[0]), round(p[1]), round(p[2]))
      // Pull the texture corners a hair toward the middle so a neighbouring texture never bleeds in at an edge.
      const locked = uvlock && (x || y) ? pts.map((p) => lockedUv(dir, p)) : null
      const mid = locked ? [(locked[0][0] + locked[2][0]) / 2, (locked[0][1] + locked[2][1]) / 2] : [(uv[0] + uv[2]) / 2, (uv[1] + uv[3]) / 2]
      for (let i = 0; i < 4; i++) {
        const t = locked ? locked[i] : uvAt[(i + turn) & 3]
        const u = t[0] + Math.sign(mid[0] - t[0]) * 0.02
        const v = t[1] + Math.sign(mid[1] - t[1]) * 0.02
        out.push(round(rect[0] + u / 16 * rect[2]), round(rect[1] + v / 16 * frame))
      }
      quads.push(out)
    }
  }
  return quads
}

// ---------------------------------------------------------------------------------------------------------------------
// Things the game draws from code, not from a model file: chests, beds, signs, shulker boxes, heads, banners
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A box the way the game's entity models lay their texture out (ModelPart): `tex` is the top-left of its patch on the
 * texture, `at` the low corner and `size` the lengths in pixels, on a texture `tw` wide and `th` tall. Returns faces
 * as { dir, pts (pixels), uv (0..1 of the texture) } for `place` to turn, scale and move.
 */
function entityBox (tex, at, size, tw, th, { mirror = false } = {}) {
  const [u, v] = tex; const [dx, dy, dz] = size
  const [x0, y0, z0] = at; const [x1, y1, z1] = [at[0] + dx, at[1] + dy, at[2] + dz]
  const P = { 1: [x0, y0, z0], 2: [x1, y0, z0], 3: [x1, y1, z0], 4: [x0, y1, z0], 5: [x0, y0, z1], 6: [x1, y0, z1], 7: [x1, y1, z1], 8: [x0, y1, z1] }
  const j = u; const k = j + dz; const l = k + dx; const m = l + dx; const n = l + dz; const o = n + dx
  const p = v; const q = p + dz; const r = q + dy
  const poly = (ids, u0, v0, u1, v1, dir) => ({ dir, pts: ids.map((i) => P[i]), uv: [[u1 / tw, v0 / th], [u0 / tw, v0 / th], [u0 / tw, v1 / th], [u1 / tw, v1 / th]] })
  const faces = [
    poly([6, 5, 1, 2], k, p, l, q, 0),
    poly([3, 4, 8, 7], l, q, m, p, 1),
    poly([1, 5, 8, 4], j, q, k, r, 4),
    poly([2, 1, 4, 3], k, q, l, r, 2),
    poly([6, 2, 3, 7], l, q, n, r, 5),
    poly([5, 6, 7, 8], n, q, o, r, 3)
  ]
  if (mirror) for (const f of faces) { f.uv = [f.uv[1], f.uv[0], f.uv[3], f.uv[2]] }
  return faces
}

/**
 * Turn box faces into quads in block space. `flip`: the model was made head-down (the game's mob models), so y and z
 * are mirrored. `scale` and `move` in blocks, `yaw` in degrees around the block's middle (0 = facing south).
 */
function place (faces, rect, texId, { scale = 1 / 16, move = [0, 0, 0], yaw = 0, pitch = 0, flip = false, tint = -1, shade = true } = {}) {
  const out = []
  for (const f of faces) {
    let pts = f.pts.map((p) => flip ? [p[0] * scale, -p[1] * scale, -p[2] * scale] : [p[0] * scale, p[1] * scale, p[2] * scale])
    if (pitch) pts = pts.map((p) => rotate(p, 'x', pitch * Math.PI / 180, [0, 0, 0], 1))
    pts = pts.map((p) => [p[0] + move[0], p[1] + move[1], p[2] + move[2]])
    if (yaw) pts = pts.map((p) => rotate(p, 'y', -yaw * Math.PI / 180, [0.5, 0.5, 0.5], 1))
    // Mirroring swaps the winding: keep the front outside.
    const a = pts[0]; const b = pts[1]; const c = pts[2]
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])]
    const q = [-1, nearestDir(n), shade ? 1 : 0, tint, texId]
    for (const p of pts) q.push(round(p[0]), round(p[1]), round(p[2]))
    for (const t of f.uv) q.push(round(rect[0] + t[0] * rect[2]), round(rect[1] + t[1] * rect[3]))
    out.push(q)
  }
  return out
}

const FACING_YAW = { south: 0, west: 90, north: 180, east: 270 }
const DYES = { white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da, yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52, light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa, brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21 }
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped']

/**
 * Quads for a block the game draws from code. Returns null when it isn't one (or its texture isn't in this set).
 * `tex(name)` → { rect, id } or null.
 */
function specialModel (name, props, tex) {
  const facing = FACING_YAW[props.facing] ?? 0
  // Chests: a body, a lid and a lock; double chests are two halves with their own textures.
  let m = name.match(/^(trapped_|ender_|copper_|exposed_copper_|weathered_copper_|oxidized_copper_|waxed_(?:exposed_|weathered_|oxidized_)?copper_)?chest$/)
  if (m) {
    const kind = name === 'ender_chest' ? 'ender' : name === 'trapped_chest' ? 'trapped' : m[1] ? m[1].replace(/^waxed_/, '').replace(/_$/, '') : 'normal'
    const half = props.type === 'left' ? '_left' : props.type === 'right' ? '_right' : ''
    const t = tex(`entity/chest/${kind}${half}`) || tex(`entity/chest/normal${half}`)
    if (!t) return null
    const [bx, bw, lx, lw] = half === '_left' ? [0, 15, 0, 1] : half === '_right' ? [1, 15, 15, 1] : [1, 14, 7, 2]
    const faces = [...entityBox([0, 19], [bx, 0, 1], [bw, 10, 14], 64, 64), ...entityBox([0, 0], [bx, 9, 1], [bw, 5, 14], 64, 64), ...entityBox([0, 0], [lx, 7, 15], [lw, 4, 1], 64, 64)]
    return place(faces, t.rect, t.id, { yaw: facing })
  }
  // Beds: a mattress half and two legs each, lying along the way they face.
  m = name.match(/^(\w+)_bed$/)
  if (m && DYES[m[1]] !== undefined) {
    const t = tex(`entity/bed/${m[1]}`)
    if (!t) return null
    const head = props.part === 'head'
    const faces = [
      ...entityBox(head ? [0, 0] : [0, 22], [0, 0, 0], [16, 16, 6], 64, 64),
      ...entityBox(head ? [50, 6] : [50, 0], [0, head ? 0 : 13, 6], [3, 3, 3], 64, 64),
      ...entityBox(head ? [50, 18] : [50, 12], [13, head ? 0 : 13, 6], [3, 3, 3], 64, 64)
    ]
    // Made standing up in the game; laid down (x turn of 90°), then turned to its facing.
    return place(faces, t.rect, t.id, { pitch: 90, move: [0, 9 / 16, 0], yaw: (facing + 180) % 360 })
  }
  // Signs: a board (and a post when standing), two thirds of the model's size.
  m = name.match(/^(\w+?)_(wall_)?sign$/)
  if (m && WOODS.includes(m[1])) {
    const t = tex(`entity/signs/${m[1]}`)
    if (!t) return null
    const s = (2 / 3) / 16
    const board = entityBox([0, 0], [-12, -14, -1], [24, 12, 2], 64, 32)
    if (m[2]) return place(board, t.rect, t.id, { scale: s, flip: true, move: [0.5, 0.5 - 0.3125 - 2 * s, 0.5 - 0.4375], yaw: facing })
    const post = entityBox([0, 14], [-1, -2, -1], [2, 14, 2], 64, 32)
    return place([...board, ...post], t.rect, t.id, { scale: s, flip: true, move: [0.5, 12 * s, 0.5], yaw: (Number(props.rotation) || 0) * 22.5 })
  }
  // Shulker boxes: a base and a lid.
  m = name.match(/^(?:(\w+)_)?shulker_box$/)
  if (m) {
    const t = tex(m[1] ? `entity/shulker/shulker_${m[1]}` : 'entity/shulker/shulker')
    if (!t) return null
    const faces = [...entityBox([0, 28], [-8, -8, -8], [16, 8, 16], 64, 64), ...entityBox([0, 0], [-8, -16, -8], [16, 12, 16], 64, 64)]
    const quads = place(faces, t.rect, t.id, { flip: true, move: [0.5, 0, 0.5] })
    const turn = { up: [0, 0], down: [180, 0], north: [90, 180], south: [90, 0], west: [90, 90], east: [90, 270] }[props.facing] || [0, 0]
    if (!turn[0] && !turn[1]) return quads
    return quads.map((q) => {
      const out = q.slice()
      for (let i = 0; i < 4; i++) {
        let p = [q[5 + i * 3], q[6 + i * 3], q[7 + i * 3]]
        p = rotate(p, 'x', turn[0] * Math.PI / 180, [0.5, 0.5, 0.5], 1)
        p = rotate(p, 'y', -turn[1] * Math.PI / 180, [0.5, 0.5, 0.5], 1)
        out[5 + i * 3] = round(p[0]); out[6 + i * 3] = round(p[1]); out[7 + i * 3] = round(p[2])
      }
      out[1] = nearestDir(rotate(rotate(DIR_VEC[q[1]], 'x', turn[0] * Math.PI / 180, [0, 0, 0], 1), 'y', -turn[1] * Math.PI / 180, [0, 0, 0], 1))
      return out
    })
  }
  // Heads and skulls: an 8-pixel cube on the floor or on a wall.
  m = name.match(/^(skeleton|wither_skeleton|zombie|creeper|player|piglin)_(wall_)?(skull|head)$/)
  if (m) {
    const [file, tw, th] = { skeleton: ['entity/skeleton/skeleton', 64, 32], wither_skeleton: ['entity/skeleton/wither_skeleton', 64, 32], zombie: ['entity/zombie/zombie', 64, 64], creeper: ['entity/creeper/creeper', 64, 32], player: ['entity/player/wide/steve', 64, 64], piglin: ['entity/piglin/piglin', 64, 64] }[m[1]]
    const t = tex(file)
    if (!t) return null
    const faces = m[1] === 'piglin' ? entityBox([0, 0], [-5, -8, -4], [10, 8, 8], tw, th) : entityBox([0, 0], [-4, -8, -4], [8, 8, 8], tw, th)
    if (m[2]) return place(faces, t.rect, t.id, { flip: true, move: [0.5, 0.25, 0.25], yaw: facing })
    return place(faces, t.rect, t.id, { flip: true, move: [0.5, 0, 0.5], yaw: ((Number(props.rotation) || 0) * 22.5 + 180) % 360 })
  }
  // Banners: the cloth in its dye colour (patterns are in the block's data and not drawn), a pole and a bar.
  m = name.match(/^(\w+?)_(wall_)?banner$/)
  if (m && DYES[m[1]] !== undefined) {
    const t = tex('entity/banner_base') || tex('entity/banner/banner_base')
    if (!t) return null
    const s = (2 / 3) / 16
    const flag = entityBox([0, 0], [-10, 0, -2], [20, 40, 1], 64, 64)
    const bar = entityBox([0, 42], [-10, -32, -1], [20, 2, 2], 64, 64)
    const tint = 100 + Object.keys(DYES).indexOf(m[1])
    if (m[2]) {
      const mv = [0.5, 0.5 + 12.5 / 16 - 0.5 - 0 + 32 * s * 0 + 0.3, 0.5 - 0.4375 + 0.02]
      return [...place(flag.map((f) => ({ ...f, pts: f.pts.map((p) => [p[0], p[1] - 32, p[2]]) })), t.rect, t.id, { scale: s, flip: true, move: mv, yaw: facing, tint }), ...place(bar, t.rect, t.id, { scale: s, flip: true, move: mv, yaw: facing })]
    }
    const pole = entityBox([44, 0], [-1, -30, -1], [2, 42, 2], 64, 64)
    const yaw = (Number(props.rotation) || 0) * 22.5
    const mv = [0.5, 44 * s - 14 * s, 0.5]
    return [...place(flag.map((f) => ({ ...f, pts: f.pts.map((p) => [p[0], p[1] - 32, p[2]]) })), t.rect, t.id, { scale: s, flip: true, move: mv, yaw, tint }), ...place([...pole, ...bar], t.rect, t.id, { scale: s, flip: true, move: mv, yaw })]
  }
  // Hanging signs: a board under two chains (crossed pairs, or one wide V when hung from something narrow); the ones
  // on a wall hang from a plank. What is written on them is not drawn.
  m = name.match(/^(\w+?)_(wall_)?hanging_sign$/)
  if (m && WOODS.includes(m[1])) {
    const t = tex(`entity/signs/hanging/${m[1]}`)
    if (!t) return null
    const board = entityBox([0, 12], [-7, 0, -1], [14, 10, 2], 64, 32)
    const chain = (u, x, deg) => turnY(flatFaces(entityBox([u, 6], [-1.5, -6, 0], [3, 6, 0], 64, 32)), deg, [0, 0, 0]).map((f) => ({ ...f, pts: f.pts.map((p) => [p[0] + x, p[1], p[2]]) }))
    const crossed = [...chain(0, -5, -45), ...chain(6, -5, 45), ...chain(0, 5, -45), ...chain(6, 5, 45)]
    const wide = flatFaces(entityBox([14, 6], [-6, -6, 0], [12, 6, 0], 64, 32))
    const attached = props.attached === true || props.attached === 'true'
    const faces = m[2] ? [...board, ...entityBox([0, 0], [-8, -6, -2], [16, 2, 4], 64, 32), ...crossed] : [...board, ...(attached ? wide : crossed)]
    return place(faces, t.rect, t.id, { flip: true, move: [0.5, 0.625, 0.5], yaw: m[2] ? facing : (Number(props.rotation) || 0) * 22.5 })
  }
  // Decorated pots: the body's four sides, top and bottom, a narrow rim and the wider neck above the block. The
  // patterns of its sherds are in the block's data and not drawn.
  if (name === 'decorated_pot') {
    const base = tex('entity/decorated_pot/decorated_pot_base')
    const side = tex('entity/decorated_pot/decorated_pot_side')
    if (!base || !side) return null
    const over = (faces) => faces.map((f) => ({ ...f, pts: f.pts.map((p) => [p[0], 37 - p[1], 16 - p[2]]) })) // the model's half turn
    const neck = over([...entityBox([0, 0], [4, 17, 4], [8, 3, 8], 32, 32), ...entityBox([0, 5], [5, 20, 5], [6, 1, 6], 32, 32)])
    const lid = (y) => flatFaces(entityBox([-14, 13], [1, y, 1], [14, 0, 14], 32, 32))
    const panel = { dir: 2, pts: [[15, 0, 1], [1, 0, 1], [1, 16, 1], [15, 16, 1]], uv: [[1 / 16, 1], [15 / 16, 1], [15 / 16, 0], [1 / 16, 0]] }
    const sides = [0, 90, 180, 270].flatMap((deg) => turnY([panel], deg, [8, 8, 8]))
    return [...place([...neck, ...lid(16), ...lid(0)], base.rect, base.id), ...place(sides, side.rect, side.id)]
  }
  // End portals and gateways: the game paints moving layers of stars there; here, one still layer of them.
  if (name === 'end_portal' || name === 'end_gateway') {
    const t = tex('entity/end_portal/end_portal') || tex('entity/end_portal')
    if (!t) return null
    const faces = name === 'end_gateway' ? entityBox([0, 0], [0, 0, 0], [16, 16, 16], 64, 64) : flatFaces(entityBox([0, 0], [0, 6, 0], [16, 6, 16], 64, 64)).filter((f) => f.dir < 2)
    for (const f of faces) f.uv = [[1, 0], [0, 0], [0, 1], [1, 1]]
    return place(faces, t.rect, t.id, { shade: false, tint: 0 }) // tinted like the game's nearest layer (FIXED_TINT)
  }
  return null
}

/** Faces with no area (the edges of a box that has no thickness) dropped. */
function flatFaces (faces) {
  return faces.filter((f) => {
    const [a, b, c] = f.pts
    const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])]
    return Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) > 1e-9
  })
}

/** Faces turned around the upright axis through `at` (model pixels). */
function turnY (faces, deg, at) {
  return faces.map((f) => ({ ...f, pts: f.pts.map((p) => rotate(p, 'y', deg * Math.PI / 180, at, 1)) }))
}

/**
 * What the game draws from code on top of a block's own model: the bell that hangs in its frame. Quads or null.
 */
function extraModel (name, props, tex) {
  if (name === 'bell') {
    const t = tex('entity/bell/bell_body')
    if (!t) return null
    return place([...entityBox([0, 0], [5, 6, 5], [6, 7, 6], 32, 32), ...entityBox([0, 13], [4, 4, 4], [8, 2, 8], 32, 32)], t.rect, t.id)
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------------
// Block states → what to draw
// ---------------------------------------------------------------------------------------------------------------------

function matches (props, when) {
  if (!when) return true
  if (when.OR) return when.OR.some((w) => matches(props, w))
  if (when.AND) return when.AND.every((w) => matches(props, w))
  for (const [k, v] of Object.entries(when)) {
    if (!(k in props)) continue
    if (!String(v).split('|').includes(String(props[k]))) return false
  }
  return true
}

function matchesKey (props, key) {
  if (!key) return true
  for (const pair of key.split(',')) {
    const [k, v] = pair.split('=')
    if (k in props && String(props[k]) !== v) return false
  }
  return true
}

/** Blocks the newest shipped files don't have, drawn as the nearest thing they do have. Only used without the game's own files. */
const OLDER_LOOK = [
  [/^iron_chain$/, 'chain'], [/copper_chain$/, 'chain'], [/copper_bars$/, 'iron_bars'], [/copper_torch$/, 'torch'], [/copper_wall_torch$/, 'wall_torch'],
  [/copper_lantern$/, 'lantern'], [/^(wildflowers|leaf_litter)$/, 'pink_petals'], [/^(bush|firefly_bush)$/, 'fern'], [/^short_dry_grass$/, 'dead_bush'], [/^tall_dry_grass$/, 'dead_bush'],
  [/^cactus_flower$/, 'poppy'], [/_shelf$/, 'bookshelf'], [/copper_chest$/, 'chest'], [/^dried_ghast$/, 'white_wool'], [/copper_golem_statue$/, 'lightning_rod']
]

const GRASS_TINT = /^(grass_block|short_grass|grass|tall_grass|fern|large_fern|potted_fern|sugar_cane|bush|pink_petals|wildflowers)$/
const FOLIAGE_TINT = /^(oak|jungle|acacia|dark_oak)_leaves$|^vine$/
const FIXED_TINT = { end_portal: 0x3a9a8f, end_gateway: 0x3a9a8f, birch_leaves: 0x80a755, spruce_leaves: 0x619961, mangrove_leaves: 0x92c648, lily_pad: 0x208030, attached_melon_stem: 0xe0c71c, attached_pumpkin_stem: 0xe0c71c }
const TRANSLUCENT = /stained_glass|^ice$|^frosted_ice$|^slime_block$|^honey_block$|^tinted_glass$|^nether_portal$|^bubble_column$/
const SKIP_SAME = /glass$|^ice$|^frosted_ice$|^slime_block$|^honey_block$|copper_grate$|^powder_snow$|^mangrove_roots$/
const BRIGHT_AO = /glass$|copper_grate$|^barrier$|^light$|^spawner$|^beacon$/
const ALWAYS_WET = /^(kelp|kelp_plant|seagrass|tall_seagrass|bubble_column)$/
const SWAY_XZ = /^(tall_grass|large_fern|bamboo|bamboo_sapling|mangrove_propagule|pointed_dripstone|hanging_roots|crimson_roots|warped_roots|nether_sprouts|tall_dry_grass|dandelion|poppy|blue_orchid|allium|azure_bluet|\w+_tulip|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|open_eyeblossom|closed_eyeblossom|sunflower|lilac|rose_bush|peony|pitcher_plant|cactus_flower)$/
const SWAY_XYZ = /^(short_grass|grass|fern|small_dripleaf|short_dry_grass|bush|firefly_bush)$/

const colourOf = (v) => {
  if (typeof v === 'number') return v & 0xffffff
  if (typeof v === 'string' && /^#[0-9a-f]{6,8}$/i.test(v)) return parseInt(v.slice(-6), 16)
  return null
}

/**
 * Per biome id, what colours things there: temperature and rain (which pick a pixel of the grass and leaf colour
 * maps), the biome's own fixed colours where it has them, and its sky, fog and under-water colours.
 * From the game's own biome files when they are here; otherwise from minecraft-data (rain from its 1.16 table).
 */
function biomeTable (registry, set) {
  const out = []
  const tints = registry.tints || {}
  const fixed = (table, name) => { const t = table?.data?.find((d) => d.keys.includes(name)); const c = t ? t.color & 0xffffff : 0; return c || null }
  let old = null
  for (const bi of registry.biomesArray || []) {
    const g = set.biomes?.[bi.name]
    if (g) {
      const e = g.effects || {}
      const a = g.attributes || {}
      out[bi.id] = {
        t: g.temperature ?? 0.8,
        d: g.downfall ?? 0.4,
        grass: colourOf(e.grass_color),
        foliage: colourOf(e.foliage_color),
        dry: colourOf(e.dry_foliage_color),
        water: colourOf(e.water_color) ?? 0x3f76e4,
        mod: e.grass_color_modifier && e.grass_color_modifier !== 'none' ? e.grass_color_modifier : null,
        sky: colourOf(a['minecraft:visual/sky_color'] ?? e.sky_color),
        fog: colourOf(a['minecraft:visual/fog_color'] ?? e.fog_color),
        waterFog: colourOf(a['minecraft:visual/water_fog_color'] ?? e.water_fog_color)
      }
      continue
    }
    if (!old) { try { old = require('minecraft-data')('1.16.5').biomesByName } catch { old = {} } }
    const grass = fixed(tints.grass, bi.name)
    out[bi.id] = {
      t: bi.temperature ?? 0.8,
      d: bi.rainfall ?? old[bi.name]?.rainfall ?? 0.4,
      grass: bi.name === 'dark_forest' ? null : grass,
      foliage: fixed(tints.foliage, bi.name),
      dry: null,
      water: fixed(tints.water, bi.name) ?? 0x3f76e4,
      mod: bi.name === 'dark_forest' ? 'dark_forest' : /swamp/.test(bi.name) ? 'swamp' : null,
      sky: null,
      fog: null,
      waterFog: null
    }
    if (out[bi.id].mod === 'swamp') out[bi.id].grass = null
  }
  return out
}

/** Sky, fog and cloud settings per dimension from the game's files (26.1 keeps them there), by short name. */
function dimTable (set) {
  const out = {}
  for (const [name, d] of Object.entries(set.dims || {})) {
    const a = d.attributes || {}
    const cloud = a['minecraft:visual/cloud_color']
    out[name.replace(/^the_/, '')] = {
      ambient: d.ambient_light ?? 0,
      ambientColour: colourOf(a['minecraft:visual/ambient_light_color']),
      sky: colourOf(a['minecraft:visual/sky_color']),
      fog: colourOf(a['minecraft:visual/fog_color']),
      cloudHeight: a['minecraft:visual/cloud_height'] ?? null,
      cloudColour: colourOf(cloud),
      skylight: d.has_skylight !== false
    }
  }
  return out
}

function redstoneColour (power) {
  const f = power / 15
  const c = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255)
  return (c(f * 0.6 + (f > 0 ? 0.4 : 0.3)) << 16) | (c(f * f * 0.7 - 0.5) << 8) | c(f * f * 0.6 - 0.7)
}

/**
 * Everything the page needs to draw any block state of `registry` with the files in `set`.
 * { atlas, tex (rectangles), anim, models (quads), shapes, kinds, stateKind, biomes, fluids, dyes, random }
 */
function buildPalette (registry, set) {
  const Block = require('prismarine-block')(registry)
  const texNames = []
  const texIndex = new Map()
  const texId = (name) => { if (!texIndex.has(name)) { texIndex.set(name, texNames.length); texNames.push(name) } return texIndex.get(name) }
  const tex = (name) => { const rect = set.rect(name); return rect ? { rect, id: texId(set.texKey(name)) } : null }
  const models = []
  const modelIndex = new Map()
  const baked = (key, make) => { if (!modelIndex.has(key)) { modelIndex.set(key, models.length); models.push(make()) } return modelIndex.get(key) }
  const variant = (v) => [baked(`${bare(v.model)}|${v.x || 0}|${v.y || 0}|${v.uvlock ? 1 : 0}`, () => bakeModel(set, texId, v.model, v.x || 0, v.y || 0, Boolean(v.uvlock))), v.weight || 1]
  const choice = (apply) => (Array.isArray(apply) ? apply : [apply]).map(variant)
  const shapes = []
  const shapeIndex = new Map()
  const kinds = []
  const kindIndex = new Map()
  const intern = (list, index, value) => { const k = JSON.stringify(value); if (!index.has(k)) { index.set(k, list.length); list.push(value) } return index.get(k) }
  const max = Math.max(...registry.blocksArray.map((b) => b.maxStateId ?? b.minStateId ?? 0))
  const stateKind = new Array(max + 1).fill(0)
  intern(kinds, kindIndex, { shape: -1, f: 0 }) // kind 0: nothing to draw (air)
  const lookOf = (name) => {
    if (set.blockstates[name]) return name
    for (const [re, as] of OLDER_LOOK) { if (re.test(name)) { const n = name.replace(re, as); if (set.blockstates[n]) return n; if (set.blockstates[as]) return as } }
    return null
  }
  for (const b of registry.blocksArray) {
    if (b.minStateId === undefined || /^(air|cave_air|void_air)$/.test(b.name)) continue
    const look = lookOf(b.name)
    const def = look ? set.blockstates[look] : null
    for (let s = b.minStateId; s <= b.maxStateId; s++) {
      let block
      try { block = Block.fromStateId(s, 0) } catch { continue }
      const props = block.getProperties() || {}
      const full = block.shapes?.length === 1 && block.shapes[0].join() === '0,0,0,1,1,1'
      const fluid = b.name === 'water' ? 1 : b.name === 'lava' ? 2 : 0
      let parts = []
      const special = fluid ? null : specialModel(b.name, props, tex)
      if (special) parts = [[[baked(`special|${b.name}|${JSON.stringify(props)}`, () => special), 1]]]
      else if (def && !fluid) {
        if (def.variants) {
          const hit = Object.entries(def.variants).find(([key]) => matchesKey(props, key))
          if (hit) parts = [choice(hit[1])]
        } else if (def.multipart) {
          parts = def.multipart.filter((p) => matches(props, p.when)).map((p) => choice(p.apply))
        }
      } else if (!def && !fluid && full && !b.transparent && set.blockstates.stone) {
        parts = [choice(set.blockstates.stone.variants[''])] // an unknown solid block: plain stone rather than a hole
      }
      const extra = fluid ? null : extraModel(b.name, props, tex)
      if (extra) parts = [...parts, [[baked(`extra|${b.name}`, () => extra), 1]]]
      const drawn = parts.some((p) => p.some(([m]) => models[m].length))
      const wet = props.waterlogged === true || props.waterlogged === 'true' || ALWAYS_WET.test(b.name)
      if (!drawn && !fluid && !wet) continue
      const k = { shape: drawn ? intern(shapes, shapeIndex, parts) : -1, f: 0, b: b.id }
      if (full && !b.transparent) k.f |= 1 // hides the faces behind it
      if (full && !BRIGHT_AO.test(b.name)) k.f |= 2 // darkens corners next to it
      if ((b.emitLight || 0) > 0) k.f |= 4 // glows: no soft shadows on it
      if (TRANSLUCENT.test(b.name)) k.f |= 8
      if (SKIP_SAME.test(b.name)) k.f |= 16
      if (props.half === 'upper') k.f |= 32 // the same random look as its lower half
      if (/leaves$/.test(b.name)) k.f |= 64
      if (fluid) { k.fluid = fluid; k.level = Number(props.level) || 0 } else if (wet) { k.fluid = 1; k.level = 0 }
      if (GRASS_TINT.test(b.name)) k.tint = 1
      else if (FOLIAGE_TINT.test(b.name)) k.tint = 2
      else if (/water_cauldron|^bubble_column$/.test(b.name)) k.tint = 3
      else if (FIXED_TINT[b.name] !== undefined) { k.tint = 4; k.colour = FIXED_TINT[b.name] } else if (b.name === 'redstone_wire') { k.tint = 4; k.colour = redstoneColour(Number(props.power) || 0) } else if (/^(melon|pumpkin)_stem$/.test(b.name)) { const a = Number(props.age) || 0; k.tint = 4; k.colour = ((a * 32) << 16) | ((255 - a * 8) << 8) | (a * 4) } else if (b.name === 'leaf_litter') k.tint = 5
      if (SWAY_XYZ.test(b.name)) k.sway = 2
      else if (SWAY_XZ.test(b.name)) { k.sway = 1; if (/bamboo|dripstone/.test(b.name)) k.swayMax = 0.125 }
      stateKind[s] = intern(kinds, kindIndex, k)
    }
  }
  const biomes = biomeTable(registry, set)
  const dims = dimTable(set)
  const fluids = {}
  for (const n of ['water_still', 'water_flow', 'water_overlay', 'lava_still', 'lava_flow']) { const t = tex(`block/${n}`); fluids[n] = t ? t.id : -1 }
  const texRects = texNames.map((n) => set.rect(n))
  const anim = {}
  for (const [n, a] of Object.entries(set.anim || {})) if (texIndex.has(n)) anim[texIndex.get(n)] = { frametime: a.frametime || 1, interpolate: Boolean(a.interpolate), frames: Array.isArray(a.frames) ? a.frames.map((f) => typeof f === 'number' ? { i: f } : { i: f.index, t: f.time }) : null }
  // How the game picks one of several looks for a block changed in 1.21.5 (see web/view-mesher.js).
  const newer = (() => { try { return registry.supportFeature ? !registry.isOlderThan('1.21.5') : false } catch { return false } })()
  return { set: set.id, full: set.full, atlas: set.size, tex: texRects, texNames, anim, models, shapes, kinds, stateKind, biomes, dims, colormaps: Object.keys(set.colormaps || {}), fluids, dyes: Object.values(DYES), random: newer ? 'int' : 'long' }
}

// ---------------------------------------------------------------------------------------------------------------------
// Chunk columns, packed
// ---------------------------------------------------------------------------------------------------------------------

function rle16 (values) {
  const out = []
  let run = 1
  for (let i = 1; i <= values.length; i++) {
    if (i < values.length && values[i] === values[i - 1]) run++
    else { out.push(values[i - 1], run); run = 1 }
  }
  return Buffer.from(new Uint16Array(out).buffer)
}

function rle8 (values) {
  const out = []
  let run = 1
  for (let i = 1; i <= values.length; i++) {
    if (i < values.length && values[i] === values[i - 1] && run < 256) run++
    else { out.push(values[i - 1], run - 1); run = 1 }
  }
  return Buffer.from(out)
}

/**
 * One chunk column for the page: per 16-block section the block states and the light (sky in the high half of each
 * byte, block light in the low half), both run-length packed, and the biome of every 4x4x4 cell.
 * Cells are ordered y, z, x (index = (y << 8) | (z << 4) | x), as the game stores them.
 */
function encodeColumn (column, { minY = 0, height = 256 } = {}) {
  const { Vec3 } = require('vec3')
  const pos = new Vec3(0, 0, 0)
  const count = height >> 4
  const secs = []
  const biomes = Buffer.alloc(count * 64)
  const states = new Uint16Array(4096)
  const light = new Uint8Array(4096)
  let anyLight = 0
  for (let i = 0; i < count; i++) {
    const y0 = minY + i * 16
    const sec = column.sections?.[i]
    const empty = !sec || sec.solidBlockCount === 0
    let j = 0
    let lit = 0
    for (let y = 0; y < 16; y++) {
      pos.y = y0 + y
      for (let z = 0; z < 16; z++) {
        pos.z = z
        for (let x = 0; x < 16; x++, j++) {
          pos.x = x
          states[j] = empty ? 0 : column.getBlockStateId(pos)
          const l = (column.getSkyLight(pos) << 4) | column.getBlockLight(pos)
          light[j] = l
          lit |= l
        }
      }
    }
    for (let y = 0; y < 4; y++) for (let z = 0; z < 4; z++) for (let x = 0; x < 4; x++) { pos.x = x * 4; pos.y = y0 + y * 4; pos.z = z * 4; biomes[i * 64 + (y << 4) + (z << 2) + x] = column.getBiome(pos) & 255 }
    anyLight |= lit
    secs.push(empty && !lit ? null : { s: empty ? null : rle16(states), l: rle8(light) })
  }
  // A server that sends no light at all (some test servers): the page then draws everything fully lit.
  return { minY, secs, biomes, flat: !anyLight }
}

/**
 * An encoded column as one block of bytes (the socket library refuses messages made of many small binary pieces):
 * int32 minY, uint16 sections, uint8 flat, uint8 0; per section uint32 bytes of states (0xffffffff: no section at all,
 * 0: no blocks) + the states, uint32 bytes of light + the light; then uint32 bytes of biomes + the biomes.
 */
function packColumn (c) {
  const parts = []
  const head = Buffer.alloc(8)
  head.writeInt32LE(c.minY, 0); head.writeUInt16LE(c.secs.length, 4); head.writeUInt8(c.flat ? 1 : 0, 6)
  parts.push(head)
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0, 0); return b }
  for (const sec of c.secs) {
    if (!sec) { parts.push(u32(0xffffffff)); continue }
    parts.push(u32(sec.s ? sec.s.length : 0)); if (sec.s) parts.push(sec.s)
    parts.push(u32(sec.l.length), sec.l)
  }
  parts.push(u32(c.biomes.length), c.biomes)
  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------------------------------------------------
// The feed: what one watching page is sent of the world
// ---------------------------------------------------------------------------------------------------------------------

/** The text and placing of every sign in a column, for the page to write on them. */
function signsIn (bot, column, cx, cz) {
  const out = []
  const { Vec3 } = require('vec3')
  let keys = []
  try { keys = Object.keys(column.blockEntities || {}) } catch { return out }
  for (const k of keys) {
    try {
      const [x, y, z] = k.split(',').map(Number)
      const pos = new Vec3(cx * 16 + (x & 15), y, cz * 16 + (z & 15))
      const b = bot.blockAt(pos)
      if (!b || !/_sign$/.test(b.name) || /hanging/.test(b.name)) continue
      const text = b.getSignText ? b.getSignText() : [b.signText || '', '']
      const lines = (t) => String(t || '').split('\n').slice(0, 4)
      const props = b.getProperties() || {}
      const wall = /wall_sign$/.test(b.name)
      const nbt = column.blockEntities[k]
      const side = nbt?.value?.front_text?.value || nbt?.value || {}
      const colour = side.color?.value || side.Color?.value || 'black'
      const glow = Boolean(side.has_glowing_text?.value ?? side.GlowingText?.value)
      out.push({ x: pos.x, y: pos.y, z: pos.z, wall, yaw: wall ? FACING_YAW[props.facing] ?? 0 : (Number(props.rotation) || 0) * 22.5, front: lines(text[0]), back: lines(text[1]), colour: SIGN_INK[colour] || '#000000', glow })
    } catch { /* a sign it can't read stays blank */ }
  }
  return out
}
const SIGN_INK = { black: '#000000', white: '#ffffff', orange: '#ff681f', magenta: '#ff00ff', light_blue: '#9ac0cd', yellow: '#ffff00', lime: '#bfff00', pink: '#ff69b4', gray: '#808080', light_gray: '#d3d3d3', cyan: '#00ffff', purple: '#a020f0', blue: '#0000ff', brown: '#8b4513', green: '#00ff00', red: '#ff0000' }

/**
 * Keeps one page's copy of the world up to date: chunk columns nearest first (one per turn of the event loop, so the
 * bot's own ticking never waits on it), block changes at once, and columns again when their light or contents changed.
 */
class WorldFeed {
  constructor ({ bot, socket, viewDistance = 4, describe }) {
    this.bot = bot
    this.socket = socket
    this.viewDistance = Math.max(2, Math.min(12, Number(viewDistance) || 4))
    this.describe = describe
    this.sent = new Set()
    this.queue = new Map() // key → due time
    this.timer = null
    this.centre = null
    this.listeners = null
    this.stats = { columns: 0, ms: 0 }
  }

  dims () { return { minY: this.bot.game?.minY ?? 0, height: this.bot.game?.height ?? 256 } }

  start () {
    const { bot, socket } = this
    const within = (cx, cz, extra = 0) => this.centre && Math.max(Math.abs(cx - this.centre[0]), Math.abs(cz - this.centre[1])) <= this.viewDistance + extra
    const later = (cx, cz, ms) => {
      if (!within(cx, cz)) return
      const k = cx + ',' + cz
      const due = Date.now() + ms
      if (!this.queue.has(k) || this.queue.get(k) > due) this.queue.set(k, due)
    }
    this.listeners = {
      chunkColumnLoad: (pos) => later(pos.x >> 4, pos.z >> 4, 0),
      chunkColumnUnload: (pos) => {
        const k = (pos.x >> 4) + ',' + (pos.z >> 4)
        this.queue.delete(k)
        if (this.sent.delete(k)) socket.emit('unload', { x: pos.x >> 4, z: pos.z >> 4 })
      },
      blockUpdate: (oldBlock, newBlock) => {
        const p = (newBlock || oldBlock)?.position
        if (!p) return
        socket.emit('block', { x: p.x, y: p.y, z: p.z, state: newBlock?.stateId ?? 0 })
        // The light around it changes too (a torch, a hole in a roof); the column follows shortly with the new light.
        const cx = p.x >> 4; const cz = p.z >> 4
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) later(cx + dx, cz + dz, 450)
      },
      move: () => this.recentre()
    }
    for (const [ev, fn] of Object.entries(this.listeners)) bot.on(ev, fn)
    this.onLight = (packet) => later(packet.chunkX, packet.chunkZ, 200)
    bot._client.on('update_light', this.onLight)
    this.recentre(true)
    this.timer = setInterval(() => this.pump(), 12)
  }

  stop () {
    clearInterval(this.timer)
    for (const [ev, fn] of Object.entries(this.listeners || {})) this.bot.removeListener(ev, fn)
    if (this.onLight) this.bot._client?.removeListener('update_light', this.onLight)
  }

  /** Everything again (a new dimension, new block files). */
  reset () {
    this.sent.clear()
    this.queue.clear()
    this.recentre(true)
  }

  recentre (force = false) {
    const p = this.bot.entity?.position
    if (!p) return
    const cx = Math.floor(p.x) >> 4
    const cz = Math.floor(p.z) >> 4
    if (!force && this.centre && this.centre[0] === cx && this.centre[1] === cz) return
    this.centre = [cx, cz]
    const d = this.viewDistance
    for (const k of [...this.sent]) {
      const [x, z] = k.split(',').map(Number)
      if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) > d + 1) { this.sent.delete(k); this.socket.emit('unload', { x, z }) }
    }
    const now = Date.now()
    for (let x = cx - d; x <= cx + d; x++) for (let z = cz - d; z <= cz + d; z++) { const k = x + ',' + z; if (!this.sent.has(k) && !this.queue.has(k)) this.queue.set(k, now) }
  }

  /** Send the nearest column that is due. */
  pump () {
    if (!this.queue.size || !this.centre) return
    const now = Date.now()
    let best = null
    let bestD = Infinity
    for (const [k, due] of this.queue) {
      if (due > now) continue
      const [x, z] = k.split(',').map(Number)
      const d = (x - this.centre[0]) ** 2 + (z - this.centre[1]) ** 2
      if (d < bestD) { bestD = d; best = k }
    }
    if (!best) return
    this.queue.delete(best)
    const [cx, cz] = best.split(',').map(Number)
    if (Math.max(Math.abs(cx - this.centre[0]), Math.abs(cz - this.centre[1])) > this.viewDistance) return
    let column = null
    try { column = this.bot.world.getColumn(cx, cz) } catch { /* not loaded */ }
    if (!column) return // it comes back through chunkColumnLoad
    const t = process.hrtime.bigint()
    let packed
    try { packed = encodeColumn(column, this.dims()) } catch { return }
    this.stats.columns++
    this.stats.ms += Number(process.hrtime.bigint() - t) / 1e6
    this.sent.add(best)
    this.socket.emit('column', { x: cx, z: cz, column: packColumn(packed), signs: signsIn(this.bot, column, cx, cz) })
  }
}

module.exports = { WorldFeed, signsIn, packColumn, biomeTable, dimTable, GameAssets, shippedSet, makeSet, resolveModel, bakeModel, entityBox, place, specialModel, extraModel, flatFaces, buildPalette, encodeColumn, rle16, rle8, pngSize, turnDir, matches, matchesKey, redstoneColour, DIRS, DIR_VEC, DYES }
