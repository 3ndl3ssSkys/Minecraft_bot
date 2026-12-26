'use strict'

/**
 * npm run log — where the newest log is, and its folder opened with the file picked (Windows), ready to send.
 *   npm run log -- --profile <name>   another bot's logs
 *   npm run log -- --last 40          print the last lines instead
 */

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const { newest } = require('../logfile')

const root = path.join(__dirname, '..')
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? null : process.argv[i + 1] }

function main () {
  const local = path.join(root, 'config.local.json')
  let profile = arg('profile')
  try { profile ||= JSON.parse(fs.readFileSync(local, 'utf8').replace(/^\uFEFF/, '')).profile } catch { /* no settings of their own */ }
  const dir = path.join(root, 'data', ...(profile ? ['profiles', profile] : []), 'logs')
  const l = newest(dir)
  if (!l) { console.log(`No log yet in ${dir}. The bot writes one each time it starts ("npm start").`); return }
  if (process.argv.includes('--last')) {
    console.log(fs.readFileSync(l.file, 'utf8').trimEnd().split('\n').slice(-(Number(arg('last')) || 40)).join('\n'))
    return
  }
  console.log(`Newest log (${new Date(l.at).toLocaleString()}, ${Math.max(1, Math.round(l.size / 1024))} KB):\n  ${l.file}\nKeys, passwords, addresses and your user name are left out of it; chat, player names and coordinates are in it.`)
  if (process.platform === 'win32') spawn('explorer.exe', [`/select,${l.file}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
}

main()
