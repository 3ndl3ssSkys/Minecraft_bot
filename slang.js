'use strict'

/**
 * slang.js — reading chat the way players write it, and how long an answer may take.
 *
 * Players type "yo wya", "got any spare dias?", "bet omw", "ur cracked", "ez L". The rules that read chat (urgent
 * lines, requests, where someone is, item names) were written for plain English, and a small model knows some of these
 * words and guesses at others. So:
 *
 *   plain(text)    the same line in plain English, item nicknames spelled out ("dia pick" → "diamond pickaxe"):
 *                  what every rule reads. What was really said stays what is quoted and remembered.
 *   gloss(text)    the meaning of the slang in it, for the model: ["\"wya\" = where are you"].
 *   tone(text)     what the slang gives away about the mood: { praise, taunt, insult, joking, thanks, sorry }.
 *   paceOf(text)   how a person would take it: 'instant' (hi, thanks, yes or no, where are you), 'normal', or 'think'
 *                  (an opinion, a plan, a why, something heavy): how long before typing, and whether to say "hmm" first.
 *
 * Pure functions, tested in test/slang.test.js.
 */

// Short forms → plain words. Whole words only; the longest ones are tried first.
const WORDS = {
  wya: 'where are you', wyd: 'what are you doing', wdym: 'what do you mean', wym: 'what do you mean', wbu: 'what about you', hbu: 'how about you', hru: 'how are you',
  wsg: 'what is up', wsp: 'what is up', sup: 'what is up', wassup: 'what is up', whatsup: 'what is up', wusgood: 'what is up',
  omw: 'on my way', otw: 'on my way', brb: 'be right back', bbl: 'be back later', brt: 'be right there', gtg: 'got to go', g2g: 'got to go', ttyl: 'talk to you later', cya: 'see you',
  afk: 'away from keyboard', idk: 'i do not know', idc: 'i do not care', idgaf: 'i do not care', ik: 'i know', iirc: 'if i remember right', imo: 'in my opinion', imho: 'in my opinion',
  tbh: 'to be honest', ngl: 'not going to lie', fr: 'for real', frfr: 'for real', ong: 'for real', istg: 'i swear', deadass: 'seriously', lowkey: 'kind of', highkey: 'really', kinda: 'kind of', sorta: 'sort of',
  lmk: 'let me know', hmu: 'message me', nvm: 'never mind', nm: 'nothing much', mb: 'my bad', smh: 'shaking my head', jk: 'just kidding', jp: 'just playing', hmm: 'hmm',
  ty: 'thank you', tysm: 'thank you so much', thx: 'thanks', tnx: 'thanks', tyty: 'thank you', np: 'no problem', yw: 'you are welcome', pls: 'please', plz: 'please', plox: 'please', sry: 'sorry', srry: 'sorry',
  rn: 'right now', rq: 'real quick', atm: 'at the moment', asap: 'as soon as possible', irl: 'in real life', tmr: 'tomorrow', tmrw: 'tomorrow', tn: 'tonight', l8r: 'later', bc: 'because', cuz: 'because', cus: 'because', coz: 'because', bcuz: 'because',
  u: 'you', ur: 'your', r: 'are', y: 'why', k: 'ok', kk: 'ok', okie: 'ok', ya: 'you', yall: 'you all', dw: 'do not worry', dww: 'do not worry', nty: 'no thank you', ight: 'alright', aight: 'alright', bet: 'ok', say_less: 'ok', yessir: 'yes', yh: 'yes', ye: 'yes', yea: 'yes', yup: 'yes', yep: 'yes', nah: 'no', nope: 'no', naw: 'no',
  gimme: 'give me', lemme: 'let me', gonna: 'going to', gunna: 'going to', wanna: 'want to', gotta: 'got to', tryna: 'trying to', finna: 'going to', imma: 'i am going to', ima: 'i am going to', dunno: 'do not know', cmon: 'come on', cmere: 'come here', cmhere: 'come here', whats: 'what is', wheres: 'where is', hows: 'how is', whos: 'who is',
  theres: 'there is', thats: 'that is', im: 'i am', ive: 'i have', ill: 'i will', dont: 'do not', cant: 'can not', wont: 'will not', didnt: 'did not', isnt: 'is not', youre: 'you are', theyre: 'they are',
  dc: 'disconnect', tp: 'teleport', inv: 'inventory', hp: 'health', dmg: 'damage', lvl: 'level', lvls: 'levels', xp: 'experience', cords: 'coordinates', coords: 'coordinates', cord: 'coordinates', smp: 'survival server', sus: 'suspicious', wtb: 'want to buy', wts: 'want to sell',
  mats: 'materials', stax: 'stacks', stk: 'stack'
}

