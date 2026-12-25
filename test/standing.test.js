'use strict'
// Run with: npm test   (or node test/standing.test.js)
// Covers: requests with a "when" in them: reading them, who gets a yes, when their moment has come, and the answer
// to someone it can't stand
const path = require('path')
const assert = require('assert')
const registry = require('prismarine-registry')('1.21.4')
const S = require(path.join(__dirname, '..', 'standing.js'))
const slang = require(path.join(__dirname, '..', 'slang.js'))

const NOW = new Date(2026, 5, 10, 15, 0, 0).getTime()
const findItem = (t) => S.itemFor(registry, t)
const parse = (t) => S.parse(slang.plain(t), { now: NOW, findItem })

const have = parse('when u get some iron can u bring me 10')
assert.deepEqual([have.when.type, have.when.item, have.when.count, have.repeat, have.act], ['have', 'iron_ingot', 10, false, 'task'])
assert.equal(parse('whenever you find diamonds save me a few').repeat, true)
assert.deepEqual([parse('let me know if you see a village').when, parse('let me know if you see a village').act], [{ type: 'see', what: 'village' }, 'say'])
assert.equal(parse('remind me in 10 mins to sleep').when.at, NOW + 600000)
assert.equal(parse('remind me in 10 mins to sleep').rest, 'sleep')
assert.equal(parse('every night check the base').when.phase, 'night')
assert.equal(parse('make sure we always have food').when.type, 'stock')
assert.equal(parse('tomorrow help me with the roof').when.type, 'date')
assert.equal(parse('build a dock when u have time').when.type, 'idle')
assert.equal(parse('when i log back on tell me what you did').when.type, 'join')
// not requests for later
for (const t of ['what are you doing later', 'see you later', 'come here', 'bring me 10 iron', 'good night', 'do you have food']) assert.equal(parse(t), null, t)

// what they will do themselves is a promise, not a job
for (const t of ["i'll bring you a diamond in 5 min", 'ill give u some iron later', 'im gonna give you wood when i get back', 'yeah i will help you tomorrow']) assert.equal(parse(t), null, t)
assert.equal(parse('bring me a diamond in 5 min').when.type, 'at')

// As a request the task code understands.
const req = (t) => S.requestOf(parse(t), { from: 'Sam', findItem })
assert.deepEqual((({ kind, item, count, target, effort, valuable }) => ({ kind, item, count, target, effort, valuable }))(req('when u get some iron can u bring me 10')),
  { kind: 'give_item', item: 'iron_ingot', count: 10, target: 'Sam', effort: 'trivial', valuable: false })
assert.equal(req('when you find diamonds give me 3').valuable, true)
assert.equal(req('tomorrow get me 20 wood').kind, 'gather')
assert.equal(req('build a dock when u have time').effort, 'large')
assert.equal(req('build a huge castle when you have time').effort, 'huge')
assert.equal(req('remind me in 10 mins to sleep').effort, 'trivial')
assert.equal(req('come to me in 5 min').kind, 'come')

// Who gets a yes.
const ok = (v) => S.willing(v).yes
assert.ok(ok({ affinity: 75, effort: 'large' }), 'a friend gets real work done')
assert.ok(!ok({ affinity: 50, effort: 'large' }), 'someone it hardly knows does not')
assert.ok(ok({ affinity: 50, effort: 'small', risk: 'low' }), 'but little things are fine')
assert.ok(!ok({ affinity: 50, effort: 'small', risk: 'low', valuable: true }), 'no diamonds for strangers')
assert.ok(!ok({ affinity: 50, effort: 'small', risk: 'high' }))
assert.ok(!ok({ affinity: 15, effort: 'trivial', risk: 'none' }), 'nothing for someone it cannot stand')
assert.ok(!ok({ affinity: 90, hostile: true, effort: 'trivial', risk: 'none' }))
assert.ok(ok({ affinity: 45, role: 'owner', effort: 'large' }))
assert.ok(ok({ affinity: 30, obey: 0.9, effort: 'large' }), 'set to obey')

