'use strict'

/**
 * logfile.js — everything the console shows, saved to a file by itself (logging.file), and made safe to send.
 *
 * One file per start, next to the save: data/logs/bot-2026-12-26_14-05-10.log. The oldest go when there are more than
 * logging.keepFiles; a file that grows past logging.maxFileMb goes on in a second part. The file also gets the debug
 * lines the console leaves out, a header (version, model, level, what you changed from the defaults), and every ten
 * minutes a summary: what it did, what failed and why, how long it thought.
 *
 * Left out before anything is written (scrub): API keys, passwords, the viewer's key, e-mail addresses, sign-in codes,
 * addresses of servers that aren't on your own network, and the user name in Windows paths. Chat lines, player names
 * and coordinates stay in: that is what a log is for.
 *
 * "npm run log" shows the newest one (scripts/log.js). Tested in test/logfile.test.js.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const SECRET_KEY = /pass(?:word|wd)|secret|token$|api_?key|(?:^|\.)key$|braveKey/i
const two = (n) => String(n).padStart(2, '0')
const day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Is this address on this PC or in this home (no harm in naming it)? */
function isLocal (host) {
  const h = String(host || '').toLowerCase()
  return !h || h === 'localhost' || h === '::1' || /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0)/.test(h) || !/[.:]/.test(h)
}

/** Every password, key and token in the settings and the environment. */
function secretsOf (config = {}, env = process.env) {
  const out = new Set()
  const walk = (o) => {
    for (const [k, v] of Object.entries(o || {})) {
      if (v && typeof v === 'object') walk(v)
      else if (typeof v === 'string' && v.length >= 4 && SECRET_KEY.test(k)) out.add(v)
    }
  }
  walk(config)
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && v.length >= 6 && /(?:API_?KEY|TOKEN|PASSWORD|SECRET)$/i.test(k)) out.add(v)
  return [...out]
}

/** Addresses of servers out on the internet, from the settings (the main one and every profile). */
function hostsOf (config = {}) {
  const all = [config.server?.host, config.server?.realm, ...Object.values(config.servers || {}).map((s) => s?.host)]
  return [...new Set(all.filter((h) => h && !isLocal(h)))]
}

