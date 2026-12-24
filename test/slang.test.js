'use strict'
// Run with: npm test   (or node test/slang.test.js)
// Covers: slang into plain English, what a line means to a model, its tone, and how long an answer may take
const path = require('path')
const assert = require('assert')
const slang = require(path.join(__dirname, '..', 'slang.js'))

const is = (from, to) => assert.equal(slang.plain(from), to, `"${from}"`)
is('yo u tryna 1v1 rn', 'yo you trying to 1v1 right now')
is('brb gotta eat', 'be right back got to eat')
is('gimme sum iron pls', slang.plain('give me some iron please'))
is('wya', 'where are you')
is('idk', "i do not know")
is('did u find any dias', 'did you find any diamond')
is('wanna 1s', 'want to 1v1')
is('be back in 1s', 'be back in 1s') // a second, not a duel
// a player's name stays a name, whatever it spells
assert.match(slang.plain('Rn come here', { names: ['Rn'] }), /^Rn come here$/)
// stretched words
assert.match(slang.plain('heyyyy wyddd'), /^hey+ what are you doing$|^hey what are you doing$/)

// What a small model may not know gets explained, what any model knows doesn't.
assert.equal(slang.gloss('can u help me pls').length, 0)
assert.ok(slang.gloss('ur cracked at pvp').some((g) => /cracked/.test(g)))
assert.ok(!slang.gloss('do you have cooked beef').some((g) => /^cooked/.test(g)), 'cooked food is food')
assert.ok(slang.gloss('we are cooked').some((g) => /cooked/.test(g)))

// Tone: banter isn't an insult, an insult without a joke is.
assert.ok(slang.tone('ur so bad lol').joking)
assert.match(slang.toneLine('ez clap noob lol'), /teasing|joking/)
assert.equal(slang.toneLine('can you bring me wood'), '')

// How long it takes: a greeting is answered at once, a real question isn't.
const normal = [1000, 2500]
const pace = (t) => slang.paceOf(t, { normal })
for (const t of ['yo', 'hi', 'gg', 'ok']) assert.equal(pace(t).kind, 'instant', t)
assert.ok(pace('yo').ms[1] <= normal[0], 'a greeting beats the usual delay')
for (const t of ['what do you think is the best way to defend our base from raids', 'why did you build your house over there and not by the lake']) assert.equal(pace(t).kind, 'think', t)
assert.equal(pace('can you bring me some wood').kind, 'normal')
assert.ok(slang.THINKING.length > 2)
// Written out or typed fast, it reads the same.
for (const [a, b] of [["i don't want to", 'i dont want to'], ["you can't live here", 'you cant live here'], ["it's over here", 'its over here'], ["what's up", 'whats up'], ["I'm at spawn", 'im at spawn'], ["i won't", 'i wont']]) assert.equal(slang.plain(a), slang.plain(b), a)
assert.equal(slang.plain("steve's base"), "steve's base")
assert.equal(slang.plain("let's go"), "let's go")
console.log('slang tests passed')
