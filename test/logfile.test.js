'use strict'

/** The log file: what never gets into it, one file per start, old ones tidied up, parts, and the summary. */

const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { LogFile, Tally, scrubber, secretsOf, hostsOf, isLocal, changed, headerFor, attach, newest, dirFor, watchStalls } = require('../logfile')

// --- what never gets into it ---
const config = {
  server: { host: 'play.friends-place.net', port: 25565, username: 'someone@example.com', password: 'hunter2222' },
  servers: { backup: { host: 'other.example.org' }, home: { host: '192.168.1.20' } },
  llm: { apiKey: 'abc-very-secret', model: 'qwen3:4b-instruct', maxTokens: 400 },
  viewer: { password: 'openup' }, learning: { file: 'data/brain.json' }, intelligence: { level: 'complicated' }
}
const secrets = secretsOf(config, { ANTHROPIC_API_KEY: 'sk-ant-zzzzzzzzzzzz', PATH: '/usr/bin' })
assert.deepEqual(secrets.sort(), ['abc-very-secret', 'hunter2222', 'openup', 'sk-ant-zzzzzzzzzzzz'].sort())
assert.deepEqual(hostsOf(config), ['play.friends-place.net', 'other.example.org'], 'addresses at home are fine to name')
const scrub = scrubber({ secrets, hosts: hostsOf(config), home: 'C:\\Users\\Realname' })
const cases = [
  ['Loaded config from C:\\Users\\Realname\\Minecraft_bot\\config.json', 'Loaded config from ~\\Minecraft_bot\\config.json'],
  ['at Object.<anonymous> (C:/Users/Realname/Minecraft_bot/index.js:12:3)', 'at Object.<anonymous> (~/Minecraft_bot/index.js:12:3)'],
  ['D: C:\\Users\\Someone Else\\x', 'D: C:\\Users\\<you>\\x'],
  ['"file":"C:\\\\Users\\\\Realname\\\\bot"', '"file":"~\\\\bot"'],
  ['/home/somebody/bot and /Users/somebody/bot', '/home/<you>/bot and /Users/<you>/bot'],
  ['Viewer: http://localhost:3007/?key=a1B2c3 (the bot', 'Viewer: http://localhost:3007/?key=<hidden> (the bot'],
  ['Connecting to play.friends-place.net:25565 as x', 'Connecting to <server>:25565 as x'],
  ['connect ECONNREFUSED 93.184.216.34:25565', 'connect ECONNREFUSED <address>:25565'],
  ['connect ECONNREFUSED 127.0.0.1:25565, 192.168.1.20', 'connect ECONNREFUSED 127.0.0.1:25565, 192.168.1.20'],
  ['signed in as someone@example.com', 'signed in as <email>'],
  ['/login hunter2222', '/login <hidden>'],
  ['sent /register other-pass other-pass', 'sent /register <hidden>'],
  ['bad key sk-ant-abcdefghijkl1234', 'bad key <key>'],
  ['open microsoft.com/link and enter the code ABCD1234 to sign in', 'open microsoft.com/link and enter the code <code> to sign in'],
  ['\x1b[36mtext\x1b[0m', 'text'],
  // and what a log is for stays
  ['▶ moveToBlock({"x":120,"y":64,"z":-33}) 1.21.4 26.1', '▶ moveToBlock({"x":120,"y":64,"z":-33}) 1.21.4 26.1'],
  ['<EndlessSkys> come here', '<EndlessSkys> come here'],
  ['mineBlock failed: code NOT_FOUND', 'mineBlock failed: code NOT_FOUND'],
  ['Thought for 3.1 s (read 820 new tokens)', 'Thought for 3.1 s (read 820 new tokens)']
]
for (const [from, to] of cases) assert.equal(scrub(from), to)
assert.ok(isLocal('localhost') && isLocal('192.168.0.4') && isLocal('172.20.1.1') && isLocal('server-pc') && !isLocal('172.40.1.1') && !isLocal('mc.example.com'))

// --- the header says what I need to know, without the private parts ---
const defaults = { server: { host: 'localhost', port: 25565, username: 'Wanderer', password: '' }, llm: { apiKey: '', model: 'x', maxTokens: 400 } }
assert.deepEqual(changed({ llm: { apiKey: 'k', model: 'y', maxTokens: 400 } }, defaults), { 'llm.apiKey': '(set)', 'llm.model': 'y' })
const head = headerFor({ config, defaults, root: path.join(__dirname, '..'), version: '1.1.0' }).map(scrub).join('\n')
assert.match(head, /qwen3:4b-instruct/)
assert.match(head, /level complicated/)
assert.match(head, /server on the internet/)
assert.ok(!/friends-place|hunter2222|very-secret|someone@|openup|example\.org/.test(head), head)

