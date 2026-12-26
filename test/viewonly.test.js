'use strict'

/** The view-only page (viewer.watch): what someone without the key can and can't reach, and that it doesn't give away where the bot is. */

const assert = require('node:assert/strict')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
const { Vec3 } = require('vec3')

let BotViewer
try { require('prismarine-viewer/package.json'); BotViewer = require('../viewer').BotViewer } catch { console.log('prismarine-viewer is not installed: view-only checks skipped'); process.exit(0) }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botwatch-'))
const port = 20000 + (process.pid % 20000)
const quiet = { info: () => {}, warn: () => {}, mind: () => {}, chat: () => {}, debug: () => {} }
const bot = {
  entity: { id: 7, position: new Vec3(12345.5, 64, -6789.5), yaw: 0, pitch: 0, velocity: { x: 0, z: 0 } }, username: 'Wanderer', version: '1.21.4', health: 18, food: 15, quickBarSlot: 2, players: { Wanderer: {}, SecretFriend: {} },
  inventory: { slots: Object.assign(Array(46).fill(null), { 36: { name: 'stone_sword', count: 1 } }) }, game: { dimension: 'overworld', gameMode: 'survival' }, entities: {}, time: {}, experience: { level: 3, progress: 0.5 },
  blockAt: () => ({ name: 'air', skyLight: 15, light: 0 }), blockAtCursor: () => ({ position: new Vec3(12346, 64, -6790), shapes: [] }), getEquipmentDestSlot: () => 5, on: () => {}, removeListener: () => {}
}
const agent = { bot, log: quiet, config: { viewer: { host: '127.0.0.1', port, password: 'k3y', watch: false, viewDistance: 4, fov: 70 }, learning: { file: path.join(dir, 'brain.json') }, behavior: { owners: [] } }, voice: { settings: () => ({}) }, memory: { goal: 'a secret plan' } }
const v = new BotViewer(agent)

const get = (p, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json' } }, (res) => {
    let body = ''
    const done = () => { resolve({ status: res.statusCode, body }); req.destroy() }
    res.on('data', (c) => { body += c; if (/event-stream/.test(res.headers['content-type'] || '')) done() })
    res.on('end', done)
  })
  req.on('error', reject)
  req.end(method === 'POST' ? '{}' : undefined)
})

async function main () {
  assert.ok(v.start())
  await new Promise((resolve) => v.server.on('listening', resolve))
  const locked = ['/', '/state', '/events', '/voice', '/voice/settings']
  const posts = ['/send', '/control', '/point', '/voice/heard', '/watch/state']

  // Off (the default): nothing without the key, the light feed included (it says which block is looked at).
  for (const p of [...locked, '/watch', '/watch/state', '/view/env', '/icons?names=stone']) assert.equal((await get(p)).status, 401, `${p} needs the key`)
  for (const p of posts) assert.equal((await get(p, 'POST')).status, 401, p)
  assert.equal((await get('/hud.js')).status, 200, 'plain scripts are open')
  assert.equal((await get('/state?key=k3y')).status, 200)
  assert.equal((await get('/watch?key=k3y')).status, 404, 'switched off is off')

  // On: only looking.
  v.setWatch(true)
  assert.match((await get('/watch')).body, /hudbar/)
  for (const p of locked) assert.equal((await get(p)).status, 401, `${p} still needs the key`)
  for (const p of posts) assert.equal((await get(p, 'POST')).status, 401, `${p} still needs the key`)
  const state = await get('/watch/state')
  assert.deepEqual(Object.keys(JSON.parse(state.body)).sort(), ['botId', 'food', 'fov', 'gameMode', 'hardcore', 'health', 'hotbar', 'name', 'online', 'selected', 'xp', 'xpProgress'])
  assert.ok(!/secret|12345|6789|position/i.test(state.body), state.body)
  const env = await get('/view/env')
  assert.equal(env.status, 200)
  assert.ok(!/12346|6790/.test(env.body), 'the block it looks at is moved')
  const look = JSON.parse(env.body.replace(/^data: /, '')).look
  assert.deepEqual([look.x, look.y, look.z], [12346 - 12336, 64, -6790 + 6800], 'by whole chunks')
  assert.match((await get('/view/env?key=k3y')).body, /12346/, 'with the key it is the real one')

  // Everything the page is sent over the socket.
  const sent = []
  const s = v.watchSocket({ on: () => {}, emit: (ev, d) => sent.push([ev, d]) })
  s.emit('position', { pos: bot.entity.position, yaw: 1 })
  s.emit('block', { x: 12340, y: 60, z: -6800, state: 1 })
  s.emit('column', { x: 771, z: -425, column: 'bytes', signs: [{ x: 12340, y: 60, z: -6800, front: ['hi'] }] })
  s.emit('unload', { x: 771, z: -425 })
  s.emit('entity', { id: 1, name: 'cow', pos: { x: 12350, y: 64, z: -6780 }, uuid: 'abc' })
  s.emit('entity', { id: 1, hurt: 5 })
  s.emit('primitive', { id: 'mark', start: { x: 12340, y: 60, z: -6800 } })
  assert.ok(!/123[0-9]{2}|67[0-9]{2}|68[0-9]{2}|771|425|uuid/.test(JSON.stringify(sent)), JSON.stringify(sent))
  assert.deepEqual(sent.map((x) => x[0]), ['position', 'block', 'column', 'unload', 'entity', 'entity'], 'its owner\'s marks stay between them')
  assert.deepEqual(sent[2][1], { x: 0, z: 0, column: 'bytes', signs: [{ x: 4, y: 60, z: 0, front: ['hi'] }] })
  assert.deepEqual(sent[1][1], { x: 4, y: 60, z: 0, state: 1 }, 'blocks and columns move together')
  assert.equal(bot.entity.position.x, 12345.5, 'the bot itself is not touched')

  v.setWatch(false)
  assert.equal((await get('/watch/state')).status, 401)
  v.stop()
  console.log('All view-only checks passed')
}
main().then(() => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(0) }, (err) => { console.error(err); process.exit(1) })
