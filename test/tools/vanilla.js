'use strict'
/**
 * The real Agent on Mojang's own server, checked against what the server says (not against the bot's word).
 *
 *   node test/tools/vanilla.js --jar <server.jar> [--dir <empty folder>] [--port 25590] [--only chest,craft] [--list]
 *                              [--level advanced] [--trace] [--keep]
 *
 * Starts the server itself (offline mode, a flat world with stone under it), talks to it through its console, and
 * runs each check in a place of its own. For every check: what the bot reported, what the server's data says, how
 * long it took, and how often the server put the bot back ("moved wrongly" or a position packet nobody asked for).
 * The jar comes from Mojang (minecraft.net/download/server); running it means accepting their EULA, so the folder
 * gets an eula.txt only with --eula. Nothing of Mojang's is part of this repository.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const { Vec3 } = require('vec3')
const { obtainResult } = require('../../acquire')

const argv = process.argv.slice(2)
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i < 0 ? def : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PORT = Number(opt('port', 25590))
const NAME = 'Wanderer'
const FEET = -1 // the flat world below: grass at -2
const LAYERS = [['bedrock', 1], ['stone', 58], ['dirt', 3], ['grass_block', 1]]

// ---- the server ----------------------------------------------------------------------------------------------------
class Server {
  constructor (jar, dir) { this.jar = path.resolve(jar); this.dir = dir; this.lines = []; this.waiting = [] }

  async start () {
    fs.mkdirSync(this.dir, { recursive: true })
    const flat = JSON.stringify({ layers: LAYERS.map(([block, height]) => ({ block: `minecraft:${block}`, height })), biome: 'minecraft:plains' })
    if (opt('eula')) fs.writeFileSync(path.join(this.dir, 'eula.txt'), 'eula=true\n')
    fs.writeFileSync(path.join(this.dir, 'server.properties'), [
      `server-port=${PORT}`, 'server-ip=127.0.0.1', 'online-mode=false', 'spawn-protection=0', 'difficulty=normal', 'view-distance=8', 'simulation-distance=8', 'sync-chunk-writes=false',
      'enforce-secure-profile=false', 'allow-flight=false', 'pause-when-empty-seconds=0', 'generate-structures=false', 'spawn-monsters=true', `level-seed=${opt('seed', 7)}`, 'gamemode=survival',
      ...(opt('normal') ? ['level-type=minecraft\\:normal'] : ['level-type=minecraft\\:flat', `generator-settings=${flat.replace(/:/g, '\\:')}`])
    ].join('\n') + '\n')
    this.proc = spawn(opt('java', 'java'), ['-Xmx2G', '-jar', this.jar, 'nogui'], { cwd: this.dir })
    let rest = ''
    const eat = (chunk) => {
      const parts = (rest + chunk).split('\n')
      rest = parts.pop()
      for (const l of parts.filter((x) => x.trim())) {
        const text = l.replace(/^\[[^\]]*\] \[[^\]]*\]: /, '')
        this.lines.push(text)
        if (opt('log')) console.log('  S>', text.slice(0, 300))
        for (const w of [...this.waiting]) { const m = w.re.exec(text); if (m) { this.waiting.splice(this.waiting.indexOf(w), 1); w.done(m) } }
      }
    }
    this.proc.stdout.on('data', eat); this.proc.stderr.on('data', eat)
    this.proc.on('exit', (code) => { this.gone = true; for (const w of this.waiting) w.done(null) })
    if (!await this.until(/^Done \(/, 180000)) throw new Error(`the server didn't start:\n${this.lines.slice(-15).join('\n')}`)
    for (const c of ['gamerule advance_weather false', 'gamerule spawn_mobs false', 'gamerule spawn_monsters false', 'gamerule advance_time false', 'gamerule random_tick_speed 3', 'gamerule show_death_messages true', 'weather clear', 'time set 1000']) this.cmd(c)
  }

  until (re, ms = 3000) {
    return new Promise((resolve) => {
      const w = { re, done: (m) => { clearTimeout(t); resolve(m) } }
      const t = setTimeout(() => { this.waiting = this.waiting.filter((x) => x !== w); resolve(null) }, ms)
      this.waiting.push(w)
    })
  }

  cmd (line) { if (!this.gone) this.proc.stdin.write(line + '\n') }
  async ask (line, re, ms = 3000) { const p = this.until(re, ms); this.cmd(line); return p }
  /** What the server says it holds: '' for nothing there, null when it didn't answer in time. */
  async data (what) { const m = await this.ask(`data get ${what}`, /(?:has the following (?:block|entity) data: (.*)|(?:Found no elements|No entity was found|The target block is not).*)$/); return m ? m[1] ?? '' : null }
  set (p, name, extra = '') { this.cmd(`setblock ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)} ${name}${extra}`) }
  fill (a, b, name) { this.cmd(`fill ${a.x} ${a.y} ${a.z} ${b.x} ${b.y} ${b.z} ${name}`) }
  async is (p, name) { return Boolean(await this.ask(`execute if block ${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)} ${name}`, /^Test (passed|failed)/).then((m) => m?.[1] === 'passed')) }
  /** How many of an item the server thinks a player or a container has. */
  async count (what, item) {
    let d = null
    for (let i = 0; i < 4 && d === null; i++) d = await this.data(what) // busy: no answer isn't "none"
    if (d === null) throw new Error(`the server didn't say what is in ${what}`)
    let n = 0
    for (const m of String(d || '').matchAll(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)) if (m[1].includes(`"minecraft:${item}"`)) n += Number(/\bcount: (\d+)/.exec(m[1])?.[1] || 1)
    return n
  }

  bag (item, who = NAME) { return this.count(`entity ${who} Inventory`, item) }
  stop () { this.cmd('stop'); setTimeout(() => this.proc.kill('SIGKILL'), 15000).unref() }
}

const assert = (ok, text) => { if (!ok) throw new Error(text) }

// ---- the checks ----------------------------------------------------------------------------------------------------
// t: { bot, agent, srv, at (feet, floored), run(action, args), give(item, n), obtain(item, n), place(dx, dy, dz) }
/** Which steps of a building plan take longest, and where the bot stood: { slow, me() } (coordinates from the building's corner). */
function stepTimes (t, plan) {
  const slow = []
  let [cur, since] = [plan.cursor, Date.now()]
  const o = plan.origin
  const me = () => { const q = t.bot.entity.position; return `${(q.x - o.x).toFixed(1)},${(q.y - o.y).toFixed(1)},${(q.z - o.z).toFixed(1)}` }
  let from = me()
  const eye = setInterval(() => {
    if (plan.cursor === cur) return
    const s = plan.steps[cur]
    slow.push({ ms: (Date.now() - since) / Math.max(1, plan.cursor - cur), text: `${s.phase} ${s.role || 'dig'} at ${s.x - o.x},${s.y - o.y},${s.z - o.z} from ${from} to ${me()}${s.attempts ? ` (${s.attempts} tries: ${s.why})` : ''}` })
    if (process.argv.includes('--verbose') && slow.at(-1).ms > 1500) console.log(`   slow step: ${(slow.at(-1).ms / 1000).toFixed(1)} s ${slow.at(-1).text}`)
    cur = plan.cursor; since = Date.now(); from = me()
  }, 25)
  t.done(() => clearInterval(eye))
  return { slow, me, worst: (n) => slow.sort((a, b) => b.ms - a.ms).slice(0, n).map((x) => `${(x.ms / 1000).toFixed(1)} s ${x.text}`).join(' | ') }
}

