'use strict'

/**
 * modes.js — what kind of player it is on this server, chosen before it joins.
 *
 *   own        plays its own game (as it always has)
 *   companion  plays with its owner: sticks around, helps first, own things second
 *   server     one of a group: helps out and shares, and keeps its own agenda (own base, own goals)
 *   neutral    fair to everyone, on nobody's side, earns and expects nothing
 *   rival      competes with you: wants to be ahead, and fights its rivals when it likes its chances
 *   manhunt    hunts one player or several after a head start, alone or in a team, or is the one who runs (manhunt.js)
 *   pvp        duels: rounds, a score, rematches (duel.js)
 *
 * Set with "npm run play" (asks and starts), "npm run setup", `npm run set -- play.mode server`, a start flag
 * (`npm start -- --mode manhunt --target Sam --after 10`), or "!play server" in game.
 *
 * A mode is a handful of settings plus a few lines of prompt. A setting someone chose themselves is never changed by
 * a mode, and switching modes in game puts back what the last one changed. Pure functions and one small class, tested
 * in test/modes.test.js.
 */

const MODES = ['own', 'companion', 'server', 'neutral', 'rival', 'manhunt', 'pvp']
const ALIASES = {
  normal: 'own', default: 'own', free: 'own', solo: 'own', off: 'own', self: 'own', friend: 'companion', buddy: 'companion', partner: 'companion', smp: 'server', group: 'server', team: 'server', community: 'server',
  fair: 'neutral', enemy: 'rival', compete: 'rival', competitor: 'rival', hunt: 'manhunt', hunter: 'manhunt', duel: 'pvp', duels: 'pvp', '1v1': 'pvp', fight: 'pvp'
}
const modeName = (s) => { const t = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); return MODES.includes(t) ? t : ALIASES[t] || null }

const ABOUT = {
  own: 'plays its own game',
  companion: 'plays with you: stays around, helps you first',
  server: 'helps the group and shares, with its own base and goals',
  neutral: 'fair to everyone, on nobody\'s side',
  rival: 'competes with you and fights you when it likes its chances',
  manhunt: 'hunts you (or several of you) after a head start, or runs while you hunt it',
  pvp: 'duels you or your friends, with rounds and a score'
}

// What a mode sets, unless the person set it themselves.
const SETTINGS = {
  own: {},
  companion: { 'affinity.ownerInitial': 85, 'obedience.levels.owner': 0.6, 'chat.unprompted.chance': 0.35 },
  server: { 'mind.playstyle': 'helper', 'affinity.initial': 55 },
  neutral: { 'affinity.initial': 50, 'affinity.ownerInitial': 50, 'obedience.levels.owner': 0, 'obedience.levels.admin': 0, 'judgment.ownerLoyalty': 0, 'pvp.mode': 'defensive' },
  rival: { 'affinity.ownerInitial': 45, 'obedience.levels.owner': 0, 'obedience.levels.admin': 0, 'judgment.ownerLoyalty': 0, 'mind.playstyle': 'fighter' },
  manhunt: { 'obedience.levels.owner': 0, 'judgment.ownerLoyalty': 0, 'mind.playstyle': 'fighter' },
  pvp: { 'mind.playstyle': 'fighter', 'pvp.allowSparring': true }
}

const low = (s) => String(s || '').toLowerCase()
const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean)
const getPath = (o, k) => k.split('.').reduce((a, p) => a?.[p], o)
function setPath (o, k, v) {
  const parts = k.split('.')
  const last = parts.pop()
  let at = o
  for (const p of parts) { if (typeof at[p] !== 'object' || at[p] === null) at[p] = {}; at = at[p] }
  at[last] = v
}

/**
 * Put a mode's settings into the config. `chosen(key)` says whether the person set that key themselves.
 * @returns {object} what they were before, to undo it
 */
function apply (config, mode, { chosen = () => false } = {}) {
  const before = {}
  // Its owner is on its own side in this hunt: no reason to stop listening to them.
  const m = config.play?.manhunt || {}
  const foes = listOf(m.target)
  const owners = config.behavior?.owners || []
  const friend = mode === 'manhunt' && foes.length > 0 && owners.length > 0 && !owners.some((o) => foes.some((f) => low(f) === low(o)))
  for (const [k, v] of Object.entries(SETTINGS[mode] || {})) {
    if (chosen(k) || (friend && /ownerLoyalty|levels\.owner/.test(k))) continue
    before[k] = getPath(config, k)
    setPath(config, k, v)
  }
  return before
}
const undo = (config, before) => { for (const [k, v] of Object.entries(before || {})) setPath(config, k, v) }

