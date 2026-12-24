'use strict'
/**
 * npm run play                    asks how the bot should play this time (a manhunt, PvP, help on a server...), and starts it
 * npm run play -- --server home   the same, on one of your saved servers
 * npm run play -- --no-start      only saves the answers
 *
 * The answers go into your own settings (config.local.json, "play"), so a plain "npm start" plays the same way next
 * time. For one time only, without questions: npm start -- --mode manhunt --target <player> --after 10
 */
const fs = require('fs')
const path = require('path')
const readline = require('readline')
const { spawn } = require('child_process')
const { readJson } = require('../index.js')
const modes = require('../modes')

const FILE = path.join(__dirname, '..', 'config.local.json')

async function main () {
  const args = process.argv.slice(2)
  const start = !args.includes('--no-start')
  const local = fs.existsSync(FILE) ? readJson(FILE) : {}
  const rl = readline.createInterface({ input: process.stdin })
  const lines = []
  let waiting = null
  let closed = false
  rl.on('line', (line) => { if (waiting) { const w = waiting; waiting = null; w(line) } else lines.push(line) })
  rl.on('close', () => { closed = true; if (waiting) waiting('') })
  const ask = async (question, def) => {
    process.stdout.write(`${question}${def !== undefined && def !== '' ? ` [${def}]` : ''}: `)
    const raw = (lines.length ? lines.shift() : closed ? '' : await new Promise((resolve) => { waiting = resolve })).trim()
    if (!process.stdin.isTTY) process.stdout.write(`${raw}\n`)
    return raw.replace(/^[\s[("'`]+|[\s\])"'`]+$/g, '') || (def ?? '')
  }
  console.log('\nPress Enter to keep the value in [brackets].\n')
  const play = await modes.questions(ask, (l) => console.log(l), { owner: local.behavior?.owners?.[0] || '', current: local.play || {} })
  rl.close()
  local.play = modes.merge(local.play, play)
  fs.writeFileSync(FILE, JSON.stringify(local, null, 2) + '\n')
  console.log(`\nSaved. It plays as: ${play.mode} (${modes.ABOUT[play.mode]})`)
  if (!start) { console.log('Start it with: npm start\n'); return }
  console.log('Starting the bot. Stop it with Ctrl+C.\n')
  process.stdin.pause()
  const bot = spawn(process.execPath, [path.join(__dirname, '..', 'index.js'), ...args], { stdio: 'inherit' })
  process.on('SIGINT', () => {}) // Ctrl+C goes to the bot too, which saves first
  bot.on('exit', (code) => process.exit(code ?? 0))
}

main().catch((err) => { console.error(err.message); process.exit(1) })
