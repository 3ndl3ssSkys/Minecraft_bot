'use strict'
/**
 * Live scenario checks against a test server (drives the real Agent by hand).
 *
 *   node test/tools/harness.js <scenario> <config.json>
 *   scenarios: typing | sight | hearing | nametags | fall | startle | place | craft
 *   (fall: LEVEL=mediocre|complicated|... picks the intelligence level)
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

const scenarios = {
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
