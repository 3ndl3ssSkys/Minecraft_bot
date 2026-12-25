'use strict'
/**
 * Live scenario checks against a test server (drives the real Agent by hand).
 *
 *   node test/tools/harness.js <scenario> <config.json>
 *   scenarios: typing | sight | hearing | nametags | fall | startle | place | craft | flee | hide | scaffold | stations | camera | dig | mine | zoo | mind | cave
 *   (fall: LEVEL=mediocre|complicated|... picks the intelligence level)
 *   (flee: start test-player.js in mode `chase`; FLEE=old runs what retreat did before escape.js; POOL=ahead puts
 *    a lake in the way, POOL=in starts it in the middle of one)
 *   (hide: METHOD=burrow|box|wall|tree, default all four)
 *
 * Setup: start test/tools/test-server.js, then this harness, then
 * test/tools/test-player.js a few seconds later (flying-squid only shows
 * players who join after you). The config should point at the test server
 * and at any llm url (the brain loop is paused here). See test/tools/README.md.
 *
 * Where flying-squid doesn't send what a vanilla server sends (sneak and
 * invisibility metadata, block-break world events), the harness plays the
 * vanilla packet into the bot so the bot's own handling is exercised.
 */
const [which = 'sight', configPath] = process.argv.slice(2)
process.argv = [process.argv[0], process.argv[1], ...(configPath ? [configPath] : [])] // loadConfig reads the config path from argv
const { Agent, loadConfig } = require('../../index.js')
const { Vec3 } = require('vec3')
const quiet = { info: () => {}, warn: () => {}, error: console.error, debug: () => {}, mind: () => {}, chat: (m) => console.log('CHAT', m) }
const config = loadConfig(quiet)
config.busyWork.enabled = false
config.reactions.enabled = false
const agent = new Agent(config, quiet)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function showPlayers (label) {
  agent.senses.perceivedCache.at = 0
  const ents = agent.perception.nearbyEntities().filter((e) => e.kind === 'player')
  console.log(`${label}:`, ents.length ? JSON.stringify(ents.map(({ name, perceived, nameTag, note }) => ({ name, perceived, nameTag, note }))) : 'no players perceived')
}

async function waitForTester (bot) {
  for (let i = 0; i < 60 && !bot.players.Tester?.entity; i++) { await wait(500); if (i % 10 === 0) console.log('waiting for Tester; players:', Object.keys(bot.players).join(','), '| entity:', Boolean(bot.players.Tester?.entity)) }
  const t = bot.players.Tester?.entity
  if (!t) { console.log('Tester never appeared (start test-player.js after the harness)'); process.exit(1) }
  return t
}

/** A 3x3 dirt wall two blocks from the bot, towards `target`. */
async function buildWall (bot, target) {
  bot.chat(`/give ${bot.username} dirt 64`)
  await wait(1500)
  const me = bot.entity.position.floored()
  const dir = target.position.minus(bot.entity.position); dir.y = 0
  const n = dir.normalize()
  const step = Math.abs(n.x) > Math.abs(n.z) ? new Vec3(Math.sign(n.x), 0, 0) : new Vec3(0, 0, Math.sign(n.z))
  const side = new Vec3(step.z, 0, step.x)
  let placed = 0
  for (let h = 0; h < 3; h++) {
    for (const k of [-1, 0, 1]) {
      const p = me.plus(step.scaled(2)).plus(side.scaled(k)).offset(0, h, 0)
      if ((await agent.executor.execute('placeBlock', { blockType: 'dirt', x: p.x, y: p.y, z: p.z })).ok) placed++
    }
  }
  console.log(`wall: ${placed}/9 blocks`)
  return { me, step }
}

/** Puts blocks by command. flying-squid takes a number for the state, vanilla `[facing=north]`: `state` is an object. */
async function setBlock (bot, x, y, z, name, state = null) {
  const squid = /squid/i.test(String(bot.game.serverBrand)) || bot.registry.version['<']('1.17')
  let extra = ''
  if (state && !squid) extra = `[${Object.entries(state).map(([k, v]) => `${k}=${v}`).join(',')}]`
  if (state && squid) {
    let n = 0
    for (const s of bot.registry.blocksByName[name].states) {
      const i = state[s.name] === undefined ? (s.type === 'bool' ? 1 : 0) : s.values ? s.values.indexOf(String(state[s.name])) : s.type === 'bool' ? (state[s.name] ? 0 : 1) : Number(state[s.name])
      n = n * s.num_values + i
    }
    extra = ` ${n}`
  }
  bot.chat(`/setblock ${x} ${y} ${z} ${name}${extra}`)
  await wait(55)
}

/** A second player in this process that walks after the bot, a second behind (no digging, no building). */
async function joinFollower (bot) {
  const mineflayer = require('mineflayer')
  const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
  const f = mineflayer.createBot({ host: config.server.host, port: config.server.port, username: 'Follower', version: config.server.version, auth: 'offline' })
  f.on('error', (e) => console.log('Follower:', e.message))
  await new Promise((r) => f.once('spawn', r))
  await wait(1500)
  f.loadPlugin(pathfinder)
  const m = new Movements(f); m.canDig = false; m.scafoldingBlocks = []; m.allow1by1towers = false
  f.pathfinder.setMovements(m)
  const p = bot.entity.position
  bot.chat(`/tp Follower ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`)
  await wait(1500)
  const trail = []
  setInterval(() => {
    trail.push(bot.entity.position.clone())
    const to = trail.length > 5 ? trail.shift() : trail[0]
    if (f.entity.position.distanceTo(bot.entity.position) > 3) f.pathfinder.setGoal(new goals.GoalNear(to.x, to.y, to.z, 1))
  }, 400)
  console.log('Follower joined at', f.entity.position.toString(), '| seen by the bot:', Boolean(bot.players.Follower?.entity))
  return f
}

/** The cave of cave.js under the bot. */
async function buildCave (bot, opts) {
  const start = bot.entity.position.floored()
  const way = await require('./cave').digCave(start, (x, y, z, name, state) => setBlock(bot, x, y, z, name, state), opts)
  await wait(1200)
  return { start, way: way.map((p) => new Vec3(p.x, p.y, p.z)) }
}

