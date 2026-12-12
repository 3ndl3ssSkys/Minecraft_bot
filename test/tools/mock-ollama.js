'use strict'
/**
 * A stand-in for Ollama, so the bot can be tested without a GPU or model.
 *
 *   node test/tools/mock-ollama.js [script.json]      (PORT env, default 11499)
 *
 * It answers /api/tags, /api/ps and /api/chat like Ollama does (including the
 * timing fields `npm run doctor` reads). For decisions it replays the actions
 * in script.json in order (an array of { name, args }), then waits. Chat
 * analysis, replies, reactions and lessons get simple canned answers.
 * Every request is appended to mock-ollama.log so you can inspect prompts.
 */
const http = require('http')
const fs = require('fs')
const path = require('path')

const port = Number(process.env.PORT || 11499)
const script = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : []
const log = fs.createWriteStream(path.join(process.cwd(), 'mock-ollama.log'), { flags: 'a' })
let turn = 0
const seenSystems = new Set()

const none = { kind: 'other', description: '', item: '', count: 0, target: '', effort: 'trivial', risk: 'none' }
const noPromise = { made: false, kind: 'other', description: '', item: '', count: 0, withinMinutes: 0 }

http.createServer((req, res) => {
  if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: process.env.MODEL || 'qwen2.5:7b' }] }))
  // The same stand-in with the Claude API's face (llm.provider 'anthropic', llm.url = this server's address).
  const claude = req.url.startsWith('/v1/messages')
  res.setHeader('Content-Type', 'application/json')
  if (req.url.startsWith('/v1/models/')) return res.end(JSON.stringify({ id: req.url.split('/').pop(), type: 'model', display_name: 'Mock Claude' }))
  if (req.url === '/api/ps') return res.end(JSON.stringify({ models: [{ name: process.env.MODEL || 'qwen2.5:7b', size: 5.2e9, size_vram: 5.2e9 }] }))
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const data = JSON.parse(body || '{}')
    if (claude) {
      data.format = data.output_config?.format?.schema
      data.messages = [{ role: 'system', content: (data.system || []).map((b) => b.text).join('\n') }, ...data.messages]
    }
    const props = Object.keys(data.format?.properties || {})
    const user = data.messages?.[1]?.content || ''
    log.write(`--- ${new Date().toISOString()} [${props.join(',') || 'json'}]\nSYSTEM:\n${data.messages?.[0]?.content}\nUSER:\n${user}\n`)
    let out
    const system = data.messages?.[0]?.content || ''
    if (props.includes('action') || /## (Available actions|Actions)\n|Answer with one JSON decision/.test(system)) { // decisions come without a schema now
      // Script entries are actions, optionally with goal fields: { name, args, goal, subgoal, goalStatus }
      const step = script[turn++] || { name: 'wait', args: { seconds: 3 } }
      const { goal = 'testing', subgoal = '', goalStatus = 'working', choose = 0, ...action } = step
      out = { thought: `scripted turn ${turn}`, choose, emotion: 'calm', emotionIntensity: 4, goal, subgoal, goalStatus, action, taskUpdate: { status: 'none', note: '' } }
    } else if (props.includes('longTerm')) {
      out = { overarching: 'have a cozy base and good gear', longTerm: [{ text: 'build a cozy base', status: 'active' }], current: 'gather 20 oak logs', steps: ['find trees', 'chop 20 oak logs'], why: 'wood first, then a base' }
    } else if (props.includes('decision')) {
      // Fight check-in: stop if the opponent said sorry, otherwise keep going.
      out = /just said: .*sorry/i.test(user) ? { decision: 'stop', say: 'fine. truce', thought: 'they apologised' } : { decision: 'keep_fighting', say: '', thought: 'not done yet' }
    } else if (props.includes('isRequest')) {
      const last = user.slice(user.lastIndexOf('latest message'))
      const req = /get me|bring|gather/i.test(last) ? { ...none, kind: 'gather', description: 'get some dirt', item: 'dirt', count: 5, effort: 'small' }
        : /come here/i.test(last) ? { ...none, kind: 'come', description: 'come over', effort: 'trivial' } : null
      // Like the real small model once did: mining directions read as rude chat instead of a request.
      const bossy = !req && /mine down|staircase|look for/i.test(last)
      out = { reply: req || bossy ? '' : 'hey!', emotion: 'happy', emotionIntensity: 5, playerEmotion: bossy ? 'annoyed' : 'friendly', playerIntent: req ? 'request' : bossy ? 'rude' : 'friendly', trustImpact: bossy ? -3 : 0, likeImpact: bossy ? -2 : 1, remindsOfTask: false, isRequest: Boolean(req), request: req || none, promise: noPromise }
    } else if (props.includes('lesson')) {
      out = { lesson: '' }
    } else {
      const decision = user.match(/Your decision: (.*)/)
      out = { message: decision ? `[${decision[1].split(/[.(]/)[0].slice(0, 40)}]` : '', emotion: 'calm', emotionIntensity: 3 }
    }
    const reply = { message: { role: 'assistant', content: JSON.stringify(out) }, prompt_eval_count: Math.round(body.length / 3.5), prompt_eval_duration: 4e9, eval_count: 80, eval_duration: 2e9, load_duration: 1e8 }
    // As the API would bill it: the system prompt read from the cache after the first time it is seen.
    const sysTokens = Math.round(String(data.messages?.[0]?.content || '').length / 3.5)
    const cached = claude && seenSystems.has(data.messages?.[0]?.content)
    if (claude) seenSystems.add(data.messages?.[0]?.content)
    const asClaude = { id: 'msg_mock', type: 'message', role: 'assistant', model: data.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: Math.round(body.length / 3.5) - sysTokens, cache_creation_input_tokens: cached ? 0 : sysTokens, cache_read_input_tokens: cached ? sysTokens : 0, output_tokens: 80 } }
    setTimeout(() => res.end(JSON.stringify(claude ? asClaude : reply)), Number(process.env.DELAY_MS || 300))
  })
}).listen(port, () => console.log(`mock Ollama on http://localhost:${port} (${script.length} scripted actions)`))
