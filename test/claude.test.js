'use strict'
// Run with: npm test   (or node test/claude.test.js)
// Covers: the Claude API as the bot's model (llm.provider 'anthropic'), against a stand-in for the API on this machine
// (no real request is made and nothing is billed): the request it sends for the fastest setting, the cached system
// prompt, schemas made acceptable, answers behind thinking blocks, settings a model refuses, declined answers, two
// lanes on one model, giving up at a deadline, and the bill.
const path = require('path')
const http = require('http')
const os = require('os')
const fs = require('fs')
const assert = require('assert')
const R = path.join(__dirname, '..') + path.sep
const { OllamaClient, DEFAULT_CONFIG, deepMerge } = require(R + 'index.js')
const { costOf, schemaFor, Spend } = require(R + 'claude.js')

const seen = []
let mode = 'ok'
const usage = { input_tokens: 600, cache_creation_input_tokens: 0, cache_read_input_tokens: 3000, output_tokens: 150 }
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    const send = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)) }
    if (req.method === 'GET') return send(200, { id: 'claude-haiku-5-5', type: 'model', display_name: 'Claude Haiku 5.5' })
    const b = JSON.parse(body)
    seen.push({ url: req.url, key: req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, ''), body: b })
    const refuse = (message) => send(400, { type: 'error', error: { type: 'invalid_request_error', message } })
    if (mode === 'no-thinking-off' && b.thinking?.type === 'disabled') return refuse('thinking: disabled is not supported at this effort level')
    if (mode === 'no-schema' && b.output_config?.format) return refuse('output_config.format: schema is not supported')
    if (mode === 'bad-key') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
    const answer = JSON.stringify({ message: `from ${b.model}` })
    const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: b.model, stop_reason: 'end_turn', usage, content: [{ type: 'text', text: answer }] }
    if (mode === 'thinking') msg.content = [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: '```json\n' + answer + '\n```' }]
    if (mode === 'declined') { msg.stop_reason = 'refusal'; msg.content = []; msg.stop_details = { category: 'cyber' } }
    setTimeout(() => send(200, msg), /slow/.test(b.messages.at(-1).content) ? 500 : 30)
  })
})
const warnings = []
const lines = []
const log = { info: (m) => lines.push(m), debug: () => {}, warn: (m) => warnings.push(m) }
const schema = { type: 'object', properties: { message: { type: 'string', maxLength: 80 }, trust: { type: 'number', minimum: -1, maximum: 1 }, about: { type: 'object', properties: { who: { type: 'string' } } } }, required: ['message'] }
const spendFile = path.join(os.tmpdir(), `bot-spend-${process.pid}.json`)

