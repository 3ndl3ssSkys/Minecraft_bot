'use strict'

/**
 * The viewer's creatures (viewassets.js): names, kinds, the index of Mojang's sample files, the model form the page
 * builds from, the picture conversion, and what happens with no internet.
 */

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { MobAssets, describeEntity, kindOf, canonical, drawnAs, parseLoose, decodeTga, encodePng, loadIndex, normalise } = require('../viewassets')

console.log('== names and kinds ==')
assert.equal(canonical('PigZombie'), 'zombified_piglin')
assert.equal(canonical('zombie'), 'zombie')
assert.equal(canonical('EnderDragon'), 'ender_dragon')
assert.equal(kindOf('player'), 'player')
assert.equal(kindOf('oak_boat'), 'vehicle')
assert.equal(kindOf('chest_minecart'), 'vehicle')
assert.equal(kindOf('arrow'), 'projectile')
assert.equal(kindOf('marker'), 'none')
assert.equal(kindOf('zombie'), 'mob')
console.log('ok')

console.log('== every creature of the game has something better than a box ==')
for (const version of ['1.16.5', '1.21.4', '26.1']) {
  const reg = require('prismarine-registry')(version)
  const boxed = Object.keys(reg.entitiesByName).filter((n) => drawnAs(n) === 'box')
  assert.deepEqual(boxed, [], `${version}: drawn as plain boxes: ${boxed.join(', ')}`)
}
const index = loadIndex()
assert.ok(Object.keys(index.mobs).length >= 80, 'the index lists the creatures')
for (const n of ['zombie', 'skeleton', 'creeper', 'cow', 'villager', 'warden', 'happy_ghast', 'copper_golem']) assert.ok(index.mobs[n], `${n} is in the index`)
console.log('ok')

console.log('== loose JSON, pictures ==')
assert.deepEqual(parseLoose('{ // a comment\n "a": [1, 2,], /* more */ "b": "x // not a comment", }'), { a: [1, 2], b: 'x // not a comment' })
{
  // A 2x2 uncompressed 32-bit TGA, bottom row first (BGRA).
  const head = Buffer.alloc(18); head[2] = 2; head.writeUInt16LE(2, 12); head.writeUInt16LE(2, 14); head[16] = 32
  const px = Buffer.from([0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 255, 255, 128])
  const img = decodeTga(Buffer.concat([head, px]))
  assert.equal(img.w, 2); assert.equal(img.h, 2)
  assert.deepEqual([...img.px.slice(0, 4)], [0, 0, 255, 255], 'the top row is the file\'s last (blue)')
  assert.deepEqual([...img.px.slice(8, 12)], [255, 0, 0, 255], 'the bottom row is its first (red)')
  const png = encodePng(img)
  assert.equal(png.slice(1, 4).toString(), 'PNG')
  assert.equal(decodeTga(Buffer.alloc(4)), null)
}
console.log('ok')

console.log('== a model in the page\'s form ==')
{
  const shape = normalise({ description: { texture_width: 64, texture_height: 32 }, bones: [{ name: 'body', pivot: [0, 24, 0], cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16] }] }, { name: 'head', parent: 'body', pivot: [0, 24, 0], cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }] }] })
  assert.ok(shape && Array.isArray(shape.bones) && shape.bones.length === 2, 'two bones')
  const head = shape.bones.find((b) => b.name === 'head')
  assert.equal(head.parent, 'body')
  assert.ok(head.cubes.length === 1)
}
console.log('ok')

console.log('== no internet: the models it ships with, and no crash ==')
;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobs-'))
  let asked = 0
  const offline = new MobAssets({ dir, fetch: async () => { asked++; throw new Error('offline') } })
  assert.equal(offline.ready, false)
  const p = await offline.ensure()
  assert.ok(asked > 0 && asked <= 60 && asked < offline.files.length, `gives up after a few failures (${asked} requests for ${offline.files.length} files)`)
  assert.equal(p.ready, false)
  const zombie = offline.model('zombie')
  assert.ok(zombie && zombie.source === 'viewer' && zombie.parts[0].bones.length, 'a zombie from the older models meanwhile')
  assert.ok(offline.model('oak_boat'), 'boats are built in')

  // With the files there: fetched once, kept, not fetched again.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mobs-'))
  const small = { tag: 'test', geometries: { 'geometry.cow': ['models/entity/cow.geo.json'] }, mobs: { cow: { g: 'geometry.cow', t: 'cow/cow.png' } } }
  const geo = JSON.stringify({ 'minecraft:geometry': [{ description: { identifier: 'geometry.cow', texture_width: 64, texture_height: 32 }, bones: [{ name: 'body', pivot: [0, 19, 2], cubes: [{ origin: [-6, 11, -5], size: [12, 18, 10], uv: [18, 4] }] }] }] })
  const onePx = encodePng({ w: 1, h: 1, px: Buffer.from([1, 2, 3, 255]) })
  let got = 0
  const fetcher = async (url) => { got++; const body = /\.json$/.test(url) ? Buffer.from(geo) : onePx; return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length), text: async () => body.toString() } }
  const a = new MobAssets({ dir: dir2, index: small, fetch: fetcher })
  const done = await a.ensure()
  assert.equal(done.ready, true, JSON.stringify(done))
  const first = got
  const cow = a.model('cow')
  assert.ok(cow && cow.parts[0].bones.some((b) => b.name === 'body'), `the cow from the fetched files (${JSON.stringify(cow).slice(0, 200)})`)
  assert.ok(/^mobs\/tex\/cow\/cow\.png$/.test(cow.parts[0].texture), cow.parts[0].texture)
  const b = new MobAssets({ dir: dir2, index: small, fetch: fetcher })
  assert.equal(b.ready, true, 'found on disk the next time')
  await b.ensure()
  assert.equal(got, first, 'and nothing is fetched twice')

  console.log('ok')
  console.log('== an entity as the page wants it ==')
  const reg = require('prismarine-registry')('1.21.4')
  const { Vec3 } = require('vec3')
  const bot = { registry: reg, version: '1.21.4', entity: { id: 1 }, players: {}, supportFeature: () => false }
  const d = describeEntity(bot, { id: 7, name: 'zombie', type: 'hostile', position: new Vec3(1, 64, 2), yaw: 1, pitch: 0, width: 0.6, height: 1.95, metadata: [], equipment: [] })
  assert.equal(d.id, 7); assert.equal(d.name, 'zombie'); assert.equal(d.kind, 'mob')
  assert.deepEqual([d.pos.x, d.pos.y, d.pos.z], [1, 64, 2])
  const pl = describeEntity(bot, { id: 8, name: 'player', type: 'player', username: 'Someone', position: new Vec3(0, 64, 0), yaw: 0, pitch: 0, width: 0.6, height: 1.8, metadata: [], equipment: [] })
  assert.equal(pl.kind, 'player'); assert.equal(pl.username, 'Someone')
  console.log('ok')
  console.log('\nAll viewer creature checks passed')
})().catch((err) => { console.error(err); process.exit(1) })
