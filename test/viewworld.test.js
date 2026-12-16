'use strict'
// Run with: npm test   (or node test/viewworld.test.js)
// Covers: the viewer's own renderer, off screen — the game's block files fetched once and kept, every block state as
// ready quads, chunk columns packed with their light, and the mesher: hidden faces, the game's face shading, soft
// shadows, light per corner, water, looks picked by position.
const path = require('path')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const vw = require(path.join(__dirname, '..', 'viewworld.js'))
const me = require(path.join(__dirname, '..', 'web', 'view-mesher.js'))
const { Vec3 } = require('vec3')

;(async () => {
  // --- the game's files: fetched once, kept, and found again ---
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewworld-'))
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 0, 32, 0, 0, 0, 48, 8, 6, 0, 0, 0])])
  const files = {
    'T-summary/assets/block_definition/data.min.json': { stone: { variants: { '': { model: 'minecraft:block/stone' } } } },
    'T-summary/assets/model/data.min.json': { 'block/stone': { parent: 'minecraft:block/cube_all', textures: { all: 'minecraft:block/stone' } }, 'block/cube_all': { parent: 'block/cube', textures: { particle: '#all', down: '#all', up: '#all', north: '#all', east: '#all', south: '#all', west: '#all' } }, 'block/cube': { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { down: { texture: '#down', cullface: 'down' }, up: { texture: '#up', cullface: 'up' }, north: { texture: '#north', cullface: 'north' }, south: { texture: '#south', cullface: 'south' }, west: { texture: '#west', cullface: 'west' }, east: { texture: '#east', cullface: 'east' } } }] } },
    'T-atlas/all/data.min.json': { 'block/stone': [0, 0, 16, 16], 'block/water_still': [16, 0, 16, 48] },
    'T-atlas/all/atlas.png': png,
    'T-assets/assets/minecraft/textures/block/water_still.png.mcmeta': { animation: { frametime: 2 } },
    'T-summary/data/worldgen/biome/data.min.json': { plains: { temperature: 0.8, downfall: 0.4, effects: { water_color: '#3f76e4' }, attributes: { 'minecraft:visual/sky_color': '#78a7ff' } }, swamp: { temperature: 0.8, downfall: 0.9, effects: { water_color: 6388580, foliage_color: 6975545, grass_color_modifier: 'swamp', sky_color: 7907327, fog_color: 12638463 } } },
    'T-summary/data/dimension_type/data.min.json': { overworld: { ambient_light: 0, attributes: { 'minecraft:visual/cloud_height': 192.33, 'minecraft:visual/sky_color': '#78a7ff' } } },
    'T-assets/assets/minecraft/textures/colormap/grass.png': png,
    'T-assets/assets/minecraft/textures/colormap/foliage.png': png
  }
  let asked = 0
  const fetcher = async (url) => {
    asked++
    const rel = url.split('/mcmeta/')[1]
    const hit = files[rel]
    if (hit === undefined) return { ok: false, status: 404 }
    return { ok: true, status: 200, json: async () => hit, arrayBuffer: async () => hit.buffer.slice(hit.byteOffset, hit.byteOffset + hit.byteLength) }
  }
  const quiet = { info () {}, warn () {} }
  const ga = new vw.GameAssets({ dir, version: 'T', log: quiet, fetch: fetcher })
  assert.equal(ga.load(), null, 'nothing kept yet')
  let told = null
  await ga.ensure((set) => { told = set })
  assert.ok(told && told.full && told.id === 'java-T', 'the caller is told when the files are in place')
  assert.deepEqual(told.size, [32, 48], 'the picture size is read from the file itself')
  assert.equal(told.anim['block/water_still'].frametime, 2, 'how fast a strip of frames runs comes with it')
  assert.ok(told.colormaps.grass && told.colormaps.foliage && !told.colormaps.dry_foliage, 'colour maps: the two every version has; the third only where it exists')
  const before = asked
  const again = new vw.GameAssets({ dir, version: 'T', log: quiet, fetch: fetcher })
  assert.ok(again.load(), 'a second start finds them on disk')
  again.ensure()
  assert.equal(asked, before, '... and asks for nothing')
  const broken = new vw.GameAssets({ dir, version: 'none', log: quiet, fetch: async () => { throw new Error('offline') } })
  await broken.ensure()
  assert.equal(broken.failed, true, 'no network: it gives up quietly (the viewer keeps the files it ships with)')
  assert.equal(broken.load(), null)

  // --- biomes: colours from the game's files, in either spelling ---
  const biomes = vw.biomeTable({ biomesArray: [{ id: 0, name: 'plains' }, { id: 3, name: 'swamp' }, { id: 5, name: 'made_up', temperature: 0.5 }], tints: {} }, told)
  assert.equal(biomes[0].water, 0x3f76e4)
  assert.equal(biomes[0].sky, 0x78a7ff, 'newer files keep the sky colour as an attribute, written #rrggbb')
  assert.equal(biomes[3].sky, 7907327, 'older ones as a number among the effects')
  assert.equal(biomes[3].mod, 'swamp')
  assert.equal(biomes[3].foliage, 6975545)
  assert.equal(biomes[5].t, 0.5, 'a biome the files do not have falls back to what the game data says')
  assert.equal(vw.dimTable(told).overworld.cloudHeight, 192.33)

  // --- baking the fetched model: one cube, six faces, each hidden by its own side ---
  const reg = require('prismarine-registry')('1.21.4')
  const pal = vw.buildPalette(reg, told)
  const stone = pal.kinds[pal.stateKind[reg.blocksByName.stone.defaultState]]
  assert.equal(stone.f & 3, 3, 'stone hides what is behind it and darkens corners')
  const quads = pal.models[pal.shapes[stone.shape][0][0][0]]
  assert.equal(quads.length, 6)
  assert.deepEqual(quads.map((q) => q[0]).sort(), [0, 1, 2, 3, 4, 5], 'each face is hidden by a different neighbour')
  assert.equal(pal.anim[pal.texNames.indexOf('block/water_still')].frametime, 2)

  // --- columns: packed, sent as one block of bytes, unpacked the same ---
  const Chunk = require('prismarine-chunk')('1.21.4')
  const column = new Chunk({ minY: -64, worldHeight: 384 })
  const id = (n) => reg.blocksByName[n].defaultState
  const setB = (x, y, z, n) => column.setBlockStateId(new Vec3(x, y, z), typeof n === 'number' ? n : id(n))
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 0; y < 48; y++) column.setSkyLight(new Vec3(x, y, z), 15)
  setB(4, 20, 4, 'stone') // alone in the air
  setB(8, 20, 8, 'stone'); setB(9, 20, 8, 'stone') // a pair
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) setB(4 + dx, 40 + dy, 12 + dz, 'stone') // a 3x3x3 lump
  const packed = vw.encodeColumn(column, { minY: -64, height: 384 })
  assert.equal(packed.secs.length, 24)
  assert.equal(packed.flat, false)
  const bytes = vw.packColumn(packed)
  const back = me.decodeColumn(new Uint8Array(bytes))
  assert.equal(back.minY, -64)
  const cell = (c, x, y, z) => c.secs[(y + 64) >> 4].s[((y & 15) << 8) | (z << 4) | x]
  assert.equal(cell(back, 4, 20, 4), id('stone'))
  assert.equal(cell(back, 5, 20, 4), 0)
  assert.equal(back.secs[(20 + 64) >> 4].l[((20 & 15) << 8) | (4 << 4) | 5] >> 4, 15, 'sky light travels with the blocks')
  assert.equal(vw.encodeColumn(new Chunk({ minY: -64, worldHeight: 384 }), { minY: -64, height: 384 }).flat, true, 'a column with no light at all is marked, so the page draws it fully lit')
  assert.ok(bytes.length < 4000, `a mostly empty column is small (${bytes.length} bytes)`)

  // --- the mesher ---
  const shippedOk = (() => { try { require.resolve('prismarine-viewer/package.json'); return true } catch { return false } })()
  me.init(JSON.parse(JSON.stringify(pal)))
  const post = []
  const send = (msg) => me.handle(msg, (m) => post.push(m))
  send({ type: 'column', x: 0, z: 0, column: new Uint8Array(bytes) })
  const mesh = (x, y, z) => { post.length = 0; send({ type: 'mesh', x, y, z, key: 'k', stamp: 1 }); const err = post.find((m) => m.type === 'error'); assert.ok(!err, err && err.message); return post.find((m) => m.type === 'mesh').mesh }
  let m = mesh(0, 16, 0)
  // Section y 16..31 holds the lone block and the pair: 6 + 10 faces.
  assert.equal(m.solid.idx.length / 6, 16, 'a lone block shows 6 faces, two side by side 10: the two between them are left out')
  assert.equal(m.clear, null)
  const shades = new Set()
  for (let i = 0; i < m.solid.col.length; i += 3) shades.add(m.solid.col[i])
  assert.deepEqual([...shades].sort((a, b) => a - b), [127, 153, 204, 255], 'faces are shaded by side: bottom 0.5, east/west 0.6, north/south 0.8, top 1')
  for (let i = 0; i < m.solid.light.length; i += 2) assert.equal(m.solid.light[i + 1], 255, 'in the open, full sky light on every corner')
  m = mesh(0, 32, 0)
  assert.equal(m.solid.idx.length / 6, 54, 'a 3x3x3 lump shows only its outside')
  // Soft shadows need a corner to hide in: a block standing on a floor darkens the floor around its foot.
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) setB(x, 0, z, 'stone')
  setB(7, 1, 7, 'stone')
  send({ type: 'column', x: 0, z: 0, column: new Uint8Array(vw.packColumn(vw.encodeColumn(column, { minY: -64, height: 384 }))) })
  m = mesh(0, 0, 0)
  let dark = 0; let topVerts = 0
  for (let v = 0; v < m.solid.pos.length / 3; v++) {
    if (Math.abs(m.solid.pos[v * 3 + 1] - 1) > 1e-6) continue // the floor's top
    topVerts++
    if (m.solid.col[v * 3] < 255) dark++
  }
  assert.ok(dark >= 8 && dark < topVerts / 4, `the floor is darker only near the block standing on it (${dark} of ${topVerts} corners)`)

  // --- looks picked by position: the same place always gets the same one ---
  assert.equal(me.positionSeed(10, 64, -7), me.positionSeed(10, 64, -7))
  assert.notEqual(me.positionSeed(10, 64, -7), me.positionSeed(11, 64, -7))
  const r1 = me.javaRandom(42n); const r2 = me.javaRandom(42n)
  assert.equal(r1.nextInt(1000), r2.nextInt(1000), 'the same seed gives the same numbers')
  assert.equal(me.javaRandom(0n).nextInt(100), 60, 'and they are Java\'s numbers: new Random(0).nextInt(100) is 60')

  // --- with the block files prismarine-viewer ships: water, plants, glass ---
  if (shippedOk) {
    const set = vw.shippedSet('1.21.4')
    const p2 = vw.buildPalette(reg, set)
    const kind = (n) => p2.kinds[p2.stateKind[id(n)]]
    assert.equal(kind('water').fluid, 1)
    assert.equal(kind('grass_block').tint, 1, 'grass takes the biome\'s colour')
    assert.equal(kind('oak_leaves').tint, 2)
    assert.equal(kind('birch_leaves').colour, 0x80a755, 'birch has its own fixed green')
    assert.ok(kind('glass').f & 16, 'glass against glass shows no face between')
    assert.ok(!(kind('glass').f & 1), '... and hides nothing behind it')
    assert.ok(kind('red_stained_glass').f & 8, 'stained glass is drawn in the see-through pass')
    assert.ok(kind('torch').f & 4, 'a torch glows: no soft shadows on it')
    assert.equal(p2.stateKind[id('air')], 0)
    me.init(JSON.parse(JSON.stringify(p2)))
    send({ type: 'reset' })
    const c2 = new Chunk({ minY: -64, worldHeight: 384 })
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = 0; y < 16; y++) c2.setSkyLight(new Vec3(x, y, z), 15)
    for (let x = 4; x < 8; x++) for (let z = 4; z < 8; z++) c2.setBlockStateId(new Vec3(x, 2, z), id('water'))
    c2.setBlockStateId(new Vec3(12, 2, 12), id('glass')); c2.setBlockStateId(new Vec3(13, 2, 12), id('glass'))
    send({ type: 'column', x: 0, z: 0, column: new Uint8Array(vw.packColumn(vw.encodeColumn(c2, { minY: -64, height: 384 }))) })
    m = mesh(0, 0, 0)
    assert.equal(m.solid.idx.length / 6, 10, 'two glass blocks: 10 faces')
    let maxY = 0
    for (let v = 0; v < m.clear.pos.length / 3; v++) maxY = Math.max(maxY, m.clear.pos[v * 3 + 1])
    assert.ok(Math.abs(maxY - (2 + 8 / 9)) < 0.01, `still water stands 8/9 of a block high (${maxY.toFixed(3)})`)
    // A 4x4 sheet: 16 tops and 16 sides, each also drawn from behind (the surface seen from under water), 16 bottoms.
    assert.equal(m.clear.idx.length / 6, 80, 'no faces between water and water')
  } else console.log('  (prismarine-viewer not installed: skipped the checks with its block files)')

  // Blocks the game draws from code: every quad inside (or, for the pot's neck, just above) its block, none without area.
  {
    const { specialModel, extraModel } = require('../viewworld')
    const tex = (n) => ({ rect: [0, 0, 64, 64], id: 1, name: n })
    const span = (quads) => {
      const lo = [9, 9, 9]; const hi = [-9, -9, -9]
      for (const q of quads) for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[5 + i * 3 + k]); hi[k] = Math.max(hi[k], q[5 + i * 3 + k]) }
      return { lo, hi }
    }
    const sign = specialModel('oak_hanging_sign', { rotation: 0, attached: false }, tex)
    assert.equal(sign.length, 6 + 4 * 2, 'a board and four chains with two sides each')
    assert.deepEqual([span(sign).lo[1], span(sign).hi[1]], [0, 1], 'the board at the bottom, the chains up to the block above')
    assert.equal(specialModel('oak_hanging_sign', { rotation: 0, attached: true }, tex).length, 6 + 2, 'one wide chain when it hangs from something narrow')
    assert.equal(specialModel('cherry_wall_hanging_sign', { facing: 'east' }, tex).length, 6 + 6 + 8, 'with a plank on a wall')
    const pot = specialModel('decorated_pot', {}, tex)
    assert.equal(pot.length, 12 + 4 + 4, 'neck and rim, top and bottom seen from both sides, four sides')
    assert.equal(span(pot).hi[1], 1.25, 'the neck stands a quarter of a block over the pot')
    assert.deepEqual([span(pot).lo[0], span(pot).hi[0]], [0.0625, 0.9375])
    assert.equal(specialModel('end_portal', {}, tex).length, 2, 'the portal: seen from above and below')
    assert.equal(span(specialModel('end_portal', {}, tex)).hi[1], 0.75)
    assert.equal(specialModel('end_gateway', {}, tex).length, 6)
    const bell = extraModel('bell', {}, tex)
    assert.equal(bell.length, 12, 'the bell and its lip, on top of the frame from the model file')
    assert.deepEqual([span(bell).lo[1], span(bell).hi[1]], [0.25, 0.8125])
    assert.equal(extraModel('stone', {}, tex), null)
    assert.equal(specialModel('decorated_pot', {}, () => null), null, 'without its texture: left to the model file')
    console.log('blocks drawn from code ok')
  }

  fs.rmSync(dir, { recursive: true, force: true })
  console.log('All viewer world checks passed')
})().catch((err) => { console.error(err); process.exit(1) })