server.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}`
  const make = (llm = {}) => {
    const c = new OllamaClient(deepMerge(DEFAULT_CONFIG, { llm: { provider: 'anthropic', url: base, apiKey: 'test-key', model: 'claude-haiku-5-5', think: false, effort: 'low', maxRetries: 0, ...llm } }), log)
    c.claudeOptions = { spendFile }
    return c
  }

  console.log('== the fastest setting: thinking off, low effort, no temperature, the system prompt cached ==')
  const client = make()
  const out = await client.chat([{ role: 'system', content: 'You are a player.' }, { role: 'user', content: 'decide' }], { priority: 2, label: 'decision' })
  assert.equal(out.message, 'from claude-haiku-5-5')
  const first = seen.at(-1)
  assert.equal(first.url, '/v1/messages')
  assert.equal(first.key, 'test-key')
  assert.equal(first.body.model, 'claude-haiku-5-5')
  assert.deepEqual(first.body.thinking, { type: 'disabled' })
  assert.deepEqual(first.body.output_config, { effort: 'low' }) // a decision has no schema: plain JSON, read by the bot
  assert(!('temperature' in first.body) && !('top_p' in first.body))
  assert.deepEqual(first.body.system, [{ type: 'text', text: 'You are a player.', cache_control: { type: 'ephemeral' } }])
  assert.deepEqual(first.body.messages, [{ role: 'user', content: 'decide' }])
  assert(first.body.max_tokens >= 1024)
  assert(lines.some((l) => /Thought for .* \(read 3600 tokens, 3000 from cache; wrote 150\)/.test(l)), lines.join('\n'))
  console.log(lines.at(-1))
  console.log('ok')

  console.log('\n== a schema the API takes: objects closed, number and length limits moved into the description ==')
  await client.chat([{ role: 'user', content: 'hi' }], { schema, priority: 0, label: 'reply' })
  const fmt = seen.at(-1).body.output_config.format
  assert.equal(fmt.type, 'json_schema')
  assert.equal(fmt.schema.additionalProperties, false)
  assert.equal(fmt.schema.properties.about.additionalProperties, false)
  assert(!('minimum' in fmt.schema.properties.trust) && !('maxLength' in fmt.schema.properties.message))
  assert(/minimum -1, maximum 1/.test(fmt.schema.properties.trust.description))
  assert.equal(schema.properties.trust.minimum, -1, 'the bot\'s own schema is left alone')
  assert.deepEqual(schemaFor({ type: 'array', items: { type: 'object', properties: { a: { enum: ['x', 'y'] } } }, minItems: 1 }), { type: 'array', items: { type: 'object', properties: { a: { enum: ['x', 'y'] } }, additionalProperties: false }, minItems: 1 })
  console.log('ok')

  console.log('\n== thinking left on: the answer is the text block, not the first block ==')
  mode = 'thinking'
  const thinker = make({ think: null, effort: '' })
  assert.equal((await thinker.chat([{ role: 'user', content: 'hi' }], { priority: 2 })).message, 'from claude-haiku-5-5')
  assert(!('thinking' in seen.at(-1).body) && !('output_config' in seen.at(-1).body))
  assert(seen.at(-1).body.max_tokens >= 4096, 'room for the thinking')
  mode = 'ok'
  console.log('ok')

  console.log('\n== a model that refuses "thinking off", and one that refuses a schema: left out from then on, said once ==')
  mode = 'no-thinking-off'
  warnings.length = 0
  let n = seen.length
  assert.equal((await client.chat([{ role: 'user', content: 'hi' }], { priority: 2 })).message, 'from claude-haiku-5-5')
  assert.equal(seen.length, n + 2)
  assert(!('thinking' in seen.at(-1).body))
  await client.chat([{ role: 'user', content: 'again' }], { priority: 2 })
  assert.equal(seen.length, n + 3, 'not tried again')
  assert.equal(warnings.filter((w) => /thinking off/.test(w)).length, 1)
  mode = 'no-schema'
  n = seen.length
  await client.chat([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }], { schema, priority: 0 })
  assert.equal(seen.length, n + 2)
  assert(!seen.at(-1).body.output_config?.format)
  assert(/fits this JSON schema/.test(seen.at(-1).body.system[0].text))
  mode = 'ok'
  console.log('warned:', warnings.map((w) => w.slice(0, 60)).join(' | '))
  console.log('ok')

  console.log('\n== a declined answer and a bad key: plain words, not retried ==')
  mode = 'declined'
  n = seen.length
  await assert.rejects(client.chat([{ role: 'user', content: 'hi' }], { priority: 2 }), /declined to answer.*cyber/)
  assert.equal(seen.length, n + 1)
  mode = 'bad-key'
  await assert.rejects(client.chat([{ role: 'user', content: 'hi' }], { priority: 2 }), /refused the key.*ANTHROPIC_API_KEY/)
  assert.equal(seen.length, n + 2)
  mode = 'ok'
  console.log('ok')

  console.log('\n== one model, two lanes: a reply does not wait behind a decision; a deadline cuts a request off ==')
  const t0 = Date.now()
  const decision = client.chat([{ role: 'user', content: 'decide slowly' }], { priority: 2 })
  await new Promise((r) => setTimeout(r, 30))
  await client.chat([{ role: 'user', content: 'hi' }], { priority: 0 })
  const replyMs = Date.now() - t0
  await decision
  const bothMs = Date.now() - t0
  console.log(`reply after ${replyMs} ms, the 500 ms decision after ${bothMs} ms`)
  assert(replyMs < 400 && bothMs >= 450)
  n = seen.length
  await assert.rejects(client.chat([{ role: 'user', content: 'too slow' }], { priority: 2, signal: AbortSignal.timeout(80) }), /gave up/)
  assert.equal(seen.length, n + 1, 'no retry after giving up')
  console.log('ok')

  console.log('\n== the bill ==')
  const near = (a, b) => Math.abs(a - b) < 1e-9
  // Haiku 5.5: $0.10 a million in, $0.50 out, a cache read a tenth, a cache write 1.25×.
  assert(near(costOf('claude-haiku-5-5', { input_tokens: 1e5, output_tokens: 0 }), 0.010))
  assert(near(costOf('claude-haiku-5-5', { input_tokens: 0, output_tokens: 1e6 }), 0.50))
  assert(near(costOf('claude-haiku-5-5', usage), (600 * 0.10 + 3000 * 0.01 + 150 * 0.50) / 1e6))
  assert(near(costOf('claude-haiku-5-5', { cache_creation_input_tokens: 4000 }), 4000 * 0.125 / 1e6))
  assert(near(costOf('claude-haiku-5-5', { input_tokens: 150000, output_tokens: 1000 }), 5 * (150000 * 0.10 + 1000 * 0.50) / 1e6), 'the long-prompt price')
  assert.equal(costOf('some-other-model', usage), null)
  const perDecision = costOf('claude-haiku-5-5', usage)
  console.log(`a decision that reads 3,600 tokens (3,000 cached) and writes 150: $${perDecision.toFixed(6)}; a thousand of them: $${(perDecision * 1000).toFixed(2)}`)
  const spend = client.claude.spend
  assert(spend.session.calls >= 8 && spend.session.usd > 0)
  assert(/Claude API: \d+ answers, .* tokens read \(.* from cache\), .* written, about \$/.test(spend.line()), spend.line())
  console.log(spend.line())
  client.close()
  const kept = JSON.parse(fs.readFileSync(spendFile, 'utf8'))
  assert(near(kept.usd, Math.round(spend.total.usd * 1e6) / 1e6) && kept.calls === spend.total.calls)
  assert(near(new Spend(spendFile).total.usd, kept.usd), 'the total carries over a restart')
  console.log('ok')

  console.log('\n== the spend limit stops it ==')
  const capped = make({ spendLimitUsd: 0.000001 })
  warnings.length = 0
  n = seen.length
  await assert.rejects(capped.chat([{ role: 'user', content: 'hi' }], { priority: 2 }), /spend limit/)
  await assert.rejects(capped.chat([{ role: 'user', content: 'hi' }], { priority: 2 }), /spend limit/)
  assert.equal(seen.length, n, 'nothing was sent')
  assert.equal(warnings.length, 1)
  console.log('warned once:', warnings[0].slice(0, 80) + '...')
  console.log('ok')

  console.log('\n== at the start: the key and the model are checked without sending a prompt ==')
  lines.length = 0
  n = seen.length
  await client.healthCheck()
  assert.equal(seen.length, n)
  assert(/Claude API OK, model Claude Haiku 5.5 \(thinking on, effort low\)/.test(lines.at(-1)), lines.at(-1)) // this client's model refused "off" above
  console.log(lines.at(-1))
  console.log('ok')

  fs.rmSync(spendFile, { force: true })
  server.close()
  console.log('\nclaude tests passed')
  process.exit(0)
})
