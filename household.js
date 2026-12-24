'use strict'

/**
 * household.js — living on a server with other people while having a life of its own.
 *
 *   Sharing   what it has too much of goes into a chest with a sign on it: FREE (take it), BORROW (bring it back),
 *             or its own (ask first). surplus() decides what "too much" is.
 *   Housing   its own base, a room in someone's house when they offer one, or the group's base when people build one
 *             together. homeTalk() reads the offers.
 *   Its part  in a group base it brings building material and food into the shared chest between its own projects.
 *
 * Actions: setUpChest, stockChest, writeSign, settleIn. The strategy menu offers them (options) when the play mode is
 * "server" or "companion", or when play.server.enabled says so. Pure helpers tested in test/household.test.js.
 */

const { materialRank } = require('./util')

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const USES = ['share', 'borrow', 'mine']
const TOOL = /_(pickaxe|axe|shovel|hoe|sword)$|^(bow|crossbow|shield|fishing_rod|shears|bucket|flint_and_steel)$/
const ARMOR = /_(helmet|chestplate|leggings|boots)$/

// What a player keeps on them (or at home) before giving any away: [name pattern, how many].
const KEEP = [
  [/^(cobblestone|cobbled_deepslate|dirt)$/, 64], [/_log$|_stem$/, 32], [/_planks$/, 32], [/^torch$/, 48], [/^(coal|charcoal)$/, 24],
  [/^iron_ingot$/, 24], [/^raw_iron$/, 0, 'keep'], [/^gold_ingot$/, 10], [/^copper_ingot$/, 8], [/^redstone$/, 32], [/^lapis_lazuli$/, 24],
  [/^(cooked_\w+|bread|baked_potato|golden_carrot)$/, 16], [/^(wheat|carrot|potato|beetroot|apple|melon_slice|sweet_berries)$/, 16], [/_seeds$/, 24],
  [/^arrow$/, 64], [/_wool$/, 9], [/^(leather|string|feather|bone|gunpowder|flint|stick|paper|sugar_cane)$/, 24],
  [/^(sand|gravel|clay_ball|andesite|diorite|granite|tuff|stone|smooth_stone|glass|bricks?)$/, 32], [/_sapling$/, 4], [/^(ladder|scaffolding|chest)$/, 8]
]
// Never handed out by itself.
const PRECIOUS = /diamond|netherite|emerald|ancient_debris|enchanted|golden_apple|totem|elytra|ender_(pearl|eye)|blaze|shulker|beacon|trident|mace|heart_of|nether_star|music_disc|experience|potion|spawner|_bed$|raw_/

/**
 * What it can spare. @returns {{ share: {name: n}, borrow: {name: n}, total: number }}
 * share: stackable things over what it keeps; borrow: working spares of tools and armour (never its best).
 */
function surplus (inv = {}) {
  const share = {}
  const borrow = {}
  const best = {}
  for (const [n, c] of Object.entries(inv)) {
    if (!c || PRECIOUS.test(n)) continue
    const kind = n.match(TOOL)?.[1] || (ARMOR.test(n) ? n.split('_').at(-1) : null)
    if (!kind) continue
    if (!best[kind] || materialRank(n) > materialRank(best[kind])) best[kind] = n
  }
  // Kinds of a thing count together (it needs 32 logs, not 32 of each wood): the biggest pile stays.
  const kept = KEEP.map(([, k]) => k)
  for (const [n, c] of Object.entries(inv).sort((a, b) => b[1] - a[1])) {
    if (!c || PRECIOUS.test(n)) continue
    const kind = n.match(TOOL)?.[1] || (ARMOR.test(n) ? n.split('_').at(-1) : null)
    if (kind) {
      const spare = best[kind] === n ? c - 1 : c
      // Wood tools and gold are no use to anyone who has been here an hour.
      if (spare > 0 && !/^(wooden|golden)_/.test(n)) borrow[n] = spare
      continue
    }
    const i = KEEP.findIndex(([re]) => re.test(n))
    if (i < 0) continue // something odd: it keeps it, or its own chest gets it
    const hold = Math.min(kept[i], c)
    kept[i] -= hold
    if (c - hold >= 8) share[n] = c - hold
  }
  return { share, borrow, total: Object.values(share).reduce((a, x) => a + x, 0) }
}

const LABEL = {
  share: (n) => ['FREE STUFF', 'take what you', 'need', n],
  borrow: (n) => ['BORROW', 'bring it back', 'when done', n],
  mine: (n) => ['PRIVATE', n, 'ask me first', '']
}
/** Sign text for a chest: at most 4 lines of 15. */
const signText = (use, name) => LABEL[use](String(name).slice(0, 15)).map((l) => l.slice(0, 15)).join('\n')

