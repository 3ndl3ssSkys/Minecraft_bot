'use strict'
/**
 * watch.js — writes down what everyone in view does, for npm run record and npm run analyze-pvp.
 *
 * A Tracker listens to a (silent) mineflayer bot that is being fed a player's connection, and writes one row per
 * thing that happens to anyone it can see. Rows are arrays, the time first (added by the caller's write):
 *
 *   ['me', id, name]                         who the recording player is
 *   ['P', id, kind, name, team]              someone came into view (kind: player, mob, projectile)
 *   ['p', id, x, y, z, yaw, pitch, flags]    moved or turned (degrees as the game counts them; flags below)
 *   ['sw', id]                               swung their arm
 *   ['hu', id, by, health]                   got hurt (by: the attacker's id when the server says, else null)
 *   ['eq', id, slot, item]                   what they hold or wear changed (0 hand, 1 off hand, 2-5 boots to helmet)
 *   ['d', id]  ['x', id]                     died, went out of view
 *   ['pr', id, type, x, y, z, owner]         an arrow, pearl, potion... was thrown
 *   ['tm', name, team]                       a player joined a team
 *   ['hp', health, food]                     the recording player's own bars
 *
 * flags: 1 on the ground, 2 sneaking, 4 sprinting, 8 using an item (blocking, drawing a bow, eating),
 *        16 swimming, 32 gliding.
 *
 * It reads; it never sends anything. Other players' positions are what the server shows any client near them.
 *
 * Also here: reading a Replay Mod recording (.mcpr), which holds the packets a client received, so the same rows can
 * be made from a game played on any server, recorded by the player's own client.
 */
const fs = require('fs')
const zlib = require('zlib')

const FLAG = { ground: 1, sneak: 2, sprint: 4, using: 8, swim: 16, glide: 32 }
const PROJECTILES = /^(arrow|spectral_arrow|trident|ender_pearl|potion|splash_potion|lingering_potion|snowball|egg|wind_charge|breeze_wind_charge|firework_rocket|fishing_bobber|fireball|small_fireball|experience_bottle)$/
const round2 = (v) => Math.round(Number(v) * 100) / 100
const round1 = (v) => Math.round(Number(v) * 10) / 10
const deg = (r) => (r * 180) / Math.PI
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180
const safe = (fn) => { try { return fn() } catch { return undefined } }

/** The state flags of an entity as the server sends them (shared flags byte, living flags byte, onGround). */
function flagsOf (e) {
  const shared = Number(Array.isArray(e.metadata) ? e.metadata[0] : 0) || 0
  const living = Number(Array.isArray(e.metadata) ? e.metadata[8] : 0) || 0
  let f = 0
  if (e.onGround) f |= FLAG.ground
  if (shared & 0x02 || e.crouching) f |= FLAG.sneak
  if (shared & 0x08) f |= FLAG.sprint
  if (shared & 0x10) f |= FLAG.swim
  if (shared & 0x80 || e.elytraFlying) f |= FLAG.glide
  if (living & 0x01) f |= FLAG.using
  return f
}

class Tracker {
  /**
   * @param {object} bot a mineflayer bot being fed a connection
   * @param {(row: Array) => void} write gets each row (without the time)
   * @param {{ includeSelf?: boolean, mobRange?: number }} o includeSelf: the recording player shows up as an entity
   *   too (a replay file); mobRange: creatures this close to the player are followed as well
   */
  constructor (bot, write, { includeSelf = false, mobRange = 12 } = {}) {
    this.bot = bot
    this.write = write
    this.includeSelf = includeSelf
    this.mobRange = mobRange
    this.known = new Map() // id → { kind, last }
    this.rows = 0
    this.listeners = []
  }

  on (name, fn) { const f = (...a) => { safe(() => fn(...a)) }; this.bot.on(name, f); this.listeners.push([name, f]) }