// --- the files ---
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botlog-'))
try {
  let t = new Date(2026, 11, 26, 14, 5, 10).getTime()
  const make = (o = {}) => new LogFile({ dir, keep: 3, now: () => new Date(t), scrub, ...o })
  const a = make()
  assert.ok(a.open(['hello']))
  assert.equal(path.basename(a.file), 'bot-2026-12-26_14-05-10.log')
  const said = []
  const log = attach({ debug: () => {}, info: (m) => said.push(m), warn: (m) => said.push(m), error: (m) => said.push(m), mind: () => {}, chat: () => {} }, a)
  log.info('Connecting to play.friends-place.net')
  log.debug('a finer line')
  log.warn('careful')
  log.info('Thought for 3.0 s (read 1)')
  log.info('Thought for 1.0 s (read 1)')
  a.tally.action('mineBlock', { ok: true, durationMs: 2000 })
  a.tally.action('mineBlock', { ok: false, code: 'NOT_FOUND', durationMs: 1000 })
  a.close()
  assert.deepEqual(said.slice(0, 2), ['Connecting to play.friends-place.net', 'careful'], 'the console still shows it all')
  const text = fs.readFileSync(a.file, 'utf8')
  assert.match(text, /^# hello\n\[14:05:10\] INFO {2}Connecting to <server>\n\[14:05:10\] DEBUG a finer line\n/)
  assert.match(text, /SUM {3}after 1 min: 0 deaths, 1 warnings, 2 decisions \(half within 3\.0 s, slowest 3\.0 s\)/)
  assert.match(text, /did: mineBlock 1\/2 \(2 s\)/)
  assert.match(text, /failed: mineBlock NOT_FOUND 1x/)
  log.info('after closing') // must not throw
  // the same second again, and only the newest few are kept
  const b = make(); b.open([])
  assert.notEqual(b.file, a.file)
  b.close()
  for (let i = 1; i <= 4; i++) {
    t += 60000
    const f = make(); f.open([]); f.write('INFO', `run ${i}`); f.close()
    fs.utimesSync(f.file, new Date(Date.now() + i * 1000), new Date(Date.now() + i * 1000))
  }
  const left = fs.readdirSync(dir)
  assert.equal(left.length, 3, left.join())
  assert.match(fs.readFileSync(newest(dir).file, 'utf8'), /run 4/)
  // a long session goes on in a second part, with the header again
  t += 60000
  const big = make({ maxMb: 0.02, keep: 20 }); big.open(['top'])
  for (let i = 0; i < 900; i++) big.write('INFO', `line ${i} ${'x'.repeat(40)}`)
  big.close()
  const parts = fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(big.base)))
  assert.ok(parts.length >= 2, parts.join())
  assert.match(fs.readFileSync(big.file, 'utf8'), /^# top\n# part \d+ of this session\n/)
  const all = parts.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('')
  for (const i of [0, 450, 899]) assert.ok(all.includes(`line ${i} `), `line ${i} is in one of them`)
  // a folder that can't be made: no log, no crash
  fs.writeFileSync(path.join(dir, 'file'), '')
  const none = new LogFile({ dir: path.join(dir, 'file', 'logs') })
  assert.equal(none.open([]), false)
  none.write('INFO', 'x'); none.close()
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
assert.equal(dirFor('/bot', { learning: { file: 'data/profiles/a/brain.json' } }), path.resolve('/bot/data/profiles/a/logs'))
assert.deepEqual(new Tally().lines().length, 1)

// ---- Standing still ------------------------------------------------------------------------------------------------
{
  let t = 0
  const said = []
  const w = watchStalls({ warn: (m) => said.push(m) }, { now: () => t, onStall: (ms) => said.push(ms) })
  t = 260; w.look()
  t = 700; w.look()
  assert.deepEqual(said, [], 'a little late is normal')
  t += 21250; w.look()
  assert.equal(said[0], 21000)
  assert.match(said[1], /stood still for 21\.0 s/)
  t += 3600000; w.look()
  assert.equal(said.length, 2, 'a PC that slept is not a freeze')
  w.stop()
  const tally = new Tally(); tally.still = 21000
  assert.match(tally.lines()[0], /stood still for up to 21\.0 s/)
}

console.log('All log file checks passed')