// Things. Checked as whole phrases, before the words above.
const THINGS = [
  [/\b(?:enchanted|ench|notch|god) ?(?:gapples?|gaps?|apples?)\b|\begaps?\b/g, 'enchanted golden apple'],
  [/\b(?:golden |gold )?gapples?\b|\bgaps?\b(?! in| between| here| there)|\bgold(?:en)? apples?\b/g, 'golden apple'],
  [/\bdias?\b|\bdimonds?\b|\bdiamons?\b/g, 'diamond'],
  [/\bneth(?:er)?y\b|\bneth\b|\bnetherrite\b/g, 'netherite'],
  [/\bobi\b|\bobby\b|\bobsi\b/g, 'obsidian'],
  [/\bcobble\b/g, 'cobblestone'],
  [/\b(?<!\bin |\bfor |\bjust |\bafter |\bme )(?:1s|1v1s)\b(?=\W*(?:$|me\b|rn\b|fr\b|rq\b|real\b|now\b|again\b|bro\b))/g, '1v1'],
  [/\b(?<!ender )pearls?\b|\bepearls?\b/g, 'ender pearl'],
  [/\b(?:e|ench|enchant) ?table\b|\betable\b/g, 'enchanting table'],
  [/\bcraft(?:ing)? ?bench\b|\bworkbench\b|\bcraft table\b/g, 'crafting table'],
  [/\be ?chest\b|\bender ?chest\b/g, 'ender chest'],
  [/\bshulks?\b|\bshulkers?\b(?! box)/g, 'shulker box'],
  [/\b(?<!of )totems?\b(?! of)/g, 'totem of undying'],
  [/\brockets?\b(?! boost)/g, 'firework rocket'],
  [/\bxp bottles?\b|\bexp bottles?\b|\bbottles? o'? ?enchanting\b/g, 'experience bottle'],
  [/\bcrystals\b|\bend crystals?\b/g, 'end crystal'],
  [/\bsteaks?\b/g, 'cooked beef'],
  [/\bpots\b/g, 'potions'],
  [/\b(wood(?:en)?|stone|iron|gold(?:en)?|copper|diamond|netherite|my|your|ur|spare|extra|another|new) pick\b(?! up)/g, '$1 pickaxe'],
  [/\bpicks\b/g, 'pickaxes'],
  [/\b(wood(?:en)?|stone|iron|gold(?:en)?|copper|diamond|netherite) (?:chestplate|chest ?piece|cp)\b/g, '$1 chestplate'],
  [/\b(diamond|netherite|iron) (?:legs|leggys)\b/g, '$1 leggings'],
  [/\bchain ?mail\b/g, 'chainmail'],
  [/\bcreepers? ?(?:aw man)\b/g, 'creeper'],
  [/\b(got|get|have|want|need|gimme|give me) sum\b/g, '$1 some']
]

// Words whose short form also means something else: read as slang only where the slang sense fits.
const TRICKY = {
  r: (l) => /\br u\b|\br you\b|\bwhere r\b|\bhow r\b|\bwhat r\b|\br they\b|\br we\b/.test(l),
  y: (l) => /^y\??$|\by (?:r|are|u|did|do|dont|not|would|is)\b|\bbut y\b/.test(l),
  ya: (l) => !/^(?:ya|yaa+)\b[.! ]*$/.test(l),
  bet: (l) => /^(?:ok |aight |alright |yo )?bet\b/.test(l) && !/\bbet (?:you|u|i|that|it|he|she|they|\d)/.test(l),
  nm: (l) => /^(?:nm|not much|nothing)\b/.test(l),
  k: (l) => /^k+\b/.test(l),
  ill: (l) => !/\b(?:am|feel|feeling|im|so|really|look) ill\b/.test(l),
  mb: (l) => !/\d ?mb\b/.test(l)
}

const GLOSS_ONLY = {
  cracked: 'cracked = very good at the game (praise)', goated: 'goated = the best (praise)', 'w': 'W = a win, something good', 'l': 'L = a loss, something bad', ez: 'ez = "that was easy": a taunt',
  mid: 'mid = mediocre (an insult)', cap: 'cap = a lie; "no cap" = no lie', bot: 'calling someone a bot = calling them bad at the game (or really asking if you are one)', sweat: 'sweat / tryhard = someone who tries too hard',
  sweaty: 'sweaty = trying too hard', tryhard: 'tryhard = trying too hard', noob: 'noob = a bad player', clapped: 'clapped = badly beaten', smoked: 'smoked = badly beaten', cooked: 'cooked (said of a person) = in real trouble; "let him cook" = let him get on with it',
  bruh: 'bruh = come on, really?', griefed: 'griefed = someone wrecked their stuff', dupe: 'dupe = copying items with a glitch (cheating on most servers)', fye: 'fye = great', fire: 'fire (said of a thing) = great', drip: 'drip = looks stylish', simp: 'simp = tries too hard to please',
  sheesh: 'sheesh = impressive', pog: 'pog = great', kit: 'kit = armour, weapons and food', 'low ground': 'low ground = in the worse position', '1v1': '1v1 = a duel', quickdrop: 'quickdropping = a sprint-reset trick'
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const LONGEST = Object.keys(WORDS).sort((a, b) => b.length - a.length)
const WORD_RE = new RegExp(`(?<![A-Za-z0-9_'])(${LONGEST.map((w) => esc(w.replace(/_/g, ' '))).join('|')})(?![A-Za-z0-9_'])`, 'g')

/** Words with letters held down ("plssss", "noooo", "heyyy"): back to the word. */
const unstretch = (t) => t.replace(/([a-z])\1{2,}/g, '$1')

/** "don't" → "do not", "i'm" → "i am", "it's over here" → "it is over here": the rules read whole words. */
const expand = (t) => t.replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/\bain't\b/g, 'is not').replace(/\b([a-z]+)n't\b/g, '$1 not')
  .replace(/\bi'm\b/g, 'i am').replace(/\b(you|we|they|who|what|where)'re\b/g, '$1 are').replace(/\b([a-z]+)'ll\b/g, '$1 will').replace(/\b(i|you|we|they|who|would|could|should)'ve\b/g, '$1 have')
  .replace(/\b(i|you|he|she|we|they|it)'d\b/g, '$1 would').replace(/\b(it|that|there|here|what|where|who|how|when|he|she)'s\b/g, '$1 is')
  .replace(/\bits (?=(?:over |right |just )?(?:here|there|by|near|next|at|in|on|behind|under|fine|ok|okay|cool|not|a|the|my|me|so|too|really|getting|night|day|dark|gone|done|dead|over)\b)/g, 'it is ')

/**
 * The line in plain English. Names (of players online, of the bot) are left alone.
 * @param {{ names?: string[] }} o
 */
function plain (text, { names = [] } = {}) {
  const raw = String(text || '')
  const kept = []
  // A name that happens to be a slang word stays a name.
  let t = raw
  for (const n of names.filter(Boolean)) {
    t = t.replace(new RegExp(`(?<![A-Za-z0-9_])${esc(n)}(?![A-Za-z0-9_])`, 'gi'), (m) => { kept.push(m); return `\u0001${kept.length - 1}\u0001` })
  }
  t = expand(unstretch(t.toLowerCase().replace(/[’`]/g, "'")))
  for (const [re, to] of THINGS) t = t.replace(re, to)
  const line = t
  t = t.replace(WORD_RE, (w) => {
    if (TRICKY[w] && !TRICKY[w](line)) return w
    return WORDS[w] ?? WORDS[w.replace(/ /g, '_')] ?? w
  })
  // "ur" before a noun is "your", before a describing word it's "you are": "ur cracked", "ur so good".
  t = t.replace(/\byour (?=(?:so |too |really |actually |kind of |kinda )?(?:cracked|goated|good|bad|trash|insane|crazy|dead|cooked|welcome|right|wrong|funny|weird|mid|the best|a (?:bot|noob|legend|beast)|going|not)\b)/g, 'you are ')
  return t.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)]).replace(/\s+/g, ' ').trim()
}

/** What the slang in a line means, for the model: at most `max` entries. */
function gloss (text, max = 5) {
  const t = unstretch(String(text || '').toLowerCase())
  const out = []
  const line = t
  for (const m of t.matchAll(WORD_RE)) {
    const w = m[1]
    if (/^(u|ur|im|ive|ill|dont|cant|wont|didnt|isnt|youre|theyre|whats|wheres|hows|whos|gonna|wanna|gotta|gimme|lemme|yes|yea|yep|yup|nah|nope|thx|pls|plz|ty|np|ok|k|kk|hmm|cuz|bc|rn)$/.test(w)) continue // any model knows these
    if (TRICKY[w] && !TRICKY[w](line)) continue
    const says = `"${w}" = ${WORDS[w] ?? WORDS[w.replace(/ /g, '_')]}`
    if (!out.includes(says)) out.push(says)
  }
  for (const [w, meaning] of Object.entries(GLOSS_ONLY)) {
    if (w === 'fire' && /\bon fire\b|\bfire (?:aspect|res|resistance|charge)/.test(t)) continue
    if (w === 'cooked' && /\bcooked (?:beef|pork|chicken|mutton|cod|salmon|rabbit|food|meat|some|the|it|them|\d)/.test(t)) continue
    if (w === 'l' || w === 'w') { if (!new RegExp(`(?:^|\\s)(?:ez |big |massive |common |huge )?${w}(?:$|[\\s!.])`).test(t)) continue } else if (!new RegExp(`(?<![a-z0-9])${esc(w)}(?![a-z0-9])`).test(t)) continue
    out.push(meaning)
  }
  return out.slice(0, max)
}

const PRAISE = /\b(cracked|goated|goat|insane|nasty clutch|nice one|well played|wp|gj|good job|good stuff|clean|sheesh|pog|you are (?:so |really |actually )?(?:good|the best|a legend|a beast)|legend|love (?:it|this|your)|looks? (?:good|great|sick|amazing|fire))\b/
const TAUNT = /\b(ez|easy win|get (?:good|gud|clapped|rekt|smoked)|rekt|cry (?:about|more)|cope|seethe|skill issue|sit (?:down|kid)|l bozo|ratio|you (?:are )?(?:suck|trash|garbage|ass|bad|dogwater|terrible)|dog ?water|massive l|big l|take the l)\b/
const INSULT = /\b(idiot|stupid|dumb(?:ass)?|moron|shut up|stfu|hate you|useless|loser|kys|kill yourself|f+u+c+k+(?:ing)? (?:you|off)|screw you|trash|garbage|dogwater|retard(?:ed)?|clown)\b/
const JOKING = /\b(lol|lmao|lmfao|rofl|haha+|hehe|xd|just (?:kidding|playing)|jk|kidding)\b/

/** What the words give away about the mood. A taunt between people who laugh is banter. */
function tone (text) {
  const t = plain(text)
  const joking = JOKING.test(t) || JOKING.test(String(text || '').toLowerCase())
  return {
    praise: PRAISE.test(t),
    taunt: TAUNT.test(t),
    insult: INSULT.test(t) && !joking,
    joking,
    thanks: /\b(thank you|thanks|appreciate (?:it|you))\b/.test(t),
    sorry: /\b(sorry|my bad|apologi[sz]e)\b/.test(t)
  }
}

/** One line for the model about the mood in the words, or ''. */
function toneLine (text) {
  const x = tone(text)
  const parts = []
  if (x.praise) parts.push('they are praising')
  if (x.taunt) parts.push(x.joking ? 'they are teasing (banter)' : 'they are taunting')
  if (x.insult) parts.push('they are being insulting')
  if (x.joking && !x.taunt) parts.push('they are joking')
  return parts.length ? `Their tone: ${parts.join(', ')}.` : ''
}

const GREETING = /^(?:yo+|hey+|hi+|hello|sup|what is up|good (?:morning|evening|night)|morning|gm|gn|howdy|heya|o\/|back|welcome back|bye|see you|got to go|be right back)\b.{0,18}$/
const SHORT_ANSWER = /^(?:yes|no|ok|sure|maybe|thanks?|thank you(?: so much)?|no problem|you are welcome|nice|cool|lol|lmao|haha+|good|great|true|alright|right|same|gg|wp|on my way|never mind|my bad|sorry|i know|for real|i do not (?:know|care))\b.{0,14}$/
const QUICK_Q = /\b(where are you|what are you doing|you (?:there|good|ok|alive|up|ready|coming|done)\??|are you (?:there|good|ok|alive|up|ready|coming|done|online)|how are you|got any|do you have|have you got|can you see me|did you (?:see|hear) that)\b/
const DEEP = /\b(what do you think|what should (?:i|we)|should (?:i|we)|which (?:one|is|would|should)|is it (?:worth|better)|better (?:to|if|idea)|why (?:do|did|are|is|would|should|does|not)|how (?:would|should|do) (?:you|we|i)|how come|what if|would you rather|do you (?:think|believe|trust|like|remember|ever)|explain|advice|help me (?:decide|plan|figure|choose)|any ideas?|ideas? for|plan (?:for|to)|your opinion|opinion on|favou?rite|tell me about|are you (?:real|a bot|an ai|human)|be honest|seriously|i need to (?:talk|ask|tell)|can i trust|pros and cons|strategy|the best way)\b/
const HEAVY = /\b(sad|lonely|depress|miss (?:you|him|her|them)|died in real life|my (?:dog|cat|mom|dad|friend|grandma|grandpa) (?:died|passed)|quit(?:ting)? (?:the game|minecraft|forever)|hate (?:my|myself)|crying|break ?up|broke up|stressed|anxious)\b/

/**
 * How a person would take a line: answered at once, in the usual moment, or after a thought.
 * @returns {{ kind: 'instant'|'normal'|'think', ms: [number, number], why: string }}
 */
function paceOf (text, { normal = [1000, 2500] } = {}) {
  const t = plain(text)
  const words = t.split(/\s+/).filter(Boolean).length
  if (HEAVY.test(t)) return { kind: 'think', ms: [normal[1], normal[1] + 1500], why: 'something heavy' }
  if (DEEP.test(t) || (words > 22 && /\?/.test(t))) return { kind: 'think', ms: [normal[0] + 300, normal[1] + 700], why: 'worth a thought' }
  if (GREETING.test(t) || SHORT_ANSWER.test(t)) return { kind: 'instant', ms: [250, Math.min(900, normal[1])], why: 'small talk' }
  if (words <= 9 && QUICK_Q.test(t)) return { kind: 'instant', ms: [300, Math.min(1000, normal[1])], why: 'a quick question' }
  return { kind: 'normal', ms: normal, why: '' }
}

/** What someone types while still thinking about it. */
const THINKING = ['hmm', 'hmm lemme think', 'good question', 'uhh', 'hmm one sec', 'let me think']

module.exports = { plain, gloss, tone, toneLine, paceOf, THINKING, WORDS }
