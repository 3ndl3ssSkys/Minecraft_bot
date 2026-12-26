'use strict'
// Run with: npm test   (or node test/modes.test.js)
// Covers: the play modes chosen before it joins: settings they bring, what the person set stays, start flags,
// switching and undoing, the questions of "npm run play", and loadConfig with a mode
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const modes = require(path.join(__dirname, '..', 'modes.js'))
const { DEFAULT_CONFIG, loadConfig } = require(path.join(__dirname, '..', 'index.js'))

const clone = (o) => JSON.parse(JSON.stringify(o))
const get = (o, k) => k.split('.').reduce((a, p) => a?.[p], o)

// Every setting a mode changes exists, and every mode says what it is.
for (const m of modes.MODES) {
  assert.ok(modes.ABOUT[m], m)
  for (const k of Object.keys(modes.SETTINGS[m])) assert.notEqual(get(DEFAULT_CONFIG, k), undefined, `${m}: ${k}`)
}
assert.equal(modes.modeName('SMP'), 'server')
assert.equal(modes.modeName('1v1'), 'pvp')
assert.equal(modes.modeName('banana'), null)

{ // a mode sets things, but never what someone chose, and switching puts the old values back
  const c = clone(DEFAULT_CONFIG)
  const chosen = (k) => k === 'mind.playstyle'
  const play = new modes.Play(c, { chosen })
  const style = c.mind.playstyle
  assert.ok(play.set('rival').ok)
  assert.equal(c.obedience.levels.owner, 0)
  assert.equal(c.mind.playstyle, style, 'chosen by the person')
  play.set('companion')
  assert.equal(c.obedience.levels.owner, 0.6)
  assert.equal(c.judgment.ownerLoyalty, DEFAULT_CONFIG.judgment.ownerLoyalty, 'back to what it was')
  play.set('own')
  assert.deepEqual(c.obedience, DEFAULT_CONFIG.obedience)
  assert.equal(play.set('banana').ok, false)
}
{ // start flags
  const args = ['--mode', 'manhunt', '--target', 'Sam', '--after', '5', '--lives', '3', '--viewer']
  const flags = {}
  for (let i = 0; i < args.length; i++) { const n = modes.readFlag(args, i, flags); if (n !== null) i = n }
  assert.deepEqual(flags, { mode: 'manhunt', target: 'Sam', after: 5, lives: 3 })
  const c = modes.withFlags(clone(DEFAULT_CONFIG), flags)
  assert.deepEqual([c.play.mode, c.play.manhunt.target, c.play.manhunt.headStartMinutes, c.play.manhunt.lives], ['manhunt', 'Sam', 5, 3])
  assert.throws(() => modes.withFlags(clone(DEFAULT_CONFIG), { mode: 'banana' }), /Unknown mode/)
}
{ // from a file: the person's own values win, and the mode is remembered as a start setting
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'modes-')), 'c.json')
  fs.writeFileSync(file, JSON.stringify({ play: { mode: 'smp' }, mind: { playstyle: 'miner' } }))
  const argv = process.argv
  process.argv = [argv[0], argv[1], file]
  const c = loadConfig({ info () {}, warn () {}, error () {}, debug () {} })
  process.argv = argv
  assert.equal(c.play.mode, 'server')
  assert.equal(c.mind.playstyle, 'miner')
  assert.equal(c.affinity.initial, 55)
  assert.equal(c._mode.flagged, false)
  assert.ok(!Object.keys(c).includes('_mode'), 'never saved or copied')
}
{ // new answers over old ones
  const m = modes.merge({ mode: 'pvp', pvp: { firstTo: 5, kit: 'sword' }, server: { base: 'own' } }, { mode: 'pvp', pvp: { firstTo: 3 } })
  assert.deepEqual(m, { mode: 'pvp', pvp: { firstTo: 3, kit: 'sword' }, server: { base: 'own' } })
}
for (const m of modes.MODES) if (m !== 'own') assert.ok(modes.promptLines(m, { owner: 'Sam' })[0].length > 40)

;(async () => {
  const run = async (answers) => { const a = [...answers]; return modes.questions(async (q, d) => a.shift() || d || '', () => {}, { owner: 'Sam', current: {} }) }
  assert.deepEqual(await run(['6', '', '', '', '15', '2']), { mode: 'manhunt', manhunt: { role: 'hunter', target: 'Sam', team: [], headStartMinutes: 15, lives: 2 } })
  assert.deepEqual(await run(['6', 'hunt', 'Kim,Alex', 'Sam', '15', '2']), { mode: 'manhunt', manhunt: { role: 'hunter', target: 'Kim, Alex', team: ['Sam'], headStartMinutes: 15, lives: 2 } })
  assert.deepEqual(await run(['6', 'run', 'Sam, Kim', '', '3']), { mode: 'manhunt', manhunt: { role: 'runner', target: 'Sam, Kim', team: [], headStartMinutes: 3 } })
  assert.deepEqual(await run(['pvp', 'Sam, Alex', '5', 'death']), { mode: 'pvp', pvp: { opponents: ['Sam', 'Alex'], firstTo: 5, until: 'death' } })
  assert.deepEqual(await run(['banana', 'server', 'with you']), { mode: 'server', server: { base: 'join' } })
  assert.equal((await run([])).mode, 'own')
  console.log('mode tests passed')
})().catch((e) => { console.error(e); process.exit(1) })
