'use strict'
// Acting while thinking (Brain.thinkWhileBusy / startMeanwhile / settleMeanwhile): the body starts on the best safe
// option the moment a decision is asked for, carries on step by step, and the answer either adopts what is already
// being done or replaces it. Thinking never leaves it standing.
const assert = require('assert')
const path = require('path')
const { Vec3 } = require('vec3')
const { Brain } = require(path.join(__dirname, '..', 'index.js'))
const registry = require('minecraft-data')('1.21.4')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function rig ({ options = [], execMs = 80, results = {}, danger = 'none', near = {}, inv = {}, enabled = true } = {}) {
  const t0 = Date.now()
  const calls = []
  const aborts = []
  let running = null
  const executor = {
    current: null,
    availableTools: () => ['mineBlock', 'craftItem', 'placeTorch', 'eatFood', 'explore', 'attackTarget', 'obtainItem', 'wait', 'collectDrops'],
    execute (name, args) {
      const call = { name, args, at: Date.now() - t0 }
      calls.push(call)
      executor.current = call
      return new Promise((resolve) => {
        const done = (r) => { if (executor.current === call) executor.current = null; running = null; call.end = Date.now() - t0; resolve(r) }
        const timer = setTimeout(() => done(results[name] || { ok: true, message: `did ${name}` }), typeof execMs === 'function' ? execMs(name) : execMs)
        running = { stop: () => { clearTimeout(timer); done({ ok: false, code: 'ABORTED', message: 'stopped' }) } }
      })
    },
    abort (why) { aborts.push(why); running?.stop() }
  }
  const agent = {
    config: { busyWork: { enabled }, server: {} },
    bot: { entity: { position: new Vec3(0, 64, 0), onGround: true }, health: 20, registry, isSleeping: false, vehicle: null, entities: {} },
    dead: false,
    recipes: { knows: () => true },
    executor,
    perception: { latest: { inventory: { items: inv }, nearbyBlocks: near, nearbyEntities: [] } },
    dangerLevel: () => (typeof danger === 'function' ? danger() : danger),
    log: { debug () {}, info () {}, warn () {} },
    tasks: { onActionResult () {}, active: () => null },
    memory: { addEvent (kind, text) { agent.events.push([kind, text]) }, chat: [], goal: 'get going' },
    experience: { note () {} },
    strategyOptions: () => options,
    events: []
  }
  const brain = Object.create(Brain.prototype)
  Object.assign(brain, {
    agent, forced: [], failed: {},
    optionFailedRecently: (id) => brain.failed[id] || 0,
    noteOption: (id, ok) => { if (!ok) brain.failed[id] = (brain.failed[id] || 0) + 1 },
    learnFrom () {}, situation: () => ({}), mobsAround: () => [],
    pickBusyWork: () => ({ name: 'wait', args: { seconds: 2 }, label: 'looked around' }),
    reflex: () => null
  })
  return { brain, agent, executor, calls, aborts, t0 }
}
const opt = (id, name, args = {}, why = id) => ({ id, why, action: { name, args } })

