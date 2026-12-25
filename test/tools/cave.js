'use strict'
/**
 * A cave to walk into, dug by command in solid stone under `me` (feet position): stairs, a tunnel with a corner, a
 * ladder shaft 7 deep, a tunnel with water in its floor (water: 'wade' | 'dive' | 'none'), a room; drop: true ends it
 * in a 4-block drop. put(x, y, z, name, state) places one block. Returns the points to walk through.
 */
async function digCave (me, put, { water = 'wade', drop = false } = {}) {
  const g = me.y - 1 // the grass
  const at = (x, y, z, name = 'air', state) => put(me.x + x, g + y, me.z + z, name, state)
  const hall = async (x, y, z, n = 'air') => { await at(x, y, z, n); await at(x, y + 1, z, n) }
  for (let i = 0; i < 5; i++) for (let h = 0; h < 3; h++) await at(2 + i, -i + h, 0) // stairs down, east
  for (let x = 7; x <= 12; x++) await hall(x, -4, 0)
  for (let z = 1; z <= 5; z++) await hall(12, -4, z) // a corner, south
  for (let y = -11; y <= -5; y++) await at(12, y, 6) // the shaft, 7 down
  await hall(12, -4, 6)
  for (let y = -11; y <= -4; y++) await at(12, y, 6, 'ladder', { facing: 'north' }) // hangs on the south wall
  for (let x = 11; x >= 1; x--) await hall(x, -11, 6) // back west
  if (water !== 'none') {
    for (let x = 8; x >= 5; x--) { await at(x, -12, 6, 'water', { level: 0 }); if (water === 'dive') { await at(x, -11, 6, 'water', { level: 0 }); await at(x, -10, 6, x === 8 || x === 5 ? 'air' : 'stone') } }
  }
  for (let x = 0; x >= -2; x--) for (let z = 5; z <= 7; z++) await hall(x, -11, z)
  const way = [[4, -1, 0], [12, -4, 3], [12, -11, 6], [3, -11, 6], [-1, -11, 6]]
  if (drop) { for (let y = -15; y <= -12; y++) await at(-2, y, 6); for (let x = -5; x <= -3; x++) await hall(x, -15, 6); way.push([-4, -15, 6]) }
  return way.map(([x, y, z]) => ({ x: me.x + x, y: g + y, z: me.z + z }))
}
module.exports = { digCave }