/** @returns {(text: string) => string} takes out of a line what nobody else should read */
function scrubber ({ secrets = [], hosts = [], home = os.homedir() } = {}) {
  const words = secrets.filter(Boolean).sort((a, b) => b.length - a.length).map((s) => [new RegExp(esc(s), 'g'), '<hidden>'])
  // Longest first, so a name inside a longer one doesn't leave the rest standing.
  for (const h of [...hosts].sort((a, b) => b.length - a.length)) words.push([new RegExp(esc(h), 'gi'), '<server>'])
  if (home && home.length > 3) for (const h of new Set([home, home.replace(/\\/g, '/'), home.replace(/\\/g, '\\\\')])) words.push([new RegExp(esc(h), 'gi'), '~'])
  return (text) => {
    let s = String(text).replace(/\x1b\[[0-9;]*m/g, '')
    for (const [re, to] of words) s = s.replace(re, to)
    return s
      .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '<key>')
      .replace(/([?&]key=)[^&\s"')]+/gi, '$1<hidden>')
      .replace(/(\/(?:login|l|register|reg|changepassword)\s+)\S.*$/gim, '$1<hidden>')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '<email>')
      .replace(/(\bcode:?\s+)[A-Z0-9]{7,10}\b/g, '$1<code>')
      // Any other user folder: C:\Users\name\..., C:/Users/name, /home/name, /Users/name
      .replace(/([A-Z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))[^\\/:*?"<>|\r\n]+/gi, '$1<you>')
      .replace(/(^|[\s"'(=:])(\/(?:home|Users)\/)[^/\s"')]+/g, '$1$2<you>')
      .replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g, (ip) => (isLocal(ip) ? ip : '<address>'))
  }
}

/** The settings that differ from the defaults, as { "llm.model": "..." }; secrets only as "(set)". */
function changed (config, defaults, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(config || {})) {
    const at = prefix ? `${prefix}.${k}` : k
    const d = defaults?.[k]
    if (v && typeof v === 'object' && !Array.isArray(v)) { changed(v, d && typeof d === 'object' ? d : {}, at, out); continue }
    if (JSON.stringify(v) === JSON.stringify(d)) continue
    out[at] = SECRET_KEY.test(k) ? (v ? '(set)' : '') : v
  }
  return out
}

/** Which version of the bot this is, from the git folder (no git needed). */
function commitOf (dir) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim()
    const ref = /^ref: (.+)$/.exec(head)?.[1]
    if (!ref) return head.slice(0, 7)
    try { return fs.readFileSync(path.join(dir, '.git', ref), 'utf8').trim().slice(0, 7) } catch { /* packed */ }
    return fs.readFileSync(path.join(dir, '.git', 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${ref}`))?.slice(0, 7) || ''
  } catch { return '' }
}

/** Counts for the summary: what it did, what went wrong, how long thinking and answering took. */
class Tally {
  constructor (now = Date.now()) { this.since = now; this.acts = {}; this.fails = {}; this.think = []; this.deaths = 0; this.warns = 0; this.still = 0 }

  action (name, r = {}) {
    const a = this.acts[name] ||= { ok: 0, bad: 0, ms: 0 }
    a[r.ok ? 'ok' : 'bad']++
    a.ms += r.durationMs || 0
    if (!r.ok) { const k = `${name} ${r.code || 'FAILED'}`; this.fails[k] = (this.fails[k] || 0) + 1 }
  }

  thought (s) { this.think.push(s); if (this.think.length > 2000) this.think.shift() }

  lines (now = Date.now()) {
    const min = Math.max(1, Math.round((now - this.since) / 60000))
    const top = (o, by) => Object.entries(o).sort((a, b) => by(b[1]) - by(a[1])).slice(0, 10)
    const t = [...this.think].sort((a, b) => a - b)
    const acts = top(this.acts, (a) => a.ok + a.bad)
    const fails = top(this.fails, (n) => n)
    return [
      `after ${min} min: ${this.deaths} deaths, ${this.warns} warnings, ${this.still ? `stood still for up to ${(this.still / 1000).toFixed(1)} s, ` : ''}${t.length} decisions${t.length ? ` (half within ${t[Math.floor(t.length / 2)].toFixed(1)} s, slowest ${t.at(-1).toFixed(1)} s)` : ''}`,
      acts.length ? `did: ${acts.map(([n, a]) => `${n} ${a.ok}/${a.ok + a.bad} (${(a.ms / (a.ok + a.bad) / 1000).toFixed(0)} s)`).join(', ')}` : '',
      fails.length ? `failed: ${fails.map(([n, c]) => `${n} ${c}x`).join(', ')}` : ''
    ].filter(Boolean)
  }
}

/**
 * Say so when the whole bot stands still: one piece of work that takes seconds keeps it from moving, answering and
 * telling the server that it is there (after 15 s or so it is thrown out). A PC that slept is not that.
 */
function watchStalls (log, { min = 1500, every = 250, now = Date.now, onStall } = {}) {
  let last = now()
  const look = () => {
    const late = now() - last - every
    last = now()
    if (late < min || late > 120000) return
    onStall?.(late)
    log.warn(`Everything stood still for ${(late / 1000).toFixed(1)} s: it could not move or answer. If you see this more than once or twice, please send this log.`)
  }
  const timer = setInterval(look, every)
  timer.unref?.()
  return { look, stop: () => clearInterval(timer) }
}

class LogFile {
  /** @param {{ dir: string, keep?: number, maxMb?: number, scrub?: Function, now?: Function }} o */
  constructor ({ dir, keep = 10, maxMb = 20, scrub = String, now = () => new Date() }) {
    Object.assign(this, { dir, keep: Math.max(1, keep), maxBytes: Math.max(0.01, maxMb) * 1048576, scrub, now })
    this.buf = []
    this.size = 0
    this.part = 1
    this.tally = new Tally()
    this.header = []
  }

  /** Make the file, tidy up old ones. False (and quiet from then on) when the folder can't be written. */
  open (header = []) {
    this.header = header
    const d = this.now()
    this.base = path.join(this.dir, `bot-${day(d)}_${clock(d).replace(/:/g, '-')}`)
    for (let i = 2; fs.existsSync(`${this.base}.log`); i++) this.base = `${this.base.replace(/_\d$/, '')}_${i}` // two bots started in the same second
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      this.file = `${this.base}.log`
      fs.writeFileSync(this.file, '')
      this.ok = true
      this.tidy()
    } catch (err) { this.ok = false; this.error = err.message; return false }
    this.raw(header.map((l) => `# ${l}`))
    this.flush()
    this.timer = setInterval(() => this.flush(), 1000)
    this.timer.unref?.()
    return true
  }

  tidy () {
    // By the date in the name (a clock that was set back must not make the new one the oldest), and never this session's own.
    const files = fs.readdirSync(this.dir).filter((f) => /^bot-\d{4}-.*\.log$/.test(f) && f !== path.basename(this.file)).sort().reverse()
    for (const f of files.slice(this.keep - 1)) { try { fs.unlinkSync(path.join(this.dir, f)) } catch { /* open somewhere */ } }
  }

  raw (lines) {
    if (!this.ok) return
    for (const l of lines) this.buf.push(this.scrub(l))
  }

  /** One line, as the console has it. */
  write (tag, msg) {
    if (!this.ok) return
    const text = String(msg)
    if (tag === 'WARN' || tag === 'ERROR') this.tally.warns++
    const t = /^Thought for ([\d.]+) s/.exec(text)
    if (t) this.tally.thought(Number(t[1]))
    this.raw([`[${clock(this.now())}] ${tag.padEnd(5)} ${text}`])
    if (tag === 'ERROR' || this.buf.length > 400) this.flush()
  }

  summary () { for (const l of this.tally.lines()) this.write('SUM', l) }

  flush () {
    if (!this.ok || !this.buf.length) return
    const text = this.buf.join('\n') + '\n'
    this.buf = []
    try {
      fs.appendFileSync(this.file, text)
      this.size += Buffer.byteLength(text)
    } catch (err) { this.ok = false; this.error = err.message; return }
    if (this.size > this.maxBytes) {
      this.part++
      this.file = `${this.base}-part${this.part}.log`
      this.size = 0
      this.raw([...this.header.map((l) => `# ${l}`), `# part ${this.part} of this session`])
      try { this.tidy() } catch { /* next time */ }
    }
  }

  close () { if (this.ok) { this.summary(); this.flush(); clearInterval(this.timer); this.ok = false } }
}

/** Where a bot's logs go: next to its save. */
const dirFor = (root, config) => path.join(path.dirname(path.resolve(root, config.learning?.file || 'data/brain.json')), 'logs')

/** What the first lines say: enough to read the rest without asking back. */
function headerFor ({ config, defaults, root, version = '', now = new Date() }) {
  const l = config.llm || {}
  const s = config.server || {}
  const where = isLocal(s.host) ? (/^(?:localhost|127\.|::1)/.test(String(s.host || 'localhost')) ? 'on this PC' : 'on the home network') : 'on the internet (address left out)'
  const settings = changed(config, defaults)
  for (const k of Object.keys(settings)) if (/^(?:server|servers\.[^.]+)\.(?:host|realm|username)$/.test(k) && !isLocal(settings[k])) settings[k] = '(set)'
  return [
    `Minecraft bot log, started ${day(now)} ${clock(now)} (this PC's time)`,
    `bot ${version}${commitOf(root) ? ` (${commitOf(root)})` : ''}, Node ${process.versions.node}, ${os.type()} ${os.release()}, ${Math.round(os.totalmem() / 2 ** 30)} GB memory`,
    `model ${l.model} (${l.provider || 'ollama'})${l.fastModel ? `, fast model ${l.fastModel}` : ''}, level ${config.intelligence?.level}, play mode ${config.play?.mode || 'own'}, one life ${config.mind?.hardcore ?? 'auto'}`,
    `server ${where}${config.profile ? `, bot save "${config.profile}"` : ''}`,
    `settings that aren't the default: ${JSON.stringify(settings)}`,
    'Left out: keys, passwords, e-mail and server addresses, your user name in folder names. In here: chat, player names, coordinates.'
  ]
}

/** Logger methods that also write to the file, whatever the console's level is. */
function attach (log, file) {
  for (const [method, tag] of [['debug', 'DEBUG'], ['info', 'INFO'], ['warn', 'WARN'], ['error', 'ERROR'], ['mind', 'MIND'], ['chat', 'CHAT']]) {
    const original = log[method]?.bind(log)
    log[method] = (msg, ...rest) => { try { file.write(tag, msg) } catch { /* never in the way */ } return original?.(msg, ...rest) }
  }
  return log
}

/** The newest log of a bot's save folder: { file, size, at } or null. */
function newest (dir) {
  try {
    return fs.readdirSync(dir).filter((f) => /^bot-.*\.log$/.test(f)).map((f) => { const s = fs.statSync(path.join(dir, f)); return { file: path.join(dir, f), size: s.size, at: s.mtimeMs } }).sort((a, b) => b.at - a.at)[0] || null
  } catch { return null }
}

module.exports = { LogFile, Tally, scrubber, secretsOf, hostsOf, isLocal, changed, commitOf, dirFor, headerFor, attach, newest, watchStalls }
