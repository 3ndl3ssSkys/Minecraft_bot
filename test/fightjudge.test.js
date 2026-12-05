'use strict'
// Run with: npm test   (or node test/fightjudge.test.js)
// Covers: reading a fight (fightjudge.js): pushing while hurt when the race is won, backing off to heal, leaving a
// lost fight, fighting when cornered, nerve by personality, beginners' panic; who counts as an enemy to bluff
// (ChatResponder.isEnemy); and the combat and game-quirk knowledge by level (knowledge.js).
const path = require('path')
const assert = require('assert')
const { judge, read, describe } = require(path.join(__dirname, '..', 'fightjudge.js'))
const { armorCut } = require(path.join(__dirname, '..', 'combat.js'))
const knowledge = require(path.join(__dirname, '..', 'knowledge.js'))

const base = { myHp: 5, theirHp: 18, elapsed: 8, dealtObserved: 4, takenObserved: 3, dealtEst: 4, takenEst: 3, sustain: {}, escape: { chased: true, faster: true }, skill: 1, level: 5, risk: 0.5, retreatHealth: 7, resets: 0, rnd: () => 0.5 }
const call = (over) => judge({ ...base, ...over })

// Hurt, but they're one hit from dead: finish it.
assert.equal(call({ theirHp: 2 }).call, 'push')
assert.ok(/go down first/.test(call({ theirHp: 2 }).why))
// Hurt, they're fresh, nothing to heal with, a way out: leave.
assert.equal(call({}).call, 'flee')
// Something to eat and room to get away: back off, heal, come back. Only so many times.
assert.equal(call({ theirHp: 9, sustain: { food: true } }).call, 'reset')
assert.notEqual(call({ theirHp: 9, sustain: { food: true }, resets: 3 }).call, 'reset')
// A totem or an apple: stay in.
assert.equal(call({ sustain: { totem: true } }).call, 'push')
assert.equal(call({ sustain: { gaps: 2 } }).call, 'push')
// Cornered (it chases, it's as fast, no pearl): running only gets it hit in the back.
const cornered = call({ escape: { chased: true, faster: false, pearl: false } })
assert.equal(cornered.call, 'push')
assert.ok(/only chance/.test(cornered.why))
// Nerve: the same close fight, a bold player stays, a careful one goes.
const close = { myHp: 6, theirHp: 9.8, dealtObserved: 4, takenObserved: 3 }
assert.equal(call({ ...close, risk: 0.9 }).call, 'push')
assert.equal(call({ ...close, risk: 0.1 }).call, 'flee')
// Not hurt yet, but hopelessly outmatched: an experienced player leaves early; a mediocre one doesn't see it.
const hopeless = { myHp: 13, theirHp: 20, dealtObserved: 0.8, takenObserved: 6 }
assert.equal(call({ ...hopeless, level: 5 }).call, 'flee')
assert.equal(call({ ...hopeless, level: 2 }).call, 'push')
assert.equal(call({ ...hopeless, friendly: true }).call, 'push', 'a spar is never fled')
// In control: carry on.
assert.equal(call({ myHp: 18, theirHp: 10 }).call, 'push')
// Beginners don't read fights: low health means run, even when the other one is nearly dead.
assert.equal(call({ level: 1, theirHp: 1 }).call, 'flee')
assert.equal(call({ level: 1, theirHp: 1, sustain: { gaps: 1 } }).call, 'push')
// The read itself: reserves count, unknown health is estimated from what was dealt.
assert.ok(read({ ...base, sustain: { totem: true } }).winChance > read(base).winChance)
assert.ok(read({ ...base, theirHp: null, theirMax: 20 }).theirHp < 20)
assert.ok(/you 5\/20, them about 18.*to win → flee/.test(describe(base, call({}))))
// Before the fight has shown anything (under 3 s), gear estimates are used.
assert.equal(read({ ...base, elapsed: 1, dealtObserved: null, takenObserved: null, dealtEst: 9, takenEst: 1 }).dealt, 9)
// Armor.
assert.equal(armorCut(['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots']), 0.6)
assert.equal(armorCut([null, 'diamond_chestplate']), 0.2)
assert.equal(armorCut([]), 0)
console.log('fight judgment ok')

// Who it may bluff: someone it's fighting or who hit it; not a sparring partner, not a friend.
const { ChatResponder } = require(path.join(__dirname, '..', 'index.js'))
const agent = { social: { isHostile: (n) => n === 'Griefer' }, executor: { current: { name: 'attackTarget', args: { entityId: 4 } } }, bot: { entities: { 4: { username: 'Rival' }, 5: { username: 'Buddy' } } }, lastAttacker: { name: 'Sneak', at: Date.now() - 5000 } }
const r = new ChatResponder(agent)
assert.ok(r.isEnemy('Griefer') && r.isEnemy('Rival') && r.isEnemy('Sneak'))
assert.ok(!r.isEnemy('Buddy'))
agent.executor.current = { name: 'attackTarget', args: { entityId: 5, sparring: true } }
assert.ok(!r.isEnemy('Buddy'), 'a friendly spar is not an enemy')
agent.lastAttacker.at = Date.now() - 120000
assert.ok(!r.isEnemy('Sneak'), 'a hit two minutes ago is forgotten')
console.log('enemies ok')

// Knowledge by level: a novice knows cooldowns and shields; only veterans know the bugs.
const facts = (q, tier) => knowledge.relevantFacts(q, 6, { tier })
assert.ok(facts('fight pvp sword shield attack cooldown', 2).some((f) => /Attack cooldown/.test(f)))
assert.ok(!facts('fight pvp sprint reset combo', 2).some((f) => /w-tap/.test(f)))
assert.ok(facts('fight pvp sprint reset combo', 3).some((f) => /w-tap/.test(f)))
assert.ok(facts('retreat push low health fight', 3).some((f) => /Count hits/.test(f)))
assert.ok(!facts('attribute swap hotbar bug pvp', 5).some((f) => /Attribute swapping/.test(f)))
assert.ok(facts('attribute swap hotbar bug pvp', 6).some((f) => /Works on 26.1/.test(f)))
assert.ok(facts('tnt duper duplication bug', 6).some((f) => /TNT duping/.test(f)))
assert.ok(!facts('bedrock break piston bug', 6).some((f) => /headless/.test(f)))
assert.ok(facts('bedrock break piston bug', 7).some((f) => /headless/.test(f)))
assert.ok(facts('spear jab charge', 4).some((f) => /26\.1/.test(f)))
assert.ok(knowledge.FACTS.every((f) => Array.isArray(f) && f.length === 3 && typeof f[0] === 'string' && typeof f[1] === 'string' && Number.isInteger(f[2])), 'well-formed facts')
console.log('combat knowledge ok')
console.log('fight judge tests passed')