/** The start flags: --mode, --target, --with, --role (hunter or runner), --after (minutes), --lives, --opponents, --first-to. Returns the index it read up to. */
function readFlag (args, i, out) {
  const next = () => args[++i]
  switch (args[i]) {
    case '--mode': case '--play': out.mode = next(); break
    case '--target': case '--hunt': out.target = next(); if (args[i - 1] === '--hunt') out.mode = out.mode || 'manhunt'; break
    case '--with': case '--team': out.team = listOf(next()); break
    case '--role': out.role = /^run/i.test(next()) ? 'runner' : 'hunter'; break
    case '--after': case '--head-start': out.after = Number(next()); break
    case '--lives': out.lives = Number(next()); break
    case '--opponents': case '--opponent': out.opponents = String(next() || '').split(',').map((s) => s.trim()).filter(Boolean); break
    case '--first-to': out.firstTo = Number(next()); break
    default: return null
  }
  return i
}

/** Flags over the settings. Throws on a mode it doesn't know. */
function withFlags (config, flags = {}) {
  const p = config.play
  if (flags.mode !== undefined) {
    const m = modeName(flags.mode)
    if (!m) throw new Error(`Unknown mode "${flags.mode}" (use ${MODES.join(', ')})`)
    p.mode = m
  }
  if (flags.target) { p.manhunt.target = flags.target; if (p.mode === 'rival') p.rival.players = listOf(flags.target); if (p.mode === 'pvp' && !flags.opponents) p.pvp.opponents = listOf(flags.target) }
  if (flags.team) p.manhunt.team = flags.team
  if (flags.role) p.manhunt.role = flags.role
  if (Number.isFinite(flags.after)) p.manhunt.headStartMinutes = Math.max(0, flags.after)
  if (Number.isFinite(flags.lives)) p.manhunt.lives = Math.max(0, Math.floor(flags.lives))
  if (flags.opponents?.length) p.pvp.opponents = flags.opponents
  if (Number.isFinite(flags.firstTo)) p.pvp.firstTo = Math.max(1, Math.floor(flags.firstTo))
  const known = modeName(p.mode)
  if (!known) throw new Error(`Unknown play.mode "${p.mode}" (use ${MODES.join(', ')})`)
  p.mode = known
  return config
}

/** New answers over the settings that were there, section by section. */
function merge (old, now = {}) {
  const out = { ...(old || {}), ...now }
  for (const k of ['manhunt', 'pvp', 'rival', 'server']) if (old?.[k] || now[k]) out[k] = { ...(old?.[k] || {}), ...(now[k] || {}) }
  return out
}

/** What a mode adds to its mind. */
function promptLines (mode, { owner = 'your owner', play = {}, household = null } = {}) {
  switch (mode) {
    case 'companion': return [`You are here to play with ${owner}: you're good friends in this world. You like being around them, you help with what they're doing, share what you find and watch their back. When they're busy or away you get on with useful things nearby.`]
    case 'server': return [`You are one of a group of players on this server. You help when asked and when you see something needs doing, you share what you have too much of, and you also have your own life here: your own gear, projects and goals.${household ? ` ${household}` : ''}`]
    case 'neutral': return ['You are on nobody\'s side here. You treat everyone the same, are fair and polite, trade a favour for a favour, and stay out of other people\'s fights. Only what people do to you changes that.']
    case 'rival': {
      const who = (play.rival?.players || []).join(', ') || owner
      return [`You are competing with ${who}. You want to be ahead: better gear, further along, winning when you fight. You tease and trash-talk like a good-natured opponent, never hand them an advantage, and don't tell them where your base is or what you carry. You fight fair: no breaking their builds, no stealing from their chests.`]
    }
    case 'manhunt': return [play.manhunt?.role === 'runner'
      ? 'This is a manhunt: a game you all agreed to. You are the one they hunt. Get far away from where you started, gear up quickly, and play for the ender dragon: killing it wins. Avoid the hunters unless you can clearly beat one. Banter is part of it; saying where you are or what you plan is not.'
      : 'This is a manhunt: a game you all agreed to. You are the hunter. Everything you do serves that: gear up quickly, find them, take them down. Banter is part of it; giving away where you are or what you plan is not.']
    case 'pvp': return ['You are here for PvP: duels with the people you play with. You take it seriously and stay a good sport: gg after every match, no excuses, no gloating beyond a joke. Between matches you gear up, eat and practise.']
    default: return []
  }
}

