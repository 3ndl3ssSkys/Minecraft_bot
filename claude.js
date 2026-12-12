'use strict'
/**
 * The Claude API as the bot's model (llm.provider: 'anthropic'), through Anthropic's own SDK.
 *
 * Why not the OpenAI-compatible address: there Claude 4.7+ refuses a temperature below 1 and the plain JSON mode, thinking
 * can't be turned off, effort is ignored and nothing is cached. Here:
 *   - llm.think false → thinking off (fastest; where a model refuses that, it is left on and said once);
 *   - llm.effort → output_config.effort ('low' is the quick one);
 *   - the system prompt is cached (it is the same from one decision to the next: a tenth of the price, and quicker);
 *   - small calls with a schema use structured outputs; decisions stay plain JSON, read by the bot's own parser;
 *   - every answer's token counts are added up, with an estimate in dollars (llm.spendLimitUsd stops it at a total).
 *
 * The key comes from llm.apiKey, or the SDK's own lookup: the ANTHROPIC_API_KEY variable, or an `ant auth login` sign-in.
 */
const fs = require('fs')
const path = require('path')

/** Dollars per million tokens, and what a cache read costs as a share of the input price (a cache write is 1.25×). */
const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, read: 0.1, longOver: 100000, longTimes: 5 },
  'claude-haiku-4-5': { in: 1, out: 5, read: 0.1 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.05 },
  'claude-sonnet-5': { in: 2, out: 10, read: 0.1 },
  'claude-opus-5-5': { in: 4, out: 20, read: 0.05 },
  'claude-opus-5': { in: 5, out: 25, read: 0.1 },
  'claude-fable-5-2': { in: 8, out: 40, read: 0.025 }
}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** What one answer cost in dollars, from its usage block; null for a model whose prices aren't listed here. */
function costOf (model, usage) {
  const p = PRICES[model]
  if (!p || !usage) return null
  const fresh = usage.input_tokens || 0
  const wrote = usage.cache_creation_input_tokens || 0
  const read = usage.cache_read_input_tokens || 0
  const times = p.longOver && fresh + wrote + read > p.longOver ? p.longTimes : 1
  return times * (fresh * p.in + wrote * p.in * 1.25 + read * p.in * p.read + (usage.output_tokens || 0) * p.out) / 1e6
}

/**
 * A schema the API's structured outputs accept: every object closed (additionalProperties false), and the number and
 * length limits it doesn't take moved into the description, so the model still reads them.
 */
function schemaFor (schema) {
  if (Array.isArray(schema)) return schema.map(schemaFor)
  if (!schema || typeof schema !== 'object') return schema
  const out = {}
  const notes = []
  for (const [k, v] of Object.entries(schema)) {
    if (['minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength', 'maxItems', 'pattern'].includes(k)) { notes.push(`${k} ${v}`); continue }
    if (k === 'minItems' && v > 1) { notes.push(`${k} ${v}`); continue }
    if (k === 'properties' && v && typeof v === 'object') { out[k] = Object.fromEntries(Object.entries(v).map(([name, s]) => [name, schemaFor(s)])); continue }
    out[k] = typeof v === 'object' ? schemaFor(v) : v
  }
  if (out.type === 'object' || out.properties) out.additionalProperties = false
  if (notes.length) out.description = [schema.description, `(${notes.join(', ')})`].filter(Boolean).join(' ')
  return out
}

/** The running bill: tokens and estimated dollars, this session and in total (kept in a small file across restarts). */
class Spend {
  constructor (file) {
    this.file = file
    this.session = { calls: 0, input: 0, cached: 0, output: 0, usd: 0 }
    this.total = { calls: 0, usd: 0, since: new Date().toISOString().slice(0, 10) }
    this.unpriced = false
    try { Object.assign(this.total, JSON.parse(fs.readFileSync(file, 'utf8'))) } catch { /* first run */ }
    this.savedAt = 0
  }

  add (model, usage) {
    const usd = costOf(model, usage)
    if (usd === null) this.unpriced = true
    const s = this.session
    s.calls++
    s.input += (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0)
    s.cached += usage?.cache_read_input_tokens || 0
    s.output += usage?.output_tokens || 0
    s.usd += usd || 0
    this.total.calls++
    this.total.usd += usd || 0
    if (Date.now() - this.savedAt > 30000) this.save()
    return usd
  }