// The moment.
const due = (st, v) => st.due({ now: NOW, time: 6000, inv: {}, foodCount: 0, joined: new Map(), sees: [], stock: null, isFood: () => false, online: new Set(['sam']), idle: false, ...v })
{
  const st = new S.Standing()
  const e = st.add('Sam', have, { said: 'x', req: req('when u get some iron can u bring me 10'), now: NOW, base: 4 })
  assert.equal(due(st, { inv: { iron_ingot: 9 } }).length, 0, 'not enough yet')
  assert.equal(due(st, { inv: { iron_ingot: 12 }, online: new Set() }).length, 0, 'nobody there to give it to')
  assert.equal(due(st, { inv: { iron_ingot: 14 } })[0].id, e.id)
  st.done(e.id, { now: NOW })
  assert.equal(st.list.length, 0, 'done once is done')
}
{
  const st = new S.Standing()
  st.add('Sam', parse('let me know if you see a village'), { now: NOW })
  st.add('Sam', parse('build a dock when u have time'), { now: NOW })
  st.add('Sam', parse('remind me in 10 mins to sleep'), { now: NOW })
  assert.equal(due(st, {}).length, 0)
  assert.equal(due(st, { sees: ['a village'] })[0].when.type, 'see')
  assert.equal(due(st, { now: NOW + 11 * 60000 }).some((x) => x.when.type === 'at'), true)
  assert.equal(due(st, { idle: true, now: NOW + 5 * 60000 }).some((x) => x.when.type === 'idle'), true)
  // it survives a restart, and they can take it back
  const again = new S.Standing(JSON.parse(JSON.stringify(st.toJSON())))
  assert.equal(again.of('sam').length, 3)
  assert.match(again.cancel('Sam', 'never mind about the dock', NOW).rest, /dock/)
  assert.equal(again.of('Sam').length, 2)
  assert.equal(again.cancel('Sam', 'never mind', NOW + 9 * 60000), null, 'which one, after all this time?')
  assert.ok(again.lines(4).every((l) => /Sam/.test(l)))
}
{
  // repeated ones come round again, not all at once
  const st = new S.Standing()
  const e = st.add('Sam', parse('every night check the base'), { now: NOW })
  assert.equal(due(st, { time: 6000, now: NOW + 2 * 60000 }).length, 0, 'it is noon')
  assert.equal(due(st, { time: 14000, now: NOW + 2 * 60000 })[0]?.id, e.id)
  st.done(e.id, { now: NOW + 2 * 60000 })
  assert.equal(st.list.length, 1)
  assert.equal(due(st, { time: 15000, now: NOW + 3 * 60000 }).length, 0, 'once a night')
  assert.equal(due(st, { time: 14000, now: NOW + 22 * 60000 }).length, 1, 'and the next one')
}

// Someone it can't stand: why, what would change its mind, and nothing it should keep to itself.
const cold = S.standoff({ name: 'Rex', notes: [{ text: 'killed you', delta: -20 }, { text: 'took things from your chest', delta: -6 }], stats: { killedMe: 2, hitsTaken: 9 }, hostile: true, affinity: 8, trust: 10 }, { kind: 'give_item', item: 'diamond', description: 'give them diamonds' }, { forgiving: 0.6 })
assert.match(cold.text, /kill/i)
assert.match(cold.grievances.join(' '), /took things/)
assert.match(cold.amends, /give back/)
assert.match(cold.wary, /trap/, 'asked to come close by someone who has killed it')
assert.match(cold.text, /Don't say where you are/)
for (const t of ['nvm', 'actually never mind', 'forget it bro', "you don't have to anymore", 'its fine i got it myself', 'nah dont bother thanks']) assert.ok(S.takesBack(slang.plain(t)), t)
for (const t of ['never mind the zombie, keep going', 'i got it', 'dont forget it', 'you dont have to be rude', 'no']) assert.ok(!S.takesBack(slang.plain(t)), t)
console.log('standing request tests passed')