/** The questions "npm run play" and "npm run setup" ask. `ask(question, def)` returns a promise of the answer. */
async function questions (ask, say, { owner = '', current = {} } = {}) {
  say('How should it play?')
  MODES.forEach((m, i) => say(`  ${i + 1}. ${m.padEnd(10)} ${ABOUT[m]}`))
  let mode = null
  while (!mode) {
    const a = await ask('Number or name', String(MODES.indexOf(current.mode || 'own') + 1))
    mode = MODES[Number(a) - 1] || modeName(a)
    if (!mode) say(`"${a}" isn't one of them.`)
  }
  const out = { mode }
  const number = async (q, def, min = 0) => { const n = Number(await ask(q, String(def))); return Number.isFinite(n) ? Math.max(min, n) : def }
  if (mode === 'manhunt') {
    const role = /^r/i.test(String(await ask('Does it hunt, or do you hunt it (hunt / run)', current.manhunt?.role === 'runner' ? 'run' : 'hunt'))) ? 'runner' : 'hunter'
    out.manhunt = {
      role,
      target: listOf(await ask(role === 'runner' ? 'Who hunts it (usernames, commas)' : 'Who does it hunt (usernames, commas)', listOf(current.manhunt?.target).join(', ') || owner)).join(', '),
      team: listOf(await ask(role === 'runner' ? 'Who runs with it (usernames, or nobody)' : 'Who hunts with it (usernames, or nobody)', listOf(current.manhunt?.team).join(', ') || 'nobody')).filter((n) => !/^(?:nobody|none|no)$/i.test(n)),
      headStartMinutes: await number('Head start in minutes, counted while they are in the world', current.manhunt?.headStartMinutes ?? 10),
      ...(role === 'runner' ? {} : { lives: Math.floor(await number('How many lives does the bot get (0 = as many as it needs)', current.manhunt?.lives ?? 0)) })
    }
  } else if (mode === 'pvp') {
    const who = String(await ask('Who may duel it (usernames with commas, or everyone)', (current.pvp?.opponents || []).join(', ') || owner || 'everyone'))
    out.pvp = {
      opponents: /^everyone$/i.test(who.trim()) ? [] : who.split(',').map((s) => s.trim()).filter(Boolean),
      firstTo: Math.floor(await number('First to how many rounds', current.pvp?.firstTo ?? 3, 1)),
      until: /^d/i.test(await ask('Rounds end at death, or stop at 3 hearts so nobody drops their things (death / low)', current.pvp?.until === 'death' ? 'death' : 'low')) ? 'death' : 'low'
    }
  } else if (mode === 'rival') {
    out.rival = { players: String(await ask('Who does it compete with (usernames, commas)', (current.rival?.players || []).join(', ') || owner)).split(',').map((s) => s.trim()).filter(Boolean) }
  } else if (mode === 'server' || mode === 'companion') {
    const b = String(await ask('Where does it live: its own base, with you, or let it work that out (own / with you / auto)', 'auto')).toLowerCase()
    out.server = { base: /^own/.test(b) ? 'own' : /with|join|us|me/.test(b) ? 'join' : 'auto' }
  }
  return out
}

/** The mode the bot is in, and changing it while it plays. */
class Play {
  constructor (config, { before = {}, chosen = () => false, log = null } = {}) {
    this.config = config
    this.before = before
    this.chosen = chosen
    this.log = log
  }

  get mode () { return this.config.play?.mode || 'own' }
  is (...m) { return m.includes(this.mode) }

  set (name) {
    const m = modeName(name)
    if (!m) return { ok: false, error: `modes: ${MODES.join(', ')}` }
    undo(this.config, this.before)
    this.config.play.mode = m
    this.before = apply(this.config, m, { chosen: this.chosen })
    this.log?.info?.(`Play mode: ${m} (${ABOUT[m]})`)
    return { ok: true, mode: m, about: ABOUT[m] }
  }
}

module.exports = { MODES, ABOUT, SETTINGS, modeName, apply, undo, readFlag, withFlags, promptLines, questions, merge, Play }