  save () {
    this.savedAt = Date.now()
    if (!this.file) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify({ calls: this.total.calls, usd: Math.round(this.total.usd * 1e6) / 1e6, since: this.total.since }))
    } catch { /* the bill is an estimate: never worth stopping for */ }
  }

  line () {
    const s = this.session
    const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
    const money = this.unpriced && !s.usd ? '' : `, about $${s.usd.toFixed(s.usd < 1 ? 3 : 2)} this session and $${this.total.usd.toFixed(2)} since ${this.total.since}`
    return `Claude API: ${s.calls} answers, ${k(s.input)} tokens read (${k(s.cached)} from cache), ${k(s.output)} written${money}`
  }
}

class Claude {
  /**
   * cfg is config.llm. Options: spendFile (where the running total is kept), Anthropic (the SDK class, for tests).
   */
  constructor (cfg, log, { spendFile = path.join(__dirname, 'data', 'api-spend.json'), Anthropic } = {}) {
    this.cfg = cfg
    this.log = log
    this.Anthropic = Anthropic || loadSdk()
    this.clients = new Map()
    this.spend = new Spend(spendFile)
    // What the model turned out not to take (found from its refusals, then left out).
    this.off = { thinking: new Set(), effort: new Set(), format: new Set() }
    // Per kind of request (decision, reply...): is its system prompt ever read back from the cache? One that changes
    // every time only pays the 25% extra for writing it, so marking it stops after five writes without a read.
    this.cache = new Map()
    this.saidAt = Date.now()
  }

  client ({ url, apiKey }) {
    const key = `${url || ''}|${apiKey || ''}`
    if (!this.clients.has(key)) {
      const opts = {}
      if (apiKey) opts.apiKey = apiKey
      if (url && !/\/api\/chat\/?$/.test(url)) opts.baseURL = url // the default url is Ollama's: not ours
      this.clients.set(key, new this.Anthropic(opts))
    }
    return this.clients.get(key)
  }