/** Any text on a sign: words wrapped to 4 lines of 15 letters. Too long → what fits. */
function wrap (text, width = 15, lines = 4) {
  const out = ['']
  for (const w of String(text || '').replace(/\s+/g, ' ').trim().split(' ')) {
    const word = w.slice(0, width)
    if (!out.at(-1)) out[out.length - 1] = word
    else if (out.at(-1).length + 1 + word.length <= width) out[out.length - 1] += ` ${word}`
    else if (out.length < lines) out.push(word)
    else break
  }
  return out.join('\n')
}

/** The sign it can make from the wood it carries. */
function signFor (inv = {}, registry = null) {
  const held = Object.keys(inv).find((n) => /_sign$/.test(n) && !/hanging|wall/.test(n) && inv[n] > 0)
  if (held) return held
  const wood = Object.entries(inv).filter(([n, c]) => (/_planks$/.test(n) && c >= 7) || (/_(log|stem)$/.test(n) && c >= 2)).sort((a, b) => b[1] - a[1])
    .map(([n]) => n.replace(/^stripped_/, '').replace(/_(planks|log|stem)$/, '')).find((w) => !registry || registry.itemsByName?.[`${w}_sign`])
  return `${wood || 'oak'}_sign`
}

/**
 * What someone says about living together (plain English): { kind: 'room'|'group'|'evict'|'alone', here?: bool } | null.
 */
