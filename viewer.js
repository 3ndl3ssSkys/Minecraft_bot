'use strict'

/**
 * viewer.js — optional: watch and talk to the bot in a browser. Off unless `viewer.enabled`, `--viewer` or `!viewer on`.
 *
 * http://localhost:3007 shows its first-person view (prismarine-viewer) next to a panel: coordinates, health, food,
 * game mode, what it's doing, its goal and last thought, its inventory, the chat log, and a box to give it !commands,
 * talk to it, or make it say something in game. Always behind a key (viewer.password, or one made for you: data/viewer-key.txt).
 *
 * viewer.watch adds a second page, /watch, that needs no key: the view, hearts and hotbar, nothing to click, no chat, no
 * thoughts. What it is sent is moved sideways by a fixed amount, so it doesn't give away where in the world the bot is.
 *
 * prismarine-viewer knows Minecraft up to 1.21.4. Newer worlds (26.x) are translated block by block to the nearest
 * version it knows (same block names; unknown blocks become stone or air), so the view stays readable.
 */

const fs = require('fs')
const path = require('path')
const http = require('http')
const https = require('https')
const { Vec3 } = require('vec3')
const { resolvePointing, describePointing } = require('./pointing')
const viewmodels = require('./viewmodels')
const viewworld = require('./viewworld')

const MAX_FEED = 300
const MAX_WATCHERS = 8 // pages on the view-only link at once: each is sent the world around the bot

/** Map every block state of one version to the same block in another (by name; exact state when the properties match). */
function stateMap (srcData, dstData) {
  const max = Math.max(...srcData.blocksArray.map((b) => b.maxStateId ?? b.minStateId ?? 0))
  const map = new Int32Array(max + 1)
  const stone = dstData.blocksByName.stone.defaultState
  for (const b of srcData.blocksArray) {
    if (b.minStateId === undefined) continue
    const t = dstData.blocksByName[b.name]
    const same = t && JSON.stringify(b.states || []) === JSON.stringify(t.states || [])
    const fallback = t ? t.defaultState : (b.boundingBox === 'block' ? stone : 0)
    for (let s = b.minStateId; s <= b.maxStateId; s++) map[s] = same ? t.minStateId + (s - b.minStateId) : fallback
  }
  return map
}

/** Copy a chunk column into another version's format, translating block states (empty sections skipped). */
function convertColumn (column, DstChunk, map) {
  const minY = column.minY ?? 0
  const height = column.worldHeight ?? 256
  const dst = new DstChunk({ minY, worldHeight: height })
  const json = JSON.parse(column.toJson())
  const sections = json.sections || []
  const pos = new Vec3(0, 0, 0)
  for (let i = 0; i < sections.length; i++) {
    let empty = false
    try {
      const sec = typeof sections[i] === 'string' ? JSON.parse(sections[i]) : sections[i]
      const data = typeof sec?.data === 'string' ? JSON.parse(sec.data) : sec?.data
      empty = !sec || (data?.type === 'single' && data.value === 0) || sec.solidBlockCount === 0
    } catch { /* unknown layout: copy it */ }
    if (empty) continue
    const y0 = minY + i * 16
    for (let y = y0; y < y0 + 16; y++) {
      pos.y = y
      for (let x = 0; x < 16; x++) {
        pos.x = x
        for (let z = 0; z < 16; z++) {
          pos.z = z
          const id = column.getBlockStateId(pos)
          if (id) dst.setBlockStateId(pos, map[id] ?? 0)
        }
      }
    }
  }
  return dst
}

const CUBE_FACES = { up: ['up', 'top', 'end', 'all'], left: ['north', 'front', 'side', 'all'], right: ['east', 'side', 'all'] }
const TINTS = [[/grass_block_top|^short_grass|^tall_grass|^fern|large_fern/, '#91bd59'], [/birch_leaves/, '#80a755'], [/spruce_leaves/, '#619961'], [/_leaves|^vine/, '#77ab2f'], [/lily_pad/, '#208030']]

/**
 * Inventory icons from the textures prismarine-viewer ships (Minecraft's own item and block textures).
 * iconFor(name) → { flat: 'items/x.png' } for items, { cube: { up, left, right }, tint, half } for blocks (the page draws
 * the little 3D block like the game does), or null (the page writes the name instead: items newer than the textures).
 */
function iconResolver (dir) {
  const list = (sub) => { try { return new Set(fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4))) } catch { return new Set() } }
  const items = list('items')
  const blocks = list('blocks')
  let models = {}
  try { models = JSON.parse(fs.readFileSync(path.join(dir, 'blocks_models.json'), 'utf8')) } catch { /* no models: items only */ }
  const cache = new Map()
  const strip = (r) => String(r || '').replace(/^minecraft:/, '').replace(/^blocks?\//, '')
  const tintOf = (t) => (TINTS.find(([re]) => re.test(t)) || [])[1]

  /** Textures and lineage of a block model, children overriding parents ('#side' references resolved). */
  function model (name) {
    const textures = {}
    const chain = []
    let elements = null
    let m = models[name]
    let guard = 0
    while (m && guard++ < 12) {
      for (const [k, v] of Object.entries(m.textures || {})) if (!(k in textures)) textures[k] = v
      if (!elements && m.elements) elements = m.elements
      const parent = strip(m.parent)
      if (!parent) break
      chain.push(parent)
      m = models[parent]
    }
    const resolve = (v, depth = 0) => (typeof v === 'string' && v.startsWith('#') && depth < 8) ? resolve(textures[v.slice(1)], depth + 1) : v
    // A model with its own full-size box (grass_block, ...) counts as a cube: its faces name the textures.
    const box = elements?.[0]
    const faces = box && String(box.from) === '0,0,0' && String(box.to) === '16,16,16' ? box.faces : null
    if (faces && !chain.includes('cube')) {
      chain.push('cube')
      for (const [face, key] of [['up', 'up'], ['north', 'north'], ['east', 'east']]) if (faces[face]?.texture && !(key in textures)) textures[key] = faces[face].texture
    }
    return { chain, tex: (keys) => { for (const k of keys) { const v = strip(resolve(textures[k])); if (v && blocks.has(v)) return v } return null }, any: () => Object.values(textures).map((v) => strip(resolve(v))).find((v) => v && blocks.has(v)) }
  }

  function compute (name) {
    for (const n of [name, `${name}_00`, `${name}_standby`]) if (items.has(n)) return { flat: `items/${n}.png` }
    const m = model(name)
    const cube = m.chain.includes('cube') || m.chain.includes('leaves')
    const half = /_slab$/.test(name)
    if (cube || half || /_stairs$/.test(name)) {
      const up = m.tex(half || /_stairs$/.test(name) ? ['top', 'side'] : CUBE_FACES.up)
      const left = m.tex(half || /_stairs$/.test(name) ? ['side', 'top'] : CUBE_FACES.left) || up
      const right = m.tex(half || /_stairs$/.test(name) ? ['side', 'top'] : CUBE_FACES.right) || left
      if (up || left) {
        const t = up || left
        return { cube: { up: `blocks/${up || left}.png`, left: `blocks/${left || t}.png`, right: `blocks/${right || t}.png` }, tint: tintOf(up || ''), tintSides: /_leaves$/.test(name) ? tintOf(name) : undefined, half: half || undefined }
      }
    }
    const flat = m.any() || (blocks.has(name) ? name : null)
    if (flat) return { flat: `blocks/${flat}.png`, tint: tintOf(flat) }
    return null
  }

  return {
    iconFor (name) {
      if (!cache.has(name)) cache.set(name, compute(String(name)))
      return cache.get(name)
    }
  }
}