  attach () {
    const bot = this.bot
    const me = () => {
      if (this.meSent || !bot.entity) return
      this.meSent = true
      this.out(['me', bot.entity.id, bot.username || bot._client?.username || ''])
      const team = this.teamOf(bot.username)
      if (team) this.out(['tm', bot.username, team])
    }
    this.on('login', me)
    this.on('spawn', me)
    this.on('entitySpawn', (e) => this.seen(e))
    this.on('entityMoved', (e) => this.moved(e))
    this.on('entityUpdate', (e) => this.moved(e))
    this.on('entityCrouch', (e) => this.moved(e))
    this.on('entityUncrouch', (e) => this.moved(e))
    this.on('entitySwingArm', (e) => { if (this.follow(e)) this.out(['sw', e.id]) })
    this.on('entityHurt', (e, source) => {
      if (!this.follow(e) && e !== bot.entity) return
      const health = Number(e.metadata?.[9])
      this.out(['hu', e.id, source?.id ?? null, e === bot.entity ? round1(bot.health ?? 0) : Number.isFinite(health) ? round1(health) : null])
    })
    this.on('entityDead', (e) => { if (this.known.has(e.id) || e === bot.entity) this.out(['d', e.id]) })
    this.on('entityGone', (e) => { if (this.known.delete(e.id)) this.out(['x', e.id]) })
    this.on('entityEquip', (e) => this.equip(e))
    this.on('health', () => this.out(['hp', round1(bot.health ?? 0), bot.food ?? 0]))
    this.on('death', () => { if (bot.entity) this.out(['d', bot.entity.id]) })
    this.on('teamMemberAdded', (team) => { for (const m of team?.members || []) if (m) this.out(['tm', m, team.team || team.name || '']) })
    return this
  }

  detach () { for (const [n, f] of this.listeners.splice(0)) this.bot.removeListener(n, f) }

  out (row) { this.rows++; this.write(row) }

  teamOf (name) { return safe(() => this.bot.teamMap?.[name]?.team) || '' }

  /** Is this someone (or something) to write down? Introduces them the first time. */
  follow (e) {
    if (!e || !e.position) return false
    const bot = this.bot
    if (e === bot.entity && !this.includeSelf) return false
    if (this.known.has(e.id)) return true
    let kind = null
    if (e.type === 'player') kind = 'player'
    else if (PROJECTILES.test(String(e.name || ''))) kind = 'projectile'
    else if (/mob|hostile|animal|passive|living|water_creature|ambient/i.test(String(e.type || '')) && bot.entity && e.position.distanceTo(bot.entity.position) <= this.mobRange) kind = 'mob'
    if (!kind) return false
    this.known.set(e.id, { kind, last: '', gear: {} })
    if (kind === 'projectile') {
      this.out(['pr', e.id, e.name, round2(e.position.x), round2(e.position.y), round2(e.position.z), this.thrower(e)])
    } else {
      const name = e.username || e.name || ''
      this.out(['P', e.id, kind, name, kind === 'player' ? this.teamOf(name) : ''])
      this.equip(e)
    }
    return true
  }

  /** Who threw it: the server names the owner in the spawn packet's data on most versions; else the nearest player. */
  thrower (e) {
    const bot = this.bot
    const data = Number(e.objectData ?? e.data)
    if (Number.isFinite(data) && data > 0 && bot.entities[data]) return data
    let best = null; let bd = 3
    for (const o of Object.values(bot.entities)) {
      if (o.type !== 'player' || !o.position) continue
      const d = o.position.distanceTo(e.position)
      if (d < bd) { bd = d; best = o.id }
    }
    return best
  }

  seen (e) { this.follow(e) }

  moved (e) {
    if (!this.follow(e)) return
    const k = this.known.get(e.id)
    if (k.kind === 'projectile') return // where it started and who threw it is enough
    const yaw = Number.isFinite(e.headYaw) ? e.headYaw : e.yaw
    const row = ['p', e.id, round2(e.position.x), round2(e.position.y), round2(e.position.z), round1(wrap(180 - deg(yaw || 0))), round1(-deg(e.pitch || 0)), flagsOf(e)]
    const sig = row.slice(2).join(',')
    if (sig === k.last) return
    k.last = sig
    this.out(row)
  }

