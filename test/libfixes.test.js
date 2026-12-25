'use strict'
/** What libfixes.js repairs in the client library: tool speeds, sounds, enchantments, getting off, boats, quick blocks. */
const assert = require('assert')
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
const fixes = require('../libfixes')

let n = 0
const test = (name, fn) => { fn(); n++; console.log('ok', name) }

test('ores and obsidian are dug at pickaxe speed on every version', () => {
  for (const [v, slow] of [['1.16.5', false], ['1.20.4', false], ['1.21.4', true], ['26.1', true]]) {
    const r = require('prismarine-registry')(v)
    const Block = require('prismarine-block')(r)
    const time = (block, tool) => new Block(r.blocksByName[block].id, 0, 0).digTime(r.itemsByName[tool].id, false, false, false, [], {})
    const before = time('iron_ore', 'stone_pickaxe')
    fixes.repairRegistry(r)
    assert.strictEqual(before > 4000, slow, `${v} before: ${before}`)
    assert.strictEqual(time('iron_ore', 'stone_pickaxe'), 1150, v)
    assert.strictEqual(time('diamond_ore', 'iron_pickaxe'), 750, v)
    assert.strictEqual(time('obsidian', 'diamond_pickaxe'), 9400, v)
    assert(time('dirt', 'stone_pickaxe') === time('dirt', 'iron_pickaxe'), 'a pickaxe is no shovel')
  }
})

test('the sound list starts at 0, like the game\'s, and is moved only once', () => {
  const r = require('prismarine-registry')('26.1')
  const was = r.sounds[1].name
  fixes.repairRegistry(r); fixes.repairRegistry(r)
  assert.strictEqual(r.sounds[0].name, was)
  const step = Object.values(r.sounds).find((s) => s.name === 'block.stone.step')
  assert.strictEqual(r.sounds[step.id].name, 'block.stone.step')
  assert.strictEqual(r.sounds[step.id - 1].name, 'block.stone_pressure_plate.click_on', 'what it used to hear instead')
  const old = require('prismarine-registry')('1.16.5')
  const first = old.sounds[0].name
  assert.strictEqual(fixes.repairRegistry(old).sounds[0].name, first, 'a list that is right stays')
})

test('enchantments read the same on old and new versions', () => {
  const r = require('prismarine-registry')('26.1')
  assert.deepStrictEqual(fixes.enchantsOf(r, { enchantments: [{ id: 8, level: 4 }, { id: 40, level: 3 }] }), [{ name: 'efficiency', lvl: 4 }, { name: 'unbreaking', lvl: 3 }])
  assert.deepStrictEqual(fixes.enchantsOf(r, null), [])
  const Item = fixes.repairItem(require('prismarine-item')(r), r)
  const pick = new Item(r.itemsByName.iron_pickaxe.id, 1)
  assert.deepStrictEqual(pick.enchants, [])
  pick.componentMap.set('enchantments', { type: 'enchantments', data: { enchantments: [{ id: 8, level: 4 }] } })
  assert.deepStrictEqual(pick.enchants, [{ name: 'efficiency', lvl: 4 }])
  const Block = require('prismarine-block')(fixes.repairRegistry(r))
  const ore = new Block(r.blocksByName.iron_ore.id, 0, 0)
  assert(ore.digTime(pick.type, false, false, false, pick.enchants, {}) < 300, 'and digging with one works, faster')
  const book = new Item(r.itemsByName.enchanted_book.id, 1)
  book.componentMap.set('stored_enchantments', { data: { enchantments: [{ id: 23, level: 1 }] } })
  assert.deepStrictEqual(book.enchants, [{ name: 'mending', lvl: 1 }])
})