function homeTalk (text) {
  const t = String(text || '').toLowerCase().replace(/[’`]/g, "'")
  if (/\b(?:get out of|leave) my (?:house|base|place)\b|\bmove out\b|\byou can(?: ?not|'?t) (?:live|stay|sleep) (?:here|with (?:me|us))\b|\b(?:find|get|build|make) your own (?:place|house|base)\b/.test(t)) return { kind: 'evict' }
  const here = /\b(?:here|this)\b/.test(t)
  if (/\b(?:let'?s|let us|we (?:should|could|can|are going to|are)|want to|help us|come|you can|you should|join us)\b.{0,30}\b(?:build|make|making|building|start|share|set up|join)\b.{0,24}\b(?:base|town|village|house|home|camp)\b.{0,16}\b(?:together|with (?:me|us|everyone)|as a (?:group|team)|for all of us)\b/.test(t) ||
      /\bjoin (?:our|my|the) (?:base|town|village|camp)\b|\b(?:our|the) (?:base|town) is (?:for )?(?:everyone|all of us|yours too)\b|\bbase (?:up )?(?:with|together)\b/.test(t)) return { kind: 'group', here }
  if (/\b(?:you can|you could|you may|want to|feel free to|do you want to|come|just|you should)\b.{0,14}\b(?:live|stay|sleep|move in|room|crash)\b.{0,20}\b(?:with (?:me|us)|here|at my|in my|at our|in our|my (?:house|base|place))\b/.test(t) ||
      /\b(?:move in with (?:me|us)|be (?:my )?room ?mates?|room with me|there is a (?:bed|room) for you|i (?:made|built|have) (?:you )?a (?:room|bed)(?: for you)?|this is your (?:room|bed)|your room is)\b/.test(t)) return { kind: 'room', here }
  return null
}

class Household {
  constructor (data = {}) {
    this.chests = data.chests || [] // { x, y, z, dim, use, at }
    this.room = data.room || null // { with, x, y, z, dim, at, settled }
    this.group = data.group || null // { x, y, z, dim, by, at }
    this.gave = data.gave || 0
  }

  addChest (pos, dim, use, now = Date.now()) {
    this.chests = this.chests.filter((c) => !(c.dim === dim && c.x === pos.x && c.y === pos.y && c.z === pos.z))
    this.chests.push({ x: pos.x, y: pos.y, z: pos.z, dim, use, at: now })
    if (this.chests.length > 20) this.chests.shift()
  }

  forgetChest (pos, dim) { this.chests = this.chests.filter((c) => !(c.dim === dim && c.x === pos.x && c.y === pos.y && c.z === pos.z)) }

  /** The nearest chest of a use in this dimension: { ..., distance } or null. */
  chest (use, here, dim) {
    return this.chests.filter((c) => c.use === use && c.dim === dim).map((c) => ({ ...c, distance: Math.round(flat(c, here)) })).sort((a, b) => a.distance - b.distance)[0] || null
  }

  moveIn (name, pos, dim, now = Date.now()) { this.room = { with: name, x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim, at: now, settled: false }; return this.room }
  joinGroup (name, pos, dim, now = Date.now()) { this.group = { by: name, ...(pos ? { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) } : { x: null, y: null, z: null }), dim, at: now }; return this.group }
  /** Thrown out, or leaving: its own place from now on. Returns what it gave up. */
  leave (name = '') {
    const was = this.room && (!name || this.room.with.toLowerCase() === name.toLowerCase()) ? 'room' : this.group && (!name || this.group.by.toLowerCase() === name.toLowerCase()) ? 'group' : null
    if (was) this[was] = null
    return was
  }

  /** For the prompt. */
  line () {
    const parts = []
    if (this.room) parts.push(`You live at ${this.room.with}'s place${this.room.settled ? '' : ' (you still have to put your bed there)'}.`)
    else if (this.group) parts.push(`You're part of the shared base (${this.group.by} asked you in): you bring materials and food, and your things are there too.`)
    if (this.chests.some((c) => c.use === 'share')) parts.push('Your FREE chest is for anyone; keep it stocked with what you have too much of.')
    if (this.chests.some((c) => c.use === 'borrow')) parts.push('Your BORROW chest holds spare tools people can use and bring back.')
    return parts.join(' ')
  }

  toJSON () { return { chests: this.chests, room: this.room, group: this.group, gave: this.gave } }
}

/**
 * The menu entries for living together, for strategy.options.
 * @param {object} v the strategy view; v.household = { share, borrow (nearest chests or null), room, group, base:
 *   'auto'|'own'|'join', sharing: bool, sign, food } ; v.home ; v.inv ; v.tier
 * @param {(id, why, name, args) => void} add
 */
function options (v, add) {
  const h = v.household
  if (!h || (v.dim && v.dim !== 'overworld')) return
  const inv = v.inv || {}
  const bed = Object.keys(inv).some((n) => /_bed$/.test(n) && inv[n] > 0)
  const s = surplus(inv)
  const kinds = Object.keys(s.share).length
  // Asked to move in: a bed there makes it home.
  if (h.room && !h.room.settled) {
    if (bed) add('settle_in', `${h.room.with} said you can live at their place: put your bed there`, 'settleIn', {})
    else add('settle_in', `a bed, to move in with ${h.room.with}`, 'obtainItem', { itemName: 'bed', count: 1 })
  }
  if (!h.sharing) return
  // Enough to go round: into the shared chest, or a shared chest to begin with.
  if (h.share && h.share.distance <= 96 && s.total >= 24) add('stock', `you carry more than you need (${Object.entries(s.share).slice(0, 3).map(([n, c]) => `${c} ${n.replace(/_/g, ' ')}`).join(', ')}): put it in the FREE chest`, 'stockChest', { use: 'share' })
  const settled = v.home && v.home.distance <= 32
  if (!h.share && settled && s.total >= 24 && kinds >= 1 && (v.tier ?? 0) >= 1) {
    if (!(inv.chest > 0)) add('share_chest', 'a chest, for things you have too much of and others could use', 'obtainItem', { itemName: 'chest', count: 1 })
    else if (!Object.keys(inv).some((n) => /_sign$/.test(n) && inv[n] > 0)) add('share_chest', 'a sign, so people know the chest is for everyone', 'obtainItem', { itemName: h.sign || 'oak_sign', count: 1 })
    else add('share_chest', 'put down a chest with a FREE sign and fill it with what you can spare', 'setUpChest', { use: 'share' })
  }
  const spares = Object.keys(s.borrow).filter((n) => TOOL.test(n) || ARMOR.test(n))
  if (h.borrow && h.borrow.distance <= 64 && spares.length >= 1) add('lend', 'your spare tools into the BORROW chest', 'stockChest', { use: 'borrow' })
  else if (!h.borrow && h.share && settled && spares.length >= 2 && inv.chest > 0 && Object.keys(inv).some((n) => /_sign$/.test(n) && inv[n] > 0)) add('lend_chest', 'a BORROW chest for your spare tools', 'setUpChest', { use: 'borrow' })
  // Its part in a group base, once it can look after itself.
  const pick = Math.max(-1, ...Object.keys(inv).filter((n) => /_pickaxe$/.test(n) && inv[n] > 0).map((n) => materialRank(n)))
  if (h.group && pick >= 1 && h.share && s.total < 24) add('group_work', 'building material for the shared base', 'obtainItem', { itemName: 'cobblestone', count: 64 })
}

function install (ACTIONS, h, SHORT = {}) {
  const { argString, ActionError, sleep, gotoGoal, goals, placeAt, placeNearby, goNextTo, throwIfAborted, Vec3 } = h
  const isSign = (n) => /_sign$/.test(n) && !/hanging/.test(n)

  /** Put a sign up at a spot (or on a chest) and write on it. */
  async function putSign (ctx, onto, text) {
    const { bot } = ctx
    const sign = bot.inventory.items().find((i) => isSign(i.name))
    if (!sign) throw new ActionError('MISSING_ITEM', 'You need a sign (obtainItem oak_sign).')
    // On top of the chest first (a sign there doesn't keep it shut), else on the ground beside it.
    const spots = onto ? [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map((o) => onto.offset(...o)) : []
    let at = null
    for (const p of spots) {
      const b = bot.blockAt(p)
      if (!b || b.boundingBox !== 'empty' || /water|lava|sign/.test(b.name)) continue
      try { await placeAt(ctx, p, sign); at = p; break } catch (e) { if (e.code === 'ABORTED') throw e }
    }
    if (!at && !onto) at = await placeNearby(ctx, sign.name)
    if (!at) throw new ActionError('NO_SPACE', 'Couldn\'t find a spot for the sign.')
    for (let i = 0; i < 10 && !/sign/.test(bot.blockAt(at)?.name || ''); i++) await sleep(100)
    const block = bot.blockAt(at)
    if (!/sign/.test(block?.name || '')) throw new ActionError('PLACE_FAILED', 'The sign didn\'t stay up.')
    await sleep(400 + text.length * 25) // the sign screen is open while it types
    throwIfAborted(ctx)
    bot.updateSign(block, text)
    await sleep(200)
    return at
  }

  ACTIONS.setUpChest = {
    description: 'Put down a chest with a sign saying what it is for: "share" (free to take), "borrow" (bring it back) or "mine" (ask first). Uses a chest of yours nearby for "mine". Then fills it with what you can spare.',
    params: { use: 'share | borrow | mine' },
    async run (ctx, args) {
      const { bot } = ctx
      const use = USES.find((u) => u === argString(args, 'use', { def: 'share' }).toLowerCase()) || 'share'
      if (!bot.inventory.items().some((i) => isSign(i.name))) throw new ActionError('MISSING_ITEM', 'You need a sign too (obtainItem oak_sign), so people know what the chest is for.')
      const dim = ctx.dimension()
      let pos = null
      const mine = use === 'mine' && ctx.containers ? Object.values(ctx.containers.records).filter((r) => r.placedByMe && /chest|barrel/.test(r.type)).map((r) => new Vec3(r.x, r.y, r.z)).filter((p) => p.distanceTo(bot.entity.position) < 24 && /chest|barrel/.test(bot.blockAt(p)?.name || '')).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0] : null
      if (mine) { pos = mine; await goNextTo(ctx, bot.blockAt(mine), 'chest') } else {
        const chest = bot.inventory.items().find((i) => /^(chest|barrel)$/.test(i.name))
        if (!chest) throw new ActionError('MISSING_ITEM', 'You need a chest (obtainItem chest).')
        const home = ctx.places?.home
        if (home && home.dim === dim && flat(home, bot.entity.position) > 12 && flat(home, bot.entity.position) < 200) await gotoGoal(ctx, new goals.GoalNear(home.x, home.y, home.z, 5), { timeoutMs: 60000, label: 'home' }).catch((e) => { if (e.code === 'ABORTED') throw e })
        pos = await placeNearby(ctx, chest.name)
      }
      const at = await putSign(ctx, pos, signText(use, bot.username))
      ctx.household?.addChest(pos, dim, use)
      if (ctx.containers) Object.assign(ctx.containers.record(pos), { placedByMe: true, use })
      ctx.places?.landmarks?.onThing('chest', pos, dim, { label: use === 'share' ? 'FREE STUFF' : use === 'borrow' ? 'BORROW' : 'PRIVATE' })
      ctx.notify?.('labelledChest', { use })
      const put = use === 'mine' ? '' : await fill(ctx, pos, use).catch((e) => { if (e.code === 'ABORTED') throw e; return '' })
      return `Set up a ${use === 'share' ? 'FREE' : use === 'borrow' ? 'BORROW' : 'private'} chest with a sign (${bot.blockAt(at)?.name.replace(/_/g, ' ')}).${put ? ` Put in ${put}.` : ''}`
    }
  }

  /** Its spare things into a labelled chest. Returns "32 cobblestone, 12 bread" or ''. */
  async function fill (ctx, pos, use) {
    const { bot } = ctx
    const block = bot.blockAt(pos)
    if (!/chest|barrel/.test(block?.name || '')) { ctx.household?.forgetChest(pos, ctx.dimension()); throw new ActionError('NOT_FOUND', 'That chest isn\'t there any more.') }
    const inv = {}
    for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count
    const give = surplus(inv)[use === 'borrow' ? 'borrow' : 'share']
    if (!Object.keys(give).length) return ''
    await goNextTo(ctx, block, block.name)
    const win = await bot.openContainer(block)
    await ctx.uiPause?.('container')
    const put = {}
    try {
      for (const [name, n] of Object.entries(give)) {
        throwIfAborted(ctx)
        const id = bot.registry.itemsByName[name]?.id
        try { await win.deposit(id, null, n); put[name] = n } catch (e) { if (/full/i.test(e.message)) break }
      }
      const after = {}
      for (const i of win.containerItems()) after[i.name] = (after[i.name] || 0) + i.count
      ctx.containers?.noteSelfTook(pos)
      ctx.containers?.inspect(bot, block, after)
    } finally { win.close() }
    if (ctx.household) ctx.household.gave += Object.values(put).reduce((a, x) => a + x, 0)
    return Object.entries(put).map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')
  }

  ACTIONS.stockChest = {
    description: 'Put what you can spare into your FREE chest ("share") or your spare tools into your BORROW chest ("borrow").',
    params: { use: 'share | borrow' },
    async run (ctx, args) {
      const { bot } = ctx
      const use = argString(args, 'use', { def: 'share' }).toLowerCase() === 'borrow' ? 'borrow' : 'share'
      const c = ctx.household?.chest(use, bot.entity.position, ctx.dimension())
      if (!c) throw new ActionError('NO_CHEST', `You have no ${use === 'share' ? 'FREE' : 'BORROW'} chest yet (setUpChest).`)
      if (c.distance > 6) await gotoGoal(ctx, new goals.GoalNear(c.x, c.y, c.z, 3), { timeoutMs: 20000 + c.distance * 400, label: 'your chest' })
      const put = await fill(ctx, new Vec3(c.x, c.y, c.z), use)
      if (!put) throw new ActionError('NOTHING_TO_STORE', 'You have nothing to spare right now.')
      return `Put ${put} into the ${use === 'share' ? 'FREE' : 'BORROW'} chest.`
    }
  }

  ACTIONS.writeSign = {
    description: 'Put up a sign next to you with a text on it (about 60 letters fit).',
    params: { text: 'string' },
    async run (ctx, args) {
      const text = wrap(argString(args, 'text'))
      if (!text.trim()) throw new ActionError('INVALID_ARGS', 'The sign needs a text.')
      const at = await putSign(ctx, null, text)
      ctx.places?.landmarks?.onThing('oak_sign', at, ctx.dimension(), { label: text.replace(/\n/g, ' ') })
      return `Put up a sign: "${text.replace(/\n/g, ' ')}".`
    }
  }

  ACTIONS.settleIn = {
    description: 'Move in where someone offered you a place: go there, put your bed down, and call it home.',
    params: {},
    async run (ctx) {
      const { bot } = ctx
      const room = ctx.household?.room
      if (!room) throw new ActionError('NOT_ALLOWED', 'Nobody has offered you a place.')
      if (room.dim !== ctx.dimension()) throw new ActionError('WRONG_PLACE', 'That\'s in another dimension.')
      const bed = bot.inventory.items().find((i) => /_bed$/.test(i.name))
      if (!bed) throw new ActionError('MISSING_ITEM', 'You need a bed to move in (obtainItem bed).')
      await gotoGoal(ctx, new goals.GoalNear(room.x, room.y, room.z, 3), { timeoutMs: 20000 + flat(room, bot.entity.position) * 400, label: `${room.with}'s place` })
      const at = await placeNearby(ctx, bed.name)
      room.settled = true
      const dim = ctx.dimension()
      if (ctx.places) { ctx.places.setHome(at, dim); ctx.places.bed = { x: at.x, y: at.y, z: at.z, dim } }
      ctx.notify?.('movedIn', { with: room.with })
      return `Put your bed down at ${room.with}'s place. This is home now.`
    }
  }

  SHORT.setUpChest = 'put down a chest with a sign: share (free), borrow (bring back) or mine'
  SHORT.stockChest = 'put what you can spare into your FREE or BORROW chest'
  SHORT.writeSign = 'put up a sign with a text'
  SHORT.settleIn = 'move in where someone offered you a place (bed and home)'
}

module.exports = { Household, surplus, signText, wrap, signFor, homeTalk, options, install, USES }