const scenarios = {
  // Into a cave and out again the way it knows: stairs, a ladder, water, a drop (WATER=, DROP=1), then leading a second
  // player out of it (LEAD=1: a "Follower" joins from this process and walks after it). Server with "stone".
  async cave (bot) {
    const { start, way } = await buildCave(bot, { water: process.env.WATER || 'wade', drop: process.env.DROP === '1' })
    if (process.env.FROM) { const p = way[Number(process.env.FROM)]; bot.chat(`/tp ${bot.username} ${p.x} ${p.y} ${p.z}`); await wait(1500); way.splice(0, Number(process.env.FROM) + 1) }
    if (process.env.BLOCKS) { bot.chat(`/give ${bot.username} cobblestone ${process.env.BLOCKS}`); await wait(500) }
    if (process.env.PICK) { bot.chat(`/give ${bot.username} iron_pickaxe 1`); await wait(500) }
    const at = () => bot.entity.position.toString().replace(/(\.\d\d)\d+/g, '$1')
    let dug = 0; let placed = 0
    const wrap = (k, f) => { const o = bot[k].bind(bot); bot[k] = (...a) => { f(); return o(...a) } }
    wrap('dig', () => dug++); wrap('_genericPlace', () => placed++)
    const move = async (label, name, args) => {
      const t = Date.now(); dug = 0; placed = 0; let top = 0; let last = bot.entity.position.clone(); let len = 0
      const tick = () => { const p = bot.entity.position; len += p.distanceTo(last); last = p.clone(); top = Math.max(top, 20 - (bot.oxygenLevel ?? 20)) }
      bot.on('physicsTick', tick)
      const r = await agent.executor.execute(name, args)
      bot.removeListener('physicsTick', tick)
      console.log(`${label}: ${r.ok ? 'ok' : `[${r.code}]`} ${r.message} | ${((Date.now() - t) / 1000).toFixed(1)} s, ${len.toFixed(0)} blocks walked, dug ${dug}, placed ${placed}, now at ${at()}`)
      return r
    }
    if (process.env.CTRACE) { // every n ticks: where it is, what it presses, what the route says
      let n = 0; let path = []
      bot.on('path_update', (r) => { path = r.path; console.log(`   path ${r.status}: ${r.path.slice(0, 14).map((q) => `${q.x},${q.y},${q.z}${q.toBreak?.length ? 'b' : ''}${q.toPlace?.length ? 'p' : ''}`).join(' ')}`) })
      bot.on('path_reset', (why) => console.log('   reset', why))
      bot.on('physicsTick', () => { if (n++ % Number(process.env.CTRACE)) return; const e = bot.entity; const k = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'].filter((c) => bot.getControlState(c)).map((c) => ({ sprint: 'S', sneak: 'c' })[c] || c[0]).join(''); console.log(`   ${at()} v ${e.velocity.x.toFixed(2)} ${e.velocity.y.toFixed(2)} ${e.velocity.z.toFixed(2)} keys ${k} yaw ${(e.yaw * 57.3).toFixed(0)} pitch ${(e.pitch * 57.3).toFixed(0)} ${e.isInWater ? 'water ' : ''}${e.onGround ? 'ground ' : ''}next ${path[0] ? `${path[0].x},${path[0].y},${path[0].z}` : '-'} ${e.isCollidedHorizontally ? 'pushing ' : ''}${bot._climb?.doing || ''}${bot._swim?.state?.ducking ? 'ducking' : ''}`) })
    }
    console.log('start', at(), '| entrance and way:', way.map(String).join(' '))
    for (const p of way) { const r = await move('in', 'moveToBlock', { x: p.x, y: p.y, z: p.z, range: 1 }); if (!r.ok) break }
    console.log(`trail: ${agent.places.trail.size} points`)
    let follower = null
    if (process.env.LEAD === '1') follower = await joinFollower(bot)
    if (follower) await move('lead', 'guidePlayer', { playerName: 'Follower', place: 'surface' })
    else await move('out', 'goBackTo', { place: process.env.PLACE || 'surface' })
    if (follower) console.log('Follower is at', follower.entity.position.toString(), `${follower.entity.position.distanceTo(bot.entity.position).toFixed(1)} blocks from it`)
    console.log(`from where it began: ${bot.entity.position.distanceTo(start).toFixed(1)} blocks; open sky above it: ${require('../../trail').openSky(bot)}`)
    if (!follower) await move('back in', 'goBackTo', { place: 'back' })
  },
  // Understanding: what the Tester is doing (start test-player.js in dig mode), the facts a reply gets, and requests
  // that turn into real actions ("build me a house", "help me").
  async understand (bot) {
    const t = await waitForTester(bot)
    bot.chat(`/tp Tester ${Math.floor(bot.entity.position.x) + 3} ${Math.floor(bot.entity.position.y)} ${Math.floor(bot.entity.position.z)}`)
    await wait(9000) // the Tester digs 5 blocks
    const a = agent.activity.of('Tester')
    console.log('Tester is:', require('../../activity').describe(a) || 'nothing seen', '| raw:', JSON.stringify(a))
    console.log('perceived as:', JSON.stringify(agent.perception.nearbyEntities().find((e) => e.name === 'Tester')?.doing))
    console.log('facts for a reply:\n' + require('../../chatcontext').factsBlock(agent.chatView('Tester')))
    agent.config.behavior.owners = ['Tester']
    for (const msg of ['help me with this', 'can you build me a small house', 'make a wheat farm by the water']) {
      const d = await agent.responder.handleRequest('Tester', { kind: /build/.test(msg) ? 'build' : 'other', description: msg, item: '', count: 0, target: '', effort: 'medium', risk: 'low' }, { message: msg })
      const task = agent.tasks.tasks.at(-1)
      console.log(`"${msg}" →`, d?.outcome, '| plan:', JSON.stringify(task?.plan), '| first step:', JSON.stringify(agent.tasks.nextForcedAction()?.action))
      agent.tasks.tasks = []
    }
  },
  // Reading the world while it moves (understand.js): a monster room, ore worth a few steps, a pit with lava on its
  // way, lava behind a block; then the same bot on one life (mind.hardcore). LEVEL= picks the knowledge level.
  // Start the server with the "stone" argument.
  async mind (bot) {
    const t0 = Date.now()
    const seen = []
    const note = (m) => { const v = bot.entity.velocity; const speed = Math.hypot(v.x, v.z) * 20; seen.push({ m, speed }); console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)}s ${speed > 0.5 ? `moving ${speed.toFixed(1)} b/s` : 'standing    '} ${m}`) }
    quiet.info = (m) => { if (/^~ |One life|one-life|hardcore world/i.test(m)) note(m) }
    quiet.warn = quiet.info
    quiet.debug = (m) => { if (/^~ /.test(m)) note(m) }
    agent.config.intelligence.level = process.env.LEVEL || 'advanced'
    bot.chat(`/give ${bot.username} iron_pickaxe 1`)
    await wait(600)
    const me = bot.entity.position.floored()
    const set = async (dx, dy, dz, name) => { bot.chat(`/setblock ${me.x + dx} ${me.y + dy} ${me.z + dz} ${name}`); await wait(90) }
    // A monster room beside the route.
    await set(7, 0, 3, 'spawner')
    for (const [dx, dz] of [[6, 4], [7, 4], [8, 4], [6, 3], [8, 3]]) await set(dx, 0, dz, 'mossy_cobblestone')
    await set(8, 0, 2, 'chest')
    // Ore showing, a couple of steps off the line.
    await set(4, 0, -2, 'iron_ore')
    // A pit where the route ends, lava at the bottom.
    for (let dy = -1; dy >= -9; dy--) await set(12, dy, 0, 'air')
    await set(12, -10, 0, 'lava')
    // Lava behind a block.
    await set(3, 0, -5, 'stone')
    await set(4, 0, -5, 'lava')
    await wait(2500)
    console.log(`level ${agent.config.intelligence.level} (knowledge ${agent.intelligence.knowledgeTier()}); walking 11 blocks:`)
    const walk = await agent.executor.execute('moveToBlock', { x: me.x + 11, y: me.y, z: me.z, range: 0 })
    await wait(2500)
    const moving = seen.filter((x) => x.speed > 0.5).length
    console.log(`walk → ${walk.ok ? 'ok' : `[${walk.code}] ${walk.message}`} | thoughts ${seen.length}, ${moving} of them while moving`)
    console.log('reading for the next decision:', JSON.stringify(agent.mind.reading()))
    console.log('in the state it sends:', JSON.stringify(agent.perception.snapshot().reading))
    console.log('in a chat reply:', require('../../chatcontext').factsBlock(agent.chatView('Tester')).split('\n').filter((l) => /make of|On your mind/.test(l)).join(' | '))
    // The chance: taken between actions.
    const d = agent.brain.chanceStep()
    console.log('chance →', d ? `${d.thought} ${JSON.stringify(d.action)}` : 'none')
    if (d) {
      const r = await agent.executor.execute(d.action.name, d.action.args)
      console.log(`  ${r.ok ? r.message : `[${r.code}] ${r.message}`} | block there now: ${bot.blockAt(new Vec3(me.x + 4, me.y, me.z - 2))?.name}`)
    }
    // The last look: the block with lava behind it.
    await agent.executor.execute('moveToBlock', { x: me.x + 2, y: me.y, z: me.z - 5, range: 0 })
    const look = agent.foreseeDig(new Vec3(me.x + 3, me.y, me.z - 5))
    console.log(`last look at the stone with lava behind it → stop ${look.stop} (${look.level}): ${look.why}${look.fix ? ` | instead: ${look.fix}` : ''}`)
    const m = await agent.executor.execute('mineBlock', { blockType: 'stone', count: 1, maxDistance: 6 })
    console.log(`mineBlock stone → ${m.ok ? m.message : `[${m.code}] ${m.message}`} | still there: ${bot.blockAt(new Vec3(me.x + 3, me.y, me.z - 5))?.name}`)
    console.log('other actions:', JSON.stringify(agent.foresee({ action: { name: 'useItem', args: { itemName: 'lava_bucket' } } })))
    // One life.
    const before = { drop: bot.pathfinder.movements.maxDropDown, risk: agent.risk() }
    agent.applySetting('mind.hardcore', 'on')
    agent.refreshMovements()
    agent.run()
    console.log(`one life: ${agent.oneLife()} | risk ${before.risk} → ${agent.risk()} | drops it will walk off ${before.drop} → ${bot.pathfinder.movements.maxDropDown} | ${agent.runLine()}`)
    console.log('hint:', agent.perception.snapshot().hints.find((h) => /ONE life/.test(h)))
    console.log('respawn on purpose →', JSON.stringify(agent.foresee({ action: { name: 'respawn', args: {} } })))
    agent.runs.current.playedMs = 37 * 60000
    agent.reactor.pendingDeathCause = `${bot.username} tried to swim in lava`
    bot.emit('death') // flying-squid kills nobody: the event a death gives
    await wait(300)
    console.log('after a death:', JSON.stringify(agent.runs.past.at(-1)), '| current:', agent.runs.current)
    bot.emit('spawn')
    await wait(2200)
    console.log('after the respawn:', agent.runLine())
  },

  // Storing: a chest out in the world isn't its to fill; with one of its own in its pockets it sets it down and uses it.
  async store (bot) {
    const p = bot.entity.position.floored()
    for (const item of ['cobblestone 40', 'dirt 20', 'chest 1']) { bot.chat(`/give ${bot.username} ${item}`); await wait(400) }
    bot.chat(`/setblock ${p.x + 4} ${p.y} ${p.z} chest`)
    await wait(1500)
    const r = await agent.executor.execute('storeItems', { itemNames: 'cobblestone, dirt' })
    const own = Object.values(agent.containers.records).filter((x) => x.placedByMe)
    console.log('storeItems →', r.ok ? 'ok' : r.code, '|', r.message, '| chests it placed:', own.map((x) => `${x.x},${x.y},${x.z}`).join(' '), '| the world chest at', `${p.x + 4},${p.y},${p.z}`)
    console.log('carrying after:', bot.inventory.items().map((i) => `${i.count} ${i.name}`).join(', ') || 'nothing')
  },
  // flying-squid has no hoes and can't plant seeds, so the field is made with commands: farmland and ripe wheat.
  async farm (bot) {
    const p = bot.entity.position.floored()
    for (const item of ['wooden_hoe 1', 'wheat_seeds 6', 'wheat 4']) { bot.chat(`/give ${bot.username} ${item}`); await wait(400) }
    bot.chat(`/setblock ${p.x + 3} ${p.y - 1} ${p.z} water`)
    await wait(600)
    const field = []
    for (let i = 0; i < 4; i++) { const c = p.offset(1 + (i % 2), -1, 1 + Math.floor(i / 2)); field.push(c); bot.chat(`/setblock ${c.x} ${c.y} ${c.z} farmland`); await wait(150); bot.chat(`/setblock ${c.x} ${c.y + 1} ${c.z} wheat 7`); await wait(150) }
    await wait(1500)
    console.log('field:', field.map((c) => `${bot.blockAt(c)?.name}+${bot.blockAt(c.offset(0, 1, 0))?.name}(age ${bot.blockAt(c.offset(0, 1, 0))?.getProperties().age})`).join(' '))
    const h0 = await agent.executor.execute('harvestCrops', {})
    console.log('someone else\'s field →', h0.ok ? 'ok' : h0.code, '|', h0.message)
    agent.places.onFarm(field[0], String(bot.game.dimension), 'wheat', 4)
    const h = await agent.executor.execute('harvestCrops', {})
    const wheat = bot.inventory.items().filter((i) => i.name === 'wheat').reduce((a, i) => a + i.count, 0)
    console.log('its own field →', h.ok ? 'ok' : h.code, '|', h.message, '| wheat carried:', wheat, '(was 4) | blocks now:', field.map((c) => bot.blockAt(c.offset(0, 1, 0))?.name).join(','))
    const r = await agent.executor.execute('plantCrops', { size: 4 })
    console.log('plant the bare farmland →', r.ok ? 'ok' : r.code, '|', r.message, '(flying-squid cannot plant seeds)')
    console.log('options now:', agent.strategyOptions().map((o) => o.id).join(', '))
    console.log('knowledge "crafter":', (await agent.executor.execute('knowledge', { topic: 'crafter' })).message.slice(0, 200))
  },
  // Crafting that is checked: a normal 2x2 craft, then one where bot.craft "succeeds" but the server never makes the
  // item (what Paper 26.1 did): the leftovers go back and it crafts by hand.
  async craft (bot) {
    bot.chat(`/give ${bot.username} birch_log 4`)
    await wait(1500)
    const count = (n) => bot.inventory.items().filter((i) => i.name === n).reduce((a, i) => a + i.count, 0)
    const grid = () => [1, 2, 3, 4].map((s) => bot.inventory.slots[s] ? `${bot.inventory.slots[s].count} ${bot.inventory.slots[s].name}` : '-').join(' | ')
    let r = await agent.executor.execute('craftItem', { itemName: 'birch_planks', count: 1 })
    console.log('normal craft →', r.ok ? 'ok' : r.code, '|', r.message, '| planks', count('birch_planks'), '| grid', grid())
    const real = bot.craft
    bot.craft = async (recipe) => { // only fills the grid, like the failed crafts: the result is never taken
      const src = bot.inventory.items().find((i) => i.type === recipe.inShape?.[0]?.[0]?.id || i.type === recipe.ingredients?.[0]?.id)
      await bot.clickWindow(src.slot, 0, 0); await bot.clickWindow(1, 1, 0); await bot.putSelectedItemRange(9, 45, bot.inventory, null)
    }
    r = await agent.executor.execute('craftItem', { itemName: 'birch_planks', count: 1 })
    bot.craft = real
    await wait(500)
    console.log('craft the server ignored →', r.ok ? 'ok' : r.code, '|', r.message, '| planks', count('birch_planks'), '| logs', count('birch_log'), '| grid', grid())
  },
  // Placing like a player: never through leaves. A table is asked for behind a leaf wall: it walks to where it can see
  // the spot (or says it can't); then it crafts at a table it can reach.
  async place (bot) {
    const p = bot.entity.position.floored()
    for (const item of ['crafting_table 2', 'oak_planks 8', 'stick 4']) { bot.chat(`/give ${bot.username} ${item}`); await wait(400) }
    for (const dz of [-1, 0, 1]) for (const dy of [0, 1, 2]) { bot.chat(`/setblock ${p.x + 2} ${p.y + dy} ${p.z + dz} oak_leaves`); await wait(120) }
    await wait(1500)
    console.log('leaves at x+2:', bot.blockAt(p.offset(2, 0, 0))?.name, '| holding', bot.inventory.items().map((i) => `${i.count} ${i.name}`).join(', '))
    const target = p.offset(3, 0, 0)
    const r = await agent.executor.execute('placeBlock', { blockType: 'crafting_table', x: target.x, y: target.y, z: target.z })
    const me = bot.entity.position
    console.log('place behind the leaves →', r.ok ? 'ok' : r.code, '|', r.message, '| stood at', me.floored().toString(), '| table there:', bot.blockAt(target)?.name)
    const c = await agent.executor.execute('craftItem', { itemName: 'wooden_pickaxe', count: 1 })
    console.log('craft wooden pickaxe →', c.ok ? 'ok' : c.code, '|', c.message)
  },
  // Does the bot stand still while it types? Samples distance travelled.
  async typing (bot) {
    const start = bot.entity.position.clone()
    const samples = []
    const t0 = Date.now()
    const timer = setInterval(() => samples.push(`${((Date.now() - t0) / 1000).toFixed(1)}s:${bot.entity.position.distanceTo(start).toFixed(1)}`), 500)
    const move = agent.executor.execute('moveToBlock', { x: start.x + 40, y: start.y, z: start.z })
    await wait(2500)
    console.log('typing a long message at 2.5s...')
    agent.chat.send('ok so I was thinking we should build a big house over by the river later', 'tool')
    const r = await move
    clearInterval(timer)
    console.log('move:', r.ok, r.message)
    console.log('time:distance', samples.join('  '), '\n(a plateau = it stopped to type)')
  },

  // Line of sight: seen in the open, remembered behind a wall, then forgotten.
  async sight (bot) {
    const t = await waitForTester(bot)
    await bot.lookAt(t.position.offset(0, 1.6, 0), true)
    showPlayers('open field')
    await buildWall(bot, t)
    await bot.lookAt(t.position.offset(0, 1.6, 0), true)
    showPlayers('behind the wall')
    await wait(21000)
    showPlayers('21s later')
  },

  // Unexplained sounds raise suspicion and an investigation (after the Tester is forgotten).
  async hearing (bot) {
    const t = await waitForTester(bot)
    const { me, step } = await buildWall(bot, t)
    await wait(21000)
    showPlayers('Tester forgotten')
    const behind = me.plus(step.scaled(6)).offset(0.5, 0.5, 0.5)
    for (let i = 0; i < 3; i++) { bot.emit('soundEffectHeard', 'block.chest.open', behind, 0.5, 1); await wait(1500) }
    const sm = agent.senses.summary()
    console.log('heard:', sm.heard)
    console.log('suspicion:', sm.suspicion, '| investigation:', agent.investigation ? agent.investigation.reason : 'none')
  },

  // Name tags: readable in the open, through a wall, hidden when sneaking/invisible.
  async nametags (bot) {
    const t = await waitForTester(bot)
    await bot.lookAt(t.position.offset(0, 1.6, 0), true)
    showPlayers('open field')
    await buildWall(bot, t)
    await wait(1000)
    showPlayers('behind the wall, standing')
    bot._client.emit('entity_metadata', { entityId: t.id, metadata: [{ key: 0, type: 0, value: 0x02 }] }) // vanilla "sneaking" flag
    await wait(500)
    showPlayers('behind the wall, sneaking')
    await wait(21000)
    showPlayers('sneaking, 21s later')
    bot._client.emit('entity_metadata', { entityId: t.id, metadata: [{ key: 0, type: 0, value: 0x20 }] }) // vanilla "invisible" flag
    agent.senses.lastSeen.clear()
    showPlayers('invisible')
  },

  // Teleported 25 blocks up with slime blocks and cobblestone: does it see the fall coming and catch it?
  async fall (bot) {
    agent.config.intelligence.level = process.env.LEVEL || 'mediocre'
    quiet.debug = (m) => { if (/^(fall|reflex)/.test(m)) console.log('  ', m) }
    bot.chat(`/give ${bot.username} slime_block 4`)
    bot.chat(`/give ${bot.username} cobblestone 16`)
    await wait(2000)
    const p = bot.entity.position.floored()
    const ground = p.y - 1
    const before = bot.health
    bot.chat(`/tp ${bot.username} ${p.x + 0.5} ${p.y + 25} ${p.z + 0.5}`)
    let top = 0
    const t0 = Date.now()
    while (Date.now() - t0 < 8000) {
      await wait(50)
      top = Math.max(top, bot.entity.position.y)
      if (top > p.y + 20 && bot.entity.onGround && !agent.reflexes.busy) break
    }
    for (let still = 0; still < 20 && Date.now() - t0 < 15000;) { await wait(100); still = bot.entity.onGround && Math.abs(bot.entity.velocity.y) < 0.1 ? still + 1 : 0 } // slime bounces
    const under = bot.blockAt(bot.entity.position.offset(0, -0.5, 0))
    const placed = bot.blockAt(new Vec3(p.x, ground + 1, p.z))
    console.log(`fell from y=${top.toFixed(1)}, settled at y=${bot.entity.position.y.toFixed(1)} on ${under?.name} (block at the landing spot: ${placed?.name}), health ${before} → ${bot.health}`)
    console.log('practice:', JSON.stringify(agent.reflexes.practice))
    console.log('memory:', agent.memory.events.slice(-2).map((e) => e.text).join(' | '))
  },

  // Running from something that follows (escape.js): does it keep a line and get somewhere?
  async flee (bot) {
    const t = await waitForTester(bot)
    const { goals } = require('mineflayer-pathfinder')
    const old = process.env.FLEE === 'old'
    const pool = process.env.POOL || ''
    const me = bot.entity.position.floored()
    const awayX = 1 // the chaser starts to the west, so straight away is east
    if (pool) {
      // A lake one block deep: straight away from the Tester (ahead), or all around the bot (in).
      const x0 = pool === 'in' ? me.x - 6 : me.x + awayX * 5
      const x1 = pool === 'in' ? me.x + 6 : me.x + awayX * 22
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        for (let z = me.z - (pool === 'in' ? 6 : 14); z <= me.z + (pool === 'in' ? 6 : 14); z++) bot.chat(`/setblock ${x} ${me.y - 1} ${z} water`)
        await wait(60)
      }
      await wait(1500)
      console.log(`lake ${pool}: block under the bot is ${bot.blockAt(bot.entity.position.offset(0, -0.3, 0))?.name}, in water: ${Boolean(bot.entity.isInWater)}`)
    }
    // flying-squid shows a player only to those who joined before it, so the Tester can't see the bot: the harness
    // walks it after the bot itself (4 blocks a second, a little under a zombie's pace on the bot's heels).
    const zp = { x: me.x - awayX * 9 + 0.5, z: me.z + 3.5 }
    const chase = setInterval(() => {
      const p = bot.entity.position
      const d = Math.hypot(p.x - zp.x, p.z - zp.z)
      if (d > 1.5) { zp.x += (p.x - zp.x) / d; zp.z += (p.z - zp.z) / d }
      bot.chat(`/tp Tester ${zp.x.toFixed(2)} ${me.y} ${zp.z.toFixed(2)}`)
    }, 250)
    await wait(800)
    const samples = []
    const timer = setInterval(() => { const p = bot.entity.position; samples.push({ x: p.x, z: p.z, yaw: bot.entity.yaw, wet: Boolean(bot.entity.isInWater) }) }, 100)
    const start = bot.entity.position.clone()
    const t0 = Date.now()
    if (process.env.FTRACE && bot._human?.trace) {
      bot._human.trace.on = true; let prev = bot.entity.yaw; let n = 0
      const D = 180 / Math.PI
      bot.on('physicsTick', () => {
        const t = bot._human.trace; const e = bot.entity; n++
        const d = Math.atan2(Math.sin(e.yaw - prev), Math.cos(e.yaw - prev)) * D; prev = e.yaw
        if (Math.abs(d) > 6) console.log(`   t${n}: turn ${d.toFixed(0)} yaw ${Math.round(e.yaw * D)} ahead ${Math.round((t.ahead ?? 0) * D)}${t.far ? 'f' : ''} move ${Math.round((t.move ?? 0) * D)} ${t.job || ''} #${t.n} keys ${t.keys} g${e.onGround ? 1 : 0} path${bot.pathfinder.isMoving() ? 1 : 0} | ${t.p}`)
      })
    }
    for (let i = 0; i < 4; i++) {
      if (old) {
        await new Promise((resolve) => {
          let done = false
          const fin = () => { if (!done) { done = true; bot.pathfinder.setGoal(null); resolve() } }
          bot.once('goal_reached', fin)
          setTimeout(fin, 15000)
          bot.pathfinder.setGoal(new goals.GoalInvert(new goals.GoalFollow(t, 16)))
        })
        console.log(`  old retreat ${i + 1}: now ${bot.entity.position.distanceTo(t.position).toFixed(1)} from the Tester`)
      } else {
        const r = await agent.executor.execute('retreat', { entityId: t.id, distance: 16 })
        console.log(`  retreat ${i + 1}: ${r.ok ? '' : `[${r.code}] `}${r.message} (${(r.durationMs / 1000).toFixed(1)}s) ${JSON.stringify(bot._escape?.last || {})}`)
      }
      await wait(1500) // the Tester closes in again, as the reflex would see it
    }
    clearInterval(timer)
    clearInterval(chase)
    let pathLen = 0; let turned = 0; let camera = 0; let wet = 0; let prevDir = null
    for (let i = 5; i < samples.length; i += 5) {
      const a = samples[i - 5]; const b = samples[i]
      const d = Math.hypot(b.x - a.x, b.z - a.z)
      pathLen += d
      if (d > 0.8) {
        const dir = Math.atan2(b.z - a.z, b.x - a.x)
        if (prevDir !== null) turned += Math.abs(Math.atan2(Math.sin(dir - prevDir), Math.cos(dir - prevDir)))
        prevDir = dir
      }
    }
    for (let i = 1; i < samples.length; i++) {
      camera += Math.abs(Math.atan2(Math.sin(samples[i].yaw - samples[i - 1].yaw), Math.cos(samples[i].yaw - samples[i - 1].yaw)))
      if (samples[i].wet) wet++
    }
    const net = Math.hypot(bot.entity.position.x - start.x, bot.entity.position.z - start.z)
    console.log(`${old ? 'OLD' : 'NEW'} flee${pool ? ` (lake ${pool})` : ''}: ${((Date.now() - t0) / 1000).toFixed(0)}s, walked ${pathLen.toFixed(0)} blocks, ended ${net.toFixed(0)} from the start (${Math.round(100 * net / Math.max(1, pathLen))}% of the way walked), ` +
      `direction of travel turned ${Math.round(turned * 180 / Math.PI)}° in total, camera turned ${Math.round(camera * 180 / Math.PI)}°, in water ${Math.round(100 * wet / Math.max(1, samples.length))}% of the time`)
  },

  // What the camera does, tick by tick, in ordinary play: a long walk, a walk with turns, digging, standing.
  async camera (bot) {
    const base = bot.entity.position.floored()
    const D = 180 / Math.PI
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
    if (bot._human?.trace) bot._human.trace.on = Boolean(process.env.TRACE || process.env.TRACE2)
    const record = async (label, run) => {
      const rows = []
      const onTick = () => rows.push({ yaw: bot.entity.yaw, pitch: bot.entity.pitch, x: bot.entity.position.x, z: bot.entity.position.z, t: { ...(bot._human?.trace || {}) } })
      bot.on('physicsTick', onTick)
      const t0 = Date.now()
      const r = await run()
      bot.off('physicsTick', onTick)
      const dy = []; const dp = []
      for (let i = 1; i < rows.length; i++) { dy.push(wrap(rows[i].yaw - rows[i - 1].yaw) * D); dp.push((rows[i].pitch - rows[i - 1].pitch) * D) }
      const sum = (a) => a.reduce((x, y) => x + Math.abs(y), 0)
      // A reversal: the yaw was turning one way by over 1.5° a tick and within 3 ticks turns the other way as fast.
      let reversals = 0; let last = 0; let lastAt = -9
      dy.forEach((v, i) => { if (Math.abs(v) < 1.5) return; const sg = Math.sign(v); if (last && sg !== last && i - lastAt <= 3) reversals++; last = sg; lastAt = i })
      const still = dy.filter((v, i) => Math.abs(v) < 0.05 && Math.abs(dp[i]) < 0.05).length
      const fast = dy.filter((v) => Math.abs(v) > 25).length
      // Bursts: runs of ticks with movement, separated by 3+ still ticks.
      let bursts = 0; let quiet = 9
      dy.forEach((v, i) => { const moving = Math.abs(v) > 0.3 || Math.abs(dp[i]) > 0.3; if (moving) { if (quiet >= 3) bursts++; quiet = 0 } else quiet++ })
      const secs = (Date.now() - t0) / 1000
      const walked = rows.slice(1).reduce((a, r, i) => a + Math.hypot(r.x - rows[i].x, r.z - rows[i].z), 0)
      const pitches = rows.map((r) => r.pitch * D).sort((a, b) => a - b)
      console.log(`${label}: ${r?.ok === false ? `[${r.code}] ` : ''}${secs.toFixed(1)}s, walked ${walked.toFixed(0)} | yaw turned ${sum(dy).toFixed(0)}° (${(sum(dy) / secs).toFixed(0)}°/s), pitch moved ${sum(dp).toFixed(0)}° | still ${Math.round(100 * still / Math.max(1, dy.length))}% of ticks | ${bursts} separate movements (${(bursts / secs).toFixed(1)}/s) | quick reversals ${reversals} | ticks over 25°: ${fast} | pitch 10th/50th/90th: ${pitches[Math.floor(pitches.length * 0.1)]?.toFixed(0)}/${pitches[Math.floor(pitches.length * 0.5)]?.toFixed(0)}/${pitches[Math.floor(pitches.length * 0.9)]?.toFixed(0)}°`)
      if (process.env.TRACE2 === label.split(' ')[0]) console.log(rows.map((r, i) => `${i}: yaw ${Math.round(wrap(r.yaw) * D)} ahead ${Math.round(wrap(r.t.ahead ?? 0) * D)}${r.t.far ? 'f' : ''} move ${Math.round(wrap(r.t.move ?? 0) * D)} ${r.t.job || ''} #${r.t.n} keys ${r.t.keys} | next: ${r.t.p}`).join('\n'))
      if (process.env.TRACE === label.split(' ')[0]) console.log(rows.map((r) => `${Math.round(wrap(r.yaw) * D)}>${Math.round(wrap(r.t.ahead ?? 0) * D)}${r.t.far ? 'f' : ''}/${Math.round(wrap(r.t.move ?? 0) * D)}${r.t.job ? `[${r.t.job}]` : ''}#${r.t.n}`).join(' '))
      if (process.env.DUMP === label.split(' ')[0]) console.log(dy.map((v, i) => `${v.toFixed(1)}/${dp[i].toFixed(1)}`).join(' '))
    }
    await record('straight walk, 40 blocks', () => agent.executor.execute('moveToBlock', { x: base.x + 40, y: base.y, z: base.z }))
    await record('corner walk (20 east, 20 south)', async () => { await agent.executor.execute('moveToBlock', { x: base.x + 20, y: base.y, z: base.z }); return agent.executor.execute('moveToBlock', { x: base.x + 20, y: base.y, z: base.z + 20 }) })
    await record('digging 6 blocks', () => agent.executor.execute('mineBlock', { blockType: 'grass_block', count: 6 }))
    await record('standing 20 s', () => agent.executor.execute('wait', { seconds: 20 }))
  },

  // A row of creatures in front of the bot, for looking at them in the viewer (viewer.enabled in the config;
  // WAIT=seconds to keep standing there, default 60). flying-squid's summoned creatures have no AI: they stand.
  async zoo (bot) {
    const p = bot.entity.position.floored()
    const mobs = (process.env.MOBS || 'zombie,skeleton,creeper,spider,cow,pig,sheep,chicken,villager,enderman').split(',')
    for (let i = 0; i < mobs.length; i++) {
      bot.chat(`/tp ${bot.username} ${p.x - Math.floor(mobs.length / 2) * 2 + i * 2} ${p.y} ${p.z + 7}`)
      await wait(450)
      bot.chat(`/summon ${mobs[i]}`)
      await wait(450)
    }
    bot.chat(`/tp ${bot.username} ${p.x} ${p.y} ${p.z}`)
    await wait(800)
    await bot.look(0, -0.08, true) // yaw 0 faces north (−z) in Mineflayer; the row is at +z
    await bot.lookAt(new Vec3(p.x + 0.5, p.y + 1.2, p.z + 7.5), true)
    console.log(`summoned ${mobs.join(', ')}; it stands at ${bot.entity.position.floored()}; entities it knows: ${Object.values(bot.entities).filter((e) => e !== bot.entity).map((e) => `${e.name} ${e.position.x.toFixed(1)} ${e.position.y.toFixed(1)} ${e.position.z.toFixed(1)}`).join(', ')}`)
    await wait(Number(process.env.WAIT || 60) * 1000)
  },

  // Digging for what isn't in sight (start the server with the "stone" argument): stone under the grass, reached by
  // a staircase down, and enough cobblestone brought back for a pickaxe.
  async dig (bot) {
    quiet.info = (m) => { if (/Getting|got what|dug|digging|couldn't/i.test(m)) console.log('  ', m) }
    for (const item of ['wooden_pickaxe 1', 'stick 4', 'crafting_table 1']) { bot.chat(`/give ${bot.username} ${item}`); await wait(500) }
    const count = (re) => bot.inventory.items().filter((i) => re.test(i.name)).reduce((a, i) => a + i.count, 0)
    const y0 = Math.floor(bot.entity.position.y)
    agent.senses.perceivedCache.at = 0
    const near = Object.keys(agent.perception.snapshot?.().nearbyBlocks || agent.perception.latest?.nearbyBlocks || {})
    console.log(`stands at y ${y0}; blocks it sees: ${near.join(', ') || '(none yet)'}`)
    const seen = await agent.executor.execute('mineBlock', { blockType: 'stone', count: 3 })
    console.log(`mineBlock stone → ${seen.ok ? 'ok' : `[${seen.code}] ${seen.message}`}`)
    const t0 = Date.now()
    const r = await agent.executor.execute('stripMine', { ore: 'stone', count: 6, minutes: 2 })
    console.log(`stripMine stone → ${r.ok ? r.message : `[${r.code}] ${r.message}`} | ${((Date.now() - t0) / 1000).toFixed(1)}s | cobblestone ${count(/^cobblestone$/)} | y ${y0} → ${Math.floor(bot.entity.position.y)}`)
    const c = await agent.executor.execute('craftItem', { itemName: 'stone_pickaxe' })
    console.log(`stone pickaxe from it → ${c.ok ? 'ok' : `[${c.code}] ${c.message}`} | pickaxes: ${bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name)).map((i) => i.name).join(', ')}`)
  },

  // The ways of digging (start the server with the "stone" argument): WAY=staircase|spiral|shaft|straight,
  // LAYOUT=tunnel|branch|poke|crawl, ORE=iron, MINUTES=1, COUNT= (stop after that many), LEVEL= for its own choice.
  async mine (bot) {
    quiet.info = (m) => { if (/dug|digging|Mined|couldn't/i.test(m)) console.log('  ', m) }
    for (const item of ['iron_pickaxe 1', 'torch 16', 'oak_trapdoor 2']) { bot.chat(`/give ${bot.username} ${item}`); await wait(500) }
    const start = bot.entity.position.clone()
    const args = { ore: process.env.ORE || 'iron', minutes: Number(process.env.MINUTES || 1) }
    if (process.env.WAY) args.way = process.env.WAY
    if (process.env.LAYOUT) args.layout = process.env.LAYOUT
    if (process.env.COUNT) args.count = Number(process.env.COUNT)
    // Where the body is, a few times a second: the shape of the hole it leaves.
    const trail = []
    const timer = setInterval(() => { const p = bot.entity.position.floored(); const k = `${p.x - Math.floor(start.x)},${p.y - Math.floor(start.y)},${p.z - Math.floor(start.z)}`; if (trail[trail.length - 1] !== k) trail.push(k) }, 100)
    if (process.env.TRAPDOORS) {
      // flying-squid neither places a trapdoor by its clicked half nor opens one: play the vanilla result into the
      // world with /setblock, so the rest (the pose, the crawl, the 1x1 tunnel) runs for real.
      const Block = require('prismarine-block')(bot.registry)
      const type = bot.registry.blocksByName.oak_trapdoor
      const set = async (pos, props) => {
        const id = Block.fromProperties(type.id, { facing: 'north', half: 'bottom', open: false, powered: false, waterlogged: false, ...props }, 1).stateId
        bot.chat(`/setblock ${pos.x} ${pos.y} ${pos.z} oak_trapdoor ${id - type.minStateId}`)
        await wait(350)
      }
      const place = bot._genericPlace.bind(bot)
      bot._genericPlace = async (ref, face, options = {}) => {
        if (!/_trapdoor$/.test(bot.heldItem?.name || '')) return place(ref, face, options)
        console.log(`   trapdoor on the ${options.delta?.y < 0.5 ? 'lower' : 'upper'} half at ${ref.position.plus(face)}`)
        // Clicked on a side: it hangs on that block, so it faces back out of it (toward whoever clicked).
        const facing = face.x > 0 ? 'east' : face.x < 0 ? 'west' : face.z > 0 ? 'south' : 'north'
        return set(ref.position.plus(face), { facing, half: options.delta?.y < 0.5 ? 'bottom' : 'top' })
      }
      const use = bot.activateBlock.bind(bot)
      bot.activateBlock = async (block, ...rest) => {
        if (!/_trapdoor$/.test(block?.name || '')) return use(block, ...rest)
        const now = block.getProperties()
        console.log(`   trapdoor ${now.open ? 'closed' : 'opened'} (body at ${bot.entity.position.floored()})`)
        return set(block.position, { facing: now.facing, half: now.half, open: !now.open })
      }
    }
    const t0 = Date.now()
    if (process.env.TIMES) { // where the seconds go: every dig, and the gaps between them
      const dig = bot.dig.bind(bot); let last = Date.now()
      bot.dig = async (b, ...rest) => { const a = Date.now(); const info = ` | at start: ground ${bot.entity.onGround}, vy ${bot.entity.velocity.y.toFixed(2)}, game says ${bot.digTime(b)} ms, turn ${(Math.abs(Math.atan2(Math.sin(Math.atan2(-(b.position.x + 0.5 - bot.entity.position.x), -(b.position.z + 0.5 - bot.entity.position.z)) - bot.entity.yaw), Math.cos(Math.atan2(-(b.position.x + 0.5 - bot.entity.position.x), -(b.position.z + 0.5 - bot.entity.position.z)) - bot.entity.yaw))) * 180 / Math.PI).toFixed(0)} deg`; try { return await dig(b, ...rest) } finally { console.log(`   +${a - last} ms gap, dig ${b.name} ${Date.now() - a} ms${info}`); last = Date.now() } }
    }
    const r = await agent.executor.execute('stripMine', args)
    clearInterval(timer)
    const p = bot.entity.position
    console.log(`stripMine ${JSON.stringify(args)} → ${r.ok ? r.message : `[${r.code}] ${r.message}`}`)
    console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s | y ${start.y.toFixed(0)} → ${p.y.toFixed(2)} | moved ${(p.x - start.x).toFixed(1)}, ${(p.z - start.z).toFixed(1)} | health ${bot.health} | crawling ${Boolean(bot._pose?.crawling())} ${JSON.stringify(bot._pose?.stats)}`)
    console.log(`plan ${JSON.stringify({ way: bot._stripMine?.plan?.way, layout: bot._stripMine?.plan?.layout, gap: bot._stripMine?.plan?.gap })} | cobblestone ${bot.inventory.items().filter((i) => /cobblestone/.test(i.name)).reduce((a, i) => a + i.count, 0)}`)
    console.log(`cells (dx,dy,dz from the start): ${trail.join(' ')}`)
    if (process.env.BACK) {
      const b0 = Date.now()
      const up = await agent.executor.execute('moveToBlock', { x: Math.floor(start.x), y: Math.floor(start.y), z: Math.floor(start.z), range: 2 })
      console.log(`back to the top → ${up.ok ? 'ok' : `[${up.code}] ${up.message}`} | ${((Date.now() - b0) / 1000).toFixed(1)} s | y ${bot.entity.position.y.toFixed(1)}`)
    }
  },

  // Stations: it knows where it put its table, notes a furnace it walks past, and goes back to them from out of
  // sight instead of making another. (flying-squid opens no table or furnace windows: the walk back is what's checked.)
  async stations (bot) {
    quiet.info = (m) => { if (/Going back|someone's things/.test(m)) console.log('  ', m) }
    quiet.debug = (m) => { if (/^station/.test(m)) console.log('  ', m) }
    const base = bot.entity.position.floored()
    const dim = String(bot.game.dimension)
    for (const item of ['crafting_table 1', 'oak_planks 3', 'stick 2']) { bot.chat(`/give ${bot.username} ${item}`); await wait(400) }
    const r1 = await agent.executor.execute('craftItem', { itemName: 'wooden_pickaxe' })
    const mine = agent.places.knownStations(['crafting_table'], bot.entity.position, dim)[0]
    console.log(`craft at a table it carries → ${r1.ok ? 'ok' : `[${r1.code}]`} | its table: ${mine ? `${mine.x}, ${mine.y}, ${mine.z} (mine: ${mine.mine})` : 'not remembered'}`)
    // Someone else's furnace, seen in passing.
    bot.chat(`/setblock ${base.x + 6} ${base.y} ${base.z + 6} furnace`)
    await wait(600)
    await bot.lookAt(new (require('vec3').Vec3)(base.x + 6.5, base.y + 0.5, base.z + 6.5), true)
    await wait(3000)
    const seen = agent.places.knownStations(['furnace'], bot.entity.position, dim)[0]
    console.log(`a furnace it walked past: ${seen ? `${seen.x}, ${seen.y}, ${seen.z} (mine: ${seen.mine})` : 'not noticed'}`)
    console.log(`  prompt lines: ${agent.places.forPrompt(bot.entity.position, dim, (p) => `${Math.round(Math.hypot(p.x - bot.entity.position.x, p.z - bot.entity.position.z))} blocks away`).filter((l) => /table|furnace/.test(l)).join(' | ')}`)
    // Out of sight range of both (46 blocks), nothing in its pockets to make another with.
    await agent.executor.execute('moveToBlock', { x: base.x + 46, y: base.y, z: base.z })
    const far = (e) => Math.round(Math.hypot(e.x - bot.entity.position.x, e.z - bot.entity.position.z))
    const d0 = far(mine)
    const t0 = Date.now()
    const r2 = await agent.executor.execute('craftItem', { itemName: 'wooden_pickaxe' })
    console.log(`craft again from ${d0} blocks away → ${r2.ok ? 'ok' : `[${r2.code}]`} after ${((Date.now() - t0) / 1000).toFixed(0)}s | now ${far(mine)} blocks from its table | tables in the world it made: ${bot.findBlocks({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 64, count: 9 }).length}`)
    await agent.executor.execute('moveToBlock', { x: base.x + 46, y: base.y, z: base.z })
    bot.chat(`/give ${bot.username} beef 2`)
    await wait(500)
    const d1 = far(seen)
    const r3 = await agent.executor.execute('smeltItem', { itemName: 'beef', count: 2, waitSeconds: 1 })
    console.log(`smelt from ${d1} blocks away → ${r3.ok ? 'ok' : `[${r3.code}] ${String(r3.message).slice(0, 80)}`} | now ${far(seen)} blocks from the furnace`)
    const cs = agent.brain.commonSense({ action: { name: 'craftItem', args: { itemName: 'crafting_table' } }, source: 'llm' })
    console.log(`asked to craft another table here → ${cs ? `${cs.code}: ${cs.message.slice(0, 110)}` : 'allowed'}`)
  },

  // Getting up a 4-high block of dirt: with spare blocks it builds its way up, with blocks it is saving it digs,
  // and when something is after it the saved blocks go down too (scaffold.js).
  async scaffold (bot) {
    quiet.debug = (m) => { if (/^blocks on the way/.test(m)) console.log('  ', m) }
    const set = async (list) => { let n = 0; for (const [x, y, z, name] of list) { bot.chat(`/setblock ${x} ${y} ${z} ${name}`); if (++n % 40 === 0) await wait(120) } await wait(900) }
    const base = bot.entity.position.floored()
    if (process.env.LAG) {
      const w = bot._client.write.bind(bot._client); const t00 = Date.now()
      bot._client.write = (name, data) => { if (name === 'block_place') console.log(`   PKT ${Date.now() - t00} block_place ${JSON.stringify(data.location)} dir ${data.direction} at ${bot.entity.position.x.toFixed(2)}, ${bot.entity.position.y.toFixed(2)}, ${bot.entity.position.z.toFixed(2)} ground ${bot.entity.onGround}`); return w(name, data) }
      bot._client.on('block_change', (d) => console.log(`   IN  ${Date.now() - t00} block_change ${JSON.stringify(d.location)} ${d.type}`))
    }
    const cases = [['no blocks', 0, false, false], ['spare blocks', 24, false, false], ['blocks it is saving', 24, true, false], ['saving them, but hunted', 24, true, true]]
    let n = 0
    for (const [label, give, saved, emergency] of cases) {
      if (process.env.CASE && !label.includes(process.env.CASE)) continue
      const cx = base.x + 16 * (++n); const cz = base.z
      const blocks = []
      for (let x = cx - 3; x <= cx + 3; x++) for (let z = cz - 3; z <= cz + 3; z++) for (let y = base.y; y < base.y + 4; y++) blocks.push([x, y, z, 'dirt'])
      await set(blocks)
      bot.chat(`/tp ${bot.username} ${cx - 6.5} ${base.y} ${cz + 0.5}`)
      await wait(1500)
      if (give && !bot.inventory.items().some((i) => i.name === 'dirt')) { bot.chat(`/give ${bot.username} dirt ${give}`); await wait(1000) }
      const have = () => bot.inventory.items().filter((i) => i.name === 'dirt').reduce((a, i) => a + i.count, 0)
      const before = have()
      let dug = 0
      const onDug = () => dug++
      bot.on('diggingCompleted', onDug)
      agent.brain.obtain = saved ? { item: 'dirt', count: 64 } : null
      agent.executor.scaffold = (o) => agent.scaffoldPolicy({ ...o, emergency: emergency || o?.emergency })
      const t0 = Date.now()
      const r = await agent.executor.execute('moveToBlock', { x: cx, y: base.y + 4, z: cz })
      bot.off('diggingCompleted', onDug)
      const p = bot.entity.position
      console.log(`${label}: ${r.ok ? 'up' : `[${r.code}] ${r.message}`} in ${((Date.now() - t0) / 1000).toFixed(1)}s | placed ${Math.max(0, before - have())}, dug ${dug} | at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} | ${agent._scaffoldWhy}`)
    }
    agent.brain.obtain = null
  },

  // Shutting itself in (hide.js), each way, on a block of dirt high enough to dig into.
  async hide (bot) {
    agent.config.intelligence.level = process.env.LEVEL || 'advanced'
    quiet.debug = (m) => { if (/^(hide|DBG)/.test(m)) console.log('  ', m) }
    if (process.env.LAG) {
      const w = bot._client.write.bind(bot._client); const t00 = Date.now()
      bot._client.write = (name, data) => { if (name === 'block_place') console.log(`   PKT ${Date.now() - t00} block_place ${JSON.stringify(data.location)} dir ${data.direction} y ${bot.entity.position.y.toFixed(2)}`); if (/^position/.test(name) && process.env.LAG === '2') console.log(`   PKT ${Date.now() - t00} ${name} y ${data.y?.toFixed(2)} g ${data.onGround}`); return w(name, data) }
      bot._client.on('block_change', (d) => console.log(`   IN  ${Date.now() - t00} block_change ${JSON.stringify(d.location)} ${d.type}`))
    }
    if (process.env.LAG) { let last = Date.now(); setInterval(() => { const now = Date.now(); if (now - last > 90) console.log(`   LAG ${now - last} ms`); last = now }, 10).unref() }
    const which = process.env.METHOD ? [process.env.METHOD] : ['burrow', 'box', 'wall', 'tree']
    const set = async (list) => { let n = 0; for (const [x, y, z, name] of list) { bot.chat(`/setblock ${x} ${y} ${z} ${name}`); if (++n % 40 === 0) await wait(120) } await wait(900) }
    const base = bot.entity.position.floored()
    const gy = base.y // feet level on the flat world
    let n = 0
    for (const method of which) {
      // A fresh dirt block 9 x 9, six high, 14 blocks further along each time; the bot stands on top in the middle.
      const cx = base.x + 14 * (++n); const cz = base.z
      const blocks = []
      for (let x = cx - 4; x <= cx + 4; x++) for (let z = cz - 4; z <= cz + 4; z++) for (let y = gy; y < gy + 6; y++) blocks.push([x, y, z, 'dirt'])
      const top = gy + 6
      if (method === 'wall') for (let x = cx + 1; x <= cx + 4; x++) for (let z = cz - 4; z <= cz + 4; z++) for (let y = top; y < top + 4; y++) blocks.push([x, y, z, 'dirt'])
      if (method === 'tree') {
        for (let y = top; y < top + 5; y++) blocks.push([cx + 3, y, cz, 'oak_log'])
        for (let x = cx + 1; x <= cx + 5; x++) for (let z = cz - 2; z <= cz + 2; z++) for (let y = top + 3; y <= top + 5; y++) if (!(x === cx + 3 && z === cz && y < top + 5)) blocks.push([x, y, z, 'oak_leaves'])
      }
      await set(blocks)
      bot.chat(`/tp ${bot.username} ${cx + 0.5} ${top} ${cz + 0.5}`)
      await wait(1500)
      bot.chat(`/give ${bot.username} dirt 24`)
      await wait(1200)
      const before = bot.entity.position.clone()
      const have = () => bot.inventory.items().filter((i) => i.name === 'dirt').reduce((a, i) => a + i.count, 0)
      const dirt0 = have()
      const s = require('../../hide.js').survey(bot)
      console.log(`${method}: survey ${JSON.stringify({ burrow: s.burrow, box: s.box, wall: s.wall, tree: s.tree && { height: s.tree.height, distance: Math.round(s.tree.distance) } })}`)
      let dbg = null
      if (process.env.HTRACE && bot._human?.trace) {
        bot._human.trace.on = true; let i = 0
        const D = 180 / Math.PI
        dbg = () => { const t = bot._human.trace; const e = bot.entity; if (i++ < 70) console.log(`   ${i}: pos ${e.position.x.toFixed(2)},${e.position.z.toFixed(2)} yaw ${Math.round(e.yaw * D)} ahead ${Math.round((t.ahead ?? 0) * D)} move ${Math.round((t.move ?? 0) * D)} ${t.job || ''} #${t.n} keys ${t.keys} | ${t.p}`) }
        bot.on('physicsTick', dbg)
        const q = bot.entity.position.floored()
        for (const dy of [1, 0, -1]) console.log(`   y${dy >= 0 ? '+' : ''}${dy}: ` + [-3, -2, -1, 0, 1, 2, 3].map((dz) => [-2, -1, 0, 1, 2, 3, 4, 5].map((dx) => { const b = bot.blockAt(q.offset(dx, dy, dz)); return !b ? '?' : b.boundingBox === 'block' ? b.name[0] : '.' }).join('')).join(' '))
      }
      const r = await agent.executor.execute('hide', { method })
      if (dbg) bot.removeListener('physicsTick', dbg)
      const p = bot.entity.position
      const around = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1], [0, 2, 0], [0, -1, 0]].map(([x, y, z]) => bot.blockAt(p.floored().offset(x, y, z))?.boundingBox === 'block' ? '#' : '.').join('')
      console.log(`  hide → ${r.ok ? 'ok' : `[${r.code}]`} ${r.message} | at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} (was ${before.y.toFixed(0)} high) | shell (4 sides feet, 4 sides head, above, below): ${around} | dirt ${dirt0} → ${have()} | still hidden: ${require('../../hide.js').stillHidden(bot)}`)
      if (!r.ok) continue
      console.log(`  tools while hidden: ${agent.executor.availableTools().join(', ')}`)
      const stay = await agent.executor.execute('stayHidden', { maxSeconds: 5 })
      console.log(`  stayHidden → ${stay.message}`)
      const out = await agent.executor.execute('comeOut', {})
      await wait(800)
      const q = bot.entity.position
      console.log(`  comeOut → ${out.ok ? 'ok' : `[${out.code}]`} ${out.message} | at ${q.x.toFixed(1)}, ${q.y.toFixed(1)}, ${q.z.toFixed(1)}, open sky above: ${bot.blockAt(q.floored().offset(0, 2, 0))?.boundingBox !== 'block'} | dirt now ${have()}`)
    }
  },

  // A punch from behind: does it flinch and turn toward the Tester? A real attack: weapon out?
  async startle (bot) {
    const t = await waitForTester(bot)
    bot.chat(`/give ${bot.username} iron_sword 1`)
    await wait(1500)
    const angleToTester = () => {
      const d = t.position.minus(bot.entity.position)
      const want = Math.atan2(-d.x, -d.z)
      let diff = Math.abs(((bot.entity.yaw - want) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI)
      return Math.round(diff * 180 / Math.PI)
    }
    for (const level of ['beginning', 'advanced', 'impossible']) {
      agent.config.intelligence.level = level
      const d = t.position.minus(bot.entity.position)
      await bot.look(Math.atan2(d.x, d.z), 0, true) // facing away from the Tester
      await wait(300)
      // A vanilla hit: knockback away from the attacker, then the hurt event.
      bot.entity.velocity = new Vec3(-d.x, 0, -d.z).normalize().scaled(0.4).offset(0, 0.36, 0)
      const t0 = Date.now()
      agent.reflexes.cooldowns.clear()
      agent.reflexes.onHurt({ attacker: t, serious: false })
      const samples = []
      for (let i = 0; i < 8; i++) { await wait(200); samples.push(`${((Date.now() - t0) / 1000).toFixed(1)}s:${angleToTester()}°`) }
      console.log(`${level.padEnd(10)} angle to the Tester after a punch:`, samples.join(' '))
    }
    agent.config.intelligence.level = 'advanced'
    agent.reflexes.onHurt({ attacker: t, serious: true })
    await wait(1500)
    console.log('serious attack → holding', bot.heldItem?.name || 'nothing')
  }
}

agent.connect().then(() => agent.bot.once('spawn', async () => {
  const bot = agent.bot
  await wait(1500)
  agent.brain.paused = true
  agent.executor.abort('harness')
  while (agent.executor.busy) await wait(100) // let the brain's last action wind down
  if (!scenarios[which]) { console.log(`unknown scenario "${which}" (${Object.keys(scenarios).join(' | ')})`); process.exit(1) }
  console.log(`--- scenario: ${which}`)
  await scenarios[which](bot)
  process.exit(0)
}))
