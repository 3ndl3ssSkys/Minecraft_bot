'use strict'

/**
 * viewassets.js — the creatures and things in the viewer (web/view-entities.js draws them).
 *
 * Models: Mojang publishes the Bedrock game's models and textures as samples (github.com/Mojang/bedrock-samples).
 * Those are the same creatures as in the Java game, complete and up to date, in one plain format. This file knows
 * which sample files belong to which creature (web/mob-index.json: file paths and model names only), downloads them
 * once into the bot's own data folder (`MobAssets.ensure`), and serves each creature as one normalised model the page
 * can build without knowing either format. Until the download is there (or with no internet), the same form is made
 * from the models prismarine-viewer ships (older creatures only), with the repairs from viewmodels.js.
 *
 * `describeEntity(bot, e)` turns a Mineflayer entity into the plain object the page wants (what it is, where, which
 * way it faces, baby, sheep colour, what it holds and wears...).
 *
 * Rebuild the index from a checkout of the samples: node viewassets.js --index <path to resource_pack>
 */

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const TAG = 'v1.26.70.3'
const RAW = `https://raw.githubusercontent.com/Mojang/bedrock-samples/${TAG}/resource_pack/`
const INDEX_FILE = path.join(__dirname, 'web', 'mob-index.json')

// --------------------------------------------------------------------------------------------------------------------
// Small tools: JSON with comments, TGA pictures → PNG
// --------------------------------------------------------------------------------------------------------------------