test('the fastest tool counts its enchantments', () => {
  const r = fixes.repairRegistry(require('prismarine-registry')('26.1'))
  const Block = require('prismarine-block')(r)
  const tool = (name, enchants = []) => ({ name, type: r.itemsByName[name].id, enchants })
  const bot = { inventory: { items: () => [tool('iron_shovel'), tool('diamond_pickaxe'), tool('iron_pickaxe', [{ name: 'efficiency', lvl: 5 }])] }, entity: { effects: {} } }
  assert.strictEqual(fixes.bestTool(bot, new Block(r.blocksByName.stone.id, 0, 0)).name, 'iron_pickaxe')
  assert.strictEqual(fixes.bestTool(bot, new Block(r.blocksByName.dirt.id, 0, 0)).name, 'iron_shovel')
})

test('getting off a boat is noticed', () => {
  const me = { id: 1 }; const friend = { id: 2 }
  const boat = { id: 9, name: 'oak_boat', passengers: [me, friend] }
  me.vehicle = boat; friend.vehicle = boat
  const bot = Object.assign(new EventEmitter(), { _client: new EventEmitter(), entity: me, entities: { 1: me, 2: friend, 9: boat }, vehicle: boat })
  fixes.watchPassengers(bot)
  let off = null
  bot.on('dismount', (v) => { off = v })
  bot._client.emit('set_passengers', { entityId: 9, passengers: [1] })
  assert(bot.vehicle === boat && friend.vehicle === null && boat.passengers.length === 1, 'the friend got off, it did not')
  bot._client.emit('set_passengers', { entityId: 9, passengers: [] })
  assert(bot.vehicle === null && me.vehicle === null && off === boat)
})

test('a boat is something to stand on', () => {
  const ground = { getBlock: (p) => ({ position: p.floored(), shapes: p.y < 0 ? [[0, 0, 0, 1, 1, 1]] : [] }) }
  const world = fixes.withHulls(ground, [{ position: new Vec3(0.9, 0, 0.5) }])
  const box = world.getBlock(new Vec3(0, 0, 0)).shapes[0]
  assert.deepStrictEqual(box.map((v) => Math.round(v * 10000) / 10000), [0.2125, 0, 0, 1, 0.5625, 1])
  assert.strictEqual(world.getBlock(new Vec3(1, 0, 0)).shapes.length, 1, 'it reaches into the next cell')
  assert.strictEqual(world.getBlock(new Vec3(3, 0, 0)).shapes.length, 0)
  assert.strictEqual(world.getBlock(new Vec3(0, -1, 0)).shapes.length, 1, 'the ground stays as it is')
})

test('a quick block says what a whole one says', () => {
  const r = require('prismarine-registry')('1.21.4')
  const Block = require('prismarine-block')(r)
  const Plain = require('prismarine-chunk')(r)
  const plain = new Plain({ minY: -64, worldHeight: 384 })
  const names = ['stone', 'oak_log', 'water', 'oak_door', 'chest', 'air', 'oak_sign', 'snow', 'oak_stairs', 'wheat']
  const spots = []
  for (let i = 0; i < 200; i++) {
    const def = r.blocksByName[names[i % names.length]]
    const p = new Vec3((i * 7) % 16, -60 + (i % 40), (i * 3) % 16)
    plain.setBlockStateId(p, def.minStateId + (i % (def.maxStateId - def.minStateId + 1)))
    plain.setBlockLight(p, i % 16); plain.setSkyLight(p, (i * 5) % 16); plain.setBiome(p, i % 30)
    spots.push(p)
  }
  const slow = spots.map((p) => plain.getBlock(p))
  fixes.quickBlocks(Plain, Block)
  for (const [i, p] of spots.entries()) {
    const a = slow[i]; const b = plain.getBlock(p)
    for (const k of ['type', 'name', 'stateId', 'metadata', 'hardness', 'boundingBox', 'diggable', 'material', 'light', 'skyLight', 'transparent', 'isWaterlogged']) assert.deepStrictEqual(b[k], a[k], `${a.name}.${k}`)
    assert.deepStrictEqual(b.shapes, a.shapes); assert.deepStrictEqual(b.getProperties(), a.getProperties())
    assert.strictEqual(b.biome.id, a.biome.id); assert.strictEqual(b.biome.name, a.biome.name)
    assert.strictEqual(b.digTime(null, false, false, false, [], {}), a.digTime(null, false, false, false, [], {}))
  }
  const one = plain.getBlock(spots[0]); const two = plain.getBlock(spots[0])
  one.safe = true; one.light = 3
  assert(two.safe === undefined && two.light === slow[0].light, 'what one caller writes on it stays with that one')
})

