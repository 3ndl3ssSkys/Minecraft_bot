'use strict'
/**
 * A second player for live tests.
 *
 *   node test/tools/test-player.js <port> <version> <mode> [delayMs]
 *   modes: idle | sneak | dig | chat | chase (walks after the nearest other player, like a zombie)
 *          say (LINES="yo|this is my base|...": one line every GAP ms, default 7000; "@walk 20" walks away first,
 *          "@place oak_planks 6" puts down a row, "@die" uses /kill, "@wait 5000" waits)
 *
 * On flying-squid it must join AFTER the bot, or the bot won't see it.
 */
const mineflayer = require('mineflayer')
const { Vec3 } = require('vec3')
const [port = '25599', version = '1.16.5', mode = 'idle', delay = '5000'] = process.argv.slice(2)
const bot = mineflayer.createBot({ host: 'localhost', port: Number(port), username: 'Tester', version })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
bot.on('chat', (u, m) => console.log(`[Tester sees] <${u}> ${m}`))
bot.once('spawn', async () => {
  await wait(Number(delay))
  if (mode === 'sneak') { bot.setControlState('sneak', true); console.log('sneaking') }
  if (mode === 'chase') {
    console.log('chasing')
    bot.on('physicsTick', () => {
      const me = bot.entity.position
      const other = Object.values(bot.players).filter((p) => p.entity && p.username !== bot.username).sort((a, b) => a.entity.position.distanceTo(me) - b.entity.position.distanceTo(me))[0]
      if (!other) { bot.setControlState('forward', false); return }
      const d = other.entity.position.distanceTo(me)
      bot.lookAt(other.entity.position.offset(0, 1.6, 0), true)
      bot.setControlState('forward', d > 1.5)
      bot.setControlState('jump', bot.entity.isCollidedHorizontally || bot.entity.isInWater)
    })
  }
  if (mode === 'chat') {
    for (const m of ['hey bot', 'can you get me some dirt', 'come here']) { bot.chat(m); await wait(6000) }
  }
  if (mode === 'say') {
    for (const m of (process.env.LINES || 'yo').split('|')) {
      const [cmd, n] = m.trim().split(' ')
      if (cmd === '@walk') { bot.look(Number(process.env.YAW || 0), 0, true); bot.setControlState('sprint', true); bot.setControlState('forward', true); await wait(Number(n || 20) / 5.6 * 1000); bot.clearControlStates(); console.log('walked to', bot.entity.position.floored().toString()) } else if (cmd === '@wait') await wait(Number(n)); else if (cmd === '@die') bot.chat('/kill @p')
      else if (cmd === '@place') { // "@place oak_planks 6": a row of blocks beside it (give it some first)
        const count = Number(m.trim().split(' ')[2] || 4)
        const from = bot.entity.position.floored()
        for (let i = 0; i < count; i++) {
          const item = bot.inventory.items().find((x) => x.name === n)
          const under = bot.blockAt(from.offset(2, -1, i - Math.floor(count / 2)))
          if (under && bot.blockAt(under.position.offset(0, 1, 0))?.boundingBox === 'block') { from.x++; i--; if (from.x > bot.entity.position.x + 5) break; continue } // taken: the next row
          if (!item || !under) { console.log(`nothing to place (${n})`); break }
          try { await bot.equip(item, 'hand'); await Promise.race([bot.placeBlock(under, new Vec3(0, 1, 0)), wait(900)]); console.log('placed', n) } catch (e) { console.log('place failed', e.message) }
          await wait(500)
        }
      } else if (m.trim().startsWith('/')) { bot.chat(m.trim()); await wait(600) }
      else { console.log(`[Tester says] ${m.trim()}`); bot.chat(m.trim()); await wait(Number(process.env.GAP || 7000)) }
    }
  }
  if (mode === 'dig') {
    for (let i = 0; i < 5; i++) {
      const b = bot.blockAt(bot.entity.position.offset(1, -1, i - 2))
      try { await bot.dig(b, true); console.log('dug', b.name) } catch (e) { console.log('dig failed', e.message) }
      await wait(1200)
    }
  }
  await wait(Number(process.env.STAY || 60000))
  process.exit(0)
})
bot.on('error', (e) => console.log('error', e.message))