/** Parse JSON that may carry // and block comments (the samples do). */
function parseLoose (text) {
  let out = ''
  let i = 0
  const s = String(text).replace(/^﻿/, '')
  while (i < s.length) {
    const c = s[i]
    if (c === '"') {
      let j = i + 1
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1
      out += s.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++
    } else if (c === '/' && s[i + 1] === '*') {
      i = s.indexOf('*/', i + 2)
      i = i < 0 ? s.length : i + 2
    } else { out += c; i++ }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

/** Decode an uncompressed or run-length TGA (24 or 32 bit) → { w, h, px: RGBA rows from the top }, or null. */
function decodeTga (buf) {
  if (!buf || buf.length < 18) return null
  const type = buf[2]
  const w = buf.readUInt16LE(12)
  const h = buf.readUInt16LE(14)
  const bpp = buf[16]
  if (buf[1] !== 0 || ![2, 10].includes(type) || ![24, 32].includes(bpp) || !w || !h) return null
  const n = bpp / 8
  let p = 18 + buf[0]
  const px = Buffer.alloc(w * h * 4)
  let i = 0
  const put = (o) => { px[i++] = buf[o + 2]; px[i++] = buf[o + 1]; px[i++] = buf[o]; px[i++] = n === 4 ? buf[o + 3] : 255 }
  if (type === 2) for (let k = 0; k < w * h; k++, p += n) put(p)
  else {
    while (i < px.length && p < buf.length) {
      const c = buf[p++]
      const count = (c & 127) + 1
      if (c & 128) { for (let k = 0; k < count; k++) put(p); p += n } else for (let k = 0; k < count; k++, p += n) put(p)
    }
  }
  if (buf[17] & 0x20) return { w, h, px }
  const row = w * 4
  const out = Buffer.alloc(px.length)
  for (let y = 0; y < h; y++) px.copy(out, y * row, (h - 1 - y) * row, (h - y) * row)
  return { w, h, px: out }
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
function crc32 (b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

/** Encode { w, h, px: RGBA } as a PNG file. */
function encodePng ({ w, h, px }) {
  const chunk = (type, data) => {
    const o = Buffer.alloc(12 + data.length)
    o.writeUInt32BE(data.length, 0)
    o.write(type, 4, 'latin1')
    data.copy(o, 8)
    o.writeUInt32BE(crc32(o.subarray(4, 8 + data.length)), 8 + data.length)
    return o
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/**
 * A sample TGA as two PNGs. The Bedrock game keeps a marker in the alpha channel: 0 is a hole, a few (1-7) marks
 * solid pixels that are left alone (skin under a sheep's wool, glowing eyes), 255 is solid and takes the dye colour.
 * → { png: the picture with plain alpha, mask: white where the dye colour goes }.
 */
function tgaToPngs (buf) {
  const t = decodeTga(buf)
  if (!t) return null
  const png = Buffer.from(t.px)
  const mask = Buffer.alloc(t.px.length)
  for (let i = 3; i < png.length; i += 4) {
    const a = t.px[i]
    png[i] = a === 0 ? 0 : (a < 8 || a >= 250) ? 255 : a
    if (a >= 250) { mask[i - 3] = mask[i - 2] = mask[i - 1] = 255; mask[i] = 255 }
  }
  return { png: encodePng({ w: t.w, h: t.h, px: png }), mask: encodePng({ w: t.w, h: t.h, px: mask }) }
}

// --------------------------------------------------------------------------------------------------------------------
// Geometry: both sample formats → one normalised model
// --------------------------------------------------------------------------------------------------------------------

/** Every geometry in one sample file: { id: { raw, parent } } (old "geometry.x:geometry.parent" keys and the new array). */
function geometriesIn (json) {
  const out = {}
  if (!json || typeof json !== 'object') return out
  for (const g of json['minecraft:geometry'] || []) {
    const d = g.description || {}
    if (!d.identifier) continue
    out[d.identifier] = { raw: { texturewidth: d.texture_width, textureheight: d.texture_height, bones: g.bones || [] }, parent: null }
  }
  for (const [key, g] of Object.entries(json)) {
    if (!key.startsWith('geometry.') || !g || typeof g !== 'object') continue
    const [id, parent] = key.split(':')
    out[id] = { raw: g, parent: parent || null }
  }
  return out
}

/**
 * One geometry with its parents folded in. A child's bone with a parent's name takes over its fields and ADDS its
 * boxes (a woolly sheep is the shorn one plus the wool), unless it says `reset`.
 */
function inherit (id, lookup, seen = new Set()) {
  const g = lookup(id)
  if (!g) return null
  if (!g.parent || seen.has(id)) return g.raw
  seen.add(id)
  const base = inherit(g.parent, lookup, seen)
  if (!base) return g.raw
  const bones = (base.bones || []).map((b) => ({ ...b }))
  for (const b of g.raw.bones || []) {
    const at = bones.findIndex((x) => x.name === b.name)
    if (at < 0) { bones.push({ ...b }); continue }
    const old = bones[at]
    bones[at] = b.reset ? { ...b } : { ...old, ...b, cubes: [...(old.cubes || []), ...(b.cubes || [])] }
    if (!bones[at].cubes.length) delete bones[at].cubes
  }
  return { ...base, ...g.raw, bones }
}

const num3 = (v, d = 0) => [0, 1, 2].map((i) => Number.isFinite(Number(v?.[i])) ? Number(v[i]) : d)
// The samples' space is the Java model's with y up: +x is the creature's left. The page's space is right-handed with
// the creature facing -z, so x is turned round; turns about x and y change sign with it (the usual conversion).
const flipPos = (p) => [-p[0], p[1], p[2]]
const flipRot = (r) => [-r[0], -r[1], r[2]]

/** Texture rectangles [u, v, width, height] for the six faces of a box-mapped cube. */
function boxFaces (uv, size, mirror) {
  const [u, v] = uv
  const w = Math.floor(size[0]); const h = Math.floor(size[1]); const d = Math.floor(size[2])
  let f = {
    west: [u, v + d, d, h], // the creature's right side
    north: [u + d, v + d, w, h], // its front
    east: [u + d + w, v + d, d, h], // its left side
    south: [u + d + w + d, v + d, w, h], // its back
    up: [u + d, v, w, d],
    down: [u + d + w, v, w, d]
  }
  if (mirror) {
    f = { ...f, west: f.east, east: f.west }
    for (const k of Object.keys(f)) f[k] = [f[k][0] + f[k][2], f[k][1], -f[k][2], f[k][3]]
  }
  return f
}

/**
 * A raw geometry (after `inherit`) → { tw, th, bones: [{ name, parent, pivot, rot, bake, cubes: [{ from, size,
 * inflate, pivot, rot, faces }] }] }. Positions in sixteenths of a block in the page's space (x turned round),
 * angles in degrees for an Euler turn in 'ZYX' order. `rot` turns the bone and everything hanging off it; `bake`
 * (the old format's bind_pose_rotation) turns only the bone's own boxes. `faces` are texture rectangles by face.
 */
function normalise (raw) {
  const tw = Number(raw?.texturewidth) || 64
  const th = Number(raw?.textureheight) || (raw?.texturewidth ? Number(raw.texturewidth) / 2 : 32)
  const bones = []
  for (const b of raw?.bones || []) {
    if (!b || !b.name) continue
    const bone = { name: String(b.name), parent: b.parent ? String(b.parent) : null, pivot: flipPos(num3(b.pivot)), rot: [0, 0, 0], cubes: [] }
    if (b.rotation) bone.rot = flipRot(num3(b.rotation))
    if (b.bind_pose_rotation) bone.bake = flipRot(num3(b.bind_pose_rotation))
    if (b.locators) {
      const loc = {}
      for (const [k, v] of Object.entries(b.locators)) { const p = Array.isArray(v) ? v : v?.offset; if (Array.isArray(p)) loc[k] = flipPos(num3(p)) }
      if (Object.keys(loc).length) bone.locators = loc
    }
    if (!b.neverRender) {
      for (const c of b.cubes || []) {
        const size = num3(c.size)
        const origin = num3(c.origin)
        const cube = { from: [-(origin[0] + size[0]), origin[1], origin[2]], size, inflate: Number(c.inflate ?? b.inflate) || 0 }
        // a turned cube without its own pivot turns about its middle
        if (c.rotation) { cube.rot = flipRot(num3(c.rotation)); cube.pivot = flipPos(c.pivot ? num3(c.pivot) : [origin[0] + size[0] / 2, origin[1] + size[1] / 2, origin[2] + size[2] / 2]) }
        const mirror = Boolean(c.mirror ?? b.mirror)
        if (Array.isArray(c.uv)) cube.faces = boxFaces(c.uv.map(Number), size, mirror)
        else if (c.uv && typeof c.uv === 'object') {
          cube.faces = {}
          for (const side of ['north', 'south', 'east', 'west', 'up', 'down']) {
            const f = c.uv[side]
            if (!f || !Array.isArray(f.uv)) continue
            const s = f.uv_size || (side === 'up' || side === 'down' ? [size[0], size[2]] : side === 'east' || side === 'west' ? [size[2], size[1]] : [size[0], size[1]])
            cube.faces[side] = [Number(f.uv[0]), Number(f.uv[1]), Number(s[0]), Number(s[1])]
          }
        } else continue
        bone.cubes.push(cube)
      }
    }
    bones.push(bone)
  }
  const names = new Set(bones.map((b) => b.name))
  for (const b of bones) if (b.parent && (!names.has(b.parent) || b.parent === b.name)) b.parent = null
  return { tw, th, bones }
}

// --------------------------------------------------------------------------------------------------------------------
// Shapes written here: the player, armour, the boat (not among the sample files), written the way the Java game
// builds them: a part at (x, y, z) with y down, boxes relative to it.
// --------------------------------------------------------------------------------------------------------------------

/** A Java-style part → a bone in the samples' old format. `top` is the y the model's origin sits at (24 for creatures). */
function javaBone (name, parent, pos, boxes, { top = 24, rot, mirror } = {}) {
  const bone = { name, pivot: [pos[0], top - pos[1], pos[2]], cubes: boxes.map(([uv, x, y, z, w, h, d, inflate]) => ({ origin: [pos[0] + x, top - (pos[1] + y) - h, pos[2] + z], size: [w, h, d], uv, inflate: inflate || 0 })) }
  if (parent) bone.parent = parent
  if (rot) bone.rotation = rot
  if (mirror) bone.mirror = true
  return bone
}

function humanoid (slim) {
  const aw = slim ? 3 : 4
  const ay = slim ? 2.5 : 2
  return {
    texturewidth: 64,
    textureheight: 64,
    bones: [
      javaBone('root', null, [0, 24, 0], []),
      javaBone('body', 'root', [0, 0, 0], [[[16, 16], -4, 0, -2, 8, 12, 4], [[16, 32], -4, 0, -2, 8, 12, 4, 0.25]]),
      javaBone('head', 'body', [0, 0, 0], [[[0, 0], -4, -8, -4, 8, 8, 8], [[32, 0], -4, -8, -4, 8, 8, 8, 0.5]]),
      javaBone('rightArm', 'body', [-5, ay, 0], [[[40, 16], slim ? -2 : -3, -2, -2, aw, 12, 4], [[40, 32], slim ? -2 : -3, -2, -2, aw, 12, 4, 0.25]]),
      javaBone('leftArm', 'body', [5, ay, 0], [[[32, 48], -1, -2, -2, aw, 12, 4], [[48, 48], -1, -2, -2, aw, 12, 4, 0.25]]),
      javaBone('rightItem', 'rightArm', [-6, 9, 1], []),
      javaBone('leftItem', 'leftArm', [6, 9, 1], []),
      javaBone('rightLeg', 'root', [-1.9, 12, 0], [[[0, 16], -2, 0, -2, 4, 12, 4], [[0, 32], -2, 0, -2, 4, 12, 4, 0.25]]),
      javaBone('leftLeg', 'root', [1.9, 12, 0], [[[16, 48], -2, 0, -2, 4, 12, 4], [[0, 48], -2, 0, -2, 4, 12, 4, 0.25]])
    ]
  }
}

/** The second layer armour is drawn on: the same body a little bigger, on a 64x32 picture. `parts` picks the pieces. */
function armour (inflate, parts) {
  const has = (p) => parts.includes(p)
  return {
    texturewidth: 64,
    textureheight: 32,
    bones: [
      javaBone('root', null, [0, 24, 0], []),
      javaBone('body', 'root', [0, 0, 0], has('body') ? [[[16, 16], -4, 0, -2, 8, 12, 4, inflate]] : []),
      javaBone('head', 'body', [0, 0, 0], has('head') ? [[[0, 0], -4, -8, -4, 8, 8, 8, inflate]] : []),
      javaBone('rightArm', 'body', [-5, 2, 0], has('arms') ? [[[40, 16], -3, -2, -2, 4, 12, 4, inflate]] : []),
      javaBone('leftArm', 'body', [5, 2, 0], has('arms') ? [[[40, 16], -1, -2, -2, 4, 12, 4, inflate]] : [], { mirror: true }),
      javaBone('rightLeg', 'root', [-1.9, 12, 0], has('legs') ? [[[0, 16], -2, 0, -2, 4, 12, 4, inflate]] : []),
      javaBone('leftLeg', 'root', [1.9, 12, 0], has('legs') ? [[[0, 16], -2, 0, -2, 4, 12, 4, inflate]] : [], { mirror: true })
    ]
  }
}

/** Boats and the bamboo raft as the Java game builds them (long side along x there; the page turns them forward). */
function boat ({ raft = false, chest = false } = {}) {
  const o = { top: 6 }
  const py = raft ? -4 : -5
  const pu = raft ? [[0, 24], [40, 24]] : [[62, 0], [62, 20]]
  const bones = raft
    ? [javaBone('bottom', null, [0, -2.1, 1], [[[0, 0], -14, -11, -4, 28, 20, 4], [[0, 0], -14, -9, -8, 28, 16, 4]], { ...o, rot: [90, 0, 0] })]
    : [
        javaBone('bottom', null, [0, 3, 1], [[[0, 0], -14, -9, -3, 28, 16, 3]], { ...o, rot: [90, 0, 0] }),
        javaBone('back', null, [-15, 4, 4], [[[0, 19], -13, -7, -1, 18, 6, 2]], { ...o, rot: [0, 270, 0] }),
        javaBone('front', null, [15, 4, 0], [[[0, 27], -8, -7, -1, 16, 6, 2]], { ...o, rot: [0, 90, 0] }),
        javaBone('right', null, [0, 4, -9], [[[0, 35], -14, -7, -1, 28, 6, 2]], { ...o, rot: [0, 180, 0] }),
        javaBone('left', null, [0, 4, 9], [[[0, 43], -14, -7, -1, 28, 6, 2]], o)
      ]
  bones.push(
    javaBone('paddle_left', null, [3, py, 9], [[pu[0], -1, 0, -5, 2, 2, 18], [pu[0], -1.001, -3, 8, 1, 6, 7]], { ...o, rot: [-37.5, 37.9, 11.25] }),
    javaBone('paddle_right', null, [3, py, -9], [[pu[1], -1, 0, -5, 2, 2, 18], [pu[1], 0.001, -3, 8, 1, 6, 7]], { ...o, rot: [-37.5, 142.1, 11.25] })
  )
  if (chest) {
    const up = raft ? -5.1 : 0
    bones.push(
      javaBone('chest_bottom', null, [-2, -5 + up, -6], [[[0, 76], 0, 0, 0, 12, 8, 12]], { ...o, rot: [0, -90, 0] }),
      javaBone('chest_lid', null, [-2, -9 + up, -6], [[[0, 59], 0, 0, 0, 12, 4, 12]], { ...o, rot: [0, -90, 0] }),
      javaBone('chest_lock', null, [-1, -6 + up, -1], [[[0, 59], 0, 0, 0, 2, 4, 1]], { ...o, rot: [0, -90, 0] })
    )
  }
  return { texturewidth: 128, textureheight: chest ? 128 : 64, bones }
}

const BUILTIN = {
  'builtin.player': () => humanoid(false),
  'builtin.player.slim': () => humanoid(true),
  'builtin.armor.head': () => armour(1, ['head']),
  'builtin.armor.chest': () => armour(1, ['body', 'arms']),
  'builtin.armor.legs': () => armour(0.5, ['body', 'legs']),
  'builtin.armor.feet': () => armour(1, ['legs']),
  'builtin.boat': () => boat(),
  'builtin.chest_boat': () => boat({ chest: true }),
  'builtin.raft': () => boat({ raft: true }),
  'builtin.chest_raft': () => boat({ raft: true, chest: true })
}

// --------------------------------------------------------------------------------------------------------------------
// What each entity is drawn as
// --------------------------------------------------------------------------------------------------------------------

const WOODS = { oak: 'oak', spruce: 'spruce', birch: 'birch', jungle: 'jungle', acacia: 'acacia', dark_oak: 'darkoak', mangrove: 'mangrove', cherry: 'cherry', pale_oak: 'pale_oak', bamboo: 'bamboo' }
const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
/** The game's wool colours (what a sheep is multiplied by). */
const WOOL_RGB = { white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da, yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52, light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa, brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21 }

/** Drawn by the page without a creature model. */
const SPECIAL = {
  item: 'item',
  experience_orb: 'orb',
  falling_block: 'falling_block',
  tnt: 'tnt',
  item_frame: 'frame',
  glow_item_frame: 'frame',
  painting: 'painting',
  lightning_bolt: 'lightning',
  // thrown things: the item's picture, always turned to the camera
  snowball: 'sprite', egg: 'sprite', ender_pearl: 'sprite', eye_of_ender: 'sprite', experience_bottle: 'sprite', potion: 'sprite', splash_potion: 'sprite', lingering_potion: 'sprite', fireball: 'sprite', small_fireball: 'sprite', dragon_fireball: 'sprite'
}
/** The item picture a thrown thing is drawn with. */
const SPRITE_ITEM = { snowball: 'snowball', egg: 'egg', ender_pearl: 'ender_pearl', eye_of_ender: 'ender_eye', experience_bottle: 'experience_bottle', potion: 'splash_potion', splash_potion: 'splash_potion', lingering_potion: 'lingering_potion', fireball: 'fire_charge', small_fireball: 'fire_charge', dragon_fireball: 'dragon_breath' }
/** Nothing to see in the game either (markers, areas drawn as particles, displays the page has no content for). */
const NOTHING = new Set(['marker', 'interaction', 'area_effect_cloud', 'ominous_item_spawner', 'block_display', 'item_display', 'text_display'])

/** Names from before the game renamed things (1.8-1.12 worlds), and a few that changed later. */
const LEGACY = {
  pigzombie: 'zombified_piglin', zombie_pigman: 'zombified_piglin', lavaslime: 'magma_cube', villagergolem: 'iron_golem', villager_golem: 'iron_golem', snowman: 'snow_golem', ozelot: 'ocelot', mushroomcow: 'mooshroom', entityhorse: 'horse', minecartrideable: 'minecart', minecartchest: 'chest_minecart', minecartfurnace: 'furnace_minecart', minecarttnt: 'tnt_minecart', minecarthopper: 'hopper_minecart', minecartspawner: 'spawner_minecart', minecartcommandblock: 'command_block_minecart', commandblock_minecart: 'command_block_minecart', primedtnt: 'tnt', fallingsand: 'falling_block', xporb: 'experience_orb', xp_orb: 'experience_orb', thrownegg: 'egg', thrownenderpearl: 'ender_pearl', thrownexpbottle: 'experience_bottle', xp_bottle: 'experience_bottle', thrownpotion: 'potion', eyeofendersignal: 'eye_of_ender', eye_of_ender_signal: 'eye_of_ender', fireworksrocketentity: 'firework_rocket', fireworks_rocket: 'firework_rocket', witherboss: 'wither', enderdragon: 'ender_dragon', endercrystal: 'end_crystal', ender_crystal: 'end_crystal', armorstand: 'armor_stand', itemframe: 'item_frame', leashknot: 'leash_knot', cavespider: 'cave_spider', witherskull: 'wither_skull', smallfireball: 'small_fireball', evocation_illager: 'evoker', vindication_illager: 'vindicator', illusion_illager: 'illusioner', evocation_fangs: 'evoker_fangs', fishing_hook: 'fishing_bobber', 'fishing float': 'fishing_bobber', 'fishing hook': 'fishing_bobber', lightningbolt: 'lightning_bolt'
}

/** The name the current game uses for an entity ('PigZombie' → 'zombified_piglin'). */
function canonical (name) {
  const n = String(name || '')
  if (/^[a-z0-9_]+$/.test(n) && !LEGACY[n]) return n
  const low = n.toLowerCase()
  return LEGACY[low] || LEGACY[low.replace(/[^a-z0-9]/g, '')] || low.replace(/[^a-z0-9]+/g, '_')
}

/** The kind of thing an entity is, by its registry name: how the page draws it. */
function kindOf (name) {
  const n = canonical(name)
  if (n === 'player' || n === 'mannequin') return 'player'
  if (SPECIAL[n]) return SPECIAL[n] === 'sprite' ? 'projectile' : SPECIAL[n]
  if (NOTHING.has(n)) return 'none'
  if (/(^|_)(boat|raft|minecart)$/.test(n)) return 'vehicle'
  if (n === 'armor_stand') return 'armor_stand'
  if (n === 'end_crystal') return 'crystal'
  if (/arrow$|^trident$|wind_charge$|^llama_spit$|^shulker_bullet$|^wither_skull$|^firework_rocket$|^fishing_bobber$|^evoker_fangs$|^leash_knot$/.test(n)) return 'projectile'
  return 'mob'
}

// --------------------------------------------------------------------------------------------------------------------
// The index: which sample files make which creature (built once from a checkout of the samples)
// --------------------------------------------------------------------------------------------------------------------

/** Where the sample pack names a creature differently, and which of its looks is the plain one. */
const PICK = {
  villager: { scale: 0.9375, def: 'villager_v2', tex: 'base', layers: [{ tex: 'plains' }], babyTex: 'baby_base', babyLayers: [{ tex: 'baby_plains' }] },
  zombie_villager: { def: 'zombie_villager_v2', layers: [{ tex: 'plains' }], babyLayers: [{ tex: 'baby_plains' }] },
  horse: { tex: 'base_brown', babyTex: 'baby_base_brown', variants: { 0: 'base_white', 1: 'base_creamy', 2: 'base_chestnut', 3: 'base_brown', 4: 'base_black', 5: 'base_gray', 6: 'base_darkbrown' } },
  donkey: { tex: 'donkey', babyTex: 'baby_donkey', scale: 0.87 },
  mule: { tex: 'mule', babyTex: 'baby_mule', scale: 0.92 },
  skeleton_horse: { tex: 'skeleton', babyTex: 'baby_skeleton' },
  zombie_horse: { tex: 'zombie', babyTex: 'baby_zombie' },
  cat: { tex: 'tabby', babyTex: 'baby_tabby', variants: { tabby: 'tabby', black: 'black', red: 'red', siamese: 'siamese', british_shorthair: 'british', calico: 'calico', persian: 'persian', ragdoll: 'ragdoll', white: 'white', jellie: 'jellie', all_black: 'all_black' } },
  ocelot: { tex: 'wild', babyTex: 'baby_wild' },
  axolotl: { tex: 'lucy', babyTex: 'baby_lucy', variants: { 0: 'lucy', 1: 'wild', 2: 'gold', 3: 'cyan', 4: 'blue' } },
  fox: { tex: 'red', babyTex: 'baby_red', variants: { 0: 'red', 1: 'arctic', red: 'red', snow: 'arctic' } },
  frog: { tex: 'temperate', variants: { temperate: 'temperate', warm: 'warm', cold: 'cold' } },
  llama: { tex: 'creamy', babyTex: 'baby_creamy', variants: { 0: 'creamy', 1: 'white', 2: 'brown', 3: 'gray' } },
  trader_llama: { tex: 'creamy', babyTex: 'baby_creamy', layers: [{ tex: 'decor_wandering_trader' }], variants: { 0: 'creamy', 1: 'white', 2: 'brown', 3: 'gray' } },
  parrot: { tex: 'red_blue', variants: { 0: 'red_blue', 1: 'blue', 2: 'green', 3: 'yellow_blue', 4: 'grey' } },
  rabbit: { tex: 'brown', babyTex: 'baby_brown', variants: { 0: 'brown', 1: 'white', 2: 'black', 3: 'white_splotched', 4: 'gold', 5: 'salt', 99: 'white' } },
  mooshroom: { variants: { red: 'default', brown: 'brown', 0: 'default', 1: 'brown' } },
  shulker: { tex: 'undyed', variants: Object.fromEntries(DYES.map((d, i) => [i, d === 'light_gray' ? 'silver' : d])) },
  happy_ghast: { tex: 'happy_ghast', babyTex: 'ghastling', babyGeo: 'default' },
  tropical_fish: { def: 'tropicalfish', geo: 'typeA', tex: 'typeA', tint: 0xf9801d, layers: [{ tex: 'aPattern1' }] },
  evoker: { def: 'evocation_illager', scale: 0.9375 },
  illusioner: { def: 'evocation_illager', java: 'entity/illager/illusioner.png', scale: 0.9375 },
  zombified_piglin: { def: 'zombie_pigman' },
  end_crystal: { def: 'ender_crystal' },
  evoker_fangs: { def: 'evocation_fang' },
  trident: { def: 'thrown_trident' },
  fishing_bobber: { def: 'fishing_hook' },
  firework_rocket: { def: 'fireworks_rocket' },
  wind_charge: { def: 'wind_charge_projectile' },
  breeze_wind_charge: { def: 'breeze_wind_charge_projectile' },
  spectral_arrow: { def: 'arrow' },
  giant: { def: 'zombie', scale: 6 },
  stray: { layers: [{ geo: 'overlay', tex: 'overlay' }] },
  bogged: { layers: [{ geo: 'overlay', tex: 'overlay' }] },
  slime: { layers: [{ geo: 'armor', tex: 'default', translucent: true }] },
  sheep: { dye: true, alts: { sheared: 'sheared' } },
  chest_minecart: { def: 'minecart' },
  furnace_minecart: { def: 'minecart' },
  hopper_minecart: { def: 'minecart' },
  tnt_minecart: { def: 'minecart' },
  spawner_minecart: { def: 'minecart' },
  command_block_minecart: { def: 'minecart' },
  elder_guardian: { tex: 'elder', scale: 2.35 },
  cave_spider: { scale: 0.7 },
  wither_skeleton: { scale: 1.2 },
  husk: { scale: 1.0625 },
  wandering_trader: { scale: 0.9375 },
  witch: { scale: 0.9375 },
  vindicator: { scale: 0.9375 },
  pillager: { scale: 0.9375 },
  polar_bear: { scale: 1.2 },
  wither: { scale: 2 }
}

/**
 * Corrections to the sample shapes, by creature. The samples leave some poses to their animation files and carry
 * bones the game shows only at times (saddles, a rolled-up armadillo). `hide`: bones not drawn. `set`: fields of a
 * bone replaced. `move`: a bone and everything hanging off it shifted (sixteenths of a block, the page's space).
 * Only for the grown creature's own shape; the young ones' shapes are newer and already stand as drawn.
 */
const GEAR = ['Saddle', 'BagL', 'BagR', 'ReinsL', 'ReinsR', 'Bridle', 'BitL', 'BitR']
const HORSE = { hide: [...GEAR, 'MuleEarL', 'MuleEarR'] }
const LONG_EARS = { hide: [...GEAR, 'EarL', 'EarR'] }
const CAT = { set: { body: { bake: [-90, 0, 0] }, tail1: { rot: [-51.57, 0, 0] }, tail2: { parent: 'body', rot: [-99, 0, 0] } }, move: { tail2: [0, -5, -2] } }
const SPIDER = { set: { leg0: { rot: [0, -45, -45] }, leg1: { rot: [0, 45, 45] }, leg2: { rot: [0, -22.5, -33.3] }, leg3: { rot: [0, 22.5, 33.3] }, leg4: { rot: [0, 22.5, -33.3] }, leg5: { rot: [0, -22.5, 33.3] }, leg6: { rot: [0, 45, -45] }, leg7: { rot: [0, -45, 45] } } }
const CART = { move: { root: [0, -18, 0] } }
const CROSSED = { hide: ['rightArm', 'leftArm'] }
// A guardian's twelve spikes: where the Java game puts each and how it turns it (in half turns).
const SPIKES = (() => {
  const X = [0, 0, 8, -8, -8, 8, 8, -8, 0, 0, 8, -8]
  const Y = [-8, -8, -8, -8, 0, 0, 0, 0, 8, 8, 8, 8]
  const Z = [8, -8, 0, 0, -8, -8, 8, 8, 8, -8, 0, 0]
  const rx = [1.75, 0.25, 0, 0, 0.5, 0.5, 0.5, 0.5, 1.25, 0.75, 0, 0]
  const ry = [0, 0, 0, 0, 0.25, 1.75, 1.25, 0.75, 0, 0, 0, 0]
  const rz = [0, 0, 0.25, 1.75, 0, 0, 0, 0, 0, 0, 0.75, 1.25]
  const fix = { set: {}, move: { tailpart1: [1.5, -0.5, 14], tailpart2: [-0.5, -0.5, 6], eye: [0, 0, -8.25] } }
  for (let i = 0; i < 12; i++) {
    fix.set[`spikepart${i}`] = { rot: [-rx[i] * 180, -ry[i] * 180, rz[i] * 180] }
    fix.move[`spikepart${i}`] = [-X[i], 8 - Y[i] - 24, Z[i]]
  }
  return fix
})()
const POSE = {
  cat: CAT,
  ocelot: CAT,
  polar_bear: { set: { body: { bake: [-90, 0, 0] } } },
  spider: SPIDER,
  cave_spider: SPIDER,
  guardian: SPIKES,
  elder_guardian: SPIKES,
  phantom: { move: { body: [0, -21, 3] } },
  squid: { move: { body: [0, 12.8, 0] } },
  glow_squid: { move: { body: [0, 12.8, 0] } },
  trident: { set: { pole: { rot: [-90, 0, 0] } }, move: { pole: [0, -24, 0] } },
  armadillo: { hide: ['body_rolled_up'] },
  fox: { hide: ['head_sleeping'] },
  frog: { hide: ['croaking_body', 'tongue'] },
  horse: HORSE,
  skeleton_horse: HORSE,
  zombie_horse: HORSE,
  donkey: LONG_EARS,
  mule: LONG_EARS,
  camel: { hide: ['saddle', 'bridle', 'reins'] },
  camel_husk: { hide: ['saddle', 'bridle', 'reins'] },
  llama: { hide: ['chest1', 'chest2'] },
  trader_llama: { hide: ['chest1', 'chest2'] },
  evoker: CROSSED,
  illusioner: CROSSED,
  vindicator: CROSSED,
  minecart: CART,
  chest_minecart: CART,
  furnace_minecart: CART,
  hopper_minecart: CART,
  tnt_minecart: CART,
  spawner_minecart: CART,
  command_block_minecart: CART
}

/** Apply one creature's corrections to a normalised shape (in place; the shape is returned). */
function repose (shape, fix) {
  if (!shape || !fix) return shape
  const by = new Map(shape.bones.map((b) => [b.name, b]))
  for (const n of fix.hide || []) { const b = by.get(n); if (b) b.cubes = [] }
  for (const [n, f] of Object.entries(fix.set || {})) {
    const b = by.get(n)
    if (!b) continue
    for (const [k, v] of Object.entries(f)) if (k !== 'parent' || by.has(v)) b[k] = Array.isArray(v) ? [...v] : v
  }
  const add = (p, d) => { p[0] += d[0]; p[1] += d[1]; p[2] += d[2] }
  for (const [n, d] of Object.entries(fix.move || {})) {
    if (!by.has(n)) continue
    const moved = new Set([n])
    for (let grew = true; grew;) { grew = false; for (const b of shape.bones) if (b.parent && moved.has(b.parent) && !moved.has(b.name)) { moved.add(b.name); grew = true } }
    for (const b of shape.bones) {
      if (!moved.has(b.name)) continue
      add(b.pivot, d)
      for (const c of b.cubes) { add(c.from, d); if (c.pivot) add(c.pivot, d) }
      for (const l of Object.values(b.locators || {})) add(l, d)
    }
  }
  return shape
}

/** Build the index from a checkout of the samples' resource_pack folder: names and paths only. */
function buildIndex (rp) {
  const defs = {}
  for (const f of fs.readdirSync(path.join(rp, 'entity')).sort()) {
    let d
    try { d = parseLoose(fs.readFileSync(path.join(rp, 'entity', f), 'utf8'))['minecraft:client_entity']?.description } catch { continue }
    if (!d?.identifier) continue
    const id = d.identifier.replace(/^minecraft:/, '')
    // The newest definition of each creature: the plain file names, or the highest "_v3".
    const old = /v1\.0|\.v1\./.test(f) ? 0 : Number(/_v(\d)\.entity/.exec(f)?.[1] || 9)
    if (!defs[id] || old > defs[id].rank) defs[id] = { rank: old, geometry: d.geometry || {}, textures: d.textures || {} }
  }
  const geos = {}
  const scan = (rel) => {
    let j
    try { j = parseLoose(fs.readFileSync(path.join(rp, rel), 'utf8')) } catch { return }
    for (const [id, g] of Object.entries(geometriesIn(j))) if (!geos[id]) geos[id] = g.parent ? [rel, g.parent] : [rel]
  }
  for (const f of fs.readdirSync(path.join(rp, 'models', 'entity')).sort()) scan(`models/entity/${f}`)
  scan('models/mobs.json')

  const texFile = (t) => {
    if (!t || !t.startsWith('textures/entity/')) return null
    for (const ext of ['.png', '.tga']) if (fs.existsSync(path.join(rp, t + ext))) return t.slice('textures/entity/'.length) + ext
    return null
  }
  const used = {}
  const needGeo = (id) => { for (let g = id, n = 0; g && geos[g] && n < 6; g = geos[g][1], n++) used[g] = geos[g]; return Boolean(geos[id]) }
  const mcData = require('minecraft-data')
  const names = new Set()
  for (const v of ['1.8.9', '1.12.2', '1.16.5', '1.20.4', '1.21.4', '26.1']) { try { for (const e of mcData(v).entitiesArray) names.add(canonical(e.name)) } catch { /* version not known here */ } }

  const mobs = {}
  const missing = []
  const entry = (name, p) => {
    const d = defs[p.def || name]
    if (!d) return null
    const g = d.geometry[p.geo || 'default']
    const t = texFile(d.textures[p.tex || 'default'])
    if (!g || !needGeo(g) || (!t && !p.java)) return null
    const layer = (l) => {
      const lt = texFile(d.textures[l.tex])
      const lg = l.geo ? d.geometry[l.geo] : null
      if (!lt || (l.geo && (!lg || !needGeo(lg)))) return null
      return { ...(lg ? { g: lg } : {}), t: lt, ...(l.translucent ? { translucent: true } : {}) }
    }
    const m = { g, ...(p.java ? { java: p.java } : { t }) }
    const layers = (p.layers || []).map(layer).filter(Boolean)
    if (layers.length) m.layers = layers
    const bg = d.geometry[p.babyGeo || 'baby']
    const bt = texFile(d.textures[p.babyTex] || d.textures.baby || d.textures.baby_default)
    if (bg && bt && needGeo(bg)) {
      m.baby = { g: bg, t: bt }
      const bl = (p.babyLayers || []).map(layer).filter(Boolean)
      if (bl.length) m.baby.layers = bl
    }
    if (p.variants) {
      const v = {}
      for (const [k, key] of Object.entries(p.variants)) { const vt = texFile(d.textures[key]); if (vt) v[k] = vt }
      if (Object.keys(v).length) m.variants = v
    }
    if (p.alts) {
      // other shapes of the same creature (a shorn sheep), asked for by name
      const alts = {}
      for (const [k, key] of Object.entries(p.alts)) { const ag = d.geometry[key]; if (ag && needGeo(ag)) alts[k] = { g: ag } }
      if (Object.keys(alts).length) m.alts = alts
    }
    if (p.scale) m.scale = p.scale
    if (p.dye) m.dye = true
    if (p.tint) m.tint = p.tint
    return m
  }
  for (const name of [...names].sort()) {
    const kind = kindOf(name)
    if (['player', 'none', 'item', 'orb', 'falling_block', 'tnt', 'frame', 'painting', 'lightning'].includes(kind) || SPECIAL[name]) continue
    const boatWood = /^(.+?)_(chest_)?(boat|raft)$/.exec(name)
    let m = null
    if (name === 'boat' || name === 'chest_boat' || boatWood) {
      // The samples have no boat shape (it is built into that game): the Java game's is written above and drawn with
      // the Java game's own pictures, so boats need no download.
      const wood = WOODS[boatWood?.[1]] ? boatWood[1] : 'oak'
      const chest = name === 'chest_boat' || Boolean(boatWood?.[2])
      const raft = wood === 'bamboo'
      m = { g: `builtin.${chest ? 'chest_' : ''}${raft ? 'raft' : 'boat'}`, java: `entity/${chest ? 'chest_boat' : 'boat'}/${wood}.png`, turn: -90 }
    } else m = entry(name, PICK[name] || {})
    if (m) mobs[name] = m
    else missing.push(name)
  }
  return { tag: TAG, geometries: Object.fromEntries(Object.entries(used).sort()), mobs, missing }
}

let cachedIndex
/** The index shipped in web/mob-index.json ({ tag, geometries, mobs }), or an empty one. */
function loadIndex () {
  if (cachedIndex) return cachedIndex
  try { cachedIndex = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) } catch { cachedIndex = { tag: TAG, geometries: {}, mobs: {} } }
  return cachedIndex
}

/** How an entity name is drawn: 'model' (a creature model), a special drawer, 'none', or 'box' (nothing better). */
function drawnAs (name, index = loadIndex()) {
  name = canonical(name)
  const kind = kindOf(name)
  if (kind === 'player') return 'player'
  if (kind === 'none') return 'none'
  if (SPECIAL[name]) return SPECIAL[name]
  if (index.mobs[name]) return 'model'
  if (viewerModel(name)) return 'model'
  return 'box'
}

// --------------------------------------------------------------------------------------------------------------------
// The older models prismarine-viewer ships: what is drawn until the samples are here
// --------------------------------------------------------------------------------------------------------------------

let viewerList
function viewerEntities () {
  if (viewerList !== undefined) return viewerList
  viewerList = null
  try {
    const viewmodels = require('./viewmodels')
    const root = path.dirname(require.resolve('prismarine-viewer/package.json'))
    const entities = require('prismarine-viewer/viewer/lib/entity/entities.json')
    const sizeOf = (t) => viewmodels.pngSize(path.join(root, 'public', t.replace(/^textures\//, 'textures/1.16.4/') + '.png'))
    const fixes = Object.fromEntries(viewmodels.plan(entities, sizeOf).map((f) => [f.name, f]))
    viewerList = { entities, fixes, sizeOf, alias: viewmodels.ALIAS }
  } catch { /* no viewer installed: boxes */ }
  return viewerList
}

/** A creature from prismarine-viewer's list in the normalised form, or null. Textures are its Java 1.16.4 ones. */
function viewerModel (name) {
  const v = viewerEntities()
  if (!v) return null
  const real = v.entities[name] ? name : v.alias[name]
  const e = v.entities[real]
  if (!e) return null
  const fix = v.fixes[real]
  const parts = []
  for (const [key, g] of Object.entries(e.geometry || {})) {
    const tex = e.textures?.[key] || (key === 'default' ? fix?.texture : null)
    if (!tex || !v.sizeOf(tex)) continue
    const size = fix?.sizes.find((s) => s.key === key)
    const model = normalise(size ? { ...g, texturewidth: size.width, textureheight: size.height } : { texturewidth: 64, textureheight: 64, ...g })
    parts.push({ ...model, texture: `textures/1.16.4/${tex.replace(/^textures\//, '')}.png` })
  }
  return parts.length ? { name, source: 'viewer', parts } : null
}

// --------------------------------------------------------------------------------------------------------------------
// The downloaded samples
// --------------------------------------------------------------------------------------------------------------------

/** Models and textures of every creature, kept in `dir` once downloaded; see the top of the file. */
/** Width and height from a PNG's header (null when it can't be read). */
function pictureSize (file) {
  try {
    const fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(24)
    fs.readSync(fd, head, 0, 24, 0)
    fs.closeSync(fd)
    return head.toString('latin1', 12, 16) === 'IHDR' ? { w: head.readUInt32BE(16), h: head.readUInt32BE(20) } : null
  } catch { return null }
}

class MobAssets {
  constructor ({ dir, log, index, fetch: fetcher } = {}) {
    this.index = index || loadIndex()
    this.dir = dir ? path.join(dir, this.index.tag || TAG) : null
    this.log = log || { info () {}, warn () {} }
    this.fetch = fetcher || globalThis.fetch
    this.state = { total: 0, done: 0, failed: 0, running: false, finished: false, error: null }
    this.files = this.fileList()
    this.have = new Set()
    this.gone = new Set() // asked for and not there (a 404): not asked again
    this.geoCache = new Map()
    this.modelCache = new Map()
    this.readState()
  }

  /** Every sample file the index needs: geometry files, and textures by their path under textures/entity/. */
  fileList () {
    const out = new Set()
    for (const g of Object.values(this.index.geometries || {})) out.add(g[0])
    const tex = (m) => { if (m?.t) out.add(`textures/entity/${m.t}`); for (const l of m?.layers || []) out.add(`textures/entity/${l.t}`) }
    for (const m of Object.values(this.index.mobs || {})) {
      tex(m); tex(m.baby)
      for (const t of Object.values(m.variants || {})) out.add(`textures/entity/${t}`)
    }
    return [...out].sort()
  }

  local (rel) { return path.join(this.dir, rel.replace(/\.tga$/, '.png')) }

  readState () {
    if (!this.dir) return
    try { for (const f of JSON.parse(fs.readFileSync(path.join(this.dir, 'missing.json'), 'utf8'))) this.gone.add(f) } catch { /* none yet */ }
    for (const f of this.files) if (!this.gone.has(f) && fs.existsSync(this.local(f))) this.have.add(f)
    this.state.total = this.files.length
    this.state.done = this.have.size + this.gone.size
    this.state.finished = this.state.done >= this.state.total && this.state.total > 0
  }

  /** Everything fetched (or known not to exist)? */
  get ready () { return this.state.finished }

  get progress () { return { done: this.state.done, total: this.state.total, failed: this.state.failed, running: this.state.running, ready: this.ready, error: this.state.error } }

  /**
   * Fetch what is missing, in the background. Safe to call again and again; never throws. Returns the promise of the
   * run (for tests and scripts); the viewer does not wait for it.
   */
  ensure () {
    if (this.running) return this.running
    if (!this.dir || this.ready || typeof this.fetch !== 'function') return Promise.resolve(this.progress)
    this.state.running = true
    this.state.error = null
    this.state.failed = 0
    const todo = this.files.filter((f) => !this.have.has(f) && !this.gone.has(f))
    const run = async () => {
      let next = 0
      let hardFails = 0
      const worker = async () => {
        while (next < todo.length && hardFails < 12) {
          const rel = todo[next++]
          const r = await this.fetchOne(rel)
          if (r === 'ok') this.have.add(rel)
          else if (r === 'gone') this.gone.add(rel)
          else { this.state.failed++; hardFails++ }
          this.state.done = this.have.size + this.gone.size
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
      try { if (this.gone.size) fs.writeFileSync(path.join(this.dir, 'missing.json'), JSON.stringify([...this.gone])) } catch { /* next time */ }
      this.state.finished = this.state.done >= this.state.total
      this.state.running = false
      this.running = null
      this.modelCache.clear()
      if (this.state.finished) this.log.info(`Viewer: creature models are here (${this.have.size} files in ${this.dir}).`)
      else { this.state.error = 'could not reach GitHub for every file'; this.log.warn(`Viewer: ${this.state.failed} creature files could not be fetched from GitHub; older models are shown for those until the next start.`) }
      return this.progress
    }
    this.running = run().catch((err) => { this.state.running = false; this.running = null; this.state.error = String(err?.message || err); return this.progress })
    return this.running
  }

  /** One file → 'ok', 'gone' (not in the samples) or 'fail' (try again another time). */
  async fetchOne (rel) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await this.fetch(RAW.replace(TAG, this.index.tag || TAG) + rel.split('/').map(encodeURIComponent).join('/'), { signal: AbortSignal.timeout(20000) })
        if (res.status === 404) return 'gone'
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        let buf = Buffer.from(await res.arrayBuffer())
        const out = this.local(rel)
        fs.mkdirSync(path.dirname(out), { recursive: true })
        if (rel.endsWith('.tga')) {
          const two = tgaToPngs(buf)
          if (!two) return 'gone'
          fs.writeFileSync(out.replace(/\.png$/, '.mask.png'), two.mask)
          buf = two.png
        }
        fs.writeFileSync(out + '.part', buf)
        fs.renameSync(out + '.part', out)
        return 'ok'
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
      }
    }
    return 'fail'
  }

  /** A raw geometry by its name: one written here, or from a downloaded sample file. */
  geometry (id) {
    if (BUILTIN[id]) return { raw: BUILTIN[id](), parent: null }
    const where = this.index.geometries?.[id]
    if (!where || !this.dir) return null
    if (!this.geoCache.has(where[0])) {
      let all = {}
      try { all = geometriesIn(parseLoose(fs.readFileSync(this.local(where[0]), 'utf8'))) } catch { /* not downloaded */ }
      this.geoCache.set(where[0], all)
    }
    return this.geoCache.get(where[0])[id] || null
  }

  shape (id) {
    const raw = inherit(id, (g) => this.geometry(g))
    return raw ? normalise(raw) : null
  }

  hasTexture (t) { return Boolean(t && this.dir && fs.existsSync(this.local(`textures/entity/${t}`))) }

  /**
   * One creature as the page draws it: { name, source, scale, turn, dye, tint, parts: [{ tw, th, bones, texture,
   * mask, translucent }], variants: { key: texture } }. `texture` is relative to the routes' base. `baby` picks the
   * young one's own model where the game has one (`ownBaby`); otherwise the page shrinks the adult.
   */
  model (name, { baby = false, alt = '' } = {}) {
    const key = `${name}|${baby ? 1 : 0}|${alt}`
    if (this.modelCache.has(key)) return this.modelCache.get(key)
    const out = this.sampleModel(name, baby, alt) || this.builtinModel(name) || viewerModel(name)
    if (out && this.ready) this.modelCache.set(key, out)
    return out
  }

  sampleModel (name, baby, alt) {
    const m = this.index.mobs?.[name]
    if (!m) return null
    let pick = baby && m.baby ? m.baby : m
    if (alt && m.alts?.[alt] && pick === m) pick = { ...m, ...m.alts[alt] }
    const texUrl = (t) => `mobs/tex/${t.replace(/\.tga$/, '.png')}`
    const part = (g, t, extra) => {
      const shape = repose(this.shape(g), pick === m.baby ? null : POSE[name])
      if (!shape || (!extra?.java && !this.hasTexture(t))) return null
      const p = { ...shape, texture: extra?.java ? `textures/1.21.4/${extra.java}` : texUrl(t) }
      // the picture decides the height the numbers are measured against (a sheep's is 64 x 64 under a shape that says 32)
      const real = extra?.java ? null : pictureSize(this.local(`textures/entity/${t}`))
      if (real && real.w && real.h) p.th = Math.round(real.h * p.tw / real.w)
      if (t && t.endsWith('.tga')) p.mask = texUrl(t).replace(/\.png$/, '.mask.png')
      if (extra?.translucent) p.translucent = true
      return p
    }
    const main = part(pick.g, pick.t, pick.java ? { java: pick.java } : null)
    if (!main) return null
    const parts = [main]
    for (const l of pick.layers || []) { const p = part(l.g || pick.g, l.t, l); if (p) parts.push(p) }
    const out = { name, source: String(pick.g).startsWith('builtin.') ? 'builtin' : 'samples', parts }
    if (baby) out.ownBaby = pick === m.baby
    if (m.scale) out.scale = m.scale
    if (m.turn) out.turn = m.turn
    if (m.dye) out.dye = true
    if (m.tint) out.tint = m.tint
    if (m.variants && pick !== m.baby) {
      out.variants = {}
      for (const [k, t] of Object.entries(m.variants)) if (this.hasTexture(t)) out.variants[k] = texUrl(t)
    }
    return out
  }

  /** The player and the armour layers: shapes written here, textures from the Java game's own (shipped with prismarine-viewer). */
  builtinModel (name) {
    const made = (g, texture, extra) => ({ name, source: 'builtin', parts: [{ ...normalise(BUILTIN[g]()), texture }], ...extra })
    if (name === 'player' || name === 'mannequin') return made('builtin.player', 'textures/1.21.4/entity/player/wide/steve.png', { scale: 0.9375 })
    if (name === 'player_slim') return made('builtin.player.slim', 'textures/1.21.4/entity/player/slim/alex.png', { scale: 0.9375 })
    const a = /^armor_(head|chest|legs|feet)$/.exec(name)
    if (a) return made(`builtin.armor.${a[1]}`, null)
    return null
  }

  /** The routes the page uses, under `base` (e.g. '/view'). Register before prismarine-viewer's static files. */
  routes (app, base = '') {
    const b = String(base).replace(/\/$/, '')
    app.get(`${b}/mobs/index.json`, (req, res) => {
      const names = {}
      for (const n of Object.keys(this.index.mobs || {})) names[n] = 'model'
      for (const [n, k] of Object.entries(SPECIAL)) names[n] = k
      res.set('Cache-Control', 'no-cache').json({ tag: this.index.tag, ...this.progress, names, sprites: SPRITE_ITEM, wool: WOOL_RGB })
    })
    app.get(`${b}/mobs/model/:name.json`, (req, res) => {
      const name = String(req.params.name || '').replace(/[^a-z0-9_]/g, '')
      const m = this.model(name, { baby: req.query.baby === '1', alt: String(req.query.alt || '').replace(/[^a-z_]/g, '') })
      if (!m) return res.status(404).json({ error: 'no model' })
      res.set('Cache-Control', 'no-cache').json(m)
    })
    app.get(`${b}/mobs/tex/*`, (req, res) => {
      const rel = String(req.params[0] || '')
      if (!this.dir || !/^[A-Za-z0-9_\-/.]+\.png$/.test(rel) || rel.includes('..')) return res.status(404).end()
      const file = path.join(this.dir, 'textures', 'entity', rel)
      if (!fs.existsSync(file)) return res.status(404).end()
      res.set('Cache-Control', 'public, max-age=86400').type('png').sendFile(file, { dotfiles: 'allow' })
    })
  }
}

// --------------------------------------------------------------------------------------------------------------------
// A Mineflayer entity → what the page needs to know
// --------------------------------------------------------------------------------------------------------------------

/** A metadata value by its name in the game's data for this version (undefined when the data has no names). */
function meta (bot, e, key) {
  const keys = bot?.registry?.entitiesByName?.[e.name]?.metadataKeys
  if (!keys || !e.metadata) return undefined
  const i = keys.indexOf(key)
  return i < 0 ? undefined : e.metadata[i]
}

const round = (v, d = 3) => { const k = 10 ** d; return Math.round((Number(v) || 0) * k) / k }

/** The item name in a slot-like value (item entity stack, equipment), or null. */
function itemName (bot, it) {
  if (!it) return null
  if (typeof it.name === 'string' && it.name) return it.name
  const id = it.itemId ?? it.type ?? it.blockId
  const found = Number.isFinite(id) && id >= 0 ? bot?.registry?.items?.[id] : null
  return found?.name || null
}

/**
 * Everything the page draws an entity from. Pure: reads the entity, changes nothing.
 * { id, kind, name, pos, yaw, pitch, headYaw, width, height, username, uuid, baby, color, sheared, onFire, sneaking,
 *   invisible, item, count, equipment: [mainhand, offhand, feet, legs, chest, head], variant, size, label, block, onGround }
 */
function describeEntity (bot, e) {
  const name = canonical(e.name || (e.type === 'player' ? 'player' : e.type) || 'unknown')
  const kind = e.type === 'player' ? 'player' : kindOf(name)
  const p = e.position || { x: 0, y: 0, z: 0 }
  const out = {
    id: e.id,
    kind,
    name,
    pos: { x: round(p.x), y: round(p.y), z: round(p.z) },
    yaw: round(e.yaw, 4),
    pitch: round(e.pitch, 4),
    headYaw: round(Number.isFinite(e.headYaw) ? e.headYaw : e.yaw, 4),
    width: e.width || 0.6,
    height: e.height || 1.8
  }
  if (e.onGround !== undefined) out.onGround = Boolean(e.onGround)
  if (e.username) out.username = e.username
  if (e.uuid) out.uuid = e.uuid
  const safe = (fn) => { try { return fn() } catch { return undefined } }

  // Flags every entity has: index 0 in every version.
  const flags = Number(e.metadata?.[0])
  if (Number.isFinite(flags)) {
    if (flags & 0x01) out.onFire = true
    if (flags & 0x02) out.sneaking = true
    if (flags & 0x20) out.invisible = true
    if (flags & 0x40) out.glowing = true
    if (flags & 0x80) out.gliding = true
  }
  const pose = meta(bot, e, 'pose')
  if (pose === 5 || pose === 'crouching') out.sneaking = true
  if (pose === 2 || pose === 'sleeping') out.sleeping = true
  if (pose === 3 || pose === 'swimming') out.swimming = true

  const label = safe(() => {
    const raw = meta(bot, e, 'custom_name')
    if (!raw) return null
    if (typeof raw === 'string') { try { const j = JSON.parse(raw); return typeof j === 'string' ? j : (j.text || '') + (j.extra || []).map((x) => typeof x === 'string' ? x : x.text || '').join('') } catch { return raw } }
    const v = raw.value ?? raw
    if (typeof v === 'string') return v
    const text = (n) => !n ? '' : typeof n === 'string' ? n : (n.text?.value ?? n.text ?? n[''] ?? '') + ((n.extra?.value?.value ?? n.extra ?? [])).map(text).join('')
    return text(v)
  })
  if (label) out.label = String(label).slice(0, 48)

  if (kind === 'mob' || kind === 'player' || kind === 'armor_stand') {
    const baby = meta(bot, e, 'baby')
    if (baby === true || baby === 1) out.baby = true
    const eq = (e.equipment || []).map((it) => itemName(bot, it))
    if (eq.some(Boolean)) out.equipment = Array.from({ length: 6 }, (_, i) => eq[i] || null)
    const health = meta(bot, e, 'health')
    if (Number.isFinite(health)) out.health = round(health, 1)
  }
  if (name === 'sheep') {
    const wool = Number(meta(bot, e, 'wool'))
    if (Number.isFinite(wool)) { out.color = DYES[wool & 0x0f]; if (wool & 0x10) out.sheared = true }
  }
  if (name === 'slime' || name === 'magma_cube') { const s = Number(meta(bot, e, 'size')); if (s > 0) out.size = Math.min(s, 127) }
  if (name === 'creeper') { if (meta(bot, e, 'is_powered') === true) out.charged = true }
  for (const key of ['variant', 'type', 'color']) {
    if (out.variant !== undefined || name === 'sheep') break
    const v = meta(bot, e, key)
    if (typeof v === 'number' || typeof v === 'string') out.variant = name === 'horse' && typeof v === 'number' ? v & 0xff : typeof v === 'string' ? v.replace(/^minecraft:/, '') : v
  }
  if (kind === 'item') {
    const stack = safe(() => e.getDroppedItem?.()) || meta(bot, e, 'item')
    out.item = itemName(bot, stack) || null
    out.count = Number(stack?.count ?? stack?.itemCount) || 1
  }
  if (kind === 'projectile' && SPRITE_ITEM[name]) out.item = SPRITE_ITEM[name]
  if (kind === 'frame') { const it = meta(bot, e, 'item'); const n = itemName(bot, it); if (n) out.item = n; const r = Number(meta(bot, e, 'rotation')); if (Number.isFinite(r)) out.spin = r }
  if (kind === 'falling_block' || kind === 'tnt') {
    const state = Number(e.objectData)
    const block = safe(() => bot.registry.blocksByStateId?.[state] || bot.registry.blocks?.[state])
    out.block = kind === 'tnt' ? 'tnt' : block?.name || 'sand'
    if (kind === 'tnt') { const fuse = Number(meta(bot, e, 'fuse')); if (Number.isFinite(fuse)) out.fuse = fuse }
  }
  if (kind === 'orb') out.count = Number(e.count) || 1
  return out
}

module.exports = { MobAssets, describeEntity, kindOf, canonical, drawnAs, normalise, inherit, geometriesIn, boxFaces, parseLoose, decodeTga, encodePng, tgaToPngs, buildIndex, loadIndex, viewerModel, repose, BUILTIN, SPECIAL, SPRITE_ITEM, NOTHING, PICK, POSE, DYES, WOOL_RGB, TAG }

if (require.main === module) {
  const at = process.argv.indexOf('--index')
  if (at < 0 || !process.argv[at + 1]) { console.log('usage: node viewassets.js --index <path to the samples\' resource_pack>'); process.exit(1) }
  const index = buildIndex(process.argv[at + 1])
  const { missing, ...keep } = index
  fs.writeFileSync(INDEX_FILE, JSON.stringify(keep) + '\n')
  console.log(`${Object.keys(keep.mobs).length} creatures, ${Object.keys(keep.geometries).length} shapes → ${INDEX_FILE}`)
  console.log(`no sample model: ${missing.join(' ') || '(none)'}`)
}