test('light lands where the server sent it, and pieces it leaves out are filled in', () => {
  const r = require('prismarine-registry')('1.21.4')
  const Chunk = require('prismarine-chunk')(r)
  const load = () => {
    // One piece of sky light (blocks 0 to 15 of a world from -64): light = x + z, packed two to a byte as on the wire.
    const bytes = Buffer.alloc(2048)
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) bytes[(y << 8 | z << 4 | x) >> 1] |= ((x + z) % 16) << ((x & 1) * 4)
    const c = new Chunk({ minY: -64, worldHeight: 384 })
    const bit = [[0, 1 << 5]] // the piece below the world counts as the first
    c.loadParsedLight([bytes], [], bit, [[0, 0]], [[0, 0]], [[0, 0]])
    return c
  }
  const wrong = load()
  fixes.trueLight(Chunk)
  const right = load()
  const at = (c, x, y, z) => c.getSkyLight(new Vec3(x, y, z))
  for (const [x, y, z] of [[0, 0, 0], [3, 7, 2], [15, 15, 0], [8, 4, 15]]) assert.strictEqual(at(right, x, y, z), (x + z) % 16, `${x},${y},${z}`)
  assert.strictEqual(at(wrong, 0, 3, 0), 14, 'as the library has it: back to front')
  assert.strictEqual(at(right, 5, -20, 3), at(right, 5, 0, 3), 'a piece left out takes the light from the one above')
  assert.strictEqual(at(right, 5, 200, 3), 15, 'open sky above everything')
  const nether = new Chunk({ minY: -64, worldHeight: 384 })
  nether.loadParsedLight([], [], [[0, 0]], [[0, 0]], [[0, 0]], [[0, 0]])
  assert.strictEqual(at(nether, 1, 1, 1), 0, 'no sky light at all: none')
})

test('a body against a wall stays outside it, also where the sum of its edge comes out a hair over', () => {
  const file = require.resolve('prismarine-physics/lib/aabb')
  delete require.cache[file]
  const Box = require('prismarine-physics/lib/aabb') // a copy of its own: as the library has it, then repaired
  const wall = new Box(-90, 75, -2, -89, 76, -1)
  const body = (x, y, z) => new Box(-0.3, 0, -0.3, 0.3, 1.8, 0.3).offset(x, y, z)
  assert(-2.3 + 0.3 > -2, 'the sum that is a hair over')
  assert.strictEqual(wall.computeOffsetZ(body(-89.7, 75.42, -2.3), 0.016), 0.016, 'as the library has it: into the wall')
  fixes.touchingWalls(Box)
  assert(Math.abs(wall.computeOffsetZ(body(-89.7, 75.42, -2.3), 0.016)) < 1e-9, 'stopped at the wall')
  assert.strictEqual(wall.computeOffsetZ(body(-89.7, 75.42, -2.5), 0.016), 0.016, 'free to go up to it')
  assert(Math.abs(wall.computeOffsetZ(body(-89.7, 75.42, -2.5), 0.5) - 0.2) < 1e-9, 'and no further')
  assert.strictEqual(wall.computeOffsetZ(body(-89.7, 76, -2.3), 0.1), 0.1, 'over it once it is up there')
  assert.strictEqual(wall.computeOffsetY(body(-89.7, 76.2, -2.3), -0.5), -0.5, 'and the seam of a wall holds nobody up')
  assert(Math.abs(wall.computeOffsetY(body(-89.7, 76.2, -2.2), -0.5) + 0.2) < 1e-9, 'where it does stand on it, it lands')
})

console.log(`${n} passed`)