async function main () {
  { // What it may start on: safe, droppable things; never a fight; an "obtain" becomes its first real step.
    const { brain } = rig()
    assert.equal(brain.meanwhileWork([opt('fight', 'attackTarget', { entityId: 3 })]), null, 'never starts a fight while undecided')
    assert.deepEqual(brain.meanwhileWork([opt('fight', 'attackTarget'), opt('torch', 'placeTorch')]).name, 'placeTorch', 'the next option that is safe')
    assert.equal(brain.meanwhileWork([opt('a', 'attackTarget'), opt('b', 'attackTarget'), opt('c', 'attackTarget'), opt('torch', 'placeTorch')]), null, 'only from the top three')
    const wood = rig({ near: { oak_log: { count: 6, distance: 5, visible: true, nearest: { x: 3, y: 64, z: 3 } } } })
    const step = wood.brain.meanwhileWork([opt('wooden_pickaxe', 'obtainItem', { itemName: 'wooden_pickaxe', count: 1 })])
    assert.equal(step.name, 'mineBlock', 'a pickaxe starts with a tree')
    assert.match(String(step.args.blockType), /log/)
    assert.equal(step.optionId, 'wooden_pickaxe')
    const failing = rig()
    failing.brain.failed.torch = 2
    assert.equal(failing.brain.meanwhileWork([opt('torch', 'placeTorch')]), null, 'not an option that keeps failing')
    assert.equal(rig({ danger: 'high' }).brain.meanwhileWork([opt('torch', 'placeTorch')]), null, 'not in danger: the reflexes have the body')
    const riding = rig(); riding.agent.bot.vehicle = { name: 'oak_boat' }
    assert.equal(riding.brain.meanwhileWork([opt('torch', 'placeTorch')]), null, 'not from a boat')
  }
  { // The body moves at once and keeps going while the model takes its time.
    const options = [opt('torch', 'placeTorch'), opt('eat', 'eatFood')]
    const { brain, calls } = rig({ options, execMs: 60 })
    brain.decide = async () => { await sleep(330); return { source: 'llm', thought: 'explore', action: { name: 'explore', args: { distance: 32 } } } }
    const started = Date.now()
    const decision = await brain.thinkWhileBusy({ options })
    const took = Date.now() - started
    assert.equal(decision.action.name, 'explore')
    assert.ok(took >= 320 && took < 700, `waited for the answer, not longer (${took} ms)`)
    assert.ok(calls[0].at < 40, `acting ${calls[0].at} ms after the question, not after the answer`)
    assert.ok(calls.length >= 3, `one thing after another while thinking (${calls.map((c) => c.name).join(', ')})`)
    const idle = calls.slice(1).map((c, i) => c.at - calls[i].end)
    assert.ok(Math.max(...idle) < 250, `no long gaps standing around (${idle.join(', ')} ms)`)
    assert.equal(decision.done, undefined, 'a different decision is carried out afterwards')
  }
  { // The answer is what it is already doing: it carries on, and nothing runs twice.
    const options = [opt('torch', 'placeTorch')]
    const { brain, calls, aborts, agent } = rig({ options, execMs: 300 })
    brain.decide = async () => { await sleep(50); return { source: 'llm', thought: 'light it up', action: { name: 'placeTorch', args: {} } } }
    const decision = await brain.thinkWhileBusy({ options })
    assert.equal(calls.length, 1, 'started once')
    assert.equal(aborts.length, 0, 'not interrupted')
    assert.deepEqual(decision.done, { ok: true, message: 'did placeTorch' }, 'its result counts as the decision\'s')
    assert.equal(decision.doneFor, 'placeTorch:{}')
    assert.ok(!agent.events.some(([k]) => k === 'busy'), "not written down twice (the decision's own result records it)")
  }
  { // The answer picks the same option (obtain X) whose first step is running: that step finishes, then the option goes on.
    const options = [opt('wooden_pickaxe', 'obtainItem', { itemName: 'wooden_pickaxe', count: 1 })]
    const { brain, calls, aborts } = rig({ options, execMs: 250, near: { oak_log: { count: 6, distance: 5, visible: true, nearest: { x: 3, y: 64, z: 3 } } } })
    brain.decide = async () => { await sleep(40); return { source: 'llm', chosen: 'wooden_pickaxe', thought: 'tools first', action: { name: 'obtainItem', args: { itemName: 'wooden_pickaxe', count: 1 } } } }
    const decision = await brain.thinkWhileBusy({ options })
    assert.equal(aborts.length, 0, 'the chopping is not thrown away')
    assert.equal(calls.length, 1)
    assert.ok(calls[0].end >= 240, 'it waited for the step to finish')
    assert.equal(decision.done, undefined)
    assert.equal(decision.action.name, 'obtainItem')
  }
  { // The answer is something else: the work is dropped at once.
    const options = [opt('torch', 'placeTorch')]
    const { brain, calls, aborts } = rig({ options, execMs: 2000 })
    brain.decide = async () => { await sleep(60); return { source: 'llm', thought: 'run', action: { name: 'explore', args: {} } } }
    const started = Date.now()
    const decision = await brain.thinkWhileBusy({ options })
    assert.equal(decision.action.name, 'explore')
    assert.deepEqual(aborts, ['done thinking'])
    assert.ok(Date.now() - started < 400, 'no waiting for the dropped work')
    assert.equal(calls.length, 1)
    await sleep(500)
    assert.equal(calls.length, 1, 'and nothing new starts once the decision is made')
  }
  { // A step that fails is not hammered on: the small things once, then a wander rather than standing there.
    const options = [opt('torch', 'placeTorch')]
    const { brain, calls } = rig({ options, execMs: 20, results: { placeTorch: { ok: false, code: 'NO_SPOT', message: 'nowhere to put it' } } })
    brain.decide = async () => { await sleep(1500); return { source: 'llm', action: { name: 'explore', args: {} } } }
    await brain.thinkWhileBusy({ options })
    assert.deepEqual(calls.map((c) => c.name), ['placeTorch', 'wait', 'explore'], 'tried once, looked around, went for a wander')
    assert.equal(brain.failed.torch, 1, 'and the option is marked as failing')
  }
  { // What it wants isn't here: it goes looking instead of standing, once, and two options with the same first step don't retry it.
    const near = {}
    const options = [opt('wooden_pickaxe', 'obtainItem', { itemName: 'wooden_pickaxe', count: 1 }), opt('stone_sword', 'obtainItem', { itemName: 'wooden_axe', count: 1 })]
    const { brain, calls } = rig({ options, near, execMs: (n) => (n === 'explore' ? 150 : 20), results: { mineBlock: { ok: false, code: 'NOT_FOUND', message: 'No log in sight.' } } })
    brain.decide = async () => { await sleep(1300); return { source: 'llm', action: { name: 'wait', args: { seconds: 1 } } } }
    await brain.thinkWhileBusy({ options })
    assert.deepEqual(calls.map((c) => c.name), ['mineBlock', 'explore', 'mineBlock', 'wait'], 'tried, went looking, tried there, then the small things')
  }
  { // Steps toward one option follow each other (same option, new step each time).
    let n = 0
    const options = [opt('torch', 'placeTorch')]
    const { brain, calls, agent } = rig({ options, execMs: 30 })
    agent.strategyOptions = () => [opt('torch', 'placeTorch', { n: ++n })]
    brain.decide = async () => { await sleep(420); return { source: 'llm', action: { name: 'explore', args: {} } } }
    await brain.thinkWhileBusy({ options })
    assert.ok(calls.length >= 3 && calls.length <= 8, `kept at it, within the cap (${calls.length})`)
    assert.ok(calls.every((c) => c.name === 'placeTorch'))
    assert.ok(agent.events.filter(([k]) => k === 'busy').length >= 2, 'what it did while thinking is remembered')
  }
  { // The throttle between model calls is spent working, not standing.
    const options = [opt('torch', 'placeTorch')]
    const { brain, calls, t0 } = rig({ options, execMs: 400 })
    let askedAt = 0
    brain.decide = async () => { askedAt = Date.now() - t0; return { source: 'llm', action: { name: 'explore', args: {} } } }
    await brain.thinkWhileBusy({ options }, 200)
    assert.ok(askedAt >= 190, 'the model is asked after the pause')
    assert.ok(calls[0].at < 40, 'the body did not pause with it')
  }
  { // Danger while thinking: the reflex decides, the work is dropped, the late answer is ignored.
    const options = [opt('torch', 'placeTorch')]
    let level = 'none'
    const { brain, aborts } = rig({ options, execMs: 3000, danger: () => level })
    brain.reflex = () => ({ source: 'reflex', thought: 'run', action: { name: 'retreat', args: {} } })
    brain.decide = async () => { await sleep(2500); return { source: 'llm', action: { name: 'explore', args: {} } } }
    setTimeout(() => { level = 'high' }, 100)
    const started = Date.now()
    const decision = await brain.thinkWhileBusy({ options })
    assert.equal(decision.source, 'reflex')
    assert.ok(Date.now() - started < 600, 'within a fifth of a second or so of the danger')
    assert.equal(aborts.length, 1)
  }
  { // A command arrives while thinking: it does not wait for the model.
    const options = [opt('torch', 'placeTorch')]
    const { brain } = rig({ options, execMs: 3000 })
    brain.decide = async () => { await sleep(2500); return { source: 'llm', action: { name: 'explore', args: {} } } }
    setTimeout(() => brain.forced.push({ name: 'followPlayer', args: {} }), 100)
    const started = Date.now()
    const decision = await brain.thinkWhileBusy({ options })
    assert.equal(decision, null, 'hands the turn straight back for the command')
    assert.ok(Date.now() - started < 600)
  }
  { // Switched off, or already busy: nothing is started.
    const off = rig({ options: [opt('torch', 'placeTorch')], enabled: false })
    assert.equal(off.brain.startMeanwhile([opt('torch', 'placeTorch')]), null)
    const busy = rig()
    busy.executor.current = { name: 'build' }
    assert.equal(busy.brain.startMeanwhile([opt('torch', 'placeTorch')]), null)
  }
  console.log('meanwhile tests passed')
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