const checks = {
  async chest (t) { // look into someone's chest, take some, put things into its own
    const p = t.place(4, 0, 0)
    t.srv.set(p, 'chest[facing=west]{Items:[{Slot:0b,id:"minecraft:iron_ingot",count:14},{Slot:1b,id:"minecraft:coal",count:20}]}')
    await wait(500)
    const seen = await t.run('inspectContainer', { x: p.x, y: p.y, z: p.z })
    assert(/14/.test(seen) && /iron/.test(seen), `read the chest as: ${seen}`)
    await t.run('takeItems', { itemName: 'iron_ingot', count: 5 })
    assert(await t.srv.count(`block ${p.x} ${p.y} ${p.z} Items`, 'iron_ingot') === 9, 'the server should have 9 iron left in the chest')
    assert(await t.srv.bag('iron_ingot') === 5, 'the server should give it 5 iron')
    return seen
  },
  async stash (t) { // its own chest: put it down, fill it, and later fetch from it when a job needs the thing
    await t.give('chest', 1); await t.give('iron_ingot', 10); await t.give('cobblestone', 70)
    const said = await t.run('storeItems', { itemNames: 'iron_ingot, cobblestone' })
    const rec = Object.values(t.agent.containers.records).find((r) => r.contents?.iron_ingot === 10)
    assert(rec, `it should remember the chest with 10 iron (${said})`)
    assert(await t.srv.count(`block ${rec.x} ${rec.y} ${rec.z} Items`, 'cobblestone') === 70, 'the server should have 70 cobblestone in it')
    assert(await t.srv.bag('iron_ingot') === 0, 'and none left on it')
    await t.run('moveToBlock', { x: t.at.x + 40, y: t.at.y, z: t.at.z + 6 })
    const log = await t.obtain('iron_ingot', 4)
    assert(log.some((l) => l.startsWith('takeItems')), `it should have gone to its chest first: ${log.join(' | ')}`)
    assert(await t.srv.bag('iron_ingot') >= 4, 'the server should give it the iron')
    return `${said} Then: ${log.join(' | ')}`
  },
  async labels (t) { // a FREE chest with a sign, a sign of its own, reading a sign
    await t.give('chest', 1); await t.give('oak_sign', 3); await t.give('bread', 40); await t.give('cobblestone', 130)
    t.agent.places.setHome(t.at, String(t.bot.game.dimension))
    const said = await t.run('setUpChest', { use: 'share' })
    const c = t.agent.together.home.chests.at(-1) // the one just put down (a world used before remembers older ones)
    const sign = t.bot.findBlock({ matching: (b) => /sign/.test(b.name), maxDistance: 8 })
    assert(sign, 'there should be a sign')
    const text = await t.srv.data(`block ${sign.position.x} ${sign.position.y} ${sign.position.z} front_text.messages`)
    assert(/free/i.test(text || ''), `the server's sign says ${text}`)
    const inside = await t.srv.data(`block ${c.x} ${c.y} ${c.z} Items`)
    assert(/count/.test(inside || ''), `the FREE chest should hold something: ${inside}`)
    await t.run('writeSign', { text: 'Wanderers place, come in' })
    const signs = await t.run('readSigns', {})
    if (opt('verbose')) for (const q of t.bot.findBlocks({ matching: (b) => /sign|chest/.test(b.name), maxDistance: 12, count: 9 })) console.log('    ', q.toString(), t.bot.blockAt(q).name, JSON.stringify(t.bot.blockAt(q).getProperties()), await t.srv.data(`block ${q.x} ${q.y} ${q.z} front_text.messages`))
    assert(/come in/i.test(signs) && /free/i.test(signs), `reads the signs as: ${signs}`)
    return `${said} | ${signs}`
  },
  async craft (t) { // logs → planks → table → sticks → pickaxe, all by hand in the grids
    await t.give('oak_log', 6)
    const log = await t.obtain('wooden_pickaxe', 1)
    assert(await t.srv.bag('wooden_pickaxe') === 1, `the server should have the pickaxe: ${log.join(' | ')}`)
    const grid = t.bot.inventory.slots.slice(0, 5).filter(Boolean)
    assert(!grid.length, `nothing may stay in the crafting grid: ${grid.map((i) => i.name)}`)
    return `${log.join(' | ')} | by hand: ${JSON.stringify(t.bot._craftStats || {})}`
  },
  async smelt (t) {
    t.srv.set(t.place(4, 0, 1), 'furnace[facing=west]')
    await t.give('raw_iron', 2); await t.give('coal', 2)
    const said = await t.run('smeltItem', { itemName: 'raw_iron', count: 2, waitSeconds: 40 })
    assert(await t.srv.bag('iron_ingot') === 2, `the server should have 2 iron ingots (${said})`)
    return said
  },
  async fuel (t) { // little to burn: a stick, planks, then nothing. It feeds the fire and says so when it can't
    t.srv.set(t.place(4, 0, 1), 'furnace[facing=west]')
    await t.give('raw_iron', 5); await t.give('stick', 1); await t.give('oak_planks', 2)
    const said = await t.timed('smeltItem', { itemName: 'raw_iron', count: 5, waitSeconds: 60 })
    const [ingots, raw] = [await t.srv.bag('iron_ingot'), await t.srv.bag('raw_iron')]
    assert(ingots === 3 && raw === 2 && /fire went out/.test(said), `three cook on that, two come back; the server says ${ingots} and ${raw} (${said})`)
    return said
  },
  async bed (t) {
    t.srv.fill(t.place(4, 0, 0), t.place(4, 0, 0), 'white_bed[part=foot,facing=east]'); t.srv.set(t.place(5, 0, 0), 'white_bed[part=head,facing=east]')
    t.srv.cmd('time set 13500'); t.srv.cmd('gamerule advance_time true'); await wait(700)
    let slept = null
    const poll = (async () => { for (let i = 0; i < 40 && !slept; i++) { slept = await t.srv.data(`entity ${NAME} sleeping_pos`) || await t.srv.data(`entity ${NAME} SleepingX`); await wait(400) } })()
    const said = await t.run('sleepInBed', {})
    await poll
    t.srv.cmd('gamerule advance_time false'); t.srv.cmd('time set 1000')
    assert(slept, `the server never had it in the bed (${said})`)
    return `${said} | server: sleeping at ${slept}`
  },
  async cave (t) { // stairs, corner, ladder, water: in, out the way it knows, back in
    const way = await require('./cave').digCave(t.at, async (x, y, z, name, state) => t.srv.set({ x, y, z }, name, state ? `[${Object.entries(state).map(([k, v]) => `${k}=${v}`)}]` : ''), { water: 'wade', drop: false })
    await wait(800)
    const log = []
    for (const p of way) log.push(await t.timed('moveToBlock', { ...p, range: 1 }))
    log.push(await t.timed('goBackTo', { place: 'surface' }))
    assert(t.bot.entity.position.y >= FEET - 0.1, `should be outside: ${t.bot.entity.position}`)
    log.push(await t.timed('goBackTo', { place: 'back' }))
    return log.join(' | ')
  },
  async swim (t) { // across a lake 30 long and 6 deep, then something off the bottom
    t.srv.cmd('kill @e[type=!player]'); t.srv.cmd('time set 1000')
    t.srv.fill(t.place(4, -7, -6), t.place(34, -1, 6), 'water'); await wait(600)
    t.done(() => t.srv.fill(t.place(4, -7, -6), t.place(34, -1, 6), 'dirt'))
    const log = [await t.timed('moveToBlock', { x: t.at.x + 38, y: t.at.y, z: t.at.z, range: 1 })]
    await t.give('iron_pickaxe', 1)
    t.srv.set(t.place(28, -7, 0), 'gold_ore'); t.srv.set(t.place(20, -7, 3), 'gold_ore'); await wait(300)
    log.push(await t.timed('mineBlock', { blockType: 'gold_ore', count: 2 }))
    assert(await t.srv.bag('raw_gold') === 2, `the server should have the raw gold: ${log.join(' | ')}`)
    log.push(await t.timed('moveToBlock', { x: t.at.x + 38, y: t.at.y, z: t.at.z, range: 1 }))
    return `${log.join(' | ')} | health ${t.bot.health}`
  },
  async down (t) { // 24 down through solid rock to a spot it is told to go to, and up again
    await t.give('iron_pickaxe', 1); await t.give('torch', 16)
    const log = [await t.timed('moveToBlock', { x: t.at.x + 8, y: t.at.y - 24, z: t.at.z + 3, range: 1 })]
    log.push(await t.timed('goBackTo', { place: 'surface' }))
    return log.join(' | ')
  },
  async doors (t) { // a small room with a door: in, and the door shut behind it
    const a = t.place(6, 0, -2)
    t.srv.fill(a, t.place(11, 3, 3), 'air strict'); await wait(2500) // (an old door breaking is something it would go and look at)
    t.srv.fill(a, t.place(11, 3, 3), 'oak_planks'); t.srv.fill(t.place(7, 0, -1), t.place(10, 2, 2), 'air')
    t.srv.set(t.place(6, 0, 0), 'oak_door[half=lower,facing=east] strict'); t.srv.set(t.place(6, 1, 0), 'oak_door[half=upper,facing=east] strict'); await wait(500)
    const log = [await t.timed('moveToBlock', { x: t.at.x + 9, y: t.at.y, z: t.at.z + 1, range: 1 })]
    await wait(1500)
    assert(t.bot.entity.position.x > t.at.x + 6.8, 'should be inside')
    const shut = await t.srv.is(t.place(6, 0, 0), 'oak_door[open=false]')
    log.push(await t.timed('moveToBlock', { x: t.at.x + 1, y: t.at.y, z: t.at.z, range: 1 }))
    return `${log.join(' | ')} | door shut behind it: ${shut}`
  },
  async fight (t) { // a zombie with a sword, then with only a pickaxe
    const log = []
    for (const [weapon, mob] of [['iron_sword', 'zombie'], ['stone_pickaxe', 'zombie'], ['iron_sword', 'skeleton']]) {
      t.srv.cmd(`clear ${NAME}`); await t.give(weapon, 1); t.srv.cmd('time set 18000'); t.srv.cmd(`effect give ${NAME} instant_health 1 5`); await wait(1500) // (in the last of the sun it would burn)
      t.srv.cmd(`summon ${mob} ${t.at.x + 7} ${t.at.y} ${t.at.z} {Tags:["foe"],PersistenceRequired:1b}`); await wait(900)
      const e = Object.values(t.bot.entities).find((x) => x.name === mob)
      assert(e, `the ${mob} should be there`)
      const from = t.bot.health
      const said = await t.timed('attackTarget', { entityId: e.id, maxSeconds: 30 })
      await wait(1300) // (a dead one lies there for a second)
      const alive = await t.srv.ask('execute if entity @e[tag=foe]', /^Test (passed|failed)/)
      log.push(`${weapon} vs ${mob}: ${said}, health ${from} → ${t.bot.health}, ${alive?.[1] === 'passed' ? 'still alive' : 'dead'}`)
      t.srv.cmd('kill @e[tag=foe]'); await wait(300)
    }
    t.srv.cmd('time set 1000'); t.srv.cmd(`effect give ${NAME} instant_health 1 5`)
    assert(log.filter((l) => / dead$/.test(l)).length >= 2, log.join(' | '))
    return log.join(' | ')
  },
  async hunt (t) { // dinner on the run: an animal that is hit bolts, and somebody with only fists has to keep up with it
    const log = []
    for (const [weapon, mob] of [['', 'sheep'], ['wooden_pickaxe', 'cow'], ['stone_sword', 'pig'], ['', 'chicken']]) {
      t.srv.cmd(`clear ${NAME}`); if (weapon) await t.give(weapon, 1)
      t.srv.cmd(`summon ${mob} ${t.at.x + 7} ${t.at.y} ${t.at.z} {Tags:["prey"],PersistenceRequired:1b}`); await wait(900)
      const e = Object.values(t.bot.entities).filter((x) => x.name === mob).sort((a, b) => a.position.distanceTo(t.bot.entity.position) - b.position.distanceTo(t.bot.entity.position))[0]
      assert(e, `the ${mob} should be there`)
      const st = t.bot._vanilla?.stats || {}; const before = { ...st }
      const row = []; const t0 = Date.now()
      const tick = setInterval(() => { if (e.isValid) row.push(`${((Date.now() - t0) / 1000).toFixed(1)}:${e.position.distanceTo(t.bot.entity.position).toFixed(1)}${t.bot.pathfinder.goal ? 'p' : ''}${t.bot.getControlState('sprint') ? 's' : ''}`) }, 250)
      const said = await t.timed('attackTarget', { entityId: e.id, maxSeconds: 20 }); clearInterval(tick)
      await wait(1300)
      const alive = await t.srv.ask('execute if entity @e[tag=prey]', /^Test (passed|failed)/)
      log.push(`${weapon || 'fists'} vs ${mob}: ${said}, ${alive?.[1] === 'passed' ? 'still alive' : 'dead'}`)
      if (opt('verbose')) console.log(`  ${weapon || 'fists'} vs ${mob}`, row.join(' '), JSON.stringify(Object.fromEntries(Object.entries(st).filter(([k, v]) => typeof v === 'number' && v !== before[k]).map(([k, v]) => [k, v - (before[k] || 0)]))))
      t.srv.cmd('kill @e[tag=prey]'); t.srv.cmd('kill @e[type=item]'); await wait(300)
    }
    assert(log.every((l) => / dead$/.test(l)), log.join(' | '))
    return log.join(' | ')
  },
  async hide (t) { // shut in with a zombie outside: no harm done, and out again
    await t.give('stone_pickaxe', 1); await t.give('cobblestone', 20); t.srv.cmd('time set 18000')
    const log = [await t.timed('hide', {})]
    t.srv.cmd(`summon zombie ${t.at.x + 5} ${t.at.y} ${t.at.z} {Tags:["foe"],PersistenceRequired:1b}`)
    const from = t.bot.health
    await wait(12000)
    const kept = t.bot.health
    t.srv.cmd('kill @e[tag=foe]'); t.srv.cmd('time set 1000')
    log.push(await t.timed('comeOut', {}))
    assert(kept >= from - 0.5, `hurt while shut in: ${from} → ${kept} (${log.join(' | ')})`)
    return `${log.join(' | ')} | health ${from} → ${kept} with a zombie outside for 12 s`
  },
  async build (t) { // bridging, pillaring up, digging down and out: blocks placed from a jump and over an edge
    t.srv.fill(t.place(4, -9, -3), t.place(12, -1, 3), 'air'); await wait(400)
    await t.give('cobblestone', 64); await t.give('iron_pickaxe', 1)
    const log = [await t.timed('moveToBlock', { x: t.at.x + 15, y: t.at.y, z: t.at.z, range: 1 })]
    log.push(await t.timed('pillarUp', { height: 5 }))
    log.push(`now ${(t.bot.entity.position.y - FEET).toFixed(1)} up`)
    return log.join(' | ')
  },
  async forget (t) { // it remembers where it saw iron, and no longer once it has taken the last of it
    const seen = () => t.agent.places.seen.find((x) => x.kind === 'iron ore' && Math.abs(x.x - t.at.x) < 24)
    t.agent.places.seen = t.agent.places.seen.filter((x) => x.kind !== 'iron ore')
    // The second one stands behind a wall: out of sight from where it takes the first.
    t.srv.set(t.place(4, 0, 0), 'iron_ore'); t.srv.set(t.place(4, 0, 4), 'iron_ore'); t.srv.fill(t.place(0, 0, 2), t.place(8, 2, 2), 'stone'); await t.give('stone_pickaxe', 1)
    for (let k = 0; k < 20 && !seen(); k++) { t.agent.noteSightings(t.agent.perception.snapshot()); await wait(300) }
    assert(seen(), 'it should have noticed the iron ore in front of it')
    await t.timed('mineBlock', { blockType: 'iron_ore', count: 1, exact: true }); await wait(2500)
    const left = t.bot.findBlock({ matching: t.bot.registry.blocksByName.iron_ore.id, maxDistance: 16 })
    assert(left && seen() && seen().z === left.position.z, `one is left and it should remember that one: ${JSON.stringify(seen())}`)
    const said = await t.timed('mineBlock', { blockType: 'iron_ore', count: 1, exact: true })
    // One sealed in the ground under its feet: no player could know of it.
    const p = t.bot.entity.position.floored(); t.srv.set({ x: p.x, y: p.y - 3, z: p.z }, 'iron_ore'); await wait(2500)
    assert(!t.agent.perception.snapshot().nearbyBlocks.iron_ore, 'it should not know of iron sealed in the ground')
    assert(!seen(), `both are gone, it still remembers ${JSON.stringify(seen())}`)
    return said
  },
  async shaft (t) { // a 2x1 shaft past a cave pocket, coal and a diamond in its walls, with a stone pickaxe
    t.srv.fill(t.place(-12, -20, -12), t.place(12, -1, 12), 'stone')
    t.srv.fill(t.place(-2, -6, -2), t.place(2, -5, 2), 'air')
    for (const y of [-3, -11]) t.srv.fill(t.place(-2, y, -2), t.place(2, y, 2), 'coal_ore')
    t.srv.fill(t.place(-12, -9, -12), t.place(12, -9, 12), 'diamond_ore'); await wait(1500)
    await t.give('stone_pickaxe', 3); await t.give('torch', 8)
    const y0 = t.bot.entity.position.y; const began = Date.now(); let left = null
    const watch = setInterval(() => { const y = t.bot.entity.position.y; if (y0 - y >= 11 && left === null) left = (Date.now() - began) / 1000 }, 100)
    t.done(() => clearInterval(watch))
    // 11 levels take 40-60 s here, most of it the ore in the way: up to 13 coal, and two diamonds at 3.7 s each.
    const said = await t.timed('stripMine', { ore: 'iron', minutes: 1.25, count: 3, way: 'shaft' })
    const [coal, diamonds] = [await t.srv.bag('coal'), await t.srv.bag('diamond')]
    assert(left !== null, `11 levels in 75 s, it got ${(y0 - t.bot.entity.position.y).toFixed(0)} (${said})`)
    assert(diamonds === 0 && coal > 0 && coal <= 20, `coal for its needs and no more: ${coal} coal, ${diamonds} diamonds`)
    return `${said} | 11 levels down after ${left.toFixed(1)} s, now at ${(t.bot.entity.position.y - y0).toFixed(0)}, ${coal} coal`
  },
  async pit (t) { // at the bottom of its own 2x1 shaft: put a table down, make something, and out at the top again
    t.srv.fill(t.place(-9, -20, -9), t.place(9, -1, 9), 'stone'); await wait(1200)
    t.agent.places.stations = []; await t.give('iron_pickaxe', 1); await t.give('oak_log', 3); await t.give('cobblestone', 20)
    const log = [await t.timed('stripMine', { ore: 'iron', minutes: 0.35, count: 3, way: 'shaft' })]
    const deep = t.at.y - t.bot.entity.position.y
    assert(deep >= 5, `only ${deep.toFixed(1)} down (${log[0]})`)
    log.push(await t.timed('craftItem', { itemName: 'stone_pickaxe', count: 1 }))
    assert(await t.srv.bag('stone_pickaxe') === 1, `the server should have the pickaxe (${log.join(' | ')})`)
    log.push(await t.timed('goBackTo', { place: 'surface' }))
    assert(t.bot.entity.position.y >= t.at.y - 1.1, `it should be out at the top: ${(t.at.y - t.bot.entity.position.y).toFixed(1)} below (${log.join(' | ')})`)
    return `${deep.toFixed(0)} down | ${log.slice(1).join(' | ')}`
  },
  async perch (t) { // up out of a shaft while standing on its own furnace: a click on that opens it, unless it sneaks
    t.srv.fill(t.place(-6, -14, -6), t.place(6, -1, 6), 'stone'); t.srv.fill(t.place(0, -12, 0), t.place(1, -1, 0), 'air')
    t.srv.set(t.place(0, -12, 0), 'furnace'); t.srv.set(t.place(1, -12, 0), 'crafting_table')
    await t.give('cobblestone', 40); await t.give('iron_pickaxe', 1)
    t.srv.cmd(`tp ${NAME} ${t.at.x + 0.5} ${t.at.y - 11} ${t.at.z + 0.5}`); await wait(1500)
    let opened = 0
    const count = () => { opened++ }
    t.bot.on('windowOpen', count); t.done(() => t.bot.removeListener('windowOpen', count))
    const said = await t.timed('climbOut', { maxHeight: 14 })
    const up = t.bot.entity.position.y
    t.srv.cmd(`tp ${NAME} ${t.at.x + 0.5} ${t.at.y + 0.1} ${t.at.z + 3.5}`); t.srv.fill(t.place(0, -11, 0), t.place(1, -1, 0), 'air'); await wait(800)
    t.srv.cmd(`tp ${NAME} ${t.at.x + 1.5} ${t.at.y - 11} ${t.at.z + 0.5}`); await wait(1500)
    const t0 = Date.now()
    const walked = await t.timed('moveToBlock', { x: t.at.x + 4, y: t.at.y, z: t.at.z })
    assert(up >= t.at.y - 1.1 && t.bot.entity.position.y >= t.at.y - 1.1, `it should be out both times: ${up}, ${t.bot.entity.position.y} (${said} | ${walked})`)
    assert(opened === 0, `${opened} windows opened by mistake`)
    return `${said} | ${walked} (${((Date.now() - t0) / 1000).toFixed(1)} s)`
  },
  async gravel (t) { // stairs down that begin under a bank of gravel: it comes down into every step; and buried by it outright
    t.srv.fill(t.place(-9, -12, -9), t.place(9, 1, 9), 'stone'); t.srv.fill(t.place(-9, 2, -9), t.place(9, 5, 9), 'gravel')
    t.srv.set(t.place(0, 2, 0), 'stone')
    t.srv.fill(t.at, t.place(0, 1, 0), 'air'); t.srv.cmd(`tp ${NAME} ${t.at.x + 0.5} ${t.at.y} ${t.at.z + 0.5}`)
    t.done(() => { t.srv.fill(t.place(-9, 0, -9), t.place(9, 5, 9), 'air') })
    await wait(1200); await t.give('stone_pickaxe', 2); await t.give('stone_shovel', 1)
    t.agent.lastHurtAt = 0; let low = 20
    const watch = setInterval(() => { low = Math.min(low, t.bot.health) }, 50); t.done(() => clearInterval(watch))
    const said = await t.timed('stripMine', { ore: 'iron', minutes: 0.6, count: 3, way: 'staircase' })
    assert(low === 20, `it should not have been buried on the way: health down to ${low} (${said})`)
    assert(t.bot.entity.position.y < t.at.y - 3, `it should have got under the gravel: ${t.bot.entity.position.y - t.at.y} (${said})`)
    // Buried: gravel dropped on its head, with a way out beside it.
    const p = t.bot.entity.position.floored()
    t.srv.fill(p, p.offset(1, 7, 0), 'air'); t.srv.fill(p.offset(0, 4, 0), p.offset(0, 7, 0), 'gravel'); await wait(6000)
    const eyes = t.bot.blockAt(t.bot.entity.position.offset(0, 1.62, 0))
    assert(eyes.boundingBox === 'empty' && t.bot.health >= 14, `buried: its head is in ${eyes.name}, health ${t.bot.health}`)
    return `${said} | no harm on the way down; buried on purpose and out again at health ${t.bot.health}`
  },
  async mine (t) { // a staircase to ore in the stone
    await t.give('iron_pickaxe', 1); await t.give('torch', 16); await t.give('bread', 5)
    for (let i = 0; i < 6; i++) t.srv.set(t.place(-6 + 2 * i, -13, (i % 3) - 1), 'iron_ore')
    const said = await t.timed('stripMine', { ore: 'stone', count: 12, minutes: 1 })
    assert(await t.srv.bag('cobblestone') >= 8, `the server should have the cobblestone (${said})`)
    return said
  },
  async stone (t) { // stone for a furnace, from a hole in the rock it stands in
    t.srv.fill(t.place(-5, -7, -5), t.place(5, 1, 5), 'stone'); t.srv.fill(t.place(-1, 0, 0), t.place(1, 2, 0), 'air'); t.srv.fill(t.place(0, -2, 0), t.place(0, -1, 0), 'air'); await wait(800)
    t.done(() => t.srv.fill(t.place(-5, 0, -5), t.place(5, 1, 5), 'air'))
    await t.give('stone_pickaxe', 1)
    const said = await t.timed('mineBlock', { blockType: 'stone', count: 14, exact: true })
    const got = await t.srv.bag('cobblestone')
    const stood = t.bot.findBlocks({ matching: t.bot.registry.blocksByName.cobblestone.id, maxDistance: 16, count: 9 }).length
    assert(got + stood >= 13, `the server should have the cobblestone, it has ${got} and ${stood} stand in the hole; left lying: ${Object.values(t.bot.entities).filter((e) => e.name === 'item').map((e) => e.position.minus(t.bot.entity.position).toString()).join(' ')} (${said})`)
    assert(!/Could not reach/.test(said), said)
    return said
  },
  async gap (t) { // a walled walkway with five blocks of its floor missing: over it by laying blocks
    t.srv.fill(t.place(2, 0, -1), t.place(16, 7, 1), 'stone'); t.srv.fill(t.place(3, 5, 0), t.place(15, 7, 0), 'air')
    t.srv.fill(t.place(7, 0, 0), t.place(11, 4, 0), 'air')
    t.done(() => t.srv.fill(t.place(2, 0, -1), t.place(16, 7, 1), 'air'))
    t.srv.cmd(`tp ${NAME} ${t.at.x + 4}.5 ${t.at.y + 5} ${t.at.z}.5`); await wait(800)
    await t.give('cobblestone', 32)
    const said = await t.timed('moveToBlock', { x: t.at.x + 14, y: t.at.y + 5, z: t.at.z, range: 1 })
    assert(t.bot.entity.position.x > t.at.x + 12, `should be across (${said})`)
    let laid = 0
    for (let x = 7; x <= 11; x++) if (await t.srv.is(t.place(x, 4, 0), 'cobblestone')) laid++
    return `${said} | laid ${laid}`
  },
  async tree (t) { // on top of a tree with empty hands: logs through the leaves, and a crafting table in the hole it makes
    const persist = 'oak_leaves[persistent=true]'
    t.srv.fill(t.place(-3, 2, -3), t.place(3, 5, 3), persist); t.srv.fill(t.place(0, -1, 0), t.place(0, 4, 0), 'oak_log')
    t.srv.cmd(`tp ${NAME} ${t.at.x}.5 ${t.at.y + 6} ${t.at.z}.5`); await wait(900)
    t.done(() => t.srv.fill(t.place(-3, 0, -3), t.place(3, 6, 3), 'air'))
    const said = await t.timed('mineBlock', { blockType: 'log', count: 3 })
    const made = await t.timed('craftItem', { itemName: 'wooden_pickaxe', count: 1 })
    assert(await t.srv.bag('wooden_pickaxe') === 1, `the server should have the pickaxe (${said} | ${made})`)
    return `${said} | ${made}`
  },
  async stump (t) { // on top of the two logs left of its own tree: the ground for the crafting table is two below its feet
    t.srv.fill(t.at, t.place(0, 1, 0), 'birch_log'); t.srv.cmd(`tp ${NAME} ${t.at.x + 0.5} ${t.at.y + 2} ${t.at.z + 0.5}`); await wait(900)
    await t.give('birch_log', 3)
    const made = await t.timed('craftItem', { itemName: 'wooden_pickaxe', count: 1 })
    assert(await t.srv.bag('wooden_pickaxe') === 1, `the server should have the pickaxe (${made})`)
    return made
  },
  async worn (t) { // down a mine with a pickaxe nearly through and wooden ones that take no ore
    t.srv.cmd(`give ${NAME} stone_pickaxe[damage=112]`); await t.give('wooden_pickaxe', 1); await t.give('cobblestone', 40); await t.give('oak_log', 3)
    t.bot._stripMine = null // it stops for this once in five minutes
    const said = await t.timed('stripMine', { ore: 'iron', minutes: 1 })
    assert(/nearly worn out/.test(said), `it should have stopped for a new one (${said})`)
    const step = t.agent.brain.choreStep(t.agent.executor.availableTools())
    assert(step?.action.args.itemName === 'stone_pickaxe', `next would be ${JSON.stringify(step?.action)}`)
    const made = await t.timed(step.action.name, step.action.args)
    const n = await t.srv.bag('stone_pickaxe')
    assert(n === 2, `two on the server now, not ${n} (${made}): ${n === 2 ? '' : await t.srv.data(`entity ${NAME} Inventory`)}`)
    return `${said} | ${made}`
  },
  async farm (t) {
    t.srv.set(t.place(6, -1, 0), 'water'); await t.give('iron_hoe', 1); await t.give('wheat_seeds', 9)
    const said = await t.timed('plantCrops', { crop: 'wheat', size: 6 })
    let n = 0
    for (let x = 1; x <= 11; x++) for (let z = -5; z <= 5; z++) if (t.bot.blockAt(new Vec3(t.at.x + x, t.at.y, t.at.z + z))?.name === 'wheat') n++
    assert(n >= 4, `only ${n} wheat planted (${said})`)
    t.srv.cmd(`fill ${t.at.x + 1} ${t.at.y} ${t.at.z - 5} ${t.at.x + 11} ${t.at.y} ${t.at.z + 5} wheat[age=7] replace wheat`); await wait(400)
    const got = await t.timed('harvestCrops', {})
    assert(await t.srv.bag('wheat') >= 3, `the server should have wheat (${got})`)
    return `${said} | ${got}`
  },
  async breed (t) {
    for (const x of [4, 6]) t.srv.cmd(`summon cow ${t.at.x + x} ${t.at.y} ${t.at.z} {Tags:["herd"]}`)
    await t.give('wheat', 4); await wait(600)
    const said = await t.timed('breedAnimals', { animal: 'cow' })
    await wait(4000)
    const baby = await t.srv.ask('execute if entity @e[type=cow,nbt={Age:-24000},distance=..100]', /^Test (passed|failed)/) // (from the console: any)
    const young = Object.values(t.bot.entities).filter((e) => e.name === 'cow').length
    t.srv.cmd('kill @e[type=cow]')
    assert(young >= 3 || baby?.[1] === 'passed', `no calf (${said})`)
    return `${said} | cows now: ${young}`
  },
  async boat (t) {
    t.srv.fill(t.place(4, -2, -8), t.place(60, -1, 8), 'water'); await t.give('oak_boat', 1); await wait(800)
    const log = [await t.timed('rideTo', { x: t.at.x + 63, z: t.at.z, by: 'boat' })]
    log.push(`ended ${Math.round(Math.abs(t.at.x + 63 - t.bot.entity.position.x))} blocks short, boat ${t.bot.inventory.items().some((i) => i.name === 'oak_boat') ? 'taken along' : 'left there'}`)
    assert(!t.bot.vehicle, `still sitting in it (${log.join(' | ')})`)
    return log.join(' | ')
  },
  async horse (t) {
    t.srv.cmd(`summon horse ${t.at.x + 4} ${t.at.y} ${t.at.z} {Tame:1b,Tags:["nag"],equipment:{saddle:{id:"minecraft:saddle",count:1}}}`); await wait(800)
    const log = [await t.timed('mountUp', { target: 'horse' })]
    log.push(await t.timed('rideTo', { x: t.at.x + 60, z: t.at.z + 5, by: 'horse' }))
    log.push(await t.timed('dismount', {}))
    assert(!t.bot.vehicle, 'still on it')
    t.srv.cmd('kill @e[tag=nag]')
    return log.join(' | ')
  },
  async portal (t) {
    // Holes all round, as it leaves them itself when it digs up something to stand on: the spot is a few steps off.
    for (let x = -7; x <= 7; x++) for (let z = -7; z <= 7; z++) if ((x + z) % 3 === 0 && (x || z)) t.srv.set(t.place(x, -1, z), 'air')
    t.done(() => { for (let y = -1; y < 7; y++) t.srv.fill(t.place(-20, y, -20), t.place(24, y, 20), y < 0 ? 'grass_block' : 'air') })
    await t.give('obsidian', 14); await t.give('flint_and_steel', 1)
    const log = [await t.timed('buildNetherPortal', {})]
    log.push(await t.timed('enterPortal', {}))
    const dim = await t.srv.data(`entity ${NAME} Dimension`)
    t.srv.cmd(`execute in minecraft:overworld run tp ${NAME} ${t.at.x} ${t.at.y} ${t.at.z}`); await wait(3000)
    assert(/nether/.test(dim || ''), `the server has it in ${dim} (${log.join(' | ')})`)
    return `${log.join(' | ')} | server: ${dim}`
  },
  async enchant (t) {
    const p = t.place(5, 0, 0)
    t.srv.set(p, 'enchanting_table'); for (let z = -2; z <= 2; z++) t.srv.fill(t.place(7, 0, z), t.place(7, 1, z), 'bookshelf')
    t.srv.cmd(`experience add ${NAME} 30 levels`); await t.give('lapis_lazuli', 10); await t.give('iron_pickaxe', 1); await wait(500)
    const said = await t.timed('enchantItem', { itemName: 'iron_pickaxe' })
    const inv = await t.srv.data(`entity ${NAME} Inventory`)
    assert(/enchantments/.test(inv || ''), `not enchanted (${said})`)
    return said
  },
  async anvil (t) {
    t.srv.set(t.place(4, 0, 0), 'anvil'); t.srv.cmd(`experience add ${NAME} 30 levels`)
    t.srv.cmd(`give ${NAME} iron_pickaxe[damage=200]`); await t.give('iron_ingot', 4); await wait(500)
    const said = await t.timed('useAnvil', { itemName: 'iron_pickaxe' })
    const inv = await t.srv.data(`entity ${NAME} Inventory`)
    assert(!/"minecraft:damage": 200/.test(inv || ''), `still worn (${said}): ${inv}`)
    return said
  },
  async brew (t) {
    t.srv.set(t.place(4, 0, 0), 'brewing_stand')
    t.srv.cmd(`give ${NAME} potion[potion_contents={potion:"minecraft:water"}] 3`)
    for (const [i, n] of [['nether_wart', 1], ['sugar', 1], ['blaze_powder', 1]]) await t.give(i, n)
    const said = await t.timed('brewPotion', { effect: 'speed' })
    const inv = await t.srv.data(`entity ${NAME} Inventory`)
    assert(/swiftness/.test(inv || ''), `no speed potion (${said})`)
    return said
  },
  async trade (t) {
    t.srv.cmd(`summon villager ${t.at.x + 4} ${t.at.y} ${t.at.z} {Tags:["shop"],NoAI:1b,VillagerData:{profession:"minecraft:farmer",level:2,type:"minecraft:plains"},Offers:{Recipes:[{buy:{id:"minecraft:emerald",count:1},sell:{id:"minecraft:bread",count:6},maxUses:16}]}}`)
    await t.give('emerald', 3); await wait(700)
    const said = await t.timed('tradeWithVillager', { want: 'bread', count: 12 })
    const n = await t.srv.bag('bread')
    t.srv.cmd('kill @e[tag=shop]')
    assert(n === 12, `the server has ${n} bread on it (${said})`)
    return said
  },
  async wear (t) { // armour on, shield up in the off hand, the hotbar in order
    for (const i of ['iron_helmet', 'iron_chestplate', 'shield', 'iron_sword', 'cobblestone']) await t.give(i, 1)
    const log = [await t.timed('equipItem', { itemName: 'iron_chestplate', destination: 'torso' }), await t.timed('equipItem', { itemName: 'shield', destination: 'off-hand' }), await t.timed('equipItem', { itemName: 'iron_sword' })]
    const worn = await t.srv.data(`entity ${NAME} equipment`)
    assert(/iron_chestplate/.test(worn || '') && /shield/.test(worn || ''), `the server has it wearing ${worn}`)
    return log.join(' | ')
  },
  async gear (t) { // does it know what its enchanted things do?
    t.srv.cmd(`give ${NAME} iron_pickaxe[enchantments={efficiency:4,unbreaking:3}]`); t.srv.cmd(`give ${NAME} iron_helmet[enchantments={aqua_affinity:1,respiration:3}]`); t.srv.cmd(`give ${NAME} iron_boots[enchantments={feather_falling:4,depth_strider:2}]`); await wait(800)
    if (opt('raw')) for (const i of t.bot.inventory.items()) console.log('   raw', i.name, JSON.stringify(i.componentMap?.get('enchantments') ?? null).slice(0, 400))
    for (const i of ['iron_helmet', 'iron_boots', 'iron_pickaxe']) await t.run('equipItem', { itemName: i })
    const told = [5, 8].map((s) => t.bot.inventory.slots[s]).concat(t.bot.heldItem).map((i) => `${i?.name}: ${(Array.isArray(i?.enchants) ? i.enchants : []).map((e) => `${e.name} ${e.lvl}`).join(', ')}`)
    const want = ['aqua_affinity 1', 'respiration 3', 'feather_falling 4', 'depth_strider 2', 'efficiency 4', 'unbreaking 3']
    const ms = t.bot.digTime(new (require('prismarine-block')(t.bot.registry))(t.bot.registry.blocksByName.iron_ore.id, 0, 0))
    t.srv.set(t.place(2, 1, 0), 'iron_ore'); await wait(400)
    const said = await t.timed('mineBlock', { blockType: 'iron_ore', count: 1 })
    assert(want.every((w) => told.join().includes(w)), `reads ${told.join(' | ')}`)
    return `${told.join(' | ')} | iron ore in ${ms} ms | ${said}`
  },
  async hand (t) { // things to another player
    const mate = await t.mate()
    await t.give('bread', 8)
    const said = await t.timed('giveItem', { playerName: 'Tester', itemName: 'bread', count: 5 })
    await wait(2500)
    const n = await t.srv.bag('bread', 'Tester')
    assert(n === 5, `Tester has ${n} bread on the server (${said}); Tester stands at ${mate.entity.position}`)
    return said
  },
  async lead (t) { // out of a cave with someone following
    const way = await require('./cave').digCave(t.at, async (x, y, z, name, state) => t.srv.set({ x, y, z }, name, state ? `[${Object.entries(state).map(([k, v]) => `${k}=${v}`)}]` : ''), { water: 'wade' })
    await wait(800)
    for (const p of way) await t.run('moveToBlock', { ...p, range: 1 })
    const mate = await t.mate({ follow: true })
    const said = await t.timed('guidePlayer', { playerName: 'Tester', place: 'surface' })
    return `${said} | Tester ${mate.entity.position.distanceTo(t.bot.entity.position).toFixed(1)} blocks from it, at y ${mate.entity.position.y.toFixed(0)}`
  },
  async team (t) { // a manhunt set up in chat, two runners against the bot and Lee, who says where the far one is
    const { Alex, Kim, Lee } = await t.people({ Alex: [12, 0, 3], Kim: [70, 0, 10], Lee: [3, 0, -3] })
    await t.give('iron_sword', 1); await t.give('bread', 8)
    const heard = []
    Lee.on('whisper', (from, m) => heard.push(m))
    const from = t.srv.lines.length
    const slain = (n) => t.srv.lines.slice(from).some((l) => l.startsWith(`${n} was slain by ${NAME}`))
    t.done(() => { t.agent.brain.paused = true; t.agent.together.endHunt('off') })
    Alex.chat(`${NAME} manhunt, me and Kim vs you and Lee, 0 min head start`)
    await wait(1500)
    assert(!t.agent.together.hunt.active, 'Kim has to say yes first')
    Kim.chat('yes')
    assert(await t.soon(() => t.agent.together.hunt.phase === 'hunting', 6000), 'the hunt should be on')
    t.agent.brain.paused = false; t.agent.brain.wake()
    const s = Date.now()
    assert(await t.soon(() => slain('Alex'), 40000), 'Alex, in sight, should be dead by now')
    const first = ((Date.now() - s) / 1000).toFixed(1)
    const k = Kim.entity.position.floored()
    Lee.chat(`Kim is at ${k.x} ${k.y} ${k.z}`)
    assert(await t.soon(() => slain('Kim'), 50000), `Kim should be dead by now: ${t.agent.together.hunt.line()}`)
    await wait(600)
    assert(!t.agent.together.hunt.active, 'and that ends it')
    assert(Lee.health === 20 && !slain('Lee'), `Lee is on its side, health ${Lee.health}`)
    return `Alex after ${first} s, Kim after ${((Date.now() - s) / 1000).toFixed(1)} s, whispered to Lee: ${heard.join(' / ')}`
  },
  async chatter (t) { // what one ordinary line of chat costs, and one look at its options: fifty of each
    const { Kim } = await t.people({ Kim: [9, 0, 2] })
    const { agent } = t
    const cost = (f, n = 50) => { const s = process.hrtime.bigint(); for (let i = 0; i < n; i++) f(i); return Number(process.hrtime.bigint() - s) / 1e6 / n }
    agent.perception.snapshot()
    const line = cost((i) => agent.together.onChat(Kim.username, `that sunset looks nice today number ${i}`, { addressed: false }))
    const trade = cost((i) => agent.together.barterView(Kim.username).wants)
    const options = cost(() => agent.strategyOptions())
    assert(line < 2 && options < 60, `too slow: a line ${line.toFixed(1)} ms, its options ${options.toFixed(1)} ms`)
    return `a line of chat ${line.toFixed(2)} ms, what it could use ${trade.toFixed(1)} ms, its options ${options.toFixed(1)} ms`
  },
  async rooftop (t) { // up on a flat roof five above the ground: down the edge, to dig something at the foot of the wall
    const { bot, srv } = t
    const o = t.place(3, 0, 0)
    srv.fill(o, t.place(7, 4, 4), 'spruce_planks')
    await t.give('stone_shovel')
    srv.cmd(`tp ${NAME} ${o.x + 2.4} ${o.y + 5} ${(o.z - 0.2).toFixed(2)}`); await wait(1200)
    const seen = []
    const note = (r) => seen.push(`${r.status} ${r.path.slice(0, 3).map((n) => `${n.x - o.x},${n.y - o.y},${n.z - o.z}`).join(' ')}`)
    bot.on('path_update', note); t.done(() => bot.off('path_update', note))
    const s = Date.now()
    const at = o.offset(2, -1, -1)
    await t.give('spruce_planks', 64) // (with blocks to bridge with, the planner looks for a way in every direction)
    t.agent.builder.current = { name: 'the step', phase: 'details', steps: [{ x: at.x, y: at.y, z: at.z, role: 'floor', phase: 'details' }], cursor: 0, placed: 0, failed: 0, palette: { floor: 'spruce_planks' }, candidates: { floor: ['PLANKS'] }, origin: { x: o.x, y: o.y, z: o.z }, size: { w: 5, d: 5, h: 4 }, extras: [], materials: {}, missing: {} }
    t.done(() => { t.agent.builder.current = null })
    const plan = t.agent.builder.current
    const res = await t.run('build', { maxBlocks: 5 })
    const p = bot.entity.position
    assert(p.y < o.y + 1, `still up there at ${(p.x - o.x).toFixed(2)},${(p.y - o.y).toFixed(2)},${(p.z - o.z).toFixed(2)} after ${((Date.now() - s) / 1000).toFixed(1)} s: ${res.message || res.error || JSON.stringify(res)}; ${seen.join(' | ')}; ${plan.steps[0].why}; steps ${JSON.stringify(bot._steps.stats)}`)
    assert(await srv.is(at, 'spruce_planks'), `the step is not there: ${plan.steps[0].why}`)
    return `down in ${((Date.now() - s) / 1000).toFixed(1)} s, health ${bot.health}`
  },
  async laying (t) { // how fast a house goes up when everything is in its pockets (seconds a block, and where they go)
    const { bot, srv } = t
    await t.give('stone_shovel'); await t.give('stone_axe')
    for (const x of ['spruce_planks', 'spruce_planks', 'spruce_planks', 'spruce_log', 'cobblestone']) await t.give(x, 64)
    const p = bot.entity.position
    const r = require('../../building').planBuilding(bot, { purpose: 'house', concept: 'cabin', dims: [5, 5], roof: 'flat', porch: false, chimney: false, complexity: 5, seed: 'laying', at: { x: p.x + 6, y: p.y, z: p.z }, materials: { frame: 'spruce_log', wall: 'spruce_planks', floor: 'spruce_planks', roof: 'spruce_planks', foundation: 'cobblestone' } })
    t.agent.builder.current = r.plan
    t.done(() => { t.agent.builder.current = null })
    const spent = {}
    const watch = (o, name, label = name) => { const was = o[name]; o[name] = async function (...a) { const s = Date.now(); try { return await was.apply(this, a) } finally { spent[label] = (spent[label] || 0) + Date.now() - s } }; t.done(() => { o[name] = was }) }
    for (const n of ['equip', 'lookAt', 'placeBlock', 'dig']) watch(bot, n)
    let walk = 0; let last = p.clone()
    const tick = () => { walk += bot.entity.position.distanceTo(last); last = bot.entity.position.clone() }
    bot.on('physicsTick', tick); t.done(() => bot.off('physicsTick', tick))
    const { me, worst } = stepTimes(t, r.plan)
    const until = Date.now() + 75000
    const out = []
    while (t.agent.builder.current && Date.now() < until) {
      const s = Date.now(); const [from, placed] = [r.plan.cursor, r.plan.placed]
      const w = walk; const res = await t.run('build', { maxBlocks: 25 })
      const done = r.plan.steps.slice(from, r.plan.cursor)
      out.push(`${done[0]?.phase}-${done.at(-1)?.phase}: ${r.plan.placed - placed} placed, ${done.filter((x) => x.remove).length} dug, ${((Date.now() - s) / 1000).toFixed(1)} s, walked ${Math.round(walk - w)}${res.ok === false ? ` (${res.error || res.message})` : ''}`)
    }
    const total = 75 - Math.max(0, (until - Date.now()) / 1000)
    assert(r.plan.placed > 20, `only ${r.plan.placed} placed: ${out.join(' | ')}`)
    const bad = r.plan.steps.filter((x) => x.why).map((x) => `${x.phase} ${x.role} ${x.x - r.plan.origin.x},${x.y - r.plan.origin.y},${x.z - r.plan.origin.z}: ${x.attempts}× ${x.why}`)
    return `${r.plan.placed} of ${r.plan.steps.length} in ${total.toFixed(0)} s, ${r.plan.failed} failed${bad.length ? ` (${bad.join('; ')}; it is at ${me()})` : ''}, walked ${Math.round(walk)}. ${out.join(' | ')}. inside: ${Object.entries(spent).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}`).join(', ')}. slowest: ${worst(8)}`
  },
  async together (t) { // a house talked over with someone, the work shared, and built
    const { srv, bot, agent } = t
    const { Kim } = await t.people({ Kim: [6, 0, 0] })
    const heard = []
    Kim.on('chat', (from, m) => { if (from === NAME) heard.push(m) })
    t.done(() => { agent.brain.paused = true; agent.together.joint.current = null; agent.builder.current = null })
    await t.give('stone_shovel'); await t.give('stone_axe'); await t.give('cooked_beef', 8); await t.give('spruce_planks', 64); await t.give('spruce_planks', 64); await t.give('spruce_planks', 32)
    const told = async (l, re) => { const n = heard.length; Kim.chat(l); assert(await t.soon(() => heard.slice(n).some((m) => re.test(m)), 14000), `after "${l}" it said ${heard.slice(n).join(' / ') || 'nothing'}`); await wait(500) }
    await told(`${NAME} lets build a small cabin together`, /\d .*\?$/)
    await told('make it 5x5, spruce with a flat roof', /5x5 spruce .* flat roof/)
    await told('ill get the logs, you get the rest', /./)
    // The logs are Kim's: it has the planks, starts, and asks for them when that is what is missing.
    await told('ok go', /go|on it|starting/)
    const plan = agent.builder.current
    assert(plan && plan.with.includes('Kim'), 'the plan should be under way')
    const { worst } = stepTimes(t, plan)
    agent.brain.paused = false; agent.brain.wake()
    const s = Date.now()
    assert(await t.soon(() => plan.placed > 10, 30000), `it should be building: ${plan.placed} placed, ${agent.executor.current?.name}`)
    const logs = plan.materials.spruce_log || 0
    const asked = await t.soon(() => heard.some((m) => /got the wood/.test(m)), 40000)
    srv.cmd(`give Kim spruce_log ${logs + 4}`)
    await wait(600)
    if (Kim.entity.position.distanceTo(bot.entity.position) > 5) { srv.cmd(`tp Kim ${NAME}`); await wait(600) }
    await Kim.lookAt(bot.entity.position.offset(0, 1.2, 0), true)
    await Kim.toss(Kim.registry.itemsByName.spruce_log.id, null, logs + 4)
    const ok = await t.soon(() => !agent.together.joint.current, 220000)
    assert(ok, `not finished: ${plan.cursor} of ${plan.steps.length}; ${agent.together.joint.line()}; slowest ${worst(14)}; said ${heard.join(' / ')}`)
    // What the server has standing there, against the plan.
    const walls = plan.steps.filter((x) => x.role && !x.optional && !x.fixed)
    let right = 0
    const wrong = []
    const some = walls.filter((_, i) => i % Math.ceil(walls.length / 24) === 0)
    for (const c of some) if (await srv.is(c, plan.palette[c.role])) right++; else wrong.push(`${c.role} at ${c.x} ${c.y} ${c.z}${c.why ? ` (${c.why})` : ''}`)
    assert(right >= some.length - 1, `${right} of ${some.length} blocks checked are right; not: ${wrong.slice(0, 6).join(', ')}`)
    return `${plan.size.w}x${plan.size.d} ${plan.style}, ${plan.placed} blocks in ${Math.round((Date.now() - s) / 1000)} s${asked ? ', asked for the logs' : ''}; ${right} of ${some.length} checked. said: ${heard.join(' / ')}`
  },
  async barter (t) { // a trade settled in chat and swapped by hand; the wrong thing thrown first; then one who never pays
    const { Kim } = await t.people({ Kim: [9, 0, 2] })
    const { agent, srv, bot } = t
    await t.give('diamond', 4)
    srv.cmd('give Kim iron_ingot 30'); srv.cmd('give Kim cobblestone 5'); await wait(800)
    const heard = []
    Kim.on('chat', (from, m) => { if (from === NAME) heard.push(m) })
    t.done(() => { agent.brain.paused = true; agent.together.barter.deal = null })
    const throws = async (item, n) => {
      await Kim.lookAt(bot.entity.position.offset(0, 1.2, 0), true); await wait(150)
      await Kim.toss(Kim.registry.itemsByName[item].id, null, n)
    }
    agent.social.profile('Kim').trust = 50
    Kim.chat(`${NAME} trade you 3 iron for a diamond?`)
    assert(await t.soon(() => agent.together.barter.talk, 4000), `it should name another price; said ${heard}`)
    const price = agent.together.barter.talk.get.count
    await wait(1500)
    Kim.chat(`ok ${price} then`)
    assert(await t.soon(() => agent.together.barter.deal, 3000), 'that is a deal')
    agent.brain.paused = false; agent.brain.wake()
    assert(await t.soon(() => bot.entity.position.distanceTo(Kim.entity.position) < 5, 15000), 'it should come over')
    const s = Date.now()
    await throws('cobblestone', 5)
    assert(await t.soon(async () => false, 100) || await t.soon(() => heard.some((m) => /cobble/.test(m)), 12000), `the wrong thing should be noticed; said ${heard.join(' / ')}`)
    await throws('iron_ingot', price)
    assert(await t.soon(() => !agent.together.barter.deal, 25000), `should be done by now: ${agent.together.barter.line()}`)
    await wait(2500)
    const [iron, gem, back] = [await srv.bag('iron_ingot', NAME), await srv.bag('diamond', 'Kim'), await srv.bag('cobblestone', 'Kim')]
    assert(iron === price && gem === 1 && back === 5, `bot has ${iron} iron, Kim ${gem} diamond and ${back} cobble`)
    const took = ((Date.now() - s) / 1000).toFixed(1)
    // Someone it trusts by now gets the diamond first, and keeps it.
    agent.social.profile('Kim').trust = 80
    await wait(3000)
    Kim.chat(`${NAME} 14 iron for another diamond?`)
    if (await t.soon(() => agent.together.barter.talk, 3000)) { await wait(2500); Kim.chat('ok deal') }
    assert(await t.soon(() => agent.together.barter.deal?.gave, 15000), `the diamond goes first this time: ${agent.together.barter.line()}`)
    await wait(6000)
    assert(bot.entity.position.distanceTo(Kim.entity.position) < 5, 'it should stand there waiting for its iron')
    agent.together.barter.deal.since -= 25000 // no need to sit the patience out twice
    await wait(14000)
    if (agent.together.barter.deal) agent.together.barter.deal.since -= 45000
    assert(await t.soon(() => agent.together.barter.owes('Kim'), 15000), `it should see that nothing came: ${agent.together.barter.line()}`)
    await wait(1500)
    return `${price} iron for a diamond after asking for 3, swapped in ${took} s; the second time Kim owes ${agent.together.barter.owes('Kim').count}, trust ${Math.round(agent.social.profile('Kim').trust)}. said: ${heard.join(' / ')}`
  },
  async runner (t) { // the other way round: Alex comes after it with a sword, and it gets away
    const { Alex } = await t.people({ Alex: [14, 0, 0] })
    t.srv.cmd('give Alex iron_sword 1'); await wait(500)
    t.done(() => { clearInterval(Alex._chase); t.agent.brain.paused = true; t.agent.together.endHunt('off') })
    Alex.chat(`${NAME} can i hunt you? 0 min head start`)
    assert(await t.soon(() => t.agent.together.hunt.phase === 'hunting' && t.agent.together.hunt.runs, 6000), 'it should be the one who runs')
    t.agent.brain.paused = false; t.agent.brain.wake()
    const from = t.bot.entity.position.clone()
    const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
    Alex.loadPlugin(pathfinder); Alex.pathfinder.setMovements(new Movements(Alex))
    await Alex.equip(Alex.inventory.items()[0], 'hand')
    let hits = 0
    let near = 99
    Alex._chase = setInterval(() => {
      const e = Alex.players[NAME]?.entity
      if (!e) return
      const d = e.position.distanceTo(Alex.entity.position)
      near = Math.min(near, d)
      Alex.pathfinder.setGoal(new goals.GoalFollow(e, 1), true)
      if (d < 3 && Date.now() - (Alex._hit || 0) > 650) { Alex._hit = Date.now(); hits++; Alex.lookAt(e.position.offset(0, 1.4, 0), true); Alex.attack(e) }
    }, 100)
    await wait(35000)
    clearInterval(Alex._chase); Alex.pathfinder.setGoal(null)
    const gone = t.bot.entity.position.distanceTo(from)
    const apart = t.bot.entity.position.distanceTo(Alex.entity.position)
    assert(t.agent.together.hunt.active, 'it should still be alive and running')
    assert(gone > 60, `it only got ${gone.toFixed(0)} blocks away in 35 s`)
    Alex.chat('ok i give up')
    assert(await t.soon(() => !t.agent.together.hunt.active, 5000), 'and that ends it')
    return `${gone.toFixed(0)} blocks away after 35 s, ${apart.toFixed(0)} ahead of Alex (closest ${near.toFixed(1)}, ${hits} swings at it), health ${t.bot.health}`
  }
}

// ---- real country (--normal) ----------------------------------------------------------------------------------------
/** Everything it could walk to from here: a flood over standing room, one step up, up to three down. */
function reachable (bot, from, { max = 60000, radius = 100 } = {}) {
  const solid = (x, y, z) => { const b = bot.blockAt(new Vec3(x, y, z), false); return b ? b.boundingBox === 'block' : null }
  const open = (x, y, z) => { const b = bot.blockAt(new Vec3(x, y, z), false); return b ? b.boundingBox === 'empty' && !/lava|fire|water|seagrass|kelp/.test(b.name) : false }
  const stand = (x, y, z) => open(x, y, z) && open(x, y + 1, z) && solid(x, y - 1, z)
  const start = from.floored()
  const seen = new Map([[`${start}`, start]])
  const queue = [start]
  for (let i = 0; i < queue.length && queue.length < max; i++) {
    const p = queue[i]
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = p.x + dx; const z = p.z + dz
      if (Math.abs(x - start.x) > radius || Math.abs(z - start.z) > radius || !open(x, p.y + 1, z)) continue
      for (const dy of [1, 0, -1, -2, -3]) {
        if (dy === 1 && !open(p.x, p.y + 2, p.z)) continue
        if (dy < 0 && !open(x, p.y + dy + 1, z)) break
        if (!stand(x, p.y + dy, z)) continue
        const q = new Vec3(x, p.y + dy, z)
        if (!seen.has(`${q}`)) { seen.set(`${q}`, q); queue.push(q) }
        break
      }
    }
  }
  return queue
}

const wild = {
  async cavern (t) { // down into a real cave, monsters and all, and out again by the way it knows
    const { bot, srv } = t
    let deep = null
    for (let i = 0; i < 8 && !deep; i++) {
      if (i) { srv.cmd(`spreadplayers ${600 * i} ${300 * i} 0 60 false ${NAME}`); await wait(7000) }
      const home = bot.entity.position.y
      deep = reachable(bot, bot.entity.position).filter((p) => p.y < home - 14 && bot.blockAt(p).skyLight === 0).sort((a, b) => a.y - b.y)[0]
      if (deep) console.log(`   a cave ${Math.round(home - deep.y)} deep, ${Math.round(Math.hypot(deep.x - bot.entity.position.x, deep.z - bot.entity.position.z))} away: ${deep}, try ${i + 1}`)
    }
    assert(deep, 'found no cave to walk into')
    await t.give('iron_sword', 1); await t.give('torch', 32); await t.give('bread', 8); await t.give('shield', 1); await t.give('iron_pickaxe', 1)
    srv.cmd('gamerule spawn_monsters true')
    const start = bot.entity.position.clone()
    const log = []
    const go = async (name, args) => {
      for (let k = 0; k < 6; k++) {
        const s = Date.now()
        const r = await t.agent.executor.execute(name, args)
        log.push(`${name}: ${r.ok ? r.message : `[${r.code}] ${r.message}`} (${((Date.now() - s) / 1000).toFixed(1)} s, y ${Math.round(bot.entity.position.y)}, health ${Math.round(bot.health)})`)
        console.log('  ', log[log.length - 1])
        if (r.ok) return true
        const foe = t.agent.threat()?.mobs?.find((m) => ['fight', 'flee'].includes(m.verdict))
        if (foe) { const f = await t.agent.executor.execute(foe.verdict === 'fight' ? 'attackTarget' : 'retreat', foe.verdict === 'fight' ? { entityId: foe.id } : {}); log.push(`${foe.verdict} ${foe.name}: ${f.message}`); console.log('  ', log[log.length - 1]) }
      }
      return false
    }
    assert(await go('moveToBlock', { x: deep.x, y: deep.y, z: deep.z, range: 2 }), 'never got down there')
    assert(await go('goBackTo', { place: 'surface' }), 'never got out')
    const p = bot.entity.position
    return `out at y ${Math.round(p.y)}, ${Math.round(p.distanceTo(start))} from where it set off, light from the sky ${bot.blockAt(p.offset(0, 1, 0))?.skyLight}`
  },
  async light (t) { // does it read the light the server sent? Columns with nothing above them have sky light 15
    const { bot } = t
    const { openSky } = require('../../trail')
    const bad = []; let n = 0
    const me = bot.entity.position.floored()
    for (let dx = -40; dx <= 40; dx += 5) {
      for (let dz = -40; dz <= 40; dz += 5) {
        let y = 200
        while (y > 0 && bot.blockAt(new Vec3(me.x + dx, y, me.z + dz))?.boundingBox === 'empty') y--
        const b = bot.blockAt(new Vec3(me.x + dx, y + 1, me.z + dz))
        if (!b || /water|grass|kelp/.test(b.name)) continue // it gets darker under water
        n++
        if (b.skyLight < 13) bad.push(`${b.position} ${b.name} ${b.skyLight}`)
      }
    }
    console.log(`   at ${me}: sky light ${bot.blockAt(me)?.skyLight}, open sky ${openSky(bot)}; dark open columns:`, bad.slice(0, 12).join(' | '))
    assert(bad.length < n / 20, `${bad.length} of ${n} columns under the open sky read as dark`)
    return `${n - bad.length} of ${n} open columns read as light`
  },
  async alone (t) { // left to itself for a while, with the --llm it was given
    const { bot, agent, srv } = t
    for (const c of ['gamerule spawn_monsters true', 'gamerule spawn_mobs true', 'gamerule advance_time true']) srv.cmd(c)
    const began = Date.now()
    const execute = agent.executor.execute.bind(agent.executor)
    const codes = {}
    let last = Date.now(); let idle = 0
    agent.executor.execute = async (name, args, ...rest) => {
      const s = Date.now(); idle += s - last
      const r = await execute(name, args, ...rest)
      last = Date.now()
      if (!r.ok) codes[r.code] = (codes[r.code] || 0) + 1
      const p = bot.entity?.position?.floored()
      console.log(`   ${((s - began) / 1000).toFixed(0).padStart(4)} s ${name} ${JSON.stringify(args || {}).slice(0, 90)} → ${r.ok ? '' : `[${r.code}] `}${String(r.message).slice(0, 170)} (${((last - s) / 1000).toFixed(1)} s, at ${p}, health ${Math.round(bot.health)})`)
      return r
    }
    let deaths = 0; bot.on('death', () => { deaths++; console.log('   *** died') })
    agent.brain.paused = false; agent.brain.wake?.()
    await wait(Number(opt('secs', 90)) * 1000)
    agent.brain.paused = true; agent.executor.abort('time is up')
    const inv = {}
    for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count
    return `${deaths} deaths, between actions ${(idle / 1000).toFixed(0)} s in all, failures ${JSON.stringify(codes)}, holds ${Object.entries(inv).map(([k, n]) => `${n} ${k}`).join(', ')}`
  }
}

// ---- running them --------------------------------------------------------------------------------------------------
async function main () {
  if (opt('list')) { console.log(Object.keys(checks).join(', ')); return }
  if (!opt('jar')) { console.log('usage: node test/tools/vanilla.js --jar <server.jar> [--eula] [--only chest,craft] ...'); process.exit(1) }
  const dir = opt('dir', fs.mkdtempSync(path.join(os.tmpdir(), 'vanilla-')))
  const srv = new Server(opt('jar'), dir)
  await srv.start()
  const save = path.join(dir, 'brain.json')
  const cfg = path.join(dir, 'bot.json')
  fs.writeFileSync(cfg, JSON.stringify({
    server: { host: '127.0.0.1', port: PORT, username: NAME, version: opt('version', false), reconnect: false },
    llm: { url: opt('llm', 'http://127.0.0.1:9/api/chat'), model: 'qwen3:4b-instruct', timeoutMs: Number(opt('llm-timeout', 90000)) }, learning: { file: save }, viewer: { enabled: false }, behavior: { owners: ['Tester'] }, intelligence: { level: opt('level', 'advanced') }, research: { enabled: false }
  }))
  process.argv = [process.argv[0], process.argv[1], cfg]
  const { Agent, loadConfig } = require('../../index.js')
  const verbose = Boolean(opt('verbose'))
  const quiet = { info: (m) => verbose && console.log('   ·', m), warn: (m) => verbose && console.log('   !', m), error: (m) => { if (!/fetch failed|LLM|Brain loop/.test(String(m))) console.log('   E', m) }, debug: (m) => opt('trace') && console.log('   d', String(m).slice(0, 200)), mind: () => {}, chat: () => {} }
  const config = loadConfig(quiet)
  config.busyWork.enabled = false; config.reactions.enabled = false
  const agent = new Agent(config, quiet)
  const spawned = agent.connect().then(() => new Promise((resolve) => agent.bot.once('spawn', resolve)))
  await Promise.race([spawned, wait(40000).then(() => { throw new Error(`the bot never spawned:\n${srv.lines.slice(-8).join('\n')}`) })])
  const bot = agent.bot
  agent.brain.paused = true
  const notice = agent.brain.noticeDanger.bind(agent.brain)
  const reflex = agent.brain.reflex.bind(agent.brain)
  let last = null
  agent.brain.reflex = (...a) => { const r = reflex(...a); if (r) last = r; return r }
  agent.brain.noticeDanger = () => {
    const now = notice()
    if (now) console.log('   noticed:', JSON.stringify(last).slice(0, 300), Object.values(bot.entities).filter((e) => e !== bot.entity && e.position.distanceTo(bot.entity.position) < 24).map((e) => `${e.name} ${e.position.distanceTo(bot.entity.position).toFixed(1)}`).join(', '), `health ${bot.health} food ${bot.food}`, JSON.stringify(agent.investigation || null), JSON.stringify(agent.senses.heard.slice(-3).map((h) => [h.name, h.pos, h.source])))
    return now
  }
  srv.cmd(`op ${NAME}`)
  await wait(2500)
  console.log(`joined ${bot.version} (${bot.game.serverBrand}) at ${bot.entity.position}`)

  let put = 0
  let expected = 0
  bot.on('forcedMove', () => { if (Date.now() > expected) put++ })
  bot.on('kicked', (r) => console.log('KICKED', JSON.stringify(r)))
  let mate = null
  const people = {}
  if (opt('trace')) { // where it is, which keys are down, and the next point of the route, five times a second
    let path = []
    const t0 = Date.now()
    const libraryView = (n) => { // what the route library sees when it tries the step to n from here
      try {
        const Phys = require('mineflayer-pathfinder/lib/physics'); const ph = new Phys(bot)
        const say = []
        for (const [name, jump, sprint] of [['walk', false, false], ['jump', true, false], ['run', false, true], ['run+jump', true, true]]) {
          const seen = []
          const st = ph.simulateUntil((st) => { seen.push(`${st.pos.x.toFixed(2)},${st.pos.y.toFixed(2)},${st.pos.z.toFixed(2)}`); return ph.getReached([n])(st) }, ph.getController(n, jump, sprint), 20)
          say.push(`${name}: ${seen.filter((_, i) => i % 4 === 0).join(' ')} ${ph.getReached([n])(st) ? 'there' : 'no'}`)
        }
        console.log(`     library: v ${bot.entity.velocity} jumpTicks ${bot.jumpTicks} queued ${bot.jumpQueued} using ${bot.usingHeldItem} window ${bot.currentWindow?.type}\n       ${say.join('\n       ')}`)
      } catch (e) { console.log('     ', e.message) }
    }
    const taken = agent.log.debug
    agent.log.debug = (m, ...r) => { taken(m, ...r); if (/^step from/.test(m) && path[0]) libraryView(path[0]) }
    for (const e of ['windowOpen', 'windowClose', 'diggingCompleted', 'diggingAborted']) bot.on(e, (x) => console.log(`   ${((Date.now() - t0) / 1000).toFixed(1)}s ${e} ${x?.name || x?.type || ''}`))
    bot.on('path_update', (r) => { path = r.path; console.log(`   route: ${r.status} ${r.path.length} points${r.path.length < 12 ? ': ' + r.path.map((n) => `${n.x},${n.y},${n.z}`).join(' ') : ''}`) })
    let saidNo = 0
    bot.on('path_update', (r) => { // no way at all: what is there to step to?
      if (r.status !== 'noPath' || Date.now() - saidNo < 3000) return
      saidNo = Date.now()
      const m = bot.pathfinder.movements; const p = bot.entity.position.floored()
      const node = { x: p.x, y: p.y, z: p.z, remainingBlocks: 5 }
      console.log(`     no way from ${p}: ${m.getNeighbors(node).map((n) => `${n.x},${n.y},${n.z} costs ${n.cost.toFixed(1)}`).join(' | ')}; down: ${m.safeOrBreak(m.getBlock(node, 0, -1, 0), [])}, lands ${m.getLandingBlock(node, { x: 0, z: 0 })?.position}, may dig ${m.canDig}; goal ${JSON.stringify(bot.pathfinder.goal)}`)
    })
    bot.on('path_reset', (why) => {
      console.log('   route reset:', why)
      if (why !== 'stuck') return
      const p = bot.entity.position.floored(); const n = path[0]
      console.log(`   stuck at ${bot.entity.position} ${bot.entity.onGround ? 'ground' : 'air'} next ${n ? `${n.x},${n.y},${n.z} dig ${n.toBreak?.length} place ${n.toPlace?.length} parkour ${n.parkour}` : '-'}`)
      libraryView(n)
      for (let y = 2; y >= -2; y--) console.log(`     y${y >= 0 ? '+' : ''}${y}: ` + [-1, 0, 1].map((dz) => [-1, 0, 1].map((dx) => (bot.blockAt(p.offset(dx, y, dz))?.name || '?').slice(0, 12)).join(' ')).join(' | '))
    })
    setInterval(() => {
      const p = bot.entity?.position
      if (!p || !agent.executor.busy) return
      const n = path[0]
      const foe = agent.executor.current?.name === 'attackTarget' && Object.values(bot.entities).filter((e) => e.type === 'hostile').sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p))[0]
      if (foe) {
        const at = foe.position.offset(0, foe.height * 0.6, 0).minus(p.offset(0, 1.62, 0))
        const off = Math.atan2(-at.x, -at.z) - bot.entity.yaw
        console.log(`   foe ${foe.position.distanceTo(p).toFixed(2)} away, ${(Math.atan2(Math.sin(off), Math.cos(off)) * 180 / Math.PI).toFixed(0)}° off to the side, ${((Math.atan2(at.y, Math.hypot(at.x, at.z)) - bot.entity.pitch) * 180 / Math.PI).toFixed(0)}° up, holding ${bot.heldItem?.name}, ${JSON.stringify(bot._vanilla?.stats)}, health ${bot.health}`)
      }
      const keys = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'].filter((k) => bot.getControlState(k)).join('+') + (bot.pathfinder.isMining() ? ' (route: digging)' : bot.pathfinder.isBuilding() ? ' (route: placing)' : '')
      console.log(`   ${((Date.now() - t0) / 1000).toFixed(1)}s ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${bot.entity.onGround ? 'ground' : 'air'}${bot.entity.isInWater ? ' water' : ''} yaw ${(bot.entity.yaw * 180 / Math.PI).toFixed(0)} pitch ${(bot.entity.pitch * 180 / Math.PI).toFixed(0)} [${keys}] air ${bot.oxygenLevel} ${bot._climb?.doing || ''} ${bot._swim?.state?.mode || ''} ${bot.vehicle ? 'in ' + bot.vehicle.name : ''} ${bot.targetDigBlock ? 'digging ' + bot.targetDigBlock.name : ''} next ${n ? `${n.x},${n.y},${n.z}` : '-'}`)
    }, 200)
  }
  const list = opt('normal') ? wild : checks
  const names = opt('only') ? String(opt('only')).split(',') : Object.keys(list)
  const failed = []
  // The longest the whole process was held up by one piece of work: nothing moves or answers in that time.
  let still = 0
  let tick = Date.now()
  setInterval(() => { still = Math.max(still, Date.now() - tick - 50); tick = Date.now() }, 50).unref()
  for (const [i, name] of names.entries()) {
    const at = new Vec3(200 * (i + 1), FEET, 200)
    agent.executor.abort('next check')
    while (agent.executor.busy) await wait(50)
    expected = Date.now() + 4000
    for (const c of [`clear ${NAME}`, `gamemode survival ${NAME}`, `effect give ${NAME} instant_health 1 5`, `effect give ${NAME} saturation 1 10`]) srv.cmd(c)
    if (!opt('normal')) srv.cmd(`tp ${NAME} ${at.x}.5 ${at.y} ${at.z}.5 -90 0`)
    await wait(3000)
    for (let k = 0; k < 40 && !opt('normal') && !bot.blockAt(at.offset(30, -1, 0)); k++) await wait(250)
    agent.places.trail.lift?.()
    // The ground as it was made: an earlier run may have dug, built or flooded here.
    if (!opt('normal')) srv.cmd(`kill @e[type=!player,x=${at.x},y=${at.y},z=${at.z},distance=..190]`)
    for (const [y1, y2, what] of opt('normal') ? [] : [[-15, -6, 'stone'], [-5, -3, 'dirt'], [-2, -2, 'grass_block'], [-1, 7, 'air']]) {
      for (const x of [-8, 33]) srv.fill(at.offset(x, y1 - at.y, -20), at.offset(x + 40, y2 - at.y, 20), `${what} strict`)
    }
    // It may have dropped into a hole an earlier run left here, and the ground has just closed around it.
    if (!opt('normal')) srv.cmd(`tp ${NAME} ${at.x}.5 ${at.y} ${at.z}.5 -90 0`)
    await wait(1200)
    agent.lastHurtAt = 0
    let first = true
    const run = async (action, args) => {
      // Building the place made noises nobody was seen making: not something for it to go and look into.
      if (first) { first = false; await wait(400); agent.senses.heard.length = 0; agent.senses.suspicion = 0; agent.investigation = null }
      const r = await agent.executor.execute(action, args)
      if (!r.ok) throw new Error(`${action} [${r.code}] ${r.message}`)
      return r.message
    }
    const t = {
      bot, agent, srv, at, run,
      place: (dx, dy, dz) => at.offset(dx, dy, dz),
      timed: async (action, args) => { const s = Date.now(); const m = await run(action, args); return `${m} (${((Date.now() - s) / 1000).toFixed(1)} s)` },
      give: async (item, n = 1) => { srv.cmd(`give ${NAME} ${item} ${n}`); for (let k = 0; k < 30 && !bot.inventory.items().some((x) => x.name === item); k++) await wait(100) },
      obtain: async (item, n) => { // the way Brain gets a thing: step by step, chests first
        const log = []
        agent.perception.snapshot()
        agent.brain.startObtain(item, n)
        for (let k = 0; k < 40 && agent.brain.obtain; k++) {
          agent.perception.snapshot()
          const d = agent.brain.obtainStep()
          if (!d) break
          const r = await agent.executor.execute(d.action.name, d.action.args)
          if (agent.brain.obtain) obtainResult(agent.brain.obtain, d.action, r)
          log.push(`${d.action.name}${d.action.args?.itemName ? ` ${d.action.args.itemName}` : ''} ${r.ok ? 'ok' : `[${r.code}] ${r.message}`}`)
        }
        return log
      },
      soon: async (fn, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (fn()) return true; return false },
      people: async (who) => { // { name: [dx, dy, dz] }: other players, standing there with nothing on them
        const out = {}
        for (const [name, d] of Object.entries(who)) {
          if (!people[name]) {
            people[name] = require('mineflayer').createBot({ host: '127.0.0.1', port: PORT, username: name, version: bot.version, auth: 'offline' })
            people[name].on('error', () => {})
            await new Promise((resolve) => people[name].once('spawn', resolve))
          }
          const p = at.offset(d[0] + 0.5, d[1], d[2] + 0.5)
          for (const c of [`clear ${name}`, `effect give ${name} instant_health 1 5`, `spawnpoint ${name} ${at.x - 60} ${FEET} ${at.z - 90}`, `tp ${name} ${p.x} ${p.y} ${p.z}`]) srv.cmd(c)
          out[name] = people[name]
        }
        await wait(1500)
        return out
      },
      mate: async ({ follow = false } = {}) => {
        if (!mate) {
          mate = require('mineflayer').createBot({ host: '127.0.0.1', port: PORT, username: 'Tester', version: bot.version, auth: 'offline' })
          await new Promise((resolve) => mate.once('spawn', resolve)); await wait(1000)
        }
        const p = bot.entity.position
        srv.cmd(`clear Tester`); srv.cmd(`tp Tester ${(p.x + (follow ? 0 : 3)).toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`); await wait(1200)
        if (follow) {
          const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')
          mate.loadPlugin(pathfinder); require('../../climb').installClimbing(mate); require('../../swim').installSwimming(mate)
          const m = new Movements(mate); m.canDig = false; m.scafoldingBlocks = []; m.allow1by1towers = false; mate.pathfinder.setMovements(m)
          const trail = []
          clearInterval(mate._walk)
          mate._walk = setInterval(() => { trail.push(bot.entity.position.clone()); const to = trail.length > 5 ? trail.shift() : trail[0]; if (mate.entity.position.distanceTo(bot.entity.position) > 3) mate.pathfinder.setGoal(new goals.GoalNear(to.x, to.y, to.z, 1)) }, 400)
        }
        return mate
      }
    }
    put = 0
    still = 0
    const from = srv.lines.length
    const s = Date.now()
    let line
    let after = null
    t.done = (fn) => { after = fn } // put the place back for the next one
    try { line = `ok   ${name}: ${await Promise.race([list[name](t), wait(Number(opt('max', 120)) * 1000).then(() => { throw new Error('took too long') })])}` } catch (e) { failed.push(name); line = `FAIL ${name}: ${e.message}` }
    if (opt('trace')) console.log(`   (listeners on each tick: ${bot.listenerCount('physicsTick')})`)
    try { after?.() } catch { /* the server is gone */ }
    const odd = srv.lines.slice(from).filter((l) => /moved (wrongly|too quickly)|Kicked|lost connection|was slain|drowned|died|fell|Exception|ERROR/i.test(l))
    console.log(`${line}\n     ${((Date.now() - s) / 1000).toFixed(1)} s, put back ${put}×${still > 300 ? `, STOOD STILL for up to ${(still / 1000).toFixed(1)} s` : ''}${odd.length ? `, server: ${[...new Set(odd)].slice(0, 3).join(' / ').slice(0, 300)}` : ''}`)
    if (srv.gone || bot._client.ended) { console.log('the connection is gone; stopping'); break }
  }
  console.log(`\n${names.length - failed.length} of ${names.length} ok${failed.length ? `; failed: ${failed.join(', ')}` : ''}`)
  srv.stop()
  await wait(3000)
  if (!opt('keep') && !opt('dir')) fs.rmSync(dir, { recursive: true, force: true })
  process.exit(failed.length ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
