'use strict'
// Run with: npm test   (or node test/viewmodels.test.js)
// Covers: the repairs for the viewer's mob models — stretched zombies and sheep, invisible villagers and horses, new mobs
const path = require('path')
const assert = require('assert')
const vm = require('vm')
const m = require(path.join(__dirname, '..', 'viewmodels.js'))

// --- what needs fixing, from a model list and the real texture sizes ---
const list = {
  zombie: { textures: { default: 'textures/entity/zombie/zombie' }, geometry: { default: { texturewidth: 64, textureheight: 32, bones: [] } } },
  skeleton: { textures: { default: 'textures/entity/skeleton/skeleton' }, geometry: { default: { texturewidth: 64, textureheight: 32, bones: [] } } },
  sheep: { textures: { default: 'textures/entity/sheep/sheep_fur', sheared: 'textures/entity/sheep/sheep' }, geometry: { default: { bones: [] }, sheared: { bones: [] } } },
  horse: { textures: { base_brown: 'textures/entity/horse/horse_brown', base_white: 'textures/entity/horse/horse_white' }, geometry: { default: { texturewidth: 128, textureheight: 128, bones: [] } } },
  villager: { textures: { farmer: 'textures/entity/villager/profession/farmer' }, geometry: { default: { bones: [] } } },
  bobber: { textures: { default: 'textures/entity/fishing_hook' }, geometry: { default: { texturewidth: 24, textureheight: 3, bones: [] } } },
  ghost: { textures: { a: 'textures/entity/none' }, geometry: { default: { bones: [] } } }
}
const sizes = {
  'textures/entity/zombie/zombie': [64, 64],
  'textures/entity/skeleton/skeleton': [64, 32],
  'textures/entity/sheep/sheep_fur': [64, 32],
  'textures/entity/sheep/sheep': [64, 32],
  'textures/entity/horse/horse_brown': [64, 64],
  'textures/entity/horse/horse_white': [64, 64],
  'textures/entity/villager/profession/farmer': [64, 64],
  'textures/entity/villager/villager': [64, 64],
  'textures/entity/fishing_hook': [8, 8]
}
const fixes = m.plan(list, (t) => sizes[t] || null)
const by = Object.fromEntries(fixes.map((f) => [f.name, f]))
assert.deepEqual(by.zombie.sizes, [{ key: 'default', width: 64, height: 64 }], 'the zombie is drawn for a 64x64 picture')
assert.ok(!by.skeleton, 'the skeleton was right already')
assert.deepEqual(by.sheep.sizes.map((s) => [s.key, s.height]), [['default', 32], ['sheared', 32]], 'the sheep is drawn for a 64x32 picture')
assert.equal(by.horse.texture, 'textures/entity/horse/horse_brown', 'a horse gets its first colour')
assert.equal(by.horse.sizes.length, 0, 'same shape of picture: no size change')
assert.equal(by.villager.texture, 'textures/entity/villager/villager', 'a villager gets the plain villager, not a job overlay')
assert.ok(!by.bobber, 'odd shapes are left alone')
assert.ok(!by.ghost, 'no texture file: nothing to fix')

// --- writing the fixes into the page's script ---
const src = 'var x={"zombie":{"identifier":"minecraft:zombie","textures":{"default":"textures/entity/zombie/zombie"},"geometry":{"default":{"visible_bounds_width":2,"texturewidth":64,"textureheight":32,"bones":[{"name":"a{b"}]}}},' +
  '"sheep":{"identifier":"minecraft:sheep","textures":{"default":"t/fur","sheared":"t/sheep"},"geometry":{"default":{"bones":[]},"sheared":{"bones":[]}}},' +
  '"horse":{"identifier":"minecraft:horse","textures":{"base_brown":"textures/entity/horse/horse_brown"},"geometry":{"default":{"texturewidth":128,"textureheight":128,"bones":[]}}}};'
const r = m.patchBundle(src, [...fixes.filter((f) => ['zombie', 'sheep', 'horse'].includes(f.name)), { name: 'nobody', sizes: [], texture: 'x' }])
assert.deepEqual(r.done, ['zombie', 'sheep', 'horse'])
assert.deepEqual(r.missed, ['nobody'], 'an entry that isn\'t there is skipped')
const ctx = {}
vm.runInNewContext(r.text.replace('var x=', 'this.x='), ctx)
assert.equal(ctx.x.zombie.geometry.default.textureheight, 64)
assert.equal(ctx.x.zombie.geometry.default.bones[0].name, 'a{b', 'braces inside strings don\'t confuse it')
assert.deepEqual([ctx.x.sheep.geometry.default.textureheight, ctx.x.sheep.geometry.sheared.textureheight], [32, 32])
assert.equal(ctx.x.sheep.geometry.default.texturewidth, 64)
assert.equal(ctx.x.horse.textures.default, 'textures/entity/horse/horse_brown')
assert.equal(ctx.x.horse.geometry.default.textureheight, 128, 'the horse\'s size is untouched')
// the same entry twice in the script: not touched (which one is the list?)
assert.deepEqual(m.patchBundle(src + src, [by.zombie]).missed, ['zombie'])

// --- which model a creature is shown with ---
const fixed = new Set(['horse', 'villager'])
assert.equal(m.viewName(list, 'zombie', fixed), 'zombie')
assert.equal(m.viewName(list, 'horse', fixed), 'horse', 'drawable once its texture is written in')
assert.equal(m.viewName(list, 'horse', new Set()), undefined, 'still empty: a box of its size beats nothing at all')
assert.equal(m.viewName(list, 'bogged', fixed), 'skeleton', 'a newer mob borrows a relative\'s model')
assert.equal(m.viewName(list, 'warden', fixed), undefined, 'no model, no relative: a box')
assert.equal(m.viewName(list, undefined, fixed), undefined)

// --- against the installed viewer, when it is there ---
let installed = false
try { require.resolve('prismarine-viewer/package.json'); installed = true } catch { /* optional package */ }
if (installed) {
  const real = m.load()
  for (const n of ['zombie', 'husk', 'sheep', 'villager', 'zombie_villager', 'horse', 'cat']) assert.ok(real.done.includes(n), `${n} repaired in the installed viewer`)
  assert.deepEqual(real.missed, [], 'every planned fix found its place in the page script')
  assert.doesNotThrow(() => new vm.Script(real.script), 'the repaired script still parses')
  assert.equal(real.nameFor('skeleton'), 'skeleton')
  assert.equal(real.nameFor('bogged'), 'skeleton')
  assert.equal(real.nameFor('warden'), undefined)
  console.log(`  installed viewer: ${real.done.length} models repaired`)
} else console.log('  (prismarine-viewer not installed: skipped the check against it)')

console.log('All viewer model checks passed')
