'use strict'

/**
 * urgent.js — chat that can't wait.
 *
 * Most chat gets a person's normal second or two of reading, then an answer. A few lines are different: "stop!",
 * "behind you!", "run", "help im dying", "get over here now". A player acts on those first and types afterwards, so
 * they are read here by rule, in no time, and the body moves within a human reaction time. Everything else (including
 * "come here" without any hurry) goes the normal way.
 */

const MOB = 'creepers?|zombies?|skeletons?|spiders?|endermen|enderman|witch(?:es)?|husks?|strays?|drowned|phantoms?|slimes?|pillagers?|vindicators?|ravagers?|blazes?|ghasts?|wither(?: skeletons?)?|wardens?|piglins?|hoglins?|breeze|bogged|silverfish|vex(?:es)?|mobs?|monsters?'
const TAIL = '(?:\\s+(?:now|it|that|there|here|right there|right now|moving|walking|running|mining|digging|building|what (?:you|u)(?:\'?re| are| r)? doing|a (?:sec|second|minute|min|moment)|up|for me|for a (?:sec|second|minute|min|moment)|bro|bruh|dude|man|mate|pls|plz|please|ok|stop|wait|no))*'

const STOP = new RegExp(`^(?:(?:no|hey|yo|bro|dude|omg|ok|okay)\\s+)*(?:stop|halt|freeze|quit it|cut it out)${TAIL}$`)
const WAIT = new RegExp(`^(?:(?:no|hey|yo|bro|dude|omg|ok|okay)\\s+)*(?:wait|hold on|hold up|hang on|don'?t move|stay (?:there|here|put|still)|stand still)${TAIL}$`)
const WARN = new RegExp(`\\bbehind (?:you|u|ya)\\b|^(?:hey |yo |bro |dude )*(?:watch out|look out|heads up|duck|incoming|careful)(?!\\s+for\\b)|\\b(?:${MOB})\\s+(?:is |are )?(?:right )?(?:behind|next to|on|above|coming (?:at|for)|near)\\s+(?:you|u|ya)\\b`)
const SHOUT_MOB = new RegExp(`^(?:a |an |the )?(${MOB})$`)
const RUN = /^(?:(?:hey|yo|bro|dude|omg|just)\s+)*(?:run|flee|get away|get out(?: of (?:there|here))?|get back|leave now|go go(?: go)*)(?:\s+(?:run|away|now|bro|dude|man|for it|it'?s (?:gonna|going to|about to) (?:blow|explode)|from (?:it|him|her|them|that)))*$/
const HELP = new RegExp(`^(?:(?:hey|yo|bro|dude|omg|pls|plz|please|guys)\\s+)*(?:help|sos|save me)(?:\\s+me)?(?:\\s+(?:me|pls|plz|please|now|quick|quickly|fast|bro|dude|man|hurry))*(?:\\s+(?:i'?m|im|i am|there'?s|theres|a|an|he'?s|hes|she'?s|shes|they'?re|theyre|(?:${MOB}))\\b.*)?$`)
const DYING = /\b(?:i'?m|im|i am)\s+(?:dying|being attacked|under attack|getting (?:killed|attacked|jumped)|about to die|gonna die|half a heart|on (?:one|half a|1|2) hearts?|almost dead)\b/
const COME = /\b(?:come (?:here|over|back|to me|quick(?:ly)?|now|fast)|get (?:over |back )?here|over here)\b/
const FOLLOW = /\b(?:follow me|come with me)\b/
const HURRY = /\b(?:now|quick(?:ly)?|hurry(?: up)?|asap|fast|right away|immediately|emergency|urgent)\b/

/**
 * What an urgent line wants: { kind: 'stop' | 'wait' | 'warn' | 'run' | 'help' | 'come' | 'follow', behind?, mob?,
 * stay? ("stay here": until further notice), about? ("stop mining here": there is more to it than stopping, which the
 * normal reading works out) }, or null for everything that can wait for a normal reading.
 * names: what the bot is called (left out of the line before it is read).
 */
function read (text, { names = [] } = {}) {
  const raw = String(text || '').trim()
  let t = ` ${raw.toLowerCase().replace(/[’`]/g, "'")} `
  for (const n of names.filter(Boolean)) t = t.replace(new RegExp(`(?<![a-z0-9_])${n.toLowerCase().replace(/[^a-z0-9_]/g, '\\$&')}(?![a-z0-9_])`, 'g'), ' ')
  const loud = /!/.test(raw) || (/[A-Z]{3}/.test(raw) && raw === raw.toUpperCase())
  const asks = /\?\s*$/.test(raw)
  t = t.replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const words = t ? t.split(' ').length : 0
  if (!words || words > 9 || asks) return null
  const mob = t.match(new RegExp(`\\b(${MOB})\\b`))?.[1]
  const named = mob && !/^(?:mobs?|monsters?)$/.test(mob) ? { mob: mob.replace(/^endermen$/, 'enderman').replace(/^witches$/, 'witch').replace(/^vexes$/, 'vex').replace(/s$/, '').replace(/ /g, '_') } : {}
  if (WARN.test(t)) return { kind: 'warn', behind: /\bbehind\b/.test(t), ...named }
  if (loud && SHOUT_MOB.test(t)) return { kind: 'warn', behind: false, ...named }
  if (STOP.test(t)) return { kind: 'stop', ...(/\b(?:mining|digging|building|what|here|there|that|it)\b/.test(t) ? { about: true } : {}) }
  if (WAIT.test(t)) return { kind: 'wait', ...(/\b(?:here|there|put|still|move)\b/.test(t) ? { stay: true } : {}) }
  if (RUN.test(t)) return { kind: 'run', ...named }
  if (DYING.test(t) || HELP.test(t)) return { kind: 'help', ...named }
  if (HURRY.test(t) || (loud && /!!|[A-Z]{4}/.test(raw))) {
    if (FOLLOW.test(t)) return { kind: 'follow' }
    if (COME.test(t)) return { kind: 'come' }
  }
  return null
}

module.exports = { read }