  equip (e) {
    const k = this.known.get(e?.id)
    if (!k || !Array.isArray(e.equipment)) return
    for (let slot = 0; slot < 6; slot++) {
      const name = e.equipment[slot]?.name || null
      if ((k.gear[slot] ?? null) === name) continue
      k.gear[slot] = name
      this.out(['eq', e.id, slot, name])
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Zip files (a Replay Mod recording is one): just enough to read and write plain ones.
// ---------------------------------------------------------------------------------------------------------------

/** The files in a zip: { name: Buffer }. Stored and deflated entries; no zip64 (a recording over 4 GB). */
function unzip (buf) {
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) throw new Error('not a zip file (no directory at the end)')
  const count = buf.readUInt16LE(end + 10)
  let at = buf.readUInt32LE(end + 16)
  const out = {}
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip directory')
    const method = buf.readUInt16LE(at + 10)
    const size = buf.readUInt32LE(at + 20)
    const nameLen = buf.readUInt16LE(at + 28); const extraLen = buf.readUInt16LE(at + 30); const commentLen = buf.readUInt16LE(at + 32)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen)
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(dataAt, dataAt + size)
    out[name] = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null
    at += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** A zip of { name: Buffer } with nothing compressed (for writing a recording in the same form). */
function zip (files) {
  const parts = []; const dir = []
  let offset = 0
  for (const [name, data] of Object.entries(files)) {
    const nm = Buffer.from(name, 'utf8')
    const crc = zlib.crc32(data) >>> 0
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc, 14)
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nm.length, 26)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(offset, 42)
    parts.push(head, nm, data)
    dir.push(cd, nm)
    offset += 30 + nm.length + data.length
  }
  const dirBuf = Buffer.concat(dir)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dir.length / 2, 8); end.writeUInt16LE(dir.length / 2, 10)
  end.writeUInt32LE(dirBuf.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, dirBuf, end])
}

// ---------------------------------------------------------------------------------------------------------------
// Replay Mod recordings
// ---------------------------------------------------------------------------------------------------------------

/**
 * A Replay Mod file (.mcpr): a zip with metaData.json and recording.tmcpr, the packets the client received, each as
 * [time in ms since the start: int32][length: int32][packet id and body]. Returns { meta, packets: [{ t, data }] }.
 */
function readReplay (file) {
  const files = unzip(fs.readFileSync(file))
  const rec = files['recording.tmcpr']
  if (!rec) throw new Error('no recording.tmcpr in it: is this a Replay Mod recording (.mcpr)?')
  const meta = safe(() => JSON.parse(files['metaData.json'].toString('utf8'))) || {}
  const packets = []
  let at = 0
  while (at + 8 <= rec.length) {
    const t = rec.readInt32BE(at); const len = rec.readInt32BE(at + 4)
    if (len < 0 || at + 8 + len > rec.length) break // cut off (the game closed while recording)
    packets.push({ t, data: rec.subarray(at + 8, at + 8 + len) })
    at += 8 + len
  }
  return { meta, packets }
}

/** The same file form, from packets (used to keep what the proxy saw, and by the tests). */
function writeReplay (file, meta, packets) {
  const chunks = []
  for (const p of packets) {
    const head = Buffer.alloc(8)
    head.writeInt32BE(Math.max(0, Math.round(p.t)), 0); head.writeInt32BE(p.data.length, 4)
    chunks.push(head, p.data)
  }
  fs.writeFileSync(file, zip({ 'metaData.json': Buffer.from(JSON.stringify(meta)), 'recording.tmcpr': Buffer.concat(chunks) }))
}

function varint (n) {
  const out = []
  let v = n >>> 0
  do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b) } while (v)
  return Buffer.from(out)
}

module.exports = { Tracker, FLAG, PROJECTILES, flagsOf, unzip, zip, readReplay, writeReplay, varint }
