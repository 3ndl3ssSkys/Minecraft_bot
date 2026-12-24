'use strict'
// Run with: npm test   (or node test/duel.test.js)
// Covers: duel talk, a match with rounds and a score, calling it off, plugins' messages, networks where bots don't belong
const path = require('path')
const assert = require('assert')
const { Duel, read, pluginLine, noBots } = require(path.join(__dirname, '..', 'duel.js'))
const slang = require(path.join(__dirname, '..', 'slang.js'))

const T = 1e9
const cue = (t) => read(slang.plain(t))
for (const t of ['1v1 me', 'wanna 1s', 'lets duel', 'fight me', 'yo u tryna 1v1 rn', 'pvp?', 'best of 3 pvp?']) assert.equal(cue(t)?.kind, 'challenge', t)
for (const t of ['pvp is fun', 'who won the pvp', 'are you good at pvp', 'i dont wanna duel', 'the pvp server is down', 'bring me wood', 'gg']) assert.equal(cue(t), null, t)
assert.equal(cue('bo5 1v1').firstTo, 3)
assert.deepEqual(cue('1v1 me first to 5 to the death'), { kind: 'challenge', firstTo: 5, until: 'death' })
assert.equal(cue('1v1 me fr').until, undefined, '"for real" is not "to the death"')
assert.equal(cue('rematch').kind, 'rematch')
assert.equal(cue('i give up').kind, 'stop')

const view = (o = {}) => ({ now: T, online: true, visible: { id: 5, distance: 4 }, health: 20, food: 20, hasFood: true, ...o })
{
  const d = new Duel({}, { rnd: () => 0 })
  assert.match(d.accept('Sam', { firstTo: 2, until: 'low', now: T })[0], /first to 2, we stop at 3 hearts/)
  assert.equal(d.fair('sam'), false, 'not before the round is on')
  assert.equal(d.move(view()).action.name, 'faceOff')
  assert.equal(d.move(view({ visible: null })).action.name, 'moveToPlayer')
  d.go(T)
  assert.ok(d.fair('sam'))
  const a = d.move(view()).action
  assert.deepEqual([a.name, a.args.entityId, a.args.sparring, a.args.duel], ['attackTarget', 5, true, true])
  // a round to me; heal between rounds; it waits for "ready"
  assert.match(d.onFight('Sam', 'spar_won', T)[0], /1-0/)
  assert.equal(d.state, 'rest')
  assert.equal(d.move(view({ health: 10, food: 12 })).action.name, 'eatFood')
  assert.equal(d.move(view()).action.name, 'wait')
  assert.ok(d.onChat('Sam', cue('ready'), { now: T }).handled)
  assert.equal(d.move(view()).action.name, 'faceOff')
  // a death settles a round too: theirs, then mine
  d.go(T); d.onDeath('Bot', 'Bot', T)
  assert.equal(d.score(), '1-1, first to 2')
  d.go(T)
  assert.match(d.onDeath('Sam', 'Bot', T)[0], /gg 2-1/)
  assert.equal(d.active, false)
  assert.deepEqual([d.record.sam.won, d.record.sam.lost], [1, 0])
  // "rematch" within ten minutes: same rules
  assert.ok(d.onChat('Sam', cue('rematch'), { now: T + 60000 }).handled)
  assert.equal(d.current.firstTo, 2)
  // called off: the fight stops at once
  const off = d.onChat('Sam', cue('i give up'), { now: T })
  assert.ok(off.handled && off.stopFight && !d.active)
  assert.equal(new Duel(JSON.parse(JSON.stringify(d.toJSON()))).recordLine('sam'), 'your duels with Sam: won 1, lost 0')
}
{ // it asks; no answer, no duel. They leave: over.
  const d = new Duel()
  d.offer('Sam', { now: T })
  d.move(view({ now: T + 61000 }))
  assert.equal(d.active, false)
  d.accept('Sam', { now: T }); d.go(T)
  d.move(view({ online: false }))
  d.move(view({ online: false, now: T + 61000 }))
  assert.equal(d.active, false)
}
// A server's duels plugin.
assert.deepEqual(pluginLine('Sam has challenged you to a duel! Click to accept', ['Sam', 'Alex']), { kind: 'request', from: 'Sam' })
assert.equal(pluginLine('Sam joined the game', ['Sam']), null)
// Networks that forbid automated clients: no fighting there.
assert.ok(noBots('mcpvp.club') && noBots('play.mcpvp.club') && !noBots('localhost') && !noBots('friends-smp.net'))
console.log('duel tests passed')