class BotViewer {
  constructor (agent) {
    this.agent = agent
    this.feed = [] // { at, kind, text }
    this.clients = new Set() // SSE responses
    this.server = null
  }

  get cfg () { return this.agent.config.viewer }

  /** Start the web server (once). Returns the URL, or null if prismarine-viewer isn't installed. */
  start () {
    if (this.server) return this.url
    const agent = this.agent
    let pv
    try {
      pv = {
        WorldView: require('prismarine-viewer/viewer/lib/worldView').WorldView, // not the package index: that loads the offscreen renderer (native canvas)
        setupRoutes: require('prismarine-viewer/lib/common').setupRoutes,
        getVersion: require('prismarine-viewer/viewer/lib/version').getVersion,
        express: require(require.resolve('express', { paths: [path.dirname(require.resolve('prismarine-viewer/package.json'))] })),
        socketIo: require(require.resolve('socket.io', { paths: [path.dirname(require.resolve('prismarine-viewer/package.json'))] }))
      }
    } catch (err) {
      agent.log.warn(`The viewer needs prismarine-viewer: run "npm install" in the bot folder (it's an optional extra). (${err.message.split('\n')[0]})`)
      return null
    }
    const { host, port } = this.cfg
    // Always a key. A tunnel or port forward (playit, ngrok, a router) reaches the viewer from this PC itself, so without
    // a key anyone with the link could give the bot owner commands. With no viewer.password, a random one is made once
    // and kept next to the save; the link printed below has it in.
    const password = this.cfg.password || this.autoKey()
    const bindHost = host
    const app = pv.express()
    const tls = this.cfg.https ? this.certificate() : null
    const server = tls ? https.createServer(tls, app) : http.createServer(app)
    const io = pv.socketIo(server, { path: '/view/socket.io' })
    const allowed = (req) => !password || req.query?.key === password || req.headers['x-key'] === password

    // Scripts the pages load by plain <script src> can't carry the key; they hold nothing private.
    const open = (p) => (p.startsWith('/view/') && p !== '/view/env') || ['/voice-client.js', '/hud.js', '/hud.css', '/favicon.ico'].includes(p)
    // The view-only page, for people without the key (viewer.watch): only to look at, never a POST.
    const watching = (req) => Boolean(this.cfg.watch) && req.method === 'GET' && ['/watch', '/watch/state', '/view/env', '/icons'].includes(req.path)
    app.use((req, res, next) => (allowed(req) || open(req.path) || watching(req)) ? next() : res.status(401).send('Wrong or missing key (add ?key=your-password to the address).'))
    app.use(pv.express.json())
    app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'web', 'panel.html')))
    app.get('/watch', (req, res) => this.cfg.watch ? res.sendFile(path.join(__dirname, 'web', 'watch.html')) : res.status(404).send('Watching is switched off (viewer.watch).'))
    app.get('/watch/state', (req, res) => this.cfg.watch ? res.json(this.watchState()) : res.status(404).json({ online: false }))
    for (const f of ['hud.js', 'hud.css']) app.get(`/${f}`, (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'web', f)))
    // Voice (voice.js): a small page to talk with it, and the routes the page uses.
    const voice = agent.voice
    app.get('/voice', (req, res) => res.sendFile(path.join(__dirname, 'web', 'voice.html')))
    app.get('/voice-client.js', (req, res) => res.type('js').sendFile(path.join(__dirname, 'web', 'voice-client.js')))
    app.get('/voice/settings', (req, res) => res.json({ ...voice.settings(), secureHint: !tls && bindHost !== '127.0.0.1' }))
    app.post('/voice/hello', (req, res) => { voice.hello(req.body?.id, req.body?.mode); res.json({ ok: true }) })
    app.post('/voice/heard', (req, res) => res.json(voice.heard(req.body?.text, { ptt: Boolean(req.body?.ptt) })))
    app.post('/voice/done', (req, res) => { voice.spoken(String(req.body?.id || '')); res.json({ ok: true }) })
    app.post('/voice/listen', pv.express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
      try {
        const text = await voice.transcribe(req.body, req.headers['content-type'] || 'audio/webm')
        res.json({ text, ...(text ? voice.heard(text, { ptt: req.query.ptt === '1' }) : { ok: false, why: 'nothing heard' }) })
      } catch (err) { res.json({ ok: false, why: `speech-to-text failed: ${err.message}` }) }
    })
    app.get('/voice/audio/:id', (req, res) => {
      const a = voice.audio.get(req.params.id)
      if (!a) return res.status(404).end()
      res.type(a.type).send(a.buf)
    })
    // The 3D view: prismarine-viewer's page, with our script loaded first (field of view, smooth turning, the camera for pointing).
    const viewIndex = (req, res) => res.type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>view</title><style>html{overflow:hidden}html,body{height:100%;margin:0;padding:0;background:#000}canvas{height:100%;width:100%;display:block}</style></head><body><script src="addon.js"></script><script src="index.js"></script></body></html>')
    // Our own renderer (viewer.engine "game"): the world drawn from the game's own block files, with its light.
    const gameIndex = (req, res) => res.type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>view</title><style>html{overflow:hidden}html,body{height:100%;margin:0;padding:0;background:#000}canvas{height:100%;width:100%;display:block}</style></head><body><script src="addon.js"></script><script src="three.js"></script><script src="socket.io/socket.io.js"></script><script src="mesher.js"></script><script src="entities.js"></script><script src="app.js"></script></body></html>')
    const index = (req, res) => (req.query.engine ? req.query.engine === 'game' : this.gameEngine()) ? gameIndex(req, res) : viewIndex(req, res)
    app.get('/view/', index)
    app.get('/view/index.html', index)
    const web = (name) => (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'web', name))
    app.get('/view/app.js', web('view-app.js'))
    app.get('/view/mesher.js', web('view-mesher.js'))
    app.get('/view/entities.js', (req, res) => fs.existsSync(path.join(__dirname, 'web', 'view-entities.js')) ? web('view-entities.js')(req, res) : res.type('js').send(''))
    app.get('/view/three.js', (req, res) => res.set('Cache-Control', 'public, max-age=86400').sendFile(require.resolve('three/build/three.min.js', { paths: [path.dirname(require.resolve('prismarine-viewer/package.json'))] })))
    app.get('/view/world/palette.json', (req, res) => {
      const packed = safe(() => this.palette(String(req.query.set || '')))
      if (!packed) return res.status(404).json({ error: 'no palette' })
      res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache' }).send(packed)
    })
    app.get('/view/world/atlas.png', (req, res) => {
      const set = safe(() => this.worldSet())
      if (!set || (req.query.set && req.query.set !== set.id)) return res.status(404).end()
      res.set('Cache-Control', 'no-cache').type('png').sendFile(set.atlasFile, { dotfiles: 'allow' })
    })
    app.get('/view/world/colormap/:name.png', (req, res) => {
      const file = safe(() => this.worldSet()?.colormaps?.[String(req.params.name)])
      if (!file) return res.status(404).end()
      res.set('Cache-Control', 'no-cache').type('png').sendFile(file, { dotfiles: 'allow' })
    })
    this.mobs = safe(() => { const { MobAssets } = require('./viewassets'); return new MobAssets({ dir: path.join(this.assetDir(), 'mobs'), log: agent.log }) }) || null
    if (this.mobs) safe(() => this.mobs.routes(app, '/view'))
    app.get('/view/addon.js', (req, res) => res.sendFile(path.join(__dirname, 'web', 'view-addon.js')))
    // The page's script with its mob models repaired (stretched zombies and sheep, invisible villagers, horses, cats…).
    this.models = viewmodels.load()
    if (this.models.script) {
      const plain = Buffer.from(this.models.script)
      const packed = require('zlib').gzipSync(plain)
      app.get('/view/index.js', (req, res) => {
        res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' })
        if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) res.set('Content-Encoding', 'gzip').send(packed)
        else res.send(plain)
      })
    }
    // What the view needs to look like the game, 10 times a second: time, weather, light, held item, swings, digging.
    app.get('/view/env', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' })
      let last = ''
      const full = allowed(req)
      const send = () => {
        if (!full && !this.cfg.watch) return void res.end()
        const e = safe(() => full ? this.env() : this.moved(this.env()))
        const text = e && JSON.stringify(e)
        if (text && text !== last) { last = text; res.write(`data: ${text}\n\n`) }
      }
      send()
      const timer = setInterval(send, 100)
      req.on('close', () => clearInterval(timer))
    })
    app.get('/icons', (req, res) => {
      const icons = this.icons()
      const out = {}
      for (const n of String(req.query.names || '').split(',').filter(Boolean).slice(0, 200)) out[n] = icons ? icons.iconFor(n) : null
      res.json({ base: `/view/textures/${this.textureVersion()}/`, icons: out })
    })
    app.post('/control', (req, res) => {
      try { res.json(this.handleControl(req.body || {})) } catch (err) { res.json({ ok: false, error: err.message }) }
    })
    app.post('/point', (req, res) => {
      try { res.json(this.handlePoint(req.body || {})) } catch (err) { res.json({ ok: false, error: err.message }) }
    })
    app.get('/state', (req, res) => res.json(this.status()))
    app.get('/events', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' })
      res.write(`event: feed\ndata: ${JSON.stringify(this.feed.slice(-120))}\n\n`)
      this.clients.add(res)
      req.on('close', () => this.clients.delete(res))
    })
    app.post('/send', (req, res) => {
      const { mode, text } = req.body || {}
      const r = this.handleInput(String(mode || ''), String(text || '').slice(0, 256))
      res.json(r)
    })

    pv.setupRoutes(app, '/view') // after our routes: its compression would buffer the live event stream
    io.use((socket, next) => {
      if (!password || socket.handshake.query?.key === password || socket.handshake.headers.referer?.includes(`key=${password}`)) return next()
      if (!this.cfg.watch) return next(new Error('unauthorized'))
      if (this.watchers() >= MAX_WATCHERS) return next(new Error('too many people are watching'))
      socket.data.watch = true
      next()
    })
    io.on('connection', (socket) => this.onViewer(socket, pv))

    server.listen(port, bindHost, () => agent.log.info(`Viewer: ${tls ? 'https' : 'http'}://${bindHost === '0.0.0.0' ? 'localhost' : bindHost}:${port}/?key=${encodeURIComponent(password)} (the bot's view, inventory, coordinates and chat; keep the key to yourself: it gives owner control)${this.cfg.watch ? `\n        Only watching, no key needed: ${this.watchUrl()}` : ''}`))
    server.on('error', (err) => agent.log.warn(`Viewer could not start on port ${port}: ${err.message}`))
    this.server = server
    this.io = io
    this.url = `${tls ? 'https' : 'http'}://${bindHost}:${port}`
    this.tapLog()
    this.timer = setInterval(() => this.broadcast('state', this.status()), 1000)
    this.timer.unref?.()
    return this.url
  }

  // ------------------------------------------------------------------ watching without a key (viewer.watch)

  watchUrl () { return `${this.cfg.https ? 'https' : 'http'}://${this.cfg.host === '0.0.0.0' ? 'localhost' : this.cfg.host}:${this.cfg.port}/watch` }

  watchers () { return this.io ? [...this.io.of('/').sockets.values()].filter((s) => s.data.watch).length : 0 }

  /** Turn the view-only page on or off while it runs; off also ends the pages that are open. */
  setWatch (on) {
    this.cfg.watch = Boolean(on)
    if (!on && this.io) for (const s of this.io.of('/').sockets.values()) if (s.data.watch) s.disconnect(true)
  }

  /** What the view-only page may know: how it looks on a player's own screen. No position, chat, goals, thoughts or names of others. */
  watchState () {
    const s = this.status()
    if (!s.online) return { online: false }
    const out = {}
    for (const k of ['online', 'botId', 'name', 'health', 'food', 'xp', 'xpProgress', 'hotbar', 'selected', 'gameMode', 'hardcore', 'fov']) out[k] = s[k]
    return out
  }

  /** Whole chunks, so the world still lines up: whoever watches sees it around 0, 0 instead of where it is. */
  shift () {
    const p = this.agent.bot?.entity?.position
    if (!this._shift && p) this._shift = { x: -(Math.floor(p.x) >> 4) * 16, z: -(Math.floor(p.z) >> 4) * 16 }
    return this._shift || { x: 0, z: 0 }
  }

  /** The same thing with every position in it moved by shift(). */
  moved (o) {
    if (!o) return o
    const { x: dx, z: dz } = this.shift()
    const at = (p) => (p && Number.isFinite(p.x) ? { ...p, x: p.x + dx, z: p.z + dz } : p)
    const out = { ...o }
    for (const k of ['look', 'dig', 'pos']) if (k in out) out[k] = at(out[k])
    return out
  }

  /** A socket for someone who only watches: everything it is sent goes through moved(). */
  watchSocket (socket) {
    const at = (d) => { const { x, z } = this.shift(); return { ...d, x: d.x + x, z: d.z + z } }
    const chunk = (d) => { const { x, z } = this.shift(); return { ...d, x: d.x + x / 16, z: d.z + z / 16, ...(d.signs ? { signs: d.signs.map(at) } : {}) } }
    const by = { column: chunk, unload: chunk, block: at, position: (d) => this.moved(d), entity: (d) => { const e = this.moved(d); delete e.uuid; return e }, world: (d) => d }
    return { on: (...a) => socket.on(...a), emit: (ev, d) => { if (by[ev]) socket.emit(ev, by[ev](d)) } }
  }

  stop () {
    clearInterval(this.timer)
    for (const res of this.clients) res.end()
    this.clients.clear()
    this.io?.close()
    this.server?.close()
    this.server = null
  }

  /**
   * A self-signed certificate for https (browsers only allow the microphone on https or localhost). Made once and
   * kept next to the save file; the browser warns about it the first time ("Advanced → continue").
   */
  certificate () {
    const file = path.join(path.dirname(path.resolve(__dirname, this.agent.config.learning.file)), 'viewer-cert.json')
    try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); if (c.key && c.cert) return c } catch { /* make one */ }
    let forge
    try { forge = require('node-forge') } catch {
      this.agent.log.warn('viewer.https needs node-forge: run "npm install" in the bot folder. Using http.')
      return null
    }
    const keys = forge.pki.rsa.generateKeyPair(2048)
    const cert = forge.pki.createCertificate()
    cert.publicKey = keys.publicKey
    cert.serialNumber = String(Date.now())
    cert.validity.notBefore = new Date()
    cert.validity.notAfter = new Date(Date.now() + 5 * 365 * 86400000)
    const attrs = [{ name: 'commonName', value: 'minecraft-bot' }]
    cert.setSubject(attrs)
    cert.setIssuer(attrs)
    const ips = Object.values(require('os').networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4').map((i) => ({ type: 7, ip: i.address }))
    cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...ips] }])
    cert.sign(keys.privateKey, forge.md.sha256.create())
    const out = { key: forge.pki.privateKeyToPem(keys.privateKey), cert: forge.pki.certificateToPem(cert) }
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(out)) } catch { /* use it this time anyway */ }
    return out
  }

  /**
   * The scene around the camera for the 3D view (web/view-addon.js): sky and weather, the light where its eyes are,
   * what it holds, arm swings and the block it's breaking, so the view can draw them the way the game does.
   */
  env () {
    const bot = this.agent.bot
    if (!bot?.entity) return null
    this.hookSwings(bot)
    const p = bot.entity.position
    const eye = bot.blockAt(p.offset(0, 1.62, 0))
    const feet = bot.blockAt(p)
    const head = safe(() => bot.inventory.slots[bot.getEquipmentDestSlot('head')]?.name) || ''
    const biome = feet?.biome
    // By name: unknown biomes read as temperature 0, which would make it snow everywhere.
    const snowy = Boolean(biome?.name && (/snow|frozen|ice|grove|jagged|frosted/.test(biome.name) || biome.precipitation === 'snow'))
    const v = bot.entity.velocity || { x: 0, z: 0 }
    const dig = this.digging && bot.targetDigBlock ? this.digging : null
    return {
      ver: this.textureVersion(),
      time: bot.time?.timeOfDay ?? 6000,
      day: bot.time?.day ?? 0,
      cycle: bot.time?.doDaylightCycle !== false,
      dim: String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, ''),
      rain: Boolean(bot.isRaining),
      thunder: (bot.thunderState ?? 0) > 0,
      snowy,
      // 0..1: how bright it is where its eyes are (sky light by time of day, or torches and the like)
      sky: eye?.skyLight ?? 15,
      block: eye?.light ?? 0,
      eyeIn: /water|bubble_column/.test(eye?.name || '') ? 'water' : /lava/.test(eye?.name || '') ? 'lava' : /powder_snow/.test(eye?.name || '') ? 'snow' : null,
      sneak: Boolean(bot.getControlState?.('sneak')),
      sprint: Boolean(bot.getControlState?.('sprint')),
      ground: Boolean(bot.entity.onGround),
      speed: Math.round(Math.hypot(v.x, v.z) * 1000) / 1000,
      held: bot.heldItem?.name || null,
      slot: bot.quickBarSlot,
      swing: this.swings || 0,
      hurt: this.agent.lastHurtAt || 0,
      health: Math.round(bot.health ?? 20),
      dead: Boolean(this.agent.dead),
      pumpkin: head === 'carved_pumpkin',
      viewDistance: this.cfg.viewDistance,
      look: this.lookedAt(bot),
      dig: dig ? { x: dig.pos.x, y: dig.pos.y, z: dig.pos.z, progress: Math.min(1, (Date.now() - dig.at) / Math.max(50, dig.ms)) } : null
    }
  }

  /** The block under the crosshair within reach, with its outline boxes: the game frames it in thin black lines. */
  lookedAt (bot) {
    const b = safe(() => bot.blockAtCursor(bot.game?.gameMode === 'creative' ? 5 : 4.5))
    if (!b || !b.position) return null
    const boxes = (b.shapes && b.shapes.length ? b.shapes : [[0, 0, 0, 1, 1, 1]]).map((s) => s.map((v) => Math.round(v * 1000) / 1000))
    return { x: b.position.x, y: b.position.y, z: b.position.z, boxes }
  }

  /** Count arm swings and remember the block being dug (for the view's hand and crack animations). */
  hookSwings (bot) {
    if (bot.__viewHooked) return
    bot.__viewHooked = true
    const swing = bot.swingArm?.bind(bot)
    if (swing) bot.swingArm = (...a) => { this.swings = (this.swings || 0) + 1; return swing(...a) }
    const dig = bot.dig?.bind(bot)
    if (dig) {
      bot.dig = (block, ...a) => {
        this.digging = { pos: block.position.clone(), at: Date.now(), ms: safe(() => bot.digTime(block)) || 1000 }
        const done = () => { if (this.digging?.pos?.equals(block.position)) this.digging = null }
        return dig(block, ...a).finally(done)
      }
    }
  }

  /** The viewer's key when no viewer.password is set: made once, kept next to the save (data/viewer-key.txt). */
  autoKey () {
    const file = path.join(path.dirname(path.resolve(__dirname, this.agent.config.learning.file)), 'viewer-key.txt')
    try { const k = fs.readFileSync(file, 'utf8').trim(); if (k) return k } catch { /* not made yet */ }
    const k = require('crypto').randomBytes(9).toString('base64url')
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, k + '\n') } catch { /* this run only */ }
    return k
  }

  /** Which prismarine-viewer texture set to use (the nearest version it has). */
  textureVersion () {
    try {
      const { getVersion } = require('prismarine-viewer/viewer/lib/version')
      return getVersion(this.agent.bot?.version) || '1.21.4'
    } catch { return '1.21.4' }
  }

  icons () {
    const v = this.textureVersion()
    if (this._icons?.v === v) return this._icons.r
    let dir
    try { dir = path.join(path.dirname(require.resolve('prismarine-viewer/package.json')), 'public', 'textures', v) } catch { return null }
    this._icons = { v, r: iconResolver(dir) }
    return this._icons.r
  }

  get owner () { return this.agent.config.behavior.owners[0] || 'Owner' }

  /**
   * The panel's controls: feelings, goals and tasks. The watcher acts as the first owner, so this is the same
   * power as owner !commands, just with buttons.
   */
  handleControl (b) {
    const agent = this.agent
    const who = this.owner
    const { goals, emotions, tasks, brain } = agent
    const text = String(b.text || '').trim().slice(0, 160)
    if (b.type === 'emotion') {
      if (b.unlock) { agent.applySetting('emotions.lock', null); this.push('you', '(feelings unlocked)'); return { ok: true } }
      const label = String(b.label || '').toLowerCase()
      const intensity = Math.max(1, Math.min(10, Math.round(Number(b.intensity) || 7)))
      if (b.lock) {
        agent.applySetting('emotions.lock', label)
        agent.applySetting('emotions.lockIntensity', intensity)
      } else if (!emotions.setTo(label, intensity)) return { ok: false, error: `unknown feeling "${label}"` }
      else agent.applySetting('emotions.lock', null)
      agent.memory.addEvent('feeling', `You suddenly feel ${label}.`)
      this.push('you', `(feeling set to ${label} ${intensity}/10${b.lock ? ', locked' : ''})`)
      return { ok: true }
    }
    if (b.type === 'goal') {
      const findLong = () => goals.longTerm.find((g) => g.id === Number(b.id) && g.status === 'active')
      switch (b.op) {
        case 'life': goals.setOverarching(text, who); break
        case 'addLong': if (!goals.addLongTerm(text, who)) return { ok: false, error: 'empty goal' }; break
        case 'dropLong': case 'doneLong': {
          const g = findLong()
          if (!g) return { ok: false, error: 'no such goal' }
          goals.closeLongTerm(g, b.op === 'doneLong' ? 'done' : 'dropped')
          break
        }
        case 'editLong': { const g = findLong(); if (!g || !text) return { ok: false, error: 'no such goal' }; g.text = text; g.source = who; goals.dirty(); break }
        case 'current': if (!text) return { ok: false, error: 'empty goal' }; goals.setCurrent(text, who); brain?.onNewGoal(); break
        case 'doneCurrent': case 'dropCurrent': case 'clearCurrent':
          if (!goals.current) return { ok: false, error: 'no current goal' }
          if (b.op === 'clearCurrent') goals.setCurrent('', who)
          else goals.finishCurrent(b.op === 'doneCurrent' ? 'done' : 'gave_up')
          brain?.onNewGoal()
          break
        case 'steps': if (!goals.current) return { ok: false, error: 'set a goal first' }; goals.setSteps((b.steps || []).map(String).slice(0, 8)); break
        case 'queue': if (!goals.enqueue(text, { priority: b.priority ?? 5, source: who })) return { ok: false, error: 'empty, or already on the list' }; break
        case 'unqueue': goals.backlog = goals.backlog.filter((g) => g.text !== text); goals.dirty(); break
        case 'replan': goals.want(`${who} asked you to rethink your plans`); goals.lastPlanAt = 0; goals.maybePlan(); break
        default: return { ok: false, error: `unknown goal change "${b.op}"` }
      }
      this.push('you', `(goals: ${b.op}${text ? ` "${text}"` : ''})`)
      return { ok: true }
    }
    if (b.type === 'task') {
      if (b.op === 'cancel') {
        const t = tasks.cancel(b.id, who)
        if (!t) return { ok: false, error: 'no such task' }
        this.push('you', `(called off: ${t.description})`)
        return { ok: true }
      }
      if (b.op === 'add') {
        if (!text) return { ok: false, error: 'empty' }
        // Asked like a person would ask: it decides (owners usually get a yes), and says so in chat.
        return this.handleInput('talk', text)
      }
    }
    return { ok: false, error: 'unknown control' }
  }

  /**
   * A click or a circle on the view: work out what is there (pointing.js), outline it in the view, and tell the bot.
   * body: { cam: { pos, yaw, pitch, fov, aspect }, point: {x, y} | outline: [{x, y}...], note }
   */
  handlePoint (b) {
    const agent = this.agent
    const bot = agent.bot
    if (!bot?.entity) return { ok: false, error: 'the bot is not in a world right now' }
    const c = b.cam || {}
    const eye = bot.entity.position.offset(0, 1.62, 0)
    const cam = {
      pos: c.pos && [c.pos.x, c.pos.y, c.pos.z].every(Number.isFinite) && new Vec3(c.pos.x, c.pos.y, c.pos.z).distanceTo(eye) < 8 ? c.pos : eye,
      yaw: Number.isFinite(c.yaw) ? c.yaw : bot.entity.yaw,
      pitch: Number.isFinite(c.pitch) ? c.pitch : bot.entity.pitch,
      fov: Math.max(20, Math.min(130, Number(c.fov) || this.cfg.fov || 70)),
      aspect: Math.max(0.2, Math.min(5, Number(c.aspect) || 16 / 9))
    }
    const outline = Array.isArray(b.outline) ? b.outline.slice(0, 400).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)) : null
    const shape = outline && outline.length >= 3 ? { outline } : { point: { x: Number(b.point?.x) || 0, y: Number(b.point?.y) || 0 } }
    const r = resolvePointing(bot, cam, shape)
    if (!r.blocks.length && !r.entities.length) return { ok: false, error: 'nothing there (out of range or sky)' }
    const desc = describePointing(r, bot.entity.position, { coords: safe(() => agent.coordsKnown()) !== false })
    this.highlight(r)
    const note = String(b.note || '').trim().slice(0, 200)
    agent.onPointedAt(this.owner, desc, note)
    this.push('you', `(pointed at ${desc}${note ? `: "${note}"` : ''})`)
    return { ok: true, desc, result: { kind: r.kind, blocks: r.blocks.map((x) => ({ name: x.name, count: x.count })), entities: r.entities.map((e) => e.label) } }
  }

  /** Outline what was pointed at in every open view for 20 s. */
  highlight (r) {
    if (!this.io) return
    for (const id of this.marks || []) this.io.to('full').emit('primitive', { id })
    this.marks = []
    const add = (start, end, color) => {
      const id = `point-${this.marks.length}`
      this.marks.push(id)
      this.io.to('full').emit('primitive', { id, type: 'boxgrid', start, end, color })
    }
    for (const b of r.blocks.slice(0, 6)) add({ x: b.pos.x, y: b.pos.y, z: b.pos.z }, { x: b.pos.x + 1, y: b.pos.y + 1, z: b.pos.z + 1 }, 'yellow')
    for (const e of r.entities.slice(0, 6)) {
      const ent = this.agent.bot.entities[e.id]
      const w = (ent?.width || 0.6) / 2
      const h = ent?.height || 1.8
      add({ x: e.pos.x - w, y: e.pos.y, z: e.pos.z - w }, { x: e.pos.x + w, y: e.pos.y + h, z: e.pos.z + w }, 'red')
    }
    clearTimeout(this.markTimer)
    const ids = this.marks
    this.markTimer = setTimeout(() => { for (const id of ids) this.io?.emit('primitive', { id }) }, 20000)
    this.markTimer.unref?.()
  }

  /** Copy what the bot logs (chat, thoughts, actions) into the panel's feed. */
  tapLog () {
    const log = this.agent.log
    if (log._viewerTapped) return
    log._viewerTapped = true
    for (const kind of ['info', 'warn', 'mind', 'chat']) {
      const original = log[kind]?.bind(log)
      if (!original) continue
      log[kind] = (msg, ...rest) => {
        original(msg, ...rest)
        if (kind === 'mind') this.lastMind = String(msg).replace(/\x1b\[[0-9;]*m/g, '')
        this.push(kind, String(msg))
      }
    }
  }

  push (kind, text) {
    const item = { at: Date.now(), kind, text }
    this.feed.push(item)
    if (this.feed.length > MAX_FEED) this.feed.splice(0, this.feed.length - MAX_FEED)
    this.broadcast('line', item)
  }

  broadcast (event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of this.clients) res.write(msg)
  }

  /** The panel's input box: !commands (as an owner), talking to it (as the first owner), or saying something in game. */
  handleInput (mode, text) {
    const agent = this.agent
    if (!text.trim()) return { ok: false, error: 'empty' }
    if (!agent.bot?.entity) return { ok: false, error: 'the bot is not in a world right now' }
    const prefix = agent.config.behavior.commandPrefix
    if (mode === 'command' || text.startsWith(prefix)) {
      this.push('you', `${prefix}${text.replace(new RegExp(`^\\${prefix}`), '')}`)
      agent.responder.handleCommand('@console', text.replace(new RegExp(`^\\${prefix}`), ''), false).catch((err) => this.push('warn', err.message))
      return { ok: true }
    }
    if (mode === 'say') {
      this.push('you', `(say) ${text}`)
      agent.bot.chat(text)
      return { ok: true }
    }
    const me = agent.config.behavior.owners[0] || 'Owner'
    this.push('you', `${me}: ${text}`)
    agent.responder.onMessage(me, text, { whisper: true })
    return { ok: true }
  }

  /** What the panel shows (a person watching always sees the coordinates, whatever the bot knows). */
  status () {
    const agent = this.agent
    const bot = agent.bot
    if (!bot?.entity) return { online: false }
    const p = bot.entity.position
    const slot = (i) => {
      const it = bot.inventory.slots[i]
      if (!it) return null
      const max = it.maxDurability
      return { name: it.name, count: it.count, dur: max ? Math.max(0, (max - (it.durabilityUsed || 0)) / max) : undefined }
    }
    return {
      online: true,
      botId: bot.entity.id,
      name: bot.username,
      position: { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) },
      facing: ['south', 'west', 'north', 'east'][Math.round(((-bot.entity.yaw * 180 / Math.PI) % 360 + 360) % 360 / 90) % 4],
      dimension: String(bot.game?.dimension || '').replace('minecraft:', ''),
      gameMode: bot.game?.gameMode,
      hardcore: Boolean(bot.game?.hardcore),
      health: Math.round(bot.health ?? 0),
      food: bot.food ?? 0,
      xp: bot.experience?.level ?? 0,
      xpProgress: bot.experience?.progress ?? 0,
      time: bot.time?.timeOfDay,
      day: bot.time?.day,
      action: agent.executor?.current?.name || null,
      goal: agent.memory?.goal || null,
      feeling: safe(() => agent.emotions.dominant().label),
      knowsCoords: safe(() => agent.coordsKnown()),
      layout: agent.perception?.latest?.layout || '',
      hotbar: Array.from({ length: 9 }, (_, i) => slot(36 + i)),
      selected: bot.quickBarSlot,
      main: Array.from({ length: 27 }, (_, i) => slot(9 + i)),
      armor: [5, 6, 7, 8].map(slot),
      offhand: slot(45),
      craft: [1, 2, 3, 4].map(slot),
      craftResult: slot(0),
      players: Object.keys(bot.players).filter((n) => n !== bot.username),
      fov: this.cfg.fov || 70,
      mind: safe(() => this.mind()),
      plans: safe(() => this.plans())
    }
  }

  /** Feelings for the panel: the label, every core feeling, and the labels it can be set to. */
  mind () {
    const { emotions, config } = this.agent
    const d = emotions.dominant()
    return {
      label: d.label,
      intensity: d.intensity,
      locked: Boolean(config.emotions.lock),
      describe: emotions.describe(),
      core: Object.fromEntries(Object.entries(emotions.values).map(([k, v]) => [k, Math.round(v * 100)])),
      labels: Object.keys(require('./emotions').LABEL_TO_CORE),
      thought: this.agent.memory?.actions?.at(-1)?.thought || this.lastMind || ''
    }
  }

  /** Goals and tasks for the panel. */
  plans () {
    const { goals: g, tasks: t } = this.agent
    const c = g.current
    return {
      life: g.life ? { text: g.life.text, source: g.life.source } : null,
      longTerm: g.longTerm.filter((x) => x.status === 'active').map((x) => ({ id: x.id, text: x.text, source: x.source })),
      current: c ? { text: c.text, source: c.source, detour: c.detour || null, steps: c.steps.map((s, i) => ({ text: s.text, done: s.done, now: i === c.now })) } : null,
      backlog: [...g.backlog].sort((a, b) => g.score(b) - g.score(a)).map((x) => ({ text: x.text, priority: x.priority, source: x.source })),
      tasks: t.tasks.map((x) => ({ id: x.id, description: x.description, from: x.from, status: x.status, progress: ['gather', 'craft'].includes(x.kind) ? `${t.progress(x)}/${x.commitCount}` : null }))
    }
  }

  /** Where the game's own files are kept once fetched (next to the save; never in the repository). */
  assetDir () { return path.join(path.dirname(path.resolve(__dirname, this.agent.config.learning.file)), 'viewer-assets') }

  /** Does the page use our own renderer? (viewer.engine "game", and a world from 1.13 on: older ones have no block states.) */
  gameEngine () {
    if ((this.cfg.engine || 'game') !== 'game') return false
    const reg = this.agent.bot?.registry
    return reg ? safe(() => reg.isNewerOrEqualTo('1.13')) !== false : true
  }

  /**
   * The block files the view is drawn from: the game's own for this exact version once they are here (fetched in the
   * background the first time, viewer.gameFiles), until then and otherwise the ones prismarine-viewer ships.
   */
  worldSet () {
    const bot = this.agent.bot
    const version = bot?.version
    if (!version) return null
    if (!this.sets) this.sets = new Map()
    const have = this.sets.get(version)
    if (have && (have.full || this.cfg.gameFiles === false || have.gaveUp)) return have
    let set = null
    if (this.cfg.gameFiles !== false) {
      if (!this.fetchers) this.fetchers = new Map()
      let g = this.fetchers.get(version)
      if (!g) { g = new viewworld.GameAssets({ dir: this.assetDir(), version, log: this.agent.log }); this.fetchers.set(version, g) }
      set = g.load()
      if (!set && !g.busy && !g.failed) {
        this.agent.log.info(`Viewer: fetching the game's block files for ${version} (once, about 4 MB; the view uses older ones meanwhile).`)
        g.ensure((full) => {
          this.sets.set(version, full)
          for (const f of this.feeds || []) safe(() => f.announce())
        })
      }
      if (!set && g.failed && have) have.gaveUp = true
    }
    if (!set) set = have || viewworld.shippedSet(version)
    this.sets.set(version, set)
    return set
  }

  /** The palette for the page (every block state as ready quads), gzip-packed; built once per version and kept on disk. */
  palette (id) {
    const bot = this.agent.bot
    const set = this.worldSet()
    if (!set || !bot?.registry || (id && id !== set.id)) return null
    if (!this.palettes) this.palettes = new Map()
    const key = `${set.id}-for-${bot.version}`
    if (this.palettes.has(key)) return this.palettes.get(key)
    const zlib = require('zlib')
    const stamp = safe(() => fs.statSync(require.resolve('./viewworld')).mtimeMs) || 0
    const file = path.join(this.assetDir(), `palette-${key}.json.gz`)
    let packed = safe(() => (fs.statSync(file).mtimeMs > stamp ? fs.readFileSync(file) : null))
    if (!packed) {
      packed = zlib.gzipSync(JSON.stringify(viewworld.buildPalette(bot.registry, set)))
      safe(() => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, packed) })
    }
    this.palettes.set(key, packed)
    return packed
  }

  /** One browser tab on our own renderer: the palette's name, then columns, block changes, entities and the eyes. */
  onGameViewer (socket) {
    const bot = this.agent.bot
    const describe = safe(() => require('./viewassets').describeEntity) || ((b, e) => ({ id: e.id, name: e.name, kind: e.type, pos: e.position, yaw: e.yaw, pitch: e.pitch, width: e.width, height: e.height, username: e.username }))
    const feed = new viewworld.WorldFeed({ bot, socket, viewDistance: this.cfg.viewDistance })
    const dim = () => String(bot.game?.dimension || 'overworld').replace('minecraft:', '').replace(/^the_/, '')
    let lastDim = dim()
    feed.announce = () => {
      const set = this.worldSet()
      if (!set) return
      if (this.mobs) safe(() => this.mobs.ensure())
      socket.emit('world', { set: set.id, version: bot.version, dim: dim(), viewDistance: feed.viewDistance, ...feed.dims() })
      feed.reset()
      for (const e of Object.values(bot.entities)) emitEntity(e)
    }
    const emitEntity = (e) => { if (e && e !== bot.entity) { const d = safe(() => describe(bot, e)); if (d) socket.emit('entity', d) } }
    let lastSent = null
    const move = () => {
      const e = bot.entity
      if (!e) return
      socket.emit('position', { pos: e.position, yaw: e.yaw, pitch: this.cfg.firstPerson ? e.pitch : undefined })
      lastSent = { at: Date.now(), x: e.position.x, y: e.position.y, z: e.position.z, yaw: e.yaw, pitch: e.pitch }
    }
    const listeners = {
      entitySpawn: emitEntity,
      entityMoved: emitEntity,
      entityUpdate: emitEntity,
      entityEquip: emitEntity,
      entityHurt: (e) => { if (e && e !== bot.entity) socket.emit('entity', { id: e.id, hurt: Date.now() }) },
      entitySwingArm: (e) => { if (e && e !== bot.entity) socket.emit('entity', { id: e.id, swing: Date.now() }) },
      entityDead: (e) => { if (e && e !== bot.entity) socket.emit('entity', { id: e.id, dead: true }) },
      entityGone: (e) => socket.emit('entity', { id: e.id, delete: true }),
      move,
      forcedMove: move,
      respawn: () => { move(); if (dim() !== lastDim) { lastDim = dim(); feed.announce() } },
      spawn: () => { if (dim() !== lastDim) { lastDim = dim(); feed.announce() } }
    }
    const resend = setInterval(() => {
      const e = bot.entity
      const l = lastSent
      if (e && (!l || Date.now() - l.at > 500 || Math.abs(l.x - e.position.x) + Math.abs(l.y - e.position.y) + Math.abs(l.z - e.position.z) > 0.01 || l.yaw !== e.yaw || l.pitch !== e.pitch)) move()
    }, 500)
    for (const [ev, fn] of Object.entries(listeners)) bot.on(ev, fn)
    if (!this.feeds) this.feeds = new Set()
    this.feeds.add(feed)
    feed.start()
    feed.announce()
    move()
    socket.on('disconnect', () => { clearInterval(resend); feed.stop(); this.feeds.delete(feed); for (const [ev, fn] of Object.entries(listeners)) bot.removeListener(ev, fn) })
  }

  /** One browser tab watching: the world (translated when the version is newer than the viewer knows) and the bot's eyes. */
  onViewer (socket, pv) {
    const bot = this.agent.bot
    if (!bot?.entity) { socket.disconnect(); return }
    if (socket.data.watch) { // only ever the page with positions moved
      if (safe(() => bot.registry.isNewerOrEqualTo('1.13')) === false) return void socket.disconnect()
      return this.onGameViewer(this.watchSocket(socket))
    }
    socket.join('full')
    if (socket.handshake.query?.engine === 'game') return this.onGameViewer(socket)
    const known = pv.getVersion(bot.version)
    const viewVersion = known || '1.21.4'
    socket.emit('version', viewVersion)
    let world = bot.world
    let mapId = (id) => id
    if (!known) {
      const map = stateMap(bot.registry, require('minecraft-data')(viewVersion))
      const DstChunk = require('prismarine-chunk')(viewVersion)
      mapId = (id) => map[id] ?? 0
      world = {
        getColumnAt: async (pos) => { const c = await bot.world.getColumnAt(pos); return c ? convertColumn(c, DstChunk, map) : null },
        raycast: (...a) => bot.world.raycast(...a)
      }
    }
    const view = new pv.WorldView(world, this.cfg.viewDistance, bot.entity.position, socket)
    view.init(bot.entity.position)
    const emitEntity = (e) => { if (e !== bot.entity) socket.emit('entity', { id: e.id, name: this.models ? this.models.nameFor(e.name) : e.name, pos: e.position, width: e.width, height: e.height, username: e.username }) }
    const listeners = {
      entitySpawn: emitEntity,
      entityMoved: (e) => socket.emit('entity', { id: e.id, pos: e.position, pitch: e.pitch, yaw: e.yaw }),
      entityGone: (e) => socket.emit('entity', { id: e.id, delete: true }),
      chunkColumnLoad: (pos) => view.loadChunk(pos),
      blockUpdate: (oldBlock, newBlock) => socket.emit('blockUpdate', { pos: oldBlock.position, stateId: mapId(newBlock.stateId ?? 0) }),
      move: () => {
        socket.emit('position', { pos: bot.entity.position, yaw: bot.entity.yaw, pitch: this.cfg.firstPerson ? bot.entity.pitch : undefined, addMesh: true })
        view.updatePosition(bot.entity.position)
        lastSent = { at: Date.now(), x: bot.entity.position.x, y: bot.entity.position.y, z: bot.entity.position.z, yaw: bot.entity.yaw, pitch: bot.entity.pitch }
      },
      // The server moving it (a correction, a teleport, respawn) is a different event: without it the view stayed put.
      forcedMove: () => listeners.move(),
      respawn: () => listeners.move()
    }
    let lastSent = null
    // And a safety net: if the view's idea of where it is has gone stale, send it again.
    const resend = setInterval(() => {
      const e = bot.entity
      if (!e) return
      const l = lastSent
      if (!l || Date.now() - l.at > 500 || Math.abs(l.x - e.position.x) + Math.abs(l.y - e.position.y) + Math.abs(l.z - e.position.z) > 0.01 || l.yaw !== e.yaw || l.pitch !== e.pitch) listeners.move()
    }, 500)
    for (const [ev, fn] of Object.entries(listeners)) bot.on(ev, fn)
    for (const e of Object.values(bot.entities)) emitEntity(e)
    listeners.move()
    socket.on('disconnect', () => { clearInterval(resend); for (const [ev, fn] of Object.entries(listeners)) bot.removeListener(ev, fn) })
  }
}

function safe (fn) { try { return fn() } catch { return undefined } }

module.exports = { BotViewer, stateMap, convertColumn, iconResolver }