  /** The request for one job: system text cached, no temperature (Claude refuses one), thinking and effort as set. */
  body ({ messages, schema, maxTokens, label = 'llm' }, { model }) {
    const cfg = this.cfg
    let system = messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n\n')
    const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: String(m.content) }))
    const thinkingOff = cfg.think === false && !this.off.thinking.has(model)
    const cap = maxTokens || cfg.maxTokens || 400
    const body = { model, max_tokens: thinkingOff ? Math.max(cap, 1024) : Math.max(cap, 4096), messages: rest }
    if (thinkingOff) body.thinking = { type: 'disabled' }
    else if (cfg.think === true) body.thinking = { type: 'adaptive' }
    const out = {}
    if (EFFORTS.includes(cfg.effort) && !this.off.effort.has(model)) out.effort = cfg.effort
    if (schema && cfg.useJsonSchema !== false && !this.off.format.has(model)) out.format = { type: 'json_schema', schema: schemaFor(schema) }
    else if (schema) system += `\n\nAnswer with ONLY one JSON object that fits this JSON schema: ${JSON.stringify(schema)}`
    if (Object.keys(out).length) body.output_config = out
    const c = this.cache.get(label)
    const wasted = c && c.writes >= 5 && c.reads === 0
    if (system) body.system = [wasted ? { type: 'text', text: system } : { type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
    return body
  }

  /**
   * Ask once. Resolves to { text, usage, model, usd, stop }. A field the model refuses (thinking off, effort, a schema)
   * is dropped and the request sent again; everything else is thrown with a plain-words message.
   */
  async ask (job, target) {
    const A = this.Anthropic
    const limit = Number(this.cfg.spendLimitUsd) || 0
    if (limit > 0 && this.spend.total.usd >= limit) {
      if (!this.saidLimit) { this.saidLimit = true; this.log.warn(`The Claude API spend limit is reached (about $${this.spend.total.usd.toFixed(2)} of $${limit}): no more model calls. Raise it with npm run set -- llm.spendLimitUsd <dollars>, or delete data/api-spend.json to start counting again.`) }
      throw Object.assign(new Error('Claude API spend limit reached'), { retryable: false })
    }
    for (let round = 0; round < 4; round++) {
      const body = this.body(job, target)
      let msg
      try {
        msg = await this.client(target).messages.create(body, { signal: job.ctrl?.signal, timeout: this.cfg.timeoutMs, maxRetries: this.cfg.maxRetries })
      } catch (err) {
        if (err instanceof A.APIUserAbortError) throw Object.assign(new Error('gave up'), { name: 'AbortError', aborted: true })
        if (err instanceof A.BadRequestError) {
          const text = String(err.message || '')
          const drop = (kind, why) => { this.off[kind].add(target.model); this.log.warn(why) }
          if (body.thinking?.type === 'disabled' && /thinking/i.test(text)) { drop('thinking', `${target.model} does not take "thinking off" (llm.think false) at this setting: leaving thinking on. Answers will be slower; llm.effort low keeps it short.`); continue }
          if (body.output_config?.effort && /effort/i.test(text)) { drop('effort', `${target.model} does not take llm.effort: leaving it out.`); continue }
          if (body.output_config?.format && /schema|format|output_config/i.test(text)) { drop('format', `${target.model} refused a JSON schema: asking for the JSON in words from now on.`); continue }
          if (/credit balance/i.test(text)) throw Object.assign(new Error('The Claude API account is out of credits (Console → Billing).'), { retryable: false })
          throw Object.assign(new Error(`The Claude API refused the request: ${text.slice(0, 200)}`), { retryable: false })
        }
        if (err instanceof A.AuthenticationError) throw Object.assign(new Error('The Claude API refused the key. Set the ANTHROPIC_API_KEY variable (or llm.apiKey) to a key from platform.claude.com, and restart.'), { retryable: false })
        if (err instanceof A.PermissionDeniedError) throw Object.assign(new Error(`This Claude API key may not use ${target.model}: ${String(err.message).slice(0, 160)}`), { retryable: false })
        if (err instanceof A.NotFoundError) throw Object.assign(new Error(`The Claude API knows no model "${target.model}" (try claude-haiku-5-5).`), { retryable: false })
        if (err instanceof A.RateLimitError) throw Object.assign(new Error('The Claude API says slow down (rate limit); it will be tried again shortly.'), { retryable: false })
        if (err instanceof A.APIConnectionTimeoutError) throw Object.assign(new Error(`The Claude API did not answer within ${Math.round(this.cfg.timeoutMs / 1000)} s.`), { retryable: false })
        if (err instanceof A.APIConnectionError) throw Object.assign(new Error('Cannot reach the Claude API (no internet connection?).'), { retryable: false })
        if (err instanceof A.APIError) throw Object.assign(new Error(`Claude API error ${err.status || ''}: ${String(err.message).slice(0, 200)}`), { retryable: false })
        if (/authentication method|api[_ ]?key/i.test(String(err.message))) throw Object.assign(new Error('No Claude API key found. Set the ANTHROPIC_API_KEY variable (or llm.apiKey) to a key from platform.claude.com, and restart.'), { retryable: false })
        throw err
      }
      const usd = this.spend.add(msg.model in PRICES ? msg.model : target.model, msg.usage)
      const c = this.cache.get(job.label || 'llm') || { writes: 0, reads: 0 }
      if (msg.usage?.cache_creation_input_tokens) c.writes++
      if (msg.usage?.cache_read_input_tokens) c.reads++
      this.cache.set(job.label || 'llm', c)
      if (Date.now() - this.saidAt > 600000) { this.saidAt = Date.now(); this.log.info(this.spend.line()) }
      if (msg.stop_reason === 'refusal') throw Object.assign(new Error(`Claude declined to answer this one${msg.stop_details?.category ? ` (${msg.stop_details.category})` : ''}.`), { retryable: false })
      // Read blocks by type: with thinking on, the first ones are thinking blocks.
      const text = (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim()
      if (!text) throw Object.assign(new Error(msg.stop_reason === 'max_tokens' ? 'Claude ran out of room before answering (raise llm.maxTokens, or set llm.think false).' : 'Claude returned an empty message.'), { retryable: true })
      return { text, usage: msg.usage || {}, model: msg.model, usd, stop: msg.stop_reason }
    }
    throw Object.assign(new Error('The Claude API kept refusing the request settings.'), { retryable: false })
  }

  /** Is the key accepted and the model there? Free: it lists one model and sends no prompt. Resolves to a line or throws. */
  async check (target) {
    const m = await this.client(target).models.retrieve(target.model, { timeout: 10000, maxRetries: 1 })
    return m?.display_name || target.model
  }

  /** In words: how it is set up ("thinking off, effort low"). */
  describe (model) {
    const think = this.cfg.think === false && !this.off.thinking.has(model) ? 'thinking off' : 'thinking on'
    return `${think}${EFFORTS.includes(this.cfg.effort) ? `, effort ${this.cfg.effort}` : ''}`
  }
}

function loadSdk () {
  try {
    return require('@anthropic-ai/sdk')
  } catch {
    throw new Error('llm.provider "anthropic" needs the Anthropic SDK: run "npm install" in the bot\'s folder.')
  }
}

module.exports = { Claude, Spend, PRICES, EFFORTS, costOf, schemaFor }
